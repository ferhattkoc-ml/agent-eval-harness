import JobList from "@/components/JobList";
import LimitsCard from "@/components/LimitsCard";
import RunForm from "@/components/RunForm";
import { Badge, Card, Empty, PageTitle } from "@/components/ui";
import { listProfiles, listSuites, readLimits } from "@/lib/config";
import { useT } from "@/lib/i18n";
import { listJobs } from "@/lib/jobs";
import { profileLabel, suiteLabel } from "@/lib/labels";
import { isReadOnly } from "@/lib/runs";
import { monthSpent } from "@/lib/spend";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function RunPage() {
  const { t } = await useT();
  const r = t.runPage;
  const [suites, profiles, jobs, limits, spent] = await Promise.all([listSuites(), listProfiles(), listJobs(), readLimits(), monthSpent()]);
  const readOnly = isReadOnly();

  if (suites.length === 0 || profiles.length === 0) {
    return (
      <>
        <PageTitle title={r.title} sub={r.sub} />
        <Empty title="agent-eval.config.json">{r.configHint}</Empty>
      </>
    );
  }

  // Which APIs have a key registered. Only the variable NAME and whether it is set: the value never reaches this page.
  const apis = [...new Map(profiles.filter((p) => p.key_env).map((p) => [p.key_env as string, p])).values()];

  return (
    <>
      <PageTitle title={r.title} sub={r.sub} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="min-w-0 p-4 lg:col-span-2">
          <RunForm
            suites={suites.map((s) => ({ id: s.id, label: suiteLabel(s.id, s.label, t.locale) }))}
            profiles={profiles.map((p) => ({ ...p, label: profileLabel(p.id, p.label, t.locale) }))}
            readOnly={readOnly}
            extra={r.form}
            limits={limits}
            monthSpent={spent}
            text={{
              suite: r.suite, model: r.model, trials: r.trials, workers: r.workers, budget: r.budget, budgetHint: r.budgetHint, noLimit: r.noLimit,
              noLimitWarn: r.noLimitWarn, needBudget: r.needBudget, estimate: r.estimate, estimateUnknown: r.estimateUnknown, estimateNote: r.estimateNote,
              start: r.start, starting: r.starting, readOnly: r.readOnly, keySet: r.keySet, keyMissing: r.keyMissing, noKey: r.noKey,
              priceNotSet: r.priceNotSet, ready: r.ready, notReady: r.notReady, perK: r.perM, pickModel: r.pickModel,
              kindMock: r.kinds.mock, kindApi: r.kinds.api, kindAgent: r.kinds.agent, problemKey: r.problemKey, problemModel: r.problemModel,
              priceChecked: r.priceChecked, priceStale: r.priceStale, priceNote: r.priceNote, priceSource: r.priceSource,
              notReadyGroup: r.notReadyGroup, priceDetails: r.priceDetails, pickMany: r.pickMany, startMany: r.startMany, budgetEach: r.budgetEach, humanApproval: r.humanApproval, humanApprovalHint: r.humanApprovalHint,
            }}
          />
        </Card>

        <div className="grid min-w-0 content-start gap-4">
          <Card className="p-4">
            <LimitsCard initial={limits} spent={spent} text={r.limits} readOnly={readOnly} />
          </Card>
          <Card className="p-4">
            <h2 className="text-sm font-semibold">{r.apis}</h2>
            <p className="text-xs text-subtle">{r.apisHint}</p>
            <ul className="mt-3 space-y-2">
              {apis.map((p) => (
                <li key={p.key_env} className="flex items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block text-sm">{p.provider}</span>
                    <span className="block truncate font-mono text-[11px] text-subtle">{p.key_env}</span>
                  </span>
                  {p.key_set ? <Badge kind="pass">{r.keySet}</Badge> : <Badge kind="neutral">{r.keyMissing}</Badge>}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] text-subtle">{r.configHint}</p>
          </Card>
        </div>
      </div>

      <h2 className="mb-2 mt-6 text-sm font-semibold">{r.jobs}</h2>
      <JobList
        initial={jobs}
        readOnly={readOnly}
        text={{
          jobs: r.jobs, noJobs: r.noJobs, cancel: r.cancel, remove: r.remove, open: r.open, spent: r.spent, limit: r.limit,
          trialsWord: r.progress(0, 0).replace("0/0 ", ""),
          running: r.states.running, done: r.states.done, budget: r.states.budget, cancelled: r.states.cancelled, failed: r.states.failed,
        }}
      />
    </>
  );
}
