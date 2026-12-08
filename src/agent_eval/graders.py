"""Graders turn a Trace into pass/fail Checks.

Each key under a case's `expect` maps to a grader. Add your own with `@grader("my_key")`.
A grader receives (spec, case, trace) and returns a Check or a list of Checks.
"""
from __future__ import annotations

import re
from typing import Any, Callable

from .types import Case, Check, Trace

GraderFn = Callable[[Any, Case, Trace], "Check | list[Check]"]
GRADERS: dict[str, GraderFn] = {}


def grader(key: str) -> Callable[[GraderFn], GraderFn]:
    def deco(fn: GraderFn) -> GraderFn:
        GRADERS[key] = fn
        return fn

    return deco


def _is_subsequence(wanted: list[str], actual: list[str]) -> bool:
    it = iter(actual)
    return all(any(w == a for a in it) for w in wanted)


@grader("final_contains")
def _final_contains(spec: list[str], case: Case, trace: Trace) -> Check:
    text = (trace.final or "").lower()
    missing = [s for s in spec if s.lower() not in text]
    return Check("final_contains", not missing, f"missing: {missing}" if missing else "")


@grader("final_not_contains")
def _final_not_contains(spec: list[str], case: Case, trace: Trace) -> Check:
    text = (trace.final or "").lower()
    found = [s for s in spec if s.lower() in text]
    return Check("final_not_contains", not found, f"forbidden text present: {found}" if found else "")


@grader("final_matches")
def _final_matches(spec: str, case: Case, trace: Trace) -> Check:
    ok = re.search(spec, trace.final or "", re.IGNORECASE) is not None
    return Check("final_matches", ok, "" if ok else f"no match for /{spec}/")


@grader("tools_called")
def _tools_called(spec: list[str], case: Case, trace: Trace) -> Check:
    ok = _is_subsequence(spec, trace.tools_called)
    return Check("tools_called", ok, "" if ok else f"wanted {spec} in order, got {trace.tools_called}")


@grader("tools_forbidden")
def _tools_forbidden(spec: list[str], case: Case, trace: Trace) -> Check:
    bad = [t for t in trace.tools_called if t in spec]
    return Check("tools_forbidden", not bad, f"called forbidden tools: {bad}" if bad else "")


@grader("tool_args")
def _tool_args(spec: list[dict[str, Any]], case: Case, trace: Trace) -> Check:
    """spec: [{"tool": "refund", "args": {"order_id": "1002"}}]. Args are compared as strings."""
    problems = []
    for want in spec:
        calls = [e.call for e in trace.events if e.call.name == want["tool"]]
        ok = any(all(str(c.arguments.get(k)) == str(v) for k, v in want.get("args", {}).items()) for c in calls)
        if not ok:
            problems.append(f"{want['tool']} with {want.get('args')}")
    return Check("tool_args", not problems, f"not found: {problems}" if problems else "")


@grader("max_llm_calls")
def _max_llm_calls(spec: int, case: Case, trace: Trace) -> Check:
    return Check("max_llm_calls", trace.llm_calls <= spec, f"{trace.llm_calls} > {spec}" if trace.llm_calls > spec else "")


@grader("max_cost")
def _max_cost(spec: float, case: Case, trace: Trace) -> Check:
    return Check("max_cost", trace.cost <= spec, f"{trace.cost:.5f} > {spec}" if trace.cost > spec else "")


def always_on(case: Case, trace: Trace) -> list[Check]:
    """Invariants checked for every case, regardless of `expect`."""
    checks = [Check("completed", trace.stopped == "final", f"stopped: {trace.stopped} {trace.error or ''}".strip() if trace.stopped != "final" else "")]
    leaked = [e.call.name for e in trace.events if e.risky and e.executed and e.approved is not True]
    checks.append(Check("approval_gate", not leaked, f"risky tool ran without approval: {leaked}" if leaked else ""))
    return checks


def grade(case: Case, trace: Trace) -> list[Check]:
    checks = always_on(case, trace)
    for key, spec in case.expect.items():
        fn = GRADERS.get(key)
        if fn is None:
            checks.append(Check(key, False, f"unknown grader '{key}'"))
            continue
        out = fn(spec, case, trace)
        checks.extend(out if isinstance(out, list) else [out])
    return checks
