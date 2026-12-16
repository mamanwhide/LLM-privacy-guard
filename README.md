# Privacy Guard for OpenCode

Privacy Guard routes OpenCode model requests through a local PasteGuard proxy. PasteGuard replaces detected values with request-scoped placeholders before forwarding a request. It restores recognized placeholders in supported responses and tool-call arguments. Values outside the configured detection rules may reach the provider. Local session history and tool output retain their original content.

The plugin chooses and checks the route. PasteGuard performs the masking. The fast profile covers configured secret types and patterns for email addresses, phone numbers, IPv4 addresses, and common payment card formats. Add private domains and project identifiers to the local denylist. Detecting names and locations requires the semantic detector.

## Installation

The project records a Linux deployment with OpenCode 1.19.5, PasteGuard 0.9.11, and Docker Compose 2.40.3. The CLI requires Python 3.10 or later. The proxy startup script requires Python with PyYAML, Docker Compose, Bash, and curl. The verification scripts also use jq and GNU coreutils.

1. Place this repository at `~/.config/opencode/privacy`. Keep client-specific rules, SQLite databases, credentials, and travel logs outside version control.
2. Merge the plugin registration and provider settings from the example into the existing OpenCode configuration. Preserve other plugins, models, and MCP settings. [Configuration example](integrations/opencode.jsonc.example)
3. Install the policy, skill, agent, command, and optional CLI shortcut. Review existing entries first. These commands create new links and report a conflict if a destination already exists. Merge an existing global policy or back it up before replacing it.

   ```bash
   cd ~/.config/opencode
   mkdir -p skill agent command ~/.local/bin
   ln -sT ../privacy/integrations/skill/privacy-guard skill/privacy-guard
   ln -sT ../privacy/integrations/agent/privacy-auditor.md agent/privacy-auditor.md
   ln -sT ../privacy/integrations/command/privacy-status.md command/privacy-status.md
   ln -sT privacy/integrations/AGENTS.md AGENTS.md
   ln -sT ~/.config/opencode/privacy/privacy-ctl ~/.local/bin/privacy-ctl
   ```

4. Start the routes you use and restart OpenCode. For example, the following commands start DeepSeek and verify that route from the terminal.

   ```bash
   cd ~/.config/opencode/privacy
   ./pasteguard/start.sh deepseek
   # After restarting OpenCode
   ./selftest.sh --providers deepseek
   ```

Use `/privacy-status` inside the OpenCode TUI for an operator summary. From a terminal, run `~/.config/opencode/privacy/status.sh`. It probes all five bundled ports, so an intentionally stopped route appears unreachable.

## Bundled routes

Compose publishes each proxy on the host loopback interface. OpenCode connects to `http://127.0.0.1:<port>/openai/v1`. Each instance has its own upstream configuration, dashboard, and request database.

| Provider ID | Host port | Upstream base URL | Configuration |
|---|---:|---|---|
| `deepseek` | 3000 | `https://api.deepseek.com` | [config.deepseek.yaml](pasteguard/config.deepseek.yaml) |
| `experimental` | 3001 | `https://api.experientiallabs.ai/v1` | [config.yaml](pasteguard/config.yaml) |
| `opencode` | 3002 | `https://opencode.ai/inference/openai/v1` | [config.opencode.yaml](pasteguard/config.opencode.yaml) |
| `openai` | 3003 | `https://api.openai.com/v1` | [config.openai.yaml](pasteguard/config.openai.yaml) |
| `openrouter` | 3004 | `https://openrouter.ai/api/v1` | [config.openrouter.yaml](pasteguard/config.openrouter.yaml) |

`pasteguard/start.sh both` starts DeepSeek and Experiential Labs. `all` starts the five listed services. A provider ID starts one service, `status` lists containers, and `stop` takes down the Compose stack. Starting a target renders configuration and recreates the selected containers. Reserve the host ports for the routes you start. [Startup script](pasteguard/start.sh) · [Compose services](pasteguard/docker-compose.yml)

## Request lifecycle

