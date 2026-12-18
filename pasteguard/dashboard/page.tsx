// Derived from PasteGuard 0.9.11 src/views/dashboard/page.tsx (Apache-2.0).
// Full-width responsive dashboard with window analysis, per-request masked
// message detail, and a master-detail workspace.
import type { FC } from "hono/jsx";

const STYLES = `
:root {
  color-scheme: light dark;
  --bg: #f6f5f3;
  --surface: #ffffff;
  --surface-2: #faf9f7;
  --surface-3: #f1efec;
  --border: #e7e5e4;
  --border-strong: #d6d3d1;
  --text: #1c1917;
  --text-2: #44403c;
  --muted: #78716c;
  --accent: #b45309;
  --accent-2: #92400e;
  --accent-bg: #fef3c7;
  --accent-soft: #fffbeb;
  --on-accent: #ffffff;
  --info: #2563eb;
  --info-bg: #dbeafe;
  --teal: #0d9488;
  --teal-bg: #ccfbf1;
  --success: #16a34a;
  --success-bg: #dcfce7;
  --error: #dc2626;
  --error-bg: #fee2e2;
  --shadow: 0 1px 2px rgba(28, 25, 23, 0.04), 0 12px 32px -18px rgba(28, 25, 23, 0.25);
  --shadow-sm: 0 1px 2px rgba(28, 25, 23, 0.05);
  --font: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
  --radius: 14px;
  --radius-sm: 10px;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0c0a09;
    --surface: #1c1917;
    --surface-2: #201d1b;
    --surface-3: #292524;
    --border: #2a2624;
    --border-strong: #44403c;
    --text: #fafaf9;
    --text-2: #e7e5e4;
    --muted: #a8a29e;
    --accent: #f59e0b;
    --accent-2: #fbbf24;
    --accent-bg: #451a03;
    --accent-soft: #1c1917;
    --on-accent: #1c1917;
    --info: #60a5fa;
    --info-bg: #172554;
    --teal: #2dd4bf;
    --teal-bg: #042f2e;
    --success: #4ade80;
    --success-bg: #052e16;
    --error: #f87171;
    --error-bg: #450a0a;
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 18px 40px -24px rgba(0, 0, 0, 0.8);
    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35);
  }
}
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; width: 100%; min-height: 100%; }
body {
  font-family: var(--font);
  background: radial-gradient(1100px 520px at 10% -10%, var(--accent-soft), transparent 60%), var(--bg);
  color: var(--text);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
button, input { font: inherit; }
::selection { background: var(--accent-bg); color: var(--accent-2); }
.app { min-height: 100vh; width: 100%; display: flex; flex-direction: column; }
.topbar {
  position: sticky; top: 0; z-index: 30; width: 100%;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px clamp(16px, 2.2vw, 36px);
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  box-shadow: var(--shadow-sm);
}
.brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 1.08rem; letter-spacing: -0.025em; color: var(--text); }
.brand svg { width: 30px; height: 30px; flex: 0 0 auto; }
.brand-text { display: inline-flex; align-items: baseline; }
.brand-text span { color: var(--accent); }
.topbar-right { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
.updated { font-family: var(--mono); font-size: 0.62rem; color: var(--muted); white-space: nowrap; }
.btn {
  border: 1px solid var(--border); background: var(--surface); color: var(--text-2);
  border-radius: 10px; padding: 7px 11px; font-size: 0.68rem; font-weight: 650;
  cursor: pointer; transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
  display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;
}
.btn:hover { border-color: var(--accent); color: var(--accent); }
.btn.small { padding: 4px 8px; font-size: 0.6rem; border-radius: 8px; }
.badge {
  display: inline-flex; align-items: center; gap: 4px; border-radius: 999px;
  padding: 2px 8px; font-family: var(--mono); font-size: 0.58rem; font-weight: 700;
  text-transform: uppercase; letter-spacing: 0.04em; border: 1px solid transparent;
  white-space: nowrap;
}
.badge.neutral { background: var(--surface-3); color: var(--text-2); border-color: var(--border); }
.badge.accent { background: var(--accent-bg); color: var(--accent); border-color: color-mix(in srgb, var(--accent) 25%, transparent); }
.badge.info { background: var(--info-bg); color: var(--info); border-color: color-mix(in srgb, var(--info) 25%, transparent); }
.badge.teal { background: var(--teal-bg); color: var(--teal); border-color: color-mix(in srgb, var(--teal) 25%, transparent); }
.badge.success { background: var(--success-bg); color: var(--success); border-color: color-mix(in srgb, var(--success) 25%, transparent); }
.badge.error { background: var(--error-bg); color: var(--error); border-color: color-mix(in srgb, var(--error) 25%, transparent); }
.badge.custom { background: var(--info-bg); color: var(--info); border-color: color-mix(in srgb, var(--info) 25%, transparent); }
.badge.entity { background: var(--teal-bg); color: var(--teal); border-color: color-mix(in srgb, var(--teal) 25%, transparent); }
.badge.secret { background: var(--error-bg); color: var(--error); border-color: color-mix(in srgb, var(--error) 25%, transparent); }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--success); display: inline-block; box-shadow: 0 0 0 3px color-mix(in srgb, var(--success) 18%, transparent); }
.page { width: 100%; max-width: none; padding: 18px clamp(16px, 2.2vw, 36px) 56px; display: flex; flex-direction: column; gap: 18px; }
.section { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.section-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px; }
.section-head h2, .panel-head h2 { margin: 0; font-size: 0.92rem; font-weight: 750; text-transform: uppercase; letter-spacing: 0.07em; color: var(--text-2); }
.hint { margin: 4px 0 0; color: var(--muted); font-size: 0.7rem; line-height: 1.45; }
.section-head .hint { max-width: 78ch; }
.section-subhead { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 4px; }
.section-subhead h3 { margin: 0; font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em; color: var(--muted); }
.segmented { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.seg {
  border: 1px solid var(--border); background: var(--surface); color: var(--text-2);
  border-radius: 999px; padding: 6px 12px; font-family: var(--mono); font-size: 0.66rem;
  font-weight: 600; cursor: pointer; transition: all 0.15s ease;
}
.seg:hover { border-color: var(--accent); color: var(--accent); }
.seg.active { background: var(--accent); color: var(--on-accent); border-color: var(--accent); box-shadow: 0 4px 14px -6px color-mix(in srgb, var(--accent) 60%, transparent); }
.kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; width: 100%; }
#window-stats { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.kpi {
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
  padding: 14px 16px; box-shadow: var(--shadow); min-width: 0;
}
.kpi-label { font-size: 0.62rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); }
.kpi-value { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: clamp(1.25rem, 1.8vw, 1.65rem); font-weight: 750; line-height: 1.15; margin-top: 6px; color: var(--text); letter-spacing: -0.02em; overflow-wrap: anywhere; }
.kpi-value.accent { color: var(--accent); }
.kpi-value.info { color: var(--info); }
.kpi-value.teal { color: var(--teal); }
.kpi-value.success { color: var(--success); }
.kpi-value.error { color: var(--error); }
.kpi-sub { font-size: 0.66rem; color: var(--muted); margin-top: 4px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); }
.panel-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 14px; }
.panel-grid > .panel { grid-column: span 4; }
.panel-grid > .panel--wide { grid-column: 1 / -1; }
.panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px 16px; box-shadow: var(--shadow); min-width: 0; }
.panel-title { font-size: 0.66rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 12px; display: flex; justify-content: space-between; gap: 8px; align-items: center; min-height: 16px; }
.bar-list { display: flex; flex-direction: column; gap: 7px; }
.bar-row { display: grid; grid-template-columns: minmax(120px, 180px) minmax(80px, 1fr) 52px; align-items: center; gap: 10px; min-width: 0; }
.bar-label { font-family: var(--mono); font-size: 0.64rem; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bar-track { height: 7px; background: var(--surface-3); border-radius: 999px; overflow: hidden; }
.bar-fill { height: 100%; background: var(--accent); border-radius: 999px; transition: width 0.3s ease; }
.bar-fill.secret { background: var(--error); }
.bar-fill.entity { background: var(--teal); }
.bar-count { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 0.68rem; text-align: right; color: var(--text); }
.timeline { display: flex; align-items: flex-end; gap: 3px; height: 190px; padding: 6px 4px 0; overflow-x: auto; }
.timeline-bucket { flex: 1 1 0; min-width: 8px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; gap: 5px; }
.timeline-bars { display: flex; align-items: flex-end; gap: 2px; height: 152px; width: 100%; justify-content: center; border-bottom: 1px solid var(--border); }
.timeline-bar { width: 42%; max-width: 14px; min-height: 1px; border-radius: 3px 3px 0 0; background: var(--accent); opacity: 0.9; }
.timeline-bar.requests { background: var(--info); opacity: 0.62; }
.timeline-label { font-family: var(--mono); font-size: 0.6rem; color: var(--muted); white-space: nowrap; }
.timeline-legend { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 0; font-size: 0.6rem; color: var(--muted); text-transform: none; letter-spacing: 0; font-weight: 500; }
.timeline-legend span { display: inline-flex; align-items: center; gap: 4px; }
.legend-dot { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
.note { min-height: 0; color: var(--muted); font-size: 0.64rem; line-height: 1.45; }
.workspace { display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(380px, 0.88fr); gap: 16px; align-items: start; width: 100%; }
.requests-panel { padding: 0; overflow: hidden; min-width: 0; }
.panel-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 10px; padding: 15px 18px; border-bottom: 1px solid var(--border); }
.request-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 0.68rem; color: var(--text-2); cursor: pointer; user-select: none; white-space: nowrap; }
.toggle input { accent-color: var(--accent); }
.search {
  background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px;
  padding: 8px 10px; color: var(--text); font-size: 0.72rem; min-width: 220px; width: 100%; max-width: 300px;
  outline: none; transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.search:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); }
.request-list { display: flex; flex-direction: column; max-height: calc(100vh - 330px); min-height: 260px; overflow: auto; }
.request-row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center;
  width: 100%; padding: 12px 16px; border: 0; border-bottom: 1px solid var(--border);
  border-left: 3px solid transparent; background: transparent; color: inherit; text-align: left; cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.request-row:hover { background: var(--surface-2); }
.request-row.selected { background: var(--accent-soft); border-left-color: var(--accent); }
.request-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.req-main { min-width: 0; }
.req-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 6px; min-width: 0; }
.req-id { font-family: var(--mono); font-size: 0.62rem; color: var(--muted); }
.req-time { font-family: var(--mono); font-size: 0.64rem; color: var(--text-2); }
.req-model { font-family: var(--mono); font-size: 0.64rem; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.req-chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.chip { font-family: var(--mono); font-size: 0.58rem; padding: 2px 6px; border-radius: 6px; background: var(--surface-3); border: 1px solid var(--border); color: var(--text-2); white-space: nowrap; }
.chip.entity { background: var(--teal-bg); border-color: color-mix(in srgb, var(--teal) 22%, transparent); color: var(--teal); }
.chip.secret { background: var(--error-bg); border-color: color-mix(in srgb, var(--error) 22%, transparent); color: var(--error); }
.chip.accent { background: var(--accent-bg); border-color: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--accent); }
.chip.warn { background: var(--accent-soft); border-color: var(--accent-bg); color: var(--accent-2); }
.req-side { font-family: var(--mono); font-size: 0.6rem; color: var(--muted); white-space: nowrap; }
.request-row:hover .req-side, .request-row.selected .req-side { color: var(--accent); }
.detail-panel { position: sticky; top: 78px; max-height: calc(100vh - 98px); overflow: auto; min-width: 0; }
.detail-mobile-bar { display: none; }
.detail-content { padding: 18px; display: flex; flex-direction: column; gap: 14px; }
.detail-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 10px; }
.detail-title { margin: 0; font-size: 1.02rem; font-weight: 750; letter-spacing: -0.015em; color: var(--text); }
.detail-sub { color: var(--muted); font-size: 0.68rem; margin-top: 4px; font-family: var(--mono); }
.detail-header-badges { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }
.detail-section { border-top: 1px solid var(--border); padding-top: 12px; }
.detail-section h3 { margin: 0 0 8px; font-size: 0.66rem; text-transform: uppercase; letter-spacing: 0.07em; color: var(--muted); font-weight: 700; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.preview {
  margin: 0; background: var(--surface-2); border: 1px solid var(--border); border-radius: 12px;
  padding: 12px; font-family: var(--mono); font-size: 0.67rem; line-height: 1.6; color: var(--text-2);
  white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; max-height: 360px; overflow: auto;
}
.ph { background: var(--accent-bg); color: var(--accent); padding: 1px 4px; border-radius: 4px; font-weight: 700; }
.ph.secret { background: var(--error-bg); color: var(--error); }
.masked-item { border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); padding: 8px 10px; margin-bottom: 6px; }
.masked-item:last-child { margin-bottom: 0; }
.masked-item-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.masked-item-examples { font-family: var(--mono); font-size: 0.6rem; color: var(--muted); margin-top: 4px; overflow-wrap: anywhere; }
.compare-field { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); padding: 10px; margin-bottom: 10px; }
.compare-field:last-child { margin-bottom: 0; }
.compare-field-head { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; }
.compare-path { font-family: var(--mono); font-size: 0.58rem; color: var(--muted); overflow-wrap: anywhere; }
.compare-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; }
.compare-col { min-width: 0; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); overflow: hidden; }
.compare-col-head { padding: 7px 10px; font-size: 0.58rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; gap: 6px; }
.compare-col-head.original { background: var(--surface-3); color: var(--text-2); }
.compare-col-head.masked { background: var(--accent-soft); color: var(--accent); }
.compare-pre { margin: 0; padding: 10px; font-family: var(--mono); font-size: 0.64rem; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; max-height: 280px; overflow: auto; color: var(--text-2); }
.orig-mark { background: var(--error-bg); border-radius: 4px; padding: 1px 3px; }
.replace-list { display: flex; flex-direction: column; gap: 5px; margin-top: 8px; }
.replace-row { display: grid; grid-template-columns: minmax(96px, auto) 1fr; gap: 8px; align-items: start; font-family: var(--mono); font-size: 0.6rem; }
.replace-placeholder { color: var(--accent); font-weight: 700; overflow-wrap: anywhere; }
.replace-original { color: var(--text-2); background: var(--error-bg); border: 1px solid color-mix(in srgb, var(--error) 25%, transparent); border-radius: 6px; padding: 2px 6px; overflow-wrap: anywhere; }
.meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); gap: 8px; }
.meta { background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px; min-width: 0; }
.meta-label { font-size: 0.54rem; text-transform: uppercase; letter-spacing: 0.07em; color: var(--muted); font-weight: 700; }
.meta-value { font-family: var(--mono); font-size: 0.64rem; color: var(--text); margin-top: 2px; overflow-wrap: anywhere; }
.notice { border-radius: 10px; padding: 9px 11px; font-size: 0.66rem; line-height: 1.5; border: 1px solid var(--border); background: var(--surface-2); color: var(--text-2); margin-bottom: 8px; }
.notice.warn { background: var(--accent-soft); border-color: var(--accent-bg); }
.notice.error { background: var(--error-bg); border-color: color-mix(in srgb, var(--error) 30%, transparent); color: var(--error); }
.empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 42px 20px; color: var(--muted); font-size: 0.74rem; text-align: center; }
.toast {
  position: fixed; right: 18px; bottom: 18px; z-index: 60; background: var(--text); color: var(--surface);
  padding: 9px 13px; border-radius: 10px; font-size: 0.7rem; box-shadow: var(--shadow);
  opacity: 0; transform: translateY(8px); transition: opacity 0.2s ease, transform 0.2s ease; pointer-events: none;
}
.toast.show { opacity: 1; transform: none; }
#all-time-entities { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 32px; }
#all-time-entities > .empty { grid-column: 1 / -1; }
@media (max-width: 1280px) {
  #window-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  #all-time-entities { grid-template-columns: 1fr; }
}
@media (max-width: 1100px) {
  .workspace { grid-template-columns: 1fr; }
  .panel-grid > .panel { grid-column: span 6; }
  .panel-grid > .panel--wide { grid-column: 1 / -1; }
  .detail-panel { position: fixed; inset: 0; z-index: 50; max-height: none; border-radius: 0; border: 0; display: none; }
  .detail-panel.open { display: block; }
  .detail-mobile-bar { display: flex; position: sticky; top: 0; z-index: 2; padding: 10px 14px; background: var(--surface); border-bottom: 1px solid var(--border); }
  body.drawer-open { overflow: hidden; }
  .request-list { max-height: 60vh; }
  #kpi-grid { order: 1; }
  #window-section { display: contents; }
  #window-section > .section-head { order: 2; }
  #window-section > #window-stats { order: 3; }
  .workspace { order: 4; }
  #window-section > .panel-grid { order: 5; }
  #window-section > #window-note { order: 6; }
  #alltime-section { order: 7; }
}
@media (max-width: 720px) {
  .topbar { position: static; align-items: flex-start; flex-wrap: wrap; padding: 12px 14px; }
  .topbar-right { justify-content: flex-start; width: 100%; }
  .page { padding: 14px 12px 36px; gap: 14px; }
  .panel-head { padding: 13px 14px; }
  .request-filters { width: 100%; }
  .search { max-width: none; min-width: 0; flex: 1 1 180px; }
  .request-row { padding: 11px 12px; }
  .detail-content { padding: 14px; }
  .request-list { max-height: 65vh; }
  #kpi-grid, #window-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .panel-grid > .panel { grid-column: 1 / -1; }
  .kpi { padding: 12px; }
  .bar-row { grid-template-columns: minmax(96px, 1fr) 1.4fr 44px; gap: 8px; }
}
`;

