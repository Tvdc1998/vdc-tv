/* ------------------------------------------------------------------
   Persistence: localStorage preferences + IndexedDB catalog/history
------------------------------------------------------------------ */

import { stableId } from './util.js';

const PREFIX = 'vdc.';
const DB_NAME = 'vdc-tv';
const DB_VERSION = 1;
const STORES = ['sources', 'history', 'favorites', 'meta', 'subtitles'];

export const DEFAULTS = {
  // Interface
  theme: 'dark',
  kidsTheme: false,
  reducedMotion: false,
  showClock: true,
  textSize: 'normal', // normal | large | xlarge
  // Languages (mirrors core AppPreferences)
  audioLanguage: '',
  subtitleLanguage: '',
  // Remembered audio track choices. Shape:
  // { items: { [jellyfinItemId]: { index, language, title } },
  //   series: { [jellyfinSeriesId]: { index, language, title } },
  //   fallback: { language, title } }
  audioPrefs: {},
  // Home sections
  homeSuggestions: true,
  homeContinueWatching: true,
  homeNextUp: true,
  homeLatest: true,
  homeMusicVideos: true,
  // Player
  playerEngine: 'auto', // auto | avplay | html5
  seekBackMs: 5000,
  seekForwardMs: 15000,
  autoPlayNext: true,
  bingeThresholdMs: 20000,
  reportProgress: true,
  preferredQuality: 'auto',
  // Subtitles
  subtitleProvider: 'jellyfin', // jellyfin | opensubtitles | local
  subtitleFontSize: 44,
  subtitleColor: '#ffffff',
  subtitleBackground: 'rgba(0,0,0,0.55)',
  subtitleOutline: true,
  subtitleOffsetMs: 0,
  subtitleLanguageCode: 'en',
  opensubtitlesApiKey: '',
  opensubtitlesUsername: '',
  opensubtitlesPassword: '',
  // Parental controls
  parentalEnabled: false,
  parentalPinHash: '',
  parentalHideAdult: true,
  parentalLockedGroups: [],
  parentalRatingLimit: '', // '' | 'G' | 'PG' | 'PG-13' | 'R'
  // Network
  corsProxy: '',
  requestTimeoutMs: 20000,
  // Misc
  lastRoute: 'home',
  activeProfile: null,
  profileListCache: {},
  profileOverrides: {},
  profileCredentials: {},
  genreTabsByProfile: {},
  viewModeMovies: 'poster', // poster | thumb
  viewModeSeries: 'poster', // poster | thumb
  viewModeMusic: 'thumb', // thumb | poster
};

function readRaw(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export const prefs = {
  get(key) {
    if (!(key in DEFAULTS)) return undefined;
    const value = readRaw(key, DEFAULTS[key]);
    return value === undefined ? DEFAULTS[key] : value;
  },
  set(key, value) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch (err) {
      console.warn('[prefs] write failed', key, err);
    }
  },
  toggle(key) {
    const next = !this.get(key);
    this.set(key, next);
    return next;
  },
  reset() {
    for (const key of Object.keys(DEFAULTS)) localStorage.removeItem(PREFIX + key);
  },
  all() {
    return Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, this.get(k)]));
  },
};

/* --------------------------- Audio preferences --------------------------- */

/**
 * Jellyfin exposes ISO 639-2 language codes, but they are not used
 * consistently across files ("dut" vs "nld", "eng" vs "en"). Canonicalising
 * them lets a Dutch choice made on one episode match the Dutch track on the
 * next episode, even when the source encodes the language differently.
 */
const AUDIO_LANGUAGE_ALIASES = {
  en: 'eng',
  eng: 'eng',
  nl: 'dut',
  dut: 'dut',
  nld: 'dut',
  de: 'ger',
  ger: 'ger',
  deu: 'ger',
  fr: 'fre',
  fre: 'fre',
  fra: 'fre',
  es: 'spa',
  spa: 'spa',
  it: 'ita',
  ita: 'ita',
  pt: 'por',
  por: 'por',
  sv: 'swe',
  swe: 'swe',
  no: 'nor',
  nor: 'nor',
  nb: 'nor',
  da: 'dan',
  dan: 'dan',
  fi: 'fin',
  fin: 'fin',
  pl: 'pol',
  pol: 'pol',
  ru: 'rus',
  rus: 'rus',
  ja: 'jpn',
  jpn: 'jpn',
  ko: 'kor',
  kor: 'kor',
  zh: 'chi',
  chi: 'chi',
  zho: 'chi',
  ar: 'ara',
  ara: 'ara',
  tr: 'tur',
  tur: 'tur',
};

