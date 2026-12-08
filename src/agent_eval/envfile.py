"""Tiny .env loader (standard library only). Keys stay in the environment; nothing here ever prints a value."""
from __future__ import annotations

import os
from pathlib import Path


def parse_env(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip().removeprefix("export ").strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key and value:  # an empty KEY= in .env.example means "not set"
            out[key] = value
    return out


def load_env(path: str | Path = ".env") -> list[str]:
    """Load KEY=VALUE pairs into os.environ without overriding variables that are already set.
    Returns the NAMES that were loaded, never the values."""
    p = Path(path)
    if not p.is_file():
        return []
    loaded = []
    for k, v in parse_env(p.read_text(encoding="utf-8")).items():
        if k not in os.environ:
            os.environ[k] = v
            loaded.append(k)
    return loaded
