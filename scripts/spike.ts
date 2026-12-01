/**
 * The six spike tests from the build prompt, section 12, each runnable on its own.
 *
 *   npm run spike -- A      Resend send
 *   npm run spike -- C      Gemini label (five sample replies)
 *   npm run spike -- D      Neon: create the tables, write and read a row
 *   npm run spike -- F      Excel parse: the template, and a file with a missing sheet
 *
 * B (Resend inbound) and E (GitHub Actions) are tested against the deployed URL,
 * not from here; this script prints what to do for those.
 *
 * Reads .env from the repository root. Keys are never printed.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

function loadEnv() {
  const p = join(process.cwd(), ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv();

const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set in .env`);
  return v;
};

async function spikeA() {
  need("RESEND_API_KEY");
  const to = need("MANAGER_TEST_EMAIL");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${need("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: need("RESEND_FROM"),
      to: [to],
      subject: "[INV-TEST] Glowleaf outreach spike A",
      text: "Spike A: Resend can send. Reply to this message to exercise spike B.",
    }),
  });
  console.log("Spike A:", res.status, await res.text());
  console.log(res.ok ? `PASS: check ${to}` : "FAIL");
}

const SAMPLES = [
  "Yes! Count me in at 12000, send the brief.",
  "Bhai 18k se kam nahi ho payega, baaki sab theek hai.",
  "Interested, but we would need category exclusivity for 2 months and usage rights for ads.",
  "Please remove me from this list, don't email me again.",
  "ok",
];

async function spikeC() {
  need("GEMINI_API_KEY");
  const { labelReply } = await import("../lib/label.ts");
  let failures = 0;
  for (const s of SAMPLES) {
    const out = await labelReply(s);
    console.log(`${out.label.padEnd(11)} ${String(out.amount ?? "-").padEnd(7)} <- ${s.slice(0, 60)}`);
    // A label the model could not produce is a different thing from an unclear reply, and
    // the reason matters when a spike fails: print it rather than leaving five UNCLEARs.
    if (out.fallback) {
      failures++;
      console.log(`            FAILED: ${(out.raw ?? "").slice(0, 300)}`);
    }
  }
  console.log(failures === 0 ? "PASS: every reply was labelled" : `FAIL: ${failures} of ${SAMPLES.length} could not be labelled`);
}

async function spikeD() {
  need("DATABASE_URL");
  const { initSchema, sql, warm } = await import("../lib/db.ts");
  await warm();
  await initSchema();
  await sql()`INSERT INTO creators (creator_id, name, email, niche, standard_fee, max_fee)
    VALUES ('CR-SPIKE', 'Spike', 'spike@example.com', 'test', 1000, 2000)
    ON CONFLICT (creator_id) DO UPDATE SET name = 'Spike'`;
  const rows = await sql()`SELECT creator_id, standard_fee, max_fee FROM creators WHERE creator_id = 'CR-SPIKE'`;
  console.log("Spike D:", rows);
  await sql()`DELETE FROM creators WHERE creator_id = 'CR-SPIKE'`;
  console.log("PASS: tables created, row written and read back");
}

async function spikeF() {
  const { readWorkbook } = await import("../lib/parse.ts");
  const { validate } = await import("../lib/validate.ts");
  for (const f of ["roster-template.xlsx", "bad-missing-sheet.xlsx"]) {
    const wb = await readWorkbook(readFileSync(join(process.cwd(), "fixtures", f)));
    const r = validate(wb);
    console.log(`${f}: ok=${r.ok} creators=${r.creators.length} invitations=${r.invitations.length}`);
    r.errors.forEach((e) => console.log("   -", e));
  }
}

const which = (process.argv[2] ?? "").toUpperCase();
const runners: Record<string, () => Promise<void>> = { A: spikeA, C: spikeC, D: spikeD, F: spikeF };

if (which === "B" || which === "E") {
  console.log(
    which === "B"
      ? "Spike B runs against the deployed app: reply to the spike A email from your own inbox, then check Vercel's logs for POST /api/inbound and the 200."
      : "Spike E runs on GitHub: set the APP_URL and CHECK_ENDPOINT_SECRET secrets, then run the 'outreach check' workflow by hand and read its log.",
  );
} else if (runners[which]) {
  runners[which]().catch((e) => {
    console.error("FAIL:", e.message ?? e);
    process.exit(1);
  });
} else {
  console.log("Usage: npm run spike -- A|B|C|D|E|F");
  process.exit(1);
}
