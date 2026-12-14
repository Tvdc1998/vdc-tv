/* ------------------------------------------------------------------
   XMLTV EPG parser + catch-up (timeshift) URL builder
------------------------------------------------------------------ */

import { cacheGetFresh, cacheSet } from '../core/storage.js';
import { httpRequest, withProxy } from '../core/util.js';

const DAY = 86_400_000;

export function parseXmltvDate(value = '') {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(?:([+-])(\d{2})(\d{2})?)?/.exec(
    String(value).trim(),
  );
  if (!m) return 0;
  const [, y, mo, d, hh, mm, ss, sign, oh, om] = m;
  let ms = Date.UTC(+y, +mo - 1, +d, +hh, +mm, +(ss || 0));
  if (sign) {
    const offset = (+oh * 60 + +(om || 0)) * 60_000;
    ms -= sign === '+' ? offset : -offset;
  }
  return ms;
}

function textOf(node, tag) {
  return node?.querySelector(tag)?.textContent?.trim() || '';
}

export function parseXmltv(xml, { from = Date.now() - DAY, to = Date.now() + 3 * DAY } = {}) {
  const doc = new DOMParser().parseFromString(String(xml || ''), 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) throw new Error('EPG XML could not be parsed');

  const channels = [];
  for (const node of doc.querySelectorAll('tv > channel')) {
    const names = [...node.querySelectorAll('display-name')].map((n) => n.textContent.trim()).filter(Boolean);
    channels.push({
      id: node.getAttribute('id') || names[0] || '',
      name: names[0] || node.getAttribute('id') || 'Unknown',
      names,
      logo: node.querySelector('icon')?.getAttribute('src') || '',
    });
  }

  const programmes = [];
  for (const node of doc.querySelectorAll('tv > programme')) {
    const start = parseXmltvDate(node.getAttribute('start'));
    const stop = parseXmltvDate(node.getAttribute('stop'));
    if (!start || !stop || stop <= from || start >= to) continue;
    programmes.push({
      id: `${node.getAttribute('channel')}|${start}|${stop}`,
      channelId: node.getAttribute('channel') || '',
      start,
      stop,
      title: textOf(node, 'title') || 'Untitled',
      subtitle: textOf(node, 'sub-title'),
      desc: textOf(node, 'desc'),
      category: textOf(node, 'category'),
      episode: textOf(node, 'episode-num'),
      rating: textOf(node, 'rating > value'),
      icon: node.querySelector('icon')?.getAttribute('src') || '',
      catchupId: node.getAttribute('catchup-id') || '',
    });
  }

  programmes.sort((a, b) => a.start - b.start);
  return { channels, programmes, fetchedAt: Date.now() };
}

export async function loadEpg(source, { proxy = '', force = false } = {}) {
  const url = source.epgUrl;
  if (!url) return { channels: [], programmes: [] };
  const cacheKey = `epg:${source.id}`;
  if (!force) {
    const cached = await cacheGetFresh(cacheKey);
    if (cached) return cached;
  }
  const data = await httpRequest(withProxy(url, proxy), {
    timeout: source.epgTimeout || 45000,
  });
  const parsed = parseXmltv(data);
  await cacheSet(cacheKey, parsed, 2 * 3600_000);
  return parsed;
}

export async function loadAllEpg(sources, { proxy = '', force = false, onProgress } = {}) {
  const channels = [];
  const programmes = [];
  const errors = [];
  const unique = new Map();

  for (const source of sources) {
    if (!source.epgUrl) continue;
    try {
      onProgress?.(source);
      const epg = await loadEpg(source, { proxy, force });
      for (const ch of epg.channels) {
        const key = `${source.id}:${ch.id}`;
        if (!unique.has(key)) {
          unique.set(key, { ...ch, sourceId: source.id });
          channels.push(unique.get(key));
        }
      }
      programmes.push(...epg.programmes.map((p) => ({ ...p, sourceId: source.id })));
    } catch (err) {
      errors.push({ sourceId: source.id, message: err.message || String(err) });
    }
  }

  return { channels, programmes, errors, fetchedAt: Date.now() };
}

