"""CELL·KB 核心 API 离线自动化测试套件（backend-e2e-tests）.

本套件通过 `fastapi.testclient.TestClient` 对 `backend.main.app` 发起真实 HTTP 请求，
并用 `tempfile.TemporaryDirectory()` 将知识库引擎 (`KB`) 与会话存储 (`CHAT_STORE`)
整体重定向到临时目录，确保真实仓库 `kb/` 目录**绝不会**被修改或污染。

关键实现细节：
1. 必须在导入 `backend.main` / `backend.routers` **之前**把 `config.KB_DIR` 重定向到
   临时目录——因为 `backend/routers/__init__.py` 在导入时会立即构造
   `KnowledgeBaseEngine(KB_DIR)`（会自动写入 INDEX.md 并向空内部目录复制模板）。
2. 各路由模块使用 `from backend.routers import KB / CHAT_STORE` 的方式在导入时把
   这两个单例绑定到自己的模块命名空间，因此仅替换 `backend.routers.KB` 是不够的，
   必须同时替换 `docs` / `chats` / `ai` / `mcp` 四个路由模块中的同名引用。
"""

from __future__ import annotations

import base64
import tempfile
import unittest
from pathlib import Path

# ---- 在导入 FastAPI 应用之前，先把知识库根目录重定向到临时目录，避免污染真实 kb/ ----
import config as _config

_IMPORT_TMP = tempfile.TemporaryDirectory()
_config.KB_DIR = Path(_IMPORT_TMP.name) / "kb"

from fastapi.testclient import TestClient  # noqa: E402

import backend.routers as routers  # noqa: E402
from backend.main import app  # noqa: E402
from backend.routers import ai as ai_router  # noqa: E402
from backend.routers import chats as chats_router  # noqa: E402
from backend.routers import docs as docs_router  # noqa: E402
from backend.routers import mcp as mcp_router  # noqa: E402
from chat_store import ChatStore  # noqa: E402
from kb_engine import KnowledgeBaseEngine  # noqa: E402

_ROUTER_MODULES = (docs_router, chats_router, ai_router, mcp_router)


def _install_instances(kb: KnowledgeBaseEngine, chat_store: ChatStore) -> None:
    """把临时 KB / ChatStore 单例安装到包命名空间与所有路由模块命名空间."""
    routers.KB = kb
    routers.CHAT_STORE = chat_store
    for mod in _ROUTER_MODULES:
        mod.KB = kb
        mod.CHAT_STORE = chat_store


