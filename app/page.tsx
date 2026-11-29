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
      <h1>Upload a campaign roster</h1>
      <p className="lede">
        Two sheets, <code>Creators</code> and <code>Invitations</code>. Every creator is invited at their
        standard fee. You hear back once, with every invitation confirmed or accounted for.
      </p>

      <form onSubmit={onSubmit}>
        <label htmlFor="file">Roster (.xlsx)</label>
        <input id="file" name="file" type="file" accept=".xlsx" required />

        <label htmlFor="passcode">Admin passcode</label>
        <input id="passcode" name="passcode" type="password" required autoComplete="off" />

        <button type="submit" disabled={busy}>
          {busy ? "Validating and sending…" : "Validate and send invitations"}
        </button>
      </form>

      {res && !res.ok && (
        <>
          <h2>Nothing was sent to any creator</h2>
          <div className="card errors">
            <ul>
              {(res.errors ?? ["Unknown error."]).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        </>
      )}

      {res && res.ok && (
        <>
          <h2>
            {res.campaign} <span className="tag">{res.run_id}</span>
          </h2>
          <p className="lede">
            {res.invitations} invitations to {res.creators} creators on file. Reminders go out at 60 minutes,
            and anything unanswered at two hours is marked NO_RESPONSE. The summary is emailed once everything
            is settled.
          </p>

          {res.simulated && (
            <div className="card errors">
              <strong>Simulated run.</strong> {res.simulation_note}
            </div>
          )}

          <h2>{res.summary_complete ? "Summary" : "Summary so far"}</h2>
          <pre>{res.summary}</pre>

          {res.stalled && res.stalled.length > 0 && (
            <div className="card errors">
              Still open at the end of the simulation, so no summary email was sent:{" "}
              {res.stalled.join(", ")}. Every invitation should be closed by the two-hour cutoff, so
              this is a fault worth reporting rather than something the sheet did wrong.
            </div>
          )}

          {res.late_replies && res.late_replies.length > 0 && (
            <div className="card errors">
              Replies timed at or after the two-hour cutoff, so the invitation was already closed when
              they arrived: {res.late_replies.join(", ")}.
            </div>
          )}

          {res.timeline && res.timeline.length > 0 && (
            <>
              <h2>What the replies did</h2>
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
            </>
          )}

          <h2>Emails</h2>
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
                  <td>{s.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
