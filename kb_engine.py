"""知识库核心引擎 v2：Markdown 解析、增量缓存、原子写、历史快照、双链重构与智能章节截取."""

from __future__ import annotations

import math
import os
import re
import shutil
import sqlite3
import threading
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

WIKILINK_RE = re.compile(r"\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]")
FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n?", re.DOTALL)
FENCED_CODE_RE = re.compile(r"```[\s\S]*?```")
INLINE_CODE_RE = re.compile(r"`[^`\n]+`")
TOKEN_RE = re.compile(r"[A-Za-z0-9_.\-/]+|[\u4e00-\u9fff]")
SAFE_SNAP_ID_RE = re.compile(r"^[A-Za-z0-9._-]+$")

# 用于在不破坏代码块的前提下精确替换 [[双链]]
CODE_OR_WIKILINK_RE = re.compile(
    r"(```[\s\S]*?```|`[^`\n]+`|\[\[([^\]|#]+)((?:#[^\]|]+)?(?:\|[^\]]+)?)\]\])"
)

RELATION_TYPES = (
    "印证",
    "补充拓展",
    "修正/反例",
    "工程落地",
    "对比",
    "引用参数",
    "关联",
)

_RELATION_SYNONYMS = {
    "印证": "印证",
    "证据": "印证",
    "佐证": "印证",
    "验证": "印证",
    "补充拓展": "补充拓展",
    "补充": "补充拓展",
    "拓展": "补充拓展",
    "延伸": "补充拓展",
    "扩展": "补充拓展",
    "补充/拓展": "补充拓展",
    "补充扩展": "补充拓展",
    "修正/反例": "修正/反例",
    "修正反例": "修正/反例",
    "修正": "修正/反例",
    "反例": "修正/反例",
    "质疑": "修正/反例",
    "否定": "修正/反例",
    "工程落地": "工程落地",
    "落地": "工程落地",
    "实测": "工程落地",
    "实践": "工程落地",
    "工程实践": "工程落地",
    "对比": "对比",
    "比较": "对比",
    "对照": "对比",
    "引用参数": "引用参数",
    "参数": "引用参数",
    "引用": "引用参数",
    "参考参数": "引用参数",
    "关联": "关联",
    "相关": "关联",
    "参考": "关联",
}

_INLINE_CODE_STRIP_RE = re.compile(r"`+[^`\n]*`+")
_FENCE_OPEN_RE = re.compile(r"^(`{3,}|~{3,})")
_STRUCTURED_LINK_RE = re.compile(
    r"(?:\*\*)?\s*[\[【［]\s*(?P<relation>[^\]】］\n]{1,24}?)\s*[\]】］]"
    r"\s*(?:\*\*)?\s*[：:]?\s*(?P<link>\[\[[^\]\n]+\]\])"
)
_TRAILING_PAGE_RE = re.compile(
    r"^\s*(?:\*\*)?\s*(?:[：:\-—–]\s*)?(?:[（(]\s*)?"
    r"(?:[pP]\s*\.?\s*(\d+)(?:\s*[-–—~]\s*[pP]?\s*\.?\s*(\d+))?|第\s*(\d+)\s*页)"
    r"\s*(?:[）)])?\s*(?:\*\*)?"
)
_NOTE_PREFIX_RE = re.compile(r"^[\s：:\-—–、,，;；]+")
_PAGE_SECTION_RE = re.compile(
    r"^[pP]\s*\.?\s*(\d+)(?:\s*[-–—~]\s*[pP]?\s*\.?\s*(\d+))?$"
)
_PAGE_MARKER_LINE_RE = re.compile(r"(?m)^>\s*\*\*\[p\.\s*(\d+)\]\*\*")
_PAGE_REF_ANY_RE = re.compile(r"\[p\.\s*(\d+)\]")

SECTION_META = {
    "00-public": {"label": "通用电芯原理", "scope": "public", "order": 1},
    "10-internal": {"label": "内部业务沉淀", "scope": "internal", "order": 2},
    "20-projects": {"label": "课题与流程专题", "scope": "internal", "order": 3},
    "30-references": {"label": "书籍文献与标准库", "scope": "internal", "order": 4},
    "99-inbox": {"label": "收件箱 / 碎片", "scope": "internal", "order": 5},
}

TOP_CATEGORY_MAP = {
    "00-public": "公开总览",
    "10-internal": "内部业务沉淀",
    "20-projects": "课题与流程专题",
    "30-references": "书籍文献库",
    "99-inbox": "收件箱",
}

_CJK_CHAR_RE = re.compile(r"([\u4e00-\u9fff])")
_FTS_TOKEN_RE = re.compile(r"[A-Za-z0-9_]+|[\u4e00-\u9fff]")
_HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_MD_IMAGE_RE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_TABLE_SEP_RE = re.compile(r"^\s*\|?[\s:|-]+\|[\s:|-]*$", re.MULTILINE)
_FENCE_LINE_RE = re.compile(r"```[A-Za-z0-9_+-]*")
_HEADING_PREFIX_RE = re.compile(r"^\s*#{1,6}\s+", re.MULTILINE)
_QUOTE_PREFIX_RE = re.compile(r"^\s*>\s?", re.MULTILINE)
_LIST_PREFIX_RE = re.compile(r"^\s*[-*+]\s+", re.MULTILINE)
_NUM_PREFIX_RE = re.compile(r"^\d+[-_.\s]+")

INTERNAL_SECTIONS = frozenset({"10-internal", "20-projects", "30-references", "99-inbox"})
ALLOWED_ASSET_EXTS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"})
MAX_ASSET_BYTES = 10 * 1024 * 1024
MAX_HISTORY_SNAPSHOTS = 20

PUBLIC_READONLY_MSG = (
    "公开原理骨架默认只读保护，建议点击「+ 建内部补充」在 10-internal/ 记录内部口径。"
)


def _yaml_quote(s: str) -> str:
    """严格序列化 YAML 双引号标量，转义反斜杠与双引号并将换行替换为空格."""
    cleaned = (
        str(s or "")
        .replace("\r\n", " ")
        .replace("\n", " ")
        .replace("\r", " ")
        .replace("\\", "\\\\")
        .replace('"', '\\"')
    )
    return f'"{cleaned}"'


def _yaml_unquote(val: str) -> str:
    s = val.strip()
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        inner = s[1:-1]
        return re.sub(r'\\(["\\])', r"\1", inner)
    if len(s) >= 2 and s[0] == "'" and s[-1] == "'":
        return s[1:-1].replace("''", "'")
    return s


def _split_yaml_inline_list(inner: str) -> List[str]:
    """支持含引号与转义字符的 YAML 行内数组切分."""
    items: List[str] = []
    buf: List[str] = []
    in_quote: Optional[str] = None
    escaped = False

    for ch in inner:
        if escaped:
            buf.append(ch)
            escaped = False
            continue
        if in_quote == '"' and ch == "\\":
            buf.append(ch)
            escaped = True
            continue
        if in_quote is not None:
            buf.append(ch)
            if ch == in_quote:
                in_quote = None
            continue
        if ch in ('"', "'"):
            in_quote = ch
            buf.append(ch)
            continue
        if ch == ",":
            token = "".join(buf).strip()
            if token:
                items.append(_yaml_unquote(token))
            buf = []
            continue
        buf.append(ch)

    tail = "".join(buf).strip()
    if tail:
        items.append(_yaml_unquote(tail))
    return items


@dataclass
class TypedLink:
    target: str
    section: str = ""
    alias: str = ""
    relation: str = "关联"
    page_ref: str = ""
    note: str = ""


def _normalize_relation(raw: str) -> str:
    """将关系标签及其常见同义词归一化为 7 个标准关系标签之一."""
    s = str(raw or "").strip()
    s = re.sub(r"^[\s*_`]+|[\s*_`]+$", "", s)
    s = s.strip("[]【】［］()（）")
    s = s.replace("／", "/").replace("\\", "/")
    s = re.sub(r"\s*/\s*", "/", s)
    s = re.sub(r"\s+", "", s)
    if s in RELATION_TYPES:
        return s
    return _RELATION_SYNONYMS.get(s, "关联")


def _normalize_page_ref_from_section(section: str) -> str:
    m = _PAGE_SECTION_RE.match(str(section or "").strip())
    if not m:
        return ""
    if m.group(2):
        return f"p.{m.group(1)}-p.{m.group(2)}"
    return f"p.{m.group(1)}"


def _clean_note_snippet(text: str, limit: int = 120) -> str:
    """清洗 Markdown 噪音并截断为简洁说明，用于 TypedLink.note 与行内摘要."""
    s = str(text or "")
    s = WIKILINK_RE.sub(
        lambda m: (m.group(3) or m.group(1) or "").strip(),
        s,
    )
    s = _MD_IMAGE_RE.sub(" ", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)
    s = _HTML_TAG_RE.sub(" ", s)
    s = re.sub(r"^\s*>\s?", "", s)
    s = re.sub(r"^\s*#{1,6}\s+", "", s)
    s = re.sub(r"^\s*(?:[-*+]\s+|\d+[.)、]\s*)", "", s)
    s = s.replace("**", "").replace("__", "").replace("~~", "")
    s = s.replace("`", "").replace("*", "")
    s = re.sub(r"\s+", " ", s).strip()
    s = s.strip("：:;；,，。. ")
    if len(s) > limit:
        s = s[:limit].rstrip()
    return s


