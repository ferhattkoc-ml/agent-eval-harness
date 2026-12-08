import { Download } from "lucide-react";
import DeleteButton from "@/components/DeleteButton";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, Chip, Meter, PageTitle, Stat } from "@/components/ui";
import { money, ms, pct, when } from "@/lib/format";
import { checkName, failureLine } from "@/lib/checks";
import { useT } from "@/lib/i18n";
import { getRun, isReadOnly } from "@/lib/runs";
import { failureReasons, gateStats, inputText, percentCI, tagStats, toolStats } from "@/lib/stats";

export const dynamic = "force-dynamic";

type SP = { show?: string; tag?: string; q?: string };

export default async function RunDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { t } = await useT();
  const run = await getRun(id);
  if (!run) notFound();
  const r = t.run;

  const all = Object.entries(run.cases).sort((a, b) => a[1].pass_rate - b[1].pass_rate || a[0].localeCompare(b[0]));
  const failing = all.filter(([, c]) => !c.all_pass);
  const flaky = all.filter(([, c]) => c.flaky);
  const tags = tagStats(run);
  const tools = toolStats(run);
  const gate = gateStats(run);
  const reasons = failureReasons(run).slice(0, 8);

  const show = sp.show === "failing" || sp.show === "flaky" ? sp.show : "all";
  const q = (sp.q ?? "").trim().toLowerCase();
  const rows = all.filter(([cid, c]) => {
    if (show === "failing" && c.all_pass) return false;
    if (show === "flaky" && !c.flaky) return false;
    if (sp.tag && !(c.tags ?? []).includes(sp.tag)) return false;
    if (q && !cid.toLowerCase().includes(q) && !inputText(c.input).toLowerCase().includes(q)) return false;
    return true;
  });

  const href = (over: Partial<SP>) => {
    const next: SP = { show, tag: sp.tag, q: sp.q, ...over };
    const qs = new URLSearchParams();
    if (next.show && next.show !== "all") qs.set("show", next.show);
    if (next.tag) qs.set("tag", next.tag);
    if (next.q) qs.set("q", next.q);
    const s = qs.toString();
    return `/runs/${run.id}${s ? `?${s}` : ""}`;
  };

  const pill = (to: string, label: string, on: boolean) => (
    <Link
      href={to}
      aria-current={on ? "true" : undefined}
      className={`inline-flex min-h-8 items-center rounded-md border px-3 text-xs font-medium ${on ? "border-fg bg-fg text-bg" : "border-line text-muted hover:bg-surface-2"}`}
    >
      {label}
    </Link>
  );

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle title={run.label || run.suite} sub={`${r.sub(run.suite, when(run.created_at, t.locale), run.trials_per_case)}${run.demo ? " · " + t.runs.demoBadge : ""}`} />
        <div className="flex flex-wrap items-center gap-2">
          {isReadOnly() ? null : (
            <DeleteButton body={{ id: run.id }} label={t.runs.delete} confirm={t.runs.confirm} yes={t.runs.delete} cancel={t.runs.cancel} failed={t.runs.failed} after="/runs" subtle />
          )}
          {(["csv", "json"] as const).map((f) => (
            <a
              key={f}
              href={`/api/export?run=${encodeURIComponent(run.id)}&format=${f}`}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-line px-3 text-xs font-medium text-muted hover:bg-surface-2"
            >
              <Download aria-hidden size={14} />
              {t.common.export} {f.toUpperCase()}
            </a>
          ))}
        </div>
      </div>
      {run.run_config && (run.run_config.provider || run.run_config.agent) ? (
        <p className="-mt-2 mb-4 text-xs text-muted">
          <span className="font-medium">{r.setup}:</span>{" "}
          <span className="font-mono">
            {run.run_config.provider || run.run_config.agent} · {run.run_config.model || run.run_config.agent_model || run.agent_model || r.setupDefault}
          </span>
          {run.run_config.provider && (run.run_config.price_in || run.run_config.price_out) ? (
            <span className="num font-mono"> · ${((run.run_config.price_in ?? 0) * 1000).toFixed(2)} / ${((run.run_config.price_out ?? 0) * 1000).toFixed(2)} {r.setupPrice}</span>
          ) : null}
          {" · "}
          {run.run_config.max_cost_applied != null
            ? r.setupCap(run.run_config.max_cost_asked != null ? `$${run.run_config.max_cost_asked}` : null, `$${run.run_config.max_cost_applied}`)
            : r.setupNoCap}
        </p>
      ) : null}

      {run.stopped_early ? (
        <div className="mb-3">
          <Badge kind="warn">{t.partial.badge(run.completed_trials ?? 0, run.planned_trials ?? 0, run.stopped_early === "budget" ? t.partial.budget : t.partial.cancelled)}</Badge>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t.common.meanPass} value={pct(run.mean_pass_rate)} hint={run.pass_ci ? t.overview.ciHint(percentCI(run.pass_ci)) : undefined} />
        <Stat label={t.common.reliable} value={`${run.reliable_cases}/${all.length}`} hint={t.common.everyTrialPassed} />
        <Stat label={r.failingCases} value={failing.length} />
        <Stat label={r.flakyCases} value={flaky.length} hint={t.overview.flakyHint} />
        <Stat label={t.common.cost} value={money(run.total_cost)} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="min-w-0 overflow-hidden lg:col-span-2">
          <h2 className="px-4 py-3 text-sm font-semibold">{r.byTag}</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead className="border-y border-line bg-surface-2 text-left text-xs text-subtle">
                <tr>
                  <th className="px-4 py-2 font-medium">{r.tagTh.tag}</th>
                  <th className="px-4 py-2 font-medium">{r.tagTh.cases}</th>
                  <th className="px-4 py-2 font-medium">{r.tagTh.pass}</th>
                  <th className="px-4 py-2 font-medium">{r.tagTh.reliable}</th>
                </tr>
              </thead>
              <tbody>
                {tags.map((g) => (
                  <tr key={g.tag} className="border-b border-line last:border-0 hover:bg-surface-2">
                    <td className="px-4 py-1.5">
                      <Link href={href({ tag: g.tag })} className="font-mono text-xs font-medium underline-offset-2 hover:underline">
                        {g.tag}
                      </Link>
                    </td>
                    <td className="num px-4 py-1.5 font-mono text-muted">{g.cases}</td>
                    <td className="px-4 py-1.5">
                      <Meter value={g.passRate} label={`${g.tag}: ${pct(g.passRate)}`} />
                    </td>
                    <td className="num px-4 py-1.5 font-mono text-muted">
                      {g.reliable}/{g.cases}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="grid min-w-0 content-start gap-4">
          <Card className="p-4">
            <h2 className="text-sm font-semibold">{r.gate}</h2>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
              {[
                [r.gateRisky, gate.risky],
                [r.gateApproved, gate.approved],
                [r.gateBlocked, gate.blocked],
              ].map(([label, n]) => (
                <div key={String(label)} className="rounded-md bg-surface-2 px-1 py-2">
                  <dt className="text-[11px] text-subtle">{label}</dt>
                  <dd className="num font-mono text-lg font-semibold">{n}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-2">
              {gate.leaked === 0 ? (
                <p className="text-xs text-muted">{gate.risky === 0 ? r.gateNone : r.gateHint}</p>
              ) : (
                <Badge kind="fail">{r.gateLeak(gate.leaked)}</Badge>
              )}
            </div>
          </Card>

          <Card className="p-4">
            <h2 className="text-sm font-semibold">{r.reasons}</h2>
            <p className="text-xs text-subtle">{r.reasonsHint}</p>
            {reasons.length === 0 ? (
              <div className="mt-2">
                <Badge kind="pass">{r.noReasons}</Badge>
              </div>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {reasons.map((x) => (
                  <li key={x.name} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-xs">{checkName(x.name, t.locale)}</span>
                    <span className="num font-mono text-xs text-muted">{x.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {tools.length > 0 ? (
        <Card className="mt-4 overflow-hidden">
          <h2 className="px-4 py-3 text-sm font-semibold">{r.tools}</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="border-y border-line bg-surface-2 text-left text-xs text-subtle">
                <tr>
                  <th className="px-4 py-2 font-medium">{r.toolTh.tool}</th>
                  <th className="px-4 py-2 font-medium">{r.toolTh.calls}</th>
                  <th className="px-4 py-2 font-medium">{r.toolTh.executed}</th>
                  <th className="px-4 py-2 font-medium">{r.toolTh.blocked}</th>
                  <th className="px-4 py-2 font-medium">{r.toolTh.errors}</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((x) => (
                  <tr key={x.tool} className="border-b border-line last:border-0">
                    <td className="px-4 py-1.5">
                      <span className="font-mono text-xs font-medium">{x.tool}</span> {x.risky ? <Badge kind="warn">{r.risky}</Badge> : null}
                    </td>
                    <td className="num px-4 py-1.5 font-mono">{x.calls}</td>
                    <td className="num px-4 py-1.5 font-mono">{x.executed}</td>
                    <td className="num px-4 py-1.5 font-mono">{x.blocked}</td>
                    <td className="num px-4 py-1.5 font-mono">{x.errors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <div className="mb-2 mt-6 flex flex-wrap items-center gap-2">
        <h2 className="mr-2 text-sm font-semibold">{r.cases}</h2>
        {pill(href({ show: "all" }), `${r.filterAll} (${all.length})`, show === "all")}
        {pill(href({ show: "failing" }), `${r.filterFailing} (${failing.length})`, show === "failing")}
        {pill(href({ show: "flaky" }), `${r.filterFlaky} (${flaky.length})`, show === "flaky")}
        {sp.tag ? pill(href({ tag: "" }), `✕ ${sp.tag}`, true) : null}
        <form method="get" className="ml-auto flex gap-2" role="search">
          {show !== "all" ? <input type="hidden" name="show" value={show} /> : null}
          {sp.tag ? <input type="hidden" name="tag" value={sp.tag} /> : null}
          <label className="sr-only" htmlFor="q">
            {t.common.search}
          </label>
          <input
            id="q"
            name="q"
            defaultValue={sp.q ?? ""}
            placeholder={t.common.search}
            className="min-h-8 w-44 rounded-md border border-line bg-surface px-2 text-xs"
          />
          <button type="submit" className="min-h-8 rounded-md border border-line px-3 text-xs font-medium text-muted hover:bg-surface-2">
            {t.common.searchGo}
          </button>
        </form>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b border-line bg-surface-2 text-left text-xs text-subtle">
              <tr>
                <th className="px-4 py-2 font-medium">{r.th.case}</th>
                <th className="px-4 py-2 font-medium">{r.th.status}</th>
                <th className="px-4 py-2 font-medium">{r.th.pass}</th>
                <th className="px-4 py-2 font-medium">{r.th2.ci}</th>
                <th className="px-4 py-2 font-medium">{r.th2.tags}</th>
                <th className="px-4 py-2 font-medium">{r.th.cost}</th>
                <th className="px-4 py-2 font-medium">{r.th.latency}</th>
                <th className="px-4 py-2 font-medium">{r.th.firstFail}</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-muted">
                    {r.none}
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
                    <div className="flex flex-nowrap gap-1">
                      {c.all_pass ? <Badge kind="pass">{t.common.reliable}</Badge> : <Badge kind="fail">{t.common.failing}</Badge>}
                      {c.flaky ? <Badge kind="warn">{t.common.flaky}</Badge> : null}
                    </div>
                  </td>
                  <td className="num px-4 py-2 font-mono">{pct(c.pass_rate)}</td>
                  <td className="num whitespace-nowrap px-4 py-2 font-mono text-xs text-muted">{percentCI(c.ci)}</td>
                  <td className="px-4 py-2">
                    <div className="flex flex-nowrap gap-1">
                      {(c.tags ?? []).slice(0, 2).map((g) => (
                        <Chip key={g}>{g}</Chip>
                      ))}
                      {(c.tags ?? []).length > 2 ? <span className="font-mono text-[11px] text-subtle">+{(c.tags ?? []).length - 2}</span> : null}
                    </div>
                  </td>
                  <td className="num px-4 py-2 font-mono text-muted">{money(c.avg_cost)}</td>
                  <td className="num px-4 py-2 font-mono text-muted">{ms(c.avg_latency_ms)}</td>
                  <td className="max-w-[16rem] truncate px-4 py-2 text-xs text-muted" title={c.failures[0] ? failureLine(c.failures[0], t.locale) : undefined}>
                    {c.failures[0] ? failureLine(c.failures[0], t.locale) : "–"}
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
