/**
 * Read-only dry run of the grader's waiting replies: the real labeller, the real rules,
 * no database writes and no email. Prints what a tick would decide, then what the cutoff
 * would do to each invitation afterwards.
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

async function main() {
  loadEnv();
  const sql = neon(process.env.DATABASE_URL!);
  const { labelReply } = await import("../lib/label");
  const { applyReply, applyTimers, DEFAULT_TIMERS } = await import("../lib/rules");
  const { stripQuoted } = await import("../lib/replytext");
  const { listIncoming } = await import("../lib/gmail");

  const rows = await sql`
    SELECT i.invite_id, i.status, i.fee_offered, i.fee_agreed, i.countered, i.clarify_count,
           i.opted_out, i.reminder_sent_at, i.invited_at,
           c.creator_id, c.name, c.email, c.standard_fee, c.max_fee, c.opted_out AS creator_opted_out
    FROM invitations i JOIN creators c USING (creator_id)
    WHERE i.run_id IN ('RUN-20261210204506-e373', 'RUN-20261210203237-64d0')
    ORDER BY i.invite_id`;

  const msgs = await listIncoming("subject:INV- -from:me newer_than:2d", 40);
  const replyFor = new Map<string, string>();
  for (const m of msgs) {
    const id = /\[(INV-[A-Z0-9-]+)\]/i.exec(m.subject ?? "")?.[1]?.toUpperCase();
    if (id && !replyFor.has(id)) replyFor.set(id, stripQuoted(String(m.body ?? "")));
  }

  const now = new Date();
  let breaches = 0;

  for (const r of rows as Record<string, unknown>[]) {
    const id = r.invite_id as string;
    const creator = {
      creator_id: r.creator_id as string,
      name: r.name as string,
      email: r.email as string,
      niche: String(r.niche ?? ""),
      standard_fee: Number(r.standard_fee),
      max_fee: Number(r.max_fee),
    };
    const state = {
      status: r.status as never,
      fee_offered: r.fee_offered === null ? null : Number(r.fee_offered),
      fee_agreed: r.fee_agreed === null ? null : Number(r.fee_agreed),
      countered: Boolean(r.countered),
      clarify_count: Number(r.clarify_count),
      opted_out: Boolean(r.opted_out),
      reminder_sent_at: (r.reminder_sent_at as string) ?? null,
      invited_at: (r.invited_at as string) ?? null,
    };

    const ageMin = Math.round((now.getTime() - new Date(state.invited_at!).getTime()) / 60000);
    console.log(`\n=========== ${id}   offered ${state.fee_offered}, max ${creator.max_fee}, ${ageMin}m old`);

    const body = replyFor.get(id);
    if (!body) {
      console.log(`  no reply waiting`);
    } else {
      console.log(`  said: ${body.replace(/\s+/g, " ").trim().slice(0, 200)}`);
      const lab = await labelReply(body);
      console.log(`  label: ${lab.label}  amount: ${lab.amount ?? "-"}${lab.fallback ? "  [FALLBACK]" : ""}`);
      let out;
      try {
        out = applyReply(state, creator, lab.label, lab.amount);
      } catch (e) {
        console.log(`  *** rules threw: ${String(e).slice(0, 200)}`);
        continue;
      }
      console.log(`  -> status ${out.state.status}, offered ${out.state.fee_offered}, agreed ${out.state.fee_agreed}`);
      console.log(`  -> sends ${JSON.stringify(out.send)}, quoted fee ${out.quoted_fee ?? "-"}`);
      console.log(`  -> reason: ${out.reason}`);
      for (const f of [out.state.fee_offered, out.state.fee_agreed, out.quoted_fee]) {
        if (f !== null && Number(f) > creator.max_fee) {
          console.log(`  *** K1 BREACH: ${f} exceeds max ${creator.max_fee}`);
          breaches++;
        }
      }
      // What the cutoff in the same tick would then do.
      const after = applyTimers(out.state, creator, now, DEFAULT_TIMERS);
      if (after.state.status !== out.state.status) {
        console.log(`  !! the cutoff in the SAME tick would then set ${after.state.status} (${after.reason})`);
      }
    }
  }

  console.log(`\nK1 breaches: ${breaches}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
