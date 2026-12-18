// Local, in-memory comparison cache for "original request vs masked request sent".
// Intentionally not persisted to SQLite; keyed by the exact masked preview string
// stored in the request log. Disable with PRIVACY_COMPARE_DISABLE=1.
import { createHash } from "node:crypto";

export interface ComparisonReplacement {
  placeholder: string;
  original: string;
}

export interface ComparisonField {
  path: string;
  label: string;
  role?: string;
  original: string;
  masked: string;
  replacements: ComparisonReplacement[];
  truncated: boolean;
}

export interface ComparisonRecord {
  key: string;
  createdAt: number;
  provider?: string;
  model?: string;
  fields: ComparisonField[];
  changedFields: number;
  truncated: boolean;
  replacements: number;
}

function envNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function envEnabled(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  return fallback;
}

const MAX_ENTRIES = envNumber("PRIVACY_COMPARE_ENTRIES", 20);
const MAX_FIELD_CHARS = envNumber("PRIVACY_COMPARE_FIELD_CHARS", 40_000);
const MAX_TOTAL_CHARS = envNumber("PRIVACY_COMPARE_TOTAL_CHARS", 1_500_000);
const PLACEHOLDER_RE = /\[\[[A-Z0-9_]+_\d+\]\]/g;
const DISABLED = envEnabled("PRIVACY_COMPARE_DISABLE", false);
const STORE = new Map<string, ComparisonRecord>();

export function comparisonKey(maskedContent: string | null | undefined): string | undefined {
  if (!maskedContent) return undefined;
  return createHash("sha256").update(maskedContent).digest("hex");
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  try {
    const text = JSON.stringify(value, null, 2);
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

function roleFromPath(path: string, original: unknown, masked: unknown): string | undefined {
  const match = /^(?:request\.)?messages\[(\d+)\]/.exec(path);
  if (!match) return undefined;
  const index = Number(match[1]);
  if (!Number.isInteger(index)) return undefined;
  const pick = (root: unknown): string | undefined => {
    if (!root || typeof root !== "object") return undefined;
    const messages = (root as Record<string, any>).messages;
    if (!Array.isArray(messages)) return undefined;
    const message = messages[index];
    return message && typeof message.role === "string" ? message.role : undefined;
  };
  return pick(original) ?? pick(masked);
}

function deriveReplacements(original: string, masked: string): ComparisonReplacement[] {
  const out: ComparisonReplacement[] = [];
  const seen = new Set<string>();
  const matches = Array.from(masked.matchAll(new RegExp(PLACEHOLDER_RE.source, "g")));
  if (matches.length === 0) return out;

  let origPos = 0;
  let maskPos = 0;
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    if (!match) continue;
    const start = match.index ?? 0;
    const placeholder = match[0];
    const after = start + placeholder.length;

    const literalBefore = masked.slice(maskPos, start);
    const prefixAt =
      literalBefore.length === 0 ? origPos : original.indexOf(literalBefore, origPos);
    if (prefixAt === -1) {
      maskPos = after;
      continue;
    }
    const origStart = prefixAt + literalBefore.length;
    const nextStart = i + 1 < matches.length ? (matches[i + 1]?.index ?? masked.length) : masked.length;
    const literalAfter = masked.slice(after, nextStart);
    let origEnd = -1;
    if (literalAfter.length === 0) {
      if (i === matches.length - 1 && after === masked.length) {
        origEnd = original.length;
      } else {
        // Consecutive placeholders with no literal separator: boundaries are ambiguous.
        maskPos = after;
        continue;
      }
    } else {
      origEnd = original.indexOf(literalAfter, origStart);
    }
    if (origEnd === -1 || origEnd < origStart) {
      maskPos = after;
      continue;
    }
    const value = original.slice(origStart, origEnd);
    if (value.length > 0 && !seen.has(placeholder)) {
      seen.add(placeholder);
      out.push({ placeholder, original: value });
    }
    origPos = origEnd;
    maskPos = after;
  }

  return out;
}

interface DiffState {
  fields: ComparisonField[];
  chars: number;
  truncated: boolean;
}

function addField(state: DiffState, path: string, original: unknown, masked: unknown): void {
  if (state.truncated && state.chars >= MAX_TOTAL_CHARS) return;

  const originalText = stringify(original);
  const maskedText = stringify(masked);
  if (originalText === maskedText) return;

  let truncated = false;
  let origOut = originalText;
  let maskedOut = maskedText;
  if (origOut.length > MAX_FIELD_CHARS) {
    origOut = origOut.slice(0, MAX_FIELD_CHARS);
    truncated = true;
  }
  if (maskedOut.length > MAX_FIELD_CHARS) {
    maskedOut = maskedOut.slice(0, MAX_FIELD_CHARS);
    truncated = true;
  }

  const cost = origOut.length + maskedOut.length;
  if (state.chars + cost > MAX_TOTAL_CHARS) {
    state.truncated = true;
    return;
  }
  state.chars += cost;

  const replacements =
    typeof original === "string" && typeof masked === "string"
      ? deriveReplacements(original, masked)
      : [];

  state.fields.push({
    path,
    label: path,
    role: undefined,
    original: origOut,
    masked: maskedOut,
    replacements,
    truncated,
  });
}

function collectDiff(
  original: unknown,
  masked: unknown,
  path: string,
  state: DiffState,
  rootOriginal: unknown,
  rootMasked: unknown,
): void {
  if (original === masked) return;
  if (state.truncated && state.chars >= MAX_TOTAL_CHARS) return;

  if (typeof original === "string" && typeof masked === "string") {
    addField(state, path, original, masked);
    return;
  }

  const bothArrays = Array.isArray(original) && Array.isArray(masked);
  const bothObjects =
    original !== null &&
    masked !== null &&
    typeof original === "object" &&
    typeof masked === "object" &&
    !Array.isArray(original) &&
    !Array.isArray(masked);

  if (bothArrays) {
    const max = Math.max((original as unknown[]).length, (masked as unknown[]).length);
    for (let i = 0; i < max; i++) {
      collectDiff(
        (original as unknown[])[i],
        (masked as unknown[])[i],
        `${path}[${i}]`,
        state,
        rootOriginal,
        rootMasked,
      );
    }
    return;
  }

  if (bothObjects) {
    const a = original as Record<string, unknown>;
    const b = masked as Record<string, unknown>;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      collectDiff(a[key], b[key], path ? `${path}.${key}` : key, state, rootOriginal, rootMasked);
    }
    return;
  }

  addField(state, path, original, masked);
}

