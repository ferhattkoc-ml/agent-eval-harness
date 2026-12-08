import type { Run } from "./types";

export const pct = (n: number) => `${Math.round(n * 100)}%`;
export const money = (n: number) => `$${n.toFixed(4)}`;
export const ms = (n: number) => (n < 1 ? "<1 ms" : `${n.toFixed(n < 10 ? 1 : 0)} ms`);

export const when = (epochSeconds: number, locale = "en-GB") =>
  new Date(epochSeconds * 1000).toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export type CaseDelta = { id: string; a: number | null; b: number | null; delta: number };

/** Compare two runs per case. delta = b - a, so a negative delta is a regression. */
export function diffRuns(a: Run, b: Run): CaseDelta[] {
  const ids = Array.from(new Set([...Object.keys(a.cases), ...Object.keys(b.cases)]));
  return ids
    .map((id) => {
      const ra = a.cases[id]?.pass_rate ?? null;
      const rb = b.cases[id]?.pass_rate ?? null;
      return { id, a: ra, b: rb, delta: (rb ?? 0) - (ra ?? 0) };
    })
    .sort((x, y) => x.delta - y.delta);
}
