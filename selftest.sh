#!/usr/bin/env bash
set -euo pipefail

INSTALL_DIR="$(dirname "$(realpath "${BASH_SOURCE[0]}")")"
LOG="${PRIVACY_TRAVEL_LOG:-${PRIVACY_LOG_DIR:-$HOME/.local/share/opencode/privacy}/travel-log.jsonl}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fail=0
with_opencode=0
providers="deepseek,experimental,opencode,openai,openrouter"

declare -A PORTS=(
  [deepseek]=3000 [experimental]=3001 [opencode]=3002 [openai]=3003 [openrouter]=3004
)

while [ "$#" -gt 0 ]; do
  case "$1" in
    --with-opencode) with_opencode=1; shift ;;
    --providers) providers="$2"; shift 2 ;;
    *) echo "usage: selftest.sh [--providers LIST] [--with-opencode]" >&2; exit 2 ;;
  esac
done

IFS=',' read -r -a provider_list <<< "$providers"
if [ "${#provider_list[@]}" -eq 0 ]; then
  echo "no providers selected" >&2
  exit 2
fi

note() { printf '%s\n' "$*"; }
bad() { note "FAIL: $*"; fail=1; }

wait_nonce() {
  local port="$1" nonce="$2" file="$3"
  local i
  for i in $(seq 1 20); do
    curl -fsS --max-time 15 "http://127.0.0.1:${port}/dashboard/api/logs?limit=20" >"$file" 2>/dev/null || true
    if jq -e --arg n "$nonce" 'any(.logs[]; (.masked_content // "") | contains($n))' "$file" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

declare -A HEALTH_OK ROUTE_OK CANARY_OK

for provider in "${provider_list[@]}"; do
  port="${PORTS[$provider]:-}"
  if [ -z "$port" ]; then
    bad "unknown provider in --providers: $provider"
    continue
  fi
  if response="$(curl -fsS --max-time 3 "http://127.0.0.1:${port}/health" 2>/dev/null)" &&
    printf '%s' "$response" | jq -e '.status == "healthy"' >/dev/null 2>&1; then
    HEALTH_OK[$provider]=1
  else
    bad "PasteGuard :${port} (${provider}) did not return status:healthy"
  fi
done

if ! STATE="$("$INSTALL_DIR/privacy-ctl" status --dry-run 2>/dev/null | sed -n 's/^plugin: //p' | head -1)"; then
  bad "privacy-ctl status failed"
  STATE=""
fi
[ "$STATE" = "enabled" ] || bad "plugin state is ${STATE:-unknown} (privacy-ctl enable + restart required)"

if ! timeout 20 opencode plugin list 2>/dev/null | grep -q '^privacy-guard[[:space:]]'; then
  bad "privacy-guard is not listed by opencode plugin list (v2 directory plugin required)"
fi
if [ ! -f "$LOG" ]; then
  bad "travel log not found: $LOG"
elif ! jq -r 'select(.event == "guard.route") | [.provider, .baseURL] | @tsv' "$LOG" 2>/dev/null | sort -u >"$TMP/routes"; then
  bad "unable to read guard routes from $LOG"
fi
for provider in "${provider_list[@]}"; do
  port="${PORTS[$provider]:-}"
  [ -n "$port" ] || continue
  expected="http://127.0.0.1:${port}/openai/v1"
  if awk -v p="$provider" -v u="$expected" '$1==p && $2==u {found=1} END {exit found ? 0 : 1}' "$TMP/routes"; then
    ROUTE_OK[$provider]=1
  else
    bad "route mismatch for $provider (expected $expected in guard.route travel-log events)"
  fi
done

for provider in "${provider_list[@]}"; do
  port="${PORTS[$provider]:-}"
  [ -n "$port" ] || continue
  nonce="SELFTEST-${provider}-$(date -u +%Y%m%dT%H%M%SZ)-$$-$RANDOM"
  jq -n --arg p "$provider" --arg n "$nonce" '{model:"selftest-model",messages:[{role:"user",content:("QA canary provider="+$p+" "+$n+" email qa.canary@example.test phone +6281234567890 ip 203.0.113.10 card 4111111111111111")}]}' >"$TMP/canary-${provider}.json"
  send_ok=0
  for attempt in 1 2 3; do
    if HTTP_CODE="$(curl -sS --max-time 15 -X POST "http://127.0.0.1:${port}/openai/v1/chat/completions" \
      -H 'content-type: application/json' \
      -H 'Authorization: Bearer selftest-invalid-key' \
      --data @"$TMP/canary-${provider}.json" -o "$TMP/canary-${provider}.out" -w '%{http_code}')"; then
      send_ok=1
      break
    fi
    sleep 0.5
  done
  if ! wait_nonce "$port" "$nonce" "$TMP/logs-${provider}.json"; then
    bad "canary request was not observed in PasteGuard :${port} (${provider})"
    continue
  fi
  if [ "$send_ok" -eq 0 ]; then
    note "WARN: curl reported a transport error for ${provider}, but PasteGuard logged the nonce"
  fi
  if ! MASKED="$(jq -er --arg n "$nonce" 'first(.logs[] | .masked_content | strings | select(contains($n)))' "$TMP/logs-${provider}.json")" || [ -z "$MASKED" ]; then
    bad "no PasteGuard log entry matched ${provider} nonce (old logs ignored)"
    continue
  fi
  missing=0
  for marker in EMAIL_ADDRESS PHONE_NUMBER IP_ADDRESS CREDIT_CARD; do
    pattern="\[\[${marker}_[0-9]+\]\]"
    if ! [[ $MASKED =~ $pattern ]]; then
      bad "missing placeholder type $marker for ${provider}"
      missing=1
    fi
  done
  for raw in 'qa.canary@example.test' '+6281234567890' '203.0.113.10' '4111111111111111'; do
    if [[ $MASKED == *"$raw"* ]]; then
      bad "raw canary present for ${provider}"
      missing=1
    fi
  done
  [ "$missing" -eq 0 ] && CANARY_OK[$provider]=1
