/**
 * The HTML half of an email.
 *
 * The thing worth protecting is not the styling: it is that the HTML and the plain text
 * say the same thing. A message quoting a fee that renders 14,000 in one half and 15,000
 * in the other would be worse than having no HTML at all.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { escapeHtml, htmlFromText } from "../lib/emailhtml.ts";
import { buildMessage } from "../lib/gmail.ts";
import { compose, composeSummary } from "../lib/templates.ts";
import { buildSummary, tally } from "../lib/summary.ts";
import type { Creator, Invitation } from "../lib/types.ts";

const creator: Creator = {
  creator_id: "CR-001", name: "Ananya Rao", email: "ananya@example.com",
  niche: "skincare", standard_fee: 12000, max_fee: 15000,
};
const invitation: Invitation = {
  invite_id: "INV-001", creator_id: "CR-001", campaign: "Vitamin C serum launch",
  deliverables: "1 reel, 2 stories", post_deadline: "2026-12-20",
  manager_email: "manager@example.com",
};

/** The one that matters: no number may be lost between the two halves. */
test("every number in the text survives into the html", () => {
  for (const type of ["invite", "reminder", "proposal", "counter", "clarify", "decline", "confirm"] as const) {
    const msg = compose(type, { invitation, creator, fee: 14000 });
    const html = htmlFromText(msg.text);
    for (const n of msg.text.match(/[\d,]{3,}/g) ?? []) {
      assert.ok(html.includes(n), `${type}: ${n} missing from the html`);
    }
  }
});

test("the approved maximum never leaks into a creator's html either", () => {
  const html = htmlFromText(compose("counter", { invitation, creator, fee: 15000 }).text);
  assert.ok(html.includes("15,000"));
  assert.ok(!html.includes("25,000"));
});

test("the summary's lines stay monospaced and intact", () => {
  const rows = [
    { invite_id: "INV-001", state: { status: "CONFIRMED" as const, fee_agreed: 12000 } },
    { invite_id: "INV-002", state: { status: "DECLINED" as const, fee_agreed: null } },
  ];
  const msg = composeSummary(buildSummary(rows), "Vitamin C serum launch", tally(rows));
  const html = htmlFromText(msg.text);
  assert.match(html, /<pre[^>]*>/);
  assert.ok(html.includes("INV-001 | CONFIRMED | 12000"));
  assert.ok(html.includes("INV-002 | DECLINED | -"));
});

test("the creator's own words are quoted, not rendered as markup", () => {
  const words = '<script>alert("x")</script> & "quoted" rates';
  const msg = compose("escalation", { invitation, creator, fee: null, replyText: words });
  const html = htmlFromText(msg.text);
  assert.ok(!html.includes("<script>"), "a reply cannot inject markup into the manager's email");
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("&amp;"));
});

test("escapeHtml covers the characters that matter", () => {
  assert.equal(escapeHtml('<a href="x">&</a>'), "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
});

test("the facts panel is built from the Label: value lines", () => {
  const html = htmlFromText(compose("invite", { invitation, creator, fee: 12000 }).text);
  assert.match(html, /What we are asking for/);
  assert.match(html, /1 reel, 2 stories/);
  assert.match(html, /<table/);
});

test("a message with html is sent as multipart/alternative, text part first", () => {
  const raw = buildMessage({ to: "a@b.com", subject: "s", text: "plain words", html: "<p>styled</p>" });
  assert.match(raw, /Content-Type: multipart\/alternative; boundary="glowleaf-/);

  const textAt = raw.indexOf('Content-Type: text/plain');
  const htmlAt = raw.indexOf('Content-Type: text/html');
  assert.ok(textAt > 0 && htmlAt > 0);
  assert.ok(textAt < htmlAt, "a client picks the last part it understands, so text must come first");

  assert.ok(raw.includes(Buffer.from("plain words", "utf8").toString("base64")));
  assert.ok(raw.includes(Buffer.from("<p>styled</p>", "utf8").toString("base64")));
  assert.match(raw, /--glowleaf-[^\r\n]+--\r\n$/, "the closing boundary ends the message");
});

test("a message without html is still a single plain part", () => {
  const raw = buildMessage({ to: "a@b.com", subject: "s", text: "plain" });
  assert.match(raw, /Content-Type: text\/plain; charset="UTF-8"/);
  assert.ok(!raw.includes("multipart"));
});

test("the html carries no external stylesheet or web font to be stripped", () => {
  const html = htmlFromText(compose("invite", { invitation, creator, fee: 12000 }).text);
  assert.ok(!/<link/i.test(html));
  assert.ok(!/@import/i.test(html));
  assert.ok(!/fonts\.googleapis/i.test(html));
});

test("no style attribute is cut short by a quote inside it", () => {
  const html = htmlFromText(compose("invite", { invitation, creator, fee: 12000 }).text);
  // A double quote inside style="..." closes the attribute and discards the rest of the
  // declarations. The first draft did exactly that with "Segoe UI" and rendered serif.
  for (const attr of html.match(/style="[^"]*"/g) ?? []) {
    const body = attr.slice(7, -1);
    assert.ok(!body.includes('"'), `truncated style attribute: ${attr.slice(0, 80)}`);
    assert.ok(body.trim().endsWith(";") || /[a-z0-9%)]$/i.test(body.trim()), `style looks cut: ${attr.slice(0, 80)}`);
  }
  assert.match(html, /font-family:[^"]*sans-serif/, "the stack survives intact");
});
