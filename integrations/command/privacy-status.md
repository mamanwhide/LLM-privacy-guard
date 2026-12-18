---
description: Check PasteGuard health, provider routing, travel-log events, blocked actions, and 24-hour detection counts, then summarize the local operator view without applying masking to it.
---

Run the privacy status runbook and summarize the result for the local operator. Masking/guarding applies only to the context window sent to the LLM provider; PasteGuard handles that egress and restores responses. Do not apply masking or redaction to the local report. Report health, routes, event actions, detection types/counts, and entity labels/counts as returned. The status script emits metadata only; do not dump raw request bodies, `Authorization`/`Cookie` headers, or secret values.

## Steps

1. Run the status script:

   ```bash
   bash ~/.config/opencode/privacy/status.sh
   ```

2. Check the bundled routes selected for this deployment. Record deliberately stopped routes as inactive.
   - `:3000` healthy, upstream `https://api.deepseek.com`.
   - `:3001` healthy, upstream `https://api.experientiallabs.ai/v1`.
   - `:3002` healthy, upstream `https://opencode.ai/inference/openai/v1`.
   - `:3003` healthy, upstream `https://api.openai.com/v1`.
   - `:3004` healthy, upstream `https://openrouter.ai/api/v1`.
   - `services:{}` is normal in the fast profile (`pii_detection.enabled: false`); `detector: up` is required only when semantic PII is enabled.
   - If unhealthy, report which route and check `docker compose logs pasteguard-*`.

3. Confirm OpenCode V2 plugin registration and routing:

   ```bash
   opencode plugin list
   LOG="${PRIVACY_TRAVEL_LOG:-${PRIVACY_LOG_DIR:-$HOME/.local/share/opencode/privacy}/travel-log.jsonl}"
   tail -n 200 "$LOG" | jq -c 'select(.event=="model.dispatch") | {ts,provider,model,kind,baseURL,expectedBaseURL,baseURLMatch,guarded,routed,action}' | tail -n 5
   ```

   Expected: `privacy-guard` is listed as a local plugin from the plugin directory; the latest `model.dispatch` has `baseURL` pointing at the route's PasteGuard URL, `baseURLMatch:true`, `guarded:true`, and `action:"delegated"`. If `opencode plugin list` does not list it, the V2 loader skipped the plugin (for example a `.ts` file path or legacy `plugin` key).

4. Review the last 20 travel-log events:

   ```bash
   LOG="${PRIVACY_TRAVEL_LOG:-${PRIVACY_LOG_DIR:-$HOME/.local/share/opencode/privacy}/travel-log.jsonl}"
   tail -n 20 "$LOG" | jq -c .
   ```

   Focus on `model.dispatch`, `model.blocked`, and `context.outbound`.

   - `model.dispatch` `guarded:true` means the plugin recognized the provider, the route passed health/upstream validation, and the effective `baseURL` matched the guard route (`baseURLMatch:true`). It is **not** proof that PasteGuard received the request or masked anything.
   - Verify proxy + masking separately: match the synthetic request nonce in the dispatched provider’s `/dashboard/api/logs` (`status_code`, `latency_ms`, `masked_content`, `entities`/`secrets_types`). `masked_content` must contain placeholders and no raw canary.
   - Blocked requests appear as `model.blocked` (reasons: `provider_not_in_route_map`, `guard_unavailable`, `provider_not_routed`, `route_mismatch`), not as `model.dispatch`.
   - `context.outbound` is a pre-dispatch summary; `action:"unresolved"` on the first request is a logging limitation. Counts can repeat and are not unique secrets.

5. Check blocked actions:

   ```bash
   LOG="${PRIVACY_TRAVEL_LOG:-${PRIVACY_LOG_DIR:-$HOME/.local/share/opencode/privacy}/travel-log.jsonl}"
   jq -c 'select(.event=="tool.blocked" or .event=="context.blocked" or .event=="model.blocked") | {ts,event,provider,tool,reason,status}' "$LOG"
   ```

   If empty, state "no blocked events". If non-empty, summarize the reason and required action. `provider_not_in_route_map`, `guard_unavailable`, `provider_not_routed`, and `route_mismatch` are fail-closed blocks, not leaks.

6. Aggregate detection types from the last 24 hours:

   ```bash
   LOG="${PRIVACY_TRAVEL_LOG:-${PRIVACY_LOG_DIR:-$HOME/.local/share/opencode/privacy}/travel-log.jsonl}"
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
- Last accepted model.dispatch: provider, model, session, and `baseURLMatch`
- Last context.outbound: delegated/unprotected/unresolved
- Note any unresolved logging artifacts separately from actual dispatch

## Proxy and masking evidence
- PasteGuard request log containing the same synthetic nonce: status_code, latency_ms
- masked_content/entities/secrets_types: placeholders present, raw canary absent
- Do not treat model.dispatch guarded:true as proxy/masking proof

## Blocked events
- None / list with reason (`provider_not_in_route_map`, `guard_unavailable`, `provider_not_routed`, `route_mismatch`)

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
  - Inspect `model.blocked.reason` for attempts on the unavailable route.
- If `model.blocked` reason is `provider_not_routed`:
  - The provider is mapped but the plugin's `model.request` hook did not rewrite the request URL. Ensure `opencode plugin list` lists `privacy-guard`, the config uses `"plugins"` with a directory path, and restart OpenCode.
- If `model.blocked` reason is `provider_not_in_route_map`:
  - Add a route for that provider in `PRIVACY_GUARD_ROUTES` and a matching PasteGuard instance/config. There is no runtime bypass; the provider remains blocked until mapped.
- If `model.blocked` reason is `route_mismatch`:
  - The actual model request URL does not match the guard route. Restart OpenCode; if it persists, inspect `opencode plugin list` and the latest `model.dispatch`/`model.blocked` events in the travel log.
- If `model.blocked` reason is `guard_unavailable`:
  - The provider is mapped but its PasteGuard route is unhealthy. Start/repair PasteGuard; mapped providers stay fail-closed with no bypass. Do not retry unmasked.
- If a provider returns 429/insufficient credits:
  - This is an upstream billing/quota issue, not a guard failure; report it separately.
- If `context.outbound` is `unresolved` but `model.dispatch` is `delegated`:
  - Report it as a logging timing artifact, not a leak.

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
