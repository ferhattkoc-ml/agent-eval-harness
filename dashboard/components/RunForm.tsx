"use client";

import { Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "./ui";
import type { ProfileView } from "@/lib/config";

export type RunFormText = {
  suite: string; model: string; trials: string; workers: string; budget: string; budgetHint: string; noLimit: string; noLimitWarn: string;
  needBudget: string; estimate: string; estimateUnknown: string; estimateNote: string; start: string; starting: string; readOnly: string;
  keySet: string; keyMissing: string; noKey: string; priceNotSet: string; ready: string; notReady: string; perK: string; pickModel: string;
  kindMock: string; kindApi: string; kindAgent: string; problemKey: string; problemModel: string;
  priceChecked: string; priceStale: string; priceNote: string; priceSource: string;
  pickMany: string; startMany: string; budgetEach: string; humanApproval: string; humanApprovalHint: string;
};

type Props = { suites: { id: string; label: string }[]; profiles: ProfileView[]; text: RunFormText; readOnly: boolean };

export default function RunForm({ suites, profiles, text, readOnly }: Props) {
  const router = useRouter();
  const [suite, setSuite] = useState(suites[0]?.id ?? "");
  const [picked, setPicked] = useState<string[]>(() => {
    const first = profiles.find((p) => !p.problem)?.id;
    return first ? [first] : [];
  });
  const [trials, setTrials] = useState(3);
  const [workers, setWorkers] = useState(1);
  const [budget, setBudget] = useState("");
  const [noLimit, setNoLimit] = useState(false);
  const [human, setHuman] = useState(false);
  const [estimate, setEstimate] = useState<{ cost: number | null; basis: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const chosen = profiles.filter((p) => picked.includes(p.id));
  const needsBudget = chosen.some((p) => p.kind !== "mock");
  const budgetNum = budget.trim() === "" ? null : Number(budget);
  const budgetOk = budgetNum === null || (Number.isFinite(budgetNum) && budgetNum > 0);
  const canStart = !readOnly && chosen.length > 0 && chosen.every((p) => !p.problem) && !!suite && budgetOk && (!needsBudget || budgetNum !== null || noLimit) && !busy;

  useEffect(() => {
    if (chosen.length === 0 || !suite) return;
    const ctl = new AbortController();
    Promise.all(
      chosen.map((p) =>
        fetch(`/api/estimate?suite=${encodeURIComponent(suite)}&profile=${encodeURIComponent(p.id)}&trials=${trials}`, { signal: ctl.signal })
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
  }, [suite, picked.join(","), trials]);

  const problemText = (p: ProfileView) => (p.problem?.includes("model name") ? text.problemModel : p.problem?.includes("is not set") ? `${p.key_env}: ${text.problemKey}` : (p.problem ?? ""));
  const kindText = (k: ProfileView["kind"]) => (k === "mock" ? text.kindMock : k === "api" ? text.kindApi : text.kindAgent);

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ suite, profiles: picked, trials, workers, maxCost: budgetNum, acceptNoLimit: noLimit && budgetNum === null, humanApproval: human }),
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
        <legend className="mb-1 text-xs font-medium text-muted">
          {text.model} <span className="font-normal text-subtle">· {text.pickMany}</span>
        </legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {profiles.map((p) => {
            const checked = picked.includes(p.id);
            return (
              <label
                key={p.id}
                className={`flex gap-2 rounded-lg border p-3 text-sm ${p.problem ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-surface-2"} ${checked ? "border-fg bg-surface-2" : "border-line"}`}
              >
                <input
                  type="checkbox"
                  name="profile"
                  value={p.id}
                  checked={checked}
                  disabled={!!p.problem}
                  onChange={() => setPicked((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : cur.length >= 6 ? cur : [...cur, p.id]))}
                  className="mt-1"
                />
                <span className="min-w-0">
                  <span className="block font-medium">{p.label}</span>
                  <span className="block truncate font-mono text-xs text-subtle">
                    {kindText(p.kind)}
                    {p.model ? ` · ${p.model}` : ""}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {p.kind === "api" ? (p.key_set ? <Badge kind="pass">{text.keySet}</Badge> : <Badge kind="fail">{text.keyMissing}</Badge>) : <Badge kind="neutral">{text.noKey}</Badge>}
                    {p.kind !== "mock" ? (
                      p.priced ? (
                        <span className="num font-mono text-[11px] text-muted">
                          ${p.price_in} / ${p.price_out} {text.perK}
                        </span>
                      ) : p.kind === "api" ? (
                        <Badge kind="warn">{text.priceNotSet}</Badge>
                      ) : null
                    ) : null}
                  </span>
                  {p.price_checked ? (
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-subtle">
                      {text.priceChecked} {p.price_checked}
                      {Date.now() - Date.parse(p.price_checked) > 30 * 86400000 ? <Badge kind="warn">{text.priceStale}</Badge> : null}
                      {p.price_source ? (
                        <a href={p.price_source} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-fg">
                          {text.priceSource}
                        </a>
                      ) : null}
                    </span>
                  ) : null}
                  {p.price_note ? (
                    <details className="mt-1 text-[11px] text-subtle">
                      <summary className="cursor-pointer underline-offset-2 hover:text-fg hover:underline">{text.priceNote}</summary>
                      <span className="mt-1 block">{p.price_note}</span>
                    </details>
                  ) : null}
                  {p.problem ? <span className="mt-1 block text-xs text-fail">{problemText(p)}</span> : null}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-wrap gap-4">
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          {text.trials}
          <input type="number" min={1} max={100} value={trials} onChange={(e) => setTrials(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} className={`${field} w-28`} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          {text.workers}
          <input type="number" min={1} max={8} value={workers} onChange={(e) => setWorkers(Math.max(1, Math.min(8, Number(e.target.value) || 1)))} className={`${field} w-28`} />
        </label>
        {needsBudget ? (
          <div className="flex flex-col gap-1 text-xs font-medium text-muted">
            <label htmlFor="budget">{chosen.length > 1 ? `${text.budget} (${text.budgetEach})` : text.budget}</label>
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
              className={`${field} w-36`}
            />
            <span id="budget-hint" className="max-w-xs text-[11px] font-normal text-subtle">
              {text.budgetHint}
            </span>
            <label className="mt-1 flex items-center gap-1.5 font-normal text-muted">
              <input
                type="checkbox"
                checked={noLimit}
                disabled={budget.trim() !== ""}
                onChange={(e) => setNoLimit(e.target.checked)}
              />
              {text.noLimit}
            </label>
          </div>
        ) : null}
      </div>

      {needsBudget && budgetNum === null && !noLimit ? <p className="text-xs text-warn">{text.needBudget}</p> : null}
      {needsBudget && noLimit && budgetNum === null ? <p className="text-xs text-warn">{text.noLimitWarn}</p> : null}

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={human} onChange={(e) => setHuman(e.target.checked)} />
        <span>
          {text.humanApproval}
          <span className="block text-[11px] text-subtle">{text.humanApprovalHint}</span>
        </span>
      </label>

      <div className="rounded-lg border border-line bg-surface-2 p-3 text-sm">
        <span className="text-xs font-medium text-subtle">{text.estimate}: </span>
        <span className="num font-mono font-semibold">{estimate?.cost === null || estimate === null ? text.estimateUnknown : `$${estimate.cost.toFixed(4)}`}</span>
        {estimate ? <span className="ml-2 text-xs text-muted">({estimate.basis})</span> : null}
        <p className="mt-1 text-[11px] text-subtle">{text.estimateNote}</p>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-fail">
          {error}
        </p>
      ) : null}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={!canStart}
          className="inline-flex min-h-10 items-center gap-2 rounded-md bg-fg px-4 text-sm font-medium text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Play aria-hidden size={14} />
          {busy ? text.starting : chosen.length > 1 ? text.startMany.replace("{n}", String(chosen.length)) : text.start}
        </button>
        {readOnly ? <span className="text-xs text-subtle">{text.readOnly}</span> : null}
        {chosen.length === 0 ? <span className="text-xs text-subtle">{text.pickModel}</span> : null}
      </div>
    </form>
  );
}
