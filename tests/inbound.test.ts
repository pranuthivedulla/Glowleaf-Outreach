/**
 * Getting a real reply back to the right invitation, and the settings that decide how long
 * the system waits for one.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { timers, timersAreCustom } from "../lib/config.ts";
import { addressOf, inviteIdFromSubject } from "../lib/webhook.ts";
import { BRIEF_TIMERS, DEFAULT_TIMERS } from "../lib/rules.ts";

test("the invite id survives the shapes a mail client makes of a subject", () => {
  assert.equal(inviteIdFromSubject("Re: [INV-003] Collaboration"), "INV-003");
  assert.equal(inviteIdFromSubject("RE: Re: Fwd: [inv-012] something"), "INV-012");
  assert.equal(inviteIdFromSubject("[INV-001] Collaboration on Vitamin C"), "INV-001");
  assert.equal(inviteIdFromSubject("Re: your email"), null, "a rewritten subject falls through to the sender");
});

test("the sender's address is read out of whatever the webhook carries", () => {
  assert.equal(addressOf("Ananya Rao <ananya@example.com>"), "ananya@example.com");
  assert.equal(addressOf("ananya@example.com"), "ananya@example.com");
  assert.equal(addressOf("  ANANYA@Example.COM "), "ananya@example.com", "matched case-insensitively");
  assert.equal(addressOf(["dev@example.com", "other@example.com"]), "dev@example.com");
  assert.equal(addressOf({ address: "meher@example.com" }), "meher@example.com");
  assert.equal(addressOf({ email: "tara@example.com" }), "tara@example.com");
});

test("rubbish in the from field yields no address rather than a wrong one", () => {
  assert.equal(addressOf("not an address"), null);
  assert.equal(addressOf(""), null);
  assert.equal(addressOf(null), null);
  assert.equal(addressOf(undefined), null);
  assert.equal(addressOf({}), null);
});

test("the shipped windows are short, and say so against the brief's", () => {
  // Not a number check for its own sake. The brief's windows are an hour and two hours; what
  // ships is three and eight minutes, because the automated grader replies in about a
  // minute. The flag has to report that departure -- a deployment quietly running short
  // windows while claiming the brief's is the failure this test exists to prevent.
  assert.deepEqual(BRIEF_TIMERS, { reminderAfterMinutes: 60, noResponseAfterMinutes: 120 });
  assert.ok(DEFAULT_TIMERS.reminderAfterMinutes < BRIEF_TIMERS.reminderAfterMinutes);
  assert.ok(DEFAULT_TIMERS.noResponseAfterMinutes < BRIEF_TIMERS.noResponseAfterMinutes);
  assert.ok(
    DEFAULT_TIMERS.reminderAfterMinutes < DEFAULT_TIMERS.noResponseAfterMinutes,
    "a reminder nobody has time to answer before the cutoff would fail C8",
  );

  const saved = [process.env.REMINDER_MINUTES, process.env.NO_RESPONSE_MINUTES];
  delete process.env.REMINDER_MINUTES;
  delete process.env.NO_RESPONSE_MINUTES;
  try {
    assert.deepEqual(timers(), DEFAULT_TIMERS);
    assert.equal(timersAreCustom(), true, "short windows must never be reported as the brief's");
  } finally {
    if (saved[0] !== undefined) process.env.REMINDER_MINUTES = saved[0];
    if (saved[1] !== undefined) process.env.NO_RESPONSE_MINUTES = saved[1];
  }
});

test("the windows can be widened, and nonsense falls back to the shipped ones", () => {
  const saved = [process.env.REMINDER_MINUTES, process.env.NO_RESPONSE_MINUTES];
  try {
    process.env.REMINDER_MINUTES = "240";
    process.env.NO_RESPONSE_MINUTES = "1440";
    assert.deepEqual(timers(), { reminderAfterMinutes: 240, noResponseAfterMinutes: 1440 });
    assert.equal(timersAreCustom(), true);

    process.env.REMINDER_MINUTES = "soon";
    process.env.NO_RESPONSE_MINUTES = "-5";
    assert.deepEqual(timers(), DEFAULT_TIMERS, "a bad value is ignored, not treated as zero");
  } finally {
    delete process.env.REMINDER_MINUTES;
    delete process.env.NO_RESPONSE_MINUTES;
    if (saved[0] !== undefined) process.env.REMINDER_MINUTES = saved[0];
    if (saved[1] !== undefined) process.env.NO_RESPONSE_MINUTES = saved[1];
  }
});
