"""大模型连通性测试、异步 SSE 流式问答、整理箱与本地文档解析路由."""

from __future__ import annotations

import base64
import binascii
import io
import json
import traceback
from pathlib import Path
from typing import Any, AsyncGenerator, Dict, List

from fastapi import APIRouter
from fastapi.responses import JSONResponse, StreamingResponse

from backend.routers import KB
from backend.schemas import ChatStreamRequest, ExtractFileRequest, OrganizeStreamRequest
from config import load_config
from llm_client import (
    LLMClientError,
    async_chat_complete,
    async_chat_stream,
    async_route_relevant_docs,
)

router = APIRouter(prefix="/api", tags=["ai"])

MAX_EXTRACT_BYTES = 15 * 1024 * 1024
SMART_EXCERPT_BUDGET = 7000
MAX_TOTAL_CONTEXT_CHARS = 35000

SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
}


def _sse_event(event_name: str, payload: Dict[str, Any]) -> str:
    data = json.dumps(payload, ensure_ascii=False)
    return f"event: {event_name}\ndata: {data}\n\n"


def _strip_data_url_prefix(b64_text: str) -> str:
    s = b64_text.strip()
    if s.startswith("data:") and "," in s:
        return s.split(",", 1)[1].strip()
    return s


@router.post("/llm/test")
async def api_llm_test() -> Any:
    cfg = load_config()
    try:
        reply = await async_chat_complete(
            cfg,
            messages=[{"role": "user", "content": "请仅回复：OK"}],
            temperature=0.0,
        )
        return {"ok": True, "model": cfg.llm_model, "reply": reply.strip()}
    except LLMClientError as exc:
        return JSONResponse({"error": str(exc)}, status_code=502)


@router.post("/chat/stream")
async def api_chat_stream(req: ChatStreamRequest) -> StreamingResponse:
    """异步 SSE 流式问答：支持全库 AI 路由(kb)、极速本地 BM25(bm25) 与单篇伴读(doc)."""

    async def event_generator() -> AsyncGenerator[str, None]:
        cfg = load_config()
        mode = (req.mode or "kb").strip().lower()
        question = (req.question or "").strip()
        current_path = (req.currentPath or "").strip()
        selected_quote = (req.selectedQuote or "").strip()
        history = req.history if isinstance(req.history, list) else []

        if not question:
            yield _sse_event("error", {"message": "请输入问题"})
            return

        if not cfg.llm_configured:
            yield _sse_event(
                "error",
                {
                    "message": (
                        "尚未配置公司大模型 API。请在项目根目录复制 .env.example 为 .env，"
                        "填入 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL 后重试（无需重启）。"
                    )
                },
            )
            return

        try:
            KB.refresh()
            selected_paths: List[str] = []

            if mode == "doc" and current_path and current_path in KB.docs:
                selected_paths = [current_path]
                yield _sse_event("status", {"stage": "reading", "message": "正在结合当前文档思考…"})
            elif mode == "bm25":
                yield _sse_event(
                    "status",
                    {"stage": "routing", "message": "正在极速 BM25 检索全库 Top-5 笔记…"},
                )
                bm25_hits = KB.search(question, limit=5)
                selected_paths = [h["path"] for h in bm25_hits]
                if not selected_paths and current_path in KB.docs:
                    selected_paths = [current_path]
            else:
                yield _sse_event(
                    "status",
                    {"stage": "routing", "message": "正在查阅全库 INDEX.md 定位相关笔记…"},
                )
                bm25_hits = KB.search(question, limit=5)
                fallback_paths = [h["path"] for h in bm25_hits]
                selected_paths = await async_route_relevant_docs(
                    cfg=cfg,
                    question=question,
                    index_text=KB.get_index_text(),
                    valid_paths=list(KB.docs.keys()),
                    fallback_paths=fallback_paths,
                    max_docs=5,
                )
                if not selected_paths and current_path in KB.docs:
                    selected_paths = [current_path]

            sources_meta: List[Dict[str, str]] = []
            context_blocks: List[str] = []
            total_chars = 0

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
                remaining_budget = MAX_TOTAL_CONTEXT_CHARS - total_chars
                if remaining_budget < 800:
                    continue
                doc_budget = min(SMART_EXCERPT_BUDGET, remaining_budget)
                excerpt = KB.smart_excerpt(p, question, budget_chars=doc_budget)
                total_chars += len(excerpt)
                scope_label = "内部业务" if rec.scope == "internal" else "公开机理"
                context_blocks.append(
                    f"=== 来源文档：{rec.title}（路径：{rec.rel_path}，属性：{scope_label}）===\n{excerpt}"
                )

            yield _sse_event("sources", {"sources": sources_meta})
            yield _sse_event("status", {"stage": "generating", "message": "正在流式生成回答…"})

            system_prompt = (
                "你是部署在用户本地电脑上的电芯研发与数智化知识库专家助手。\n"
                "请严格遵循以下规则回答问题：\n"
                "1. 优先依据下方提供的【知识库参考文档】作答；若引用了文档中的结论、公式或内部口径，请在文中使用 `[[文档标题]]` 格式标注出处。\n"
                "2. 明确区分「公开电化学/工程原理」与「内部业务口径」；若文档中没有内部具体数值，请诚实说明“知识库暂未记录内部口径，可在对应文档的内部补充区补全”，严禁编造内部数据。\n"
                "3. 回答结构清晰、直击工程要点，必要时使用 Markdown 表格或公式。"
            )
            context_text = (
                "\n\n".join(context_blocks)
                if context_blocks
                else "（当前未命中特定知识库文档，请基于通用电芯工程原理回答并提示用户补充笔记）"
            )

            messages: List[Dict[str, str]] = [{"role": "system", "content": system_prompt}]
            for h in history[-6:]:
                role = h.get("role")
                content = h.get("content")
                if role in {"user", "assistant"} and isinstance(content, str) and content.strip():
                    messages.append({"role": role, "content": content[:3000]})

            user_parts = [f"【知识库参考文档】\n{context_text}"]
            if selected_quote:
                user_parts.append(f"【用户划选重点段落】\n{selected_quote[:4000]}")
            user_parts.append(f"【用户问题】\n{question}")

            messages.append({"role": "user", "content": "\n\n".join(user_parts)})

            async for chunk in async_chat_stream(cfg, messages):
                yield _sse_event(chunk["type"], {"content": chunk["content"]})

            yield _sse_event("done", {"ok": True})
        except LLMClientError as exc:
            yield _sse_event("error", {"message": str(exc)})
        except Exception as exc:
            traceback.print_exc()
            yield _sse_event("error", {"message": f"服务端异常: {exc}"})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream; charset=utf-8",
        headers=SSE_HEADERS,
    )


