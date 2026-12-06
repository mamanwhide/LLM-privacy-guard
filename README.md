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

## Threat Model

| Ancaman | Contoh | Kontrol di sini | Referensi |
|---|---|---|---|
| Sensitive information disclosure | Token/customer record/private key masuk prompt | PasteGuard mask + placeholder reversible | OWASP LLM02:2025; NIST AI 600-1 |
| Data sensitif di tool output | `cat .env`, HTTP history, database dump, stack trace | Deteksi plugin + masking di boundary provider | OWASP LLM02/LLM05:2025 |
| Prompt injection / indirect injection | Web page/ticket menyuruh model mengeksfiltrasi secret | Tool allowlist, egress guard, approval, output handling | OWASP LLM01:2025; MITRE ATLAS |
| Excessive agency / tool misuse | Model menjalankan `curl` dengan token atau menghapus data | Least privilege, egress block, permission, sandbox | OWASP LLM06:2025; OWASP Agentic 2026 |
| System prompt leakage | Model membocorkan instruksi atau kredensial di prompt | Tanpa secret di system prompt, output filtering | OWASP LLM07:2025 |
| Sensitive data di log | Token mentah di travel log, debug log, CI output | Log metadata-only, redaksi, retensi | ISO/IEC 27002:2022 8.15/8.16; NIST SP 800-92 |
| Local artifact leak | Secret di report, screenshot, HAR, commit, ticket | Evidence hygiene, redaksi, `.gitignore`, review | ISO/IEC 27037; NIST SP 800-86; RFC 3227 |
| Provider retention / subprocessor | Aggregator menyimpan prompt atau memakai untuk training | DPA, zero-retention, local model untuk data Restricted | GDPR Art. 28/44-49; EU AI Act |
| Supply chain | MCP server/plugin/model/package berbahaya | Pinning, provenance, review, least privilege | OWASP LLM03:2025; SLSA/Sigstore/SBOM |
| Memory/context poisoning | Konten injeksi menetap di memory/RAG | Validasi sumber, isolasi context, review memory | OWASP LLM04:2025; OWASP Agentic 2026 |
| False sense of security | Menganggap regex sudah menangkap semua secret | Layered control, canary test, review manual | NIST AI RMF MEASURE/MANAGE |

## Keputusan Desain dan Alternatif yang Dievaluasi

Pendekatan yang dipilih adalah **proxy lokal + plugin routing/observability**, bukan plugin yang menimpa isi session.

| Alternatif | Kelebihan | Keterbatasan untuk kasus ini |
|---|---|---|
| **PasteGuard (dipilih)** | Reversible per request, restore response + tool-call, dashboard/SQLite, aktif dan teruji | Butuh Docker; GLiNER CPU-bound; satu upstream per instance |
| `opencode-warden` | Deteksi secret luas, audit, file blocking, evaluasi LLM | Versi terbaru untuk OpenCode 2.x (1.3.0 untuk 1.x); redaksi destruktif; restore tool-call tidak selengkap proxy |
| `opencode-redactor` | Zero dependency, token reversible, audit JSONL | Registry in-memory; restore terutama write/edit; lossy setelah restart |
| `opencode-privacy-masking` | Bidirectional, restore semua tool args, IP/hostname stand-in | Tidak ada audit/travel log; mapping tidak persisten |
| `opencode-cloakpipe` | Proxy/CloakPipe, restore argumen tool | Perlu service eksternal; menambah komponen |
| `corp-gate` | Vault + proxy multi-client, token `$${...}` | Stack Node/daemon terpisah; konfigurasi lebih besar |
| Redaction manual / regex saja | Sederhana | Tidak konsisten, tidak reversible, mudah bocor di tool-call/history |

Alasan utama memilih PasteGuard:

1. **Lossless local state** — session history, tool result, TUI, dan status operator tetap berisi nilai asli; masking dilakukan hanya pada request yang dikirim ke provider, bukan menimpa history lokal secara permanen.
2. **Restoration tool-call** — argumen tool dikembalikan ke nilai asli sebelum dieksekusi, jadi `bash`/`read`/`write` tetap berfungsi.
3. **Observability bawaan** — dashboard dan SQLite request log, ditambah travel log plugin yang metadata-only.
4. **Pemisahan tanggung jawab** — proxy memasking; plugin hanya memverifikasi route, mencatat, dan memblokir egress berisiko.

