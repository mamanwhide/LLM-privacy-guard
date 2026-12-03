---
description: Check PasteGuard health, provider routing, travel-log events, blocked actions, and 24-hour detection counts, then summarize without exposing raw secrets or PII.
---

Run the privacy status runbook and summarize the result. Do not print raw secrets, credentials, cookies, tokens, PII, full prompts, or full request bodies.

## Steps

1. Run the status script:

   ```bash
   bash ~/.config/opencode/privacy/status.sh
   ```

2. Confirm both PasteGuard instances:
   - `:3000` healthy, `detector: up`, upstream `https://api.deepseek.com`.
   - `:3001` healthy, `detector: up`, upstream `https://api.experientiallabs.ai/v1`.
   - If unhealthy, report which route and check `docker compose logs pasteguard-*`.

3. Confirm OpenCode routing:

   ```bash
   opencode debug config | jq -r '.provider | to_entries[] | select(.value.options.baseURL != null) | "\(.key)\t\(.value.options.baseURL)"'
   ```

   Expected:

   ```text
   deepseek     http://127.0.0.1:3000/openai/v1
   experimental http://127.0.0.1:3001/openai/v1
   ```

4. Review the last 20 travel-log events:

   ```bash
   tail -n 20 ~/.local/share/opencode/privacy/travel-log.jsonl | jq -c .
   ```

   Focus on `model.dispatch` and `context.outbound`.

   - `model.dispatch` is authoritative for the actual provider request:
     - `guarded:true` + `action:"delegated"` = protected.
     - `guarded:false` + `action:"unprotected"` = not protected; stop.
     - `action:"unmapped"` = provider not in the route map; treat as unprotected.
   - `context.outbound` is a pre-dispatch summary:
     - `action:"unresolved"` on the first request of a new session is a logging limitation; check the following `model.dispatch`.
     - `guarded:false` / `unprotected` means the context was not guarded at that point.
   - Note `context.outbound` can contain detection counts from the entire context; these are not unique secrets.

5. Check blocked actions:

   ```bash
   LOG=~/.local/share/opencode/privacy/travel-log.jsonl
   jq -c 'select(.event=="tool.blocked" or .event=="context.blocked" or .event=="model.blocked") | {ts,event,provider,tool,reason,status}' "$LOG"
   ```

   If empty, state "no blocked events". If non-empty, summarize the reason and required action.

6. Aggregate detection types from the last 24 hours:

   ```bash
   LOG=~/.local/share/opencode/privacy/travel-log.jsonl
   SINCE=$(date -u -d '24 hours ago' +%Y-%m-%dT%H:%M:%SZ)
   jq -s --arg since "$SINCE" '
     [.[] | select(.ts >= $since) | .detections // {} | to_entries[]]
     | group_by(.key)
     | map({type: .[0].key, count: (map(.value) | add)})
     | sort_by(-.count)
   ' "$LOG"
   ```

   Explain that counts include repeated scans of the same context and possible false positives; they are not a unique-secret count.

7. Review PasteGuard request statistics:

   ```bash
   curl -fsS http://127.0.0.1:3000/dashboard/api/stats | jq '{total_requests,pii_requests,proxy_requests,requests_last_hour,entity_breakdown,mode}'
   curl -fsS http://127.0.0.1:3001/dashboard/api/stats | jq '{total_requests,pii_requests,proxy_requests,requests_last_hour,entity_breakdown,mode}'
   ```

   Report totals and entity breakdown; do not print masked request bodies.

## Summary format

Use this structure:

```markdown
# Privacy Guard Status

## Health
- PasteGuard :3000: healthy/degraded with upstream ...
- PasteGuard :3001: healthy/degraded with upstream ...

## Routing
- deepseek: ...
- experimental: ...

## Recent dispatches
- Last model.dispatch: delegated/unprotected/blocked
- Last context.outbound: delegated/unprotected/unresolved
- Note any unresolved logging artifacts separately from actual dispatch

## Blocked events
- None / list with reason

## Detections (24h)
| Type | Count |
|---|---:|
| ... | ... |

## PasteGuard stats
- Requests, PII requests, proxy requests, entity breakdown

## Action required
- If unguarded: start the correct route and restart OpenCode.
- If blocked: explain the trigger and how to proceed safely.
- If healthy: confirm no action needed.
```

## Failure handling

- If PasteGuard is down:
  - Run `~/.config/opencode/privacy/pasteguard/start.sh deepseek` (or `experimental`/`both`).
  - Restart OpenCode after the guard is healthy.
  - Until then, treat provider-bound data as unprotected.
- If a route is `provider_not_in_config`:
  - Add the provider block with `options.baseURL` in `opencode.jsonc`.
- If a provider returns 429/insufficient credits:
  - This is an upstream billing/quota issue, not a guard failure; report it separately.
- If `context.outbound` is `unresolved` but `model.dispatch` is `delegated`:
  - Report it as a logging timing artifact, not a leak.
- If `model.dispatch` is `unprotected`:
  - Stop; do not summarize it as success. Identify the provider and route, fix, and restart.

## Safety

- Never print raw values from any log or dashboard.
- Never include cookies, tokens, authorization headers, PII, or full URLs with query strings in the summary.
- Do not run destructive commands to "fix" the guard; use the documented start/stop scripts.
- Do not disable the guard to make the status look healthy.

## References

- OpenCode privacy-guard skill: `~/.config/opencode/skill/privacy-guard/SKILL.md`
- Travel log schema and troubleshooting in the skill.
- PasteGuard docs: <https://pasteguard.com/docs>
- OWASP LLM02:2025 (Sensitive Information Disclosure)
- NIST AI 600-1; ISO/IEC 27002:2022 8.15/8.16; NIST SP 800-92
