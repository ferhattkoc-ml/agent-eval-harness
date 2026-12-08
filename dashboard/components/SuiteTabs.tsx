import Link from "next/link";

/** Runs are only comparable inside one suite, so the overview is scoped to a single suite at a time. */
export default function SuiteTabs({ groups, active, label, base = "/" }: { groups: string[]; active: string; label: string; base?: string }) {
  if (groups.length < 2) return null;
  return (
    <nav aria-label={label} className="mb-4 flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-subtle">{label}</span>
      {groups.map((g) => (
        <Link
          key={g}
          href={`${base}?suite=${encodeURIComponent(g)}`}
          aria-current={g === active ? "true" : undefined}
          className={`inline-flex min-h-8 items-center rounded-md border px-3 font-mono text-xs font-medium ${
            g === active ? "border-fg bg-fg text-bg" : "border-line text-muted hover:bg-surface-2"
          }`}
        >
          {g}
        </Link>
      ))}
    </nav>
  );
}