Trade-off yang diterima:

- Lima container PasteGuard: fast profile tanpa detector ~0,5 GB total; ~6,6 GB jika semua detector semantic aktif. Jalankan subset route atau satu shared detector jika RAM terbatas.
- Latensi deteksi PII (GLiNER) linear terhadap ukuran context; context sangat panjang bisa lambat.
- False positive PII mungkin terjadi; perlu allowlist/threshold tuning.
- Bergantung pada Docker dan kesehatan service; route yang mati harus terlihat di travel log.

## Lokasi Project

Repo yang bisa di-push:

```text
~/.config/opencode/privacy/
```

Semua komponen ada di dalam repo ini. File yang harus dibaca OpenCode dari lokasi live di-symlink **dari path OpenCode menuju file asli di repo** (bukan sebaliknya), sehingga repo tetap self-contained dan symlink tidak rusak saat di-clone.

Live symlink yang dipasang:

```text
~/.config/opencode/skill/privacy-guard       -> ../privacy/integrations/skill/privacy-guard
~/.config/opencode/agent/privacy-auditor.md  -> ../privacy/integrations/agent/privacy-auditor.md
~/.config/opencode/command/privacy-status.md -> ../privacy/integrations/command/privacy-status.md
~/.config/opencode/AGENTS.md                 -> privacy/integrations/AGENTS.md
```

`opencode.jsonc` tidak di-symlink karena berisi konfigurasi lain (MCP, provider, model). Gunakan `integrations/opencode.jsonc.example` sebagai referensi lalu merge manual.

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
├── integrations/
│   ├── AGENTS.md                    # policy global (live: ~/.config/opencode/AGENTS.md)
│   ├── opencode.jsonc.example       # contoh registrasi plugin + provider
│   ├── agent/
│   │   └── privacy-auditor.md       # subagent audit
│   ├── command/
│   │   └── privacy-status.md        # command /privacy-status
│   └── skill/
│       └── privacy-guard/
│           └── SKILL.md             # skill privacy-guard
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
   anthropic=http://127.0.0.1:3005|api.anthropic.com|/anthropic|anthropic
   ```

   Format: `providerID=pasteguardURL|expectedUpstreamHost|path|protocol`.
   `path` dan `protocol` opsional; default `path=/openai/v1`, `protocol=openai`.

3. Untuk setiap route, plugin memanggil:
   - `GET <pasteguardURL>/health` — memastikan proxy hidup. `services.detector` hanya wajib jika `pii_detection.enabled: true`.
   - `GET <pasteguardURL>/info` — memastikan `providers.<protocol>.base_url` sesuai `expectedHost`.
4. **Semua provider yang ter-mapping** di-rewrite ke PasteGuard, terlepas dari status health:

   ```text
   provider.<id>.options.baseURL = <pasteguardURL><path>
   ```

   Ini mencegah egress langsung jika PasteGuard sedang mati.
5. **Fail-closed tanpa bypass runtime.** Provider ter-mapping yang route-nya tidak sehat **diblokir** (`model.blocked`); provider yang tidak ter-mapping juga diblokir. Tidak ada env/opsi slash untuk fail-open. Enable/disable plugin hanya lewat operator CLI `privacy-ctl` dari terminal (mengubah config + restart), bukan dari sesi model.
6. `chat.params` memeriksa ulang `/health` + `/info` pada setiap dispatch (timeout `PRIVACY_DISPATCH_HEALTH_TIMEOUT_MS`, default 800 ms). Karena `baseURL` semua provider ter-mapping sudah diarahkan ke PasteGuard, route yang pulih langsung dilayani dan route yang turun diblokir tanpa egress langsung.

### 2. Request model

1. OpenCode memanggil `chat.params` — plugin memeriksa ulang kesehatan route, mencatat sesi/provider/model/status guard, dan memblokir request jika provider tidak ter-mapping atau route tidak sehat. `baseURL` provider ter-mapping sudah diarahkan ke PasteGuard oleh `config` hook.
2. OpenCode memanggil `experimental.chat.messages.transform` — plugin memindai seluruh context (user/tool/system/assistant), menghitung tipe secret/PII dan placeholder, lalu menulis event `context.outbound`.
3. HTTP request dikirim ke PasteGuard (karena `baseURL` sudah di-rewrite).
4. PasteGuard:
   - mendeteksi secret (`secrets_detection`), domain/denylist, dan PII terstruktur (email/phone/IP/card) via `masking.denylist`,
   - jika `pii_detection.enabled: true`, menambahkan semantic PII (nama/lokasi) via GLiNER,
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
| `parseRouteSpecs` | Parsing `PRIVACY_GUARD_ROUTES` menjadi `{ provider, base, expectedHost, path, protocol }`. |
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
| `fetchJson`, `inspectRoute` | Health-check + verifikasi upstream via `/health` dan `/info` (protocol-aware, paralel, timeout per-dispatch). |
| `config` hook | Rewrite `provider.<id>.options.baseURL` ke PasteGuard untuk **semua** provider ter-mapping (fail-closed), terlepas dari health saat startup. |
| `chat.params` hook | Health-check per dispatch; log `model.dispatch`; fail-closed untuk provider tak ter-mapping atau route mati. |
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
| `pasteguard/config.opencode.yaml` | `https://opencode.ai/inference/openai/v1` | `3002` |
| `pasteguard/config.openai.yaml` | `https://api.openai.com/v1` | `3003` |
| `pasteguard/config.openrouter.yaml` | `https://openrouter.ai/api/v1` | `3004` |
| `pasteguard/supervisord.nodetector.conf` | Fast profile; detector tidak dijalankan | — |
| `pasteguard/supervisord.with-detector.conf` | Semantic PII; detector GLiNER aktif | — |

