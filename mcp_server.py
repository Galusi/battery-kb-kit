"""CELL·KB Stdio MCP Server v2（供 OpenCode `type: "local"` 直连，防 stdout 污染加固）.

OpenCode V2 用法示例（opencode.json）：
{
  "mcp": {
    "servers": {
      "cell-kb": {
        "type": "local",
        "command": ["python", "D:/path/to/battery-kb-kit/mcp_server.py"],
        "disabled": false
      }
    }
  }
}
"""

from __future__ import annotations

import json
import sys

from config import KB_DIR
from kb_engine import KnowledgeBaseEngine
from mcp_core import handle_mcp_payload


def main() -> None:
    # Windows 终端默认 GBK，强制 stdio 走 UTF-8 避免中文电芯术语乱码
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    # 保存真实 JSON-RPC 协议输出流，立即将 sys.stdout 重定向至 sys.stderr，
    # 彻底杜绝任何第三方库或意外 print() 污染 Stdio MCP 管道
    proto_out = sys.stdout
    sys.stdout = sys.stderr

    kb = KnowledgeBaseEngine(KB_DIR)

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            payload = json.loads(line)
        except json.JSONDecodeError as exc:
            err_resp = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": f"Parse error: {exc}"},
            }
            proto_out.write(json.dumps(err_resp, ensure_ascii=False) + "\n")
            proto_out.flush()
            continue

        resp, _ = handle_mcp_payload(kb, payload)
        if resp is not None:
            proto_out.write(json.dumps(resp, ensure_ascii=False) + "\n")
            proto_out.flush()


if __name__ == "__main__":
    main()
