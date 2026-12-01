/**
 * The rubric's output checks: summary shape, subject lines, escalation contents.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { allTerminal, buildSummary, isoDate, tally } from "../lib/summary.ts";
import { compose, composeSummary, firstName, readableDate, threadSubject } from "../lib/templates.ts";
import { parseAmount, parseLabelJson } from "../lib/label.ts";
import { inviteIdFromSubject, verifySvix } from "../lib/webhook.ts";
import type { Creator, Invitation, InviteState } from "../lib/types.ts";

const creator: Creator = {
  creator_id: "CR-001",
  name: "Ananya Rao",
  email: "ananya@example.com",
  niche: "skincare",
  standard_fee: 12000,
  max_fee: 15000,
};

const invitation: Invitation = {
  invite_id: "INV-001",
  creator_id: "CR-001",
  campaign: "Vitamin C serum launch",
  deliverables: "1 reel, 2 stories",
  post_deadline: "2026-12-20",
  manager_email: "manager@example.com",
};

function st(status: InviteState["status"], fee: number | null): { status: InviteState["status"]; fee_agreed: number | null } {
  return { status, fee_agreed: fee };
}

test("O1: the summary is exactly the brief's shape, one line per invitation", () => {
  const text = buildSummary([
    { invite_id: "INV-004", state: st("ESCALATED", null) },
    { invite_id: "INV-001", state: st("CONFIRMED", 12000) },
    { invite_id: "INV-003", state: st("NO_RESPONSE", null) },
    { invite_id: "INV-002", state: st("DECLINED", null) },
  ]);
  assert.equal(
    text,
    ["INV-001 | CONFIRMED | 12000", "INV-002 | DECLINED | -", "INV-003 | NO_RESPONSE | -", "INV-004 | ESCALATED | -"].join("\n"),
  );
});

test("O1b: invitations sort by number, not by string", () => {
  const text = buildSummary([
    { invite_id: "INV-010", state: st("DECLINED", null) },
    { invite_id: "INV-002", state: st("DECLINED", null) },
  ]);
  assert.equal(text.split("\n")[0], "INV-002 | DECLINED | -");
});

test("O3: the fee column is the agreed fee, never the max unless that was agreed", () => {
  assert.equal(buildSummary([{ invite_id: "INV-001", state: st("CONFIRMED", 15000) }]), "INV-001 | CONFIRMED | 15000");
  assert.equal(buildSummary([{ invite_id: "INV-001", state: st("DECLINED", null) }]), "INV-001 | DECLINED | -");
});

test("O5: the summary waits for every invitation to be terminal", () => {
  assert.equal(allTerminal([{ invite_id: "A", state: st("CONFIRMED", 1) }, { invite_id: "B", state: st("COUNTERED", null) }]), false);
  assert.equal(allTerminal([{ invite_id: "A", state: st("CONFIRMED", 1) }, { invite_id: "B", state: st("NO_RESPONSE", null) }]), true);
  assert.equal(allTerminal([]), false, "an empty run is not a finished run");
});

test("O2: every creator-facing subject starts with [INV-xxx]", () => {
  for (const type of ["invite", "reminder", "proposal", "counter", "clarify", "decline", "confirm"] as const) {
    const msg = compose(type, { invitation, creator, fee: 13000 });
    assert.ok(msg.subject.startsWith("[INV-001]"), `${type}: ${msg.subject}`);
  }
});

test("O4: the escalation names the invitation and quotes the creator's own words", () => {
  const words = "Can we also get category exclusivity for 3 months?";
  const msg = compose("escalation", { invitation, creator, fee: null, replyText: words });
  assert.equal(msg.subject, "ESCALATION [INV-001]");
  assert.ok(msg.text.includes(words));
  assert.ok(!/we agree|we accept/i.test(msg.text), "the system neither agrees nor refuses");
});

test("O6: the emailed summary and the response body are the same text", () => {
  const lines = buildSummary([
    { invite_id: "INV-001", state: st("CONFIRMED", 12000) },
    { invite_id: "INV-002", state: st("NO_RESPONSE", null) },
  ]);
  const email = composeSummary(lines, "Vitamin C serum launch");
  assert.ok(email.text.includes(lines), "the email carries the response body's lines verbatim");
  for (const line of lines.split("\n")) assert.ok(email.text.includes(line), line);
});

test("every escalation is addressed to the manager's problem, not the creator's inbox", () => {
  for (const type of ["escalation", "escalation_unreadable", "escalation_late"] as const) {
    const msg = compose(type, { invitation, creator, fee: null, replyText: "something" });
    assert.equal(msg.subject, "ESCALATION [INV-001]", type);
    // These carry the approved maximum, which is exactly what a creator must never see.
    assert.ok(msg.text.includes("Approved max"), type);
    assert.ok(msg.text.includes(creator.email), `${type}: tells the manager who to reply to`);
  }
});

test("a late reply escalation promises the creator nothing", () => {
  const msg = compose("escalation_late", { invitation, creator, fee: null, replyText: "Yes, 12000 works" });
  assert.match(msg.text, /already closed/);
  assert.match(msg.text, /Nothing has been promised/);
  assert.ok(msg.text.includes("Yes, 12000 works"));
});

test("the summary subject is exactly the brief's wording", () => {
  assert.equal(composeSummary("INV-001 | CONFIRMED | 12000", "Vitamin C serum launch").subject, "Creator outreach summary");
});

test("no email body quotes a fee above the approved max", () => {
  const msg = compose("counter", { invitation, creator, fee: 15000 });
  assert.ok(msg.text.includes("15,000"));
  assert.ok(!msg.text.includes("25,000"));
});

test("label parsing: a Hinglish ask yields an amount; junk falls back to UNCLEAR", () => {
  assert.deepEqual(parseLabelJson('{"label":"ASK_AMOUNT","amount":15000}'), {
    label: "ASK_AMOUNT", amount: 15000, fallback: false, raw: '{"label":"ASK_AMOUNT","amount":15000}',
  });
  assert.equal(parseLabelJson('{"label":"MAYBE"}').label, "UNCLEAR");
  assert.equal(parseLabelJson("not json at all").label, "UNCLEAR");
  assert.equal(parseLabelJson('{"label":"ASK_AMOUNT","amount":"Rs. 12,000"}').amount, 12000);
  assert.equal(parseAmount("15k"), 15000);
  assert.equal(parseAmount("1.2 lakh"), 120000);
  assert.equal(parseAmount("let's discuss"), null);
});

test("the invite id is read back out of a reply subject", () => {
  assert.equal(inviteIdFromSubject("Re: [INV-003] Collaboration"), "INV-003");
  assert.equal(inviteIdFromSubject("Re: your email"), null);
  assert.equal(inviteIdFromSubject(undefined), null);
});

test("an unsigned or stale webhook is refused", () => {
  assert.equal(verifySvix("", { id: "a", timestamp: "1", signature: "v1,x" }, "{}").ok, false);
  assert.equal(verifySvix("whsec_" + Buffer.from("key").toString("base64"), { id: null, timestamp: null, signature: null }, "{}").ok, false);
  const old = verifySvix("whsec_" + Buffer.from("key").toString("base64"), { id: "a", timestamp: "1000", signature: "v1,x" }, "{}");
  assert.equal(old.ok, false);
  assert.match(old.reason!, /timestamp/);
});

test("a correctly signed webhook passes", async () => {
  const { createHmac } = await import("node:crypto");
  const secret = "whsec_" + Buffer.from("supersecretkey").toString("base64");
  const body = JSON.stringify({ type: "email.received" });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64"))
    .update(`msg_1.${ts}.${body}`)
    .digest("base64");
  assert.equal(verifySvix(secret, { id: "msg_1", timestamp: ts, signature: `v1,${sig}` }, body).ok, true);
});

/**
 * The outreach bodies. These are judged by hand for tone, but a few properties are not
 * matters of taste: the greeting, the date, and never claiming something the roster does
 * not record.
 */
