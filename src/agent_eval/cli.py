"""Command line: agent-eval run <suite.py> [options]."""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from .report import markdown_report, text_report
from .runner import compare, full_json, run_suite
from .suite import load_suite


def _parse_options(pairs: list[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for p in pairs:
        if "=" not in p:
            raise SystemExit(f"-o expects key=value, got '{p}'")
        k, v = p.split("=", 1)
        out[k] = v
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="agent-eval", description="Evaluate tool-calling agents.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    run = sub.add_parser("run", help="run a suite")
    run.add_argument("suite", help="path to a Python file defining build(options) -> Suite")
    run.add_argument("--trials", type=int, default=5, help="runs per case (default 5)")
    run.add_argument("--seed", type=int, default=0, help="base seed")
    run.add_argument("--only", nargs="*", help="run only these case ids")
    run.add_argument("-o", "--option", action="append", default=[], metavar="K=V", help="option passed to build()")
    run.add_argument("--save", help="write results JSON here (use it as a baseline later)")
    run.add_argument("--baseline", help="compare against a saved results JSON; exit 1 on regression")
    run.add_argument("--tolerance", type=float, default=0.0, help="allowed pass-rate drop per case (0-1)")
    run.add_argument("--save-run", metavar="PATH", help="write the full run record (all traces) for the dashboard; a directory gets a timestamped file")
    run.add_argument("--label", default="", help="free-text label stored with the run (e.g. a model or commit name)")
    run.add_argument("--markdown", help="write a markdown report here")
    run.add_argument("--min-pass-rate", type=float, default=None, help="exit 1 if mean pass rate is below this")
    args = ap.parse_args(argv)

    suite = load_suite(args.suite, _parse_options(args.option))
    result = run_suite(suite, trials=args.trials, base_seed=args.seed, only=args.only, label=args.label)
    print(text_report(result))

    if args.save:
        Path(args.save).write_text(json.dumps(result.to_json(), indent=2) + "\n", encoding="utf-8")
    if args.save_run:
        target = Path(args.save_run)
        if target.suffix != ".json":
            target.mkdir(parents=True, exist_ok=True)
            stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(result.created_at))
            target = target / f"{stamp}-{suite.name.replace('[', '-').replace(']', '')}.json"
        meta = {c.id: {"input": c.input, "expect": c.expect, "approver": c.approver, "tags": c.tags} for c in suite.cases}
        target.write_text(json.dumps(full_json(result, meta), indent=2) + "\n", encoding="utf-8")
        print(f"\nsaved run record: {target}")
    if args.markdown:
        Path(args.markdown).write_text(markdown_report(result), encoding="utf-8")

    code = 0
    if args.baseline:
        problems = compare(result, args.baseline, args.tolerance)
        if problems:
            print("\nREGRESSION vs baseline:")
            for p in problems:
                print(f"  - {p}")
            code = 1
        else:
            print("\nno regression vs baseline")
    if args.min_pass_rate is not None and result.mean_pass_rate < args.min_pass_rate:
        print(f"\nmean pass rate {result.mean_pass_rate:.1%} is below {args.min_pass_rate:.1%}")
        code = 1
    return code


if __name__ == "__main__":
    sys.exit(main())
