"""CELL·KB 安全增量升级工具（支持 .zip 压缩包或已手动解压的文件夹，零第三方依赖）.

适用场景：
    公司电脑无法直接 `git clone / git pull` GitHub，只能通过浏览器下载最新 ZIP 包
    （如 `battery-kb-kit-main.zip`）或因企业透明加密软件需先手动解压成文件夹后再覆盖升级。

安全红线（代码级强制保护）：
    1. 仅更新白名单内的程序代码、静态资源、模板与公开原理区（`kb/00-public/`）；
       升级源包含 `static/assets/` 时，仅清理目标目录 `static/assets/` 中已被新版
       替换的旧构建产物，绝不触碰 `static/vendor/`、`static/index.html` 及内部数据；
    2. 严禁触碰、覆盖或删除任何内部数据与本地配置：
       - `.env` / `.env.local`
       - `kb/10-internal/`
       - `kb/20-projects/`
       - `kb/30-references/`
       - `kb/99-inbox/`
       - `kb/.history/`
       - `kb/.trash/`
       - `kb/.chats/`
       - `kb/INDEX.md`
       - `frontend/node_modules/`
       - `.venv/` / `venv/` / `.git/`

用法：
    python upgrade_from_zip.py D:/Downloads/battery-kb-kit-main.zip --dry-run
    python upgrade_from_zip.py D:/Downloads/battery-kb-kit-main --dry-run
    python upgrade_from_zip.py D:/Downloads/battery-kb-kit-main
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
import zipfile
from pathlib import Path, PurePosixPath
from typing import Callable, Iterator, List, Optional, Set, Tuple

ROOT_DIR = Path(__file__).resolve().parent

# 允许更新的根目录文件白名单
ALLOWED_ROOT_FILES: Set[str] = {
    "app.py",
    "chat_store.py",
    "config.py",
    "kb_engine.py",
    "llm_client.py",
    "mcp_core.py",
    "mcp_server.py",
    "upgrade_from_zip.py",
    "requirements.txt",
    "start.bat",
    ".env.example",
    ".gitignore",
    "opencode.mcp.example.json",
    "README.md",
    "AGENTS.md",
}

# 允许更新的目录前缀白名单
ALLOWED_DIR_PREFIXES: Tuple[str, ...] = (
    "backend/",
    "frontend/",
    "static/",
    "scripts/",
    "templates/",
    "kb/00-public/",
)

# 绝对禁止触碰的用户隐私/内部数据路径（双重保险）
PROTECTED_PREFIXES: Tuple[str, ...] = (
    ".env",
    ".git/",
    ".venv/",
    "venv/",
    "kb/10-internal/",
    "kb/20-projects/",
    "kb/30-references/",
    "kb/99-inbox/",
    "kb/.history/",
    "kb/.trash/",
    "kb/.chats/",
    "kb/INDEX.md",
    "frontend/node_modules/",
)


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _detect_zip_root_prefix(names: List[str]) -> str:
    """自动剥离 GitHub ZIP 自带的顶层目录（如 battery-kb-kit-main/）."""
    top_dirs = set()
    for n in names:
        clean = n.replace("\\", "/").lstrip("/")
        if not clean:
            continue
        parts = clean.split("/")
        if len(parts) > 1:
            top_dirs.add(parts[0])
        else:
            # 存在直接放在 ZIP 根目录的普通文件，则不剥离前缀
            return ""
    if len(top_dirs) == 1:
        prefix = next(iter(top_dirs)) + "/"
        if any(n.replace("\\", "/").startswith(prefix + "app.py") for n in names):
            return prefix
    return ""


def _is_safe_rel_path(rel: str) -> bool:
    if not rel or rel.startswith("/") or ":" in rel:
        return False
    parts = PurePosixPath(rel).parts
    if any(p in ("", ".", "..") for p in parts):
        return False
    return True


def _is_protected(rel: str) -> bool:
    lower = rel.lower()
    parts_lower = [p.lower() for p in PurePosixPath(rel).parts]
    if "node_modules" in parts_lower:
        return True
    for p in PROTECTED_PREFIXES:
        pl = p.lower()
        if pl.endswith("/"):
            if lower.startswith(pl) or lower == pl.rstrip("/"):
                return True
        else:
            if lower == pl or lower.startswith(pl + "."):
                return True
    return False


def _is_allowed(rel: str) -> bool:
    if _is_protected(rel):
        return False
    if rel in ALLOWED_ROOT_FILES:
        return True
    return any(rel.startswith(prefix) for prefix in ALLOWED_DIR_PREFIXES)


def _atomic_write_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.parent / f".{target.name}.{os.getpid()}.upgrade.tmp"
    try:
        tmp_path.write_bytes(data)
        os.replace(tmp_path, target)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _resolve_folder_source(folder: Path) -> Optional[Path]:
    """解析用户手动解压后的目录，自动深入单层嵌套子目录（如 battery-kb-kit-main/battery-kb-kit-main/）."""
    if (folder / "app.py").is_file() and (folder / "kb_engine.py").is_file():
        return folder
    subdirs = [
        d
        for d in folder.iterdir()
        if d.is_dir() and not d.name.startswith(".") and d.name != "__MACOSX"
    ]
    if len(subdirs) == 1:
        nested = subdirs[0]
        if (nested / "app.py").is_file() and (nested / "kb_engine.py").is_file():
            return nested
    return None


def _iter_folder_entries(src_root: Path) -> Iterator[Tuple[str, Callable[[], bytes]]]:
    for root, dirnames, filenames in os.walk(src_root):
        # 裁剪超大/无关目录避免无谓扫描
        dirnames[:] = sorted(
            d
            for d in dirnames
            if d not in {"node_modules", ".git", ".venv", "venv", "__pycache__", "__MACOSX"}
        )
        root_path = Path(root)
        for fname in sorted(filenames):
            file_path = root_path / fname
            if file_path.is_symlink() or not file_path.is_file():
                continue
            rel = file_path.relative_to(src_root).as_posix()
            yield rel, file_path.read_bytes


def run_upgrade(
    source_path: Path,
    dry_run: bool = False,
    target_root: Optional[Path] = None,
) -> int:
    if not source_path.exists():
        print(f"[错误] 找不到升级源路径：{source_path}", file=sys.stderr)
        return 1

    root_resolved = (
        target_root if target_root is not None else ROOT_DIR
    ).resolve()
    added: List[str] = []
    updated: List[str] = []
    unchanged: int = 0
    skipped: List[str] = []
    pruned: List[str] = []
    incoming_assets: Set[str] = set()
    req_changed = False
    source_desc = ""

    def _apply_entries(
        entries: List[Tuple[str, Callable[[], bytes]]]
    ) -> None:
        nonlocal unchanged, req_changed
        for rel, reader in entries:
            if not _is_safe_rel_path(rel):
                skipped.append(f"{rel} (非法路径)")
                continue

            if not _is_allowed(rel):
                skipped.append(rel)
                continue

            if rel.startswith("static/assets/"):
                incoming_assets.add(rel)

            target = (root_resolved / rel).resolve()
            if not target.is_relative_to(root_resolved):
                skipped.append(f"{rel} (越界拦截)")
                continue

            new_bytes = reader()
            if target.is_file():
                old_bytes = target.read_bytes()
                if _sha256_bytes(old_bytes) == _sha256_bytes(new_bytes):
                    unchanged += 1
                    continue
                updated.append(rel)
                if rel == "requirements.txt":
                    req_changed = True
            else:
                added.append(rel)
                if rel == "requirements.txt":
                    req_changed = True

            if not dry_run:
                _atomic_write_bytes(target, new_bytes)

    if source_path.is_dir():
        if source_path.resolve() == root_resolved:
            print(
                f"[错误] 升级源目录与当前知识库运行目录相同（{root_resolved}），已拒绝自覆盖操作。",
                file=sys.stderr,
            )
            return 1

        src_root = _resolve_folder_source(source_path)
        if src_root is None:
            print(
                f"[错误] 目录 {source_path} 中未检测到 app.py / kb_engine.py，请确认指向解压后的 CELL·KB 仓库目录。",
                file=sys.stderr,
            )
            return 1

        if src_root.resolve() == root_resolved:
            print(
                f"[错误] 解析后的升级源目录与当前运行目录相同（{root_resolved}），已拒绝自覆盖操作。",
                file=sys.stderr,
            )
            return 1

        source_desc = f"已解压目录：{src_root.resolve()}"
        entries = list(_iter_folder_entries(src_root))
        _apply_entries(entries)
    elif source_path.is_file():
        if not zipfile.is_zipfile(source_path):
            print(
                f"[错误] 不是合法的 ZIP 压缩包：{source_path}\n"
                "提示：如果公司透明加密软件导致 Python 无法直接读取 .zip，请先手动解压该压缩包，然后把解压后的文件夹路径传给本脚本。",
                file=sys.stderr,
            )
            return 1

        source_desc = f"压缩包：{source_path.resolve()}"
        with zipfile.ZipFile(source_path, "r") as zf:
            infos = [info for info in zf.infolist() if not info.is_dir()]
            prefix = _detect_zip_root_prefix([i.filename for i in infos])

            rel_names = []
            zip_entries: List[Tuple[str, Callable[[], bytes]]] = []
            for info in infos:
                raw = info.filename.replace("\\", "/")
                rel = raw[len(prefix) :] if (prefix and raw.startswith(prefix)) else raw
                rel_names.append(rel)
                zip_entries.append((rel, lambda i=info: zf.read(i)))

            if "app.py" not in rel_names or "kb_engine.py" not in rel_names:
                print(
                    "[错误] 该 ZIP 包中未检测到 app.py / kb_engine.py，请确认下载的是 CELL·KB 仓库压缩包。",
                    file=sys.stderr,
                )
                return 1

            _apply_entries(zip_entries)
    else:
        print(f"[错误] 不支持的升级源类型：{source_path}", file=sys.stderr)
        return 1

    # 仅当新版确实包含 static/assets/ 文件时，才清理目标目录中不再出现的旧构建产物。
    assets_root = root_resolved / "static" / "assets"
    if incoming_assets and assets_root.is_dir():
        stale_assets: List[str] = []
        for dirpath, dirnames, filenames in os.walk(assets_root, followlinks=False):
            dirpath_p = Path(dirpath)
            dirnames[:] = sorted(
                d for d in dirnames if not (dirpath_p / d).is_symlink()
            )
            for fname in sorted(filenames):
                file_path = dirpath_p / fname
                if file_path.is_symlink() or not file_path.is_file():
                    continue
                try:
                    rel = file_path.relative_to(root_resolved).as_posix()
                except ValueError:
                    continue
                if not rel.startswith("static/assets/"):
                    continue
                if not _is_safe_rel_path(rel) or not _is_allowed(rel):
                    continue
                if not file_path.resolve().is_relative_to(root_resolved):
                    continue
                if rel in incoming_assets:
                    continue
                stale_assets.append(rel)
        pruned.extend(sorted(stale_assets))
        if not dry_run:
            for rel in pruned:
                target = (root_resolved / rel).resolve()
                if target.is_relative_to(root_resolved) and target.is_file():
                    target.unlink()

    mode_tag = "【预览模式 --dry-run，未实际写入】" if dry_run else "【升级完成】"
    print("=" * 64)
    print(f"CELL·KB 安全增量升级结果 {mode_tag}")
    print(f"目标目录：{root_resolved}")
    print(f"升级来源：{source_desc}")
    print("-" * 64)
    print(f"  新增文件：{len(added)} 个")
    print(f"  更新文件：{len(updated)} 个")
    print(f"  内容未变：{unchanged} 个")
    print(f"  安全跳过：{len(skipped)} 个（含内部目录/非白名单路径）")
    print(f"  清理旧构建产物：{len(pruned)} 个")
    print("=" * 64)

    for rel in added[:30]:
        print(f"  [+ 新增] {rel}")
    for rel in updated[:30]:
        print(f"  [~ 更新] {rel}")
    for rel in pruned:
        print(f"  [- 清理] {rel}")
    if len(added) + len(updated) > 60:
        print("  ...（其余变更已省略显示）")

    print("\n受保护目录（100% 未触碰）：")
    print("  - .env")
    print("  - kb/10-internal/  kb/20-projects/  kb/30-references/  kb/99-inbox/")
    print("  - kb/.history/     kb/.trash/       kb/.chats/")
    print("  - frontend/node_modules/")

    if req_changed:
        print("\n[重要提示] requirements.txt 有更新，升级后请执行：")
        print("  python -m pip install -r requirements.txt")

    if not dry_run:
        print("\n建议下一步：重启正在运行的 `python app.py` 或重新加载 OpenCode MCP。")
    return 0


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="从 GitHub 下载的 ZIP 或手动解压后的文件夹安全增量升级 CELL·KB（严禁触碰 .env 与内部知识目录）"
    )
    parser.add_argument(
        "source",
        help="新下载的 battery-kb-kit-main.zip 路径，或已手动解压后的文件夹路径",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="仅预览将要新增/更新的文件列表，不执行实际写入",
    )
    args = parser.parse_args()
    sys.exit(run_upgrade(Path(args.source), dry_run=args.dry_run))


if __name__ == "__main__":
    main()
