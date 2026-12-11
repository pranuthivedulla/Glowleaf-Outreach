"""One line describing a tick, or nothing at all if the tick was idle.

Used by .github/workflows/pinger.yml so a five-hour log holds only the ticks that did
something. Silence is the normal case and must stay silent, otherwise the lines that matter
are buried under three hundred heartbeats.

Never fails the caller: anything unreadable prints nothing and exits 0.
"""

import json
import sys


def summarise(data: dict) -> str:
    polled = data.get("polled") or 0
    # Messages the tick actually considered. `polled` counts everything the inbox query
    # fetched, including mail already recorded and skipped -- so it stays at 12 forever once
    # a dozen old replies are in the window, and reporting it would print a line on every
    # tick and bury the ones that matter.
    considered = data.get("inbox") or []
    sends = data.get("sends") or []
    summaries = data.get("summaries_sent") or []
    outage = data.get("outage") or {}
    credited = (outage.get("creditedMs") or 0) // 60000

    parts = []
    if credited > 0:
        parts.append(f"credited {credited}m of downtime to {outage.get('runs', 0)} run(s)")
    if considered:
        parts.append(f"{len(considered)} new of {polled} fetched")
    if sends:
        detail = " ".join(
            f"{s.get('invite_id', '?')}:{s.get('type', '?')}" for s in sends if isinstance(s, dict)
        )
        parts.append(f"sent {len(sends)} [{detail}]")
    if summaries:
        parts.append(f"SUMMARY SENT {' '.join(str(s) for s in summaries)}")
    return ", ".join(parts)


def main() -> int:
    if len(sys.argv) < 2:
        return 0
    try:
        with open(sys.argv[1], encoding="utf-8") as fh:
            data = json.load(fh)
    except Exception:
        return 0
    if not isinstance(data, dict):
        return 0
    line = summarise(data)
    if line:
        print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
