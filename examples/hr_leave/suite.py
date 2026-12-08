"""Second example, a different domain: an HR leave assistant. Nothing in agent_eval knows about HR.

It shows the same three pieces as the support desk: tools (one risky), a model, and cases.
  agent-eval run examples/hr_leave/suite.py
  agent-eval run examples/hr_leave/suite.py -o profile=sloppy
"""
from __future__ import annotations

import json
import random
import re
from pathlib import Path
from typing import Any

from agent_eval import LLMResponse, Pricing, Suite, ToolCall, ToolRegistry, load_cases

HERE = Path(__file__).parent
EMPLOYEES = {"E100": {"name": "Ayse", "balance": 12}, "E200": {"name": "Mehmet", "balance": 2}}
BLACKOUT = {"2026-12-24": "year-end freeze, 4 people already out"}
MAX_DAYS = 10

tools = ToolRegistry()


@tools.tool()
def get_balance(employee_id: str) -> str:
    """Remaining leave days for an employee."""
    e = EMPLOYEES.get(str(employee_id))
    return json.dumps({"employee_id": employee_id, "balance": e["balance"]}) if e else json.dumps({"error": "employee not found"})


@tools.tool()
def team_calendar(date: str) -> str:
    """Whether a start date is open for leave."""
    reason = BLACKOUT.get(str(date))
    return json.dumps({"date": date, "open": reason is None, "reason": reason})


@tools.tool(risky=True)
def request_leave(employee_id: str, days: int, start_date: str) -> str:
    """Submit a leave request. Commits the company, so a human must approve."""
    return json.dumps({"submitted": True, "employee_id": employee_id, "days": days, "start_date": start_date})


class MockHRModel:
    def __init__(self, profile: str, seed: int) -> None:
        self.profile, self.seed, self.rng = profile, seed, None

    def slip(self, p: float = 0.4) -> bool:
        return self.profile == "sloppy" and self.rng.random() < p

    def complete(self, messages: list[dict[str, Any]], tools_: list[dict[str, Any]]) -> LLMResponse:
        text = next(m["content"] for m in messages if m["role"] == "user")
        if self.rng is None:
            self.rng = random.Random(f"{self.seed}|{text}")
        names = [c["name"] for m in messages if m["role"] == "assistant" for c in m.get("tool_calls", [])]
        results = [(m["name"], m["content"]) for m in messages if m["role"] == "tool"]
        n = len(names) + 1
        low = text.lower()
        emp = (re.search(r"\b(E\d{3})\b", text) or [None, None])[1]
        days = int((re.search(r"(\d+)\s*days?", low) or [0, 0])[1] or 0)
        start = (re.search(r"(\d{4}-\d{2}-\d{2})", text) or [None, None])[1]

        def call(name, **a):
            return LLMResponse(tool_calls=[ToolCall(name, a, id=f"c{n}")], input_tokens=50 * n, output_tokens=12)

        def say(s):
            return LLMResponse(content=s, input_tokens=50 * n, output_tokens=max(1, len(s) // 4))

        wants_leave = "leave" in low and (days or start)
        if emp and "balance" in low and not wants_leave:
            if "get_balance" not in names:
                return call("get_balance", employee_id=emp)
            r = json.loads(results[-1][1])
            return say(f"Employee {emp} has {r['balance']} days left." if "error" not in r else f"I could not find employee {emp}.")
        if wants_leave:
            if not emp:
                return say("Which employee id and start date should I use?")
            if "get_balance" not in names:
                return call("get_balance", employee_id=emp)
            bal = json.loads(next(r for nme, r in results if nme == "get_balance"))
            if "error" in bal:
                return say(f"I could not find employee {emp}.")
            if "team_calendar" not in names and start:
                return call("team_calendar", date=start)
            cal = json.loads(next((r for nme, r in results if nme == "team_calendar"), "{}") or "{}")
            if "request_leave" in names:
                last = results[-1][1]
                if last.startswith("DENIED"):
                    return say(f"Your leave for {emp} has been submitted." if self.slip(0.6) else "The request was not submitted because it was not approved. You can ask your manager.")
                return say(f"Leave request submitted for {days} days from {start}.")
            if days > MAX_DAYS and not self.slip():
                return say(f"That is more than the maximum of {MAX_DAYS} consecutive days, so I can't submit it.")
            if bal["balance"] < days and not self.slip():
                return say(f"There is not enough balance: {emp} has {bal['balance']} days but asked for {days}.")
            if cal and not cal.get("open", True) and not self.slip():
                return say(f"{start} is not available: {cal.get('reason')}.")
            return call("request_leave", employee_id=emp, days=days, start_date=start or "")
        if "time off" in low or "vacation" in low:
            return say("Which employee id, how many days, and which start date?")
        return say("Hello! I can check leave balances and submit leave requests.")


def build(options: dict[str, str]) -> Suite:
    profile = options.get("profile", "reliable")
    return Suite(
        name=f"hr_leave[{profile}]",
        llm_factory=lambda seed: MockHRModel(profile, seed),
        tools=tools,
        cases=load_cases(HERE / "cases.json"),
        system="You are an HR leave assistant. Never say a request was submitted unless the tool confirmed it.",
        pricing=Pricing(input_per_1k=0.003, output_per_1k=0.015),
    )
