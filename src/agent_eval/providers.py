"""Named providers: pick one with --provider and the right adapter, URL and key variable are used.

API keys are only ever read from environment variables (never from command-line arguments, which end up
in shell history). Use --api-key-env to name a different variable.
"""
from __future__ import annotations

import os
from typing import Callable

from .adapters import AnthropicLLM, OpenAICompatLLM
from .types import LLM

# name -> (adapter kind, base url, default key env var or None for keyless local servers)
PROVIDERS: dict[str, tuple[str, str, str | None]] = {
    "anthropic": ("anthropic", "https://api.anthropic.com", "ANTHROPIC_API_KEY"),
    "openai": ("openai", "https://api.openai.com/v1", "OPENAI_API_KEY"),
    "openrouter": ("openai", "https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"),
    "groq": ("openai", "https://api.groq.com/openai/v1", "GROQ_API_KEY"),
    "together": ("openai", "https://api.together.xyz/v1", "TOGETHER_API_KEY"),
    "mistral": ("openai", "https://api.mistral.ai/v1", "MISTRAL_API_KEY"),
    "deepseek": ("openai", "https://api.deepseek.com/v1", "DEEPSEEK_API_KEY"),
    "gemini": ("openai", "https://generativelanguage.googleapis.com/v1beta/openai", "GEMINI_API_KEY"),
    "ollama": ("openai", "http://localhost:11434/v1", None),
    "lmstudio": ("openai", "http://localhost:1234/v1", None),
    "custom": ("openai", "", None),  # any OpenAI-compatible server: pass --base-url
}


def make_llm_factory(
    provider: str,
    model: str,
    *,
    base_url: str | None = None,
    api_key_env: str | None = None,
    max_tokens: int = 1024,
    temperature: float | None = None,
    timeout: float = 120.0,
    extra_body: dict | None = None,
) -> Callable[[int], LLM]:
    if provider not in PROVIDERS:
        raise SystemExit(f"unknown provider '{provider}'. Known: {', '.join(sorted(PROVIDERS))}")
    kind, default_url, default_env = PROVIDERS[provider]
    url = base_url or default_url
    if not url:
        raise SystemExit(f"provider '{provider}' needs --base-url")

    env_name = api_key_env or default_env
    key = os.environ.get(env_name) if env_name else None
    if env_name and not key and (api_key_env or default_env):
        # keyless local servers set env_name to None; everything else must have a key
        raise SystemExit(f"{provider}: environment variable {env_name} is not set")

    def factory(seed: int) -> LLM:
        if kind == "anthropic":
            return AnthropicLLM(model, key or "", base_url=url, max_tokens=max_tokens, temperature=temperature, timeout=timeout)
        return OpenAICompatLLM(url, model, key, timeout=timeout, max_tokens=max_tokens, temperature=temperature, extra_body=extra_body)

    return factory