const CLIENT = `
var state = {
  stats: null,
  summary: null,
  logs: [],
  decorated: [],
  selectedId: null,
  detailOpen: false,
  windowSeconds: 0,
  maskedOnly: false,
  search: '',
  lastUpdated: null,
  loading: false,
  compareId: null,
  compare: null,
  compareLoading: false,
  compareError: null
};

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseList(value) {
  if (!value) return [];
  return String(value).split(',').map(function (part) { return part.trim(); }).filter(Boolean);
}

function parsePlaceholders(content) {
  var counts = {};
  var examples = {};
  var tokens = [];
  if (!content) return { counts: counts, examples: examples, tokens: tokens, truncated: false };
  var re = /\\[\\[([A-Z0-9_]+?)_\\d+\\]\\]/g;
  var match;
  while ((match = re.exec(content)) !== null) {
    var type = match[1];
    counts[type] = (counts[type] || 0) + 1;
    if (!examples[type]) examples[type] = [];
    if (examples[type].length < 3 && examples[type].indexOf(match[0]) === -1) examples[type].push(match[0]);
    if (tokens.indexOf(match[0]) === -1) tokens.push(match[0]);
  }
  return { counts: counts, examples: examples, tokens: tokens, truncated: content.length >= 19900 };
}

function countTotal(counts) {
  return Object.keys(counts).reduce(function (sum, key) { return sum + (counts[key] || 0); }, 0);
}

function countList(list) {
  var counts = {};
  (list || []).forEach(function (item) { counts[item] = (counts[item] || 0) + 1; });
  return counts;
}

function sortedEntries(counts) {
  return Object.keys(counts).map(function (key) { return [key, counts[key]]; })
    .sort(function (a, b) { return b[1] - a[1]; });
}

function categoryForType(type, entities, secrets) {
  if (/^(HOST_|CLIENT_NAME|CUSTOMER_ID|PROJECT_NAME|DENY)/i.test(type)) return 'custom';
  var secretLike = /(SECRET|PASSWORD|TOKEN|API_KEY|APIKEY|PRIVATE_KEY|JWT|BEARER|CONNECTION_STRING|COOKIE|CREDENTIAL|SESSION)/i;
  if ((secrets || []).indexOf(type) !== -1 || secretLike.test(type)) return 'secret';
  var piiLike = /(EMAIL|PHONE|PERSON|LOCATION|IP_ADDRESS|IPV4|IPV6|CREDIT_CARD|IBAN|VAT|RESIDENT|ADDRESS|NAME)/i;
  if ((entities || []).indexOf(type) !== -1 || piiLike.test(type)) return 'pii';
  return 'custom';
}

function categoryBadgeClass(category) {
  if (category === 'secret') return 'secret';
  if (category === 'pii') return 'entity';
  return 'custom';
}

function formatMaskedPreview(maskedContent, entities, secrets) {
  if (!maskedContent) return '<span class="hint">Masked content was not logged for this request.</span>';
  var escaped = escapeHtml(maskedContent);
  return escaped.replace(/\\[\\[([A-Z0-9_]+?)_\\d+\\]\\]/g, function (token, type) {
    var category = categoryForType(type, entities, secrets);
    return '<span class="ph' + (category === 'secret' ? ' secret' : '') + '">' + token + '</span>';
  });
}

function highlightOriginal(original, replacements) {
  var html = escapeHtml(original);
  (replacements || []).forEach(function (entry) {
    var needle = escapeHtml(entry.original || '');
    if (!needle) return;
    html = html.split(needle).join('<span class="orig-mark">' + needle + '</span>');
  });
  return html;
}

function ensureComparison(log) {
  var id = log && log.comparison_id;
  if (!id || !log.has_comparison) {
    state.compareId = null;
    state.compare = null;
    state.compareLoading = false;
    state.compareError = null;
    return;
  }
  if (state.compareId === id && (state.compareLoading || state.compare || state.compareError)) return;
  state.compareId = id;
  state.compare = null;
  state.compareError = null;
  state.compareLoading = true;
  fetch('/dashboard/api/compare?id=' + encodeURIComponent(id))
    .then(function (res) {
      if (!res.ok) {
        throw new Error(res.status === 404 ? 'expired or evicted from memory' : 'HTTP ' + res.status);
      }
      return res.json();
    })
    .then(function (data) {
      if (state.compareId !== id) return;
      state.compare = data;
      state.compareLoading = false;
      renderDetail();
    })
    .catch(function (err) {
      if (state.compareId !== id) return;
      state.compareLoading = false;
      state.compareError = String(err && err.message ? err.message : err);
      renderDetail();
    });
}

function compareSectionHtml(item) {
  var log = item.log;
  if (!item.isMasked) {
    return '<div class="detail-section"><h3>Original vs masked sent</h3>' +
      '<div class="notice">No masking was needed for this request. The original message and the message sent to the provider are identical.</div></div>';
  }
  if (!log.has_comparison || !log.comparison_id) {
    return '<div class="detail-section"><h3>Original vs masked sent</h3>' +
      '<div class="notice warn"><strong>Original-vs-masked comparison is unavailable for this request.</strong> Comparisons are captured in memory only (not SQLite), so older logs, entries before a PasteGuard restart/reload, or LRU-evicted requests cannot show the original. The masked message that was sent is shown below.</div></div>';
  }
  if (state.compareLoading || (!state.compare && !state.compareError)) {
    return '<div class="detail-section"><h3>Original vs masked sent</h3><div class="notice">Loading original vs masked comparison…</div></div>';
  }
  if (state.compareError) {
    return '<div class="detail-section"><h3>Original vs masked sent</h3>' +
      '<div class="notice warn"><strong>Comparison could not be loaded:</strong> ' + escapeHtml(state.compareError) + '.</div></div>';
  }
  var rec = state.compare;
  var fields = Array.isArray(rec.fields) ? rec.fields : [];
  var header = '<div class="req-chips" style="margin-bottom:8px">' +
    '<span class="chip accent">' + escapeHtml(rec.changedFields || fields.length) + ' changed field' + ((rec.changedFields || fields.length) === 1 ? '' : 's') + '</span>' +
    '<span class="chip secret">' + escapeHtml(rec.replacements || 0) + ' replacement' + ((rec.replacements || 0) === 1 ? '' : 's') + '</span>' +
    (rec.provider ? '<span class="chip">' + escapeHtml(String(rec.provider).toUpperCase()) + '</span>' : '') +
    (rec.model ? '<span class="chip">' + escapeHtml(rec.model) + '</span>' : '') +
    (rec.truncated ? '<span class="chip warn" title="Per-field or total capture limit reached; some changed fields may be omitted">Truncated capture</span>' : '') +
    '</div>' +
    '<div class="notice">Original text is kept <strong>in memory only</strong> inside PasteGuard for this local dashboard (not sent to the provider, not stored in SQLite). It expires on restart or LRU eviction (about 20 requests).</div>' +
    (rec.truncated ? '<div class="notice warn">Capture limit reached: some fields are truncated at 40,000 characters or omitted after 1,500,000 captured characters. The message actually sent is still fully masked upstream.</div>' : '');
  if (fields.length === 0) {
    return '<div class="detail-section"><h3>Original vs masked sent</h3>' + header +
      '<div class="notice warn">Masking was detected, but no changed text field was captured for this comparison.</div></div>';
  }
  var body = fields.map(function (field) {
    var title = '<div class="compare-field-head">' +
      '<span class="badge ' + (field.role ? 'neutral' : 'custom') + '">' + escapeHtml(field.role || 'field') + '</span>' +
      '<span class="compare-path">' + escapeHtml(field.path || field.label || '') + '</span>' +
      (field.truncated ? '<span class="chip warn">Field truncated</span>' : '') +
      '</div>';
    var replacements = Array.isArray(field.replacements) ? field.replacements : [];
    var replacementsHtml = replacements.length > 0
      ? '<div class="replace-list">' + replacements.map(function (entry) {
          return '<div class="replace-row">' +
            '<span class="replace-placeholder">' + escapeHtml(entry.placeholder) + '</span>' +
            '<span class="replace-original">' + escapeHtml(entry.original) + '</span>' +
            '</div>';
        }).join('') + '</div>'
      : '';
    return '<div class="compare-field">' + title +
      '<div class="compare-grid">' +
        '<div class="compare-col">' +
          '<div class="compare-col-head original"><span>Original message (not sent)</span><span>' + escapeHtml(String(field.original || '').length) + ' chars</span></div>' +
          '<pre class="compare-pre">' + highlightOriginal(field.original || '', replacements) + '</pre>' +
        '</div>' +
        '<div class="compare-col">' +
          '<div class="compare-col-head masked"><span>Masked message sent to provider</span><span>' + escapeHtml(String(field.masked || '').length) + ' chars</span></div>' +
          '<pre class="compare-pre">' + formatMaskedPreview(field.masked || '', item.entities, item.secrets) + '</pre>' +
        '</div>' +
      '</div>' + replacementsHtml + '</div>';
  }).join('');
  return '<div class="detail-section"><h3>Original vs masked sent</h3>' + header + body + '</div>';
}

function barsHtml(counts, variantFor, emptyText) {
  var entries = sortedEntries(counts || {});
  if (entries.length === 0) return '<div class="empty">' + escapeHtml(emptyText) + '</div>';
  var max = entries[0][1] || 1;
  return entries.slice(0, 15).map(function (entry) {
    var width = Math.max(2, Math.round((entry[1] / max) * 100));
    return '<div class="bar-row">' +
      '<div class="bar-label" title="' + escapeHtml(entry[0]) + '">' + escapeHtml(entry[0]) + '</div>' +
      '<div class="bar-track"><div class="bar-fill ' + variantFor(entry[0]) + '" style="width:' + width + '%"></div></div>' +
      '<div class="bar-count">' + entry[1].toLocaleString() + '</div>' +
      '</div>';
  }).join('');
}

function renderBars(id, counts, variantFor, emptyText) {
  var element = document.getElementById(id);
  if (element) element.innerHTML = barsHtml(counts, variantFor, emptyText);
}

function kpiCard(label, value, sub, accentClass) {
  return '<div class="kpi">' +
    '<div class="kpi-label">' + escapeHtml(label) + '</div>' +
    '<div class="kpi-value' + (accentClass ? ' ' + accentClass : '') + '">' + escapeHtml(value) + '</div>' +
    (sub ? '<div class="kpi-sub">' + escapeHtml(sub) + '</div>' : '') +
    '</div>';
}

function renderKpis() {
  var stats = state.stats;
  if (!stats) return;
  var entityCount = Array.isArray(stats.entity_breakdown) ? stats.entity_breakdown.length : 0;
  var kpis = [
    kpiCard('Total requests', stats.total_requests.toLocaleString(), 'all time'),
    kpiCard('PII-masked requests', stats.pii_requests.toLocaleString(), stats.pii_percentage + '% of requests', 'accent'),
    kpiCard('API requests', stats.api_requests.toLocaleString(), 'direct API'),
    kpiCard('Browser extension', (stats.browser_extension_requests || 0).toLocaleString(), 'extension'),
    kpiCard('Avg PII scan', stats.avg_scan_time_ms + 'ms', 'all time'),
    kpiCard('Requests / hour', stats.requests_last_hour.toLocaleString(), 'last hour'),
    kpiCard('Proxy requests', (stats.proxy_requests || 0).toLocaleString(), 'forwarded to upstream'),
    kpiCard('Entity types', entityCount.toLocaleString(), 'all time')
  ];
  var grid = document.getElementById('kpi-grid');
  if (grid) grid.innerHTML = kpis.join('');
  var modeBadge = document.getElementById('mode-badge');
  if (modeBadge) {
    modeBadge.textContent = String(stats.mode || '').toUpperCase();
    modeBadge.className = 'badge ' + (stats.mode === 'route' ? 'success' : 'accent');
  }
  var entityCounts = {};
  (stats.entity_breakdown || []).forEach(function (entry) { entityCounts[entry.entity] = entry.count; });
  renderBars('all-time-entities', entityCounts, function () { return 'entity'; }, 'No entity types detected yet');
}

function renderTimeline(data) {
  var element = document.getElementById('panel-timeline');
  if (!element) return;
  var buckets = Array.isArray(data.timeline) ? data.timeline : [];
  var totalRequests = buckets.reduce(function (sum, bucket) { return sum + (bucket.requests || 0); }, 0);
  if (buckets.length === 0 || totalRequests === 0) {
    element.innerHTML = '<div class="empty">No requests in this window</div>';
    return;
  }
  var maxRequests = Math.max.apply(null, buckets.map(function (bucket) { return bucket.requests || 0; }).concat([1]));
  var maxPlaceholders = Math.max.apply(null, buckets.map(function (bucket) { return bucket.placeholders || 0; }).concat([1]));
  var labelEvery = Math.max(1, Math.ceil(buckets.length / 8));
  element.innerHTML = '<div class="timeline">' + buckets.map(function (bucket, index) {
    var requestHeight = bucket.requests > 0 ? Math.max(2, Math.round((bucket.requests / maxRequests) * 100)) : 0;
    var placeholderHeight = bucket.placeholders > 0 ? Math.max(2, Math.round((bucket.placeholders / maxPlaceholders) * 100)) : 0;
    var label = index % labelEvery === 0 ? '<div class="timeline-label">' + escapeHtml(bucketLabel(bucket.start, data.bucket_seconds)) + '</div>' : '<div class="timeline-label">&nbsp;</div>';
    var title = new Date(bucket.start).toLocaleString() + ' | requests: ' + bucket.requests + ' | masked: ' + bucket.masked + ' | placeholders: ' + bucket.placeholders;
    return '<div class="timeline-bucket" title="' + escapeHtml(title) + '">' +
      '<div class="timeline-bars">' +
      '<div class="timeline-bar requests" style="height:' + requestHeight + '%"></div>' +
      '<div class="timeline-bar" style="height:' + placeholderHeight + '%"></div>' +
      '</div>' + label + '</div>';
  }).join('') + '</div>';
}

function bucketLabel(iso, bucketSeconds) {
  var date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  if (bucketSeconds >= 86400) return date.toLocaleDateString([], { month: 'short', day: '2-digit' });
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderWindow() {
  var summary = state.summary;
  if (!summary) return;
  var requests = summary.requests || 0;
  var masked = summary.masked_requests || 0;
  var pct = requests > 0 ? Math.round((masked / requests) * 100) : 0;
  var placeholderTypes = Object.keys(summary.placeholder_counts || {}).length;
  var entityTypes = Object.keys(summary.entity_counts || {}).length;
  var secretTypes = Object.keys(summary.secret_counts || {}).length;
  var truncated = summary.truncated_previews || 0;
  var statsElement = document.getElementById('window-stats');
  if (statsElement) {
    statsElement.innerHTML =
      kpiCard('Requests', requests.toLocaleString(), 'selected window') +
      kpiCard('Masked requests', masked.toLocaleString(), pct + '% of requests', 'accent') +
      kpiCard('Placeholders (preview)', (summary.total_placeholders || 0).toLocaleString(), placeholderTypes + ' types' + (truncated > 0 ? '; ' + truncated + ' previews truncated' : '')) +
      kpiCard('Entity / secret types', entityTypes.toLocaleString() + ' / ' + secretTypes.toLocaleString(), 'unique types') +
      kpiCard('Errors', (summary.error_requests || 0).toLocaleString(), 'HTTP 4xx/5xx', (summary.error_requests || 0) > 0 ? 'error' : '') +
      kpiCard('Avg scan', (summary.avg_scan_time_ms || 0) + 'ms', 'avg latency ' + (summary.avg_latency_ms || 0) + 'ms');
  }
  renderBars('panel-placeholders', summary.placeholder_counts || {}, function (type) {
    return categoryForType(type, [], []) === 'secret' ? 'secret' : '';
  }, 'No masked placeholders in this window');
  renderBars('panel-entities', summary.entity_counts || {}, function () { return 'entity'; }, 'No entity detections in this window');
  renderBars('panel-secrets', summary.secret_counts || {}, function () { return 'secret'; }, 'No secret detections in this window');
  renderTimeline(summary);
  var noteElement = document.getElementById('window-note');
  if (noteElement) {
    var notes = [];
    if (summary.sample_capped) notes.push('Summary uses the latest ' + (summary.sample_limit || 1000) + ' requests; older requests are outside this sample.');
    if (truncated > 0) notes.push(truncated + ' stored preview(s) were truncated at 20,000 characters; placeholder counts for those requests may be partial.');
    noteElement.textContent = notes.join(' ');
  }
}

function decorate(log) {
  var entities = parseList(log.entities);
  var secrets = parseList(log.secrets_types);
  var parsed = parsePlaceholders(log.masked_content);
  var secretCounts = countList(secrets);
  var total = countTotal(parsed.counts);
  var isError = typeof log.status_code === 'number' && log.status_code >= 400;
  var isMasked = !!log.pii_detected || !!log.secrets_detected || total > 0;
  return {
    log: log,
    logId: log.id != null ? log.id : 0,
    entities: entities,
    secrets: secrets,
    parsed: parsed,
    secretCounts: secretCounts,
    total: total,
    isError: isError,
    isMasked: isMasked,
    source: log.source || log.provider || 'api',
    time: new Date(log.timestamp)
  };
}

function decorateAll() {
  state.decorated = state.logs.map(decorate).sort(function (a, b) { return b.time - a.time; });
}

function isMaskedItem(item) {
  return item.isMasked;
}

function windowCutoff() {
  return state.windowSeconds > 0 ? Date.now() - state.windowSeconds * 1000 : 0;
}

function logsInWindow() {
  var cutoff = windowCutoff();
  return state.decorated.filter(function (item) {
    if (state.windowSeconds === 0) return true;
    return Number.isFinite(item.time.getTime()) && item.time.getTime() >= cutoff;
  });
}

function matchesSearch(item) {
  var query = state.search.trim().toLowerCase();
  if (!query) return true;
  var log = item.log;
  var parts = [
    log.id,
    log.model,
    log.source,
    log.provider,
    log.status_code,
    log.entities,
    log.secrets_types,
    log.error_message
  ];
  Object.keys(item.parsed.counts).forEach(function (key) { parts.push(key); });
  return parts.join(' ').toLowerCase().indexOf(query) !== -1;
}

function filteredLogs() {
  var inWindow = logsInWindow();
  return inWindow.filter(function (item) {
    if (state.maskedOnly && !isMaskedItem(item)) return false;
    return matchesSearch(item);
  });
}

function findSelected() {
  if (state.selectedId == null) return null;
  for (var i = 0; i < state.decorated.length; i++) {
    if (state.decorated[i].logId === state.selectedId) return state.decorated[i];
  }
  return null;
}

function sourceClass(source) {
  if (source === 'openai') return 'info';
  if (source === 'anthropic') return 'accent';
  if (source === 'codex' || source === 'local') return 'success';
  if (source === 'browser_extension') return 'teal';
  return 'neutral';
}

function sourceLabel(source) {
  return source === 'browser_extension' ? 'Extension' : String(source || '').toUpperCase();
}

function renderRequestList() {
  var inWindow = logsInWindow();
  var filtered = filteredLogs();
  if (state.selectedId == null || !filtered.some(function (item) { return item.logId === state.selectedId; })) {
    state.selectedId = filtered.length > 0 ? filtered[0].logId : null;
  }
  var countElement = document.getElementById('logs-count');
  if (countElement) {
    countElement.textContent = inWindow.length + ' in window | ' + filtered.length + ' shown | latest ' + state.logs.length + ' fetched';
  }
  var list = document.getElementById('request-list');
  if (!list) return;
  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty"><strong>No requests match</strong><span>Try another time window, clear the masked-only filter, or adjust the search.</span></div>';
    renderDetail();
    return;
  }
  list.innerHTML = filtered.slice(0, 100).map(function (item) {
    var log = item.log;
    var selected = item.logId === state.selectedId;
    var chips = [];
    var entities = item.entities;
    var secrets = item.secrets;
    var parsed = item.parsed;
    entities.forEach(function (type) {
      var count = parsed.counts[type] || 0;
      chips.push('<span class="chip entity" title="Detected entity type">' + escapeHtml(type) + (count > 0 ? ' x' + count : '') + '</span>');
    });
    secrets.forEach(function (type) {
      var count = item.secretCounts[type] || parsed.counts[type] || 0;
      chips.push('<span class="chip secret" title="Detected secret type">' + escapeHtml(type) + (count > 0 ? ' x' + count : '') + '</span>');
    });
    sortedEntries(parsed.counts).forEach(function (entry) {
      if (entities.indexOf(entry[0]) === -1 && secrets.indexOf(entry[0]) === -1) {
        var category = categoryForType(entry[0], entities, secrets);
        chips.push('<span class="chip ' + (category === 'secret' ? 'secret' : 'accent') + '" title="Placeholder in preview">' + escapeHtml(entry[0]) + ' x' + entry[1] + '</span>');
      }
    });
    if (chips.length > 8) {
      var extra = chips.length - 8;
      chips = chips.slice(0, 8);
      chips.push('<span class="chip">+' + extra + ' more</span>');
    }
    if (parsed.truncated) chips.push('<span class="chip warn" title="Stored masked preview was truncated at 20,000 characters">Preview truncated</span>');
    else if (item.total > 0) chips.push('<span class="chip accent">' + item.total + ' in preview</span>');
    else if (item.isMasked) chips.push('<span class="chip warn" title="Detected types are recorded, but no placeholders appear in the stored preview">No preview placeholders</span>');
    else chips.push('<span class="chip">No masked items</span>');
    if (chips.length === 0) chips.push('<span class="chip">No masked items</span>');
    var statusBadge = item.isError
      ? '<span class="badge error">' + escapeHtml(log.status_code) + '</span>'
      : '<span class="badge success">OK</span>';
    var sourceBadge = '<span class="badge ' + sourceClass(item.source) + '">' + escapeHtml(sourceLabel(item.source)) + '</span>';
    return '<button type="button" class="request-row' + (selected ? ' selected' : '') + '" onclick="selectRequest(' + item.logId + ')">' +
      '<div class="req-main">' +
        '<div class="req-top">' +
          '<span class="req-id">#' + escapeHtml(item.logId) + '</span>' +
          '<span class="req-time">' + escapeHtml(item.time.toLocaleTimeString()) + '</span>' +
          sourceBadge + statusBadge +
          '<span class="req-model" title="' + escapeHtml(log.model) + '">' + escapeHtml(log.model || 'unknown') + '</span>' +
        '</div>' +
        '<div class="req-chips">' + chips.join('') + '</div>' +
      '</div>' +
      '<div class="req-side">View details &rarr;</div>' +
      '</button>';
  }).join('');
  renderDetail();
}

function metaItem(label, value) {
  return '<div class="meta"><div class="meta-label">' + escapeHtml(label) + '</div><div class="meta-value">' + escapeHtml(value == null || value === '' ? '—' : value) + '</div></div>';
}

function maskedItemsHtml(item) {
  var entities = item.entities;
  var secrets = item.secrets;
  var parsed = item.parsed;
  var entries = sortedEntries(parsed.counts);
  if (entries.length > 0) {
    return entries.map(function (entry) {
      var type = entry[0];
      var count = entry[1];
      var category = categoryForType(type, entities, secrets);
      var examples = (parsed.examples[type] || []).join(' ');
      return '<div class="masked-item">' +
        '<div class="masked-item-head">' +
          '<span class="badge ' + categoryBadgeClass(category) + '">' + escapeHtml(type) + '</span>' +
          '<span class="chip">x' + count + ' placeholder' + (count === 1 ? '' : 's') + '</span>' +
          '<span class="badge neutral">' + escapeHtml(category) + '</span>' +
        '</div>' +
        (examples ? '<div class="masked-item-examples">' + escapeHtml(examples) + '</div>' : '') +
        '</div>';
    }).join('');
  }
  var rows = [];
  entities.forEach(function (type) {
    var category = categoryForType(type, entities, secrets);
    rows.push('<div class="masked-item"><div class="masked-item-head">' +
      '<span class="badge ' + categoryBadgeClass(category) + '">' + escapeHtml(type) + '</span>' +
      '<span class="badge neutral">entity type</span>' +
      '<span class="chip">count unavailable in stored preview</span>' +
      '</div></div>');
  });
  secrets.forEach(function (type) {
    var count = item.secretCounts[type] || 0;
    rows.push('<div class="masked-item"><div class="masked-item-head">' +
      '<span class="badge secret">' + escapeHtml(type) + '</span>' +
      '<span class="badge neutral">secret</span>' +
      '<span class="chip">x' + count + ' recorded</span>' +
      '</div></div>');
  });
  if (rows.length === 0) return '<div class="empty"><strong>No masked items</strong><span>No PII or secret types were recorded for this request.</span></div>';
  return rows.join('');
}

function renderDetail() {
  var panel = document.getElementById('detail-panel');
  if (!panel) return;
  var item = findSelected();
  if (!item) {
    state.detailOpen = false;
    panel.classList.remove('open');
    document.body.classList.remove('drawer-open');
    panel.innerHTML = '<div class="empty"><strong>Select a request</strong><span>Choose a request from the list to inspect its masked message, masked items, and metadata.</span></div>';
    return;
  }
  var isMobile = window.innerWidth <= 1100;
  panel.classList.toggle('open', state.detailOpen && isMobile);
  document.body.classList.toggle('drawer-open', state.detailOpen && isMobile);
  var log = item.log;
  ensureComparison(log);
  var entities = item.entities;
  var secrets = item.secrets;
  var parsed = item.parsed;
  var statusLabel = item.isError ? 'HTTP ' + log.status_code : 'OK';
  var headerBadges = '<span class="badge ' + sourceClass(item.source) + '">' + escapeHtml(sourceLabel(item.source)) + '</span>' +
    '<span class="badge ' + (item.isError ? 'error' : 'success') + '">' + escapeHtml(statusLabel) + '</span>' +
    '<span class="badge neutral">' + escapeHtml(log.model || 'unknown') + '</span>';
  var summaryChips = '<div class="req-chips">' +
    '<span class="chip entity">' + entities.length + ' entity type' + (entities.length === 1 ? '' : 's') + '</span>' +
    '<span class="chip secret">' + secrets.length + ' secret type' + (secrets.length === 1 ? '' : 's') + '</span>' +
    '<span class="chip accent">' + item.total + ' placeholder' + (item.total === 1 ? '' : 's') + ' in preview</span>' +
    (parsed.truncated ? '<span class="chip warn">Preview truncated</span>' : '') +
    '</div>';
  var previewNotice = '';
  if (log.masked_content) {
    if (parsed.truncated) {
      previewNotice += '<div class="notice warn"><strong>Preview truncated at 20,000 characters.</strong> Placeholder counts below are partial.' + (item.total === 0 ? ' No placeholders appear in the stored preview; the request was still masked and detected types are shown below.' : '') + '</div>';
    }
  } else {
    previewNotice += '<div class="notice warn">Masked content was not logged for this request (log content disabled or request rejected). Detected types from the masking pass are shown below.</div>';
  }
  var maskedPreview = '<pre class="preview">' + formatMaskedPreview(log.masked_content, entities, secrets) + '</pre>';
  var maskedItemsNote = entriesUnavailableNote(item);
  var maskedItems = '<div class="detail-section"><h3>Masked items</h3>' + maskedItemsNote + maskedItemsHtml(item) + '</div>';
  var meta = '<div class="detail-section"><h3>Metadata</h3><div class="meta-grid">' +
    metaItem('Timestamp', item.time.toLocaleString()) +
    metaItem('Request ID', item.logId) +
    metaItem('Mode', log.mode) +
    metaItem('Source', log.source) +
    metaItem('Provider', log.provider) +
    metaItem('Model', log.model) +
    metaItem('Status', log.status_code == null ? (item.isError ? 'error' : 'OK') : log.status_code) +
    metaItem('Latency', log.latency_ms + 'ms') +
    metaItem('Scan time', log.scan_time_ms + 'ms') +
    metaItem('Prompt tokens', log.prompt_tokens == null ? '—' : log.prompt_tokens) +
    metaItem('Completion tokens', log.completion_tokens == null ? '—' : log.completion_tokens) +
    metaItem('User agent', String(log.user_agent || '—').slice(0, 180)) +
    '</div></div>';
  var errorSection = '';
  if (item.isError || log.error_message) {
    errorSection = '<div class="detail-section"><h3>Error</h3><div class="notice error">' + escapeHtml(log.error_message || ('HTTP ' + log.status_code)) + '</div></div>';
  }
  var content = '<div class="detail-mobile-bar"><button type="button" class="btn small" onclick="closeDetail()">&larr; Back to requests</button></div>' +
    '<div class="detail-content">' +
    '<div class="detail-head">' +
      '<div><h2 class="detail-title">Request #' + escapeHtml(item.logId) + '</h2>' +
      '<div class="detail-sub">' + escapeHtml(item.time.toLocaleString()) + ' · ' + escapeHtml(log.provider || log.source || '') + '</div></div>' +
      '<div class="detail-header-badges">' + headerBadges + '</div>' +
    '</div>' +
    summaryChips +
    compareSectionHtml(item) +
    maskedItems +
    '<div class="detail-section">' +
      '<h3>Masked message' + (log.masked_content ? '<button type="button" class="btn small" onclick="copyPreview()">Copy preview</button>' : '') + '</h3>' +
      previewNotice + maskedPreview +
    '</div>' +
    errorSection +
    meta +
    '</div>';
  panel.innerHTML = content;
}

function entriesUnavailableNote(item) {
  if (item.total > 0) return '';
  if (item.entities.length === 0 && item.secrets.length === 0) return '';
  return '<div class="notice">Placeholder counts are unavailable because the stored masked preview is missing or truncated. Entity types come from the full masking pass; secret counts come from the recorded secret types.</div>';
}

function selectRequest(logId) {
  state.selectedId = logId;
  state.detailOpen = true;
  renderRequestList();
  renderDetail();
  var panel = document.getElementById('detail-panel');
  if (panel && window.innerWidth <= 1100) panel.scrollTop = 0;
}

function closeDetail() {
  state.detailOpen = false;
  var panel = document.getElementById('detail-panel');
  if (panel) panel.classList.remove('open');
  document.body.classList.remove('drawer-open');
}

function syncDetailLayout() {
  var panel = document.getElementById('detail-panel');
  if (panel) panel.classList.toggle('open', state.detailOpen && window.innerWidth <= 1100);
  document.body.classList.toggle('drawer-open', state.detailOpen && window.innerWidth <= 1100);
}

function setWindow(seconds) {
  state.windowSeconds = seconds;
  document.querySelectorAll('#window-buttons .seg').forEach(function (button) {
    var value = Number(button.getAttribute('data-window'));
    if (value === seconds) button.classList.add('active');
    else button.classList.remove('active');
  });
  renderRequestList();
  fetchSummaryOnly();
}

function toggleMaskedOnly() {
  var checkbox = document.getElementById('masked-only');
  state.maskedOnly = !!(checkbox && checkbox.checked);
  renderRequestList();
}

function setSearch(value) {
  state.search = String(value || '');
  renderRequestList();
}

function copyPreview() {
  var item = findSelected();
  if (!item || !item.log.masked_content) {
    showToast('No masked preview available');
    return;
  }
  var text = item.log.masked_content;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () { showToast('Masked preview copied'); }, function () { showToast('Copy failed'); });
  } else {
    var area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); showToast('Masked preview copied'); } catch (err) { showToast('Copy failed'); }
    document.body.removeChild(area);
  }
}

var toastTimer = null;
function showToast(message) {
  var toast = document.getElementById('toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 2200);
}

async function fetchSummaryOnly() {
  try {
    var res = await fetch('/dashboard/api/summary?window=' + state.windowSeconds);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    state.summary = await res.json();
    renderWindow();
    updateUpdated();
  } catch (err) {
    console.error('Failed to fetch summary:', err);
  }
}

async function refreshAll(manual) {
  if (state.loading) return;
  if (!manual && document.hidden) return;
  state.loading = true;
  try {
    var results = await Promise.all([
      fetch('/dashboard/api/stats'),
      fetch('/dashboard/api/summary?window=' + state.windowSeconds),
      fetch('/dashboard/api/logs?limit=100')
    ]);
    if (!results[0].ok || !results[1].ok || !results[2].ok) {
      throw new Error('HTTP ' + results[0].status + '/' + results[1].status + '/' + results[2].status);
    }
    var data = await Promise.all([results[0].json(), results[1].json(), results[2].json()]);
    state.stats = data[0];
    state.summary = data[1];
    state.logs = Array.isArray(data[2].logs) ? data[2].logs : [];
    decorateAll();
    var listEl = document.getElementById('request-list');
    var panelEl = document.getElementById('detail-panel');
    var listScroll = listEl ? listEl.scrollTop : 0;
    var detailScroll = panelEl ? panelEl.scrollTop : 0;
    var previousSelected = state.selectedId;
    renderKpis();
    renderWindow();
    renderRequestList();
    if (listEl) listEl.scrollTop = listScroll;
    if (panelEl) panelEl.scrollTop = state.selectedId === previousSelected ? detailScroll : 0;
    updateUpdated();
    if (manual) showToast('Dashboard refreshed');
  } catch (err) {
    console.error('Failed to refresh dashboard:', err);
    var updated = document.getElementById('updated');
    if (updated) updated.textContent = 'Update failed';
    if (manual) showToast('Refresh failed');
  } finally {
    state.loading = false;
  }
}

function updateUpdated() {
  var updated = document.getElementById('updated');
  if (updated) updated.textContent = 'Updated ' + new Date().toLocaleTimeString();
}

refreshAll(false);
setInterval(function () { refreshAll(false); }, 10000);
document.addEventListener('visibilitychange', function () {
  if (!document.hidden) refreshAll(false);
});
window.addEventListener('resize', syncDetailLayout);
`;

