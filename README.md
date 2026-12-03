# Privacy Guard for OpenCode

Layer privasi lokal untuk OpenCode: **secret/PII masking sebelum request mencapai provider LLM**, **reversible restoration** untuk response dan tool call, serta **travel log** observability. Semua nilai asli tetap di mesin lokal; provider hanya melihat placeholder.

## TL;DR

- Request OpenCode diarahkan ke **PasteGuard** lokal, bukan langsung ke provider.
- PasteGuard memasking secret/PII, meneruskan request ke provider, lalu me-restore placeholder di response (termasuk streaming tool call).
- Plugin `privacy-guard` memverifikasi route, mengarahkan `baseURL` provider, dan menulis travel log metadata-only.
- Dua route disediakan: DeepSeek (`:3000`) dan Experiential Labs (`:3001`).
- Tidak ada raw secret/PII di travel log. Data request ada di SQLite PasteGuard (masked preview) dan dashboard lokal.

```bash
# 1. Start guard (pilih salah satu)
~/.config/opencode/privacy/pasteguard/start.sh both
# atau: start.sh deepseek | start.sh experimental

# 2. Restart OpenCode, lalu cek
/privacy-status
# atau:
bash ~/.config/opencode/privacy/status.sh
```

Status yang diharapkan:

```text
PasteGuard :3000 healthy  -> https://api.deepseek.com
PasteGuard :3001 healthy  -> https://api.experientiallabs.ai/v1
deepseek     -> http://127.0.0.1:3000/openai/v1
experimental -> http://127.0.0.1:3001/openai/v1
```

## Status dan Kompatibilitas

- Diuji pada OpenCode `1.19.5`, PasteGuard `0.9.11`, Docker Compose `2.40.3`, Linux.
- Plugin memakai API plugin OpenCode 1.x (`@opencode-ai/plugin`, hook `config`, `chat.params`, `experimental.chat.messages.transform`, `tool.execute.before`, `tool.execute.after`).
- PasteGuard berjalan sebagai container lokal dan hanya bind ke `127.0.0.1`.

## Arsitektur

```text
┌──────────┐      ┌──────────────────────┐      ┌─────────────────────────┐      ┌──────────────────┐
│ OpenCode │ ───► │ privacy-guard plugin │ ───► │ PasteGuard :3000/:3001  │ ───► │ LLM provider     │
│ session  │      │ route + travel log   │      │ mask -> forward ->      │      │ DeepSeek /       │
│          │ ◄─── │                      │ ◄─── │ restore placeholders    │ ◄─── │ Experiential     │
└──────────┘      └──────────────────────┘      └─────────────────────────┘      └──────────────────┘
      │                       │                              │
      │                       ▼                              ▼
      │              travel-log.jsonl               dashboard + SQLite
      │              (types/counts only)             (masked preview)
      ▼
AGENTS.md + skill + agent + command (policy layer)
```

Tiga lapisan:

1. **Transport layer — PasteGuard.** Masking dan restoration sebenarnya terjadi di sini. Original value disimpan di memori proses untuk request tersebut; provider tidak pernah menerima nilai asli.
2. **Runtime layer — plugin `privacy-guard`.** Health-check route, verifikasi upstream via `/info`, rewrite `baseURL` provider, deteksi kategori data, dan travel log. Plugin **tidak** memasking isi context (agar tidak lossy di session history).
3. **Policy layer — `AGENTS.md`, skill, agent, command.** Aturan kapan harus masking, cara menangani evidence, dan cara audit.

## Lokasi Project

Core project (repo yang bisa di-push):

```text
~/.config/opencode/privacy/
```

File integrasi OpenCode berada di luar folder tersebut:

```text
~/.config/opencode/skill/privacy-guard/SKILL.md
~/.config/opencode/agent/privacy-auditor.md
~/.config/opencode/command/privacy-status.md
~/.config/opencode/AGENTS.md
~/.config/opencode/opencode.jsonc
```

Jangan push seluruh `~/.config/opencode/`: ada `node_modules`, skill lain, konfigurasi MCP, dan file lain yang tidak relevan. Push hanya folder `privacy/` ini.

Jangan pernah commit:

