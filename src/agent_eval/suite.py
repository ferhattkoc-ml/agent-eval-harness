"""A Suite bundles everything needed to evaluate one agent: model, tools, cases, approval policy."""
from __future__ import annotations

import importlib.util
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from .approval import BUILTIN_APPROVERS
from .tools import ToolRegistry
from .types import LLM, Approver, Case, Pricing


@dataclass
class Suite:
    name: str
    llm_factory: Callable[[int], LLM]  # receives a per-trial seed, returns a fresh model/agent
    tools: ToolRegistry
    cases: list[Case]
    system: str = ""
    max_steps: int = 8
    pricing: Pricing = field(default_factory=Pricing)
    approvers: dict[str, Approver] = field(default_factory=dict)  # extra named approvers for cases
    judge: Callable[..., tuple[bool, str]] | None = None  # (rubric, case, trace) -> (passed, reason); powers the `judge` grader
    # Set to hand the whole loop to an external agent (Claude Code, Codex, ...) instead of using llm_factory.
    # Called with a seed, returns an object with run(case, suite) -> Trace.
    agent_factory: Callable[[int], Any] | None = None
    source_path: str | None = None  # where this suite was loaded from (the MCP bridge reloads it)
    options: dict[str, Any] = field(default_factory=dict)

    def approver_for(self, name: str) -> Approver:
        if name in self.approvers:
            return self.approvers[name]
        if name in BUILTIN_APPROVERS:
            return BUILTIN_APPROVERS[name]
        raise KeyError(f"unknown approver '{name}' (known: {sorted({*self.approvers, *BUILTIN_APPROVERS})})")


def load_cases(path: str | Path) -> list[Case]:
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    return [
        Case(
            id=c["id"],
            input=c["input"],
            expect=c.get("expect", {}),
            approver=c.get("approver", "approve"),
            tags=c.get("tags", []),
        )
        for c in raw
    ]


def load_suite(path: str | Path, options: dict[str, Any] | None = None) -> Suite:
    """Load a suite from a Python file that defines `build(options: dict) -> Suite`."""
    path = Path(path).resolve()
    spec = importlib.util.spec_from_file_location(f"_suite_{path.stem}", path)
    if spec is None or spec.loader is None:
        raise ImportError(f"cannot load suite file {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if not hasattr(module, "build"):
        raise AttributeError(f"{path} must define build(options) -> Suite")
    suite = module.build(options or {})
    suite.source_path = str(path)
    suite.options = dict(options or {})
    return suite
