/**
 * Gemini Flash. It does exactly one job: read a creator's reply and name it.
 * It sets no fee, no status, and sends nothing. Its output is a label and, when the creator
 * names a number, that number. Everything downstream of this file is code (build prompt, section 5).
 *
 * Replies come in English, Hindi, Hinglish and mixtures, so the prompt says so.
 */
import { LABELS, type Label } from "./types";

// gemini-2.5-flash is closed to new API keys as of late 2026: a fresh key gets a 404 telling
// it to use 3.8. Overridable with GEMINI_MODEL.
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
const URL = (m: string) => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;

export interface LabelResult {
  label: Label;
  amount: number | null;
  /** True when the model could not be reached or returned nonsense; the caller treats it as UNCLEAR. */
  fallback: boolean;
  raw?: string;
}

export const PROMPT = `You read replies from Indian micro-creators to a skincare brand's collaboration invitation.
Replies may be in English, Hindi, Hinglish or a mixture. Label the reply. Do nothing else.

The creator has been sent an offer with a specific fee in it. You are labelling their answer
to that offer. You are not told what the fee was, and you must not try to work it out.

Labels, choose exactly one:
- YES: clearly accepts, in words that refer to the collaboration — "yes, send the brief",
  "count me in", "haan kar lenge". If they accept and repeat a number, still use ASK_AMOUNT
  and give the number; code compares it with what was offered.
- NO: declines, not interested, cannot do it.
- ASK_AMOUNT: names or implies a fee, whether they are asking for more, agreeing at a number,
  or restating one. Give the number.
- CONDITIONS: attaches any condition, or asks for anything that is not simply the fee.
  That includes: exclusivity or category exclusivity; usage, reuse or whitelisting of their
  content in paid ads; a change to what they will deliver (fewer posts, a different format,
  a different platform); a different deadline; extra product; payment terms.
  Use this even if they also name a number, and even if they sound like they are agreeing.
  An acceptance with a condition attached is not an acceptance: "12000 works but I can only
  do 1 reel instead of 2" is CONDITIONS, not YES and not ASK_AMOUNT.
- OPT_OUT: asks not to be contacted or emailed again, or to be removed from the list.
- UNCLEAR: anything else, including an empty reply, an out-of-office, a question you cannot answer,
  or a reply you cannot confidently place in the labels above.
  A bare acknowledgement on its own is UNCLEAR, not YES: "ok", "okay", "sure", "hmm", "theek hai",
  "haan" with nothing else, "noted", "got it", a single emoji. These are not an agreement to a
  deal. Only use YES when the reply says, in substance, that they will do the collaboration.
  When you are between YES and UNCLEAR, choose UNCLEAR: a wrong YES creates a contract the brand
  has to honour, while a wrong UNCLEAR only asks them one polite question.

amount: if the reply names a fee they want, give it as a plain integer in rupees
(so "15k" is 15000, "Rs. 12,000" is 12000, "1.2 lakh" is 120000). Otherwise null.
If several numbers appear, give the fee they are asking for, not their follower count or past rates.

Answer with JSON only: {"label": "...", "amount": null}`;

/**
 * The model is asked for a plain integer, but it sometimes returns "Rs. 12,000", "15k"
 * or "1.2 lakh". Thousands separators and Indian units are read here rather than guessed at.
 */
export function parseAmount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  if (typeof v !== "string") return null;

  const s = v.toLowerCase().replace(/,/g, "").trim();
  const m = s.match(/(\d+(?:\.\d+)?)\s*(k|l|lac|lakh|lakhs|cr|crore|crores)?/);
  if (!m) return null;

  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;

  const unit = m[2] ?? "";
  const multiplier = unit === "k" ? 1_000
    : /^(l|lac|lakh|lakhs)$/.test(unit) ? 100_000
    : /^(cr|crore|crores)$/.test(unit) ? 10_000_000
    : 1;

  return Math.round(n * multiplier);
}

export function parseLabelJson(text: string): LabelResult {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return { label: "UNCLEAR", amount: null, fallback: true, raw: text };
  try {
    const o = JSON.parse(m[0]) as { label?: string; amount?: unknown };
    // RIGHTS was this label's old, narrower name. A model that still answers with it means
    // the same thing, so it is read rather than discarded as unparseable.
    const raw = String(o.label ?? "").toUpperCase();
    const label = (raw === "RIGHTS" ? "CONDITIONS" : raw) as Label;
    if (!LABELS.includes(label)) return { label: "UNCLEAR", amount: null, fallback: true, raw: text };
    return { label, amount: label === "ASK_AMOUNT" ? parseAmount(o.amount) : parseAmount(o.amount), fallback: false, raw: text };
  } catch {
    return { label: "UNCLEAR", amount: null, fallback: true, raw: text };
  }
}

export async function labelReply(body: string): Promise<LabelResult> {
  const text = (body ?? "").trim();
  if (!text) return { label: "UNCLEAR", amount: null, fallback: false, raw: "(empty reply)" }; // E8

  const key = process.env.GEMINI_API_KEY;
  if (!key) return { label: "UNCLEAR", amount: null, fallback: true, raw: "GEMINI_API_KEY not set" };

  try {
    const res = await fetch(URL(MODEL), {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PROMPT }] },
        contents: [{ role: "user", parts: [{ text: text.slice(0, 8000) }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
    });
    if (!res.ok) return { label: "UNCLEAR", amount: null, fallback: true, raw: `${res.status} ${await res.text()}` };
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    return parseLabelJson(out);
  } catch (e) {
    return { label: "UNCLEAR", amount: null, fallback: true, raw: String(e).slice(0, 300) };
  }
}
