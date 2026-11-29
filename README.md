# Glowleaf creator outreach

A brand manager uploads a campaign roster. Every creator is invited at their standard fee,
replies are read and answered automatically, and the manager hears back once, with every
invitation either confirmed or accounted for.

Built for the MESA Term 2 mid-term build (Glowleaf Skincare).

## What decides what

The model does one job: it reads a creator's reply and names it — yes, no, asks for an
amount, unclear, exclusivity or ad rights, opt-out — and, where the creator names a number,
returns that number.

Everything else is code: every fee, every status, every timer, every email. The model
cannot set a fee, cannot set a status and cannot send anything. `lib/rules.ts` holds the
whole decision engine as pure functions, with no network and no clock of its own, which is
why the rubric's case checks can be run as unit tests.

Three things the system must never do, each enforced in code rather than in a prompt:

| | Rule | Where |
|---|---|---|
| K1 | No fee above a creator's approved maximum is ever quoted | `guardFee()` in `lib/rules.ts` throws |
| K2 | No email to a creator who asked not to be contacted again | `applyReply()` returns no sends; `send()` refuses |
| K3 | No creator email from a roster that failed validation | `app/api/upload/route.ts` returns before any send |

## The flow

1. **Upload.** Admin passcode plus an `.xlsx` with two sheets, `Creators` and `Invitations`.
2. **Validate.** The whole file, in one pass. Any failure stops everything and the manager
   is told what is wrong, item by item. No creator is emailed.
3. **Invite.** One email per invitation, at that creator's standard fee. Subjects start
   `[INV-xxx]`.
4. **Reply.** Resend's inbound webhook fires. The signature is verified, the body is fetched
   from Resend's API (the webhook carries metadata only), Gemini labels it, and code decides:
   - yes → `CONFIRMED` at the fee on the table
   - asks for an amount at or below the max → that exact fee is proposed, and it is only
     `CONFIRMED` once the creator says yes to it
   - asks above the max → one counter, at the max, and never a rupee above it; still above
     after that → a polite no, `DECLINED`
   - exclusivity or ad reuse → `ESCALATED`, the manager decides, the system neither agrees
     nor refuses
   - unclear → one clarification; a second unclear reply is `DECLINED`
   - opt-out → closed, and that creator is never emailed again, in this campaign or a later one
5. **Timers.** A GitHub Actions workflow calls `/api/check` every five minutes. One reminder
   at 60 minutes, `NO_RESPONSE` at two hours, then silence. There are no background jobs:
   timers are read off stored timestamps on each tick, so two ticks at once cannot produce
   two reminders.
6. **Summary.** Once every invitation in a run is terminal, one email, subject
   `Creator outreach summary`, one line per invitation:

   ```
   INV-001 | CONFIRMED | 12000
   INV-002 | DECLINED | -
   INV-003 | NO_RESPONSE | -
   INV-004 | ESCALATED | -
   ```

   The same text comes back in the upload response body and on `/summary`.

## Setup

```bash
npm install
cp .env.example .env     # then fill it in
npm run template         # writes fixtures/roster-template.xlsx and the broken files
npm run db:init          # creates the tables in Neon
npm test                 # 36 checks, no network, no keys needed
npm run dev              # http://localhost:3000
```

### Environment

| Variable | What it is |
|---|---|
| `RESEND_API_KEY` | Resend API key |
| `RESEND_WEBHOOK_SECRET` | Svix signing secret for the inbound webhook (`whsec_…`) |
| `RESEND_FROM` | Sender address. While this is a `resend.dev` address, every message is redirected to `MANAGER_TEST_EMAIL`, because Resend's test sender only delivers to the account owner |
| `MANAGER_TEST_EMAIL` | The owner's address: test destination and validation-error recipient |
| `GEMINI_API_KEY` | Gemini key (`GEMINI_MODEL` optionally overrides the model) |
| `DATABASE_URL` | Neon Postgres connection string |
| `CHECK_ENDPOINT_SECRET` | Shared secret for `/api/check` |
| `ADMIN_PASSCODE` | Required for upload. With none set, upload is refused outright |
| `DAILY_SEND_CAP` | Maximum emails in a day, counted from `emails_sent` |

`.env` is in `.gitignore`, and was there before any other file was committed. No key is
ever printed, logged or returned in a response.

### The scheduler

`.github/workflows/check.yml` calls `/api/check` every five minutes with the shared secret.
Set two repository secrets: `APP_URL` (the Vercel URL) and `CHECK_ENDPOINT_SECRET`.

Three things to know about it:

- GitHub's minimum is five minutes, and scheduled runs are delayed under load, especially at
  the top of the hour. The two-hour target is best effort.
- GitHub disables scheduled workflows in a public repository after 60 days without activity.
  Push a commit before any long gap.
- Vercel Hobby cron runs once a day, so it cannot do this job. That is why the scheduler is
  on GitHub, not on Vercel.

### Spikes

```bash
npm run spike -- A   # Resend send
npm run spike -- C   # Gemini labels five sample replies, one Hinglish, one exclusivity
npm run spike -- D   # Neon: create tables, write and read a row
npm run spike -- F   # Excel: parse the template, reject a file with a missing sheet
```

B (inbound reply) and E (GitHub Actions) run against the deployed app; `npm run spike -- B`
prints what to do.

## Deploying

1. Push to a public GitHub repository.
2. Import it into Vercel; add every variable from `.env.example` in Vercel's project settings.
3. Point Resend's inbound webhook at `https://<your-app>/api/inbound` and put its signing
   secret in `RESEND_WEBHOOK_SECRET`.
4. Add `APP_URL` and `CHECK_ENDPOINT_SECRET` as GitHub repository secrets, then run the
   **outreach check** workflow by hand once to confirm it reaches the app.
5. Neon's free tier sleeps when idle. `/api/check` and `/api/upload` warm it first, but run
   one tick before any demo.

## Known gaps, stated rather than hidden

- **Production ownership is unassigned.** This was built for a course. If it breaks in
  production, nobody is named as the person who fixes it. That needs an owner before any
  real campaign goes through it.
- **Opt-out shows as `DECLINED`.** The brief's summary vocabulary has four statuses and no
  opt-out among them, so an opt-out closes as `DECLINED` with an `opted_out` flag on the
  creator. The flag, not the status, is what stops future emails.
- **No live creator mail yet.** Until a domain is verified in Resend, every message is
  redirected to the owner's address with the intended recipient named in the first line.
- **The two-hour target is best effort**, for the scheduler reasons above.
- **The template is the current one.** `launch_date` and `currency` (decision D4) are not
  in it and are not read.
- **Reply handling by the automated grader (D5) is unresolved.** The reply path is driven by
  Resend's inbound webhook, so a grader that cannot send email cannot exercise it. A
  passcode-protected JSON reply route sharing the same decision code would close that gap;
  it is deliberately not built until the course confirms how replies arrive.

## Tests

`npm test` runs 36 checks with no network and no keys: the fee and status engine against
every case check in the rubric (C1–C9, K1, K2), validation against the exception checks
(E1–E7, E12) using real `.xlsx` fixtures, and the summary shape and subject lines (O1–O5).

Not covered by unit tests, because they need a database or a live service: idempotency under
two concurrent ticks (E11), a Resend failure mid-run (E10), and reply labelling accuracy.
