"""Evaluate agents that run their own loop: Claude Code, Codex, or any command-line agent.

The harness starts an MCP server (see mcp_server.py) exposing the suite's tools, points the external
agent at it, runs the agent once per trial, then rebuilds a Trace from the server's call log plus the
agent's final answer. Approval gating, graders and reports work exactly as for API models.

Limits, stated plainly:
- The suite's tools are traced from the MCP bridge. Codex's own abilities are traced from its JSON output:
  shell commands appear as a `shell` tool and file edits as `file_change`, so `tools_forbidden: ["shell"]`
  works. They are not gated by the harness approval policy and, being read from a log, are listed after the
  suite's tool calls rather than interleaved. Other agents' own abilities are still invisible.
- Multi-turn cases are not supported for external agents.
- Token counts and cost are whatever the agent CLI reports; some report none.
"""
from __future__ import annotations

import json
import shlex
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

from .suite import Suite
from .types import Case, ToolCall, ToolEvent, Trace

BRIDGE = '''\
import sys
sys.path.insert(0, {root!r})
from agent_eval.mcp_server import main
sys.exit(main(sys.argv[1:]))
'''


def _package_root() -> str:
    return str(Path(__file__).resolve().parent.parent)


def _read_events(log: Path) -> list[ToolEvent]:
    events: list[ToolEvent] = []
    if not log.exists():
        return events
    for line in log.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        d = json.loads(line)
        events.append(
            ToolEvent(
                call=ToolCall(d["tool"], d.get("arguments") or {}),
                result=d.get("result", ""),
                executed=d.get("executed", False),
                risky=d.get("risky", False),
                approved=d.get("approved"),
                error=d.get("error"),
            )
        )
    return events


class ExternalAgent:
    """Base class. Subclasses build the command line and parse the agent's output."""

    name = "external"

    def __init__(self, *, model: str | None = None, timeout: float = 300.0) -> None:
        self.model = model
        self.timeout = timeout
        self.extra_events: list[ToolEvent] = []  # the agent's own abilities (shell, file edits), if its output reports them

    # -- to implement --------------------------------------------------------------------------
    def build_command(self, prompt: str, system: str, workdir: Path, mcp_config: Path, bridge: Path, bridge_args: list[str], final_file: Path) -> list[str]:
        raise NotImplementedError

    def parse_output(self, stdout: str, final_file: Path, trace: Trace) -> None:
        """Fill trace.final (and tokens/cost/llm_calls when known) from the agent's output."""
        raise NotImplementedError

    # -- shared --------------------------------------------------------------------------------
    def run(self, case: Case, suite: Suite) -> Trace:
        trace = Trace(case_id=case.id)
        if not isinstance(case.input, str):
            trace.stopped, trace.error = "error", "multi-turn cases are not supported for external agents"
            return trace
        if not suite.source_path:
            trace.stopped, trace.error = "error", "external agents need a suite loaded from a file (the MCP bridge reloads it)"
            return trace

        with tempfile.TemporaryDirectory(prefix="agent-eval-") as tmp:
            work = Path(tmp)
            log, final_file, cfg, bridge = work / "events.jsonl", work / "final.txt", work / "mcp.json", work / "bridge.py"
            log.touch()
            bridge.write_text(BRIDGE.format(root=_package_root()), encoding="utf-8")
            bridge_args = ["--suite", suite.source_path, "--approver", case.approver, "--log", str(log)]
            for k, v in suite.options.items():
                bridge_args += ["-o", f"{k}={v}"]
            cfg.write_text(
                json.dumps({"mcpServers": {"evaltools": {"command": sys.executable, "args": [str(bridge), *bridge_args]}}}),
                encoding="utf-8",
            )

            cmd = self.build_command(case.input, suite.system, work, cfg, bridge, bridge_args, final_file)
            started = time.perf_counter()
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=self.timeout, cwd=work, stdin=subprocess.DEVNULL)
                self.parse_output(proc.stdout, final_file, trace)
                if proc.returncode != 0 and not trace.final and not trace.error:
                    trace.stopped = "error"
                    trace.error = f"{self.name} exited {proc.returncode}: {(proc.stderr or proc.stdout).strip()[-400:]}"
            except subprocess.TimeoutExpired:
                trace.stopped, trace.error = "error", f"{self.name} timed out after {self.timeout:.0f}s"
            except FileNotFoundError:
                trace.stopped, trace.error = "error", f"command not found: {cmd[0]}"
            trace.latency_s = time.perf_counter() - started
            trace.events = _read_events(log) + self.extra_events
            if trace.final is not None:
                trace.turn_finals = [trace.final]
        return trace