class CoreApiTestCase(unittest.TestCase):
    """核心 API 离线自动化测试（每个用例独立使用全新临时 KB + SQLite 会话库）."""

    HDR = {"X-CellKB-Client": "1"}

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        kb_dir = Path(self._tmp.name) / "kb"
        self.kb = KnowledgeBaseEngine(kb_dir)
        self.chat_store = ChatStore(kb_dir / ".chats" / "chat_history.sqlite3")
        _install_instances(self.kb, self.chat_store)
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self.chat_store.close()
        self._tmp.cleanup()

    # ------------------------------------------------------------------ helpers
    def create_doc(
        self,
        folder: str,
        filename: str,
        title: str,
        summary: str = "",
        tags: list | None = None,
        body: str = "",
    ):
        return self.client.post(
            "/api/doc/create",
            json={
                "folder": folder,
                "filename": filename,
                "title": title,
                "summary": summary,
                "tags": tags or [],
                "body": body,
            },
            headers=self.HDR,
        )

    def new_session(self, title: str, bound_doc_path: str = "") -> str:
        resp = self.client.post(
            "/api/chats",
            json={"title": title, "boundDocPath": bound_doc_path},
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 201)
        return resp.json()["session"]["id"]

    def seed_action_message(self, session_id: str, action: dict) -> int:
        """直接向 ChatStore 落一条带知识写入卡片的 assistant 消息（离线绕过 LLM 流式）."""
        msg = self.chat_store.append_message(
            session_id,
            role="assistant",
            content="离线测试：知识写入提议",
            kb_actions=[action],
        )
        return int(msg["id"])

    # ------------------------------------------------------------------ 1) 健康 / 树 / 检索
    def test_health(self) -> None:
        resp = self.client.get("/api/health")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["version"], "2.4.0")
        self.assertEqual(data["docs"], 0)  # 全新临时 KB 尚无任何文档
        self.assertIn("llmConfigured", data)
        self.assertIn("llmModel", data)
        self.assertIn("llmBaseUrl", data)

    def test_tree(self) -> None:
        self.create_doc("10-internal", "正极工艺参数", "正极工艺参数", body="正文A")
        self.create_doc("20-projects/快充项目", "SEI机理", "SEI机理", body="正文B")

        resp = self.client.get("/api/tree")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["total"], 2)
        self.assertEqual(data["publicCount"], 0)
        self.assertEqual(data["internalCount"], 2)

        sections = {s["id"]: s for s in data["sections"]}
        self.assertEqual(
            set(sections.keys()),
            {"00-public", "10-internal", "20-projects", "30-references", "99-inbox"},
        )
        internal_files = [f["path"] for f in sections["10-internal"]["files"]]
        self.assertIn("10-internal/正极工艺参数.md", internal_files)

        projects_folders = [f["name"] for f in sections["20-projects"]["folders"]]
        self.assertIn("快充项目", projects_folders)

    def test_references_create_and_apply_action(self) -> None:
        # 手动新建：允许写入 30-references
        resp = self.create_doc(
            "30-references",
            "电化学原理精读",
            "电化学原理精读",
            summary="教材章节摘录",
            tags=["书籍文献", "标准"],
            body="## 第一章\n\n电极过程动力学摘录。",
        )
        self.assertEqual(resp.status_code, 201)
        created_path = resp.json()["doc"]["path"]
        self.assertEqual(created_path, "30-references/电化学原理精读.md")

        resp = self.client.get("/api/tree")
        self.assertEqual(resp.status_code, 200)
        sections = {s["id"]: s for s in resp.json()["sections"]}
        reference_files = [f["path"] for f in sections["30-references"]["files"]]
        self.assertIn(created_path, reference_files)

        # AI 写入卡片：自动归类到 30-references 并成功落盘
        sid = self.new_session("文献沉淀会话")
        action = {
            "actionId": "act_ref_1",
            "type": "create",
            "folder": "30-references",
            "path": "",
            "title": "GB 38031 标准条款笔记",
            "summary": "动力电池安全要求条款摘录",
            "tags": ["标准", "GB 38031"],
            "content": "引自 GB 38031-2020 第 5.2 条。",
            "status": "pending",
            "appliedPath": "",
        }
        mid = self.seed_action_message(sid, action)

        resp = self.client.post(
            f"/api/chats/{sid}/messages/{mid}/apply-action",
            json={
                "actionId": "act_ref_1",
                "type": "create",
                "folder": "30-references",
                "title": "GB 38031 标准条款笔记",
                "summary": "动力电池安全要求条款摘录",
                "tags": ["标准", "GB 38031"],
                "content": "引自 GB 38031-2020 第 5.2 条。",
            },
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["doc"]["path"], "30-references/GB 38031 标准条款笔记.md")
        self.assertEqual(data["action"]["status"], "applied")
        self.assertEqual(data["action"]["appliedPath"], data["doc"]["path"])

        resp = self.client.get("/api/doc", params={"path": data["doc"]["path"]})
        self.assertEqual(resp.status_code, 200)
        self.assertIn("GB 38031-2020", resp.json()["body"])
        self.assertEqual(resp.json()["scope"], "internal")

    def test_search_fts_chinese_and_english(self) -> None:
        # 确保运行环境支持 SQLite FTS5（否则本用例的 FTS5 断言失去意义）
        self.assertTrue(self.kb._fts_available, "运行环境应支持 SQLite FTS5")

        self.create_doc(
            "10-internal",
            "正极工艺参数",
            "正极工艺参数",
            summary="正极工艺",
            body=(
                "## 压实密度\n\n"
                "| 参数 | 数值 |\n"
                "| --- | --- |\n"
                "| 正极压实密度 | 3.4 g/cm³ |\n"
                "| 负极压实密度 | 1.6 g/cm³ |\n"
            ),
        )
        self.create_doc(
            "20-projects/快充项目",
            "SEI机理",
            "SEI机理",
            body="lithium plating 与 SEI growth 机理分析",
        )

        # 中文 FTS5 检索
        resp = self.client.get("/api/search", params={"q": "压实密度"})
        self.assertEqual(resp.status_code, 200)
        hits = {h["path"]: h for h in resp.json()["results"]}
        self.assertIn("10-internal/正极工艺参数.md", hits)
        hit = hits["10-internal/正极工艺参数.md"]
        self.assertEqual(hit["title"], "正极工艺参数")
        self.assertEqual(hit["category"], "内部业务沉淀")
        self.assertIn("压实密度", hit["snippet"])
        # 摘要必须为纯净文本，不能残留 Markdown 表格竖线
        self.assertNotIn("|", hit["snippet"])

        # 英文 FTS5 检索
        resp = self.client.get("/api/search", params={"q": "lithium plating"})
        self.assertEqual(resp.status_code, 200)
        hits = {h["path"]: h for h in resp.json()["results"]}
        self.assertIn("20-projects/快充项目/SEI机理.md", hits)
        self.assertEqual(hits["20-projects/快充项目/SEI机理.md"]["category"], "快充项目")

    # ------------------------------------------------------------------ 2) CSRF / 本地写保护
    def test_csrf_write_protection(self) -> None:
        # 缺少 X-CellKB-Client 请求头 -> 403
        resp = self.client.post(
            "/api/doc/create", json={"folder": "10-internal", "title": "无头测试"}
        )
        self.assertEqual(resp.status_code, 403)
        self.assertIn("X-CellKB-Client", resp.json()["error"])

        # 跨站 Origin -> 403
        resp = self.client.post(
            "/api/doc/create",
            json={"folder": "10-internal", "title": "跨站测试"},
            headers={**self.HDR, "Origin": "https://evil.example.com"},
        )
        self.assertEqual(resp.status_code, 403)
        self.assertIn("127.0.0.1", resp.json()["error"])

    def test_public_section_write_protected(self) -> None:
        # 新建到 00-public/ -> 403
        resp = self.client.post(
            "/api/doc/create",
            json={"folder": "00-public", "filename": "公开笔记", "title": "公开笔记", "body": "x"},
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 403)
        self.assertIn("只读", resp.json()["error"])

        # 覆盖写入 00-public/ -> 403
        resp = self.client.post(
            "/api/doc/save",
            json={"path": "00-public/公开笔记.md", "content": "y"},
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 403)

        # 删除 00-public/ -> 403
        resp = self.client.post(
            "/api/doc/delete", json={"path": "00-public/公开笔记.md"}, headers=self.HDR
        )
        self.assertEqual(resp.status_code, 403)

    # ------------------------------------------------------------------ 3) 内部文档生命周期
    def test_doc_lifecycle_history_snapshot_and_restore(self) -> None:
        resp = self.create_doc("10-internal", "历史测试", "历史测试", body="版本1内容")
        self.assertEqual(resp.status_code, 201)
        path = resp.json()["doc"]["path"]
        self.assertEqual(path, "10-internal/历史测试.md")

        # 覆盖写入 -> 自动生成 .history 快照
        resp = self.client.post(
            "/api/doc/save",
            json={"path": path, "content": "# 历史测试\n\n版本2内容", "mode": "overwrite"},
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 200)

        resp = self.client.get("/api/doc/history", params={"path": path})
        self.assertEqual(resp.status_code, 200)
        snapshots = resp.json()["snapshots"]
        self.assertEqual(len(snapshots), 1)
        snap_id = snapshots[0]["id"]

        # 读取快照内容
        resp = self.client.get(
            "/api/doc/history/item", params={"path": path, "id": snap_id}
        )
        self.assertEqual(resp.status_code, 200)
        self.assertIn("版本1内容", resp.json()["content"])

        # 回滚快照
        resp = self.client.post(
            "/api/doc/restore", json={"path": path, "id": snap_id}, headers=self.HDR
        )
        self.assertEqual(resp.status_code, 200)

        resp = self.client.get("/api/doc", params={"path": path})
        self.assertEqual(resp.status_code, 200)
        self.assertIn("版本1内容", resp.json()["body"])
        self.assertNotIn("版本2内容", resp.json()["body"])

    def test_doc_rename_wikilink_refactor(self) -> None:
        resp = self.create_doc("10-internal", "旧标题", "旧标题", body="原始内容A")
        old_path = resp.json()["doc"]["path"]

        resp = self.create_doc("10-internal", "链接文档", "链接文档", body="参见 [[旧标题]]")
        linker_path = resp.json()["doc"]["path"]

        resp = self.client.post(
            "/api/doc/rename",
            json={"oldPath": old_path, "newFolder": "20-projects", "newTitle": "新标题"},
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["updatedLinksCount"], 1)
        self.assertEqual(data["doc"]["path"], "20-projects/新标题.md")

        # 另一篇内部文档中的 [[旧标题]] 双链被自动重构为 [[新标题]]
        resp = self.client.get("/api/doc", params={"path": linker_path})
        self.assertEqual(resp.status_code, 200)
        body = resp.json()["body"]
        self.assertIn("[[新标题]]", body)
        self.assertNotIn("[[旧标题]]", body)

        # 旧路径已不存在，新路径可读
        resp = self.client.get("/api/doc", params={"path": old_path})
        self.assertEqual(resp.status_code, 404)
        resp = self.client.get("/api/doc", params={"path": "20-projects/新标题.md"})
        self.assertEqual(resp.status_code, 200)

    def test_doc_soft_delete_to_trash(self) -> None:
        resp = self.create_doc("10-internal", "待删除文档", "待删除文档", body="删除前内容")
        path = resp.json()["doc"]["path"]

        resp = self.client.post("/api/doc/delete", json={"path": path}, headers=self.HDR)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        trashed_to = data["trashedTo"]
        self.assertTrue(trashed_to.startswith(".trash/"))
        self.assertTrue(trashed_to.endswith("待删除文档.md"))

        # 原文档已不可读
        resp = self.client.get("/api/doc", params={"path": path})
        self.assertEqual(resp.status_code, 404)

        # 软删除文件确实落入 .trash/
        trash_path = self.kb.kb_dir / trashed_to
        self.assertTrue(trash_path.is_file())

    # ------------------------------------------------------------------ 4) SQLite 会话存储 & /api/chats
    def test_chat_session_lifecycle(self) -> None:
        sid = self.new_session("离线测试会话标题", bound_doc_path="10-internal/正极工艺参数.md")

        # 直接向 ChatStore 追加带附件的用户消息（AI 流式路由依赖大模型，离线测试改为落库）
        attachments = [{"name": "附件A.txt", "text": "附件内容ABC"}]
        msg = self.chat_store.append_message(
            sid, role="user", content="独特消息关键词XYZ", attachments=attachments
        )
        self.assertEqual(int(msg["id"]), 1)

        # 重新加载详情，验证 boundDocPath 与 attachments
        resp = self.client.get(f"/api/chats/{sid}")
        self.assertEqual(resp.status_code, 200)
        detail = resp.json()
        self.assertEqual(detail["session"]["boundDocPath"], "10-internal/正极工艺参数.md")
        self.assertEqual(len(detail["messages"]), 1)
        self.assertEqual(detail["messages"][0]["attachments"], attachments)
        self.assertEqual(detail["messages"][0]["content"], "独特消息关键词XYZ")

        # 搜索会话（按标题与消息内容）
        resp = self.client.get("/api/chats", params={"q": "离线测试会话标题"})
        self.assertIn(sid, [s["id"] for s in resp.json()["sessions"]])
        resp = self.client.get("/api/chats", params={"q": "独特消息关键词"})
        self.assertIn(sid, [s["id"] for s in resp.json()["sessions"]])

        # 置顶
        resp = self.client.patch(
            f"/api/chats/{sid}", json={"pinned": True}, headers=self.HDR
        )
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["session"]["pinned"])

        # 重命名
        resp = self.client.patch(
            f"/api/chats/{sid}", json={"title": "重命名后的标题"}, headers=self.HDR
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["session"]["title"], "重命名后的标题")

        # 删除
        resp = self.client.delete(f"/api/chats/{sid}", headers=self.HDR)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["ok"])
        resp = self.client.get(f"/api/chats/{sid}")
        self.assertEqual(resp.status_code, 404)

    # ------------------------------------------------------------------ 5) /apply-action 知识写入卡片
    def test_apply_action_create_into_projects(self) -> None:
        sid = self.new_session("沉淀测试会话")
        action = {
            "actionId": "act_create_1",
            "type": "create",
            "folder": "20-projects",
            "path": "",
            "title": "测试课题笔记",
            "summary": "摘要",
            "tags": ["测试"],
            "content": "这是沉淀正文内容",
            "status": "pending",
            "appliedPath": "",
        }
        mid = self.seed_action_message(sid, action)

        resp = self.client.post(
            f"/api/chats/{sid}/messages/{mid}/apply-action",
            json={
                "actionId": "act_create_1",
                "type": "create",
                "folder": "20-projects",
                "title": "测试课题笔记",
                "summary": "摘要",
                "tags": ["测试"],
                "content": "这是沉淀正文内容",
            },
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertTrue(data["doc"]["path"].startswith("20-projects/"))
        self.assertEqual(data["action"]["status"], "applied")
        self.assertEqual(data["action"]["appliedPath"], data["doc"]["path"])

        # 文档确实已落盘
        resp = self.client.get("/api/doc", params={"path": data["doc"]["path"]})
        self.assertEqual(resp.status_code, 200)
        self.assertIn("这是沉淀正文内容", resp.json()["body"])

    def test_apply_action_duplicate_title_falls_back_to_append(self) -> None:
        sid = self.new_session("重复标题会话")
        resp = self.create_doc("20-projects", "重复课题", "重复课题", body="初始内容")
        self.assertEqual(resp.status_code, 201)
        path = resp.json()["doc"]["path"]
        self.assertEqual(path, "20-projects/重复课题.md")

        action = {
            "actionId": "act_dup_1",
            "type": "create",
            "folder": "20-projects",
            "path": "",
            "title": "重复课题",
            "summary": "",
            "tags": [],
            "content": "追加的新内容",
            "status": "pending",
            "appliedPath": "",
        }
        mid = self.seed_action_message(sid, action)

        resp = self.client.post(
            f"/api/chats/{sid}/messages/{mid}/apply-action",
            json={
                "actionId": "act_dup_1",
                "type": "create",
                "folder": "20-projects",
                "title": "重复课题",
                "content": "追加的新内容",
            },
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["doc"]["path"], "20-projects/重复课题.md")
        self.assertEqual(data["action"]["status"], "applied")

        # 同名标题触发 FileExistsError -> 自动降级为 append，不覆盖原内容
        resp = self.client.get("/api/doc", params={"path": "20-projects/重复课题.md"})
        body = resp.json()["body"]
        self.assertIn("初始内容", body)
        self.assertIn("追加的新内容", body)

    def test_apply_action_public_forbidden(self) -> None:
        sid = self.new_session("公开区拦截会话")
        action = {
            "actionId": "act_pub_1",
            "type": "create",
            "folder": "00-public",
            "path": "",
            "title": "公开笔记",
            "summary": "",
            "tags": [],
            "content": "不应写入公开区",
            "status": "pending",
            "appliedPath": "",
        }
        mid = self.seed_action_message(sid, action)

        resp = self.client.post(
            f"/api/chats/{sid}/messages/{mid}/apply-action",
            json={
                "actionId": "act_pub_1",
                "type": "create",
                "folder": "00-public",
                "title": "公开笔记",
                "content": "不应写入公开区",
            },
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 403)
        self.assertIn("00-public", resp.json()["error"])

    def test_apply_action_dismiss(self) -> None:
        sid = self.new_session("驳回会话")
        action = {
            "actionId": "act_dismiss_1",
            "type": "create",
            "folder": "10-internal",
            "path": "",
            "title": "被驳回的笔记",
            "summary": "",
            "tags": [],
            "content": "不会落盘的内容",
            "status": "pending",
            "appliedPath": "",
        }
        mid = self.seed_action_message(sid, action)

        resp = self.client.post(
            f"/api/chats/{sid}/messages/{mid}/apply-action",
            json={"actionId": "act_dismiss_1", "dismiss": True},
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["action"]["status"], "dismissed")

    # ------------------------------------------------------------------ 6) /api/extract 本地文件解析
    def test_extract_txt_and_csv(self) -> None:
        txt = "这是测试文本内容\n第二行"
        resp = self.client.post(
            "/api/extract",
            json={
                "filename": "sample.txt",
                "contentBase64": base64.b64encode(txt.encode("utf-8")).decode("ascii"),
            },
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["filename"], "sample.txt")
        self.assertEqual(data["text"], txt)

        csv = "name,value\na,1\nb,2\n"
        resp = self.client.post(
            "/api/extract",
            json={
                "filename": "data.csv",
                "contentBase64": base64.b64encode(csv.encode("utf-8")).decode("ascii"),
            },
            headers=self.HDR,
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["filename"], "data.csv")
        self.assertEqual(data["text"], csv)


if __name__ == "__main__":
    unittest.main()
