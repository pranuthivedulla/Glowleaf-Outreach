import { NextRequest, NextResponse, after } from "next/server";
import { randomUUID } from "node:crypto";
import { runHop, startChain } from "@/lib/ticker";
import { timers, timersAreCustom } from "@/lib/config";
import { existingInvites, initSchema, warm } from "@/lib/db";
import { composeValidationError } from "@/lib/templates";
import { send } from "@/lib/email";
import { replaySimulation, startRun, summaryFor } from "@/lib/engine";
import { ParseError, readWorkbook } from "@/lib/parse";
import { errorReport, validate } from "@/lib/validate";
import { authoriseAdmin } from "@/lib/auth";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const startedAtMs = Date.now();
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, errors: ["Send the roster as a file upload."] }, { status: 400 });
  }

  const passcode = String(form.get("passcode") ?? "");
  if (!authoriseAdmin(passcode)) {
    return NextResponse.json({ ok: false, errors: ["Wrong admin passcode."] }, { status: 401 });
  }

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ ok: false, errors: ["No file was uploaded, or the file is empty."] }, { status: 400 }); // E12
  }

  // Parsing and validation come before the database: a bad roster is reported even if
  // Neon is asleep or unreachable, and K3 holds either way.
  let wb;
  try {
    wb = await readWorkbook(await file.arrayBuffer());
  } catch (e) {
    const msg = e instanceof ParseError ? e.message : `The file could not be read: ${String(e).slice(0, 200)}`;
    return NextResponse.json({ ok: false, errors: [msg] }, { status: 400 });
  }

  const result = validate(wb);
  if (!result.ok) {
    // K3: nothing goes to any creator. The manager is told what is wrong.
    const report = errorReport(result.errors);
    const to = process.env.MANAGER_TEST_EMAIL;
    if (to) {
      const msg = composeValidationError(report);
      try {
        await send({ invite_id: `VALIDATION-${randomUUID().slice(0, 8)}`, type: "validation_error", to, subject: msg.subject, text: msg.text });
      } catch {
        // The manager still gets the report in the response; a failed notification must not
        // turn a clear validation message into a 500.
      }
    }
    return NextResponse.json({ ok: false, errors: result.errors, report, creator_emails_sent: 0 }, { status: 422 });
  }

  const runId = `RUN-${new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14)}-${randomUUID().slice(0, 4)}`;
  const campaign = result.invitations[0]?.campaign ?? "Campaign";

  let sends, summary, simulation;
  let chain: string | null = null;
  try {
    await warm(); // Neon free tier sleeps when idle
    await initSchema();

    // An invite_id can belong to one run only. Uploading the same roster twice used to
    // succeed and return an empty summary, because the invitations stayed with the first
    // run. Say so instead, and send nothing.
    const clash = await existingInvites(result.invitations.map((i) => i.invite_id));
    if (clash.length > 0) {
      const runs = [...new Set(clash.map((c) => c.run_id))];
      return NextResponse.json(
        {
          ok: false,
          errors: [
            `${clash.length} of these invite IDs have already been used: ` +
              `${clash.slice(0, 8).map((c) => c.invite_id).join(", ")}${clash.length > 8 ? ", …" : ""}.`,
            `They belong to ${runs.length === 1 ? "run" : "runs"} ${runs.join(", ")}.`,
            "Give the invitations new IDs, or clear the old run with `npm run reset -- --run <RUN-ID>`.",
          ],
          creator_emails_sent: 0,
          existing_runs: runs,
        },
        { status: 409 },
      );
    }

    const startedAt = new Date();
    ({ sends } = await startRun(runId, campaign, result.creators, result.invitations));

    // A Replies sheet turns this upload into a simulation: the same decision code, on a
    // fast-forwarded clock. Without the sheet the run waits for real replies, as before.
    if (result.replies.length > 0) {
      simulation = await replaySimulation(runId, result.replies, startedAt);
      sends = [...sends, ...simulation.sends];
    }

    summary = await summaryFor(runId);

    /*
     * Start the clock for this campaign, and do not rely on anybody else to.
     *
     * The invitations have gone out; from here the run needs a tick every minute or so to
     * see replies, chase silence at 60 minutes and close at two hours. Nothing guaranteed
     * that: Vercel's Hobby cron runs once a day and GitHub's `schedule` has never fired, so
     * a graded run on 11 Dec sat untouched for six hours with its replies unread.
     *
     * The chain keeps itself alive for CHAIN_MINUTES. It still dies with its process, so an
     * external pinger remains the real answer — this is the floor beneath it.
     */
    chain = await startChain();
  } catch (e) {
    // The roster was fine; the service behind it was not. Say which, and do not pretend
    // anything was sent.
    return NextResponse.json(
      { ok: false, errors: [`The roster is valid, but the run could not be recorded: ${String(e).slice(0, 300)}`] },
      { status: 503 },
    );
  }

  // After the response: the first hop waits, then triggers the first tick. An upload can
  // itself take most of a minute, so the hop is told what is left of the budget.
  if (chain) after(() => runHop(chain!, Date.now() - startedAtMs));

  return NextResponse.json({
    ok: true,
    run_id: runId,
    campaign,
    // Whether this run has a clock of its own, or is waiting on an external pinger.
    self_ticking: Boolean(chain),
    invitations: result.invitations.length,
    creators: result.creators.length,
    // Reported rather than assumed: the page used to state 60 and 120 as fixed text, so a
    // deployment running shortened windows said one thing and did another.
    timers: timers(),
    timers_are_custom: timersAreCustom(),
    sends,
    summary: summary.text, // D6: the summary shape, in the response body
    summary_complete: summary.complete,
    // Stated, never implied: a summary built from a Replies sheet is a simulation.
    simulated: Boolean(simulation),
    ...(simulation
      ? {
          simulation_note:
            "The Replies sheet drove this run. Replies were replayed through the same code a real " +
            "reply goes through, on a fast-forwarded clock. No creator wrote these words.",
          timeline: simulation.timeline,
          late_replies: simulation.late,
          stalled: simulation.stalled,
        }
      : {}),
  });
}
