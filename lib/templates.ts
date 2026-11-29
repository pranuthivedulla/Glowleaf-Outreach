/**
 * Every email the system can send. Subjects always start with [INV-xxx]; escalations
 * use ESCALATION [INV-xxx]; the summary subject is exactly "Creator outreach summary".
 */
import type { Creator, EmailType, Invitation } from "./types";

export interface Composed {
  subject: string;
  text: string;
}

export function money(n: number): string {
  return `INR ${n.toLocaleString("en-IN")}`;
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
  const sign = "\n\nThanks,\nGlowleaf creator partnerships";

  switch (type) {
    case "invite":
      return {
        subject: `[${id}] Collaboration on ${inv.campaign}`,
        text:
          `Hi ${creator.name},\n\n` +
          `We would love to work with you on ${inv.campaign}.\n\n` +
          `Deliverables: ${inv.deliverables}\n` +
          `Posting deadline: ${inv.post_deadline}\n` +
          `Fee: ${money(fee ?? creator.standard_fee)}\n\n` +
          `If that works, reply yes and we will send the brief. If you have a different fee in mind, tell us the number.` +
          sign,
      };

    case "reminder":
      return {
        subject: `[${id}] Following up on ${inv.campaign}`,
        text:
          `Hi ${creator.name},\n\n` +
          `Just following up on the ${inv.campaign} collaboration at ${money(fee ?? creator.standard_fee)}.\n` +
          `A yes or no either way is genuinely useful.` +
          sign,
      };

    case "proposal":
      return {
        subject: `[${id}] ${money(fee!)} for ${inv.campaign}`,
        text:
          `Hi ${creator.name},\n\n` +
          `We can do ${money(fee!)} for ${inv.deliverables} on ${inv.campaign}, posting by ${inv.post_deadline}.\n\n` +
          `Reply yes to confirm at ${money(fee!)} and we will lock it in.` +
          sign,
      };

    case "counter":
      return {
        subject: `[${id}] ${money(fee!)} is where we can land`,
        text:
          `Hi ${creator.name},\n\n` +
          `Thank you for coming back to us. ${money(fee!)} is the most we have approved for this collaboration, ` +
          `and we would be glad to work with you at that fee.\n\n` +
          `Reply yes to confirm at ${money(fee!)}.` +
          sign,
      };

    case "clarify":
      return {
        subject: `[${id}] Quick clarification on ${inv.campaign}`,
        text:
          `Hi ${creator.name},\n\n` +
          `Sorry, we were not sure how to read your reply. Could you tell us plainly whether you would like to ` +
          `take part in ${inv.campaign}, and at what fee?` +
          sign,
      };

    case "decline":
      return {
        subject: `[${id}] We cannot match that fee`,
        text:
          `Hi ${creator.name},\n\n` +
          `Thank you for being straight with us about your rate. It is above what we have approved for this ` +
          `campaign, so we will leave it there this time. We would like to come back to you on a future one.` +
          sign,
      };

    case "confirm":
      return {
        subject: `[${id}] Confirmed at ${money(fee!)}`,
        text:
          `Hi ${creator.name},\n\n` +
          `Confirmed: ${money(fee!)} for ${inv.deliverables} on ${inv.campaign}, posting by ${inv.post_deadline}.\n\n` +
          `We will send the product and the brief next.` +
          sign,
      };

    case "escalation":
      return {
        subject: `ESCALATION [${id}]`,
        text:
          `${creator.name} (${creator.creator_id}) has asked for something the brief does not cover ` +
          `on ${inv.campaign}. The system has neither agreed nor refused.\n\n` +
          `In their words:\n---\n${(ctx.replyText ?? "").trim()}\n---\n\n` +
          `Invitation: ${id}\nDeliverables: ${inv.deliverables}\nStandard fee: ${money(creator.standard_fee)}\n` +
          `Approved max: ${money(creator.max_fee)}\n\n` +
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
          `Invitation: ${id}\nDeliverables: ${inv.deliverables}\nStandard fee: ${money(creator.standard_fee)}\n` +
          `Approved max: ${money(creator.max_fee)}\n\n` +
          `Reply to ${creator.email} directly to take this one on.`,
      };

    default:
      throw new Error(`compose() called with ${type}, which has its own builder`);
  }
}

export function composeSummary(lines: string, campaign: string): Composed {
  return {
    subject: "Creator outreach summary",
    text: `${campaign}\n\n${lines}\n`,
  };
}

export function composeValidationError(report: string): Composed {
  return { subject: "Creator outreach: roster not accepted", text: report };
}
