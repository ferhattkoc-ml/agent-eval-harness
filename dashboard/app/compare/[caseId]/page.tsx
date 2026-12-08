import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import Timeline from "@/components/Timeline";
import { Badge, Card, PageTitle } from "@/components/ui";
import { pct, when } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { getRun } from "@/lib/runs";
import type { Run } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Two runs side by side for one case: the first failing trial of each (or the first trial if none failed). */
export default async function CompareCase({
  params,
  searchParams,
}: {
  params: Promise<{ caseId: string }>;
  searchParams: Promise<{ a?: string; b?: string }>;
}) {
  const { caseId } = await params;
  const sp = await searchParams;
  const { t } = await useT();
  const cid = decodeURIComponent(caseId);
  const [a, b] = await Promise.all([getRun(sp.a ?? ""), getRun(sp.b ?? "")]);
  if (!a || !b) notFound();

  const side = (label: string, run: Run) => {
    const c = run.cases[cid];
    if (!c) {
      return (
        <Card className="min-w-0 p-4">
          <h2 className="text-sm font-semibold">{label}</h2>
          <p className="mt-2 text-sm text-muted">{t.compare.missing}</p>
        </Card>
      );
    }
    const trial = c.trials.find((x) => !x.passed) ?? c.trials[0];
    return (
      <Card className="min-w-0 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">{label}</h2>
          <span className="font-mono text-xs text-subtle">
            {run.label || run.suite} · {when(run.created_at, t.locale)}
          </span>
        </div>
        <p className="num mt-1 font-mono text-sm">{pct(c.pass_rate)}</p>
        <div className="mt-2 flex items-center gap-2">
          {trial.passed ? <Badge kind="pass">{t.common.passed}</Badge> : <Badge kind="fail">{t.common.failed}</Badge>}
          <span className="font-mono text-xs text-muted">seed {trial.seed}</span>
        </div>
        {!trial.passed ? (
          <ul className="mt-2 space-y-1" aria-label={t.caseDetail.failedChecks}>
            {trial.checks
              .filter((k) => !k.passed)
              .map((k, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge kind="fail">{k.name}</Badge>
                  <span className="text-muted">{k.detail}</span>
                </li>
              ))}
          </ul>
        ) : null}
        <Timeline input={c.input} trial={trial} t={t.trace} turnLabel={t.caseDetail.turn} locale={t.locale} />
      </Card>
    );
  };

  return (
    <>
      <Link href={`/compare?a=${a.id}&b=${b.id}`} className="mb-2 inline-flex min-h-8 items-center gap-1 text-xs text-subtle underline-offset-2 hover:text-fg hover:underline">
        <ArrowLeft aria-hidden size={14} />
        {t.compare.back}
      </Link>
      <PageTitle title={cid} sub={`${t.compare.caseTitle}. ${t.compare.caseHint}`} />
      <div className="grid gap-4 lg:grid-cols-2">
        {side(t.compare.baseline, a)}
        {side(t.compare.candidate, b)}
      </div>
    </>
  );
}
