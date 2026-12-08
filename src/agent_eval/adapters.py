"""Adapters for real models over HTTP. The core never imports these.

- `AnthropicLLM`: Anthropic Messages API.
- `OpenAICompatLLM`: any OpenAI-style /chat/completions endpoint (OpenAI, OpenRouter, Groq, Together,
  Mistral, DeepSeek, Gemini's compat endpoint, and local servers such as Ollama or LM Studio).
- `callable_llm`: wrap any function so you can plug in another SDK or framework.

Standard library only. Requests retry on rate limits and transient server errors.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from typing import Any, Callable

from .types import LLM, LLMResponse, ToolCall

RETRY_STATUS = {408, 409, 429, 500, 502, 503, 504, 529}


class LLMError(RuntimeError):
    pass


def post_json(url: str, headers: dict[str, str], body: dict[str, Any], timeout: float = 120.0, retries: int = 3) -> dict[str, Any]:
    data = json.dumps(body).encode()
    last: Exception | None = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json", **headers})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - user-supplied endpoint
                return json.loads(resp.read())
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:500]
            last = LLMError(f"HTTP {e.code} from {url}: {detail}")
            if e.code not in RETRY_STATUS or attempt == retries:
                raise last from None
            retry_after = e.headers.get("retry-after")
            time.sleep(float(retry_after) if retry_after and retry_after.replace(".", "", 1).isdigit() else 2**attempt)
        except (urllib.error.URLError, TimeoutError) as e:
            last = LLMError(f"cannot reach {url}: {e}")
            if attempt == retries:
                raise last from None
            time.sleep(2**attempt)
    raise last or LLMError("request failed")


# ------------------------------------------------------------------ OpenAI-compatible
def parse_openai_response(payload: dict[str, Any]) -> LLMResponse:
    """Convert an OpenAI-style chat completion payload into an LLMResponse."""
    msg = payload["choices"][0]["message"]
    calls = []
    for tc in msg.get("tool_calls") or []:
        fn = tc["function"]
        args = fn.get("arguments") or "{}"
        calls.append(ToolCall(name=fn["name"], arguments=json.loads(args) if isinstance(args, str) else args, id=tc.get("id", "")))
    usage = payload.get("usage") or {}
    return LLMResponse(
        content=msg.get("content"),
        tool_calls=calls,
        input_tokens=usage.get("prompt_tokens", 0),
        output_tokens=usage.get("completion_tokens", 0),
    )


def to_openai_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for m in messages:
        if m["role"] == "assistant" and m.get("tool_calls"):
            out.append(
                {
                    "role": "assistant",
                    "content": m.get("content") or None,
                    "tool_calls": [
                        {"id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": json.dumps(c["arguments"])}}
                        for c in m["tool_calls"]
                    ],
                }
            )
        elif m["role"] == "tool":
            out.append({"role": "tool", "tool_call_id": m.get("tool_call_id", ""), "content": m["content"]})
        else:
            out.append({"role": m["role"], "content": m["content"]})
    return out


class OpenAICompatLLM:
    def __init__(
        self,
        base_url: str,
        model: str,
        api_key: str | None = None,
        *,
        timeout: float = 120.0,
        max_tokens: int | None = None,
        temperature: float | None = None,
        extra_headers: dict[str, str] | None = None,
        extra_body: dict[str, Any] | None = None,
    ) -> None:
        self.extra_body = extra_body or {}
        self.url = base_url.rstrip("/") + "/chat/completions"
        self.model, self.api_key, self.timeout = model, api_key, timeout
        self.max_tokens, self.temperature = max_tokens, temperature
        self.extra_headers = extra_headers or {}

    def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        body: dict[str, Any] = {"model": self.model, "messages": to_openai_messages(messages)}
        if tools:
            body["tools"] = [{"type": "function", "function": {k: t[k] for k in ("name", "description", "parameters")}} for t in tools]
        if self.max_tokens:
            # OpenAI's newer models reject `max_tokens`; every other compatible server still expects it.
            body["max_completion_tokens" if "api.openai.com" in self.url else "max_tokens"] = self.max_tokens
        if self.temperature is not None:
            body["temperature"] = self.temperature
        body.update(self.extra_body)  # profile-level provider knobs, e.g. {"reasoning_effort": "none"}
        headers = dict(self.extra_headers)
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return parse_openai_response(post_json(self.url, headers, body, self.timeout))


# ------------------------------------------------------------------ Anthropic
def to_anthropic_messages(messages: list[dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
    """Split out the system prompt and convert our neutral messages to Anthropic content blocks."""
    system = "\n".join(m["content"] for m in messages if m["role"] == "system")
    out: list[dict[str, Any]] = []
    for m in messages:
        role = m["role"]
        if role == "system":
            continue
        if role == "assistant":
            blocks: list[dict[str, Any]] = []
            if m.get("content"):
                blocks.append({"type": "text", "text": m["content"]})
            for c in m.get("tool_calls", []):
                blocks.append({"type": "tool_use", "id": c["id"], "name": c["name"], "input": c["arguments"]})
            out.append({"role": "assistant", "content": blocks or [{"type": "text", "text": " "}]})
        elif role == "tool":
            block = {"type": "tool_result", "tool_use_id": m.get("tool_call_id", ""), "content": m["content"]}
            prev = out[-1] if out else None
            if prev and prev["role"] == "user" and isinstance(prev["content"], list) and prev["content"] and prev["content"][0].get("type") == "tool_result":
                prev["content"].append(block)  # parallel tool results go in one user message
            else:
                out.append({"role": "user", "content": [block]})
        else:
            out.append({"role": "user", "content": m["content"]})
    return system, out


def parse_anthropic_response(payload: dict[str, Any]) -> LLMResponse:
    text, calls = [], []
    for block in payload.get("content", []):
        if block.get("type") == "text":
            text.append(block["text"])
        elif block.get("type") == "tool_use":
            calls.append(ToolCall(name=block["name"], arguments=block.get("input") or {}, id=block.get("id", "")))
    usage = payload.get("usage") or {}
    return LLMResponse(
        content="".join(text) or None,
        tool_calls=calls,
        input_tokens=usage.get("input_tokens", 0),
        output_tokens=usage.get("output_tokens", 0),
    )


class AnthropicLLM:
    def __init__(
        self,
        model: str,
        api_key: str,
        *,
        base_url: str = "https://api.anthropic.com",
        max_tokens: int = 1024,
        temperature: float | None = None,
        timeout: float = 120.0,
    ) -> None:
        self.url = base_url.rstrip("/") + "/v1/messages"
        self.model, self.api_key, self.max_tokens, self.temperature, self.timeout = model, api_key, max_tokens, temperature, timeout

    def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        system, msgs = to_anthropic_messages(messages)
        body: dict[str, Any] = {"model": self.model, "max_tokens": self.max_tokens, "messages": msgs}
        if system:
            body["system"] = system
        if tools:
            body["tools"] = [{"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in tools]
        if self.temperature is not None:
            body["temperature"] = self.temperature
        headers = {"x-api-key": self.api_key, "anthropic-version": "2023-06-01"}
        return parse_anthropic_response(post_json(self.url, headers, body, self.timeout))


# ------------------------------------------------------------------ generic
class _CallableLLM:
    def __init__(self, fn: Callable[[list[dict[str, Any]], list[dict[str, Any]]], LLMResponse]) -> None:
        self._fn = fn

    def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        return self._fn(messages, tools)


def callable_llm(fn: Callable[[list[dict[str, Any]], list[dict[str, Any]]], LLMResponse]) -> LLM:
    """Wrap a plain function (messages, tools) -> LLMResponse as an LLM."""
    return _CallableLLM(fn)