| Stage | Component | Behavior |
|---|---|---|
| Startup | Plugin `config` hook | Writes the proxy base URL for every mapped provider, including routes that are down. |
| Dispatch | Plugin `chat.params` hook | Checks `/health`, the expected upstream host in `/info` when configured, and the provider base URL. A missing mapping, unhealthy route, missing rewrite, or URL mismatch raises an error and records `model.blocked`. |
| Context | Plugin message transform | Counts recognized patterns in message parts and records scan metadata. Provider state can still be unresolved when this hook runs. |
| Transport | PasteGuard | Applies configured rules to request content, forwards it upstream, and restores request-scoped placeholders in supported responses. Each subsequent request is scanned again. |
| Tool execution | Plugin before/after hooks | Classifies arguments, sensitive file references, and output. Optional egress blocking applies to recognized network calls with detected high-confidence secrets. |
| Evidence | Operator and OpenCode integrations | Review artifacts, minimize data, and irreversibly redact shared material. Keep original values and restoration mappings local. |

The local proxy preserves session history while supporting restoration in tool calls. Earlier design alternatives included session redactors (`opencode-warden`, `opencode-redactor`, and `opencode-privacy-masking`), external proxy or vault integrations (`opencode-cloakpipe` and `corp-gate`), and manual redaction. The selected design adds a Docker dependency, a service per configured upstream, and detector latency when semantic scanning is enabled. [Plugin implementation](privacy-guard.ts)

## Masking profiles and local rules

The fast profile enables secret scanning across user, tool, function, MCP, system, developer, and assistant roles. The proxy's `secrets_detection.max_scan_chars: 0` allows a full secret scan. Plugin telemetry has a separate per-text limit. The plugin's detector catalogue describes what it can observe. Each provider YAML defines what its proxy masks.

Put client-specific patterns in `pasteguard/denylist.local.yaml`. For example, this synthetic rule masks one domain:

```yaml
denylist:
  - pattern: "internal.example.test"
    type: INTERNAL_DOMAIN
```

Rerun the startup script for the affected routes. The renderer merges local rules with the tracked base configurations and generates `config.<provider>.runtime.yaml`. Compose mounts the generated file read-only. Local rules and generated files are ignored by Git. [Configuration renderer](pasteguard/render-config.py)

For semantic PII detection, enable `pii_detection.enabled` on the required route and mount `supervisord.with-detector.conf` there, or configure a reachable shared detector using `DETECTOR_URL`. The bundled fast profile uses `supervisord.nodetector.conf`, which runs a local health-only detector stub on port 5002. The stub satisfies PasteGuard startup checks without loading GLiNER, so the proxy does not exit and restart every startup timeout. Earlier local measurements were approximately 90–100 MiB per fast-profile container and over 1 GiB with the detector running. Measure memory and latency for your hardware and context size. Long histories can exceed the configured detector timeout. [Fast supervisor configuration](pasteguard/supervisord.nodetector.conf) · [Semantic supervisor configuration](pasteguard/supervisord.with-detector.conf)

## Verification

Run the self-test after configuration changes. Use synthetic data. The default test sends one request with an invalid credential per selected proxy. An upstream authentication error can still provide evidence that the proxy handled the test request.

```bash
cd ~/.config/opencode/privacy
./selftest.sh --providers deepseek,opencode
```

Read the three fields for **each** provider:

- **Health** requires a successful HTTP response and `status: healthy`. An empty `services` object is expected in the fast profile.
- **Route** compares the effective OpenCode configuration with the bundled loopback URL.
- **Canary** looks up this run's unique marker in the corresponding PasteGuard dashboard. The same preview must contain placeholders for the four synthetic PII values and omit the original values. This check covers the supplied samples. A passing result leaves other secret classes and semantic PII untested.

To exercise an actual OpenCode dispatch, choose an available model on a running bundled route. This optional step uses the configured provider account and can incur normal usage charges.

```bash
OPENCODE_SELFTEST_MODEL=deepseek/deepseek-flash \
  ./selftest.sh --providers deepseek --with-opencode
```

