"use client";

import { useState } from "react";
import { CartesianGrid, LabelList, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";

export type ModelPoint = { name: string; cost: number; pass: number };
export type ModelChartText = { title: string; x: string; y: string; showTable: string; showChart: string; summary: string; colModel: string };

/** Cost on the x axis, pass rate on the y axis: models toward the upper left are cheaper and better. */
export default function ModelChart({ data, text }: { data: ModelPoint[]; text: ModelChartText }) {
  const [table, setTable] = useState(false);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold">{text.title}</h2>
        <button type="button" onClick={() => setTable((v) => !v)} aria-pressed={table} className="min-h-8 rounded-md border border-line px-2.5 text-xs font-medium text-muted hover:bg-surface-2">
          {table ? text.showChart : text.showTable}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <caption className="sr-only">{text.summary}</caption>
          <thead className="text-left text-xs text-subtle">
            <tr>
              <th className="py-1.5 pr-4 font-medium">{text.colModel}</th>
              <th className="py-1.5 pr-4 font-medium">{text.x}</th>
              <th className="py-1.5 font-medium">{text.y}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.name} className="border-t border-line">
                <td className="py-1.5 pr-4 font-mono text-xs">{d.name}</td>
                <td className="num py-1.5 pr-4 font-mono">${d.cost.toFixed(4)}</td>
                <td className="num py-1.5 font-mono">{d.pass}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div role="img" aria-label={text.summary} className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 28, right: 40, bottom: 18, left: 0 }}>
              <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" />
              <XAxis type="number" dataKey="cost" name={text.x} tickFormatter={(v) => `$${v}`} tick={{ fill: "var(--subtle)", fontSize: 12 }} stroke="var(--line)" label={{ value: text.x, position: "insideBottom", offset: -8, fill: "var(--subtle)", fontSize: 12 }} />
              <YAxis type="number" dataKey="pass" name={text.y} domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: "var(--subtle)", fontSize: 12 }} stroke="var(--line)" width={46} />
              <Tooltip
                cursor={{ strokeDasharray: "3 3", stroke: "var(--subtle)" }}
                contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12, color: "var(--fg)" }}
                formatter={(v, n) => (n === text.x ? `$${Number(v).toFixed(4)}` : `${v}%`)}
              />
              <Scatter data={data} fill="var(--fg)" isAnimationActive={false}>
                <LabelList dataKey="name" position="top" style={{ fill: "var(--muted)", fontSize: 11 }} />
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
