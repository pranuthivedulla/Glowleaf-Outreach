/**
 * Gmail, as the transport.
 *
 * Resend cannot email anyone but the account owner until a domain is verified, and this
 * project has no domain. Gmail can: we authenticate as the account itself, so invitations
 * reach real addresses and replies come back to the same inbox.
 *
 * That removes the inbound webhook entirely. There is nothing to expose publicly and no
 * signature to verify — the scheduler tick that already runs every five minutes reads the
 * inbox instead.
 *
 * No SDK: three REST calls and a token refresh, all through fetch.
 *
 * Token lifetime depends on the OAuth app's Audience. Internal, inside a Workspace org:
 * no timed expiry, and no verification review despite Gmail's restricted scopes. External
 * and left in Testing: the refresh token dies after seven days. A Google password change
 * revokes either, and `npm run gmail-auth` issues a new one in about thirty seconds.
 */
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

export class GmailError extends Error {}

let cached: { token: string; expiresAt: number } | null = null;

/** Exchanges the refresh token for an access token, and keeps it until a minute before it dies. */
export async function accessToken(): Promise<string> {
  if (cached && Date.now() < cached.expiresAt) return cached.token;

  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  const refresh = process.env.GMAIL_REFRESH_TOKEN;
  if (!id || !secret || !refresh) {
    throw new GmailError("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GMAIL_REFRESH_TOKEN must all be set. Run: npm run gmail-auth");
  }

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: id,
      client_secret: secret,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
  });

  const body = (await res.json()) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) {
    const hint = body.error === "invalid_grant"
      ? " The refresh token has expired or been revoked - a password change does that, as does seven days on an External app in Testing status. Run: npm run gmail-auth"
      : "";
    throw new GmailError(`Token refresh failed: ${body.error ?? res.status} ${body.error_description ?? ""}.${hint}`);
  }

  cached = { token: body.access_token, expiresAt: Date.now() + ((body.expires_in ?? 3600) - 60) * 1000 };
  return cached.token;
}

/** Forgets the cached access token. Only needed in tests. */
export function resetTokenCache(): void {
  cached = null;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new GmailError(`Gmail ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

export function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(input: string): string {
  return Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

/** RFC 2047, so a subject with a rupee sign or a name in Devanagari survives the wire. */
function encodeHeader(value: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7F]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

export interface Rfc822 {
  from?: string;
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  /** The creator's Message-ID, when this message answers one. Threads the conversation. */
  inReplyTo?: string;
  /** The styled half. Sent alongside the text as multipart/alternative, never instead of it. */
  html?: string;
}

export function buildMessage(m: Rfc822): string {
  // In-Reply-To alone is enough for Gmail; References is what Outlook and Thunderbird
  // read, so both go out. A constant subject carries the rest.
  const parent = m.inReplyTo?.trim();

  const headers = [
    m.from ? `From: ${m.from}` : null,
    `To: ${m.to}`,
    m.replyTo ? `Reply-To: ${m.replyTo}` : null,
    parent ? `In-Reply-To: ${parent}` : null,
    parent ? `References: ${parent}` : null,
    `Subject: ${encodeHeader(m.subject)}`,
    "MIME-Version: 1.0",
  ].filter(Boolean) as string[];

  const textPart = Buffer.from(m.text, "utf8").toString("base64");

  if (!m.html) {
    return [
      ...headers,
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      textPart,
    ].join("\r\n");
  }

  /*
   * multipart/alternative, text part first.
   *
   * The order is part of the format rather than a preference: a client renders the LAST
   * part it understands, so text must precede html or everyone reads the plain version.
   * Both parts always go out — HTML-only mail reads as spam, and the plain half is what
   * survives a client that strips markup.
   */
  const boundary = `glowleaf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  return [
    ...headers,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    textPart,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(m.html, "utf8").toString("base64"),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

export async function sendMail(m: Rfc822): Promise<{ id: string; threadId: string }> {
  return call<{ id: string; threadId: string }>("/messages/send", {
    method: "POST",
    body: JSON.stringify({ raw: base64url(buildMessage(m)) }),
  });
}

export async function profileEmail(): Promise<string> {
  const p = await call<{ emailAddress: string }>("/profile");
  return p.emailAddress;
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
  headers?: { name: string; value: string }[];
}

interface GmailMessage {
  id: string;
  threadId: string;
  internalDate?: string;
  payload?: GmailPart;
}

/** Depth-first for the first text/plain part; falls back to text/html stripped of tags. */
export function extractBody(payload: GmailPart | undefined): string {
  if (!payload) return "";

  const walk = (p: GmailPart, want: string): string | null => {
    if (p.mimeType === want && p.body?.data) return fromBase64url(p.body.data);
    for (const child of p.parts ?? []) {
      const found = walk(child, want);
      if (found !== null) return found;
    }
    return null;
  };

  const plain = walk(payload, "text/plain");
  if (plain !== null) return plain;

  const html = walk(payload, "text/html");
  if (html !== null) return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  return payload.body?.data ? fromBase64url(payload.body.data) : "";
}

export function header(msg: GmailMessage, name: string): string {
  const h = msg.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value ?? "";
}

export interface IncomingMail {
  id: string;
  threadId: string;
  /** The RFC 822 Message-ID, which is what a reply must point at to thread. */
  messageId: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: Date;
}

/**
 * Recent mail from other people. `-from:me` keeps our own invitations out of the results,
 * which matters because every one of them carries an [INV-xxx] subject and would otherwise
 * be read straight back in as a reply.
 */
export async function listIncoming(query = "-from:me newer_than:2d", max = 25): Promise<IncomingMail[]> {
  const list = await call<{ messages?: { id: string }[] }>(
    `/messages?q=${encodeURIComponent(query)}&maxResults=${max}`,
  );

  const out: IncomingMail[] = [];
  for (const { id } of list.messages ?? []) {
    const msg = await call<GmailMessage>(`/messages/${id}?format=full`);
    out.push({
      id: msg.id,
      threadId: msg.threadId,
      messageId: header(msg, "Message-ID") || header(msg, "Message-Id"),
      from: header(msg, "From"),
      subject: header(msg, "Subject"),
      body: extractBody(msg.payload),
      receivedAt: new Date(Number(msg.internalDate ?? Date.now())),
    });
  }
  // Oldest first, so a creator who sent two replies has them applied in the order they wrote them.
  return out.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
}

/**
 * The inbox query.
 *
 * `-from:me newer_than:2d` alone fetched every newsletter and calendar invite in the
 * mailbox — 21 messages to find 1 — and did it again every five minutes. Narrowing costs
 * nothing in coverage because a reply can only reach us two ways: it carries [INV-xxx] in
 * the subject, or it comes from a creator we have written to.
 *
 * The address list deliberately covers recent invitations rather than open ones, because a
 * reply arriving after an invitation closes still has to reach the manager.
 *
 * Gmail caps query length, so the list is capped too; past that the subject clause still
 * catches anything that kept its subject, which is the overwhelming majority.
 */
export const MAX_QUERY_ADDRESSES = 25;

export function inboxQuery(creatorEmails: string[], days = 2): string {
  const valid = creatorEmails
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^\s@"(),<>]+@[^\s@"(),<>]+\.[^\s@"(),<>]+$/.test(e));
  const addresses = [...new Set(valid)].slice(0, MAX_QUERY_ADDRESSES);

  const clauses = ["subject:INV-"];
  if (addresses.length > 0) clauses.push(`from:(${addresses.join(" OR ")})`);

  return `-from:me newer_than:${days}d (${clauses.join(" OR ")})`;
}