def _iter_visible_lines(body: str) -> List[str]:
    """按行遍历正文，跳过 ``` / ~~~ 围栏代码块并移除行内代码."""
    out: List[str] = []
    fence_char = ""
    fence_len = 0
    normalized = str(body or "").replace("\r\n", "\n").replace("\r", "\n")
    for raw_line in normalized.split("\n"):
        stripped = raw_line.lstrip()
        fence_match = _FENCE_OPEN_RE.match(stripped)
        if fence_char:
            if (
                fence_match
                and fence_match.group(1)[0] == fence_char
                and len(fence_match.group(1)) >= fence_len
                and stripped[len(fence_match.group(1)) :].strip() == ""
            ):
                fence_char = ""
                fence_len = 0
            continue
        if fence_match:
            fence_char = fence_match.group(1)[0]
            fence_len = len(fence_match.group(1))
            continue
        out.append(_INLINE_CODE_STRIP_RE.sub("", raw_line))
    return out


def _split_trailing_page_ref(remainder: str) -> Tuple[str, str]:
    """解析 wikilink 之后的页码引用（如 （p.48）/ (p.12) / p.8）."""
    m = _TRAILING_PAGE_RE.match(remainder)
    if not m:
        return "", remainder
    if m.group(1):
        if m.group(2):
            page_ref = f"p.{m.group(1)}-p.{m.group(2)}"
        else:
            page_ref = f"p.{m.group(1)}"
    else:
        page_ref = f"p.{m.group(3)}"
    return page_ref, remainder[m.end() :]


def _extract_typed_links(body: str) -> List[TypedLink]:
    """解析正文中的语义双链（含结构化关系标签与普通 wikilink）."""
    typed: List[TypedLink] = []
    for line in _iter_visible_lines(body):
        if "[[" not in line:
            continue
        line_entries: List[Tuple[int, TypedLink]] = []
        structured_spans: List[Tuple[int, int]] = []

        for sm in _STRUCTURED_LINK_RE.finditer(line):
            link_text = sm.group("link")
            wm = WIKILINK_RE.search(link_text)
            if not wm:
                continue
            target = (wm.group(1) or "").strip()
            if not target:
                continue
            section = (wm.group(2) or "").strip()
            alias = (wm.group(3) or "").strip()
            relation = _normalize_relation(sm.group("relation"))

            remainder = line[sm.end() :]
            page_ref, note_part = _split_trailing_page_ref(remainder)
            if not page_ref:
                page_ref = _normalize_page_ref_from_section(section)
            note = _clean_note_snippet(_NOTE_PREFIX_RE.sub("", note_part))

            link_start = sm.start("link")
            link_end = sm.end("link")
            structured_spans.append((link_start, link_end))
            line_entries.append(
                (
                    link_start,
                    TypedLink(
                        target=target,
                        section=section,
                        alias=alias,
                        relation=relation,
                        page_ref=page_ref,
                        note=note,
                    ),
                )
            )

        rest_without_links = WIKILINK_RE.sub("", line)
        informative_note = _clean_note_snippet(rest_without_links)
        full_line_note = (
            _clean_note_snippet(line) if len(informative_note) >= 2 else ""
        )

        for wm in WIKILINK_RE.finditer(line):
            wstart = wm.start()
            wend = wm.end()
            if any(wstart >= s and wend <= e for s, e in structured_spans):
                continue
            target = (wm.group(1) or "").strip()
            if not target:
                continue
            section = (wm.group(2) or "").strip()
            alias = (wm.group(3) or "").strip()
            line_entries.append(
                (
                    wstart,
                    TypedLink(
                        target=target,
                        section=section,
                        alias=alias,
                        relation="关联",
                        page_ref=_normalize_page_ref_from_section(section),
                        note=full_line_note,
                    ),
                )
            )

        line_entries.sort(key=lambda pair: pair[0])
        typed.extend(link for _, link in line_entries)
    return typed


def _extract_wikilinks(body: str) -> List[str]:
    """向后兼容：返回所有 wikilink 的目标文档标题（按出现顺序）."""
    return [link.target for link in _extract_typed_links(body)]


def parse_frontmatter(raw: str) -> Tuple[Dict[str, Any], str]:
    """轻量零依赖 YAML frontmatter 解析器，支持标量、行内数组和短横线列表."""
    m = FRONTMATTER_RE.match(raw)
    if not m:
        return {}, raw
    yaml_text = m.group(1)
    body = raw[m.end() :]
    meta: Dict[str, Any] = {}
    current_key: Optional[str] = None

    for line in yaml_text.splitlines():
        if not line.strip() or line.strip().startswith("#"):
            continue
        if line.startswith("  - ") or line.startswith("- "):
            if current_key is not None:
                item = _yaml_unquote(line.split("- ", 1)[1])
                if not isinstance(meta.get(current_key), list):
                    meta[current_key] = []
                meta[current_key].append(item)
            continue
        if ":" in line:
            key, val = line.split(":", 1)
            key = key.strip()
            val = val.strip()
            current_key = key
            if val == "":
                meta[key] = []
            elif val.startswith("[") and val.endswith("]"):
                inner = val[1:-1].strip()
                meta[key] = _split_yaml_inline_list(inner) if inner else []
            else:
                meta[key] = _yaml_unquote(val)
    return meta, body


def _extract_title(path: Path, meta: Dict[str, Any], body: str) -> str:
    if isinstance(meta.get("title"), str) and meta["title"].strip():
        return meta["title"].strip()
    for line in body.splitlines():
        s = line.strip()
        if s.startswith("# "):
            return s[2:].strip()
    return path.stem


def _fts_segment(text: str) -> str:
    """将中日韩汉字两侧加空格，保留英文/数字连续 token，供 SQLite FTS5 unicode61 精准检索."""
    if not text:
        return ""
    spaced = _CJK_CHAR_RE.sub(r" \1 ", text)
    return re.sub(r"\s+", " ", spaced).strip()


def _clean_markdown_to_text(md: str) -> str:
    """彻底清洗 Markdown 语法噪音，生成干净纯文本（用于检索摘要与 FTS5 索引）."""
    if not md:
        return ""
    text = FRONTMATTER_RE.sub("", md)
    text = _HTML_COMMENT_RE.sub(" ", text)
    text = _FENCE_LINE_RE.sub(" ", text)
    text = _MD_IMAGE_RE.sub(" ", text)
    text = WIKILINK_RE.sub(
        lambda m: (m.group(3) or m.group(1) or "").strip(),
        text,
    )
    text = _MD_LINK_RE.sub(r"\1", text)
    text = _HTML_TAG_RE.sub(" ", text)
    text = _TABLE_SEP_RE.sub(" ", text)
    text = _HEADING_PREFIX_RE.sub("", text)
    text = _QUOTE_PREFIX_RE.sub("", text)
    text = _LIST_PREFIX_RE.sub("", text)
    text = text.replace("|", " ")
    text = text.replace("`", "")
    text = text.replace("**", "").replace("__", "").replace("~~", "").replace("*", "")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def _extract_category(rel_path: str, section: str) -> str:
    """提取干净的短分类名（去掉目录数字前缀或映射顶层分区）."""
    parts = [p for p in rel_path.split("/") if p]
    if len(parts) >= 3:
        sub = _NUM_PREFIX_RE.sub("", parts[1]).strip()
        return sub or parts[1]
    return TOP_CATEGORY_MAP.get(section, SECTION_META.get(section, {}).get("label", section))


def _tokenize(text: str) -> List[str]:
    lowered = text.lower()
    raw_tokens = TOKEN_RE.findall(lowered)
    tokens: List[str] = list(raw_tokens)
    # 中文双字 bigram 提升专业术语检索召回（如 压实、析锂、化成、内阻）
    han_runs = re.findall(r"[\u4e00-\u9fff]{2,}", lowered)
    for run in han_runs:
        for i in range(len(run) - 1):
            tokens.append(run[i : i + 2])
    return tokens


def _format_snap_time(snap_id: str, fallback_mtime: float) -> str:
    m = re.match(r"^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})", snap_id)
    if m:
        y, mo, d, h, mi, s = m.groups()
        return f"{y}-{mo}-{d} {h}:{mi}:{s}"
    return datetime.fromtimestamp(fallback_mtime).strftime("%Y-%m-%d %H:%M:%S")


def _is_internal_rel(rel_path: str) -> bool:
    section = rel_path.split("/", 1)[0] if "/" in rel_path else ""
    return section in INTERNAL_SECTIONS


def _is_public_rel(rel_path: str) -> bool:
    return rel_path == "00-public" or rel_path.startswith("00-public/")


def _has_hidden_part(rel_path: str) -> bool:
    return any(part.startswith(".") for part in rel_path.split("/") if part)


@dataclass
class DocRecord:
    rel_path: str  # posix relative path under kb/, e.g. 00-public/01-材料/xxx.md
    stem: str
    title: str
    section: str
    scope: str  # public | internal
    summary: str
    tags: List[str] = field(default_factory=list)
    aliases: List[str] = field(default_factory=list)
    updated: str = ""
    raw: str = ""
    body: str = ""
    meta: Dict[str, Any] = field(default_factory=dict)
    out_links: List[str] = field(default_factory=list)  # raw wikilink targets
    typed_links: List[TypedLink] = field(default_factory=list)


