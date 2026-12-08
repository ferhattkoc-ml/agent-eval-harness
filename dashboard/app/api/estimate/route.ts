import { NextRequest, NextResponse } from "next/server";
import { listProfiles } from "@/lib/config";
import { estimateCost } from "@/lib/estimate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/estimate?suite=&profile=&trials= : rough cost before you start. Read-only, spends nothing. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const profile = (await listProfiles()).find((p) => p.id === q.get("profile"));
  const trials = Number(q.get("trials"));
  if (!profile || !Number.isInteger(trials) || trials < 1 || trials > 100) return NextResponse.json({ error: "bad request" }, { status: 400 });
  return NextResponse.json(await estimateCost(q.get("suite") ?? "", profile, trials));
}
