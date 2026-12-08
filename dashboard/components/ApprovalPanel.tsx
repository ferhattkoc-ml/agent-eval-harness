"use client";

import { ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { ApprovalRequest } from "@/lib/jobs";

export type ApprovalText = { title: string; ask: string; approve: string; deny: string; left: string; expired: string; failed: string };

/** Floating box on every page: a running job is paused on a risky tool call and waits for a human answer. */
export default function ApprovalPanel({ text }: { text: ApprovalText }) {
  const [items, setItems] = useState<ApprovalRequest[]>([]);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [error, setError] = useState("");

  const poll = useCallback(async () => {
    try {
      const res = await fetch("/api/approvals", { cache: "no-store" });
      if (res.ok) setItems((await res.json()).approvals);
    } catch {
      /* keep the last known list */
    }
  }, []);

  useEffect(() => {
    void poll();
    const t = setInterval(poll, 1000);
    const tick = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => {
      clearInterval(t);
      clearInterval(tick);
    };
  }, [poll]);

  const answer = async (id: string, approved: boolean) => {
    setError("");
    const res = await fetch("/api/approvals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, approved }) });
    if (!res.ok && res.status !== 404) setError(text.failed); // 404: it was already answered or expired, the list refresh drops it
    setItems((cur) => cur.filter((x) => x.id !== id));
    void poll();
  };

  if (items.length === 0) return null;
  return (
    <aside role="alert" aria-live="assertive" className="fixed bottom-4 right-4 z-50 grid w-[min(24rem,calc(100vw-2rem))] gap-2">
      {items.slice(0, 3).map((a) => {
        const left = Math.max(0, Math.ceil(a.createdAt + a.timeout - now));
        return (
          <section key={a.id} className="rounded-lg border border-warn/40 bg-surface p-3 shadow-lg">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-warn">
              <ShieldAlert aria-hidden size={15} />
              {text.title}
              <span className="num ml-auto font-mono text-xs font-normal text-subtle">{left > 0 ? `${left} ${text.left}` : text.expired}</span>
            </h2>
            <p className="mt-1 text-xs text-muted">{text.ask}</p>
            <p className="mt-1 break-all font-mono text-xs">
              <span className="font-semibold">{a.tool}</span>
              <span className="text-subtle">({JSON.stringify(a.arguments)})</span>
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => answer(a.id, true)} className="min-h-9 flex-1 rounded-md bg-fg px-3 text-sm font-medium text-bg hover:opacity-90">
                {text.approve}
              </button>
              <button type="button" onClick={() => answer(a.id, false)} className="min-h-9 flex-1 rounded-md border border-line px-3 text-sm font-medium hover:bg-surface-2">
                {text.deny}
              </button>
            </div>
          </section>
        );
      })}
      {items.length > 3 ? <p className="text-center text-xs text-subtle">+{items.length - 3}</p> : null}
      {error ? <p className="text-xs text-fail">{error}</p> : null}
    </aside>
  );
}
