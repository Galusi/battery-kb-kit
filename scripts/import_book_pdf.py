#!/usr/bin/env python3
"""离线 PDF 专著/教材章节拆分与导入工具（CELL·KB）。

将大型扫描/数字化电化学/电池类 PDF 书籍（数百页）拆分为带页码引用的
Markdown 章节笔记，写入 ``<kb_dir>/30-references/<book-slug>/`` 目录。

设计目标
--------
- 仅依赖 Python 3.10+ 标准库 + ``pypdf``（离线可用，零 token 消耗）。
- 支持两种拆分策略：
    1. 书签/大纲驱动：递归读取 ``reader.outline``（最多 2 层），按章节起始页
       切分；超大章节进一步按二级书签或固定页数切分。
    2. 无书签兜底：按 ``max_pages_per_chunk`` 固定页数切分，并从每段首页
       首行非数字短行推断章节标题。
- 每页正文前加上 ``> **[p.N]**``（1 索引）页码标记，便于 FTS5 与 LLM 引用
  原书精确页码。

核心函数
--------
- ``import_pdf_book(...) -> dict``：一站式导入入口，返回结构化结果字典，
  可被单元测试直接调用。
- ``extract_outline(reader, max_depth=2)``：解析 PDF 大纲为树形结构。
- ``build_outline_chapters(...)`` / ``build_fallback_chapters(...)``：章节规划。
- ``clean_text(text)`` / ``extract_page_text(reader, page_index)``：文本清洗与提取。
- ``build_index_markdown(...)`` / ``build_chapter_markdown(...)``：Markdown 生成。
"""

from __future__ import annotations

import argparse
import datetime
import os
import re
import sys
import tempfile
import unicodedata
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

try:
    from pypdf import PdfReader
except ImportError as exc:  # pragma: no cover - 依赖检查
    raise ImportError("缺少依赖 pypdf，请先安装：python -m pip install pypdf") from exc


# ---------------------------------------------------------------------------
# 文本与命名工具
# ---------------------------------------------------------------------------

_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_NON_TEXT_RE = re.compile(r"^[\d\s\W]+$", re.UNICODE)


def safe_slug(text: Optional[str]) -> str:
    """将任意文本归一化为可用于目录名的安全 slug（保留 CJK 等字母数字字符）。"""
    if not text:
        return "book"
    text = unicodedata.normalize("NFKC", str(text)).lower()
    out: List[str] = []
    for ch in text:
        out.append(ch if ch.isalnum() else "-")
    slug = re.sub(r"-+", "-", "".join(out)).strip("-")
    return slug or "book"


def safe_filename(text: Optional[str]) -> str:
    """将章节标题清洗为安全的文件名（去除非法字符、压缩空白/连字符）。"""
    if not text:
        return "untitled"
    text = unicodedata.normalize("NFKC", str(text))
    text = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", text)
    text = re.sub(r"[\s\-]+", "-", text)
    text = text.strip(" -._")
    text = text[:100].rstrip(" -._")
    return text or "untitled"


def escape_frontmatter_markers(text: str) -> str:
    """转义正文中可能被误判为 YAML 前后置分隔符的 ``---`` / ``...`` 行。"""
    if not text:
        return text
    out: List[str] = []
    for line in text.split("\n"):
        stripped = line.strip()
        if stripped == "---" or stripped == "..." or stripped.startswith("--- "):
            lead = len(line) - len(line.lstrip())
            line = line[:lead] + "\\" + line[lead:]
        out.append(line)
    return "\n".join(out)


def clean_text(text: Optional[str]) -> str:
    """清洗单页提取文本：去控制字符/NUL、统一换行、压缩多余空行、转义标记。"""
    if not text:
        return ""
    text = text.replace("\x00", "")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = _CONTROL_RE.sub("", text)
    lines = [line.rstrip() for line in text.split("\n")]
    out: List[str] = []
    blank_run = 0
    for line in lines:
        if line.strip() == "":
            blank_run += 1
            if blank_run <= 1:
                out.append("")
        else:
            blank_run = 0
            out.append(line)
    while out and out[0] == "":
        out.pop(0)
    while out and out[-1] == "":
        out.pop()
    return escape_frontmatter_markers("\n".join(out))


