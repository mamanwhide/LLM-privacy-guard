import { Plugin } from "@opencode/plugin";
import { appendFileSync, chmodSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { Buffer } from "node:buffer";
import { homedir } from "node:os";
import { join } from "node:path";

const ENV = process.env;

function truthy(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function numberFrom(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const LOG_DIR = ENV.PRIVACY_LOG_DIR || join(homedir(), ".local/share/opencode/privacy");
const LOG_FILE = ENV.PRIVACY_TRAVEL_LOG || join(LOG_DIR, "travel-log.jsonl");
const LOG_MAX_BYTES = numberFrom(ENV.PRIVACY_TRAVEL_LOG_MAX_BYTES, 10 * 1024 * 1024);
const SCAN_MAX_CHARS = numberFrom(ENV.PRIVACY_SCAN_MAX_CHARS, 2_000_000);
const MAX_MATCHES_PER_KIND = numberFrom(ENV.PRIVACY_SCAN_MAX_MATCHES, 5_000);
const RAW_EGRESS_MODE = (ENV.PRIVACY_EGRESS || "log").toLowerCase();
const EGRESS_MODE = ["log", "block", "off"].includes(RAW_EGRESS_MODE) ? RAW_EGRESS_MODE : "log";
const STRICT = truthy(ENV.PRIVACY_STRICT);
const PASTEGUARD_PATH = ENV.PASTEGUARD_PATH || "/openai/v1";
const DISPATCH_HEALTH_TIMEOUT_MS = numberFrom(ENV.PRIVACY_DISPATCH_HEALTH_TIMEOUT_MS, 3000);
const DISPATCH_HEALTH_WAIT_MS = numberFrom(ENV.PRIVACY_DISPATCH_HEALTH_WAIT_MS, 15000);
const DISPATCH_HEALTH_ATTEMPTS = Math.max(
  1,
  Math.min(60, Math.round(numberFrom(ENV.PRIVACY_DISPATCH_HEALTH_ATTEMPTS, 30))),
);
const DISPATCH_HEALTH_RETRY_DELAY_MS = numberFrom(ENV.PRIVACY_DISPATCH_HEALTH_RETRY_DELAY_MS, 500);
const DEFAULT_ROUTES =
  "deepseek=http://127.0.0.1:3000|api.deepseek.com,experimental=http://127.0.0.1:3001|api.experientiallabs.ai,opencode=http://127.0.0.1:3002|opencode.ai,openai=http://127.0.0.1:3003|api.openai.com,openrouter=http://127.0.0.1:3004|openrouter.ai";

type RouteProtocol = "openai" | "anthropic";
type RouteSpec = {
  provider: string;
  base: string;
  expectedHost?: string;
  path: string;
  protocol: RouteProtocol;
};
type RouteState = RouteSpec & {
  ok: boolean;
  status: string;
  upstream?: string;
  version?: string;
};

function normalizeBase(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}`;
  } catch {
    return raw
      .replace(/\/+$/, "")
      .replace(/\/(?:openai|anthropic|codex)(?:\/v1)?$/, "");
  }
}

function hostOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).host;
  } catch {
    return undefined;
  }
}

function parseRouteSpecs(raw: string): RouteSpec[] {
  const specs: RouteSpec[] = [];
  for (const chunk of raw.split(",")) {
    const [left, expected, rawPath, rawProtocol] = chunk.split("|").map((part) => part.trim());
    const [provider, base] = left.split("=").map((part) => part.trim());
    if (!provider || !base) continue;
    specs.push({
      provider,
      base: normalizeBase(base),
      expectedHost: hostOf(expected),
      path: rawPath && rawPath.startsWith("/") ? rawPath : PASTEGUARD_PATH,
      protocol: rawProtocol?.toLowerCase() === "anthropic" ? "anthropic" : "openai",
    });
  }
  return specs;
}

const ROUTE_SPECS = parseRouteSpecs(ENV.PRIVACY_GUARD_ROUTES || DEFAULT_ROUTES);

function ensureLogDir(): void {
  try {
    mkdirSync(LOG_DIR, { recursive: true, mode: 0o700 });
  } catch {}
}

function rotateLog(): void {
  try {
    if (existsSync(LOG_FILE) && statSync(LOG_FILE).size > LOG_MAX_BYTES) {
      renameSync(LOG_FILE, `${LOG_FILE}.1`);
    }
  } catch {}
}

function writeLog(event: string, data: Record<string, unknown>): void {
  try {
    ensureLogDir();
    rotateLog();
    appendFileSync(
      LOG_FILE,
      `${JSON.stringify({ ts: new Date().toISOString(), event, ...data })}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    try {
      chmodSync(LOG_FILE, 0o600);
    } catch {}
  } catch {}
}

type Detector = {
  kind: string;
  category: "secret" | "pii" | "session";
  re: RegExp;
  validate?: (match: string) => boolean;
};

function luhnValid(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

function isPublicIpv4(value: string): boolean {
  const [a, b] = value.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 169 && b === 254) return false;
  if (a === 203 && b === 0) return false;
  if (a === 198 && (b === 51 || b === 18)) return false;
  if (a === 192 && b === 0) return false;
  return true;
}

const DETECTORS: Detector[] = [
  {
    kind: "OPENSSH_PRIVATE_KEY",
    category: "secret",
    re: /-----BEGIN OPENSSH PRIVATE KEY-----/g,
  },
  {
    kind: "PEM_PRIVATE_KEY",
    category: "secret",
    re: /-----BEGIN (?!OPENSSH)(?:RSA |EC |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----/g,
  },
  {
    kind: "PPK_PRIVATE_KEY",
    category: "secret",
    re: /PuTTY-User-Key-File-\d+:/g,
  },
  {
    kind: "API_KEY_AWS",
    category: "secret",
    re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|APKA)[A-Z0-9]{16}\b/g,
  },
  {
    kind: "AWS_SECRET_KEY",
    category: "secret",
    re: /(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY)["']?\s*[:=]\s*["']?[A-Za-z0-9/+=]{40}/g,
  },
  {
    kind: "API_KEY_GITHUB",
    category: "secret",
    re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  },
  {
    kind: "API_KEY_GITLAB",
    category: "secret",
    re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    kind: "API_KEY_SLACK",
    category: "secret",
    re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    kind: "API_KEY_STRIPE",
    category: "secret",
    re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}\b/g,
  },
  {
    kind: "API_KEY_ANTHROPIC",
    category: "secret",
    re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    kind: "API_KEY_OPENAI",
    category: "secret",
    re: /\bsk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    kind: "API_KEY_GOOGLE",
    category: "secret",
    re: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    kind: "API_KEY_NPM",
    category: "secret",
    re: /\bnpm_[A-Za-z0-9]{36}\b/g,
  },
  {
    kind: "API_KEY_PYPI",
    category: "secret",
    re: /\bpypi-[A-Za-z0-9_-]{50,}\b/g,
  },
  {
    kind: "API_KEY_HUGGINGFACE",
    category: "secret",
    re: /\bhf_[A-Za-z0-9]{30,}\b/g,
  },
  {
    kind: "API_KEY_SENDGRID",
    category: "secret",
    re: /\bSG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{40,}\b/g,
  },
  {
    kind: "JWT_TOKEN",
    category: "secret",
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    kind: "BEARER_TOKEN",
    category: "secret",
    re: /\bBearer\s+[A-Za-z0-9._~+\/=-]{20,}/gi,
  },
  {
    kind: "BASIC_AUTH",
    category: "secret",
    re: /\bBasic\s+[A-Za-z0-9+\/=]{16,}/g,
    validate: (match) => {
      const encoded = match.replace(/^Basic\s+/i, "");
      try {
        const decoded = Buffer.from(encoded, "base64").toString("utf8");
        return decoded.includes(":") && /^[\x20-\x7e]+$/.test(decoded);
      } catch {
        return false;
      }
    },
  },
  {
    kind: "CONNECTION_STRING",
    category: "secret",
    re: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver):\/\/[^\s:@\/]+:[^\s@\/]+@[^\s\/]+/gi,
  },
  {
    kind: "AZURE_STORAGE_KEY",
    category: "secret",
    re: /AccountKey\s*=\s*[A-Za-z0-9+\/=]{40,}/g,
  },
  {
    kind: "GCP_SERVICE_ACCOUNT",
    category: "secret",
    re: /"?type"?\s*:\s*"service_account"/g,
  },
  {
    kind: "ENV_SECRET",
    category: "secret",
    re: /(?:^|[\s,{;])["']?([A-Z0-9_]*(?:PASSWORD|PASSWD|PWD|SECRET|TOKEN|API_KEY|APIKEY|ACCESS_KEY|PRIVATE_KEY|CLIENT_SECRET|AUTH_KEY)[A-Z0-9_]*)["']?\s*[:=]\s*["']?([^\s"'`,;]{8,})/gi,
    validate: (match) => {
      const value = match
        .replace(/^[^:=]*[:=]\s*["']?/, "")
        .replace(/["'`,;\s]+$/, "");
      if (!value || /^\[\[[A-Z0-9_]+_\d+\]\]$/.test(value)) return false;
      if (/^\{\{[A-Z0-9_]+_[a-z2-7]{8}\}\}$/.test(value)) return false;
      if (/^<REDACTED:[a-f0-9]{14}>$/.test(value)) return false;
      return value.length >= 8 && (/[A-Za-z]/.test(value) && /\d/.test(value) || value.length >= 20);
    },
  },
  {
    kind: "COOKIE_HEADER",
    category: "session",
    re: /(?:^|\r?\n)\s*(?:cookie|set-cookie)\s*:\s*([^\r\n]{8,})/gi,
    validate: (match) => /(?:session|sess|auth|token|jwt|sid|csrf|remember|login)/i.test(match),
  },
  {
    kind: "EMAIL_ADDRESS",
    category: "pii",
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    validate: (match) =>
      !/(?:\.(?:png|jpe?g|gif|svg|webp|css|js|ts|json|md|txt|html?)|example\.(?:com|org|net)|localhost)$/i.test(
        match,
      ),
  },
  {
    kind: "PHONE_NUMBER",
    category: "pii",
    re: /(?<!\d)\+\d{8,15}\b/g,
    validate: (match) => !/^\+(\d)\1+$/.test(match),
  },
  {
    kind: "CREDIT_CARD",
    category: "pii",
    re: /\b(?:\d[ -]?){13,19}\b/g,
    validate: (match) => luhnValid(match),
  },
  {
    kind: "IPV4_PUBLIC",
    category: "pii",
    re: /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
    validate: (match) => isPublicIpv4(match),
  },
];

const SECRET_KINDS = new Set(
  DETECTORS.filter((detector) => detector.category === "secret" || detector.category === "session").map(
    (detector) => detector.kind,
  ),
);

const PLACEHOLDER_PATTERNS: { name: string; re: RegExp }[] = [
  { name: "PASTEGUARD", re: /\[\[[A-Z0-9_]+_\d+\]\]/g },
  { name: "PRIVACY_MASKING", re: /\{\{[A-Z0-9_]+_[a-z2-7]{8}\}\}/g },
  { name: "REDACTOR", re: /<REDACTED:[a-f0-9]{14}>/g },
  { name: "SHAPE_STANDIN", re: /\b203\.0\.113\.\d{1,3}\b|\b[a-z]{8}\.example\b/g },
];

type Counts = Record<string, number>;

function mergeCounts(target: Counts, source: Counts): void {
  for (const [key, value] of Object.entries(source)) {
    target[key] = (target[key] || 0) + value;
  }
}

function scanText(text: string): { detections: Counts; truncated: boolean } {
  const detections: Counts = {};
  if (typeof text !== "string" || text.length === 0) return { detections, truncated: false };
  const truncated = text.length > SCAN_MAX_CHARS;
  const sample = truncated ? text.slice(0, SCAN_MAX_CHARS) : text;

  for (const detector of DETECTORS) {
    const flags = detector.re.flags.includes("g") ? detector.re.flags : `${detector.re.flags}g`;
    const re = new RegExp(detector.re.source, flags);
    let count = 0;
    for (const match of sample.matchAll(re)) {
      if (detector.validate && !detector.validate(match[0])) continue;
      count += 1;
      if (count >= MAX_MATCHES_PER_KIND) break;
    }
    if (count > 0) detections[detector.kind] = (detections[detector.kind] || 0) + count;
  }

  return { detections, truncated };
}

function scanPlaceholders(text: string): Counts {
  const counts: Counts = {};
  if (typeof text !== "string" || text.length === 0) return counts;
  for (const pattern of PLACEHOLDER_PATTERNS) {
    const re = new RegExp(pattern.re.source, pattern.re.flags);
    let count = 0;
    for (const _match of text.matchAll(re)) {
      count += 1;
      if (count >= MAX_MATCHES_PER_KIND) break;
    }
    if (count > 0) counts[pattern.name] = (counts[pattern.name] || 0) + count;
  }
  return counts;
}

function safeJson(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return typeof text === "string" ? text.slice(0, SCAN_MAX_CHARS) : "";
  } catch {
    return String(value).slice(0, SCAN_MAX_CHARS);
  }
}

function redactUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    return url.toString();
  } catch {
    return value.replace(/\/\/[^@/]+@/, "//***@").split("?")[0];
  }
}

function* partTexts(part: unknown): Generator<string> {
  if (!part || typeof part !== "object") return;
  const value = part as Record<string, any>;
  if (typeof value.text === "string" && value.text.length > 0) yield value.text;
  if (value.state && typeof value.state === "object") {
    const input = value.state.input;
    if (typeof input === "string" && input.length > 0) yield input;
    else if (input && typeof input === "object") yield safeJson(input);
    if (typeof value.state.output === "string" && value.state.output.length > 0) yield value.state.output;
    if (typeof value.state.error === "string" && value.state.error.length > 0) yield value.state.error;
  }
  if (value.type === "tool-call") {
    if (typeof value.input === "string" && value.input.length > 0) yield value.input;
    else if (value.input !== undefined && value.input !== null) yield safeJson(value.input);
  }
  if (value.type === "tool-result" && value.result && typeof value.result === "object") {
    const result = value.result as Record<string, any>;
    if (typeof result.value === "string" && result.value.length > 0) yield result.value;
    else if (Array.isArray(result.value)) {
      for (const item of result.value) {
        if (item && typeof item === "object" && typeof (item as Record<string, any>).text === "string") {
          yield (item as Record<string, any>).text;
        } else if (item !== undefined && item !== null) {
          yield safeJson(item);
        }
      }
    } else if (result.value !== undefined && result.value !== null) {
      yield safeJson(result.value);
    }
  }
  if (typeof value.prompt === "string" && value.prompt.length > 0) yield value.prompt;
  if (Array.isArray(value.files)) {
    const files = value.files.filter((file: unknown) => typeof file === "string");
    if (files.length > 0) yield files.join("\n");
  }
}

function scanMessages(messages: unknown[], systemParts?: unknown[]): {
  roles: Counts;
  detections: Counts;
  placeholders: Counts;
  bytes: number;
  texts: number;
  truncated: boolean;
} {
  const roles: Counts = {};
  const detections: Counts = {};
  const placeholders: Counts = {};
  let bytes = 0;
  let texts = 0;
  let truncated = false;

  const scanOne = (text: string): void => {
    if (!text) return;
    texts += 1;
    bytes += Buffer.byteLength(text, "utf8");
    const scanned = scanText(text);
    mergeCounts(detections, scanned.detections);
    if (scanned.truncated) truncated = true;
    mergeCounts(placeholders, scanPlaceholders(text));
  };

  for (const message of messages) {
    const value = message as Record<string, any>;
    const role = String(value?.info?.role ?? value?.role ?? "unknown");
    roles[role] = (roles[role] || 0) + 1;
    if (typeof value?.content === "string") scanOne(value.content);
    const parts = Array.isArray(value?.parts) ? value.parts : Array.isArray(value?.content) ? value.content : [];
    for (const part of parts) {
      for (const text of partTexts(part)) scanOne(text);
    }
  }
  if (Array.isArray(systemParts)) {
    for (const part of systemParts) {
      for (const text of partTexts(part)) scanOne(text);
    }
  }

  return { roles, detections, placeholders, bytes, texts, truncated };
}

function collectToolText(value: unknown, chunks: string[], depth = 0): void {
  if (depth > 4 || value === undefined || value === null) return;
  if (typeof value === "string") {
    if (value.length > 0) chunks.push(value);
    return;
  }
  if (typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectToolText(item, chunks, depth + 1);
    return;
  }
  const record = value as Record<string, any>;
  for (const key of ["text", "content", "output", "stdout", "stderr", "value", "message", "result"]) {
    if (key in record) collectToolText(record[key], chunks, depth + 1);
  }
}

function toolResultText(result: unknown): string {
  const chunks: string[] = [];
  collectToolText(result, chunks);
  if (chunks.length === 0 && result !== undefined && result !== null) {
    try {
      chunks.push(JSON.stringify(result));
    } catch {}
  }
  return chunks.join("\n");
}

function sessionFromMessages(messages: unknown[]): string | undefined {
  for (const message of messages) {
    const value = message as Record<string, any>;
    const parts = Array.isArray(value?.parts) ? value.parts : [];
    for (const part of parts) {
      if (typeof part?.sessionID === "string") return part.sessionID;
    }
  }
  return undefined;
}

function providerFromMessages(messages: unknown[]): string | undefined {
  for (const message of messages) {
    const value = message as Record<string, any>;
    const providerID = value?.info?.providerID ?? value?.info?.model?.providerID;
    if (typeof providerID === "string" && providerID.length > 0) return providerID;
  }
  return undefined;
}

function hostsFromText(text: string): string[] {
  const hosts = new Set<string>();
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
    try {
      hosts.add(new URL(match[0]).host);
    } catch {}
    if (hosts.size >= 10) break;
  }
  for (const match of text.matchAll(
    /\b(?:ssh|scp|sftp|rsync)\s+(?:-[^\s]+\s+)*[A-Za-z0-9._-]+@([A-Za-z0-9.-]+)/gi,
  )) {
    hosts.add(match[1]);
    if (hosts.size >= 10) break;
  }
  return [...hosts];
}

const NETWORK_COMMAND =
  /\b(?:curl|wget|http|https|nc|ncat|netcat|socat|ssh|scp|sftp|rsync|telnet|ftp|dig|nslookup|host)\b/i;
const NETWORK_TOOL = /(?:fetch|http|browser|playwright|puppeteer|navigate|request)/i;

function detectNetwork(tool: string, argsText: string): { network: boolean; hosts: string[] } {
  const network = NETWORK_TOOL.test(tool) || NETWORK_COMMAND.test(argsText);
  return { network, hosts: network ? hostsFromText(argsText) : [] };
}

const SENSITIVE_PATHS: { category: string; re: RegExp }[] = [
  { category: "dotenv", re: /(?:^|[\s"'=])(?:\.env(?:\.[\w.-]+)?)(?:$|[\s"'])/i },
  { category: "private_key", re: /\.(?:pem|key|p12|pfx|jks|keystore)\b|\bid_(?:rsa|ed25519|ecdsa)\b/i },
  { category: "ppk", re: /\.ppk\b|PuTTY-User-Key-File/i },
  {
    category: "cloud_credentials",
    re: /(?:\.aws\/credentials|\.azure\/|\.config\/gcloud|\.kube\/config|\.docker\/config\.json|\.git-credentials|\.netrc)/i,
  },
  {
    category: "browser_artifacts",
    re: /(?:cookies\.sqlite|Login Data|logins\.json|key4\.db|places\.sqlite|History)/i,
  },
  { category: "pentest_artifacts", re: /(?:\.burp\b|\.har\b|\.kdbx\b|\.ovpn\b|\.rdp\b)/i },
];

function detectSensitiveFiles(text: string): string[] {
  const categories: string[] = [];
  for (const entry of SENSITIVE_PATHS) {
    if (entry.re.test(text)) categories.push(entry.category);
  }
  return categories;
}

async function fetchJson(
  url: string,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; json?: Record<string, any> }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const text = await response.text();
    let json: Record<string, any> | undefined;
    try {
      json = JSON.parse(text);
    } catch {}
    return { ok: response.ok, status: response.status, json };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timeout);
  }
}

async function inspectRoute(spec: RouteSpec, timeoutMs: number): Promise<RouteState> {
  const [health, info] = await Promise.all([
    fetchJson(`${spec.base}/health`, timeoutMs),
    fetchJson(`${spec.base}/info`, timeoutMs),
  ]);
  if (!health.ok) {
    return { ...spec, ok: false, status: health.status ? `http_${health.status}` : "unreachable" };
  }
  const status = typeof health.json?.status === "string" ? health.json.status : "health_status_missing";
  if (status !== "healthy") return { ...spec, ok: false, status };
  if (!info.ok) return { ...spec, ok: false, status: "info_unavailable" };
  const upstreamHost = hostOf(info.json?.providers?.[spec.protocol]?.base_url);
  if (spec.expectedHost && !upstreamHost) {
    return { ...spec, ok: false, status: "upstream_unverified" };
  }
  if (spec.expectedHost && upstreamHost && spec.expectedHost !== upstreamHost) {
    return { ...spec, ok: false, status: "upstream_mismatch", upstream: upstreamHost };
  }
  return {
    ...spec,
    ok: true,
    status: "healthy",
    upstream: upstreamHost,
    version: typeof info.json?.version === "string" ? info.json.version : undefined,
  };
}

function isTransientHealthFailure(status: string): boolean {
  return (
    status === "unreachable" ||
    status === "info_unavailable" ||
    status === "health_status_missing" ||
    status.startsWith("http_5")
  );
}

async function inspectRouteWithRetry(
  spec: RouteSpec,
  timeoutMs: number,
  attempts: number,
  retryDelayMs: number,
  waitMs: number,
): Promise<RouteState> {
  const deadline = Date.now() + waitMs;
  let last: RouteState | undefined;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const remaining = deadline - Date.now();
    if (attempt > 1 && remaining <= 0) break;
    const perAttemptTimeout = Math.max(1, Math.min(timeoutMs, remaining > 0 ? remaining : timeoutMs));
    last = await inspectRoute(spec, perAttemptTimeout);
    if (last.ok) return last;
    if (!isTransientHealthFailure(last.status)) return last;
    if (attempt >= attempts) break;
    const left = deadline - Date.now();
    if (left <= 0) break;
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(retryDelayMs, left)));
  }
  return last as RouteState;
}

