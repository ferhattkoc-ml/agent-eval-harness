import { NextRequest, NextResponse } from "next/server";
import { deleteDemoRuns, deleteRun, isReadOnly } from "@/lib/runs";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/runs  with JSON {"id": "<run id>"} or {"demo": true}.
 * Only removes run records inside the runs folder. Refuses cross-origin calls and read-only mode.
 */
export async function DELETE(req: NextRequest) {
  if (isReadOnly()) return NextResponse.json({ error: "read-only mode" }, { status: 403 });

  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "cross-origin request refused" }, { status: 403 });
  }
  if (!req.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ error: "expected JSON" }, { status: 415 });
  }

  const body = (await req.json().catch(() => ({}))) as { id?: string; demo?: boolean };
  if (body.demo === true) return NextResponse.json({ deleted: await deleteDemoRuns() });
  if (typeof body.id === "string") {
    const ok = await deleteRun(body.id);
    return ok ? NextResponse.json({ deleted: 1 }) : NextResponse.json({ error: "run not found" }, { status: 404 });
  }
  return NextResponse.json({ error: "send {id} or {demo: true}" }, { status: 400 });
}
