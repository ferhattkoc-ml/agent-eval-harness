import Link from "next/link";
import type { ReactNode } from "react";
import { Chip } from "./ui";
import { money, pct, when } from "@/lib/format";
import type { Dict } from "@/lib/i18n";
import type { Run } from "@/lib/types";

export default function RunRows({ runs, t, actions }: { runs: Run[]; t: Dict; actions?: (r: Run) => ReactNode }) {
  const th = t.overview.th;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] text-sm">
        <thead className="border-y border-line bg-surface-2 text-left text-xs text-subtle">
          <tr>
            <th className="px-4 py-2 font-medium">{th.run}</th>
            <th className="px-4 py-2 font-medium">{th.when}</th>
            <th className="px-4 py-2 font-medium">{th.pass}</th>
            <th className="px-4 py-2 font-medium">{th.reliable}</th>
            <th className="px-4 py-2 font-medium">{th.cost}</th>
            {actions ? <th className="px-4 py-2" /> : null}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} className="group border-b border-line last:border-0 hover:bg-surface-2">
              <td className="px-4 py-2">
                <Link href={`/runs/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                  {r.label || r.suite}
                </Link>
                <span className="ml-2 font-mono text-xs text-subtle" title={r.suite}>
                  {r.suite.split("[")[0]}
                </span>
                {r.stopped_early ? (
                  <span className="ml-2">
                    <Chip>{r.stopped_early === "budget" ? t.partial.budget : t.partial.cancelled}</Chip>
                  </span>
                ) : null}
                {r.demo ? (
                  <span className="ml-2">
                    <Chip>{t.runs.demoBadge}</Chip>
                  </span>
                ) : null}
              </td>
              <td className="num px-4 py-2 text-muted">{when(r.created_at, t.locale)}</td>
              <td className="num px-4 py-2 font-mono">{pct(r.mean_pass_rate)}</td>
              <td className="num px-4 py-2 font-mono">
                {r.reliable_cases}/{Object.keys(r.cases).length}
              </td>
              <td className="num px-4 py-2 font-mono text-muted">{money(r.total_cost)}</td>
              {actions ? (
                <td className="px-4 py-1 text-right opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">{actions(r)}</td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
