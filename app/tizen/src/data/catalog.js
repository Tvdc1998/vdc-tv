/* ------------------------------------------------------------------
   Catalog orchestrator
   Loads the user's Jellyfin libraries (movies, series, music videos)
   and caches the normalised result for every screen.
------------------------------------------------------------------ */

import { JellyfinClient, normalizeJellyfinItem } from '../api/jellyfin.js';
import { cacheGet, cacheSet, getSources } from '../core/storage.js';

// Bumped after removing the old Live TV / playlist catalog shape and adding
// live Jellyfin resume/Next Up refreshes.
const CACHE_KEY = 'catalog.v4';

function normalizeView(view, client) {
  return {
    id: view.Id,
    name: view.Name,
    type: String(view.CollectionType || '').toLowerCase(),
    image: view.ImageTags?.Primary ? client.imageUrl(view.Id, 'Primary', { maxWidth: 400 }) : '',
  };
}

function dedupeById(items) {
  const map = new Map();
  for (const item of items) if (item?.id && !map.has(item.id)) map.set(item.id, item);
  return [...map.values()];
}

export async function getCachedCatalog() {
  return cacheGet(CACHE_KEY);
}

export async function loadJellyfinSource(source) {
  const client = new JellyfinClient({
    baseUrl: source.server,
    token: source.token,
    userId: source.userId,
    sourceId: source.id,
  });
  const [viewsR, moviesR, seriesR, musicVideosR, resumeR, nextUpR] = await Promise.allSettled([
    client.getViews(),
    client.getItems({ includeItemTypes: 'Movie', recursive: true, limit: 500, sortBy: 'SortName' }),
    client.getItems({ includeItemTypes: 'Series', recursive: true, limit: 500, sortBy: 'SortName' }),
    client.getItems({ includeItemTypes: 'MusicVideo', recursive: true, limit: 500, sortBy: 'SortName' }),
    client.getResume(20),
    client.getNextUp(24),
  ]);

  const views = viewsR.status === 'fulfilled' ? viewsR.value : [];
  const normalize = (item) => normalizeJellyfinItem(item, client, source);
  const movies = (moviesR.status === 'fulfilled' ? moviesR.value : []).map(normalize);
  const series = (seriesR.status === 'fulfilled' ? seriesR.value : []).map(normalize);
  const musicVideos = (musicVideosR.status === 'fulfilled' ? musicVideosR.value : []).map(normalize);
  const resume = (resumeR.status === 'fulfilled' ? resumeR.value : []).map(normalize);
  const nextUp = (nextUpR.status === 'fulfilled' ? nextUpR.value : []).map(normalize);

  // "Latest" per video library, for the home screen.
  let latest = [];
  try {
    const videoViews = views.filter((v) =>
      ['movies', 'tvshows', 'musicvideos', 'homevideos'].includes(String(v.CollectionType || '').toLowerCase()),
    );
    const chunks = await Promise.allSettled(videoViews.map((v) => client.getLatest(v.Id, 12)));
    latest = chunks
      .filter((r) => r.status === 'fulfilled')
      .flatMap((r) => r.value)
      .map(normalize);
  } catch {
    /* optional */
  }

  return {
    client,
    views: views.map((v) => normalizeView(v, client)),
    movies,
    series,
    musicVideos,
    resume,
    nextUp,
    latest,
  };
}

/**
 * Refresh the rows that change while the user watches elsewhere.
 * Home calls this on every visit so resume positions and Next Up stay in
 * sync with Jellyfin even when the catalog itself came from cache.
 */
