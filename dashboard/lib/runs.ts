import fs from "node:fs/promises";
import path from "node:path";
import type { Run } from "./types";

// Run records are written by `agent-eval run ... --save-run runs/`.
// Point RUNS_DIR elsewhere to read a different folder.
export const runsFolder = () => runsDir();
const runsDir = () => path.resolve(/*turbopackIgnore: true*/ process.env.RUNS_DIR ?? path.join(process.cwd(), "..", "runs"));

export async function listRuns(): Promise<Run[]> {
  let names: string[] = [];
  try {
    names = (await fs.readdir(runsDir())).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const runs: Run[] = [];
  for (const name of names) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(runsDir(), name), "utf-8"));
      if (raw && raw.cases && typeof raw.created_at === "number") {
        runs.push({ ...raw, id: name.replace(/\.json$/, "") } as Run);
      }
    } catch {
      // skip files that are not valid run records
    }
  }
  return runs.sort((a, b) => a.created_at - b.created_at);
}

export async function getRun(id: string): Promise<Run | null> {
  if (!/^[\w.-]+$/.test(id)) return null;
  return (await listRuns()).find((r) => r.id === id) ?? null;
}

/** Set AGENT_EVAL_READONLY=1 when the dashboard is exposed to others: it turns deleting off. */
export const isReadOnly = () => process.env.AGENT_EVAL_READONLY === "1";

async function isRunRecord(file: string): Promise<boolean> {
  try {
    const raw = JSON.parse(await fs.readFile(file, "utf-8"));
    return Boolean(raw && raw.cases && typeof raw.created_at === "number");
  } catch {
    return false;
  }
}

/** Delete one run record. Only files inside the runs folder that actually look like run records can be removed. */
export async function deleteRun(id: string): Promise<boolean> {
  if (!/^[\w.-]+$/.test(id)) return false;
  const file = path.join(runsDir(), `${id}.json`);
  if (path.dirname(file) !== runsDir() || !(await isRunRecord(file))) return false;
  await fs.unlink(file);
  return true;
}

/** Delete every record marked as sample data. The user's own runs are never touched. */
export async function deleteDemoRuns(): Promise<number> {
  let n = 0;
  for (const r of await listRuns()) {
    if (r.demo && (await deleteRun(r.id))) n += 1;
  }
  return n;
}
