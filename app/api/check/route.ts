import { NextRequest, NextResponse, after } from "next/server";
import { checkCheckSecret } from "@/lib/auth";
import { initSchema, warm } from "@/lib/db";
import { tick } from "@/lib/engine";
import { timers, timersAreCustom } from "@/lib/config";
import { chainReadiness, chainStatus, runHop } from "@/lib/ticker";

export const runtime = "nodejs";
// Covers the tick, and then the hop: the continuation waits out CHAIN_HOP_SECONDS inside
// this same invocation before handing on, so the budget has to hold both.
export const maxDuration = 60;

/**
 * The scheduler tick. An external pinger calls this with the shared secret; an upload also
 * starts a chain that calls it repeatedly on its own.
 *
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
    const { sends, summaries, polled, inbox, outage } = await tick(new Date());

    // Keep the chain going, after the response has gone out. Only a hop that presents the
    // live chain id continues it, so an external pinger never starts one by accident.
    // The hop waits inside this same invocation, so it is told how much of the budget the
    // tick has already spent.
    const chain = req.nextUrl.searchParams.get("chain");
    if (chain) after(() => runHop(chain, Date.now() - started));

    return NextResponse.json({
      ok: true,
      at: new Date().toISOString(),
      ms: Date.now() - started,
      // Downtime credited to the open runs on this tick, and where the chain stands.
      outage,
      chain: await chainStatus(),
      // The live windows, so a deployment can be checked without uploading a roster: an
      // environment variable left behind in the host silently beats the shipped defaults.
      // Could a run tick itself with nothing else running? The answer a 2am upload
      // depends on, answerable without uploading anything.
      chain_ready: chainReadiness(),
      timers: timers(),
      timers_are_the_briefs: !timersAreCustom(),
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