export function recordComparison(
  maskedContent: string | null | undefined,
  originalRequest: unknown,
  maskedRequest: unknown,
  meta?: { provider?: string; model?: string },
): void {
  if (DISABLED) return;
  const key = comparisonKey(maskedContent);
  if (!key) return;

  try {
    const state: DiffState = { fields: [], chars: 0, truncated: false };
    collectDiff(originalRequest, maskedRequest, "request", state, originalRequest, maskedRequest);
    if (state.fields.length === 0) return;

    const fields = state.fields.map((field) => ({
      ...field,
      role: roleFromPath(field.path, originalRequest, maskedRequest),
      label: field.path,
    }));
    const record: ComparisonRecord = {
      key,
      createdAt: Date.now(),
      provider: meta?.provider,
      model: meta?.model,
      fields,
      changedFields: fields.length,
      truncated: state.truncated,
      replacements: fields.reduce((sum, field) => sum + field.replacements.length, 0),
    };
    STORE.set(key, record);
    while (STORE.size > MAX_ENTRIES) {
      const oldest = STORE.keys().next().value;
      if (oldest === undefined) break;
      STORE.delete(oldest);
    }
  } catch {
    // Comparison capture must never break the proxy.
  }
}

export function getComparison(maskedContent: string | null | undefined): ComparisonRecord | undefined {
  const key = comparisonKey(maskedContent);
  return key ? STORE.get(key) : undefined;
}

export function getComparisonById(id: string): ComparisonRecord | undefined {
  return STORE.get(id);
}
