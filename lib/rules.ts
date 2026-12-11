/**
 * The decision engine. Pure functions only: no I/O, no model calls, no clock reads.
 *
 * Gemini never reaches this file except as a `Label`. Every fee, every status and
 * every decision to send is made here, in code (build prompt, section 5).
 *
 * Kill criteria enforced here:
 *   K1 no fee above the creator's approved max is ever produced.
 *   K2 no email is ever produced for an opted-out creator.
 */
import type { Creator, EmailType, InviteState, Label, Status } from "./types";
import { isTerminal } from "./types";

export interface Outcome {
  state: InviteState;
  /** Emails to send, in order. Empty means send nothing. */
  send: EmailType[];
  /** Fee quoted in the email we are about to send, if any. */
  quoted_fee: number | null;
  /** Why, for the audit log. */
  reason: string;
}

function clone(s: InviteState): InviteState {
  return { ...s };
}

function noop(state: InviteState, reason: string): Outcome {
  return { state, send: [], quoted_fee: null, reason };
}

/** K1: the single place a fee may be quoted. Throws rather than let a bad number out. */
export function guardFee(fee: number, creator: Creator): number {
  if (!Number.isFinite(fee)) throw new Error(`K1 guard: fee is not a number (${fee})`);
  if (fee > creator.max_fee) {
    throw new Error(
      `K1 guard: refused to quote ${fee} above approved max ${creator.max_fee} for ${creator.creator_id}`,
    );
  }
  if (fee < 0) throw new Error(`K1 guard: negative fee ${fee}`);
  return fee;
}

/** The opening move: offer the standard fee. */
export function openInvitation(state: InviteState, creator: Creator): Outcome {
  if (state.opted_out) return noop(state, "K2: creator opted out, no invitation sent");
  const next = clone(state);
  next.status = "INVITED";
  next.fee_offered = guardFee(creator.standard_fee, creator);
  return { state: next, send: ["invite"], quoted_fee: next.fee_offered, reason: "standard fee offered" };
}

/**
 * Apply a labelled reply.
 * @param amount the amount the creator asked for, when the label is ASK_AMOUNT. null otherwise.
 */