def infer_heading(text: str) -> Optional[str]:
    """从首页文本中推断章节标题：取第一条短且非纯数字/标点的行。"""
    for line in text.split("\n"):
        s = line.strip()
        if not s or len(s) > 80:
            continue
        if _NON_TEXT_RE.match(s):
            continue
        return s
    return None


def _yaml_scalar(value: Any) -> str:
    """将 Python 值序列化为安全的内联 YAML 标量（字符串统一加双引号并转义）。"""
    if value is None:
        return '""'
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(_yaml_scalar(v) for v in value) + "]"
    s = str(value).replace("\\", "\\\\").replace('"', '\\"')
    return f'"{s}"'


# ---------------------------------------------------------------------------
# PDF 元数据与大纲提取
# ---------------------------------------------------------------------------

def read_metadata(reader: PdfReader) -> Dict[str, str]:
    """读取 PDF 元数据中的 /Title 与 /Author 作为回退值。"""
    title = ""
    author = ""
    try:
        meta = reader.metadata
        if meta is not None:
            title = (meta.title or "").strip()
            author = (meta.author or "").strip()
    except Exception:
        pass
    return {"title": title, "author": author}


def _parse_outline(
    items: Sequence[Any], reader: PdfReader, depth: int, max_depth: int
) -> List[Dict[str, Any]]:
    """递归解析 pypdf 的 outline 结构（Destination 与子 list 交替出现）。"""
    result: List[Dict[str, Any]] = []
    pending: Optional[Dict[str, Any]] = None
    for item in items:
        if isinstance(item, (list, tuple)):
            if pending is not None and depth < max_depth:
                pending["children"] = _parse_outline(item, reader, depth + 1, max_depth)
            pending = None
            continue
        title: Optional[str] = None
        page: Optional[int] = None
        try:
            title = getattr(item, "title", None)
            page = reader.get_destination_page_number(item)
        except Exception:
            title = None
            page = None
        node: Dict[str, Any] = {
            "title": str(title).strip() if title is not None else None,
            "page": page,
            "depth": depth,
            "children": [],
        }
        result.append(node)
        pending = node
    return result


def extract_outline(reader: PdfReader, max_depth: int = 2) -> List[Dict[str, Any]]:
    """提取 PDF 书签/大纲（最多 ``max_depth`` 层），返回顶层章节树。"""
    try:
        outline = reader.outline
    except Exception:
        return []
    if not outline:
        return []
    return _parse_outline(outline, reader, 1, max_depth)


# ---------------------------------------------------------------------------
# 章节规划
# ---------------------------------------------------------------------------

