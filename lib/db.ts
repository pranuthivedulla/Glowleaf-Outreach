import { neon } from "@neondatabase/serverless";
import { statements } from "./schema";
import type { Creator, InviteState, Status } from "./types";

export type Sql = ReturnType<typeof neon>;

let _sql: Sql | null = null;

export function sql(): Sql {
  if (!_sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    _sql = neon(url);
  }
  return _sql;
}

/** Neon free-tier compute sleeps when idle. Call before anything that must be quick. */
export async function warm(): Promise<void> {
  await sql()`SELECT 1`;
}

let schemaReady = false;

/**
 * Creates the schema if it is not there. Idempotent, and skipped once per process.
 *
 * The Neon HTTP driver takes one statement per call, so this is one round trip per
 * statement — measured at 15 to 19 seconds for the whole set, on every single request that
 * called it. Against a 60-second budget that is a third of a tick gone before any work
 * starts, and a tick that has twelve invitations to chase needs that time.
 *
 * A warm instance therefore does it once. A deploy or a cold start makes a new instance and
 * runs it again, which is exactly when a schema change needs applying anyway.
 */
export async function initSchema(): Promise<void> {
  if (schemaReady) return;
  for (const stmt of statements()) {
    await sql().query(stmt);
  }
  schemaReady = true;
}

export interface InvitationRow extends InviteState {
  invite_id: string;
  run_id: string;
  creator_id: string;
  campaign: string;
  deliverables: string;
  post_deadline: string;
  manager_email: string;
}

export async function getCreator(creatorId: string): Promise<Creator | null> {
  const rows = (await sql()`SELECT * FROM creators WHERE creator_id = ${creatorId}`) as Creator[];
  return rows[0] ?? null;
}

export async function getInvitation(inviteId: string): Promise<InvitationRow | null> {
  const rows = (await sql()`SELECT * FROM invitations WHERE invite_id = ${inviteId}`) as InvitationRow[];
  return rows[0] ?? null;
}

export async function invitationsForRun(runId: string): Promise<InvitationRow[]> {
  return (await sql()`SELECT * FROM invitations WHERE run_id = ${runId} ORDER BY invite_id`) as InvitationRow[];
}

export async function openInvitations(): Promise<InvitationRow[]> {
  return (await sql()`
    SELECT * FROM invitations
    WHERE status NOT IN ('CONFIRMED','DECLINED','NO_RESPONSE','ESCALATED')
    ORDER BY invite_id
  `) as InvitationRow[];
}

export async function saveState(inviteId: string, s: InviteState): Promise<void> {
  await sql()`
    UPDATE invitations SET
      status = ${s.status},
      fee_offered = ${s.fee_offered},
      fee_agreed = ${s.fee_agreed},
      countered = ${s.countered},
      clarify_count = ${s.clarify_count},
      opted_out = ${s.opted_out},
      reminder_sent_at = ${s.reminder_sent_at},
      invited_at = ${s.invited_at}
    WHERE invite_id = ${inviteId}
  `;
  if (s.opted_out) {
    await sql()`
      UPDATE creators SET opted_out = true
      WHERE creator_id = (SELECT creator_id FROM invitations WHERE invite_id = ${inviteId})
    `;
  }
}

export function stateOf(row: InvitationRow): InviteState {
  return {
    status: row.status as Status,
    fee_offered: row.fee_offered,
    fee_agreed: row.fee_agreed,
    countered: row.countered,
    clarify_count: row.clarify_count,
    opted_out: row.opted_out,
    reminder_sent_at: row.reminder_sent_at ? new Date(row.reminder_sent_at).toISOString() : null,
    invited_at: row.invited_at ? new Date(row.invited_at).toISOString() : null,
  };
}

/**
 * Invite IDs already in the database, with the run that owns them.
 *
 * An invitation is inserted ON CONFLICT DO NOTHING, so re-uploading a roster used to leave
 * every invitation attached to its original run and give the new run none at all — which
 * came back as a successful upload with an empty summary. The upload route refuses instead.
 */
export async function existingInvites(ids: string[]): Promise<{ invite_id: string; run_id: string }[]> {
  if (ids.length === 0) return [];
  return (await sql()`
    SELECT invite_id, run_id FROM invitations WHERE invite_id = ANY(${ids}) ORDER BY invite_id
  `) as { invite_id: string; run_id: string }[];
}

/**
 * The open invitation belonging to whoever sent this reply.
 *
 * Subjects carry [INV-xxx] and most mail clients keep it on a reply, but a grader or a
 * creator who composes a fresh message instead of replying loses it. Rather than drop the
 * reply, fall back to the sender's address. Only an open invitation counts, and only when
 * there is exactly one: two open invitations for the same creator are ambiguous, and
 * guessing which campaign they meant is not something to do with a fee on the line.
 */
export async function openInvitationForEmail(email: string): Promise<InvitationRow | null> {
  const rows = (await sql()`
    SELECT i.* FROM invitations i
    JOIN creators c USING (creator_id)
    WHERE lower(c.email) = lower(${email.trim()})
      AND i.status NOT IN ('CONFIRMED','DECLINED','NO_RESPONSE','ESCALATED')
    ORDER BY i.invited_at DESC
  `) as InvitationRow[];
  return rows.length === 1 ? rows[0] : null;
}

/**
 * Creators we have written to recently, so the inbox query can be narrowed to people who
 * might actually be replying. Recent rather than open: a reply after the cutoff still has
 * to reach the manager.
 */
export async function recentCreatorEmails(days = 7): Promise<string[]> {
  const rows = (await sql()`
    SELECT DISTINCT c.email
    FROM invitations i JOIN creators c USING (creator_id)
    WHERE i.invited_at > now() - make_interval(days => ${days})
  `) as { email: string }[];
  return rows.map((r) => r.email).filter(Boolean);
}

export async function sendsToday(): Promise<number> {
  const rows = (await sql()`SELECT n FROM sends_today`) as { n: number }[];
  return rows[0]?.n ?? 0;
}
