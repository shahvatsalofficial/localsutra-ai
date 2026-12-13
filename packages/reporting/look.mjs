// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

/** HTML report presentation: share-safe redaction, theme tokens, layout CSS. */

const HOME_PATH = /(?:[A-Za-z]:\\Users\\[^\\"'<>\s]+(?:\\[^\\"'<>\s]+)*|\/Users\/[^/"'<>\s]+(?:\/[^/"'<>\s]+)*|\/home\/[^/"'<>\s]+(?:\/[^/"'<>\s]+)*)/g;
const HOST_LIKE = /\b(?:[a-z0-9][-a-z0-9]*\.)+(?:local|lan|internal|corp|home)\b/gi;
const IPV4 = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d{1,2})\.){3}(?:25[0-5]|2[0-4]\d|1?\d{1,2})\b/g;
const IPV6 = /\[(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}\]/gi;
const MODEL_FILE = /(?:[A-Za-z]:\\[^"'<>\s]+|\/[^"'<>\s]+)\.(?:gguf|safetensors|bin|ggml)(?:\b|$)/gi;
const MODEL_FILE_BARE = /[\w.-]+\.(?:gguf|safetensors|ggml)\b/gi;

/** Meta row labels omitted entirely in HTML share view (paths/sources). */
export const SHARE_OMIT_META_LABELS = new Set(['Hardware source']);

/**
 * Redact host-specific strings for HTML share view. Uses only text already in the report.
 * @param {string} text
 * @returns {string}
 */
export function sanitizeShareHtmlText(text) {
  let s = String(text);
  s = s.replace(HOME_PATH, '[path]');
  s = s.replace(/[A-Za-z]:\\Users\\[^\\"'<>\s]+/g, 'C:\\Users\\[user]');
  s = s.replace(MODEL_FILE, '[model-file]');
  s = s.replace(MODEL_FILE_BARE, '[model-file]');
  s = s.replace(IPV6, '[address]');
  s = s.replace(IPV4, '[address]');
  s = s.replace(HOST_LIKE, '[host]');
  return s;
}

/**
 * Endpoint line for share-safe HTML: keep runtime scope, drop host/port details.
 * @param {string|undefined|null} endpoint
 * @param {boolean} shareSafe
 * @returns {string}
 */
export function formatEndpointForHtml(endpoint, shareSafe) {
  const e = endpoint == null ? '' : String(endpoint);
  if (!shareSafe || !e) return e;
  if (/^https?:\/\/127\.0\.0\.1|localhost|\[::1\]/i.test(e) || /127\.0\.0\.1/.test(e)) return 'loopback HTTP (endpoint redacted)';
  if (e.includes('[address]')) return 'endpoint redacted';
  return sanitizeShareHtmlText(e);
}

/**
 * Scan rendered HTML for patterns that should not appear in share view.
 * @param {string} html
 * @returns {{safe: boolean, hits: string[]}}
 */
export function shareSafeHtmlScan(html) {
  const hits = [];
  const s = String(html);
  if (HOME_PATH.test(s.replace(/\[path\]/g, ''))) hits.push('home-path');
  HOME_PATH.lastIndex = 0;
  if (/\bUsers\\[A-Za-z][^\\<]+\s*\\/i.test(s) && !/\[user\]/.test(s)) hits.push('windows-user-path');
  if (IPV4.test(s)) hits.push('ipv4');
  IPV4.lastIndex = 0;
  if (/\.(?:gguf|safetensors)\b/i.test(s) && !/\[model-file\]/.test(s)) hits.push('model-filename');
  if (HOST_LIKE.test(s)) hits.push('hostname');
  HOST_LIKE.lastIndex = 0;
  return {safe: hits.length === 0, hits};
}

export const LOOK_CSS = `:root{--deep:#0E1120;--indigo:#2B3A9E;--glow:#9DB0FF;--bg:#f4f6fc;--card:#fff;--ink:#0E1120;--mute:#4a5568;--line:#d4daf0;--brand:var(--indigo);--ok:#1a7f5a;--warn:#a15c00;--bad:#b3261e}@media(prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:var(--deep);--card:#161b2e;--ink:#e8ecff;--mute:color-mix(in srgb,var(--glow) 72%,var(--deep));--line:#2B3A9E;--brand:var(--glow);--ok:#5fd4a8;--warn:#f0b254;--bad:#ff8a80}}[data-theme="deep"]{--bg:var(--deep);--card:#161b2e;--ink:#e8ecff;--mute:color-mix(in srgb,var(--glow) 72%,var(--deep));--line:#2B3A9E;--brand:var(--glow)}[data-theme="light"]{--bg:#f4f6fc;--card:#fff;--ink:#0E1120;--mute:#4a5568;--line:#d4daf0;--brand:var(--indigo)}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,Segoe UI,sans-serif;-webkit-text-size-adjust:100%}main{width:100%;max-width:min(1040px,100%);margin:0 auto;padding:1.25rem clamp(.75rem,3vw,1.5rem) 3rem}h1{font-size:clamp(1.25rem,4vw,1.6rem);margin:.2rem 0 .75rem;line-height:1.25;color:var(--brand)}h2{font-size:1.1rem;margin:1.75rem 0 .5rem;border-bottom:1px solid var(--line);padding-bottom:.3rem}.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem 1.15rem;margin:.85rem 0}dl{display:grid;grid-template-columns:minmax(0,max-content) minmax(0,1fr);gap:.25rem .85rem;margin:0}dt{color:var(--mute);font-size:.9rem}dd{margin:0;overflow-wrap:anywhere;word-break:break-word}.scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--line);border-radius:10px;background:var(--card);max-width:100%}table{border-collapse:collapse;width:100%;font-size:.88rem}th,td{text-align:left;padding:.45rem .55rem;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere;word-break:break-word}th{color:var(--mute);font-weight:600;font-size:.8rem}tr:last-child td{border-bottom:0}.verdict{border-left:6px solid var(--warn);font-size:1rem}.verdict-hero{margin-top:0;border-left-width:8px;background:linear-gradient(135deg,var(--card) 0%,color-mix(in srgb,var(--brand) 10%,var(--card)) 100%)}.verdict-hero .verdict-kicker{font-size:.72rem;text-transform:uppercase;letter-spacing:.08em;color:var(--mute);margin:0 0 .35rem;font-weight:600}.verdict-hero .verdict-value{display:block;font-size:clamp(1.35rem,5vw,1.75rem);font-weight:700;line-height:1.2;color:var(--brand);margin:0 0 .5rem}.verdict.bad{border-color:var(--bad)}.verdict.good{border-color:var(--ok)}.pill{display:inline-block;padding:.02rem .5rem;border-radius:99px;font-size:.76rem;border:1px solid currentColor;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}.pill.ok{color:var(--ok)}.pill.warn{color:var(--warn)}.pill.bad{color:var(--bad)}.note{color:var(--mute);font-style:italic;font-size:.95rem}pre{overflow:auto;background:var(--card);border:1px solid var(--line);padding:.85rem;border-radius:8px;white-space:pre-wrap;max-width:100%;font-size:.82rem}footer{color:var(--mute);font-size:.82rem;margin-top:2rem;border-top:1px solid var(--line);padding-top:1rem}ul{padding-left:1.2rem;margin:.5rem 0}@media(max-width:640px){dl{grid-template-columns:1fr}dt{margin-top:.35rem}}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}@media print{body{background:#fff!important;color:#000!important}main{padding:.75rem;max-width:100%}.card,.scroll,.verdict-hero{break-inside:avoid;box-shadow:none}h1,h2{color:#000;border-color:#ccc}.verdict-hero{background:#f5f5f5!important}.pill{border-color:#666}footer{border-color:#ccc;font-size:8pt}}`;