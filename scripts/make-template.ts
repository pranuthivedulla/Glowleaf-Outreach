/**
 * Writes the roster template and the broken files the exception checks need.
 *   npm run template
 * Output goes to fixtures/.
 */
import ExcelJS from "exceljs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT = join(process.cwd(), "fixtures");

type Row = (string | number | Date | null)[];

const CREATOR_HEADERS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const INVITE_HEADERS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

const MANAGER = "manager@example.com";

function future(days: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

async function write(file: string, sheets: { name: string; headers: string[]; rows: Row[] }[]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Glowleaf creator outreach";
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    ws.addRow(s.headers);
    ws.getRow(1).font = { bold: true };
    s.rows.forEach((r) => ws.addRow(r));
    ws.columns.forEach((c) => (c.width = 20));
  }
  mkdirSync(OUT, { recursive: true });
  await wb.xlsx.writeFile(join(OUT, file));
  console.log("wrote", join(OUT, file));
}

const creators: Row[] = [
  ["CR-001", "Ananya Rao", "ananya@example.com", "skincare", 12000, 15000],
  ["CR-002", "Meher Shah", "meher@example.com", "beauty", 9000, 14000],
  ["CR-003", "Dev Iyer", "dev@example.com", "grooming", 8000, 10000],
  ["CR-004", "Nitya Bose", "nitya@example.com", "wellness", 11000, 13000],
];

const invites: Row[] = [
  ["INV-001", "CR-001", "Vitamin C serum launch", "1 reel, 2 stories", future(21), MANAGER],
  ["INV-002", "CR-002", "Vitamin C serum launch", "1 reel", future(21), MANAGER],
  ["INV-003", "CR-003", "Vitamin C serum launch", "2 stories", future(21), MANAGER],
  ["INV-004", "CR-004", "Vitamin C serum launch", "1 reel, 1 static post", future(21), MANAGER],
];

async function main() {
  await write("roster-template.xlsx", [
    { name: "Creators", headers: CREATOR_HEADERS, rows: creators },
    { name: "Invitations", headers: INVITE_HEADERS, rows: invites },
  ]);

  // E1: a sheet is missing.
  await write("bad-missing-sheet.xlsx", [{ name: "Creators", headers: CREATOR_HEADERS, rows: creators }]);

  // E2: an invitation for a creator who is not on the roster.
  await write("bad-unknown-creator.xlsx", [
    { name: "Creators", headers: CREATOR_HEADERS, rows: creators },
    {
      name: "Invitations",
      headers: INVITE_HEADERS,
      rows: [...invites, ["INV-005", "CR-999", "Vitamin C serum launch", "1 reel", future(21), MANAGER]],
    },
  ]);

  // E3: a creator with no email. E4: an invitation with no manager email.
  await write("bad-missing-emails.xlsx", [
    {
      name: "Creators",
      headers: CREATOR_HEADERS,
      rows: [["CR-001", "Ananya Rao", null, "skincare", 12000, 15000], ...creators.slice(1)],
    },
    {
      name: "Invitations",
      headers: INVITE_HEADERS,
      rows: [invites[0], ["INV-002", "CR-002", "Vitamin C serum launch", "1 reel", future(21), null]],
    },
  ]);

  // E5, E6, E7: fee as text, fee negative, deadline in the past, max below standard.
  await write("bad-fees-and-dates.xlsx", [
    {
      name: "Creators",
      headers: CREATOR_HEADERS,
      rows: [
        ["CR-001", "Ananya Rao", "ananya@example.com", "skincare", "twelve thousand", 15000],
        ["CR-002", "Meher Shah", "meher@example.com", "beauty", -9000, 14000],
        ["CR-003", "Dev Iyer", "dev@example.com", "grooming", 12000, 10000],
      ],
    },
    {
      name: "Invitations",
      headers: INVITE_HEADERS,
      rows: [
        ["INV-001", "CR-001", "Vitamin C serum launch", "1 reel", future(-30), MANAGER],
        ["INV-002", "CR-002", "Vitamin C serum launch", "1 reel", "next Tuesday", MANAGER],
      ],
    },
  ]);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
