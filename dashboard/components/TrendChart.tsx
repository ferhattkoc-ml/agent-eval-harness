"use client";

import { useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export type TrendPoint = { name: string; label: string; pass: number; reliable: number };

/**
 * Two series told apart by line style and marker shape, not color alone.
 * A table view is always available for screen readers and exact values.
 */
export type TrendText = { title: string; showTable: string; showChart: string; seriesPass: string; seriesReliable: string; colRun: string; summary: string };

export default function TrendChart({ data, text }: { data: TrendPoint[]; text: TrendText }) {
  const [table, setTable] = useState(false);
  const summary = text.summary;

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
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{summary}</caption>
            <thead className="text-left text-xs text-subtle">
              <tr>
                <th className="py-1.5 pr-4 font-medium">{text.colRun}</th>
                <th className="py-1.5 pr-4 font-medium">{text.seriesPass}</th>
                <th className="py-1.5 font-medium">{text.seriesReliable}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.name} className="border-t border-line">
                  <td className="py-1.5 pr-4">
                    {d.name} <span className="text-subtle">{d.label}</span>
                  </td>
                  <td className="num py-1.5 pr-4 font-mono">{d.pass}%</td>
                  <td className="num py-1.5 font-mono">{d.reliable}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div role="img" aria-label={summary} className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -8 }}>
              <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: "var(--subtle)", fontSize: 12 }} stroke="var(--line)" tickMargin={6} />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v) => `${v}%`}
                tick={{ fill: "var(--subtle)", fontSize: 12 }}
                stroke="var(--line)"
                width={44}
              />
              <Tooltip
                cursor={{ stroke: "var(--subtle)", strokeDasharray: "3 3" }}
                contentStyle={{
                  background: "var(--surface)",
                  border: "1px solid var(--line)",
                  borderRadius: 8,
                  fontSize: 12,
                  color: "var(--fg)",
                }}
                formatter={(v) => `${v}%`}
                labelFormatter={(_, p) => (p?.[0]?.payload as TrendPoint | undefined)?.label || ""}
              />
              <Legend verticalAlign="top" height={28} iconType="plainline" wrapperStyle={{ fontSize: 12, color: "var(--muted)" }} />
              <Line
                name={text.seriesPass}
                dataKey="pass"
                stroke="var(--fg)"
                strokeWidth={2}
                dot={{ r: 4, fill: "var(--fg)", stroke: "var(--surface)", strokeWidth: 2 }}
                isAnimationActive={false}
              />
              <Line
                name={text.seriesReliable}
                dataKey="reliable"
                stroke="var(--subtle)"
                strokeWidth={2}
                strokeDasharray="6 4"
                dot={{ r: 3.5, fill: "var(--surface)", stroke: "var(--subtle)", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