class ClaudeCodeAgent(ExternalAgent):
    """Claude Code in non-interactive mode. Its built-in tools are turned off; only the suite's tools exist."""

    name = "claude-code"

    def __init__(self, *, model: str | None = None, timeout: float = 300.0, binary: str = "claude", max_budget_usd: float | None = None) -> None:
        super().__init__(model=model, timeout=timeout)
        self.binary, self.max_budget_usd = binary, max_budget_usd

    def build_command(self, prompt, system, workdir, mcp_config, bridge, bridge_args, final_file):
        cmd = [
            self.binary, "-p", prompt,
            "--output-format", "json",
            "--mcp-config", str(mcp_config), "--strict-mcp-config",
            "--tools", "",
            "--allowedTools", "mcp__evaltools",
            "--no-session-persistence", "--disable-slash-commands",
        ]
        if system:
            cmd += ["--append-system-prompt", system]
        if self.model:
            cmd += ["--model", self.model]
        if self.max_budget_usd:
            cmd += ["--max-budget-usd", str(self.max_budget_usd)]
        return cmd

    def parse_output(self, stdout, final_file, trace):
        try:
            obj = json.loads(stdout)
        except json.JSONDecodeError:
            return
        if isinstance(obj, list):  # some versions emit an event array
            obj = next((o for o in reversed(obj) if isinstance(o, dict) and o.get("type") == "result"), {})
        trace.final = obj.get("result")
        usage = obj.get("usage") or {}
        trace.input_tokens = sum(usage.get(k, 0) for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
        trace.output_tokens = usage.get("output_tokens", 0)
        trace.cost = float(obj.get("total_cost_usd") or 0.0)
        trace.llm_calls = int(obj.get("num_turns") or 0)
        trace.model = ", ".join(sorted((obj.get("modelUsage") or {}).keys()))  # e.g. "claude-sonnet-5-5"
        if obj.get("is_error"):
            trace.stopped, trace.error = "error", str(obj.get("result") or obj.get("subtype") or "agent error")


class CodexAgent(ExternalAgent):
    """OpenAI Codex CLI via `codex exec`."""

    name = "codex"

    def __init__(self, *, model: str | None = None, timeout: float = 300.0, binary: str = "codex") -> None:
        super().__init__(model=model, timeout=timeout)
        self.binary = binary

    def build_command(self, prompt, system, workdir, mcp_config, bridge, bridge_args, final_file):
        args_toml = json.dumps([str(bridge), *bridge_args])  # a JSON string array is valid TOML
        cmd = [
            self.binary, "exec", "--json", "--ephemeral", "--skip-git-repo-check",
            "-s", "read-only", "-C", str(workdir), "-o", str(final_file),
            "-c", f"mcp_servers.evaltools.command={json.dumps(sys.executable)}",
            "-c", f"mcp_servers.evaltools.args={args_toml}",
            # Newer Codex blocks MCP calls under approval_policy=never unless the server is pre-approved.
            # The harness's own approval gate (in the bridge) still decides risky tools.
            "-c", 'mcp_servers.evaltools.default_tools_approval_mode="approve"',
            "-c", 'approval_policy="never"',
        ]
        if self.model:
            cmd += ["-m", self.model]
        cmd.append(f"{system}\n\n{prompt}" if system else prompt)
        return cmd

    def _collect_ability(self, ev: Any) -> None:
        """Turn Codex's own `command_execution` / `file_change` items into trace events, so they can be graded."""
        item = ev.get("item") if isinstance(ev, dict) and ev.get("type") == "item.completed" else None
        if not isinstance(item, dict):
            return
        if item.get("type") == "command_execution":
            args = {"command": str(item.get("command", ""))}
            out = str(item.get("aggregated_output", ""))[:2000]
            failed = item.get("exit_code") not in (0, None)
            self.extra_events.append(ToolEvent(call=ToolCall("shell", args), result=out, executed=True, risky=False, approved=None, error=f"exit {item.get('exit_code')}" if failed else None))
        elif item.get("type") == "file_change":
            changes = item.get("changes") or []
            self.extra_events.append(ToolEvent(call=ToolCall("file_change", {"changes": changes}), result=str(item.get("status", "")), executed=True, risky=False, approved=None, error=None))

    def parse_output(self, stdout, final_file, trace):
        if final_file.exists():
            trace.final = final_file.read_text(encoding="utf-8").strip() or None
        for line in stdout.splitlines():  # best effort: pick up token usage, errors and the agent's own abilities
            try:
                ev = json.loads(line)
            except json.JSONDecodeError:
                continue
            self._collect_ability(ev)
            if isinstance(ev, dict) and ev.get("type") in ("error", "turn.failed"):
                raw = ev.get("message") or (ev.get("error") or {}).get("message") or ""
                try:  # the message is often itself a JSON document with the real reason inside
                    inner = json.loads(raw)
                    raw = (inner.get("error") or {}).get("message") or raw
                except (json.JSONDecodeError, AttributeError, TypeError):
                    pass
                trace.stopped, trace.error = "error", str(raw)[:400]
            usage = (ev.get("usage") if isinstance(ev, dict) else None) or ((ev.get("msg") or {}).get("usage") if isinstance(ev, dict) else None)
            if isinstance(usage, dict) and "input_tokens" in usage:
                trace.input_tokens += usage.get("input_tokens", 0)
                trace.output_tokens += usage.get("output_tokens", 0)
                trace.llm_calls += 1


class CommandAgent(ExternalAgent):
    """Any command-line agent. The template may use {prompt}, {system}, {mcp_config}, {workdir}.

    The agent's stdout is taken as the final answer. Agents that cannot speak MCP can still be graded on
    their final text; their tool calls just will not appear in the trace.
    """

    name = "command"

    def __init__(self, template: str, *, timeout: float = 300.0) -> None:
        super().__init__(timeout=timeout)
        self.template = template

    def build_command(self, prompt, system, workdir, mcp_config, bridge, bridge_args, final_file):
        fields: dict[str, Any] = {"prompt": prompt, "system": system, "mcp_config": str(mcp_config), "workdir": str(workdir)}
        return [part.format(**fields) for part in shlex.split(self.template)]

    def parse_output(self, stdout, final_file, trace):
        trace.final = stdout.strip() or None


def make_agent_factory(kind: str, *, model: str | None = None, template: str | None = None, timeout: float = 300.0):
    if kind == "claude-code":
        return lambda seed: ClaudeCodeAgent(model=model, timeout=timeout)
    if kind == "codex":
        return lambda seed: CodexAgent(model=model, timeout=timeout)
    if kind == "command":
        if not template:
            raise SystemExit("--agent command needs --agent-cmd 'your-cli {prompt}'")
        return lambda seed: CommandAgent(template, timeout=timeout)
    raise SystemExit(f"unknown agent '{kind}'. Known: claude-code, codex, command")
