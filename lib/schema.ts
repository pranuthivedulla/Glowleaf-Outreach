/**
 * The schema, held as strings rather than a .sql file, because Vercel's bundler does not
 * ship loose files with a serverless function. Timestamps are UTC; the UI converts to IST.
 */
export const STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS creators (
     creator_id   text PRIMARY KEY,
     name         text NOT NULL,
     email        text NOT NULL,
     niche        text,
     standard_fee integer NOT NULL CHECK (standard_fee >= 0),
     max_fee      integer NOT NULL CHECK (max_fee >= 0),
     opted_out    boolean NOT NULL DEFAULT false,
     CHECK (max_fee >= standard_fee)
   )`,

  // One upload. The summary is scoped to a run: the manager uploads one campaign at a time.
  `CREATE TABLE IF NOT EXISTS runs (
     run_id          text PRIMARY KEY,
     campaign        text NOT NULL,
     created_at      timestamptz NOT NULL DEFAULT now(),
     summary_sent_at timestamptz,
     simulated       boolean NOT NULL DEFAULT false
   )`,

  `CREATE TABLE IF NOT EXISTS invitations (
     invite_id        text PRIMARY KEY,
     run_id           text NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
     creator_id       text NOT NULL REFERENCES creators(creator_id),
     campaign         text NOT NULL,
     deliverables     text NOT NULL,
     post_deadline    date NOT NULL,
     manager_email    text NOT NULL,
     status           text NOT NULL DEFAULT 'INVITED',
     fee_offered      integer,
     fee_agreed       integer,
     countered        boolean NOT NULL DEFAULT false,
     clarify_count    integer NOT NULL DEFAULT 0,
     opted_out        boolean NOT NULL DEFAULT false,
     reminder_sent_at timestamptz,
     invited_at       timestamptz
   )`,

  `CREATE INDEX IF NOT EXISTS invitations_run_idx ON invitations (run_id)`,

  // For databases created before the Replies sheet existed.
  `ALTER TABLE runs ADD COLUMN IF NOT EXISTS simulated boolean NOT NULL DEFAULT false`,

  `CREATE TABLE IF NOT EXISTS replies (
     id            bigserial PRIMARY KEY,
     invite_id     text,
     received_at   timestamptz NOT NULL DEFAULT now(),
     raw_body      text,
     label         text,
     fee_requested integer,
     decision      text,
     provider_id   text UNIQUE,
     simulated     boolean NOT NULL DEFAULT false,
     pending       boolean NOT NULL DEFAULT false,
     attempts      integer NOT NULL DEFAULT 0,
     message_id    text
   )`,

  `CREATE TABLE IF NOT EXISTS emails_sent (
     id          bigserial PRIMARY KEY,
     invite_id   text NOT NULL,
     type        text NOT NULL,
     sent_at     timestamptz NOT NULL DEFAULT now(),
     provider_id text,
     to_email    text,
     subject     text
   )`,

  `ALTER TABLE replies ADD COLUMN IF NOT EXISTS simulated boolean NOT NULL DEFAULT false`,

  // A reply the labeller could not read waits here instead of being charged to the creator.
  `ALTER TABLE replies ADD COLUMN IF NOT EXISTS pending boolean NOT NULL DEFAULT false`,
  `ALTER TABLE replies ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0`,
  // The RFC 822 Message-ID, kept so a reply can be threaded onto the right message.
  `ALTER TABLE replies ADD COLUMN IF NOT EXISTS message_id text`,
  `CREATE INDEX IF NOT EXISTS replies_pending_idx ON replies (pending) WHERE pending`,

  // The guard behind E10 and E11: a reminder claimed by one tick cannot be claimed by another.
  `CREATE UNIQUE INDEX IF NOT EXISTS emails_sent_once ON emails_sent (invite_id, type)`,

  `CREATE OR REPLACE VIEW sends_today AS
     SELECT count(*)::int AS n FROM emails_sent WHERE sent_at >= date_trunc('day', now())`,
];

export function statements(): string[] {
  return STATEMENTS;
}
