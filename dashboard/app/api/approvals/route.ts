import { NextRequest, NextResponse } from "next/server";
import { guard } from "@/lib/guard";
import { decideApproval, listApprovals } from "@/lib/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/approvals: risky tool calls that a running job is waiting on. */
export async function GET() {
  return NextResponse.json({ approvals: await listApprovals() });
}

/** POST /api/approvals {id, approved}: answer one request. */
export async function POST(req: NextRequest) {
  const refused = guard(req);
  if (refused) return refused;
  const b = (await req.json().catch(() => ({}))) as { id?: unknown; approved?: unknown };
  if (typeof b.id !== "string" || typeof b.approved !== "boolean") return NextResponse.json({ error: "send {id, approved}" }, { status: 400 });
  const ok = await decideApproval(b.id, b.approved);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "request not found: it was answered or has expired" }, { status: 404 });
}
