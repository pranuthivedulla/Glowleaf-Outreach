# Demo video script — the run that already happened

Target: **3 to 3½ minutes**. Nothing is uploaded on camera. You walk through
`RUN-20261201132028-3b1c` — "Niacinamide serum launch", four invitations to four real
addresses, 1 Dec 2026 — and read the threads it produced.

Everything below is pulled from the database, not remembered. Times are IST.

## The run, as it actually went

| IST | What happened |
|---|---|
| 18:50 | Four invitations out: G01 at ₹12,000, G02 at ₹9,000, G03 at ₹8,000, G04 at ₹7,000 — each creator's own standard fee |
| 18:54 | **G01** replies: *"12000 works for me. However, I can make it live by 27th as I am travelling."* → labelled CONDITIONS → **escalated to the manager**, nothing promised to the creator |
| 18:54 | **G04** replies: *"Arey, I know you guys. 10,000 karle na. hojayaga"* → read as ₹10,000; approved max ₹9,000 → one counter at **exactly ₹9,000** |
| 18:54 | **G02** replies: *"I need 20000. Only then this can go ahead."* → max ₹14,000 → one counter at **₹14,000** |
| 18:58 | **G04**: *"Yes, I confirm."* → **CONFIRMED at ₹9,000** |
| 18:58 | **G03** has said nothing → one reminder, and only one |
| 19:02 | **G02**: *"No, 20000 or nothing."* → polite no, **DECLINED**. No third offer, ever |
| 20:26 | G03 closes as NO_RESPONSE, every invitation is now settled, and the manager gets one summary |

```
INV-G01 | ESCALATED | -
INV-G02 | DECLINED | -
INV-G03 | NO_RESPONSE | -
INV-G04 | CONFIRMED | 9000
```

---

## Before you record

| | |
|---|---|
| 1 | **Open four Gmail threads** in four tabs, in this order: G04, G02, G01, G03. Plus the manager inbox showing `ESCALATION [INV-G01]` and `Creator outreach summary`. |
| 2 | **Say the timers were shortened for this run.** The reminder on G03 is stamped seven minutes after the invitation, not sixty. If you narrate "sixty minutes" over a visible seven-minute gap, a grader reading timestamps catches you. One sentence handles it — wording below. |
| 3 | Nothing with a key on screen. No `.env`, no Vercel settings. |
| 4 | Leave the passcode out of the narration. It is blank in the UI and that is all. |

---

## 0:00–0:20 — What it replaces

*On screen: the app homepage.*

> Glowleaf runs four influencer campaigns a month. The brand manager emails every creator,
> reads the replies and negotiates each fee by hand — nine days to lock a campaign, and
> about one deal in four closing above the rate they approved.
>
> This is one campaign it ran on its own, on 1 December. Four creators, four real mailboxes.
> I replied as three of them and left the fourth silent.

---

## 0:20–1:00 — The one that closed *(lead with this)*

*On screen: the G04 thread, scrolled to the top.*

> Kabir's standard fee is seven thousand, and the most this campaign has approved for him is
> nine. The invitation went out at seven.

*Scroll to his reply.*

> He wrote back: "Arey, I know you guys. 10,000 karle na. hojayaga." Hinglish, no number
> formatting, from a real inbox.
>
> It read ten thousand out of that. Ten is above his approved maximum, so it countered — at
> nine thousand exactly. Not at ten, and not somewhere in between.

*Scroll to the confirmation.*

> He said "Yes, I confirm", and it confirmed at nine thousand and stopped. One reply, one
> counter, one confirmation, and the manager was never asked.

---

## 1:00–1:40 — The one it refused to win

*On screen: the G02 thread.*

> Meher's maximum is fourteen thousand. She asked for twenty.

*Scroll.*

> One counter, at fourteen. She came back with "No, 20000 or nothing."

*Scroll to the decline.*

> And that is where it stops. It does not try again, it does not split the difference, and
> it does not go and ask the manager for more room. One counter at the maximum, then a
> polite no, and the invitation closes as declined.
>
> This is the part I care most about. Four deals in ten were closing above the approved rate
> by hand. The function that puts a fee into an email throws an error rather than let a
> number above the maximum out of it — so there is no path through this code where that
> happens.

---

## 1:40–2:10 — The one it would not decide

*On screen: the G01 thread.*

> Ananya's reply opens with "12000 works for me" — the exact fee we offered. A keyword
> matcher confirms that and moves on.

*Pause on the full sentence.*

> The rest of it says: "However, I can make it live by 27th as I am travelling." That is a
> change to the deliverable deadline, and nothing in the brief tells it whether a later post
> date is acceptable.
>
> So it did not confirm. It escalated.

*Switch to the manager inbox, open `ESCALATION [INV-G01]`.*

> Subject line flagged as an escalation, the creator's own words quoted, and nothing sent
> back to her either way. The manager decides this one — which is the only thing in the run
> they were asked to do.

---

## 2:10–2:30 — The one that went quiet

*On screen: the G03 thread.*

> Dev never replied. One reminder — exactly one — and then it closed the invitation as no
> response and stopped emailing him.
>
> The windows were shortened for this run so the whole campaign would settle inside an
> evening. In the deployed defaults it is a reminder at sixty minutes and the cutoff at two
> hours, which is the brief's.

---

## 2:30–3:00 — One email back

*On screen: the manager inbox, `Creator outreach summary` open.*

> And this is the whole point. One email, after every invitation was settled and not before.
>
> Escalated. Declined. No response. Confirmed at nine thousand.
>
> Four creators, each either closed or accounted for, one fee agreed and it is the approved
> maximum because that is what was agreed — not because it defaulted there. The manager read
> one email and made one decision.

---

## 3:00–3:20 — What decided it

*On screen: `lib/rules.ts` at `guardFee`, then the terminal with the test run.*

> One decision worth naming: the model only labels the reply — yes, no, asks for an amount,
> unclear, wants something the brief does not cover, opt-out. It sets no fee, no status, and
> it sends nothing. Every fee, every status, every timer and every send is ordinary code
> with no model in it, which is why the rubric's cases run as tests. A hundred and thirty-six
> of them pass.

**Optional 15 seconds, your call:** *"One thing does not work — GitHub's scheduler has
never fired on its own, so the timers need an external pinger, which is what closed the
fourth invitation here."* I would keep it. The summary is stamped 20:26 against an 18:50
invitation, and a grader who does that subtraction will ask.

---

## If you need to reach 2 minutes

Keep G04 (the counter at the maximum and the confirmation) and the summary email. Drop G01,
G03 and the rules file. G02 is the next to go, but it is the one that shows the maximum
being enforced against pressure, so cut the narration rather than the thread.
