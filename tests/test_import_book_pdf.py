"""import_book_pdf.py 的单元测试。

使用 tempfile.TemporaryDirectory() 与 pypdf 低层内容流生成真实多页 PDF，
覆盖：书签章节拆分与 [p.X] 页码标记、无书签兜底分块、--dry-run 不写文件、
以及无 --overwrite 的防覆盖保护与 --overwrite 覆盖成功。
"""

from __future__ import annotations

import io
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from scripts import import_book_pdf as ibp  # noqa: E402

from pypdf import PdfReader, PdfWriter  # noqa: E402
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject  # noqa: E402


# ---------------------------------------------------------------------------
# 测试用 PDF 生成器（pypdf 低层内容流）
# ---------------------------------------------------------------------------

def _pdf_string(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _make_page(writer: PdfWriter, text: str | None) -> None:
    page = writer.add_blank_page(width=612, height=792)
    if not text:
        return
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    resources = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})
    })
    parts = ["BT", "/F1 16 Tf"]
    cy = 720
    for line in text.split("\n"):
        parts.append(f"1 0 0 1 72 {cy} Tm ({_pdf_string(line)}) Tj")
        cy -= 20
    parts.append("ET")
    stream = DecodedStreamObject()
    stream.set_data("\n".join(parts).encode("latin-1"))
    page[NameObject("/Resources")] = resources
    page[NameObject("/Contents")] = writer._add_object(stream)


def build_pdf(pages, outlines=None, metadata=None) -> bytes:
    """生成真实多页 PDF 字节。

    pages: 每页文本（str，可用 ``\\n`` 分行；None 表示空白页）。
    outlines: [(title, page_index, [children])]，children 为 [(title, page_index)]。
    """
    writer = PdfWriter()
    for text in pages:
        _make_page(writer, text)
    if metadata:
        writer.add_metadata(metadata)
    for entry in outlines or []:
        title, page = entry[0], entry[1]
        children = entry[2] if len(entry) > 2 else None
        parent = writer.add_outline_item(title=title, page_number=page)
        for ctitle, cpage in children or []:
            writer.add_outline_item(title=ctitle, page_number=cpage, parent=parent)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