```text
pasteguard/data/          # SQLite request log, bisa berisi metadata sensitif
pasteguard/data/**/*.db
*.jsonl                   # travel log
.env
*.pem
*.key
*.ppk
```

`.gitignore` di repo ini sudah mengecualikan data tersebut.

## Struktur Repo

```text
privacy/
├── README.md
├── .gitignore
├── privacy-guard.ts                 # plugin OpenCode
├── status.sh                        # laporan status terminal
└── pasteguard/
    ├── config.deepseek.yaml         # upstream https://api.deepseek.com       (:3000)
    ├── config.yaml                  # upstream https://api.experientiallabs.ai (:3001)
    ├── docker-compose.yml           # dua service PasteGuard
    └── start.sh                     # start/stop/status + health check
```

## Alur Kerja

### 1. Startup OpenCode

1. OpenCode memuat `opencode.jsonc` dan plugin `./privacy/privacy-guard.ts`.
2. Plugin membaca route dari `PRIVACY_GUARD_ROUTES`:

   ```text
   deepseek=http://127.0.0.1:3000|api.deepseek.com
   experimental=http://127.0.0.1:3001|api.experientiallabs.ai
   ```

   Format: `providerID=pasteguardURL|expectedUpstreamHost`.

3. Untuk setiap route, plugin memanggil:
   - `GET <pasteguardURL>/health` — memastikan proxy + detector hidup.
   - `GET <pasteguardURL>/info` — memastikan `providers.openai.base_url` sesuai `expectedHost`.
4. Route yang sehat dan cocok akan di-rewrite:

   ```text
   provider.<id>.options.baseURL = <pasteguardURL>/openai/v1
   ```

5. Jika route tidak sehat atau upstream tidak cocok, provider dibiarkan langsung (fail-open) dan dicatat di travel log. Untuk fail-closed, set `PRIVACY_REQUIRE_GUARD=1`.

### 2. Request model

1. OpenCode memanggil `chat.params` — plugin mencatat sesi, provider, model, dan status guard; jika `PRIVACY_REQUIRE_GUARD=1` dan route mati, request diblokir.
2. OpenCode memanggil `experimental.chat.messages.transform` — plugin memindai seluruh context (user/tool/system/assistant), menghitung tipe secret/PII dan placeholder, lalu menulis event `context.outbound`.
3. HTTP request dikirim ke PasteGuard (karena `baseURL` sudah di-rewrite).
4. PasteGuard:
   - mendeteksi secret (`secrets_detection`) dan PII (`pii_detection`),
   - memasking menjadi placeholder `[[TYPE_N]]`,
   - meneruskan request ke upstream dengan header asli,
   - me-restore placeholder di response, termasuk argumen tool call.
5. Plugin mencatat `model.dispatch` dengan `guarded:true` dan `action:"delegated"`.

### 3. Tool execution

1. Model mengembalikan tool call. PasteGuard sudah me-restore argumen tool ke nilai asli sebelum OpenCode mengeksekusinya.
2. `tool.execute.before` memindai argumen untuk:
   - secret/PII (`detections`),
   - egress network (`network.hosts`),
   - akses file sensitif (`sensitiveFiles`: `.env`, private key, cloud credentials, browser artifacts, `.burp`, `.har`, dll).
3. Jika `PRIVACY_EGRESS=block` dan ada secret di command network, tool diblokir.
4. `tool.execute.after` memindai output tool; jika ada secret/PII, event `tool.after` dicatat (hanya tipe/count, bukan nilai).

### 4. Response dan restoration

- Response provider berisi placeholder.
- PasteGuard me-restore placeholder ke nilai asli sebelum response sampai ke OpenCode.
- Jadi session history lokal tetap berisi nilai asli, tetapi setiap request berikutnya akan dimasking ulang oleh PasteGuard. Ini membuat pendekatan **lossless** dan tahan restart, berbeda dengan plugin yang memasking session history secara lokal.

### 5. Observability

Dua log:

| Log | Lokasi | Isi |
|---|---|---|
| Travel log plugin | `~/.local/share/opencode/privacy/travel-log.jsonl` | provider/model, jumlah/byte message, tipe deteksi, placeholder, tool, egress host, status route |
| PasteGuard | `http://127.0.0.1:3000/dashboard`, `http://127.0.0.1:3001/dashboard`, `data/*/pasteguard.db` | request log, PII/secret yang terdeteksi, entity, latency, token usage, masked preview |