class KnowledgeBaseEngine:
    def __init__(self, kb_dir: Path) -> None:
        self.kb_dir = kb_dir.resolve()
        self._lock = threading.RLock()
        self._last_index_text: str = ""
        self._mtime_cache: Dict[str, int] = {}
        self._initialized: bool = False
        self.docs: Dict[str, DocRecord] = {}
        self.lookup_map: Dict[str, str] = {}  # lower(stem|title|alias|rel_path) -> rel_path
        self.backlinks: Dict[str, List[Dict[str, Any]]] = {}
        self._fts_conn: Optional[sqlite3.Connection] = None
        self._fts_available: bool = False
        self._init_fts()
        self.bootstrap_internal_templates()
        self.refresh()

    def _init_fts(self) -> None:
        try:
            conn = sqlite3.connect(":memory:", check_same_thread=False)
            conn.execute(
                """
                CREATE VIRTUAL TABLE kb_fts USING fts5(
                    rel_path UNINDEXED,
                    title_seg,
                    aliases_seg,
                    tags_seg,
                    summary_seg,
                    body_seg,
                    tokenize='unicode61'
                )
                """
            )
            conn.commit()
            self._fts_conn = conn
            self._fts_available = True
        except sqlite3.Error:
            self._fts_conn = None
            self._fts_available = False

    def _rebuild_fts_locked(self) -> None:
        if not self._fts_available or self._fts_conn is None:
            return
        try:
            cur = self._fts_conn.cursor()
            cur.execute("DELETE FROM kb_fts")
            rows = []
            for rel, rec in self.docs.items():
                clean_summary = _clean_markdown_to_text(rec.summary)
                clean_body = _clean_markdown_to_text(rec.body)
                rows.append(
                    (
                        rel,
                        _fts_segment(rec.title),
                        _fts_segment(" ".join(rec.aliases)),
                        _fts_segment(" ".join(rec.tags)),
                        _fts_segment(clean_summary),
                        _fts_segment(clean_body),
                    )
                )
            cur.executemany(
                """
                INSERT INTO kb_fts(
                    rel_path, title_seg, aliases_seg, tags_seg, summary_seg, body_seg
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
            self._fts_conn.commit()
        except sqlite3.Error:
            self._fts_available = False

    def bootstrap_internal_templates(self) -> None:
        """首次启动时，把受控模板复制到被 gitignore 保护的内部目录，确保开箱即用且永不误传."""
        for folder in ("00-public", "10-internal", "20-projects", "30-references", "99-inbox"):
            (self.kb_dir / folder).mkdir(parents=True, exist_ok=True)

        tpl_root = self.kb_dir.parent / "templates"
        if not tpl_root.exists():
            return

        mapping = [
            (
                tpl_root / "内部术语与缩写词典-模板.md",
                self.kb_dir / "10-internal" / "内部术语与缩写词典.md",
            ),
            (
                tpl_root / "内部数字化系统与数据口径-模板.md",
                self.kb_dir / "10-internal" / "内部数字化系统与数据口径.md",
            ),
            (
                tpl_root / "项目总览台账-模板.md",
                self.kb_dir / "20-projects" / "00-项目总览台账.md",
            ),
            (
                tpl_root / "BMS参数表传递内部口径-模板.md",
                self.kb_dir / "20-projects" / "BMS参数表传递内部口径.md",
            ),
            (
                tpl_root / "电芯设计-性能映射课题记录-模板.md",
                self.kb_dir / "20-projects" / "电芯设计-性能映射课题记录.md",
            ),
            (
                tpl_root / "极片缺陷视觉检测课题-模板.md",
                self.kb_dir / "20-projects" / "极片缺陷视觉检测课题.md",
            ),
            (
                tpl_root / "书籍与文献精读索引-模板.md",
                self.kb_dir / "30-references" / "00-书籍与文献库导引.md",
            ),
            (
                tpl_root / "收件箱使用说明-模板.md",
                self.kb_dir / "99-inbox" / "README-收件箱说明.md",
            ),
        ]

        # 仅在对应内部目录尚无任何 .md 笔记时初始化，避免覆盖或复活用户删除的文件
        internal_empty = not any(self.kb_dir.joinpath("10-internal").glob("*.md"))
        projects_empty = not any(self.kb_dir.joinpath("20-projects").glob("*.md"))
        references_empty = not any(self.kb_dir.joinpath("30-references").glob("*.md"))
        inbox_empty = not any(self.kb_dir.joinpath("99-inbox").glob("*.md"))

        for src, dst in mapping:
            if not src.exists() or dst.exists():
                continue
            parent_name = dst.parent.name
            if (
                (parent_name == "10-internal" and internal_empty)
                or (parent_name == "20-projects" and projects_empty)
                or (parent_name == "30-references" and references_empty)
                or (parent_name == "99-inbox" and inbox_empty)
            ):
                shutil.copy2(src, dst)

    def _safe_path(self, rel_path: str) -> Path:
        clean = rel_path.strip().replace("\\", "/").lstrip("/")
        if not clean:
            raise ValueError("路径不能为空")
        if not clean.endswith(".md"):
            clean += ".md"
        target = (self.kb_dir / clean).resolve()
        if not target.is_relative_to(self.kb_dir):
            raise ValueError("非法路径：禁止越界访问知识库外部目录")
        return target

    @staticmethod
    def _atomic_write_text(target: Path, content: str) -> None:
        """跨进程/多线程安全原子写，避免 Windows 并发写 [WinError 32]."""
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = target.parent / f".{target.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        try:
            tmp_path.write_text(content, encoding="utf-8")
            os.replace(tmp_path, target)
        except Exception:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
            raise

    @staticmethod
    def _atomic_write_bytes(target: Path, data: bytes) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = target.parent / f".{target.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        try:
            tmp_path.write_bytes(data)
            os.replace(tmp_path, target)
        except Exception:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
            raise

    def _scan_md_mtimes(self) -> Dict[str, Tuple[Path, int]]:
        """遍历知识库 .md 文件并跳过所有以 '.' 开头的隐藏目录与隐藏文件."""
        found: Dict[str, Tuple[Path, int]] = {}
        for root, dirnames, filenames in os.walk(self.kb_dir):
            # 原地裁剪隐藏目录（.history, .trash, .git 等），避免深入扫描历史快照
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            root_path = Path(root)
            for fname in sorted(filenames):
                if fname.startswith(".") or not fname.endswith(".md"):
                    continue
                md_path = root_path / fname
                rel = md_path.relative_to(self.kb_dir).as_posix()
                if rel == "INDEX.md" or _has_hidden_part(rel):
                    continue
                try:
                    mtime_ns = md_path.stat().st_mtime_ns
                except OSError:
                    continue
                found[rel] = (md_path, mtime_ns)
        return found

    def _parse_doc_file(self, rel: str, md_path: Path) -> DocRecord:
        raw = md_path.read_text(encoding="utf-8", errors="replace")
        meta, body = parse_frontmatter(raw)
        title = _extract_title(md_path, meta, body)
        section = rel.split("/", 1)[0] if "/" in rel else "root"
        scope = "public" if section == "00-public" else "internal"
        summary = str(meta.get("summary", "") or "").strip()
        if not summary:
            for line in body.splitlines():
                s = line.strip()
                if s and not s.startswith(("#", ">", "|", "-", "```", "<!--")):
                    summary = s[:90]
                    break
        tags = meta.get("tags", [])
        if isinstance(tags, str):
            tags = [tags]
        aliases = meta.get("aliases", [])
        if isinstance(aliases, str):
            aliases = [aliases]
        updated = str(meta.get("updated", "") or "")
        typed_links = _extract_typed_links(body)
        out_links = [link.target for link in typed_links]

        return DocRecord(
            rel_path=rel,
            stem=md_path.stem,
            title=title,
            section=section,
            scope=scope,
            summary=summary,
            tags=[str(t) for t in tags],
            aliases=[str(a) for a in aliases],
            updated=updated,
            raw=raw,
            body=body,
            meta=meta,
            out_links=out_links,
            typed_links=typed_links,
        )

    def refresh(self) -> bool:
        """增量刷新索引；若磁盘无任何变更则 O(1) 返回 False，有变更时返回 True."""
        with self._lock:
            return self._refresh_locked()

    def _refresh_locked(self) -> bool:
        scanned = self._scan_md_mtimes()
        current_mtimes = {rel: info[1] for rel, info in scanned.items()}

        if self._initialized and current_mtimes == self._mtime_cache:
            return False

        docs: Dict[str, DocRecord] = {}
        lookup: Dict[str, str] = {}

        for rel in sorted(scanned.keys()):
            md_path, mtime_ns = scanned[rel]
            cached_mtime = self._mtime_cache.get(rel)
            if cached_mtime == mtime_ns and rel in self.docs:
                rec = self.docs[rel]
            else:
                rec = self._parse_doc_file(rel, md_path)
            docs[rel] = rec

            # 构建双链名称索引（优先精确 stem，再 title / alias / 无后缀路径）
            keys = [
                rel.lower(),
                rel[:-3].lower(),
                rec.stem.lower(),
                rec.title.lower(),
            ] + [a.lower() for a in rec.aliases]
            for k in keys:
                if k and k not in lookup:
                    lookup[k] = rel

        # 计算反向链接
        backlinks: Dict[str, List[Dict[str, Any]]] = {rel: [] for rel in docs}
        for src_rel, rec in docs.items():
            seen_keys = set()
            typed_links = rec.typed_links
            if not typed_links and rec.out_links:
                typed_links = [TypedLink(target=t) for t in rec.out_links]
            for link in typed_links:
                resolved = lookup.get(link.target.strip().lower())
                if not resolved or resolved == src_rel:
                    continue
                dedup_key = (
                    src_rel,
                    link.relation,
                    link.section,
                    link.page_ref,
                )
                if dedup_key in seen_keys:
                    continue
                seen_keys.add(dedup_key)
                backlinks[resolved].append(
                    {
                        "path": src_rel,
                        "title": rec.title,
                        "scope": rec.scope,
                        "section": rec.section,
                        "summary": rec.summary,
                        "relation": link.relation,
                        "targetSection": link.section,
                        "pageRef": link.page_ref,
                        "note": link.note,
                    }
                )

        self.docs = docs
        self.lookup_map = lookup
        self.backlinks = backlinks
        self._mtime_cache = current_mtimes
        self._initialized = True
        self._rebuild_fts_locked()
        self._write_index_file()
        return True

    @staticmethod
    def _format_index_doc_line(
        rec: DocRecord,
        summary_limit: Optional[int] = None,
        include_meta: bool = True,
    ) -> str:
        summary = rec.summary
        if summary_limit is not None and len(summary) > summary_limit:
            summary = summary[:summary_limit].rstrip() + "…"
        alias_str = (
            f" | 别名: {', '.join(rec.aliases)}"
            if include_meta and rec.aliases
            else ""
        )
        tag_str = (
            f" | 标签: {', '.join(rec.tags[:5])}"
            if include_meta and rec.tags
            else ""
        )
        return f"- `{rec.rel_path}` — **{rec.title}**：{summary}{alias_str}{tag_str}"

    def _render_index_sections(
        self,
        records: List[DocRecord],
        total_count: Optional[int] = None,
        summary_limit: Optional[int] = None,
        include_meta: bool = True,
    ) -> str:
        lines = [
            "# 知识库总索引（自动生成，勿手动修改）",
            "",
            f"> 文档总数：{len(self.docs) if total_count is None else total_count} 篇 "
            "| 用于大模型全库问答时精准定位相关笔记。",
            "",
        ]
        grouped: Dict[str, List[DocRecord]] = {}
        for rec in records:
            grouped.setdefault(rec.section, []).append(rec)

        section_order = sorted(
            grouped.keys(),
            key=lambda s: SECTION_META.get(s, {"order": 99})["order"],
        )
        for sec in section_order:
            label = SECTION_META.get(sec, {"label": sec})["label"]
            lines.append(f"## {sec} · {label}")
            for rec in sorted(grouped[sec], key=lambda r: r.rel_path):
                lines.append(
                    self._format_index_doc_line(
                        rec,
                        summary_limit=summary_limit,
                        include_meta=include_meta,
                    )
                )
            lines.append("")
        return "\n".join(lines)

    def _write_index_file(self) -> None:
        """自动生成精简版 INDEX.md，供公司大模型两段式全库路由使用."""
        content = self._render_index_sections(list(self.docs.values()))
        idx_path = self.kb_dir / "INDEX.md"
        if content == self._last_index_text and idx_path.exists():
            return
        self._last_index_text = content
        try:
            self._atomic_write_text(idx_path, content)
        except OSError:
            idx_path.write_text(content, encoding="utf-8")

    # ---------------------- 历史快照 (.history) ----------------------
    def _history_dir(self, rel_path: str) -> Path:
        target = self._safe_path(rel_path)
        normalized_rel = target.relative_to(self.kb_dir).as_posix()
        hist_root = (self.kb_dir / ".history").resolve()
        hist_dir = (hist_root / normalized_rel).resolve()
        if not hist_dir.is_relative_to(hist_root):
            raise ValueError("非法历史快照路径")
        return hist_dir

    def _save_history_snapshot(
        self, rel_path: str, old_content: str, new_content: Optional[str] = None
    ) -> Optional[str]:
        if not _is_internal_rel(rel_path):
            return None
        if new_content is not None and old_content == new_content:
            return None

        hist_dir = self._history_dir(rel_path)
        hist_dir.mkdir(parents=True, exist_ok=True)

        ts = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        snap_path = hist_dir / f"{ts}.md"
        suffix = 1
        while snap_path.exists():
            snap_path = hist_dir / f"{ts}-{suffix}.md"
            suffix += 1

        self._atomic_write_text(snap_path, old_content)

        # 保留最近 MAX_HISTORY_SNAPSHOTS 个快照，自动清理最旧快照
        snaps = sorted(hist_dir.glob("*.md"), key=lambda p: p.name, reverse=True)
        for stale in snaps[MAX_HISTORY_SNAPSHOTS:]:
            try:
                stale.unlink(missing_ok=True)
            except OSError:
                pass
        return snap_path.stem

    def _list_history_locked(self, rel_path: str) -> List[Dict[str, Any]]:
        try:
            hist_dir = self._history_dir(rel_path)
        except ValueError:
            return []
        if not hist_dir.is_dir():
            return []
        items: List[Dict[str, Any]] = []
        for snap_path in sorted(hist_dir.glob("*.md"), key=lambda p: p.name, reverse=True):
            try:
                st = snap_path.stat()
            except OSError:
                continue
            items.append(
                {
                    "id": snap_path.stem,
                    "createdAt": _format_snap_time(snap_path.stem, st.st_mtime),
                    "size": st.st_size,
                }
            )
        return items

    def list_history(self, rel_path: str) -> List[Dict[str, Any]]:
        with self._lock:
            return self._list_history_locked(rel_path)

    def get_history_item(self, rel_path: str, snap_id: str) -> Optional[str]:
        clean_id = snap_id.strip()
        if not clean_id or not SAFE_SNAP_ID_RE.match(clean_id):
            return None
        with self._lock:
            hist_dir = self._history_dir(rel_path)
            snap_path = (hist_dir / f"{clean_id}.md").resolve()
            if not snap_path.is_relative_to(hist_dir) or not snap_path.is_file():
                return None
            return snap_path.read_text(encoding="utf-8", errors="replace")

    def restore_history(self, rel_path: str, snap_id: str) -> Dict[str, Any]:
        with self._lock:
            target = self._safe_path(rel_path)
            normalized_rel = target.relative_to(self.kb_dir).as_posix()
            if _is_public_rel(normalized_rel):
                raise PermissionError(PUBLIC_READONLY_MSG)
            if not _is_internal_rel(normalized_rel):
                raise PermissionError("仅允许对内部笔记执行历史版本回滚。")

            snap_content = self.get_history_item(normalized_rel, snap_id)
            if snap_content is None:
                raise FileNotFoundError(f"未找到历史快照：{snap_id}")

            # save_doc 会在覆盖前自动将当前版本存入 .history，确保回滚可逆
            return self.save_doc(normalized_rel, snap_content, allow_public_override=False)

    # ---------------------- 读写 / 重命名 / 软删除 / 资产 ----------------------
    def doc_exists(self, rel_path: str) -> Dict[str, Any]:
        with self._lock:
            target = self._safe_path(rel_path)
            normalized_rel = target.relative_to(self.kb_dir).as_posix()
            scope = "public" if _is_public_rel(normalized_rel) else "internal"
            return {
                "exists": target.is_file(),
                "path": normalized_rel,
                "scope": scope,
            }

    def resolve_wikilink(self, target: str) -> Optional[str]:
        with self._lock:
            return self.lookup_map.get(target.strip().lower())

    def get_tree(self) -> Dict[str, Any]:
        """构建前端侧边栏目录树 + 统计信息."""
        with self._lock:
            return self._get_tree_locked()

    def _get_tree_locked(self) -> Dict[str, Any]:
        sections: Dict[str, Any] = {}
        for sec_id, info in SECTION_META.items():
            sections[sec_id] = {
                "id": sec_id,
                "label": info["label"],
                "scope": info["scope"],
                "order": info["order"],
                "folders": {},
                "files": [],
            }

        for rec in sorted(self.docs.values(), key=lambda r: r.rel_path):
            sec = sections.setdefault(
                rec.section,
                {
                    "id": rec.section,
                    "label": rec.section,
                    "scope": rec.scope,
                    "order": 99,
                    "folders": {},
                    "files": [],
                },
            )
            parts = rec.rel_path.split("/")
            item = {
                "path": rec.rel_path,
                "title": rec.title,
                "stem": rec.stem,
                "scope": rec.scope,
                "summary": rec.summary,
                "tags": rec.tags,
                "updated": rec.updated,
            }
            if len(parts) <= 2:
                sec["files"].append(item)
            else:
                sub = "/".join(parts[1:-1])
                sec["folders"].setdefault(sub, []).append(item)

        ordered_sections = []
        for sec in sorted(sections.values(), key=lambda x: x["order"]):
            folders_list = [
                {"name": fname, "files": flist}
                for fname, flist in sorted(sec["folders"].items())
            ]
            ordered_sections.append(
                {
                    "id": sec["id"],
                    "label": sec["label"],
                    "scope": sec["scope"],
                    "folders": folders_list,
                    "files": sec["files"],
                }
            )

        public_count = sum(1 for d in self.docs.values() if d.scope == "public")
        internal_count = len(self.docs) - public_count
        return {
            "total": len(self.docs),
            "publicCount": public_count,
            "internalCount": internal_count,
            "sections": ordered_sections,
            "linkMap": self.lookup_map,
        }

    def get_doc(self, rel_path: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            rec = self.docs.get(rel_path)
            if not rec:
                return None
            resolved_out = []
            typed_links = rec.typed_links
            if not typed_links and rec.out_links:
                typed_links = [TypedLink(target=t) for t in rec.out_links]
            for link in typed_links:
                dst = self.lookup_map.get(link.target.strip().lower())
                dst_rec = self.docs.get(dst) if dst else None
                resolved_out.append(
                    {
                        "target": link.target,
                        "path": dst,
                        "section": link.section,
                        "relation": link.relation,
                        "pageRef": link.page_ref,
                        "note": link.note,
                        "resolvedTitle": dst_rec.title if dst_rec else "",
                        "resolvedScope": dst_rec.scope if dst_rec else "",
                        "resolvedSection": dst_rec.section if dst_rec else "",
                    }
                )
            return {
                "path": rec.rel_path,
                "stem": rec.stem,
                "title": rec.title,
                "section": rec.section,
                "scope": rec.scope,
                "summary": rec.summary,
                "tags": rec.tags,
                "aliases": rec.aliases,
                "updated": rec.updated,
                "meta": rec.meta,
                "raw": rec.raw,
                "body": rec.body,
                "outLinks": resolved_out,
                "backlinks": self.backlinks.get(rec.rel_path, []),
                "historyCount": len(self._list_history_locked(rec.rel_path)),
            }

    @staticmethod
    def _bump_frontmatter_updated(content: str, today_str: str) -> str:
        """仅更新 YAML frontmatter 内部的 updated 字段，避免误改正文内容."""
        m = FRONTMATTER_RE.match(content)
        if not m:
            return content
        fm = m.group(1)
        if re.search(r"(?m)^updated:\s*", fm):
            new_fm = re.sub(r"(?m)^(updated:\s*).*$", rf"\g<1>{today_str}", fm, count=1)
        else:
            new_fm = fm.rstrip() + f"\nupdated: {today_str}"
        return f"---\n{new_fm}\n---\n" + content[m.end() :]

    @staticmethod
    def _update_title_in_markdown(raw: str, old_title: str, new_title: str) -> str:
        """同步更新 YAML title 与正文首个 # 标题."""
        today_str = date.today().isoformat()
        quoted_title = _yaml_quote(new_title)
        m = FRONTMATTER_RE.match(raw)
        if m:
            fm = m.group(1)
            body = raw[m.end() :]
            if re.search(r"(?m)^title:\s*", fm):
                new_fm = re.sub(
                    r"(?m)^title:\s*.*$", lambda _: f"title: {quoted_title}", fm, count=1
                )
            else:
                new_fm = f"title: {quoted_title}\n" + fm
            if re.search(r"(?m)^updated:\s*", new_fm):
                new_fm = re.sub(r"(?m)^(updated:\s*).*$", rf"\g<1>{today_str}", new_fm, count=1)
            else:
                new_fm = new_fm.rstrip() + f"\nupdated: {today_str}"
            prefix = f"---\n{new_fm}\n---\n"
        else:
            prefix = ""
            body = raw

        lines = body.splitlines(keepends=True)
        replaced = False
        for idx, line in enumerate(lines):
            stripped = line.strip()
            if stripped.startswith("# "):
                h1_text = stripped[2:].strip()
                if h1_text == old_title or not replaced:
                    eol = "\n" if line.endswith("\n") else ""
                    lines[idx] = f"# {new_title}{eol}"
                    replaced = True
                    break

        return prefix + "".join(lines)

    def save_doc(
        self,
        rel_path: str,
        content: str,
        allow_public_override: bool = False,
        mode: str = "overwrite",
    ) -> Dict[str, Any]:
        with self._lock:
            target = self._safe_path(rel_path)
            normalized_rel = target.relative_to(self.kb_dir).as_posix()

            if _has_hidden_part(normalized_rel) or normalized_rel == "INDEX.md":
                raise PermissionError("禁止直接修改系统隐藏目录或自动索引文件。")
            if _is_public_rel(normalized_rel) and not allow_public_override:
                raise PermissionError(PUBLIC_READONLY_MSG)

            today_str = date.today().isoformat()
            existed = target.is_file()
            old_content = target.read_text(encoding="utf-8", errors="replace") if existed else ""

            if mode == "append" and existed:
                _, incoming_body = parse_frontmatter(content)
                incoming_clean = incoming_body.strip()
                if incoming_clean:
                    merged = old_content.rstrip() + "\n\n" + incoming_clean + "\n"
                else:
                    merged = old_content
                final_content = self._bump_frontmatter_updated(merged, today_str)
            else:
                final_content = self._bump_frontmatter_updated(content, today_str)

            if existed:
                self._save_history_snapshot(normalized_rel, old_content, final_content)

            self._atomic_write_text(target, final_content)
            self._mtime_cache[normalized_rel] = -1
            self._refresh_locked()
            doc = self.get_doc(normalized_rel)
            assert doc is not None
            return doc

    def create_doc(
        self,
        folder: str,
        filename: str,
        title: str,
        summary: str = "",
        tags: Optional[List[str]] = None,
        body: str = "",
    ) -> Dict[str, Any]:
        safe_folder = folder.strip().strip("/").replace("\\", "/") or "10-internal"
        if _is_public_rel(safe_folder):
            raise PermissionError(PUBLIC_READONLY_MSG)

        safe_name = re.sub(r'[<>:"/\\|?*]+', "-", filename.strip() or title.strip())
        if not safe_name:
            safe_name = f"笔记-{date.today().isoformat()}"
        if not safe_name.endswith(".md"):
            safe_name += ".md"
        rel_path = f"{safe_folder}/{safe_name}"

        with self._lock:
            target = self._safe_path(rel_path)
            normalized_rel = target.relative_to(self.kb_dir).as_posix()
            if _is_public_rel(normalized_rel):
                raise PermissionError(PUBLIC_READONLY_MSG)
            if target.exists():
                raise FileExistsError(f"文件已存在：{normalized_rel}")

            today_str = date.today().isoformat()
            tag_list = [str(t).strip() for t in (tags or []) if str(t).strip()]
            tags_yaml = "[" + ", ".join(_yaml_quote(t) for t in tag_list) + "]"
            scope_tag = "public" if _is_public_rel(normalized_rel) else "internal"
            clean_title = title.strip() or target.stem

            if not body.strip():
                body_content = f"# {clean_title}\n\n## 核心要点\n\n- \n\n## 关联知识\n\n- [[]]\n"
            elif not body.lstrip().startswith("# "):
                body_content = f"# {clean_title}\n\n{body}"
            else:
                body_content = body

            content = (
                "---\n"
                f"title: {_yaml_quote(clean_title)}\n"
                f"scope: {scope_tag}\n"
                f"aliases: []\n"
                f"tags: {tags_yaml}\n"
                f"created: {today_str}\n"
                f"updated: {today_str}\n"
                f"summary: {_yaml_quote(summary.strip())}\n"
                "---\n\n"
                f"{body_content.strip()}\n"
            )
            return self.save_doc(normalized_rel, content)

    def rename_doc(
        self, old_path: str, new_folder: str, new_title: str
    ) -> Tuple[Dict[str, Any], int]:
        """重命名/移动内部笔记，并自动重构所有内部笔记中指向该文档的 [[双链]]."""
        with self._lock:
            old_target = self._safe_path(old_path)
            old_rel = old_target.relative_to(self.kb_dir).as_posix()
            if _is_public_rel(old_rel) or not _is_internal_rel(old_rel):
                raise PermissionError(
                    "仅允许重命名或移动内部笔记（10-internal / 20-projects / 30-references / 99-inbox），公开区只读保护。"
                )
            if not old_target.is_file():
                raise FileNotFoundError(f"未找到文档：{old_rel}")

            clean_folder = new_folder.strip().strip("/").replace("\\", "/")
            if not clean_folder:
                clean_folder = old_rel.rsplit("/", 1)[0]
            if _is_public_rel(clean_folder) or not _is_internal_rel(f"{clean_folder}/x.md"):
                raise PermissionError(
                    "目标目录仅允许位于 10-internal / 20-projects / 30-references / 99-inbox，禁止移入公开区。"
                )

            clean_title = new_title.strip()
            if not clean_title:
                raise ValueError("新标题不能为空")
            safe_name = re.sub(r'[<>:"/\\|?*]+', "-", clean_title).strip()
            if not safe_name:
                raise ValueError("新标题无法生成合法文件名")
            if not safe_name.endswith(".md"):
                safe_name += ".md"

            new_rel_raw = f"{clean_folder}/{safe_name}"
            new_target = self._safe_path(new_rel_raw)
            new_rel = new_target.relative_to(self.kb_dir).as_posix()
            if not _is_internal_rel(new_rel):
                raise PermissionError("目标路径越出内部目录范围。")
            if new_target != old_target and new_target.exists():
                raise FileExistsError(f"目标文件已存在：{new_rel}")

            old_raw = old_target.read_text(encoding="utf-8", errors="replace")
            old_meta, old_body = parse_frontmatter(old_raw)
            old_title = _extract_title(old_target, old_meta, old_body)
            old_stem = old_target.stem

            # 先备份旧版本至 .history
            self._save_history_snapshot(old_rel, old_raw, new_content=None)

            updated_raw = self._update_title_in_markdown(old_raw, old_title, clean_title)
            self._atomic_write_text(new_target, updated_raw)
            if new_target != old_target:
                old_target.unlink()

            # 自动重构所有内部笔记中指向 old_title / old_stem 的 [[双链]]（不触碰 00-public）
            old_names_lower = {old_title.lower(), old_stem.lower()}
            updated_links_count = 0

            def _replace_match(match: re.Match[str]) -> str:
                target_name = match.group(2)
                if target_name is None:
                    return match.group(0)
                stripped_target = target_name.strip()
                suffix = match.group(3) or ""
                if stripped_target.lower() in old_names_lower and stripped_target != clean_title:
                    return f"[[{clean_title}{suffix}]]"
                return match.group(0)

            scanned = self._scan_md_mtimes()
            for rel, (md_path, _) in scanned.items():
                if not _is_internal_rel(rel):
                    continue
                content = md_path.read_text(encoding="utf-8", errors="replace")
                new_content = CODE_OR_WIKILINK_RE.sub(_replace_match, content)
                if new_content != content:
                    self._save_history_snapshot(rel, content, new_content)
                    self._atomic_write_text(md_path, new_content)
                    self._mtime_cache[rel] = -1
                    updated_links_count += 1

            self._mtime_cache[old_rel] = -1
            self._mtime_cache[new_rel] = -1
            self._refresh_locked()
            new_doc = self.get_doc(new_rel)
            assert new_doc is not None
            return new_doc, updated_links_count

    def delete_doc(self, rel_path: str) -> str:
        """将内部笔记软删除至 kb/.trash/，删除前自动写入 .history 快照."""
        with self._lock:
            target = self._safe_path(rel_path)
            normalized_rel = target.relative_to(self.kb_dir).as_posix()
            if _is_public_rel(normalized_rel) or not _is_internal_rel(normalized_rel):
                raise PermissionError(
                    "仅允许删除内部笔记（10-internal / 20-projects / 30-references / 99-inbox），公开区只读保护。"
                )
            if not target.is_file():
                raise FileNotFoundError(f"未找到文档：{normalized_rel}")

            old_content = target.read_text(encoding="utf-8", errors="replace")
            self._save_history_snapshot(normalized_rel, old_content, new_content=None)

            trash_dir = self.kb_dir / ".trash"
            trash_dir.mkdir(parents=True, exist_ok=True)
            ts = datetime.now().strftime("%Y%m%d-%H%M%S")
            flat_name = normalized_rel.replace("/", "__")
            trash_target = trash_dir / f"{ts}__{flat_name}"
            if trash_target.exists():
                ts_us = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
                trash_target = trash_dir / f"{ts_us}__{flat_name}"

            shutil.move(str(target), str(trash_target))
            self._mtime_cache[normalized_rel] = -1
            self._refresh_locked()
            return trash_target.relative_to(self.kb_dir).as_posix()

    def save_asset(self, doc_path: str, filename: str, raw_bytes: bytes) -> Dict[str, str]:
        """保存粘贴/上传的图片到 kb/10-internal/assets/ 并计算相对 Markdown 引用路径."""
        clean_name = Path(filename.strip()).name
        ext = Path(clean_name).suffix.lower()
        if ext not in ALLOWED_ASSET_EXTS:
            raise ValueError(
                f"不支持的图片格式：{ext or '(无扩展名)'}，仅支持 .png/.jpg/.jpeg/.webp/.gif/.svg"
            )
        if not raw_bytes:
            raise ValueError("图片内容为空")
        if len(raw_bytes) > MAX_ASSET_BYTES:
            raise ValueError("单张图片大小超过 10MB 限制")

        orig_stem = Path(clean_name).stem
        safe_stem = re.sub(r'[<>:"/\\|?*\s]+', "-", orig_stem).strip("-.") or "image"
        safe_stem = safe_stem[:60]

        assets_dir = self.kb_dir / "10-internal" / "assets"
        assets_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.now().strftime("%Y%m%d-%H%M%S")
        dest = assets_dir / f"{ts}-{safe_stem}{ext}"
        if dest.exists():
            ts_us = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            dest = assets_dir / f"{ts_us}-{safe_stem}{ext}"

        self._atomic_write_bytes(dest, raw_bytes)
        asset_rel = dest.relative_to(self.kb_dir).as_posix()

        if doc_path.strip():
            doc_target = self._safe_path(doc_path)
            rel_src = os.path.relpath(dest, start=doc_target.parent).replace("\\", "/")
        else:
            rel_src = asset_rel

        return {
            "assetPath": asset_rel,
            "markdownSrc": rel_src,
            "markdown": f"![{safe_stem}]({rel_src})",
        }

    # ---------------------- 智能章节上下文截取 ----------------------
    def smart_excerpt(self, rel_path: str, query: str, budget_chars: int = 7500) -> str:
        """超长文档按 ## 章节智能截取：优先保留开头导语、内部业务/内部口径章节及高相关章节."""
        with self._lock:
            rec = self.docs.get(rel_path)
            if not rec:
                return ""
            body = rec.body

        if len(body) <= budget_chars:
            return body

        sections = re.split(r"(?=\n## )", body)
        if len(sections) <= 2:
            alt_sections: List[str] = []
            page_markers = list(_PAGE_MARKER_LINE_RE.finditer(body))
            if page_markers:
                header = body[: page_markers[0].start()]
                pages: List[str] = []
                for idx, marker in enumerate(page_markers):
                    end = (
                        page_markers[idx + 1].start()
                        if idx + 1 < len(page_markers)
                        else len(body)
                    )
                    pages.append(body[marker.start() : end])
                # 每 2 个连续页合并为一个评分块，避免上下文被切碎
                page_chunks = [header] + [
                    "".join(pages[i : i + 2]) for i in range(0, len(pages), 2)
                ]
                if len(page_chunks) > 2:
                    alt_sections = page_chunks
            if len(alt_sections) <= 2 and "\n### " in body:
                heading_chunks = re.split(r"(?=\n### )", body)
                if len(heading_chunks) > len(sections) and len(heading_chunks) > 2:
                    alt_sections = heading_chunks
            if alt_sections:
                sections = alt_sections
            elif len(sections) <= 1:
                return (
                    body[:budget_chars]
                    + "\n\n...（中间低相关章节已省略）...\n\n"
                )

        q_lower = query.strip().lower()
        q_tokens = set(_tokenize(query))

        intro_idx = 0
        internal_indices: List[int] = []
        scored_others: List[Tuple[float, int]] = []

        for idx in range(1, len(sections)):
            sec = sections[idx]
            first_line = sec.strip().splitlines()[0] if sec.strip() else ""
            if ("内部业务" in first_line) or ("内部口径" in first_line) or ("内部业务" in sec) or ("内部口径" in sec):
                internal_indices.append(idx)
                continue

            sec_lower = sec.lower()
            score = 0.0
            if q_lower and q_lower in first_line.lower():
                score += 20.0
            if q_lower and q_lower in sec_lower:
                score += 10.0
            if q_tokens:
                head_tokens = set(_tokenize(first_line))
                sec_tokens = set(_tokenize(sec))
                score += 4.0 * len(q_tokens & head_tokens)
                score += 1.0 * len(q_tokens & sec_tokens)
            scored_others.append((score, idx))

        scored_others.sort(key=lambda pair: (-pair[0], pair[1]))

        kept_texts: Dict[int, str] = {}
        used = 0
        omission_marker = "\n\n...（中间低相关章节已省略）...\n\n"
        marker_len = len(omission_marker)

        def _try_add(idx: int, max_share: Optional[int] = None) -> None:
            nonlocal used
            if idx in kept_texts:
                return
            reserve = marker_len if idx == intro_idx else marker_len * 2
            remaining = budget_chars - used - reserve
            if remaining < 200:
                return
            text = sections[idx]
            cap = min(remaining, max_share) if max_share is not None else remaining
            if len(text) <= cap:
                kept_texts[idx] = text
                used += len(text) + reserve
            elif cap >= 300:
                kept_texts[idx] = text[: cap - 20].rstrip() + "\n...（本节过长已略）"
                used += len(kept_texts[idx]) + reserve

        # 1. 优先保留开头导语（限制最多占总预算 40%，给尾部内部口径与高相关章节留空间）
        _try_add(intro_idx, max_share=max(600, int(budget_chars * 0.4)))

        # 2. 优先保留含「内部业务 / 内部口径」的补充章节
        for idx in internal_indices:
            _try_add(idx)

        # 3. 按关键词匹配得分降序填充其余章节
        for _, idx in scored_others:
            if budget_chars - used < 200:
                break
            _try_add(idx)

        ordered_indices = sorted(kept_texts.keys())
        parts: List[str] = []
        prev_idx: Optional[int] = None
        for idx in ordered_indices:
            if prev_idx is not None and idx > prev_idx + 1:
                parts.append(omission_marker)
            parts.append(kept_texts[idx])
            prev_idx = idx
        if prev_idx is not None and prev_idx < len(sections) - 1:
            parts.append(omission_marker)

        return "".join(parts).strip()

    # ---------------------- 检索 / 索引 / 图谱 / 指纹 ----------------------
    def search(self, query: str, limit: int = 15, scope: str = "all") -> List[Dict[str, Any]]:
        with self._lock:
            return self._search_locked(query, limit=limit, scope=scope)

    @staticmethod
    def _build_fts_queries(query: str) -> Tuple[str, str, str]:
        """构造安全的 FTS5 MATCH 表达式：(strict_and, phrase_or, token_or)."""
        terms = [t for t in re.split(r"\s+", query.strip()) if t]
        phrases: List[str] = []
        all_tokens: List[str] = []
        seen_tokens = set()

        for term in terms:
            seg = _fts_segment(term)
            toks = _FTS_TOKEN_RE.findall(seg)
            if not toks:
                continue
            safe_toks = [t.replace('"', "") for t in toks if t.replace('"', "")]
            if not safe_toks:
                continue
            phrase_expr = '"' + " ".join(safe_toks) + '"'
            if phrase_expr not in phrases:
                phrases.append(phrase_expr)
            for t in safe_toks:
                tl = t.lower()
                if tl not in seen_tokens:
                    seen_tokens.add(tl)
                    all_tokens.append(f'"{t}"')

        strict_and = " AND ".join(phrases) if phrases else ""
        phrase_or = " OR ".join(phrases) if len(phrases) > 1 else ""
        token_or = " OR ".join(all_tokens) if len(all_tokens) > 1 else ""
        return strict_and, phrase_or, token_or

    def _format_search_hit(
        self, rec: DocRecord, score: float, query: str
    ) -> Dict[str, Any]:
        clean_summary = _clean_markdown_to_text(rec.summary)
        snippet = (
            self._build_clean_snippet(rec.body, query, clean_summary)
            if query.strip()
            else clean_summary
        )
        return {
            "path": rec.rel_path,
            "title": rec.title,
            "scope": rec.scope,
            "section": rec.section,
            "category": _extract_category(rec.rel_path, rec.section),
            "summary": clean_summary,
            "tags": rec.tags,
            "updated": rec.updated,
            "score": round(float(score), 2),
            "snippet": snippet,
        }

    def _search_locked(self, query: str, limit: int = 15, scope: str = "all") -> List[Dict[str, Any]]:
        q = query.strip()
        if not q:
            items = list(self.docs.values())
            if scope != "all":
                items = [d for d in items if d.scope == scope]
            return [self._format_search_hit(d, 1.0, "") for d in items[:limit]]

        # 1. 优先走 SQLite FTS5 + BM25 工业级全文检索
        if self._fts_available and self._fts_conn is not None:
            fts_results = self._search_fts_locked(q, limit=limit, scope=scope)
            if fts_results is not None:
                if fts_results:
                    return fts_results
                # FTS5 无命中时仍尝试字面兜底（例如特殊符号组合 "$/kWh"）

        # 2. 兜底评分（特殊符号或极端语法回退）
        return self._search_fallback_locked(q, limit=limit, scope=scope)

    def _search_fts_locked(
        self, q: str, limit: int, scope: str
    ) -> Optional[List[Dict[str, Any]]]:
        assert self._fts_conn is not None
        strict_and, phrase_or, token_or = self._build_fts_queries(q)
        if not strict_and:
            return []

        q_lower = q.lower()
        scores_by_rel: Dict[str, float] = {}

        def _run_match(match_expr: str, tier_bonus: float, weight_scale: float) -> None:
            if not match_expr:
                return
            rows = self._fts_conn.execute(
                """
                SELECT
                    rel_path,
                    bm25(kb_fts, 0.0, 12.0, 9.0, 7.0, 5.0, 1.0) AS rank_val
                FROM kb_fts
                WHERE kb_fts MATCH ?
                ORDER BY rank_val ASC
                LIMIT ?
                """,
                (match_expr, max(limit * 4, 40)),
            ).fetchall()
            for rel, rank_val in rows:
                rec = self.docs.get(rel)
                if not rec or (scope != "all" and rec.scope != scope):
                    continue
                # SQLite bm25() 越小(越负)相关性越高，取负转为正向得分
                bm25_pos = max(0.01, -float(rank_val)) * weight_scale
                total = tier_bonus + bm25_pos
                if q_lower in rec.title.lower():
                    total += 25.0
                if any(q_lower in a.lower() for a in rec.aliases):
                    total += 16.0
                if any(q_lower in t.lower() for t in rec.tags):
                    total += 10.0
                if q_lower in rec.summary.lower():
                    total += 6.0
                if total > scores_by_rel.get(rel, -1.0):
                    scores_by_rel[rel] = total

        try:
            _run_match(strict_and, tier_bonus=20.0, weight_scale=1.0)
            if len(scores_by_rel) < limit and phrase_or:
                _run_match(phrase_or, tier_bonus=5.0, weight_scale=0.8)
            if len(scores_by_rel) < limit and token_or:
                _run_match(token_or, tier_bonus=0.5, weight_scale=0.5)
        except sqlite3.Error:
            return None

        ordered = sorted(scores_by_rel.items(), key=lambda kv: kv[1], reverse=True)
        return [
            self._format_search_hit(self.docs[rel], score, q)
            for rel, score in ordered[:limit]
        ]

    def _search_fallback_locked(
        self, q: str, limit: int, scope: str
    ) -> List[Dict[str, Any]]:
        q_lower = q.lower()
        q_tokens = set(_tokenize(q))
        n_docs = max(len(self.docs), 1)

        df: Dict[str, int] = {}
        doc_tokens: Dict[str, List[str]] = {}
        for rel, rec in self.docs.items():
            if scope != "all" and rec.scope != scope:
                continue
            toks = _tokenize(
                f"{rec.title} {' '.join(rec.aliases)} {' '.join(rec.tags)} {rec.summary} {rec.body}"
            )
            doc_tokens[rel] = toks
            for tok in set(toks):
                df[tok] = df.get(tok, 0) + 1

        results: List[Dict[str, Any]] = []
        for rel, toks in doc_tokens.items():
            rec = self.docs[rel]
            score = 0.0
            if q_lower in rec.title.lower():
                score += 18.0
            if any(q_lower in a.lower() for a in rec.aliases):
                score += 14.0
            if any(q_lower in t.lower() for t in rec.tags):
                score += 10.0
            if q_lower in rec.summary.lower():
                score += 8.0
            if q_lower in rec.body.lower():
                score += 5.0

            if q_tokens:
                freq: Dict[str, int] = {}
                for t in toks:
                    if t in q_tokens:
                        freq[t] = freq.get(t, 0) + 1
                for t, c in freq.items():
                    idf = math.log(1.0 + (n_docs - df.get(t, 0) + 0.5) / (df.get(t, 0) + 0.5))
                    score += idf * (1.0 + math.log(c))

            if score <= 0:
                continue

            results.append(self._format_search_hit(rec, score, q))

        results.sort(key=lambda x: x["score"], reverse=True)
        return results[:limit]

    @staticmethod
    def _build_clean_snippet(
        body: str, query: str, fallback_summary: str = "", radius: int = 70
    ) -> str:
        clean_text = _clean_markdown_to_text(body)
        if not clean_text:
            return fallback_summary

        clean_lower = clean_text.lower()
        q_clean = query.strip().lower()

        candidates: List[str] = []
        if q_clean:
            candidates.append(q_clean)
            for term in sorted(
                {t for t in re.split(r"\s+", q_clean) if t},
                key=len,
                reverse=True,
            ):
                if term not in candidates:
                    candidates.append(term)
            for tok in sorted(set(_tokenize(q_clean)), key=len, reverse=True):
                if tok not in candidates:
                    candidates.append(tok)

        hit_idx = -1
        hit_len = 0
        for cand in candidates:
            idx = clean_lower.find(cand)
            if idx != -1:
                hit_idx = idx
                hit_len = len(cand)
                break

        if hit_idx == -1:
            return fallback_summary or clean_text[: radius * 2]

        start = max(0, hit_idx - radius)
        end = min(len(clean_text), hit_idx + hit_len + radius)
        snippet = clean_text[start:end].strip()
        if start > 0:
            snippet = "…" + snippet
        if end < len(clean_text):
            snippet = snippet + "…"
        return snippet

    @staticmethod
    def _build_snippet(body: str, q_lower: str, radius: int = 70) -> str:
        return KnowledgeBaseEngine._build_clean_snippet(body, q_lower, "", radius=radius)

    def find_anchor_candidates(
        self, query: str, limit: int = 10, exclude_path: str = ""
    ) -> List[Dict[str, Any]]:
        """多书/多来源平衡召回：书籍文献区与公开骨干区配额优先，并附带章节/页码锚点."""
        if limit <= 0:
            return []
        with self._lock:
            q = query.strip()
            q_lower = q.lower()
            q_tokens = set(_tokenize(q)) if q else set()
            recall_limit = max(limit * 20, min(len(self.docs), 500), 120)
            hits = self._search_locked(q, limit=recall_limit, scope="all")
            exclude = (exclude_path or "").strip()
            if exclude:
                hits = [h for h in hits if h.get("path") != exclude]
            if not hits:
                return []

            ref_quota = max(1, int(limit * 0.5))
            public_quota = max(1, int(limit * 0.4))
            refs = [h for h in hits if h["path"].startswith("30-references/")]
            publics = [h for h in hits if h["path"].startswith("00-public/")]
            others = [
                h
                for h in hits
                if not h["path"].startswith("30-references/")
                and not h["path"].startswith("00-public/")
            ]

            selected: List[Dict[str, Any]] = []
            selected_paths = set()

            def _take(cands: List[Dict[str, Any]], max_count: int) -> None:
                taken = 0
                for hit in cands:
                    if len(selected) >= limit or taken >= max_count:
                        break
                    path = hit["path"]
                    if path in selected_paths:
                        continue
                    selected.append(hit)
                    selected_paths.add(path)
                    taken += 1

            _take(refs, ref_quota)
            _take(publics, public_quota)
            if len(selected) < limit:
                _take(others, limit - len(selected))
            if len(selected) < limit:
                _take(hits, limit - len(selected))

            ordered_selected = sorted(
                enumerate(selected),
                key=lambda pair: (-float(pair[1].get("score", 0.0)), pair[0]),
            )

            candidates: List[Dict[str, Any]] = []
            for _, hit in ordered_selected:
                path = hit["path"]
                rec = self.docs.get(path)
                if rec is None:
                    continue

                headings: List[str] = []
                seen_headings = set()
                for raw_line in _iter_visible_lines(rec.body):
                    hm = re.match(r"^\s{0,3}#{2,3}\s+(.+?)\s*#*\s*$", raw_line)
                    if not hm:
                        continue
                    heading = (
                        hm.group(1)
                        .strip()
                        .replace("**", "")
                        .replace("__", "")
                        .replace("`", "")
                        .strip()
                    )
                    if heading and heading not in seen_headings:
                        seen_headings.add(heading)
                        headings.append(heading)

                if q and headings:
                    scored_headings = []
                    for idx, heading in enumerate(headings):
                        h_lower = heading.lower()
                        h_score = 0.0
                        if q_lower and q_lower in h_lower:
                            h_score += 20.0
                        if q_tokens:
                            h_score += 4.0 * len(q_tokens & set(_tokenize(heading)))
                        if h_score > 0:
                            scored_headings.append((h_score, idx, heading))
                    if scored_headings:
                        scored_headings.sort(key=lambda item: (-item[0], item[1]))
                        chosen_headings = scored_headings[:4]
                        chosen_headings.sort(key=lambda item: item[1])
                        matched_sections = [item[2] for item in chosen_headings]
                    else:
                        matched_sections = headings[:4]
                else:
                    matched_sections = headings[:4]

                smart_text = self.smart_excerpt(path, q)
                if not smart_text:
                    smart_text = rec.body or ""

                page_refs: List[str] = []
                page_matches = list(_PAGE_REF_ANY_RE.finditer(smart_text))
                if page_matches:
                    page_entries: List[Tuple[float, int, str]] = []
                    seen_refs = set()
                    for idx, pm in enumerate(page_matches):
                        ref = f"p.{int(pm.group(1))}"
                        if ref in seen_refs:
                            continue
                        seen_refs.add(ref)
                        end = (
                            page_matches[idx + 1].start()
                            if idx + 1 < len(page_matches)
                            else len(smart_text)
                        )
                        page_text = smart_text[pm.start() : end]
                        p_score = 0.0
                        if q_lower:
                            p_lower = page_text.lower()
                            if q_lower in p_lower:
                                p_score += 20.0
                            if q_tokens:
                                p_score += 1.0 * len(
                                    q_tokens & set(_tokenize(page_text))
                                )
                        page_entries.append((p_score, idx, ref))
                    if q and any(item[0] > 0 for item in page_entries):
                        ranked_pages = sorted(
                            [item for item in page_entries if item[0] > 0],
                            key=lambda item: (-item[0], item[1]),
                        )[:5]
                        ranked_pages.sort(key=lambda item: item[1])
                        page_refs = [item[2] for item in ranked_pages]
                    else:
                        page_refs = [item[2] for item in page_entries[:5]]

                if len(smart_text) <= 1200:
                    excerpt = smart_text.strip()
                else:
                    low_text = smart_text.lower()
                    hit_idx = -1
                    if q_lower:
                        hit_idx = low_text.find(q_lower)
                        if hit_idx == -1:
                            for term in sorted(
                                {t for t in re.split(r"\s+", q_lower) if t},
                                key=len,
                                reverse=True,
                            ):
                                hit_idx = low_text.find(term)
                                if hit_idx != -1:
                                    break
                        if hit_idx == -1:
                            for tok in sorted(
                                {t for t in _tokenize(q) if len(t) >= 2},
                                key=len,
                                reverse=True,
                            ):
                                hit_idx = low_text.find(tok)
                                if hit_idx != -1:
                                    break
                    if hit_idx < 0:
                        hit_idx = 0
                    max_excerpt_len = 1100
                    start = max(0, hit_idx - 300)
                    end = min(len(smart_text), start + max_excerpt_len)
                    if end - start < max_excerpt_len:
                        start = max(0, end - max_excerpt_len)
                    excerpt = smart_text[start:end].strip()
                    if start > 0:
                        excerpt = "…" + excerpt
                    if end < len(smart_text):
                        excerpt = excerpt + "…"
                    if len(excerpt) > 1200:
                        excerpt = excerpt[:1200]
                if not excerpt:
                    excerpt = _clean_note_snippet(
                        hit.get("snippet") or hit.get("summary") or "", limit=1200
                    )

                candidates.append(
                    {
                        "path": path,
                        "title": hit.get("title", rec.title),
                        "scope": hit.get("scope", rec.scope),
                        "section": hit.get("section", rec.section),
                        "category": hit.get(
                            "category", _extract_category(path, rec.section)
                        ),
                        "summary": hit.get(
                            "summary", _clean_markdown_to_text(rec.summary)
                        ),
                        "score": hit.get("score", 1.0),
                        "matchedSections": matched_sections,
                        "pageRefs": page_refs,
                        "excerpt": excerpt,
                    }
                )
            return candidates

    def build_compact_router_index(self, query: str, max_chars: int = 16000) -> str:
        """在预算内构造紧凑路由索引：始终覆盖公开区与全书目录索引，并补充 FTS5 高命中笔记."""
        with self._lock:
            full_text = self.get_index_text()
            if len(full_text) <= max_chars:
                return full_text

            mandatory: List[DocRecord] = []
            selected_paths = set()
            for rec in sorted(self.docs.values(), key=lambda r: r.rel_path):
                file_name = rec.rel_path.rsplit("/", 1)[-1]
                if (
                    rec.rel_path.startswith("00-public/")
                    or file_name.startswith("00-全书目录")
                    or file_name.startswith("00-书籍与文献库导引")
                ):
                    mandatory.append(rec)
                    selected_paths.add(rec.rel_path)

            matched: List[DocRecord] = []
            hits = self._search_locked(
                query.strip(), limit=max(90, 30 * 3), scope="internal"
            )
            allowed_prefixes = (
                "30-references/",
                "10-internal/",
                "20-projects/",
                "99-inbox/",
            )
            for hit in hits:
                if len(matched) >= 30:
                    break
                rel = hit["path"]
                if rel in selected_paths or not rel.startswith(allowed_prefixes):
                    continue
                rec = self.docs.get(rel)
                if rec is None:
                    continue
                matched.append(rec)
                selected_paths.add(rel)

            text = self._render_index_sections(mandatory + matched)
            if len(text) <= max_chars:
                return text

            while matched:
                matched.pop()
                text = self._render_index_sections(mandatory + matched)
                if len(text) <= max_chars:
                    return text

            for include_meta in (True, False):
                for summary_limit in (80, 50, 30, 15, 5, 0):
                    text = self._render_index_sections(
                        mandatory,
                        summary_limit=summary_limit,
                        include_meta=include_meta,
                    )
                    if len(text) <= max_chars:
                        return text

            minimal = "\n".join(f"- `{rec.rel_path}`" for rec in mandatory)
            return minimal

    def get_index_text(self) -> str:
        with self._lock:
            idx_path = self.kb_dir / "INDEX.md"
            if not idx_path.exists():
                self._write_index_file()
            return idx_path.read_text(encoding="utf-8", errors="replace")

    def get_graph(self) -> Dict[str, Any]:
        """构建知识图谱节点与双向链接边数据，供前端交互式力导向图渲染."""
        with self._lock:
            return self._get_graph_locked()

    def _get_graph_locked(self) -> Dict[str, Any]:
        nodes = []
        edges: List[Dict[str, Any]] = []
        edge_relations: Dict[Tuple[str, str], set] = {}
        degree: Dict[str, int] = {rel: 0 for rel in self.docs}

        for src_rel, rec in self.docs.items():
            typed_links = rec.typed_links
            if not typed_links and rec.out_links:
                typed_links = [TypedLink(target=t) for t in rec.out_links]
            for link in typed_links:
                dst_rel = self.lookup_map.get(link.target.strip().lower())
                if not dst_rel or dst_rel == src_rel:
                    continue
                edge_key = (src_rel, dst_rel)
                if edge_key not in edge_relations:
                    edge_relations[edge_key] = set()
                    edges.append(
                        {
                            "source": src_rel,
                            "target": dst_rel,
                            "relations": [],
                        }
                    )
                    degree[src_rel] = degree.get(src_rel, 0) + 1
                    degree[dst_rel] = degree.get(dst_rel, 0) + 1
                relation = str(link.relation or "").strip()
                if relation:
                    edge_relations[edge_key].add(relation)

        for edge in edges:
            edge_key = (edge["source"], edge["target"])
            edge["relations"] = sorted(edge_relations.get(edge_key, set()))

        for rel, rec in self.docs.items():
            parts = rel.split("/")
            group = parts[1] if len(parts) >= 3 else rec.section
            nodes.append(
                {
                    "id": rel,
                    "title": rec.title,
                    "scope": rec.scope,
                    "section": rec.section,
                    "group": group,
                    "summary": rec.summary,
                    "degree": degree.get(rel, 0),
                }
            )
        return {"nodes": nodes, "edges": edges}

    def get_fingerprint(self) -> str:
        """返回知识库文件修改时间与数量指纹（忽略隐藏目录与 INDEX.md），供前端热同步."""
        scanned = self._scan_md_mtimes()
        count = len(scanned)
        max_mtime = max((info[1] for info in scanned.values()), default=0)
        return f"{count}:{max_mtime}"