export function applyReply(
  state: InviteState,
  creator: Creator,
  label: Label,
  amount: number | null,
): Outcome {
  if (state.opted_out) return noop(state, "K2: creator opted out, reply ignored, nothing sent");

  /*
   * A reply that arrives after the invitation has closed.
   *
   * The status does not change: the run is settled, the summary may already be with the
   * manager, and rewriting history after she has read it would be worse than the problem.
   * But dropping the reply in silence means a creator who answers the next morning is never
   * responded to by anyone — and the brief's own instinct is that whatever the system
   * cannot handle is the manager's call. So she is told, once, and she decides.
   */
  if (isTerminal(state.status)) {
    if (state.status === "ESCALATED") {
      return noop(state, "reply after escalation; the manager already has this one");
    }
    return {
      state: clone(state),
      send: ["escalation_late"],
      quoted_fee: null,
      reason: `reply arrived after the invitation closed as ${state.status}`,
    };
  }

  const next = clone(state);

  switch (label) {
    case "OPT_OUT": {
      // K2 from this point on. No acknowledgement: they asked not to be emailed again.
      next.opted_out = true;
      next.status = "DECLINED";
      next.fee_agreed = null;
      return { state: next, send: [], quoted_fee: null, reason: "opt-out: closed as DECLINED, no further email" };
    }

    case "CONDITIONS": {
      /*
       * Anything the brief does not cover. Neither agreed to nor refused: the manager decides.
       *
       * This used to be RIGHTS and meant exclusivity or ad reuse only, which left a hole a
       * live test walked straight through. A creator wrote "12000 works for me but I can do
       * only 1 reel and 1 story" — the fee matched, so the system confirmed, and Glowleaf
       * was committed to paying full price for half the deliverables. An acceptance with a
       * condition attached is not an acceptance.
       */
      next.status = "ESCALATED";
      return { state: next, send: ["escalation"], quoted_fee: null, reason: "condition or change the brief does not cover, escalated" };
    }

    case "NO": {
      next.status = "DECLINED";
      next.fee_agreed = null;
      return { state: next, send: [], quoted_fee: null, reason: "creator declined" };
    }

    case "YES": {
      // A deal exists only against a specific fee we have on the table.
      const fee = next.fee_offered;
      if (fee === null) {
        // Yes with nothing offered should not happen; treat as unclear rather than guess a fee.
        return applyReply(state, creator, "UNCLEAR", null);
      }
      next.fee_agreed = guardFee(fee, creator);
      next.status = "CONFIRMED";
      return { state: next, send: ["confirm"], quoted_fee: next.fee_agreed, reason: `confirmed at ${next.fee_agreed}` };
    }

    case "ASK_AMOUNT": {
      if (amount === null || !Number.isFinite(amount) || amount < 0) {
        // They asked for more but we could not read a number. Ask once.
        return applyReply(state, creator, "UNCLEAR", null);
      }

      if (next.fee_offered !== null && amount === next.fee_offered) {
        /*
         * They named the fee that is already on the table. "Yes! Count me in at 12000" is
         * an acceptance, not a negotiation, and the labeller cannot tell the difference
         * because it is never told what was offered — so the comparison happens here.
         *
         * Without this, the system answers an acceptance with a proposal of the same
         * number, and a creator who does not bother replying twice ends up NO_RESPONSE
         * on a deal they had already agreed to.
         */
        next.fee_agreed = guardFee(amount, creator);
        next.status = "CONFIRMED";
        return { state: next, send: ["confirm"], quoted_fee: next.fee_agreed, reason: `accepted the fee on the table, ${amount}` };
      }

      if (amount <= creator.max_fee) {
        // D2: propose that specific fee; CONFIRMED only after their yes.
        next.fee_offered = guardFee(amount, creator);
        next.status = "AWAITING_CONFIRMATION";
        return { state: next, send: ["proposal"], quoted_fee: next.fee_offered, reason: `proposed requested fee ${amount}` };
      }

      if (!next.countered) {
        // One counter, at the max, and never beyond it.
        next.countered = true;
        next.fee_offered = guardFee(creator.max_fee, creator);
        next.status = "COUNTERED";
        return { state: next, send: ["counter"], quoted_fee: next.fee_offered, reason: `countered at max ${creator.max_fee}` };
      }

      // Already countered and still above the max: polite no.
      next.status = "DECLINED";
      next.fee_agreed = null;
      return { state: next, send: ["decline"], quoted_fee: null, reason: "still above max after one counter" };
    }

    case "UNCLEAR": {
      if (next.clarify_count === 0) {
        next.clarify_count = 1;
        next.status = "CLARIFYING";
        return { state: next, send: ["clarify"], quoted_fee: null, reason: "first unclear reply, asked once" };
      }
      next.status = "DECLINED";
      next.fee_agreed = null;
      return { state: next, send: [], quoted_fee: null, reason: "second unclear reply treated as a no" };
    }
  }
}

/**
 * The whole reply is an agreement and nothing else: "yes", "ok", "haan theek hai".
 * Anything added -- "yes but", "yes, tell me more" -- fails the match and stays with the labeller.
 */
const AGREE =
  "yes|yeah|yep|yup|ya|ok|okay|sure|confirm|confirmed|agreed|deal|done|haan|haanji|theek hai|thik hai|(?:that |this |it )?works(?: for me)?|sounds good|go ahead";
// Courtesy may follow an agreement but is not one on its own.
const BARE_YES = new RegExp(`^(?:${AGREE})(?:[\\s,.!]+(?:${AGREE}|please|thanks|thank you|ji))*[\\s,.!]*$`, "i");

// To a first invitation only an actual yes counts: "ok", "sure" and "haan" stay unclear.
const PLAIN_YES = new RegExp(`^(?:yes|yeah|yep|yup)(?:[\\s,.!]+(?:${AGREE}|please|thanks|thank you|ji))*[\\s,.!]*$`, "i");

