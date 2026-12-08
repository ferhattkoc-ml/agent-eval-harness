"use client";

import { ChevronRight, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "./ui";
import type { Dict } from "@/lib/i18n";
import type { Limits, ProfileView } from "@/lib/config";

export type RunFormText = {
  suite: string; model: string; trials: string; workers: string; budget: string; budgetHint: string; noLimit: string; noLimitWarn: string;
  needBudget: string; estimate: string; estimateUnknown: string; estimateNote: string; start: string; starting: string; readOnly: string;
  keySet: string; keyMissing: string; noKey: string; priceNotSet: string; ready: string; notReady: string; perK: string; pickModel: string;
  kindMock: string; kindApi: string; kindAgent: string; problemKey: string; problemModel: string;
  priceChecked: string; priceStale: string; priceNote: string; priceSource: string;
  pickMany: string; startMany: string; budgetEach: string; humanApproval: string; humanApprovalHint: string; notReadyGroup: string; priceDetails: string;
};

type Props = {
  suites: { id: string; label: string }[]; profiles: ProfileView[]; text: RunFormText; readOnly: boolean;
  extra: Dict["runPage"]["form"]; limits: Limits; monthSpent: number;
};

const OTHER = "__other";
const AGENT_DEFAULT = "__agent_default";
const MODEL_NAME = /^[\w.:/@+-]{1,100}$/;
const NEEDS_NAME = "model name is not set";
type Pick = { sel: string; model: string; pin: string; pout: string };
const usd = (n: number) => (n >= 1 ? n.toFixed(2) : String(Number(n.toFixed(4))));

export default function RunForm({ suites, profiles, text, readOnly, extra, limits, monthSpent }: Props) {
  const router = useRouter();
  const [suite, setSuite] = useState(suites[0]?.id ?? "");
  const [picked, setPicked] = useState<string[]>(() => {
    const first = profiles.find((p) => !p.problem)?.id;
    return first ? [first] : [];
  });
  const [trials, setTrials] = useState(3);
  const [workers, setWorkers] = useState(1);
  const [budget, setBudget] = useState("");
  const [total, setTotal] = useState("");
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [noLimit, setNoLimit] = useState(false);
  const [human, setHuman] = useState(false);
  const [estimate, setEstimate] = useState<{ cost: number | null; basis: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const chosen = profiles.filter((p) => picked.includes(p.id));
  const needsBudget = chosen.some((p) => p.kind !== "mock");
  const budgetNum = budget.trim() === "" ? null : Number(budget);
  const budgetOk = budgetNum === null || (Number.isFinite(budgetNum) && budgetNum > 0);
  const totalNum = total.trim() === "" ? null : Number(total);
  const totalOk = totalNum === null || (Number.isFinite(totalNum) && totalNum > 0);
  const anyCeiling = limits.per_model_max !== null || limits.per_job_max !== null || limits.monthly_max !== null;
  const capApplies = budgetNum !== null || totalNum !== null || anyCeiling;
  const monthLeft = limits.monthly_max === null ? null : Math.max(0, limits.monthly_max - monthSpent);
  const uncappable = chosen.some((p) => p.kind === "agent" && p.agent !== "claude-code"); // reports no cost: no dollar limit can hold
  const fixable = (p: ProfileView) => p.problem === NEEDS_NAME;
  const usable = (p: ProfileView) => !p.problem || fixable(p);

  const pickOf = (p: ProfileView): Pick => picks[p.id] ?? { sel: fixable(p) ? OTHER : "", model: "", pin: "", pout: "" };
  const setPick = (p: ProfileView, patch: Partial<Pick>) => setPicks((cur) => ({ ...cur, [p.id]: { ...pickOf(p), ...patch } }));
  /** Other models of the same provider that the config already knows the price of. */
  const siblings = (p: ProfileView) =>
    p.kind !== "api" ? [] : profiles.filter((x) => x.kind === "api" && x.provider === p.provider && x.model && x.model !== "SET_ME" && x.priced);

  /** What this profile will really run: the model and its prices (USD per 1,000 tokens), or why it cannot run yet. */
  const resolve = (p: ProfileView): { model: string; pin: number | null; pout: number | null; override: { model?: string; price_in?: number; price_out?: number } | null; ok: boolean } => {
    const k = pickOf(p);
    const num = (v: string) => (v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) / 1000 : null);
    if (p.kind === "mock") return { model: "", pin: null, pout: null, override: null, ok: true };
    if (p.kind === "agent") {
      if (k.sel === AGENT_DEFAULT) return { model: "", pin: null, pout: null, override: { model: "" }, ok: true };
      if (k.sel === OTHER) return { model: k.model.trim(), pin: null, pout: null, override: { model: k.model.trim() }, ok: MODEL_NAME.test(k.model.trim()) };
      if (k.sel) return { model: k.sel, pin: null, pout: null, override: { model: k.sel }, ok: true };
      return { model: p.model && p.model !== p.agent ? p.model : "", pin: null, pout: null, override: null, ok: true };
    }
    if (k.sel === OTHER) {
      const pin = num(k.pin), pout = num(k.pout);
      const name = k.model.trim();
      const priced = pin !== null && pout !== null;
      return { model: name, pin, pout, override: { model: name, ...(priced ? { price_in: pin, price_out: pout } : {}) }, ok: MODEL_NAME.test(name) && (priced || !capApplies) };
    }
    const sib = k.sel ? siblings(p).find((x) => x.model === k.sel) : null;
    if (sib) return { model: sib.model as string, pin: sib.price_in, pout: sib.price_out, override: { model: sib.model as string, price_in: sib.price_in as number, price_out: sib.price_out as number }, ok: true };
    return { model: p.model ?? "", pin: p.price_in, pout: p.price_out, override: null, ok: !fixable(p) };
  };
  const resolved = chosen.map((p) => ({ p, r: resolve(p) }));
  const modelsOk = resolved.every(({ r }) => r.ok);
  const canStart = !readOnly && chosen.length > 0 && chosen.every(usable) && modelsOk && !!suite && budgetOk && totalOk && (!needsBudget || capApplies || noLimit) && (!uncappable || (noLimit && budgetNum === null)) && monthLeft !== 0 && !busy;

  useEffect(() => {
    if (chosen.length === 0 || !suite) return;
    const ctl = new AbortController();
    Promise.all(
      chosen.map((p) =>
        fetch(`/api/estimate?suite=${encodeURIComponent(suite)}&profile=${encodeURIComponent(p.id)}&trials=${trials}${priceQuery(p)}`, { signal: ctl.signal })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ),
    ).then((parts: ({ cost: number | null; basis: string } | null)[]) => {
      if (ctl.signal.aborted) return;
      const known = parts.every((x) => x && x.cost !== null);
      setEstimate({ cost: known ? parts.reduce((s, x) => s + (x?.cost ?? 0), 0) : null, basis: parts.find((x) => x)?.basis ?? "" });
    });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suite, picked.join(","), trials, JSON.stringify(picks)]);

  const priceQuery = (p: ProfileView) => {
    const r = resolve(p);
    return r.pin !== null && r.pout !== null && p.kind === "api" ? `&price_in=${r.pin}&price_out=${r.pout}` : "";
  };
  const problemText = (p: ProfileView) => (p.problem?.includes("model name") ? text.problemModel : p.problem?.includes("is not set") ? `${p.key_env}: ${text.problemKey}` : (p.problem ?? ""));
  const kindText = (k: ProfileView["kind"]) => (k === "mock" ? text.kindMock : k === "api" ? text.kindApi : text.kindAgent);

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          suite, profiles: picked, trials, workers, maxCost: budgetNum, maxTotal: chosen.length > 1 ? totalNum : null,
          overrides: Object.fromEntries(resolved.filter(({ r }) => r.override).map(({ p, r }) => [p.id, r.override])),
          acceptNoLimit: noLimit && (uncappable || !capApplies), humanApproval: human,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? String(res.status));
      window.dispatchEvent(new Event("jobs-changed"));
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  };

  const field = "min-h-10 rounded-md border border-line bg-surface px-2 text-sm text-fg";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canStart) void start();
      }}
      className="grid gap-4"
    >
      <label className="flex max-w-sm flex-col gap-1 text-xs font-medium text-muted">
        {text.suite}
        <select value={suite} onChange={(e) => setSuite(e.target.value)} className={field}>
          {suites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="min-w-0">
        <legend className="mb-2 text-xs font-medium text-muted">
          {text.model} <span className="font-normal text-subtle">· {text.pickMany}</span>
        </legend>
        <div className="grid gap-3">
          {(["mock", "api", "agent"] as const).map((kind) => {
            const rows = profiles.filter((p) => p.kind === kind && usable(p));
            if (rows.length === 0) return null;
            return (
              <div key={kind}>
                <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-subtle">{kindText(kind)}</p>
                <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
                  {rows.map((p) => {
                    const checked = picked.includes(p.id);
                    const stale = !!p.price_checked && Date.now() - Date.parse(p.price_checked) > 30 * 86400000;
                    return (
                      <li key={p.id}>
                        <label className={`flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-surface-2 ${checked ? "bg-surface-2" : ""}`}>
                          <input
                            type="checkbox"
                            name="profile"
                            value={p.id}
                            checked={checked}
                            onChange={() => setPicked((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : cur.length >= 6 ? cur : [...cur, p.id]))}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{p.label}</span>
                            {p.model ? <span className="block truncate font-mono text-[11px] text-subtle">{p.model}</span> : null}
                          </span>
                          {fixable(p) ? <Badge kind="warn">{extra.needsName}</Badge> : null}
                          {stale ? <Badge kind="warn">{text.priceStale}</Badge> : null}
                          {p.kind === "api" && !p.priced ? <Badge kind="warn">{text.priceNotSet}</Badge> : null}
                          {p.priced && p.kind !== "mock" ? (
                            <span className="num shrink-0 font-mono text-[11px] text-muted" title={text.perK}>
                              ${p.price_in} / ${p.price_out}
                            </span>
                          ) : null}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>

        {profiles.some((p) => !usable(p)) ? (
          <details className="group mt-3 text-sm">
            <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted hover:text-fg">
              <ChevronRight aria-hidden size={14} className="transition-transform group-open:rotate-90" />{text.notReadyGroup.replace("{n}", String(profiles.filter((p) => !usable(p)).length))}</summary>
            <ul className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line opacity-80">
              {profiles
                .filter((p) => !usable(p))
                .map((p) => (
                  <li key={p.id} className="flex min-h-11 items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate">{p.label}</span>
                    <span className="shrink-0 text-xs text-fail">{problemText(p)}</span>
                  </li>
                ))}
            </ul>
          </details>
        ) : null}

        {profiles.some((p) => p.price_checked || p.price_note) ? (
          <details className="group mt-2 text-xs text-subtle">
            <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-muted hover:text-fg">
              <ChevronRight aria-hidden size={14} className="transition-transform group-open:rotate-90" />{text.priceDetails}</summary>
            <ul className="mt-2 grid gap-2">
              {profiles
                .filter((p) => p.price_checked || p.price_note)
                .map((p) => (
                  <li key={p.id}>
                    <span className="font-medium text-muted">{p.label}</span>
                    {p.price_checked ? <span> · {text.priceChecked} {p.price_checked}</span> : null}
                    {p.price_source ? (
                      <>
                        {" · "}
                        <a href={p.price_source} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-fg">
                          {text.priceSource}
                        </a>
                      </>
                    ) : null}
                    {p.price_note ? <span className="block">{p.price_note}</span> : null}
                  </li>
                ))}
            </ul>
          </details>
        ) : null}
      </fieldset>

      {chosen.some((p) => p.kind !== "mock") ? (
        <section aria-label={extra.pickedTitle} className="grid gap-2">
          <h3 className="text-xs font-medium text-muted">{extra.pickedTitle}</h3>
          {resolved
            .filter(({ p }) => p.kind !== "mock")
            .map(({ p, r }) => {
              const k = pickOf(p);
              const known = p.kind === "agent" ? p.agent_models : siblings(p).map((x) => x.model as string);
              const first = p.kind === "agent" ? (p.model && p.model !== p.agent ? p.model : "") : (p.model && p.model !== "SET_ME" ? p.model : "");
              const options = [...new Set([...(first ? [first] : []), ...known])];
              const selectValue = k.sel === "" ? (first || (p.kind === "agent" ? "" : OTHER)) : k.sel;
              const otherShown = k.sel === OTHER || (p.kind === "api" && !first && k.sel === "");
              return (
                <details key={p.id} open={otherShown || undefined} className="group rounded-lg border border-line">
                  <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                    <ChevronRight aria-hidden size={14} className="shrink-0 text-muted transition-transform group-open:rotate-90" />
                    <span className="font-medium">{p.label}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-subtle">
                      {p.provider ? `${p.provider} · ` : p.agent ? `${p.agent} · ` : ""}
                      {r.model || (p.kind === "agent" ? extra.agentDefault : "—")}
                      {p.kind === "api" && r.pin !== null && r.pout !== null ? ` · $${usd(r.pin * 1000)} / $${usd(r.pout * 1000)} ${extra.perM}` : ""}
                      {p.reasoning ? ` · ${extra.reasoning}: ${p.reasoning}` : ""}
                    </span>
                  </summary>
                  <div className="border-t border-line px-3 pb-3 pt-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <label className="flex items-center gap-2 text-xs text-muted">
                      {extra.which}
                      <select
                        value={selectValue}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPick(p, { sel: v === first && p.kind === "api" ? "" : v });
                        }}
                        className="min-h-10 max-w-[16rem] rounded-md border border-line bg-surface px-2 font-mono text-xs text-fg"
                      >
                        {p.kind === "agent" ? <option value={AGENT_DEFAULT}>{extra.agentDefault}</option> : null}
                        {options.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                        <option value={OTHER}>{extra.other}</option>
                      </select>
                    </label>
                  </div>
                  {otherShown ? (
                    <div className="mt-3 flex flex-wrap items-end gap-3">
                      <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                        {extra.modelName}
                        <input value={k.model} onChange={(e) => setPick(p, { sel: OTHER, model: e.target.value })} placeholder="deepseek-v4-pro" spellCheck={false} className={`${field} w-56 font-mono`} />
                      </label>
                      {p.kind === "api" ? (
                        <>
                          <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                            {extra.priceIn}
                            <input inputMode="decimal" value={k.pin} onChange={(e) => setPick(p, { sel: OTHER, pin: e.target.value })} placeholder="0.30" className={`${field} w-40`} />
                          </label>
                          <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                            {extra.priceOut}
                            <input inputMode="decimal" value={k.pout} onChange={(e) => setPick(p, { sel: OTHER, pout: e.target.value })} placeholder="1.20" className={`${field} w-40`} />
                          </label>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                  {otherShown && p.kind === "api" ? <p className="mt-1 text-[11px] text-subtle">{extra.priceHint}</p> : null}
                  {p.kind === "agent" ? <p className="mt-2 text-[11px] text-subtle">{p.agent === "claude-code" ? extra.agentCost : extra.agentNoCost}</p> : null}
                  </div>
                </details>
              );
            })}
        </section>
      ) : null}

      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          {text.trials}
          <input type="number" min={1} max={100} value={trials} onChange={(e) => setTrials(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} className={`${field} w-28`} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          {text.workers}
          <input type="number" min={1} max={8} value={workers} onChange={(e) => setWorkers(Math.max(1, Math.min(8, Number(e.target.value) || 1)))} className={`${field} w-28`} />
        </label>
        {needsBudget ? (
          <label className="flex flex-col gap-1 text-xs font-medium text-muted">
            {chosen.length > 1 ? `${text.budget} (${text.budgetEach})` : text.budget}
            <input
              id="budget"
              inputMode="decimal"
              placeholder="0.50"
              value={budget}
              onChange={(e) => {
                setBudget(e.target.value);
                if (e.target.value.trim() !== "") setNoLimit(false);
              }}
              aria-describedby="budget-hint"
              className={`${field} w-40`}
            />
          </label>
        ) : null}
        {needsBudget && chosen.length > 1 ? (
          <label className="flex flex-col gap-1 text-xs font-medium text-muted">
            {extra.totalBudget}
            <input inputMode="decimal" placeholder="1.50" value={total} onChange={(e) => setTotal(e.target.value)} className={`${field} w-40`} />
          </label>
        ) : null}
      </div>
      {needsBudget ? (
        <p id="budget-hint" className="-mt-2 text-[11px] text-subtle">
          {[
            text.budgetHint,
            limits.per_model_max !== null ? (budgetNum === null ? extra.defaultCap.replace("{n}", `$${usd(limits.per_model_max)}`) : budgetNum > limits.per_model_max ? extra.ceiling.replace("{n}", `$${usd(limits.per_model_max)}`) : "") : "",
          ].filter(Boolean).join(" ")}
          {monthLeft !== null ? <span className={monthLeft === 0 ? "text-fail" : ""}> {monthLeft === 0 ? extra.monthUsed : extra.monthLeft.replace("{n}", `$${usd(monthLeft)}`)}</span> : null}
        </p>
      ) : null}

      <div className="grid gap-2 text-sm">
        {needsBudget && (uncappable || !capApplies) ? (
          <label className="flex items-start gap-2 text-muted">
            <input type="checkbox" className="mt-1" checked={noLimit} onChange={(e) => setNoLimit(e.target.checked)} />
            {uncappable ? extra.uncapped : text.noLimit}
          </label>
        ) : null}
        {uncappable && budgetNum !== null ? <p className="text-xs text-warn">{extra.uncappedBudget}</p> : null}
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={human} onChange={(e) => setHuman(e.target.checked)} />
          <span>
            {text.humanApproval}
            <span className="block text-[11px] text-subtle">{text.humanApprovalHint}</span>
          </span>
        </label>
        {needsBudget && !capApplies && !noLimit ? <p className="text-xs text-warn">{text.needBudget}</p> : null}
        {needsBudget && noLimit && (!capApplies || uncappable) ? <p className="text-xs text-warn">{text.noLimitWarn}</p> : null}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-fail">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4">
        <button
          type="submit"
          disabled={!canStart}
          className="inline-flex min-h-10 items-center gap-2 rounded-md bg-fg px-4 text-sm font-medium text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Play aria-hidden size={14} />
          {busy ? text.starting : chosen.length > 1 ? text.startMany.replace("{n}", String(chosen.length)) : text.start}
        </button>
        <span className="text-sm" title={text.estimateNote}>
          <span className="text-xs font-medium text-subtle">{text.estimate}: </span>
          <span className="num font-mono font-semibold">{estimate?.cost === null || estimate === null ? text.estimateUnknown : `$${estimate.cost.toFixed(4)}`}</span>
        </span>
        {readOnly ? <span className="text-xs text-subtle">{text.readOnly}</span> : null}
        {chosen.length === 0 ? <span className="text-xs text-subtle">{text.pickModel}</span> : null}
      </div>
    </form>
  );
}
