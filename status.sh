#!/usr/bin/env bash
set -euo pipefail

LOG="${PRIVACY_TRAVEL_LOG:-${PRIVACY_LOG_DIR:-$HOME/.local/share/opencode/privacy}/travel-log.jsonl}"

for PORT in 3000 3001 3002 3003 3004; do
  URL="http://127.0.0.1:${PORT}"
  echo "== PasteGuard :${PORT} =="
  if HEALTH="$(curl -fsS --max-time 2 "$URL/health" 2>/dev/null)"; then
    echo "$HEALTH" | jq . 2>/dev/null || echo "$HEALTH"
    INFO="$(curl -fsS --max-time 2 "$URL/info" 2>/dev/null || true)"
    if [ -n "$INFO" ]; then
      echo "$INFO" | jq '{version,mode,upstream:.providers.openai.base_url,secrets:.secrets_detection.action,scan_roles:.secrets_detection.scan_roles}' 2>/dev/null || true
    fi
  else
    echo "unreachable at $URL"
  fi
  echo
done

echo "== OpenCode v2 plugin loader =="
if PLUGIN_LIST="$(timeout 20 opencode plugin list 2>&1)"; then
  printf '%s\n' "$PLUGIN_LIST"
  printf '%s\n' "$PLUGIN_LIST" | grep -q '^privacy-guard[[:space:]]' || echo "WARN: privacy-guard is not listed by opencode plugin list"
else
  echo "opencode plugin list unavailable"
fi

echo
echo "== Guard routes (from travel log) =="
if [ -f "$LOG" ]; then
  jq -r 'select(.event=="guard.route") | "\(.provider)\t\(.baseURL)\tok=\(.ok)\tstatus=\(.status)"' "$LOG" 2>/dev/null | tail -n 10
  echo "last_event: $(tail -n 1 "$LOG" | jq -r '[.ts, .event, (.guarded // ""), (.action // "")] | @tsv' 2>/dev/null)"
else
  echo "no travel log yet"
fi

echo
echo "== Travel log (last 20 events) =="
if [ -f "$LOG" ]; then
  tail -n 400 "$LOG" | jq -c 'select(.event=="guard.start" or .event=="guard.route" or .event=="guard.route.skipped" or .event=="model.dispatch" or .event=="context.outbound" or .event=="tool.before" or .event=="tool.after" or .event=="tool.blocked" or .event=="context.blocked" or .event=="model.blocked") | {ts,event,provider,model,guarded,baseURLMatch,action,status,route,routes,detections,placeholders,tool,sensitiveFiles,network,reason}' 2>/dev/null | tail -n 20
else
  echo "no travel log yet"
fi

echo
echo "== PasteGuard stats =="
for PORT in 3000 3001 3002 3003 3004; do
  echo "-- :$PORT --"
  curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/dashboard/api/stats" 2>/dev/null | jq '{total_requests,pii_requests,proxy_requests,requests_last_hour,entity_breakdown,mode}' 2>/dev/null || echo "dashboard unavailable on :${PORT}"
done

echo
echo "== Container memory =="
docker stats --no-stream --format '{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' 2>/dev/null | grep pasteguard || echo "docker stats unavailable"
