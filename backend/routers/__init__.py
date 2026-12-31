"""CELL·KB 路由共享知识库引擎与本地会话存储单例."""

from __future__ import annotations

from chat_store import ChatStore
from config import KB_DIR
from kb_engine import KnowledgeBaseEngine

KB = KnowledgeBaseEngine(KB_DIR)
CHAT_STORE = ChatStore(KB_DIR / ".chats" / "chat_history.sqlite3")
