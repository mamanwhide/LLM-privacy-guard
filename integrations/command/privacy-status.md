---
description: Check PasteGuard health, provider routing, travel-log events, blocked actions, and 24-hour detection counts, then summarize the local operator view without applying masking to it.
---

Run the privacy status runbook and summarize the result for the local operator. Masking/guarding applies only to the context window sent to the LLM provider; PasteGuard handles that egress and restores responses. Do not apply masking or redaction to the local report. Report health, routes, event actions, detection types/counts, and entity labels/counts as returned. The status script emits metadata only; do not dump raw request bodies, `Authorization`/`Cookie` headers, or secret values.

## Steps

1. Run the status script:

   ```bash
   bash ~/.config/opencode/privacy/status.sh
   ```

2. Confirm all five PasteGuard instances:
   - `:3000` healthy, upstream `https://api.deepseek.com`.
   - `:3001` healthy, upstream `https://api.experientiallabs.ai/v1`.
   - `:3002` healthy, upstream `https://opencode.ai/inference/openai/v1`.
   - `:3003` healthy, upstream `https://api.openai.com/v1`.
   - `:3004` healthy, upstream `https://openrouter.ai/api/v1`.
   - `services:{}` is normal in the fast profile (`pii_detection.enabled: false`); `detector: up` is required only when semantic PII is enabled.
   - If unhealthy, report which route and check `docker compose logs pasteguard-*`.

3. Confirm OpenCode routing:

   ```bash
   opencode debug config | jq -r '.provider | to_entries[] | select(.value.options.baseURL != null) | "\(.key)\t\(.value.options.baseURL)"'
   ```

   Expected:

   ```text
   deepseek     http://127.0.0.1:3000/openai/v1
   experimental http://127.0.0.1:3001/openai/v1
   opencode     http://127.0.0.1:3002/openai/v1
   openai       http://127.0.0.1:3003/openai/v1
   openrouter   http://127.0.0.1:3004/openai/v1
   ```

4. Review the last 20 travel-log events:

   ```bash
   tail -n 20 ~/.local/share/opencode/privacy/travel-log.jsonl | jq -c .
   ```

   Focus on `model.dispatch` and `context.outbound`.

   - `model.dispatch` is authoritative for the actual provider request:
     - `guarded:true` + `action:"delegated"` = protected.
     - `guarded:false` + `action:"unprotected"` = not protected; stop.
     - `action:"unmapped"` = provider not in the route map. This is **blocked** (`model.blocked`, reason `provider_not_in_route_map`); there is no env/option to allow unmapped egress.
   - `context.outbound` is a pre-dispatch summary:
     - `action:"unresolved"` on the first request of a new session is a logging limitation; check the following `model.dispatch`.
     - `guarded:false` / `unprotected` means the context was not guarded at that point.
     - Route health is re-checked per dispatch; a later `model.dispatch` may differ from the earlier `context.outbound`.
   - Note `context.outbound` can contain detection counts from the entire context; these are not unique secrets.

5. Check blocked actions:

   ```bash
   LOG=~/.local/share/opencode/privacy/travel-log.jsonl
   jq -c 'select(.event=="tool.blocked" or .event=="context.blocked" or .event=="model.blocked") | {ts,event,provider,tool,reason,status}' "$LOG"
   ```

   If empty, state "no blocked events". If non-empty, summarize the reason and required action. `provider_not_in_route_map` and `guard_unavailable` are fail-closed blocks, not leaks.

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
   curl -fsS http://127.0.0.1:3002/dashboard/api/stats | jq '{total_requests,pii_requests,proxy_requests,requests_last_hour,entity_breakdown,mode}'
   curl -fsS http://127.0.0.1:3003/dashboard/api/stats | jq '{total_requests,pii_requests,proxy_requests,requests_last_hour,entity_breakdown,mode}'
   curl -fsS http://127.0.0.1:3004/dashboard/api/stats | jq '{total_requests,pii_requests,proxy_requests,requests_last_hour,entity_breakdown,mode}'
   ```

   Report totals and entity breakdown as returned; do not print request bodies.

8. Check container memory:

   ```bash
   docker stats --no-stream --format '{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' | grep pasteguard
   ```

   Fast profile should be ~90–100 MiB per container. If a container approaches its limit or total memory is high, check whether it is running the detector (`supervisord.nodetector.conf` mount) and report the cause.

## Summary format

Use this structure:

```markdown
# Privacy Guard Status

## Health
- PasteGuard :3000: healthy/degraded with upstream ...
- PasteGuard :3001: healthy/degraded with upstream ...
- PasteGuard :3002: healthy/degraded with upstream ...
- PasteGuard :3003: healthy/degraded with upstream ...
- PasteGuard :3004: healthy/degraded with upstream ...

## Routing
- deepseek: ...
- experimental: ...
- opencode: ...
- openai: ...
- openrouter: ...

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
- Container memory: per instance and total; fast profile target ~90–100 MiB/container

## Action required
- If unguarded: start the correct route and restart OpenCode.
- If blocked: explain the trigger and how to proceed safely.
- If healthy: confirm no action needed.
```

## Failure handling

- If PasteGuard is down:
  - Run `~/.config/opencode/privacy/pasteguard/start.sh all` (or the specific route).
  - Restart OpenCode after the guard is healthy.
  - Until then, treat provider-bound data as unprotected.
- If `model.blocked` reason is `provider_not_routed`:
  - The provider is mapped but was not rewritten by the plugin `config` hook. Ensure the plugin is enabled in `opencode.jsonc` and restart OpenCode.
- If `model.blocked` reason is `provider_not_in_route_map`:
  - Add a route for that provider in `PRIVACY_GUARD_ROUTES` and a matching PasteGuard instance/config. There is no runtime bypass; the provider remains blocked until mapped.
- If `model.blocked` reason is `guard_unavailable`:
  - The provider is mapped but its PasteGuard route is unhealthy. Start/repair PasteGuard; mapped providers stay fail-closed with no bypass. Do not retry unmasked.
- If a provider returns 429/insufficient credits:
  - This is an upstream billing/quota issue, not a guard failure; report it separately.
- If `context.outbound` is `unresolved` but `model.dispatch` is `delegated`:
  - Report it as a logging timing artifact, not a leak.
- If `model.dispatch` is `unprotected`:
  - Stop; do not summarize it as success. Identify the provider and route, fix, and restart.

## Safety

- The status script emits metadata only (types, counts, paths, hosts). Report it as-is to the local operator; do not mask or redact the local view.
- Do not dump raw request bodies, `Authorization`/`Cookie` headers, or secret values. If a raw secret appears unexpectedly, stop, treat it as an incident, and rotate it.
- Redact secrets/PII only in artifacts that leave the machine (shared reports, tickets, commits, screenshots, HAR).
- Masking scope: PasteGuard masks the provider-bound request and restores the response; the local session, TUI, tool results, and status output stay lossless.
- Do not run destructive commands to "fix" the guard; use the documented start/stop scripts.
- Do not disable the guard to make the status look healthy.

## References

- OpenCode privacy-guard skill: `~/.config/opencode/skill/privacy-guard/SKILL.md`
- Travel log schema and troubleshooting in the skill.
- PasteGuard docs: <https://pasteguard.com/docs>
- OWASP LLM02:2025 (Sensitive Information Disclosure)
- NIST AI 600-1; ISO/IEC 27002:2022 8.15/8.16; NIST SP 800-92
