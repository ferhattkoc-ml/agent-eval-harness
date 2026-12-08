"""Command line: agent-eval run | list | diff."""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import re

from .cli_agents import make_agent_factory
from .judges import llm_judge
from .providers import make_llm_factory
from .report import junit_xml, markdown_report, text_report
from .runner import compare, compare_json, full_json, regrade, run_suite
from .suite import load_suite
from .types import Pricing


def _parse_options(pairs: list[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for p in pairs:
        if "=" not in p:
            raise SystemExit(f"-o expects key=value, got '{p}'")
        k, v = p.split("=", 1)
        out[k] = v
    return out


def _cmd_run(args: argparse.Namespace) -> int:
    suite = load_suite(args.suite, _parse_options(args.option))
    if args.provider and args.agent:
        raise SystemExit("use either --provider (API model) or --agent (external agent), not both")
    if args.provider:
        if not args.model:
            raise SystemExit("--provider needs --model")
        suite.llm_factory = make_llm_factory(
            args.provider, args.model, base_url=args.base_url, api_key_env=args.api_key_env, timeout=args.timeout
        )
        suite.name = f"{suite.name.split('[')[0]}[{args.provider}:{args.model}]"
    if args.agent:
        multi = [c for c in suite.cases if not isinstance(c.input, str)]
        if multi:
            print(f"note: skipping {len(multi)} multi-turn case(s); external agents run one prompt per case\n")
            suite.cases = [c for c in suite.cases if isinstance(c.input, str)]
        suite.agent_factory = make_agent_factory(args.agent, model=args.agent_model, template=args.agent_cmd, timeout=args.timeout)
        suite.name = f"{suite.name.split('[')[0]}[{args.agent}{':' + args.agent_model if args.agent_model else ''}]"
    if args.judge_provider:
        if not args.judge_model:
            raise SystemExit("--judge-provider needs --judge-model")
        suite.judge = llm_judge(make_llm_factory(args.judge_provider, args.judge_model, base_url=args.judge_base_url, api_key_env=args.judge_api_key_env, timeout=args.timeout))
    if args.price_in or args.price_out:
        suite.pricing = Pricing(args.price_in, args.price_out)
    result = run_suite(
        suite, trials=args.trials, base_seed=args.seed, only=args.only, label=args.label, workers=args.workers, tags=args.tag, demo=args.demo
    )
    print(text_report(result))

    if args.save:
        Path(args.save).write_text(json.dumps(result.to_json(), indent=2) + "\n", encoding="utf-8")
    if args.save_run:
        target = Path(args.save_run)
        if target.suffix != ".json":
            target.mkdir(parents=True, exist_ok=True)
            stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(result.created_at))
            safe = re.sub(r"[^A-Za-z0-9._-]+", "-", suite.name).strip("-")
            base = target / f"{stamp}-{safe}.json"
            target, n = base, 1
            while target.exists():  # never overwrite an existing record (two runs can start in the same second)
                n += 1
                target = base.with_name(f"{base.stem}-{n}.json")
        meta = {c.id: {"input": c.input, "expect": c.expect, "approver": c.approver, "tags": c.tags} for c in suite.cases}
        target.write_text(json.dumps(full_json(result, meta), indent=2) + "\n", encoding="utf-8")
        print(f"\nsaved run record: {target}")
    if args.markdown:
        Path(args.markdown).write_text(markdown_report(result), encoding="utf-8")
    if args.junit:
        Path(args.junit).write_text(junit_xml(result), encoding="utf-8")
    if args.github_summary and os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(markdown_report(result))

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


def _cmd_regrade(args: argparse.Namespace) -> int:
    record = _load_record(args.record)
    suite = load_suite(args.suite, _parse_options(args.option))
    result = regrade(record, suite)
    if args.label:
        result.label = args.label
    print(text_report(result))
    meta = {c.id: {"input": c.input, "expect": c.expect, "approver": c.approver, "tags": c.tags} for c in suite.cases}
    out = Path(args.out) if args.out else Path(args.record)
    out.write_text(json.dumps(full_json(result, meta), indent=2) + "\n", encoding="utf-8")
    print(f"\nwrote regraded record: {out}")
    return 0


def _cmd_clean(args: argparse.Namespace) -> int:
    """Delete saved run records. Dry run unless --yes. Only files that look like run records are ever touched."""
    if not (args.all or args.demo or args.label or args.older_than is not None):
        raise SystemExit("choose what to remove: --demo, --all, --older-than DAYS, or --label NAME (selectors combine with OR)")
    chosen: list[tuple[Path, dict]] = []
    for f in sorted(Path(args.dir).glob("*.json")):
        try:
            rec = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not (isinstance(rec, dict) and "cases" in rec and "created_at" in rec):
            continue  # not a run record: leave it alone
        age_days = (time.time() - rec["created_at"]) / 86400
        if args.all or (args.demo and rec.get("demo")) or (args.label and rec.get("label") == args.label) or (
            args.older_than is not None and age_days > args.older_than
        ):
            chosen.append((f, rec))
    if not chosen:
        print("nothing to remove")
        return 0
    for f, rec in chosen:
        tag = " [demo]" if rec.get("demo") else ""
        print(f"{'delete' if args.yes else 'would delete'}  {f.name}  ({rec.get('label') or rec.get('suite')}){tag}")
    if not args.yes:
        print(f"\ndry run: {len(chosen)} record(s) would be deleted. Add --yes to delete them.")
        return 0
    for f, _ in chosen:
        f.unlink()
    print(f"\ndeleted {len(chosen)} record(s)")
    return 0


def _load_record(path: str) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _cmd_list(args: argparse.Namespace) -> int:
    files = sorted(Path(args.dir).glob("*.json"))
    if not files:
        print(f"no run records in {args.dir}")
        return 0
    print(f"{'file':<46} {'label':<18} {'pass':>5} {'reliable':>9}")
    for f in files:
        try:
            r = _load_record(str(f))
            n = len(r["cases"])
            print(f"{f.name:<46} {r.get('label', ''):<18} {r['mean_pass_rate']:>5.0%} {r.get('reliable_cases', '?')}/{n:>6}")
        except Exception:
            print(f"{f.name:<46} (not a run record)")
    return 0


def _cmd_diff(args: argparse.Namespace) -> int:
    a, b = _load_record(args.baseline), _load_record(args.candidate)
    problems = compare_json(a, b, args.tolerance)
    print(f"mean pass rate {a['mean_pass_rate']:.0%} -> {b['mean_pass_rate']:.0%}")
    if problems:
        print("REGRESSION:")
        for p in problems:
            print(f"  - {p}")
        return 1
    print("no regression")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="agent-eval", description="Evaluate tool-calling agents.")
    sub = ap.add_subparsers(dest="cmd", required=True)

    run = sub.add_parser("run", help="run a suite")
    run.add_argument("suite", help="path to a Python file defining build(options) -> Suite")
    run.add_argument("--trials", type=int, default=5, help="runs per case (default 5)")
    run.add_argument("--seed", type=int, default=0, help="base seed")
    run.add_argument("--only", nargs="*", help="run only these case ids")
    run.add_argument("--tag", nargs="*", help="run only cases carrying any of these tags")
    run.add_argument("--workers", type=int, default=1, help="parallel trials (use for slow real models)")
    run.add_argument("--provider", help="evaluate an API model: anthropic, openai, openrouter, groq, together, mistral, deepseek, gemini, ollama, lmstudio, custom")
    run.add_argument("--model", help="model name for --provider")
    run.add_argument("--base-url", help="override the provider URL (required for --provider custom)")
    run.add_argument("--api-key-env", help="name of the environment variable holding the key (default depends on provider)")
    run.add_argument("--agent", help="evaluate an external agent that runs its own loop: claude-code, codex, command")
    run.add_argument("--agent-model", help="model name passed to the external agent")
    run.add_argument("--agent-cmd", help="command template for --agent command, e.g. 'mycli --prompt {prompt}'")
    run.add_argument("--judge-provider", help="use an LLM to grade `judge` expectations (same provider names as --provider)")
    run.add_argument("--judge-model", help="model name for the judge")
    run.add_argument("--judge-base-url", help="override the judge provider URL")
    run.add_argument("--judge-api-key-env", help="environment variable holding the judge key")
    run.add_argument("--timeout", type=float, default=300.0, help="seconds per request or per agent run (default 300)")
    run.add_argument("--price-in", type=float, default=0.0, help="USD per 1k input tokens, to compute cost for API models")
    run.add_argument("--price-out", type=float, default=0.0, help="USD per 1k output tokens")
    run.add_argument("-o", "--option", action="append", default=[], metavar="K=V", help="option passed to build()")
    run.add_argument("--save", help="write results JSON here (use it as a baseline later)")
    run.add_argument("--baseline", help="compare against a saved results JSON; exit 1 on regression")
    run.add_argument("--tolerance", type=float, default=0.0, help="allowed pass-rate drop per case (0-1)")
    run.add_argument("--save-run", metavar="PATH", help="write the full run record (all traces) for the dashboard; a directory gets a timestamped file")
    run.add_argument("--label", default="", help="free-text label stored with the run (e.g. a model or commit name)")
    run.add_argument("--demo", action="store_true", help="mark the saved run record as sample data (removable with `agent-eval clean --demo`)")
    run.add_argument("--markdown", help="write a markdown report here")
    run.add_argument("--junit", help="write a JUnit XML report here")
    run.add_argument("--github-summary", action="store_true", help="append the markdown report to $GITHUB_STEP_SUMMARY")
    run.add_argument("--min-pass-rate", type=float, default=None, help="exit 1 if mean pass rate is below this")
    run.set_defaults(fn=_cmd_run)

    rg = sub.add_parser("regrade", help="re-grade a saved run record with the current cases and graders (no model calls)")
    rg.add_argument("record", help="run record JSON written by --save-run")
    rg.add_argument("suite", help="suite file whose current cases/graders to apply")
    rg.add_argument("-o", "--option", action="append", default=[], metavar="K=V")
    rg.add_argument("--out", help="write here instead of overwriting the record")
    rg.add_argument("--label", default="")
    rg.set_defaults(fn=_cmd_regrade)

    cl = sub.add_parser("clean", help="delete saved run records (dry run unless --yes)")
    cl.add_argument("dir", nargs="?", default="runs")
    cl.add_argument("--demo", action="store_true", help="records marked as sample data")
    cl.add_argument("--all", action="store_true", help="every run record in the directory")
    cl.add_argument("--older-than", type=float, metavar="DAYS", help="records older than this many days")
    cl.add_argument("--label", help="records with exactly this label")
    cl.add_argument("--yes", action="store_true", help="actually delete (default is a dry run)")
    cl.set_defaults(fn=_cmd_clean)

    ls = sub.add_parser("list", help="list saved run records")
    ls.add_argument("dir", nargs="?", default="runs")
    ls.set_defaults(fn=_cmd_list)

    df = sub.add_parser("diff", help="compare two saved results; exit 1 on regression")
    df.add_argument("baseline")
    df.add_argument("candidate")
    df.add_argument("--tolerance", type=float, default=0.0)
    df.set_defaults(fn=_cmd_diff)

    args = ap.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
