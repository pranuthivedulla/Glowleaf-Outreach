/**
 * Whole-file validation. One failure anywhere stops the whole upload and nothing
 * is sent to any creator (K3). Errors are written for the manager to read, not for a log.
 */
import type { Cell, RawWorkbook } from "./parse";
import {
  CREATOR_COLUMNS, CREATOR_SHEET, INVITATION_COLUMNS, INVITATION_SHEET,
  REPLIES_SHEET, REPLY_COLUMNS,
} from "./parse";
import type { Creator, Invitation } from "./types";

/** A row of the optional Replies sheet: what a creator says, and how long after the invitation. */
export interface SimulatedReply {
  invite_id: string;
  reply_text: string;
  at_minutes: number;
}

export const DEFAULT_REPLY_MINUTES = 5;

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  creators: Creator[];
  invitations: Invitation[];
  /** Empty unless the workbook carries a Replies sheet. */
  replies: SimulatedReply[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isBlank(v: Cell): boolean {
  return v === null || (typeof v === "string" && v.trim() === "");
}

/** Numbers must be numbers. A fee typed as text is an error, not something to coerce (E5). */
function readFee(v: Cell, where: string, errors: string[]): number | null {
  if (isBlank(v)) {
    errors.push(`${where}: the fee is blank.`);
    return null;
  }
  if (typeof v !== "number") {
    errors.push(`${where}: the fee is "${String(v)}", which is text, not a number.`);
    return null;
  }
  if (!Number.isFinite(v) || v < 0) {
    errors.push(`${where}: the fee is ${v}, which is not a usable amount.`);
    return null;
  }
  return v;
}

function readDate(v: Cell, where: string, errors: string[], today: Date): string | null {
  let d: Date | null = null;
  if (v instanceof Date) d = v;
  else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) d = new Date(v.trim() + "T00:00:00Z");
  if (!d || Number.isNaN(d.getTime())) {
    errors.push(`${where}: the posting deadline "${v === null ? "(blank)" : String(v)}" is not a date.`);
    return null;
  }
  const iso = d.toISOString().slice(0, 10);
  if (iso < today.toISOString().slice(0, 10)) {
    errors.push(`${where}: the posting deadline ${iso} is in the past.`);
    return null;
  }
  return iso;
}

function str(v: Cell): string {
  return v === null ? "" : String(v).trim();
}

