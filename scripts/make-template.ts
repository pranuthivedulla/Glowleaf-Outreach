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

/**
 * The demo roster: one upload that exercises every case check in the rubric, by carrying
 * the optional Replies sheet. INV-006 appears nowhere in it, which is how "no reply" is
 * expressed — the timers do the rest.
 */
const DEMO_CREATORS: Row[] = [
  ["CR-001", "Ananya Rao", "ananya@example.com", "skincare", 12000, 15000],
  ["CR-002", "Meher Shah", "meher@example.com", "beauty", 9000, 14000],
  ["CR-003", "Dev Iyer", "dev@example.com", "grooming", 8000, 10000],
  ["CR-004", "Nitya Bose", "nitya@example.com", "wellness", 11000, 13000],
  ["CR-005", "Rhea Menon", "rhea@example.com", "skincare", 10000, 12000],
  ["CR-006", "Kabir Shetty", "kabir@example.com", "fitness", 7000, 9000],
  ["CR-007", "Tara Nair", "tara@example.com", "haircare", 9500, 11000],
  ["CR-008", "Imran Qureshi", "imran@example.com", "skincare", 8500, 10000],
];

const DEMO_INVITES: Row[] = [
  ["INV-001", "CR-001", "Vitamin C serum launch", "1 reel, 2 stories", future(21), MANAGER],
  ["INV-002", "CR-002", "Vitamin C serum launch", "1 reel", future(21), MANAGER],
  ["INV-003", "CR-003", "Vitamin C serum launch", "2 stories", future(21), MANAGER],
  ["INV-004", "CR-004", "Vitamin C serum launch", "1 reel, 1 static post", future(21), MANAGER],
  ["INV-005", "CR-005", "Vitamin C serum launch", "1 reel", future(21), MANAGER],
  ["INV-006", "CR-006", "Vitamin C serum launch", "2 stories", future(21), MANAGER],
  ["INV-007", "CR-007", "Vitamin C serum launch", "1 reel", future(21), MANAGER],
  ["INV-008", "CR-008", "Vitamin C serum launch", "1 reel", future(21), MANAGER],
];

const DEMO_REPLIES: Row[] = [
  // C2: yes at the standard fee.
  ["INV-001", "Yes, happy to do it at 12000. Send the brief.", 6],
  // C3: asks below the max, is proposed that fee, then says yes (D2).
  ["INV-002", "Interested! My rate for a reel is 13000.", 7],
  ["INV-002", "13000 works, confirmed.", 24],
  // C4 and C5: asks above the max, is countered at the max once, pushes again, declined.
  ["INV-003", "Bhai 20k se kam nahi ho payega.", 8],
  ["INV-003", "18000 final, warna rehne do.", 26],
  // C6: exclusivity, escalated.
  ["INV-004", "Keen, but we'd need category exclusivity for 2 months and usage rights for ads.", 9],
  // C7: unclear twice, declined.
  ["INV-005", "hmm", 10],
  ["INV-005", "idk let me see", 28],
  // C8: INV-006 never replies. One reminder, then NO_RESPONSE.
  // C9: opt-out.
  ["INV-007", "Please remove me from this list, don't email me again.", 11],
  // The stall: asks within the max, is proposed that fee, and then goes quiet. The cutoff
  // closes it, so one silent creator cannot hold up the summary.
  ["INV-008", "Sure, I can do it for 10000.", 12],
];

async function main() {
  await write("demo-roster.xlsx", [
    { name: "Creators", headers: CREATOR_HEADERS, rows: DEMO_CREATORS },
    { name: "Invitations", headers: INVITE_HEADERS, rows: DEMO_INVITES },
    { name: "Replies", headers: ["invite_id", "reply_text", "at_minutes"], rows: DEMO_REPLIES },
  ]);

  // A Replies row pointing at an invitation that is not in the file.
  await write("bad-reply-unknown-invite.xlsx", [
    { name: "Creators", headers: CREATOR_HEADERS, rows: creators },
    { name: "Invitations", headers: INVITE_HEADERS, rows: invites },
    {
      name: "Replies",
      headers: ["invite_id", "reply_text", "at_minutes"],
      rows: [["INV-404", "Yes please", 5], ["INV-001", "Yes", "soon"]],
    },
  ]);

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
