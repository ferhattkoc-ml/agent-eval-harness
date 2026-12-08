"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

type Props = {
  body: { id: string } | { demo: true };
  label: string; // idle button text
  confirm: string;
  yes: string;
  cancel: string;
  failed: string;
  after?: string; // path to go to afterwards; default is to refresh the current page
  subtle?: boolean;
};

/** Two-step delete: the first click only asks, the second one deletes. Never deletes on a single click. */
export default function DeleteButton({ body, label, confirm, yes, cancel, failed, after, subtle }: Props) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch("/api/runs", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(String(res.status));
      setAsking(false);
      if (after) router.push(after);
      router.refresh();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className={`inline-flex min-h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs font-medium hover:bg-surface-2 ${subtle ? "text-subtle" : "text-muted"}`}
      >
        <Trash2 aria-hidden size={13} />
        {label}
      </button>
    );
  }
  return (
    <span role="group" aria-label={confirm} className="inline-flex items-center gap-1.5">
      <span className="text-xs font-medium text-fail">{error ? failed : confirm}</span>
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className="min-h-8 rounded-md bg-fail px-2.5 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-50"
      >
        {yes}
      </button>
      <button type="button" onClick={() => { setAsking(false); setError(false); }} className="min-h-8 rounded-md border border-line px-2.5 text-xs font-medium text-muted hover:bg-surface-2">
        {cancel}
      </button>
    </span>
  );
}
