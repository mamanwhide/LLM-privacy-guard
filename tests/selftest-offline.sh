#!/usr/bin/env bash
# Exercise the real self-test with a synthetic config, log, model, and dashboard.
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
export PRIVACY_OPENCODE_CONFIG="$fixture/opencode.jsonc"
export PRIVACY_LOG_DIR="$fixture/logs"
export OPENCODE_SELFTEST_MODEL="deepseek/test-model"
unset PRIVACY_TRAVEL_LOG
mkdir -p "$PRIVACY_LOG_DIR" "$fixture/bin"
printf '%s\n' '{"plugins":["./privacy/privacy-guard"]}' >"$PRIVACY_OPENCODE_CONFIG"
export PATH="$fixture/bin:$PATH"
export FIXTURE="$fixture"

cat >"$fixture/bin/opencode" <<'MOCK'
#!/usr/bin/env bash
set -eu
log="${PRIVACY_TRAVEL_LOG:-$PRIVACY_LOG_DIR/travel-log.jsonl}"
if [[ $1 == plugin && $2 == list ]]; then
  jq -nc '{event:"guard.route",provider:"deepseek",baseURL:"http://127.0.0.1:3000/openai/v1"}' >>"$log"
  jq -nc '{event:"guard.route",provider:"openai",baseURL:"http://127.0.0.1:3003/openai/v1"}' >>"$log"
  printf 'ID             VERSION  SOURCE\n'
  printf 'privacy-guard  local    /fixture/privacy/privacy-guard\n'
  exit
fi
if [[ $1 == debug ]]; then
  printf '%s\n' '[{"info":{"plugins":["./privacy/privacy-guard"]}}]'
  exit
fi
printf '%s' "${!#}" | awk '{print $NF}' >"$FIXTURE/open-code-marker"
event_session="session-1"
[[ $CASE != wrong-session ]] || event_session="session-2"
model="test-model"
[[ $CASE != wrong-model ]] || model="other"
jq -nc --arg sid "$event_session" --arg model "$model" '{event:"model.dispatch", session:$sid, provider:"deepseek", model:$model, guarded:true, baseURLMatch:true}' >"$log"
printf '%s\n' '{"sessionID":"session-1"}'
MOCK

cat >"$fixture/bin/curl" <<'MOCK'
#!/usr/bin/env bash
set -eu
for arg in "$@"; do
  case "$arg" in
    http://*) url="$arg" ;;
    @*) request="${arg#@}" ;;
  esac
done
port="${url#*127.0.0.1:}"
port="${port%%/*}"
case "$url" in
  */health)
    [[ $CASE != empty-health ]] || exit 7
    printf '%s\n' '{"status":"healthy"}' ;;
  */completions)
    jq -r '.messages[0].content | split(" ")[3]' "$request" >"$FIXTURE/marker-$port"
    printf '401' ;;
  */logs*)
    marker=$(cat "$FIXTURE/marker-$port")
    if [[ -f "$FIXTURE/open-code-marker" && $port == 3000 && $CASE != stale ]]; then
      marker=$(cat "$FIXTURE/open-code-marker")
    fi
    if [[ $CASE == labels-only ]]; then
      jq -nc --arg marker "$marker" '{logs:[{masked_content:($marker+" EMAIL_ADDRESS PHONE_NUMBER IP_ADDRESS CREDIT_CARD")}]}'
      exit
    fi
    jq -nc --arg marker "$marker" '{logs:[{masked_content:($marker+" [[EMAIL_ADDRESS_1]] [[PHONE_NUMBER_1]] [[IP_ADDRESS_1]] [[CREDIT_CARD_1]]")}]}'
    ;;
  *) exit 1 ;;
esac
MOCK
chmod +x "$fixture/bin/"{curl,opencode}

run_case() {
  export CASE="$1"
  local expected="$2" result=0
  rm -f "$fixture/open-code-marker"
  "$repo/selftest.sh" --providers openai,deepseek --with-opencode >"$fixture/output" 2>&1 || result=$?
  if [[ "$result" != "$expected" ]]; then
    cat "$fixture/output" >&2
    exit 1
  fi
}
run_case reordered 0
export PRIVACY_TRAVEL_LOG="$fixture/override.jsonl"
run_case override 0
run_case wrong-session 1
run_case wrong-model 1
run_case stale 1
run_case labels-only 1
run_case empty-health 1
printf 'Offline self-test regression cases passed.\n'
