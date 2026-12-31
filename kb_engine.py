"""知识库核心引擎：Markdown 解析、目录树、[[双链]]、反向链接、全文检索与自动 INDEX.md."""

from __future__ import annotations

import math
import os
import re
import shutil
import threading
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

WIKILINK_RE = re.compile(r"\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]")
FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n?", re.DOTALL)
FENCED_CODE_RE = re.compile(r"```[\s\S]*?```")
INLINE_CODE_RE = re.compile(r"`[^`\n]+`")
TOKEN_RE = re.compile(r"[A-Za-z0-9_.\-/]+|[\u4e00-\u9fff]")


def _extract_wikilinks(body: str) -> List[str]:
    stripped = FENCED_CODE_RE.sub("", body)
    stripped = INLINE_CODE_RE.sub("", stripped)
    return [m.group(1).strip() for m in WIKILINK_RE.finditer(stripped)]

SECTION_META = {
    "00-public": {"label": "通用电芯原理", "scope": "public", "order": 1},
    "10-internal": {"label": "内部业务沉淀", "scope": "internal", "order": 2},
    "20-projects": {"label": "课题与流程专题", "scope": "internal", "order": 3},
    "99-inbox": {"label": "收件箱 / 碎片", "scope": "internal", "order": 4},
}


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
                item = line.split("- ", 1)[1].strip().strip('"').strip("'")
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
                if not inner:
                    meta[key] = []
                else:
                    meta[key] = [
                        part.strip().strip('"').strip("'")
                        for part in inner.split(",")
                        if part.strip()
                    ]
            else:
                meta[key] = val.strip('"').strip("'")
    return meta, body


def _extract_title(path: Path, meta: Dict[str, Any], body: str) -> str:
    if isinstance(meta.get("title"), str) and meta["title"].strip():
        return meta["title"].strip()
    for line in body.splitlines():
        s = line.strip()
        if s.startswith("# "):
            return s[2:].strip()
    return path.stem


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


