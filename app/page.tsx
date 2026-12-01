"use client";

import { useState } from "react";

interface SendLog {
  invite_id: string;
  type: string;
  to: string;
  result: string;
}

interface UploadResponse {
  ok: boolean;
  errors?: string[];
  report?: string;
  run_id?: string;
  campaign?: string;
  invitations?: number;
  creators?: number;
  sends?: SendLog[];
  summary?: string;
  summary_complete?: boolean;
  timers?: { reminderAfterMinutes: number; noResponseAfterMinutes: number };
  timers_are_custom?: boolean;
  simulated?: boolean;
  simulation_note?: string;
  timeline?: { at_minutes: number; invite_id: string; reply: string; outcome: string }[];
  late_replies?: string[];
  stalled?: string[];
}

export default function Home() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<UploadResponse | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setRes(null);
    const form = new FormData(e.currentTarget);
    try {
      const r = await fetch("/api/upload", { method: "POST", body: form });
      setRes((await r.json()) as UploadResponse);
    } catch (err) {
      setRes({ ok: false, errors: [`The upload did not reach the server: ${String(err)}`] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Upload a campaign roster.</h1>
      <p className="lede">
        Two sheets — <code>Creators</code> and <code>Invitations</code>. Every creator is invited at
        their standard fee. You hear back once, with every invitation confirmed or accounted for, and
        you are never asked to approve a fee that is already on file.
      </p>

      <form onSubmit={onSubmit}>
        <label htmlFor="file">Roster (.xlsx)</label>
        <input id="file" name="file" type="file" accept=".xlsx" required />

        <label htmlFor="passcode">Admin passcode</label>
        <input
          id="passcode"
          name="passcode"
          type="password"
          autoComplete="off"
          placeholder="leave blank if the upload is open"
        />

        <button type="submit" disabled={busy}>
          {busy ? "Validating and sending…" : "Validate and send invitations"}
        </button>
      </form>

      {res && !res.ok && (
        <section>
          <h2>Nothing was sent to any creator</h2>
          <div className="notice bad">
            <ul>
              {(res.errors ?? ["Unknown error."]).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {res && res.ok && (
        <>
          <section>
            <h2>
              {res.campaign} <span className="tag">{res.run_id}</span>
            </h2>
            <p className="meta">
              {res.invitations} invitations to {res.creators} creators on file. One reminder at{" "}
              {res.timers?.reminderAfterMinutes ?? 60} minutes; anything unanswered at{" "}
              {res.timers?.noResponseAfterMinutes ?? 120} minutes is closed as NO_RESPONSE. The
              summary is emailed once every invitation is settled.
            </p>

            {res.timers_are_custom && (
              <div className="notice warn">
                <strong>Shortened windows.</strong> This deployment is not running the brief&rsquo;s 60
                and 120 minutes. Remove <code>REMINDER_MINUTES</code> and{" "}
                <code>NO_RESPONSE_MINUTES</code> to restore them.
              </div>
            )}

            {res.simulated && (
              <div className="notice warn">
                <strong>Simulated run.</strong> {res.simulation_note}
              </div>
            )}
          </section>

          <section>
            <h2>{res.summary_complete ? "Summary" : "Summary so far"}</h2>
            <pre>{res.summary}</pre>
          </section>

          {res.stalled && res.stalled.length > 0 && (
            <div className="notice bad">
              Still open at the end of the simulation, so no summary email was sent:{" "}
              {res.stalled.join(", ")}. Every invitation should be closed by the two-hour cutoff, so
              this is a fault worth reporting rather than something the sheet did wrong.
            </div>
          )}

          {res.late_replies && res.late_replies.length > 0 && (
            <div className="notice warn">
              Replies timed at or after the two-hour cutoff, so the invitation was already closed
              when they arrived: {res.late_replies.join(", ")}.
            </div>
          )}

          {res.timeline && res.timeline.length > 0 && (
            <section>
              <h2>What the replies did</h2>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>At</th>
                      <th>Invitation</th>
                      <th>Reply</th>
                      <th>Decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.timeline.map((t, i) => (
                      <tr key={i}>
                        <td>{t.at_minutes}m</td>
                        <td>{t.invite_id}</td>
                        <td>{t.reply}</td>
                        <td>{t.outcome}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section>
            <h2>Emails</h2>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Invitation</th>
                    <th>Type</th>
                    <th>To</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {(res.sends ?? []).map((s, i) => (
                    <tr key={i}>
                      <td>{s.invite_id}</td>
                      <td>{s.type}</td>
                      <td>{s.to}</td>
                      <td>
                        <span className={`pill ${s.result.startsWith("sent") ? "confirmed" : "declined"}`}>
                          {s.result}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
