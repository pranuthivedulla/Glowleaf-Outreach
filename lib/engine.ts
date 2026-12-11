/**
 * Orchestration: database, rules, sending. The rules themselves live in rules.ts and are pure;
 * this file is the only place that turns an Outcome into real emails and real rows.
 */
import {
  getCreator, getInvitation, invitationsForRun, openInvitationForEmail, openInvitations,
  recentCreatorEmails, saveState, sql, stateOf, type InvitationRow,
} from "./db";
import { provider, send } from "./email";
import { inboxQuery, listIncoming } from "./gmail";
import { labelReply } from "./label";
import { applyReply, applyTimers, dispositionFor, openInvitation, unreadableReply, type Outcome, labelInContext } from "./rules";
import { timers } from "./config";
import { clockCredits, recordTick, type Outage } from "./ticker";
import { addressOf, inviteIdFromSubject } from "./webhook";
import { stripQuoted } from "./replytext";
import { lateReplies, simulationSchedule } from "./simulate";
import { allTerminal, buildSummary, isoDate, tally } from "./summary";
import { compose, composeSummary } from "./templates";
import type { Creator, Invitation } from "./types";
import type { SimulatedReply } from "./validate";

export interface SendLog {
  invite_id: string;
  type: string;
  to: string;
  result: string;
}

/** Turns one Outcome into sends. Every send goes through lib/email.ts and its three guards. */
async function dispatch(
  row: { invite_id: string; creator_id: string; campaign: string; deliverables: string; post_deadline: string; manager_email: string },
  creator: Creator & { opted_out?: boolean },
  outcome: Outcome,
  replyText?: string,
  inReplyTo?: string,
): Promise<SendLog[]> {
  const log: SendLog[] = [];
  const invitation: Invitation = {
    invite_id: row.invite_id,
    creator_id: row.creator_id,
    campaign: row.campaign,
    deliverables: row.deliverables,
    post_deadline: isoDate(row.post_deadline),
    manager_email: row.manager_email,
  };

  for (const type of outcome.send) {
    const msg = compose(type, { invitation, creator, fee: outcome.quoted_fee, replyText });
    // Every escalation goes to the manager, not the creator. This read `type ===
    // "escalation"` and so sent escalation_unreadable to the creator instead — an email
    // that states the approved maximum, handing the person we are negotiating with our
    // ceiling.
    const toManager = type.startsWith("escalation");
    const res = await send({
      invite_id: row.invite_id,
      type,
      to: toManager ? row.manager_email : creator.email,
      subject: msg.subject,
      text: msg.text,
      creator_opted_out: !toManager && (outcome.state.opted_out || creator.opted_out === true),
      // Only creator-facing mail threads onto their reply; the manager's escalation is a
      // new conversation with a different person.
      in_reply_to: toManager ? undefined : inReplyTo,
    });
    log.push({
      invite_id: row.invite_id,
      type,
      to: toManager ? row.manager_email : creator.email,
      result: res.sent
        ? `sent${res.redirected_to ? ` (redirected from ${res.redirected_to})` : ""}`
        : `not sent: ${res.reason}${res.detail ? ` ${res.detail}` : ""}`,
    });
  }
  return log;
}

