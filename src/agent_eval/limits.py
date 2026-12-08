"""Spending limits kept in agent-eval.config.json, so a forgotten flag cannot burn money.

    "limits": {"per_model_max": 0.5, "per_job_max": 1.5, "monthly_max": 10}

All numbers are USD and optional. They are CEILINGS: a run may ask for less, never more.
- per_model_max: the most one model's run may spend. It is also the default cap when none is asked for.
- per_job_max:   the most one `run --profile a,b,c` may spend across all its models together.
- monthly_max:   the most all runs saved in the run folder may have cost in the current calendar month.

The same rules apply from the CLI and from the dashboard, because both go through here.
"""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

KEYS = ("per_model_max", "per_job_max", "monthly_max")


def read_limits(config: dict[str, Any]) -> dict[str, float | None]:
    raw = config.get("limits") or {}
    out: dict[str, float | None] = {}
    for k in KEYS:
        v = raw.get(k)
        out[k] = float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else None
    return out


def month_spent(runs_dir: str | Path | None, now: float | None = None) -> float:
    """What the saved run records of the current calendar month cost in total."""
    if not runs_dir:
        return 0.0
    d = Path(runs_dir)
    if not d.is_dir():
        return 0.0
    t = time.localtime(now or time.time())
    spent = 0.0
    for f in d.glob("*.json"):
        try:
            rec = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not (isinstance(rec, dict) and "cases" in rec and "created_at" in rec) or rec.get("demo"):
            continue
        if rec.get("model_kind") not in ("api", "agent"):
            continue  # offline mock models cost nothing real
        c = time.localtime(float(rec["created_at"]))
        if (c.tm_year, c.tm_mon) == (t.tm_year, t.tm_mon):
            spent += float(rec.get("total_cost") or 0)
    return spent


def effective_cap(limits: dict[str, float | None], requested: float | None, *, job_spent: float = 0.0, month: float = 0.0) -> tuple[float | None, str]:
    """The cap to enforce for one model's run, and why. Raises ValueError when no money may be spent at all.

    Returns (cap, reason); cap None means no cap applies (no limit configured, none requested).
    """
    caps: list[tuple[float, str]] = []
    if requested is not None:
        caps.append((requested, "the maximum cost you set"))
    if limits.get("per_model_max") is not None:
        caps.append((limits["per_model_max"], "the per-model limit"))  # type: ignore[arg-type]
    if limits.get("per_job_max") is not None:
        caps.append((limits["per_job_max"] - job_spent, "the per-run total limit"))  # type: ignore[operator]
    if limits.get("monthly_max") is not None:
        caps.append((limits["monthly_max"] - month, "the monthly limit"))  # type: ignore[operator]
    if not caps:
        return None, ""
    cap, why = min(caps, key=lambda c: c[0])
    if cap <= 1e-9:
        raise ValueError(f"{why} is used up (${max(0.0, cap):.4f} left)")
    return cap, why
