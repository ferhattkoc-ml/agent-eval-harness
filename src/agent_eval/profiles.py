"""Model profiles: a named, reusable way to run a suite (which model or agent, how it is priced).

Defined in agent-eval.config.json, shared by the CLI (--profile) and the dashboard's Run page:

    {"profiles": [{"id": "deepseek", "label": "DeepSeek", "kind": "api", "provider": "deepseek",
                   "model": "deepseek-chat", "price_in": 0.0003, "price_out": 0.0011}]}

kind is "mock" (offline, passes `options` to the suite), "api" (a provider and model) or "agent"
(an external agent such as claude-code or codex). Prices are USD per 1k tokens and are yours to fill in.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from .providers import PROVIDERS

DEFAULT_CONFIG = "agent-eval.config.json"
UNSET = {"", "SET_ME", None}


def load_config(path: str | Path | None = None) -> dict[str, Any]:
    p = Path(path or DEFAULT_CONFIG)
    if not p.is_file():
        return {"suites": [], "profiles": []}
    return json.loads(p.read_text(encoding="utf-8"))


def find_profile(config: dict[str, Any], pid: str) -> dict[str, Any]:
    for prof in config.get("profiles", []):
        if prof.get("id") == pid:
            return prof
    known = ", ".join(p.get("id", "?") for p in config.get("profiles", [])) or "none defined"
    raise SystemExit(f"unknown profile '{pid}' (known: {known})")


def key_env_for(profile: dict[str, Any]) -> str | None:
    """The environment variable that must hold this profile's key, or None when no key is needed."""
    if profile.get("kind") != "api":
        return None
    if profile.get("api_key_env"):
        return profile["api_key_env"]
    return PROVIDERS.get(profile.get("provider", ""), ("", "", None))[2]


def profile_problem(profile: dict[str, Any]) -> str | None:
    """Why this profile cannot run right now, or None. Never reveals a key."""
    kind = profile.get("kind")
    if kind == "api":
        if profile.get("model") in UNSET:
            return "model name is not set"
        env = key_env_for(profile)
        if env and not os.environ.get(env):
            return f"{env} is not set"
    if kind == "agent" and not profile.get("agent"):
        return "agent is not set"
    return None