test("the greeting uses a first name, and copes with odd ones", () => {
  assert.equal(firstName("Ananya Rao"), "Ananya");
  assert.equal(firstName("  Kabir   Shetty "), "Kabir");
  assert.equal(firstName("Rhea"), "Rhea");
  assert.equal(firstName(""), "there", "a blank name must not produce 'Hi ,'");
});

test("dates are written for people, not parsers", () => {
  assert.equal(readableDate("2026-12-22"), "22 December 2026");
  assert.equal(readableDate("not a date"), "not a date", "an unparseable value is shown as-is, not as Invalid Date");
});

test("the invitation says what is wanted, when, and what it pays", () => {
  const msg = compose("invite", { invitation, creator, fee: 12000 });
  assert.ok(msg.text.includes("1 reel, 2 stories"));
  assert.ok(msg.text.includes("20 December 2026"), msg.text);
  assert.ok(msg.text.includes("INR 12,000"));
  assert.ok(msg.text.includes("Hi Ananya,"));
  assert.ok(!msg.text.includes("Ananya Rao"), "no surname in the greeting");
});

test("the invitation says the line-up is confirmed today, not that the campaign ends today", () => {
  const msg = compose("invite", { invitation, creator, fee: 12000 });
  assert.match(msg.text, /confirming the line-up for this one today/);
  // The campaign posts on the deadline; only the decision happens today. Saying otherwise
  // is both false and the kind of manufactured urgency a creator reads straight through.
  assert.ok(!/campaign (closes|ends) today/i.test(msg.text));
  assert.ok(msg.text.includes("20 December 2026"), "and the real deadline is still stated");
});

