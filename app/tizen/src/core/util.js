/* ------------------------------------------------------------------
   VDC TV - core utilities
------------------------------------------------------------------ */

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function formatTime(ms, withHours = true) {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const total = Math.floor(ms / 1000);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 || withHours ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

export function formatClock(ms) {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatRuntime(minutes) {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** Normalize a title for dedupe/grouping. */
export function normalizeTitle(value = '') {
  return String(value)
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/\b(19|20)\d{2}\b/g, '')
    .replace(/\b(4k|8k|uhd|fhd|hd|sd|hdr|hevc|x265|x264|aac|ac3|dts)\b/g, '')
    .replace(/\b(s\d{1,2}e\d{1,3}|season\s*\d+|episode\s*\d+)\b/g, '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

export function normalizeGroup(value = '') {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '').trim();
}

/** Small deterministic 32-bit FNV-1a hash, returned as hex. */
export function hashString(value = '') {
  let h = 0x811c9dc5;
  const str = String(value);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function stableId(parts, prefix = 'id') {
  return `${prefix}_${hashString(Array.isArray(parts) ? parts.join('|') : parts)}`;
}

export async function sha256(text) {
  if (!window.crypto?.subtle) {
    // Fallback (only used for the local PIN, never for secrets on the wire).
    return hashString(text) + hashString(text.split('').reverse().join(''));
  }
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function escapeHtml(text = '') {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Tiny hyperscript helper. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'html') el.innerHTML = value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(el) {
  while (el?.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function debounce(fn, wait = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

export function absoluteUrl(base, maybeRelative) {
  if (!maybeRelative) return '';
  try {
    return new URL(maybeRelative, base || window.location.href).toString();
  } catch {
    return maybeRelative;
  }
}

export function uniqueBy(list, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const key = keyFn(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Fetch text/JSON with timeout and optional CORS proxy. */
export async function httpRequest(url, options = {}) {
  const { timeout = 20000, json = false, ...rest } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { ...rest, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    if (json) return await res.json();
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export function withProxy(url, proxyTemplate) {
  if (!proxyTemplate) return url;
  return proxyTemplate.replace('{url}', encodeURIComponent(url)).replace('{raw}', url);
}

export function parseQuery(url) {
  const out = {};
  try {
    const u = new URL(url);
    u.searchParams.forEach((v, k) => (out[k] = v));
  } catch {
    /* ignore */
  }
  return out;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function groupBy(list, keyFn) {
  const map = new Map();
  for (const item of list || []) {
    const key = keyFn(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

export function ratio(value, max) {
  return max > 0 ? clamp(value / max, 0, 1) : 0;
}

export function mediaKindLabel(kind) {
  return { movie: 'Movie', series: 'Series', episode: 'Episode', live: 'Live', vod: 'Movie' }[kind] || '';
}

export function joinNames(...parts) {
  return parts.filter(Boolean).join(' - ');
}

export function isAbortError(err) {
  return err?.name === 'AbortError';
}

export const noop = () => {};