@router.post("/organize/stream")
async def api_organize_stream(req: OrganizeStreamRequest) -> StreamingResponse:
    """异步 SSE LLM Wiki 整理箱：将碎片笔记流式编译为规范 Markdown 卡片."""

    async def event_generator() -> AsyncGenerator[str, None]:
        cfg = load_config()
        raw_notes = (req.rawNotes or "").strip()
        target_folder = (req.folder or "10-internal").strip()

        if not raw_notes:
            yield _sse_event("error", {"message": "请先粘贴待整理的零散记录或会议碎片"})
            return
        if not cfg.llm_configured:
            yield _sse_event("error", {"message": "尚未配置公司大模型 API（请检查 .env）"})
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
            yield _sse_event("status", {"stage": "organizing", "message": "正在按知识库规范编译整理…"})
            async for chunk in async_chat_stream(cfg, messages):
                yield _sse_event(chunk["type"], {"content": chunk["content"]})
            yield _sse_event("done", {"ok": True})
        except LLMClientError as exc:
            yield _sse_event("error", {"message": str(exc)})
        except Exception as exc:
            traceback.print_exc()
            yield _sse_event("error", {"message": f"整理失败: {exc}"})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream; charset=utf-8",
        headers=SSE_HEADERS,
    )


@router.post("/extract")
def api_extract_file(req: ExtractFileRequest) -> Any:
    """本地解析 .xlsx / .pdf / .md / .txt / .csv / .json 文件为纯文本（上限 15MB）."""
    filename = req.filename.strip()
    b64 = req.contentBase64.strip()
    if not filename or not b64:
        return JSONResponse({"error": "缺少 filename 或 contentBase64"}, status_code=400)

    try:
        raw_bytes = base64.b64decode(_strip_data_url_prefix(b64), validate=False)
    except (binascii.Error, ValueError) as exc:
        return JSONResponse({"error": f"文件 Base64 解码失败：{exc}"}, status_code=400)

    if len(raw_bytes) > MAX_EXTRACT_BYTES:
        return JSONResponse({"error": "上传文件大小超过 15MB 限制"}, status_code=413)

    ext = Path(filename).suffix.lower()

    if ext in {".txt", ".md", ".csv", ".json"}:
        text = raw_bytes.decode("utf-8", errors="replace")
    elif ext == ".xlsx":
        try:
            import openpyxl  # type: ignore
        except ImportError:
            return JSONResponse(
                {"error": "尚未安装 openpyxl，请运行 pip install openpyxl"}, status_code=400
            )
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
            return JSONResponse(
                {"error": "尚未安装 pypdf，请运行 pip install pypdf"}, status_code=400
            )
        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = [f"# PDF 来源：{filename}（共 {len(reader.pages)} 页）\n"]
        for idx, page in enumerate(reader.pages[:30], 1):
            ptxt = (page.extract_text() or "").strip()
            if ptxt:
                pages.append(f"## Page {idx}\n{ptxt}\n")
        text = "\n".join(pages)
    else:
        return JSONResponse(
            {"error": f"暂不支持的文件类型：{ext}（支持 .xlsx / .pdf / .md / .txt / .csv / .json）"},
            status_code=400,
        )

    return {"ok": True, "filename": filename, "text": text[:40000]}