Travel log **tidak pernah** menyimpan nilai secret/PII. Hanya tipe, count, ukuran, dan destination.

## Fungsi dan Hook

### Plugin `privacy-guard.ts`

| Fungsi / konstanta | Tujuan |
|---|---|
| `truthy`, `numberFrom` | Parsing environment variable (boolean/number) dengan fallback. |
| `normalizeBase`, `hostOf` | Normalisasi URL PasteGuard dan ekstraksi host upstream. |
| `parseRouteSpecs` | Parsing `PRIVACY_GUARD_ROUTES` menjadi `{ provider, base, expectedHost }`. |
| `ensureLogDir`, `rotateLog`, `writeLog` | Membuat direktori log `0700`, rotasi 10 MB, append JSONL dengan permission `0600`. |
| `luhnValid` | Validasi nomor kartu kredit (Luhn) sebelum dihitung sebagai `CREDIT_CARD`. |
| `isPublicIpv4` | Filter IP publik; RFC1918/loopback/link-local/doc-range diabaikan. |
| `DETECTORS` | Kumpulan regex + validator untuk secret/PII/session. |
| `SECRET_KINDS` | Set tipe yang dianggap secret/session (untuk strict blocking). |
| `PLACEHOLDER_PATTERNS` | Deteksi placeholder PasteGuard, privacy-masking, redactor, dan shape stand-in. |
| `mergeCounts` | Menjumlahkan hasil scan dari banyak part. |
| `scanText` | Memindai satu string; menghasilkan `{ detections, truncated }` tanpa menyimpan nilai. |
| `scanPlaceholders` | Menghitung placeholder per keluarga. |
| `safeJson` | Serialisasi aman untuk args/tool output, dibatasi `PRIVACY_SCAN_MAX_CHARS`. |
| `redactUrl` | Menghapus userinfo/query dari URL sebelum masuk log. |
| `partTexts` | Generator teks dari part OpenCode: `text`, `state.input`, `state.output`, `state.error`, `prompt`, `files`. |
| `scanMessages` | Ringkasan context: roles, bytes, detections, placeholders, truncated. |
| `sessionFromMessages`, `providerFromMessages` | Mengambil `sessionID` dan `providerID` dari metadata message. |
| `hostsFromText` | Ekstraksi host dari URL/ssh/scp/rsync untuk audit egress. |
| `detectNetwork` | Menentukan apakah tool call melakukan network egress. |
| `detectSensitiveFiles` | Kategori file sensitif: `dotenv`, `private_key`, `ppk`, `cloud_credentials`, `browser_artifacts`, `pentest_artifacts`. |
| `fetchJson`, `inspectRoute` | Health-check + verifikasi upstream via `/health` dan `/info`. |
| `config` hook | Rewrite `provider.<id>.options.baseURL` ke PasteGuard untuk route sehat. |
| `chat.params` hook | Log `model.dispatch`; fail-closed jika `PRIVACY_REQUIRE_GUARD=1` dan route mati. |
| `experimental.chat.messages.transform` hook | Scan context sebelum dikirim; log `context.outbound`; strict blocking opsional. |
| `tool.execute.before` hook | Scan args, deteksi egress/file sensitif; block opsional via `PRIVACY_EGRESS=block`. |
| `tool.execute.after` hook | Scan output tool; log `tool.after` jika ada deteksi. |

### Detector yang tersedia

`OPENSSH_PRIVATE_KEY`, `PEM_PRIVATE_KEY`, `PPK_PRIVATE_KEY`, `API_KEY_AWS`, `AWS_SECRET_KEY`, `API_KEY_GITHUB`, `API_KEY_GITLAB`, `API_KEY_SLACK`, `API_KEY_STRIPE`, `API_KEY_ANTHROPIC`, `API_KEY_OPENAI`, `API_KEY_GOOGLE`, `API_KEY_NPM`, `API_KEY_PYPI`, `API_KEY_HUGGINGFACE`, `API_KEY_SENDGRID`, `JWT_TOKEN`, `BEARER_TOKEN`, `BASIC_AUTH`, `CONNECTION_STRING`, `AZURE_STORAGE_KEY`, `GCP_SERVICE_ACCOUNT`, `ENV_SECRET`, `COOKIE_HEADER`, `EMAIL_ADDRESS`, `PHONE_NUMBER`, `CREDIT_CARD`, `IPV4_PUBLIC`.