export function normalizeAudioLanguage(value = '') {
  const code = String(value || '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return AUDIO_LANGUAGE_ALIASES[code] || code;
}

export function getAudioPreferences() {
  const raw = prefs.get('audioPrefs');
  return raw && typeof raw === 'object' ? raw : {};
}

/**
 * Returns the most specific remembered audio choice for an item.
 * `scope` tells the player whether the stored `index` is safe to reuse:
 * an item index is exact, a series index may point at a different stream in
 * another episode, and the global fallback is language-only.
 */
export function getAudioPreference({ itemId = '', seriesId = '' } = {}) {
  const all = getAudioPreferences();
  const item = itemId ? all.items?.[itemId] : null;
  if (item) return { ...item, scope: 'item' };
  const series = seriesId ? all.series?.[seriesId] : null;
  if (series) return { ...series, scope: 'series' };
  if (all.fallback?.language) return { ...all.fallback, index: null, scope: 'fallback' };
  // A language chosen in settings is a sensible last-resort fallback.
  const configured = prefs.get('audioLanguage');
  if (configured) return { index: null, language: configured, title: '', scope: 'fallback' };
  return null;
}

export function saveAudioPreference({ itemId = '', seriesId = '', index = null, language = '', title = '' } = {}) {
  const all = getAudioPreferences();
  const entry = {
    index: Number.isInteger(index) ? index : null,
    language: String(language || ''),
    title: String(title || ''),
    updatedAt: Date.now(),
  };
  const next = {
    ...all,
    items: { ...(all.items || {}) },
    series: { ...(all.series || {}) },
    fallback: all.fallback || null,
  };
  if (itemId) next.items[itemId] = entry;
  if (seriesId) next.series[seriesId] = entry;
  // The fallback is language-based because a raw stream index is not portable
  // between files. Only overwrite it when the chosen track actually has a
  // language, so picking an unlabelled track cannot erase the preference.
  if (entry.language) {
    next.fallback = { language: entry.language, title: entry.title, updatedAt: entry.updatedAt };
  }
  // Keep localStorage bounded; the maps only need recent history.
  const prune = (map, limit) => {
    const entries = Object.entries(map || {}).sort(
      (a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0),
    );
    return Object.fromEntries(entries.slice(0, limit));
  };
  next.items = prune(next.items, 200);
  next.series = prune(next.series, 100);
  prefs.set('audioPrefs', next);
  return entry;
}

/* ----------------------------- IndexedDB ----------------------------- */

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const os = t.objectStore(store);
        let result;
        try {
          result = fn(os);
        } catch (err) {
          reject(err);
          return;
        }
        t.oncomplete = () => resolve(result?.result ?? result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export const db = {
  get: (store, id) => tx(store, 'readonly', (os) => os.get(id)),
  all: (store) => tx(store, 'readonly', (os) => os.getAll()),
  put: (store, value) => tx(store, 'readwrite', (os) => os.put(value)),
  putMany: (store, values) =>
    tx(store, 'readwrite', (os) => {
      for (const v of values) os.put(v);
    }),
  delete: (store, id) => tx(store, 'readwrite', (os) => os.delete(id)),
  clear: (store) => tx(store, 'readwrite', (os) => os.clear()),
  count: (store) => tx(store, 'readonly', (os) => os.count()),
};

/* ----------------------------- Sources ----------------------------- */

export async function getSources() {
  const list = await db.all('sources');
  return list.sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
}

export async function saveSource(source) {
  const id = source.id || stableId(`${source.type}:${source.url || source.server || source.name}`, 'src');
  const existing = (await db.get('sources', id)) || {};
  const value = { ...existing, ...source, id, updatedAt: Date.now() };
  await db.put('sources', value);
  return value;
}

export async function deleteSource(id) {
  await db.delete('sources', id);
  await db.delete('meta', `epg:${id}`);
  await db.delete('meta', `raw:${id}`);
}

export async function replaceSources(sources) {
  await db.clear('sources');
  await db.putMany(
    'sources',
    sources.map((s, i) => ({ ...s, id: s.id || stableId(`${s.type}:${s.url || s.server}`, 'src'), priority: s.priority ?? i })),
  );
}

/* ----------------------------- Favorites ----------------------------- */

export async function getFavorites() {
  return db.all('favorites');
}

export async function isFavorite(id) {
  return Boolean(await db.get('favorites', id));
}

export async function toggleFavorite(media) {
  const existing = await db.get('favorites', media.id);
  if (existing) {
    await db.delete('favorites', media.id);
    return false;
  }
  await db.put('favorites', {
    ...media,
    id: media.id,
    addedAt: Date.now(),
  });
  return true;
}

/* ----------------------------- History ----------------------------- */

export async function getHistory() {
  const rows = await db.all('history');
  return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function getHistoryEntry(id) {
  return db.get('history', id);
}

export async function saveHistory(media, positionMs, durationMs, completed = false) {
  if (!media?.id) return;
  const entry = {
    id: media.id,
    media: { ...media },
    positionMs: Math.max(0, positionMs || 0),
    durationMs: Math.max(0, durationMs || 0),
    completed,
    updatedAt: Date.now(),
  };
  await db.put('history', entry);
  if (completed) {
    // Keep completed entries briefly so Next Up / Continue Watching knows about them.
    entry.completedAt = Date.now();
    await db.put('history', entry);
  }
  return entry;
}

export async function removeHistory(id) {
  await db.delete('history', id);
}

export async function clearHistory() {
  await db.clear('history');
}

/* ----------------------------- Generic cache ----------------------------- */

export async function cacheGet(key) {
  const row = await db.get('meta', key);
  return row?.value;
}

export async function cacheSet(key, value, ttlMs = 0) {
  return db.put('meta', { id: key, value, savedAt: Date.now(), expiresAt: ttlMs ? Date.now() + ttlMs : 0 });
}

export async function cacheGetFresh(key) {
  const row = await db.get('meta', key);
  if (!row) return null;
  if (row.expiresAt && row.expiresAt < Date.now()) return null;
  return row.value;
}

export async function clearAllData() {
  for (const store of STORES) await db.clear(store);
  prefs.reset();
}

export async function storageUsage() {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      return { usage: est.usage || 0, quota: est.quota || 0 };
    }
  } catch {
    /* ignore */
  }
  return { usage: 0, quota: 0 };
}

const DEFAULT_GENRE_PRIORITY = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Drama',
  'Family',
  'Fantasy',
  'Kids',
  'Sci-Fi',
  'Science Fiction',
  'Thriller',
];

