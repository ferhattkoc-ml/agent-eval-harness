"""Run every case N times, grade each run, summarize, and compare against a baseline."""
from __future__ import annotations

import json
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from .agent import run_agent
from .graders import grade
from .suite import Suite
from .types import Case, Check, ToolCall, ToolEvent, Trace


def wilson(passed: int, total: int, z: float = 1.96) -> tuple[float, float]:
    """95% Wilson score interval for a pass rate. Honest about small trial counts."""
    if total == 0:
        return (0.0, 0.0)
    p = passed / total
    denom = 1 + z * z / total
    centre = (p + z * z / (2 * total)) / denom
    half = z * math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / denom
    return (max(0.0, centre - half), min(1.0, centre + half))


@dataclass
class Trial:
    seed: int
    passed: bool
    checks: list[Check]
    trace: Trace


@dataclass
class CaseResult:
    case_id: str
    trials: list[Trial] = field(default_factory=list)

    @property
    def pass_rate(self) -> float:
        return sum(t.passed for t in self.trials) / len(self.trials) if self.trials else 0.0

    @property
    def all_pass(self) -> bool:
        """Reliability: every single trial passed (pass^k)."""
        return bool(self.trials) and all(t.passed for t in self.trials)

    @property
    def flaky(self) -> bool:
        """Passes sometimes and fails sometimes: the most dangerous kind for unattended agents."""
        return 0.0 < self.pass_rate < 1.0

    @property
    def ci(self) -> tuple[float, float]:
        return wilson(sum(t.passed for t in self.trials), len(self.trials))

    @property
    def avg_cost(self) -> float:
        return sum(t.trace.cost for t in self.trials) / len(self.trials) if self.trials else 0.0

    @property
    def avg_latency_s(self) -> float:
        return sum(t.trace.latency_s for t in self.trials) / len(self.trials) if self.trials else 0.0

    @property
    def failures(self) -> list[str]:
        seen: list[str] = []
        for t in self.trials:
            for c in t.checks:
                msg = f"{c.name}: {c.detail}" if c.detail else c.name
                if not c.passed and msg not in seen:
                    seen.append(msg)
        return seen


@dataclass
class RunResult:
    suite: str
    trials_per_case: int
    cases: list[CaseResult]
    created_at: float = field(default_factory=time.time)
    label: str = ""
    demo: bool = False  # sample data: `agent-eval clean --demo` removes it
    stopped_early: str | None = None  # "budget" or "cancelled" when the run did not finish
    model_kind: str = "builtin"  # "builtin" (the suite's own, e.g. an offline mock), "api" or "agent"; costs of builtin models are simulated
    planned_trials: int = 0
    run_config: dict = field(default_factory=dict)  # what was asked for: provider, model, prices, limit applied

    @property
    def mean_pass_rate(self) -> float:
        return sum(c.pass_rate for c in self.cases) / len(self.cases) if self.cases else 0.0

    @property
    def reliable_cases(self) -> int:
        return sum(c.all_pass for c in self.cases)

    @property
    def flaky_cases(self) -> int:
        return sum(c.flaky for c in self.cases)

    @property
    def total_cost(self) -> float:
        return sum(t.trace.cost for c in self.cases for t in c.trials)

    @property
    def overall_ci(self) -> tuple[float, float]:
        trials = [t for c in self.cases for t in c.trials]
        return wilson(sum(t.passed for t in trials), len(trials))

    def to_json(self) -> dict[str, Any]:
        return {
            "suite": self.suite,
            "trials_per_case": self.trials_per_case,
            "mean_pass_rate": round(self.mean_pass_rate, 4),
            "cases": {
                c.case_id: {
                    "pass_rate": round(c.pass_rate, 4),
                    "all_pass": c.all_pass,
                    "avg_cost": round(c.avg_cost, 6),
                    "failures": c.failures,
                }
                for c in self.cases
            },
        }


