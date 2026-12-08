import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { configPath, listProfiles, listSuites, pythonBin, pythonEnv, repoRoot } from "./config";
import { runsFolder } from "./runs";

export type JobState = "running" | "done" | "budget" | "cancelled" | "failed";

export type JobView = {
  id: string;
  suite: string;
  profile: string;
  label: string;
  trials: number;
  workers: number;
  maxCost: number | null;
  state: JobState;
  done: number;
  total: number;
  cost: number;
  current: string;
  error: string | null;
  record: string | null; // run id once the record exists (the last one when several models run in turn)
  records: string[]; // run ids of every finished model in this job
  startedAt: number;
  updatedAt: number;
};

type Meta = Pick<JobView, "id" | "suite" | "profile" | "label" | "trials" | "workers" | "maxCost" | "startedAt"> & { pid: number };

const jobsDir = () => path.join(repoRoot(), ".jobs");
export const approvalsDir = () => path.join(jobsDir(), "approvals");
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf-8")) as T;
  } catch {
    return null;
  }
}

async function view(meta: Meta): Promise<JobView> {
  const prog = await readJson<Record<string, unknown>>(path.join(jobsDir(), `${meta.id}.progress.json`));
  let state = ((prog?.state as string) ?? "running") as string;
  if (state === "finishing") state = "running";
  // The process died without writing a final state (crash, killed machine): do not show it as running forever.
  if (state === "running" && !alive(meta.pid)) state = "failed";
  const runId = (f: string) => path.basename(f).replace(/\.json$/, "");
  const record = typeof prog?.record === "string" ? runId(prog.record) : null;
  const records = Array.isArray(prog?.records) ? (prog.records as unknown[]).filter((x): x is string => typeof x === "string").map(runId) : record ? [record] : [];
  let error = (prog?.error as string) ?? null;
  if (state === "failed" && !error) {
    const log = await fs.readFile(path.join(jobsDir(), `${meta.id}.log`), "utf-8").catch(() => "");
    error = log.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "the process ended unexpectedly";
  }
  return {
    ...meta,
    state: state as JobState,
    done: Number(prog?.done ?? 0),
    total: Number(prog?.total ?? 0),
    cost: Number(prog?.cost ?? 0),
    current: String(prog?.current ?? ""),
    error,
    record,
    records,
    updatedAt: Number(prog?.updated_at ?? meta.startedAt),
  };
}

export async function listJobs(limit = 8): Promise<JobView[]> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(jobsDir())).filter((f) => f.endsWith(".json") && !f.endsWith(".progress.json"));
  } catch {
    return [];
  }
  const metas = (await Promise.all(files.map((f) => readJson<Meta>(path.join(jobsDir(), f))))).filter(Boolean) as Meta[];
  metas.sort((a, b) => b.startedAt - a.startedAt);
  return Promise.all(metas.slice(0, limit).map(view));
}

export type StartInput = {
  suite: string;
  profiles: string[];
  trials: number;
  workers: number;
  maxCost: number | null;
  acceptNoLimit: boolean;
  humanApproval?: boolean; // risky tool calls wait for an answer in the dashboard instead of being decided by the case
  label?: string;
};

