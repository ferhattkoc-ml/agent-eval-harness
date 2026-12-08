import RunRows from "@/components/RunRows";
import { Card, Empty, PageTitle } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { listRuns } from "@/lib/runs";

export const dynamic = "force-dynamic";

export default async function Runs() {
  const { t } = await useT();
  const runs = (await listRuns()).reverse();
  return (
    <>
      <PageTitle title={t.runs.title} sub={t.runs.sub(runs.length)} />
      {runs.length === 0 ? (
        <Empty title={t.runs.emptyTitle}>{t.runs.emptyBody}</Empty>
      ) : (
        <Card className="overflow-hidden">
          <RunRows runs={runs} t={t} />
        </Card>
      )}
    </>
  );
}
