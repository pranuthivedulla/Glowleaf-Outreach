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
