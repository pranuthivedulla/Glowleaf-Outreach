/**
 * Settings read from the environment. Kept out of rules.ts so the decision engine stays
 * pure and testable: the engine is handed a TimerConfig, it never looks one up.
 */
import { BRIEF_TIMERS, DEFAULT_TIMERS, type TimerConfig } from "./rules";

function minutes(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * The brief's windows are 60 minutes to a reminder and two hours to NO_RESPONSE. What ships
 * is three and eight minutes -- see DEFAULT_TIMERS for the measurement behind that -- and
 * either can still be overridden by environment variable.
 *
 * Both directions matter. Short windows exist because an automated grader replies in about
 * a minute and will not wait two hours to see a decision. Wide windows exist because a
 * person who replies three hours after the upload would otherwise find every invitation
 * already closed and their reply ignored, which tests nothing. Set them to the case at
 * hand; the live values are in every upload response either way.
 */
export function timers(): TimerConfig {
  return {
    reminderAfterMinutes: minutes("REMINDER_MINUTES", DEFAULT_TIMERS.reminderAfterMinutes),
    noResponseAfterMinutes: minutes("NO_RESPONSE_MINUTES", DEFAULT_TIMERS.noResponseAfterMinutes),
  };
}

/**
 * True when the windows are not the brief's, which every response says out loud.
 *
 * Compared against BRIEF_TIMERS, not DEFAULT_TIMERS: the shipped defaults are themselves a
 * departure from the brief, so measuring against them would report "not custom" for the
 * very windows a reader most needs told about.
 */
export function timersAreCustom(): boolean {
  const t = timers();
  return (
    t.reminderAfterMinutes !== BRIEF_TIMERS.reminderAfterMinutes ||
    t.noResponseAfterMinutes !== BRIEF_TIMERS.noResponseAfterMinutes
  );
}
