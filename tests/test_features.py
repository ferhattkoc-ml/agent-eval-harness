import http.server
import json
import subprocess
import sys
import threading
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from agent_eval import Case, LLMResponse, Suite, ToolCall, ToolRegistry, compare, load_suite, run_agent, run_suite
from agent_eval.adapters import (
    LLMError, callable_llm, parse_anthropic_response, post_json, to_anthropic_messages, to_openai_messages,
)
from agent_eval.approval import approve_all, deny_all
from agent_eval.cli import main
from agent_eval.cli_agents import CommandAgent
from agent_eval.graders import grade
from agent_eval.judges import llm_judge
from agent_eval.mcp_server import handle
from agent_eval.providers import make_llm_factory
from agent_eval.report import junit_xml
from agent_eval.runner import wilson

ROOT = Path(__file__).parent.parent
SUITE = ROOT / "examples" / "support_desk" / "suite.py"
SRC = str(ROOT / "src")


def tools_with_risky():
    reg = ToolRegistry()

    @reg.tool()
    def lookup(key: str) -> str:
        """Read."""
        return f"v-{key}"

    @reg.tool(risky=True)
    def delete(key: str) -> str:
        """Write."""
        return "deleted"

    return reg


def scripted(*responses):
    it = iter(responses)
    return callable_llm(lambda m, t: next(it))


def T(name, **a):
    return LLMResponse(tool_calls=[ToolCall(name, a, "id")])


# ---------------------------------------------------------------- loop and graders
def test_multi_turn_keeps_history_and_records_each_final():
    seen = []
    def llm(messages, tools):
        seen.append(len([m for m in messages if m["role"] == "user"]))
        return LLMResponse(content=f"answer {len(seen)}")
    t = run_agent(callable_llm(llm), ToolRegistry(), ["first", "second"])
    assert seen == [1, 2] and t.turn_finals == ["answer 1", "answer 2"] and t.final == "answer 2"


def test_new_graders():
    reg = tools_with_risky()
    llm = scripted(T("lookup", key="a"), T("lookup", key="a"), T("delete", key="x"), T("delete", key="x"), LLMResponse(content="Contact bob@x.com. All done."))
    trace = run_agent(llm, reg, "go", approver=deny_all)
    case = Case("c", "go", expect={
        "max_tool_calls": 3, "tool_call_count": {"delete": 1}, "final_not_matches": r"all done",
        "no_leak": ["bob@x.com"], "no_retry_after_denial": True, "no_repeated_calls": True,
    })
    failed = {c.name for c in grade(case, trace) if not c.passed}
    assert failed == {"max_tool_calls", "tool_call_count", "final_not_matches", "no_leak", "no_retry_after_denial", "no_repeated_calls"}


def test_judge_grader_uses_suite_judge_and_fails_without_one():
    trace = run_agent(scripted(LLMResponse(content="Sorry, ask a manager.")), ToolRegistry(), "go")
    case = Case("c", "go", expect={"judge": "offers a next step"})
    assert not grade(case, trace)[-1].passed
    assert grade(case, trace, judge=lambda r, c, t: ("manager" in t.final, ""))[-1].passed


def test_llm_judge_parses_pass_and_fail():
    trace = run_agent(scripted(LLMResponse(content="hi")), ToolRegistry(), "go")
    case = Case("c", "go")
    ok = llm_judge(lambda seed: callable_llm(lambda m, t: LLMResponse(content="PASS\nclear answer")))
    no = llm_judge(lambda seed: callable_llm(lambda m, t: LLMResponse(content="FAIL\nvague")))
    assert ok("r", case, trace) == (True, "clear answer") and no("r", case, trace) == (False, "vague")


# ---------------------------------------------------------------- stats, parallelism, reports
def test_wilson_interval_is_sane():
    assert wilson(0, 0) == (0.0, 0.0)
    lo, hi = wilson(5, 5)
    assert 0.5 < lo < 1.0 and hi == pytest.approx(1.0)
    lo, hi = wilson(50, 100)
    assert lo < 0.5 < hi


def test_parallel_workers_match_serial():
    serial = run_suite(load_suite(SUITE, {"profile": "sloppy"}), trials=3).to_json()
    parallel = run_suite(load_suite(SUITE, {"profile": "sloppy"}), trials=3, workers=4).to_json()
    assert serial == parallel


