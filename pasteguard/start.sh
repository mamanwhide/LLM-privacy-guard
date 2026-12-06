#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

TARGET="${1:-deepseek}"

case "$TARGET" in
  deepseek)
    SERVICE="pasteguard-deepseek"
    PORTS=(3000)
    ;;
  experimental)
    SERVICE="pasteguard-experimental"
    PORTS=(3001)
    ;;
  opencode)
    SERVICE="pasteguard-opencode"
    PORTS=(3002)
    ;;
  openai)
    SERVICE="pasteguard-openai"
    PORTS=(3003)
    ;;
  openrouter)
    SERVICE="pasteguard-openrouter"
    PORTS=(3004)
    ;;
  both)
    SERVICE=""
    PORTS=(3000 3001)
    ;;
  all)
    SERVICE=""
    PORTS=(3000 3001 3002 3003 3004)
    ;;
  stop)
    docker compose down
    exit 0
    ;;
  status)
    docker compose ps
    exit 0
    ;;
  *)
    echo "usage: $0 [deepseek|experimental|opencode|openai|openrouter|both|all|stop|status]" >&2
    exit 2
    ;;
esac

if [ -f "$PWD/render-config.py" ]; then
  python3 "$PWD/render-config.py" >/dev/null
fi

if [ -n "$SERVICE" ]; then
  case "$TARGET" in
    opencode|openai|openrouter)
      mkdir -p -m 0770 "data/$TARGET"
      ;;
  esac
  docker compose up -d --force-recreate "$SERVICE"
elif [ "$TARGET" = "both" ]; then
  docker compose up -d --force-recreate pasteguard-deepseek pasteguard-experimental
else
  docker compose up -d --force-recreate
fi

for PORT in "${PORTS[@]}"; do
  READY=0
  for _ in $(seq 1 120); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
      READY=1
      echo "PasteGuard healthy at http://127.0.0.1:${PORT}"
      curl -fsS "http://127.0.0.1:${PORT}/health" | jq . 2>/dev/null || true
      break
    fi
    sleep 1
  done
  if [ "$READY" -ne 1 ]; then
    echo "PasteGuard on port ${PORT} did not become healthy" >&2
    docker compose logs --tail=80 >&2 || true
    exit 1
  fi
done
