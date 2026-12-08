import { ArrowDownRight, ArrowUpRight, Equal } from "lucide-react";
import Link from "next/link";
import { Badge, Card, Empty, PageTitle } from "@/components/ui";
import { diffRuns, pct, when } from "@/lib/format";
import { listRuns } from "@/lib/runs";

export const dynamic = "force-dynamic";

export default async function Compare({ searchParams }: { searchParams: Promise<{ a?: string; b?: string }> }) {
  const sp = await searchParams;
  const runs = await listRuns();
  if (runs.length < 2) {
    return (
      <>
        <PageTitle title="Compare" />
        <Empty title="Need at least two runs">Save another run with --save-run, then pick any two here.</Empty>
      </>
    );
  }

  const byId = new Map(runs.map((r) => [r.id, r]));
  const b = byId.get(sp.b ?? "") ?? runs[runs.length - 1];
  const a = byId.get(sp.a ?? "") ?? runs[runs.length - 2];
  const rows = diffRuns(a, b);
  const regress = rows.filter((r) => r.delta < -1e-9).length;
  const improve = rows.filter((r) => r.delta > 1e-9).length;
  const label = (r: (typeof runs)[number], i: number) => `#${i + 1} ${r.label || r.suite} · ${when(r.created_at)}`;

  return (
    <>
      <PageTitle title="Compare" sub="Per-case pass rate between two runs. A drop is a regression." />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        {(
          [
            ["a", "Baseline", a],
            ["b", "Candidate", b],
          ] as const
        ).map(([name, text, sel]) => (
          <label key={name} className="flex flex-col gap-1 text-xs font-medium text-muted">
            {text}
            <select
              name={name}
              defaultValue={sel.id}
              className="min-h-10 min-w-56 rounded-md border border-line bg-surface px-2 text-sm text-fg"
            >
              {runs.map((r, i) => (
                <option key={r.id} value={r.id}>
                  {label(r, i)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button type="submit" className="min-h-10 rounded-md bg-fg px-4 text-sm font-medium text-bg hover:opacity-90">
          Compare
        </button>
      </form>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {regress ? <Badge kind="fail">{regress} regressed</Badge> : <Badge kind="pass">No regressions</Badge>}
        {improve ? <Badge kind="pass">{improve} improved</Badge> : null}
        <span className="num ml-1 font-mono text-xs text-muted">
          mean pass rate {pct(a.mean_pass_rate)} → {pct(b.mean_pass_rate)}
        </span>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="border-b border-line bg-surface-2 text-left text-xs text-subtle">
              <tr>
                <th className="px-4 py-2 font-medium">Case</th>
                <th className="px-4 py-2 font-medium">Baseline</th>
                <th className="px-4 py-2 font-medium">Candidate</th>
                <th className="px-4 py-2 font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const down = r.delta < -1e-9;
                const up = r.delta > 1e-9;
                const Icon = down ? ArrowDownRight : up ? ArrowUpRight : Equal;
                return (
                  <tr key={r.id} className="border-b border-line last:border-0 hover:bg-surface-2">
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
                      <span
                        className={`num inline-flex items-center gap-1 font-mono text-xs ${down ? "text-fail" : up ? "text-pass" : "text-subtle"}`}
                      >
                        <Icon aria-hidden size={14} />
                        {down ? "Regression " : up ? "Improved " : "No change "}
                        {r.delta > 0 ? "+" : ""}
                        {Math.round(r.delta * 100)} pts
                      </span>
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
