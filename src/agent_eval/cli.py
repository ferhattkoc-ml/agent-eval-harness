"""Command line: agent-eval run | list | diff."""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import re
import signal
import threading

from .cli_agents import make_agent_factory
from .envfile import load_env
from .judges import llm_judge
from .limits import effective_cap, month_spent, read_limits
from .profiles import DEFAULT_CONFIG, find_profile, key_env_for, load_config, profile_problem
from .notify import send_webhook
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


def _write_progress(path: str, payload: dict) -> None:
    tmp = path + ".tmp"
    Path(tmp).write_text(json.dumps(payload), encoding="utf-8")
    os.replace(tmp, path)  # atomic: a reader never sees a half-written file


def _apply_profile(args: argparse.Namespace, options: dict[str, str]) -> None:
    """Fill unset run arguments from a named profile in the config file. Explicit flags win."""
    prof = find_profile(load_config(args.config), args.profile)
    if problem := profile_problem(prof):
        raise SystemExit(f"profile '{args.profile}' cannot run: {problem}")
    kind = prof.get("kind")
    if kind == "mock":
        for k, v in (prof.get("options") or {}).items():
            options.setdefault(k, str(v))
    elif kind == "api":
        args.provider = args.provider or prof.get("provider")
        args.model = args.model or prof.get("model")
        args.base_url = args.base_url or prof.get("base_url")
        args.api_key_env = args.api_key_env or prof.get("api_key_env")
        args.extra_body = prof.get("extra_body")
    elif kind == "agent":
        args.agent = args.agent or prof.get("agent")
        args.agent_model = args.agent_model or prof.get("agent_model") or None
        args.agent_cmd = args.agent_cmd or prof.get("agent_cmd")
    args.price_in = args.price_in or float(prof.get("price_in") or 0)
    args.price_out = args.price_out or float(prof.get("price_out") or 0)
    args.label = args.label or prof.get("label") or prof["id"]


def _run_one(args: argparse.Namespace) -> int:
    load_env(args.env_file)  # keys come from the environment or a local, git-ignored .env
    options = _parse_options(args.option)
    if args.profile:
        _apply_profile(args, options)
    suite = load_suite(args.suite, options)
    if getattr(args, "approver", None):
        suite.approver_for(args.approver)  # unknown names fail now, not mid-run
        for case in suite.cases:
            case.approver = args.approver
    if args.provider and args.agent:
        raise SystemExit("use either --provider (API model) or --agent (external agent), not both")
    if args.provider:
        if not args.model:
            raise SystemExit("--provider needs --model")
        suite.llm_factory = make_llm_factory(
            args.provider, args.model, base_url=args.base_url, api_key_env=args.api_key_env, timeout=args.timeout,
            extra_body=getattr(args, "extra_body", None),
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
    uncappable = args.agent in ("codex", "command")  # these report no cost, so no dollar limit can be enforced on them
    requested_cap = args.max_cost
    if args.provider or args.agent:  # real models: the config's ceilings apply on top of whatever was asked for
        limits = read_limits(load_config(args.config))
        if getattr(args, "max_total_cost", None):
            limits["per_job_max"] = min(v for v in (limits["per_job_max"], args.max_total_cost) if v is not None)
        runs_dir = args.save_run if args.save_run and not str(args.save_run).endswith(".json") else None
        try:
            cap, why = effective_cap(limits, args.max_cost, job_spent=getattr(args, "job_spent", 0.0), month=month_spent(runs_dir))
        except ValueError as exc:
            raise SystemExit(f"not started: {exc}")
        if cap is not None and not (uncappable and requested_cap is None) and (args.max_cost is None or cap < args.max_cost - 1e-12):
            print(f"cost limit ${cap:.4f} applies: {why}")
        if cap is not None and uncappable and requested_cap is None and not getattr(args, "accept_uncapped", False):
            raise SystemExit(f"limits are set, but '{args.agent}' does not report cost so they cannot be enforced on it. Run it with --accept-uncapped to go ahead anyway, or use a smaller --trials.")
        args.max_cost = cap if not (uncappable and requested_cap is None) else None
    if args.max_cost is not None:  # a budget is only enforceable when the cost is actually known
        if args.provider and not (args.price_in or args.price_out):
            raise SystemExit("a cost limit needs prices: set price_in / price_out on the profile (or --price-in/--price-out). A cap cannot work on $0.")
        if uncappable:
            raise SystemExit(f"--max-cost cannot be enforced for '{args.agent}': it does not report cost. Use a smaller --trials instead.")
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())  # finish the trial in flight, save what is done, then exit
    started = time.time()

    def on_progress(p: dict) -> None:
        if getattr(args, "progress_hook", None):
            args.progress_hook(p)
        elif args.progress:
            _write_progress(args.progress, {**p, "state": "running" if p["running"] else "finishing", "started_at": started, "updated_at": time.time()})

    try:
        result = run_suite(
            suite, trials=args.trials, base_seed=args.seed, only=args.only, label=args.label, workers=args.workers,
            tags=args.tag, demo=args.demo, max_cost=args.max_cost, stop_event=stop, on_progress=on_progress,
        )
    except BaseException as exc:
        if args.progress:
            _write_progress(args.progress, {"state": "failed", "error": f"{type(exc).__name__}: {exc}", "started_at": started, "updated_at": time.time()})
        raise
    result.model_kind = "api" if args.provider else "agent" if args.agent else "builtin"
    result.run_config = {
        "profile": args.profile or "", "provider": args.provider or "", "model": args.model or "", "agent": args.agent or "",
        "agent_model": args.agent_model or "", "price_in": args.price_in or 0, "price_out": args.price_out or 0,
        "max_cost_asked": requested_cap, "max_cost_applied": args.max_cost, "workers": args.workers, "trials": args.trials,
    } if (args.provider or args.agent) else {}
    args.result_info = {"stopped": result.stopped_early, "done": sum(len(c.trials) for c in result.cases), "total": result.planned_trials, "cost": result.total_cost, "mean": result.mean_pass_rate}
    print(text_report(result))
    saved_record = None
    if result.stopped_early:
        why = {"budget": f"cost limit of ${args.max_cost} reached", "cancelled": "cancelled"}[result.stopped_early]
        done = sum(len(c.trials) for c in result.cases)
        print(f"\nSTOPPED EARLY ({why}): {done} of {result.planned_trials} planned trials ran. The record is partial.")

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
        saved_record = str(target)
        args.result_info["record"] = saved_record
    if args.markdown:
        Path(args.markdown).write_text(markdown_report(result), encoding="utf-8")
    if args.junit:
        Path(args.junit).write_text(junit_xml(result), encoding="utf-8")
    if args.github_summary and os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(markdown_report(result))

    if args.progress:
        _write_progress(args.progress, {
            "state": result.stopped_early or "done", "done": sum(len(c.trials) for c in result.cases), "total": result.planned_trials,
            "cost": result.total_cost, "record": saved_record, "started_at": started, "updated_at": time.time(),
        })

    code = 0
    notes: list[str] = []
    if args.baseline:
        problems = compare(result, args.baseline, args.tolerance)
        if problems:
            notes += problems
            print("\nREGRESSION vs baseline:")
            for p in problems:
                print(f"  - {p}")
            code = 1
        else:
            print("\nno regression vs baseline")
    if args.min_pass_rate is not None and result.mean_pass_rate < args.min_pass_rate:
        print(f"\nmean pass rate {result.mean_pass_rate:.1%} is below {args.min_pass_rate:.1%}")
        notes.append(f"mean pass rate {result.mean_pass_rate:.1%} is below {args.min_pass_rate:.1%}")
        code = 1
    if args.webhook_env and (code != 0 or args.notify == "always"):
        head = f"agent-eval {'REGRESSION' if code else 'ok'}: {result.suite}, pass rate {result.mean_pass_rate:.1%}, {result.reliable_cases}/{len(result.cases)} cases reliable"
        err = send_webhook(args.webhook_env, "\n".join([head, *[f"- {n}" for n in notes[:10]]]))
        print(f"\nnotification: {err or 'sent'}")
    return code


