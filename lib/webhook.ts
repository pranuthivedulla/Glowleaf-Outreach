/**
 * Resend sends inbound webhooks through Svix. Verifying the signature by hand keeps the
 * dependency list short: HMAC-SHA256 over "<id>.<timestamp>.<body>" with the base64 secret.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export interface SvixHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

export function verifySvix(secret: string, h: SvixHeaders, rawBody: string, now = Date.now()): { ok: boolean; reason?: string } {
  if (!secret) return { ok: false, reason: "RESEND_WEBHOOK_SECRET is not set" };
  if (!h.id || !h.timestamp || !h.signature) return { ok: false, reason: "missing svix headers" };

  const ts = Number(h.timestamp) * 1000;
  if (!Number.isFinite(ts) || Math.abs(now - ts) > 5 * 60 * 1000) return { ok: false, reason: "timestamp outside 5 minutes" };

  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${h.id}.${h.timestamp}.${rawBody}`).digest("base64");

  // The header carries one or more space-separated "v1,<sig>" pairs.
  for (const part of h.signature.split(" ")) {
    const sig = part.split(",")[1];
    if (!sig) continue;
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length === b.length && timingSafeEqual(a, b)) return { ok: true };
  }
  return { ok: false, reason: "no matching signature" };
}

/** The invite id is carried in the subject: every message starts with [INV-xxx]. */
export function inviteIdFromSubject(subject: string | undefined | null): string | null {
  const m = (subject ?? "").match(/\[(INV-[A-Za-z0-9_-]+)\]/i);
  return m ? m[1].toUpperCase() : null;
}
