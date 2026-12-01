/**
 * The summary, in the brief's exact shape:
 *   INV-001 | CONFIRMED | 12000
 *   INV-002 | DECLINED | -
 * One line per invitation, in invite_id order. The fee column is the agreed fee or "-".
 * The same text is emailed to the manager and returned in the response body (D6).
 */
import type { InviteState } from "./types";
import { isTerminal } from "./types";

export interface SummaryRow {
  invite_id: string;
  state: Pick<InviteState, "status" | "fee_agreed">;
}

export function summaryLine(row: SummaryRow): string {
  const fee = row.state.fee_agreed === null || row.state.fee_agreed === undefined ? "-" : String(row.state.fee_agreed);
  return `${row.invite_id} | ${row.state.status} | ${fee}`;
}

export function buildSummary(rows: SummaryRow[]): string {
  return [...rows]
    .sort((a, b) => a.invite_id.localeCompare(b.invite_id, "en", { numeric: true }))
    .map(summaryLine)
    .join("\n");
}

export function allTerminal(rows: SummaryRow[]): boolean {
  return rows.length > 0 && rows.every((r) => isTerminal(r.state.status));
}

export interface Tally {
  total: number;
  confirmed: number;
  declined: number;
  no_response: number;
  escalated: number;
  /** Total of the agreed fees. Only CONFIRMED invitations carry one. */
  spend: number;
}

export function tally(rows: SummaryRow[]): Tally {
  const t: Tally = { total: rows.length, confirmed: 0, declined: 0, no_response: 0, escalated: 0, spend: 0 };
  for (const r of rows) {
    if (r.state.status === "CONFIRMED") {
      t.confirmed++;
      t.spend += r.state.fee_agreed ?? 0;
    } else if (r.state.status === "DECLINED") t.declined++;
    else if (r.state.status === "NO_RESPONSE") t.no_response++;
    else if (r.state.status === "ESCALATED") t.escalated++;
  }
  return t;
}

/**
 * A date column out of Postgres arrives as a Date, and `String(date).slice(0, 10)` turns
 * it into "Tue Dec 22" — which readableDate cannot parse, so it was printed to creators
 * raw. Caught in a live invitation on 1 Dec 2026.
 */
export function isoDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? "").slice(0, 10);
}