def _cmd_run(args: argparse.Namespace) -> int:
    """One run, or several in a row when --profile lists more than one (--profile a,b,c)."""
    ids = [p.strip() for p in (args.profile or "").split(",") if p.strip()]
    if len(ids) <= 1:
        return _run_one(args)
    if args.provider or args.agent or args.save or args.baseline or args.junit or args.markdown:
        raise SystemExit("several profiles in one go cannot be combined with --provider/--agent/--save/--baseline/--junit/--markdown: run them one by one for that")
    if len(set(ids)) != len(ids):
        raise SystemExit("the same profile is listed twice")
    load_env(args.env_file)
    cfg = load_config(args.config)
    for pid in ids:  # check everything before spending anything
        if problem := profile_problem(find_profile(cfg, pid)):
            raise SystemExit(f"profile '{pid}' cannot run: {problem}")
    print(f"running {len(ids)} models in turn: {', '.join(ids)}  (--max-cost applies to each model separately; --max-total-cost and the config limits also cap them together)\n")
    started = time.time()
    records: list[str] = []
    failures: list[str] = []
    done_before = cost_before = 0
    cancelled = False
    between = threading.Event()  # a cancel that arrives between two runs

    def on_signal(*_):
        between.set()

    def write(state: str, extra: dict | None = None) -> None:
        if args.progress:
            _write_progress(args.progress, {"state": state, "records": records, "started_at": started, "updated_at": time.time(), **(extra or {})})

    for n, pid in enumerate(ids, 1):
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, on_signal)
        if between.is_set():
            cancelled = True
            break
        one = argparse.Namespace(**vars(args))
        one.profile, one.progress = pid, None
        one.job_spent = cost_before
        if args.label:
            one.label = f"{args.label} · {pid}"

        def hook(p: dict, pid=pid, n=n) -> None:
            write("running", {"done": int(done_before + p["done"]), "total": int(done_before + p["total"] * (len(ids) - n + 1)),
                              "cost": cost_before + p["cost"], "current": f"{n}/{len(ids)} {pid} · {p.get('current', '')}".strip(" ·")})

        one.progress_hook = hook
        print(f"=== {n}/{len(ids)}: {pid} ===")
        try:
            code = _run_one(one)
        except SystemExit as exc:
            print(f"profile '{pid}' failed: {exc}")
            failures.append(pid)
            continue
        except Exception as exc:
            print(f"profile '{pid}' failed: {type(exc).__name__}: {exc}")
            failures.append(pid)
            continue
        info = getattr(one, "result_info", {})
        if info.get("record"):
            records.append(info["record"])
        done_before += info.get("done", 0)
        cost_before += info.get("cost", 0.0)
        if info.get("stopped") == "cancelled":
            cancelled = True
            break
        print()
    state = "cancelled" if cancelled else "failed" if failures and not records else "done"
    write(state, {"done": int(done_before), "total": int(done_before) or 1, "cost": cost_before, "record": records[-1] if records else None,
                  "error": f"failed: {', '.join(failures)}" if failures else None})
    print(f"\n{len(records)} of {len(ids)} runs saved" + (f"; failed: {', '.join(failures)}" if failures else ""))
    return 1 if failures else 0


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


