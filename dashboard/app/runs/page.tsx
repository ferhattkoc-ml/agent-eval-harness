import DeleteButton from "@/components/DeleteButton";
import RunRows from "@/components/RunRows";
import { Card, Empty, PageTitle } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { isReadOnly, listRuns } from "@/lib/runs";

export const dynamic = "force-dynamic";

export default async function Runs() {
  const { t } = await useT();
  const runs = (await listRuns()).reverse();
  const demoCount = runs.filter((r) => r.demo).length;
  const readOnly = isReadOnly();
  const labels = { confirm: t.runs.confirm, yes: t.runs.delete, cancel: t.runs.cancel, failed: t.runs.failed };

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle title={t.runs.title} sub={t.runs.sub(runs.length)} />
        {readOnly ? (
          <p className="text-xs text-subtle">{t.runs.readOnly}</p>
        ) : demoCount > 0 ? (
          <div className="flex flex-col items-end gap-1">
            <DeleteButton body={{ demo: true }} label={t.runs.clearDemo(demoCount)} {...labels} />
            <p className="max-w-xs text-right text-[11px] text-subtle">{t.runs.clearDemoHint}</p>
          </div>
        ) : null}
      </div>
      {runs.length === 0 ? (
        <Empty title={t.runs.emptyTitle}>{t.runs.emptyBody}</Empty>
      ) : (
        <Card className="overflow-hidden">
          <RunRows
            runs={runs}
            t={t}
            actions={readOnly ? undefined : (r) => <DeleteButton body={{ id: r.id }} label={t.runs.delete} {...labels} subtle />}
          />
        </Card>
      )}
    </>
  );
}
