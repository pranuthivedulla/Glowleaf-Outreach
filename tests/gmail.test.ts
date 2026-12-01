/**
 * The Gmail transport's pure parts: building a message, reading one back, and choosing
 * which transport carries the mail. Nothing here touches the network.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  base64url, buildMessage, extractBody, fromBase64url, header, inboxQuery, MAX_QUERY_ADDRESSES,
} from "../lib/gmail.ts";
import { provider } from "../lib/email.ts";

function b64url(s: string): string {
  return Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

test("base64url round-trips, and uses the url alphabet", () => {
  const s = "subject?with/slashes+and=padding";
  assert.equal(fromBase64url(base64url(s)), s);
  assert.ok(!base64url("????").includes("+"));
  assert.ok(!base64url("????").includes("/"));
  assert.ok(!base64url("a").includes("="));
});

test("a message carries the headers Gmail needs, and the body survives", () => {
  const raw = buildMessage({
    to: "ananya@example.com",
    subject: "[INV-001] Collaboration on Vitamin C serum launch",
    text: "Hi Ananya,\n\nFee: INR 12,000\n",
    replyTo: "glowleaf@abc123.resend.app",
  });

  assert.match(raw, /^To: ananya@example\.com\r\n/m);
  assert.match(raw, /^Reply-To: glowleaf@abc123\.resend\.app\r\n/m);
  assert.match(raw, /^Subject: \[INV-001\] Collaboration on Vitamin C serum launch\r\n/m);
  assert.match(raw, /^Content-Type: text\/plain; charset="UTF-8"\r\n/m);

  const body = raw.split("\r\n\r\n").slice(1).join("\r\n\r\n");
  assert.equal(Buffer.from(body, "base64").toString("utf8"), "Hi Ananya,\n\nFee: INR 12,000\n");
});

test("Reply-To is left out when there is nowhere to reply to", () => {
  const raw = buildMessage({ to: "a@b.com", subject: "x", text: "y" });
  assert.ok(!raw.includes("Reply-To:"));
});

test("a non-ASCII subject is encoded rather than sent raw", () => {
  const raw = buildMessage({ to: "a@b.com", subject: "[INV-001] ₹12,000 तय", text: "." });
  assert.match(raw, /^Subject: =\?UTF-8\?B\?/m);
  const encoded = raw.match(/^Subject: =\?UTF-8\?B\?(.+)\?=$/m)![1];
  assert.equal(Buffer.from(encoded, "base64").toString("utf8"), "[INV-001] ₹12,000 तय");
});

test("the plain-text part is preferred, however deeply nested", () => {
  const payload = {
    mimeType: "multipart/mixed",
    parts: [
      { mimeType: "text/html", body: { data: b64url("<p>html version</p>") } },
      {
        mimeType: "multipart/alternative",
        parts: [{ mimeType: "text/plain", body: { data: b64url("Yes, 12000 works") } }],
      },
    ],
  };
  assert.equal(extractBody(payload), "Yes, 12000 works");
});

test("an html-only reply is stripped rather than dropped", () => {
  const payload = { mimeType: "text/html", body: { data: b64url("<div><p>Bhai 18k</p></div>") } };
  assert.equal(extractBody(payload), "Bhai 18k");
});

test("a single-part plain message, and an empty one", () => {
  assert.equal(extractBody({ mimeType: "text/plain", body: { data: b64url("ok") } }), "ok");
  assert.equal(extractBody(undefined), "");
  assert.equal(extractBody({ mimeType: "text/plain" }), "", "E8: an empty reply is read as empty, not a crash");
});

test("headers are found whatever case Gmail returns them in", () => {
  const msg = {
    id: "1",
    threadId: "1",
    payload: { headers: [{ name: "From", value: "Ananya <a@b.com>" }, { name: "SUBJECT", value: "Re: [INV-001] hi" }] },
  };
  assert.equal(header(msg, "from"), "Ananya <a@b.com>");
  assert.equal(header(msg, "Subject"), "Re: [INV-001] hi");
  assert.equal(header(msg, "Bcc"), "");
});

test("the transport defaults to Gmail when a refresh token exists", () => {
  const saved = [process.env.EMAIL_PROVIDER, process.env.GMAIL_REFRESH_TOKEN];
  try {
    delete process.env.EMAIL_PROVIDER;

    process.env.GMAIL_REFRESH_TOKEN = "1//token";
    assert.equal(provider(), "gmail");

    delete process.env.GMAIL_REFRESH_TOKEN;
    assert.equal(provider(), "resend", "without a token there is nothing to authenticate with");

    process.env.EMAIL_PROVIDER = "resend";
    process.env.GMAIL_REFRESH_TOKEN = "1//token";
    assert.equal(provider(), "resend", "an explicit choice wins");

    process.env.EMAIL_PROVIDER = "nonsense";
    assert.equal(provider(), "gmail", "an unknown name falls back to what is configured");
  } finally {
    delete process.env.EMAIL_PROVIDER;
    delete process.env.GMAIL_REFRESH_TOKEN;
    if (saved[0] !== undefined) process.env.EMAIL_PROVIDER = saved[0];
    if (saved[1] !== undefined) process.env.GMAIL_REFRESH_TOKEN = saved[1];
  }
});

test("a reply carries the headers that thread it", () => {
  const raw = buildMessage({
    to: "a@b.com",
    subject: "[INV-001] Vitamin C serum launch with Glowleaf",
    text: "yes",
    inReplyTo: "<CAF=abc123@mail.gmail.com>",
  });
  assert.match(raw, /^In-Reply-To: <CAF=abc123@mail\.gmail\.com>\r\n/m);
  // Gmail reads In-Reply-To; Outlook and Thunderbird read References.
  assert.match(raw, /^References: <CAF=abc123@mail\.gmail\.com>\r\n/m);
});

test("a first contact carries neither header, having nothing to reply to", () => {
  const raw = buildMessage({ to: "a@b.com", subject: "x", text: "y" });
  assert.ok(!raw.includes("In-Reply-To:"));
  assert.ok(!raw.includes("References:"));
});

/**
 * The inbox query. A tick was reading 21 messages to find 1, every five minutes, because
 * the query was "everything not from me in the last two days".
 */
