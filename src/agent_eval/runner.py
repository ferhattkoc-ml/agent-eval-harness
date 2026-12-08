"""Run every case N times, grade each run, summarize, and compare against a baseline."""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .agent import run_agent
from .graders import grade
from .suite import Suite
from .types import Check, Trace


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

    @property
    def mean_pass_rate(self) -> float:
        return sum(c.pass_rate for c in self.cases) / len(self.cases) if self.cases else 0.0

    @property
    def reliable_cases(self) -> int:
        return sum(c.all_pass for c in self.cases)

    @property
    def total_cost(self) -> float:
        return sum(t.trace.cost for c in self.cases for t in c.trials)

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


def run_suite(suite: Suite, *, trials: int = 5, base_seed: int = 0, only: list[str] | None = None) -> RunResult:
    results: list[CaseResult] = []
    for case in suite.cases:
        if only and case.id not in only:
            continue
        cr = CaseResult(case_id=case.id)
        approver = suite.approver_for(case.approver)
        for t in range(trials):
            seed = base_seed + t
            trace = run_agent(
                suite.llm_factory(seed),
                suite.tools,
                case.input,
                case_id=case.id,
                approver=approver,
                system=suite.system,
                max_steps=suite.max_steps,
                pricing=suite.pricing,
            )
            checks = grade(case, trace)
            cr.trials.append(Trial(seed=seed, passed=all(c.passed for c in checks), checks=checks, trace=trace))
        results.append(cr)
    return RunResult(suite=suite.name, trials_per_case=trials, cases=results)


def compare(current: RunResult, baseline_path: str | Path, tolerance: float = 0.0) -> list[str]:
    """Return a list of regression messages. Empty list means no regression."""
    baseline = json.loads(Path(baseline_path).read_text(encoding="utf-8"))
    problems: list[str] = []
    now = current.to_json()["cases"]
    for cid, base in baseline.get("cases", {}).items():
        if cid not in now:
            problems.append(f"{cid}: case missing from current run")
            continue
        drop = base["pass_rate"] - now[cid]["pass_rate"]
        if drop > tolerance + 1e-9:
            problems.append(f"{cid}: pass rate {base['pass_rate']:.0%} -> {now[cid]['pass_rate']:.0%}")
    return problems
