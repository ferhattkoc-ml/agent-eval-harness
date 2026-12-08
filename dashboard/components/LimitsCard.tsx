"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Limits } from "@/lib/config";

export type LimitsText = {
  title: string; hint: string; perModel: string; perJob: string; monthly: string; none: string; thisMonth: string;
  save: string; saving: string; saved: string; perModelHint: string; monthlyNote: string; readOnly: string;
};

const show = (n: number | null) => (n === null ? "" : String(n));

export default function LimitsCard({ initial, spent, text, readOnly }: { initial: Limits; spent: number; text: LimitsText; readOnly: boolean }) {
  const router = useRouter();
  const [v, setV] = useState({ per_model_max: show(initial.per_model_max), per_job_max: show(initial.per_job_max), monthly_max: show(initial.monthly_max) });
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");

  const save = async () => {
    setState("saving");
    setError("");
    try {
      const res = await fetch("/api/limits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? String(res.status));
      setState("saved");
      router.refresh(); // the Run form reads the same limits
    } catch (e) {
      setError(e instanceof Error ? e.message : "error");
      setState("idle");
    }
  };

  const monthly = Number(v.monthly_max);
  const pctUsed = monthly > 0 ? Math.min(100, (spent / monthly) * 100) : 0;
  const field = "min-h-10 w-full rounded-md border border-line bg-surface px-2 text-sm text-fg";
  const rows: [keyof typeof v, string][] = [
    ["per_model_max", text.perModel],
    ["per_job_max", text.perJob],
    ["monthly_max", text.monthly],
  ];

  return (
    <div>
      <h2 className="text-sm font-semibold">{text.title}</h2>
      <p className="text-xs text-subtle">{text.hint}</p>
      <div className="mt-3 grid gap-3">
        {rows.map(([k, label]) => (
          <label key={k} className="flex flex-col gap-1 text-xs font-medium text-muted">
            {label}
            <input
              inputMode="decimal"
              placeholder={text.none}
              value={v[k]}
              disabled={readOnly}
              onChange={(e) => {
                setV({ ...v, [k]: e.target.value });
                setState("idle");
              }}
              className={field}
            />
            {k === "per_model_max" ? <span className="font-normal text-subtle">{text.perModelHint}</span> : null}
          </label>
        ))}
      </div>
      <div className="mt-3">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-muted">{text.thisMonth}</span>
          <span className="num font-mono font-semibold">
            ${spent.toFixed(2)}
            {monthly > 0 ? <span className="font-normal text-subtle"> / ${monthly.toFixed(2)}</span> : null}
          </span>
        </div>
        {monthly > 0 ? (
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round(pctUsed)} aria-valuemin={0} aria-valuemax={100} aria-label={text.thisMonth}>
            <div className={`h-full ${pctUsed >= 90 ? "bg-fail" : pctUsed >= 70 ? "bg-warn" : "bg-fg"}`} style={{ width: `${pctUsed}%` }} />
          </div>
        ) : null}
        <p className="mt-1 text-[11px] text-subtle">{text.monthlyNote}</p>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-fail">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={readOnly || state === "saving"}
          className="inline-flex min-h-10 items-center rounded-md border border-line px-4 text-sm font-medium hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {state === "saving" ? text.saving : text.save}
        </button>
        {state === "saved" ? <span className="text-xs text-pass">{text.saved}</span> : null}
        {readOnly ? <span className="text-xs text-subtle">{text.readOnly}</span> : null}
      </div>
    </div>
  );
}
