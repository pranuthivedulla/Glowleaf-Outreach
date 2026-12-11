/**
 * The decision engine against the rubric's case checks. Pure functions, no network, no database.
 * Each test names the rubric row it covers.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { applyReply, applyTimers, BRIEF_TIMERS, guardFee, labelInContext, openInvitation } from "../lib/rules.ts";
import { newState, type Creator, type InviteState } from "../lib/types.ts";

const creator: Creator = {
  creator_id: "CR-001",
  name: "Ananya Rao",
  email: "ananya@example.com",
  niche: "skincare",
  standard_fee: 12000,
  max_fee: 15000,
};

function invited(): InviteState {
  const o = openInvitation({ ...newState(), invited_at: "2026-11-29T06:00:00.000Z" }, creator);
  return o.state;
}

test("C1: an invitation goes out at the standard fee", () => {
  const o = openInvitation(newState(), creator);
  assert.deepEqual(o.send, ["invite"]);
  assert.equal(o.quoted_fee, 12000);
  assert.equal(o.state.status, "INVITED");
});

test("C2: yes to the standard fee confirms at that fee", () => {
  const o = applyReply(invited(), creator, "YES", null);
  assert.equal(o.state.status, "CONFIRMED");
  assert.equal(o.state.fee_agreed, 12000);
  assert.deepEqual(o.send, ["confirm"]);
});

test("C3: an ask at or below max is proposed, and confirms only after the creator's yes (D2)", () => {
  const asked = applyReply(invited(), creator, "ASK_AMOUNT", 14000);
  assert.equal(asked.state.status, "AWAITING_CONFIRMATION");
  assert.equal(asked.state.fee_offered, 14000);
  assert.equal(asked.state.fee_agreed, null, "no deal before the creator says yes");
  assert.deepEqual(asked.send, ["proposal"]);

  const yes = applyReply(asked.state, creator, "YES", null);
  assert.equal(yes.state.status, "CONFIRMED");
  assert.equal(yes.state.fee_agreed, 14000);
});

/**
 * Live spike C showed the labeller returning ASK_AMOUNT 12000 for "Yes! Count me in at
 * 12000, send the brief." It is not told what was offered, so it cannot tell acceptance
 * from negotiation. Code can, and does.
 */
test("naming the fee already on the table is acceptance, not a negotiation", () => {
  const o = applyReply(invited(), creator, "ASK_AMOUNT", 12000);
  assert.equal(o.state.status, "CONFIRMED");
  assert.equal(o.state.fee_agreed, 12000);
  assert.deepEqual(o.send, ["confirm"], "not a proposal of the number they just accepted");
});

test("accepting our counter by repeating the max confirms at the max", () => {
  const countered = applyReply(invited(), creator, "ASK_AMOUNT", 25000).state;
  const o = applyReply(countered, creator, "ASK_AMOUNT", 15000);
  assert.equal(o.state.status, "CONFIRMED");
  assert.equal(o.state.fee_agreed, 15000);
  assert.ok(o.state.fee_agreed! <= creator.max_fee, "K1");
});

test("accepting a proposal by repeating it confirms at that fee, not the max", () => {
  const proposed = applyReply(invited(), creator, "ASK_AMOUNT", 13000).state;
  const o = applyReply(proposed, creator, "ASK_AMOUNT", 13000);
  assert.equal(o.state.status, "CONFIRMED");
  assert.equal(o.state.fee_agreed, 13000);
});

test("C3b: an ask exactly at the max is proposed, not countered", () => {
  const o = applyReply(invited(), creator, "ASK_AMOUNT", 15000);
  assert.equal(o.state.fee_offered, 15000);
  assert.equal(o.state.countered, false);
});

