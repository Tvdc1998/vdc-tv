/* ------------------------------------------------------------------
   Playlist merge engine
   Merges multiple M3U / Xtream sources into one library:
   - groups by category
   - deduplicates by tvg-id, then normalized name + group
   - keeps every playable alternative URL per logical item
   - stable IDs so favorites / watch history survive refreshes
------------------------------------------------------------------ */

import { normalizeGroup, normalizeTitle, uniqueBy } from '../core/util.js';

function mergeEntry(target, incoming, source) {
  const alt = {
    sourceId: source.sourceId,
    sourceName: source.sourceName,
    url: incoming.url,
    altUrl: incoming.altUrl || '',
    streamId: incoming.streamId || '',
    headers: incoming.headers || {},
    catchup: incoming.catchup || '',
    catchupSource: incoming.catchupSource || '',
    archive: incoming.archive || false,
    archiveDays: incoming.archiveDays || 0,
  };

  if (!target.sources.some((s) => s.url === alt.url)) target.sources.push(alt);
  target.sourceIds = [...new Set([...(target.sourceIds || []), source.sourceId])];
  target.sourceName = target.sourceIds
    .map((id) => target.sources.find((s) => s.sourceId === id)?.sourceName)
    .filter(Boolean)
    .join(', ');

  // Fill gaps with richer metadata from the additional source.
  for (const key of ['logo', 'tvgId', 'epgChannelId', 'year', 'rating', 'plot', 'backdrop', 'group', 'container']) {
    if (!target[key] && incoming[key]) target[key] = incoming[key];
  }
  if (!target.groups.includes(incoming.group)) target.groups.push(incoming.group);
  if (!target.altUrl && incoming.altUrl) target.altUrl = incoming.altUrl;
  if (!target.catchupSource && incoming.catchupSource) target.catchupSource = incoming.catchupSource;
  if (!target.archive && incoming.archive) {
    target.archive = true;
    target.archiveDays = Math.max(target.archiveDays || 0, incoming.archiveDays || 0);
  }
}

function baseEntry(item, source) {
  return {
    ...item,
    sources: [
      {
        sourceId: source.sourceId,
        sourceName: source.sourceName,
        url: item.url,
        altUrl: item.altUrl || '',
        streamId: item.streamId || '',
        headers: item.headers || {},
        catchup: item.catchup || '',
        catchupSource: item.catchupSource || '',
        archive: item.archive || false,
        archiveDays: item.archiveDays || 0,
      },
    ],
    sourceIds: [source.sourceId],
    sourceName: source.sourceName,
    groups: [item.group].filter(Boolean),
  };
}

export function mergePlaylists(results = []) {
  const channelById = new Map();
  const channelByName = new Map();
  const movieById = new Map();
  const seriesById = new Map();
  const errors = [];

  for (const result of results) {
    if (!result || result.error) {
      if (result?.error) errors.push({ sourceId: result.sourceId, message: result.error.message || String(result.error) });
      continue;
    }
    const source = {
      sourceId: result.sourceId,
      sourceName: result.sourceName || result.sourceId,
    };

    for (const ch of result.channels || []) {
      const mySource = { ...source, sourceName: ch.sourceName || source.sourceName };
      const byId = ch.tvgId ? channelById.get(`id:${ch.tvgId}`) : null;
      const nk = `nm:${normalizeTitle(ch.name)}|${normalizeGroup(ch.group)}`;
      const byName = channelByName.get(nk);
      const existing = byId || byName;

      if (existing) {
        mergeEntry(existing, ch, mySource);
        continue;
      }
      const entry = baseEntry(ch, mySource);
      channelById.set(ch.tvgId ? `id:${ch.tvgId}` : `url:${ch.id}`, entry);
      channelByName.set(nk, entry);
    }

    for (const movie of result.movies || []) {
      const existing = movieById.get(movie.id);
      if (existing) mergeEntry(existing, movie, source);
      else movieById.set(movie.id, baseEntry(movie, source));
    }

    for (const show of result.series || []) {
      const existing = seriesById.get(show.id);
      if (existing) mergeEntry(existing, show, source);
      else seriesById.set(show.id, baseEntry(show, source));
    }
  }

  const channels = uniqueBy([...new Set([...channelById.values(), ...channelByName.values()])], (c) => c.id).sort(
    (a, b) => {
      const groupCmp = String(a.group || '').localeCompare(String(b.group || ''));
      if (groupCmp) return groupCmp;
      const n = String(a.chno || '').localeCompare(String(b.chno || ''), undefined, { numeric: true });
      return n || String(a.name).localeCompare(String(b.name));
    },
  );

  const movies = [...movieById.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const series = [...seriesById.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));

  const groups = buildGroups(channels);
  return { channels, movies, series, groups, errors };
}

export function buildGroups(channels) {
  const map = new Map();
  for (const ch of channels || []) {
    const name = ch.group || 'Uncategorized';
    if (!map.has(name)) map.set(name, { name, count: 0, logo: ch.logo || '' });
    map.get(name).count++;
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/* --------------------------- EPG linking --------------------------- */

export function linkEpg(channels = [], epg = { channels: [], programmes: [] }) {
  const byId = new Map((epg.channels || []).map((c) => [String(c.id), c]));
  const byName = new Map();
  for (const c of epg.channels || []) {
    for (const name of [c.name, ...(c.names || [])]) {
      const key = normalizeTitle(name);
      if (key && !byName.has(key)) byName.set(key, c);
    }
  }
  for (const ch of channels) {
    const direct =
      (ch.tvgId && byId.get(String(ch.tvgId))) ||
      (ch.epgChannelId && byId.get(String(ch.epgChannelId))) ||
      byName.get(normalizeTitle(ch.tvgName || ch.name));
    if (direct) {
      ch.epgChannelId = direct.id;
      ch.epgChannel = direct;
    }
  }
  return channels;
}

export function programmesForChannel(epg, channel, from = Date.now(), to = from + 6 * 3600_000) {
  if (!epg?.programmes || !channel?.epgChannelId) return [];
  return epg.programmes
    .filter((p) => String(p.channelId) === String(channel.epgChannelId) && p.stop > from && p.start < to)
    .sort((a, b) => a.start - b.start);
}

export function nowNext(epg, channel, at = Date.now()) {
  const list = programmesForChannel(epg, channel, at - 3600_000, at + 6 * 3600_000);
  const current = list.find((p) => p.start <= at && p.stop > at);
  const next = list.find((p) => p.start > at);
  return { current, next };
}

/* --------------------------- Parental --------------------------- */

const ADULT_RE = /\b(adult|xxx|porn|erotic|18\+|18 plus|playboy|brazzers|hustler)\b/i;

export function groupLocked(group, parental) {
  if (!parental?.enabled) return false;
  const list = (parental.parentalLockedGroups || []).map(normalizeGroup);
  return list.includes(normalizeGroup(group));
}

export function channelBlocked(channel, parental) {
  if (!parental?.enabled) return false;
  if (parental.parentalHideAdult && ADULT_RE.test(`${channel.group} ${channel.name}`)) return true;
  return groupLocked(channel.group, parental);
}

export function adultGroup(group) {
  return ADULT_RE.test(group);
}

export function filterBlocked(items, parental, getGroup = (i) => i.group) {
  return (items || []).filter((item) => {
    if (!parental?.enabled) return true;
    if (parental.parentalHideAdult && adultGroup(getGroup(item) || '')) return false;
    return !groupLocked(getGroup(item) || '', parental);
  });
}
