/* ------------------------------------------------------------------
   App state: one in-memory catalog shared by all screens
------------------------------------------------------------------ */

import { allMovies, allMusicVideos, allSeries, ensureCatalog, findMediaById } from './data/catalog.js';
import { getHistory, getFavorites } from './core/storage.js';

let catalogPromise = null;
let cachedHistory = [];
let cachedFavorites = [];
let profileSelectedThisLaunch = false;

export function isProfileSelected() {
  return profileSelectedThisLaunch;
}

export function markProfileSelected() {
  profileSelectedThisLaunch = true;
}

export function setCatalog(catalog) {
  catalogPromise = Promise.resolve(catalog);
}

export async function loadCatalog({ refresh = false } = {}) {
  if (refresh || !catalogPromise) catalogPromise = ensureCatalog({ refresh });
  return catalogPromise;
}

export async function refreshCatalog({ onProgress } = {}) {
  catalogPromise = null;
  const { buildCatalog } = await import('./data/catalog.js');
  const catalog = await buildCatalog({ onProgress });
  setCatalog(catalog);
  return catalog;
}

export async function loadUserState({ refresh = true } = {}) {
  if (refresh) {
    cachedHistory = await getHistory();
    cachedFavorites = await getFavorites();
  }
  return { history: cachedHistory, favorites: cachedFavorites };
}

export function historyEntryFor(catalog, id) {
  return cachedHistory.find((h) => h.id === id) || null;
}

export function favoriteIds() {
  return new Set(cachedFavorites.map((f) => f.id));
}

export function mediaById(catalog, id) {
  return findMediaById(catalog, id);
}

export function allVodItems(catalog) {
  return [...allMovies(catalog), ...allSeries(catalog), ...allMusicVideos(catalog)];
}

export function totalCounts(catalog) {
  return {
    movies: allMovies(catalog).length,
    series: allSeries(catalog).length,
    musicVideos: allMusicVideos(catalog).length,
    sources: catalog?.sourceCount || 0,
    errors: catalog?.errors?.length || 0,
  };
}

/** Resolve series episodes lazily from Jellyfin. */
export function seriesEpisodes(catalog, series) {
  if (!series) return [];
  return (catalog?.episodesBySeries?.[series.id] || []).slice().sort((a, b) => a.season - b.season || a.episode - b.episode);
}