Config yang di-commit tidak memuat nama/domain klien. Denylist spesifik engagement disimpan di `pasteguard/denylist.local.yaml` (gitignored); `start.sh` menjalankan `render-config.py` untuk menggabungkannya ke `config.<provider>.runtime.yaml` (gitignored) yang di-mount ke container. Jangan commit file local/runtime.

Setting penting di semua config:

- `mode: mask` — masking reversible (bukan route ke local LLM).
- `secrets_detection.action: mask` — ganti ke `block` untuk menolak request berisi secret.
- `secrets_detection.max_scan_chars: 0` — scan seluruh request.
- `scan_roles` di secrets dan PII mencakup `user`, `tool`, `function`, `mcp`, `system`, `developer`, `assistant` agar history assistant juga dimasking ulang.
- **Profil cepat (default):** `pii_detection.enabled: false` + regex `masking.denylist` untuk email/phone/IP/card/domain. Scan context 50 KB ~1 ms; tidak ada timeout GLiNER.
- **Profil semantic (opsional):** `pii_detection.enabled: true` menambahkan nama/lokasi via GLiNER. CPU-bound; 50 KB bisa puluhan detik dan 100 KB bisa menabrak `detector_timeout` 180 s. Aktifkan hanya untuk context kecil atau detector yang dipercepat/GPU.
- `masking.allowlist` — literal yang tidak boleh dimasking (mis. `localhost`).
- `masking.denylist` — literal yang selalu dimasking, mis. nama client/project dengan `type: CLIENT_NAME`.
- `logging.driver: sqlite`, `retention_days: 30`, `log_masked_content: true`.
- `dashboard.enabled: true` — dashboard request log; port hanya bind ke `127.0.0.1`.

### Script

| Script | Fungsi |
|---|---|
| `pasteguard/start.sh` | `deepseek`, `experimental`, `opencode`, `openai`, `openrouter`, `both`, `all`, `stop`, `status`. Render config, jalankan compose, polling `/health`. |
| `pasteguard/render-config.py` | Gabungkan config dasar + `denylist.local.yaml` (gitignored) menjadi `config.<provider>.runtime.yaml` (gitignored). |
| `privacy-ctl` | `enable`, `disable`, `status`, `backup`, `restore`; toggle plugin di `opencode.jsonc` + container. `--dry-run`, `--keep-containers`, `--config PATH`, `--from BACKUP`. |
| `status.sh` | Menampilkan health kelima instance, upstream, route OpenCode, 20 event travel log terakhir, statistik PasteGuard, dan memori container. |

### Integrasi OpenCode