test("the invitation tells them they can opt out", () => {
  assert.match(compose("invite", { invitation, creator, fee: 12000 }).text, /not email you again/);
});

test("the niche is used to say who we approached, never to praise work we have not seen", () => {
  const withNiche = compose("invite", { invitation, creator, fee: 12000 });
  assert.ok(withNiche.text.includes("small group of skincare creators"));
  assert.ok(!/your (last|recent|latest)\b/i.test(withNiche.text), "rule 6: no invented compliment");

  const noNiche = compose("invite", { invitation, creator: { ...creator, niche: "" }, fee: 12000 });
  assert.ok(!noNiche.text.includes("small group of"), "a blank niche drops the sentence entirely");
  assert.ok(noNiche.text.includes("INR 12,000"), "and the rest of the email still stands");
});

test("the counter says plainly that it is the limit, without naming a higher number", () => {
  const msg = compose("counter", { invitation, creator, fee: 15000 });
  assert.ok(msg.text.includes("INR 15,000"));
  assert.ok(!msg.text.includes("25,000"));
  assert.match(msg.text, /cannot go past it/);
});

/**
 * One conversation per invitation. A subject that changed with every message meant an
 * invitation, a proposal and a confirmation arrived as three unrelated threads — the
 * opposite of what the brief wants the invite id in the subject to achieve.
 */
test("every creator-facing email shares one subject, so it is one thread", () => {
  const subjects = new Set(
    (["invite", "reminder", "proposal", "counter", "clarify", "decline", "confirm"] as const).map(
      (type) => compose(type, { invitation, creator, fee: 13000 }).subject,
    ),
  );
  assert.equal(subjects.size, 1, `expected one subject, got ${[...subjects].join(" | ")}`);
  assert.equal([...subjects][0], "[INV-001] Vitamin C serum launch with Glowleaf");
});

test("the manager's mail keeps its own subjects, which the brief fixes", () => {
  assert.equal(compose("escalation", { invitation, creator, fee: null }).subject, "ESCALATION [INV-001]");
  assert.equal(composeSummary("x", "y").subject, "Creator outreach summary");
});

test("the thread subject still starts with the invite id, whatever the campaign is called", () => {
  assert.equal(threadSubject("INV-042", "Retinol relaunch"), "[INV-042] Retinol relaunch with Glowleaf");
  assert.ok(threadSubject("INV-042", "x").startsWith("[INV-042]"));
});

/**
 * The counts under the summary. The brief's block of lines must survive untouched; the
 * context goes beneath it, because one line per invitation is a scoreboard and the manager
 * has to act on it.
 */
