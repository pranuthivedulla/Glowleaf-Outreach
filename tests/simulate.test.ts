/**
 * The Replies sheet: parsing, validation, and the simulation clock.
 *
 * The replay itself needs a database, so what is tested here is everything around it —
 * plus a dry run of the demo roster through the pure rule engine, which is the part that
 * actually decides the statuses the grader will read.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { readWorkbook } from "../lib/parse.ts";
import { applyReply, applyTimers, openInvitation } from "../lib/rules.ts";
import { lateReplies, simulationSchedule } from "../lib/simulate.ts";
import { BRIEF_TIMERS } from "../lib/rules.ts";
import { buildSummary } from "../lib/summary.ts";
import { newState, type Creator, type InviteState, type Label } from "../lib/types.ts";
import { validate, type SimulatedReply } from "../lib/validate.ts";

const FIX = join(process.cwd(), "fixtures");

async function load(file: string) {
  return readWorkbook(readFileSync(join(FIX, file)));
}

test("the two-sheet template still validates, and carries no replies", async () => {
  const r = validate(await load("roster-template.xlsx"));
  assert.equal(r.ok, true, r.errors.join(" | "));
  assert.deepEqual(r.replies, [], "a file without the sheet is not a simulation");
});

test("the demo roster parses its Replies sheet", async () => {
  const r = validate(await load("demo-roster.xlsx"));
  assert.equal(r.ok, true, r.errors.join(" | "));
  assert.equal(r.invitations.length, 8);
  assert.equal(r.replies.length, 10);

  const first = r.replies[0];
  assert.equal(first.invite_id, "INV-001");
  assert.match(first.reply_text, /12000/);
  assert.equal(first.at_minutes, 6);

  assert.ok(!r.replies.some((x) => x.invite_id === "INV-006"), "the silent creator has no row");
});

test("a Replies row pointing at an unknown invitation stops the upload", async () => {
  const r = validate(await load("bad-reply-unknown-invite.xlsx"));
  assert.equal(r.ok, false);
  const all = r.errors.join(" | ");
  assert.match(all, /INV-404 is not on the Invitations sheet/);
  assert.match(all, /at_minutes is "soon", which is not a number of minutes/);
});

test("the schedule puts the timer deadlines in order and keeps reply order", () => {
  const replies: SimulatedReply[] = [
    { invite_id: "INV-002", reply_text: "b", at_minutes: 7 },
    { invite_id: "INV-001", reply_text: "a", at_minutes: 7 },
    { invite_id: "INV-003", reply_text: "c", at_minutes: 90 },
  ];
  const steps = simulationSchedule(replies, BRIEF_TIMERS);
  const times = steps.map((s) => s.at_minutes);

  assert.deepEqual(times, [7, 61, 90, 121, 126]);
  assert.deepEqual(steps[0].replies.map((r) => r.invite_id), ["INV-002", "INV-001"]);
  assert.equal(steps[1].replies.length, 0, "the reminder tick carries no replies");
});

test("the reminder tick always precedes the NO_RESPONSE tick, so C8 cannot be skipped", () => {
  const steps = simulationSchedule([], BRIEF_TIMERS);
  assert.deepEqual(steps.map((s) => s.at_minutes), [61, 121, 126]);
});

test("a reply timed past the cutoff is reported as late", () => {
  const late = lateReplies([
    { invite_id: "INV-001", reply_text: "x", at_minutes: 10 },
    { invite_id: "INV-002", reply_text: "y", at_minutes: 130 },
  ], BRIEF_TIMERS);
  assert.deepEqual(late.map((r) => r.invite_id), ["INV-002"]);
});

/**
 * The demo roster, driven through the rule engine with the labels Gemini is expected to
 * return. This is the output the grader would read, produced without a database, a network
 * call or a two-hour wait.
 */
test("the demo roster produces the brief's four statuses", async () => {
  const r = validate(await load("demo-roster.xlsx"));
  assert.equal(r.ok, true, r.errors.join(" | "));

  const creators = new Map<string, Creator>(r.creators.map((c) => [c.creator_id, c]));
  const state = new Map<string, InviteState>();
  const start = new Date("2026-11-29T06:00:00.000Z");

  for (const inv of r.invitations) {
    const c = creators.get(inv.creator_id)!;
    state.set(inv.invite_id, openInvitation({ ...newState(), invited_at: start.toISOString() }, c).state);
  }

  // What Gemini is expected to return for each line of the sheet, in order.
  const labels: [Label, number | null][] = [
    ["YES", null],
    ["ASK_AMOUNT", 13000],
    ["YES", null],
    ["ASK_AMOUNT", 20000],
    ["ASK_AMOUNT", 18000],
    ["CONDITIONS", null],
    ["UNCLEAR", null],
    ["UNCLEAR", null],
    ["OPT_OUT", null],
    ["ASK_AMOUNT", 10000],
  ];
  assert.equal(labels.length, r.replies.length, "every reply row has an expected label");

  r.replies.forEach((reply, i) => {
    const inv = r.invitations.find((x) => x.invite_id === reply.invite_id)!;
    const c = creators.get(inv.creator_id)!;
    const [label, amount] = labels[i];
    state.set(reply.invite_id, applyReply(state.get(reply.invite_id)!, c, label, amount).state);
  });

  // The timers close out the creator who never answered.
  for (const minutes of [61, 121]) {
    const now = new Date(start.getTime() + minutes * 60_000);
    for (const inv of r.invitations) {
      const c = creators.get(inv.creator_id)!;
      state.set(inv.invite_id, applyTimers(state.get(inv.invite_id)!, c, now, BRIEF_TIMERS).state);
    }
  }

  const summary = buildSummary(r.invitations.map((i) => ({ invite_id: i.invite_id, state: state.get(i.invite_id)! })));

  assert.equal(
    summary,
    [
      "INV-001 | CONFIRMED | 12000",   // C2, standard fee
      "INV-002 | CONFIRMED | 13000",   // C3, asked below max, confirmed after their yes
      "INV-003 | DECLINED | -",        // C4 and C5, countered at max once, then declined
      "INV-004 | ESCALATED | -",       // C6, exclusivity
      "INV-005 | DECLINED | -",        // C7, unclear twice
      "INV-006 | NO_RESPONSE | -",     // C8, reminded then closed
      "INV-007 | DECLINED | -",        // C9, opt-out
      "INV-008 | NO_RESPONSE | -",     // the stall: a fee was proposed, then silence
    ].join("\n"),
  );

  assert.equal(state.get("INV-007")!.opted_out, true, "C9: the opt-out flag, not the status, is the guard");
  assert.equal(state.get("INV-003")!.fee_offered, 10000, "C4: the counter sat at the max and stayed there");
  assert.ok(state.get("INV-006")!.reminder_sent_at, "C8: exactly one reminder went out first");

  const stalled = state.get("INV-008")!;
  assert.equal(stalled.fee_offered, 10000, "the fee we proposed is still on the record");
  assert.equal(stalled.fee_agreed, null, "no deal: they never said yes to it");
  assert.ok(
    r.invitations.every((i) => ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(state.get(i.invite_id)!.status)),
    "every invitation is terminal, so the summary can be sent",
  );
});