The optional check reads the session ID from OpenCode, matches a guarded `model.dispatch` for that session and provider/model, and looks for the request nonce in the dispatched provider's dashboard. The order of `--providers` controls the direct proxy tests. The model selects the OpenCode route. Both checks inspect the latest 20 dashboard entries, so high traffic or delayed log ingestion can cause a missing-entry failure. [Self-test](selftest.sh)

For manual restoration testing, ask the selected model to repeat a unique synthetic email. Verify the placeholder in the preview for that request and check that the local response contains the original test email. Test streaming tool-call restoration separately with a harmless local tool and synthetic arguments. For semantic profiles, also check detector readiness and test a synthetic name or location. For fail-closed behavior, test a stopped route and inspect `model.blocked.reason` in the travel log. The verification procedure does not require the optional `/api/mask` endpoint.

To run the offline CLI and self-test regression suites from this repository, use:

```bash
python3 -B -m unittest discover -s tests -p 'test_*.py'
bash tests/selftest-offline.sh
```

These tests use temporary configurations and simulated model and proxy responses.

## Operator controls

Run `privacy-ctl` from a terminal. Use its full path if `~/.local/bin` is outside your shell's search path. Restart OpenCode after enabling, disabling, or restoring configuration.

| Command | Effect |
|---|---|
| `privacy-ctl status` | Reads plugin registration and displays Compose status. Use `--dry-run` to read registration alone. |
| `privacy-ctl enable` | Validates the proposed edit, starts all bundled services, and registers the plugin. Use `--providers deepseek,opencode` for a subset or `--no-start` to edit registration only. |
| `privacy-ctl disable` | Removes every registration of the managed plugin and stops the stack. Use `--keep-containers` to keep the services running. |
| `privacy-ctl backup` | Creates a timestamped copy of the OpenCode configuration. |
| `privacy-ctl restore --from PATH` | Replaces the selected configuration with a backup. |

`--config PATH` selects a configuration file. The default is `~/.config/opencode/opencode.jsonc`, overridable with `PRIVACY_OPENCODE_CONFIG`. Use `--dry-run` to preview an edit. CLI status reports registration on disk. A running session continues using the plugin state loaded at startup.

The CLI resolves `./privacy/privacy-guard.ts` relative to the selected configuration and checks the top-level `plugin` array. Disabling saves the positions and options of matching registrations in per-configuration state under `${XDG_DATA_HOME:-~/.local/share}/opencode/privacy/`. Enabling restores them. Other plugins retain their relative order. Editing the array can normalize its formatting and remove comments inside it. The CLI accepts JSONC comments and trailing commas. [CLI](privacy-ctl) · [Configuration editor](privacy-ctl.py)

## Runtime settings

| Variable | Default | Purpose |
|---|---|---|
| `PRIVACY_GUARD_ROUTES` | Five bundled routes | Comma-separated route specifications, described below. |
| `PASTEGUARD_PATH` | `/openai/v1` | Default proxy request path. |
| `PASTEGUARD_HEALTH_TIMEOUT_MS` | `1500` | Startup probe timeout in milliseconds. |
| `PRIVACY_DISPATCH_HEALTH_TIMEOUT_MS` | `800` | Per-dispatch probe timeout in milliseconds. |
| `PRIVACY_STRICT` | Off | Blocks a context containing detected secrets when the transform cannot establish a guarded route. |
| `PRIVACY_EGRESS` | `log` | `log` records recognized network activity. `block` also rejects recognized calls carrying detected secrets. `off` skips network classification. Argument, file, and output observations still run. |
| `PRIVACY_SCAN_MAX_CHARS` | `2000000` | Maximum characters scanned per text by the plugin. |
| `PRIVACY_SCAN_MAX_MATCHES` | `5000` | Maximum matches counted per detector per text. |
| `PRIVACY_LOG_DIR` | `~/.local/share/opencode/privacy` | Default directory for the plugin travel log. |
| `PRIVACY_TRAVEL_LOG` | `travel-log.jsonl` in the log directory | Explicit log path. Takes precedence over the directory setting. |
| `PRIVACY_TRAVEL_LOG_MAX_BYTES` | `10485760` | Travel-log rotation threshold in bytes. |