| File di repo | Live path (symlink) | Fungsi |
|---|---|---|
| `integrations/skill/privacy-guard/SKILL.md` | `~/.config/opencode/skill/privacy-guard` | Skill: secret detection rules, PII, evidence hygiene, travel log, troubleshooting. |
| `integrations/agent/privacy-auditor.md` | `~/.config/opencode/agent/privacy-auditor.md` | Subagent read-only untuk audit file/report/HAR/screenshot sebelum sharing. |
| `integrations/command/privacy-status.md` | `~/.config/opencode/command/privacy-status.md` | Command `/privacy-status` untuk menjalankan `status.sh` dan merangkum. |
| `integrations/AGENTS.md` | `~/.config/opencode/AGENTS.md` | Policy global yang dimuat setiap sesi. |
| `integrations/opencode.jsonc.example` | — | Template registrasi plugin dan provider; merge manual ke `opencode.jsonc`. |

## Cara Menjalankan

### Prasyarat

- Linux dengan Docker + Docker Compose.
- OpenCode 1.x (`opencode --version`).
- Port `3000` dan `3001` bebas.
- RAM: fast profile tanpa detector ~80–100 MB/container (~0,5 GB untuk 5 container). Dengan detector semantic ~1,3–1,8 GB/container; gunakan satu shared detector atau aktifkan hanya pada route yang perlu.

### Instalasi

1. Letakkan folder ini di:

   ```text
   ~/.config/opencode/privacy/
   ```

2. Buat symlink dari path OpenCode ke file asli di repo. Backup dulu jika path tersebut sudah berisi konfigurasi lain:

   ```bash
   mkdir -p ~/.config/opencode/skill ~/.config/opencode/agent ~/.config/opencode/command

   rm -rf ~/.config/opencode/skill/privacy-guard
   ln -s ../privacy/integrations/skill/privacy-guard ~/.config/opencode/skill/privacy-guard

   ln -sfn ../privacy/integrations/agent/privacy-auditor.md ~/.config/opencode/agent/privacy-auditor.md
   ln -sfn ../privacy/integrations/command/privacy-status.md ~/.config/opencode/command/privacy-status.md
   ln -sfn privacy/integrations/AGENTS.md ~/.config/opencode/AGENTS.md
   ```

   Arah symlink sengaja dari **path OpenCode menuju repo**, bukan sebaliknya. Dengan begitu repo berisi file asli yang ikut ter-push, dan OpenCode tetap membaca path standarnya.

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
~/.config/opencode/privacy/pasteguard/start.sh opencode  # OpenCode Zen / big-pickle, port 3002
~/.config/opencode/privacy/pasteguard/start.sh both
~/.config/opencode/privacy/pasteguard/start.sh stop

# Audit evidence sebelum share
@privacy-auditor audit folder laporan ini
```

Skill `privacy-guard` akan dimuat saat topik menyentuh secret/PII/evidence. `AGENTS.md` memuat policy dasar setiap sesi.

### Environment Variables

| Variable | Default | Fungsi |
|---|---|---|
| `PRIVACY_GUARD_ROUTES` | `deepseek=http://127.0.0.1:3000|api.deepseek.com,experimental=http://127.0.0.1:3001|api.experientiallabs.ai,opencode=http://127.0.0.1:3002|opencode.ai,openai=http://127.0.0.1:3003|api.openai.com,openrouter=http://127.0.0.1:3004|openrouter.ai` | Mapping `provider=base|expectedHost|path|protocol`; path/protocol opsional. |
| `PASTEGUARD_PATH` | `/openai/v1` | Path default jika route tidak menentukan `path`. |
| `PRIVACY_DISPATCH_HEALTH_TIMEOUT_MS` | `800` | Timeout health+info per dispatch. |
| `PRIVACY_STRICT` | off | Blokir outbound context berisi secret jika route tidak guarded. |
| `PRIVACY_EGRESS` | `log` | `log`, `block`, atau `off` untuk secret di command network. |
| `PRIVACY_TRAVEL_LOG` | `~/.local/share/opencode/privacy/travel-log.jsonl` | Override path travel log. |
| `PRIVACY_LOG_DIR` | `~/.local/share/opencode/privacy` | Override direktori log. |
| `PRIVACY_SCAN_MAX_CHARS` | `2000000` | Batas scan per teks. |
| `PRIVACY_SCAN_MAX_MATCHES` | `5000` | Batas match per tipe per scan. |
| `PASTEGUARD_HEALTH_TIMEOUT_MS` | `1500` | Timeout health/info check saat startup. |