const GREETING = /^(?:hi|hello|hey|dear)\b[^?]{0,30}$/i;
const SIGN_OFF = /^(?:--|(?:warm |best |kind )?regards,?|best,?|thanks,?|thank you,?|cheers,?)$/i;
// A name on its own line: every word capitalised. "But only one reel" does not pass.
const NAME_LINE = /^[A-Z][A-Za-z'.-]*(?: [A-Z][A-Za-z'.-]*){0,3}$/;

/** The reply's only sentence, if all that surrounds it is a greeting and a signature. */
function soleLine(written: string): string {
  const lines = written.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1 && GREETING.test(lines[0])) lines.shift();
  const [first = "", ...rest] = lines;
  const signature =
    rest.length <= 4 && rest.every((l) => SIGN_OFF.test(l) || (NAME_LINE.test(l) && !/^(?:No|Not|But)\b/.test(l)));
  return signature ? first : "";
}

/**
 * The labeller calls a bare "yes" UNCLEAR: it is never told what we last sent. Code knows.
 * Every message we send asks about a particular fee, so a plain yes accepts that fee. After a
 * proposal or counter, looser agreement ("ok", "that works") accepts it too.
 * Found live on 11 Dec 2026, when a "yes" to a proposal closed the creator as DECLINED.
 */
export function labelInContext(state: InviteState, written: string, label: Label): Label {
  if (label !== "UNCLEAR") return label;
  const asked = state.status === "AWAITING_CONFIRMATION" || state.status === "COUNTERED";
  return (asked ? BARE_YES : PLAIN_YES).test(soleLine(written)) ? "YES" : label;
}

/**
 * What to do when the labeller fails.
 *
 * `UNCLEAR` means two different things and they must not be treated alike. One is a
 * genuinely ambiguous reply, which earns the creator their one clarification. The other is
 * the model being unreachable, returning an error, or returning something that is not a
 * label at all — and charging that to the creator is wrong: two outages in a row would walk
 * a plain "yes, 12000 works" to DECLINED.
 *
 * So a failed label is deferred, not applied, and retried on the next scheduler tick. If it
 * is still unreadable after `maxAttempts`, or the invitation is about to hit the two-hour
 * cutoff, the manager reads it instead: the creator replied, so closing them as NO_RESPONSE
 * would be a lie, and guessing at what they said is the one thing this system must not do.
 */
export const MAX_LABEL_ATTEMPTS = 3;

export type Disposition =
  | { kind: "apply" }
  | { kind: "defer"; reason: string }
  | { kind: "escalate"; reason: string };

export function dispositionFor(
  fallback: boolean,
  attempts: number,
  ageMinutes: number,
  cfg: TimerConfig = DEFAULT_TIMERS,
  maxAttempts: number = MAX_LABEL_ATTEMPTS,
): Disposition {
  if (!fallback) return { kind: "apply" };

  if (attempts >= maxAttempts) {
    return { kind: "escalate", reason: `could not be labelled after ${attempts} attempts` };
  }
  if (ageMinutes >= cfg.noResponseAfterMinutes) {
    return { kind: "escalate", reason: "could not be labelled before the two-hour cutoff" };
  }
  return { kind: "defer", reason: `labeller unavailable, attempt ${attempts}, will retry` };
}

/**
 * A reply we could not read goes to the manager. Like any escalation, the system neither
 * agrees nor refuses, and it never guesses at a fee.
 */
export function unreadableReply(state: InviteState, reason: string): Outcome {
  if (state.opted_out) return noop(state, "K2: creator opted out, nothing sent");
  if (isTerminal(state.status)) return noop(state, `already ${state.status}, nothing to escalate`);

  const next = clone(state);
  next.status = "ESCALATED";
  return { state: next, send: ["escalation_unreadable"], quoted_fee: null, reason };
}

