"""CELL·KB v2.0 FastAPI 主应用：本地安全中间件、API 路由、图片资产与静态前端服务."""

from __future__ import annotations

import mimetypes
from typing import Any
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from backend.routers import ai, chats, docs, mcp
from config import KB_DIR, STATIC_DIR
from kb_engine import ALLOWED_ASSET_EXTS

# 确保常见前端静态资源 MIME 正确（尤其 Windows 注册表偶发 .js -> text/plain 问题）
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/svg+xml", ".svg")

LOCAL_ORIGIN_HOSTS = frozenset({"127.0.0.1", "localhost"})
WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

app = FastAPI(title="CELL·KB API", version="2.1.0")


@app.exception_handler(StarletteHTTPException)
async def _http_exception_handler(
    _request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    return JSONResponse(
        {"error": str(exc.detail)},
        status_code=exc.status_code,
    )


@app.exception_handler(RequestValidationError)
async def _validation_exception_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    return JSONResponse(
        {"error": "请求参数校验失败", "detail": exc.errors()},
        status_code=422,
    )


@app.middleware("http")
async def local_security_middleware(request: Request, call_next: Any) -> Response:
    # 1. 若携带 Origin 头，强制校验必须来自本机回环地址，防跨站 CSRF / DNS 重绑定
    origin = request.headers.get("origin")
    if origin:
        parsed_origin = urlparse(origin)
        hostname = (parsed_origin.hostname or "").lower()
        if hostname not in LOCAL_ORIGIN_HOSTS:
            return JSONResponse(
                {"error": "安全拦截：仅允许来自 127.0.0.1 或 localhost 的本地请求"},
                status_code=403,
            )

    # 2. 对所有 /api/* 写操作校验自定义客户端请求头（POST /mcp 豁免以兼容标准 MCP 客户端）
    if (
        request.url.path.startswith("/api/")
        and request.method.upper() in WRITE_METHODS
        and request.headers.get("X-CellKB-Client") != "1"
    ):
        return JSONResponse(
            {"error": "安全拦截：缺少 X-CellKB-Client 请求头"},
            status_code=403,
        )

    response: Response = await call_next(request)

    # 3. 本地安全响应头
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    content_type = response.headers.get("content-type", "").lower()
    if "text/html" in content_type:
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
    return response


# 挂载业务路由
app.include_router(docs.router)
app.include_router(chats.router)
app.include_router(ai.router)
app.include_router(mcp.router)


@app.get("/kb-asset/{asset_path:path}")
def serve_kb_asset(asset_path: str) -> Response:
    """安全提供知识库内部图片资源（严禁访问 .history / .trash 及隐藏目录）."""
    clean = asset_path.strip().replace("\\", "/").lstrip("/")
    parts = [p for p in clean.split("/") if p]
    if not parts or any(p.startswith(".") for p in parts):
        return JSONResponse({"error": "禁止访问隐藏目录或非法资源路径"}, status_code=403)

    kb_root = KB_DIR.resolve()
    file_path = (kb_root / clean).resolve()
    if (
        not file_path.is_relative_to(kb_root)
        or not file_path.is_file()
        or file_path.suffix.lower() not in ALLOWED_ASSET_EXTS
    ):
        return JSONResponse({"error": "图片资源不存在或类型不允许"}, status_code=404)

    mime, _ = mimetypes.guess_type(str(file_path))
    return FileResponse(
        path=file_path,
        media_type=mime or "application/octet-stream",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/")
def serve_index() -> Response:
    index_path = (STATIC_DIR / "index.html").resolve()
    if not index_path.is_file():
        return JSONResponse({"error": "前端首页 static/index.html 不存在"}, status_code=404)
    return FileResponse(
        path=index_path,
        media_type="text/html; charset=utf-8",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/{full_path:path}")
def serve_static_file(full_path: str) -> Response:
    clean = full_path.lstrip("/")
    if not clean:
        clean = "index.html"
    if clean.startswith("api/") or clean == "mcp":
        return JSONResponse({"error": "未知接口"}, status_code=404)

    static_root = STATIC_DIR.resolve()
    file_path = (static_root / clean).resolve()
    if not file_path.is_relative_to(static_root) or not file_path.is_file():
        return JSONResponse({"error": "静态资源不存在"}, status_code=404)

    mime, _ = mimetypes.guess_type(str(file_path))
    cache_ctrl = (
        "public, max-age=86400" if clean.startswith("vendor/") else "no-cache"
    )
    return FileResponse(
        path=file_path,
        media_type=mime or "application/octet-stream",
        headers={"Cache-Control": cache_ctrl},
    )
