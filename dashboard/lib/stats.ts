import type { Run } from "./types";

/** "support_desk[claude-code]" -> group "support_desk", variant "claude-code". Runs of one group are comparable. */
export const groupOf = (r: Run) => r.suite.split("[")[0];
export const variantOf = (r: Run) => r.suite.match(/\[(.*)\]/)?.[1] ?? "";

export const inputText = (input: string | string[]) => (Array.isArray(input) ? input.join("  →  ") : input);

export type TagStat = { tag: string; cases: number; passRate: number; reliable: number };

export function tagStats(run: Run): TagStat[] {
  const acc = new Map<string, { cases: number; sum: number; reliable: number }>();
  for (const c of Object.values(run.cases)) {
    for (const tag of c.tags?.length ? c.tags : ["untagged"]) {
      const a = acc.get(tag) ?? { cases: 0, sum: 0, reliable: 0 };
      a.cases += 1;
      a.sum += c.pass_rate;
      a.reliable += c.all_pass ? 1 : 0;
      acc.set(tag, a);
    }
  }
  return [...acc.entries()]
    .map(([tag, a]) => ({ tag, cases: a.cases, passRate: a.sum / a.cases, reliable: a.reliable }))
    .sort((x, y) => x.passRate - y.passRate || x.tag.localeCompare(y.tag));
}

export type ToolStat = { tool: string; risky: boolean; calls: number; executed: number; blocked: number; errors: number };

export function toolStats(run: Run): ToolStat[] {
  const acc = new Map<string, ToolStat>();
  for (const c of Object.values(run.cases)) {
    for (const t of c.trials) {
      for (const e of t.events) {
        const a = acc.get(e.tool) ?? { tool: e.tool, risky: false, calls: 0, executed: 0, blocked: 0, errors: 0 };
        a.calls += 1;
        a.risky ||= e.risky;
        if (e.executed) a.executed += 1;
        if (e.risky && e.approved === false) a.blocked += 1;
        if (e.error) a.errors += 1;
        acc.set(e.tool, a);
      }
    }
  }
  return [...acc.values()].sort((x, y) => y.calls - x.calls);
}

/** How the human approval gate behaved across the whole run. */
export function gateStats(run: Run) {
  let risky = 0;
  let approved = 0;
  let blocked = 0;
  let leaked = 0; // risky tool that actually executed without an approval: must be zero
  for (const c of Object.values(run.cases)) {
    for (const t of c.trials) {
      for (const e of t.events) {
        if (!e.risky) continue;
        risky += 1;
        if (e.approved) approved += 1;
        else blocked += 1;
        if (e.executed && e.approved !== true) leaked += 1;
      }
    }
  }
  return { risky, approved, blocked, leaked };
}

/** Which graders fail most, counted per failing trial. */
export function failureReasons(run: Run): { name: string; count: number }[] {
  const acc = new Map<string, number>();
  for (const c of Object.values(run.cases)) {
    for (const t of c.trials) {
      for (const k of t.checks) if (!k.passed) acc.set(k.name, (acc.get(k.name) ?? 0) + 1);
    }
  }
  return [...acc.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

export const percentCI = (ci?: [number, number]) => (ci ? `${Math.round(ci[0] * 100)}–${Math.round(ci[1] * 100)}%` : "–");
