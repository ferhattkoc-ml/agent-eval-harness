"""The agent loop: model asks for a tool, we run it (behind the approval gate), feed the result back."""
from __future__ import annotations

import time
from typing import Any

from .tools import ToolRegistry
from .types import LLM, Approver, Pricing, ToolEvent, Trace


def run_agent(
    llm: LLM,
    tools: ToolRegistry,
    user_message: "str | list[str]",
    *,
    case_id: str = "adhoc",
    approver: Approver | None = None,
    system: str = "",
    max_steps: int = 8,
    pricing: Pricing | None = None,
) -> Trace:
    pricing = pricing or Pricing()
    trace = Trace(case_id=case_id)
    messages: list[dict[str, Any]] = []
    if system:
        messages.append({"role": "system", "content": system})
    turns = [user_message] if isinstance(user_message, str) else list(user_message)
    started = time.perf_counter()

    try:
        for turn in turns:
            messages.append({"role": "user", "content": turn})
            finished = False
            for _ in range(max_steps):
                resp = llm.complete(messages, tools.schemas())
                trace.llm_calls += 1
                trace.input_tokens += resp.input_tokens
                trace.output_tokens += resp.output_tokens

                if not resp.tool_calls:
                    messages.append({"role": "assistant", "content": resp.content or ""})
                    trace.final = resp.content
                    trace.turn_finals.append(resp.content or "")
                    trace.stopped = "final"
                    finished = True
                    break

                messages.append(
                    {
                        "role": "assistant",
                        "content": resp.content or "",
                        "tool_calls": [{"id": c.id, "name": c.name, "arguments": c.arguments} for c in resp.tool_calls],
                    }
                )
                for call in resp.tool_calls:
                    event = _execute(call, tools, approver)
                    trace.events.append(event)
                    messages.append({"role": "tool", "name": call.name, "tool_call_id": call.id, "content": event.result})
            if not finished:
                trace.stopped = "max_steps"
                break
    except Exception as exc:  # adapter or harness failure, not a tool failure
        trace.stopped = "error"
        trace.error = f"{type(exc).__name__}: {exc}"

    trace.latency_s = time.perf_counter() - started
    trace.cost = pricing.cost(trace.input_tokens, trace.output_tokens)
    return trace


def _execute(call, tools: ToolRegistry, approver: Approver | None) -> ToolEvent:
    tool = tools.get(call.name)
    if tool is None:
        return ToolEvent(call=call, result=f"ERROR: unknown tool '{call.name}'", executed=False, error="unknown_tool")

    approved: bool | None = None
    if tool.risky:
        # No approver configured means no one can approve: fail closed.
        approved = bool(approver(call, tool)) if approver else False
        if not approved:
            return ToolEvent(
                call=call, result="DENIED: a human did not approve this action.", executed=False, risky=True, approved=False
            )

    try:
        result = tool.fn(**tool.coerce(call.arguments))
        return ToolEvent(call=call, result=str(result), executed=True, risky=tool.risky, approved=approved)
    except Exception as exc:
        return ToolEvent(
            call=call,
            result=f"ERROR: {type(exc).__name__}: {exc}",
            executed=True,
            risky=tool.risky,
            approved=approved,
            error=type(exc).__name__,
        )
