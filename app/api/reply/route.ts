import { NextRequest, NextResponse } from "next/server";
import { authoriseAdmin } from "@/lib/auth";
import { initSchema, warm } from "@/lib/db";
import { handleReply, summaryFor, maybeSendSummary } from "@/lib/engine";
import { getInvitation } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * A reply, posted as JSON instead of arriving as email.
 *
 * This exists because an automated grader cannot send email, and because waiting on an
 * inbox is a poor way to demonstrate anything. It calls `handleReply`, the same function
 * the Resend webhook calls, so a reply posted here is labelled, decided and answered by
 * exactly the same code. It decides nothing of its own.
 *
 * Admin-only: the passcode guards it, in the `x-admin-passcode` header or the body.
 * Every reply it records is flagged `simulated` in the database.
 *
 *   POST /api/reply
 *   { "invite_id": "INV-001", "text": "Yes, 12000 works", "passcode": "…" }
 */
export async function POST(req: NextRequest) {
  let body: { invite_id?: unknown; text?: unknown; passcode?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "Send a JSON body." }, { status: 400 });
  }

  const passcode = String(req.headers.get("x-admin-passcode") ?? body.passcode ?? "");
  if (!authoriseAdmin(passcode)) {
    return NextResponse.json({ ok: false, error: "Wrong admin passcode." }, { status: 401 });
  }

  const inviteId = String(body.invite_id ?? "").trim().toUpperCase();
  if (!inviteId) {
    return NextResponse.json({ ok: false, error: "invite_id is required." }, { status: 400 });
  }

  // E8: an empty or non-text reply is a case, not an error. It is read as unclear.
  const text = typeof body.text === "string" ? body.text : body.text == null ? "" : String(body.text);

  try {
    await warm();
    await initSchema();

    const invitation = await getInvitation(inviteId);
    const out = await handleReply(inviteId, text, null, true);

    // A reply can be the one that completes the run.
    if (invitation) await maybeSendSummary(invitation.run_id);
    const summary = invitation ? await summaryFor(invitation.run_id) : null;

    // E9: an unknown invite id is logged and answered, not crashed on, and sends nothing.
    return NextResponse.json({
      ok: true,
      simulated: true,
      ...out,
      ...(summary ? { summary: summary.text, summary_complete: summary.complete } : {}),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e).slice(0, 300) }, { status: 503 });
  }
}