Tidak ada env atau opsi runtime/slash untuk mematikan plugin. `PRIVACY_GUARD_ROUTES` hanya mengubah mapping provider; provider yang tidak dipetakan diblokir, bukan diizinkan unmasked. Enable/disable plugin dilakukan operator lewat `privacy-ctl` dari terminal, lalu restart OpenCode.

Contoh mode ketat:

```bash
PRIVACY_STRICT=1 PRIVACY_EGRESS=block opencode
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

## Pemetaan Standar dan Kepatuhan

Ini adalah titik awal, bukan sertifikasi. Validasi dengan legal/compliance dan auditor yang berwenang.

| Framework / standar | Area kontrol | Peran setup ini | Gap / tindakan |
|---|---|---|---|
| GDPR (EU 2016/679) Art. 5, 25, 32, 33/34, 35 | Minimization, privacy by design, security, breach, DPIA | Masking provider-bound, log, klasifikasi data | DPA, retensi, DPIA, dasar hukum, proses breach |
| EU AI Act (Regulation (EU) 2024/1689) | Risk management, data governance, logging, transparency, human oversight | Masking lokal, travel log, approval gate | Klasifikasi risiko, conformity assessment, dokumentasi teknis |
| ISO/IEC 42001:2023 | AI management system | Policy, role, monitoring, incident handling | Scope AIMS, risk register, audit internal |
| ISO/IEC 27001:2022 / 27002:2022 | 5.34 privacy, 8.10 deletion, 8.11 masking, 8.12 DLP, 8.15 logging, 8.16 monitoring, 8.33 test data | Masking, logging, evidence hygiene | Scope ISMS, risk treatment, supplier management |
| ISO/IEC 27701:2019 | PII controller/processor | Klasifikasi, masking, retensi | PIA, records of processing |
| NIST AI RMF 1.0 (AI 100-1) | GOVERN, MAP, MEASURE, MANAGE | Policy, threat model, test, monitoring | Risk register formal, pengukuran kontinu |
| NIST AI 600-1 | Generative AI risks (data privacy, security, information integrity) | Masking, logging, human review | Evaluasi model/provider, program red-team |
| NIST SP 800-53 Rev. 5 | AC-4, AU-2/3/9, SC-7/8/28, SI-12, PT-2..5, PM-25, IR-4/6 | Egress control, logging, retensi, incident | Baseline kontrol dan assessment formal |
| NIST SP 800-122 | PII confidentiality | Klasifikasi, minimisasi, masking | PII inventory dan impact assessment |
| NIST SP 800-188 / ISO/IEC 20889:2018 | De-identification | Pseudonymization/redaction | Re-identification risk assessment |
| NIST SP 800-86 / ISO/IEC 27037:2012 / RFC 3227 | Digital evidence | Chain of custody, hashing, preservation | SOP evidence dan storage formal |
| PCI DSS 4.0.1 Req 3, 4, 10 | PAN protection, transmission, logging | PAN masking, egress control, log review | CDE scope, key management, validasi QSA |
| HIPAA 45 CFR 164.514, 164.312, 164.502(b) | De-identification, technical safeguards, minimum necessary | PHI masking, akses, minimisasi | BAA, risk analysis, audit control |
| UU PDP No. 27/2022 | Perlindungan data pribadi, keamanan, breach notification | Klasifikasi, masking, logging | Dasar hukum, DPO, prosedur notifikasi |
| SOC 2 (Security, Confidentiality, Privacy) | CC6, CC7, P series | Logical access, monitoring, retensi | Pengumpulan evidence dan mapping auditor |
| OWASP LLM Top 10 2025 | LLM01, LLM02, LLM05, LLM06, LLM07 | Kontrol injeksi/eksfiltrasi, masking, output handling, agency limit | Testing model-level dan runtime detection |
| OWASP Agentic Top 10 2026 | Goal hijack, tool misuse, privilege abuse, memory poisoning, inter-agent | Tool allowlist, egress guard, approval, logging | Threat model agent dan red-team |
| MITRE ATLAS | Adversarial ML techniques | Threat-informed testing | Deteksi spesifik teknik |
| NIST CSF 2.0 | Govern, Identify, Protect, Detect, Respond, Recover | Policy, kontrol, logging, incident | Maturity assessment program |

## Batasan dan Residual Risk

- **Local compromise.** Jika host/akun pengguna sudah dikompromikan, masking tidak melindungi nilai asli di memori, session history, atau SQLite.
- **Provider retention.** Masking mengurangi data yang dikirim, tetapi provider tetap menerima metadata, struktur prompt, dan pola. DPA/zero-retention tetap diperlukan.
- **Semantic PII.** GLiNER dapat melewatkan nama/alamat yang tidak umum atau salah klasifikasi; regex tidak mendeteksi nama.
- **False positive/negative.** Regex bisa salah menandai kode/hash sebagai secret, atau melewatkan format baru. Gunakan test corpus dan review.
- **Tool blind spots.** Tool yang tidak melalui `tool.execute.*` (mis. proses eksternal, browser extension, MCP khusus) bisa tidak terpantau plugin; proxy tetap melindungi provider bila request melewatinya.
- **Non-LLM egress.** Plugin tidak memblokir semua exfiltrasi (mis. upload file, DNS, email) kecuali diaktifkan aturan tambahan.
- **Performance.** PII detection menambah latensi; context panjang bisa sangat lambat. Gunakan `/compact`/sesi baru.
- **Dashboard content.** Dashboard menyimpan masked preview; tetap batasi akses dan retensi.
- **Log integrity.** Travel log lokal bisa dimodifikasi oleh pemilik mesin; untuk bukti formal gunakan hashing, akses terbatas, dan penyimpanan terpisah.
- **Bukan pengganti kontrol organisasi.** Ini kontrol teknis; bukan pengganti DPA, DPIA, ISO certification, atau legal review.

## Optimasi Memori

Image PasteGuard membawa GLiNER detector yang dijalankan oleh `supervisord` secara default, bahkan ketika `pii_detection.enabled: false`. Detector inilah sumber utama memori (~1,3–1,5 GB per container).

- **Fast profile (default):** compose me-mount `supervisord.nodetector.conf`, sehingga hanya proses PasteGuard yang berjalan. Hasil ukur: ~90–100 MiB per container; 5 container ~0,5 GB total (sebelumnya ~1,5 GB/container, ~7 GB total).
- **Semantic PII:** ganti mount menjadi `supervisord.with-detector.conf` dan set `pii_detection.enabled: true` hanya pada route yang benar-benar perlu. Jangan menjalankan kelima container dengan detector.
- **Shared detector (disarankan untuk semantic PII):** jalankan satu service detector (image yang sama, command `uvicorn detector.app:app --host 0.0.0.0 --port 5002`), lalu set `DETECTOR_URL=http://detector:5002` pada PasteGuard yang membutuhkan semantic PII. Ini menghindari duplikasi model GLiNER.
- **Monitoring:** `docker stats --no-stream`, `status.sh`, dashboard `/health`; tetapkan alert jika memory container >80% limit. `mem_limit` dapat ditambahkan sebagai guardrail, tetapi jangan terlalu kecil jika semantic PII diaktifkan.
- **Capacity management:** dokumentasikan baseline RAM, limit, dan alert; ini bagian dari kontrol kapasitas dan ketersediaan sistem.