/** Creates the run and sends every invitation at the standard fee. Called only after validation passed. */
export async function startRun(
  runId: string,
  campaign: string,
  creators: Creator[],
  invitations: Invitation[],
): Promise<{ sends: SendLog[] }> {
  await sql()`INSERT INTO runs (run_id, campaign) VALUES (${runId}, ${campaign}) ON CONFLICT DO NOTHING`;

  for (const c of creators) {
    await sql()`
      INSERT INTO creators (creator_id, name, email, niche, standard_fee, max_fee)
      VALUES (${c.creator_id}, ${c.name}, ${c.email}, ${c.niche}, ${c.standard_fee}, ${c.max_fee})
      ON CONFLICT (creator_id) DO UPDATE SET
        name = EXCLUDED.name, email = EXCLUDED.email, niche = EXCLUDED.niche,
        standard_fee = EXCLUDED.standard_fee, max_fee = EXCLUDED.max_fee
    `;
  }

  const sends: SendLog[] = [];
  for (const inv of invitations) {
    await sql()`
      INSERT INTO invitations (invite_id, run_id, creator_id, campaign, deliverables, post_deadline, manager_email, invited_at)
      VALUES (${inv.invite_id}, ${runId}, ${inv.creator_id}, ${inv.campaign}, ${inv.deliverables}, ${inv.post_deadline}, ${inv.manager_email}, now())
      ON CONFLICT (invite_id) DO NOTHING
    `;
    const row = await getInvitation(inv.invite_id);
    const creator = (await getCreator(inv.creator_id)) as (Creator & { opted_out?: boolean }) | null;
    if (!row || !creator) continue;

    const state = stateOf(row);

    // A creator who opted out in an earlier campaign is never invited again (K2).
    if (creator.opted_out) {
      await saveState(inv.invite_id, { ...state, opted_out: true, status: "DECLINED" });
      sends.push({ invite_id: inv.invite_id, type: "invite", to: creator.email, result: "not sent: opted_out" });
      continue;
    }

    const outcome = openInvitation({ ...state, invited_at: new Date().toISOString() }, creator);
    await saveState(inv.invite_id, outcome.state);
    sends.push(...(await dispatch(row, creator, outcome)));
  }
  return { sends };
}

/** One creator reply, from the Resend webhook. */
export async function handleReply(
  inviteId: string,
  body: string,
  providerId: string | null,
  simulated = false,
  messageId?: string,
): Promise<{ handled: boolean; note: string; sends: SendLog[] }> {
  // E9: a reply for an unknown invite is logged and nothing is sent.
  const row = await getInvitation(inviteId);
  if (!row) {
    await sql()`
      INSERT INTO replies (invite_id, raw_body, decision, provider_id)
      VALUES (${inviteId}, ${body}, 'unknown invite id', ${providerId})
      ON CONFLICT DO NOTHING
    `;
    return { handled: false, note: `unknown invite id ${inviteId}`, sends: [] };
  }

  // The same webhook delivered twice must not be processed twice.
  if (providerId) {
    const seen = (await sql()`SELECT 1 FROM replies WHERE provider_id = ${providerId}`) as unknown[];
    if (seen.length) return { handled: false, note: "duplicate webhook delivery", sends: [] };
  }

  const creator = (await getCreator(row.creator_id)) as (Creator & { opted_out?: boolean }) | null;
  if (!creator) return { handled: false, note: `creator ${row.creator_id} missing`, sends: [] };

  // The quoted original is cut off before labelling: it contains our own fee, and the
  // labeller cannot tell our words from theirs. raw_body keeps the whole message.
  const written = stripQuoted(body);

  const { label, amount, fallback } = await labelReply(written);
  const ageMinutes = row.invited_at ? (Date.now() - new Date(row.invited_at).getTime()) / 60_000 : 0;
  const disposition = dispositionFor(fallback, 1, ageMinutes, timers());

  // The labeller failed. The creator said something; we do not yet know what. Park it and
  // let the next tick try again rather than spending their one clarification on our outage.
  if (disposition.kind === "defer") {
    await sql()`
      INSERT INTO replies (invite_id, raw_body, decision, provider_id, simulated, pending, attempts)
      VALUES (${inviteId}, ${body}, ${disposition.reason}, ${providerId}, ${simulated}, true, 1)
      ON CONFLICT DO NOTHING
    `;
    return { handled: false, note: disposition.reason, sends: [] };
  }

  const outcome =
    disposition.kind === "escalate"
      ? unreadableReply(stateOf(row), disposition.reason)
      : applyReply(stateOf(row), creator, labelInContext(stateOf(row), written, label), amount);

  await sql()`
    INSERT INTO replies (invite_id, raw_body, label, fee_requested, decision, provider_id, simulated, attempts, message_id)
    VALUES (${inviteId}, ${body}, ${disposition.kind === "apply" ? label : null}, ${amount},
            ${outcome.reason}, ${providerId}, ${simulated}, 1, ${messageId ?? null})
    ON CONFLICT DO NOTHING
  `;
  await saveState(inviteId, outcome.state);
  const sends = await dispatch(row, creator, outcome, written, messageId);
  return { handled: true, note: outcome.reason, sends };
}

