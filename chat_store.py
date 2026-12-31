"""CELL·KB v2.1 本地 SQLite (WAL) AI 会话持久化存储引擎（仅依赖 Python 标准库）."""

from __future__ import annotations

import json
import re
import sqlite3
import threading
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

_MD_CLEAN_RE = re.compile(r"[`*_~#>|]+")
_WHITESPACE_RE = re.compile(r"\s+")
_WIKILINK_RE = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]")
_MATH_BLOCK_RE = re.compile(r"\$\$(.+?)\$\$", re.DOTALL)
_MATH_BRACKET_RE = re.compile(r"\\\[(.+?)\\\]", re.DOTALL)
_MATH_PAREN_RE = re.compile(r"\\\((.+?)\\\)", re.DOTALL)
_MATH_INLINE_RE = re.compile(r"(?<!\\)\$([^$]+?)(?<!\\)\$")
_TEX_STYLE_RE = re.compile(
    r"\\(?:text|mathrm|mathbf|mathit|mathsf|mathtt|textrm|textbf|textit|mbox|operatorname)\s*\{([^{}]*)\}"
)
_TEX_FRAC_RE = re.compile(r"\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}")
_TEX_SQRT_RE = re.compile(r"\\sqrt\s*\{([^{}]*)\}")
_TEX_SCRIPT_BRACED_RE = re.compile(r"[_^]\s*\{([^{}]*)\}")
_TEX_SCRIPT_CHAR_RE = re.compile(r"[_^]\s*([A-Za-z0-9])")
_TEX_SYMBOL_RE = re.compile(
    r"\\(times|cdot|div|pm|mp|leq|le|geq|ge|neq|ne|approx|infty|degree)\b"
)
_TEX_SYMBOLS = {
    "times": "×",
    "cdot": "·",
    "div": "÷",
    "pm": "±",
    "mp": "∓",
    "leq": "≤",
    "le": "≤",
    "geq": "≥",
    "ge": "≥",
    "neq": "≠",
    "ne": "≠",
    "approx": "≈",
    "infty": "∞",
    "degree": "°",
}
_TEX_SPACING_RE = re.compile(r"\\(?:qquad|quad)\b|\\[,;:! ]")
_TEX_ESCAPED_RE = re.compile(r"\\([%&$#_{}])")
_TEX_COMMAND_RE = re.compile(r"\\([A-Za-z]+)")


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="milliseconds")


def _make_session_id() -> str:
    return f"s_{datetime.now().strftime('%Y%m%d')}_{uuid.uuid4().hex[:8]}"


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _clean_preview(text: str, max_len: int = 80) -> str:
    if not text:
        return ""
    s = _WIKILINK_RE.sub(lambda m: (m.group(2) or m.group(1) or "").strip(), text)
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)
    # 1) 去除 LaTeX 数学定界符，保留内部公式文本
    s = _MATH_BLOCK_RE.sub(r"\1", s)
    s = _MATH_BRACKET_RE.sub(r"\1", s)
    s = _MATH_PAREN_RE.sub(r"\1", s)
    s = _MATH_INLINE_RE.sub(r"\1", s)
    # 2) 展开常见 TeX 排版命令为可读纯文本
    for _ in range(3):
        s = _TEX_STYLE_RE.sub(r"\1", s)
        s = _TEX_FRAC_RE.sub(r"\1/\2", s)
        s = _TEX_SCRIPT_BRACED_RE.sub(r"\1", s)
        s = _TEX_SQRT_RE.sub(r"√\1", s)
    s = _TEX_SCRIPT_CHAR_RE.sub(r"\1", s)
    s = _TEX_SYMBOL_RE.sub(lambda m: _TEX_SYMBOLS.get(m.group(1), m.group(0)), s)
    # 3) 处理间距/转义与残留反斜杠、美元符号和花括号
    s = s.replace(r"\\", " ")
    s = _TEX_SPACING_RE.sub(" ", s)
    s = _TEX_ESCAPED_RE.sub(r"\1", s)
    s = _TEX_COMMAND_RE.sub(r"\1", s)
    s = s.replace("\\", "").replace("$", "").replace("{", "").replace("}", "")
    s = _MD_CLEAN_RE.sub(" ", s)
    s = _WHITESPACE_RE.sub(" ", s).strip()
    if len(s) > max_len:
        return s[:max_len].rstrip() + "…"
    return s