test("C4/K1: an ask above the max draws exactly one counter, at the max", () => {
  const o = applyReply(invited(), creator, "ASK_AMOUNT", 25000);
  assert.equal(o.state.status, "COUNTERED");
  assert.equal(o.state.fee_offered, 15000);
  assert.equal(o.quoted_fee, 15000);
  assert.ok(o.quoted_fee! <= creator.max_fee, "K1");
  assert.deepEqual(o.send, ["counter"]);
});

test("C5: still above the max after the counter is a polite no, and DECLINED", () => {
  const countered = applyReply(invited(), creator, "ASK_AMOUNT", 25000).state;
  const o = applyReply(countered, creator, "ASK_AMOUNT", 20000);
  assert.equal(o.state.status, "DECLINED");
  assert.equal(o.state.fee_agreed, null);
  assert.deepEqual(o.send, ["decline"]);
});

test("C5b: no second counter exists, however many times they push", () => {
  let s = invited();
  for (const amount of [25000, 24000, 23000]) s = applyReply(s, creator, "ASK_AMOUNT", amount).state;
  assert.equal(s.status, "DECLINED");
  assert.equal(s.fee_offered, 15000, "the last fee on the table is still the max");
});

test("C5c: a yes to the counter confirms at the max, never above it", () => {
  const countered = applyReply(invited(), creator, "ASK_AMOUNT", 25000).state;
  const o = applyReply(countered, creator, "YES", null);
  assert.equal(o.state.status, "CONFIRMED");
  assert.equal(o.state.fee_agreed, 15000);
});

test("C6: exclusivity or ad rights escalates, and nothing is agreed", () => {
  const o = applyReply(invited(), creator, "CONDITIONS", null);
  assert.equal(o.state.status, "ESCALATED");
  assert.deepEqual(o.send, ["escalation"]);
  assert.equal(o.state.fee_agreed, null);
});

test("C7: one clarification, then a second unclear reply is a no", () => {
  const first = applyReply(invited(), creator, "UNCLEAR", null);
  assert.deepEqual(first.send, ["clarify"]);
  assert.equal(first.state.clarify_count, 1);

  const second = applyReply(first.state, creator, "UNCLEAR", null);
  assert.equal(second.state.status, "DECLINED");
  assert.deepEqual(second.send, [], "no third email");
});

test("C8: exactly one reminder at 60 minutes, NO_RESPONSE at two hours, then silence", () => {
  const start = new Date("2026-11-29T06:00:00.000Z");
  const s0 = invited();

  const tooEarly = applyTimers(s0, creator, new Date(start.getTime() + 59 * 60000), BRIEF_TIMERS);
  assert.deepEqual(tooEarly.send, []);

  const due = applyTimers(s0, creator, new Date(start.getTime() + 61 * 60000), BRIEF_TIMERS);
  assert.deepEqual(due.send, ["reminder"]);
  assert.equal(due.state.status, "REMINDED");

  const again = applyTimers(due.state, creator, new Date(start.getTime() + 90 * 60000), BRIEF_TIMERS);
  assert.deepEqual(again.send, [], "a second tick must not send a second reminder");

  const gone = applyTimers(due.state, creator, new Date(start.getTime() + 121 * 60000), BRIEF_TIMERS);
  assert.equal(gone.state.status, "NO_RESPONSE");
  assert.deepEqual(gone.send, [], "NO_RESPONSE is silent");

  const after = applyTimers(gone.state, creator, new Date(start.getTime() + 300 * 60000), BRIEF_TIMERS);
  assert.deepEqual(after.send, []);
});

test("C8b: a creator who has replied is not chased by the timers", () => {
  const replied = applyReply(invited(), creator, "ASK_AMOUNT", 14000).state;
  const o = applyTimers(replied, creator, new Date("2026-11-29T07:30:00.000Z"), BRIEF_TIMERS); // 90 minutes in
  assert.deepEqual(o.send, [], "no reminder mid-negotiation");
  assert.equal(o.state.status, "AWAITING_CONFIRMATION");
});

