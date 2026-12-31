"""Streamable HTTP MCP 端点路由（支持单条对象及 JSON-RPC 2.0 批量数组请求）."""

from __future__ import annotations

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse

from backend.routers import KB
from mcp_core import handle_mcp_payload

router = APIRouter(tags=["mcp"])


@router.post("/mcp")
async def post_mcp(request: Request) -> Response:
    try:
        payload = await request.json()
    except Exception as exc:
        return JSONResponse(
            {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": f"Parse error: {exc}"},
            },
            status_code=400,
        )

    resp_obj, status_code = handle_mcp_payload(KB, payload)
    if resp_obj is None:
        return Response(status_code=status_code)
    return JSONResponse(resp_obj, status_code=status_code)