PasteGuard juga menjalankan GLiNER untuk `PERSON`, `LOCATION`, dan address, serta entity PII deterministik lain (`IBAN`, `VAT`, `CN_RESIDENT_ID`, dll).

### PasteGuard config

| File | Upstream | Port |
|---|---|---|
| `pasteguard/config.deepseek.yaml` | `https://api.deepseek.com` | `3000` |
| `pasteguard/config.yaml` | `https://api.experientiallabs.ai/v1` | `3001` |

Setting penting di kedua config:

- `mode: mask` — masking reversible (bukan route ke local LLM).
- `secrets_detection.action: mask` — ganti ke `block` untuk menolak request berisi secret.
- `secrets_detection.max_scan_chars: 0` — scan seluruh request.
- `scan_roles` di secrets dan PII mencakup `user`, `tool`, `function`, `mcp`, `system`, `developer`, `assistant` agar history assistant juga dimasking ulang.
- `pii_detection.detector_timeout: 180` — GLiNER CPU-bound; request ~100 KB bisa ~10 detik.
- `masking.allowlist` — literal yang tidak boleh dimasking (mis. `localhost`).
- `masking.denylist` — literal yang selalu dimasking, mis. nama client/project dengan `type: CLIENT_NAME`.
- `logging.driver: sqlite`, `retention_days: 30`, `log_masked_content: true`.
- `dashboard.enabled: true` — dashboard request log; port hanya bind ke `127.0.0.1`.

### Script

| Script | Fungsi |
|---|---|
| `pasteguard/start.sh` | `deepseek`, `experimental`, `both`, `stop`, `status`. Menjalankan compose dan polling `/health`. |
| `status.sh` | Menampilkan health kedua instance, upstream, route OpenCode, 20 event travel log terakhir, dan statistik PasteGuard. |

### Integrasi OpenCode (di luar repo)

| File | Fungsi |
|---|---|
| `~/.config/opencode/skill/privacy-guard/SKILL.md` | Skill: secret detection rules, PII, evidence hygiene, travel log, troubleshooting. |
| `~/.config/opencode/agent/privacy-auditor.md` | Subagent read-only untuk audit file/report/HAR/screenshot sebelum sharing. |
| `~/.config/opencode/command/privacy-status.md` | Command `/privacy-status` untuk menjalankan `status.sh` dan merangkum. |
| `~/.config/opencode/AGENTS.md` | Policy global yang dimuat setiap sesi. |
| `~/.config/opencode/opencode.jsonc` | Registrasi plugin: `"plugin": ["./privacy/privacy-guard.ts"]`. |

## Cara Menjalankan

### Prasyarat

- Linux dengan Docker + Docker Compose.
- OpenCode 1.x (`opencode --version`).
- Port `3000` dan `3001` bebas.
- RAM: masing-masing container PasteGuard ~1.8 GB; dua-duanya ~3.7 GB. Jika RAM terbatas, jalankan satu route saja.

### Instalasi

1. Letakkan folder ini di:

   ```text
   ~/.config/opencode/privacy/
   ```

2. Pastikan file integrasi OpenCode ada di path yang tercantum di atas.

3. Daftarkan plugin di `~/.config/opencode/opencode.jsonc`:

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugin": ["./privacy/privacy-guard.ts"],
     "provider": {
       "deepseek": {
         "options": { "baseURL": "https://api.deepseek.com" }
       },
       "experimental": {
         "options": { "baseURL": "https://api.experientiallabs.ai/v1" }
       }
     }
   }
   ```

   `provider.deepseek` perlu didefinisikan agar plugin bisa me-rewrite `baseURL`. Model bawaan tetap tersedia.

4. Start PasteGuard:

   ```bash
   ~/.config/opencode/privacy/pasteguard/start.sh both
   ```

5. Restart OpenCode. Config dan plugin dibaca saat startup.

6. Verifikasi:

   ```bash
   bash ~/.config/opencode/privacy/status.sh
   opencode debug config | jq '.provider | to_entries[] | select(.value.options.baseURL != null) | {provider:.key, baseURL:.value.options.baseURL}'
   ```

7. Uji masking tanpa memanggil provider:

   ```bash
   curl -sS -X POST http://127.0.0.1:3000/api/mask \
     -H 'content-type: application/json' \
     -d '{"text":"DB_PASSWORD=SuperSecret123 mail jane@client.example","detect":["pii","secrets"]}' | jq .
   ```

   Expected: `DB_PASSWORD=SuperSecret123,`, `admin@target.com`, dan `context` mapping lokal.

### Pemakaian harian

```bash
# Status lengkap
/privacy-status
bash ~/.config/opencode/privacy/status.sh

