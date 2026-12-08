import { ArrowDownRight, ArrowUpRight, Equal } from "lucide-react";
import Link from "next/link";
import { Badge, Card, Empty, PageTitle } from "@/components/ui";
import { diffRuns, pct, when } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { listRuns } from "@/lib/runs";

export const dynamic = "force-dynamic";

export default async function Compare({ searchParams }: { searchParams: Promise<{ a?: string; b?: string }> }) {
  const sp = await searchParams;
  const { t } = await useT();
  const c = t.compare;
  const runs = await listRuns();
  if (runs.length < 2) {
    return (
      <>
        <PageTitle title={c.title} />
        <Empty title={c.needTitle}>{c.needBody}</Empty>
      </>
    );
  }

  const byId = new Map(runs.map((r) => [r.id, r]));
  const b = byId.get(sp.b ?? "") ?? runs[runs.length - 1];
  const a = byId.get(sp.a ?? "") ?? runs[runs.length - 2];
  const rows = diffRuns(a, b);
  const regress = rows.filter((r) => !r.partial && r.delta < -1e-9).length;
  const improve = rows.filter((r) => !r.partial && r.delta > 1e-9).length;
  const partialCount = rows.filter((r) => r.partial).length;
  const label = (r: (typeof runs)[number], i: number) => `#${i + 1} ${r.label || r.suite} · ${when(r.created_at, t.locale)}`;

  return (
    <>
      <PageTitle title={c.title} sub={c.sub} />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        {(
          [
            ["a", c.baseline, a],
            ["b", c.candidate, b],
          ] as const
        ).map(([name, text, sel]) => (
          <label key={name} className="flex flex-col gap-1 text-xs font-medium text-muted">
            {text}
            <select name={name} defaultValue={sel.id} className="min-h-10 min-w-56 rounded-md border border-line bg-surface px-2 text-sm text-fg">
              {runs.map((r, i) => (
                <option key={r.id} value={r.id}>
                  {label(r, i)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button type="submit" className="min-h-10 rounded-md bg-fg px-4 text-sm font-medium text-bg hover:opacity-90">
          {c.go}
        </button>
      </form>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {regress ? <Badge kind="fail">{c.regressed(regress)}</Badge> : <Badge kind="pass">{t.overview.noReg}</Badge>}
        {improve ? <Badge kind="pass">{c.improved(improve)}</Badge> : null}
        {partialCount ? <Badge kind="neutral">{c.partialBadge(partialCount)}</Badge> : null}
        <span className="num ml-1 font-mono text-xs text-muted">{c.meanLine(pct(a.mean_pass_rate), pct(b.mean_pass_rate))}</span>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line bg-surface-2 text-left text-xs text-subtle">
              <tr>
                <th className="px-4 py-2 font-medium">{c.th.case}</th>
                <th className="px-4 py-2 font-medium">{c.th.base}</th>
                <th className="px-4 py-2 font-medium">{c.th.cand}</th>
                <th className="px-4 py-2 font-medium">{c.th.change}</th>
                <th className="px-4 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const down = !r.partial && r.delta < -1e-9;
                const up = !r.partial && r.delta > 1e-9;
                const Icon = down ? ArrowDownRight : up ? ArrowUpRight : Equal;
                return (
                  <tr key={r.id} className={`border-b border-line last:border-0 hover:bg-surface-2 ${down || up || r.partial ? "" : "opacity-60"}`}>
                    <td className="px-4 py-2">
                      {b.cases[r.id] ? (
                        <Link href={`/runs/${b.id}/cases/${r.id}`} className="font-mono text-xs font-medium underline-offset-2 hover:underline">
                          {r.id}
                        </Link>
                      ) : (
                        <span className="font-mono text-xs">{r.id}</span>
                      )}
                    </td>
                    <td className="num px-4 py-2 font-mono">{r.a === null ? "–" : pct(r.a)}</td>
                    <td className="num px-4 py-2 font-mono">{r.b === null ? "–" : pct(r.b)}</td>
                    <td className="px-4 py-2">
                      {r.partial ? (
                        <span className="font-mono text-xs text-subtle">{c.partial}</span>
                      ) : (
                        <span className={`num inline-flex items-center gap-1 font-mono text-xs ${down ? "text-fail" : up ? "text-pass" : "text-subtle"}`}>
                          <Icon aria-hidden size={14} />
                          {down ? c.reg : up ? c.imp : c.same} {r.delta > 0 ? "+" : ""}
                          {Math.round(r.delta * 100)} {t.common.pts}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {a.cases[r.id] && b.cases[r.id] ? (
                        <Link href={`/compare/${r.id}?a=${a.id}&b=${b.id}`} className="text-xs font-medium text-muted underline-offset-2 hover:text-fg hover:underline">
                          {c.traces}
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