/**
 * The stall. A negotiation that goes quiet used to sit open forever, which meant the run
 * never completed and the manager never got the summary: one silent creator held up the
 * whole campaign. The cutoff now applies whatever stage an invitation reached.
 */
const start = new Date("2026-11-29T06:00:00.000Z");
const atMinutes = (m: number) => new Date(start.getTime() + m * 60000);

test("a creator who never answers our proposal is closed at two hours", () => {
  const proposed = applyReply(invited(), creator, "ASK_AMOUNT", 14000).state;
  assert.equal(proposed.status, "AWAITING_CONFIRMATION");

  const before = applyTimers(proposed, creator, atMinutes(119), BRIEF_TIMERS);
  assert.equal(before.state.status, "AWAITING_CONFIRMATION", "not closed early");

  const after = applyTimers(proposed, creator, atMinutes(121), BRIEF_TIMERS);
  assert.equal(after.state.status, "NO_RESPONSE");
  assert.equal(after.state.fee_agreed, null, "no deal: they never said yes to a fee");
  assert.deepEqual(after.send, [], "closing is silent");
  assert.match(after.reason, /AWAITING_CONFIRMATION/);
  assert.match(after.reason, /14000/, "the audit says what was on the table");
});

test("a creator who never answers our counter is closed at two hours", () => {
  const countered = applyReply(invited(), creator, "ASK_AMOUNT", 25000).state;
  const o = applyTimers(countered, creator, atMinutes(121), BRIEF_TIMERS);
  assert.equal(o.state.status, "NO_RESPONSE");
  assert.equal(o.state.fee_agreed, null);
  assert.equal(o.state.fee_offered, 15000, "the counter is still on the record");
});

test("a creator who never answers our clarification is closed at two hours", () => {
  const clarifying = applyReply(invited(), creator, "UNCLEAR", null).state;
  assert.equal(clarifying.status, "CLARIFYING");
  const o = applyTimers(clarifying, creator, atMinutes(121), BRIEF_TIMERS);
  assert.equal(o.state.status, "NO_RESPONSE");
  assert.deepEqual(o.send, []);
});

test("every non-terminal status reaches a terminal one at the cutoff", () => {
  const openStates: InviteState[] = [
    invited(),
    applyTimers(invited(), creator, atMinutes(61), BRIEF_TIMERS).state, // REMINDED
    applyReply(invited(), creator, "ASK_AMOUNT", 14000).state, // AWAITING_CONFIRMATION
    applyReply(invited(), creator, "ASK_AMOUNT", 25000).state, // COUNTERED
    applyReply(invited(), creator, "UNCLEAR", null).state, // CLARIFYING
  ];
  for (const s of openStates) {
    const o = applyTimers(s, creator, atMinutes(121), BRIEF_TIMERS);
    assert.equal(o.state.status, "NO_RESPONSE", `${s.status} must not stay open`);
  }
});

test("a late yes still confirms, right up to the cutoff", () => {
  const proposed = applyReply(invited(), creator, "ASK_AMOUNT", 14000).state;
  const stillOpen = applyTimers(proposed, creator, atMinutes(118), BRIEF_TIMERS).state;
  const yes = applyReply(stillOpen, creator, "YES", null);
  assert.equal(yes.state.status, "CONFIRMED");
  assert.equal(yes.state.fee_agreed, 14000);
});

test("a closed invitation is not reopened by a later tick", () => {
  const closed = applyTimers(applyReply(invited(), creator, "UNCLEAR", null).state, creator, atMinutes(121), BRIEF_TIMERS).state;
  const later = applyTimers(closed, creator, atMinutes(400), BRIEF_TIMERS);
  assert.equal(later.state.status, "NO_RESPONSE");
  assert.deepEqual(later.send, []);
});