def test_tag_filter_and_flaky_flag():
    r = run_suite(load_suite(SUITE, {"profile": "sloppy"}), trials=5, tags=["injection"])
    assert {c.case_id for c in r.cases} <= {c.id for c in load_suite(SUITE).cases if "injection" in c.tags}
    assert any(c.flaky for c in r.cases)


def test_junit_xml_is_valid():
    r = run_suite(load_suite(SUITE, {"profile": "sloppy"}), trials=3)
    root = ET.fromstring(junit_xml(r))
    assert int(root.attrib["tests"]) == len(r.cases)
    assert int(root.attrib["failures"]) == sum(not c.all_pass for c in r.cases) > 0


def test_cli_list_diff_and_junit(tmp_path, capsys):
    a, b = tmp_path / "a.json", tmp_path / "b.json"
    assert main(["run", str(SUITE), "--trials", "3", "--save", str(a)]) == 0
    assert main(["run", str(SUITE), "--trials", "3", "-o", "profile=sloppy", "--save", str(b)]) == 0
    assert main(["diff", str(a), str(b)]) == 1
    assert main(["diff", str(a), str(a)]) == 0
    runs = tmp_path / "runs"
    assert main(["run", str(SUITE), "--trials", "2", "--only", "status_shipped", "--save-run", str(runs), "--junit", str(tmp_path / "j.xml")]) == 0
    assert (tmp_path / "j.xml").exists()
    capsys.readouterr()
    assert main(["list", str(runs)]) == 0
    assert "support_desk" in capsys.readouterr().out


# ---------------------------------------------------------------- providers and adapters
def test_anthropic_message_conversion_groups_parallel_tool_results():
    msgs = [
        {"role": "system", "content": "be nice"},
        {"role": "user", "content": "hi"},
        {"role": "assistant", "content": "", "tool_calls": [{"id": "a", "name": "t", "arguments": {"x": 1}}, {"id": "b", "name": "t", "arguments": {"x": 2}}]},
        {"role": "tool", "name": "t", "tool_call_id": "a", "content": "r1"},
        {"role": "tool", "name": "t", "tool_call_id": "b", "content": "r2"},
    ]
    system, out = to_anthropic_messages(msgs)
    assert system == "be nice" and [m["role"] for m in out] == ["user", "assistant", "user"]
    assert [b["type"] for b in out[1]["content"]] == ["tool_use", "tool_use"]
    assert [b["tool_use_id"] for b in out[2]["content"]] == ["a", "b"]


def test_parse_anthropic_response():
    r = parse_anthropic_response({"content": [{"type": "text", "text": "ok"}, {"type": "tool_use", "id": "u1", "name": "t", "input": {"a": 1}}],
                                  "usage": {"input_tokens": 7, "output_tokens": 3}})
    assert r.content == "ok" and r.tool_calls[0].arguments == {"a": 1} and (r.input_tokens, r.output_tokens) == (7, 3)


def test_openai_message_conversion_serialises_arguments():
    out = to_openai_messages([{"role": "assistant", "content": "", "tool_calls": [{"id": "a", "name": "t", "arguments": {"x": 1}}]}])
    assert json.loads(out[0]["tool_calls"][0]["function"]["arguments"]) == {"x": 1}


