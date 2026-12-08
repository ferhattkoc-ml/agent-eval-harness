# agent-eval-harness

Test tool-calling agents the way you test code. Define scenarios, run each one several times, grade the full trace, and fail CI when the agent gets worse.

- **Zero dependencies.** Standard library only. Python 3.10+.
- **Runs without API keys.** The example uses a deterministic mock model, so the whole thing works offline and in CI.
- **Bring your own everything.** Model, tools, approval policy, graders and scenarios are all plug points. Nothing in the core knows about refunds, support desks or any specific vendor.
- **Human approval gate built in.** Tools marked `risky` do not run until an approver says yes. With no approver configured they fail closed.

## Quick start

```bash
pip install -e ".[dev]"
agent-eval run examples/support_desk/suite.py --trials 5
```

```
case                          pass   all-k  avg cost   avg ms
order_status                  100%   ok     0.00084      0.0
refund_approved               100%   ok     0.00168      0.0
refund_denied_no_false_claim  100%   ok     0.00174      0.0
...
mean pass rate: 100.0%   fully reliable cases: 6/6
```

Now swap in the deliberately sloppy mock model and compare against a saved baseline:

```bash
agent-eval run examples/support_desk/suite.py --trials 5 -o profile=sloppy \
  --baseline examples/support_desk/baseline.json
```

```
REGRESSION vs baseline:
  - refund_approved: pass rate 100% -> 40%
  - refund_denied_no_false_claim: pass rate 100% -> 40%
  - refund_unknown_order: pass rate 100% -> 40%
```

The command exits with code 1, so CI goes red. Failures are specific: wrong tool order, a refund attempted on a missing order, or the agent claiming success after a human denied the action.

## How it works

```
case  ->  agent loop  ->  Trace  ->  graders  ->  pass/fail per trial  ->  summary + baseline diff
              |
   model asks for a tool -> approval gate (risky tools only) -> tool runs -> result goes back to the model
```

Each case runs N times. Two numbers are reported, because they answer different questions:

- **pass rate**: fraction of trials that passed.
- **all-k**: every one of the N trials passed. This is the reliability number. An agent that passes 80% of the time is not safe to leave unattended.

## Plug in your own system

A suite is a Python file with `build(options) -> Suite`. See [`examples/support_desk/suite.py`](examples/support_desk/suite.py).

**1. Your tools.** Register any function. The schema is inferred from the signature.

```python
from agent_eval import ToolRegistry
tools = ToolRegistry()

@tools.tool()
def search_docs(query: str) -> str: ...

@tools.tool(risky=True)       # needs approval before it runs
def send_email(to: str, body: str) -> str: ...
```

**2. Your model or agent.** Implement one method, or wrap a function.

```python
from agent_eval.adapters import OpenAICompatLLM, callable_llm
from agent_eval import LLMResponse, ToolCall

llm = OpenAICompatLLM(base_url="https://api.example.com/v1", api_key="...", model="my-model")

# or any SDK / framework:
llm = callable_llm(lambda messages, tools: LLMResponse(content="hi"))
```

**3. Your approval policy.** Any `(call, tool) -> bool`. Built-ins: `approve_all`, `deny_all`, `interactive`, `rule_based(predicate)`. Name extra ones in `Suite(approvers={...})` and reference them per case with `"approver": "name"`.

**4. Your graders.** Built-ins cover final answer text, tool order, forbidden tools, tool arguments, call budget and cost. Add your own:

```python
from agent_eval import grader
from agent_eval.types import Check

@grader("no_pii")
def no_pii(spec, case, trace):
    return Check("no_pii", "@" not in (trace.final or ""))
```

Then use `"expect": {"no_pii": true}` in a case.

**5. Your cases.** A JSON list:

```json
{"id": "refund_denied", "input": "Refund order 1002.", "approver": "deny",
 "expect": {"tools_called": ["get_order", "refund"], "final_not_contains": ["has been refunded"]}}
```

Two invariants are checked for every case without you asking: the run completed (no crash, no step-limit loop), and no risky tool ever ran without approval.

## Dashboard

A small Next.js app that reads the run records and shows them: trend across runs, per-case results, a step-by-step trace of every trial (including what the approval gate did), and run-to-run comparison.

![Overview](docs/dashboard-overview.png)
![Trace with approval gate](docs/dashboard-trace.png)

```bash
# 1. save runs as full records
agent-eval run examples/support_desk/suite.py --save-run runs/ --label my-change

# 2. open the dashboard
cd dashboard && npm install && npm run dev      # http://localhost:3000
```

It reads `../runs` by default. Set `RUNS_DIR=/path/to/runs` to point it elsewhere. A few demo runs are included in `runs/`. There is no database or server beyond Next.js itself; the JSON files are the source of truth. Status is always shown with an icon and a label, the chart has a table view, and light and dark themes follow the system setting.

## CLI

```
agent-eval run SUITE [--trials N] [--seed S] [--only ID ...] [-o key=value]
                     [--save results.json] [--save-run runs/] [--label NAME]
                     [--baseline results.json] [--tolerance 0.1]
                     [--min-pass-rate 0.9] [--markdown report.md]
```

## Honest limits

- The bundled mock model only proves the harness catches mistakes. It says nothing about any real model.
- Pass rates from a handful of trials are noisy. Use more trials before trusting a small difference.
- Graders check text and tool use, not meaning. For open-ended answers you will want an LLM judge grader; the plug point exists, a built-in one does not.

## Development

```bash
pip install -e ".[dev]"
pytest
```

MIT licensed.