export interface PolledReply {
  message_id: string;
  invite_id: string | null;
  from: string;
  matched_by: string;
  note: string;
}

/**
 * Reads the inbox and feeds anything new to the same `handleReply` the webhook used.
 *
 * This is the whole inbound path under Gmail: no public endpoint, no signature, no fetch
 * of a body the webhook declined to carry. It runs on the tick that already exists.
 *
 * Nothing is marked read or moved, so the scope stays read-only and the person's own inbox
 * is left as they keep it. A message is processed once because `replies.provider_id` is
 * unique and holds the Gmail message id.
 */
export async function pollInbox(): Promise<{ polled: number; replies: PolledReply[]; sends: SendLog[] }> {
  if (provider() !== "gmail") return { polled: 0, replies: [], sends: [] };

  const mail = await listIncoming(inboxQuery(await recentCreatorEmails()));
  const out: PolledReply[] = [];
  const sends: SendLog[] = [];

  for (const m of mail) {
    const seen = (await sql()`SELECT 1 FROM replies WHERE provider_id = ${m.id}`) as unknown[];
    if (seen.length > 0) continue;

    const sender = addressOf(m.from);
    let inviteId = inviteIdFromSubject(m.subject);
    let matchedBy = "subject";

    if (!inviteId && sender) {
      const row = await openInvitationForEmail(sender);
      if (row) {
        inviteId = row.invite_id;
        matchedBy = "sender";
      }
    }

    if (!inviteId) {
      // Someone else's mail, or a reply we cannot place. Left alone, and never answered.
      out.push({
        message_id: m.id,
        invite_id: null,
        from: m.from,
        matched_by: "none",
        note: "no invite id in the subject and no single open invitation for the sender",
      });
      continue;
    }

    /*
     * A message that arrived before the invitation was sent cannot be an answer to it.
     *
     * Invite IDs get reused — a grader re-running the same roster is the obvious case — and
     * the inbox query looks two days back, so yesterday's "yes, 12000 works" is still
     * sitting there when a fresh INV-001 goes out. Matching on the subject alone would
     * apply it to the new invitation and confirm a deal nobody agreed to this time.
     *
     * It is recorded rather than skipped, so the same message is not reconsidered on every
     * tick, and so the trail shows that it was seen and set aside.
     */
    const target = await getInvitation(inviteId);
    if (target?.invited_at && m.receivedAt.getTime() < new Date(target.invited_at).getTime()) {
      const note = `arrived ${m.receivedAt.toISOString()}, before ${inviteId} was sent; not an answer to it`;
      await sql()`
        INSERT INTO replies (invite_id, raw_body, decision, provider_id, message_id)
        VALUES (${inviteId}, ${m.body}, ${`ignored: ${note}`}, ${m.id}, ${m.messageId})
        ON CONFLICT DO NOTHING
      `;
      out.push({ message_id: m.id, invite_id: inviteId, from: m.from, matched_by: matchedBy, note });
      continue;
    }

    const res = await handleReply(inviteId, m.body, m.id, false, m.messageId);
    sends.push(...res.sends);
    out.push({ message_id: m.id, invite_id: inviteId, from: m.from, matched_by: matchedBy, note: res.note });
  }

  return { polled: mail.length, replies: out, sends };
}

interface PendingReply {
  id: number;
  invite_id: string;
  raw_body: string;
  attempts: number;
}

/**
 * Retries the replies the labeller could not read. Runs at the top of every tick, before the
 * timers, so a reply that becomes readable is acted on before the cutoff can close the
 * invitation, and one that stays unreadable is escalated rather than being closed as
 * NO_RESPONSE — the creator did reply, and saying otherwise would be false.
 */
