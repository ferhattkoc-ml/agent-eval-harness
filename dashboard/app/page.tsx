import Link from "next/link";
import TrendChart from "@/components/TrendChart";
import { Badge, Card, Empty, PageTitle, Stat } from "@/components/ui";
import { diffRuns, money, pct, when } from "@/lib/format";
import { listRuns } from "@/lib/runs";

export const dynamic = "force-dynamic";

export default async function Overview() {
  const runs = await listRuns();
  if (runs.length === 0) {
    return (
      <>
        <PageTitle title="Overview" />
        <Empty title="No runs yet">
          Run <code className="font-mono">agent-eval run your_suite.py --save-run runs/</code> from the repo root, then reload this page.
        </Empty>
      </>
    );
  }

  const latest = runs[runs.length - 1];
  const prev = runs.length > 1 ? runs[runs.length - 2] : null;
  const total = Object.keys(latest.cases).length;
  const deltas = prev ? diffRuns(prev, latest) : [];
  const regressions = deltas.filter((d) => d.delta < -1e-9);
  const change = prev ? Math.round((latest.mean_pass_rate - prev.mean_pass_rate) * 100) : null;

  const trend = runs.map((r, i) => ({
    name: `#${i + 1}`,
    label: r.label || r.suite,
    pass: Math.round(r.mean_pass_rate * 100),
    reliable: Math.round((r.reliable_cases / Math.max(1, Object.keys(r.cases).length)) * 100),
  }));

  return (
    <>
      <PageTitle title="Overview" sub={`${runs.length} runs · latest ${when(latest.created_at)} · ${latest.suite}`} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Mean pass rate"
          value={pct(latest.mean_pass_rate)}
          hint={change === null ? "first run" : `${change > 0 ? "+" : ""}${change} pts vs previous run`}
        />
        <Stat label="Fully reliable cases" value={`${latest.reliable_cases}/${total}`} hint="every trial passed" />
        <Stat label="Run cost" value={money(latest.total_cost)} hint={`${latest.trials_per_case} trials per case`} />
        <Stat
          label="Regressions"
          value={prev ? regressions.length : "–"}
          hint={prev ? `vs run before (${when(prev.created_at)})` : "needs two runs"}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <TrendChart data={trend} />
        </Card>

        <Card className="p-4">
          <h2 className="text-sm font-semibold">Regressions in latest run</h2>
          {!prev ? (
            <p className="mt-2 text-sm text-muted">Run the suite twice to compare.</p>
          ) : regressions.length === 0 ? (
            <div className="mt-2">
              <Badge kind="pass">No regressions</Badge>
            </div>
          ) : (
            <ul className="mt-2 space-y-2">
              {regressions.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 text-sm">
                  <Link href={`/runs/${latest.id}/cases/${d.id}`} className="min-w-0 truncate font-mono text-xs underline-offset-2 hover:underline">
                    {d.id}
                  </Link>
                  <span className="num shrink-0 font-mono text-xs text-fail">
                    {pct(d.a ?? 0)} → {pct(d.b ?? 0)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {prev ? (
            <Link
              href={`/compare?a=${prev.id}&b=${latest.id}`}
              className="mt-3 inline-flex min-h-8 items-center text-xs font-medium text-muted underline-offset-2 hover:text-fg hover:underline"
            >
              Open full comparison
            </Link>
          ) : null}
        </Card>
      </div>

      <Card className="mt-4 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="text-sm font-semibold">Recent runs</h2>
          <Link href="/runs" className="text-xs font-medium text-muted underline-offset-2 hover:text-fg hover:underline">
            All runs
          </Link>
        </div>
        <RunRows runs={[...runs].reverse().slice(0, 5)} />
      </Card>
    </>
  );
}

export function RunRows({ runs }: { runs: Awaited<ReturnType<typeof listRuns>> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="border-y border-line bg-surface-2 text-left text-xs text-subtle">
          <tr>
            <th className="px-4 py-2 font-medium">Run</th>
            <th className="px-4 py-2 font-medium">When</th>
            <th className="px-4 py-2 font-medium">Pass rate</th>
            <th className="px-4 py-2 font-medium">Reliable</th>
            <th className="px-4 py-2 font-medium">Cost</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} className="border-b border-line last:border-0 hover:bg-surface-2">
              <td className="px-4 py-2">
                <Link href={`/runs/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                  {r.label || r.suite}
                </Link>
                <span className="ml-2 font-mono text-xs text-subtle">{r.suite}</span>
              </td>
              <td className="num px-4 py-2 text-muted">{when(r.created_at)}</td>
              <td className="num px-4 py-2 font-mono">{pct(r.mean_pass_rate)}</td>
              <td className="num px-4 py-2 font-mono">
                {r.reliable_cases}/{Object.keys(r.cases).length}
              </td>
              <td className="num px-4 py-2 font-mono text-muted">{money(r.total_cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
