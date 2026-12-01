// Shared types. Statuses are the brief's vocabulary; nothing else may appear in a summary line.

export type Status =
  | "INVITED"
  | "REMINDED"
  | "AWAITING_CONFIRMATION" // we proposed a specific fee, waiting for their yes (D2)
  | "COUNTERED" // we came back once at the max
  | "CLARIFYING" // we asked once for clarification
  | "CONFIRMED"
  | "DECLINED"
  | "NO_RESPONSE"
  | "ESCALATED";

export const TERMINAL: Status[] = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];

export function isTerminal(s: Status): boolean {
  return TERMINAL.includes(s);
}

/** Labels Gemini may return. Gemini returns a label and an optional amount, nothing else. */
export type Label =
  | "YES"
  | "NO"
  | "ASK_AMOUNT"
  | "UNCLEAR"
  | "CONDITIONS" // anything the brief does not cover: exclusivity, ad reuse, or a change to the work
  | "OPT_OUT";

export const LABELS: Label[] = ["YES", "NO", "ASK_AMOUNT", "UNCLEAR", "CONDITIONS", "OPT_OUT"];

export type EmailType =
  | "invite"
  | "reminder"
  | "proposal" // we propose the specific fee the creator asked for (<= max)
  | "counter" // one counter at the max
  | "clarify"
  | "decline" // our polite no
  | "confirm"
  | "escalation"
  | "escalation_unreadable" // the reply exists but could not be labelled; a human reads it
  | "escalation_late" // a reply that arrived after the invitation had already closed
  | "summary"
  | "validation_error";

export interface Creator {
  creator_id: string;
  name: string;
  email: string;
  niche: string;
  standard_fee: number;
  max_fee: number;
}

export interface Invitation {
  invite_id: string;
  creator_id: string;
  campaign: string;
  deliverables: string;
  post_deadline: string; // ISO date (yyyy-mm-dd)
  manager_email: string;
}

/** Mutable per-invitation state held in the database. */
export interface InviteState {
  status: Status;
  fee_offered: number | null;
  fee_agreed: number | null;
  countered: boolean;
  clarify_count: number;
  opted_out: boolean;
  reminder_sent_at: string | null;
  invited_at: string | null;
}

export function newState(): InviteState {
  return {
    status: "INVITED",
    fee_offered: null,
    fee_agreed: null,
    countered: false,
    clarify_count: 0,
    opted_out: false,
    reminder_sent_at: null,
    invited_at: null,
  };
}
