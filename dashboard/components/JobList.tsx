"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "./ui";
import type { JobView } from "@/lib/jobs";

export type JobText = {
  jobs: string; noJobs: string; cancel: string; remove: string; open: string; spent: string; limit: string; trialsWord: string;
  running: string; done: string; budget: string; cancelled: string; failed: string;
};

const kind = (s: JobView["state"]) => (s === "done" ? "pass" : s === "running" ? "neutral" : s === "failed" ? "fail" : "warn");

/** Live list of runs started from the dashboard. Polls fast while something is running, slowly otherwise. */
export default function JobList({ initial, text, readOnly }: { initial: JobView[]; text: JobText; readOnly: boolean }) {
  const router = useRouter();
  const [jobs, setJobs] = useState(initial);

  const poll = useCallback(async () => {
    try {
      const res = await fetch("/api/jobs", { cache: "no-store" });
      if (res.ok) setJobs((await res.json()).jobs);
    } catch {
      /* keep the last known state */
    }
  }, []);

  const anyRunning = jobs.some((j) => j.state === "running");
  useEffect(() => {
    const t = setInterval(poll, anyRunning ? 1500 : 10000);
    const now = () => void poll();
    window.addEventListener("jobs-changed", now);
    return () => {
      clearInterval(t);
      window.removeEventListener("jobs-changed", now);
    };
  }, [anyRunning, poll]);

  // when a job finishes, refresh server data so the new run appears in lists
  const finished = jobs.filter((j) => j.state !== "running").length;
  useEffect(() => {
    router.refresh();
  }, [finished, router]);

  const act = async (id: string, remove: boolean) => {
    await fetch("/api/jobs", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, remove }) });
    void poll();
  };

  if (jobs.length === 0) return <p className="text-sm text-muted">{text.noJobs}</p>;

  return (
    <ul className="grid gap-2" aria-live="polite">
      {jobs.map((j) => {
        const pct = j.total > 0 ? Math.round((j.done / j.total) * 100) : 0;
        const label = text[j.state];
        return (
          <li key={j.id} className="rounded-lg border border-line bg-surface p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{j.label}</span>
              <Badge kind={kind(j.state)}>{label}</Badge>
              <span className="font-mono text-xs text-subtle">
                {j.suite} · {j.profile}
              </span>
              <span className="ml-auto flex items-center gap-2">
                {j.records.map((rec, i) => (
                  <Link key={rec} href={`/runs/${rec}`} className="text-xs font-medium text-muted underline-offset-2 hover:text-fg hover:underline">
                    {j.records.length > 1 ? `${text.open} ${i + 1}` : text.open}
                  </Link>
                ))}
                {!readOnly && j.state === "running" ? (
                  <button type="button" onClick={() => act(j.id, false)} className="min-h-8 rounded-md border border-line px-2.5 text-xs font-medium text-muted hover:bg-surface-2">
                    {text.cancel}
                  </button>
                ) : null}
                {!readOnly && j.state !== "running" ? (
                  <button type="button" onClick={() => act(j.id, true)} className="min-h-8 rounded-md border border-line px-2.5 text-xs font-medium text-subtle hover:bg-surface-2">
                    {text.remove}
                  </button>
                ) : null}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <div role="progressbar" aria-valuemin={0} aria-valuemax={j.total || 1} aria-valuenow={j.done} aria-label={j.label} className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-fg" style={{ width: `${pct}%` }} />
              </div>
              <span className="num font-mono text-xs text-muted">
                {j.done}/{j.total} {text.trialsWord}
              </span>
            </div>
            <p className="num mt-1 font-mono text-[11px] text-subtle">
              {text.spent} ${j.cost.toFixed(4)}
              {j.maxCost !== null ? ` · ${text.limit} $${j.maxCost}` : ""}
              {j.state === "running" && j.current ? ` · ${j.current}` : ""}
            </p>
            {j.error ? <p className="mt-1 break-words text-xs text-fail">{j.error}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}
