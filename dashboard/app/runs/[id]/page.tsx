import { notFound } from "next/navigation";
import Link from "next/link";
import { Badge, Card, PageTitle, Stat } from "@/components/ui";
import { money, ms, pct, when } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { getRun } from "@/lib/runs";

export const dynamic = "force-dynamic";

export default async function RunDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ show?: string }>;
}) {
  const { id } = await params;
  const { show } = await searchParams;
  const { t } = await useT();
  const run = await getRun(id);
  if (!run) notFound();

  const all = Object.entries(run.cases).sort((a, b) => a[1].pass_rate - b[1].pass_rate || a[0].localeCompare(b[0]));
  const failing = all.filter(([, c]) => !c.all_pass);
  const rows = show === "failing" ? failing : all;
  const th = t.run.th;

  const tab = (href: string, label: string, on: boolean) => (
    <Link
      href={href}
      aria-current={on ? "true" : undefined}
      className={`inline-flex min-h-8 items-center rounded-md border px-3 text-xs font-medium ${
        on ? "border-fg bg-fg text-bg" : "border-line text-muted hover:bg-surface-2"
      }`}
    >
      {label}
    </Link>
  );

  return (
    <>
      <PageTitle title={run.label || run.suite} sub={t.run.sub(run.suite, when(run.created_at, t.locale), run.trials_per_case)} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t.common.meanPass} value={pct(run.mean_pass_rate)} />
        <Stat label={t.common.reliable} value={`${run.reliable_cases}/${all.length}`} hint={t.common.everyTrialPassed} />
        <Stat label={t.run.failingCases} value={failing.length} />
        <Stat label={t.common.cost} value={money(run.total_cost)} />
      </div>

      <div className="mb-2 mt-5 flex items-center gap-2">
        <h2 className="mr-2 text-sm font-semibold">{t.run.cases}</h2>
        {tab(`/runs/${run.id}`, `${t.common.all} (${all.length})`, show !== "failing")}
        {tab(`/runs/${run.id}?show=failing`, `${t.common.failing} (${failing.length})`, show === "failing")}
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line bg-surface-2 text-left text-xs text-subtle">
              <tr>
                <th className="px-4 py-2 font-medium">{th.case}</th>
                <th className="px-4 py-2 font-medium">{th.status}</th>
                <th className="px-4 py-2 font-medium">{th.pass}</th>
                <th className="px-4 py-2 font-medium">{th.cost}</th>
                <th className="px-4 py-2 font-medium">{th.latency}</th>
                <th className="px-4 py-2 font-medium">{th.firstFail}</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-muted">
                    {t.run.none}
                  </td>
                </tr>
              ) : null}
              {rows.map(([cid, c]) => (
                <tr key={cid} className="border-b border-line last:border-0 hover:bg-surface-2">
                  <td className="px-4 py-2">
                    <Link href={`/runs/${run.id}/cases/${cid}`} className="font-mono text-xs font-medium underline-offset-2 hover:underline">
                      {cid}
                    </Link>
                  </td>
                  <td className="px-4 py-2">
                    {c.all_pass ? <Badge kind="pass">{t.common.reliable}</Badge> : <Badge kind="fail">{t.common.failing}</Badge>}
                  </td>
                  <td className="num px-4 py-2 font-mono">{pct(c.pass_rate)}</td>
                  <td className="num px-4 py-2 font-mono text-muted">{money(c.avg_cost)}</td>
                  <td className="num px-4 py-2 font-mono text-muted">{ms(c.avg_latency_ms)}</td>
                  <td className="max-w-xs truncate px-4 py-2 text-xs text-muted" title={c.failures[0]}>
                    {c.failures[0] ?? "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
