"""轻量配置加载器（零第三方依赖，自动解析 .env）."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List

ROOT_DIR = Path(__file__).resolve().parent
KB_DIR = ROOT_DIR / "kb"
STATIC_DIR = ROOT_DIR / "static"


def _parse_bool(val: str | None, default: bool = True) -> bool:
    if val is None or val == "":
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


def _load_dotenv(env_path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not env_path.exists():
        return values
    for raw_line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if (val.startswith('"') and val.endswith('"')) or (
            val.startswith("'") and val.endswith("'")
        ):
            val = val[1:-1]
        values[key] = val
    return values


@dataclass
class AppConfig:
    host: str = "127.0.0.1"
    port: int = 8765
    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    llm_models: List[str] = field(default_factory=list)
    llm_router_model: str = ""
    llm_auth_header: str = "Authorization"
    llm_auth_prefix: str = "Bearer"
    llm_extra_headers: Dict[str, str] = field(default_factory=dict)
    llm_temperature: float = 0.2
    llm_timeout_sec: float = 120.0
    llm_ssl_verify: bool = True
    llm_trust_env: bool = True

    @property
    def llm_configured(self) -> bool:
        return bool(
            self.llm_base_url
            and self.llm_model
            and "your-company-llm-gateway" not in self.llm_base_url
        )

    @property
    def chat_completions_url(self) -> str:
        base = self.llm_base_url.rstrip("/")
        if base.endswith("/chat/completions"):
            return base
        if base.endswith("/v1"):
            return f"{base}/chat/completions"
        return f"{base}/v1/chat/completions"

    @property
    def models_url(self) -> str:
        base = self.llm_base_url.rstrip("/")
        if base.endswith("/chat/completions"):
            return base[: -len("/chat/completions")] + "/models"
        if base.endswith("/models"):
            return base
        if base.endswith("/v1"):
            return f"{base}/models"
        return f"{base}/v1/models"


def load_config() -> AppConfig:
    """每次读取最新 .env + 环境变量（环境变量优先），改完 .env 无需重启即可生效."""
    file_env = _load_dotenv(ROOT_DIR / ".env")

    def get(key: str, default: str = "") -> str:
        return os.environ.get(key, file_env.get(key, default)).strip()

    extra_raw = get("LLM_EXTRA_HEADERS_JSON", "{}")
    extra_headers: Dict[str, str] = {}
    if extra_raw:
        try:
            parsed = json.loads(extra_raw)
            if isinstance(parsed, dict):
                extra_headers = {str(k): str(v) for k, v in parsed.items()}
        except json.JSONDecodeError:
            extra_headers = {}

    try:
        port = int(get("KB_PORT", "8765"))
    except ValueError:
        port = 8765

    try:
        temperature = float(get("LLM_TEMPERATURE", "0.2"))
    except ValueError:
        temperature = 0.2

    try:
        timeout_sec = float(get("LLM_TIMEOUT_SEC", "120"))
    except ValueError:
        timeout_sec = 120.0

    model = get("LLM_MODEL", "")
    models_raw = get("LLM_MODELS", "")
    llm_models: List[str] = []
    seen_models = set()
    for item in models_raw.split(","):
        m = item.strip()
        if m and m not in seen_models:
            seen_models.add(m)
            llm_models.append(m)
    if model and model not in seen_models:
        llm_models.insert(0, model)

    router_model = get("LLM_ROUTER_MODEL", "")

    return AppConfig(
        host=get("KB_HOST", "127.0.0.1") or "127.0.0.1",
        port=port,
        llm_base_url=get("LLM_BASE_URL", ""),
        llm_api_key=get("LLM_API_KEY", ""),
        llm_model=model,
        llm_models=llm_models,
        llm_router_model=router_model,
        llm_auth_header=get("LLM_AUTH_HEADER", "Authorization") or "Authorization",
        llm_auth_prefix=get("LLM_AUTH_PREFIX", "Bearer"),
        llm_extra_headers=extra_headers,
        llm_temperature=temperature,
        llm_timeout_sec=timeout_sec,
        llm_ssl_verify=_parse_bool(get("LLM_SSL_VERIFY", "true"), True),
        llm_trust_env=_parse_bool(get("LLM_TRUST_ENV", "true"), True),
    )
