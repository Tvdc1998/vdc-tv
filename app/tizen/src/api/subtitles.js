/* ------------------------------------------------------------------
   Subtitle service
   - Jellyfin remote subtitle search/download (server side OpenSubtitles)
   - OpenSubtitles.com REST API (title / IMDb / hash / season+episode)
   - SRT <-> WebVTT conversion, cue shifting and local persistence
------------------------------------------------------------------ */

import { cacheGet, cacheSet } from '../core/storage.js';
import { httpRequest, stableId, withProxy } from '../core/util.js';
import { prefs } from '../core/storage.js';

/* --------------------------- Cue parsing --------------------------- */

function normalizeText(text) {
  return String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function parseTimestamp(value = '') {
  const m = /^(\d+):(\d{2}):(\d{2})[.,](\d{1,3})$/.exec(value.trim());
  if (!m) return null;
  return (
    Number(m[1]) * 3600_000 + Number(m[2]) * 60_000 + Number(m[3]) * 1000 + Number(m[4].padEnd(3, '0'))
  );
}

function sanitizeCueText(lines) {
  return lines
    .join('\n')
    .replace(/\{\\[^}]*\}/g, '') // ASS override tags
    .replace(/<\/?font[^>]*>/gi, '')
    .replace(/\{\/?[a-z]\d*\}/gi, '')
    .trim();
}

