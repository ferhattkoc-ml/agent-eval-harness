import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import CaseHistory from "@/components/CaseHistory";
import Timeline from "@/components/Timeline";
import { Badge, Card, Chip, PageTitle } from "@/components/ui";
import { checkDetail, checkName } from "@/lib/checks";
import { ms, pct } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { getRun, listRuns } from "@/lib/runs";
import type { Run } from "@/lib/types";
import { groupOf, inputText, percentCI, variantOf } from "@/lib/stats";

export const dynamic = "force-dynamic";

export default async function CaseDetail({ params }: { params: Promise<{ id: string; caseId: string }> }) {
  const { id, caseId } = await params;
  const { t } = await useT();
  const cid = decodeURIComponent(caseId);
  const run = await getRun(id);
  const c = run?.cases[cid];
  if (!run || !c) notFound();

  // pass rate of this case across the runs of the same suite by the SAME model: mixing models on one line would mean nothing
  const same = (r: Run) => (variantOf(r) || r.label) === (variantOf(run) || run.label);
  const history = (await listRuns())
    .filter((r) => groupOf(r) === groupOf(run) && same(r) && r.cases[cid])
    .map((r, i) => ({
      name: `#${i + 1}`,
      label: `${r.label || r.suite}${r.id === run.id ? " ●" : ""}`,
      rate: Math.round(r.cases[cid].pass_rate * 100),
    }));

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-xs text-subtle">
        <Link href={`/runs/${run.id}`} className="underline-offset-2 hover:underline">
          {run.label || run.suite}
        </Link>
        <span aria-hidden> / </span>
        <span className="font-mono">{cid}</span>
      </nav>
      <PageTitle title={cid} sub={`${t.caseDetail.sub(pct(c.pass_rate), c.trials.length)} · ${t.common.ci} ${percentCI(c.ci)}`} />
      <div className="-mt-3 mb-4 flex flex-wrap gap-1.5">
        {c.flaky ? <Badge kind="warn">{t.common.flaky}</Badge> : null}
        {(c.tags ?? []).map((g) => (
          <Chip key={g}>{g}</Chip>
        ))}
      </div>

      <Card className="mb-4 grid gap-4 p-4 md:grid-cols-2">
        <div className="min-w-0">
          <h2 className="text-xs font-medium uppercase tracking-wide text-subtle">{t.caseDetail.input}</h2>
          <p className="mt-1 text-sm">{inputText(c.input)}</p>
          <p className="mt-3 text-xs text-muted">
            {t.caseDetail.approver} <span className="font-mono">{c.approver}</span>
          </p>
        </div>
        <div className="min-w-0">
          <h2 className="text-xs font-medium uppercase tracking-wide text-subtle">{t.caseDetail.expect}</h2>
          <pre className="mt-1 overflow-x-auto rounded-md bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-muted">
            {JSON.stringify(Object.fromEntries(Object.entries(c.expect ?? {}).map(([k, v]) => [checkName(k, t.locale), v])), null, 2)}
          </pre>
        </div>
      </Card>

      {history.length > 1 ? (
        <Card className="mb-4 min-w-0 p-4">
          <CaseHistory
            data={history}
            text={{
              title: t.caseDetail.history,
              aria: t.caseDetail.historyAria(history.length),
              showTable: t.caseDetail.historyShowTable,
              showChart: t.caseDetail.historyShowChart,
              colRun: t.caseDetail.colRun,
              colRate: t.caseDetail.colRate,
            }}
          />
        </Card>
      ) : null}

      <h2 className="mb-2 text-sm font-semibold">{t.caseDetail.trials}</h2>
      <div className="space-y-2">
        {c.trials.map((tr) => (
          <Card key={tr.seed} className="overflow-hidden">
            <details open={!tr.passed}>
              <summary className="group flex min-h-11 items-center gap-3 px-4 py-2 hover:bg-surface-2">
                <ChevronRight aria-hidden size={16} className="shrink-0 text-subtle transition-transform duration-150 group-open:rotate-90" />
                <span className="font-mono text-xs text-muted">seed {tr.seed}</span>
                {tr.passed ? <Badge kind="pass">{t.common.passed}</Badge> : <Badge kind="fail">{t.common.failed}</Badge>}
                <span className="num ml-auto font-mono text-xs text-subtle">
                  {t.caseDetail.toolCalls(tr.events.length)} · {ms(tr.latency_ms)}
                </span>
              </summary>
              <div className="border-t border-line px-4 py-3">
                {!tr.passed ? (
                  <ul className="mb-3 space-y-1" aria-label={t.caseDetail.failedChecks}>
                    {tr.checks
                      .filter((k) => !k.passed)
                      .map((k, i) => (
                        <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                          <Badge kind="fail">{checkName(k.name, t.locale)}</Badge>
                          <span className="text-muted">{checkDetail(k.detail, t.locale)}</span>
                        </li>
                      ))}
                  </ul>
                ) : null}
                <Timeline input={c.input} trial={tr} t={t.trace} turnLabel={t.caseDetail.turn} locale={t.locale} />
              </div>
            </details>
          </Card>
        ))}
      </div>
    </>
  );
}
