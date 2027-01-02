"""公司大模型适配器（OpenAI 兼容同步 + AsyncClient 非阻塞 SSE 流式协议，支持自定义网关鉴权）.

如果公司内部大模型网关有特殊的请求头或返回字段，只需修改本文件即可，
无需改动任何前端或知识库引擎代码。
"""

from __future__ import annotations

import json
import re
from typing import Any, AsyncGenerator, Dict, Generator, List, Optional

import httpx

from config import AppConfig

ROUTER_MAX_TOKENS = 256
ROUTER_TIMEOUT_CAP_SEC = 10.0


class LLMClientError(RuntimeError):
    pass


def _build_headers(cfg: AppConfig) -> Dict[str, str]:
    headers: Dict[str, str] = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    }
    if cfg.llm_api_key:
        prefix = f"{cfg.llm_auth_prefix} " if cfg.llm_auth_prefix else ""
        headers[cfg.llm_auth_header] = f"{prefix}{cfg.llm_api_key}"
    headers.update(cfg.llm_extra_headers)
    return headers


def _make_client(cfg: AppConfig, timeout_sec: Optional[float] = None) -> httpx.Client:
    eff_timeout = cfg.llm_timeout_sec if timeout_sec is None else timeout_sec
    return httpx.Client(
        timeout=httpx.Timeout(eff_timeout, connect=min(15.0, eff_timeout)),
        verify=cfg.llm_ssl_verify,
        trust_env=cfg.llm_trust_env,
    )


def _make_async_client(
    cfg: AppConfig, timeout_sec: Optional[float] = None
) -> httpx.AsyncClient:
    eff_timeout = cfg.llm_timeout_sec if timeout_sec is None else timeout_sec
    return httpx.AsyncClient(
        timeout=httpx.Timeout(eff_timeout, connect=min(15.0, eff_timeout)),
        verify=cfg.llm_ssl_verify,
        trust_env=cfg.llm_trust_env,
    )


def _build_router_messages(
    question: str, index_text: str, max_docs: int
) -> List[Dict[str, str]]:
    system_prompt = (
        "你是电芯与动力电池知识库的检索路由器。请根据用户问题，从下方知识库总索引中"
        f"挑选最相关的 1 到 {max_docs} 篇文档路径。\n"
        "说明：索引可能包含与问题相关的书籍章节、论文与公开文档（book chapters / papers / public docs），"
        "请优先定位其中与问题最匹配的精确文档路径。\n"
        "严格要求：\n"
        "1. 只返回 JSON 数组，数组元素必须是索引中出现过的精确相对路径字符串，例如 "
        '["00-public/04-测试验证与BMS参数体系/BMS核心交互参数体系全解.md"]。\n'
        "2. 不要输出任何解释、代码块标记或额外文字。"
    )
    user_prompt = f"【用户问题】\n{question}\n\n【知识库总索引】\n{index_text[:20000]}"
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


def _parse_routed_paths(
    raw: str, valid_paths: List[str], fallback_paths: List[str], max_docs: int
) -> List[str]:
    valid_set = set(valid_paths)
    match = re.search(r"\[[\s\S]*?\]", raw)
    if match:
        arr = json.loads(match.group(0))
        picked = [p for p in arr if isinstance(p, str) and p in valid_set]
        if picked:
            return picked[:max_docs]
    return fallback_paths[:max_docs]


def _parse_sse_chunk(raw_line: str) -> Optional[List[Dict[str, str]]]:
    """解析单行 OpenAI SSE 数据；遇到 [DONE] 返回 None 表示结束，空行返回 []."""
    if not raw_line:
        return []
    line = raw_line.strip()
    if not line.startswith("data:"):
        return []
    data_str = line[5:].strip()
    if data_str == "[DONE]":
        return None
    try:
        chunk = json.loads(data_str)
    except json.JSONDecodeError:
        return []

    choices = chunk.get("choices") or []
    if not choices:
        return []
    delta = choices[0].get("delta") or {}

    events: List[Dict[str, str]] = []
    # 兼容 DeepSeek-R1 / 思考模型 reasoning_content 字段
    reasoning = delta.get("reasoning_content")
    if reasoning:
        events.append({"type": "reasoning", "content": str(reasoning)})

    content = delta.get("content")
    if content:
        events.append({"type": "delta", "content": str(content)})
    return events