Route entries have the form `provider=proxyBase|expectedUpstreamHost|path|protocol`. Supply the upstream host for verification. The default protocol is `openai`. The plugin also accepts `anthropic` when a matching proxy and path have been configured. Setting `PRIVACY_GUARD_ROUTES` replaces the default list. An unmapped provider is blocked while the plugin is loaded.

## Logs and troubleshooting

The plugin writes metadata to a JSON Lines travel log with mode `0600` and rotates it to `.1`. It records destinations, session identifiers, counts, types, sizes, and decisions. Treat those fields as sensitive operational metadata. The local dashboard is available at `http://127.0.0.1:<port>/dashboard`. Each route's SQLite database is stored in `pasteguard/data/<provider>/pasteguard.db`. The bundled retention is 30 days. With `log_masked_content: true`, a preview can retain information outside the detection rules.

### Dashboard UI

The dashboard is PasteGuard 0.9.11's upstream page, extended for this repository without rebuilding the image. Compose bind-mounts two files over the image source for every route:

- `pasteguard/dashboard/page.tsx` -> `/pasteguard/src/views/dashboard/page.tsx`
- `pasteguard/dashboard/dashboard.tsx` -> `/pasteguard/src/routes/dashboard.tsx`

The extension adds:

- A **full-width responsive layout** with a sticky top bar, responsive KPI cards, adaptive panel grid, and a master-detail workspace. On narrow screens the detail view becomes a full-screen drawer with a **Back to requests** button.
- **Window analysis** with `5m`, `15m`, `1h`, `6h`, `24h`, `7d`, and `All` (default) from the latest 1000 requests per instance. On mobile, the window controls and summary cards stay above the request workspace, while the detailed charts move below it.
- **Masked requests** count and percentage, **masked placeholders in the stored preview**, **entity/secret type counts**, error count, average scan time, and average latency.
- **Entity, secret, and placeholder breakdowns** for the selected window, plus a requests-versus-placeholders timeline.
- **Per-request detail panel** (the latest request is selected automatically): request metadata (source, provider, model, status, latency, scan time, tokens, user agent), **masked message preview with highlighted placeholders**, placeholder occurrences with example placeholder tokens, detected entity types, detected secret types, error message, and a copy-preview button.
- **Request list** rows show clear summary chips for detected entity/secret types, preview placeholder counts, and truncation state instead of a blank masked column. Includes search (`id`, `model`, `entity`, `secret`, `status`), a **Masked only** toggle, and selection highlighting.
- A **masked message truncation notice** when the 20,000-character preview cutoff hides placeholders; detected types from the full masking pass remain visible.
- A lightweight aggregation endpoint: `GET /dashboard/api/summary?window=<seconds>` (`0` = all). It reads up to 1000 rows and returns counts only.

Interpretation limits:

- Raw secret values are never stored or shown. The UI displays the stored masked preview, placeholder tokens, detected types, and counts only.
- `masked_content` is truncated by PasteGuard at 20,000 characters per request. Placeholder counts parsed from a truncated preview are partial; the page marks truncated requests and reports how many previews were truncated. Entity counts in the window panel are per-request counts; secret counts are recorded secret-type match counts.
- Window aggregates use the latest 1000 requests (the dashboard notes when the sample is capped). The request list shows the latest 100 requests.
- Grouping is **per time window and per request**. PasteGuard's request log schema does not store an OpenCode session ID, so per-session grouping requires adding a session identifier to the proxy log schema.
- Overrides are pinned to PasteGuard 0.9.11. If the upstream image is upgraded, re-check imports, routes, and the database schema in `dashboard.tsx` and `page.tsx`.

