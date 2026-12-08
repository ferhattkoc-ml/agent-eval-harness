import { NextRequest, NextResponse } from "next/server";
import { listProfiles } from "@/lib/config";
import { estimateCost } from "@/lib/estimate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/estimate?suite=&profile=&trials= : rough cost before you start. Read-only, spends nothing. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const base = (await listProfiles()).find((p) => p.id === q.get("profile"));
  // the form may price a model other than the profile's own (USD per 1,000 tokens)
  const num = (k: string) => (q.get(k) !== null && q.get(k) !== "" && Number.isFinite(Number(q.get(k))) && Number(q.get(k)) >= 0 ? Number(q.get(k)) : null);
  const pin = num("price_in");
  const pout = num("price_out");
  const profile = base && pin !== null && pout !== null ? { ...base, price_in: pin, price_out: pout, priced: true } : base;
  const trials = Number(q.get("trials"));
  if (!profile || !Number.isInteger(trials) || trials < 1 || trials > 100) return NextResponse.json({ error: "bad request" }, { status: 400 });
  return NextResponse.json(await estimateCost(q.get("suite") ?? "", profile, trials));
}
