/* ------------------------------------------------------------------
   M3U / M3U8 playlist parser
   Supports #EXTINF attributes, #EXTGRP, #EXTVLCOPT, #KODIPROP and
   relative URLs. Produces a normalized channel list.
------------------------------------------------------------------ */

import { absoluteUrl, httpRequest, normalizeTitle, stableId, withProxy } from '../core/util.js';

/** Find the first comma outside of quotes. */
function splitExtInf(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) return [line.slice(0, i), line.slice(i + 1)];
  }
  return [line, ''];
}

function parseAttributes(text) {
  const attrs = {};
  const re = /([\w:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(text))) attrs[m[1].toLowerCase()] = m[2];
  // Unquoted attributes (some providers)
  const re2 = /([\w:-]+)\s*=\s*([^\s,]+)/g;
  while ((m = re2.exec(text))) if (!(m[1].toLowerCase() in attrs)) attrs[m[1].toLowerCase()] = m[2];
  return attrs;
}

export function parseM3U(text, { sourceId = 'src', baseUrl = '' } = {}) {
  const lines = String(text || '').split(/\r?\n/);
  const channels = [];
  let playlistName = '';
  let pending = null;
  let currentGroup = '';
  const playlistAttrs = {};

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      Object.assign(playlistAttrs, parseAttributes(line));
      continue;
    }
    if (line.startsWith('#PLAYLIST:')) {
      playlistName = line.slice(10).trim();
      continue;
    }
    if (line.startsWith('#EXTINF:')) {
      const body = line.slice(8);
      const comma = body.indexOf(',');
      const meta = comma >= 0 ? body.slice(0, comma) : body;
      const title = comma >= 0 ? body.slice(comma + 1).trim() : '';
      const duration = parseFloat(meta) || -1;
      const attrs = parseAttributes(meta);
      pending = {
        duration,
        title,
        attrs,
        group: attrs['group-title'] || currentGroup || 'Uncategorized',
        headers: {},
      };
      continue;
    }
    if (line.startsWith('#EXTGRP:')) {
      currentGroup = line.slice(9).trim();
      if (pending) pending.group = currentGroup;
      continue;
    }
    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice(11);
      const idx = opt.indexOf('=');
      if (idx > 0 && pending) {
        const key = opt.slice(0, idx).trim().toLowerCase();
        const value = opt.slice(idx + 1).trim();
        if (key === 'http-user-agent') pending.headers['User-Agent'] = value;
        else if (key === 'http-referrer' || key === 'http-referer') pending.headers.Referer = value;
        else if (key === 'http-cookie') pending.headers.Cookie = value;
        else if (key === 'http-origin') pending.headers.Origin = value;
      }
      continue;
    }
    if (line.startsWith('#KODIPROP:')) {
      // inputstream adaptive manifests etc. Not needed for AVPlay/HLS.js.
      continue;
    }
    if (line.startsWith('#')) continue;

    // Media URL line.
    const url = absoluteUrl(baseUrl || undefined, line);
    const attrs = pending?.attrs || {};
    const name = (pending?.title || attrs['tvg-name'] || url.split('/').pop() || 'Unknown').trim();
    const tvgId = attrs['tvg-id'] || attrs['channel-id'] || '';
    const group = (pending?.group || attrs['group-title'] || 'Uncategorized').trim();

    channels.push({
      kind: 'live',
      id: stableId(tvgId ? `ch:id:${tvgId}` : `ch:${normalizeTitle(name)}|${group}`, 'ch'),
      name,
      tvgId,
      tvgName: attrs['tvg-name'] || name,
      logo: attrs['tvg-logo'] || attrs['logo'] || '',
      group,
      chno: attrs['tvg-chno'] || attrs['channel-number'] || '',
      duration: pending?.duration ?? -1,
      url,
      headers: pending?.headers || {},
      streamId: attrs['tvg-id'] || '',
      sourceId,
      sourceName: '',
      isRadio: false,
      rawAttrs: attrs,
    });

    pending = null;
  }

  return { name: playlistName, channels, attrs: playlistAttrs };
}

export async function fetchPlaylistText(url, { proxy = '', timeout = 20000 } = {}) {
  const target = withProxy(url, proxy);
  return httpRequest(target, { timeout });
}

export async function loadM3uSource(source, { proxy = '' } = {}) {
  const text = await fetchPlaylistText(source.url, { proxy, timeout: source.timeout || 20000 });
  const parsed = parseM3U(text, { sourceId: source.id, baseUrl: source.url });
  const channels = parsed.channels.map((ch) => ({
    ...ch,
    sourceId: source.id,
    sourceName: source.name || parsed.name || 'Playlist',
    epgUrl: source.epgUrl || parsed.attrs['url-tvg'] || parsed.attrs['x-tvg-url'] || '',
    catchup: source.catchup || ch.rawAttrs['catchup'] || '',
    catchupSource: source.catchupSource || ch.rawAttrs['catchup-source'] || '',
  }));
  return {
    channels,
    movies: [],
    series: [],
    epgUrl: source.epgUrl || parsed.attrs['url-tvg'] || parsed.attrs['x-tvg-url'] || '',
    meta: { name: parsed.name, count: channels.length },
  };
}
