"""CELL·KB 路由共享知识库引擎单例."""

from __future__ import annotations

from config import KB_DIR
from kb_engine import KnowledgeBaseEngine

KB = KnowledgeBaseEngine(KB_DIR)
