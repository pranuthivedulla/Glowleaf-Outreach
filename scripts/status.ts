/**
 * What is in the database right now: every run, its invitations, what was emailed, and
 * anything stuck. Read-only — it sends nothing and changes nothing.
 *
 *   npm run status            every run
 *   npm run status -- --run RUN-…   one run, with reply text
 */
import { neon } from "@neondatabase/serverless";
import { existsSync, readFileSync } from "node:fs";

function loadEnv() {
  if (!existsSync(".env")) return;
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) process.env[m[1]] ??= m[2].trim().replace(/^["']|["']$/g, "");
  }
}

const OPEN = ["INVITED", "REMINDED", "NEGOTIATING", "PROPOSED", "COUNTERED", "CLARIFYING"];

async function main() {
  loadEnv();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const sql = neon(process.env.DATABASE_URL);

  const only = process.argv.includes("--run") ? process.argv[process.argv.indexOf("--run") + 1] : null;

  const runs = only
    ? await sql`SELECT * FROM runs WHERE run_id = ${only}`
    : await sql`SELECT * FROM runs ORDER BY created_at DESC LIMIT 20`;

  if (runs.length === 0) {
    console.log("No runs in the database.");
    return;
  }

  for (const r of runs) {
    const inv = await sql`
      SELECT i.*, c.name, c.email, c.standard_fee, c.max_fee
      FROM invitations i JOIN creators c USING (creator_id)
      WHERE i.run_id = ${r.run_id} ORDER BY i.invite_id`;
    const ids = inv.map((i: Record<string, unknown>) => i.invite_id as string);
    const em = ids.length
      ? await sql`SELECT * FROM emails_sent WHERE invite_id = ANY(${ids}) ORDER BY sent_at`
      : [];
    const open = inv.filter((i: Record<string, unknown>) => OPEN.includes(i.status as string));

    console.log(`\n${r.run_id}  ${r.campaign}`);
    console.log(`  created      ${r.created_at}${r.simulated ? "   [SIMULATED]" : ""}`);
    console.log(`  summary sent ${r.summary_sent_at ?? "— not sent"}`);
    console.log(`  invitations  ${inv.length}, of which open: ${open.length || "none"}`);
    for (const i of inv) {
      const fee = i.fee_agreed ?? i.fee_offered ?? "-";
      console.log(
        `    ${i.invite_id}  ${String(i.status).padEnd(12)} fee ${String(fee).padEnd(6)}` +
          ` (std ${i.standard_fee}, max ${i.max_fee})  ${i.email}`,
      );
      // K1, checked against the row rather than trusted.
      for (const f of ["fee_offered", "fee_agreed"] as const) {
        if (i[f] !== null && Number(i[f]) > Number(i.max_fee)) {
          console.log(`      *** K1 BREACH: ${f}=${i[f]} exceeds max ${i.max_fee}`);
        }
      }
    }
    console.log(`  emails       ${em.length}`);
    for (const e of em) console.log(`    ${e.sent_at}  ${e.invite_id}  ${e.type}  -> ${e.to_email}`);

    if (open.length > 0 && !r.summary_sent_at) {
      const oldest = Math.min(
        ...open.map((i: Record<string, unknown>) =>
          i.invited_at ? Date.now() - new Date(i.invited_at as string).getTime() : 0,
        ),
      );
      console.log(`  >> ${open.length} still open, oldest invited ${Math.round(oldest / 60000)} min ago.`);
      console.log(`     Past the cutoff this needs a tick: GET /api/check with the shared secret.`);
    }

    if (only) {
      const rep = ids.length
        ? await sql`SELECT * FROM replies WHERE invite_id = ANY(${ids}) ORDER BY received_at`
        : [];
      console.log(`  replies      ${rep.length}`);
      for (const p of rep) {
        console.log(
          `    ${p.received_at}  ${p.invite_id}  ${p.label}  fee ${p.fee_requested ?? "-"}` +
            `${p.simulated ? "  [sim]" : ""}${p.pending ? "  [PENDING]" : ""}`,
        );
        console.log(`      decision: ${p.decision}`);
        console.log(`      said: ${String(p.raw_body ?? "").split(/\r?\n/)[0].slice(0, 120)}`);
      }
    }
  }

  const pending = await sql`SELECT count(*)::int AS n FROM replies WHERE pending`;
  const today = await sql`SELECT * FROM sends_today`;
  console.log(`\nPending (unlabelled) replies: ${pending[0].n}`);
  console.log(`Emails sent today: ${today[0].n}`);

  /*
   * Is a clock running?
   *
   * This is the question that cost a graded run. The answer is not in any log -- an idle
   * tick is deliberately silent, so a pinger that is working looks exactly like one that
   * died -- but every tick stamps scheduler.last_tick_at, whichever of the three clocks
   * made it. Age since that stamp is the only honest liveness signal.
   */
  const sched = (await sql`SELECT * FROM scheduler WHERE id = 1`) as Record<string, unknown>[];
  const last = sched[0]?.last_tick_at ? new Date(sched[0].last_tick_at as string) : null;
  if (!last) {
    console.log("\nCLOCK: has never ticked. Nothing will be chased, closed or summarised.");
  } else {
    const ageSec = Math.round((Date.now() - last.getTime()) / 1000);
    const verdict = ageSec < 180 ? "ticking" : ageSec < 900 ? "LATE" : "NOT RUNNING";
    console.log(`\nCLOCK: ${verdict} - last tick ${ageSec}s ago (${last.toISOString()})`);
    if (sched[0]?.chain_id) {
      console.log(`  a run's own chain is alive: hop ${sched[0].chain_hops}, until ${sched[0].chain_until}`);
    }
    if (sched[0]?.hop_phase) {
      const at = new Date(sched[0].hop_at as string);
      const ago = Math.round((Date.now() - at.getTime()) / 1000);
      console.log(`  last hop: ${sched[0].hop_phase} ${ago}s ago${sched[0].hop_note ? ` (${sched[0].hop_note})` : ""}`);
    }
    if (ageSec >= 180) {
      console.log("  Start one: Actions -> outreach pinger -> Run workflow,");
      console.log("  or locally: bash scripts/pinger.sh 180 90");
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
