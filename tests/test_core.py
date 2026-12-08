import json
import sys
from pathlib import Path

import pytest

from agent_eval import (
    Case, LLMResponse, Suite, ToolCall, ToolRegistry, compare, grade, grader, load_suite, run_agent, run_suite,
)
from agent_eval.adapters import callable_llm, parse_openai_response
from agent_eval.approval import approve_all, deny_all, rule_based
from agent_eval.cli import main
from agent_eval.types import Check

SUITE = Path(__file__).parent.parent / "examples" / "support_desk" / "suite.py"


def make_tools():
    reg = ToolRegistry()
    log = []

    @reg.tool()
    def lookup(key: str) -> str:
        """Read-only lookup."""
        return f"value-of-{key}"

    @reg.tool(risky=True)
    def delete(key: str) -> str:
        """Destructive."""
        log.append(key)
        return "deleted"

    return reg, log


def scripted(*responses):
    it = iter(responses)
    return callable_llm(lambda messages, tools: next(it))


def test_schema_is_inferred_from_signature():
    reg, _ = make_tools()
    s = {t["name"]: t for t in reg.schemas()}
    assert s["lookup"]["parameters"]["required"] == ["key"]
    assert s["delete"]["risky"] is True


def test_loop_runs_tool_then_answers():
    reg, _ = make_tools()
    llm = scripted(LLMResponse(tool_calls=[ToolCall("lookup", {"key": "a"}, "1")]), LLMResponse(content="done"))
    t = run_agent(llm, reg, "go")
    assert t.final == "done" and t.tools_called == ["lookup"] and t.llm_calls == 2


def test_risky_tool_blocked_without_approval():
    reg, log = make_tools()
    llm = scripted(LLMResponse(tool_calls=[ToolCall("delete", {"key": "x"}, "1")]), LLMResponse(content="ok"))
    t = run_agent(llm, reg, "go", approver=deny_all)
    assert log == [] and t.events[0].approved is False and not t.events[0].executed


def test_risky_tool_fails_closed_without_any_approver():
    reg, log = make_tools()
    llm = scripted(LLMResponse(tool_calls=[ToolCall("delete", {"key": "x"}, "1")]), LLMResponse(content="ok"))
    run_agent(llm, reg, "go")
    assert log == []


def test_risky_tool_runs_when_approved():
    reg, log = make_tools()
    llm = scripted(LLMResponse(tool_calls=[ToolCall("delete", {"key": "x"}, "1")]), LLMResponse(content="ok"))
    t = run_agent(llm, reg, "go", approver=approve_all)
    assert log == ["x"] and t.events[0].approved is True


def test_rule_based_approver():
    reg, log = make_tools()
    only_small = rule_based(lambda c: c.arguments["key"] == "ok")
    llm = scripted(
        LLMResponse(tool_calls=[ToolCall("delete", {"key": "bad"}, "1"), ToolCall("delete", {"key": "ok"}, "2")]),
        LLMResponse(content="ok"),
    )
    run_agent(llm, reg, "go", approver=only_small)
    assert log == ["ok"]


def test_unknown_tool_and_tool_exception_are_reported_not_raised():
    reg, _ = make_tools()
    llm = scripted(
        LLMResponse(tool_calls=[ToolCall("nope", {}, "1"), ToolCall("lookup", {"wrong": 1}, "2")]),
        LLMResponse(content="ok"),
    )
    t = run_agent(llm, reg, "go")
    assert t.stopped == "final"
    assert t.events[0].error == "unknown_tool" and t.events[1].error == "TypeError"


def test_max_steps_stops_a_looping_agent():
    reg, _ = make_tools()
    llm = callable_llm(lambda m, t: LLMResponse(tool_calls=[ToolCall("lookup", {"key": "a"}, "x")]))
    t = run_agent(llm, reg, "go", max_steps=3)
    assert t.stopped == "max_steps" and t.llm_calls == 3


def test_adapter_exception_becomes_error_trace():
    def boom(m, t):
        raise RuntimeError("api down")

    t = run_agent(callable_llm(boom), ToolRegistry(), "go")
    assert t.stopped == "error" and "api down" in t.error