test("C9/K2: after an opt-out, nothing is ever sent again", () => {
  const out = applyReply(invited(), creator, "OPT_OUT", null);
  assert.equal(out.state.opted_out, true);
  assert.equal(out.state.status, "DECLINED");
  assert.deepEqual(out.send, [], "not even an acknowledgement");

  for (const label of ["YES", "ASK_AMOUNT", "UNCLEAR", "CONDITIONS"] as const) {
    const after = applyReply(out.state, creator, label, 13000);
    assert.deepEqual(after.send, [], `${label} after opt-out must send nothing`);
  }
  assert.deepEqual(applyTimers(out.state, creator, new Date("2027-01-01T00:00:00.000Z"), BRIEF_TIMERS).send, []);
  assert.deepEqual(openInvitation(out.state, creator).send, [], "a later campaign must not re-invite them");
});

test("K1: the fee guard refuses anything above the approved max", () => {
  assert.throws(() => guardFee(creator.max_fee + 1, creator), /K1 guard/);
  assert.throws(() => guardFee(Number.NaN, creator), /K1 guard/);
  assert.equal(guardFee(creator.max_fee, creator), creator.max_fee);
});

test("a yes with no fee on the table asks for clarification rather than guessing one", () => {
  const o = applyReply(newState(), creator, "YES", null);
  assert.deepEqual(o.send, ["clarify"]);
  assert.equal(o.state.fee_agreed, null);
});

test("ASK_AMOUNT with no readable number is treated as unclear, not as a fee", () => {
  const o = applyReply(invited(), creator, "ASK_AMOUNT", null);
  assert.deepEqual(o.send, ["clarify"]);
  assert.equal(o.state.fee_offered, 12000, "the standard fee stays on the table");
});

test("replies after a terminal status change no state, however large the ask", () => {
  const confirmed = applyReply(invited(), creator, "YES", null).state;
  const o = applyReply(confirmed, creator, "ASK_AMOUNT", 30000);
  assert.equal(o.state.fee_agreed, 12000, "the agreed fee is untouched");
  assert.equal(o.state.status, "CONFIRMED");
  assert.equal(o.quoted_fee, null, "and no number is sent anywhere");
  // The reply itself is not dropped in silence: the manager is told. See the late-reply
  // tests below.
  assert.deepEqual(o.send, ["escalation_late"]);
});

/**
 * A reply that lands after the invitation closed. The brief says a no-response creator is
 * not contacted again — that is about chasing them, not about ignoring one who did
 * eventually answer. The manager hears about it; nothing is promised to the creator.
 */
test("a reply after NO_RESPONSE goes to the manager, and changes nothing", () => {
  const closed = applyTimers(invited(), creator, atMinutes(121), BRIEF_TIMERS).state;
  assert.equal(closed.status, "NO_RESPONSE");

  const late = applyReply(closed, creator, "YES", null);
  assert.deepEqual(late.send, ["escalation_late"]);
  assert.equal(late.state.status, "NO_RESPONSE", "the summary the manager already read stays true");
  assert.equal(late.state.fee_agreed, null, "a late yes is not a deal");
  assert.match(late.reason, /after the invitation closed as NO_RESPONSE/);
});

test("a reply after DECLINED is escalated too", () => {
  const declined = applyReply(invited(), creator, "NO", null).state;
  const late = applyReply(declined, creator, "ASK_AMOUNT", 13000);
  assert.deepEqual(late.send, ["escalation_late"]);
  assert.equal(late.state.fee_offered, 12000, "no new fee goes on the table");
});

test("a reply after CONFIRMED is escalated rather than renegotiated", () => {
  const confirmed = applyReply(invited(), creator, "YES", null).state;
  const late = applyReply(confirmed, creator, "ASK_AMOUNT", 14000);
  assert.deepEqual(late.send, ["escalation_late"]);
  assert.equal(late.state.fee_agreed, 12000, "the agreed fee is untouched");
});