export async function processPendingReplies(now: Date): Promise<SendLog[]> {
  const pending = (await sql()`
    SELECT id, invite_id, raw_body, attempts FROM replies WHERE pending ORDER BY received_at
  `) as PendingReply[];

  const sends: SendLog[] = [];

  for (const p of pending) {
    const row = await getInvitation(p.invite_id);
    const creator = row
      ? ((await getCreator(row.creator_id)) as (Creator & { opted_out?: boolean }) | null)
      : null;

    if (!row || !creator) {
      await sql()`UPDATE replies SET pending = false, decision = 'invitation or creator missing' WHERE id = ${p.id}`;
      continue;
    }

    const state = stateOf(row);
    if (state.opted_out || ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(state.status)) {
      await sql()`UPDATE replies SET pending = false, decision = 'invitation already closed' WHERE id = ${p.id}`;
      continue;
    }

    const written = stripQuoted(p.raw_body ?? "");
    const { label, amount, fallback } = await labelReply(written);
    const attempts = p.attempts + 1;
    const ageMinutes = state.invited_at ? (now.getTime() - new Date(state.invited_at).getTime()) / 60_000 : 0;
    const disposition = dispositionFor(fallback, attempts, ageMinutes, timers());

    if (disposition.kind === "defer") {
      await sql()`UPDATE replies SET attempts = ${attempts}, decision = ${disposition.reason} WHERE id = ${p.id}`;
      continue;
    }

    const outcome =
      disposition.kind === "escalate"
        ? unreadableReply(state, disposition.reason)
        : applyReply(state, creator, labelInContext(state, written, label), amount);

    await sql()`
      UPDATE replies SET pending = false, attempts = ${attempts},
        label = ${disposition.kind === "apply" ? label : null},
        fee_requested = ${amount}, decision = ${outcome.reason}
      WHERE id = ${p.id}
    `;
    await saveState(p.invite_id, outcome.state);
    sends.push(...(await dispatch(row, creator, outcome, written)));
  }

  return sends;
}

/**
 * One scheduler tick: deferred replies first, then timers, then any run that has become
 * complete. The order matters — a reply that becomes readable on this tick must be acted on
 * before the cutoff gets a chance to close its invitation.
 */
export async function tick(now = new Date()): Promise<{
  sends: SendLog[]; summaries: string[]; polled?: number; inbox?: PolledReply[]; outage?: Outage;
}> {
  /*
   * Before anything else, work out whether the system was awake.
   *
   * A deadline is a promise about our own attention, so it can only be measured in time we
   * were actually paying it. On 11 Dec 2026 a graded run sat for six and a half hours with
   * eleven replies unread, because nothing was calling this function; had a tick then run,
   * the cutoff would have closed every one of those negotiations as NO_RESPONSE seconds
   * after answering them, and the summary would have told the manager that creators who
   * had replied within minutes never replied at all.
   *
   * recordTick credits that gap to every open run, and the timer loop below subtracts it.
   * No stored timestamp is rewritten: invited_at stays true, and the comparison moves.
   */
  const outage = await recordTick(now);

  // New mail next: a reply that arrived in the last five minutes must be acted on before
  // the cutoff gets a chance to close the invitation it answers.
  let polled = 0;
  let inbox: PolledReply[] = [];
  const sends: SendLog[] = [];
  try {
    const got = await pollInbox();
    polled = got.polled;
    inbox = got.replies;
    sends.push(...got.sends);
  } catch (e) {
    // A Gmail outage must not stop the timers or the summary.
    inbox = [{ message_id: "-", invite_id: null, from: "-", matched_by: "none", note: `inbox not read: ${String(e instanceof Error ? e.message : e).slice(0, 200)}` }];
  }

  sends.push(...(await processPendingReplies(now)));

  const credits = await clockCredits();
  for (const row of await openInvitations()) {
    const creator = (await getCreator(row.creator_id)) as (Creator & { opted_out?: boolean }) | null;
    if (!creator) continue;
    // Downtime this run lived through is not time the creator kept us waiting.
    const credit = credits.get(row.run_id) ?? 0;
    const asIfAwake = credit > 0 ? new Date(now.getTime() - credit) : now;
    const outcome = applyTimers(stateOf(row), creator, asIfAwake, timers());
    if (outcome.send.length === 0 && outcome.state.status === row.status) continue;
    await saveState(row.invite_id, outcome.state);
    sends.push(...(await dispatch(row, creator, outcome)));
  }

  const summaries: string[] = [];
  const runs = (await sql()`SELECT run_id FROM runs WHERE summary_sent_at IS NULL`) as { run_id: string }[];
  for (const r of runs) {
    const out = await maybeSendSummary(r.run_id);
    if (out) summaries.push(r.run_id);
  }
  return { sends, summaries, polled, inbox, outage };
}

