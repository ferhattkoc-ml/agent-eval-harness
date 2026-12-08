import fs from "node:fs/promises";
import path from "node:path";
import type { Run } from "./types";

// Run records are written by `agent-eval run ... --save-run runs/`.
// Point RUNS_DIR elsewhere to read a different folder.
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