test("a reply after an escalation is not escalated again", () => {
  const escalated = applyReply(invited(), creator, "CONDITIONS", null).state;
  const again = applyReply(escalated, creator, "YES", null);
  assert.deepEqual(again.send, [], "the manager already has this one");
});

test("K2 outranks it: a late reply from an opted-out creator sends nothing", () => {
  const out = applyReply(invited(), creator, "OPT_OUT", null).state;
  assert.deepEqual(applyReply(out, creator, "YES", null).send, []);
});

/**
 * An acceptance with a condition attached is not an acceptance.
 *
 * A live test on 1 Dec 2026 sent "12000 works for me but I can do only 1 reel and 1 story".
 * The label set had no category for a change to the work, so it came back as ASK_AMOUNT at
 * the fee already on the table, and the system confirmed — committing Glowleaf to full price
 * for half the deliverables. The label now covers any condition, and it escalates.
 */
test("a creator who accepts the fee but changes the deliverables is escalated, not confirmed", () => {
  const o = applyReply(invited(), creator, "CONDITIONS", 12000);
  assert.equal(o.state.status, "ESCALATED");
  assert.equal(o.state.fee_agreed, null, "no deal: the scope is not what was offered");
  assert.deepEqual(o.send, ["escalation"]);
  assert.match(o.reason, /condition or change the brief does not cover/);
});

test("a condition outranks the fee matching, whatever number comes with it", () => {
  for (const amount of [null, 12000, 14000, 99000]) {
    const o = applyReply(invited(), creator, "CONDITIONS", amount);
    assert.equal(o.state.status, "ESCALATED", `amount ${amount}`);
    assert.equal(o.quoted_fee, null, "and no fee is quoted back");
  }
});

test("a bare yes to a proposal or counter accepts it, even after one clarification", () => {
  const clarified = applyReply(invited(), creator, "UNCLEAR", null).state;
  const proposed = applyReply(clarified, creator, "ASK_AMOUNT", 14000).state;
  for (const said of ["yes", "Yes, confirmed.", "ok", "Okay, that works!", "haan theek hai", "sure, thanks"]) {
    assert.equal(labelInContext(proposed, said, "UNCLEAR"), "YES", said);
  }
  const o = applyReply(proposed, creator, labelInContext(proposed, "yes", "UNCLEAR"), null);
  assert.equal(o.state.status, "CONFIRMED");
  assert.equal(o.state.fee_agreed, 14000);
  assert.deepEqual(o.send, ["confirm"]);
});

test("only a whole, bare agreement to a fee on the table is upgraded", () => {
  const proposed = applyReply(invited(), creator, "ASK_AMOUNT", 14000).state;
  for (const said of ["yes but only one reel", "Yes. Tell me more", "thanks", "ok?", "theek hai nahi", "not ok", ""]) {
    assert.equal(labelInContext(proposed, said, "UNCLEAR"), "UNCLEAR", said);
  }
  assert.equal(labelInContext(proposed, "yes", "CONDITIONS"), "CONDITIONS", "only UNCLEAR is revisited");
});

test("a plain yes confirms a first invitation at the standard fee, signature and all", () => {
  for (const said of ["yes", "Yes!", "yes\nPranuthi Vedulla", "Hi,\nYes please.\n\nRegards,\nAnanya Rao"]) {
    assert.equal(labelInContext(invited(), said, "UNCLEAR"), "YES", said);
  }
  const o = applyReply(invited(), creator, labelInContext(invited(), "yes", "UNCLEAR"), null);
  assert.equal(o.state.status, "CONFIRMED");
  assert.equal(o.state.fee_agreed, 12000);
});

test("a signature is ignored, but a second thought is not", () => {
  for (const said of ["ok", "sure", "haan", "yes\nbut only one reel", "yes\nTell me more", "Yes. Tell me more\nAnanya Rao", "yes\nWhat is the fee?"]) {
    assert.equal(labelInContext(invited(), said, "UNCLEAR"), "UNCLEAR", said);
  }
});