# Start/stop
~/.config/opencode/privacy/pasteguard/start.sh deepseek
~/.config/opencode/privacy/pasteguard/start.sh experimental
~/.config/opencode/privacy/pasteguard/start.sh both
~/.config/opencode/privacy/pasteguard/start.sh stop

# Audit evidence sebelum share
@privacy-auditor audit folder laporan ini
```

Skill `privacy-guard` akan dimuat saat topik menyentuh secret/PII/evidence. `AGENTS.md` memuat policy dasar setiap sesi.

### Environment Variables

| Variable | Default | Fungsi |
|---|---|---|
| `PRIVACY_GUARD_ROUTES` | `deepseek=http://127.0.0.1:3000|api.deepseek.com,experimental=http://127.0.0.1:3001|api.experientiallabs.ai` | Mapping provider → PasteGuard URL → expected upstream host. |
| `PASTEGUARD_PATH` | `/openai/v1` | Path provider OpenAI-compatible di PasteGuard. |
| `PRIVACY_GUARD_NO_ROUTE` | off | Audit-only; jangan rewrite `baseURL`. |
| `PRIVACY_GUARD_DISABLE` | off | Anggap guard disabled (tidak route, tidak strict-block). |
| `PRIVACY_REQUIRE_GUARD` | off | Fail-closed: blokir model call jika route provider mati. |
| `PRIVACY_STRICT` | off | Blokir outbound context berisi secret jika route tidak guarded. |
| `PRIVACY_EGRESS` | `log` | `log`, `block`, atau `off` untuk secret di command network. |
| `PRIVACY_TRAVEL_LOG` | `~/.local/share/opencode/privacy/travel-log.jsonl` | Override path travel log. |
| `PRIVACY_LOG_DIR` | `~/.local/share/opencode/privacy` | Override direktori log. |
| `PRIVACY_SCAN_MAX_CHARS` | `2000000` | Batas scan per teks. |
| `PRIVACY_SCAN_MAX_MATCHES` | `5000` | Batas match per tipe per scan. |
| `PASTEGUARD_HEALTH_TIMEOUT_MS` | `1500` | Timeout health/info check saat startup. |

Contoh mode ketat:

```bash
PRIVACY_REQUIRE_GUARD=1 PRIVACY_STRICT=1 PRIVACY_EGRESS=block opencode
```

Dengan `secrets_detection.action: block` di `config.yaml`, request yang mengandung secret akan ditolak PasteGuard dengan HTTP 400.

## Travel Log

File: `~/.local/share/opencode/privacy/travel-log.jsonl` (permission `0600`, rotasi 10 MB).

| Event | Kapan | Field penting |
|---|---|---|
| `guard.start` | Plugin dimuat | `routes[]` (`provider`, `base`, `ok`, `status`, `upstream`, `version`) |
| `guard.route` | Route sehat di-rewrite | `provider`, `baseURL`, `upstream` |
| `guard.route.skipped` | Route tidak sehat/provider tidak ada | `provider`, `reason` |
| `model.dispatch` | Sebelum request model | `provider`, `model`, `baseURL`, `guarded`, `route`, `action` |
| `context.outbound` | Sebelum context dikirim | `messages`, `roles`, `bytes`, `detections`, `placeholders`, `guarded`, `action` |
| `tool.before` | Sebelum tool dieksekusi | `tool`, `detections`, `network.hosts`, `sensitiveFiles` |
| `tool.after` | Setelah tool selesai | `tool`, `detections`, `bytes` |
| `tool.blocked` | Egress diblokir | `tool`, `hosts`, `detections`, `reason` |
| `context.blocked` | Strict mode memblokir context | `detections`, `reason` |
| `model.blocked` | Fail-closed memblokir model call | `provider`, `reason`, `status` |

