"""CELL·KB v2.4 电芯本地知识库与流式 AI 工作台启动入口.

使用方式：
    python app.py
"""

from __future__ import annotations

import sys

from config import KB_DIR, load_config


def main() -> None:
    try:
        import fastapi  # noqa: F401
        import uvicorn
    except ImportError as exc:
        print("=" * 60)
        print(f"  [启动失败] 缺少依赖包：{exc.name}")
        print("  请先运行以下命令安装 CELL·KB v2.4 所需依赖：")
        print("      pip install -r requirements.txt")
        print("=" * 60)
        sys.exit(1)

    from backend.routers import KB

    cfg = load_config()
    url = f"http://{cfg.host}:{cfg.port}"
    print("=" * 60)
    print("  CELL·KB v2.4 — 电芯研发本地知识库与流式 AI 工作台")
    print(f"  访问地址: {url}")
    print(f"  知识库目录: {KB_DIR}")
    print(f"  文档总数: {len(KB.docs)} 篇")
    print(
        f"  大模型状态: {'已配置 (' + cfg.llm_model + ')' if cfg.llm_configured else '未配置（请复制 .env.example 为 .env）'}"
    )
    print("=" * 60)

    uvicorn.run(
        "backend.main:app",
        host=cfg.host,
        port=cfg.port,
        log_level="info",
    )


if __name__ == "__main__":
    main()