export async function refreshJellyfinUserRows(catalog) {
  const sources = (await getSources()).filter((source) => source.type === 'jellyfin');
  const views = [];
  const resume = [];
  const nextUp = [];

  await Promise.allSettled(
    sources.map(async (source) => {
      const client = new JellyfinClient({
        baseUrl: source.server,
        token: source.token,
        userId: source.userId,
        sourceId: source.id,
      });
      const [viewsR, resumeR, nextUpR] = await Promise.allSettled([
        client.getViews(),
        client.getResume(24),
        client.getNextUp(24),
      ]);
      const normalize = (item) => normalizeJellyfinItem(item, client, source);
      if (viewsR.status === 'fulfilled') views.push(...viewsR.value.map((v) => normalizeView(v, client)));
      if (resumeR.status === 'fulfilled') resume.push(...resumeR.value.map(normalize));
      if (nextUpR.status === 'fulfilled') nextUp.push(...nextUpR.value.map(normalize));
    }),
  );

  if (catalog?.jellyfin) {
    catalog.jellyfin.views = dedupeById(views);
    catalog.jellyfin.resume = dedupeById(resume);
    catalog.jellyfin.nextUp = dedupeById(nextUp);
    try {
      await cacheSet(CACHE_KEY, catalog);
    } catch {
      /* cache is best-effort */
    }
  }

  return {
    views: dedupeById(views),
    resume: dedupeById(resume),
    nextUp: dedupeById(nextUp),
  };
}

export async function buildCatalog({ onProgress } = {}) {
  const started = Date.now();
  const sources = await getSources();
  const jellyfinSources = sources.filter((source) => source.type === 'jellyfin');
  const sourceConfigs = [];
  const jellyfin = { movies: [], series: [], musicVideos: [], resume: [], nextUp: [], latest: [], views: [] };
  const errors = [];

  for (const source of jellyfinSources) {
    onProgress?.({ phase: 'source', source });
    sourceConfigs.push({
      id: source.id,
      name: source.name,
      type: source.type,
      server: source.server,
      username: source.username,
    });

    try {
      const block = await loadJellyfinSource(source);
      jellyfin.views.push(...block.views);
      jellyfin.movies.push(...block.movies);
      jellyfin.series.push(...block.series);
      jellyfin.musicVideos.push(...block.musicVideos);
      jellyfin.resume.push(...block.resume);
      jellyfin.nextUp.push(...block.nextUp);
      jellyfin.latest.push(...block.latest);
    } catch (err) {
      console.error('[catalog] source failed', source.name, err);
      errors.push({ sourceId: source.id, sourceName: source.name, message: err.message || String(err) });
    }
  }

  onProgress?.({ phase: 'done' });
  const catalog = {
    builtAt: Date.now(),
    buildMs: Date.now() - started,
    jellyfin,
    sourceConfigs,
    sourceCount: jellyfinSources.length,
    errors,
  };

  await cacheSet(CACHE_KEY, catalog);
  onProgress?.({ phase: 'complete', catalog });
  return catalog;
}

export async function ensureCatalog({ refresh = false, onProgress } = {}) {
  if (!refresh) {
    const cached = await getCachedCatalog();
    if (cached) return cached;
  }
  return buildCatalog({ onProgress });
}

/* --------------------------- Convenience accessors --------------------------- */

export function allMovies(catalog) {
  return [...(catalog?.jellyfin?.movies || [])];
}

export function allSeries(catalog) {
  return [...(catalog?.jellyfin?.series || [])];
}

export function allMusicVideos(catalog) {
  return [...(catalog?.jellyfin?.musicVideos || [])];
}

export function allVod(catalog) {
  return [...allMovies(catalog), ...allSeries(catalog), ...allMusicVideos(catalog)];
}

export function findSourceConfig(catalog, sourceId) {
  return (catalog?.sourceConfigs || []).find((s) => s.id === sourceId) || null;
}

export async function jellyfinClientFor(sourceId) {
  const sources = await getSources();
  const source = sources.find((s) => s.id === sourceId);
  if (!source) throw new Error('Jellyfin source not found');
  return new JellyfinClient({
    baseUrl: source.server,
    token: source.token,
    userId: source.userId,
    sourceId: source.id,
  });
}

export function findMediaById(catalog, id) {
  return allVod(catalog).find((item) => item.id === id) || null;
}

export function latestMedia(catalog, limit = 20) {
  return [...(catalog?.jellyfin?.latest || [])].slice(0, limit);
}