Contoh query:

```bash
LOG=~/.local/share/opencode/privacy/travel-log.jsonl

# Event terakhir
tail -n 20 "$LOG" | jq -c .

# Request yang tidak ter-guard
jq -c 'select(.event=="model.dispatch" and .guarded!=true) | {ts,provider,model,action,route}' "$LOG"

# Agregasi tipe deteksi 24 jam
jq -s '[.[] | select(.ts >= (now-86400|todate)) | .detections // {} | to_entries[]] | group_by(.key) | map({type:.[0].key,count:(map(.value)|add)}) | sort_by(-.count)' "$LOG"
```

Catatan: `context.outbound` bisa menunjukkan `action:"unresolved"` pada request pertama sebuah sesi karena hook transform berjalan sebelum status provider diketahui; status otoritatif ada di `model.dispatch` setelahnya (`delegated`).

## Keamanan dan Privasi

- PasteGuard hanya listen di `127.0.0.1`; dashboard tidak terbuka ke jaringan.
- `pasteguard/data/` berisi SQLite request log dan **tidak boleh** di-commit. `.gitignore` sudah mengecualikannya.
- Travel log tidak menyimpan raw secret/PII; hanya tipe/count/size/destination.
- Jangan menaruh nama client nyata di repo publik. Isi `masking.denylist` secara lokal atau lewat config terpisah.
- Placeholder bersifat per-request. Jangan menyalin placeholder manual ke argumen tool; gunakan nilai lokal asli atau biarkan PasteGuard yang me-restore.
- Setelah engagement, rotasi kredensial yang sempat dibaca/dipakai dan bersihkan file sementara.
- PII detection (GLiNER) CPU-bound. Context sangat panjang bisa membuat request lambat; gunakan `/compact` atau sesi baru, atau set `pii_detection.enabled: false` untuk profil secrets-only.

## Troubleshooting

| Gejala | Penyebab / solusi |
|---|---|
| `guarded:false` / `unprotected` | PasteGuard mati, `/health` degraded, atau upstream `/info` tidak cocok. Cek `start.sh status`, `/health`, `/info`; restart OpenCode setelah guard hidup. |
| `route.skipped: provider_not_in_config` | Provider belum didefinisikan di `opencode.jsonc`; tambahkan blok `provider` dengan `options.baseURL`. |
| Provider 429 / insufficient credits | Bukan masalah guard; saldo/provider upstream. Cek log container. |
| Tool call menerima `[[...]]` | Placeholder berasal dari request lain atau dimasukkan manual. Jangan copy placeholder ke argumen tool. |
| Request lambat | PII GLiNER memindai context besar. `/compact`, sesi baru, atau nonaktifkan PII sementara. |
| Dashboard tidak bisa diakses | `dashboard.enabled: false` atau port bukan `127.0.0.1:3000/3001`. |
| Plugin tidak termuat | Pastikan path plugin benar di `opencode.jsonc`, `~/.config/opencode/node_modules/@opencode-ai/plugin` ada, dan restart OpenCode. |

## Referensi

- PasteGuard — <https://github.com/sgasser/pasteguard>
- PasteGuard docs — <https://pasteguard.com/docs>
- gitleaks — <https://github.com/gitleaks/gitleaks>
- TruffleHog — <https://github.com/trufflesecurity/trufflehog>
- Microsoft Presidio — <https://github.com/microsoft/presidio>
- OWASP LLM Top 10 (LLM06 Sensitive Information Disclosure) — <https://owasp.org/www-project-top-10-for-large-language-model-applications/>
- OpenTelemetry GenAI semantic conventions — <https://opentelemetry.io/docs/specs/semconv/gen-ai/>

## Lisensi

Plugin dan dokumentasi: MIT. Tambahkan file `LICENSE` sebelum publish jika ingin lisensi ini berlaku formal. PasteGuard memiliki lisensi Apache-2.0; lihat repo upstream untuk detail.
