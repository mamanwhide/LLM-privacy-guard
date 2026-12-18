// Derived from PasteGuard 0.9.11 src/logging/log-content.ts (Apache-2.0).
// Preview prioritization: placeholder-bearing excerpts are emitted first so
// masked content remains visible even when the request has a large system prompt.
import type { Config } from "../config";
import type { RequestExtractor, TextSpan } from "../masking/types";

export interface LogContentDecision {
  maskedContent?: string;
  logMaskedContent: boolean;
  secretsDetected?: boolean;
  secretsMasked?: boolean;
}

export function shouldLogMaskedContent(decision: LogContentDecision): boolean {
  const { maskedContent, logMaskedContent, secretsDetected, secretsMasked } = decision;
  if (!maskedContent || !logMaskedContent) return false;
  if (secretsDetected && !secretsMasked) return false;
  return true;
}

const PREVIEW_LIMIT = 20_000;
const MASKED_EXCERPT_BUDGET = 14_000;
const EXCERPT_CONTEXT_BEFORE = 140;
const EXCERPT_CONTEXT_AFTER = 220;
const OTHER_SPAN_HEAD_CHARS = 1_200;
const PLACEHOLDER_RE = /\[\[[A-Z0-9_]+_\d+\]\]/g;

const ROLE_PRIORITY: Record<string, number> = {
  user: 0,
  tool: 1,
  function: 2,
  mcp: 3,
  assistant: 4,
  system: 5,
  developer: 6,
};

function rolePriority(role: string | undefined): number {
  if (!role) return 99;
  return ROLE_PRIORITY[role] ?? 50;
}

function placeholderWindows(text: string): string[] {
  const matches = Array.from(text.matchAll(new RegExp(PLACEHOLDER_RE.source, "g")));
  if (matches.length === 0) return [];

  const windows: Array<[number, number]> = [];
  for (const match of matches) {
    const index = match.index ?? 0;
    const start = Math.max(0, index - EXCERPT_CONTEXT_BEFORE);
    const end = Math.min(text.length, index + match[0].length + EXCERPT_CONTEXT_AFTER);
    const last = windows[windows.length - 1];
    if (last && start <= last[1] + 40) {
      last[1] = Math.max(last[1], end);
    } else {
      windows.push([start, end]);
    }
  }

  return windows.map(([start, end]) => {
    const prefix = start > 0 ? "..." : "";
    const suffix = end < text.length ? "..." : "";
    const excerpt = text.slice(start, end).replace(/\s+/g, " ").trim();
    return `${prefix}${excerpt}${suffix}`;
  });
}

export function formatMaskedSpansForLog(
  spans: TextSpan[],
  scanRoles: readonly string[],
): string | undefined {
  const allowedRoles = new Set(scanRoles);
  const allowed = spans
    .filter((span) => span.text && span.role && allowedRoles.has(span.role))
    .map((span, index) => ({ span, index }))
    .sort((a, b) => {
      const priority = rolePriority(a.span.role) - rolePriority(b.span.role);
      if (priority !== 0) return priority;
      const message = a.span.messageIndex - b.span.messageIndex;
      if (message !== 0) return message;
      const part = a.span.partIndex - b.span.partIndex;
      if (part !== 0) return part;
      return a.index - b.index;
    })
    .map((entry) => entry.span);

  if (allowed.length === 0) return undefined;

  const lines: string[] = [];
  let used = 0;
  const addLine = (line: string, budget: number): boolean => {
    if (!line) return false;
    const cost = line.length + (lines.length > 0 ? 1 : 0);
    if (used + cost > budget) return false;
    lines.push(line);
    used += cost;
    return true;
  };

  // 1. Placeholder-bearing excerpts first, with surrounding context.
  const withPlaceholders = new Set<TextSpan>();
  for (const span of allowed) {
    const windows = placeholderWindows(span.text);
    if (windows.length === 0) continue;
    withPlaceholders.add(span);
    for (const window of windows) {
      const line = `[${labelSpan(span)}] ${window}`;
      if (!addLine(line, MASKED_EXCERPT_BUDGET)) break;
    }
  }

  // 2. Fill the remaining preview budget with heads of other spans, keeping
  // role priority so user/tool content appears before the system prompt.
  for (const span of allowed) {
    if (withPlaceholders.has(span)) continue;
    const normalized = span.text.replace(/\s+/g, " ").trim();
    if (!normalized) continue;
    const head = normalized.slice(0, OTHER_SPAN_HEAD_CHARS);
    const suffix = normalized.length > head.length ? "..." : "";
    const line = `[${labelSpan(span)}] ${head}${suffix}`;
    if (!addLine(line, PREVIEW_LIMIT - 200)) continue;
    if (used >= PREVIEW_LIMIT - 200) break;
  }

  return lines.length > 0 ? lines.join("\n").slice(0, PREVIEW_LIMIT) : undefined;
}

export function formatMaskedRequestForLog<TRequest, TResponse>(
  request: TRequest,
  extractor: RequestExtractor<TRequest, TResponse>,
  config: Pick<Config, "pii_detection" | "masking" | "secrets_detection">,
): string | undefined {
  return formatMaskedSpansForLog(
    extractor.extractTexts(request),
    logScanRoles({
      piiRoles: config.pii_detection.scan_roles,
      piiActive: config.pii_detection.enabled || config.masking.denylist.length > 0,
      secretRoles: config.secrets_detection.scan_roles,
      secretsActive: config.secrets_detection.enabled,
    }),
  );
}

export function logScanRoles(opts: {
  piiRoles: readonly string[];
  piiActive: boolean;
  secretRoles: readonly string[];
  secretsActive: boolean;
}): string[] {
  const active: string[][] = [];
  if (opts.piiActive) active.push([...opts.piiRoles]);
  if (opts.secretsActive) active.push([...opts.secretRoles]);
  if (active.length === 0) return [];
  const [first, ...rest] = active;
  return [...new Set(first)].filter((role) => rest.every((roles) => roles.includes(role)));
}

function labelSpan(span: TextSpan): string {
  if (span.role === "tool") return "tool result";
  if (span.role === "function") return "function result";
  if (span.role === "mcp") return "mcp result";
  if (span.role === "user") return "user prompt";
  return span.role ?? "unknown";
}
