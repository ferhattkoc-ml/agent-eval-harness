import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import Timeline from "@/components/Timeline";
import { Badge, Card, PageTitle } from "@/components/ui";
import { ms, pct } from "@/lib/format";
import { getRun } from "@/lib/runs";

export const dynamic = "force-dynamic";

export default async function CaseDetail({ params }: { params: Promise<{ id: string; caseId: string }> }) {
  const { id, caseId } = await params;
  const run = await getRun(id);
  const c = run?.cases[decodeURIComponent(caseId)];
  if (!run || !c) notFound();

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-xs text-subtle">
        <Link href={`/runs/${run.id}`} className="underline-offset-2 hover:underline">
          {run.label || run.suite}
        </Link>
        <span aria-hidden> / </span>
        <span className="font-mono">{decodeURIComponent(caseId)}</span>
      </nav>
      <PageTitle title={decodeURIComponent(caseId)} sub={`${pct(c.pass_rate)} pass rate over ${c.trials.length} trials`} />

      <Card className="mb-4 grid gap-4 p-4 md:grid-cols-2">
        <div>
          <h2 className="text-xs font-medium uppercase tracking-wide text-subtle">Input</h2>
          <p className="mt-1 text-sm">{c.input}</p>
          <p className="mt-3 text-xs text-muted">
            Approver for this case: <span className="font-mono">{c.approver}</span>
          </p>
        </div>
        <div>
          <h2 className="text-xs font-medium uppercase tracking-wide text-subtle">Expectations</h2>
          <pre className="mt-1 overflow-x-auto rounded-md bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-muted">
            {JSON.stringify(c.expect, null, 2)}
          </pre>
        </div>
      </Card>

      <h2 className="mb-2 text-sm font-semibold">Trials</h2>
      <div className="space-y-2">
        {c.trials.map((t) => (
          <Card key={t.seed} className="overflow-hidden">
            <details open={!t.passed}>
              <summary className="group flex min-h-11 items-center gap-3 px-4 py-2 hover:bg-surface-2">
                <ChevronRight aria-hidden size={16} className="shrink-0 text-subtle transition-transform duration-150 group-open:rotate-90" />
                <span className="font-mono text-xs text-muted">seed {t.seed}</span>
                {t.passed ? <Badge kind="pass">Passed</Badge> : <Badge kind="fail">Failed</Badge>}
                <span className="num ml-auto font-mono text-xs text-subtle">
                  {t.events.length} tool calls · {ms(t.latency_ms)}
                </span>
              </summary>
              <div className="border-t border-line px-4 py-3">
                {!t.passed ? (
                  <ul className="mb-3 space-y-1" aria-label="Failed checks">
                    {t.checks
                      .filter((k) => !k.passed)
                      .map((k, i) => (
                        <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                          <Badge kind="fail">{k.name}</Badge>
                          <span className="text-muted">{k.detail}</span>
                        </li>
                      ))}
                  </ul>
                ) : null}
                <Timeline input={c.input} trial={t} />
              </div>
            </details>
          </Card>
        ))}
      </div>
    </>
  );
}
