import { AlertTriangle, CheckCircle2, MinusCircle, XCircle } from "lucide-react";
import type { ReactNode } from "react";

type Kind = "pass" | "fail" | "warn" | "neutral";

const STYLE: Record<Kind, string> = {
  pass: "text-pass bg-pass-bg border-pass/30",
  fail: "text-fail bg-fail-bg border-fail/30",
  warn: "text-warn bg-warn-bg border-warn/30",
  neutral: "text-muted bg-surface-2 border-line",
};

const ICON = { pass: CheckCircle2, fail: XCircle, warn: AlertTriangle, neutral: MinusCircle };

/** Status is never conveyed by color alone: every badge has an icon and a label. */
export function Badge({ kind, children }: { kind: Kind; children: ReactNode }) {
  const Icon = ICON[kind];
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${STYLE[kind]}`}>
      <Icon aria-hidden size={13} strokeWidth={2} />
      {children}
    </span>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-line bg-surface ${className}`}>{children}</section>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-subtle">{label}</p>
      <p className="num mt-1 font-mono text-2xl font-semibold">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </Card>
  );
}

export function PageTitle({ title, sub }: { title: string; sub?: ReactNode }) {
  return (
    <header className="mb-5">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      {sub ? <p className="mt-0.5 text-sm text-muted">{sub}</p> : null}
    </header>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-8 text-center">
      <p className="font-medium">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</p>
    </Card>
  );
}