class KnowledgeBaseEngine:
    def __init__(self, kb_dir: Path) -> None:
        self.kb_dir = kb_dir.resolve()
        self._lock = threading.RLock()
        self._last_index_text: str = ""
        self.docs: Dict[str, DocRecord] = {}
        self.lookup_map: Dict[str, str] = {}  # lower(stem|title|alias|rel_path) -> rel_path
        self.backlinks: Dict[str, List[Dict[str, str]]] = {}
        self.bootstrap_internal_templates()
        self.refresh()

    def bootstrap_internal_templates(self) -> None:
        """首次启动时，把受控模板复制到被 gitignore 保护的内部目录，确保开箱即用且永不误传."""
        for folder in ("00-public", "10-internal", "20-projects", "99-inbox"):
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
                tpl_root / "收件箱使用说明-模板.md",
                self.kb_dir / "99-inbox" / "README-收件箱说明.md",
            ),
        ]

        # 仅在对应内部目录尚无任何 .md 笔记时初始化，避免覆盖或复活用户删除的文件
        internal_empty = not any(self.kb_dir.joinpath("10-internal").glob("*.md"))
        projects_empty = not any(self.kb_dir.joinpath("20-projects").glob("*.md"))
        inbox_empty = not any(self.kb_dir.joinpath("99-inbox").glob("*.md"))

        for src, dst in mapping:
            if not src.exists() or dst.exists():
                continue
            parent_name = dst.parent.name
            if (
                (parent_name == "10-internal" and internal_empty)
                or (parent_name == "20-projects" and projects_empty)
                or (parent_name == "99-inbox" and inbox_empty)
            ):
                shutil.copy2(src, dst)

    def _safe_path(self, rel_path: str) -> Path:
        clean = rel_path.strip().replace("\\", "/").lstrip("/")
        if not clean.endswith(".md"):
            clean += ".md"
        target = (self.kb_dir / clean).resolve()
        if not target.is_relative_to(self.kb_dir):
            raise ValueError("非法路径：禁止越界访问知识库外部目录")
        return target

    def refresh(self) -> None:
        with self._lock:
            self._refresh_locked()

    def _refresh_locked(self) -> None:
        docs: Dict[str, DocRecord] = {}
        lookup: Dict[str, str] = {}

        for md_path in sorted(self.kb_dir.rglob("*.md")):
            rel = md_path.relative_to(self.kb_dir).as_posix()
            if rel == "INDEX.md":
                continue
            if any(part.startswith(".") for part in md_path.relative_to(self.kb_dir).parts):
                continue

            raw = md_path.read_text(encoding="utf-8", errors="replace")
            meta, body = parse_frontmatter(raw)
            title = _extract_title(md_path, meta, body)
            section = rel.split("/", 1)[0] if "/" in rel else "root"
            scope = "public" if section == "00-public" else "internal"
            summary = str(meta.get("summary", "") or "").strip()
            if not summary:
                # 从正文第一句非标题非引用文本摘取摘要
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
            out_links = _extract_wikilinks(body)

            rec = DocRecord(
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
            )
            docs[rel] = rec

            # 构建双链名称索引（优先精确 stem，再 title / alias / 无后缀路径）
            keys = [
                rel.lower(),
                rel[:-3].lower(),
                md_path.stem.lower(),
                title.lower(),
            ] + [a.lower() for a in rec.aliases]
            for k in keys:
                if k and k not in lookup:
                    lookup[k] = rel

        # 计算反向链接
        backlinks: Dict[str, List[Dict[str, str]]] = {rel: [] for rel in docs}
        for src_rel, rec in docs.items():
            seen_targets = set()
            for target_name in rec.out_links:
                resolved = lookup.get(target_name.lower())
                if resolved and resolved != src_rel and resolved not in seen_targets:
                    seen_targets.add(resolved)
                    backlinks[resolved].append(
                        {
                            "path": src_rel,
                            "title": rec.title,
                            "scope": rec.scope,
                            "summary": rec.summary,
                        }
                    )

        self.docs = docs
        self.lookup_map = lookup
        self.backlinks = backlinks
        self._write_index_file()

    def _write_index_file(self) -> None:
        """自动生成精简版 INDEX.md，供公司大模型两段式全库路由使用."""
        lines = [
            "# 知识库总索引（自动生成，勿手动修改）",
            "",
            f"> 文档总数：{len(self.docs)} 篇 | 用于大模型全库问答时精准定位相关笔记。",
            "",
        ]
        grouped: Dict[str, List[DocRecord]] = {}
        for rec in self.docs.values():
            grouped.setdefault(rec.section, []).append(rec)

        section_order = sorted(
            grouped.keys(),
            key=lambda s: SECTION_META.get(s, {"order": 99})["order"],
        )
        for sec in section_order:
            label = SECTION_META.get(sec, {"label": sec})["label"]
            lines.append(f"## {sec} · {label}")
            for rec in sorted(grouped[sec], key=lambda r: r.rel_path):
                alias_str = f" | 别名: {', '.join(rec.aliases)}" if rec.aliases else ""
                tag_str = f" | 标签: {', '.join(rec.tags[:5])}" if rec.tags else ""
                lines.append(
                    f"- `{rec.rel_path}` — **{rec.title}**：{rec.summary}{alias_str}{tag_str}"
                )
            lines.append("")

        content = "\n".join(lines)
        idx_path = self.kb_dir / "INDEX.md"
        # 仅在索引内容实际变化时才原子写入，避免频繁触发磁盘 I/O 与 Windows 并发锁冲突
        if content == self._last_index_text and idx_path.exists():
            return
        self._last_index_text = content
        tmp_path = self.kb_dir / ".INDEX.md.tmp"
        try:
            tmp_path.write_text(content, encoding="utf-8")
            os.replace(tmp_path, idx_path)
        except OSError:
            idx_path.write_text(content, encoding="utf-8")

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
            for target in rec.out_links:
                dst = self.lookup_map.get(target.strip().lower())
                resolved_out.append({"target": target, "path": dst})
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
            }

    @staticmethod
    def _bump_frontmatter_updated(content: str, today_str: str) -> str:
        """仅更新 YAML frontmatter 内部的 updated 字段，避免误改正文内容."""
        m = FRONTMATTER_RE.match(content)
        if not m:
            return content
        fm = m.group(1)
        new_fm = re.sub(r"(?m)^(updated:\s*).*$", rf"\g<1>{today_str}", fm, count=1)
        return f"---\n{new_fm}\n---\n" + content[m.end() :]

    def save_doc(self, rel_path: str, content: str) -> Dict[str, Any]:
        with self._lock:
            target = self._safe_path(rel_path)
            target.parent.mkdir(parents=True, exist_ok=True)
            today_str = date.today().isoformat()
            updated_content = self._bump_frontmatter_updated(content, today_str)
            target.write_text(updated_content, encoding="utf-8")
            self._refresh_locked()
            normalized_rel = target.relative_to(self.kb_dir).as_posix()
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
        safe_name = re.sub(r'[<>:"/\\|?*]+', "-", filename.strip() or title.strip())
        if not safe_name:
            safe_name = f"笔记-{date.today().isoformat()}"
        if not safe_name.endswith(".md"):
            safe_name += ".md"
        rel_path = f"{safe_folder}/{safe_name}"
        target = self._safe_path(rel_path)
        if target.exists():
            raise FileExistsError(f"文件已存在：{rel_path}")

        today_str = date.today().isoformat()
        tag_list = tags or []
        tags_yaml = "[" + ", ".join(tag_list) + "]"
        scope_tag = "public" if safe_folder.startswith("00-public") else "internal"
        if not body.strip():
            body = f"# {title}\n\n## 核心要点\n\n- \n\n## 关联知识\n\n- [[]]\n"
        elif not body.lstrip().startswith("# "):
            body = f"# {title}\n\n{body}"

        content = (
            "---\n"
            f'title: "{title}"\n'
            f"scope: {scope_tag}\n"
            f"aliases: []\n"
            f"tags: {tags_yaml}\n"
            f"created: {today_str}\n"
            f"updated: {today_str}\n"
            f'summary: "{summary}"\n'
            "---\n\n"
            f"{body.strip()}\n"
        )
        return self.save_doc(rel_path, content)

    def search(self, query: str, limit: int = 15, scope: str = "all") -> List[Dict[str, Any]]:
        with self._lock:
            return self._search_locked(query, limit=limit, scope=scope)

    def _search_locked(self, query: str, limit: int = 15, scope: str = "all") -> List[Dict[str, Any]]:
        q = query.strip()
        if not q:
            # 空查询返回最近更新/公开精选
            items = list(self.docs.values())
            if scope != "all":
                items = [d for d in items if d.scope == scope]
            return [
                {
                    "path": d.rel_path,
                    "title": d.title,
                    "scope": d.scope,
                    "summary": d.summary,
                    "tags": d.tags,
                    "score": 1.0,
                    "snippet": d.summary,
                }
                for d in items[:limit]
            ]

        q_lower = q.lower()
        q_tokens = set(_tokenize(q))
        n_docs = max(len(self.docs), 1)

        # 计算文档频次用于轻量 BM25/TF-IDF 排序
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

            snippet = self._build_snippet(rec.body, q_lower) or rec.summary
            results.append(
                {
                    "path": rec.rel_path,
                    "title": rec.title,
                    "scope": rec.scope,
                    "summary": rec.summary,
                    "tags": rec.tags,
                    "score": round(score, 2),
                    "snippet": snippet,
                }
            )

        results.sort(key=lambda x: x["score"], reverse=True)
        return results[:limit]

    @staticmethod
    def _build_snippet(body: str, q_lower: str, radius: int = 75) -> str:
        idx = body.lower().find(q_lower)
        if idx == -1:
            return ""
        start = max(0, idx - radius)
        end = min(len(body), idx + len(q_lower) + radius)
        snippet = body[start:end].replace("\n", " ").strip()
        if start > 0:
            snippet = "…" + snippet
        if end < len(body):
            snippet = snippet + "…"
        return snippet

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
        edges = []
        degree: Dict[str, int] = {rel: 0 for rel in self.docs}
        seen_edges = set()

        for src_rel, rec in self.docs.items():
            for target_name in rec.out_links:
                dst_rel = self.resolve_wikilink(target_name)
                if dst_rel and dst_rel != src_rel:
                    edge_key = (src_rel, dst_rel)
                    if edge_key not in seen_edges:
                        seen_edges.add(edge_key)
                        edges.append({"source": src_rel, "target": dst_rel})
                        degree[src_rel] = degree.get(src_rel, 0) + 1
                        degree[dst_rel] = degree.get(dst_rel, 0) + 1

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
        """返回知识库文件修改时间与数量指纹，用于浏览器自动感知 OpenCode/VS Code 外部写入."""
        count = 0
        max_mtime = 0
        for md_path in self.kb_dir.rglob("*.md"):
            if md_path.name == "INDEX.md":
                continue
            count += 1
            mt = md_path.stat().st_mtime_ns
            if mt > max_mtime:
                max_mtime = mt
        return f"{count}:{max_mtime}"