def _cmd_models(args: argparse.Namespace) -> int:
    """List the profiles in the config and whether each is ready. Shows only whether a key is set, never its value."""
    load_env(args.env_file)
    cfg = load_config(args.config)
    if not cfg.get("profiles"):
        print(f"no profiles in {args.config}")
        return 0
    if args.json:  # machine-readable, used by the dashboard. Key status only, never a value.
        rows = []
        for pr in cfg["profiles"]:
            env = key_env_for(pr)
            rows.append({
                "id": pr["id"], "label": pr.get("label", pr["id"]), "kind": pr.get("kind"), "provider": pr.get("provider"),
                "model": pr.get("model") or pr.get("agent_model") or pr.get("agent"), "agent": pr.get("agent"),
                "key_env": env, "key_set": bool(env and os.environ.get(env)),
                "price_in": pr.get("price_in"), "price_out": pr.get("price_out"),
                "priced": pr.get("price_in") is not None and pr.get("price_out") is not None,
                "agent_models": pr.get("agent_models") or [], "reasoning": (pr.get("extra_body") or {}).get("reasoning_effort"),
                "problem": profile_problem(pr),
                "price_checked": pr.get("price_checked"), "price_source": pr.get("price_source"), "price_note": pr.get("price_note"),
            })
        print(json.dumps(rows))
        return 0
    print(f"{'id':<16} {'kind':<6} {'model / agent':<26} {'key':<24} {'price in/out per 1k':<20} status")
    for pr in cfg["profiles"]:
        env = key_env_for(pr)
        key = "-" if env is None else (f"{env} (set)" if os.environ.get(env) else f"{env} (missing)")
        model = pr.get("model") or pr.get("agent") or "mock"
        price = f"{pr.get('price_in')}/{pr.get('price_out')}" if pr.get("price_in") is not None else "not set"
        if pr.get("price_checked"):
            price += f" ({pr['price_checked']})"
        problem = profile_problem(pr)
        print(f"{pr['id']:<16} {pr.get('kind', '?'):<6} {str(model):<26} {key:<24} {price:<20} {'ready' if not problem else problem}")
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
    run.add_argument("--profile", help="a named profile from the config file (see `agent-eval models`); a comma list (a,b,c) runs each in turn so the results can be compared")
    run.add_argument("--config", default=DEFAULT_CONFIG, help=f"profiles file (default {DEFAULT_CONFIG})")
    run.add_argument("--env-file", default=".env", help="load API keys from this file if it exists (default .env; never overrides real environment variables)")
    run.add_argument("--max-total-cost", type=float, default=None, metavar="USD", help="with several models in one go: the most all of them may spend together (each stops when its share is used up)")
    run.add_argument("--accept-uncapped", action="store_true", help="run an agent that reports no cost (codex) even though cost limits are configured; they cannot be enforced on it")
    run.add_argument("--max-cost", type=float, default=None, metavar="USD", help="hard budget: stop starting new trials once this much has been spent; the partial run is saved")
    run.add_argument("--approver", help="use this approver for every case instead of the one the case names (approve, deny, human). `human` waits for an answer from the dashboard")
    run.add_argument("--progress", metavar="FILE", help="write live progress JSON here (used by the dashboard)")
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
    run.add_argument("--webhook-env", metavar="VAR", help="name of an environment variable holding a Slack/Discord webhook URL; a message is sent when the run fails the baseline or --min-pass-rate")
    run.add_argument("--notify", choices=["failure", "always"], default="failure", help="with --webhook-env: message only on failure (default) or after every run")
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

    md = sub.add_parser("models", help="list model profiles and which API keys are set")
    md.add_argument("--config", default=DEFAULT_CONFIG)
    md.add_argument("--env-file", default=".env")
    md.add_argument("--json", action="store_true", help="machine-readable output")
    md.set_defaults(fn=_cmd_models)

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
