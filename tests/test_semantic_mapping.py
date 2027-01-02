"""CELL·KB v2.4 权威知识语义映射、页码切片、多书无截断召回与 MCP/API 回归测试."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import backend.main as backend_main
import backend.routers.ai as ai_router
import backend.routers.docs as docs_router
import mcp_core
from kb_engine import KnowledgeBaseEngine, RELATION_TYPES, _extract_typed_links


class TestSemanticMappingEngine(unittest.TestCase):
    def test_extract_typed_links_all_relations_and_code_isolation(self) -> None:
        body = (
            "# 零散论文精读\n\n"
            "## 权威知识映射\n"
            "- **[印证]** [[析锂与电池老化失效机理#析锂判据]]：原位观测与过电位判据一致。\n"
            "- **[补充拓展]** [[02-Electrode-Kinetics#Butler-Volmer|Newman Ch.2]]（p.48）：引入低温膜阻项。\n"
            "- **[修正/反例]** [[Waldmann-2014]](p.12): 45°C 区间过渡金属溶出占比更高。\n"
            "- **[工程落地]** [[极片与装配缺陷图谱及性能传导链]]：直接用于产线分选阈值。\n"
            "- **[对比]** [[LFP正极]]：对比不同体系倍率性能。\n"
            "- **[引用参数]** [[Chen2020#p.15]]：采用其固相扩散系数。\n"
            "- 普通引用 [[电芯知识库总览与导图#总览]] 仅作为一般关联。\n"
            "```markdown\n"
            "- **[印证]** [[不应被解析的代码块链接]]（p.99）：应被忽略。\n"
            "```\n"
            "行内代码 `[[也不应被解析]]` 也应被忽略。\n"
        )
        links = _extract_typed_links(body)
        targets = [lk.target for lk in links]
        self.assertNotIn("不应被解析的代码块链接", targets)
        self.assertNotIn("也不应被解析", targets)
        self.assertEqual(len(links), 7)

        by_target = {lk.target: lk for lk in links}
        self.assertEqual(by_target["析锂与电池老化失效机理"].relation, "印证")
        self.assertEqual(by_target["析锂与电池老化失效机理"].section, "析锂判据")
        self.assertIn("过电位判据一致", by_target["析锂与电池老化失效机理"].note)

        self.assertEqual(by_target["02-Electrode-Kinetics"].relation, "补充拓展")
        self.assertEqual(by_target["02-Electrode-Kinetics"].section, "Butler-Volmer")
        self.assertEqual(by_target["02-Electrode-Kinetics"].alias, "Newman Ch.2")
        self.assertEqual(by_target["02-Electrode-Kinetics"].page_ref, "p.48")
        self.assertIn("低温膜阻项", by_target["02-Electrode-Kinetics"].note)

        self.assertEqual(by_target["Waldmann-2014"].relation, "修正/反例")
        self.assertEqual(by_target["Waldmann-2014"].page_ref, "p.12")

        self.assertEqual(by_target["Chen2020"].relation, "引用参数")
        self.assertEqual(by_target["Chen2020"].page_ref, "p.15")

        self.assertEqual(by_target["电芯知识库总览与导图"].relation, "关联")
        self.assertEqual(by_target["电芯知识库总览与导图"].section, "总览")

        for lk in links:
            self.assertIn(lk.relation, RELATION_TYPES)

    def test_single_source_mapping_populates_readonly_target_backlinks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            kb_dir = Path(tmp) / "kb"
            pub_file = kb_dir / "00-public" / "01-机理" / "析锂机理.md"
            pub_file.parent.mkdir(parents=True, exist_ok=True)
            pub_raw = (
                "---\n"
                "title: \"析锂机理\"\n"
                "scope: public\n"
                "summary: \"负极过电位与析锂判据\"\n"
                "---\n\n"
                "# 析锂机理\n\n## 析锂热力学判据\n负极界面电位低于 0 V 触发析锂。\n"
            )
            pub_file.write_text(pub_raw, encoding="utf-8")

            book_file = kb_dir / "30-references" / "newman" / "02-Kinetics.md"
            book_file.parent.mkdir(parents=True, exist_ok=True)
            book_raw = (
                "---\n"
                "title: \"02-Electrode-Kinetics\"\n"
                "scope: internal\n"
                "summary: \"Newman 第2章电极动力学\"\n"
                "---\n\n"
                "# 02-Electrode-Kinetics\n\n> **[p.48]**\n\nButler-Volmer 动力学方程。\n"
            )
            book_file.write_text(book_raw, encoding="utf-8")

            kb = KnowledgeBaseEngine(kb_dir)
            created = kb.create_doc(
                folder="30-references",
                filename="2025-低温快充析锂论文精读",
                title="2025-低温快充析锂论文精读",
                summary="0°C 2C 快充原位光学观测析锂拐点",
                tags=["lithium-plating", "paper"],
                body=(
                    "## 核心结论\n低温高倍率下颗粒表面膜阻显著抬高过电位。\n\n"
                    "## 权威知识映射\n"
                    "- **[印证]** [[析锂机理#析锂热力学判据]]：原位光学析锂拐点与 0 V 判据吻合。\n"
                    "- **[补充拓展]** [[02-Electrode-Kinetics#p.48|Newman Ch.2]]（p.48）：补充高倍率低温膜阻修正项。\n"
                ),
            )
            self.assertEqual(created["section"], "30-references")

            # Source book & public doc bytes remain 100% untouched
            self.assertEqual(pub_file.read_text(encoding="utf-8"), pub_raw)
            self.assertEqual(book_file.read_text(encoding="utf-8"), book_raw)

            pub_doc = kb.get_doc("00-public/01-机理/析锂机理.md")
            self.assertIsNotNone(pub_doc)
            assert pub_doc is not None
            self.assertEqual(len(pub_doc["backlinks"]), 1)
            bl_pub = pub_doc["backlinks"][0]
            self.assertEqual(bl_pub["relation"], "印证")
            self.assertEqual(bl_pub["targetSection"], "析锂热力学判据")
            self.assertEqual(bl_pub["section"], "30-references")
            self.assertIn("0 V 判据吻合", bl_pub["note"])

            book_doc = kb.get_doc("30-references/newman/02-Kinetics.md")
            assert book_doc is not None
            self.assertEqual(len(book_doc["backlinks"]), 1)
            bl_book = book_doc["backlinks"][0]
            self.assertEqual(bl_book["relation"], "补充拓展")
            self.assertEqual(bl_book["pageRef"], "p.48")
            self.assertIn("膜阻修正项", bl_book["note"])

            # Graph edges carry semantic relations
            graph = kb.get_graph()
            edges_to_book = [
                e for e in graph["edges"] if e["target"] == "30-references/newman/02-Kinetics.md"
            ]
            self.assertEqual(len(edges_to_book), 1)
            self.assertEqual(edges_to_book[0]["relations"], ["补充拓展"])

    def test_page_aware_smart_excerpt_hits_deep_book_page(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            kb_dir = Path(tmp) / "kb"
            pages = []
            for p in range(1, 31):
                if p == 22:
                    pages.append(
                        "> **[p.22]**\n\n"
                        "关键推导：Bruggeman 有效电导率修正因子在低孔隙率硅碳负极下需采用 1.85 指数。\n"
                        + ("背景描述 " * 80)
                    )
                else:
                    pages.append(f"> **[p.{p}]**\n\n" + (f"第 {p} 页常规导论文本内容 " * 70))
            chapter_file = kb_dir / "30-references" / "book-a" / "03-Transport.md"
            chapter_file.parent.mkdir(parents=True, exist_ok=True)
            chapter_file.write_text(
                "---\ntitle: \"03-Transport\"\nscope: internal\nsummary: \"多孔电极输运\"\n---\n\n"
                "# 03-Transport\n\n> 所属专著：Newman\n\n" + "\n\n".join(pages),
                encoding="utf-8",
            )
            kb = KnowledgeBaseEngine(kb_dir)
            excerpt = kb.smart_excerpt(
                "30-references/book-a/03-Transport.md",
                "Bruggeman 有效电导率 硅碳负极 1.85",
                budget_chars=3000,
            )
            self.assertIn("[p.22]", excerpt)
            self.assertIn("Bruggeman 有效电导率修正因子", excerpt)
            self.assertIn("# 03-Transport", excerpt)

    def test_multi_book_compact_router_index_and_anchor_candidates_no_truncation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            kb_dir = Path(tmp) / "kb"
            # Create 5 public docs
            for i in range(5):
                p = kb_dir / "00-public" / f"pub-{i}.md"
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(
                    f"---\ntitle: \"公开机理{i}\"\nscope: public\nsummary: \"通用电芯机理说明 {i} "
                    + ("说明" * 30)
                    + f"\"\n---\n\n# 公开机理{i}\n\n## 核心原理\n通用原理内容 {i}\n",
                    encoding="utf-8",
                )
            # Create 5 books x 20 chapters = 100 chapters (way over 16k INDEX.md)
            for b in range(1, 6):
                bdir = kb_dir / "30-references" / f"book-{b}"
                bdir.mkdir(parents=True, exist_ok=True)
                (bdir / "00-全书目录与元数据索引.md").write_text(
                    f"---\ntitle: \"Book {b} 目录\"\nscope: internal\nsummary: \"第 {b} 本标杆教材总目录\"\n---\n\n# Book {b} 目录\n",
                    encoding="utf-8",
                )
                for ch in range(1, 21):
                    special = (
                        "> **[p.142]**\n\n## 极片辊压弹性回弹方程\n特殊基准：极片辊压回弹率与压实密度耦合模型。"
                        if (b == 5 and ch == 18)
                        else f"> **[p.{ch}]**\n\n常规章节内容 book {b} chapter {ch} " + ("内容" * 30)
                    )
                    (bdir / f"{ch:02d}-Ch{ch}.md").write_text(
                        f"---\ntitle: \"Book{b}-Ch{ch}\"\nscope: internal\nsummary: \"第{b}本书第{ch}章摘要 "
                        + ("摘要" * 70)
                        + f"\"\n---\n\n# Book{b}-Ch{ch}\n\n{special}\n",
                        encoding="utf-8",
                    )

            kb = KnowledgeBaseEngine(kb_dir)
            full_index = kb.get_index_text()
            self.assertGreater(len(full_index), 18000)

            compact = kb.build_compact_router_index("极片辊压弹性回弹 压实密度", max_chars=16000)
            self.assertLessEqual(len(compact), 16000)
            # Public docs, book TOCs, AND the 5th book's chapter 18 must all survive!
            self.assertIn("00-public/pub-0.md", compact)
            self.assertIn("30-references/book-5/00-全书目录与元数据索引.md", compact)
            self.assertIn("30-references/book-5/18-Ch18.md", compact)

            anchors = kb.find_anchor_candidates("极片辊压弹性回弹 压实密度", limit=6)
            anchor_paths = [a["path"] for a in anchors]
            self.assertIn("30-references/book-5/18-Ch18.md", anchor_paths)
            hit = next(a for a in anchors if a["path"] == "30-references/book-5/18-Ch18.md")
            self.assertIn("极片辊压弹性回弹方程", hit["matchedSections"])
            self.assertIn("p.142", hit["pageRefs"])


class TestSemanticMappingApiAndMcp(unittest.TestCase):
    def test_api_anchors_and_mcp_find_anchors_and_read_doc(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            kb_dir = Path(tmp) / "kb"
            book_file = kb_dir / "30-references" / "pem" / "04-Calendering.md"
            book_file.parent.mkdir(parents=True, exist_ok=True)
            book_file.write_text(
                "---\ntitle: \"PEM-04-辊压工序\"\nscope: internal\nsummary: \"极片辊压压实密度与孔隙率\"\n---\n\n"
                "# PEM-04-辊压工序\n\n## 辊压压实密度控制\n\n> **[p.36]**\n\n压实密度过高导致隔膜浸润变差。\n",
                encoding="utf-8",
            )
            kb = KnowledgeBaseEngine(kb_dir)
            kb.create_doc(
                folder="20-projects",
                filename="项目A辊压复盘",
                title="项目A辊压复盘",
                summary="实测 2.55 g/cm3 辊压浸润异常",
                tags=["calendering"],
                body=(
                    "## 权威知识映射\n"
                    "- **[工程落地]** [[PEM-04-辊压工序#辊压压实密度控制]]（p.36）：产线实测压实超限后保液量下降 12%。\n"
                ),
            )

            # Test MCP kb_find_anchors
            res_anchors = mcp_core._execute_tool(
                kb, "kb_find_anchors", {"query": "辊压 压实密度 浸润", "limit": 5}
            )
            self.assertFalse(res_anchors.get("isError", False))
            txt = res_anchors["content"][0]["text"]
            self.assertIn("PEM-04-辊压工序", txt)
            self.assertIn("辊压压实密度控制", txt)
            self.assertIn("p.36", txt)
            self.assertIn("[[PEM-04-辊压工序#p.36]]", txt)

            # Test MCP kb_read_doc rich backlinks
            res_doc = mcp_core._execute_tool(kb, "kb_read_doc", {"path": "PEM-04-辊压工序"})
            doc_txt = res_doc["content"][0]["text"]
            self.assertIn("[工程落地]", doc_txt)
            self.assertIn("#辊压压实密度控制", doc_txt)
            self.assertIn("p.36", doc_txt)
            self.assertIn("保液量下降 12%", doc_txt)

            # Test HTTP GET /api/anchors and /api/health
            with patch.object(docs_router, "KB", kb):
                client = TestClient(backend_main.app)
                h = client.get("/api/health")
                self.assertEqual(h.status_code, 200)
                self.assertEqual(h.json()["version"], "2.4.0")

                r = client.get("/api/anchors", params={"q": "辊压 压实密度", "limit": 5})
                self.assertEqual(r.status_code, 200)
                payload = r.json()
                self.assertTrue(payload["anchors"])
                self.assertEqual(payload["anchors"][0]["path"], "30-references/pem/04-Calendering.md")

    def test_is_mapping_or_analysis_turn_detection(self) -> None:
        self.assertTrue(ai_router._is_mapping_or_analysis_turn("帮我分析这篇文章", []))
        self.assertTrue(ai_router._is_mapping_or_analysis_turn("看看", [{"name": "a.pdf", "text": "..."}]))
        self.assertTrue(ai_router._is_mapping_or_analysis_turn("a" * 260, []))
        self.assertFalse(ai_router._is_mapping_or_analysis_turn("LFP 平台电压是多少？", []))


if __name__ == "__main__":
    unittest.main()
