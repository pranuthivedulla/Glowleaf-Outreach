/**
 * Cutting the quoted original off a reply.
 *
 * The first live reply, on 1 Dec 2026, arrived with the whole invitation quoted underneath
 * it. On a real invitation that quote contains the fee we offered — and an amount equal to
 * the fee on the table is read as acceptance, so an unquoted body would let "send me more
 * info" confirm a deal.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { stripQuoted } from "../lib/replytext.ts";

/** Captured verbatim from the spike B inbox read. */
const REAL_REPLY =
  "Hey, Interested. Send me more info.\r\n\r\nOn Tue, 1 Dec, 2026, 12:24 Pranuthi Vedulla, <\r\n" +
  "pranuthi_vedulla@pg27.mesaschool.co> wrote:\r\n\r\n" +
  "> Spike A: Gmail can send. Reply to this message to exercise spike B.\r\n";

test("the real Gmail reply keeps only what the person typed", () => {
  assert.equal(stripQuoted(REAL_REPLY), "Hey, Interested. Send me more info.");
});

test("the fee we quoted never reaches the labeller", () => {
  const reply =
    "Interested, send me more info.\n\n" +
    "On Tue, 1 Dec 2026 at 12:24, Glowleaf <a@b.com> wrote:\n" +
    "> Deliverables: 1 reel, 2 stories\n" +
    "> Fee: INR 12,000\n" +
    "> If that works, reply yes.\n";
  const out = stripQuoted(reply);
  assert.ok(!out.includes("12,000"), "our own number must not look like their ask");
  assert.ok(!out.includes("reply yes"), "our own words must not look like their yes");
  assert.equal(out, "Interested, send me more info.");
});

test("a quoted block with no attribution line is still cut", () => {
  assert.equal(stripQuoted("No thanks.\n\n> Fee: INR 9,000\n> Deadline: 20 Dec\n"), "No thanks.");
});

test("Outlook's shapes are cut too", () => {
  assert.equal(
    stripQuoted("18000 and we have a deal.\n\n-----Original Message-----\nFrom: Glowleaf\nFee: INR 15,000"),
    "18000 and we have a deal.",
  );
  assert.equal(
    stripQuoted("Yes please.\n\n________________________________\nFrom: Glowleaf\nSent: Tuesday"),
    "Yes please.",
  );
  assert.equal(
    stripQuoted("Can do.\n\nFrom: Glowleaf <a@b.com>\nSent: 1 December 2026 12:24\nFee: INR 12,000"),
    "Can do.",
  );
});

test("a forwarded message is cut", () => {
  assert.equal(
    stripQuoted("Passing this to my manager.\n\n---------- Forwarded message ---------\nFee: INR 12,000"),
    "Passing this to my manager.",
  );
});

test("a reply with no quotation is left exactly as written", () => {
  const plain = "Bhai 18k se kam nahi ho payega, baaki sab theek hai.";
  assert.equal(stripQuoted(plain), plain);
  assert.equal(stripQuoted("Yes, 12000 works.\nSend the brief."), "Yes, 12000 works.\nSend the brief.");
});

test("a creator's own number survives, because it is above the cut", () => {
  const reply = "My rate is 15000 for a reel.\n\nOn Tue, 1 Dec 2026, Glowleaf wrote:\n> Fee: INR 12,000\n";
  assert.equal(stripQuoted(reply), "My rate is 15000 for a reel.");
});

test("a message that is nothing but quotation is passed through rather than emptied", () => {
  const onlyQuote = "> Fee: INR 12,000\n> reply yes\n";
  assert.equal(stripQuoted(onlyQuote), onlyQuote.trim(), "E8 handles an unreadable reply; losing it silently does not");
});

test("empty input stays empty, and does not throw", () => {
  assert.equal(stripQuoted(""), "");
  assert.equal(stripQuoted("   \r\n  "), "");
});

test("the word 'wrote' in ordinary prose does not cut the reply", () => {
  const reply = "I wrote to you last week about this. Happy to do it at 12000.";
  assert.equal(stripQuoted(reply), reply);
});
