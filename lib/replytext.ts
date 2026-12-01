/**
 * What the creator actually wrote, with the quoted original cut off.
 *
 * A mail client replying to an invitation carries the whole invitation underneath the
 * reply, and the invitation contains the fee. Hand that to the labeller and a creator who
 * wrote "Interested, send me more info" produces ASK_AMOUNT with our own offered fee — and
 * because an amount equal to the fee on the table is read as acceptance, the system would
 * confirm a deal nobody agreed to. Found on the first live reply, 1 Dec 2026.
 *
 * This is deliberately blunt: better to cut a sentence too early than to label a reply
 * using text the creator never wrote. The full message is still stored in replies.raw_body.
 */

/** Earliest match wins. Each returns an index into the text, or -1. */
const MARKERS: ((t: string) => number)[] = [
  // Gmail and most clients: "On <date>, <name> <addr> wrote:", often wrapped over lines.
  (t) => t.search(/^[ \t]*On\b[\s\S]{0,300}?\bwrote:[ \t]*$/m),
  // A quoted block, with or without the leading blank line.
  (t) => t.search(/^[ \t]*>/m),
  // Outlook, in several languages' worth of dashes.
  (t) => t.search(/^[ \t]*-{2,}[ \t]*Original Message[ \t]*-{2,}/im),
  (t) => t.search(/^[ \t]*-{3,}[ \t]*Forwarded message[ \t]*-{3,}/im),
  // Outlook's header block.
  (t) => t.search(/^[ \t]*From:[ \t].+\r?\n[ \t]*(Sent|Date):[ \t]/im),
  // The long underscore rule Outlook draws above a quote.
  (t) => t.search(/^_{10,}[ \t]*$/m),
  // Apple Mail.
  (t) => t.search(/^[ \t]*Sent from my \w+/m),
];

export function stripQuoted(body: string): string {
  const text = (body ?? "").replace(/\r\n/g, "\n");

  let cut = text.length;
  for (const find of MARKERS) {
    const at = find(text);
    if (at >= 0 && at < cut) cut = at;
  }

  const kept = text.slice(0, cut).trim();

  // If the cut leaves nothing, the whole message was quotation or the markers misfired.
  // Send the original on and let the labeller call it unclear rather than silently
  // turning a real reply into an empty one (E8).
  return kept.length > 0 ? kept : text.trim();
}
