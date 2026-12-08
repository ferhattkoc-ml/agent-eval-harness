import { Card, Empty, PageTitle } from "@/components/ui";
import { listRuns } from "@/lib/runs";
import { RunRows } from "../page";

export const dynamic = "force-dynamic";

export default async function Runs() {
  const runs = (await listRuns()).reverse();
  return (
    <>
      <PageTitle title="Runs" sub={`${runs.length} saved run records`} />
      {runs.length === 0 ? (
        <Empty title="No runs yet">Save runs with the --save-run flag.</Empty>
      ) : (
        <Card className="overflow-hidden">
          <RunRows runs={runs} />
        </Card>
      )}
    </>
  );
}