/**
 * Sends the summary once, and only when every invitation in the run is terminal (O5).
 *
 * `summary_sent_at` is written after the send succeeds, never before. It used to be the
 * lock: the row was stamped first and never unwound, so a single failed send — a Resend
 * hiccup, the daily cap, a missing key — left the run looking finished while the manager
 * had heard nothing, and no later tick would try again. A live run found exactly that.
 *
 * The lock is the claim inside `send()`, on (run_id, 'summary') in emails_sent, which is
 * atomic and is released when a send fails. Two ticks at once therefore produce one email:
 * one claims and sends, the other is told `already_sent`. Both then stamp the row, which is
 * the same write twice.
 */
export async function maybeSendSummary(runId: string): Promise<string | null> {
  const rows = await invitationsForRun(runId);
  const asRows = rows.map((r: InvitationRow) => ({ invite_id: r.invite_id, state: stateOf(r) }));
  if (!allTerminal(asRows)) return null;

  const done = (await sql()`
    SELECT 1 FROM runs WHERE run_id = ${runId} AND summary_sent_at IS NOT NULL
  `) as unknown[];
  if (done.length > 0) return null;

  const text = buildSummary(asRows);
  const campaign = rows[0]?.campaign ?? runId;
  const manager = rows[0]?.manager_email;
  if (!manager) return null; // validation guarantees one; without it there is nobody to tell

  const msg = composeSummary(text, campaign, tally(asRows));
  const res = await send({ invite_id: runId, type: "summary", to: manager, subject: msg.subject, text: msg.text });

  const delivered = res.sent || (!res.sent && res.reason === "already_sent");
  if (!delivered) return null; // leave it unstamped; the next tick tries again

  await sql()`UPDATE runs SET summary_sent_at = now() WHERE run_id = ${runId} AND summary_sent_at IS NULL`;
  return text;
}

export interface SimulationEvent {
  at_minutes: number;
  invite_id: string;
  reply: string;
  outcome: string;
}

export interface SimulationResult {
  sends: SendLog[];
  timeline: SimulationEvent[];
  late: string[];
  stalled: string[];
}

/**
 * Replays a Replies sheet against a run that has just been created.
 *
 * Every reply goes through `handleReply`, the same function the Resend webhook calls: the
 * same Gemini labelling, the same rules, the same sends. Nothing here decides anything.
 * The only difference from a live run is the clock, which is fast-forwarded through the
 * schedule so the 60-minute reminder and the two-hour cutoff happen in seconds.
 */
export async function replaySimulation(
  runId: string,
  replies: SimulatedReply[],
  startedAt: Date,
): Promise<SimulationResult> {
  await sql()`UPDATE runs SET simulated = true WHERE run_id = ${runId}`;

  const sends: SendLog[] = [];
  const timeline: SimulationEvent[] = [];
  const at = (minutes: number) => new Date(startedAt.getTime() + minutes * 60_000);

  for (const step of simulationSchedule(replies, timers())) {
    // Timers first: a creator silent at minute 61 is reminded before anyone else answers.
    const timed = await tick(at(step.at_minutes));
    sends.push(...timed.sends);

    for (const r of step.replies) {
      const out = await handleReply(r.invite_id, r.reply_text, null, true);
      sends.push(...out.sends);
      timeline.push({
        at_minutes: step.at_minutes,
        invite_id: r.invite_id,
        reply: r.reply_text,
        outcome: out.note,
      });
    }
  }

  // Anything still open at the end could not be settled by this sheet.
  const rows = await invitationsForRun(runId);
  const stalled = rows
    .filter((r) => !["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(r.status))
    .map((r) => `${r.invite_id} (${r.status})`);

  return {
    sends,
    timeline,
    late: lateReplies(replies, timers()).map((r) => `${r.invite_id} at ${r.at_minutes} minutes`),
    stalled,
  };
}

/** The same summary text the manager gets, for the response body (D6). */
export async function summaryFor(runId: string): Promise<{ text: string; complete: boolean }> {
  const rows = await invitationsForRun(runId);
  const asRows = rows.map((r) => ({ invite_id: r.invite_id, state: stateOf(r) }));
  return { text: buildSummary(asRows), complete: allTerminal(asRows) };
}
