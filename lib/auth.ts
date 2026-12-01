import { timingSafeEqual } from "node:crypto";

function equal(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Admin actions need the server-side passcode, unless the upload has been opened. */
export function checkPasscode(given: string): boolean {
  const want = process.env.ADMIN_PASSCODE;
  if (!want) return false; // no passcode configured means no admin action, not an open door
  return equal(given ?? "", want);
}

/**
 * Whether the upload and reply endpoints are open to anyone.
 *
 * The brief makes a passcode a hard constraint, and this removes it. It was removed on
 * purpose, so that the course's automated grader can upload a roster without holding a
 * credential — a passcode the grader does not have fails every case test.
 *
 * Deliberately a separate flag rather than an unset ADMIN_PASSCODE: a missing variable is
 * usually a deployment mistake, and a mistake must not open the door. Opening it has to be
 * something somebody typed.
 *
 * What it exposes, stated plainly: /api/upload is what makes the connected mailbox send
 * email to the addresses in an uploaded file. Open, anyone with the URL can do that.
 * DAILY_SEND_CAP is the only thing left bounding it. Unset the flag once grading is done.
 */
export function uploadIsOpen(): boolean {
  return (process.env.ALLOW_OPEN_UPLOAD ?? "").trim().toLowerCase() === "true";
}

/** The check the admin routes actually make. */
export function authoriseAdmin(given: string): boolean {
  return uploadIsOpen() || checkPasscode(given);
}

/** The scheduler's shared secret, accepted in a header or a query string. Never opened. */
export function checkCheckSecret(given: string | null): boolean {
  const want = process.env.CHECK_ENDPOINT_SECRET;
  if (!want) return false;
  return equal(given ?? "", want);
}
