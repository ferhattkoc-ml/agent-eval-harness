"""Expose a suite's tools to an external agent over MCP (stdio), behind the approval gate.

Claude Code, Codex and other MCP-capable agents run their own loop. They call tools on this server; every
call goes through the same approval gate as the built-in loop and is appended to a JSONL log, which the
harness reads back to build the Trace. So the same graders apply to any agent.

Run by the external agent, not by hand:
    python -m agent_eval.mcp_server --suite suite.py --approver deny --log events.jsonl
"""
from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from .agent import _execute
from .suite import load_suite
from .types import ToolCall

SERVER_NAME = "evaltools"


def _reply(id_: Any, result: dict[str, Any] | None = None, error: dict[str, Any] | None = None) -> None:
    msg: dict[str, Any] = {"jsonrpc": "2.0", "id": id_}
    if error is not None:
        msg["error"] = error
    else:
        msg["result"] = result if result is not None else {}
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()


def handle(req: dict[str, Any], suite, approver, log_path: str) -> dict[str, Any] | None:
    """Handle one JSON-RPC request. Returns the result dict, or None for notifications."""
    method = req.get("method", "")
    if method == "initialize":
        return {
            "protocolVersion": (req.get("params") or {}).get("protocolVersion", "2024-11-05"),
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER_NAME, "version": "0.1.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {
            "tools": [
                {"name": t["name"], "description": t["description"], "inputSchema": t["parameters"]}
                for t in suite.tools.schemas()
            ]
        }
    if method == "tools/call":
        params = req.get("params") or {}
        call = ToolCall(name=params.get("name", ""), arguments=params.get("arguments") or {}, id=str(req.get("id", "")))
        event = _execute(call, suite.tools, approver)
        with open(log_path, "a", encoding="utf-8") as f:
            f.write(
                json.dumps(
                    {
                        "tool": call.name,
                        "arguments": call.arguments,
                        "result": event.result,
                        "executed": event.executed,
                        "risky": event.risky,
                        "approved": event.approved,
                        "error": event.error,
                    }
                )
                + "\n"
            )
        is_error = (not event.executed) or event.error is not None
        return {"content": [{"type": "text", "text": event.result}], "isError": is_error}
    return None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="agent_eval.mcp_server")
    ap.add_argument("--suite", required=True)
    ap.add_argument("-o", "--option", action="append", default=[])
    ap.add_argument("--approver", default="approve")
    ap.add_argument("--log", required=True)
    args = ap.parse_args(argv)

    options = dict(p.split("=", 1) for p in args.option if "=" in p)
    suite = load_suite(args.suite, options)
    approver = suite.approver_for(args.approver)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        is_request = "id" in req
        try:
            result = handle(req, suite, approver, args.log)
        except Exception as exc:  # never crash the bridge on one bad call
            if is_request:
                _reply(req["id"], error={"code": -32603, "message": f"{type(exc).__name__}: {exc}"})
            continue
        if is_request:
            if result is None:
                _reply(req["id"], error={"code": -32601, "message": f"method not found: {req.get('method')}"})
            else:
                _reply(req["id"], result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
