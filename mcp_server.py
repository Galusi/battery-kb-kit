"""CELL·KB Stdio MCP Server（供 OpenCode `type: "local"` 直连，零额外依赖）.

用法示例（opencode.json）：
{
  "mcp": {
    "cell-kb": {
      "type": "local",
      "command": ["python", "D:/path/to/battery-kb-kit/mcp_server.py"],
      "enabled": true
    }
  }
}
"""

from __future__ import annotations

import json
import sys

from config import KB_DIR
from kb_engine import KnowledgeBaseEngine
from mcp_core import handle_mcp_message


def main() -> None:
    # Windows 终端默认 GBK，强制 stdio 走 UTF-8 避免中文电芯术语乱码
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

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
            sys.stdout.write(json.dumps(err_resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
            continue

        resp, _ = handle_mcp_message(kb, payload)
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
