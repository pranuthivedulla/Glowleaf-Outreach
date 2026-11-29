import { NextRequest, NextResponse } from "next/server";
import { initSchema, warm } from "@/lib/db";
import { fetchInboundBody } from "@/lib/email";
import { handleReply } from "@/lib/engine";
import { inviteIdFromSubject, verifySvix } from "@/lib/webhook";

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
  const inviteId = inviteIdFromSubject(subject);

  if (!inviteId) {
    // Nothing to attach this to. Logged by the 200 body; no email is sent (E9).
    return NextResponse.json({ ok: true, handled: false, note: `no invite id in subject "${subject}"` });
  }

  await warm();
  await initSchema();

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
  return NextResponse.json({ ok: true, ...out });
}