function routeLogData(route: RouteState | undefined): Record<string, unknown> | undefined {
  if (!route) return undefined;
  return {
    ok: route.ok,
    status: route.status,
    base: route.base,
    path: route.path,
    protocol: route.protocol,
    upstream: route.upstream,
  };
}

function providerIdOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export default Plugin.define({
  id: "privacy-guard",
  async setup(ctx) {
    ensureLogDir();
    const startupTimeout = numberFrom(ENV.PASTEGUARD_HEALTH_TIMEOUT_MS, 1500);
    const routes = await Promise.all(ROUTE_SPECS.map((route) => inspectRoute(route, startupTimeout)));
    const routeByProvider = new Map(routes.map((route) => [route.provider, route]));
    const anyGuard = routes.some((route) => route.ok);
    const sessionRoute = new Map<string, { guarded: boolean; provider?: string; status?: string }>();
    const routedProviders = new Set<string>();

    writeLog("guard.start", {
      runtime: "opencode-v2",
      guarded: anyGuard,
      routes: routes.map((route) => ({
        provider: route.provider,
        base: route.base,
        path: route.path,
        protocol: route.protocol,
        ok: route.ok,
        status: route.status,
        expectedHost: route.expectedHost,
        upstream: route.upstream,
        version: route.version,
      })),
      unmappedPolicy: "block",
      dispatchHealthTimeoutMs: DISPATCH_HEALTH_TIMEOUT_MS,
      dispatchHealthWaitMs: DISPATCH_HEALTH_WAIT_MS,
      dispatchHealthAttempts: DISPATCH_HEALTH_ATTEMPTS,
      dispatchHealthRetryDelayMs: DISPATCH_HEALTH_RETRY_DELAY_MS,
      strict: STRICT,
      egress: EGRESS_MODE,
    });

    try {
      await ctx.provider.transform((editor: any) => {
        for (const route of routes) {
          const record = editor.get(route.provider);
          if (!record) {
            writeLog("guard.route.skipped", {
              provider: route.provider,
              reason: "provider_not_in_config",
              ok: route.ok,
              status: route.status,
            });
            continue;
          }
          editor.update(route.provider, (provider: any) => {
            provider.settings = {
              ...(provider.settings ?? {}),
              baseURL: `${route.base}${route.path}`,
            };
          });
          routedProviders.add(route.provider);
          writeLog("guard.route", {
            provider: route.provider,
            baseURL: `${route.base}${route.path}`,
            path: route.path,
            protocol: route.protocol,
            upstream: route.upstream,
            ok: route.ok,
            status: route.status,
            createdProvider: false,
            runtime: "opencode-v2",
          });
        }
      });
      try {
        await (ctx.provider as any).reload?.();
      } catch {}
    } catch (error) {
      writeLog("guard.route.error", { error: String(error) });
    }

    await ctx.session.hook("model.request", (event: any) => {
      const providerID = providerIdOf(event.model?.providerID);
      const route = routeByProvider.get(providerID);
      if (!route) return;
      routedProviders.add(providerID);
      event.baseURL = `${route.base}${route.path}`.replace(/\/+$/, "");
    });

    await ctx.session.hook("http.request", async (event: any) => {
      const providerID = providerIdOf(event.model?.providerID);
      const mapped = routeByProvider.get(providerID);
      const route = mapped
        ? await inspectRouteWithRetry(
            mapped,
            DISPATCH_HEALTH_TIMEOUT_MS,
            DISPATCH_HEALTH_ATTEMPTS,
            DISPATCH_HEALTH_RETRY_DELAY_MS,
            DISPATCH_HEALTH_WAIT_MS,
          )
        : undefined;
      if (route) routeByProvider.set(providerID, route);

      const expectedBaseURL = route
        ? `${route.base}${route.path}`.replace(/\/+$/, "")
        : undefined;
      const requestURL = typeof event.request?.url === "string" ? event.request.url : "";
      const normalizedRequestURL = requestURL.replace(/\/+$/, "");
      const baseURLMatch = Boolean(
        expectedBaseURL &&
          (normalizedRequestURL === expectedBaseURL ||
            normalizedRequestURL.startsWith(`${expectedBaseURL}/`)),
      );
      const registered = routedProviders.has(providerID);
      const routed = registered && baseURLMatch;
      const guarded = Boolean(route?.ok) && routed;
      const block = !route || !route.ok || !routed;
      const session = String(event.sessionID ?? "");
      const agent = String(event.agent ?? "");
      const kind = String(event.kind ?? "");
      const observedBaseURL = baseURLMatch ? expectedBaseURL : redactUrl(requestURL);

      sessionRoute.set(session, { guarded, provider: providerID, status: route?.status });

      if (block) {
        const reason = !route
          ? "provider_not_in_route_map"
          : !route.ok
            ? "guard_unavailable"
            : !registered
              ? "provider_not_routed"
              : "route_mismatch";
        writeLog("model.blocked", {
          session,
          agent,
          provider: providerID,
          model: event.model?.id,
          kind,
          reason,
          status: route?.status,
          base: route?.base,
          path: route?.path,
          protocol: route?.protocol,
          mapped: Boolean(route),
          routed,
          baseURLMatch,
          expectedBaseURL: redactUrl(expectedBaseURL),
          observedBaseURL: redactUrl(requestURL),
        });
        throw new Error(
          !route
            ? `privacy-guard: provider ${providerID || "(unknown)"} is not in PRIVACY_GUARD_ROUTES; refusing to send unmasked context. Add a route for this provider.`
            : !route.ok
              ? `privacy-guard: PasteGuard is required for ${providerID} but ${route.base} is ${route.status}`
              : !registered
                ? `privacy-guard: provider ${providerID} is mapped but was not routed in OpenCode config; refusing to send unmasked context.`
                : `privacy-guard: provider ${providerID} baseURL does not match its guard route; refusing to send unmasked context.`,
        );
      }

      writeLog("model.dispatch", {
        session,
        agent,
        provider: providerID || undefined,
        model: event.model?.id,
        kind,
        baseURL: redactUrl(observedBaseURL),
        requestURL: redactUrl(requestURL),
        expectedBaseURL: redactUrl(expectedBaseURL),
        baseURLMatch,
        guarded,
        routed,
        route: routeLogData(route),
        action: "delegated",
      });
    });

    await ctx.session.hook("context", async (event: any) => {
      const providerID = providerIdOf(event.model?.providerID);
      const route = routeByProvider.get(providerID);
      const registered = routedProviders.has(providerID);
      const guarded = route ? Boolean(route.ok) && registered : undefined;
      const messages = Array.isArray(event.messages) ? event.messages : [];
      const system = Array.isArray(event.system) ? event.system : [];
      const summary = scanMessages(messages, system);
      const secretKinds = Object.keys(summary.detections).filter((kind) => SECRET_KINDS.has(kind));
      const session = String(event.sessionID ?? providerIdOf(event.sessionID));

      if (STRICT && guarded !== true && secretKinds.length > 0) {
        writeLog("context.blocked", {
          session,
          provider: providerID,
          detections: summary.detections,
          guarded: guarded ?? null,
          reason: "secret_in_outbound_context",
        });
        throw new Error(
          "privacy-guard: outbound context contains high-confidence secrets while the provider route is unguarded",
        );
      }

      writeLog("context.outbound", {
        session,
        provider: providerID,
        agent: String(event.agent ?? ""),
        messages: messages.length,
        roles: summary.roles,
        bytes: summary.bytes,
        texts: summary.texts,
        detections: summary.detections,
        placeholders: summary.placeholders,
        guarded: guarded ?? null,
        action:
          guarded === true
            ? "delegated"
            : guarded === false
              ? "unprotected"
              : "unresolved",
        truncated: summary.truncated || undefined,
      });
    });

    await ctx.tool.hook("execute.before", (event: any) => {
      const argsText = safeJson(event.input);
      const { detections } = scanText(argsText);
      const placeholders = scanPlaceholders(argsText);
      const tool = String(event.tool ?? "");
      const session = String(event.sessionID ?? "");
      const network =
        EGRESS_MODE === "off"
          ? { network: false, hosts: [] as string[] }
          : detectNetwork(tool, argsText);
      const sensitiveFiles = detectSensitiveFiles(argsText);
      const hasSecret = Object.keys(detections).some((kind) => SECRET_KINDS.has(kind));

      if (EGRESS_MODE === "block" && network.network && hasSecret) {
        writeLog("tool.blocked", {
          session,
          tool,
          hosts: network.hosts,
          detections,
          reason: "secret_in_network_command",
        });
        throw new Error(
          "privacy-guard: blocked a network tool call carrying a high-confidence secret. Use a local secret reference instead.",
        );
      }

      if (
        Object.keys(detections).length > 0 ||
        Object.keys(placeholders).length > 0 ||
        (EGRESS_MODE !== "off" && network.network) ||
        sensitiveFiles.length > 0
      ) {
        writeLog("tool.before", {
          session,
          tool,
          bytes: Buffer.byteLength(argsText, "utf8"),
          detections,
          placeholders,
          network: network.network ? { hosts: network.hosts } : undefined,
          sensitiveFiles: sensitiveFiles.length > 0 ? sensitiveFiles : undefined,
          action: "observe",
        });
      }
    });

    await ctx.tool.hook("execute.after", (event: any) => {
      const text =
        event.status === "completed"
          ? toolResultText(event.result)
          : String(event.error?.message ?? toolResultText(event.error));
      if (!text) return;

      const { detections, truncated } = scanText(text);
      if (Object.keys(detections).length === 0) return;

      const session = String(event.sessionID ?? "");
      const state = sessionRoute.get(session);
      const guarded = Boolean(state?.guarded);

      writeLog("tool.after", {
        session,
        tool: String(event.tool ?? ""),
        provider: state?.provider,
        bytes: Buffer.byteLength(text, "utf8"),
        detections,
        guarded,
        action: guarded ? "delegated" : state ? "unprotected" : "unmapped",
        truncated: truncated || undefined,
      });
    });
  },
});
