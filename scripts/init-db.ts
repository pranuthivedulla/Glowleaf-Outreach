/** Creates the tables. Safe to run again: every statement is IF NOT EXISTS. */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

function loadEnv() {
  const envPath = join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// No top-level await: the package is CommonJS, and tsx will not transform it.
async function main() {
  loadEnv();
  const { initSchema, sql, warm } = await import("../lib/db.ts");

  await warm();
  await initSchema();

  const tables = (await sql()`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' ORDER BY table_name
  `) as { table_name: string }[];

  console.log("Schema is in place. Tables and views:");
  for (const t of tables) console.log("  -", t.table_name);
}

main().catch((e) => {
  console.error("FAILED:", e.message ?? e);
  process.exit(1);
});
