/**
 * The HTML half of every email, rendered from the plain-text half.
 *
 * Derived rather than written: two hand-maintained copies of a message that quotes a fee
 * is how 14,000 becomes 15,000 in one of them. The plain text stays the source of truth,
 * this adds presentation, and a test asserts every number in the text survives into the
 * HTML.
 *
 * Written for mail clients, not browsers: tables rather than flexbox, inline styles only,
 * no external stylesheet and no web font. Gmail strips <style> blocks in some views and
 * Outlook renders with Word's engine, so anything clever would degrade into a mess.
 */

const INK = "#17161c";
const SOFT = "#655f73";
const LEAF = "#0e9f6e";
const LEAF_DEEP = "#077a53";
const LEAF_WASH = "#e3f7ee";
const BLUSH = "#fdeef4";
const LINE = "#ebe4f3";
const PAPER = "#fdfbff";

/*
 * Single quotes inside, deliberately. These strings are injected into style="..." and a
 * double quote in the font stack closes the attribute early, throwing away every
 * declaration after it — which is how the first draft shipped serif body text with no
 * colours. Caught in the preview; it would have looked the same in every mail client.
 */
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, 'SF Mono', Menlo, Consolas, 'Courier New', monospace`;

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** `INV-001 | CONFIRMED | 12000` — the brief's summary line. */
const SUMMARY_LINE = /^\S+\s\|\s[A-Z_]+\s\|\s.+$/;

/** `Fee: INR 12,000` — a short labelled fact, not a sentence. */
const LABELLED = /^([A-Z][A-Za-z ]{0,24}):\s(.+)$/;

function block(lines: string[]): string {
  const text = lines.join("\n");

  // The summary's own lines, kept monospaced so the columns line up.
  if (lines.length > 0 && lines.every((l) => SUMMARY_LINE.test(l.trim()))) {
    return `<pre style="margin:0 0 20px;padding:16px 18px;background:${INK};color:#f4f1fa;border-radius:12px;font-family:${MONO};font-size:14px;line-height:1.7;overflow-x:auto;">${escapeHtml(text)}</pre>`;
  }

  // The creator's own words, fenced with --- in the escalation emails.
  if (lines[0]?.trim() === "---" && lines[lines.length - 1]?.trim() === "---") {
    const inner = lines.slice(1, -1).join("\n");
    return `<blockquote style="margin:0 0 20px;padding:12px 16px;background:${BLUSH};border-left:4px solid ${LEAF};border-radius:0 10px 10px 0;color:${INK};font-family:${FONT};font-size:15px;white-space:pre-wrap;">${escapeHtml(inner)}</blockquote>`;
  }

  // A run of "Label: value" lines becomes the facts panel.
  if (lines.length > 1 && lines.every((l) => LABELLED.test(l.trim()))) {
    const rows = lines
      .map((l) => l.trim().match(LABELLED)!)
      .map(
        ([, label, value]) =>
          `<tr><td style="padding:4px 14px 4px 0;color:${SOFT};font-family:${FONT};font-size:14px;white-space:nowrap;">${escapeHtml(label)}</td>` +
          `<td style="padding:4px 0;color:${INK};font-family:${FONT};font-size:15px;font-weight:600;">${escapeHtml(value)}</td></tr>`,
      )
      .join("");
    return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px;padding:14px 18px;background:${LEAF_WASH};border-radius:12px;width:100%;">${rows}</table>`;
  }

  return `<p style="margin:0 0 18px;color:${INK};font-family:${FONT};font-size:15px;line-height:1.65;">${escapeHtml(text).replace(/\n/g, "<br>")}</p>`;
}

/** Splits on blank lines, so the plain text's own shape decides the layout. */
export function htmlFromText(text: string): string {
  const blocks = (text ?? "")
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.replace(/\s+$/, ""))
    .filter((b) => b.trim().length > 0)
    .map((b) => block(b.split("\n")))
    .join("");

  return `<!doctype html>
<html><body style="margin:0;padding:0;background:${BLUSH};">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:${BLUSH};padding:24px 12px;">
<tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;background:${PAPER};border:1px solid ${LINE};border-radius:18px;overflow:hidden;font-family:${FONT};">
<tr><td style="padding:20px 28px;border-bottom:1px solid ${LINE};">
<span style="display:inline-block;width:10px;height:10px;background:${LEAF};border-radius:50%;margin-right:8px;"></span>
<span style="font-size:17px;font-weight:800;letter-spacing:-0.5px;color:${INK};">glow<span style="color:${LEAF}">leaf</span></span>
</td></tr>
<tr><td style="padding:26px 28px 8px;">${blocks}</td></tr>
<tr><td style="padding:14px 28px 22px;border-top:1px solid ${LINE};color:${SOFT};font-size:12px;line-height:1.5;">
Glowleaf · Mumbai · <a href="mailto:" style="color:${LEAF_DEEP};text-decoration:none;">creator partnerships</a>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}
