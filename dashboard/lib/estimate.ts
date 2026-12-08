import type { ProfileView } from "./config";
import { listRuns } from "./runs";
import { groupOf, variantOf } from "./stats";

export type Estimate = { cost: number | null; basis: string };

/**
 * A rough cost estimate before spending anything. It is built from the token counts in earlier runs of the
 * same suite, priced with the profile's own prices. Real models often use more tokens than the offline mock
 * models those earlier runs may come from, so treat it as a floor, not a promise.
 */
export async function estimateCost(suiteId: string, profile: ProfileView, trials: number): Promise<Estimate> {
  if (profile.kind === "mock") return { cost: 0, basis: "offline mock model, free" };
  const runs = (await listRuns()).filter((r) => groupOf(r) === suiteId && !r.stopped_early);
  if (runs.length === 0) return { cost: null, basis: "no earlier run of this suite" };

  const cases = Math.max(...runs.map((r) => Object.keys(r.cases).length));

  if (profile.kind === "agent") {
    // the agent reports its own cost: use the average of its earlier runs of this suite
    const own = runs.filter((r) => variantOf(r).startsWith(profile.agent ?? "?"));
    const trialsDone = own.flatMap((r) => Object.values(r.cases).flatMap((c) => c.trials));
    if (trialsDone.length === 0) return { cost: null, basis: "this agent has no earlier run of this suite" };
    const avg = trialsDone.reduce((a, t) => a + t.cost, 0) / trialsDone.length;
    return { cost: avg * cases * trials, basis: `average of ${trialsDone.length} earlier trials by this agent` };
  }

  if (!profile.priced) return { cost: null, basis: "prices are not set for this model" };
  const all = runs.flatMap((r) => Object.values(r.cases).flatMap((c) => c.trials));
  if (all.length === 0) return { cost: null, basis: "no trials to learn from" };
  const avgIn = all.reduce((a, t) => a + t.input_tokens, 0) / all.length;
  const avgOut = all.reduce((a, t) => a + t.output_tokens, 0) / all.length;
  const per = (avgIn / 1000) * (profile.price_in ?? 0) + (avgOut / 1000) * (profile.price_out ?? 0);
  return { cost: per * cases * trials, basis: `token counts from ${all.length} earlier trials` };
}
