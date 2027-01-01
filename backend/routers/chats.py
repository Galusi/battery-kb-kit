"""CELL·KB v2.1 本地会话持久化与 AI 知识写入卡片应用路由."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Query
from fastapi.responses import JSONResponse

from backend.routers import CHAT_STORE, KB
from backend.schemas import (
    ApplyKbActionRequest,
    CreateChatSessionRequest,
    UpdateChatSessionRequest,
)
from kb_engine import INTERNAL_SECTIONS, _has_hidden_part, _is_internal_rel, _is_public_rel

router = APIRouter(prefix="/api/chats", tags=["chats"])


def _err(message: str, status_code: int = 400) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status_code)


def _normalize_rel(raw: str) -> str:
    return (raw or "").strip().replace("\\", "/").lstrip("/")


def _validate_internal_folder(folder: str) -> str:
    clean = _normalize_rel(folder).rstrip("/") or "10-internal"
    if _has_hidden_part(clean) or ".." in clean.split("/"):
        raise PermissionError("安全拦截：目标目录包含非法或隐藏路径。")
    if _is_public_rel(clean):
        raise PermissionError("安全拦截：严禁通过 AI 卡片写入公开原理区 00-public/。")
    top = clean.split("/", 1)[0]
    if top not in INTERNAL_SECTIONS:
        raise PermissionError(
            "安全拦截：目标目录必须位于 10-internal/、20-projects/、30-references/ 或 99-inbox/。"
        )
    return clean


def _validate_internal_path(raw_path: str) -> str:
    clean = _normalize_rel(raw_path)
    if not clean:
        raise ValueError("目标路径不能为空")
    if _has_hidden_part(clean) or ".." in clean.split("/"):
        raise PermissionError("安全拦截：目标路径包含非法或隐藏目录。")
    if _is_public_rel(clean):
        raise PermissionError("安全拦截：严禁通过 AI 卡片写入公开原理区 00-public/。")
    target = KB._safe_path(clean)
    normalized = target.relative_to(KB.kb_dir).as_posix()
    if _is_public_rel(normalized) or not _is_internal_rel(normalized):
        raise PermissionError(
            "安全拦截：目标路径必须位于 10-internal/、20-projects/、30-references/ 或 99-inbox/。"
        )
    return normalized


def _sanitize_md_filename(name: str, fallback: str = "AI沉淀笔记") -> str:
    safe_name = re.sub(r'[<>:"/\\|?*]+', "-", (name or "").strip() or fallback).strip()
    if not safe_name:
        safe_name = fallback
    if not safe_name.endswith(".md"):
        safe_name += ".md"
    return safe_name


@router.get("")
def api_list_chats(
    q: str = Query(""),
    limit: int = Query(100),
) -> Dict[str, Any]:
    return {"sessions": CHAT_STORE.list_sessions(query=q, limit=limit)}


@router.post("")
def api_create_chat(
    req: Optional[CreateChatSessionRequest] = Body(default=None),
) -> JSONResponse:
    payload = req or CreateChatSessionRequest()
    session = CHAT_STORE.create_session(
        title=payload.title,
        mode=payload.mode,
        model=payload.model,
        bound_doc_path=payload.boundDocPath,
    )
    return JSONResponse({"ok": True, "session": session}, status_code=201)


@router.get("/{session_id}")
def api_get_chat(session_id: str) -> Any:
    detail = CHAT_STORE.get_session_detail(session_id)
    if not detail:
        return _err(f"未找到会话：{session_id}", status_code=404)
    return detail


@router.patch("/{session_id}")
def api_update_chat(session_id: str, req: UpdateChatSessionRequest) -> Any:
    updated = CHAT_STORE.update_session(
        session_id,
        title=req.title,
        pinned=req.pinned,
        mode=req.mode,
        model=req.model,
        bound_doc_path=req.boundDocPath,
    )
    if not updated:
        return _err(f"未找到会话：{session_id}", status_code=404)
    return {"ok": True, "session": updated}


@router.delete("/{session_id}")
def api_delete_chat(session_id: str) -> Any:
    deleted = CHAT_STORE.delete_session(session_id)
    if not deleted:
        return _err(f"未找到会话：{session_id}", status_code=404)
    return {"ok": True}


@router.post("/{session_id}/messages/{message_id}/apply-action")
def api_apply_kb_action(
    session_id: str,
    message_id: int,
    req: ApplyKbActionRequest,
) -> Any:
    existing_action = CHAT_STORE.get_message_action(session_id, message_id, req.actionId)
    if existing_action is None:
        return _err(f"未找到对应的会话消息或知识写入卡片：{req.actionId}", status_code=404)

    if req.dismiss:
        updated_action = CHAT_STORE.update_message_action(
            session_id=session_id,
            message_id=message_id,
            action_id=req.actionId,
            status="dismissed",
        )
        return {"ok": True, "action": updated_action}

    content = (req.content or "").strip()
    if not content:
        return _err("写入内容不能为空", status_code=400)

    raw_path = _normalize_rel(req.path)
    raw_folder = (req.folder or "").strip() or "10-internal"
    clean_title = (req.title or "").strip()

    try:
        safe_folder = _validate_internal_folder(raw_folder)
        if raw_path:
            safe_path = _validate_internal_path(raw_path)
        else:
            safe_path = ""

        doc: Dict[str, Any]
        if req.type == "create":
            target_folder = safe_folder
            filename_hint = clean_title
            if safe_path and "/" in safe_path:
                path_parent, path_name = safe_path.rsplit("/", 1)
                if raw_folder == "10-internal" and path_parent != "10-internal":
                    target_folder = _validate_internal_folder(path_parent)
                if not filename_hint:
                    filename_hint = Path(path_name).stem
            effective_title = clean_title or filename_hint or "AI沉淀笔记"
            safe_fname = _sanitize_md_filename(filename_hint or effective_title)
            try:
                doc = KB.create_doc(
                    folder=target_folder,
                    filename=safe_fname,
                    title=effective_title,
                    summary=req.summary,
                    tags=req.tags,
                    body=content,
                )
            except FileExistsError:
                existing_rel = _validate_internal_path(f"{target_folder}/{safe_fname}")
                append_block = (
                    content
                    if content.lstrip().startswith("#")
                    else f"## {effective_title}\n\n{content}"
                )
                doc = KB.save_doc(existing_rel, append_block, mode="append")
        else:
            # append or overwrite
            if safe_path:
                exists_info = KB.doc_exists(safe_path)
                if exists_info["exists"]:
                    to_write = content
                    if (
                        req.type == "append"
                        and clean_title
                        and not content.lstrip().startswith("#")
                    ):
                        to_write = f"## {clean_title}\n\n{content}"
                    doc = KB.save_doc(safe_path, to_write, mode=req.type)
                else:
                    parent_folder, fname = safe_path.rsplit("/", 1)
                    effective_title = clean_title or Path(fname).stem
                    doc = KB.create_doc(
                        folder=parent_folder,
                        filename=fname,
                        title=effective_title,
                        summary=req.summary,
                        tags=req.tags,
                        body=content,
                    )
            else:
                effective_title = clean_title or "AI沉淀笔记"
                safe_fname = _sanitize_md_filename(effective_title)
                try:
                    doc = KB.create_doc(
                        folder=safe_folder,
                        filename=safe_fname,
                        title=effective_title,
                        summary=req.summary,
                        tags=req.tags,
                        body=content,
                    )
                except FileExistsError:
                    existing_rel = _validate_internal_path(f"{safe_folder}/{safe_fname}")
                    append_block = (
                        content
                        if content.lstrip().startswith("#")
                        else f"## {effective_title}\n\n{content}"
                    )
                    doc = KB.save_doc(existing_rel, append_block, mode="append")
    except PermissionError as exc:
        return _err(str(exc), status_code=403)
    except ValueError as exc:
        return _err(str(exc), status_code=400)

    updated_action = CHAT_STORE.update_message_action(
        session_id=session_id,
        message_id=message_id,
        action_id=req.actionId,
        status="applied",
        applied_path=doc["path"],
        updated_action_fields={
            "type": req.type,
            "folder": safe_folder,
            "path": doc["path"],
            "title": clean_title or doc.get("title", ""),
            "summary": req.summary,
            "tags": req.tags,
            "content": req.content,
        },
    )
    return {"ok": True, "doc": doc, "action": updated_action}
