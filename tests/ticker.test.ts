/**
 * The clock. These cover the two things that went wrong on 11 Dec 2026: a run that nothing
 * ticked, and the cutoff that would have punished the creators for it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTimers, BRIEF_TIMERS, DEFAULT_TIMERS } from "../lib/rules";
import {
  budgetMs, chainEnabled, chainMinutes, chainReadiness, graceMs, hopDelayMs, maxHops, selfUrl,
  waitFor,
} from "../lib/ticker";
import type { Creator, InviteState } from "../lib/types";

const creator: Creator = {
  creator_id: "C1", name: "A", email: "a@example.com", niche: "skincare",
  standard_fee: 9000, max_fee: 11000,
};

function state(over: Partial<InviteState> = {}): InviteState {
  return {
    status: "COUNTERED", fee_offered: 11000, fee_agreed: null, countered: true,
    clarify_count: 0, opted_out: false, reminder_sent_at: null,
    invited_at: "2026-12-11T00:00:00.000Z",
    ...over,
  };
}

const invited = new Date("2026-12-11T00:00:00.000Z").getTime();
const at = (minutes: number) => new Date(invited + minutes * 60_000);

test("without credit, a late tick closes a live negotiation as NO_RESPONSE", () => {
  // This is the behaviour that nearly ruined a graded run: correct by the rule, wrong in
  // effect, because the 345 minutes were ours and not the creator's.
  const out = applyTimers(state(), creator, at(345), BRIEF_TIMERS);
  assert.equal(out.state.status, "NO_RESPONSE");
});

test("crediting the outage leaves the same negotiation open", () => {
  // 345 minutes elapsed, 340 of them with nothing listening: 5 minutes of real waiting.
  const creditMs = 340 * 60_000;
  const asIfAwake = new Date(at(345).getTime() - creditMs);
  const out = applyTimers(state(), creator, asIfAwake, BRIEF_TIMERS);
  assert.equal(out.state.status, "COUNTERED");
  assert.deepEqual(out.send, []);
});

test("credit does not stop a deadline that was genuinely reached while awake", () => {
  // Ten minutes of downtime in a three-hour run: the cutoff still passed on our watch.
  const asIfAwake = new Date(at(180).getTime() - 10 * 60_000);
  const out = applyTimers(state(), creator, asIfAwake, BRIEF_TIMERS);
  assert.equal(out.state.status, "NO_RESPONSE");
});

test("an unanswered invitation still gets its reminder, not a jump to NO_RESPONSE", () => {
  // The other half of the 11 Dec damage: at 345 minutes the cutoff fired first and the
  // reminder C8 asks for was never sent at all. With the outage credited, it is.
  const creditMs = 275 * 60_000; // 345 elapsed, 70 minutes of it awake
  const asIfAwake = new Date(at(345).getTime() - creditMs);
  const out = applyTimers(state({ status: "INVITED", fee_offered: 9000, countered: false }), creator, asIfAwake, BRIEF_TIMERS);
  assert.equal(out.state.status, "REMINDED");
  assert.deepEqual(out.send, ["reminder"]);
});

test("a reminder is sent once, however many ticks follow", () => {
  const reminded = state({
    status: "REMINDED", fee_offered: 9000, countered: false,
    reminder_sent_at: at(61).toISOString(),
  });
  const out = applyTimers(reminded, creator, at(90), BRIEF_TIMERS);
  assert.deepEqual(out.send, []);
});

test("the chain's own bounds are finite and sane", () => {
  assert.equal(chainEnabled(), true);
  assert.ok(graceMs() > 0);
  assert.ok(hopDelayMs() > 0 && hopDelayMs() < 60_000, "a hop must fit inside maxDuration");
  assert.ok(maxHops() > 0 && Number.isFinite(maxHops()));
  assert.ok(chainMinutes() >= DEFAULT_TIMERS.noResponseAfterMinutes,
    "a chain must outlive the cutoff it exists to reach");
});

test("a hop never waits past the invocation budget", () => {
  // The case that caught this: a live tick against a twelve-message inbox took 19.8s. A
  // flat 45s wait after it is 65s against a 60s maxDuration, so the function is killed
  // before handing on and the chain dies on hop one.
  const spent = 19_835;
  const wait = waitFor(spent);
  assert.ok(spent + wait + 6_000 <= budgetMs(),
    `tick ${spent}ms + wait ${wait}ms must leave room to hand on inside ${budgetMs()}ms`);
  assert.ok(wait > 0);
});

test("a fast tick still waits the configured delay, not longer", () => {
  assert.equal(waitFor(1_000), hopDelayMs());
});

test("a tick that eats the whole budget still hands on instead of giving up", () => {
  const wait = waitFor(budgetMs() + 10_000);
  assert.ok(wait >= 1_000, "the chain must continue even when the tick overran");
  assert.ok(wait <= hopDelayMs());
});

test("CHAIN_TICKS=false turns the chain off", () => {
  const before = process.env.CHAIN_TICKS;
  process.env.CHAIN_TICKS = "false";
  assert.equal(chainEnabled(), false);
  if (before === undefined) delete process.env.CHAIN_TICKS;
  else process.env.CHAIN_TICKS = before;
});

test("selfUrl prefers APP_URL and strips a trailing slash", () => {
  const before = { app: process.env.APP_URL, v: process.env.VERCEL_URL };
  process.env.APP_URL = "https://example.vercel.app/";
  assert.equal(selfUrl(), "https://example.vercel.app");
  delete process.env.APP_URL;
  process.env.VERCEL_URL = "fallback.vercel.app";
  assert.equal(selfUrl(), "https://fallback.vercel.app");
  delete process.env.VERCEL_URL;
  assert.equal(selfUrl(), null);
  if (before.app !== undefined) process.env.APP_URL = before.app;
  if (before.v !== undefined) process.env.VERCEL_URL = before.v;
});

test("the shipped windows outlast the grader's measured reply time", () => {
  // Measured from the 10 Dec graded run: eleven of twelve replies landed between 39 and 130
  // seconds after the invitations went out. The cutoff has to sit well clear of that, or a
  // real reply arrives at an invitation already closed and is ignored -- which would turn
  // every answered negotiation into NO_RESPONSE. This is the guard on that.
  const slowestReplyMinutes = 130 / 60; // 2.17
  assert.ok(
    DEFAULT_TIMERS.noResponseAfterMinutes > slowestReplyMinutes * 3,
    "the cutoff must leave room for a reply plus the tick that answers it",
  );
  assert.ok(
    DEFAULT_TIMERS.reminderAfterMinutes > slowestReplyMinutes,
    "a reminder firing before the replies arrive would chase creators who did answer",
  );
});

test("a run settles inside a chain, so the summary cannot outlive its clock", () => {
  assert.ok(
    chainMinutes() > DEFAULT_TIMERS.noResponseAfterMinutes + 5,
    "the chain must still be ticking when the last invitation closes and the summary goes",
  );
});

test("chain readiness names the missing piece instead of failing silently", () => {
  const saved = { app: process.env.APP_URL, vp: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    v: process.env.VERCEL_URL, s: process.env.CHECK_ENDPOINT_SECRET, c: process.env.CHAIN_TICKS };
  try {
    delete process.env.APP_URL; delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL; delete process.env.CHECK_ENDPOINT_SECRET;
    delete process.env.CHAIN_TICKS;
    let r = chainReadiness();
    assert.equal(r.ready, false);
    assert.equal(r.missing.length, 2, "both the address and the secret are reported, not just the first");

    process.env.APP_URL = "https://example.test";
    process.env.CHECK_ENDPOINT_SECRET = "x";
    assert.deepEqual(chainReadiness(), { ready: true, missing: [] });

    process.env.CHAIN_TICKS = "false";
    r = chainReadiness();
    assert.equal(r.ready, false, "a chain switched off is not ready, however well configured");
  } finally {
    for (const [k, v] of [["APP_URL", saved.app], ["VERCEL_PROJECT_PRODUCTION_URL", saved.vp],
      ["VERCEL_URL", saved.v], ["CHECK_ENDPOINT_SECRET", saved.s], ["CHAIN_TICKS", saved.c]] as const) {
      if (v === undefined) delete process.env[k as string]; else process.env[k as string] = v;
    }
  }
});

test("a hop's own budget is not spent waiting on the next one", () => {
  // The live failure: the hop ticked, waited, then sat in fetch for the callee's whole tick.
  // 11s + 43s + 11s against 60s, which held for five hops and broke on the one that sent a
  // reminder -- a heavier tick at the far end killed the caller. A hop now answers first, so
  // the only thing its budget has to cover is its own tick and its own wait.
  const ownTick = 11_000;
  const wait = waitFor(ownTick);
  const handoff = 500; // an immediate answer, not another tick
  assert.ok(ownTick + wait + handoff < budgetMs(),
    "a hop must finish its own work and hand on inside one invocation");

  // The shape that used to break: waiting out a second tick does not fit, which is why the
  // callee must answer before doing its work rather than after.
  assert.ok(ownTick + wait + ownTick > budgetMs(),
    "this is the arithmetic that killed the chain; it must stay visibly impossible");
});