export class JobError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/** Start a run. Only suites and profiles defined in the config can be started; nothing from the request reaches a shell. */
export async function startJob(input: StartInput): Promise<JobView> {
  const suites = await listSuites();
  const suite = suites.find((s) => s.id === input.suite);
  if (!suite) throw new JobError("unknown suite");
  if (input.profiles.length < 1 || input.profiles.length > 6 || new Set(input.profiles).size !== input.profiles.length) throw new JobError("pick 1 to 6 different models");
  const all = await listProfiles();
  const picked = input.profiles.map((id) => all.find((p) => p.id === id));
  if (picked.some((p) => !p)) throw new JobError("unknown profile");
  const profiles = picked as NonNullable<(typeof picked)[number]>[];
  for (const p of profiles) if (p.problem) throw new JobError(`${p.label} is not ready: ${p.problem}`);

  if (!Number.isInteger(input.trials) || input.trials < 1 || input.trials > 100) throw new JobError("trials must be 1 to 100");
  if (!Number.isInteger(input.workers) || input.workers < 1 || input.workers > 8) throw new JobError("workers must be 1 to 8");
  if (input.maxCost !== null && !(Number.isFinite(input.maxCost) && input.maxCost > 0)) throw new JobError("maximum cost must be above 0");
  for (const profile of profiles) {
    if (profile.kind === "mock") continue;
    if (input.maxCost === null && !input.acceptNoLimit) throw new JobError("set a maximum cost, or explicitly accept running without a limit");
    if (input.maxCost !== null && profile.kind === "api" && !profile.priced) throw new JobError(`a cost limit needs prices: fill price_in and price_out for ${profile.label} in agent-eval.config.json`);
    if (input.maxCost !== null && profile.kind === "agent" && profile.agent !== "claude-code") throw new JobError(`${profile.label} does not report cost, so a cost limit cannot be enforced`);
  }

  const running = (await listJobs(20)).find((j) => j.state === "running");
  if (running) throw new JobError("a run is already in progress", 409);

  await fs.mkdir(jobsDir(), { recursive: true });
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const label = (input.label ?? "").replace(/[^\w .:+-]/g, "").slice(0, 60) || (profiles.length === 1 ? `${profiles[0].label} · ${suite.id}` : `${profiles.length} models · ${suite.id}`);
  const progress = path.join(jobsDir(), `${id}.progress.json`);
  const args = [
    "-m", "agent_eval.cli", "run", path.resolve(repoRoot(), suite.path),
    "--config", configPath(), "--profile", profiles.map((p) => p.id).join(","),
    "--trials", String(input.trials), "--workers", String(input.workers),
    ...(profiles.length === 1 ? ["--label", label] : []), // with several models each record is labelled by its own profile
    "--save-run", runsFolder(), "--progress", progress,
  ];
  if (input.maxCost !== null) args.push("--max-cost", String(input.maxCost));
  if (input.humanApproval) args.push("--approver", "human");

  const log = await fs.open(path.join(jobsDir(), `${id}.log`), "a");
  const child = spawn(pythonBin(), args, { cwd: repoRoot(), env: { ...pythonEnv(), AGENT_EVAL_APPROVAL_DIR: approvalsDir(), AGENT_EVAL_APPROVAL_TIMEOUT: "180" }, detached: true, stdio: ["ignore", log.fd, log.fd] });
  child.unref();
  await log.close();
  if (!child.pid) throw new JobError("could not start the process", 500);

  const meta: Meta = { id, suite: suite.id, profile: profiles.map((p) => p.id).join(", "), label, trials: input.trials, workers: input.workers, maxCost: input.maxCost, startedAt: Date.now() / 1000, pid: child.pid };
  await fs.writeFile(path.join(jobsDir(), `${id}.json`), JSON.stringify(meta));
  return view(meta);
}

/** Ask a running job to stop. It finishes the trial in flight and saves what is done as a partial record. */
export async function cancelJob(id: string): Promise<boolean> {
  if (!/^[\w-]+$/.test(id)) return false;
  const meta = await readJson<Meta>(path.join(jobsDir(), `${id}.json`));
  if (!meta || !alive(meta.pid)) return false;
  process.kill(meta.pid, "SIGTERM");
  return true;
}

export async function removeJob(id: string): Promise<boolean> {
  if (!/^[\w-]+$/.test(id)) return false;
  const meta = await readJson<Meta>(path.join(jobsDir(), `${id}.json`));
  if (!meta || alive(meta.pid)) return false; // a running job cannot be removed, cancel it first
  await Promise.all(["json", "progress.json", "log"].map((ext) => fs.rm(path.join(jobsDir(), `${id}.${ext}`), { force: true })));
  return true;
}

export type ApprovalRequest = { id: string; tool: string; arguments: Record<string, unknown>; createdAt: number; timeout: number };

/** Risky tool calls waiting for a human answer. The Python side writes a request file and polls for the decision file. */
export async function listApprovals(): Promise<ApprovalRequest[]> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(approvalsDir())).filter((f) => f.endsWith(".request.json"));
  } catch {
    return [];
  }
  const out: ApprovalRequest[] = [];
  for (const f of files) {
    const r = await readJson<{ id: string; tool: string; arguments: Record<string, unknown>; created_at: number; timeout: number }>(path.join(approvalsDir(), f));
    if (r && /^[0-9a-f]{12}$/.test(r.id)) out.push({ id: r.id, tool: String(r.tool), arguments: r.arguments ?? {}, createdAt: r.created_at, timeout: r.timeout });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

export async function decideApproval(id: string, approved: boolean): Promise<boolean> {
  if (!/^[0-9a-f]{12}$/.test(id)) return false;
  const pending = await readJson(path.join(approvalsDir(), `${id}.request.json`));
  if (!pending) return false; // already answered or expired
  const tmp = path.join(approvalsDir(), `${id}.decision.tmp`);
  await fs.writeFile(tmp, JSON.stringify({ approved }));
  await fs.rename(tmp, path.join(approvalsDir(), `${id}.decision.json`)); // atomic: the reader never sees half a file
  return true;
}
