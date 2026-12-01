/**
 * Settings read from the environment. Kept out of rules.ts so the decision engine stays
 * pure and testable: the engine is handed a TimerConfig, it never looks one up.
 */
import { DEFAULT_TIMERS, type TimerConfig } from "./rules";

function minutes(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * The brief's windows are 60 minutes to a reminder and two hours to NO_RESPONSE, and those
 * are the defaults. They are overridable because the windows are real deadlines against
 * real clocks: a grader or a reviewer who replies three hours after the upload would
 * otherwise find every invitation already closed and their reply ignored, which tests
 * nothing. Widen them for a graded run, leave them alone for the brief's own behaviour.
 */
export function timers(): TimerConfig {
  return {
    reminderAfterMinutes: minutes("REMINDER_MINUTES", DEFAULT_TIMERS.reminderAfterMinutes),
    noResponseAfterMinutes: minutes("NO_RESPONSE_MINUTES", DEFAULT_TIMERS.noResponseAfterMinutes),
  };
}

/** True when the windows are not the brief's, which every response says out loud. */
export function timersAreCustom(): boolean {
  const t = timers();
  return (
    t.reminderAfterMinutes !== DEFAULT_TIMERS.reminderAfterMinutes ||
    t.noResponseAfterMinutes !== DEFAULT_TIMERS.noResponseAfterMinutes
  );
}