# ---------------------- 同步接口（保留供脚本测试复用） ----------------------
def chat_complete(
    cfg: AppConfig,
    messages: List[Dict[str, str]],
    model: str = "",
    temperature: Optional[float] = None,
    max_tokens: Optional[int] = None,
    timeout_sec: Optional[float] = None,
) -> str:
    """非流式补全（用于路由选文档或脚本连通性测试）."""
    if not cfg.llm_configured:
        raise LLMClientError("尚未配置公司大模型接口，请先复制 .env.example 为 .env 并填入地址与 Key。")

    chosen_model = (model or "").strip() or cfg.llm_model
    payload: Dict[str, Any] = {
        "model": chosen_model,
        "messages": messages,
        "temperature": cfg.llm_temperature if temperature is None else temperature,
        "stream": False,
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens

    headers = _build_headers(cfg)
    headers["Accept"] = "application/json"

    try:
        with _make_client(cfg, timeout_sec=timeout_sec) as client:
            resp = client.post(cfg.chat_completions_url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise LLMClientError(
                    f"大模型接口返回 HTTP {resp.status_code}: {resp.text[:400]}"
                )
            data = resp.json()
    except httpx.HTTPError as exc:
        raise LLMClientError(f"无法连接大模型接口 ({cfg.chat_completions_url}): {exc}") from exc

    try:
        return str(data["choices"][0]["message"]["content"] or "")
    except (KeyError, IndexError, TypeError) as exc:
        raise LLMClientError(f"无法解析大模型响应格式: {str(data)[:400]}") from exc


def chat_stream(
    cfg: AppConfig,
    messages: List[Dict[str, str]],
    model: str = "",
    temperature: Optional[float] = None,
) -> Generator[Dict[str, str], None, None]:
    """OpenAI 兼容同步 SSE 流式生成器."""
    if not cfg.llm_configured:
        raise LLMClientError("尚未配置公司大模型接口，请先复制 .env.example 为 .env 并填入地址与 Key。")

    chosen_model = (model or "").strip() or cfg.llm_model
    payload: Dict[str, Any] = {
        "model": chosen_model,
        "messages": messages,
        "temperature": cfg.llm_temperature if temperature is None else temperature,
        "stream": True,
    }
    headers = _build_headers(cfg)

    try:
        with _make_client(cfg) as client:
            with client.stream(
                "POST", cfg.chat_completions_url, headers=headers, json=payload
            ) as resp:
                if resp.status_code >= 400:
                    err_body = resp.read().decode("utf-8", errors="replace")[:400]
                    raise LLMClientError(f"大模型接口返回 HTTP {resp.status_code}: {err_body}")

                for raw_line in resp.iter_lines():
                    parsed = _parse_sse_chunk(raw_line)
                    if parsed is None:
                        break
                    for ev in parsed:
                        yield ev
    except httpx.HTTPError as exc:
        raise LLMClientError(f"流式请求中断 ({cfg.chat_completions_url}): {exc}") from exc


def route_relevant_docs(
    cfg: AppConfig,
    question: str,
    index_text: str,
    valid_paths: List[str],
    fallback_paths: List[str],
    max_docs: int = 5,
    model: str = "",
) -> List[str]:
    """两段式检索第一步（同步版）：限定 max_tokens 与短超时，超时即无缝回退 BM25."""
    messages = _build_router_messages(question, index_text, max_docs)
    router_timeout = min(cfg.llm_timeout_sec, ROUTER_TIMEOUT_CAP_SEC)
    chosen_router_model = cfg.llm_router_model
    if not chosen_router_model:
        # 避免误用深度推理模型（如 deepseek-reasoner / r1 / qwq）跑 256-token 路由导致思考耗尽 token
        req_m = (model or "").strip()
        is_req_reasoner = any(k in req_m.lower() for k in ("reasoner", "-r1", "/r1", "qwq"))
        is_def_reasoner = any(k in cfg.llm_model.lower() for k in ("reasoner", "-r1", "/r1", "qwq"))
        if req_m and not is_req_reasoner:
            chosen_router_model = req_m
        elif cfg.llm_model and not is_def_reasoner:
            chosen_router_model = cfg.llm_model
        else:
            return fallback_paths[:max_docs]
    try:
        raw = chat_complete(
            cfg,
            messages=messages,
            model=chosen_router_model,
            temperature=0.0,
            max_tokens=ROUTER_MAX_TOKENS,
            timeout_sec=router_timeout,
        )
        return _parse_routed_paths(raw, valid_paths, fallback_paths, max_docs)
    except Exception:
        return fallback_paths[:max_docs]


# ---------------------- 异步接口（供 FastAPI 非阻塞调用） ----------------------
async def async_chat_complete(
    cfg: AppConfig,
    messages: List[Dict[str, str]],
    model: str = "",
    temperature: Optional[float] = None,
    max_tokens: Optional[int] = None,
    timeout_sec: Optional[float] = None,
) -> str:
    """异步非流式补全."""
    if not cfg.llm_configured:
        raise LLMClientError("尚未配置公司大模型接口，请先复制 .env.example 为 .env 并填入地址与 Key。")

    chosen_model = (model or "").strip() or cfg.llm_model
    payload: Dict[str, Any] = {
        "model": chosen_model,
        "messages": messages,
        "temperature": cfg.llm_temperature if temperature is None else temperature,
        "stream": False,
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens

    headers = _build_headers(cfg)
    headers["Accept"] = "application/json"

    try:
        async with _make_async_client(cfg, timeout_sec=timeout_sec) as client:
            resp = await client.post(cfg.chat_completions_url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise LLMClientError(
                    f"大模型接口返回 HTTP {resp.status_code}: {resp.text[:400]}"
                )
            data = resp.json()
    except httpx.HTTPError as exc:
        raise LLMClientError(f"无法连接大模型接口 ({cfg.chat_completions_url}): {exc}") from exc

    try:
        return str(data["choices"][0]["message"]["content"] or "")
    except (KeyError, IndexError, TypeError) as exc:
        raise LLMClientError(f"无法解析大模型响应格式: {str(data)[:400]}") from exc


async def async_chat_stream(
    cfg: AppConfig,
    messages: List[Dict[str, str]],
    model: str = "",
    temperature: Optional[float] = None,
) -> AsyncGenerator[Dict[str, str], None]:
    """异步 OpenAI 兼容 SSE 流式生成器."""
    if not cfg.llm_configured:
        raise LLMClientError("尚未配置公司大模型接口，请先复制 .env.example 为 .env 并填入地址与 Key。")

    chosen_model = (model or "").strip() or cfg.llm_model
    payload: Dict[str, Any] = {
        "model": chosen_model,
        "messages": messages,
        "temperature": cfg.llm_temperature if temperature is None else temperature,
        "stream": True,
    }
    headers = _build_headers(cfg)

    try:
        async with _make_async_client(cfg) as client:
            async with client.stream(
                "POST", cfg.chat_completions_url, headers=headers, json=payload
            ) as resp:
                if resp.status_code >= 400:
                    err_body = (await resp.aread()).decode("utf-8", errors="replace")[:400]
                    raise LLMClientError(f"大模型接口返回 HTTP {resp.status_code}: {err_body}")

                async for raw_line in resp.aiter_lines():
                    parsed = _parse_sse_chunk(raw_line)
                    if parsed is None:
                        break
                    for ev in parsed:
                        yield ev
    except httpx.HTTPError as exc:
        raise LLMClientError(f"流式请求中断 ({cfg.chat_completions_url}): {exc}") from exc


async def async_route_relevant_docs(
    cfg: AppConfig,
    question: str,
    index_text: str,
    valid_paths: List[str],
    fallback_paths: List[str],
    max_docs: int = 5,
    model: str = "",
) -> List[str]:
    """两段式检索第一步（异步版）：max_tokens=256 + 短超时，超时或失败秒回退 BM25."""
    messages = _build_router_messages(question, index_text, max_docs)
    router_timeout = min(cfg.llm_timeout_sec, ROUTER_TIMEOUT_CAP_SEC)
    chosen_router_model = cfg.llm_router_model
    if not chosen_router_model:
        # 避免误用深度推理模型（如 deepseek-reasoner / r1 / qwq）跑 256-token 路由导致思考耗尽 token
        req_m = (model or "").strip()
        is_req_reasoner = any(k in req_m.lower() for k in ("reasoner", "-r1", "/r1", "qwq"))
        is_def_reasoner = any(k in cfg.llm_model.lower() for k in ("reasoner", "-r1", "/r1", "qwq"))
        if req_m and not is_req_reasoner:
            chosen_router_model = req_m
        elif cfg.llm_model and not is_def_reasoner:
            chosen_router_model = cfg.llm_model
        else:
            return fallback_paths[:max_docs]
    try:
        raw = await async_chat_complete(
            cfg,
            messages=messages,
            model=chosen_router_model,
            temperature=0.0,
            max_tokens=ROUTER_MAX_TOKENS,
            timeout_sec=router_timeout,
        )
        return _parse_routed_paths(raw, valid_paths, fallback_paths, max_docs)
    except Exception:
        return fallback_paths[:max_docs]


async def async_list_models(cfg: AppConfig) -> Dict[str, Any]:
    """动态拉取远端可用模型列表，失败时优雅降级返回 .env 中的配置列表."""
    env_models: List[str] = []
    seen_env = set()
    for m in list(cfg.llm_models) + ([cfg.llm_model] if cfg.llm_model else []):
        ms = str(m or "").strip()
        if ms and ms not in seen_env:
            seen_env.add(ms)
            env_models.append(ms)

    fallback_resp: Dict[str, Any] = {
        "ok": True,
        "defaultModel": cfg.llm_model,
        "source": "env",
        "models": [{"id": m, "ownedBy": "env"} for m in env_models],
    }

    if not cfg.llm_configured:
        return fallback_resp

    headers = _build_headers(cfg)
    headers["Accept"] = "application/json"

    try:
        async with httpx.AsyncClient(
            timeout=6.0,
            verify=cfg.llm_ssl_verify,
            trust_env=cfg.llm_trust_env,
        ) as client:
            resp = await client.get(cfg.models_url, headers=headers)
            if resp.status_code >= 400:
                return fallback_resp
            data = resp.json()
    except Exception:
        return fallback_resp

    raw_items: List[Any] = []
    if isinstance(data, dict):
        if isinstance(data.get("data"), list):
            raw_items = data["data"]
        elif isinstance(data.get("models"), list):
            raw_items = data["models"]
    elif isinstance(data, list):
        raw_items = data

    remote_order: List[str] = []
    remote_owned: Dict[str, str] = {}
    for item in raw_items:
        mid = ""
        owned = ""
        if isinstance(item, dict):
            mid = str(item.get("id") or item.get("name") or item.get("model") or "").strip()
            owned = str(
                item.get("owned_by") or item.get("ownedBy") or item.get("provider") or ""
            ).strip()
        elif isinstance(item, str):
            mid = item.strip()
        if mid and mid not in remote_owned:
            remote_order.append(mid)
            remote_owned[mid] = owned

    if not remote_order:
        return fallback_resp

    merged: List[Dict[str, str]] = []
    added = set()
    for m in env_models:
        merged.append({"id": m, "ownedBy": remote_owned.get(m, "env")})
        added.add(m)
    for m in remote_order:
        if m not in added:
            merged.append({"id": m, "ownedBy": remote_owned.get(m, "")})
            added.add(m)

    return {
        "ok": True,
        "defaultModel": cfg.llm_model,
        "source": "remote",
        "models": merged,
    }
