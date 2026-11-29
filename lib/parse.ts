/**
 * Excel reading. exceljs, chosen for cell types: E5 (fee as text) and E6 (deadline not a date)
 * can only be judged if a number is distinguishable from a string that looks like one.
 *
 * This module reads. It judges nothing; validate.ts does that.
 */
import ExcelJS from "exceljs";

export type Cell = string | number | Date | null;
export type RawRow = Record<string, Cell>;

export interface RawWorkbook {
  sheets: Record<string, { headers: string[]; rows: RawRow[] }>;
}

export const CREATOR_SHEET = "Creators";
export const INVITATION_SHEET = "Invitations";

export const CREATOR_COLUMNS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
export const INVITATION_COLUMNS = [
  "invite_id",
  "creator_id",
  "campaign",
  "deliverables",
  "post_deadline",
  "manager_email",
];

function normaliseHeader(v: unknown): string {
  return String(v ?? "").trim().toLowerCase().replace(/\s+/g, "_");
}

function cellValue(v: unknown): Cell {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return v;
  if (typeof v === "number" || typeof v === "string") return typeof v === "string" ? v.trim() : v;
  // exceljs rich text, formula results, hyperlinks
  const o = v as Record<string, unknown>;
  if (typeof o.text === "string") return o.text.trim();
  if (o.result !== undefined) return cellValue(o.result);
  if (Array.isArray(o.richText)) return o.richText.map((r: { text: string }) => r.text).join("").trim();
  return String(v).trim();
}

export class ParseError extends Error {}

/** Reads an .xlsx buffer into plain rows. Throws ParseError on anything that is not a workbook (E12). */
export async function readWorkbook(buf: ArrayBuffer | Buffer): Promise<RawWorkbook> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as ArrayBuffer);
  } catch {
    throw new ParseError(
      "That file could not be opened as an Excel workbook. Upload the .xlsx roster template.",
    );
  }
  if (wb.worksheets.length === 0) throw new ParseError("The workbook is empty: it has no sheets.");

  const sheets: RawWorkbook["sheets"] = {};
  for (const ws of wb.worksheets) {
    const headerRow = ws.getRow(1);
    const headers: string[] = [];
    headerRow.eachCell({ includeEmpty: true }, (cell, col) => {
      headers[col - 1] = normaliseHeader(cell.value);
    });

    const rows: RawRow[] = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const obj: RawRow = {};
      let any = false;
      headers.forEach((h, i) => {
        if (!h) return;
        const v = cellValue(row.getCell(i + 1).value);
        obj[h] = v;
        if (v !== null) any = true;
      });
      if (any) rows.push(obj); // skip wholly blank rows
    });

    sheets[ws.name.trim()] = { headers: headers.filter(Boolean), rows };
  }
  return { sheets };
}

/**
 * An optional third sheet. When it is present the upload is a simulation: each row is
 * replayed through the same decision code a real reply goes through, on a fast-forwarded
 * clock. When it is absent nothing changes, so the two-sheet template still behaves
 * exactly as before.
 */
export const REPLIES_SHEET = "Replies";
export const REPLY_COLUMNS = ["invite_id", "reply_text"]; // at_minutes is optional