## Test Plan

Test data harus sintetis. Jangan memakai secret produksi.

1. **Canary secret:** `/api/mask` mengganti fake AWS key/GitHub token/private key menjadi placeholder; raw value tidak ada di output.
2. **Canary PII:** fake email/phone/IP/credit card terdeteksi via denylist dan dimasking. Nama/lokasi hanya jika `pii_detection.enabled: true`.
3. **False-positive corpus:** kode, UUID, SHA-256, semver, timestamp, RFC1918 IP, public IP, path, base64 non-secret.
4. **End-to-end:** sesi OpenCode baru menghasilkan `model.dispatch` `guarded:true`, `action:"delegated"`.
5. **Restore:** response placeholder dikembalikan ke nilai lokal; tool-call args dieksekusi dengan nilai asli.
6. **Fail-closed:** PasteGuard mati => model call diblokir; tidak ada env/opsi bypass.
7. **Egress block:** `PRIVACY_EGRESS=block` + fake secret di `curl` => `tool.blocked`.
8. **Strict context:** `PRIVACY_STRICT=1` + route mati + secret di context => `context.blocked`.
9. **Rotation:** rotasi credential test; nilai lama tidak muncul di log/artifact.
10. **Performance:** profil cepat 50 KB ≈ <1 s scan. Jika semantic PII aktif, ukur 10/50/100 KB dan dokumentasikan timeout; jangan pakai semantic untuk context besar.

