/**
 * Validation against the rubric's exception checks, run on the real .xlsx fixtures
 * written by `npm run template`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { readWorkbook, ParseError } from "../lib/parse.ts";
import { errorReport, validate } from "../lib/validate.ts";

const FIX = join(process.cwd(), "fixtures");

async function load(file: string) {
  return readWorkbook(readFileSync(join(FIX, file)));
}

function joined(errors: string[]): string {
  return errors.join(" | ");
}

test("a correct roster passes and yields every creator and invitation", async () => {
  const r = validate(await load("roster-template.xlsx"));
  assert.equal(r.ok, true, joined(r.errors));
  assert.equal(r.creators.length, 4);
  assert.equal(r.invitations.length, 4);
  assert.equal(r.invitations[0].invite_id, "INV-001");
  assert.match(r.invitations[0].post_deadline, /^\d{4}-\d{2}-\d{2}$/);
});

test("E1: a missing sheet is named, and nothing is accepted", async () => {
  const r = validate(await load("bad-missing-sheet.xlsx"));
  assert.equal(r.ok, false);
  assert.match(joined(r.errors), /Invitations.*missing/i);
  assert.equal(r.invitations.length, 0, "no invitation survives a failed file");
});

test("E2: an invitation for a creator who is not on the roster", async () => {
  const r = validate(await load("bad-unknown-creator.xlsx"));
  assert.equal(r.ok, false);
  assert.match(joined(r.errors), /CR-999 is not on the Creators sheet/);
});

test("E3 and E4: a creator with no email, and an invitation with no manager email", async () => {
  const r = validate(await load("bad-missing-emails.xlsx"));
  assert.equal(r.ok, false);
  assert.match(joined(r.errors), /CR-001.*no email/i);
  assert.match(joined(r.errors), /INV-002.*no manager_email/i);
});

test("E5, E6, E7: fee as text, negative fee, max below standard, past and unparseable deadlines", async () => {
  const r = validate(await load("bad-fees-and-dates.xlsx"));
  assert.equal(r.ok, false);
  const all = joined(r.errors);
  assert.match(all, /twelve thousand.*text, not a number/);
  assert.match(all, /-9000/);
  assert.match(all, /max_fee 10000 is below standard_fee 12000/);
  assert.match(all, /in the past/);
  assert.match(all, /next Tuesday.*not a date/);
});

test("E12: a file that is not a workbook is refused clearly", async () => {
  await assert.rejects(
    () => readWorkbook(Buffer.from("this is not a spreadsheet")),
    (e: unknown) => e instanceof ParseError && /Excel workbook/.test((e as Error).message),
  );
});

test("the manager's error report says plainly that no creator was emailed", () => {
  const report = errorReport(["Sheet \"Invitations\" is missing."]);
  assert.match(report, /no creator has been emailed/);
  assert.match(report, /1\. Sheet "Invitations" is missing\./);
});