test("the query looks for an invite id or a creator we have written to", () => {
  const q = inboxQuery(["ananya@example.com", "dev@example.com"]);
  assert.match(q, /^-from:me newer_than:2d /);
  assert.match(q, /subject:INV-/);
  assert.match(q, /from:\(ananya@example\.com OR dev@example\.com\)/);
});

test("with no creators on file it still catches anything carrying an invite id", () => {
  const q = inboxQuery([]);
  assert.equal(q, "-from:me newer_than:2d (subject:INV-)");
});

test("addresses are de-duplicated, lower-cased and capped", () => {
  const q = inboxQuery(["A@b.com", "a@b.com", " A@B.com "]);
  assert.equal(q.match(/a@b\.com/g)?.length, 1);

  const many = Array.from({ length: 40 }, (_, i) => `c${i}@example.com`);
  const capped = inboxQuery(many);
  assert.equal(capped.match(/@example\.com/g)?.length, MAX_QUERY_ADDRESSES);
  assert.match(capped, /subject:INV-/, "the subject clause still covers the rest");
});

test("an address that would break the query is left out rather than escaped badly", () => {
  const q = inboxQuery(["ok@example.com", "not an address", "a(b)@example.com", ""]);
  assert.match(q, /from:\(ok@example\.com\)/);
  assert.ok(!q.includes("not an address"));
  assert.ok(!q.includes("a(b)"));
});

test("the window is adjustable, because the cutoff is", () => {
  assert.match(inboxQuery([], 7), /newer_than:7d/);
});