## Runbook Operasional

### Start / stop / status

```bash
~/.config/opencode/privacy/pasteguard/start.sh all
~/.config/opencode/privacy/pasteguard/start.sh both
~/.config/opencode/privacy/pasteguard/start.sh deepseek
~/.config/opencode/privacy/pasteguard/start.sh experimental
~/.config/opencode/privacy/pasteguard/start.sh opencode  # OpenCode Zen / big-pickle, port 3002
~/.config/opencode/privacy/pasteguard/start.sh openai    # OpenAI, port 3003
~/.config/opencode/privacy/pasteguard/start.sh openrouter # OpenRouter, port 3004
~/.config/opencode/privacy/pasteguard/start.sh stop
~/.config/opencode/privacy/pasteguard/start.sh status
```

### Enable / disable plugin (operator)

Jalankan dari terminal **di luar OpenCode**. Slash command tidak bisa dipakai untuk mematikan guard yang menggerbangi model call itu sendiri.

```bash
privacy-ctl status
privacy-ctl disable                 # hapus plugin dari opencode.jsonc + stop container
privacy-ctl disable --keep-containers
privacy-ctl enable                  # start semua PasteGuard + pasang plugin kembali
privacy-ctl backup                  # backup timestamped opencode.jsonc
privacy-ctl restore --from <backup> # restore file config tertentu
privacy-ctl disable --dry-run       # preview tanpa mengubah file/container
```

- `disable` hanya mengubah array `plugin` dan tidak menulis ulang setting lain; round-trip `disable` → `enable` menghasilkan file yang sama (sudah diuji).
- `enable` memulai semua instance lalu memasang plugin kembali.
- Restart OpenCode setelah `enable`/`disable`/`restore`; selama sesi lama masih berjalan, plugin yang sudah termuat tetap aktif.
- Jika container dihentikan saat sesi berjalan, sesi tersebut akan fail-closed sampai OpenCode di-restart.
- `backup`/`restore` berguna jika ada perubahan config lain yang ingin dikembalikan persis.

### Perubahan konfigurasi

- Edit config/plugin/skill di repo `~/.config/opencode/privacy/`.
- Restart PasteGuard jika config PasteGuard berubah.
- Restart OpenCode jika plugin, `opencode.jsonc`, atau skill berubah dan belum termuat.
- Verifikasi ulang dengan `/privacy-status` dan `opencode debug config`.

### Rotasi credential

1. Identifikasi credential yang terpapar/dipakai.
2. Rotasi di provider/cloud/CI.
3. Invalidasi session/token lama.
4. Perbarui secret store/file dengan permission `0600`.
5. Re-scan artifact dan travel log.

### Insiden dugaan kebocoran

1. Stop sesi/route/tool.
2. Revoke credential dan hapus artifact dari lokasi sharing.
3. Preserve travel log, PasteGuard log, timestamp; hash evidence.
4. Assess provider/account/retention/training exposure.
5. Rotate dan invalidate.
6. Notify sesuai kontrak/hukum (GDPR Art. 33/34, UU PDP).
7. Root cause dan regression test; update rules.

### Retensi dan pemusnahan

- Travel log: rotasi 10 MB; simpan sesuai kebutuhan engagement.
- PasteGuard: `retention_days` (default 30), sesuaikan dengan kontrak.
- Evidence: ikuti retention client; hapus salinan sementara; sanitasi media (NIST SP 800-88).

## Keamanan dan Privasi

- PasteGuard hanya listen di `127.0.0.1`; dashboard tidak terbuka ke jaringan.
- `pasteguard/data/` berisi SQLite request log dan **tidak boleh** di-commit. `.gitignore` sudah mengecualikannya.
- Travel log tidak menyimpan raw secret/PII; hanya tipe/count/size/destination.
- Jangan menaruh nama client nyata di repo publik. Isi `masking.denylist` secara lokal atau lewat config terpisah.
- Placeholder bersifat per-request. Jangan menyalin placeholder manual ke argumen tool; gunakan nilai lokal asli atau biarkan PasteGuard yang me-restore.
- Setelah engagement, rotasi kredensial yang sempat dibaca/dipakai dan bersihkan file sementara.
- Profil cepat (default) memakai `pii_detection.enabled: false` + regex denylist; semantic PII (nama/lokasi) tidak dimask. Jika semantic PII diperlukan, aktifkan `pii_detection.enabled: true` hanya untuk context kecil atau detector GPU; jika tidak, request 50–100 KB bisa lambat/timeout.

