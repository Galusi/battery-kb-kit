"""电芯本地知识库与流式 AI 工作台服务端.

设计原则：
- 仅依赖 Python 标准库 + httpx（零 Rust/C 编译依赖，适配 Windows + Python 3.13 + 企业 JFrog）
- ThreadingHTTPServer 原生并发 + 真正零缓冲 SSE 实时流式推送
- 纯本地运行，仅绑定 127.0.0.1，数据 100% 不出公司电脑
"""

from __future__ import annotations

import base64
import io
import json
import mimetypes
import sys
import traceback
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List
from urllib.parse import parse_qs, unquote, urlparse

from config import KB_DIR, STATIC_DIR, load_config
from kb_engine import KnowledgeBaseEngine
from llm_client import LLMClientError, chat_complete, chat_stream, route_relevant_docs
from mcp_core import handle_mcp_message

# 确保常见前端静态资源 MIME 正确（尤其 Windows 注册表偶发 .js -> text/plain 问题）
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/svg+xml", ".svg")

KB = KnowledgeBaseEngine(KB_DIR)


def _sse_pack(event_name: str, payload: Dict[str, Any]) -> bytes:
    data = json.dumps(payload, ensure_ascii=False)
    return f"event: {event_name}\ndata: {data}\n\n".encode("utf-8")


class KBRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # 简洁控制台日志，忽略静态小文件与 3 秒热同步心跳刷屏
        path = getattr(self, "path", "")
        if path == "/api/version" or path.startswith("/vendor/") or path.endswith((".woff2", ".css", ".js")):
            return
        sys.stdout.write(f"[KB] {self.command} {path} -> {args[1] if len(args) > 1 else ''}\n")
        sys.stdout.flush()

    def _send_json(self, data: Any, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, message: str, status: int = 400) -> None:
        self._send_json({"error": message}, status=status)

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _start_sse(self) -> None:
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

    def _write_sse(self, event_name: str, payload: Dict[str, Any]) -> None:
        self.wfile.write(_sse_pack(event_name, payload))
        self.wfile.flush()

    # ---------------------- GET ----------------------
    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        try:
            if path == "/api/health":
                cfg = load_config()
                self._send_json(
                    {
                        "ok": True,
                        "docs": len(KB.docs),
                        "llmConfigured": cfg.llm_configured,
                        "llmModel": cfg.llm_model,
                        "llmBaseUrl": cfg.llm_base_url if cfg.llm_configured else "",
                    }
                )
                return

            if path == "/api/tree":
                KB.refresh()
                self._send_json(KB.get_tree())
                return

            if path == "/api/doc":
                rel = unquote((qs.get("path") or [""])[0])
                doc = KB.get_doc(rel)
                if not doc:
                    self._send_error_json(f"未找到文档：{rel}", status=404)
                    return
                self._send_json(doc)
                return

            if path == "/api/resolve":
                target = unquote((qs.get("target") or [""])[0])
                resolved = KB.resolve_wikilink(target)
                self._send_json({"target": target, "path": resolved})
                return

            if path == "/api/search":
                q = unquote((qs.get("q") or [""])[0])
                scope = (qs.get("scope") or ["all"])[0]
                limit = int((qs.get("limit") or ["18"])[0])
                self._send_json({"results": KB.search(q, limit=limit, scope=scope)})
                return

            if path == "/api/index":
                self._send_json({"index": KB.get_index_text()})
                return

            if path == "/api/graph":
                KB.refresh()
                self._send_json(KB.get_graph())
                return

            if path == "/api/version":
                self._send_json({"fingerprint": KB.get_fingerprint()})
                return

            if path.startswith("/kb-asset/"):
                self._serve_kb_asset(unquote(path[len("/kb-asset/") :]))
                return

            # 静态前端资源
            self._serve_static(path)
        except Exception as exc:
            traceback.print_exc()
            self._send_error_json(str(exc), status=500)

    # ---------------------- POST / PUT ----------------------
    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_error_json(f"请求 JSON 格式错误: {exc}", status=400)
            return

        try:
            if path == "/api/doc/save":
                rel = str(body.get("path") or "")
                content = str(body.get("content") or "")
                if not rel:
                    self._send_error_json("缺少 path 参数", status=400)
                    return
                doc = KB.save_doc(rel, content)
                self._send_json({"ok": True, "doc": doc})
                return

            if path == "/api/doc/create":
                doc = KB.create_doc(
                    folder=str(body.get("folder") or "10-internal"),
                    filename=str(body.get("filename") or ""),
                    title=str(body.get("title") or "未命名笔记"),
                    summary=str(body.get("summary") or ""),
                    tags=body.get("tags") if isinstance(body.get("tags"), list) else [],
                    body=str(body.get("body") or ""),
                )
                self._send_json({"ok": True, "doc": doc}, status=201)
                return

            if path == "/api/llm/test":
                cfg = load_config()
                reply = chat_complete(
                    cfg,
                    messages=[{"role": "user", "content": "请仅回复：OK"}],
                    temperature=0.0,
                )
                self._send_json({"ok": True, "model": cfg.llm_model, "reply": reply.strip()})
                return

            if path == "/api/chat/stream":
                self._handle_chat_stream(body)
                return

            if path == "/api/organize/stream":
                self._handle_organize_stream(body)
                return

            if path == "/api/extract":
                self._handle_extract_file(body)
                return

            if path == "/mcp":
                resp_obj, status_code = handle_mcp_message(KB, body)
                if resp_obj is None:
                    self.send_response(status_code)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                else:
                    self._send_json(resp_obj, status=status_code)
                return

            self._send_error_json("未知接口", status=404)
        except FileExistsError as exc:
            self._send_error_json(str(exc), status=409)
        except LLMClientError as exc:
            self._send_error_json(str(exc), status=502)
        except Exception as exc:
            traceback.print_exc()
            self._send_error_json(str(exc), status=500)

    def _handle_chat_stream(self, body: Dict[str, Any]) -> None:
        """SSE 流式问答：支持单篇伴读(doc) 与 全库两段式索引路由(kb)."""
        cfg = load_config()
        mode = str(body.get("mode") or "kb")  # "doc" | "kb"
        question = str(body.get("question") or "").strip()
        current_path = str(body.get("currentPath") or "").strip()
        history = body.get("history") if isinstance(body.get("history"), list) else []

        self._start_sse()
        if not question:
            self._write_sse("error", {"message": "请输入问题"})
            return

        if not cfg.llm_configured:
            self._write_sse(
                "error",
                {
                    "message": "尚未配置公司大模型 API。请在项目根目录复制 .env.example 为 .env，填入 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL 后重试（无需重启）。"
                },
            )
            return

        try:
            KB.refresh()
            selected_paths: List[str] = []

            if mode == "doc" and current_path and current_path in KB.docs:
                selected_paths = [current_path]
                self._write_sse("status", {"stage": "reading", "message": "正在结合当前文档思考…"})
            else:
                self._write_sse(
                    "status",
                    {"stage": "routing", "message": "正在查阅全库 INDEX.md 定位相关笔记…"},
                )
                # 先用本地 BM25 算出兜底候选，再让大模型做精准语义路由
                bm25_hits = KB.search(question, limit=5)
                fallback_paths = [h["path"] for h in bm25_hits]
                selected_paths = route_relevant_docs(
                    cfg=cfg,
                    question=question,
                    index_text=KB.get_index_text(),
                    valid_paths=list(KB.docs.keys()),
                    fallback_paths=fallback_paths,
                    max_docs=5,
                )
                if not selected_paths and current_path in KB.docs:
                    selected_paths = [current_path]

            # 组装上下文与可点击引用列表
            sources_meta = []
            context_blocks = []
            total_chars = 0
            max_context_chars = 28000

            for p in selected_paths:
                rec = KB.docs.get(p)
                if not rec:
                    continue
                sources_meta.append(
                    {
                        "path": rec.rel_path,
                        "title": rec.title,
                        "scope": rec.scope,
                    }
                )
                excerpt = rec.body
                if total_chars + len(excerpt) > max_context_chars:
                    excerpt = excerpt[: max(1000, max_context_chars - total_chars)] + "\n...(截断)"
                total_chars += len(excerpt)
                context_blocks.append(
                    f"=== 来源文档：{rec.title}（路径：{rec.rel_path}，属性：{'内部业务' if rec.scope == 'internal' else '公开机理'}）===\n{excerpt}"
                )

            self._write_sse("sources", {"sources": sources_meta})
            self._write_sse("status", {"stage": "generating", "message": "正在流式生成回答…"})

            system_prompt = (
                "你是部署在用户本地电脑上的电芯研发与数智化知识库专家助手。\n"
                "请严格遵循以下规则回答问题：\n"
                "1. 优先依据下方提供的【知识库参考文档】作答；若引用了文档中的结论、公式或内部口径，请在文中使用 `[[文档标题]]` 格式标注出处。\n"
                "2. 明确区分「公开电化学/工程原理」与「内部业务口径」；若文档中没有内部具体数值，请诚实说明“知识库暂未记录内部口径，可在对应文档的内部补充区补全”，严禁编造内部数据。\n"
                "3. 回答结构清晰、直击工程要点，必要时使用 Markdown 表格或公式。"
            )
            context_text = "\n\n".join(context_blocks) if context_blocks else "（当前未命中特定知识库文档，请基于通用电芯工程原理回答并提示用户补充笔记）"

            messages: List[Dict[str, str]] = [{"role": "system", "content": system_prompt}]
            for h in history[-6:]:
                role = h.get("role")
                content = h.get("content")
                if role in {"user", "assistant"} and isinstance(content, str) and content.strip():
                    messages.append({"role": role, "content": content[:3000]})

            messages.append(
                {
                    "role": "user",
                    "content": f"【知识库参考文档】\n{context_text}\n\n【用户问题】\n{question}",
                }
            )

            for chunk in chat_stream(cfg, messages):
                self._write_sse(chunk["type"], {"content": chunk["content"]})

            self._write_sse("done", {"ok": True})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except LLMClientError as exc:
            self._write_sse("error", {"message": str(exc)})
        except Exception as exc:
            traceback.print_exc()
            self._write_sse("error", {"message": f"服务端异常: {exc}"})

    def _handle_organize_stream(self, body: Dict[str, Any]) -> None:
        """LLM Wiki 整理箱：将零散碎片笔记流式整理为带 frontmatter 与 [[双链]] 的标准 Markdown."""
        cfg = load_config()
        raw_notes = str(body.get("rawNotes") or "").strip()
        target_folder = str(body.get("folder") or "10-internal").strip()

        self._start_sse()
        if not raw_notes:
            self._write_sse("error", {"message": "请先粘贴待整理的零散记录或会议碎片"})
            return
        if not cfg.llm_configured:
            self._write_sse("error", {"message": "尚未配置公司大模型 API（请检查 .env）"})
            return

        try:
            KB.refresh()
            index_text = KB.get_index_text()
            system_prompt = (
                "你是 Karpathy LLM Wiki 风格的知识库编译整理助手。请把用户粘贴的零散内部工作笔记/会议纪要/参数口径，"
                "整理成一篇规范、简洁、高信息密度的 Markdown 知识卡片。\n"
                "要求：\n"
                "1. 忠实保留用户原文中的所有具体口径、边界条件、参数名与踩坑点，绝对不要过度抽象或编造未提到的数值。\n"
                "2. 输出完整 Markdown，顶部包含标准 YAML frontmatter（title, scope, aliases, tags, summary）。\n"
                "3. 结合下方的【现有知识库索引】，在正文或「关联知识」小节中自然编织 2~4 个真实的 `[[已有文档标题]]` 双向链接。\n"
                f"4. 目标目录为 `{target_folder}`，直接输出整理后的 Markdown 原文，不要外包多余的解释。"
            )
            messages = [
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": f"【现有知识库索引】\n{index_text[:12000]}\n\n【待整理原始笔记】\n{raw_notes}",
                },
            ]
            self._write_sse("status", {"stage": "organizing", "message": "正在按知识库规范编译整理…"})
            for chunk in chat_stream(cfg, messages):
                self._write_sse(chunk["type"], {"content": chunk["content"]})
            self._write_sse("done", {"ok": True})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except LLMClientError as exc:
            self._write_sse("error", {"message": str(exc)})
        except Exception as exc:
            traceback.print_exc()
            self._write_sse("error", {"message": f"整理失败: {exc}"})

    def _handle_extract_file(self, body: Dict[str, Any]) -> None:
        """本地解析上传的 .xlsx / .pdf / .txt / .md 文件为纯文本，供 AI 整理箱提炼（数据不出本机）."""
        filename = str(body.get("filename") or "").strip()
        b64 = str(body.get("contentBase64") or "").strip()
        if not filename or not b64:
            self._send_error_json("缺少 filename 或 contentBase64", status=400)
            return

        raw_bytes = base64.b64decode(b64)
        ext = Path(filename).suffix.lower()

        if ext in {".txt", ".md", ".csv", ".json"}:
            text = raw_bytes.decode("utf-8", errors="replace")
        elif ext == ".xlsx":
            try:
                import openpyxl  # type: ignore
            except ImportError:
                self._send_error_json("尚未安装 openpyxl，请运行 pip install openpyxl", status=400)
                return
            wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True, read_only=True)
            parts: List[str] = [f"# Excel 来源：{filename}\n"]
            for sheet_name in wb.sheetnames[:12]:
                ws = wb[sheet_name]
                parts.append(f"## Sheet: {sheet_name}")
                row_count = 0
                for row in ws.iter_rows(values_only=True):
                    cells = ["" if v is None else str(v).strip() for v in row]
                    if not any(cells):
                        continue
                    parts.append("| " + " | ".join(cells[:20]) + " |")
                    row_count += 1
                    if row_count >= 120:
                        parts.append("...（该 Sheet 超出 120 行已截断预览）")
                        break
                parts.append("")
            wb.close()
            text = "\n".join(parts)
        elif ext == ".pdf":
            try:
                from pypdf import PdfReader  # type: ignore
            except ImportError:
                self._send_error_json("尚未安装 pypdf，请运行 pip install pypdf", status=400)
                return
            reader = PdfReader(io.BytesIO(raw_bytes))
            pages = [f"# PDF 来源：{filename}（共 {len(reader.pages)} 页）\n"]
            for idx, page in enumerate(reader.pages[:30], 1):
                ptxt = (page.extract_text() or "").strip()
                if ptxt:
                    pages.append(f"## Page {idx}\n{ptxt}\n")
            text = "\n".join(pages)
        else:
            self._send_error_json(f"暂不支持的文件类型：{ext}（支持 .xlsx / .pdf / .md / .txt / .csv）", status=400)
            return

        self._send_json({"ok": True, "filename": filename, "text": text[:40000]})

    def _serve_kb_asset(self, rel_asset: str) -> None:
        """安全提供知识库内部的本地图片资源（支持 00-public/assets 与 10-internal/assets）."""
        clean = rel_asset.strip().replace("\\", "/").lstrip("/")
        kb_root = KB_DIR.resolve()
        file_path = (kb_root / clean).resolve()
        allowed_exts = {".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif"}
        if (
            not file_path.is_relative_to(kb_root)
            or not file_path.is_file()
            or file_path.suffix.lower() not in allowed_exts
        ):
            self._send_error_json("图片资源不存在或类型不允许", status=404)
            return

        mime, _ = mimetypes.guess_type(str(file_path))
        if not mime:
            mime = "application/octet-stream"
        data = file_path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def _serve_static(self, req_path: str) -> None:
        clean = req_path.lstrip("/")
        if not clean:
            clean = "index.html"
        static_root = STATIC_DIR.resolve()
        file_path = (static_root / clean).resolve()
        if not file_path.is_relative_to(static_root) or not file_path.is_file():
            self._send_error_json("静态资源不存在", status=404)
            return

        mime, _ = mimetypes.guess_type(str(file_path))
        if not mime:
            mime = "application/octet-stream"
        data = file_path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header(
            "Cache-Control",
            "no-cache" if not clean.startswith("vendor/") else "public, max-age=86400",
        )
        self.end_headers()
        self.wfile.write(data)


def main() -> None:
    cfg = load_config()
    server = ThreadingHTTPServer((cfg.host, cfg.port), KBRequestHandler)
    url = f"http://{cfg.host}:{cfg.port}"
    print("=" * 60)
    print(f"  电芯知识库与流式 AI 工作台已启动")
    print(f"  访问地址: {url}")
    print(f"  知识库目录: {KB_DIR}")
    print(f"  文档总数: {len(KB.docs)} 篇")
    print(
        f"  大模型状态: {'已配置 (' + cfg.llm_model + ')' if cfg.llm_configured else '未配置（请复制 .env.example 为 .env）'}"
    )
    print("=" * 60)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[KB] 服务已安全停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