done

for provider in "${provider_list[@]}"; do
  note "provider ${provider}: health=${HEALTH_OK[$provider]:-fail} route=${ROUTE_OK[$provider]:-fail} canary=${CANARY_OK[$provider]:-fail}"
done

if [ "$with_opencode" -eq 1 ]; then
  oc_nonce="OPENCODE-SELFTEST-$(date -u +%Y%m%dT%H%M%SZ)-$$-$RANDOM"
  model="${OPENCODE_SELFTEST_MODEL:-deepseek/deepseek-flash}"
  oc_config="$(jq -cn --arg n "$oc_nonce" '{agent:{selftest:{description:"privacy selftest",mode:"primary",prompt:("Reply with exactly: ok. Test nonce: "+$n)}}}')"
  if ! OPENCODE_CONFIG_CONTENT="$oc_config" timeout 90 opencode run --format json --agent selftest --model "$model" "Reply with ok. Test nonce: $oc_nonce" >"$TMP/opencode.json" 2>"$TMP/opencode.err"; then
    bad "OpenCode run failed for $model"
  elif ! oc_sid="$(jq -ser 'map(.sessionID | strings | select(length > 0)) | unique | select(length == 1) | first' "$TMP/opencode.json")"; then
    bad "unable to identify one OpenCode session"
  elif ! oc_provider="$(jq -ser --arg sid "$oc_sid" --arg model "$model" '
    map(select(.event == "model.dispatch" and .session == $sid
      and .guarded == true and .baseURLMatch == true
      and (.provider + "/" + .model) == $model))
    | last | .provider | strings | select(length > 0)
  ' "$LOG")"; then
    bad "no guarded dispatch for session $oc_sid and model $model in $LOG"
  elif [ -z "${PORTS[$oc_provider]:-}" ]; then
    bad "no bundled dashboard configured for dispatched provider $oc_provider"
  else
    oc_port="${PORTS[$oc_provider]}"
    if ! wait_nonce "$oc_port" "$oc_nonce" "$TMP/logs-oc.json"; then
      bad "OpenCode request nonce was not found in the $oc_provider proxy log"
    fi
  fi
  note "NOTE: --with-opencode checks OpenCode session, plugin route, and proxy receipt; response restoration remains manual."
fi

if [ "$fail" -eq 0 ]; then
  note "PASS: health, plugin, routes, proxy log, and masking checks (${providers})"
else
  note "Selftest failed; do not treat provider-bound traffic as verified."
  exit 1
fi