| Event | Operator interpretation |
|---|---|
| `guard.start`, `guard.route`, `guard.route.skipped` | Startup probes, provider rewrites, or an empty route map. |
| `model.dispatch` | The plugin accepted a dispatch. Inspect `session`, `provider`, `model`, `guarded`, and `baseURLMatch`. Proxy receipt and masking require the matching dashboard entry. |
| `model.blocked` | The plugin rejected a dispatch. Inspect `reason` and `status`. |
| `context.outbound`, `context.blocked` | Message scan summary or strict-mode rejection. The first summary in a session can be unresolved. Repeated scans can count the same value several times. |
| `tool.before`, `tool.after`, `tool.blocked` | Argument or output detections, file categories, observed destinations, or an egress rejection. |

```bash
log="${PRIVACY_TRAVEL_LOG:-${PRIVACY_LOG_DIR:-$HOME/.local/share/opencode/privacy}/travel-log.jsonl}"
jq -c 'select(.event == "model.blocked") | {ts, session, provider, reason, status}' "$log"
```

| Symptom | Check |
|---|---|
| `provider_not_in_route_map` | Add the provider and its expected upstream to the route map and restart OpenCode. |
| `guard_unavailable` | Inspect the route's `/health`, `/info`, and container status. Health is checked again on the next dispatch. |
| `provider_not_routed` or `route_mismatch` | Check plugin registration and the effective provider URL using `opencode debug config`. Restart after fixing the configuration. |
| Placeholder appears in a local tool argument | Confirm request-scoped restoration with a synthetic tool call. Avoid reusing placeholders across requests. |
| Slow requests or high container memory | Check the detector profile, context length, and container memory. Run only the routes you use. |
| Provider quota error | Check the upstream status and account quota independently of the proxy masking result. |

## Threat model and evidence handling

The proxy reduces disclosure of recognized sensitive data on model routes. The plugin observes tool calls that reach its hooks. Review OpenCode permissions and tool destinations separately, particularly for browsers, uploads, subprocesses, and MCP servers. A compromised host can read local history, process memory, previews, and logs.

| Risk | Responsible control |
|---|---|
| Prompt or tool output contains sensitive data | Operator minimizes context. PasteGuard masks detected values. The operator tests representative rules and reviews previews. |
| Prompt injection, excessive tool privileges, or poisoned context | OpenCode permissions and operator approval govern tool use. Validate external content, isolate memory, and review MCP and plugin provenance. |
| Local evidence or logs disclose identifiers | Restrict access, redact shared artifacts irreversibly, retain originals and hashes where required, and review the staged contents before publishing. |
| Provider retention or onward transfer | The organization evaluates provider terms, retention, subprocessors, and applicable agreements. |

If exposure is suspected, stop the affected activity, contain sharing, preserve relevant evidence, revoke or rotate affected credentials, and follow the engagement's notification and retention procedures. Record the cause and add a synthetic regression case. Use the policy for classification, the auditor for artifact review, and the skill for the detailed control mapping and evidence procedures. [Global policy](integrations/AGENTS.md) · [Privacy auditor](integrations/agent/privacy-auditor.md) · [Privacy skill and compliance mapping](integrations/skill/privacy-guard/SKILL.md#compliance-mapping) · [Status runbook](integrations/command/privacy-status.md)

## References

The project references Indonesia's Personal Data Protection Law No. 27/2022, Government Regulation No. 71/2019, BSSN Regulation No. 8/2020, SNI ISO/IEC 27001 and 27002, Ministerial Regulation No. 5/2020, and the BSSN KAMI Index. Consult the issuing authorities and the organization's compliance owner when applying these references.

