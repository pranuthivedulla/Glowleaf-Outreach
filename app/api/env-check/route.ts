import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Which configuration the running app can actually see.
 *
 * Diagnostic only, added because a deployment kept reporting DATABASE_URL as unset while
 * the dashboard showed it present. Guessing at that from outside wastes more time than
 * measuring it.
 *
 * It reports names and nothing else: no values, no lengths, no prefixes. The names are
 * already listed in the README, so this leaks nothing — but it is still a diagnostic, and
 * it comes out once the deployment is understood.
 */
const EXPECTED = [
  "EMAIL_PROVIDER",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GMAIL_REFRESH_TOKEN",
  "MANAGER_TEST_EMAIL",
  "GEMINI_API_KEY",
  "DATABASE_URL",
  "CHECK_ENDPOINT_SECRET",
  "ADMIN_PASSCODE",
  "DAILY_SEND_CAP",
];

export async function GET() {
  const present: string[] = [];
  const missing: string[] = [];

  for (const name of EXPECTED) {
    const v = process.env[name];
    if (typeof v === "string" && v.trim().length > 0) present.push(name);
    else missing.push(name);
  }

  return NextResponse.json({
    ok: missing.length === 0,
    present,
    missing,
    // Confirms whether this response came from the build we think it did.
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "unknown",
    deployed_at: process.env.VERCEL_DEPLOYMENT_ID ? "vercel" : "local",
    node_env: process.env.NODE_ENV,
  });
}
