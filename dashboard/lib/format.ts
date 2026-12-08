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

export type CaseDelta = { id: string; a: number | null; b: number | null; delta: number; partial: boolean };

/**
 * Compare two runs per case. delta = b - a, so a negative delta is a regression.
 * A case that exists in only one run is `partial`: it has no delta and is never counted as a regression.
 */
export function diffRuns(a: Run, b: Run): CaseDelta[] {
  const ids = Array.from(new Set([...Object.keys(a.cases), ...Object.keys(b.cases)]));
  return ids
    .map((id) => {
      const ra = a.cases[id]?.pass_rate ?? null;
      const rb = b.cases[id]?.pass_rate ?? null;
      const partial = ra === null || rb === null;
      return { id, a: ra, b: rb, delta: partial ? 0 : (rb as number) - (ra as number), partial };
    })
    .sort((x, y) => Number(x.partial) - Number(y.partial) || x.delta - y.delta);
}