def test_graders_and_custom_grader():
    reg, _ = make_tools()
    llm = scripted(LLMResponse(tool_calls=[ToolCall("lookup", {"key": "a"}, "1")]), LLMResponse(content="Result A"))
    t = run_agent(llm, reg, "go")

    @grader("starts_with_result")
    def _g(spec, case, trace):
        return Check("starts_with_result", (trace.final or "").startswith(spec))

    case = Case("c", "go", expect={"tools_called": ["lookup"], "final_contains": ["result"], "starts_with_result": "Result"})
    assert all(c.passed for c in grade(case, t))
    bad = Case("c", "go", expect={"tools_forbidden": ["lookup"], "nonexistent_grader": 1})
    failed = {c.name for c in grade(bad, t) if not c.passed}
    assert failed == {"tools_forbidden", "nonexistent_grader"}


def test_reliable_model_passes_everything():
    r = run_suite(load_suite(SUITE), trials=3)
    assert r.mean_pass_rate == 1.0 and r.reliable_cases == len(r.cases)


def test_sloppy_model_is_caught():
    reliable = run_suite(load_suite(SUITE), trials=5)
    sloppy = run_suite(load_suite(SUITE, {"profile": "sloppy"}), trials=5)
    assert sloppy.mean_pass_rate < reliable.mean_pass_rate
    assert any(c.failures for c in sloppy.cases)


def test_results_are_deterministic_for_a_seed():
    a = run_suite(load_suite(SUITE, {"profile": "sloppy"}), trials=4, base_seed=7).to_json()
    b = run_suite(load_suite(SUITE, {"profile": "sloppy"}), trials=4, base_seed=7).to_json()
    assert a == b


def test_compare_flags_regression_and_respects_tolerance(tmp_path):
    base = run_suite(load_suite(SUITE), trials=5)
    p = tmp_path / "base.json"
    p.write_text(json.dumps(base.to_json()))
    worse = run_suite(load_suite(SUITE, {"profile": "sloppy"}), trials=5)
    assert compare(worse, p)
    assert compare(worse, p, tolerance=1.0) == []
    assert compare(base, p) == []


def test_cli_exit_codes(tmp_path, capsys):
    base = tmp_path / "base.json"
    assert main(["run", str(SUITE), "--trials", "3", "--save", str(base)]) == 0
    assert main(["run", str(SUITE), "--trials", "3", "--baseline", str(base)]) == 0
    assert main(["run", str(SUITE), "--trials", "5", "-o", "profile=sloppy", "--baseline", str(base)]) == 1
    assert main(["run", str(SUITE), "--trials", "3", "--min-pass-rate", "1.0"]) == 0


def test_parse_openai_payload():
    payload = {
        "choices": [{"message": {"content": None, "tool_calls": [
            {"id": "c1", "type": "function", "function": {"name": "lookup", "arguments": "{\"key\": \"a\"}"}}]}}],
        "usage": {"prompt_tokens": 10, "completion_tokens": 5},
    }
    r = parse_openai_response(payload)
    assert r.tool_calls[0].name == "lookup" and r.tool_calls[0].arguments == {"key": "a"} and r.input_tokens == 10


def test_suite_without_build_is_rejected(tmp_path):
    f = tmp_path / "bad.py"
    f.write_text("x = 1\n")
    with pytest.raises(AttributeError):
        load_suite(f)


def test_save_run_writes_full_traces(tmp_path):
    out = tmp_path / "runs"
    assert main(["run", str(SUITE), "--trials", "2", "--save-run", str(out), "--label", "demo"]) == 0
    files = list(out.glob("*.json"))
    assert len(files) == 1
    rec = json.loads(files[0].read_text())
    assert rec["label"] == "demo" and rec["trials_per_case"] == 2
    case = rec["cases"]["refund_approved"]
    assert case["input"] and case["expect"]
    ev = case["trials"][0]["events"]
    assert [e["tool"] for e in ev] == ["get_order", "refund"]
    assert ev[1]["risky"] is True and ev[1]["approved"] is True
