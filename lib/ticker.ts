/**
 * The clock.
 *
 * Two jobs, both learned from one failure: a graded run on 11 Dec 2026 sat for six and a
 * half hours with eleven replies waiting in the inbox, because the only thing that called
 * /api/check was a GitHub Actions `schedule` that has never once fired.
 *
 *   1. Downtime credit. A deadline must be measured in time the system was awake. If
 *      nothing ticked for six hours, no creator spent six hours ignoring us, and the
 *      cutoff must not say they did.
 *
 *   2. A self-sustaining chain. An upload starts a chain of ticks that keeps itself going
 *      without any external scheduler: each hop waits, ticks, and triggers the next. It is
 *      bounded by a deadline, a hop ceiling and a lease, so it cannot run away and two
 *      chains cannot run at once.
 *
 * The chain is a floor, not a replacement for a real scheduler: it dies with its process.
 * An external pinger is still the thing that makes the system genuinely unattended.
 */
import { randomUUID } from "node:crypto";
import { sql } from "./db";

function num(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** How long a gap is forgiven before it counts as downtime. A late tick is not an outage. */
export function graceMs(): number {
  return num("TICK_GRACE_MINUTES", 10) * 60_000;
}

/** How long a started chain keeps itself alive. Long enough to outlast the two-hour cutoff. */
export function chainMinutes(): number {
  return num("CHAIN_MINUTES", 180);
}

/** The wait between hops. Each hop costs roughly this much function time. */
export function hopDelayMs(): number {
  return num("CHAIN_HOP_SECONDS", 45) * 1000;
}

/** A hard ceiling, independent of the deadline, in case a hop ever fires early. */
export function maxHops(): number {
  return num("CHAIN_MAX_HOPS", 400);
}

/** The lease a live chain holds. Must comfortably exceed the hop delay. */
function leaseMs(): number {
  return hopDelayMs() * 4 + 60_000;
}

/** The invocation budget the hop has to live inside: route `maxDuration`, in milliseconds. */
export function budgetMs(): number {
  return num("CHAIN_BUDGET_SECONDS", 60) * 1000;
}

/** Time kept back for the outbound fetch that hands on to the next hop. */
const HANDOFF_MARGIN_MS = 6_000;

/**
 * How long this hop may wait before handing on.
 *
 * The wait happens inside the same invocation as the tick that preceded it, so the two
 * together have to fit in `maxDuration` — and a tick is not cheap: a real one against a
 * twelve-message inbox measured 19.8 seconds. A flat 45-second wait on top of that is 65
 * seconds against a 60-second budget, so the function is killed before it can hand on and
 * the chain dies on its first hop, silently, which is the one failure mode this whole file
 * exists to prevent.
 *
 * So the wait is whatever is left of the budget, never more than the configured delay. A
 * slow tick shortens the wait rather than ending the chain; the cadence degrades and the
 * clock keeps running.
 */
export function waitFor(elapsedMs: number): number {
  const left = budgetMs() - elapsedMs - HANDOFF_MARGIN_MS;
  return Math.max(1_000, Math.min(hopDelayMs(), left));
}

export function chainEnabled(): boolean {
  return (process.env.CHAIN_TICKS ?? "true").trim().toLowerCase() !== "false";
}

/**
 * Where this deployment can reach itself. APP_URL first, because that is the stable
 * production host; the Vercel-provided values are fallbacks.
 */
export function selfUrl(): string | null {
  const explicit = process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  return host ? `https://${host.replace(/\/+$/, "")}` : null;
}

export interface Outage {
  gapMs: number;
  creditedMs: number;
  runs: number;
}

/**
 * Records that a tick is happening, and credits any outage to the runs it affected.
 *
 * Only open runs are credited: a run whose summary has already gone out is finished, and
 * nothing about it is still waiting on a clock.
 */
export async function recordTick(now = new Date()): Promise<Outage> {
  const rows = (await sql()`SELECT last_tick_at FROM scheduler WHERE id = 1`) as {
    last_tick_at: string | null;
  }[];
  const last = rows[0]?.last_tick_at ? new Date(rows[0].last_tick_at) : null;
  const iso = now.toISOString();

  let gapMs = 0;
  let creditedMs = 0;
  let runs = 0;

  if (last) {
    gapMs = Math.max(0, now.getTime() - last.getTime());
    creditedMs = Math.max(0, gapMs - graceMs());
    if (creditedMs > 0) {
      const updated = (await sql()`
        UPDATE runs SET clock_credit_ms = clock_credit_ms + ${creditedMs}
        WHERE summary_sent_at IS NULL
        RETURNING run_id
      `) as { run_id: string }[];
      runs = updated.length;
    }
  }

  await sql()`UPDATE scheduler SET last_tick_at = ${iso} WHERE id = 1`;
  return { gapMs, creditedMs, runs };
}

/** Credit per run, for the runs that have any. Keyed by run_id. */
export async function clockCredits(): Promise<Map<string, number>> {
  const rows = (await sql()`
    SELECT run_id, clock_credit_ms FROM runs WHERE clock_credit_ms > 0
  `) as { run_id: string; clock_credit_ms: string | number }[];
  return new Map(rows.map((r) => [r.run_id, Number(r.clock_credit_ms)]));
}

/** Whether anything is still waiting on the clock: an open invitation, or an unsent summary. */
export async function workRemains(): Promise<boolean> {
  const rows = (await sql()`
    SELECT 1 FROM runs r
    WHERE r.summary_sent_at IS NULL
      AND EXISTS (SELECT 1 FROM invitations i WHERE i.run_id = r.run_id)
    LIMIT 1
  `) as unknown[];
  return rows.length > 0;
}

/**
 * Starts a chain, unless one is already alive.
 *
 * The lease is the whole guard: the UPDATE only matches when no unexpired lease is held, so
 * two uploads a second apart produce one chain, not two.
 */
export async function startChain(now = new Date()): Promise<string | null> {
  if (!chainEnabled()) return null;
  const id = randomUUID();
  const rows = (await sql()`
    UPDATE scheduler SET
      chain_id = ${id},
      chain_hops = 0,
      chain_until = ${new Date(now.getTime() + chainMinutes() * 60_000).toISOString()},
      lease_until = ${new Date(now.getTime() + leaseMs()).toISOString()}
    WHERE id = 1
      AND (lease_until IS NULL OR lease_until < ${now.toISOString()})
    RETURNING chain_id
  `) as { chain_id: string }[];
  return rows.length > 0 ? id : null;
}

/**
 * Permission for one more hop, and the hop number. Null means stop: the chain was
 * superseded, ran past its deadline, or hit the ceiling.
 */
export async function continueChain(chainId: string, now = new Date()): Promise<number | null> {
  if (!chainEnabled()) return null;
  const rows = (await sql()`
    UPDATE scheduler SET
      chain_hops = chain_hops + 1,
      lease_until = ${new Date(now.getTime() + leaseMs()).toISOString()}
    WHERE id = 1
      AND chain_id = ${chainId}
      AND chain_until > ${now.toISOString()}
      AND chain_hops < ${maxHops()}
    RETURNING chain_hops
  `) as { chain_hops: number }[];
  return rows.length > 0 ? Number(rows[0].chain_hops) : null;
}

/** Releases the lease, so the next upload may start a fresh chain immediately. */
export async function endChain(chainId: string): Promise<void> {
  await sql()`
    UPDATE scheduler SET chain_id = NULL, lease_until = NULL
    WHERE id = 1 AND chain_id = ${chainId}
  `;
}

export async function chainStatus(): Promise<{
  last_tick_at: string | null;
  chain_id: string | null;
  chain_hops: number;
  chain_until: string | null;
  lease_until: string | null;
  hop_phase: string | null;
  hop_at: string | null;
  hop_note: string | null;
}> {
  const rows = (await sql()`SELECT * FROM scheduler WHERE id = 1`) as Record<string, unknown>[];
  const r = rows[0] ?? {};
  return {
    last_tick_at: (r.last_tick_at as string) ?? null,
    chain_id: (r.chain_id as string) ?? null,
    chain_hops: Number(r.chain_hops ?? 0),
    chain_until: (r.chain_until as string) ?? null,
    lease_until: (r.lease_until as string) ?? null,
    // Where the last hop got to. A stall is only diagnosable if this outlives it.
    hop_phase: (r.hop_phase as string) ?? null,
    hop_at: (r.hop_at as string) ?? null,
    hop_note: (r.hop_note as string) ?? null,
  };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Waits, then asks the deployment to tick again.
 *
 * Called from `after()`, so the response the caller is waiting for has already gone out and
 * only this continuation is still running. A failure here ends the chain and nothing else:
 * the lease expires and the next upload or external tick starts over.
 */
/**
 * Whether a run could tick itself, and if not, which piece is missing.
 *
 * `runHop` returns at once when it has no address to call or no secret to call with, and a
 * chain that never starts looks exactly like a chain that finished. This is the whole point
 * of the self-ticking clock -- a run uploaded at two in the morning keeps itself going with
 * nobody watching -- so "is it actually armed?" has to be answerable without uploading a
 * roster and waiting to see.
 */
export function chainReadiness(): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!selfUrl()) missing.push("APP_URL or VERCEL_PROJECT_PRODUCTION_URL");
  if (!process.env.CHECK_ENDPOINT_SECRET) missing.push("CHECK_ENDPOINT_SECRET");
  if (!chainEnabled()) missing.push("CHAIN_TICKS is set to false");
  return { ready: missing.length === 0, missing };
}

