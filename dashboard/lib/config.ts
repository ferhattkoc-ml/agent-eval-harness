import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export const repoRoot = () => path.resolve(/*turbopackIgnore: true*/ process.cwd(), "..");
export const pythonBin = () => process.env.AGENT_EVAL_PYTHON ?? "python3";
export const configPath = () => path.join(repoRoot(), "agent-eval.config.json");

/** Environment for Python child processes. The harness loads ../.env itself, so no key is handled here. */
export const pythonEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  PYTHONPATH: [path.join(repoRoot(), "src"), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
});

export type SuiteCfg = { id: string; label: string; path: string };

export type ProfileView = {
  id: string;
  label: string;
  kind: "mock" | "api" | "agent";
  provider: string | null;
  model: string | null;
  agent: string | null;
  key_env: string | null;
  key_set: boolean; // whether a key is registered. The value is never read into the dashboard.
  price_in: number | null;
  price_out: number | null;
  priced: boolean;
  problem: string | null;
  price_checked: string | null; // when the price was read from price_source (YYYY-MM-DD)
  price_source: string | null;
  price_note: string | null;
  agent_models: string[]; // models an agent can be pointed at (from the config)
  reasoning: string | null; // reasoning_effort sent to the API, when the profile sets one
};

export type Limits = { per_model_max: number | null; per_job_max: number | null; monthly_max: number | null };

export async function listSuites(): Promise<SuiteCfg[]> {
  try {
    const cfg = JSON.parse(await fs.readFile(configPath(), "utf-8"));
    return Array.isArray(cfg.suites) ? cfg.suites : [];
  } catch {
    return [];
  }
}

/** Profiles and their readiness come from `agent-eval models --json`, so Python stays the single source of truth. */
export async function listProfiles(): Promise<ProfileView[]> {
  try {
    const { stdout } = await run(pythonBin(), ["-m", "agent_eval.cli", "models", "--json", "--config", configPath()], {
      cwd: repoRoot(),
      env: pythonEnv(),
      timeout: 15000,
    });
    return JSON.parse(stdout) as ProfileView[];
  } catch {
    return [];
  }
}

const LIMIT_KEYS = ["per_model_max", "per_job_max", "monthly_max"] as const;

export async function readLimits(): Promise<Limits> {
  const out: Limits = { per_model_max: null, per_job_max: null, monthly_max: null };
  try {
    const raw = JSON.parse(await fs.readFile(configPath(), "utf-8")).limits ?? {};
    for (const k of LIMIT_KEYS) out[k] = typeof raw[k] === "number" && raw[k] > 0 ? raw[k] : null;
  } catch {
    /* no config: no limits */
  }
  return out;
}

/** Writes only the `limits` block; every other key of the config file is kept as it is. */
export async function writeLimits(next: Limits): Promise<void> {
  const cfg = JSON.parse(await fs.readFile(configPath(), "utf-8"));
  const limits: Record<string, number> = {};
  for (const k of LIMIT_KEYS) if (next[k] !== null) limits[k] = next[k];
  if (Object.keys(limits).length) cfg.limits = limits;
  else delete cfg.limits;
  const tmp = `${configPath()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(cfg, null, 2) + "\n");
  await fs.rename(tmp, configPath()); // atomic: the CLI never reads half a file
}
