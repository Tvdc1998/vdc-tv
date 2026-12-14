/* ------------------------------------------------------------------
   Jellyfin REST client (browser/Tizen port of JellyfinApi + repository)
   Covers authentication, library browsing, playback reporting,
   favorites, remote subtitle search and media segments.
------------------------------------------------------------------ */

import { prefs } from '../core/storage.js';
import { stableId } from '../core/util.js';

const CLIENT_NAME = 'VDC TV';
const CLIENT_VERSION = '1.0.0';
const DEVICE_NAME =
  typeof window !== 'undefined' &&
  (typeof window.tizen !== 'undefined' || typeof window.webapis !== 'undefined')
    ? 'Samsung Tizen TV'
    : typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '')
      ? 'Android TV Web'
      : 'VDC TV Web';

let fallbackDeviceId = '';

function deviceId() {
  try {
    let id = localStorage.getItem('vdc.deviceId');
    if (!id) {
      id = (crypto.randomUUID?.() || stableId(`${Date.now()}-${Math.random()}`, 'dev')).replace(/-/g, '');
      localStorage.setItem('vdc.deviceId', id);
    }
    return id;
  } catch {
    // Storage can be unavailable (private mode / locked webview); keep a stable per-run id.
    if (!fallbackDeviceId) fallbackDeviceId = stableId(`${Date.now()}-${Math.random()}`, 'dev');
    return fallbackDeviceId;
  }
}

export function normalizeServerUrl(value = '') {
  let url = String(value).trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  url = url.replace(/\/+$/, '');
  // If no port and plain host, default to the Jellyfin port.
  try {
    const u = new URL(url);
    if (!u.port && (u.protocol === 'http:' || u.protocol === 'https:')) {
      // Keep standard http(s) ports too; only append when the user typed a bare host.
      if (!value.includes(':')) u.port = '8096';
      url = u.toString().replace(/\/+$/, '');
    }
  } catch {
    /* ignore */
  }
  return url;
}

/**
 * Authorization header values are quoted strings: they must be ASCII, single-line and free of
 * double quotes. Two TVs called "Samsung TV" plus odd device ids otherwise produce a 400.
 */
