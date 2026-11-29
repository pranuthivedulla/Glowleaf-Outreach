import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { initSchema, warm } from "@/lib/db";
import { composeValidationError } from "@/lib/templates";
import { send } from "@/lib/email";
import { startRun, summaryFor } from "@/lib/engine";
import { ParseError, readWorkbook } from "@/lib/parse";
import { errorReport, validate } from "@/lib/validate";
import { checkPasscode } from "@/lib/auth";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, errors: ["Send the roster as a file upload."] }, { status: 400 });
  }

  const passcode = String(form.get("passcode") ?? "");
  if (!checkPasscode(passcode)) {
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

  let sends, summary;
  try {
    await warm(); // Neon free tier sleeps when idle
    await initSchema();
    ({ sends } = await startRun(runId, campaign, result.creators, result.invitations));
    summary = await summaryFor(runId);
  } catch (e) {
    // The roster was fine; the service behind it was not. Say which, and do not pretend
    // anything was sent.
    return NextResponse.json(
      { ok: false, errors: [`The roster is valid, but the run could not be recorded: ${String(e).slice(0, 300)}`] },
      { status: 503 },
    );
  }

  return NextResponse.json({
    ok: true,
    run_id: runId,
    campaign,
    invitations: result.invitations.length,
    creators: result.creators.length,
    sends,
    summary: summary.text, // D6: the summary shape, in the response body
    summary_complete: summary.complete,
  });
}