/**
 * Records how far a hop got, so a stall says which step killed it.
 *
 * Two live tests both stopped after five hops with the chain still held, and the hop counter
 * could not say whether the next invocation never started, died in its wait, or failed at
 * the hand-on -- the three have completely different fixes. Best-effort by design: a failed
 * write must never be what ends the clock.
 */
async function mark(phase: string, note = ""): Promise<void> {
  try {
    await sql()`UPDATE scheduler SET hop_phase = ${phase}, hop_at = now(), hop_note = ${note} WHERE id = 1`;
  } catch {
    // Telemetry is never worth a hop.
  }
}

export async function runHop(chainId: string, elapsedMs = 0): Promise<void> {
  const base = selfUrl();
  const secret = process.env.CHECK_ENDPOINT_SECRET;
  if (!base || !secret) {
    await mark("no-config");
    return;
  }

  const wait = waitFor(elapsedMs);
  await mark("sleeping", `tick took ${elapsedMs}ms, waiting ${wait}ms`);
  await sleep(wait);
  await mark("woke", `after ${wait}ms`);

  if (!(await workRemains())) {
    await endChain(chainId);
    await mark("ended", "no run left open");
    return;
  }
  if ((await continueChain(chainId)) === null) {
    await endChain(chainId);
    await mark("ended", "lease lost or hop limit reached");
    return;
  }
  await mark("handing-on");

  try {
    const r = await fetch(`${base}/api/check?chain=${encodeURIComponent(chainId)}`, {
      method: "POST",
      headers: { "x-check-secret": secret },
    });
    if (r.ok) {
      await mark("handed-on", `HTTP ${r.status}`);
      return;
    }
    // 508 Loop Detected is the expected end, not a fault. Vercel blocks a deployment that
    // keeps calling its own URL, which it does after about five hops -- a deliberate guard
    // against runaway recursion, and not something to work around. Measured on 11 Dec: hops
    // 1 to 4 returned 200, hop 5 returned 508, three runs in a row.
    const why = r.status === 508
      ? "the host stopped the self-call (508 loop detected) -- an external pinger is needed from here"
      : `hand-on refused HTTP ${r.status}`;
    await endChain(chainId);
    await mark("ended", why);
  } catch (e) {
    await endChain(chainId);
    await mark("hand-on-failed", String(e).slice(0, 200));
  }
}

/** The whole body an outside cron service gets back: no creator data, ever. */
export const QUIET_ACK = { ok: true, queued: true } as const;
