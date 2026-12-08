import { NextRequest, NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { cancelJob, JobError, listJobs, removeJob, startJob } from "@/lib/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/jobs: recent runs started from the dashboard, with live progress. */
export async function GET() {
  return NextResponse.json({ jobs: await listJobs() });
}

/**
 * POST /api/jobs  {suite, profile | profiles[], trials, workers, maxCost|null, acceptNoLimit?, label?}
 * Starts a run. This spends money for real models, so it is guarded, validated, and limited to one run at a time.
 */
export async function POST(req: NextRequest) {
  const refused = guard(req);
  if (refused) return refused;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const job = await startJob({
      suite: String(b.suite ?? ""),
      profiles: Array.isArray(b.profiles) ? b.profiles.map(String) : [String(b.profile ?? "")],
      trials: Number(b.trials),
      workers: Number(b.workers ?? 1),
      maxCost: b.maxCost === null || b.maxCost === undefined || b.maxCost === "" ? null : Number(b.maxCost),
      acceptNoLimit: b.acceptNoLimit === true,
      humanApproval: b.humanApproval === true,
      label: typeof b.label === "string" ? b.label : undefined,
    });
    return NextResponse.json({ job }, { status: 201 });
  } catch (e) {
    if (e instanceof JobError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: "could not start the run" }, { status: 500 });
  }
}

/** DELETE /api/jobs  {id}  cancels a running job (it saves what finished), or {id, remove: true} removes a finished entry. */
export async function DELETE(req: NextRequest) {
  const refused = guard(req);
  if (refused) return refused;
  const b = (await req.json().catch(() => ({}))) as { id?: string; remove?: boolean };
  if (typeof b.id !== "string") return NextResponse.json({ error: "send {id}" }, { status: 400 });
  const ok = b.remove ? await removeJob(b.id) : await cancelJob(b.id);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "job not found or not in a state that allows this" }, { status: 404 });
}
