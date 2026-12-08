"""Approval policies for risky tools. An approver is any callable (call, tool) -> bool."""
from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path
from typing import Any, Callable

from .types import Approver, ToolCall


def approve_all(call: ToolCall, tool: Any) -> bool:
    return True


def deny_all(call: ToolCall, tool: Any) -> bool:
    return False


def interactive(call: ToolCall, tool: Any) -> bool:
    """Ask a human on the terminal. Use for real runs, not for CI."""
    answer = input(f"Allow {call.name}({call.arguments})? [y/N] ").strip().lower()
    return answer in {"y", "yes"}


def file_approver(call: ToolCall, tool: Any) -> bool:
    """Ask a human through files in $AGENT_EVAL_APPROVAL_DIR (the dashboard shows the request and writes the answer).

    No answer within $AGENT_EVAL_APPROVAL_TIMEOUT seconds (default 120) means no: it fails closed.
    """
    folder = os.environ.get("AGENT_EVAL_APPROVAL_DIR")
    if not folder:
        return False
    timeout = float(os.environ.get("AGENT_EVAL_APPROVAL_TIMEOUT", "120"))
    root = Path(folder)
    root.mkdir(parents=True, exist_ok=True)
    rid = uuid.uuid4().hex[:12]
    request, decision = root / f"{rid}.request.json", root / f"{rid}.decision.json"
    request.write_text(
        json.dumps({"id": rid, "tool": call.name, "arguments": call.arguments, "created_at": time.time(), "timeout": timeout}),
        encoding="utf-8",
    )
    deadline = time.monotonic() + timeout
    try:
        while time.monotonic() < deadline:
            if decision.exists():
                try:
                    return json.loads(decision.read_text(encoding="utf-8")).get("approved") is True
                except (json.JSONDecodeError, OSError):
                    pass  # half-written file; read it again on the next tick
            time.sleep(0.3)
        return False
    finally:
        request.unlink(missing_ok=True)
        decision.unlink(missing_ok=True)


def rule_based(rule: Callable[[ToolCall], bool]) -> Approver:
    """Build an approver from a predicate, e.g. approve refunds under 50."""

    def approver(call: ToolCall, tool: Any) -> bool:
        return bool(rule(call))

    return approver


BUILTIN_APPROVERS: dict[str, Approver] = {"approve": approve_all, "deny": deny_all, "human": file_approver}
