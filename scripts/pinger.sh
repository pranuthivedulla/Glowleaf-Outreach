#!/usr/bin/env bash
# A pinger that runs from this machine, for when the GitHub one is not running.
#
# Same call as .github/workflows/pinger.yml, same cadence, reading the secret from .env
# instead of from repository secrets. It only lives as long as this machine is awake, so it
# is the weakest of the three clocks -- but it is the one that can be started without
# touching a browser.
#
#   bash scripts/pinger.sh [minutes] [interval-seconds]
#
# Stops on its own after the window, or on Ctrl-C.
set -u

cd "$(dirname "$0")/.." || exit 1

minutes=${1:-180}
interval=${2:-90}

APP_URL=${APP_URL:-https://glowleafoutreach.vercel.app}
# Parameter expansion rather than a nested-quote tr: strip the CR a Windows .env leaves
# behind, then a surrounding pair of quotes if there is one.
SECRET=$(grep -m1 '^CHECK_ENDPOINT_SECRET=' .env | cut -d= -f2-)
SECRET=${SECRET%$'\r'}
SECRET=${SECRET#\"}; SECRET=${SECRET%\"}
SECRET=${SECRET#\'}; SECRET=${SECRET%\'}
if [ -z "${SECRET:-}" ]; then
  echo "No CHECK_ENDPOINT_SECRET in .env; nothing to ping with."
  exit 1
fi

echo "Pinging ${APP_URL%/}/api/check every ${interval}s for ${minutes} minutes."
echo "Started $(date -u +%Y-%m-%dT%H:%M:%SZ)"

end=$(( $(date +%s) + minutes * 60 ))
n=0; ok=0; bad=0

while [ "$(date +%s)" -lt "$end" ]; do
  n=$(( n + 1 ))
  : > /tmp/ping.json
  code=$(curl -sS -o /tmp/ping.json -w '%{http_code}' --max-time 120 \
    -X POST "${APP_URL%/}/api/check" -H "x-check-secret: ${SECRET}") || code="000"

  if [ "$code" = "200" ]; then
    ok=$(( ok + 1 ))
    line=$(python scripts/tick-summary.py /tmp/ping.json 2>/dev/null || echo "")
    [ -n "$line" ] && echo "tick $n  $(date -u +%H:%M:%SZ)  $line"
  else
    bad=$(( bad + 1 ))
    echo "tick $n  $(date -u +%H:%M:%SZ)  HTTP $code"
    head -c 300 /tmp/ping.json 2>/dev/null; echo
  fi

  [ "$(( $(date +%s) + interval ))" -ge "$end" ] && break
  sleep "$interval"
done

echo "Stopped $(date -u +%Y-%m-%dT%H:%M:%SZ). $n ticks, $ok ok, $bad failed."
