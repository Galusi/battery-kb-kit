"""标准 MCP（Model Context Protocol, JSON-RPC 2.0）核心分发器 v2.

同时被以下两种形态复用：
1. mcp_server.py       -> OpenCode `type: "local"` (Stdio 传输，无需常驻 Web 服务)
2. backend/routers/mcp -> OpenCode `type: "remote"` (Streamable HTTP 传输)

安全铁律：所有写操作强制锁定在 10-internal / 20-projects / 30-references / 99-inbox，代码层禁止改写 00-public。
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from kb_engine import KnowledgeBaseEngine

SUPPORTED_VERSIONS = {"2025-06-18", "2025-03-26", "2024-11-05"}
WRITABLE_ROOTS = ("10-internal/", "20-projects/", "30-references/", "99-inbox/")

SERVER_INFO = {
    "name": "cell-kb-mcp",
    "version": "2.0.0",
}

TOOLS_SCHEMA: List[Dict[str, Any]] = [
    {
        "name": "kb_get_index",
        "description": (
            "获取电芯研发知识库的精简总索引（INDEX.md），包含所有公开电芯机理文档与公司内部业务笔记的路径、标题、别名与一句话摘要。"
            "在开始查资料或写入新笔记前，建议先调用本工具了解全库结构并防重复。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
    },
    {
        "name": "kb_search",
        "description": "按关键词、专业缩写（如 NP比、HPPC、EIS、析锂、K值、BMS）全文检索知识库，返回按相关性排序的文档列表与正文片段。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "搜索关键词或专业术语"},
                "scope": {
                    "type": "string",
                    "enum": ["all", "public", "internal"],
                    "description": "检索范围：all（全部，默认）、public（公开机理）、internal（仅内部业务）",
                },
                "limit": {
                    "type": "integer",
                    "description": "最多返回条数（默认 8，最大 20）",
                },
            },
            "required": ["query"],
            "additionalProperties": False,
        },
    },
    {
        "name": "kb_read_doc",
        "description": "读取指定路径知识库文档的完整 Markdown 内容、元数据与反向链接。path 可直接传索引中的相对路径，也支持传 [[双链]] 标题/别名自动解析。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "文档相对路径（如 00-public/04-测试验证与BMS参数体系/BMS核心交互参数体系全解.md）或文档标题/别名",
                }
            },
            "required": ["path"],
            "additionalProperties": False,
        },
    },
    {
        "name": "kb_resolve_link",
        "description": "将文档标题、别名或 [[双链]] 名称解析为知识库精确相对路径。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "target": {"type": "string", "description": "文档标题、文件名或别名"}
            },
            "required": ["target"],
            "additionalProperties": False,
        },
    },
    {
        "name": "kb_create_note",
        "description": (
            "在公司本地内部区新建一篇标准 Markdown 笔记（带 YAML frontmatter 并自动刷新 INDEX.md）。"
            "仅允许写入 10-internal、20-projects、30-references 或 99-inbox，禁止写入 00-public。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "folder": {
                    "type": "string",
                    "description": "目标内部目录（10-internal、20-projects、30-references 或 99-inbox，支持子目录如 20-projects/课题A）",
                },
                "title": {"type": "string", "description": "笔记标题（同时作为文件名）"},
                "summary": {"type": "string", "description": "一句话摘要，供后续检索路由"},
                "tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "标签列表",
                },
                "body": {
                    "type": "string",
                    "description": "Markdown 正文内容（建议包含关联的 [[双链]]）",
                },
            },
            "required": ["folder", "title", "body"],
            "additionalProperties": False,
        },
    },
    {
        "name": "kb_append_section",
        "description": (
            "向一篇已有的内部笔记末尾安全追加新章节或条目（只追加不覆盖，自动保留修改前历史快照）。"
            "仅允许操作 10-internal/、20-projects/、30-references/、99-inbox/ 下的笔记。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "内部笔记相对路径或标题（如 10-internal/内部术语与缩写词典.md）",
                },
                "heading": {
                    "type": "string",
                    "description": "可选的小节标题（若传入则自动以 ## 开头插入）",
                },
                "content": {
                    "type": "string",
                    "description": "要追加的 Markdown 正文或表格行",
                },
            },
            "required": ["path", "content"],
            "additionalProperties": False,
        },
    },
    {
        "name": "kb_edit_note",
        "description": (
            "对已有内部笔记执行精确局部替换（要求 old_text 在原文中唯一匹配，修改前自动保存历史快照）。"
            "仅允许操作 10-internal/、20-projects/、30-references/、99-inbox/ 下的笔记。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "内部笔记相对路径或标题"},
                "old_text": {"type": "string", "description": "原文中需要被替换的精确片段（须唯一）"},
                "new_text": {"type": "string", "description": "替换后的新片段"},
            },
            "required": ["path", "old_text", "new_text"],
            "additionalProperties": False,
        },
    },
    {
        "name": "kb_rename_note",
        "description": (
            "安全重命名或移动一篇内部笔记，并自动重构所有内部笔记中指向该文档的 [[双链]]。"
            "仅允许操作 10-internal/、20-projects/、30-references/、99-inbox/，禁止操作 00-public/。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "old_path": {
                    "type": "string",
                    "description": "原内部笔记相对路径或标题/别名",
                },
                "new_folder": {
                    "type": "string",
                    "description": "目标内部目录（10-internal、20-projects、30-references 或 99-inbox，支持子目录如 20-projects/课题A）",
                },
                "new_title": {
                    "type": "string",
                    "description": "新笔记标题（同步更新文件名、YAML title、正文首标题与内部双链）",
                },
            },
            "required": ["old_path", "new_folder", "new_title"],
            "additionalProperties": False,
        },
    },
    {
        "name": "kb_list_history",
        "description": "查看指定内部笔记的本地历史版本快照列表（自动保存于 kb/.history/，最多保留最近 20 个版本）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "内部笔记相对路径或标题/别名",
                }
            },
            "required": ["path"],
            "additionalProperties": False,
        },
    },
]


def _ensure_writable(rel_path: str) -> None:
    clean = rel_path.strip().replace("\\", "/").lstrip("/")
    if not clean.startswith(WRITABLE_ROOTS):
        raise PermissionError(
            f"安全红线拦截：MCP 禁止写入公开区或越界路径 ({clean})，"
            "仅允许写入 10-internal/、20-projects/、30-references/、99-inbox/。"
        )


def _text_result(text: str, is_error: bool = False) -> Dict[str, Any]:
    res: Dict[str, Any] = {
        "content": [{"type": "text", "text": text}],
    }
    if is_error:
        res["isError"] = True
    return res


def _execute_tool(kb: KnowledgeBaseEngine, name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    kb.refresh()

    if name == "kb_get_index":
        return _text_result(kb.get_index_text())

    if name == "kb_search":
        q = str(args.get("query") or "").strip()
        scope = str(args.get("scope") or "all")
        limit = max(1, min(int(args.get("limit") or 8), 20))
        hits = kb.search(q, limit=limit, scope=scope)
        if not hits:
            return _text_result(f"未检索到与「{q}」相关的文档。")
        lines = [f"检索「{q}」命中 {len(hits)} 篇（scope={scope}）：\n"]
        for i, h in enumerate(hits, 1):
            lines.append(
                f"{i}. **{h['title']}** (`{h['path']}`, {h['scope']}, score={h['score']})\n"
                f"   摘要/片段：{h['snippet'] or h['summary']}"
            )
        return _text_result("\n".join(lines))

    if name == "kb_resolve_link":
        target = str(args.get("target") or "").strip()
        resolved = kb.resolve_wikilink(target)
        if not resolved:
            return _text_result(f"未找到与「{target}」匹配的文档。")
        return _text_result(resolved)

    if name == "kb_read_doc":
        raw_path = str(args.get("path") or "").strip()
        rel = raw_path if raw_path in kb.docs else (kb.resolve_wikilink(raw_path) or "")
        doc = kb.get_doc(rel) if rel else None
        if not doc:
            return _text_result(f"未找到文档：{raw_path}", is_error=True)
        bl_lines = ""
        if doc["backlinks"]:
            bl_items = "\n".join(f"- [[{b['title']}]] (`{b['path']}`)" for b in doc["backlinks"])
            bl_lines = f"\n\n---\n### 反向链接（引用了本文的笔记）\n{bl_items}"
        header = (
            f"<!-- path: {doc['path']} | scope: {doc['scope']} | updated: {doc['updated']} "
            f"| historyCount: {doc.get('historyCount', 0)} -->\n"
        )
        return _text_result(header + doc["raw"] + bl_lines)

    if name == "kb_create_note":
        folder = str(args.get("folder") or "10-internal").strip().strip("/")
        _ensure_writable(f"{folder}/placeholder.md")
        title = str(args.get("title") or "").strip()
        summary = str(args.get("summary") or "").strip()
        tags = args.get("tags") if isinstance(args.get("tags"), list) else []
        body = str(args.get("body") or "")
        if not title:
            return _text_result("title 不能为空", is_error=True)
        doc = kb.create_doc(
            folder=folder,
            filename=title,
            title=title,
            summary=summary,
            tags=[str(t) for t in tags],
            body=body,
        )
        return _text_result(
            f"已创建内部笔记：`{doc['path']}`（已自动刷新 INDEX.md，受 .gitignore 保护）"
        )

    if name == "kb_append_section":
        raw_path = str(args.get("path") or "").strip()
        rel = raw_path if raw_path in kb.docs else (kb.resolve_wikilink(raw_path) or raw_path)
        _ensure_writable(rel)
        doc = kb.get_doc(rel)
        if not doc:
            return _text_result(f"未找到内部笔记：{raw_path}", is_error=True)
        heading = str(args.get("heading") or "").strip()
        addition = str(args.get("content") or "").strip()
        if not addition:
            return _text_result("content 不能为空", is_error=True)
        block = f"## {heading}\n\n{addition}" if heading else addition
        saved = kb.save_doc(rel, block, mode="append")
        return _text_result(
            f"已安全追加至 `{saved['path']}`（原版本已备份至 .history，INDEX.md 已更新）"
        )

    if name == "kb_edit_note":
        raw_path = str(args.get("path") or "").strip()
        rel = raw_path if raw_path in kb.docs else (kb.resolve_wikilink(raw_path) or raw_path)
        _ensure_writable(rel)
        doc = kb.get_doc(rel)
        if not doc:
            return _text_result(f"未找到内部笔记：{raw_path}", is_error=True)
        old_text = str(args.get("old_text") or "")
        new_text = str(args.get("new_text") or "")
        if not old_text:
            return _text_result("old_text 不能为空", is_error=True)
        count = doc["raw"].count(old_text)
        if count == 0:
            return _text_result("未在原文中找到匹配的 old_text，未做任何修改。", is_error=True)
        if count > 1:
            return _text_result(
                f"old_text 在原文中出现 {count} 次，请补充更多上下文确保唯一匹配。", is_error=True
            )
        updated_raw = doc["raw"].replace(old_text, new_text, 1)
        saved = kb.save_doc(rel, updated_raw)
        return _text_result(f"已精确更新 `{saved['path']}`（原版本已备份至 .history，INDEX.md 已刷新）")

    if name == "kb_rename_note":
        raw_old = str(args.get("old_path") or "").strip()
        rel = raw_old if raw_old in kb.docs else (kb.resolve_wikilink(raw_old) or raw_old)
        _ensure_writable(rel)
        new_folder = str(args.get("new_folder") or "").strip().strip("/")
        _ensure_writable(f"{new_folder}/placeholder.md")
        new_title = str(args.get("new_title") or "").strip()
        if not new_title:
            return _text_result("new_title 不能为空", is_error=True)
        new_doc, updated_count = kb.rename_doc(rel, new_folder, new_title)
        return _text_result(
            f"已将 `{rel}` 重命名/移动为 `{new_doc['path']}`，"
            f"并自动更新了 {updated_count} 篇内部笔记中的 [[双链]]（原版本已备份至 .history）。"
        )

    if name == "kb_list_history":
        raw_path = str(args.get("path") or "").strip()
        rel = raw_path if raw_path in kb.docs else (kb.resolve_wikilink(raw_path) or raw_path)
        snaps = kb.list_history(rel)
        if not snaps:
            return _text_result(f"`{rel}` 暂无本地历史快照。")
        lines = [f"`{rel}` 共有 {len(snaps)} 个本地历史快照（最新优先）：\n"]
        for i, snap in enumerate(snaps, 1):
            lines.append(
                f"{i}. id=`{snap['id']}` | 时间：{snap['createdAt']} | 大小：{snap['size']} bytes"
            )
        return _text_result("\n".join(lines))

    return _text_result(f"未知工具：{name}", is_error=True)


def handle_mcp_message(
    kb: KnowledgeBaseEngine, payload: Dict[str, Any]
) -> Tuple[Optional[Dict[str, Any]], int]:
    """处理单条 JSON-RPC 2.0 MCP 消息；返回 (响应体或 None, HTTP 状态码)."""
    req_id = payload.get("id")
    method = payload.get("method")
    params = payload.get("params") or {}

    # JSON-RPC Notification（无 id，无需响应）
    if req_id is None and isinstance(method, str) and method.startswith("notifications/"):
        return None, 202

    def ok(result: Any) -> Tuple[Dict[str, Any], int]:
        return {"jsonrpc": "2.0", "id": req_id, "result": result}, 200

    def err(code: int, message: str) -> Tuple[Dict[str, Any], int]:
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}, 200

    if method == "initialize":
        client_ver = str(params.get("protocolVersion") or "2025-03-26")
        chosen_ver = client_ver if client_ver in SUPPORTED_VERSIONS else "2025-03-26"
        return ok(
            {
                "protocolVersion": chosen_ver,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": SERVER_INFO,
                "instructions": (
                    "CELL·KB v2 电芯研发知识库 MCP：优先调用 kb_get_index 或 kb_search 定位文档再 kb_read_doc；"
                    "沉淀内部业务结论或踩坑口径时，请写入 10-internal / 20-projects / 30-references / 99-inbox（优先用 kb_append_section 增量追加，支持 kb_rename_note 自动重构双链与 kb_list_history 查看快照）。"
                ),
            }
        )

    if method == "ping":
        return ok({})

    if method == "tools/list":
        return ok({"tools": TOOLS_SCHEMA})

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        arguments = params.get("arguments") or {}
        try:
            result = _execute_tool(kb, tool_name, arguments)
            return ok(result)
        except PermissionError as exc:
            return ok(_text_result(str(exc), is_error=True))
        except Exception as exc:
            return ok(_text_result(f"工具执行失败：{exc}", is_error=True))

    return err(-32601, f"Unsupported MCP method: {method}")


def handle_mcp_payload(
    kb: KnowledgeBaseEngine, payload: Any
) -> Tuple[Optional[Any], int]:
    """统一处理单条 JSON-RPC 对象或 JSON-RPC 2.0 批量数组请求."""
    if isinstance(payload, dict):
        return handle_mcp_message(kb, payload)

    if isinstance(payload, list):
        if not payload:
            return (
                {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32600, "message": "Invalid Request: empty batch"},
                },
                200,
            )
        responses: List[Dict[str, Any]] = []
        for item in payload:
            if not isinstance(item, dict):
                responses.append(
                    {
                        "jsonrpc": "2.0",
                        "id": None,
                        "error": {"code": -32600, "message": "Invalid Request"},
                    }
                )
                continue
            resp_obj, _ = handle_mcp_message(kb, item)
            if resp_obj is not None:
                responses.append(resp_obj)
        if not responses:
            return None, 202
        return responses, 200

    return (
        {
            "jsonrpc": "2.0",
            "id": None,
            "error": {"code": -32600, "message": "Invalid Request"},
        },
        200,
    )