export function collectAvailableGenres(catalog, serverGenres = []) {
  const set = new Map();
  const add = (name) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!set.has(key)) set.set(key, clean);
  };
  for (const g of serverGenres || []) add(g);
  for (const list of [
    catalog?.jellyfin?.movies,
    catalog?.jellyfin?.series,
    catalog?.jellyfin?.musicVideos,
  ]) {
    for (const item of list || []) {
      for (const g of item?.genres || []) add(g);
    }
  }
  return [...set.values()].sort((a, b) => a.localeCompare(b));
}

export function getProfileGenres(userId, availableGenres = []) {
  const key = String(userId || 'default');
  const map = prefs.get('genreTabsByProfile') || {};
  if (Array.isArray(map[key])) {
    return map[key];
  }
  if (!availableGenres.length) return [];
  const lowerAvail = new Map(availableGenres.map((g) => [g.toLowerCase(), g]));
  const picked = [];
  for (const preferred of DEFAULT_GENRE_PRIORITY) {
    const match = lowerAvail.get(preferred.toLowerCase());
    if (match && !picked.includes(match)) picked.push(match);
    if (picked.length >= 6) break;
  }
  for (const g of availableGenres) {
    if (picked.length >= 6) break;
    if (!picked.includes(g)) picked.push(g);
  }
  return picked;
}

export function setProfileGenres(userId, genres = []) {
  const key = String(userId || 'default');
  const map = { ...(prefs.get('genreTabsByProfile') || {}) };
  map[key] = [...new Set(genres.filter(Boolean))];
  prefs.set('genreTabsByProfile', map);
  return map[key];
}

export function getProfileOverride(profileKey) {
  if (!profileKey) return null;
  const map = prefs.get('profileOverrides') || {};
  return map[profileKey] || null;
}

export function saveProfileOverride(profileKey, patch = {}) {
  if (!profileKey) return null;
  const map = { ...(prefs.get('profileOverrides') || {}) };
  const next = { ...(map[profileKey] || {}), ...patch };
  map[profileKey] = next;
  prefs.set('profileOverrides', map);
  return next;
}

export function getProfileCredentials(profileKey) {
  if (!profileKey) return null;
  const map = prefs.get('profileCredentials') || {};
  return map[profileKey] || null;
}

export function saveProfileCredentials(profileKey, patch = {}) {
  if (!profileKey) return null;
  const map = { ...(prefs.get('profileCredentials') || {}) };
  const next = { ...(map[profileKey] || {}), ...patch, updatedAt: Date.now() };
  map[profileKey] = next;
  prefs.set('profileCredentials', map);
  return next;
}

export function getCachedProfiles(server) {
  if (!server) return [];
  const cache = prefs.get('profileListCache') || {};
  const list = cache[server];
  return Array.isArray(list) ? list : [];
}

export function saveCachedProfiles(server, profiles = []) {
  if (!server || !Array.isArray(profiles)) return [];
  const cache = { ...(prefs.get('profileListCache') || {}) };
  const sanitized = profiles
    .filter((p) => p && p.userId)
    .map((p) => ({
      key: p.key || `${server}::${p.userId}`,
      userId: p.userId,
      jellyfinName: p.jellyfinName || p.name || 'User',
      name: p.name || p.jellyfinName || 'User',
      server: p.server || server,
      serverName: p.serverName || 'Jellyfin',
      sourceId: p.sourceId || '',
      hasPassword: Boolean(p.hasPassword),
      maxParentalRating: p.maxParentalRating ?? null,
      primaryImageTag: p.primaryImageTag || '',
      avatarUrl: p.avatarUrl || '',
      updatedAt: Date.now(),
    }));
  cache[server] = sanitized;
  prefs.set('profileListCache', cache);
  return sanitized;
}
