/**
 * The simulation clock, as a pure function.
 *
 * A reply arriving by email is driven by wall-clock time: the reminder fires at 60 minutes
 * and NO_RESPONSE at 120, which nobody can sit through in a demo and no automated grader
 * can wait for. `applyTimers` takes `now` as an argument and reads it nowhere else, so a
 * simulated run can simply be handed later and later clocks.
 *
 * This file decides the order of those clocks. It touches no database and sends nothing.
 */
import { DEFAULT_TIMERS, type TimerConfig } from "./rules";
import type { SimulatedReply } from "./validate";

export interface SimStep {
  /** Minutes after the invitations went out. */
  at_minutes: number;
  /** Replies arriving at this minute, in the order the sheet listed them. */
  replies: SimulatedReply[];
}

/**
 * Merges the sheet's reply times with the two timer deadlines, so that a creator who never
 * answers still gets exactly one reminder before being marked NO_RESPONSE. The deadlines are
 * stepped one minute late, because the timers fire at or after their threshold and a clock
 * landing exactly on 60 is not worth relying on.
 */
export function simulationSchedule(replies: SimulatedReply[], cfg: TimerConfig = DEFAULT_TIMERS): SimStep[] {
  const byTime = new Map<number, SimulatedReply[]>();

  for (const r of replies) {
    const at = byTime.get(r.at_minutes);
    if (at) at.push(r);
    else byTime.set(r.at_minutes, [r]);
  }

  // Timer points, plus one final sweep that exists to send the summary once everything
  // has become terminal.
  for (const t of [cfg.reminderAfterMinutes + 1, cfg.noResponseAfterMinutes + 1, cfg.noResponseAfterMinutes + 6]) {
    if (!byTime.has(t)) byTime.set(t, []);
  }

  return [...byTime.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([at_minutes, rs]) => ({ at_minutes, replies: rs }));
}

/**
 * A reply timed at or after the NO_RESPONSE deadline arrives to find the invitation already
 * closed, and is ignored — which is correct, but is almost always a mistake in the sheet
 * rather than a case someone meant to test.
 */
export function lateReplies(replies: SimulatedReply[], cfg: TimerConfig = DEFAULT_TIMERS): SimulatedReply[] {
  return replies.filter((r) => r.at_minutes >= cfg.noResponseAfterMinutes);
}