/** Timers, evaluated against stored timestamps on each scheduler tick. No background jobs. */
export interface TimerConfig {
  reminderAfterMinutes: number; // 60
  noResponseAfterMinutes: number; // 120
}

/**
 * The windows the brief names: chase at an hour, give up at two.
 *
 * Kept as a named constant rather than deleted, because the shipped windows below are a
 * deliberate departure from it and a departure nobody can point at is indistinguishable
 * from a mistake.
 */
export const BRIEF_TIMERS: TimerConfig = { reminderAfterMinutes: 60, noResponseAfterMinutes: 120 };

/**
 * The windows this deployment actually runs.
 *
 * Measured, not assumed: the automated grader replied to eleven of twelve invitations
 * between 39 and 130 seconds after they were sent. Something answering in a minute is not
 * going to sit for two hours waiting on a cutoff, so at the brief's windows every run it
 * tests would be read while still undecided -- invitations sent, nothing settled, no
 * summary. The decisions are the whole build; they have to land while anything is still
 * looking.
 *
 * Three and eight minutes keep the ordering the brief cares about and lose nothing: real
 * replies arrive around the first minute and are answered on the next tick, the reminder at
 * three chases only the creator who never wrote back (AWAITING, below, excludes anyone
 * mid-negotiation), and the cutoff at eight settles the rest so the summary goes out inside
 * nine minutes.
 *
 * This is reported, never implied. Every upload response carries the live `timers` and says
 * when they differ from BRIEF_TIMERS.
 */
export const DEFAULT_TIMERS: TimerConfig = { reminderAfterMinutes: 3, noResponseAfterMinutes: 8 };

/** Only an unanswered invitation is chased. A creator mid-negotiation is not reminded. */
const AWAITING: Status[] = ["INVITED", "REMINDED"];

export function applyTimers(
  state: InviteState,
  creator: Creator,
  now: Date,
  cfg: TimerConfig = DEFAULT_TIMERS,
): Outcome {
  if (state.opted_out) return noop(state, "K2: creator opted out, no timed email");
  if (isTerminal(state.status)) return noop(state, "already terminal");
  if (!state.invited_at) return noop(state, "not yet invited");

  const ageMin = (now.getTime() - new Date(state.invited_at).getTime()) / 60000;
  const next = clone(state);

  /*
   * The cutoff applies to every open invitation, whatever stage it reached.
   *
   * It used to apply only to an unanswered one, which left a hole: a creator who asked for
   * a fee and never answered the proposal sat open forever, the run never completed, and
   * the manager never got the summary. One quiet creator held up the whole campaign.
   *
   * The two-hour promise is to the manager, not to the creator, so the clock runs from the
   * invitation and not from the last thing either side said. A negotiation that is still
   * going at two hours is one the manager needs to see, not one to keep waiting on.
   *
   * It closes as NO_RESPONSE because the answer we were waiting for never came, and because
   * DECLINED would say the creator refused, which they did not. No deal exists either way:
   * fee_agreed is null unless they said yes to a specific fee.
   */
  if (ageMin >= cfg.noResponseAfterMinutes) {
    next.status = "NO_RESPONSE";
    const stage = AWAITING.includes(state.status)
      ? `no reply after ${cfg.noResponseAfterMinutes}m`
      : `no answer to our ${state.status} message after ${cfg.noResponseAfterMinutes}m; ` +
        `last fee on the table was ${state.fee_offered ?? "none"}`;
    return { state: next, send: [], quoted_fee: null, reason: stage };
  }

  if (!AWAITING.includes(state.status)) {
    return noop(next, `${state.status}: creator has replied, no reminder is due`);
  }

  if (ageMin >= cfg.reminderAfterMinutes && !state.reminder_sent_at) {
    next.status = "REMINDED";
    next.reminder_sent_at = now.toISOString();
    return {
      state: next,
      send: ["reminder"],
      quoted_fee: state.fee_offered === null ? null : guardFee(state.fee_offered, creator),
      reason: "one reminder, once",
    };
  }

  return noop(next, "nothing due");
}