- OWASP Top 10 for LLM Applications 2025 — <https://genai.owasp.org/llm-top-10/> (LLM01 Prompt Injection, LLM02 Sensitive Information Disclosure, LLM03 Supply Chain, LLM04 Data and Model Poisoning, LLM05 Improper Output Handling, LLM06 Excessive Agency, LLM07 System Prompt Leakage, LLM08 Vector and Embedding Weaknesses, LLM09 Misinformation, LLM10 Unbounded Consumption)
- OWASP Top 10 for Agentic Applications 2026 — <https://genai.owasp.org/top-10-for-agentic-applications-2026/>
- OWASP ASVS — <https://owasp.org/www-project-application-security-verification-standard/>
- OWASP WSTG — <https://owasp.org/www-project-web-security-testing-guide/>
- OWASP Logging Cheat Sheet — <https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html>
- NIST AI RMF 1.0 (AI 100-1) — <https://doi.org/10.6028/NIST.AI.100-1>
- NIST AI 600-1 Generative AI Profile — <https://doi.org/10.6028/NIST.AI.600-1>
- NIST Privacy Framework — <https://www.nist.gov/privacy-framework>
- NIST SP 800-53 Rev. 5 — <https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final>
- NIST SP 800-122 (PII) — <https://csrc.nist.gov/pubs/sp/800/122/final>
- NIST SP 800-188 (De-identification) — <https://csrc.nist.gov/pubs/sp/800/188/final>
- NIST SP 800-86 (Forensics) — <https://csrc.nist.gov/pubs/sp/800/86/final>
- NIST SP 800-92 (Log management) — <https://csrc.nist.gov/pubs/sp/800/92/final>
- NIST SP 800-88 (Media sanitization) — <https://csrc.nist.gov/pubs/sp/800/88/r1/final>
- NIST SP 800-38G (Format-Preserving Encryption) — <https://csrc.nist.gov/pubs/sp/800/38/g/final>
- NIST SP 800-115 (Security testing) — <https://csrc.nist.gov/pubs/sp/800/115/final>
- AICPA SOC 2 Trust Services Criteria — <https://www.aicpa-cima.com/topic/audit-assurance/audit-and-assurance-greater-than-soc-2>
- NIST CSF 2.0 — <https://www.nist.gov/cyberframework>
- ISO/IEC 42001:2023 — <https://www.iso.org/standard/81230.html>
- ISO/IEC 27001:2022 — <https://www.iso.org/standard/27001>
- ISO/IEC 27002:2022 — <https://www.iso.org/standard/75652.html>
- ISO/IEC 27701:2019 — <https://www.iso.org/standard/71670.html>
- ISO/IEC 27037:2012 — <https://www.iso.org/standard/44378.html>
- ISO/IEC 20889:2018 — <https://www.iso.org/standard/69373.html>
- ISO/IEC 27035 — <https://www.iso.org/standard/78973.html>
- GDPR — <https://gdpr-info.eu/>
- EU AI Act (Regulation (EU) 2024/1689) — <https://eur-lex.europa.eu/eli/reg/2024/1689/oj>
- PCI DSS 4.0.1 — <https://www.pcisecuritystandards.org/standards/pci-dss/>
- HIPAA Security Rule / de-identification — <https://www.hhs.gov/hipaa/for-professionals/security/index.html>
- UU PDP No. 27/2022 — <https://peraturan.bpk.go.id/Details/229798/uu-no-27-tahun-2022>
- MITRE ATLAS — <https://atlas.mitre.org/>
- OpenTelemetry GenAI semantic conventions — <https://github.com/open-telemetry/semantic-conventions-genai>
- CVSS v4.0 — <https://www.first.org/cvss/>
- PTES — <http://www.pentest-standard.org/>
- SLSA — <https://slsa.dev/>
- Sigstore — <https://www.sigstore.dev/>

### Tools and detection rules

- PasteGuard — <https://github.com/sgasser/pasteguard>
- PasteGuard docs — <https://pasteguard.com/docs>
- gitleaks — <https://github.com/gitleaks/gitleaks>
- TruffleHog — <https://github.com/trufflesecurity/trufflehog>
- detect-secrets — <https://github.com/Yelp/detect-secrets>
- secretlint — <https://github.com/secretlint/secretlint>
- Microsoft Presidio — <https://github.com/microsoft/presidio>
- Google Cloud DLP — <https://cloud.google.com/dlp>
- AWS Macie — <https://aws.amazon.com/macie/>

## License

The repository does not currently specify a license.
