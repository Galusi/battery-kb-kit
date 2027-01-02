"""文档树、读写、双链、检索、历史快照回滚与图片资产路由."""

from __future__ import annotations

import base64
import binascii
from typing import Any, Dict

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from backend.routers import KB
from backend.schemas import (
    AssetUploadRequest,
    CreateDocRequest,
    DeleteDocRequest,
    RenameDocRequest,
    RestoreDocRequest,
    SaveDocRequest,
)
from config import load_config
from kb_engine import MAX_ASSET_BYTES

router = APIRouter(prefix="/api", tags=["docs"])


def _err(message: str, status_code: int = 400) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status_code)


def _strip_data_url_prefix(b64_text: str) -> str:
    s = b64_text.strip()
    if s.startswith("data:") and "," in s:
        return s.split(",", 1)[1].strip()
    return s


@router.get("/health")
def api_health() -> Dict[str, Any]:
    cfg = load_config()
    return {
        "ok": True,
        "version": "2.4.0",
        "docs": len(KB.docs),
        "llmConfigured": cfg.llm_configured,
        "llmModel": cfg.llm_model,
        "llmBaseUrl": cfg.llm_base_url if cfg.llm_configured else "",
    }


@router.get("/version")
def api_version() -> Dict[str, str]:
    return {"fingerprint": KB.get_fingerprint()}


@router.get("/tree")
def api_tree() -> Dict[str, Any]:
    KB.refresh()
    return KB.get_tree()


@router.get("/doc")
def api_get_doc(path: str = Query(..., description="知识库文档相对路径")) -> Any:
    KB.refresh()
    doc = KB.get_doc(path)
    if not doc:
        return _err(f"未找到文档：{path}", status_code=404)
    return doc


@router.get("/doc/exists")
def api_doc_exists(path: str = Query(..., description="知识库文档相对路径")) -> Any:
    try:
        return KB.doc_exists(path)
    except ValueError as exc:
        return _err(str(exc), status_code=400)


@router.get("/resolve")
def api_resolve(target: str = Query("", description="双链标题或别名")) -> Dict[str, Any]:
    KB.refresh()
    resolved = KB.resolve_wikilink(target)
    return {"target": target, "path": resolved}


@router.get("/search")
def api_search(
    q: str = Query(""),
    scope: str = Query("all"),
    limit: int = Query(16),
) -> Dict[str, Any]:
    KB.refresh()
    safe_limit = max(1, min(limit, 50))
    return {"results": KB.search(q, limit=safe_limit, scope=scope)}


@router.get("/anchors")
def api_anchors(
    q: str = Query(""),
    exclude: str = Query(""),
    limit: int = Query(10),
) -> Dict[str, Any]:
    KB.refresh()
    safe_limit = max(1, min(limit, 20))
    return {"anchors": KB.find_anchor_candidates(q, limit=safe_limit, exclude_path=exclude)}


@router.get("/graph")
def api_graph() -> Dict[str, Any]:
    KB.refresh()
    return KB.get_graph()


@router.get("/index")
def api_index() -> Dict[str, str]:
    KB.refresh()
    return {"index": KB.get_index_text()}


@router.post("/doc/save")
def api_doc_save(req: SaveDocRequest) -> Any:
    if not req.path.strip():
        return _err("缺少 path 参数", status_code=400)
    try:
        doc = KB.save_doc(
            req.path,
            req.content,
            allow_public_override=req.allowPublicOverride,
            mode=req.mode,
        )
        return {"ok": True, "doc": doc}
    except PermissionError as exc:
        return _err(str(exc), status_code=403)
    except ValueError as exc:
        return _err(str(exc), status_code=400)


@router.post("/doc/create")
def api_doc_create(req: CreateDocRequest) -> Any:
    try:
        doc = KB.create_doc(
            folder=req.folder,
            filename=req.filename,
            title=req.title,
            summary=req.summary,
            tags=req.tags,
            body=req.body,
        )
        return JSONResponse({"ok": True, "doc": doc}, status_code=201)
    except FileExistsError as exc:
        return _err(str(exc), status_code=409)
    except PermissionError as exc:
        return _err(str(exc), status_code=403)
    except ValueError as exc:
        return _err(str(exc), status_code=400)


@router.post("/doc/rename")
def api_doc_rename(req: RenameDocRequest) -> Any:
    try:
        new_doc, count = KB.rename_doc(req.oldPath, req.newFolder, req.newTitle)
        return {"ok": True, "doc": new_doc, "updatedLinksCount": count}
    except PermissionError as exc:
        return _err(str(exc), status_code=403)
    except FileExistsError as exc:
        return _err(str(exc), status_code=409)
    except FileNotFoundError as exc:
        return _err(str(exc), status_code=404)
    except ValueError as exc:
        return _err(str(exc), status_code=400)


@router.post("/doc/delete")
def api_doc_delete(req: DeleteDocRequest) -> Any:
    try:
        trashed = KB.delete_doc(req.path)
        return {"ok": True, "trashedTo": trashed}
    except PermissionError as exc:
        return _err(str(exc), status_code=403)
    except FileNotFoundError as exc:
        return _err(str(exc), status_code=404)
    except ValueError as exc:
        return _err(str(exc), status_code=400)


@router.get("/doc/history")
def api_doc_history(path: str = Query(..., description="内部文档相对路径")) -> Any:
    try:
        snapshots = KB.list_history(path)
        return {"path": path, "snapshots": snapshots}
    except ValueError as exc:
        return _err(str(exc), status_code=400)


@router.get("/doc/history/item")
def api_doc_history_item(
    path: str = Query(..., description="内部文档相对路径"),
    id: str = Query(..., description="历史快照 ID"),
) -> Any:
    try:
        content = KB.get_history_item(path, id)
    except ValueError as exc:
        return _err(str(exc), status_code=400)
    if content is None:
        return _err(f"未找到历史快照：{id}", status_code=404)
    return {"id": id, "content": content}


@router.post("/doc/restore")
def api_doc_restore(req: RestoreDocRequest) -> Any:
    try:
        restored_doc = KB.restore_history(req.path, req.id)
        return {"ok": True, "doc": restored_doc}
    except PermissionError as exc:
        return _err(str(exc), status_code=403)
    except FileNotFoundError as exc:
        return _err(str(exc), status_code=404)
    except ValueError as exc:
        return _err(str(exc), status_code=400)


@router.post("/asset/upload")
def api_asset_upload(req: AssetUploadRequest) -> Any:
    if not req.filename.strip() or not req.contentBase64.strip():
        return _err("缺少 filename 或 contentBase64", status_code=400)
    try:
        raw_bytes = base64.b64decode(_strip_data_url_prefix(req.contentBase64), validate=False)
    except (binascii.Error, ValueError) as exc:
        return _err(f"图片 Base64 解码失败：{exc}", status_code=400)

    if len(raw_bytes) > MAX_ASSET_BYTES:
        return _err("单张图片大小超过 10MB 限制", status_code=413)

    try:
        res = KB.save_asset(req.docPath, req.filename, raw_bytes)
        return {
            "ok": True,
            "assetPath": res["assetPath"],
            "markdownSrc": res["markdownSrc"],
            "markdown": res["markdown"],
        }
    except ValueError as exc:
        return _err(str(exc), status_code=400)
