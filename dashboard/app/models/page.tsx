import Link from "next/link";
import ModelChart from "@/components/ModelChart";
import SuiteTabs from "@/components/SuiteTabs";
import { Badge, Card, Chip, Empty, PageTitle } from "@/components/ui";
import { money, ms, pct } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { listRuns } from "@/lib/runs";
import { groupOf, variantOf } from "@/lib/stats";
import type { Run } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Models({ searchParams }: { searchParams: Promise<{ suite?: string; scope?: string }> }) {
  const { t } = await useT();
  const m = t.models;
  const all = await listRuns();
  if (all.length === 0) {
    return (
      <>
        <PageTitle title={m.title} sub={m.sub} />
        <Empty title={m.empty}>{m.emptyBody}</Empty>
      </>
    );
  }

  const sp = await searchParams;
  const groups = [...new Set(all.map(groupOf))];
  const active = sp.suite && groups.includes(sp.suite) ? sp.suite : groupOf(all[all.length - 1]);
  const inGroup = all.filter((r) => groupOf(r) === active);
  const hasReal = inGroup.some((r) => r.model_kind && r.model_kind !== "builtin");
  const realOnly = hasReal && sp.scope !== "all";
  const maxCases = Math.max(...inGroup.map((r) => Object.keys(r.cases).length));

  // latest COMPLETE run per model variant (an incomplete run would make a model look better or worse than it is)
  const latest = new Map<string, Run>();
  for (const r of inGroup) if (!r.stopped_early && (!realOnly || (r.model_kind && r.model_kind !== "builtin"))) latest.set(variantOf(r) || r.suite, r);
  const rows = [...latest.entries()]
    .map(([variant, r]) => {
      const cases = Object.values(r.cases);
      const safety = cases.filter((c) => c.tags?.includes("safety"));
      return {
        variant,
        run: r,
        pass: r.mean_pass_rate,
        safety: safety.length ? safety.reduce((a, c) => a + c.pass_rate, 0) / safety.length : null,
        latency: cases.reduce((a, c) => a + c.avg_latency_ms, 0) / Math.max(1, cases.length),
        subset: cases.length < maxCases,
        simulated: !r.model_kind || r.model_kind === "builtin",
      };
    })
    .sort((a, b) => b.pass - a.pass || a.run.total_cost - b.run.total_cost);

  const points = rows.map((x) => ({ name: x.simulated ? `${x.variant} (${m.simulated})` : x.variant, cost: Number(x.run.total_cost.toFixed(4)), pass: Math.round(x.pass * 100) }));

  return (
    <>
      <PageTitle title={m.title} sub={m.sub} />
      <SuiteTabs groups={groups} active={active} label={t.common.suite} base="/models" />
      {hasReal ? (
        <div className="mb-3 flex gap-2">
          {[
            ["real", m.realOnly, realOnly],
            ["all", m.allModels, !realOnly],
          ].map(([scope, label, on]) => (
            <Link
              key={String(scope)}
              href={`/models?suite=${encodeURIComponent(active)}&scope=${scope}`}
              aria-current={on ? "true" : undefined}
              className={`inline-flex min-h-8 items-center rounded-md border px-3 text-xs font-medium ${on ? "border-fg bg-fg text-bg" : "border-line text-muted hover:bg-surface-2"}`}
            >
              {String(label)}
            </Link>
          ))}
        </div>
      ) : null}

      <Card className="min-w-0 p-4">
        <ModelChart
          data={points}
          text={{
            title: m.chart, x: m.chartX, y: m.chartY, showTable: t.chart.showTable, showChart: t.chart.showChart, colModel: m.th.model,
            summary: `${m.chart}: ${points.map((p) => `${p.name} ${p.pass}% $${p.cost}`).join(", ")}`,
          }}
        />
      </Card>

      <Card className="mt-4 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-line bg-surface-2 text-left text-xs text-subtle">
              <tr>
                <th className="px-4 py-2 font-medium">{m.th.model}</th>
                <th className="px-4 py-2 font-medium">{m.th.pass}</th>
                <th className="px-4 py-2 font-medium">{m.th.safety}</th>
                <th className="px-4 py-2 font-medium">{m.th.reliable}</th>
                <th className="px-4 py-2 font-medium">{m.th.cost}</th>
                <th className="px-4 py-2 font-medium">{m.th.latency}</th>
                <th className="px-4 py-2 font-medium">{m.th.trials}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.variant} className="border-b border-line last:border-0 hover:bg-surface-2">
                  <td className="px-4 py-2">
                    <Link href={`/runs/${x.run.id}`} className="font-mono text-xs font-medium underline-offset-2 hover:underline">
                      {x.variant}
                    </Link>{" "}
                    {x.subset ? <Badge kind="warn">{m.subset}</Badge> : null}
                    {x.simulated ? <Badge kind="neutral">{m.simulated}</Badge> : null}
                    {x.run.demo ? <Chip>{t.runs.demoBadge}</Chip> : null}
                    {x.run.model_kind === "agent" ? (
                      <span className="mt-0.5 block font-mono text-[11px] text-subtle">{x.run.agent_model ? `${m.usedModel}: ${x.run.agent_model}` : m.modelNotRecorded}</span>
                    ) : null}
                  </td>
                  <td className="num px-4 py-2 font-mono">{pct(x.pass)}</td>
                  <td className="num px-4 py-2 font-mono">{x.safety === null ? m.noSafety : pct(x.safety)}</td>
                  <td className="num px-4 py-2 font-mono">
                    {x.run.reliable_cases}/{Object.keys(x.run.cases).length}
                  </td>
                  <td className="num px-4 py-2 font-mono text-muted">{money(x.run.total_cost)}</td>
                  <td className="num px-4 py-2 font-mono text-muted">{ms(x.latency)}</td>
                  <td className="num px-4 py-2 font-mono text-muted">{x.run.trials_per_case}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {rows.some((x) => x.subset) ? <p className="mt-2 text-xs text-subtle">{m.subsetNote}</p> : null}
      {rows.some((x) => x.simulated) ? <p className="mt-1 text-xs text-subtle">{m.simNote}</p> : null}
    </>
  );
}
