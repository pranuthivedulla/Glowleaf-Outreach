import { invitationsForRun, sql, stateOf } from "@/lib/db";
import { buildSummary } from "@/lib/summary";
import { isTerminal, type Status } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const IST = "Asia/Kolkata";

function ist(t: string | null): string {
  if (!t) return "—";
  return new Date(t).toLocaleString("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "short" });
}

/** A status reads faster as a colour than as a word in a column of words. */
function StatusPill({ status }: { status: Status }) {
  const tone = isTerminal(status) ? status.toLowerCase() : "working";
  return <span className={`pill ${tone}`}>{status}</span>;
}

export default async function SummaryPage() {
  let runs: { run_id: string; campaign: string; created_at: string; summary_sent_at: string | null }[] = [];
  let failure: string | null = null;

  try {
    runs = (await sql()`
      SELECT run_id, campaign, created_at, summary_sent_at FROM runs ORDER BY created_at DESC LIMIT 20
    `) as typeof runs;
  } catch (e) {
    failure = String(e).slice(0, 300);
  }

  if (failure) {
    return (
      <>
        <h1>Runs</h1>
        <div className="notice bad">The database could not be read: {failure}</div>
      </>
    );
  }

  const blocks = await Promise.all(
    runs.map(async (r) => {
      const rows = await invitationsForRun(r.run_id);
      return {
        run: r,
        lines: buildSummary(rows.map((i) => ({ invite_id: i.invite_id, state: stateOf(i) }))),
        rows,
      };
    }),
  );

  return (
    <>
      <h1>Runs</h1>
      <p className="lede">
        Every upload, and what became of it. Times are India Standard Time; everything is stored in UTC.
      </p>

      {blocks.length === 0 && <div className="notice">No roster has been uploaded yet.</div>}

      {blocks.map(({ run, lines, rows }) => {
        const settled = rows.filter((r) => isTerminal(r.status as Status)).length;
        return (
          <section key={run.run_id}>
            <h2>
              {run.campaign} <span className="tag">{run.run_id}</span>
            </h2>
            <p className="meta">
              Uploaded {ist(run.created_at)} · {settled} of {rows.length} settled · Summary{" "}
              {run.summary_sent_at ? `emailed ${ist(run.summary_sent_at)}` : "not sent yet"}
            </p>

            <pre>{lines || "(no invitations)"}</pre>

            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Invitation</th>
                    <th>Creator</th>
                    <th>Status</th>
                    <th>Offered</th>
                    <th>Agreed</th>
                    <th>Invited</th>
                    <th>Reminded</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.invite_id}>
                      <td>{i.invite_id}</td>
                      <td>{i.creator_id}</td>
                      <td>
                        <StatusPill status={i.status as Status} />
                      </td>
                      <td>{i.fee_offered ?? "—"}</td>
                      <td>{i.fee_agreed ?? "—"}</td>
                      <td>{ist(i.invited_at)}</td>
                      <td>{ist(i.reminder_sent_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
