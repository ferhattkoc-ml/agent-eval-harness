import Link from "next/link";
import RunRows from "@/components/RunRows";
import TrendChart from "@/components/TrendChart";
import { Badge, Card, Empty, PageTitle, Stat } from "@/components/ui";
import { diffRuns, money, pct, when } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { listRuns } from "@/lib/runs";

export const dynamic = "force-dynamic";

export default async function Overview() {
  const { t, lang } = await useT();
  const o = t.overview;
  const runs = await listRuns();
  if (runs.length === 0) {
    return (
      <>
        <PageTitle title={o.title} />
        <Empty title={o.emptyTitle}>{o.emptyBody}</Empty>
      </>
    );
  }

  const latest = runs[runs.length - 1];
  const prev = runs.length > 1 ? runs[runs.length - 2] : null;
  const total = Object.keys(latest.cases).length;
  const regressions = prev ? diffRuns(prev, latest).filter((d) => d.delta < -1e-9) : [];
  const change = prev ? Math.round((latest.mean_pass_rate - prev.mean_pass_rate) * 100) : null;
  const w = (n: number) => when(n, t.locale);

  const trend = runs.map((r, i) => ({
    name: `#${i + 1}`,
    label: r.label || r.suite,
    pass: Math.round(r.mean_pass_rate * 100),
    reliable: Math.round((r.reliable_cases / Math.max(1, Object.keys(r.cases).length)) * 100),
  }));
  const last = trend[trend.length - 1];

  return (
    <>
      <PageTitle title={o.title} sub={o.sub(runs.length, w(latest.created_at), latest.suite)} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t.common.meanPass} value={pct(latest.mean_pass_rate)} hint={change === null ? o.first : o.vsPrev(change)} />
        <Stat label={t.common.fullyReliable} value={`${latest.reliable_cases}/${total}`} hint={t.common.everyTrialPassed} />
        <Stat label={o.runCost} value={money(latest.total_cost)} hint={o.trialsPerCase(latest.trials_per_case)} />
        <Stat label={o.regressions} value={prev ? regressions.length : "–"} hint={prev ? o.vsBefore(w(prev.created_at)) : o.needTwo} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="min-w-0 p-4 lg:col-span-2">
          <TrendChart
            data={trend}
            text={{
              title: t.chart.title,
              showTable: t.chart.showTable,
              showChart: t.chart.showChart,
              seriesPass: t.chart.seriesPass,
              seriesReliable: t.chart.seriesReliable,
              colRun: t.chart.colRun,
              summary: t.chart.summary(runs.length, last.pass, last.reliable),
            }}
          />
        </Card>

        <Card className="min-w-0 p-4">
          <h2 className="text-sm font-semibold">{o.regTitle}</h2>
          {!prev ? (
            <p className="mt-2 text-sm text-muted">{o.runTwice}</p>
          ) : regressions.length === 0 ? (
            <div className="mt-2">
              <Badge kind="pass">{o.noReg}</Badge>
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
              {o.openCompare}
            </Link>
          ) : null}
        </Card>
      </div>

      <Card className="mt-4 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="text-sm font-semibold">{o.recent}</h2>
          <Link href="/runs" className="text-xs font-medium text-muted underline-offset-2 hover:text-fg hover:underline">
            {t.common.allRuns}
          </Link>
        </div>
        <RunRows runs={[...runs].reverse().slice(0, 5)} t={t} />
      </Card>
    </>
  );
}
