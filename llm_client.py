"""公司大模型适配器（OpenAI 兼容 SSE 流式协议，支持 httpx 与自定义网关鉴权）.

如果公司内部大模型网关有特殊的请求头或返回字段，只需修改本文件即可，
无需改动任何前端或知识库引擎代码。
"""

from __future__ import annotations

import json
import re
from typing import Any, Dict, Generator, List, Optional

import httpx

from config import AppConfig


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


def _make_client(cfg: AppConfig) -> httpx.Client:
    return httpx.Client(
        timeout=httpx.Timeout(cfg.llm_timeout_sec, connect=15.0),
        verify=cfg.llm_ssl_verify,
        trust_env=cfg.llm_trust_env,
    )


def chat_complete(
    cfg: AppConfig,
    messages: List[Dict[str, str]],
    model: Optional[str] = None,
    temperature: Optional[float] = None,
) -> str:
    """非流式补全（用于全库问答第一阶段路由选文档、或测试连通性）."""
    if not cfg.llm_configured:
        raise LLMClientError("尚未配置公司大模型接口，请先复制 .env.example 为 .env 并填入地址与 Key。")

    payload: Dict[str, Any] = {
        "model": model or cfg.llm_model,
        "messages": messages,
        "temperature": cfg.llm_temperature if temperature is None else temperature,
        "stream": False,
    }
    headers = _build_headers(cfg)
    headers["Accept"] = "application/json"

    try:
        with _make_client(cfg) as client:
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
    model: Optional[str] = None,
    temperature: Optional[float] = None,
) -> Generator[Dict[str, str], None, None]:
    """OpenAI 兼容 SSE 流式生成器，逐片产出 {'type': 'delta'|'reasoning', 'content': '...'}."""
    if not cfg.llm_configured:
        raise LLMClientError("尚未配置公司大模型接口，请先复制 .env.example 为 .env 并填入地址与 Key。")

    payload: Dict[str, Any] = {
        "model": model or cfg.llm_model,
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
                    if not raw_line:
                        continue
                    line = raw_line.strip()
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue

                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}

                    # 兼容 DeepSeek-R1 / 思考模型 reasoning_content 字段
                    reasoning = delta.get("reasoning_content")
                    if reasoning:
                        yield {"type": "reasoning", "content": str(reasoning)}

                    content = delta.get("content")
                    if content:
                        yield {"type": "delta", "content": str(content)}
    except httpx.HTTPError as exc:
        raise LLMClientError(f"流式请求中断 ({cfg.chat_completions_url}): {exc}") from exc


def route_relevant_docs(
    cfg: AppConfig,
    question: str,
    index_text: str,
    valid_paths: List[str],
    fallback_paths: List[str],
    max_docs: int = 5,
) -> List[str]:
    """两段式检索第一步：让大模型阅读精简 INDEX.md，精准挑选最相关的 3~5 篇文档路径."""
    system_prompt = (
        "你是电芯与动力电池知识库的检索路由器。请根据用户问题，从下方知识库总索引中"
        f"挑选最相关的 1 到 {max_docs} 篇文档路径。\n"
        "严格要求：\n"
        "1. 只返回 JSON 数组，数组元素必须是索引中出现过的精确相对路径字符串，例如 "
        '["00-public/04-测试验证与BMS参数体系/BMS核心交互参数体系全解.md"]。\n'
        "2. 不要输出任何解释、代码块标记或额外文字。"
    )
    user_prompt = f"【用户问题】\n{question}\n\n【知识库总索引】\n{index_text[:18000]}"

    valid_set = set(valid_paths)
    try:
        raw = chat_complete(
            cfg,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            model=cfg.llm_router_model or cfg.llm_model,
            temperature=0.0,
        )
        # 宽松提取 JSON 数组
        match = re.search(r"\[[\s\S]*?\]", raw)
        if match:
            arr = json.loads(match.group(0))
            picked = [p for p in arr if isinstance(p, str) and p in valid_set]
            if picked:
                return picked[:max_docs]
    except Exception:
        pass

    return fallback_paths[:max_docs]
