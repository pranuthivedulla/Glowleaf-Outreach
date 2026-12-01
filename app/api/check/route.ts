import { NextRequest, NextResponse } from "next/server";
import { checkCheckSecret } from "@/lib/auth";
import { initSchema, warm } from "@/lib/db";
import { tick } from "@/lib/engine";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The scheduler tick. GitHub Actions calls this every 5 minutes with the shared secret.
 * It is safe to run twice at once: every send is claimed in the database before it is made (E11).
 */
async function run(req: NextRequest) {
  const secret = req.headers.get("x-check-secret") ?? req.nextUrl.searchParams.get("secret");
  if (!checkCheckSecret(secret)) {
    return NextResponse.json({ ok: false, error: "bad or missing check secret" }, { status: 401 });
  }

  const started = Date.now();
  try {
    await warm(); // Neon free tier sleeps when idle
    await initSchema();
    const { sends, summaries, polled, inbox } = await tick(new Date());
    return NextResponse.json({
      ok: true,
      at: new Date().toISOString(),
      ms: Date.now() - started,
      // What the inbox read found, and what it could not place. tick() returned these and
      // the response threw them away, which made a reply that was collected but unmatched
      // indistinguishable from no reply at all.
      polled: polled ?? 0,
      inbox: inbox ?? [],
      sends,
      summaries_sent: summaries,
    });
  } catch (e) {
    // The scheduler calls this every five minutes. A failed tick reports itself and the
    // next one picks the work up; nothing is half-sent, because every send is claimed first.
    return NextResponse.json({ ok: false, error: String(e).slice(0, 300), ms: Date.now() - started }, { status: 503 });
  }
}

export const GET = run;
export const POST = run;