function headerValue(value = '') {
  return String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/"/g, "'")
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

export function authHeader({ token = '', userId = '' } = {}) {
  const parts = [
    `Client="${headerValue(CLIENT_NAME)}"`,
    `Device="${headerValue(DEVICE_NAME)}"`,
    `DeviceId="${headerValue(deviceId())}"`,
    `Version="${headerValue(CLIENT_VERSION)}"`,
  ];
  if (token) parts.push(`Token="${headerValue(token)}"`);
  if (userId) parts.push(`UserId="${headerValue(userId)}"`);
  return `MediaBrowser ${parts.join(', ')}`;
}

/**
 * Per server/user collection caches. They live at module scope because the UI creates a
 * fresh JellyfinClient for every screen, so per-instance state would be thrown away after
 * each detail open. Mirrors the desktop repository's BoxSet lookup.
 */
const collectionCacheByClient = new Map();

/** BoxSet membership changes rarely; expire the cache so newly merged items appear. */
const COLLECTION_CACHE_TTL_MS = 5 * 60 * 1000;

function collectionCacheFor(client) {
  const key = `${client.baseUrl}::${client.userId}`;
  let cache = collectionCacheByClient.get(key);
  if (!cache || Date.now() - cache.createdAt > COLLECTION_CACHE_TTL_MS) {
    cache = {
      createdAt: Date.now(),
      /** itemId (incl. merged media source ids) -> entry, or null when not in a collection. */
      byItemId: new Map(),
      /** boxSetId -> resolved entry. */
      boxSetEntries: new Map(),
      /** boxSetId -> in-flight fetch. */
      boxSetPromises: new Map(),
      /** itemId -> in-flight scan. */
      scanPromises: new Map(),
    };
    collectionCacheByClient.set(key, cache);
  }
  return cache;
}

/** Collapses merged multi-version entries to one row per title + year. */
function dedupeCollectionItems(items = []) {
  const byTitleYear = new Map();
  for (const item of items) {
    if (!item?.Id) continue;
    const key = `${String(item.Name || '').trim().toLowerCase()}|${item.ProductionYear ?? ''}`;
    const existing = byTitleYear.get(key);
    if (!existing || (item.MediaSources?.length || 0) > (existing.MediaSources?.length || 0)) {
      byTitleYear.set(key, item);
    }
  }
  return [...byTitleYear.values()];
}

/** Every item id plus every merged MediaSource id in a BoxSet listing. */
function collectionMemberIds(items = []) {
  const ids = new Set();
  for (const item of items) {
    if (item?.Id) ids.add(String(item.Id));
    for (const source of item?.MediaSources || []) {
      if (source?.Id) ids.add(String(source.Id));
    }
  }
  return ids;
}

function normalizeImageMime(mime = '', hint = '') {
  const lower = String(mime || '').toLowerCase().split(';')[0].trim();
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'image/jpeg';
  if (lower === 'image/png') return 'image/png';
  const cleanHint = String(hint || '').split(/[?#]/)[0].toLowerCase();
  if (cleanHint.endsWith('.jpg') || cleanHint.endsWith('.jpeg')) return 'image/jpeg';
  return 'image/png';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      if (comma === -1) reject(new Error('Could not encode image as base64'));
      else resolve(result.slice(comma + 1));
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read image data'));
    reader.readAsDataURL(blob);
  });
}

async function imageSourceToBase64(imageSource) {
  if (!imageSource) throw new Error('Avatar image is required');
  if (typeof imageSource === 'string' && imageSource.startsWith('data:')) {
    const match = /^data:([^;]+);base64,(.+)$/i.exec(imageSource);
    if (!match) throw new Error('Invalid data URL for avatar image');
    return {
      contentType: normalizeImageMime(match[1]),
      base64: match[2],
    };
  }

  let blob = imageSource;
  let hint = '';
  if (typeof imageSource === 'string') {
    hint = imageSource;
    const res = await fetch(imageSource);
    if (!res.ok) throw new Error(`Could not load avatar image (HTTP ${res.status})`);
    blob = await res.blob();
  } else if (imageSource instanceof Blob) {
    hint = imageSource.name || '';
  } else {
    throw new Error('Unsupported avatar image source');
  }

  const contentType = normalizeImageMime(blob.type, hint);
  const base64 = await blobToBase64(blob);
  return { contentType, base64 };
}

export class JellyfinClient {
  constructor({ baseUrl, token = '', userId = '', sourceId = '' }) {
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.token = token;
    this.userId = userId;
    this.sourceId = sourceId;
  }

  static async connect({ server, username, password, timeout = 20000 }) {
    const baseUrl = normalizeServerUrl(server);
    if (!baseUrl) throw new Error('Server URL is required');
    const client = new JellyfinClient({ baseUrl });
    const res = await client.request('/Users/AuthenticateByName', {
      method: 'POST',
      body: { Username: String(username ?? ''), Pw: String(password ?? '') },
      auth: false,
      timeout,
    });
    if (!res?.AccessToken) throw new Error('Login failed: no access token returned');
    client.token = res.AccessToken;
    client.userId = res.User?.Id || '';
    let info = null;
    try {
      info = await client.request('/System/Info/Public', { auth: false, timeout });
    } catch {
      /* optional */
    }
    return {
      client,
      accessToken: res.AccessToken,
      userId: res.User?.Id || '',
      userName: res.User?.Name || username,
      primaryImageTag: res.User?.PrimaryImageTag || '',
      maxParentalRating: res.User?.Policy?.MaxParentalRating ?? null,
      serverName: info?.ServerName || new URL(baseUrl).host,
      serverId: info?.Id || '',
      version: info?.Version || '',
      baseUrl,
    };
  }

  async request(path, { method = 'GET', query, body, contentType, auth = true, timeout = 0, raw = false, keepalive = false } = {}) {
    const url = new URL(`${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null || value === '') continue;
        url.searchParams.set(key, String(value));
      }
    }
    const headers = {
      Accept: 'application/json',
      // Modern Jellyfin (10.9+) expects the standard Authorization header. Sending only the
      // legacy X-Emby-Authorization header now yields HTTP 400 on login.
      Authorization: authHeader({ token: auth ? this.token : '', userId: auth ? this.userId : '' }),
    };
    if (body !== undefined) headers['Content-Type'] = contentType || 'application/json';

    const controller = new AbortController();
    const ms = timeout || prefs.get('requestTimeoutMs') || 20000;
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      const payload = body === undefined ? undefined : typeof body === 'string' && contentType ? body : JSON.stringify(body);
      const res = await fetch(url.toString(), {
        method,
        headers,
        body: payload,
        signal: controller.signal,
        keepalive,
      });
      if (!res.ok) {
        // Surface the server's validation detail (e.g. "User not found", password errors).
        let detail = '';
        try {
          detail = (await res.text()).trim();
        } catch {
          /* body unavailable */
        }
        if (detail.length > 500) detail = `${detail.slice(0, 500)}…`;
        throw new Error(`Jellyfin HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
      }
      if (raw) return res;
      if (res.status === 204) return null;
      const type = res.headers.get('content-type') || '';
      return type.includes('json') ? res.json() : res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  /* ------------------------------ Library ------------------------------ */

  async getPublicInfo() {
    return this.request('/System/Info/Public', { auth: false });
  }

  async getViews() {
    if (!this.userId) return [];
    return (await this.request(`/Users/${this.userId}/Views`)).Items || [];
  }

  async getGenres() {
    if (!this.userId) return [];
    try {
      const data = await this.request('/Genres', {
        query: {
          UserId: this.userId,
          Recursive: true,
          SortBy: 'SortName',
          SortOrder: 'Ascending',
        },
      });
      return (data?.Items || []).map((g) => g.Name).filter(Boolean);
    } catch (err) {
      console.warn('[jellyfin] getGenres failed', err);
      return [];
    }
  }

  async getItems({
    parentId,
    includeItemTypes,
    recursive = true,
    searchTerm,
    startIndex,
    limit = 300,
    sortBy = 'SortName',
    sortOrder = 'Ascending',
    filters,
    genres,
    fields = 'PrimaryImageAspectRatio,Overview,ProductionYear,CommunityRating,RunTimeTicks,DateCreated,Genres,MediaSources,Chapters,Trickplay',
    enableImages = true,
  } = {}) {
    if (!this.userId) return [];
    const data = await this.request(`/Users/${this.userId}/Items`, {
      query: {
        ParentId: parentId,
        IncludeItemTypes: includeItemTypes,
        Recursive: recursive,
        SearchTerm: searchTerm,
        StartIndex: startIndex,
        Limit: limit,
        SortBy: sortBy,
        SortOrder: sortOrder,
        Filters: filters,
        Genres: genres,
        Fields: fields,
        ImageTypeLimit: enableImages ? 1 : 0,
        EnableImageTypes: enableImages ? 'Primary,Backdrop,Thumb' : '',
      },
    });
    return data?.Items || [];
  }

  async getResume(limit = 16) {
    if (!this.userId) return [];
    const data = await this.request(`/Users/${this.userId}/Items/Resume`, {
      query: {
        Recursive: true,
        Fields: 'PrimaryImageAspectRatio,BasicSyncInfo,Overview',
        MediaTypes: 'Video',
        ImageTypeLimit: 1,
        EnableImageTypes: 'Primary,Backdrop,Thumb',
        Limit: limit,
      },
    });
    return data?.Items || [];
  }

  async getNextUp(limit = 24, seriesId) {
    if (!this.userId) return [];
    const data = await this.request('/Shows/NextUp', {
      query: {
        UserId: this.userId,
        Limit: limit,
        SeriesId: seriesId,
        EnableResumable: false,
        Fields: 'PrimaryImageAspectRatio,BasicSyncInfo,Overview',
        ImageTypeLimit: 1,
        EnableImageTypes: 'Primary,Backdrop,Thumb',
      },
    });
    return data?.Items || [];
  }

  async getLatest(parentId, limit = 16) {
    if (!this.userId) return [];
    return this.request(`/Users/${this.userId}/Items/Latest`, {
      query: { ParentId: parentId, Limit: limit, Fields: 'Overview,ProductionYear,RunTimeTicks' },
    });
  }

  async getItem(itemId) {
    if (!this.userId) throw new Error('Not authenticated');
    return this.request(`/Users/${this.userId}/Items/${itemId}`, {
      query: {
        Fields:
          'Overview,ProductionYear,CommunityRating,RunTimeTicks,Chapters,Trickplay,MediaSources,MediaStreams,People,Genres,OfficialRating',
      },
    });
  }

  async _fetchBoxSets() {
    const res = await this.request(`/Users/${this.userId}/Items`, {
      query: { IncludeItemTypes: 'BoxSet', Recursive: true },
    });
    return (res?.Items || [])
      .filter((boxSet) => boxSet?.Id)
      .map((boxSet) => ({ id: String(boxSet.Id), name: boxSet.Name || 'Collection' }));
  }

  async _fetchBoxSetEntry(cache, boxSetId, boxSetName) {
    if (cache.boxSetEntries.has(boxSetId)) return cache.boxSetEntries.get(boxSetId);
    if (cache.boxSetPromises.has(boxSetId)) return cache.boxSetPromises.get(boxSetId);

    const promise = (async () => {
      // No CollapseBoxSetItems: merged versions must arrive with their MediaSources so
      // membership can be matched against source ids too.
      const res = await this.request(`/Users/${this.userId}/Items`, {
        query: {
          ParentId: boxSetId,
          SortBy: 'PremiereDate,SortName',
          SortOrder: 'Ascending',
          Fields: 'MediaSources,PrimaryImageAspectRatio,Overview,ProductionYear,CommunityRating,Genres',
          EnableImageTypes: 'Primary,Backdrop,Thumb',
        },
      });
      const items = res?.Items || [];
      if (!items.length) return null;
      const entry = {
        id: boxSetId,
        name: boxSetName || 'Collection',
        items: dedupeCollectionItems(items),
        memberIds: collectionMemberIds(items),
      };
      cache.boxSetEntries.set(boxSetId, entry);
      // Remember every sibling (and merged media source id) so their detail opens are instant.
      for (const memberId of entry.memberIds) {
        if (!cache.byItemId.has(memberId)) cache.byItemId.set(memberId, entry);
      }
      return entry;
    })().finally(() => cache.boxSetPromises.delete(boxSetId));

    cache.boxSetPromises.set(boxSetId, promise);
    return promise;
  }

  /**
   * BoxSets that contain this item, straight from the server. Asking Jellyfin beats pulling
   * down every BoxSet in the library (95 of them on the reference server) just to find one.
   */
  async _fetchContainingCollections(itemId) {
    const res = await this.request(
      `/InPlayerPreview/Users/${this.userId}/Items/${encodeURIComponent(itemId)}/ContainingCollections`,
      { timeout: 10000 },
    );
    if (!Array.isArray(res)) return null;
    return res
      .filter((collection) => collection?.GroupId)
      .map((collection) => ({
        id: String(collection.GroupId),
        name: String(collection.GroupName || '').trim() || 'Collection',
      }));
  }

  /**
   * Fast path: ask the server which collections hold the item, then load only those.
   * `conclusive` is false whenever the answer cannot be trusted (endpoint missing, a
   * BoxSet listing failed, or the item is only known through a merged MediaSource id),
   * in which case the caller falls back to scanning every BoxSet.
   */
  async _resolveFromContainingCollections(cache, targetId) {
    let containing;
    try {
      containing = await this._fetchContainingCollections(targetId);
    } catch (err) {
      return { entry: null, conclusive: false };
    }
    if (!containing) return { entry: null, conclusive: false };
    // An empty list is authoritative: the item is not part of any collection.
    if (!containing.length) return { entry: null, conclusive: true };

    let complete = true;
    for (const boxSet of containing) {
      const entry = await this._fetchBoxSetEntry(cache, boxSet.id, boxSet.name).catch(() => null);
      if (!entry) {
        complete = false;
        continue;
      }
      if (entry.memberIds.has(targetId)) {
        cache.byItemId.set(targetId, entry);
        return { entry, conclusive: true };
      }
    }
    return { entry: null, conclusive: complete };
  }

  async _scanBoxSetsForItem(cache, targetId) {
    const boxSets = await this._fetchBoxSets();
    let usedCachedEntry = false;
    // Bounded parallelism: sequential requests over ~100 BoxSets are far too slow on a TV.
    const CONCURRENCY = 6;
    for (let index = 0; index < boxSets.length; index += CONCURRENCY) {
      const chunk = boxSets.slice(index, index + CONCURRENCY);
      const entries = await Promise.all(
        chunk.map((boxSet) => {
          if (cache.boxSetEntries.has(boxSet.id)) usedCachedEntry = true;
          return this._fetchBoxSetEntry(cache, boxSet.id, boxSet.name).catch(() => null);
        }),
      );
      const match = entries.find((entry) => entry?.memberIds.has(targetId));
      if (match) {
        cache.byItemId.set(targetId, match);
        return { entry: match, usedCachedEntry };
      }
    }
    return { entry: null, usedCachedEntry };
  }

  /** Items to show under "More from this collection", excluding the item itself. */
  _collectionResult(entry, targetId) {
    const others = entry.items.filter((item) => {
      if (String(item.Id) === targetId) return false;
      return !(item.MediaSources || []).some(
        (source) => source?.Id && String(source.Id) === targetId,
      );
    });
    if (!others.length) return null;
    return { name: entry.name, items: others };
  }

  async getCollectionItems(itemId) {
    if (!this.userId || !itemId) return null;
    const targetId = String(itemId);
    const cache = collectionCacheFor(this);

    if (cache.byItemId.has(targetId)) {
      const cached = cache.byItemId.get(targetId);
      return cached ? this._collectionResult(cached, targetId) : null;
    }
    if (cache.scanPromises.has(targetId)) return cache.scanPromises.get(targetId);

    const promise = (async () => {
      try {
        const direct = await this._resolveFromContainingCollections(cache, targetId);
        let entry = direct.entry;
        if (!entry && !direct.conclusive) {
          const scanned = await this._scanBoxSetsForItem(cache, targetId);
          entry = scanned.entry;
          // Cached BoxSet contents can predate a newly merged/added movie. Rescan once with
          // fresh data before declaring that this item has no collection.
          if (!entry && scanned.usedCachedEntry) {
            cache.boxSetEntries.clear();
            cache.byItemId.clear();
            ({ entry } = await this._scanBoxSetsForItem(cache, targetId));
          }
        }
        if (!entry) {
          cache.byItemId.set(targetId, null);
          return null;
        }
        cache.byItemId.set(targetId, entry);
        return this._collectionResult(entry, targetId);
      } catch (err) {
        console.warn('[jellyfin] getCollectionItems failed', err);
        return null;
      } finally {
        cache.scanPromises.delete(targetId);
      }
    })();

    cache.scanPromises.set(targetId, promise);
    return promise;
  }

  async refreshItem(itemId) {
    if (!itemId) return false;
    try {
      await this.request(`/Items/${encodeURIComponent(itemId)}/Refresh`, {
        method: 'POST',
        query: {
          MetadataRefreshMode: 'Default',
          ImageRefreshMode: 'Default',
          ReplaceAllMetadata: 'false',
          ReplaceAllImages: 'false',
        },
        body: {},
      });
      // A metadata refresh can change BoxSet membership; drop the in-memory collection index.
      collectionCacheByClient.delete(`${this.baseUrl}::${this.userId}`);
      return true;
    } catch (err) {
      console.warn('[jellyfin] item refresh failed', err);
      return false;
    }
  }

  async getSeasons(seriesId) {
    if (!this.userId) return [];
    return (
      await this.request(`/Shows/${seriesId}/Seasons`, {
        query: {
          UserId: this.userId,
          Fields: 'PrimaryImageAspectRatio,BasicSyncInfo,Overview',
        },
      })
    ).Items || [];
  }

  async getEpisodes(seriesId, seasonId) {
    if (!this.userId) return [];
    return (
      await this.request(`/Shows/${seriesId}/Episodes`, {
        query: {
          UserId: this.userId,
          SeasonId: seasonId,
          Fields: 'Overview,RunTimeTicks,MediaSources,MediaStreams,Chapters,Trickplay',
        },
      })
    ).Items || [];
  }

  async search(term, limit = 60) {
    return this.getItems({
      searchTerm: term,
      includeItemTypes: 'Movie,Series,MusicVideo',
      recursive: true,
      limit,
    });
  }

  /* ------------------------------ Playback ------------------------------ */

  /**
   * Requests playback information from Jellyfin.
   *
   * AV1 is deliberately NOT listed in DirectPlayProfiles: Samsung Tizen AVPlay
   * hardware decoders (including the AU7 series) cannot decode AV1, so the server
   * must produce an H.264 HLS transcode instead. `forceTranscode` additionally
   * disables direct play/stream so a fresh transcode session (and its PlaySessionId)
   * is created for the fallback path.
   *
   * `audioStreamIndex` selects one of the item's MediaStreams (Type Audio). The
   * server puts that exact index in the returned TranscodingUrl, which is the only
   * reliable way to switch audio on an HLS transcode: the muxed HLS stream itself
   * only ever contains the one audio track selected here.
   */
  async getPlaybackInfo(
    itemId,
    mediaSourceId = '',
    { forceTranscode = false, audioStreamIndex = null } = {},
  ) {
    const directPlayProfiles = [
      {
        Container: 'mp4,m4v',
        Type: 'Video',
        VideoCodec: 'h264,hevc',
        AudioCodec: 'aac,mp3,opus,ac3,eac3,flac',
      },
      {
        Container: 'mkv',
        Type: 'Video',
        VideoCodec: 'h264,hevc',
        AudioCodec: 'aac,mp3,opus,ac3,eac3,flac',
      },
    ];

    const data = await this.request(`/Items/${itemId}/PlaybackInfo`, {
      method: 'POST',
      query: {
        UserId: this.userId,
        // Passed both as query and body because Jellyfin versions differ on
        // which one they read when building the TranscodingUrl.
        audioStreamIndex: Number.isInteger(audioStreamIndex) ? audioStreamIndex : undefined,
      },
      body: {
        UserId: this.userId,
        MediaSourceId: mediaSourceId || undefined,
        AudioStreamIndex: Number.isInteger(audioStreamIndex) ? audioStreamIndex : undefined,
        MaxStreamingBitrate: 1_000_000_000,
        EnableDirectPlay: !forceTranscode,
        EnableDirectStream: !forceTranscode,
        EnableTranscoding: true,
        DeviceProfile: {
          Name: 'Tizen TV direct play',
          MaxStaticBitrate: 1_000_000_000,
          MaxStreamingBitrate: 1_000_000_000,
          DirectPlayProfiles: forceTranscode ? [] : directPlayProfiles,
          TranscodingProfiles: [
            {
              Container: 'ts',
              Type: 'Video',
              VideoCodec: 'h264',
              AudioCodec: 'aac',
              Context: 'Streaming',
              Protocol: 'hls',
            },
          ],
          CodecProfiles: [],
          ContainerProfiles: [],
          SubtitleProfiles: [
            { Format: 'srt', Method: 'External' },
            { Format: 'vtt', Method: 'External' },
            { Format: 'ass', Method: 'External' },
          ],
        },
      },
    });

    const sources = data?.MediaSources || [];
    const source = (mediaSourceId && sources.find((s) => s.Id === mediaSourceId)) || sources[0] || null;
    if (!source) return null;
    // Keep the server's transcode URL and play session alongside the media source.
    // The HLS endpoint authenticates with ApiKey (capitalised), unlike the static
    // stream endpoint which uses api_key, so the exact URL matters on Tizen AVPlay.
    return {
      ...source,
      _playSessionId: data?.PlaySessionId || '',
      _transcodingUrl: source.TranscodingUrl || '',
      _transcodingSubProtocol: source.TranscodingSubProtocol || '',
      _transcodingContainer: source.TranscodingContainer || '',
    };
  }

  streamUrl(
    itemId,
    mediaSource = null,
    { transcode = false, maxHeight = 1080, audioStreamIndex = null } = {},
  ) {
    if (transcode) {
      // Prefer the server-generated TranscodingUrl: it already carries the live
      // PlaySessionId, DeviceId, MediaSourceId, codec parameters and ApiKey that
      // Jellyfin's HLS job expects. Rebuilding the URL loses those and makes
      // AVPlay fail with PLAYER_ERROR_CONNECTION_FAILED.
      const serverUrl = mediaSource?._transcodingUrl || mediaSource?.TranscodingUrl || '';
      if (serverUrl) {
        let absolute = String(serverUrl);
        if (!/^https?:\/\//i.test(absolute)) {
          absolute = `${this.baseUrl}${absolute.startsWith('/') ? '' : '/'}${absolute}`;
        }
        try {
          const url = new URL(absolute);
          const sessionId = mediaSource?._playSessionId || mediaSource?.PlaySessionId || '';
          if (sessionId && !url.searchParams.get('PlaySessionId')) {
            url.searchParams.set('PlaySessionId', sessionId);
          }
          if (!url.searchParams.get('DeviceId')) url.searchParams.set('DeviceId', deviceId());
          // Force the requested track even if a cached TranscodingUrl was built
          // before the audio switch.
          if (Number.isInteger(audioStreamIndex)) {
            url.searchParams.set('AudioStreamIndex', String(audioStreamIndex));
          }
          // Jellyfin's HLS endpoints read ApiKey (capitalised); lowercase api_key
          // only authenticates the static file endpoint and returns 401 here.
          if (this.token && !url.searchParams.get('ApiKey') && !url.searchParams.get('api_key')) {
            url.searchParams.set('ApiKey', this.token);
          }
          return url.toString();
        } catch {
          return absolute;
        }
      }

      const sessionId =
        mediaSource?._playSessionId ||
        mediaSource?.PlaySessionId ||
        stableId(`${Date.now()}-${Math.random()}`, 'ps');
      const params = new URLSearchParams({
        MediaSourceId: mediaSource?.Id || itemId,
        PlaySessionId: sessionId,
        DeviceId: deviceId(),
        VideoCodec: 'h264',
        AudioCodec: 'aac',
        MaxStreamingBitrate: '8000000',
        MaxHeight: String(maxHeight),
        VideoBitrate: '6000000',
        AudioBitrate: '192000',
        TranscodingContainer: 'ts',
        TranscodingProtocol: 'hls',
        ApiKey: this.token,
      });
      if (Number.isInteger(audioStreamIndex)) {
        params.set('AudioStreamIndex', String(audioStreamIndex));
      }
      return `${this.baseUrl}/Videos/${itemId}/master.m3u8?${params}`;
    }
    // Jellyfin 10.10+ expects Static=true for a direct stream and the camelCase
    // mediaSourceId parameter. Keep api_key last for readable logs.
    const params = new URLSearchParams({ Static: 'true' });
    if (mediaSource?.Id) params.set('mediaSourceId', mediaSource.Id);
    params.set('api_key', this.token);
    return `${this.baseUrl}/Videos/${itemId}/stream?${params}`;
  }

  subtitleUrl(itemId, mediaSourceId, streamIndex, format = 'vtt') {
    return `${this.baseUrl}/Videos/${itemId}/${mediaSourceId}/Subtitles/${streamIndex}/0/Stream.${format}?api_key=${this.token}`;
  }

  async reportStart(itemId, positionMs = 0) {
    return this.request('/Sessions/Playing', {
      method: 'POST',
      body: {
        ItemId: itemId,
        CanSeek: true,
        IsPaused: false,
        IsMuted: false,
        PlayMethod: 'DirectPlay',
        RepeatMode: 'RepeatNone',
        PlaybackOrder: 'Default',
        PositionTicks: Math.round(positionMs * 10000),
      },
    });
  }

  async reportProgress(itemId, positionMs, isPaused = false, { timeout = 0, keepalive = false } = {}) {
    return this.request('/Sessions/Playing/Progress', {
      method: 'POST',
      timeout,
      keepalive,
      body: {
        ItemId: itemId,
        CanSeek: true,
        IsPaused: isPaused,
        IsMuted: false,
        PlayMethod: 'DirectPlay',
        RepeatMode: 'RepeatNone',
        PlaybackOrder: 'Default',
        PositionTicks: Math.round(positionMs * 10000),
      },
    });
  }

  async reportStop(itemId, positionMs = 0, { timeout = 0, keepalive = false } = {}) {
    return this.request('/Sessions/Playing/Stopped', {
      method: 'POST',
      timeout,
      keepalive,
      body: {
        ItemId: itemId,
        PositionTicks: Math.round(positionMs * 10000),
        Failed: false,
      },
    });
  }

  /* ------------------------------ User data ------------------------------ */

  async setFavorite(itemId, favorite) {
    return this.request(`/Users/${this.userId}/FavoriteItems/${itemId}`, {
      method: favorite ? 'POST' : 'DELETE',
    });
  }

  async setPlayed(itemId, played) {
    return this.request(`/Users/${this.userId}/PlayedItems/${itemId}`, {
      method: played ? 'POST' : 'DELETE',
    });
  }

  async getSegments(itemId) {
    try {
      const data = await this.request(`/MediaSegments/${itemId}`);
      return data?.Items || [];
    } catch {
      return [];
    }
  }

  /* ------------------------------ Subtitles ------------------------------ */

  async searchRemoteSubtitles(itemId, language) {
    if (!this.token || !language) return [];
    try {
      return (await this.request(`/Items/${itemId}/RemoteSearch/Subtitles/${encodeURIComponent(language)}`)) || [];
    } catch (err) {
      console.warn('[jellyfin] subtitle search failed', err);
      return [];
    }
  }

  async downloadRemoteSubtitle(itemId, remoteId) {
    try {
      await this.request(`/Items/${itemId}/RemoteSearch/Subtitles/${encodeURIComponent(remoteId)}`, {
        method: 'POST',
        body: {},
      });
      return true;
    } catch (err) {
      console.warn('[jellyfin] subtitle download failed', err);
      return false;
    }
  }

  /* ------------------------------ Metadata & Images ------------------------------ */

  async remoteSearch({ type = 'Movie', name = '', year = '', providerIds = {} } = {}) {
    const endpoint =
      type === 'Series'
        ? '/Items/RemoteSearch/Series'
        : type === 'MusicVideo'
          ? '/Items/RemoteSearch/MusicVideo'
          : '/Items/RemoteSearch/Movie';
    const cleanProviders = {};
    for (const [k, v] of Object.entries(providerIds || {})) {
      if (String(v || '').trim()) cleanProviders[k] = String(v).trim();
    }
    const searchInfo = {
      Name: String(name || '').trim() || undefined,
      Year: year ? Number(year) || undefined : undefined,
      ProviderIds: Object.keys(cleanProviders).length ? cleanProviders : undefined,
    };
    return (
      (await this.request(endpoint, {
        method: 'POST',
        body: { SearchInfo: searchInfo, IncludeDisabledProviders: false },
      })) || []
    );
  }

  async updateItem(itemId, updates = {}) {
    const current = await this.getItem(itemId);
    const mergedProviders = { ...(current?.ProviderIds || {}) };
    for (const [k, v] of Object.entries(updates.ProviderIds || {})) {
      const clean = String(v || '').trim();
      if (clean) mergedProviders[k] = clean;
      else delete mergedProviders[k];
    }
    const payload = {
      ...current,
      Name: updates.Name !== undefined ? updates.Name : current.Name,
      ProductionYear: updates.ProductionYear !== undefined ? updates.ProductionYear : current.ProductionYear,
      Overview: updates.Overview !== undefined ? updates.Overview : current.Overview,
      Artists: updates.Artists !== undefined ? updates.Artists : current.Artists,
      Album: updates.Album !== undefined ? updates.Album : current.Album,
      ProviderIds: mergedProviders,
    };
    await this.request(`/Items/${encodeURIComponent(itemId)}`, {
      method: 'POST',
      body: payload,
    });
    await this.refreshItem(itemId);
    return this.getItem(itemId);
  }

  async applyRemoteSearch(itemId, result, { replaceAllImages = true } = {}) {
    return this.request(`/Items/RemoteSearch/Apply/${encodeURIComponent(itemId)}`, {
      method: 'POST',
      query: { ReplaceAllImages: replaceAllImages ? 'true' : 'false' },
      body: result,
    });
  }

  async getRemoteImages(itemId, { type = '', startIndex = 0, limit = 30 } = {}) {
    return (
      (await this.request(`/Items/${encodeURIComponent(itemId)}/RemoteImages`, {
        query: {
          Type: type || undefined,
          StartIndex: startIndex,
          Limit: limit,
          IncludeAllLanguages: 'true',
        },
      })) || { Images: [], TotalRecordCount: 0 }
    );
  }

  async downloadRemoteImage(itemId, { type, imageUrl }) {
    return this.request(`/Items/${encodeURIComponent(itemId)}/RemoteImages/Download`, {
      method: 'POST',
      query: {
        Type: type,
        ImageUrl: imageUrl,
      },
      body: {},
    });
  }

  imageUrl(itemId, type = 'Primary', { maxWidth = 500, tag } = {}) {
    const q = new URLSearchParams({ maxWidth: String(maxWidth), quality: '90' });
    if (tag) q.set('tag', tag);
    if (this.token) q.set('api_key', this.token);
    return `${this.baseUrl}/Items/${itemId}/Images/${type}?${q}`;
  }

  userImageUrl(userId, { maxWidth = 400, tag } = {}) {
    if (!userId) return '';
    const q = new URLSearchParams({ maxWidth: String(maxWidth), quality: '90' });
    if (tag) q.set('tag', tag);
    if (this.token) q.set('api_key', this.token);
    return `${this.baseUrl}/Users/${encodeURIComponent(userId)}/Images/Primary?${q}`;
  }

  async getUser(userId = this.userId) {
    if (!userId) throw new Error('User ID is required');
    return this.request(`/Users/${encodeURIComponent(userId)}`);
  }

  async updateUser(userId, updates = {}) {
    const current = await this.getUser(userId);
    const payload = { ...current, ...updates };
    await this.request(`/Users/${encodeURIComponent(userId)}`, {
      method: 'POST',
      body: payload,
    });
    return this.getUser(userId);
  }

  async uploadUserImage(userId, imageSource, imageType = 'Primary') {
    if (!userId) throw new Error('User ID is required');
    const { base64, contentType } = await imageSourceToBase64(imageSource);
    return this.request(`/Users/${encodeURIComponent(userId)}/Images/${encodeURIComponent(imageType)}`, {
      method: 'POST',
      contentType,
      body: base64,
    });
  }

  async getCurrentUser() {
    if (!this.userId) return null;
    try {
      return await this.getUser(this.userId);
    } catch {
      return null;
    }
  }

  async getUsers() {
    const byId = new Map();
    const merge = (list) => {
      for (const u of list || []) {
        if (u?.Id && !byId.has(u.Id)) byId.set(u.Id, u);
      }
    };
    try {
      const authed = await this.request('/Users');
      merge(authed);
    } catch {
      /* non-admin users may not have /Users access */
    }
    try {
      const pub = await this.request('/Users/Public', { auth: false });
      merge(pub);
    } catch {
      /* optional */
    }
    return [...byId.values()];
  }
}

/* ------------------------- Normalize to app media ------------------------- */

export function imageTag(item, type = 'Primary') {
  const tags = item?.ImageTags || {};
  const backdrop = item?.BackdropImageTags || [];
  return type === 'Backdrop' ? backdrop[0] : tags[type];
}

export function normalizeJellyfinItem(item, client, source) {
  const isSeries = item.Type === 'Series';
  const userData = item.UserData || {};
  const ticks = item.RunTimeTicks || 0;
  const backdropId = item.BackdropImageTags?.length ? item.Id : item.ParentBackdropItemId;
  const thumbId = item.ImageTags?.Thumb ? item.Id : item.ParentThumbItemId;
  const thumbTag = item.ImageTags?.Thumb || item.ParentThumbImageTag || '';
  const isMusicVideo = item.Type === 'MusicVideo';
  return {
    id: `jf_${item.Id}`,
    jellyfinType: item.Type || '',
    kind: isSeries ? 'series' : item.Type === 'Episode' ? 'episode' : isMusicVideo ? 'musicvideo' : 'movie',
    jellyfinId: item.Id,
    name: item.Name,
    title: item.Name,
    year: item.ProductionYear || null,
    logo: item.ImageTags?.Primary ? client.imageUrl(item.Id, 'Primary', { tag: item.ImageTags.Primary }) : '',
    thumb: thumbId ? client.imageUrl(thumbId, 'Thumb', { maxWidth: 800, tag: thumbTag }) : '',
    hasBackdrop: Boolean(backdropId || thumbId),
    backdrop: backdropId
      ? client.imageUrl(backdropId, 'Backdrop', { maxWidth: 1600, tag: imageTag(item, 'Backdrop') })
      : item.ImageTags?.Thumb
        ? client.imageUrl(item.Id, 'Thumb', { maxWidth: 1600, tag: item.ImageTags.Thumb })
        : item.ImageTags?.Primary
          ? client.imageUrl(item.Id, 'Primary', { maxWidth: 900, tag: item.ImageTags.Primary })
          : '',
    plot: item.Overview || '',
    rating: item.CommunityRating ? Number(item.CommunityRating.toFixed(1)) : undefined,
    officialRating: item.OfficialRating || '',
    runtimeTicks: ticks,
    runtimeMinutes: ticks ? Math.round(ticks / 600_000_000) : 0,
    group: isMusicVideo
      ? 'Music Videos'
      : isSeries || item.Type === 'Episode'
        ? 'Series'
        : item.CollectionType || 'Movies',
    genres: item.Genres || [],
    artists: item.Artists || [],
    albumArtist: item.AlbumArtist || item.AlbumArtists?.[0] || '',
    album: item.Album || '',
    contentType: 'jellyfin',
    sourceId: source.id,
    sourceName: source.name || 'Jellyfin',
    serverBase: client.baseUrl,
    serverName: source.name || 'Jellyfin',
    userData,
    played: Boolean(userData.Played),
    playbackPositionTicks: userData.PlaybackPositionTicks || 0,
    // External identifier / file metadata used by subtitle providers.
    imdbId: item.ProviderIds?.Imdb || item.ProviderIds?.IMDB || '',
    tmdbId: item.ProviderIds?.Tmdb || '',
    fileSize: item.MediaSources?.[0]?.Size || 0,
    openSubtitlesHash: item.OpenSubtitlesHash || '',
    seriesId: item.SeriesId || '',
    seasonId: item.SeasonId || '',
    season: item.ParentIndexNumber || null,
    episode: item.IndexNumber || null,
    episodeEnd: item.IndexNumberEnd || null,
    seriesName: item.SeriesName || '',
    dateCreated: item.DateCreated || '',
    episodeTitle: item.Type === 'Episode' ? item.Name : '',
    itemType: item.Type,
  };
}
