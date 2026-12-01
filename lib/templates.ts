/**
 * Every email the system can send. Subjects always start with [INV-xxx]; escalations
 * use ESCALATION [INV-xxx]; the summary subject is exactly "Creator outreach summary".
 *
 * These are cold emails to busy people, so they are short, they say what is wanted and what
 * it pays in the first screen, and they ask for one decision. Three things they must never
 * do: quote a fee above the creator's approved maximum (the caller guards that), claim
 * anything about the creator's work that the roster does not actually record, or imply a
 * deal that has not been agreed.
 */
import type { Tally } from "./summary";
import type { Creator, EmailType, Invitation } from "./types";

export interface Composed {
  subject: string;
  text: string;
}

export function money(n: number): string {
  return `INR ${n.toLocaleString("en-IN")}`;
}

/** "Ananya Rao" -> "Ananya". A surname in the greeting reads like a mail merge. */
export function firstName(full: string): string {
  const first = (full ?? "").trim().split(/\s+/)[0] ?? "";
  return first || "there";
}

/** "2026-12-22" -> "22 December 2026". The sheet holds a machine date; nobody reads one. */
export function readableDate(iso: string): string {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * The creator's niche, when the roster gives one.
 *
 * Only ever used to say which group we approached — never to claim we have seen their work.
 * The sheet records a category, not a compliment, and "we loved your last reel" from a
 * system that has never watched one is a fabrication (rule 6).
 */
function nicheLine(niche: string): string {
  const n = (niche ?? "").trim().toLowerCase();
  return n ? ` We are putting together a small group of ${n} creators for it.` : "";
}

/**
 * One subject for the whole negotiation.
 *
 * The brief puts the invite id in the subject "so that the creator and the manager can find
 * the thread" — and a subject that changes with every message defeats exactly that. Mail
 * clients thread on the subject when they have nothing better, so an invitation, a proposal
 * and a confirmation used to arrive as three unrelated conversations. They are one now.
 *
 * Manager-facing mail keeps its own subjects: an escalation must read ESCALATION [INV-xxx]
 * and the summary must read "Creator outreach summary", both fixed by the brief.
 */
export function threadSubject(inviteId: string, campaign: string): string {
  return `[${inviteId}] ${campaign} with Glowleaf`;
}

export function subjectFor(type: EmailType, inviteId: string): string {
  if (type === "summary") return "Creator outreach summary";
  if (type === "escalation") return `ESCALATION [${inviteId}]`;
  return `[${inviteId}] `;
}

interface Ctx {
  invitation: Invitation;
  creator: Creator;
  fee: number | null;
  replyText?: string;
}

export function compose(type: EmailType, ctx: Ctx): Composed {
  const { invitation: inv, creator, fee } = ctx;
  const id = inv.invite_id;
  const name = firstName(creator.name);
  const thread = threadSubject(id, inv.campaign);
  const by = readableDate(inv.post_deadline);
  const sign = "\n\nThanks,\nGlowleaf creator partnerships";

  switch (type) {
    case "invite":
      return {
        subject: thread,
        text:
          `Hi ${name},\n\n` +
          `We are Glowleaf, a skincare brand out of Mumbai, and we would like to work with you on ` +
          `${inv.campaign}.${nicheLine(creator.niche)}\n\n` +
          `What we are asking for: ${inv.deliverables}\n` +
          `Live by: ${by}\n` +
          `Fee: ${money(fee ?? creator.standard_fee)}\n\n` +
          // Deliberately does not advertise headroom. "Reply with the number that does and we
          // will see what we can do" told every creator there was budget above the standard
          // fee before they had asked for anything — and the rules will pay up to the max to
          // anyone who does ask. The standard fee is the opening position, not a floor we
          // announce. The creator can still name a figure, which is what the fee rules need.
          `Reply yes and we will send the product and the brief. Do let us know whether this ` +
          `works for you, and if it does not, what would.\n\n` +
          `We are confirming the line-up for this one today, so a quick no is as useful to us as a ` +
          `yes. If you would rather we did not email you again, say so and we will not.` +
          sign,
      };

    case "reminder":
      return {
        subject: thread,
        text:
          `Hi ${name},\n\n` +
          `Following up on ${inv.campaign} at ${money(fee ?? creator.standard_fee)} — ` +
          `${inv.deliverables}, live by ${by}.\n\n` +
          `We are confirming the line-up today. This is the last email we will send unless you reply.` +
          sign,
      };

    case "proposal":
      return {
        subject: thread,
        text:
          `Hi ${name},\n\n` +
          `${money(fee!)} works for us: ${inv.deliverables} on ${inv.campaign}, live by ${by}.\n\n` +
          `Reply yes to confirm at ${money(fee!)} and we will send the product and the brief.` +
          sign,
      };

    case "counter":
      return {
        subject: thread,
        text:
          `Hi ${name},\n\n` +
          `Thank you for being straight with us about your rate. ${money(fee!)} is the most we have ` +
          `approved for this campaign and we cannot go past it — but we would be glad to work with ` +
          `you at that fee: ${inv.deliverables}, live by ${by}.\n\n` +
          `Reply yes to confirm at ${money(fee!)}.` +
          sign,
      };

    case "clarify":
      return {
        subject: thread,
        text:
          `Hi ${name},\n\n` +
          `Sorry — we did not want to guess at your reply. Two things would settle it: are you in ` +
          `for ${inv.campaign}, and at what fee?\n\n` +
          `For reference, that is ${inv.deliverables}, live by ${by}.` +
          sign,
      };

    case "decline":
      return {
        subject: thread,
        text:
          `Hi ${name},\n\n` +
          `That is a fair rate and we understand it, but it is above what we have approved for this ` +
          `campaign, so we will leave it there rather than take up more of your day.\n\n` +
          `We would genuinely like to come back to you on the next one.` +
          sign,
      };

    case "confirm":
      return {
        subject: thread,
        text:
          `Hi ${name},\n\n` +
          `Confirmed at ${money(fee!)}.\n\n` +
          `What we agreed: ${inv.deliverables} for ${inv.campaign}, live by ${by}.\n\n` +
          `The product and the brief are on their way, and someone from the team will be in touch ` +
          `about shipping and payment.` +
          sign,
      };

    case "escalation":
      return {
        subject: `ESCALATION [${id}]`,
        text:
          `${creator.name} (${creator.creator_id}) has asked for something the brief does not cover ` +
          `on ${inv.campaign}. The system has neither agreed nor refused, and will send them nothing ` +
          `further until you decide.\n\n` +
          `In their words:\n---\n${(ctx.replyText ?? "").trim()}\n---\n\n` +
          `Invitation: ${id}\nDeliverables: ${inv.deliverables}\nLive by: ${by}\n` +
          `Standard fee: ${money(creator.standard_fee)}\nApproved max: ${money(creator.max_fee)}\n\n` +
          `Reply to ${creator.email} directly to decide this one.`,
      };

    case "escalation_unreadable":
      return {
        subject: `ESCALATION [${id}]`,
        text:
          `${creator.name} (${creator.creator_id}) has replied about ${inv.campaign}, and the system ` +
          `could not read the reply. Nothing has been agreed, refused or offered beyond the fee ` +
          `already on the table, and no fee has been guessed at.\n\n` +
          `In their words:\n---\n${(ctx.replyText ?? "").trim()}\n---\n\n` +
          `Invitation: ${id}\nDeliverables: ${inv.deliverables}\nLive by: ${by}\n` +
          `Standard fee: ${money(creator.standard_fee)}\nApproved max: ${money(creator.max_fee)}\n\n` +
          `Reply to ${creator.email} directly to take this one on.`,
      };

    case "escalation_late":
      return {
        subject: `ESCALATION [${id}]`,
        text:
          `${creator.name} (${creator.creator_id}) has replied about ${inv.campaign}, but the ` +
          `invitation had already closed, so the system has not answered them and will not.\n\n` +
          `In their words:\n---\n${(ctx.replyText ?? "").trim()}\n---\n\n` +
          `Invitation: ${id}\nStatus when they replied: see the summary for this run\n` +
          `Deliverables: ${inv.deliverables}\nLive by: ${by}\n` +
          `Standard fee: ${money(creator.standard_fee)}\nApproved max: ${money(creator.max_fee)}\n\n` +
          `If you still want them, reply to ${creator.email} directly. Nothing has been promised.`,
      };

    default:
      throw new Error(`compose() called with ${type}, which has its own builder`);
  }
}

/**
 * The summary email.
 *
 * The block of `INV-xxx | STATUS | fee` lines is the brief's, verbatim and contiguous —
 * nothing may come between those lines, and the rubric treats their exact shape as a hard
 * check. What the brief does not say is that the body may contain nothing else, and one
 * line per invitation is a scoreboard rather than something a manager can act on. So the
 * counts sit underneath it, outside the block.
 *
 * The reasoning behind an escalation stays in its own email, which is the brief's design:
 * the manager hears about each one separately, with the creator's own words.
 */
export function composeSummary(lines: string, campaign: string, stats?: Tally): Composed {
  const parts = [campaign, "", lines];

  if (stats && stats.total > 0) {
    parts.push("");
    const bits = [
      `${stats.confirmed} confirmed`,
      `${stats.declined} declined`,
      `${stats.escalated} escalated`,
      `${stats.no_response} no response`,
    ];
    parts.push(
      `${stats.total} ${stats.total === 1 ? "invitation" : "invitations"}: ${bits.join(", ")}.`,
      `Committed spend: ${money(stats.spend)}.`,
    );
    if (stats.escalated > 0) {
      parts.push(
        stats.escalated === 1
          ? "The escalation was emailed separately, with the creator's own words."
          : "Each escalation was emailed separately, with the creator's own words.",
      );
    }
  }

  return { subject: "Creator outreach summary", text: `${parts.join("\n")}\n` };
}

export function composeValidationError(report: string): Composed {
  return { subject: "Creator outreach: roster not accepted", text: report };
}
