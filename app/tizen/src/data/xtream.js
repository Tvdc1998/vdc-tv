/* ------------------------------------------------------------------
   Xtream Codes API loader
   Supports live streams, VOD and series, plus Xtream EPG.
------------------------------------------------------------------ */

import { httpRequest, normalizeTitle, stableId, withProxy } from '../core/util.js';

export function normalizeServer(server = '') {
  let value = String(server).trim();
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  return value.replace(/\/+$/, '');
}

/** Accepts either host/user/pass fields, a get.php URL or a player_api URL. */
export function parseXtreamInput(source = {}) {
  let { server = '', username = '', password = '' } = source;
  const candidate = source.url || server;
  try {
    if (candidate && /get\.php|player_api\.php/i.test(candidate)) {
      const u = new URL(candidate);
      server = `${u.protocol}//${u.host}`;
      username = u.searchParams.get('username') || username;
      password = u.searchParams.get('password') || password;
    }
  } catch {
    /* ignore */
  }
  return { server: normalizeServer(server), username, password };
}

async function api(base, username, password, action, proxy, timeout) {
  const url = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(
    password,
  )}${action ? `&action=${action}` : ''}`;
  return httpRequest(withProxy(url, proxy), { json: true, timeout });
}

export function xtreamLiveUrl(base, username, password, streamId, ext = 'm3u8') {
  return `${base}/live/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${streamId}.${ext}`;
}

export function xtreamMovieUrl(base, username, password, streamId, ext = 'mp4') {
  return `${base}/movie/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${streamId}.${ext}`;
}

export function xtreamSeriesEpisodeUrl(base, username, password, episodeId, ext = 'mp4') {
  return `${base}/series/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${episodeId}.${ext}`;
}

export async function loadXtreamSource(source, { proxy = '' } = {}) {
  const { server, username, password } = parseXtreamInput(source);
  if (!server || !username || !password) throw new Error('Xtream source requires server, username and password');

  const timeout = source.timeout || 20000;
  const [liveCategories, liveStreams, vodCategories, vodStreams, seriesCategories, seriesList] =
    await Promise.all([
      api(server, username, password, 'get_live_categories', proxy, timeout).catch(() => []),
      api(server, username, password, 'get_live_streams', proxy, timeout).catch(() => []),
      api(server, username, password, 'get_vod_categories', proxy, timeout).catch(() => []),
      api(server, username, password, 'get_vod_streams', proxy, timeout).catch(() => []),
      api(server, username, password, 'get_series_categories', proxy, timeout).catch(() => []),
      api(server, username, password, 'get_series', proxy, timeout).catch(() => []),
    ]);

  const catName = (cats, id) => (cats || []).find((c) => String(c.category_id) === String(id))?.category_name;
  const liveExt = source.liveFormat || 'm3u8';

  const channels = (Array.isArray(liveStreams) ? liveStreams : []).map((s) => {
    const name = s.name || 'Unknown';
    const tvgId = s.epg_channel_id || s.tv_archive_channel_id || '';
    const group = catName(liveCategories, s.category_id) || 'Uncategorized';
    return {
      kind: 'live',
      id: stableId(tvgId ? `ch:id:${tvgId}` : `ch:${normalizeTitle(name)}|${group}`, 'ch'),
      name,
      tvgId,
      tvgName: name,
      logo: s.stream_icon || '',
      group,
      chno: s.num ? String(s.num) : '',
      url: xtreamLiveUrl(server, username, password, s.stream_id, liveExt),
      altUrl: xtreamLiveUrl(server, username, password, s.stream_id, liveExt === 'm3u8' ? 'ts' : 'm3u8'),
      headers: {},
      streamId: s.stream_id,
      epgChannelId: s.epg_channel_id || '',
      archive: Boolean(s.tv_archive),
      archiveDays: Number(s.tv_archive_duration) || 0,
      sourceId: source.id,
      sourceName: source.name || new URL(server).host,
      catchupSource: source.catchupSource || '',
      isRadio: String(s.stream_type || '').toLowerCase() === 'radio',
      rawAttrs: { ...s },
    };
  });

  const movies = (Array.isArray(vodStreams) ? vodStreams : []).map((m) => {
    const name = m.name || 'Unknown';
    const year = Number(String(m.releasedate || '').slice(0, 4)) || null;
    return {
      kind: 'movie',
      id: stableId(`mv:${normalizeTitle(name)}|${year || ''}`, 'mv'),
      name,
      title: name,
      year: year || undefined,
      logo: m.stream_icon || '',
      backdrop: m.backdrop_path || '',
      group: catName(vodCategories, m.category_id) || 'Movies',
      rating: m.rating ? Number(m.rating) : undefined,
      plot: m.plot || m.description || '',
      url: xtreamMovieUrl(server, username, password, m.stream_id, m.container_extension || 'mp4'),
      container: m.container_extension || 'mp4',
      streamId: m.stream_id,
      sourceId: source.id,
      sourceName: source.name || new URL(server).host,
      contentType: 'vod',
      rawAttrs: { ...m },
    };
  });

  const series = (Array.isArray(seriesList) ? seriesList : []).map((s) => {
    const name = s.name || 'Unknown';
    const year = Number(String(s.releaseDate || s.releasedate || '').slice(0, 4)) || null;
    return {
      kind: 'series',
      id: stableId(`sr:${normalizeTitle(name)}|${year || ''}`, 'sr'),
      name,
      title: name,
      year: year || undefined,
      logo: s.cover || s.stream_icon || '',
      backdrop: s.backdrop_path || '',
      group: catName(seriesCategories, s.category_id) || 'Series',
      rating: s.rating ? Number(s.rating) : undefined,
      plot: s.plot || '',
      seriesId: s.series_id,
      sourceId: source.id,
      sourceName: source.name || new URL(server).host,
      contentType: 'xtream-series',
      rawAttrs: { ...s },
    };
  });

  return {
    channels,
    movies,
    series,
    epgUrl: source.epgUrl || `${server}/xmltv.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`,
    credentials: { server, username, password },
    meta: {
      live: channels.length,
      movies: movies.length,
      series: series.length,
      server,
    },
  };
}

/** Load the episode list for an Xtream series (lazy, on details screen). */
export async function loadXtreamSeriesInfo(source, seriesId, { proxy = '' } = {}) {
  const { server, username, password } = parseXtreamInput(source);
  const url = `${server}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(
    password,
  )}&action=get_series_info&series_id=${encodeURIComponent(seriesId)}`;
  const data = await httpRequest(withProxy(url, proxy), { json: true, timeout: source.timeout || 20000 });
  const episodes = [];
  const seasons = data?.episodes || {};
  for (const [seasonNumber, list] of Object.entries(seasons)) {
    for (const ep of Array.isArray(list) ? list : []) {
      const info = ep?.info || {};
      episodes.push({
        kind: 'episode',
        id: stableId(`ep:${normalizeTitle(data?.info?.name || '')}|${seasonNumber}|${ep.episode_num}`, 'ep'),
        name: info.name || ep.title || `Episode ${ep.episode_num}`,
        title: info.name || ep.title || `Episode ${ep.episode_num}`,
        season: Number(seasonNumber) || Number(ep.season) || 1,
        episode: Number(ep.episode_num) || 1,
        plot: info.plot || ep.plot || '',
        duration: info.duration || '',
        rating: info.rating ? Number(info.rating) : undefined,
        logo: info.movie_image || data?.info?.cover || '',
        url: xtreamSeriesEpisodeUrl(server, username, password, ep.id, ep.container_extension || 'mp4'),
        container: ep.container_extension || 'mp4',
        sourceId: source.id,
        seriesName: data?.info?.name || '',
        contentType: 'vod',
      });
    }
  }
  episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return {
    ...data?.info,
    episodes,
    seasons: [...new Set(episodes.map((e) => e.season))],
  };
}
