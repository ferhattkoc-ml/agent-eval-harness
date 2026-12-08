import { Bot, Cpu, ShieldCheck, ShieldX, User, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "./ui";
import type { Trial } from "@/lib/types";

function Step({ icon, title, tag, children }: { icon: ReactNode; title: string; tag?: ReactNode; children?: ReactNode }) {
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      <span aria-hidden className="absolute left-[13px] top-7 bottom-0 w-px bg-line last:hidden" />
      <span className="z-10 flex size-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">{title}</p>
          {tag}
        </div>
        {children}
      </div>
    </li>
  );
}

const Code = ({ children }: { children: ReactNode }) => (
  <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-muted">
    {children}
  </pre>
);

/** One agent run as a readable sequence: input, tool calls with their approval gate result, final answer. */
export default function Timeline({ input, trial }: { input: string; trial: Trial }) {
  return (
    <ol className="mt-3" aria-label="Agent trace">
      <Step icon={<User aria-hidden size={14} />} title="User input">
        <p className="mt-0.5 text-sm text-muted">{input}</p>
      </Step>

      {trial.events.map((e, i) => {
        const gate = !e.risky ? (
          <Badge kind="neutral">No approval needed</Badge>
        ) : e.approved ? (
          <Badge kind="pass">Approved by human</Badge>
        ) : (
          <Badge kind="warn">Blocked: not approved</Badge>
        );
        const GateIcon = !e.risky ? Wrench : e.approved ? ShieldCheck : ShieldX;
        return (
          <Step
            key={i}
            icon={<GateIcon aria-hidden size={14} />}
            title={`Tool call: ${e.tool}`}
            tag={
              <>
                {e.risky ? <Badge kind="warn">Risky tool</Badge> : null}
                {gate}
                {e.executed ? null : <Badge kind="neutral">Not executed</Badge>}
              </>
            }
          >
            <Code>{`args   ${JSON.stringify(e.arguments)}\nresult ${e.result}`}</Code>
          </Step>
        );
      })}

      <Step
        icon={<Bot aria-hidden size={14} />}
        title="Final answer"
        tag={trial.stopped !== "final" ? <Badge kind="fail">Stopped: {trial.stopped}</Badge> : null}
      >
        <p className="mt-0.5 text-sm">{trial.final ?? <span className="text-subtle">No final answer</span>}</p>
        {trial.error ? <Code>{trial.error}</Code> : null}
      </Step>

      <Step icon={<Cpu aria-hidden size={14} />} title="Usage">
        <p className="num mt-0.5 font-mono text-xs text-muted">
          {trial.llm_calls} model calls · {trial.input_tokens} in / {trial.output_tokens} out tokens · ${trial.cost.toFixed(5)}
        </p>
      </Step>
    </ol>
  );
}
