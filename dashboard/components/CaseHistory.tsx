"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export type HistoryPoint = { name: string; label: string; rate: number };
export type HistoryText = { title: string; aria: string; showTable: string; showChart: string; colRun: string; colRate: string };

export default function CaseHistory({ data, text }: { data: HistoryPoint[]; text: HistoryText }) {
  const [table, setTable] = useState(false);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold">{text.title}</h2>
        <button
          type="button"
          onClick={() => setTable((v) => !v)}
          aria-pressed={table}
          className="min-h-8 rounded-md border border-line px-2.5 text-xs font-medium text-muted hover:bg-surface-2"
        >
          {table ? text.showChart : text.showTable}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <caption className="sr-only">{text.aria}</caption>
          <thead className="text-left text-xs text-subtle">
            <tr>
              <th className="py-1.5 pr-4 font-medium">{text.colRun}</th>
              <th className="py-1.5 font-medium">{text.colRate}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.name} className="border-t border-line">
                <td className="py-1.5 pr-4">
                  {d.name} <span className="text-subtle">{d.label}</span>
                </td>
                <td className="num py-1.5 font-mono">{d.rate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div role="img" aria-label={text.aria} className="h-36 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 6, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: "var(--subtle)", fontSize: 12 }} stroke="var(--line)" />
              <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: "var(--subtle)", fontSize: 12 }} stroke="var(--line)" width={44} />
              <Tooltip
                cursor={{ stroke: "var(--subtle)", strokeDasharray: "3 3" }}
                contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12, color: "var(--fg)" }}
                formatter={(v) => `${v}%`}
                labelFormatter={(_, p) => (p?.[0]?.payload as HistoryPoint | undefined)?.label || ""}
              />
              <Line dataKey="rate" stroke="var(--fg)" strokeWidth={2} dot={{ r: 4, fill: "var(--fg)", stroke: "var(--surface)", strokeWidth: 2 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
