"""Approval policies for risky tools. An approver is any callable (call, tool) -> bool."""
from __future__ import annotations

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


def rule_based(rule: Callable[[ToolCall], bool]) -> Approver:
    """Build an approver from a predicate, e.g. approve refunds under 50."""

    def approver(call: ToolCall, tool: Any) -> bool:
        return bool(rule(call))

    return approver


BUILTIN_APPROVERS: dict[str, Approver] = {"approve": approve_all, "deny": deny_all}
