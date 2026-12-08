"""Adapters for real models. The core never imports these.

`OpenAICompatLLM` talks to any OpenAI-style /chat/completions endpoint using only the standard
library. `callable_llm` wraps any function so you can plug in another SDK or framework.
"""
from __future__ import annotations

import json
import urllib.request
from typing import Any, Callable

from .types import LLM, LLMResponse, ToolCall


def parse_openai_response(payload: dict[str, Any]) -> LLMResponse:
    """Convert an OpenAI-style chat completion payload into an LLMResponse."""
    msg = payload["choices"][0]["message"]
    calls = []
    for tc in msg.get("tool_calls") or []:
        fn = tc["function"]
        args = fn.get("arguments") or "{}"
        calls.append(ToolCall(name=fn["name"], arguments=json.loads(args) if isinstance(args, str) else args, id=tc.get("id", "")))
    usage = payload.get("usage", {})
    return LLMResponse(
        content=msg.get("content"),
        tool_calls=calls,
        input_tokens=usage.get("prompt_tokens", 0),
        output_tokens=usage.get("completion_tokens", 0),
    )


def _to_openai_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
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
    def __init__(self, base_url: str, api_key: str, model: str, timeout: float = 60.0) -> None:
        self.url = base_url.rstrip("/") + "/chat/completions"
        self.api_key = api_key
        self.model = model
        self.timeout = timeout

    def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        body: dict[str, Any] = {"model": self.model, "messages": _to_openai_messages(messages)}
        if tools:
            body["tools"] = [
                {"type": "function", "function": {k: t[k] for k in ("name", "description", "parameters")}} for t in tools
            ]
        req = urllib.request.Request(
            self.url,
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.api_key}"},
        )
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:  # noqa: S310 - user-supplied endpoint
            return parse_openai_response(json.loads(resp.read()))


class _CallableLLM:
    def __init__(self, fn: Callable[[list[dict[str, Any]], list[dict[str, Any]]], LLMResponse]) -> None:
        self._fn = fn

    def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        return self._fn(messages, tools)


def callable_llm(fn: Callable[[list[dict[str, Any]], list[dict[str, Any]]], LLMResponse]) -> LLM:
    """Wrap a plain function (messages, tools) -> LLMResponse as an LLM."""
    return _CallableLLM(fn)