## Troubleshooting

| Gejala | Penyebab / solusi |
|---|---|
| `guarded:false` / `unprotected` | PasteGuard mati, `/health` degraded, atau upstream `/info` tidak cocok. Cek `start.sh status`, `/health`, `/info`; restart OpenCode setelah guard hidup. |
| `provider_not_routed` | Provider ter-mapping tetapi tidak berhasil di-rewrite oleh `config` hook. Pastikan plugin termuat dan restart OpenCode. |
| Provider 429 / insufficient credits | Bukan masalah guard; saldo/provider upstream. Cek log container. |
| Tool call menerima `[[...]]` | Placeholder berasal dari request lain atau dimasukkan manual. Jangan copy placeholder ke argumen tool. |
| Request lambat | Cek `pii_detection.enabled`. Profil cepat harus `false`; jika `true`, GLiNER memindai context besar. `/compact`, sesi baru, atau kembali ke profil cepat. |
| `/health` `services:{}` | Normal pada profil cepat (`pii_detection.enabled: false`); detector tidak dipanggil. `status: healthy` sudah cukup. |
| Dashboard tidak bisa diakses | `dashboard.enabled: false` atau port bukan `127.0.0.1:3000/3001/3002/3003/3004`. |
| Plugin tidak termuat | Pastikan path plugin benar di `opencode.jsonc`, `~/.config/opencode/node_modules/@opencode-ai/plugin` ada, dan restart OpenCode. |

## Referensi

### Referensi nasional (Indonesia)

- **UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi** — data minimization, keamanan pemrosesan, dan notifikasi insiden.
- **PP No. 71 Tahun 2019 tentang Penyelenggaraan Sistem dan Transaksi Elektronik** — kewajiban penyelenggara sistem elektronik untuk menjaga kerahasiaan, integritas, ketersediaan, dan akuntabilitas.
- **Peraturan BSSN No. 8 Tahun 2020 tentang Sistem Pengamanan dalam Penyelenggaraan Sistem Elektronik** — tata kelola keamanan, penilaian risiko, audit, dan penanganan insiden.
- **SNI ISO/IEC 27001:2022 dan SNI ISO/IEC 27002:2022** — sistem manajemen keamanan informasi; relevan Annex A 8.6 (capacity management), 8.9 (configuration management), 8.15 (logging), 8.16 (monitoring).
- **Peraturan Menteri Kominfo No. 5 Tahun 2020 tentang Penyelenggara Sistem Elektronik Lingkup Privat** — kewajiban penyelenggara sistem elektronik lingkup privat.
- **BSSN Indeks KAMI** — baseline evaluasi keamanan sistem elektronik.

Sumber resmi: JDIH BSSN, JDIH Kementerian Komunikasi dan Digital, dan BSN (Badan Standardisasi Nasional).

Standar dan framework internasional:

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

Tools dan sumber aturan:

- PasteGuard — <https://github.com/sgasser/pasteguard>
- PasteGuard docs — <https://pasteguard.com/docs>
- gitleaks — <https://github.com/gitleaks/gitleaks>
- TruffleHog — <https://github.com/trufflesecurity/trufflehog>
- detect-secrets — <https://github.com/Yelp/detect-secrets>
- secretlint — <https://github.com/secretlint/secretlint>
- Microsoft Presidio — <https://github.com/microsoft/presidio>
- Google Cloud DLP — <https://cloud.google.com/dlp>
- AWS Macie — <https://aws.amazon.com/macie/>

Mapping standar di dokumen ini bersifat informatif dan bukan sertifikasi. Validasi dengan legal/compliance dan auditor yang berwenang.

## Lisensi

Plugin dan dokumentasi: MIT. Tambahkan file `LICENSE` sebelum publish jika ingin lisensi ini berlaku formal. PasteGuard memiliki lisensi Apache-2.0; lihat repo upstream untuk detail.