def _trial_json(t: Trial) -> dict[str, Any]:
    tr = t.trace
    return {
        "seed": t.seed,
        "passed": t.passed,
        "checks": [{"name": c.name, "passed": c.passed, "detail": c.detail} for c in t.checks],
        "final": tr.final,
        "turn_finals": tr.turn_finals,
        "stopped": tr.stopped,
        "error": tr.error,
        "llm_calls": tr.llm_calls,
        "input_tokens": tr.input_tokens,
        "output_tokens": tr.output_tokens,
        "cost": round(tr.cost, 6),
        "latency_ms": round(tr.latency_s * 1000, 3),
        "model": tr.model,
        "events": [
            {
                "tool": e.call.name,
                "arguments": e.call.arguments,
                "result": e.result,
                "executed": e.executed,
                "risky": e.risky,
                "approved": e.approved,
                "error": e.error,
            }
            for e in tr.events
        ],
    }


def _run_one(suite: Suite, case: Case, seed: int) -> Trial:
    if suite.agent_factory is not None:
        trace = suite.agent_factory(seed).run(case, suite)
        checks = grade(case, trace, suite.judge)
        return Trial(seed=seed, passed=all(c.passed for c in checks), checks=checks, trace=trace)
    trace = run_agent(
        suite.llm_factory(seed),
        suite.tools,
        case.input,
        case_id=case.id,
        approver=suite.approver_for(case.approver),
        system=suite.system,
        max_steps=suite.max_steps,
        pricing=suite.pricing,
    )
    checks = grade(case, trace, suite.judge)
    return Trial(seed=seed, passed=all(c.passed for c in checks), checks=checks, trace=trace)


