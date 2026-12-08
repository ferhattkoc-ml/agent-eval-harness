"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export type CostPoint = { name: string; label: string; cost: number };
export type CostText = { title: string; series: string; showTable: string; showChart: string; colRun: string; summary: string };

export default function CostChart({ data, text }: { data: CostPoint[]; text: CostText }) {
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
          <caption className="sr-only">{text.summary}</caption>
          <thead className="text-left text-xs text-subtle">
            <tr>
              <th className="py-1.5 pr-4 font-medium">{text.colRun}</th>
              <th className="py-1.5 font-medium">{text.series}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.name} className="border-t border-line">
                <td className="py-1.5 pr-4">
                  {d.name} <span className="text-subtle">{d.label}</span>
                </td>
                <td className="num py-1.5 font-mono">${d.cost.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div role="img" aria-label={text.summary} className="h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -4 }}>
              <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: "var(--subtle)", fontSize: 12 }} stroke="var(--line)" tickMargin={6} />
              <YAxis tickFormatter={(v) => `$${v}`} tick={{ fill: "var(--subtle)", fontSize: 12 }} stroke="var(--line)" width={52} />
              <Tooltip
                cursor={{ fill: "var(--surface-2)" }}
                contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12, color: "var(--fg)" }}
                formatter={(v) => `$${Number(v).toFixed(4)}`}
                labelFormatter={(_, p) => (p?.[0]?.payload as CostPoint | undefined)?.label || ""}
              />
              <Bar name={text.series} dataKey="cost" fill="var(--fg)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