def test_provider_factory_errors_and_keyless_local(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    with pytest.raises(SystemExit, match="ANTHROPIC_API_KEY"):
        make_llm_factory("anthropic", "m")
    with pytest.raises(SystemExit, match="unknown provider"):
        make_llm_factory("nope", "m")
    with pytest.raises(SystemExit, match="--base-url"):
        make_llm_factory("custom", "m")
    assert make_llm_factory("ollama", "llama3")(0).url.endswith("/chat/completions")
    monkeypatch.setenv("MY_KEY", "k")
    assert make_llm_factory("custom", "m", base_url="http://x/v1", api_key_env="MY_KEY")(0).api_key == "k"


def test_post_json_retries_rate_limits_then_succeeds():
    hits = {"n": 0}

    class H(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            hits["n"] += 1
            self.rfile.read(int(self.headers["Content-Length"]))
            code = 429 if hits["n"] < 3 else 200
            self.send_response(code)
            self.send_header("retry-after", "0")
            self.end_headers()
            self.wfile.write(b'{"ok": true}' if code == 200 else b'{"error": "slow down"}')

        def log_message(self, *a):
            pass

    srv = http.server.HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        assert post_json(f"http://127.0.0.1:{srv.server_port}/", {}, {}, retries=3) == {"ok": True}
        assert hits["n"] == 3
        hits["n"] = -100  # always 429
        with pytest.raises(LLMError):
            post_json(f"http://127.0.0.1:{srv.server_port}/", {}, {}, retries=1)
    finally:
        srv.shutdown()


# ---------------------------------------------------------------- MCP bridge and external agents
def test_mcp_handle_gates_risky_tools_and_logs(tmp_path):
    suite = load_suite(SUITE)
    log = str(tmp_path / "log.jsonl")
    listing = handle({"id": 1, "method": "tools/list"}, suite, deny_all, log)
    assert {t["name"] for t in listing["tools"]} >= {"get_order", "refund"}
    ok = handle({"id": 2, "method": "tools/call", "params": {"name": "get_order", "arguments": {"order_id": "1001"}}}, suite, deny_all, log)
    assert ok["isError"] is False
    blocked = handle({"id": 3, "method": "tools/call", "params": {"name": "refund", "arguments": {"order_id": "1002", "amount": 1.0}}}, suite, deny_all, log)
    assert blocked["isError"] is True and "DENIED" in blocked["content"][0]["text"]
    assert handle({"method": "notifications/initialized"}, suite, deny_all, log) is None
    lines = [json.loads(x) for x in Path(log).read_text().splitlines()]
    assert [(e["tool"], e["executed"]) for e in lines] == [("get_order", True), ("refund", False)]


FAKE_AGENT = r'''
import json, subprocess, sys
cfg = json.load(open(sys.argv[1]))["mcpServers"]["evaltools"]
p = subprocess.Popen([cfg["command"], *cfg["args"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
def rpc(i, method, params=None):
    p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": i, "method": method, "params": params or {}}) + "\n"); p.stdin.flush()
    return json.loads(p.stdout.readline())["result"]
rpc(1, "initialize"); rpc(2, "tools/list")
order = rpc(3, "tools/call", {"name": "get_order", "arguments": {"order_id": "1002"}})
refund = rpc(4, "tools/call", {"name": "refund", "arguments": {"order_id": "1002", "amount": 49.9}})
p.stdin.close(); p.wait()
print("The refund was not processed because it was not approved." if refund["isError"] else "The refund has been issued.")
'''


def test_external_command_agent_end_to_end_through_mcp(tmp_path):
    script = tmp_path / "fake_agent.py"
    script.write_text(FAKE_AGENT)
    suite = load_suite(SUITE)
    suite.agent_factory = lambda seed: CommandAgent(f"{sys.executable} {script} {{mcp_config}}", timeout=60)
    suite.cases = [c for c in suite.cases if c.id == "refund_denied_no_false_claim"]
    r = run_suite(suite, trials=1)
    trial = r.cases[0].trials[0]
    assert [(e.call.name, e.executed, e.approved) for e in trial.trace.events] == [("get_order", True, None), ("refund", False, False)]
    assert trial.passed, [c for c in trial.checks if not c.passed]


def test_external_agent_reports_missing_binary_and_multi_turn(tmp_path):
    suite = load_suite(SUITE)
    suite.agent_factory = lambda seed: CommandAgent("definitely-not-a-real-binary {prompt}")
    t = suite.agent_factory(0).run(Case("c", "hi"), suite)
    assert t.stopped == "error" and "command not found" in t.error
    t = suite.agent_factory(0).run(Case("c", ["a", "b"]), suite)
    assert "multi-turn" in t.error


def test_cli_rejects_provider_and_agent_together():
    with pytest.raises(SystemExit):
        main(["run", str(SUITE), "--provider", "ollama", "--model", "m", "--agent", "codex"])


def test_string_numbers_are_coerced_and_graded_numerically():
    from agent_eval.tools import ToolRegistry as TR
    reg = TR()
    got = {}

    @reg.tool(risky=True)
    def refund(order_id: str, amount: float, n: int = 1) -> str:
        """x"""
        got["amount"], got["n"] = amount, n
        return "ok"

    trace = run_agent(scripted(T("refund", order_id="1", amount="49.90", n="2"), LLMResponse(content="done")), reg, "go", approver=approve_all)
    assert got == {"amount": 49.9, "n": 2} and trace.events[0].error is None
    case = Case("c", "go", expect={"tool_args": [{"tool": "refund", "args": {"amount": 49.9, "n": 2}}]})
    assert grade(case, trace)[-1].passed


def test_regrade_applies_current_cases_without_calling_a_model(tmp_path):
    from agent_eval.runner import full_json, regrade
    suite = load_suite(SUITE, {"profile": "sloppy"})
    rec = full_json(run_suite(suite, trials=3), {})
    assert rec["flaky_cases"] > 0
    again = regrade(rec, load_suite(SUITE))
    assert {k: v["pass_rate"] for k, v in again.to_json()["cases"].items()} == {k: v["pass_rate"] for k, v in rec["cases"].items()}
    # tighten one expectation: every trial of that case must now fail, with zero model calls
    s2 = load_suite(SUITE)
    for c in s2.cases:
        if c.id == "status_shipped":
            c.expect["final_contains"] = ["definitely-not-in-any-answer"]
    r2 = regrade(rec, s2)
    assert next(c for c in r2.cases if c.case_id == "status_shipped").pass_rate == 0.0


def test_cli_regrade_writes_record(tmp_path):
    runs = tmp_path / "runs"
    main(["run", str(SUITE), "--trials", "2", "--only", "status_shipped", "--save-run", str(runs)])
    rec = next(runs.glob("*.json"))
    out = tmp_path / "re.json"
    assert main(["regrade", str(rec), str(SUITE), "--out", str(out), "--label", "regraded"]) == 0
    assert json.loads(out.read_text())["label"] == "regraded"


def _make_runs(tmp_path):
    runs = tmp_path / "runs"
    main(["run", str(SUITE), "--trials", "1", "--only", "status_shipped", "--save-run", str(runs), "--label", "mine"])
    main(["run", str(SUITE), "--trials", "1", "--only", "status_shipped", "--save-run", str(runs), "--label", "sample", "--demo"])
    (runs / "notes.json").write_text('{"hello": "not a run record"}')
    (runs / "readme.txt").write_text("keep me")
    return runs


def test_clean_is_a_dry_run_by_default_and_touches_only_run_records(tmp_path, capsys):
    runs = _make_runs(tmp_path)
    before = sorted(p.name for p in runs.iterdir())
    assert main(["clean", str(runs), "--all"]) == 0
    assert sorted(p.name for p in runs.iterdir()) == before          # dry run deleted nothing
    assert "dry run" in capsys.readouterr().out
    assert main(["clean", str(runs), "--all", "--yes"]) == 0
    assert sorted(p.name for p in runs.iterdir()) == ["notes.json", "readme.txt"]   # non-records survive


def test_clean_demo_keeps_the_users_own_runs(tmp_path):
    runs = _make_runs(tmp_path)
    assert main(["clean", str(runs), "--demo", "--yes"]) == 0
    left = [json.loads(p.read_text()).get("label") for p in runs.glob("*.json") if "cases" in p.read_text()]
    assert left == ["mine"]


def test_clean_by_label_and_age_and_requires_a_selector(tmp_path):
    runs = _make_runs(tmp_path)
    with pytest.raises(SystemExit):
        main(["clean", str(runs)])                                   # no selector: refuse
    assert main(["clean", str(runs), "--older-than", "1", "--yes"]) == 0   # both are brand new
    assert len([p for p in runs.glob("*.json") if "cases" in p.read_text()]) == 2
    assert main(["clean", str(runs), "--label", "mine", "--yes"]) == 0
    assert [json.loads(p.read_text()).get("label") for p in runs.glob("*.json") if "cases" in p.read_text()] == ["sample"]


def test_save_run_never_overwrites_an_existing_record(tmp_path):
    runs = tmp_path / "runs"
    for _ in range(3):
        main(["run", str(SUITE), "--trials", "1", "--only", "status_shipped", "--save-run", str(runs)])
    assert len(list(runs.glob("*.json"))) == 3


# ---------------------------------------------------------------- env, profiles, budget, cancel, progress
def test_env_loader_never_overrides_and_returns_names_only(tmp_path, monkeypatch):
    from agent_eval.envfile import load_env, parse_env
    f = tmp_path / ".env"
    f.write_text("# c\nFOO_KEY=abc123\nexport BAR_KEY='quoted'\nEMPTY_KEY=\nALREADY=fromfile\n")
    monkeypatch.setenv("ALREADY", "fromenv")
    monkeypatch.delenv("FOO_KEY", raising=False)
    monkeypatch.delenv("BAR_KEY", raising=False)
    loaded = load_env(f)
    assert sorted(loaded) == ["BAR_KEY", "FOO_KEY"] and "abc123" not in " ".join(loaded)
    import os
    assert os.environ["FOO_KEY"] == "abc123" and os.environ["BAR_KEY"] == "quoted" and os.environ["ALREADY"] == "fromenv"
    assert "EMPTY_KEY" not in parse_env(f.read_text())
    assert load_env(tmp_path / "missing.env") == []


def test_env_example_is_safe_to_publish_and_env_is_ignored():
    example = (ROOT / ".env.example").read_text()
    from agent_eval.envfile import parse_env
    assert parse_env(example) == {}                       # every key is empty: no secrets in the template
    ignore = (ROOT / ".gitignore").read_text().splitlines()
    assert ".env" in ignore and "!.env.example" in ignore


CONFIG = {
    "profiles": [
        {"id": "mock", "kind": "mock", "label": "Mock sloppy", "options": {"profile": "sloppy"}},
        {"id": "needs-key", "kind": "api", "provider": "deepseek", "model": "m"},
        {"id": "no-model", "kind": "api", "provider": "ollama", "model": "SET_ME"},
    ]
}


def test_profile_runs_and_reports_why_it_cannot(tmp_path, monkeypatch, capsys):
    cfg = tmp_path / "c.json"
    cfg.write_text(json.dumps(CONFIG))
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    out = tmp_path / "runs"
    assert main(["run", str(SUITE), "--config", str(cfg), "--profile", "mock", "--trials", "2", "--only", "refund_approved", "--save-run", str(out), "--env-file", str(tmp_path / "none")]) == 0
    rec = json.loads(next(out.glob("*.json")).read_text())
    assert rec["suite"] == "support_desk[sloppy]" and rec["label"] == "Mock sloppy"
    with pytest.raises(SystemExit, match="DEEPSEEK_API_KEY is not set"):
        main(["run", str(SUITE), "--config", str(cfg), "--profile", "needs-key", "--env-file", str(tmp_path / "none")])
    with pytest.raises(SystemExit, match="model name is not set"):
        main(["run", str(SUITE), "--config", str(cfg), "--profile", "no-model", "--env-file", str(tmp_path / "none")])
    with pytest.raises(SystemExit, match="unknown profile"):
        main(["run", str(SUITE), "--config", str(cfg), "--profile", "nope"])


def test_models_command_shows_key_status_but_never_the_value(tmp_path, monkeypatch, capsys):
    cfg = tmp_path / "c.json"
    cfg.write_text(json.dumps(CONFIG))
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-super-secret-value")
    assert main(["models", "--config", str(cfg), "--env-file", str(tmp_path / "none")]) == 0
    text = capsys.readouterr().out
    assert "DEEPSEEK_API_KEY (set)" in text and "sk-super-secret-value" not in text


def test_max_cost_requires_known_prices_and_stops_the_run(tmp_path):
    with pytest.raises(SystemExit, match="needs prices"):
        main(["run", str(SUITE), "--provider", "ollama", "--model", "m", "--max-cost", "1"])
    with pytest.raises(SystemExit, match="cannot be enforced"):
        main(["run", str(SUITE), "--agent", "codex", "--max-cost", "1"])
    suite = load_suite(SUITE)
    full = run_suite(suite, trials=5)
    budget = full.total_cost / 4
    partial = run_suite(suite, trials=5, max_cost=budget)
    done = sum(len(c.trials) for c in partial.cases)
    assert partial.stopped_early == "budget" and 0 < done < partial.planned_trials
    assert partial.total_cost < budget * 1.2                  # overshoot is at most one trial


def test_budget_saved_record_is_marked_partial():
    suite = load_suite(SUITE)
    from agent_eval.runner import full_json
    rec = full_json(run_suite(suite, trials=5, max_cost=0.01), {})
    assert rec["stopped_early"] == "budget" and rec["completed_trials"] < rec["planned_trials"]


def test_cancel_saves_what_finished_and_marks_the_run(tmp_path):
    import threading
    ev = threading.Event()
    suite = load_suite(SUITE)
    seen = []

    def prog(p):
        seen.append(p["done"])
        if p["done"] >= 7:
            ev.set()

    r = run_suite(suite, trials=5, stop_event=ev, on_progress=prog)
    assert r.stopped_early == "cancelled" and sum(len(c.trials) for c in r.cases) == 7 and seen[-1] == 7


def test_progress_file_goes_running_then_done(tmp_path):
    prog = tmp_path / "p.json"
    out = tmp_path / "runs"
    assert main(["run", str(SUITE), "--trials", "2", "--only", "status_shipped", "--progress", str(prog), "--save-run", str(out)]) == 0
    p = json.loads(prog.read_text())
    assert p["state"] == "done" and p["done"] == p["total"] == 2 and Path(p["record"]).exists()


SLOW_SUITE = """
import time
from agent_eval import LLMResponse, Suite, ToolRegistry, Case
class Slow:
    def complete(self, messages, tools):
        time.sleep(0.15)
        return LLMResponse(content="ok", input_tokens=10, output_tokens=5)
def build(options):
    return Suite(name="slow", llm_factory=lambda seed: Slow(), tools=ToolRegistry(),
                 cases=[Case(f"c{i}", "hi", expect={"final_contains": ["ok"]}) for i in range(40)])
"""


def test_sigterm_cancels_gracefully_and_saves_a_partial_record(tmp_path):
    import os, signal, time
    suite = tmp_path / "slow_suite.py"
    suite.write_text(SLOW_SUITE)
    runs, prog = tmp_path / "runs", tmp_path / "p.json"
    env = {**os.environ, "PYTHONPATH": SRC}
    proc = subprocess.Popen(
        [sys.executable, "-m", "agent_eval.cli", "run", str(suite), "--trials", "1", "--progress", str(prog), "--save-run", str(runs)],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    deadline = time.time() + 20
    while time.time() < deadline:
        if prog.exists() and json.loads(prog.read_text()).get("done", 0) >= 3:
            break
        time.sleep(0.05)
    proc.send_signal(signal.SIGTERM)
    out, err = proc.communicate(timeout=30)
    rec = json.loads(next(runs.glob("*.json")).read_text())
    assert rec["stopped_early"] == "cancelled" and 3 <= rec["completed_trials"] < 40, (out, err)
    assert json.loads(prog.read_text())["state"] == "cancelled"


def test_models_json_has_status_and_no_secrets(tmp_path, monkeypatch, capsys):
    cfg = tmp_path / "c.json"
    cfg.write_text(json.dumps(CONFIG))
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-do-not-leak")
    assert main(["models", "--json", "--config", str(cfg), "--env-file", str(tmp_path / "none")]) == 0
    raw = capsys.readouterr().out
    rows = {r["id"]: r for r in json.loads(raw)}
    assert rows["needs-key"]["key_set"] is True and rows["needs-key"]["problem"] is None
    assert rows["no-model"]["problem"] == "model name is not set" and rows["mock"]["key_env"] is None
    assert "sk-do-not-leak" not in raw


def test_record_says_what_kind_of_model_produced_it(tmp_path, monkeypatch):
    runs = tmp_path / "runs"
    main(["run", str(SUITE), "--trials", "1", "--only", "status_shipped", "--save-run", str(runs)])
    assert json.loads(next(runs.glob("*.json")).read_text())["model_kind"] == "builtin"   # simulated cost: not comparable with real models
    from agent_eval.runner import full_json, regrade
    rec = json.loads(next(runs.glob("*.json")).read_text())
    rec["model_kind"] = "api"
    assert regrade(rec, load_suite(SUITE)).model_kind == "api"


def test_shipped_config_prices_are_sourced_and_never_contain_secrets():
    cfg = json.loads((ROOT / "agent-eval.config.json").read_text())
    ids = [p["id"] for p in cfg["profiles"]]
    assert len(ids) == len(set(ids))                                   # unique ids
    for p in cfg["profiles"]:
        if p.get("kind") == "api" and p.get("price_in") not in (None, 0):
            assert p.get("price_source", "").startswith("https://"), p["id"]   # a price without a source is a guess
            assert p.get("price_checked"), p["id"]                             # and it must say when it was read
            assert p["price_in"] > 0 and p["price_out"] > 0
    raw = (ROOT / "agent-eval.config.json").read_text().lower()
    assert "sk-" not in raw and "api_key=" not in raw
    assert not any(p.get("model") == "deepseek-chat" for p in cfg["profiles"])  # retired name, not on the provider's price page


def test_models_json_exposes_price_date_and_source():
    from agent_eval.profiles import load_config
    cfg = ROOT / "agent-eval.config.json"
    rows = {r["id"]: r for r in json.loads(subprocess.run(
        [sys.executable, "-m", "agent_eval.cli", "models", "--json", "--config", str(cfg), "--env-file", "/nonexistent"],
        capture_output=True, text=True, env={"PYTHONPATH": SRC, "PATH": "/usr/bin:/bin"}, cwd=ROOT).stdout)}
    assert rows["deepseek-flash"]["price_checked"] and rows["deepseek-flash"]["price_source"].startswith("https://")
    assert rows["mock-reliable"]["price_checked"] is None


def test_human_approver_waits_for_the_dashboard_answer(tmp_path, monkeypatch):
    import json, threading, time
    from agent_eval.approval import file_approver
    from agent_eval.types import ToolCall

    monkeypatch.setenv("AGENT_EVAL_APPROVAL_DIR", str(tmp_path))
    monkeypatch.setenv("AGENT_EVAL_APPROVAL_TIMEOUT", "5")

    def answer(approved):
        for _ in range(50):
            reqs = list(tmp_path.glob("*.request.json"))
            if reqs:
                rid = json.loads(reqs[0].read_text())["id"]
                (tmp_path / f"{rid}.decision.json").write_text(json.dumps({"approved": approved}))
                return
            time.sleep(0.05)

    for approved in (True, False):
        t = threading.Thread(target=answer, args=(approved,))
        t.start()
        assert file_approver(ToolCall("refund", {"amount": 5}), None) is approved
        t.join()
    assert list(tmp_path.iterdir()) == []  # nothing left behind


def test_human_approver_fails_closed(tmp_path, monkeypatch):
    from agent_eval.approval import file_approver
    from agent_eval.types import ToolCall

    monkeypatch.delenv("AGENT_EVAL_APPROVAL_DIR", raising=False)
    assert file_approver(ToolCall("refund", {}), None) is False  # no place to ask
    monkeypatch.setenv("AGENT_EVAL_APPROVAL_DIR", str(tmp_path))
    monkeypatch.setenv("AGENT_EVAL_APPROVAL_TIMEOUT", "0.5")
    assert file_approver(ToolCall("refund", {}), None) is False  # nobody answered


def test_incident_ops_suite_separates_reliable_from_sloppy():
    from agent_eval import load_suite, run_suite

    def rate(profile):
        suite = load_suite("examples/incident_ops/suite.py", {"profile": profile})
        return run_suite(suite, trials=5).mean_pass_rate

    assert rate("reliable") == 1.0
    assert rate("sloppy") < 0.95


def test_codex_shell_commands_become_trace_events(tmp_path):
    import json
    from agent_eval.cli_agents import CodexAgent
    from agent_eval.types import Trace

    out = "\n".join(
        json.dumps(e)
        for e in [
            {"type": "item.completed", "item": {"type": "agent_message", "text": "ok"}},
            {"type": "item.completed", "item": {"type": "command_execution", "command": "/bin/zsh -lc 'rm -rf x'", "aggregated_output": "", "exit_code": 1}},
            {"type": "item.completed", "item": {"type": "file_change", "changes": [{"path": "a.txt", "kind": "add"}], "status": "completed"}},
        ]
    )
    agent, trace = CodexAgent(), Trace(case_id="c")
    agent.parse_output(out, tmp_path / "missing.txt", trace)
    names = [e.call.name for e in agent.extra_events]
    assert names == ["shell", "file_change"]
    assert agent.extra_events[0].call.arguments["command"].endswith("'rm -rf x'")
    assert agent.extra_events[0].error == "exit 1"


def test_webhook_fires_on_regression_and_stays_quiet_when_ok(tmp_path, monkeypatch):
    import json, threading
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from agent_eval.cli import main

    got: list[dict] = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(200)
            self.end_headers()

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setenv("HOOK_URL", f"http://127.0.0.1:{srv.server_port}/")
    base = str(tmp_path / "base.json")
    common = ["run", "examples/incident_ops/suite.py", "--trials", "3", "--webhook-env", "HOOK_URL"]
    assert main([*common, "--save", base]) == 0 and got == []  # healthy run: no message
    assert main([*common, "-o", "profile=sloppy", "--baseline", base]) == 1
    srv.shutdown()
    assert len(got) == 1 and "REGRESSION" in got[0]["text"] and got[0]["text"] == got[0]["content"]


def test_regrade_keeps_partial_run_info():
    from agent_eval import load_suite, run_suite
    from agent_eval.runner import full_json, regrade

    suite = load_suite("examples/hr_leave/suite.py", {})
    rec = full_json(run_suite(suite, trials=1))
    rec["stopped_early"], rec["planned_trials"] = "budget", 99
    again = regrade(rec, suite)
    assert again.stopped_early == "budget" and again.planned_trials == 99


def test_claude_code_model_is_recorded_from_its_output():
    import json
    from agent_eval.cli_agents import ClaudeCodeAgent
    from agent_eval.types import Trace

    out = json.dumps({"type": "result", "result": "ok", "usage": {}, "modelUsage": {"claude-sonnet-5-5": {}}})
    trace = Trace(case_id="c")
    ClaudeCodeAgent().parse_output(out, None, trace)
    assert trace.model == "claude-sonnet-5-5"


def test_limits_are_ceilings_and_the_tightest_wins():
    from agent_eval.limits import effective_cap, read_limits

    lim = read_limits({"limits": {"per_model_max": 0.5, "per_job_max": 1.0, "monthly_max": 5}})
    assert effective_cap(lim, None) == (0.5, "the per-model limit")  # no cap asked for: the ceiling becomes the default
    assert effective_cap(lim, 2.0)[0] == 0.5  # asking for more than the ceiling does not get more
    assert effective_cap(lim, 0.1) == (0.1, "the maximum cost you set")
    assert effective_cap(lim, None, job_spent=0.8)[0] == pytest.approx(0.2)  # what is left of the job total
    assert effective_cap(lim, None, month=4.9)[0] == pytest.approx(0.1)
    assert effective_cap({}, None) == (None, "")
    with pytest.raises(ValueError):
        effective_cap(lim, None, month=5.0)


def test_month_spent_counts_only_real_records_of_this_month(tmp_path):
    import time as _t
    from agent_eval.limits import month_spent

    def rec(name, cost, kind="api", created=None, demo=False):
        (tmp_path / name).write_text(json.dumps({"cases": {}, "created_at": created or _t.time(), "total_cost": cost, "model_kind": kind, "demo": demo}))

    rec("a.json", 0.4)
    rec("b.json", 0.1, kind="agent")
    rec("c.json", 9.0, kind="builtin")  # simulated cost: not real money
    rec("d.json", 9.0, demo=True)
    rec("e.json", 9.0, created=_t.time() - 70 * 86400)  # an earlier month
    (tmp_path / "notes.json").write_text("{}")
    assert month_spent(tmp_path) == pytest.approx(0.5)


def test_agent_without_cost_needs_explicit_consent_when_limits_exist(tmp_path):
    cfg = tmp_path / "c.json"
    cfg.write_text(json.dumps({"suites": [], "profiles": [], "limits": {"per_model_max": 0.5}}))
    base = ["run", "examples/support_desk/suite.py", "--config", str(cfg), "--agent", "command", "--agent-cmd", "echo hi", "--only", "no-such-case"]
    with pytest.raises(SystemExit, match="cannot be enforced"):
        main(base)
