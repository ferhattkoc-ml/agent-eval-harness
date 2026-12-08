"""Tool registry. Register any Python function as an agent tool."""
from __future__ import annotations

import inspect
from dataclasses import dataclass
from typing import Any, Callable

_JSON_TYPES = {str: "string", int: "integer", float: "number", bool: "boolean"}


@dataclass
class Tool:
    name: str
    fn: Callable[..., Any]
    description: str
    parameters: dict[str, Any]
    risky: bool = False

    def coerce(self, args: dict[str, Any]) -> dict[str, Any]:
        """Convert loosely typed arguments to the declared types. Models often send "49.90" for a number."""
        out = dict(args)
        for name, spec in self.parameters.get("properties", {}).items():
            v = out.get(name)
            if not isinstance(v, str):
                continue
            try:
                if spec.get("type") == "number":
                    out[name] = float(v)
                elif spec.get("type") == "integer":
                    out[name] = int(float(v))
                elif spec.get("type") == "boolean" and v.lower() in ("true", "false"):
                    out[name] = v.lower() == "true"
            except ValueError:
                pass  # leave it: the tool will raise, and that error goes back to the model
        return out

    def schema(self) -> dict[str, Any]:
        return {"name": self.name, "description": self.description, "parameters": self.parameters, "risky": self.risky}


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, Tool] = {}

    def tool(self, *, risky: bool = False, name: str | None = None, description: str | None = None):
        """Decorator. Mark `risky=True` for anything with side effects that needs human approval."""

        def deco(fn: Callable[..., Any]):
            self.add(fn, risky=risky, name=name, description=description)
            return fn

        return deco

    def add(self, fn: Callable[..., Any], *, risky: bool = False, name: str | None = None, description: str | None = None) -> Tool:
        sig = inspect.signature(fn)
        props: dict[str, Any] = {}
        required: list[str] = []
        for pname, p in sig.parameters.items():
            props[pname] = {"type": _JSON_TYPES.get(p.annotation, "string")}
            if p.default is inspect.Parameter.empty:
                required.append(pname)
        t = Tool(
            name=name or fn.__name__,
            fn=fn,
            description=description or (inspect.getdoc(fn) or "").split("\n")[0],
            parameters={"type": "object", "properties": props, "required": required},
            risky=risky,
        )
        self._tools[t.name] = t
        return t

    def get(self, name: str) -> Tool | None:
        return self._tools.get(name)

    def schemas(self) -> list[dict[str, Any]]:
        return [t.schema() for t in self._tools.values()]

    def __contains__(self, name: str) -> bool:
        return name in self._tools