export function parseSrt(input) {
  const text = normalizeText(input);
  const cues = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    if (!lines.length) continue;
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const [from, to] = lines[timeIdx].split('-->');
    const start = parseTimestamp(from.trim());
    const end = parseTimestamp((to || '').trim().split(/\s+/)[0]);
    if (start === null || end === null || end <= start) continue;
    const body = sanitizeCueText(lines.slice(timeIdx + 1));
    if (body) cues.push({ start, end, text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function parseVtt(input) {
  const text = normalizeText(input);
  const cues = [];
  const blocks = text.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    if (/^WEBVTT/.test(lines[0]?.trim() || '')) continue;
    if (/^(NOTE|STYLE|REGION)\b/.test(lines[0]?.trim() || '')) continue;
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const timing = lines[timeIdx];
    const m = /(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{2}:\d{2}[.,]\d{1,3})/.exec(
      timing,
    );
    if (!m) continue;
    const fix = (v) => (v.split(':').length === 2 ? `00:${v}` : v);
    const start = parseTimestamp(fix(m[1]));
    const end = parseTimestamp(fix(m[2]));
    if (start === null || end === null || end <= start) continue;
    const body = sanitizeCueText(lines.slice(timeIdx + 1));
    if (body) cues.push({ start, end, text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function parseSubtitle(input) {
  return /^WEBVTT/.test(normalizeText(input).slice(0, 12)) ? parseVtt(input) : parseSrt(input);
}

export function formatVttTime(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const h = Math.floor(clamped / 3600_000);
  const m = Math.floor((clamped % 3600_000) / 60_000);
  const s = Math.floor((clamped % 60_000) / 1000);
  const msPart = clamped % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(
    2,
    '0',
  )}.${String(msPart).padStart(3, '0')}`;
}

export function cuesToVtt(cues, offsetMs = 0) {
  const shifted = shiftCues(cues, offsetMs);
  const body = shifted
    .map((cue, i) => `${i + 1}\n${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}\n${cue.text}`)
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}

export function cuesToSrt(cues, offsetMs = 0) {
  const shifted = shiftCues(cues, offsetMs);
  const time = (ms) => formatVttTime(ms).replace('.', ',');
  const body = shifted
    .map((cue, i) => `${i + 1}\n${time(cue.start)} --> ${time(cue.end)}\n${cue.text}`)
    .join('\n\n');
  return `${body}\n`;
}

export function shiftCues(cues, offsetMs = 0) {
  if (!offsetMs) return cues.map((c) => ({ ...c }));
  return cues
    .map((cue) => {
      let start = cue.start + offsetMs;
      let end = cue.end + offsetMs;
      if (end <= 0) return null;
      if (start < 0) start = 0;
      if (end <= start) end = start + 500;
      return { ...cue, start, end };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
}

export function findCue(cues, atMs) {
  // Binary search the active cue.
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (atMs < cue.start) hi = mid - 1;
    else if (atMs >= cue.end) lo = mid + 1;
    else return cue;
  }
  return null;
}

/* --------------------------- Saved subtitles --------------------------- */

export async function saveSubtitle(mediaId, subtitle) {
  const record = {
    id: `sub_${mediaId}`,
    mediaId,
    ...subtitle,
    savedAt: Date.now(),
  };
  await cacheSet(record.id, record);
  return record;
}

export async function loadSavedSubtitle(mediaId) {
  return cacheGet(`sub_${mediaId}`);
}

export async function deleteSavedSubtitle(mediaId) {
  await cacheSet(`sub_${mediaId}`, null);
}

/* --------------------------- OpenSubtitles API --------------------------- */

const OS_BASE = 'https://api.opensubtitles.com/api/v1';
let osToken = null;
let osTokenExpires = 0;

function osHeaders() {
  const headers = {
    'Api-Key': prefs.get('opensubtitlesApiKey') || '',
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'VDCTV v1.0.0',
  };
  if (osToken) headers.Authorization = `Bearer ${osToken}`;
  return headers;
}

export const SUBTITLE_LANGUAGES = [
  { code: 'nl', three: 'dut', label: 'Nederlands (nl)' },
  { code: 'en', three: 'eng', label: 'English (en)' },
  { code: 'fr', three: 'fre', label: 'Français (fr)' },
  { code: 'de', three: 'ger', label: 'Deutsch (de)' },
  { code: 'es', three: 'spa', label: 'Español (es)' },
  { code: 'it', three: 'ita', label: 'Italiano (it)' },
  { code: 'pt', three: 'por', label: 'Português (pt)' },
];

const LANG_ALIASES = {
  english: 'en',
  eng: 'en',
  en: 'en',
  spanish: 'es',
  español: 'es',
  espanol: 'es',
  spa: 'es',
  es: 'es',
  french: 'fr',
  français: 'fr',
  francais: 'fr',
  fre: 'fr',
  fra: 'fr',
  fr: 'fr',
  german: 'de',
  deutsch: 'de',
  ger: 'de',
  deu: 'de',
  de: 'de',
  italian: 'it',
  italiano: 'it',
  ita: 'it',
  it: 'it',
  portuguese: 'pt',
  português: 'pt',
  portugues: 'pt',
  por: 'pt',
  pt: 'pt',
  dutch: 'nl',
  nederlands: 'nl',
  dut: 'nl',
  nld: 'nl',
  nl: 'nl',
  arabic: 'ar',
  ara: 'ar',
  ar: 'ar',
  turkish: 'tr',
  tur: 'tr',
  tr: 'tr',
  polish: 'pl',
  pol: 'pl',
  pl: 'pl',
  russian: 'ru',
  rus: 'ru',
  ru: 'ru',
};

export function normalizeSubtitleLanguage(code = '') {
  const clean = String(code || '').trim().toLowerCase();
  if (!clean) return '';
  if (LANG_ALIASES[clean]) return LANG_ALIASES[clean];
  const base = clean.split(/[-_]/)[0];
  return LANG_ALIASES[base] || (base.length === 2 ? base : base.slice(0, 2));
}

function toJellyfinThreeLetterLang(code = '') {
  const norm = normalizeSubtitleLanguage(code);
  const found = SUBTITLE_LANGUAGES.find((l) => l.code === norm);
  return found?.three || norm;
}

function isoLang(code = '') {
  return normalizeSubtitleLanguage(code) || 'en';
}

export async function openSubtitlesLogin() {
  const apiKey = prefs.get('opensubtitlesApiKey');
  const username = prefs.get('opensubtitlesUsername');
  const password = prefs.get('opensubtitlesPassword');
  if (!apiKey || !username || !password) throw new Error('OpenSubtitles API key, username and password are required');
  const res = await httpRequest(`${OS_BASE}/login`, {
    method: 'POST',
    headers: osHeaders(),
    body: JSON.stringify({ username, password }),
    json: true,
  });
  osToken = res.token;
  osTokenExpires = Date.now() + (res.seconds ? res.seconds * 1000 : 12 * 3600_000);
  sessionStorage.setItem('vdc.osToken', osToken);
  sessionStorage.setItem('vdc.osTokenExpires', String(osTokenExpires));
  return osToken;
}

function restoreOsToken() {
  if (osToken && Date.now() < osTokenExpires) return;
  const token = sessionStorage.getItem('vdc.osToken');
  const expires = Number(sessionStorage.getItem('vdc.osTokenExpires') || 0);
  if (token && expires > Date.now()) {
    osToken = token;
    osTokenExpires = expires;
  }
}

async function openSubtitlesSearch({ title, imdbId, hash, fileSize, language, season, episode, year }) {
  const apiKey = prefs.get('opensubtitlesApiKey');
  if (!apiKey) throw new Error('OpenSubtitles API key is not configured');
  restoreOsToken();

  const query = new URLSearchParams();
  if (imdbId) query.set('imdb_id', String(imdbId).replace(/^tt/, ''));
  else if (hash && fileSize) {
    query.set('moviehash', hash);
    query.set('moviebytesize', String(fileSize));
  } else if (title) query.set('query', title);
  if (language) query.set('languages', isoLang(language));
  if (year) query.set('year', String(year));
  if (season) query.set('season_number', String(season));
  if (episode) query.set('episode_number', String(episode));
  query.set('order_by', 'download_count');
  query.set('order_direction', 'desc');

  const proxy = prefs.get('corsProxy');
  const url = withProxy(`${OS_BASE}/subtitles?${query}`, proxy);
  const res = await httpRequest(url, {
    headers: osHeaders(),
    json: true,
    timeout: 25000,
  });

  return (res.data || []).map((entry) => {
    const attrs = entry.attributes || {};
    const file = attrs.files?.[0] || {};
    return {
      provider: 'opensubtitles',
      id: String(file.file_id || entry.id),
      title: attrs.feature_details?.title || attrs.feature_details?.movie_name || title || 'Subtitle',
      release: attrs.release || file.file_name || '',
      language: isoLang(attrs.language),
      languageName: attrs.language || '',
      format: attrs.format || 'srt',
      downloads: attrs.download_count || 0,
      rating: attrs.ratings || 0,
      hearingImpaired: Boolean(attrs.hearing_impaired),
      aiTranslated: Boolean(attrs.ai_translated),
      url: attrs.url || '',
      fileId: file.file_id || null,
      feature: attrs.feature_details || {},
      raw: entry,
    };
  });
}

async function openSubtitlesDownload(fileId) {
  const apiKey = prefs.get('opensubtitlesApiKey');
  if (!apiKey) throw new Error('OpenSubtitles API key is not configured');
  restoreOsToken();
  const proxy = prefs.get('corsProxy');
  const res = await httpRequest(withProxy(`${OS_BASE}/download`, proxy), {
    method: 'POST',
    headers: osHeaders(),
    body: JSON.stringify({ file_id: Number(fileId), sub_format: 'srt' }),
    json: true,
    timeout: 30000,
  });
  if (!res.link) throw new Error(res.message || 'OpenSubtitles did not return a download link');
  const text = await httpRequest(withProxy(res.link, proxy), {
    headers: { 'User-Agent': 'VDCTV v1.0.0' },
    timeout: 30000,
  });
  return { text, fileName: res.file_name || 'subtitle.srt' };
}

/* --------------------------- Service façade --------------------------- */

export class SubtitleService {
  constructor({ jellyfinClient = null, media = null } = {}) {
    this.jellyfinClient = jellyfinClient;
    this.media = media;
  }

  async search({
    provider = prefs.get('subtitleProvider') || 'jellyfin',
    language = prefs.get('subtitleLanguage') || prefs.get('subtitleLanguageCode') || 'en',
    title,
    imdbId,
    hash,
    fileSize,
    season,
    episode,
    year,
    jellyfinItemId,
  } = {}) {
    const requestedLang = normalizeSubtitleLanguage(language) || 'nl';

    if (provider === 'jellyfin') {
      if (!this.jellyfinClient || !jellyfinItemId) return [];
      const three = toJellyfinThreeLetterLang(requestedLang);
      let raw = await this.jellyfinClient.searchRemoteSubtitles(jellyfinItemId, three);
      if (!raw?.length && three !== requestedLang) {
        raw = await this.jellyfinClient.searchRemoteSubtitles(jellyfinItemId, requestedLang);
      }
      const mapped = (raw || []).map((s) => {
        const rawLang = s.TwoLetterISOLanguageName || s.ThreeLetterISOLanguageName || s.Language || '';
        const normLang = normalizeSubtitleLanguage(rawLang);
        return {
          provider: 'jellyfin',
          id: String(s.Id),
          title: s.Name || 'Subtitle',
          release: s.Comment || s.Author || '',
          language: normLang || requestedLang,
          rawLanguage: rawLang,
          languageName: s.Language || rawLang || requestedLang,
          format: s.Format || 'srt',
          downloads: s.DownloadCount || 0,
          rating: s.Rating || 0,
          fileId: null,
          raw: s,
        };
      });
      // Strictly filter out mismatched languages (e.g. English results when Dutch is requested).
      return mapped.filter((item) => !item.rawLanguage || item.language === requestedLang);
    }

    if (provider === 'opensubtitles') {
      const results = await openSubtitlesSearch({
        title: title || this.media?.name,
        imdbId: imdbId || this.media?.imdbId,
        hash: hash || this.media?.openSubtitlesHash,
        fileSize: fileSize || this.media?.fileSize,
        language: requestedLang,
        season: season || this.media?.season,
        episode: episode || this.media?.episode,
        year: year || this.media?.year,
      });
      return results.filter((item) => !item.language || normalizeSubtitleLanguage(item.language) === requestedLang);
    }

    return [];
  }

  async download(result) {
    if (result.provider === 'jellyfin') {
      if (!this.jellyfinClient || !this.media?.jellyfinId) throw new Error('Jellyfin item unavailable');
      const targetLang = normalizeSubtitleLanguage(result.language);
      const beforeSource = await this.jellyfinClient.getPlaybackInfo(this.media.jellyfinId).catch(() => null);
      const beforeIndices = new Set(
        (beforeSource?.MediaStreams || [])
          .filter((s) => s.Type === 'Subtitle' && s.IsExternal && s.Index != null)
          .map((s) => s.Index),
      );

      const ok = await this.jellyfinClient.downloadRemoteSubtitle(this.media.jellyfinId, result.id);
      if (!ok) throw new Error('Jellyfin could not download this subtitle');
      // Poll the media source for the newly added external subtitle matching the requested language.
      for (let attempt = 0; attempt < 6; attempt++) {
        const source = await this.jellyfinClient.getPlaybackInfo(this.media.jellyfinId);
        const subs = (source?.MediaStreams || []).filter((s) => s.Type === 'Subtitle' && s.IsExternal && s.Index != null);
        const langMatches = (s) => {
          if (!targetLang) return true;
          const sLang = normalizeSubtitleLanguage(s.Language || '');
          return !sLang || sLang === targetLang;
        };
        const newlyAdded = subs.filter((s) => !beforeIndices.has(s.Index));
        const sub =
          newlyAdded.find(langMatches) ||
          newlyAdded[newlyAdded.length - 1] ||
          subs.slice().reverse().find(langMatches) ||
          null;
        if (sub) {
          const url = this.jellyfinClient.subtitleUrl(this.media.jellyfinId, source.Id, sub.Index, 'srt');
          const text = await httpRequest(url, { timeout: 20000 });
          return {
            text,
            fileName: `${result.title || 'subtitle'}.srt`,
            language: normalizeSubtitleLanguage(sub.Language) || targetLang || result.language,
            title: sub.DisplayTitle || result.title,
          };
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      throw new Error('Subtitle downloaded but not yet visible in media sources');
    }

    if (result.provider === 'opensubtitles') {
      if (!result.fileId) throw new Error('This subtitle has no downloadable file');
      const file = await openSubtitlesDownload(result.fileId);
      return {
        text: file.text,
        fileName: file.fileName,
        language: result.language,
        title: result.release || result.title,
      };
    }

    throw new Error('Unknown subtitle provider');
  }
}

/* --------------------------- OpenSubtitles hash --------------------------- */

/** Hash used by OpenSubtitles: filesize + first/last 64 KiB, 64-bit sum. */
export function computeOpenSubtitlesHash(buffer) {
  const size = buffer.byteLength;
  if (size < 131_072) return { hash: '', size };
  const view = new DataView(buffer);
  const chunk = 65536;
  let hash = BigInt(size);
  const sum = (offset, length) => {
    for (let i = 0; i < length; i += 8) {
      hash = (hash + view.getBigUint64(offset + i, true)) & 0xffffffffffffffffn;
    }
  };
  sum(0, chunk);
  sum(size - chunk, chunk);
  return { hash: hash.toString(16).padStart(16, '0'), size };
}

/** Compute the hash for a local File (used by the subtitle file picker). */
export async function hashLocalFile(file) {
  if (!file || file.size < 131_072) return { hash: '', size: file.size || 0 };
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const tail = new Uint8Array(await file.slice(file.size - 65536, file.size).arrayBuffer());
  const buffer = new Uint8Array(131072);
  buffer.set(head, 0);
  buffer.set(tail, 65536);
  return computeOpenSubtitlesHash(buffer.buffer);
}

/** Attempt a ranged hash for a remote media URL (best effort, CORS dependent). */
export async function hashRemoteUrl(url, headers = {}, proxy = '') {
  const target = withProxy(url, proxy);
  const head = await fetch(target, { headers: { ...headers, Range: 'bytes=0-65535' } });
  if (!head.ok && head.status !== 206) throw new Error(`Range request failed (${head.status})`);
  const total = Number(head.headers.get('content-range')?.split('/')[1] || head.headers.get('content-length') || 0);
  if (!total || total < 131_072) return { hash: '', size: total };
  const headBuf = new Uint8Array(await head.arrayBuffer());
  const tail = await fetch(target, {
    headers: { ...headers, Range: `bytes=${total - 65536}-${total - 1}` },
  });
  if (!tail.ok && tail.status !== 206) throw new Error(`Range request failed (${tail.status})`);
  const tailBuf = new Uint8Array(await tail.arrayBuffer());
  const combined = new Uint8Array(131072);
  combined.set(headBuf.slice(0, 65536), 0);
  combined.set(tailBuf.slice(-65536), 65536);
  return computeOpenSubtitlesHash(combined.buffer);
}
