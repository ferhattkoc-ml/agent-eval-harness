"""Human-readable reports."""
from __future__ import annotations

from .runner import RunResult


def text_report(r: RunResult) -> str:
    w = max([len(c.case_id) for c in r.cases] + [4])
    lines = [f"suite: {r.suite}   trials/case: {r.trials_per_case}", ""]
    lines.append(f"{'case'.ljust(w)}  pass   all-k  avg cost   avg ms")
    for c in r.cases:
        mark = "ok  " if c.all_pass else "FAIL"
        lines.append(
            f"{c.case_id.ljust(w)}  {c.pass_rate:>4.0%}   {mark}  {c.avg_cost:>8.5f}   {c.avg_latency_s * 1000:>6.1f}"
        )
    lines.append("")
    lines.append(
        f"mean pass rate: {r.mean_pass_rate:.1%}   "
        f"fully reliable cases: {r.reliable_cases}/{len(r.cases)}   total cost: {r.total_cost:.5f}"
    )
    failing = [c for c in r.cases if c.failures]
    if failing:
        lines.append("")
        lines.append("failures:")
        for c in failing:
            for f in c.failures:
                lines.append(f"  - {c.case_id}: {f}")
    return "\n".join(lines)


def markdown_report(r: RunResult) -> str:
    lines = [
        f"# Eval report: {r.suite}",
        "",
        f"Trials per case: {r.trials_per_case}. Mean pass rate: **{r.mean_pass_rate:.1%}**. "
        f"Fully reliable cases: **{r.reliable_cases}/{len(r.cases)}**.",
        "",
        "| case | pass rate | all trials pass | avg cost | failures |",
        "|---|---|---|---|---|",
    ]
    for c in r.cases:
        fails = "; ".join(c.failures) or "-"
        lines.append(f"| {c.case_id} | {c.pass_rate:.0%} | {'yes' if c.all_pass else 'no'} | {c.avg_cost:.5f} | {fails} |")
    return "\n".join(lines) + "\n"
