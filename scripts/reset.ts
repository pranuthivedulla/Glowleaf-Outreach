/**
 * Clears run data so a roster can be uploaded again. For demos and local testing.
 *
 *   npm run reset -- --run RUN-20261201053108-0920   one run and its invitations
 *   npm run reset -- --all                           every run, reply and email record
 *   npm run reset -- --all --creators                the above, and the creator roster too
 *   npm run reset -- --unstamp RUN-xxx               forget that the summary was sent
 *
 * It refuses to do anything without one of those flags, and prints what it deleted.
 * Creators are kept by default, because `opted_out` lives on that table and a creator who
 * asked not to be emailed again must stay opted out across campaigns (K2).
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadEnv() {
  const p = join(process.cwd(), ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : (process.argv[i + 1] ?? "");
}

async function main() {
  loadEnv();
  const { sql } = await import(pathToFileURL(join(process.cwd(), "lib", "db.ts")).href);

  const all = process.argv.includes("--all");
  const runId = arg("--run");
  const unstamp = arg("--unstamp");
  const alsoCreators = process.argv.includes("--creators");

  if (!all && !runId && !unstamp) {
    console.log("Nothing to do. Pass --run <RUN-ID>, --all, or --unstamp <RUN-ID>.");
    process.exit(1);
  }

  if (unstamp) {
    const r = await sql()`UPDATE runs SET summary_sent_at = NULL WHERE run_id = ${unstamp} RETURNING run_id`;
    await sql()`DELETE FROM emails_sent WHERE invite_id = ${unstamp} AND type = 'summary'`;
    console.log(r.length ? `${unstamp}: summary un-stamped, it will be sent on the next tick` : `${unstamp}: no such run`);
    return;
  }

  if (runId) {
    const invites = (await sql()`SELECT invite_id FROM invitations WHERE run_id = ${runId}`) as { invite_id: string }[];
    const ids = invites.map((i) => i.invite_id);
    if (ids.length > 0) {
      await sql()`DELETE FROM replies WHERE invite_id = ANY(${ids})`;
      await sql()`DELETE FROM emails_sent WHERE invite_id = ANY(${ids})`;
    }
    await sql()`DELETE FROM emails_sent WHERE invite_id = ${runId}`; // the summary row
    await sql()`DELETE FROM invitations WHERE run_id = ${runId}`;
    const gone = await sql()`DELETE FROM runs WHERE run_id = ${runId} RETURNING run_id`;
    console.log(gone.length ? `Deleted ${runId} and its ${ids.length} invitations.` : `No run called ${runId}.`);
    return;
  }

  await sql()`DELETE FROM replies`;
  await sql()`DELETE FROM emails_sent`;
  await sql()`DELETE FROM invitations`;
  await sql()`DELETE FROM runs`;
  console.log("Deleted every run, invitation, reply and email record.");

  if (alsoCreators) {
    await sql()`DELETE FROM creators`;
    console.log("Deleted the creator roster too, including every opted_out flag.");
  } else {
    const opted = (await sql()`SELECT count(*)::int AS n FROM creators WHERE opted_out`) as { n: number }[];
    console.log(`Creators kept, including ${opted[0]?.n ?? 0} who opted out. Pass --creators to drop them as well.`);
  }
}

main().catch((e) => {
  console.error("FAILED:", e.message ?? e);
  process.exit(1);
});