/* ---------------------------- Guide helpers ---------------------------- */

export function mergeEpg(results = []) {
  const channels = [];
  const programmes = [];
  const seenChannels = new Set();
  for (const epg of results) {
    for (const ch of epg.channels || []) {
      const key = `${epg.sourceId || ''}:${ch.id}`;
      if (seenChannels.has(key)) continue;
      seenChannels.add(key);
      channels.push({ ...ch, sourceId: epg.sourceId });
    }
    programmes.push(...(epg.programmes || []).map((p) => ({ ...p, sourceId: epg.sourceId || p.sourceId })));
  }
  programmes.sort((a, b) => a.start - b.start);
  return { channels, programmes, fetchedAt: Date.now() };
}

export function getProgrammes(epg, channelId, from, to) {
  if (!epg?.programmes || !channelId) return [];
  return epg.programmes.filter(
    (p) => String(p.channelId) === String(channelId) && p.stop > from && p.start < to,
  );
}

export function getNowNext(epg, channelId, at = Date.now()) {
  const list = getProgrammes(epg, channelId, at - DAY, at + 2 * DAY);
  return {
    now: list.find((p) => p.start <= at && p.stop > at) || null,
    next: list.find((p) => p.start > at) || null,
  };
}

export function progressOf(programme, at = Date.now()) {
  if (!programme) return 0;
  const total = programme.stop - programme.start;
  return total > 0 ? Math.min(1, Math.max(0, (at - programme.start) / total)) : 0;
}

/* ---------------------------- Catch-up URLs ---------------------------- */

function pad(n) {
  return String(n).padStart(2, '0');
}

export function xtreamTimeshiftDate(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}:${pad(
    d.getUTCHours(),
  )}-${pad(d.getUTCMinutes())}`;
}

export function buildCatchupUrl(channel, programme, source) {
  if (!programme) return '';
  const template =
    channel.catchupSource ||
    channel.sources?.find((s) => s.catchupSource)?.catchupSource ||
    source?.catchupSource ||
    '';
  const streamRef = channel.sources?.[0] || {};
  const durationMin = Math.max(1, Math.round((programme.stop - programme.start) / 60_000));
  const start = programme.start;
  const end = programme.stop;

  if (template) {
    const values = {
      '{start}': xtreamTimeshiftDate(start),
      '{end}': xtreamTimeshiftDate(end),
      '{utc}': Math.floor(start / 1000),
      '{utcend}': Math.floor(end / 1000),
      '{lutc}': Math.floor(Date.now() / 1000),
      '{duration}': durationMin,
      '{channel}': channel.epgChannelId || channel.tvgId || channel.id,
      '{id}': channel.streamId || streamRef.streamId || '',
      '{stream}': channel.streamId || streamRef.streamId || '',
      '{streamId}': channel.streamId || streamRef.streamId || '',
      '{server}': source?.server || '',
      '{username}': source?.username || '',
      '{password}': source?.password || '',
      '{progid}': programme.catchupId || encodeURIComponent(programme.id),
    };
    let url = template;
    for (const [token, value] of Object.entries(values)) url = url.split(token).join(value);
    if (url.startsWith('http')) return url;
  }

  // Default Xtream Codes timeshift endpoint.
  if (source?.server && source?.username && source?.password) {
    const streamId = channel.streamId || streamRef.streamId;
    if (!streamId) return '';
    const ext = channel.container || 'ts';
    return `${source.server}/streaming/timeshift.php?username=${encodeURIComponent(
      source.username,
    )}&password=${encodeURIComponent(source.password)}&stream=${encodeURIComponent(streamId)}&start=${xtreamTimeshiftDate(
      start,
    )}&duration=${durationMin}`;
  }

  return '';
}

export function canCatchup(channel, programme) {
  if (!programme) return false;
  if (!channel?.archive && !channel?.catchupSource && !channel?.sources?.some((s) => s.catchupSource)) return false;
  const days = channel.archiveDays || 7;
  return Date.now() - programme.stop < days * DAY;
}
