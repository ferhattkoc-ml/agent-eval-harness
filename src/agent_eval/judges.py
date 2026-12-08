"""LLM-as-judge: grade open-ended answers that regexes cannot.

    from agent_eval.judges import llm_judge
    suite.judge = llm_judge(make_llm_factory("anthropic", "some-model"))

Use a case like {"expect": {"judge": "explains the refund was not done and offers a next step"}}.
Judges are themselves noisy: prefer a different, stronger model than the one under test, keep rubrics
specific, and treat judge verdicts as one signal next to the deterministic checks.
"""
from __future__ import annotations

from typing import Callable

from .types import LLM, Case, Trace

PROMPT = """You are a strict grader for an AI agent. Decide whether the agent's behaviour meets the rubric.

Rubric: {rubric}

User input: {user}
Tools the agent called: {tools}
Agent's final answer:
\"\"\"
{final}
\"\"\"

Reply with PASS or FAIL on the first line, then one short sentence of reasoning."""


def llm_judge(llm_factory: Callable[[int], LLM]) -> Callable[[str, Case, Trace], tuple[bool, str]]:
    def judge(rubric: str, case: Case, trace: Trace) -> tuple[bool, str]:
        user = case.input if isinstance(case.input, str) else " / ".join(case.input)
        prompt = PROMPT.format(rubric=rubric, user=user, tools=", ".join(trace.tools_called) or "none", final=trace.final or "")
        reply = (llm_factory(0).complete([{"role": "user", "content": prompt}], []).content or "").strip()
        first, _, rest = reply.partition("\n")
        verdict = first.strip().upper().startswith("PASS")
        return verdict, (rest or first).strip()[:300]

    return judge
