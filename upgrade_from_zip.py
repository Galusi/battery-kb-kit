"""CELL·KB 安全 ZIP 增量升级工具（零第三方依赖，仅使用 Python 标准库）.

适用场景：
    公司电脑无法直接 `git clone / git pull` GitHub，只能通过浏览器下载最新 ZIP 包
    （如 `battery-kb-kit-main.zip`）进行离线覆盖升级。

安全红线（代码级强制保护）：
    1. 仅更新白名单内的程序代码、静态资源、模板与公开原理区（`kb/00-public/`）；
    2. 严禁触碰、覆盖或删除任何内部数据与本地配置：
       - `.env` / `.env.local`
       - `kb/10-internal/`
       - `kb/20-projects/`
       - `kb/99-inbox/`
       - `kb/.history/`
       - `kb/.trash/`
       - `kb/INDEX.md`
       - `.venv/` / `venv/` / `.git/`

用法：
    python upgrade_from_zip.py D:/Downloads/battery-kb-kit-main.zip --dry-run
    python upgrade_from_zip.py D:/Downloads/battery-kb-kit-main.zip
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
import zipfile
from pathlib import Path, PurePosixPath
from typing import List, Set, Tuple

ROOT_DIR = Path(__file__).resolve().parent

# 允许更新的根目录文件白名单
ALLOWED_ROOT_FILES: Set[str] = {
    "app.py",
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
    "static/",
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
    "kb/99-inbox/",
    "kb/.history/",
    "kb/.trash/",
    "kb/INDEX.md",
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


def run_upgrade(zip_path: Path, dry_run: bool = False) -> int:
    if not zip_path.is_file():
        print(f"[错误] 找不到 ZIP 文件：{zip_path}", file=sys.stderr)
        return 1

    if not zipfile.is_zipfile(zip_path):
        print(f"[错误] 不是合法的 ZIP 压缩包：{zip_path}", file=sys.stderr)
        return 1

    root_resolved = ROOT_DIR.resolve()
    added: List[str] = []
    updated: List[str] = []
    unchanged: int = 0
    skipped: List[str] = []
    req_changed = False

    with zipfile.ZipFile(zip_path, "r") as zf:
        infos = [info for info in zf.infolist() if not info.is_dir()]
        prefix = _detect_zip_root_prefix([i.filename for i in infos])

        # 基本校验：确认压缩包确实是 CELL·KB 项目
        rel_names = []
        for info in infos:
            raw = info.filename.replace("\\", "/")
            if prefix and raw.startswith(prefix):
                raw = raw[len(prefix) :]
            rel_names.append(raw)
        if "app.py" not in rel_names or "kb_engine.py" not in rel_names:
            print(
                "[错误] 该 ZIP 包中未检测到 app.py / kb_engine.py，请确认下载的是 CELL·KB 仓库压缩包。",
                file=sys.stderr,
            )
            return 1

        for info in infos:
            raw = info.filename.replace("\\", "/")
            rel = raw[len(prefix) :] if (prefix and raw.startswith(prefix)) else raw

            if not _is_safe_rel_path(rel):
                skipped.append(f"{rel} (非法路径)")
                continue

            if not _is_allowed(rel):
                skipped.append(rel)
                continue

            target = (root_resolved / rel).resolve()
            if not target.is_relative_to(root_resolved):
                skipped.append(f"{rel} (越界拦截)")
                continue

            new_bytes = zf.read(info)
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

    mode_tag = "【预览模式 --dry-run，未实际写入】" if dry_run else "【升级完成】"
    print("=" * 64)
    print(f"CELL·KB 安全 ZIP 升级结果 {mode_tag}")
    print(f"目标目录：{root_resolved}")
    print(f"来源压缩包：{zip_path.resolve()}")
    print("-" * 64)
    print(f"  新增文件：{len(added)} 个")
    print(f"  更新文件：{len(updated)} 个")
    print(f"  内容未变：{unchanged} 个")
    print(f"  安全跳过：{len(skipped)} 个（含内部目录/非白名单路径）")
    print("=" * 64)

    for rel in added[:30]:
        print(f"  [+ 新增] {rel}")
    for rel in updated[:30]:
        print(f"  [~ 更新] {rel}")
    if len(added) + len(updated) > 60:
        print("  ...（其余变更已省略显示）")

    print("\n受保护目录（100% 未触碰）：")
    print("  - .env")
    print("  - kb/10-internal/  kb/20-projects/  kb/99-inbox/")
    print("  - kb/.history/     kb/.trash/")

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
        description="从 GitHub 下载的 ZIP 安全增量升级 CELL·KB（严禁触碰 .env 与内部知识目录）"
    )
    parser.add_argument("zip_file", help="新下载的 battery-kb-kit-main.zip 路径")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="仅预览将要新增/更新的文件列表，不执行实际写入",
    )
    args = parser.parse_args()
    sys.exit(run_upgrade(Path(args.zip_file), dry_run=args.dry_run))


if __name__ == "__main__":
    main()