test("the brief's lines stay verbatim and contiguous, with the counts below", () => {
  const rows = [
    { invite_id: "INV-001", state: st("CONFIRMED", 12000) },
    { invite_id: "INV-002", state: st("CONFIRMED", 9000) },
    { invite_id: "INV-003", state: st("DECLINED", null) },
    { invite_id: "INV-004", state: st("ESCALATED", null) },
    { invite_id: "INV-005", state: st("NO_RESPONSE", null) },
  ];
  const lines = buildSummary(rows);
  const msg = composeSummary(lines, "Vitamin C serum launch", tally(rows));

  // The block appears exactly once, intact, with nothing inserted between its lines.
  assert.ok(msg.text.includes(lines), "the block is verbatim");
  const body = msg.text.split("\n");
  const first = body.indexOf("INV-001 | CONFIRMED | 12000");
  assert.deepEqual(body.slice(first, first + 5), lines.split("\n"), "contiguous");

  assert.match(msg.text, /5 invitations: 2 confirmed, 1 declined, 1 escalated, 1 no response\./);
  assert.match(msg.text, /Committed spend: INR 21,000\./);
  assert.match(msg.text, /The escalation was emailed separately/);
});

test("the counts add up to the invitations, and spend counts only agreed fees", () => {
  const rows = [
    { invite_id: "INV-001", state: st("CONFIRMED", 15000) },
    { invite_id: "INV-002", state: st("DECLINED", null) },
  ];
  const t = tally(rows);
  assert.equal(t.confirmed + t.declined + t.escalated + t.no_response, t.total);
  assert.equal(t.spend, 15000, "a declined invitation contributes nothing");
});

test("a single-invitation run reads as one invitation, not 1 invitations", () => {
  const rows = [{ invite_id: "INV-LIVE-2", state: st("ESCALATED", null) }];
  const msg = composeSummary(buildSummary(rows), "Vitamin C serum launch", tally(rows));
  assert.match(msg.text, /1 invitation: 0 confirmed, 0 declined, 1 escalated, 0 no response\./);
  assert.match(msg.text, /Committed spend: INR 0\./);
});

test("with no stats the summary is exactly what it always was", () => {
  const lines = buildSummary([{ invite_id: "INV-001", state: st("CONFIRMED", 12000) }]);
  assert.equal(composeSummary(lines, "Campaign").text, "Campaign\n\nINV-001 | CONFIRMED | 12000\n");
});

test("a Postgres date reaches the template as an ISO date, not as 'Tue Dec 22'", () => {
  // A live invitation went out reading "Live by: Tue Dec 22" because String(date) was
  // sliced instead of formatted, and readableDate passed the unparseable result through.
  assert.equal(isoDate(new Date("2026-12-22T00:00:00Z")), "2026-12-22");
  assert.equal(readableDate(isoDate(new Date("2026-12-22T00:00:00Z"))), "22 December 2026");
  assert.equal(isoDate("2026-12-22"), "2026-12-22", "a string that is already ISO is left alone");
  assert.equal(isoDate(null), "");
});

/**
 * The opening email must not advertise that there is room above the standard fee. The
 * rules will pay up to the approved maximum to a creator who asks, so telling every
 * creator that we "will see what we can do" is money given away before anyone negotiates.
 */
test("the invitation does not signal that the fee is negotiable", () => {
  const text = compose("invite", { invitation, creator, fee: 12000 }).text;
  for (const leak of [
    /see what we can do/i,
    /flexib/i,
    /negotiab/i,
    /room (to|for) move/i,
    /best (we can|offer)/i,
    /starting (point|offer)/i,
  ]) {
    assert.ok(!leak.test(text), `the invitation hints at headroom: ${leak}`);
  }
  // It must still invite them to name a figure, or the fee rules never get one.
  assert.match(text, /if it does not, what would/i);
});

test("the counter is allowed to say it is the limit, because it is", () => {
  const text = compose("counter", { invitation, creator, fee: 15000 }).text;
  assert.match(text, /cannot go past it/);
});
