import { NextRequest, NextResponse } from "next/server";
import { getRun } from "@/lib/runs";

export const dynamic = "force-dynamic";

const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** GET /api/export?run=<id>&format=csv|json. The whole record as JSON, or one row per case as CSV. */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("run") ?? "";
  const format = req.nextUrl.searchParams.get("format") === "json" ? "json" : "csv";
  const run = await getRun(id);
  if (!run) return NextResponse.json({ error: "run not found" }, { status: 404 });

  if (format === "json") {
    return new NextResponse(JSON.stringify(run, null, 2), {
      headers: { "content-type": "application/json", "content-disposition": `attachment; filename="${run.id}.json"` },
    });
  }

  const head = ["case", "tags", "pass_rate", "ci_low", "ci_high", "all_pass", "flaky", "avg_cost_usd", "avg_latency_ms", "first_failure"];
  const rows = Object.entries(run.cases).map(([cid, c]) =>
    [cid, (c.tags ?? []).join(" "), c.pass_rate, c.ci?.[0] ?? "", c.ci?.[1] ?? "", c.all_pass, c.flaky ?? false, c.avg_cost, c.avg_latency_ms, c.failures[0] ?? ""]
      .map(csvCell)
      .join(","),
  );
  return new NextResponse([head.join(","), ...rows].join("\n") + "\n", {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${run.id}.csv"` },
  });
}
