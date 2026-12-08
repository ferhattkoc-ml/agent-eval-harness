"""Human-readable and CI-friendly reports."""
from __future__ import annotations

import xml.etree.ElementTree as ET

from .runner import RunResult


def text_report(r: RunResult) -> str:
    w = max([len(c.case_id) for c in r.cases] + [4])
    lines = [f"suite: {r.suite}   trials/case: {r.trials_per_case}", ""]
    lines.append(f"{'case'.ljust(w)}  pass   95% CI      all-k  flaky  avg cost   avg ms")
    for c in r.cases:
        lo, hi = c.ci
        mark = "ok  " if c.all_pass else "FAIL"
        lines.append(
            f"{c.case_id.ljust(w)}  {c.pass_rate:>4.0%}   {lo:>3.0%}-{hi:<4.0%}   {mark}   {'yes' if c.flaky else '-  '}   "
            f"{c.avg_cost:>8.5f}   {c.avg_latency_s * 1000:>6.1f}"
        )
    lo, hi = r.overall_ci
    lines.append("")
    lines.append(
        f"mean pass rate: {r.mean_pass_rate:.1%} (95% CI {lo:.0%}-{hi:.0%})   "
        f"fully reliable: {r.reliable_cases}/{len(r.cases)}   flaky: {r.flaky_cases}   total cost: {r.total_cost:.5f}"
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
    lo, hi = r.overall_ci
    lines = [
        f"# Eval report: {r.suite}",
        "",
        f"Trials per case: {r.trials_per_case}. Mean pass rate: **{r.mean_pass_rate:.1%}** (95% CI {lo:.0%}-{hi:.0%}). "
        f"Fully reliable cases: **{r.reliable_cases}/{len(r.cases)}**. Flaky cases: **{r.flaky_cases}**.",
        "",
        "| case | pass rate | 95% CI | all trials pass | flaky | avg cost | failures |",
        "|---|---|---|---|---|---|---|",
    ]
    for c in r.cases:
        a, b = c.ci
        fails = "; ".join(c.failures) or "-"
        lines.append(
            f"| {c.case_id} | {c.pass_rate:.0%} | {a:.0%}-{b:.0%} | {'yes' if c.all_pass else 'no'} | "
            f"{'yes' if c.flaky else 'no'} | {c.avg_cost:.5f} | {fails} |"
        )
    return "\n".join(lines) + "\n"


def junit_xml(r: RunResult) -> str:
    """JUnit XML: one testcase per case; a case fails if any of its trials failed."""
    suite = ET.Element(
        "testsuite", name=r.suite, tests=str(len(r.cases)), failures=str(sum(not c.all_pass for c in r.cases))
    )
    for c in r.cases:
        tc = ET.SubElement(suite, "testcase", classname=r.suite, name=c.case_id, time=f"{c.avg_latency_s:.4f}")
        if not c.all_pass:
            fail = ET.SubElement(tc, "failure", message=f"pass rate {c.pass_rate:.0%} over {len(c.trials)} trials")
            fail.text = "\n".join(c.failures)
    return ET.tostring(suite, encoding="unicode", xml_declaration=False)
