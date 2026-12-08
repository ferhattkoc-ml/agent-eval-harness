import { listRuns } from "./runs";

/** What this calendar month's real runs cost. Mirrors limits.month_spent in Python: demo and offline-mock records are not real money. */
export async function monthSpent(now = new Date()): Promise<number> {
  let sum = 0;
  for (const r of await listRuns()) {
    if (r.demo || (r.model_kind !== "api" && r.model_kind !== "agent")) continue;
    const d = new Date(r.created_at * 1000);
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) sum += r.total_cost;
  }
  return sum;
}
