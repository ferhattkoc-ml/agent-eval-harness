import { NextRequest, NextResponse } from "next/server";
import { readLimits, writeLimits, type Limits } from "@/lib/config";
import { guard } from "@/lib/guard";
import { monthSpent } from "@/lib/spend";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/limits: the spending ceilings and what this month has cost so far. */
export async function GET() {
  return NextResponse.json({ limits: await readLimits(), monthSpent: await monthSpent() });
}

const parse = (v: unknown): number | null | undefined => {
  if (v === null || v === "" || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 100000 ? n : undefined; // undefined = invalid
};

/** POST /api/limits {per_model_max, per_job_max, monthly_max}: each a number above 0, or null for no ceiling. */
export async function POST(req: NextRequest) {
  const refused = guard(req);
  if (refused) return refused;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const next: Limits = { per_model_max: null, per_job_max: null, monthly_max: null };
  for (const k of Object.keys(next) as (keyof Limits)[]) {
    const v = parse(b[k]);
    if (v === undefined) return NextResponse.json({ error: `${k} must be a number above 0, or empty` }, { status: 400 });
    next[k] = v;
  }
  if (next.per_model_max !== null && next.per_job_max !== null && next.per_job_max < next.per_model_max) {
    return NextResponse.json({ error: "the total per run cannot be below the limit per model" }, { status: 400 });
  }
  await writeLimits(next);
  return NextResponse.json({ limits: next, monthSpent: await monthSpent() });
}