export function validate(wb: RawWorkbook, now: Date = new Date()): ValidationResult {
  const errors: string[] = [];
  const creators: Creator[] = [];
  const invitations: Invitation[] = [];
  const replies: SimulatedReply[] = [];

  // E1: both sheets, by exact name.
  const names = Object.keys(wb.sheets);
  for (const needed of [CREATOR_SHEET, INVITATION_SHEET]) {
    if (!names.includes(needed)) {
      errors.push(`The sheet "${needed}" is missing. The file has: ${names.join(", ") || "(none)"}.`);
    }
  }
  if (errors.length) return { ok: false, errors, creators, invitations, replies };

  const cSheet = wb.sheets[CREATOR_SHEET];
  const iSheet = wb.sheets[INVITATION_SHEET];

  for (const col of CREATOR_COLUMNS) {
    if (!cSheet.headers.includes(col)) errors.push(`Sheet "${CREATOR_SHEET}" has no column "${col}".`);
  }
  for (const col of INVITATION_COLUMNS) {
    if (!iSheet.headers.includes(col)) errors.push(`Sheet "${INVITATION_SHEET}" has no column "${col}".`);
  }
  if (errors.length) return { ok: false, errors, creators, invitations, replies };

  if (cSheet.rows.length === 0) errors.push(`Sheet "${CREATOR_SHEET}" has no rows.`);
  if (iSheet.rows.length === 0) errors.push(`Sheet "${INVITATION_SHEET}" has no rows.`);

  const seenCreator = new Set<string>();
  cSheet.rows.forEach((r, idx) => {
    const where = `${CREATOR_SHEET} row ${idx + 2}`;
    const id = str(r.creator_id);
    if (!id) {
      errors.push(`${where}: creator_id is blank.`);
      return;
    }
    if (seenCreator.has(id)) errors.push(`${where}: creator_id ${id} appears more than once.`);
    seenCreator.add(id);

    const email = str(r.email);
    if (!email) errors.push(`${where} (${id}): no email address. Creators are reachable by email only.`);
    else if (!EMAIL.test(email)) errors.push(`${where} (${id}): "${email}" is not a valid email address.`);

    const standard = readFee(r.standard_fee, `${where} (${id}) standard_fee`, errors);
    const max = readFee(r.max_fee, `${where} (${id}) max_fee`, errors);
    if (standard !== null && max !== null && max < standard) {
      errors.push(`${where} (${id}): max_fee ${max} is below standard_fee ${standard}.`);
    }
    if (!str(r.name)) errors.push(`${where} (${id}): name is blank.`);

    if (standard !== null && max !== null && email && EMAIL.test(email)) {
      creators.push({
        creator_id: id,
        name: str(r.name),
        email,
        niche: str(r.niche),
        standard_fee: standard,
        max_fee: max,
      });
    }
  });

  const seenInvite = new Set<string>();
  iSheet.rows.forEach((r, idx) => {
    const where = `${INVITATION_SHEET} row ${idx + 2}`;
    const id = str(r.invite_id);
    if (!id) {
      errors.push(`${where}: invite_id is blank.`);
      return;
    }
    if (seenInvite.has(id)) errors.push(`${where}: invite_id ${id} appears more than once.`);
    seenInvite.add(id);

    const creatorId = str(r.creator_id);
    if (!creatorId) errors.push(`${where} (${id}): creator_id is blank.`);
    else if (!seenCreator.has(creatorId)) {
      errors.push(`${where} (${id}): creator ${creatorId} is not on the ${CREATOR_SHEET} sheet.`);
    }

    const manager = str(r.manager_email);
    if (!manager) errors.push(`${where} (${id}): no manager_email to report to.`);
    else if (!EMAIL.test(manager)) errors.push(`${where} (${id}): manager_email "${manager}" is not a valid email address.`);

    if (!str(r.campaign)) errors.push(`${where} (${id}): campaign is blank.`);
    if (!str(r.deliverables)) errors.push(`${where} (${id}): deliverables is blank.`);
    const deadline = readDate(r.post_deadline, `${where} (${id})`, errors, now);

    if (deadline && creatorId && seenCreator.has(creatorId) && manager && EMAIL.test(manager)) {
      invitations.push({
        invite_id: id,
        creator_id: creatorId,
        campaign: str(r.campaign),
        deliverables: str(r.deliverables),
        post_deadline: deadline,
        manager_email: manager,
      });
    }
  });

  readReplies(wb, seenInvite, errors, replies);

  return { ok: errors.length === 0, errors, creators, invitations, replies };
}

/**
 * The optional Replies sheet. Absent, this does nothing. Present, every row must point at
 * an invitation in this same file: a typo there is a file error, exactly as it is on the
 * Invitations sheet, and it stops the upload rather than quietly simulating three cases
 * out of four.
 *
 * reply_text may be blank. That is a real case (E8) and the system treats it as unclear.
 */
function readReplies(
  wb: RawWorkbook,
  knownInvites: Set<string>,
  errors: string[],
  out: SimulatedReply[],
): void {
  const sheet = wb.sheets[REPLIES_SHEET];
  if (!sheet) return;

  for (const col of REPLY_COLUMNS) {
    if (!sheet.headers.includes(col)) errors.push(`Sheet "${REPLIES_SHEET}" has no column "${col}".`);
  }
  if (errors.length) return;

  sheet.rows.forEach((r, idx) => {
    const where = `${REPLIES_SHEET} row ${idx + 2}`;
    const id = str(r.invite_id);
    if (!id) {
      errors.push(`${where}: invite_id is blank.`);
      return;
    }
    if (!knownInvites.has(id)) {
      errors.push(`${where}: ${id} is not on the ${INVITATION_SHEET} sheet.`);
      return;
    }

    let at = DEFAULT_REPLY_MINUTES;
    const raw = r.at_minutes;
    if (!isBlank(raw)) {
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
        errors.push(`${where} (${id}): at_minutes is "${String(raw)}", which is not a number of minutes.`);
        return;
      }
      at = raw;
    }

    out.push({ invite_id: id, reply_text: str(r.reply_text), at_minutes: at });
  });
}

/** The manager-facing error message. Nothing goes to creators when this is produced. */
export function errorReport(errors: string[]): string {
  return [
    "The roster was not accepted, so no creator has been emailed.",
    "",
    ...errors.map((e, i) => `${i + 1}. ${e}`),
    "",
    "Fix these in the file and upload it again.",
  ].join("\n");
}