def _safe_json_list(raw: str) -> List[Any]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except json.JSONDecodeError:
        return []


class ChatStore:
    """线程安全的本地 SQLite WAL 会话存储."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path).resolve()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_db()

    def _init_db(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL;")
            cur.execute("PRAGMA synchronous=NORMAL;")
            cur.execute("PRAGMA foreign_keys=ON;")
            cur.execute("PRAGMA busy_timeout=5000;")

            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_sessions (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    mode TEXT NOT NULL DEFAULT 'kb',
                    model TEXT NOT NULL DEFAULT '',
                    bound_doc_path TEXT NOT NULL DEFAULT '',
                    pinned INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    selected_quote TEXT NOT NULL DEFAULT '',
                    attachments_json TEXT NOT NULL DEFAULT '[]',
                    reasoning TEXT NOT NULL DEFAULT '',
                    reasoning_sec REAL NOT NULL DEFAULT 0,
                    sources_json TEXT NOT NULL DEFAULT '[]',
                    kb_actions_json TEXT NOT NULL DEFAULT '[]',
                    model TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                )
                """
            )
            # 幂等迁移：兼容已有 v2.1 数据库补充 attachments_json 列
            cols = {
                r["name"]
                for r in cur.execute("PRAGMA table_info(chat_messages)").fetchall()
            }
            if "attachments_json" not in cols:
                cur.execute(
                    "ALTER TABLE chat_messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'"
                )
            cur.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_messages_session
                ON chat_messages(session_id, id)
                """
            )
            cur.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_sessions_updated
                ON chat_sessions(pinned DESC, updated_at DESC)
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    @staticmethod
    def _row_to_session(
        row: sqlite3.Row,
        message_count: int = 0,
        last_content: str = "",
    ) -> Dict[str, Any]:
        return {
            "id": row["id"],
            "title": row["title"],
            "mode": row["mode"],
            "model": row["model"],
            "boundDocPath": row["bound_doc_path"],
            "pinned": bool(row["pinned"]),
            "messageCount": int(message_count),
            "preview": _clean_preview(last_content, max_len=80),
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
        }

    @staticmethod
    def _row_to_message(row: sqlite3.Row) -> Dict[str, Any]:
        att_raw = row["attachments_json"] if "attachments_json" in row.keys() else "[]"
        return {
            "id": int(row["id"]),
            "sessionId": row["session_id"],
            "role": row["role"],
            "content": row["content"],
            "selectedQuote": row["selected_quote"] or "",
            "attachments": _safe_json_list(att_raw),
            "reasoning": row["reasoning"] or "",
            "reasoningSec": float(row["reasoning_sec"] or 0.0),
            "sources": _safe_json_list(row["sources_json"]),
            "kbActions": _safe_json_list(row["kb_actions_json"]),
            "model": row["model"] or "",
            "createdAt": row["created_at"],
        }

    def _get_session_summary_locked(self, session_id: str) -> Optional[Dict[str, Any]]:
        row = self._conn.execute(
            """
            SELECT
                s.*,
                (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS msg_count,
                (
                    SELECT m.content
                    FROM chat_messages m
                    WHERE m.session_id = s.id
                    ORDER BY m.id DESC
                    LIMIT 1
                ) AS last_content
            FROM chat_sessions s
            WHERE s.id = ?
            """,
            (session_id,),
        ).fetchone()
        if not row:
            return None
        return self._row_to_session(
            row,
            message_count=int(row["msg_count"] or 0),
            last_content=str(row["last_content"] or ""),
        )

    def list_sessions(self, query: str = "", limit: int = 100) -> List[Dict[str, Any]]:
        safe_limit = max(1, min(int(limit or 100), 500))
        q = (query or "").strip().lower()
        with self._lock:
            if q:
                like_pat = f"%{_escape_like(q)}%"
                rows = self._conn.execute(
                    """
                    SELECT
                        s.*,
                        (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS msg_count,
                        (
                            SELECT m.content
                            FROM chat_messages m
                            WHERE m.session_id = s.id
                            ORDER BY m.id DESC
                            LIMIT 1
                        ) AS last_content
                    FROM chat_sessions s
                    WHERE LOWER(s.title) LIKE ? ESCAPE '\\'
                       OR EXISTS (
                           SELECT 1
                           FROM chat_messages m2
                           WHERE m2.session_id = s.id
                             AND LOWER(m2.content) LIKE ? ESCAPE '\\'
                       )
                    ORDER BY s.pinned DESC, s.updated_at DESC
                    LIMIT ?
                    """,
                    (like_pat, like_pat, safe_limit),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT
                        s.*,
                        (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS msg_count,
                        (
                            SELECT m.content
                            FROM chat_messages m
                            WHERE m.session_id = s.id
                            ORDER BY m.id DESC
                            LIMIT 1
                        ) AS last_content
                    FROM chat_sessions s
                    ORDER BY s.pinned DESC, s.updated_at DESC
                    LIMIT ?
                    """,
                    (safe_limit,),
                ).fetchall()

            return [
                self._row_to_session(
                    r,
                    message_count=int(r["msg_count"] or 0),
                    last_content=str(r["last_content"] or ""),
                )
                for r in rows
            ]

    def create_session(
        self,
        title: str = "新对话",
        mode: str = "kb",
        model: str = "",
        bound_doc_path: str = "",
    ) -> Dict[str, Any]:
        sid = _make_session_id()
        now = _now_iso()
        clean_title = (title or "").strip()[:120] or "新对话"
        clean_mode = (mode or "kb").strip().lower() or "kb"
        clean_model = (model or "").strip()
        clean_bound = (bound_doc_path or "").strip()

        with self._lock:
            self._conn.execute(
                """
                INSERT INTO chat_sessions (
                    id, title, mode, model, bound_doc_path, pinned, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)
                """,
                (sid, clean_title, clean_mode, clean_model, clean_bound, now, now),
            )
            self._conn.commit()
            session = self._get_session_summary_locked(sid)
            assert session is not None
            return session

    def get_session_detail(self, session_id: str) -> Optional[Dict[str, Any]]:
        sid = (session_id or "").strip()
        if not sid:
            return None
        with self._lock:
            session = self._get_session_summary_locked(sid)
            if not session:
                return None
            msg_rows = self._conn.execute(
                """
                SELECT *
                FROM chat_messages
                WHERE session_id = ?
                ORDER BY id ASC
                """,
                (sid,),
            ).fetchall()
            return {
                "session": session,
                "messages": [self._row_to_message(r) for r in msg_rows],
            }

    def update_session(self, session_id: str, **fields: Any) -> Optional[Dict[str, Any]]:
        sid = (session_id or "").strip()
        if not sid:
            return None

        col_map = {
            "title": "title",
            "pinned": "pinned",
            "mode": "mode",
            "model": "model",
            "bound_doc_path": "bound_doc_path",
            "boundDocPath": "bound_doc_path",
        }

        updates: List[str] = []
        params: List[Any] = []
        for key, value in fields.items():
            if value is None or key not in col_map:
                continue
            col = col_map[key]
            if col == "pinned":
                val: Any = 1 if bool(value) else 0
            elif col == "title":
                val = str(value).strip()[:120] or "新对话"
            elif col == "mode":
                val = str(value).strip().lower() or "kb"
            else:
                val = str(value).strip()
            updates.append(f"{col} = ?")
            params.append(val)

        with self._lock:
            existing = self._get_session_summary_locked(sid)
            if not existing:
                return None
            if not updates:
                return existing
            updates.append("updated_at = ?")
            params.append(_now_iso())
            params.append(sid)
            self._conn.execute(
                f"UPDATE chat_sessions SET {', '.join(updates)} WHERE id = ?",
                tuple(params),
            )
            self._conn.commit()
            return self._get_session_summary_locked(sid)

    def delete_session(self, session_id: str) -> bool:
        sid = (session_id or "").strip()
        if not sid:
            return False
        with self._lock:
            cur = self._conn.execute("DELETE FROM chat_sessions WHERE id = ?", (sid,))
            self._conn.commit()
            return cur.rowcount > 0

    def append_message(
        self,
        session_id: str,
        role: str,
        content: str,
        selected_quote: str = "",
        attachments: Optional[List[Dict[str, Any]]] = None,
        reasoning: str = "",
        reasoning_sec: float = 0.0,
        sources: Optional[List[Dict[str, Any]]] = None,
        kb_actions: Optional[List[Dict[str, Any]]] = None,
        model: str = "",
    ) -> Dict[str, Any]:
        sid = (session_id or "").strip()
        now = _now_iso()
        clean_role = role if role in {"user", "assistant"} else "assistant"
        clean_model = (model or "").strip()
        attachments_json = json.dumps(attachments or [], ensure_ascii=False)
        sources_json = json.dumps(sources or [], ensure_ascii=False)
        kb_actions_json = json.dumps(kb_actions or [], ensure_ascii=False)

        with self._lock:
            exists = self._conn.execute(
                "SELECT 1 FROM chat_sessions WHERE id = ?", (sid,)
            ).fetchone()
            if not exists:
                raise KeyError(f"未找到会话：{sid}")

            cur = self._conn.execute(
                """
                INSERT INTO chat_messages (
                    session_id, role, content, selected_quote, attachments_json, reasoning,
                    reasoning_sec, sources_json, kb_actions_json, model, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sid,
                    clean_role,
                    content,
                    selected_quote or "",
                    attachments_json,
                    reasoning or "",
                    float(reasoning_sec or 0.0),
                    sources_json,
                    kb_actions_json,
                    clean_model,
                    now,
                ),
            )
            msg_id = int(cur.lastrowid)

            if clean_model:
                self._conn.execute(
                    "UPDATE chat_sessions SET updated_at = ?, model = ? WHERE id = ?",
                    (now, clean_model, sid),
                )
            else:
                self._conn.execute(
                    "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
                    (now, sid),
                )
            self._conn.commit()

            row = self._conn.execute(
                "SELECT * FROM chat_messages WHERE id = ?", (msg_id,)
            ).fetchone()
            assert row is not None
            return self._row_to_message(row)

    def get_message_action(
        self, session_id: str, message_id: int, action_id: str
    ) -> Optional[Dict[str, Any]]:
        sid = (session_id or "").strip()
        aid = (action_id or "").strip()
        if not sid or not aid:
            return None
        with self._lock:
            row = self._conn.execute(
                "SELECT kb_actions_json FROM chat_messages WHERE session_id = ? AND id = ?",
                (sid, int(message_id)),
            ).fetchone()
            if not row:
                return None
            actions = _safe_json_list(row["kb_actions_json"])
            for item in actions:
                if isinstance(item, dict) and item.get("actionId") == aid:
                    return dict(item)
            return None

    def update_message_action(
        self,
        session_id: str,
        message_id: int,
        action_id: str,
        status: str,
        applied_path: str = "",
        updated_action_fields: Optional[Dict[str, Any]] = None,
    ) -> Optional[Dict[str, Any]]:
        sid = (session_id or "").strip()
        aid = (action_id or "").strip()
        if not sid or not aid:
            return None

        allowed_fields = {"type", "folder", "path", "title", "summary", "tags", "content"}
        with self._lock:
            row = self._conn.execute(
                "SELECT kb_actions_json FROM chat_messages WHERE session_id = ? AND id = ?",
                (sid, int(message_id)),
            ).fetchone()
            if not row:
                return None

            actions = _safe_json_list(row["kb_actions_json"])
            target_action: Optional[Dict[str, Any]] = None
            for item in actions:
                if isinstance(item, dict) and item.get("actionId") == aid:
                    if updated_action_fields:
                        for k, v in updated_action_fields.items():
                            if k in allowed_fields and v is not None:
                                item[k] = v
                    item["status"] = status
                    if applied_path:
                        item["appliedPath"] = applied_path
                    target_action = dict(item)
                    break

            if target_action is None:
                return None

            now = _now_iso()
            self._conn.execute(
                "UPDATE chat_messages SET kb_actions_json = ? WHERE session_id = ? AND id = ?",
                (json.dumps(actions, ensure_ascii=False), sid, int(message_id)),
            )
            self._conn.execute(
                "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
                (now, sid),
            )
            self._conn.commit()
            return target_action
