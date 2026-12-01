/**
 * Sending. Three guards sit in front of the transport, in this order:
 *   K2  never email a creator who asked not to be contacted again
 *   cap never exceed DAILY_SEND_CAP
 *   once never send the same (invite_id, type) twice, however many ticks run at once (E10, E11)
 *
 * The transport is Gmail or Resend, chosen by provider(). The guards above do not care
 * which: they are about who may be emailed and how often, not about how it travels.
 *
 * Resend only: while RESEND_FROM is still Resend's test sender, creator addresses are not
 * reachable, so every message goes to MANAGER_TEST_EMAIL with the intended recipient named
 * in the first line of the body. The subject is never altered (O2). Gmail needs none of
 * this, because it can send to anyone.
 */
import { sql } from "./db";
import { htmlFromText } from "./emailhtml";
import { sendMail } from "./gmail";
import type { EmailType } from "./types";

const RESEND_URL = "https://api.resend.com/emails";

export interface SendRequest {
  invite_id: string;
  type: EmailType;
  to: string;
  subject: string;
  text: string;
  /** Set for creator-bound mail. Blocks the send when the creator has opted out. */
  creator_opted_out?: boolean;
  /** The Message-ID of the creator's reply this answers, so the thread stays one thread. */
  in_reply_to?: string;
}

export type SendResult =
  | { sent: true; provider_id: string | null; redirected_to?: string }
  | { sent: false; reason: "opted_out" | "already_sent" | "cap" | "error"; detail?: string };

export function isTestSender(from = process.env.RESEND_FROM ?? ""): boolean {
  return /resend\.dev$/i.test(from.replace(/^.*<|>$/g, "").trim());
}

/**
 * Which transport carries the mail. Gmail unless told otherwise, because Resend cannot
 * reach anyone but the account owner without a verified domain, and this project has none.
 * Everything above this line — the opt-out check, the cap, the claim — is the same either way.
 */
export function provider(): "gmail" | "resend" {
  const named = (process.env.EMAIL_PROVIDER ?? "").trim().toLowerCase();
  if (named === "gmail" || named === "resend") return named;
  return process.env.GMAIL_REFRESH_TOKEN ? "gmail" : "resend";
}

function dailyCap(): number {
  const n = Number(process.env.DAILY_SEND_CAP ?? "100");
  return Number.isFinite(n) && n > 0 ? n : 100;
}

/**
 * Claims the right to send before sending. The unique index on (invite_id, type) means two
 * concurrent scheduler ticks cannot both claim the same reminder: one insert wins, one returns 0 rows.
 */
async function claim(req: SendRequest): Promise<boolean> {
  const rows = (await sql()`
    INSERT INTO emails_sent (invite_id, type, to_email, subject)
    VALUES (${req.invite_id}, ${req.type}, ${req.to}, ${req.subject})
    ON CONFLICT (invite_id, type) DO NOTHING
    RETURNING id
  `) as { id: number }[];
  return rows.length > 0;
}

async function release(req: SendRequest): Promise<void> {
  await sql()`DELETE FROM emails_sent WHERE invite_id = ${req.invite_id} AND type = ${req.type} AND provider_id IS NULL`;
}

export async function send(req: SendRequest): Promise<SendResult> {
  if (req.creator_opted_out) return { sent: false, reason: "opted_out" };

  if ((await sendsToday()) >= dailyCap()) return { sent: false, reason: "cap" };

  if (!(await claim(req))) return { sent: false, reason: "already_sent" };

  let to = req.to;
  let text = req.text;
  let redirected: string | undefined;

  if (provider() === "gmail") {
    try {
      const sent = await sendMail({
        to,
        subject: req.subject,
        text,
        replyTo: process.env.RESEND_REPLY_TO?.trim() || undefined,
        inReplyTo: req.in_reply_to,
        // Built from the text that is going out in the same message, so the two halves
        // cannot disagree about a fee.
        html: htmlFromText(text),
      });
      await sql()`
        UPDATE emails_sent SET provider_id = ${sent.id}, sent_at = now()
        WHERE invite_id = ${req.invite_id} AND type = ${req.type} AND provider_id IS NULL
      `;
      return { sent: true, provider_id: sent.id };
    } catch (e) {
      await release(req); // E10: a failed send must be retryable
      return { sent: false, reason: "error", detail: String(e instanceof Error ? e.message : e).slice(0, 300) };
    }
  }

  if (isTestSender()) {
    const owner = process.env.MANAGER_TEST_EMAIL;
    if (!owner) {
      await release(req);
      return { sent: false, reason: "error", detail: "MANAGER_TEST_EMAIL is not set and the sender is Resend's test address" };
    }
    if (to.toLowerCase() !== owner.toLowerCase()) {
      redirected = to;
      text = `[Test mode: this message was addressed to ${to}. No domain is verified yet, so Resend can only deliver to the account owner.]\n\n${text}`;
      to = owner;
    }
  }

  /*
   * Where a reply goes.
   *
   * A creator replies to whatever address the message came from. Once RESEND_FROM is a
   * verified domain, that domain has no inbox unless its MX records point at Resend — so
   * without this, every reply would be delivered nowhere and the whole inbound half of the
   * system would be silently dead.
   *
   * RESEND_REPLY_TO is the Resend inbound address, on the .resend.app subdomain, which
   * needs no domain of its own. Unset, no reply_to is sent and replies go to the From.
   */
  const replyTo = process.env.RESEND_REPLY_TO?.trim();

  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY ?? ""}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM,
        to: [to],
        subject: req.subject,
        text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
    });
    if (!res.ok) {
      const detail = await res.text();
      await release(req); // E10: a failed send must be retryable
      return { sent: false, reason: "error", detail: `${res.status} ${detail.slice(0, 300)}` };
    }
    const body = (await res.json()) as { id?: string };
    await sql()`
      UPDATE emails_sent SET provider_id = ${body.id ?? null}, sent_at = now()
      WHERE invite_id = ${req.invite_id} AND type = ${req.type} AND provider_id IS NULL
    `;
    return { sent: true, provider_id: body.id ?? null, redirected_to: redirected };
  } catch (e) {
    await release(req);
    return { sent: false, reason: "error", detail: String(e).slice(0, 300) };
  }
}

async function sendsToday(): Promise<number> {
  const rows = (await sql()`SELECT n FROM sends_today`) as { n: number }[];
  return rows[0]?.n ?? 0;
}

/** Resend carries metadata on the inbound webhook; the body is fetched from the API. */
export async function fetchInboundBody(emailId: string): Promise<string> {
  const res = await fetch(`https://api.resend.com/emails/${emailId}`, {
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY ?? ""}` },
  });
  if (!res.ok) throw new Error(`Resend fetch ${emailId}: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { text?: string; html?: string; subject?: string };
  return (body.text ?? body.html ?? "").toString();
}
