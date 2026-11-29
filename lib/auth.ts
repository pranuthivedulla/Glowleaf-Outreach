import { timingSafeEqual } from "node:crypto";

function equal(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Admin actions (upload, run) need the server-side passcode. */
export function checkPasscode(given: string): boolean {
  const want = process.env.ADMIN_PASSCODE;
  if (!want) return false; // no passcode configured means no admin action, not an open door
  return equal(given ?? "", want);
}

/** The scheduler's shared secret, accepted in a header or a query string. */
export function checkCheckSecret(given: string | null): boolean {
  const want = process.env.CHECK_ENDPOINT_SECRET;
  if (!want) return false;
  return equal(given ?? "", want);
}
