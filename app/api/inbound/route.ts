import { NextRequest, NextResponse } from "next/server";
import { initSchema, openInvitationForEmail, warm } from "@/lib/db";
import { fetchInboundBody } from "@/lib/email";
import { handleReply } from "@/lib/engine";
import { addressOf, inviteIdFromSubject, verifySvix } from "@/lib/webhook";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Resend inbound webhook. The webhook carries metadata only, so the body is fetched
 * from Resend's API (build prompt, section 4.3). The signature is verified first.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();

  const v = verifySvix(process.env.RESEND_WEBHOOK_SECRET ?? "", {
    id: req.headers.get("svix-id"),
    timestamp: req.headers.get("svix-timestamp"),
    signature: req.headers.get("svix-signature"),
  }, raw);
  if (!v.ok) return NextResponse.json({ ok: false, error: v.reason }, { status: 401 });

  let payload: { type?: string; data?: Record<string, unknown> };
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: "body is not JSON" }, { status: 400 });
  }

  const data = payload.data ?? {};
  const emailId = String(data.email_id ?? data.id ?? "");
  const subject = String(data.subject ?? "");

  await warm();
  await initSchema();

  // Normally the invite id rides along in the subject. When it does not — a fresh message
  // instead of a reply, a client that rewrote the subject — fall back to who sent it.
  let inviteId = inviteIdFromSubject(subject);
  let matchedBy = "subject";

  if (!inviteId) {
    const sender = addressOf(data.from);
    const row = sender ? await openInvitationForEmail(sender) : null;
    if (row) {
      inviteId = row.invite_id;
      matchedBy = `sender ${sender}`;
    } else {
      // Nothing to attach this to. Reported in the body; no email is sent (E9).
      return NextResponse.json({
        ok: true,
        handled: false,
        note: sender
          ? `no invite id in subject "${subject}", and ${sender} has no single open invitation`
          : `no invite id in subject "${subject}", and no usable sender address`,
      });
    }
  }

  let body = "";
  try {
    body = emailId ? await fetchInboundBody(emailId) : String(data.text ?? "");
  } catch (e) {
    body = String(data.text ?? ""); // fall back to whatever metadata carried; may be empty (E8)
    if (!body) {
      return NextResponse.json({ ok: false, error: `could not fetch the reply body: ${String(e).slice(0, 200)}` }, { status: 502 });
    }
  }

  const out = await handleReply(inviteId, body, emailId || null);
  return NextResponse.json({ ok: true, matched_by: matchedBy, invite_id: inviteId, ...out });
}
