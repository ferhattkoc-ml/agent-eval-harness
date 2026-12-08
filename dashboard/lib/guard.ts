import { NextRequest, NextResponse } from "next/server";
import { isReadOnly } from "./runs";

/** Checks shared by every endpoint that changes something or spends money. Returns a response to send, or null to continue. */
export function guard(req: NextRequest): NextResponse | null {
  if (isReadOnly()) return NextResponse.json({ error: "read-only mode" }, { status: 403 });
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "cross-origin request refused" }, { status: 403 });
  }
  if (!req.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ error: "expected JSON" }, { status: 415 });
  }
  return null;
}
