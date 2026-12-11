/**
 * What happens when the labeller fails.
 *
 * The rule being protected: a model outage must never be charged to the creator. An
 * ambiguous reply earns them their one clarification; an unreachable model earns them
 * nothing, because we do not yet know what they said.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { labelReply, parseLabelJson } from "../lib/label.ts";
import {
  applyReply, BRIEF_TIMERS, dispositionFor, MAX_LABEL_ATTEMPTS, openInvitation, unreadableReply,
} from "../lib/rules.ts";
import { compose } from "../lib/templates.ts";
import { newState, type Creator, type Invitation, type InviteState } from "../lib/types.ts";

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

function invited(): InviteState {
  return openInvitation({ ...newState(), invited_at: "2026-11-29T06:00:00.000Z" }, creator).state;
}

test("a reply the model read is applied, however ambiguous", () => {
  assert.deepEqual(dispositionFor(false, 1, 10, BRIEF_TIMERS), { kind: "apply" });
  assert.deepEqual(dispositionFor(false, 9, 300, BRIEF_TIMERS), { kind: "apply" }, "attempts are irrelevant once it reads");
});

test("a failed label is deferred, not applied", () => {
  const d = dispositionFor(true, 1, 10, BRIEF_TIMERS);
  assert.equal(d.kind, "defer");
  assert.match(d.kind === "defer" ? d.reason : "", /retry/);
});

test("deferring gives up after the attempt limit, and escalates", () => {
  assert.equal(dispositionFor(true, MAX_LABEL_ATTEMPTS - 1, 10, BRIEF_TIMERS).kind, "defer");
  const d = dispositionFor(true, MAX_LABEL_ATTEMPTS, 10, BRIEF_TIMERS);
  assert.equal(d.kind, "escalate");
  assert.match(d.kind === "escalate" ? d.reason : "", /after 3 attempts/);
});

test("the two-hour cutoff escalates an unreadable reply rather than waiting out the attempts", () => {
  const d = dispositionFor(true, 1, 121, BRIEF_TIMERS);
  assert.equal(d.kind, "escalate");
  assert.match(d.kind === "escalate" ? d.reason : "", /before the two-hour cutoff/);
});

test("an unreadable reply escalates to the manager and agrees to nothing", () => {
  const o = unreadableReply(invited(), "could not be labelled after 3 attempts");
  assert.equal(o.state.status, "ESCALATED");
  assert.deepEqual(o.send, ["escalation_unreadable"]);
  assert.equal(o.quoted_fee, null, "no fee is guessed at");
  assert.equal(o.state.fee_agreed, null);
  assert.equal(o.state.clarify_count, 0, "the creator's clarification is untouched");
});

test("K2 still holds: an opted-out creator's unreadable reply sends nothing", () => {
  const out = applyReply(invited(), creator, "OPT_OUT", null).state;
  assert.deepEqual(unreadableReply(out, "could not be labelled").send, []);
});

test("an invitation that has already closed is not escalated twice", () => {
  const confirmed = applyReply(invited(), creator, "YES", null).state;
  const o = unreadableReply(confirmed, "could not be labelled");
  assert.deepEqual(o.send, []);
  assert.equal(o.state.status, "CONFIRMED");
});

test("the escalation says the system could not read it, and carries the creator's words", () => {
  const words = "haan bhai 12k chalega";
  const msg = compose("escalation_unreadable", { invitation, creator, fee: null, replyText: words });
  assert.equal(msg.subject, "ESCALATION [INV-001]");
  assert.ok(msg.text.includes(words));
  assert.match(msg.text, /could not read the reply/);
  assert.match(msg.text, /no fee has been guessed at/);
});

test("the two unclear paths stay separate: ambiguity still spends the clarification", () => {
  const ambiguous = applyReply(invited(), creator, "UNCLEAR", null);
  assert.deepEqual(ambiguous.send, ["clarify"]);
  assert.equal(ambiguous.state.clarify_count, 1);

  // Two genuine ambiguities still reach DECLINED, exactly as C7 requires.
  const second = applyReply(ambiguous.state, creator, "UNCLEAR", null);
  assert.equal(second.state.status, "DECLINED");
});

test("an empty reply is a real case, not a labeller failure", async () => {
  const out = await labelReply("   ");
  assert.equal(out.label, "UNCLEAR");
  assert.equal(out.fallback, false, "E8: silence from the creator is theirs, not ours");
  assert.deepEqual(dispositionFor(out.fallback, 1, 10, BRIEF_TIMERS), { kind: "apply" });
});

test("a missing key or junk from the model is a labeller failure", async () => {
  const key = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const out = await labelReply("Yes, 12000 works");
    assert.equal(out.fallback, true);
    assert.equal(dispositionFor(out.fallback, 1, 10, BRIEF_TIMERS).kind, "defer");
  } finally {
    if (key !== undefined) process.env.GEMINI_API_KEY = key;
  }

  assert.equal(parseLabelJson("<html>502 Bad Gateway</html>").fallback, true);
  assert.equal(parseLabelJson('{"label":"PROBABLY_YES"}').fallback, true);
});

test("the old RIGHTS label is still understood, rather than discarded as unparseable", () => {
  const out = parseLabelJson('{"label":"RIGHTS","amount":null}');
  assert.equal(out.label, "CONDITIONS", "same meaning, narrower old name");
  assert.equal(out.fallback, false);
});