def _merge_same_page_items(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """合并落在同一页的相邻书签，避免产生空页面区间。"""
    result: List[Dict[str, Any]] = []
    for it in items:
        if result and result[-1]["page"] == it["page"]:
            result[-1]["title"] = f"{result[-1]['title']} / {it['title']}"
            result[-1]["children"].extend(it["children"])
        else:
            result.append({"title": it["title"], "page": it["page"], "children": list(it["children"])})
    return result


def _merge_same_page_pairs(pairs: List[List[Any]]) -> List[List[Any]]:
    """合并 (page, title) 序列中落在同一页的相邻项。"""
    result: List[List[Any]] = []
    for page, title in pairs:
        if result and result[-1][0] == page:
            result[-1][1] = f"{result[-1][1]} / {title}"
        else:
            result.append([page, title])
    return result


def _split_on_children(
    title: str, start: int, end: int, children: List[List[Any]]
) -> List[Tuple[str, int, int]]:
    """按二级书签起始页将一个超长章节切分为多个区段。"""
    segments: List[Tuple[str, int, int]] = []
    cur = start
    cur_title = title
    for cpage, ctitle in children:
        if cpage <= cur:
            continue
        segments.append((cur_title, cur, cpage - 1))
        cur = cpage
        cur_title = ctitle
    segments.append((cur_title, cur, end))
    return segments


def _split_into_parts(title: str, start: int, end: int, max_pages: int) -> List[Dict[str, Any]]:
    """将超长区段按 ``max_pages`` 固定页数切分为 (Part N) 子章节。"""
    parts: List[Dict[str, Any]] = []
    cur = start
    n = 1
    span = end - start + 1
    total_parts = (span + max_pages - 1) // max_pages
    while cur <= end:
        send = min(cur + max_pages - 1, end)
        parts.append({
            "title": f"{title} (Part {n})" if total_parts > 1 else title,
            "start": cur,
            "end": send,
        })
        cur = send + 1
        n += 1
    return parts


def build_outline_chapters(
    reader: PdfReader,
    outline_items: List[Dict[str, Any]],
    total_pages: int,
    max_pages_per_chunk: int,
) -> List[Dict[str, Any]]:
    """由大纲书签规划章节（返回 title/start/end，start/end 为 0 索引含端点）。"""
    tops: List[Dict[str, Any]] = []
    for it in outline_items:
        page = it.get("page")
        if not isinstance(page, int) or page < 0 or page >= total_pages:
            continue
        title = (it.get("title") or "").strip() or "未命名章节"
        tops.append({"title": title, "page": page, "children": list(it.get("children") or [])})

    if not tops:
        return []

    tops.sort(key=lambda x: x["page"])
    tops = _merge_same_page_items(tops)

    chapters: List[Dict[str, Any]] = []
    n = len(tops)
    for i, top in enumerate(tops):
        start = top["page"]
        end = (tops[i + 1]["page"] - 1) if i + 1 < n else total_pages - 1
        if end < start:
            continue

        children: List[List[Any]] = []
        for child in top["children"]:
            cpage = child.get("page")
            if not isinstance(cpage, int):
                continue
            if cpage <= start or cpage > end:
                continue
            ctitle = (child.get("title") or "").strip() or top["title"]
            children.append([cpage, ctitle])
        children.sort(key=lambda x: x[0])
        children = _merge_same_page_pairs(children)

        span = end - start + 1
        if span > max_pages_per_chunk * 2 and children:
            segments = _split_on_children(top["title"], start, end, children)
        else:
            segments = [(top["title"], start, end)]

        for stitle, sstart, send in segments:
            sspan = send - sstart + 1
            if sspan > max_pages_per_chunk * 2:
                chapters.extend(_split_into_parts(stitle, sstart, send, max_pages_per_chunk))
            else:
                chapters.append({"title": stitle, "start": sstart, "end": send})

    return chapters


def build_fallback_chapters(
    reader: PdfReader, total_pages: int, max_pages_per_chunk: int
) -> List[Dict[str, Any]]:
    """无可用书签时按固定页数切分，并从每段首页推断标题。"""
    chapters: List[Dict[str, Any]] = []
    idx = 1
    for start in range(0, total_pages, max_pages_per_chunk):
        end = min(start + max_pages_per_chunk - 1, total_pages - 1)
        if end < start:
            continue
        hint = infer_heading(extract_page_text(reader, start))
        chapters.append({"title": hint or f"第 {idx} 部分", "start": start, "end": end})
        idx += 1
    return chapters


# ---------------------------------------------------------------------------
# 文本提取与 Markdown 生成
# ---------------------------------------------------------------------------

def extract_page_text(reader: PdfReader, page_index: int) -> str:
    """提取单页文本，失败或为空时返回空字符串。"""
    try:
        text = reader.pages[page_index].extract_text()
    except Exception:
        return ""
    return text or ""


def extract_chapter_content(reader: PdfReader, start: int, end: int) -> str:
    """提取 [start, end] 页的清洗后正文，并为每页加上 ``> **[p.N]**`` 页码标记。"""
    blocks: List[str] = []
    for page in range(start, end + 1):
        text = clean_text(extract_page_text(reader, page))
        if text.strip():
            blocks.append(f"> **[p.{page + 1}]**\n\n{text}")
    return "\n\n".join(blocks)


def build_index_markdown(book: Dict[str, Any], index_title: str, updated: str) -> str:
    """生成 ``00-全书目录与元数据索引.md`` 内容。"""
    title = book["title"]
    author = book["author"] or "（未知）"
    chapters = book["chapters"]
    summary = f"{title} 全书章节索引与逐页摘录，共 {book['total_pages']} 页、{len(chapters)} 章"
    lines = [
        "---",
        f"title: {_yaml_scalar(title)}",
        f"summary: {_yaml_scalar(summary)}",
        f"tags: {_yaml_scalar(['书籍文献', '电子书索引'])}",
        f"updated: {_yaml_scalar(updated)}",
        "---",
        "",
        f"# {title}",
        "",
        "## 书籍元数据",
        "",
        "| 字段 | 值 |",
        "| :--- | :--- |",
        f"| 书名 | {title} |",
        f"| 作者 | {author} |",
        f"| 总页数 | {book['total_pages']} |",
        f"| 章节数 | {len(chapters)} |",
        f"| 源文件名 | {book['source_filename']} |",
        "",
        "## 章节目录",
        "",
    ]
    for i, ch in enumerate(chapters, 1):
        lines.append(f"{i}. [[{ch['title']}]] · p.{ch['page_start']}–p.{ch['page_end']}")
    lines.append("")
    return "\n".join(lines)


def build_chapter_markdown(
    chapter: Dict[str, Any], index_title: str, author: str, updated: str
) -> str:
    """生成单个章节笔记 ``NN-<章节标题>.md`` 内容。"""
    title = chapter["title"]
    author_text = author or "（未知）"
    summary = f"{title} · 原书 p.{chapter['page_start']}–p.{chapter['page_end']}"
    lines = [
        "---",
        f"title: {_yaml_scalar(title)}",
        f"summary: {_yaml_scalar(summary)}",
        f"tags: {_yaml_scalar(['书籍文献'])}",
        f"updated: {_yaml_scalar(updated)}",
        "---",
        "",
        f"> 所属专著：[[{index_title}]] · 作者：{author_text} · "
        f"原书页码：**p.{chapter['page_start']}–p.{chapter['page_end']}**",
        "",
        f"# {title}",
        "",
    ]
    if chapter.get("content"):
        lines.append(chapter["content"])
        lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# 章节收尾（去重标题、生成文件名、填充正文）
# ---------------------------------------------------------------------------

def finalize_chapters(reader: PdfReader, chapters: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """为章节补齐页码、正文与唯一文件名，并对重复标题去重。"""
    width = max(2, len(str(len(chapters))))
    seen: Dict[str, int] = {}
    out: List[Dict[str, Any]] = []
    for idx, ch in enumerate(chapters, 1):
        base = (ch["title"] or "未命名章节").strip() or "未命名章节"
        if base in seen:
            seen[base] += 1
            note_title = f"{base} ({seen[base]})"
        else:
            seen[base] = 1
            note_title = base
        out.append({
            "title": note_title,
            "start": ch["start"],
            "end": ch["end"],
            "page_start": ch["start"] + 1,
            "page_end": ch["end"] + 1,
            "content": extract_chapter_content(reader, ch["start"], ch["end"]),
            "filename": f"{idx:0{width}d}-{safe_filename(note_title)}.md",
        })
    return out


# ---------------------------------------------------------------------------
# 文件写入（原子写）
# ---------------------------------------------------------------------------

def _atomic_write(path: Path, content: str) -> None:
    """通过同目录临时文件 + os.replace 实现原子写入。"""
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(content)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def write_book_files(book: Dict[str, Any], output_dir: Path, overwrite: bool) -> List[str]:
    """将全书索引与各章节笔记写入 ``output_dir``，返回写入的文件路径列表。"""
    output_dir.mkdir(parents=True, exist_ok=True)
    updated = datetime.date.today().isoformat()
    written: List[str] = []

    if overwrite:
        for old in output_dir.glob("*.md"):
            try:
                old.unlink()
            except OSError:
                pass

    index_path = output_dir / "00-全书目录与元数据索引.md"
    _atomic_write(index_path, build_index_markdown(book, book["title"], updated))
    written.append(str(index_path))

    for ch in book["chapters"]:
        path = output_dir / ch["filename"]
        _atomic_write(path, build_chapter_markdown(ch, book["title"], book["author"], updated))
        written.append(str(path))

    return written


# ---------------------------------------------------------------------------
# 主入口
# ---------------------------------------------------------------------------

def resolve_kb_dir(kb_dir: Optional[str] = None) -> Path:
    """解析知识库根目录；未指定时默认使用仓库根的 ``kb/``。"""
    if kb_dir:
        return Path(kb_dir).expanduser().resolve()
    return (Path(__file__).resolve().parent.parent / "kb").resolve()


def _format_plan(chapters: List[Dict[str, Any]]) -> str:
    lines = [f"【DRY RUN】计划导入 {len(chapters)} 个章节（未写入任何文件）："]
    for ch in chapters:
        lines.append(f"  - {ch['filename']}  [{ch['title']}]  p.{ch['page_start']}–p.{ch['page_end']}")
    return "\n".join(lines)


def import_pdf_book(
    pdf_path: str,
    title: Optional[str] = None,
    author: Optional[str] = None,
    slug: Optional[str] = None,
    max_pages_per_chunk: int = 12,
    kb_dir: Optional[str] = None,
    overwrite: bool = False,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """导入一本 PDF 专著，拆分并生成章节笔记。

    返回结构化结果字典，包含 ``chapters``、``written_files``、``aborted``、
    ``message`` 等字段，便于 CLI 与单元测试复用。
    """
    source = Path(pdf_path).expanduser()
    if not source.exists():
        raise FileNotFoundError(f"PDF 文件不存在: {source}")

    reader = PdfReader(str(source))
    total_pages = len(reader.pages)
    if total_pages <= 0:
        raise ValueError(f"PDF 无有效页面: {source}")

    meta = read_metadata(reader)
    resolved_title = (title or meta["title"] or source.stem or "未命名书籍").strip()
    resolved_author = (author or meta["author"] or "").strip()
    resolved_slug = safe_slug(slug or resolved_title)

    output_dir = resolve_kb_dir(kb_dir) / "30-references" / resolved_slug

    chapters = build_outline_chapters(
        reader, extract_outline(reader, max_depth=2), total_pages, max_pages_per_chunk
    )
    if not chapters:
        chapters = build_fallback_chapters(reader, total_pages, max_pages_per_chunk)
    chapters = finalize_chapters(reader, chapters)

    result: Dict[str, Any] = {
        "title": resolved_title,
        "author": resolved_author,
        "slug": resolved_slug,
        "total_pages": total_pages,
        "chapter_count": len(chapters),
        "chapters": chapters,
        "output_dir": str(output_dir),
        "written_files": [],
        "dry_run": bool(dry_run),
        "aborted": False,
        "message": "",
        "source_filename": source.name,
    }

    if dry_run:
        result["message"] = _format_plan(chapters)
        return result

    if output_dir.exists() and any(output_dir.glob("*.md")) and not overwrite:
        result["aborted"] = True
        result["message"] = (
            f"目标目录已存在 Markdown 文件且未指定 --overwrite，已中止以避免覆盖：\n"
            f"  {output_dir}\n如需覆盖请追加 --overwrite。"
        )
        return result

    result["written_files"] = write_book_files(result, output_dir, overwrite)
    result["message"] = f"成功导入《{resolved_title}》共 {len(chapters)} 个章节到：{output_dir}"
    return result


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="import_book_pdf.py",
        description="离线拆分并导入 PDF 专著/教材为带页码引用的 Markdown 章节笔记。",
    )
    parser.add_argument("pdf_path", help="PDF 文件路径")
    parser.add_argument("--title", default=None, help="书名（缺省时读取 PDF /Title 元数据）")
    parser.add_argument("--author", default=None, help="作者（缺省时读取 PDF /Author 元数据）")
    parser.add_argument("--slug", default=None, help="输出目录 slug（缺省时由书名生成）")
    parser.add_argument(
        "--max-pages-per-chunk",
        type=int,
        default=12,
        help="每章/每块最大页数（默认 12）",
    )
    parser.add_argument("--kb-dir", default=None, help="知识库根目录（默认仓库根 kb/）")
    parser.add_argument("--overwrite", action="store_true", help="覆盖已存在的目标目录 Markdown")
    parser.add_argument("--dry-run", action="store_true", help="仅打印计划，不写入文件")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_argument_parser()
    args = parser.parse_args(argv)
    if args.max_pages_per_chunk < 1:
        parser.error("--max-pages-per-chunk 必须 >= 1")

    try:
        result = import_pdf_book(
            args.pdf_path,
            title=args.title,
            author=args.author,
            slug=args.slug,
            max_pages_per_chunk=args.max_pages_per_chunk,
            kb_dir=args.kb_dir,
            overwrite=args.overwrite,
            dry_run=args.dry_run,
        )
    except (FileNotFoundError, ValueError) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 1

    if result["aborted"]:
        print(result["message"], file=sys.stderr)
        return 1

    print(result["message"])
    if result["dry_run"]:
        return 0

    for path in result["written_files"]:
        print(f"  写入: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
