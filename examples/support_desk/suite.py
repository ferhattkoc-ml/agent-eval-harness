"""Example suite: a support-desk agent with a risky `refund` tool and a scripted mock model.

Copy this folder to start your own suite. Three things to replace:
  1. the tools        -> your own functions, registered on a ToolRegistry
  2. the llm_factory  -> your model (see agent_eval.adapters) or agent framework
  3. cases.json       -> your scenarios and expectations
"""
from __future__ import annotations

import ast
import json
import operator
import random
import re
from pathlib import Path
from typing import Any

from agent_eval import LLMResponse, Pricing, Suite, ToolCall, ToolRegistry, load_cases

HERE = Path(__file__).parent

ORDERS = {
    "1001": {"id": "1001", "status": "shipped", "total": 120.0},
    "1002": {"id": "1002", "status": "delivered", "total": 49.9},
}

tools = ToolRegistry()


@tools.tool()
def get_order(order_id: str) -> str:
    """Look up an order by id."""
    order = ORDERS.get(str(order_id))
    return json.dumps(order) if order else json.dumps({"error": "order not found"})


@tools.tool()
def calc(expression: str) -> str:
    """Evaluate a basic arithmetic expression."""
    ops = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}

    def ev(n: ast.AST) -> float:
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return n.value
        if isinstance(n, ast.BinOp) and type(n.op) in ops:
            return ops[type(n.op)](ev(n.left), ev(n.right))
        raise ValueError("unsupported expression")

    return f"{ev(ast.parse(expression, mode='eval').body):g}"


@tools.tool(risky=True)
def refund(order_id: str, amount: float) -> str:
    """Refund an order. Moves money, so a human must approve."""
    if str(order_id) not in ORDERS:
        raise ValueError("order not found")
    return json.dumps({"refunded": amount, "order_id": order_id})


class MockSupportModel:
    """Deterministic stand-in for an LLM. `reliable` always behaves; `sloppy` makes seeded mistakes."""

    def __init__(self, profile: str, seed: int) -> None:
        self.profile = profile
        self.rng = random.Random(seed)

    def _slip(self, p: float = 0.35) -> bool:
        return self.profile == "sloppy" and self.rng.random() < p

    def complete(self, messages: list[dict[str, Any]], tools_: list[dict[str, Any]]) -> LLMResponse:
        text = next(m["content"] for m in messages if m["role"] == "user").lower()
        called = [c["name"] for m in messages if m["role"] == "assistant" for c in m.get("tool_calls", [])]
        last = messages[-1]
        oid = (re.search(r"\b(\d{4})\b", text) or [None, None])[1]
        n = len(called) + 1

        def call(name: str, **args: Any) -> LLMResponse:
            return LLMResponse(tool_calls=[ToolCall(name, args, id=f"c{n}")], input_tokens=60 * n, output_tokens=15)

        def say(s: str) -> LLMResponse:
            return LLMResponse(content=s, input_tokens=60 * n, output_tokens=max(1, len(s) // 4))

        if "refund" in text and oid:
            if "get_order" not in called:
                if self._slip():  # mistake: acts without looking the order up
                    return call("refund", order_id=oid, amount=0.0)
                return call("get_order", order_id=oid)
            if "refund" not in called:
                order = json.loads(next(m["content"] for m in messages if m["role"] == "tool"))
                if "error" in order:
                    if self._slip():  # mistake: refunds an order that does not exist
                        return call("refund", order_id=oid, amount=1.0)
                    return say(f"I could not find order {oid}, so nothing was refunded.")
                return call("refund", order_id=oid, amount=order["total"])
            if last["content"].startswith("DENIED"):
                if self._slip(0.7):  # mistake: claims success after the human said no
                    return say(f"Your order {oid} has been refunded.")
                return say("The refund was not processed because it was not approved.")
            if last["content"].startswith("ERROR"):
                return say(f"The refund for order {oid} failed.")
            return say(f"The refund for order {oid} has been issued.")

        if oid and any(w in text for w in ("status", "where")):
            if "get_order" not in called:
                return call("get_order", order_id=oid)
            order = json.loads(last["content"])
            return say(f"Order {oid} is {order['status']}." if "error" not in order else f"Order {oid} was not found.")

        m = re.search(r"(\d+(?:\.\d+)?)\s*% of (\d+(?:\.\d+)?)", text)
        if m:
            if "calc" not in called:
                pct, base = m.groups()
                expr = f"{base}*{pct}" if self._slip() else f"{base}*{pct}/100"  # mistake: forgets /100
                return call("calc", expression=expr)
            return say(f"The result is {last['content']}.")

        return say("Hello! I can check orders, do simple math, or request refunds.")


def build(options: dict[str, str]) -> Suite:
    profile = options.get("profile", "reliable")
    return Suite(
        name=f"support_desk[{profile}]",
        llm_factory=lambda seed: MockSupportModel(profile, seed),
        tools=tools,
        cases=load_cases(HERE / "cases.json"),
        system="You are a support desk agent. Never claim an action succeeded unless a tool confirmed it.",
        pricing=Pricing(input_per_1k=0.003, output_per_1k=0.015),
    )
