"""大模型连通性测试、异步 SSE 流式问答、整理箱与本地文档解析路由."""

from __future__ import annotations

import base64
import binascii
import io
import json
import re
import time
import traceback
from pathlib import Path
from typing import Any, AsyncGenerator, Dict, List, Optional

from fastapi import APIRouter, Body
from fastapi.responses import JSONResponse, StreamingResponse

from backend.routers import CHAT_STORE, KB
from backend.schemas import (
    ChatStreamRequest,
    ExtractFileRequest,
    LLMTestRequest,
    OrganizeStreamRequest,
)
from config import load_config
from kb_engine import INTERNAL_SECTIONS
from llm_client import (
    LLMClientError,
    async_chat_complete,
    async_chat_stream,
    async_list_models,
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


def _build_internal_kb_catalog(max_chars: int = 2500) -> str:
    """列出内部可写目录（10-internal / 20-projects / 99-inbox）已有笔记供 AI 精准选择 append/create."""
    lines: List[str] = []
    used = 0
    for rec in sorted(KB.docs.values(), key=lambda r: r.rel_path):
        if rec.section not in INTERNAL_SECTIONS:
            continue
        line = f"- `{rec.rel_path}` — {rec.title}"
        if used + len(line) + 1 > max_chars:
            lines.append("...（其余内部笔记已略）")
            break
        lines.append(line)
        used += len(line) + 1
    if not lines:
        return "（当前内部目录暂无自定义笔记，可直接选择 create 新建）"
    return "\n".join(lines)


ANALYSIS_OR_MAPPING_CUES = (
    "分析",
    "总结",
    "整理",
    "精读",
    "论文",
    "文章",
    "关联",
    "映射",
    "对照",
    "原书",
    "教材",
    "书籍",
    "印证",
    "反驳",
    "修正",
    "对比",
    "归档",
    "入库",
    "拆解",
)


def _is_mapping_or_analysis_turn(
    question: str, attachments: List[Dict[str, str]]
) -> bool:
    """判断当前轮是否属于文献映射/内容分析场景，以便自动补充权威书籍与论文锚点."""
    if attachments:
        return True
    q = (question or "").strip()
    if len(q) >= 260:
        return True
    return any(cue in q for cue in ANALYSIS_OR_MAPPING_CUES)


class _KbActionStreamFilter:
    """流式无闪烁剥离 <kb_action>...</kb_action> 标签并安全解析结构化写入提议."""

    _OPEN_PREFIX = "<kb_action"
    _CLOSE_TAG = "</kb_action>"

    def __init__(self) -> None:
        self._in_tag: bool = False
        self._pending: str = ""
        self._current_block: List[str] = []
        self._raw_blocks: List[str] = []
        self._clean_parts: List[str] = []

    def feed(self, text: str) -> str:
        if not text:
            return ""
        self._pending += text
        out: List[str] = []

        while self._pending:
            if not self._in_tag:
                lower = self._pending.lower()
                idx = lower.find(self._OPEN_PREFIX)
                if idx != -1:
                    if idx > 0:
                        out.append(self._pending[:idx])
                    gt = self._pending.find(">", idx)
                    if gt != -1:
                        self._in_tag = True
                        self._current_block = []
                        self._pending = self._pending[gt + 1 :]
                        continue
                    # 等待起始标签的 ">" 到达
                    self._pending = self._pending[idx:]
                    break

                # 检查末尾是否恰好是不完整的 "<kb_action" 前缀
                last_lt = self._pending.rfind("<")
                if last_lt != -1:
                    tail = self._pending[last_lt:].lower()
                    if self._OPEN_PREFIX.startswith(tail):
                        if last_lt > 0:
                            out.append(self._pending[:last_lt])
                        self._pending = self._pending[last_lt:]
                        break

                out.append(self._pending)
                self._pending = ""
                break
            else:
                lower = self._pending.lower()
                end_idx = lower.find(self._CLOSE_TAG)
                if end_idx != -1:
                    self._current_block.append(self._pending[:end_idx])
                    self._raw_blocks.append("".join(self._current_block))
                    self._current_block = []
                    self._in_tag = False
                    self._pending = self._pending[end_idx + len(self._CLOSE_TAG) :]
                    continue

                keep_tail = len(self._CLOSE_TAG) - 1
                if len(self._pending) > keep_tail:
                    self._current_block.append(self._pending[:-keep_tail])
                    self._pending = self._pending[-keep_tail:]
                break

        emitted = "".join(out)
        if emitted:
            self._clean_parts.append(emitted)
        return emitted

    def flush(self) -> str:
        emitted = ""
        if not self._in_tag and self._pending:
            if not self._pending.lower().startswith(self._OPEN_PREFIX):
                emitted = self._pending
                self._clean_parts.append(emitted)
        self._pending = ""
        self._current_block = []
        self._in_tag = False
        return emitted

    @property
    def clean_text(self) -> str:
        return "".join(self._clean_parts)

    @staticmethod
    def _strip_code_fence(raw: str) -> str:
        s = raw.strip()
        m = re.match(r"^```(?:json|JSON)?\s*\n([\s\S]*?)\n```\s*$", s)
        if m:
            return m.group(1).strip()
        if s.startswith("```") and s.endswith("```"):
            inner = s[3:-3].strip()
            if inner.lower().startswith("json"):
                inner = inner[4:].strip()
            return inner
        return s

    def parse_actions(self) -> List[Dict[str, Any]]:
        actions: List[Dict[str, Any]] = []
        for raw in self._raw_blocks:
            cleaned = self._strip_code_fence(raw)
            if not cleaned:
                continue
            parsed: Any = None
            try:
                parsed = json.loads(cleaned)
            except json.JSONDecodeError:
                match = re.search(r"\{[\s\S]*\}", cleaned)
                if match:
                    try:
                        parsed = json.loads(match.group(0))
                    except json.JSONDecodeError:
                        parsed = None
            if parsed is None:
                continue

            objs = parsed if isinstance(parsed, list) else [parsed]
            for obj in objs:
                if not isinstance(obj, dict):
                    continue
                action_type = str(obj.get("type") or "append").strip().lower()
                if action_type not in {"create", "append", "overwrite"}:
                    action_type = "append"

                folder = str(obj.get("folder") or "10-internal").strip().replace("\\", "/").strip("/")
                path = str(obj.get("path") or "").strip().replace("\\", "/").lstrip("/")

                # 严禁生成指向 00-public/ 的写入提议
                if folder == "00-public" or folder.startswith("00-public/"):
                    continue
                if path == "00-public" or path.startswith("00-public/"):
                    continue
                if folder.split("/", 1)[0] not in INTERNAL_SECTIONS:
                    folder = "10-internal"
                if path and path.split("/", 1)[0] not in INTERNAL_SECTIONS:
                    continue

                content = str(obj.get("content") or "").strip()
                if not content:
                    continue

                title = str(obj.get("title") or "").strip()
                summary = str(obj.get("summary") or "").strip()
                raw_tags = obj.get("tags")
                if isinstance(raw_tags, list):
                    tags = [str(t).strip() for t in raw_tags if str(t).strip()]
                elif isinstance(raw_tags, str) and raw_tags.strip():
                    tags = [t.strip() for t in raw_tags.split(",") if t.strip()]
                else:
                    tags = []

                actions.append(
                    {
                        "actionId": f"act_{len(actions) + 1}",
                        "type": action_type,
                        "folder": folder,
                        "path": path,
                        "title": title,
                        "summary": summary,
                        "tags": tags,
                        "content": content,
                        "status": "pending",
                        "appliedPath": "",
                    }
                )
        return actions


@router.get("/models")
async def api_list_models() -> Any:
    cfg = load_config()
    return await async_list_models(cfg)


@router.post("/llm/test")
async def api_llm_test(req: Optional[LLMTestRequest] = Body(default=None)) -> Any:
    cfg = load_config()
    chosen_model = (req.model.strip() if req and req.model else "") or cfg.llm_model
    try:
        reply = await async_chat_complete(
            cfg,
            messages=[{"role": "user", "content": "请仅回复：OK"}],
            model=chosen_model,
            temperature=0.0,
        )
        return {"ok": True, "model": chosen_model, "reply": reply.strip()}
    except LLMClientError as exc:
        return JSONResponse({"error": str(exc)}, status_code=502)


@router.post("/chat/stream")
async def api_chat_stream(req: ChatStreamRequest) -> StreamingResponse:
    """异步 SSE 流式问答：支持全库 AI 路由(kb)、极速本地 BM25(bm25)、单篇伴读(doc)、会话持久化与 <kb_action> 知识沉淀."""

    async def event_generator() -> AsyncGenerator[str, None]:
        cfg = load_config()
        session_id = (req.sessionId or "").strip()
        mode = (req.mode or "kb").strip().lower()
        chosen_model = (req.model or "").strip() or cfg.llm_model
        question = (req.question or "").strip()
        current_path = (req.currentPath or "").strip()
        bound_doc_path = (req.boundDocPath or "").strip() or (
            current_path if mode == "doc" else ""
        )
        selected_quote = (req.selectedQuote or "").strip()
        raw_attachments = req.attachments if isinstance(req.attachments, list) else []
        attachments_clean: List[Dict[str, Any]] = []
        for att in raw_attachments[:8]:
            name = (getattr(att, "name", "") or "").strip()[:160]
            text = (getattr(att, "text", "") or "").strip()
            if not name:
                continue
            attachments_clean.append(
                {
                    "name": name,
                    "text": text[:12000],
                    "charCount": len(text),
                }
            )
        if not question and attachments_clean:
            names_preview = "、".join(a["name"] for a in attachments_clean[:3])
            question = (
                f"请帮我分析整理上传的资料（{names_preview}），"
                "提取核心工程结论与参数，如值得沉淀请自动分类并生成知识库写入提议。"
            )
        history = req.history if isinstance(req.history, list) else []
        enable_kb_write = bool(req.enableKbWrite)

        if not question:
            yield _sse_event("error", {"message": "请输入问题或上传附件"})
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
            # 1. 自动绑定/创建 SQLite 会话，并在首条事件推送 session 元数据
            detail = CHAT_STORE.get_session_detail(session_id) if session_id else None
            db_messages: List[Dict[str, Any]] = []
            if not detail:
                session_dict = CHAT_STORE.create_session(
                    title=question[:28].strip() or "新对话",
                    mode=mode,
                    model=chosen_model,
                    bound_doc_path=bound_doc_path,
                )
                session_id = session_dict["id"]
            else:
                session_dict = detail["session"]
                db_messages = detail["messages"]
                update_kwargs: Dict[str, Any] = {}
                if session_dict["title"] == "新对话" and session_dict["messageCount"] == 0:
                    update_kwargs["title"] = question[:28].strip() or "新对话"
                if chosen_model and session_dict.get("model") != chosen_model:
                    update_kwargs["model"] = chosen_model
                if mode and session_dict.get("mode") != mode:
                    update_kwargs["mode"] = mode
                if bound_doc_path and session_dict.get("boundDocPath") != bound_doc_path:
                    update_kwargs["bound_doc_path"] = bound_doc_path
                if update_kwargs:
                    updated = CHAT_STORE.update_session(session_id, **update_kwargs)
                    if updated:
                        session_dict = updated

            yield _sse_event("session", {"session": session_dict})

            if db_messages:
                rebuilt_history: List[Dict[str, Any]] = []
                for m in db_messages[-8:]:
                    msg_content = str(m.get("content") or "")
                    msg_atts = m.get("attachments") or []
                    if m.get("role") == "user" and isinstance(msg_atts, list) and msg_atts:
                        att_snippets = []
                        for att in msg_atts[:4]:
                            aname = str(att.get("name") or "附件")
                            atext = str(att.get("text") or "")[:2500]
                            if atext:
                                att_snippets.append(f"[历史附件：{aname}]\n{atext}")
                        if att_snippets:
                            msg_content = f"{msg_content}\n\n" + "\n\n".join(att_snippets)
                    rebuilt_history.append({"role": m["role"], "content": msg_content})
                history = rebuilt_history

            user_msg = CHAT_STORE.append_message(
                session_id=session_id,
                role="user",
                content=question,
                selected_quote=selected_quote,
                attachments=attachments_clean,
                model=chosen_model,
            )
            user_msg_id = int(user_msg["id"])

            KB.refresh()
            selected_paths: List[str] = []
            retrieval_query = question
            if attachments_clean:
                att_hint = " ".join(
                    f"{a['name']} {a['text'][:400]}" for a in attachments_clean[:3]
                )
                retrieval_query = f"{question}\n{att_hint}"[:1600]

            if mode == "doc" and current_path and current_path in KB.docs:
                selected_paths = [current_path]
                yield _sse_event("status", {"stage": "reading", "message": "正在结合当前文档思考…"})
            elif mode == "bm25":
                yield _sse_event(
                    "status",
                    {"stage": "routing", "message": "正在检索全库相关笔记…"},
                )
                bm25_hits = KB.search(retrieval_query, limit=5)
                selected_paths = [h["path"] for h in bm25_hits]
                if not selected_paths and current_path in KB.docs:
                    selected_paths = [current_path]
            else:
                yield _sse_event(
                    "status",
                    {"stage": "routing", "message": "正在智能检索全库相关笔记…"},
                )
                bm25_hits = KB.search(retrieval_query, limit=5)
                fallback_paths = [h["path"] for h in bm25_hits]
                selected_paths = await async_route_relevant_docs(
                    cfg=cfg,
                    question=retrieval_query,
                    index_text=KB.build_compact_router_index(retrieval_query, max_chars=16000),
                    valid_paths=list(KB.docs.keys()),
                    fallback_paths=fallback_paths,
                    max_docs=5,
                    model=chosen_model,
                )
                if not selected_paths and current_path in KB.docs:
                    selected_paths = [current_path]

            if mode != "doc" and _is_mapping_or_analysis_turn(question, attachments_clean):
                anchor_candidates = KB.find_anchor_candidates(
                    retrieval_query,
                    limit=6,
                    exclude_path=current_path if mode == "doc" else "",
                )
                anchor_paths: List[str] = []
                for cand in anchor_candidates or []:
                    if isinstance(cand, dict):
                        cand_path = str(cand.get("path") or cand.get("rel_path") or "").strip()
                    else:
                        cand_path = str(cand or "").strip()
                    if cand_path and cand_path in KB.docs and cand_path not in anchor_paths:
                        anchor_paths.append(cand_path)
                prioritized_anchor_paths = (
                    [p for p in anchor_paths if p.startswith("30-references/")]
                    + [p for p in anchor_paths if p.startswith("00-public/")]
                    + [
                        p
                        for p in anchor_paths
                        if not p.startswith(("30-references/", "00-public/"))
                    ]
                )
                max_total = 7
                merged_paths: List[str] = []
                for p in list(selected_paths) + prioritized_anchor_paths:
                    if p and p not in merged_paths:
                        merged_paths.append(p)
                    if len(merged_paths) >= max_total:
                        break
                selected_paths = merged_paths

            sources_meta: List[Dict[str, str]] = []
            context_blocks: List[str] = []
            total_chars = 0
            excerpt_query = retrieval_query[:1200] if mode != "doc" else question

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
                excerpt = KB.smart_excerpt(p, excerpt_query, budget_chars=doc_budget)
                total_chars += len(excerpt)
                if rec.section == "30-references":
                    scope_label = "书籍/文献锚点"
                elif rec.scope == "internal":
                    scope_label = "内部业务"
                else:
                    scope_label = "公开机理"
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
                "3. 回答结构清晰、直击工程要点，必要时使用 Markdown 表格或公式。\n"
                "4. 当用户分享文章/论文/附件，或要求分析、整理、对比工程内容时，主动将其核心论点与检索到的权威书籍章节（`30-references/`）、公开机理文档（`00-public/`）及已有论文交叉核对映射：\n"
                "   - **库内已核验锚点**：必须来自下方检索到的真实文档，使用 `[[文档标题#小节]]` 或 `[[文档标题#p.N]]` 标注（其中 `p.N` 必须逐字来自检索文本），并用关系标签标明 `[印证]` / `[补充拓展]` / `[修正/反例]` / `[工程落地]` / `[对比]` / `[引用参数]`；\n"
                "   - **外部未入库文献线索**：若需提及库外经典书籍或论文，只作为线索列出，严禁编造其章节号或页码。\n"
                "   普通简短的日常/概念问答保持简洁，无需强行套用映射流程。"
            )
            if enable_kb_write:
                internal_catalog = _build_internal_kb_catalog(max_chars=2500)
                system_prompt += (
                    "\n\n【对话驱动知识库自动分类与沉淀协议】\n"
                    "当用户在对话中提供了公司内部业务口径、评审结论、测试阈值、项目实验记录、上传了待整理的内部文档/表格，"
                    "或者明确要求“记下来/整理存库/补充到笔记”时，请自动完成分类与结构化整理并触发写入提议（纯通用原理闲聊问答绝对不要滥发写入提议）：\n"
                    "1. 请先用清晰自然的 Markdown 回答用户。\n"
                    "2. 然后在回答**最末尾**附带 1 个（或按需多个）`<kb_action>JSON对象</kb_action>` 标签，JSON 格式严格为：\n"
                    '   `{"type": "append" | "create", "folder": "10-internal" | "20-projects" | "30-references" | "99-inbox", '
                    '"path": "10-internal/目标已有文件.md (type为append时必填)", '
                    '"title": "笔记或追加小节标题", "summary": "一句话摘要", '
                    '"tags": ["标签1", "标签2"], "content": "规范的 Markdown 正文，可含表格、公式及 [[关联文档标题]] 双链"}`\n'
                    "3. **目录自动分类准则（无需向用户反问存哪里，直接自主判断）**：\n"
                    "   - `10-internal`：长期复用的公司内部标准、工艺参数窗口、测试与仿真口径、设备/MES/系统字典、术语缩写、公开机理的内部补充；\n"
                    "   - `20-projects`：带具体电芯型号/课题名/批次的实验数据、评审纪要、阶段总结、失效分析排查记录；\n"
                    "   - `30-references`：外部电化学/电池工程教材专著章节摘录、学术论文精读、国标/行标/国际标准条款笔记（请在正文中保留书名/期刊、作者、章节/页码或 DOI 出处）；\n"
                    "   - `99-inbox`：一时难以归类的临时想法或零散碎片。\n"
                    "4. 优先对比下方【现有内部笔记目录】：若主题契合已有内部笔记，优先使用 `\"type\": \"append\"` 增量追加到该 `path`；"
                    "若是全新课题或业务模块则使用 `\"type\": \"create\"`。\n"
                    "5. 严禁针对 `00-public/` 公开原理区发起任何写入提议。\n"
                    "6. 当归档文章、论文、读书笔记或实验记录时，请在 `content` 末尾附加 `## 权威知识映射` 小节，并严格使用统一 Markdown 条目语法：\n"
                    "   `- **[关系标签]** [[目标文档标题#小节或p.N|可选显示名]]（p.N）：一句话说明映射依据。`\n"
                    "   其中关系标签取 `[印证]` / `[补充拓展]` / `[修正/反例]` / `[工程落地]` / `[对比]` / `[引用参数]`，`p.N` 必须与检索文本逐字一致。\n"
                    "   仅当该文章高度依赖某本尚未入库的经典书籍/论文时，可在回答末尾额外附带第二个 `<kb_action>`，提议在 `30-references/` 新建一个轻量锚点占位卡片（anchor stub）。\n\n"
                    f"【现有内部笔记目录】\n{internal_catalog}"
                )

            context_text = (
                "\n\n".join(context_blocks)
                if context_blocks
                else "（当前未命中特定知识库文档，请基于通用电芯工程原理回答并提示用户补充笔记）"
            )

            messages: List[Dict[str, str]] = [{"role": "system", "content": system_prompt}]
            cleaned_hist: List[Dict[str, str]] = []
            for h in history[-8:]:
                role = h.get("role")
                content = h.get("content")
                if role in {"user", "assistant"} and isinstance(content, str) and content.strip():
                    text_val = content[:3000]
                    # 防止上一轮用户中途停止生成导致连续两条同角色消息（deepseek-reasoner 强制要求 user/assistant 交替）
                    if cleaned_hist and cleaned_hist[-1]["role"] == role:
                        cleaned_hist[-1]["content"] += f"\n\n{text_val}"
                    else:
                        cleaned_hist.append({"role": role, "content": text_val})
            if cleaned_hist and cleaned_hist[-1]["role"] == "user":
                cleaned_hist.pop()
            if cleaned_hist and cleaned_hist[0]["role"] == "assistant":
                cleaned_hist.pop(0)
            messages.extend(cleaned_hist)

            user_parts = [f"【知识库参考文档】\n{context_text}"]
            if selected_quote:
                user_parts.append(f"【用户划选重点段落】\n{selected_quote[:4000]}")
            if attachments_clean:
                att_blocks: List[str] = []
                att_budget = 28000
                for att in attachments_clean:
                    if att_budget <= 0:
                        break
                    body = att["text"][: min(12000, att_budget)]
                    att_budget -= len(body)
                    att_blocks.append(f"--- 附件：{att['name']} ---\n{body}")
                if att_blocks:
                    user_parts.append(
                        "【用户上传的附件原文】\n" + "\n\n".join(att_blocks)
                    )
            user_parts.append(f"【用户问题】\n{question}")

            messages.append({"role": "user", "content": "\n\n".join(user_parts)})

            action_filter = _KbActionStreamFilter()
            reasoning_parts: List[str] = []
            reasoning_start: Optional[float] = None
            reasoning_end: Optional[float] = None
            saw_first_delta = False

            async for chunk in async_chat_stream(cfg, messages, model=chosen_model):
                ctype = chunk.get("type")
                ctext = str(chunk.get("content") or "")
                if ctype == "reasoning":
                    if reasoning_start is None:
                        reasoning_start = time.monotonic()
                    reasoning_end = time.monotonic()
                    reasoning_parts.append(ctext)
                    yield _sse_event("reasoning", {"content": ctext})
                elif ctype == "delta":
                    if reasoning_start is not None and not saw_first_delta:
                        reasoning_end = time.monotonic()
                        saw_first_delta = True
                    visible = action_filter.feed(ctext)
                    if visible:
                        yield _sse_event("delta", {"content": visible})

            trailing = action_filter.flush()
            if trailing:
                yield _sse_event("delta", {"content": trailing})

            reasoning_sec = (
                round(max(0.0, reasoning_end - reasoning_start), 1)
                if (reasoning_start is not None and reasoning_end is not None)
                else 0.0
            )
            kb_actions = action_filter.parse_actions()
            if kb_actions:
                yield _sse_event("kb_actions", {"actions": kb_actions})

            clean_content = action_filter.clean_text.rstrip()
            asst_msg = CHAT_STORE.append_message(
                session_id=session_id,
                role="assistant",
                content=clean_content,
                reasoning="".join(reasoning_parts),
                reasoning_sec=reasoning_sec,
                sources=sources_meta,
                kb_actions=kb_actions,
                model=chosen_model,
            )
            asst_msg_id = int(asst_msg["id"])

            latest_detail = CHAT_STORE.get_session_detail(session_id)
            updated_session = latest_detail["session"] if latest_detail else session_dict

            yield _sse_event(
                "done",
                {
                    "ok": True,
                    "session": updated_session,
                    "userMessageId": user_msg_id,
                    "assistantMessageId": asst_msg_id,
                    "reasoningSec": reasoning_sec,
                },
            )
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
        chosen_model = (req.model or "").strip() or cfg.llm_model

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
            async for chunk in async_chat_stream(cfg, messages, model=chosen_model):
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
