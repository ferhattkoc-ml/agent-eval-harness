"""Core data types. Everything else in the package is built on these."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Protocol


@dataclass
class ToolCall:
    name: str
    arguments: dict[str, Any] = field(default_factory=dict)
    id: str = ""


@dataclass
class LLMResponse:
    """What an LLM adapter returns for one turn.

    Either `content` (final answer) or `tool_calls` (the model wants tools run).
    """

    content: str | None = None
    tool_calls: list[ToolCall] = field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0


class LLM(Protocol):
    """Implement this to plug in any model or agent framework."""

    def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        ...


# An approver decides whether a risky tool call may run.
Approver = Callable[["ToolCall", "Any"], bool]


@dataclass
class ToolEvent:
    call: ToolCall
    result: str
    executed: bool
    risky: bool = False
    approved: bool | None = None  # None = tool was not risky, no approval asked
    error: str | None = None


@dataclass
class Trace:
    """Full record of one agent run. Graders only ever look at this."""

    case_id: str
    final: str | None = None
    events: list[ToolEvent] = field(default_factory=list)
    llm_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cost: float = 0.0
    latency_s: float = 0.0
    stopped: str = "final"  # final | max_steps | error
    error: str | None = None
    turn_finals: list[str] = field(default_factory=list)  # one final answer per user turn
    model: str = ""  # the model an external agent reports it used (an agent picks its own default when none is configured)

    @property
    def tools_called(self) -> list[str]:
        return [e.call.name for e in self.events]

    @property
    def tools_executed(self) -> list[str]:
        return [e.call.name for e in self.events if e.executed]


@dataclass
class Check:
    name: str
    passed: bool
    detail: str = ""


@dataclass
class Case:
    id: str
    input: "str | list[str]"  # one message, or several user turns
    expect: dict[str, Any] = field(default_factory=dict)
    approver: str = "approve"
    tags: list[str] = field(default_factory=list)


@dataclass
class Pricing:
    input_per_1k: float = 0.0
    output_per_1k: float = 0.0

    def cost(self, input_tokens: int, output_tokens: int) -> float:
        return input_tokens / 1000 * self.input_per_1k + output_tokens / 1000 * self.output_per_1k