const DashboardPage: FC = () => (
	<html lang="en">
		<head>
			<meta charset="UTF-8" />
			<meta name="viewport" content="width=device-width, initial-scale=1.0" />
			<title>PasteGuard Dashboard</title>
			<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
			<style dangerouslySetInnerHTML={{ __html: STYLES }} />
		</head>
		<body>
			<div class="app">
				<header class="topbar">
					<div class="brand">
						<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
							<path
								d="M32 6C20 6 12 12 12 12v20c0 12 8 22 20 26 12-4 20-14 20-26V12s-8-6-20-6z"
								stroke="var(--accent)"
								stroke-width="3"
								fill="none"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<rect x="22" y="24" width="20" height="4" rx="2" fill="var(--accent)" />
							<rect x="22" y="32" width="14" height="4" rx="2" fill="var(--accent)" opacity="0.6" />
							<rect x="22" y="40" width="17" height="4" rx="2" fill="var(--accent)" opacity="0.3" />
						</svg>
						<span class="brand-text">Paste<span>Guard</span></span>
					</div>
					<div class="topbar-right">
						<span id="mode-badge" class="badge neutral">
							—
						</span>
						<span class="badge success">
							<i class="dot" /> Live
						</span>
						<span id="updated" class="updated">
							—
						</span>
						<button type="button" class="btn" onclick="refreshAll(true)">
							Refresh
						</button>
					</div>
				</header>
				<main class="page">
					<section class="kpi-grid" id="kpi-grid">
						<div class="kpi">
							<div class="kpi-label">Loading</div>
							<div class="kpi-value">—</div>
						</div>
					</section>

					<section class="section" id="window-section">
						<div class="section-head">
							<div>
								<h2>Window analysis</h2>
								<p class="hint">
									Masked data in the selected time window from the latest 1000 requests of this
									instance. Placeholder counts use the stored masked preview (up to 20,000
									characters per request); entity counts are per request.
								</p>
							</div>
							<div class="segmented" id="window-buttons">
								<button type="button" class="seg" data-window="300" onclick="setWindow(300)">
									5m
								</button>
								<button type="button" class="seg" data-window="900" onclick="setWindow(900)">
									15m
								</button>
								<button type="button" class="seg" data-window="3600" onclick="setWindow(3600)">
									1h
								</button>
								<button type="button" class="seg" data-window="21600" onclick="setWindow(21600)">
									6h
								</button>
								<button type="button" class="seg" data-window="86400" onclick="setWindow(86400)">
									24h
								</button>
								<button type="button" class="seg" data-window="604800" onclick="setWindow(604800)">
									7d
								</button>
								<button type="button" class="seg active" data-window="0" onclick="setWindow(0)">
									All
								</button>
							</div>
						</div>
						<div id="window-stats" class="kpi-grid">
							<div class="kpi">
								<div class="kpi-label">Loading</div>
								<div class="kpi-value">—</div>
							</div>
						</div>
						<div class="panel-grid">
							<div class="panel panel--wide">
								<div class="panel-title">
									<span>Timeline: requests vs masked placeholders</span>
									<div class="timeline-legend">
										<span>
											<i class="legend-dot" style="background: var(--info)" /> Requests
										</span>
										<span>
											<i class="legend-dot" style="background: var(--accent)" /> Masked placeholders
										</span>
									</div>
								</div>
								<div id="panel-timeline">
									<div class="empty">Loading...</div>
								</div>
							</div>
							<div class="panel">
								<div class="panel-title">Masked placeholders in window (stored preview)</div>
								<div id="panel-placeholders" class="bar-list">
									<div class="empty">Loading...</div>
								</div>
							</div>
							<div class="panel">
								<div class="panel-title">Entity types by request (window)</div>
								<div id="panel-entities" class="bar-list">
									<div class="empty">Loading...</div>
								</div>
							</div>
							<div class="panel">
								<div class="panel-title">Secret detections (window)</div>
								<div id="panel-secrets" class="bar-list">
									<div class="empty">Loading...</div>
								</div>
							</div>
						</div>
						<div id="window-note" class="note" />
					</section>

					<section class="workspace">
						<div class="card requests-panel">
							<div class="panel-head">
								<div>
									<h2>Requests</h2>
									<p class="hint" id="logs-count">
										Loading requests...
									</p>
								</div>
								<div class="request-filters">
									<label class="toggle">
										<input type="checkbox" id="masked-only" onchange="toggleMaskedOnly()" />{' '}
										Masked only
									</label>
									<input
										id="search"
										class="search"
										type="search"
										placeholder="Search id, model, entity, secret..."
										oninput="setSearch(this.value)"
									/>
								</div>
							</div>
							<div id="request-list" class="request-list">
								<div class="empty">Loading requests...</div>
							</div>
						</div>
						<aside class="card detail-panel" id="detail-panel">
							<div class="empty">
								<strong>Select a request</strong>
								<span>
									Choose a request from the list to inspect its masked message, masked
									items, and metadata.
								</span>
							</div>
						</aside>
					</section>

					<section class="section" id="alltime-section">
						<div class="section-subhead">
							<h3>All-time entity distribution</h3>
							<span class="hint">Entity types across all stored requests on this instance</span>
						</div>
						<div class="panel">
							<div id="all-time-entities" class="bar-list">
								<div class="empty">Loading...</div>
							</div>
						</div>
					</section>
				</main>
			</div>
			<script dangerouslySetInnerHTML={{ __html: CLIENT }} />
		</body>
	</html>
);

export default DashboardPage;
