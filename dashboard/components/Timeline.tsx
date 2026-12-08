import { Bot, Cpu, ShieldCheck, ShieldX, User, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "./ui";
import { stopName } from "@/lib/checks";
import type { Trial } from "@/lib/types";
import type { Dict } from "@/lib/i18n";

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
export default function Timeline({ input, trial, t, turnLabel, locale = "" }: { input: string | string[]; trial: Trial; t: Dict["trace"]; turnLabel?: (n: number) => string; locale?: string }) {
  const turns = Array.isArray(input) ? input : [input];
  const finals = trial.turn_finals && trial.turn_finals.length > 1 ? trial.turn_finals : null;
  return (
    <ol className="mt-3" aria-label={t.aria}>
      <Step icon={<User aria-hidden size={14} />} title={t.userInput}>
        {turns.map((u, i) => (
          <p key={i} className="mt-0.5 text-sm text-muted">
            {turns.length > 1 ? <span className="mr-1.5 font-mono text-xs text-subtle">{turnLabel?.(i + 1) ?? `#${i + 1}`}</span> : null}
            {u}
          </p>
        ))}
      </Step>

      {trial.events.map((e, i) => {
        const gate = !e.risky ? (
          <Badge kind="neutral">{t.noApproval}</Badge>
        ) : e.approved ? (
          <Badge kind="pass">{t.approved}</Badge>
        ) : (
          <Badge kind="warn">{t.blocked}</Badge>
        );
        const GateIcon = !e.risky ? Wrench : e.approved ? ShieldCheck : ShieldX;
        return (
          <Step
            key={i}
            icon={<GateIcon aria-hidden size={14} />}
            title={t.toolCall(e.tool)}
            tag={
              <>
                {e.risky ? <Badge kind="warn">{t.risky}</Badge> : null}
                {gate}
                {e.executed ? null : <Badge kind="neutral">{t.notExecuted}</Badge>}
              </>
            }
          >
            <Code>{`${t.args.padEnd(8)}${JSON.stringify(e.arguments)}\n${t.result.padEnd(8)}${e.result}`}</Code>
          </Step>
        );
      })}

      <Step
        icon={<Bot aria-hidden size={14} />}
        title={t.final}
        tag={trial.stopped !== "final" ? <Badge kind="fail">{t.stopped(stopName(trial.stopped, locale))}</Badge> : null}
      >
        {finals ? (
          finals.map((f, i) => (
            <p key={i} className="mt-0.5 text-sm">
              <span className="mr-1.5 font-mono text-xs text-subtle">{turnLabel?.(i + 1) ?? `#${i + 1}`}</span>
              {f}
            </p>
          ))
        ) : (
          <p className="mt-0.5 text-sm">{trial.final ?? <span className="text-subtle">{t.noFinal}</span>}</p>
        )}
        {trial.error ? <Code>{trial.error}</Code> : null}
      </Step>

      <Step icon={<Cpu aria-hidden size={14} />} title={t.usage}>
        <p className="num mt-0.5 font-mono text-xs text-muted">
          {t.usageLine(trial.llm_calls, trial.input_tokens, trial.output_tokens, `$${trial.cost.toFixed(5)}`)}
        </p>
      </Step>
    </ol>
  );
}