def run_suite(
    suite: Suite,
    *,
    trials: int = 5,
    base_seed: int = 0,
    only: list[str] | None = None,
    label: str = "",
    workers: int = 1,
    tags: list[str] | None = None,
    demo: bool = False,
    max_cost: float | None = None,
    stop_event: threading.Event | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> RunResult:
    """Run the suite. `workers > 1` runs trials in parallel (useful for slow real models).

    `max_cost` is a hard budget in USD: once the running total reaches it, no new trial starts and the run is
    saved as partial (a trial already in flight still finishes, so overshoot is at most `workers` trials).
    Setting `stop_event` cancels the same way. Both leave `stopped_early` set on the result.
    """
    selected = [c for c in suite.cases if (not only or c.id in only) and (not tags or set(tags) & set(c.tags))]
    jobs = [(c, base_seed + t) for c in selected for t in range(trials)]
    lock = threading.Lock()
    state = {"done": 0, "cost": 0.0, "stopped": None, "current": ""}

    def progress(running: bool = True) -> None:
        if on_progress:
            on_progress({"done": state["done"], "total": len(jobs), "cost": state["cost"], "current": state["current"], "running": running})

    def work(job: tuple[Case, int]) -> Trial | None:
        case, seed = job
        with lock:
            if state["stopped"]:
                return None
            if stop_event is not None and stop_event.is_set():
                state["stopped"] = "cancelled"
                return None
            if max_cost is not None and state["cost"] >= max_cost:
                state["stopped"] = "budget"
                return None
            state["current"] = case.id
        trial = _run_one(suite, case, seed)
        with lock:
            state["done"] += 1
            state["cost"] += trial.trace.cost
            progress()
        return trial

    progress()
    if workers > 1:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            done = list(pool.map(work, jobs))
    else:
        done = [work(j) for j in jobs]

    results: dict[str, CaseResult] = {}
    for (case, _), trial in zip(jobs, done):
        if trial is None:
            continue  # skipped by budget or cancel: leave the case out rather than record an empty one
        results.setdefault(case.id, CaseResult(case_id=case.id)).trials.append(trial)
    progress(running=False)
    return RunResult(
        suite=suite.name, trials_per_case=trials, cases=list(results.values()), label=label, demo=demo,
        stopped_early=state["stopped"], planned_trials=len(jobs),
    )


def full_json(result: RunResult, cases_meta: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    """Complete run record (all trials and tool events). This is what the dashboard reads."""
    meta = cases_meta or {}
    base = result.to_json()
    base["created_at"] = result.created_at
    base["label"] = result.label
    base["demo"] = result.demo
    base["stopped_early"] = result.stopped_early
    base["model_kind"] = result.model_kind
    used = sorted({t.trace.model for c in result.cases for t in c.trials if t.trace.model})
    base["agent_model"] = ", ".join(used)  # what the external agent itself says it ran on; empty for API models
    base["planned_trials"] = result.planned_trials
    base["run_config"] = result.run_config
    base["completed_trials"] = sum(len(c.trials) for c in result.cases)
    base["total_cost"] = round(result.total_cost, 6)
    base["reliable_cases"] = result.reliable_cases
    base["flaky_cases"] = result.flaky_cases
    lo, hi = result.overall_ci
    base["pass_ci"] = [round(lo, 4), round(hi, 4)]
    for c in result.cases:
        entry = base["cases"][c.case_id]
        entry.update(meta.get(c.case_id, {}))
        entry["avg_latency_ms"] = round(c.avg_latency_s * 1000, 3)
        entry["flaky"] = c.flaky
        entry["ci"] = [round(x, 4) for x in c.ci]
        entry["trials"] = [_trial_json(t) for t in c.trials]
    return base


def compare_json(baseline: dict[str, Any], current: dict[str, Any], tolerance: float = 0.0) -> list[str]:
    """Regression messages between two result dicts (to_json or full_json). Empty list means no regression."""
    problems: list[str] = []
    now = current.get("cases", {})
    for cid, base in baseline.get("cases", {}).items():
        if cid not in now:
            problems.append(f"{cid}: case missing from current run")
            continue
        drop = base["pass_rate"] - now[cid]["pass_rate"]
        if drop > tolerance + 1e-9:
            problems.append(f"{cid}: pass rate {base['pass_rate']:.0%} -> {now[cid]['pass_rate']:.0%}")
    return problems


def compare(current: RunResult, baseline_path: str | Path, tolerance: float = 0.0) -> list[str]:
    baseline = json.loads(Path(baseline_path).read_text(encoding="utf-8"))
    return compare_json(baseline, current.to_json(), tolerance)


def trace_from_json(t: dict[str, Any], case_id: str) -> Trace:
    """Rebuild a Trace from a saved trial so it can be graded again without calling any model."""
    return Trace(
        case_id=case_id,
        final=t.get("final"),
        events=[
            ToolEvent(call=ToolCall(e["tool"], e.get("arguments") or {}), result=e.get("result", ""), executed=e.get("executed", False),
                      risky=e.get("risky", False), approved=e.get("approved"), error=e.get("error"))
            for e in t.get("events", [])
        ],
        llm_calls=t.get("llm_calls", 0), input_tokens=t.get("input_tokens", 0), output_tokens=t.get("output_tokens", 0),
        cost=t.get("cost", 0.0), latency_s=t.get("latency_ms", 0.0) / 1000, stopped=t.get("stopped", "final"),
        error=t.get("error"), turn_finals=t.get("turn_finals") or ([t["final"]] if t.get("final") else []),
        model=t.get("model", ""),
    )


def regrade(record: dict[str, Any], suite: Suite) -> RunResult:
    """Apply the suite's CURRENT cases and graders to the traces in a saved run record. No model calls."""
    by_id = {c.id: c for c in suite.cases}
    results: list[CaseResult] = []
    for cid, saved in record["cases"].items():
        case = by_id.get(cid)
        if case is None or "trials" not in saved:
            continue
        cr = CaseResult(case_id=cid)
        for t in saved["trials"]:
            trace = trace_from_json(t, cid)
            checks = grade(case, trace, suite.judge)
            cr.trials.append(Trial(seed=t.get("seed", 0), passed=all(c.passed for c in checks), checks=checks, trace=trace))
        results.append(cr)
    return RunResult(suite=record["suite"], trials_per_case=record.get("trials_per_case", 1), cases=results,
                     created_at=record.get("created_at", time.time()), label=record.get("label", ""), demo=bool(record.get("demo", False)), model_kind=record.get("model_kind", "builtin"),
                     stopped_early=record.get("stopped_early"), planned_trials=record.get("planned_trials", sum(len(c.trials) for c in results)),
                     run_config=record.get("run_config") or {})
