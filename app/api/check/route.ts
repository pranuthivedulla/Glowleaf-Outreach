import { NextRequest, NextResponse, after } from "next/server";
import { checkCheckSecret } from "@/lib/auth";
import { initSchema, warm } from "@/lib/db";
import { tick } from "@/lib/engine";
import { timers, timersAreCustom } from "@/lib/config";
import { chainReadiness, chainStatus, QUIET_ACK, runHop } from "@/lib/ticker";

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

  // A hop answers at once and does its work afterwards.
  //
  // Only a hop that presents the live chain id continues the chain, so an external pinger
  // never starts one by accident. It used to be ticked like any other request and handed on
  // in `after()`, which coupled two invocations end to end: the caller sat in `fetch`
  // waiting out the callee's whole tick, on top of its own tick and its own wait. Measured,
  // that is 11s + 43s + 11s against a 60s budget. It survived five hops in the live test and
  // then died on the one that sent a reminder, because sending made the tick heavier, the
  // caller was killed mid-fetch, and the callee went down with the dropped connection before
  // it could hand on -- the chain breaking exactly when there was finally work to do.
  //
  // Answering first uncouples them. The caller's fetch returns in milliseconds, and this
  // invocation keeps its full budget for its own tick and wait.
  const chain = req.nextUrl.searchParams.get("chain");
  if (chain) {
    after(async () => {
      try {
        await warm();
        await initSchema();
        await tick(new Date());
      } finally {
        // Hand on even if the tick threw: one failed tick must not end the clock.
        await runHop(chain, Date.now() - started);
      }
    });
    return NextResponse.json({ ok: true, chained: true });
  }

  // A pinger needs to know the tick was accepted, nothing more. The full body names creator
  // email addresses and what was sent to them, and a third-party cron service keeps response
  // bodies in its own logs where neither of us can see or delete them -- so when the caller is
  // one of those, it gets an acknowledgement and no data.
  //
  // It gets it before the tick, not after. cron-job.org gives up at 30s and ticks have been
  // measured at 9-19s, with one run already timed out; enough of those can get the job
  // switched off. The price is that a tick which fails afterwards still showed 200 to the
  // caller, so it is logged here and /summary is where to look.
  if (req.nextUrl.searchParams.get("quiet")) {
    after(async () => {
      try {
        await warm();
        await initSchema();
        await tick(new Date());
      } catch (e) {
        console.error("quiet tick failed", e);
      }
    });
    return NextResponse.json(QUIET_ACK);
  }

  try {
    await warm(); // Neon free tier sleeps when idle
    await initSchema();
    const { sends, summaries, polled, inbox, outage } = await tick(new Date());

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