class PdfBookImporterTestCase(unittest.TestCase):
    def _write_pdf(self, tmp: str, data: bytes, name: str = "book.pdf") -> str:
        path = Path(tmp) / name
        path.write_bytes(data)
        return str(path)

    # ------------------------------------------------------------------
    # 纯工具函数
    # ------------------------------------------------------------------

    def test_safe_slug(self):
        self.assertEqual(ibp.safe_slug("锂离子电池 基础！"), "锂离子电池-基础")
        self.assertEqual(ibp.safe_slug("  Battery  Systems / 2024 "), "battery-systems-2024")
        self.assertEqual(ibp.safe_slug(""), "book")
        self.assertEqual(ibp.safe_slug("///"), "book")
        self.assertEqual(ibp.safe_slug("...."), "book")

    def test_safe_filename(self):
        self.assertEqual(ibp.safe_filename("第 1 章 电极材料/原理"), "第-1-章-电极材料-原理")
        self.assertEqual(ibp.safe_filename('a:b*c?d"e<f>g|h\\i'), "a-b-c-d-e-f-g-h-i")
        self.assertEqual(ibp.safe_filename(""), "untitled")
        self.assertEqual(ibp.safe_filename(None), "untitled")

    def test_clean_text(self):
        raw = "hello\x00world\r\n\r\n\r\n\r\n  \nline\x07two"
        out = ibp.clean_text(raw)
        self.assertNotIn("\x00", out)
        self.assertNotIn("\x07", out)
        # 连续空行被压缩
        self.assertNotIn("\n\n\n", out)
        self.assertIn("helloworld", out)
        self.assertIn("line", out)

    def test_clean_text_escapes_frontmatter_markers(self):
        out = ibp.clean_text("---\ntitle: x\n...\nbody")
        self.assertTrue(out.split("\n")[0].startswith("\\---"), out)
        self.assertIn("\\...", out)

    def test_infer_heading(self):
        self.assertEqual(ibp.infer_heading("第一章 绪论\n正文内容"), "第一章 绪论")
        self.assertIsNone(ibp.infer_heading("123\n456\n"))  # 纯数字跳过
        self.assertEqual(ibp.infer_heading("123\nIntroduction"), "Introduction")

    # ------------------------------------------------------------------
    # 大纲提取
    # ------------------------------------------------------------------

    def test_extract_outline_depth2(self):
        data = build_pdf(
            ["p0", "p1", "p2", "p3"],
            outlines=[
                ("Ch1", 0, [("Sec1", 1), ("Sec2", 2)]),
                ("Ch2", 3),
            ],
        )
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            reader = PdfReader(pdf)
            items = ibp.extract_outline(reader, max_depth=2)
            self.assertEqual(len(items), 2)
            self.assertEqual(items[0]["title"], "Ch1")
            self.assertEqual([c["title"] for c in items[0]["children"]], ["Sec1", "Sec2"])
            self.assertEqual(items[1]["title"], "Ch2")

    # ------------------------------------------------------------------
    # (a) 书签章节拆分 & [p.X] 页码标记
    # ------------------------------------------------------------------

    def test_outline_split_and_page_markers(self):
        data = build_pdf(
            ["Title One\nContent one", "Title Two\nContent two", "Title Two cont\nContent three"],
            outlines=[("Chapter One", 0), ("Chapter Two", 1)],
        )
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"
            result = ibp.import_pdf_book(pdf, kb_dir=str(kb), max_pages_per_chunk=12)
            self.assertFalse(result["aborted"])
            self.assertEqual(result["chapter_count"], 2)

            titles = [ch["title"] for ch in result["chapters"]]
            self.assertEqual(titles, ["Chapter One", "Chapter Two"])
            self.assertEqual(result["chapters"][0]["page_start"], 1)
            self.assertEqual(result["chapters"][0]["page_end"], 1)
            self.assertEqual(result["chapters"][1]["page_start"], 2)
            self.assertEqual(result["chapters"][1]["page_end"], 3)

            out_dir = Path(result["output_dir"])
            index = (out_dir / "00-全书目录与元数据索引.md").read_text(encoding="utf-8")
            self.assertIn("[[Chapter One]]", index)
            self.assertIn("[[Chapter Two]]", index)

            # 章节笔记文件
            ch1 = (out_dir / result["chapters"][0]["filename"]).read_text(encoding="utf-8")
            ch2 = (out_dir / result["chapters"][1]["filename"]).read_text(encoding="utf-8")
            self.assertIn("> **[p.1]**", ch1)
            self.assertIn("> **[p.2]**", ch2)
            self.assertIn("> **[p.3]**", ch2)
            # 必须是 1 索引，不能出现 0 索引页码标记
            self.assertNotIn("[p.0]", ch1 + ch2)
            # 页眉引用块
            self.assertIn("所属专著", ch1)
            self.assertIn("原书页码", ch2)

    def test_page_marker_skips_blank_pages(self):
        data = build_pdf(
            ["Page one", None, "Page three", "Page four"],
            outlines=[("Ch", 0)],
        )
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"
            result = ibp.import_pdf_book(pdf, kb_dir=str(kb))
            ch = (Path(result["output_dir"]) / result["chapters"][0]["filename"]).read_text(
                encoding="utf-8"
            )
            self.assertIn("> **[p.1]**", ch)
            self.assertIn("> **[p.3]**", ch)
            self.assertIn("> **[p.4]**", ch)
            self.assertNotIn("> **[p.2]**", ch)

    def test_huge_chapter_split_on_children_and_parts(self):
        # max=3 => 超大阈值 6；20 页单章带两个二级书签
        pages = [f"Page {i} body" for i in range(20)]
        data = build_pdf(
            pages,
            outlines=[("Ch1", 0, [("Sec A", 2), ("Sec B", 15)])],
        )
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"
            result = ibp.import_pdf_book(pdf, kb_dir=str(kb), max_pages_per_chunk=3)
            titles = [ch["title"] for ch in result["chapters"]]
            self.assertEqual(
                titles,
                [
                    "Ch1",
                    "Sec A (Part 1)",
                    "Sec A (Part 2)",
                    "Sec A (Part 3)",
                    "Sec A (Part 4)",
                    "Sec A (Part 5)",
                    "Sec B",
                ],
            )
            ranges = [(ch["page_start"], ch["page_end"]) for ch in result["chapters"]]
            self.assertEqual(
                ranges,
                [(1, 2), (3, 5), (6, 8), (9, 11), (12, 14), (15, 15), (16, 20)],
            )

    def test_huge_chapter_no_children_splits_into_parts(self):
        data = build_pdf(
            [f"p{i}" for i in range(8)],
            outlines=[("Ch1", 0)],
        )
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"
            result = ibp.import_pdf_book(pdf, kb_dir=str(kb), max_pages_per_chunk=3)
            titles = [ch["title"] for ch in result["chapters"]]
            self.assertEqual(titles, ["Ch1 (Part 1)", "Ch1 (Part 2)", "Ch1 (Part 3)"])

    def test_same_page_bookmarks_merge(self):
        data = build_pdf(
            ["a", "b", "c", "d", "e"],
            outlines=[("Ch1", 0), ("Ch1 alias", 0), ("Ch2", 3)],
        )
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"
            result = ibp.import_pdf_book(pdf, kb_dir=str(kb))
            titles = [ch["title"] for ch in result["chapters"]]
            self.assertEqual(titles, ["Ch1 / Ch1 alias", "Ch2"])
            ranges = [(ch["page_start"], ch["page_end"]) for ch in result["chapters"]]
            self.assertEqual(ranges, [(1, 3), (4, 5)])

    # ------------------------------------------------------------------
    # (b) 无书签兜底分块
    # ------------------------------------------------------------------

    def test_fallback_chunking_without_bookmarks(self):
        pages = [f"Heading {i + 1}\nBody {i + 1}" for i in range(25)]
        data = build_pdf(pages, outlines=None)
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"
            result = ibp.import_pdf_book(pdf, kb_dir=str(kb), max_pages_per_chunk=12)
            self.assertEqual(result["chapter_count"], 3)
            titles = [ch["title"] for ch in result["chapters"]]
            self.assertEqual(titles, ["Heading 1", "Heading 13", "Heading 25"])
            ranges = [(ch["page_start"], ch["page_end"]) for ch in result["chapters"]]
            self.assertEqual(ranges, [(1, 12), (13, 24), (25, 25)])
            # 每段首页均带页码标记
            first = (Path(result["output_dir"]) / result["chapters"][0]["filename"]).read_text(
                encoding="utf-8"
            )
            self.assertIn("> **[p.1]**", first)

    # ------------------------------------------------------------------
    # 元数据回退
    # ------------------------------------------------------------------

    def test_metadata_fallback_and_override(self):
        data = build_pdf(["x"], outlines=None, metadata={"/Title": "Meta Book", "/Author": "Meta Author"})
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"
            r1 = ibp.import_pdf_book(pdf, kb_dir=str(kb))
            self.assertEqual(r1["title"], "Meta Book")
            self.assertEqual(r1["author"], "Meta Author")
            # CLI 参数覆盖元数据
            r2 = ibp.import_pdf_book(pdf, kb_dir=str(kb), title="CLI Title", author="CLI Author",
                                     slug="cli-book", overwrite=True)
            self.assertEqual(r2["title"], "CLI Title")
            self.assertEqual(r2["author"], "CLI Author")
            self.assertEqual(r2["slug"], "cli-book")

    # ------------------------------------------------------------------
    # (c) --dry-run 不写任何文件
    # ------------------------------------------------------------------

    def test_dry_run_writes_nothing(self):
        data = build_pdf(["a", "b"], outlines=[("Ch1", 0)])
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"
            result = ibp.import_pdf_book(pdf, kb_dir=str(kb), dry_run=True)
            self.assertTrue(result["dry_run"])
            self.assertEqual(result["written_files"], [])
            self.assertFalse(Path(result["output_dir"]).exists())

            # CLI 路径
            out, err = io.StringIO(), io.StringIO()
            with redirect_stdout(out), redirect_stderr(err):
                code = ibp.main([pdf, "--kb-dir", str(kb), "--dry-run"])
            self.assertEqual(code, 0)
            self.assertIn("DRY RUN", out.getvalue())
            self.assertFalse(Path(result["output_dir"]).exists())

    # ------------------------------------------------------------------
    # (d) 无 --overwrite 防覆盖 vs --overwrite 覆盖成功
    # ------------------------------------------------------------------

    def test_duplicate_protection_and_overwrite(self):
        data = build_pdf(["p1", "p2"], outlines=[("Ch1", 0)])
        with tempfile.TemporaryDirectory() as d:
            pdf = self._write_pdf(d, data)
            kb = Path(d) / "kb"

            r1 = ibp.import_pdf_book(pdf, kb_dir=str(kb))
            self.assertFalse(r1["aborted"])
            self.assertTrue(r1["written_files"])
            index = Path(r1["output_dir"]) / "00-全书目录与元数据索引.md"
            original = index.read_text(encoding="utf-8")

            # 第二次导入（无 --overwrite）应中止且不覆盖
            r2 = ibp.import_pdf_book(pdf, kb_dir=str(kb))
            self.assertTrue(r2["aborted"])
            self.assertEqual(r2["written_files"], [])
            self.assertEqual(index.read_text(encoding="utf-8"), original)
            self.assertIn("--overwrite", r2["message"])

            # 指定 --overwrite 后成功覆盖
            r3 = ibp.import_pdf_book(pdf, kb_dir=str(kb), overwrite=True)
            self.assertFalse(r3["aborted"])
            self.assertTrue(r3["written_files"])

            # CLI 无 --overwrite 返回非零退出码
            err = io.StringIO()
            with redirect_stderr(err):
                code = ibp.main([pdf, "--kb-dir", str(kb)])
            self.assertEqual(code, 1)
            self.assertIn("--overwrite", err.getvalue())


if __name__ == "__main__":
    unittest.main()
