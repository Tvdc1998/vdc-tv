/* ------------------------------------------------------------------
   Player screen
   - Dual engine: AVPlay on Tizen, HTML5/HLS.js on desktop
   - Jellyfin direct-play + transcode fallback, progress reporting
   - External/local subtitle downloads, sync offset and styling
   - Media segments, chapters, autoplay next
------------------------------------------------------------------ */

import { jellyfinClientFor, allMovies, allMusicVideos, allSeries, findSourceConfig } from '../../data/catalog.js';
import { buildCatchupUrl } from '../../data/epg.js';
import { normalizeJellyfinItem } from '../../api/jellyfin.js';
import { SubtitleService, SUBTITLE_LANGUAGES, cuesToVtt, normalizeSubtitleLanguage, parseSubtitle, saveSubtitle, loadSavedSubtitle } from '../../api/subtitles.js';
import { KEY, isBackEvent, isEnterEvent, keyCode } from '../../core/keys.js';
import { focusManager } from '../../core/focus.js';
import { router } from '../../core/router.js';
import {
  getAudioPreference,
  getSources,
  normalizeAudioLanguage,
  prefs,
  saveAudioPreference,
  saveHistory,
} from '../../core/storage.js';
import { clamp, clear, formatClock, formatTime, h } from '../../core/util.js';
import {
  closeTopModal,
  confirmDialog,
  icon,
  isModalOpen,
  loadingView,
  showModal,
  showToast,
} from '../components.js';
import { SubtitleRenderer } from '../../player/subtitleRenderer.js';
import { createEngine, engineLabel } from '../../player/engines.js';
import { loadCatalog } from '../../state.js';

const SAVE_INTERVAL_MS = 5000;
const REPORT_INTERVAL_MS = 10000;

function findPlayable(catalog, id) {
  const ch = (catalog?.channels || []).find((c) => c.id === id);
  if (ch) return { ...ch };
  const movie = allMovies(catalog).find((i) => i.id === id);
  if (movie) return { ...movie };
  const show = allSeries(catalog).find((i) => i.id === id);
  if (show) return { ...show };
  const musicVideo = allMusicVideos(catalog).find((i) => i.id === id);
  if (musicVideo) return { ...musicVideo };
  const lists = [
    ...(catalog?.jellyfin?.nextUp || []),
    ...(catalog?.jellyfin?.resume || []),
    ...(catalog?.jellyfin?.latest || []),
    ...(catalog?.jellyfin?.movies || []),
    ...(catalog?.jellyfin?.series || []),
    ...(catalog?.jellyfin?.musicVideos || []),
  ];
  return lists.find((i) => i.id === id) ? { ...lists.find((i) => i.id === id) } : null;
}

function normalizeEpisodeForPlayback(item) {
  if (!item) return item;
  return { ...item, kind: item.kind === 'series' ? 'episode' : item.kind };
}

export async function playerScreen(params) {
  const root = h('div', { class: 'player-screen', tabindex: '-1' });
  const stage = h('div', { class: 'player-stage' });
  const subtitleHost = h('div', { style: { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '20' } });
  const loading = h('div', { class: 'player-loading' }, h('div', { class: 'spinner' }), h('span', { text: 'Preparing playback…' }));
  const errorEl = h('div', { class: 'player-error hidden' });
  const osd = h('div', { class: 'player-osd' });
  const statsEl = h('div', { class: 'player-stats hidden' });

  let engine = null;
  let renderer = null;
  let item = null;
  let jellyfinClient = null;
  let mediaSource = null;
  let currentUrl = '';
  let queue = [];
  let queueIndex = -1;
  let chapters = [];
  let segments = [];
  let controlsVisible = false;
  let hideTimer = null;
  let saveTimer = null;
  let reportTimer = null;
  let timeTimer = null;
  let lastReported = -1;
  let lastSaved = -1;
  let destroyed = false;
  let paused = false;
  let hasPlayed = false;
  let subtitleMeta = null;
  let subtitleTracks = [];
  let engineSubtitleTracks = [];
  let audioTracks = [];
  let retriedTranscode = false;
  let live = Boolean(params?.live);
  let catchupProgramme = null;
  // Remembered audio choice for this item/series and the Jellyfin stream index
  // currently muxed into the transcode (or selected in the engine).
  let audioPref = null;
  let selectedAudioIndex = null;
  // HLS playlists built with StartTimeTicks start their timeline at the offset
  // while Jellyfin resumes at absolute content time. Kept for both seeking and
  // final progress reporting even though current PlaybackInfo does not use it.
  let transcodeStartOffsetMs = 0;
  let exitSyncStarted = false;

  const titleEl = h('h1', { text: 'Loading…' });
  const subEl = h('p', { text: '' });
  const backButton = h(
    'button',
    {
      class: 'icon-btn',
      'data-focusable': 'true',
      'aria-label': 'Back',
      onclick: () => leave(),
    },
    icon('back'),
  );
  const playButton = h(
    'button',
    {
      class: 'player-btn primary',
      'data-focusable': 'true',
      onclick: () => togglePlay(),
    },
    icon('play'),
    h('span', { text: 'Play' }),
  );
  const seekBackButton = h(
    'button',
    {
      class: 'player-btn',
      'data-focusable': 'true',
      onclick: () => seekBy(-prefs.get('seekBackMs')),
    },
    icon('back'),
    h('span', { text: `${Math.round(prefs.get('seekBackMs') / 1000)}s` }),
  );
  const seekFwdButton = h(
    'button',
    {
      class: 'player-btn',
      'data-focusable': 'true',
      onclick: () => seekBy(prefs.get('seekForwardMs')),
    },
    icon('play'),
    h('span', { text: `${Math.round(prefs.get('seekForwardMs') / 1000)}s` }),
  );
  const subtitleButton = h(
    'button',
    {
      class: 'player-btn',
      'data-focusable': 'true',
      onclick: () => openSubtitleDialog(),
    },
    icon('cc'),
    h('span', { text: 'Subtitles' }),
  );
  const audioButton = h(
    'button',
    {
      class: 'player-btn',
      'data-focusable': 'true',
      onclick: () => openAudioDialog(),
    },
    icon('audio'),
    h('span', { text: 'Audio' }),
  );
  const nextButton = h(
    'button',
    {
      class: 'player-btn hidden',
      'data-focusable': 'true',
      onclick: () => playNext(),
    },
    icon('chevron'),
    h('span', { text: 'Next episode' }),
  );
  const statsButton = h(
    'button',
    {
      class: 'player-btn',
      'data-focusable': 'true',
      onclick: () => statsEl.classList.toggle('hidden'),
    },
    icon('info'),
    h('span', { text: 'Stats' }),
  );
  const skipButton = h(
    'button',
    {
      class: 'btn primary',
      style: { position: 'absolute', right: '54px', bottom: '130px', zIndex: '32' },
      'data-focusable': 'true',
    },
    'Skip intro',
  );
  skipButton.classList.add('hidden');

  const timeEl = h('span', { class: 'time', text: '0:00' });
  const endTimeEl = h('span', { class: 'time end', text: '0:00' });
  const railPlayed = h('div', { class: 'played', style: { width: '0%' } });
  const railBuffered = h('div', { class: 'buffered', style: { width: '0%' } });
  const knob = h('div', { class: 'knob', style: { left: '0%' } });
  const rail = h('div', { class: 'rail' }, railBuffered, railPlayed);
  const timeline = h(
    'div',
    {
      class: 'timeline-track',
      'data-focusable': 'true',
      tabindex: '0',
      'aria-label': 'Playback position',
      onclick: (event) => {
        if (!engine || engine.isLive) return;
        const rect = timeline.getBoundingClientRect();
        const pct = clamp((event.clientX - rect.left) / rect.width, 0, 1);
        seekPlaybackTo(pct * (engine.duration || 0));
      },
    },
    rail,
    knob,
  );

  const controls = h(
    'div',
    { class: 'player-controls', 'data-focus-row': 'true' },
    h(
      'div',
      { class: 'player-top' },
      backButton,
      h('div', { style: { flex: '1 1 auto' } }, titleEl, subEl),
      h('span', { class: 'badge hidden', text: 'LIVE' }),
    ),
    h(
      'div',
      { class: 'player-bottom' },
      h('div', { class: 'player-timeline' }, timeEl, timeline, endTimeEl),
      h(
        'div',
        { class: 'player-buttons', 'data-focus-row': 'true' },
        playButton,
        seekBackButton,
        seekFwdButton,
        subtitleButton,
        audioButton,
        nextButton,
        h('div', { class: 'spacer' }),
        statsButton,
      ),
    ),
  );

  let lastBottomControl = playButton;
  const playerButtonsEl = controls.querySelector('.player-buttons');

  function focusBottomControl() {
    const target =
      lastBottomControl?.isConnected &&
      !lastBottomControl.classList.contains('hidden') &&
      playerButtonsEl?.contains(lastBottomControl)
        ? lastBottomControl
        : playButton;
    focusManager.focus(target, { scroll: false });
  }

  const liveBadge = controls.querySelector('.badge');
  root.append(stage, subtitleHost, controls, osd, statsEl, skipButton, loading, errorEl);

  /* ------------------------------ lifecycle ------------------------------ */

  function showOSD(iconName, text) {
    osd.innerHTML = '';
    osd.appendChild(icon(iconName));
    osd.appendChild(h('span', { text }));
    osd.classList.add('show');
    setTimeout(() => osd.classList.remove('show'), 900);
  }

  function setControlsVisible(visible, { focus = false } = {}) {
    controlsVisible = visible;
    controls.classList.toggle('visible', visible);
    clearTimeout(hideTimer);
    if (visible) {
      hideTimer = setTimeout(() => {
        if (!isModalOpen()) setControlsVisible(false);
      }, 5500);
      if (focus) {
        if (!focusManager.current || !controls.contains(focusManager.current)) {
          focusManager.focus(playButton, { scroll: false });
        } else {
          focusManager.setCurrent(focusManager.current);
        }
      }
    }
  }

  function showError(err) {
    loading.classList.add('hidden');
    errorEl.classList.remove('hidden');
    errorEl.innerHTML = '';
    errorEl.append(
      icon('info'),
      h('h2', { text: 'Playback failed' }),
      h('p', { text: err?.message || String(err) }),
      h(
        'div',
        { style: { display: 'flex', gap: '12px', marginTop: '8px' } },
        h(
          'button',
          {
            class: 'btn primary',
            'data-focusable': 'true',
            onclick: () => {
              errorEl.classList.add('hidden');
              retriedTranscode = false;
              start();
            },
          },
          icon('refresh'),
          'Try again',
        ),
        h('button', { class: 'btn', 'data-focusable': 'true', onclick: () => leave() }, 'Close'),
      ),
    );
    requestAnimationFrame(() => focusManager.focus(errorEl.querySelector('[data-focusable]'), { scroll: false }));
    setControlsVisible(true);
  }

  function destroyEngine() {
    try {
      engine?.destroy();
    } catch {
      /* ignore */
    }
    engine = null;
  }

  function stopTimers() {
    clearInterval(saveTimer);
    clearInterval(reportTimer);
    clearInterval(timeTimer);
    saveTimer = reportTimer = timeTimer = null;
  }

  async function persist(completed = false) {
    if (!item || live) return;
    const pos = playbackPositionMs();
    try {
      await saveHistory(item, pos, engine?.duration || 0, completed);
    } catch (err) {
      console.warn('[player] history save failed', err);
    }
    if (
      prefs.get('reportProgress') &&
      jellyfinClient &&
      item.jellyfinId &&
      !completed &&
      Math.abs(pos - lastReported) > 8000
    ) {
      lastReported = pos;
      jellyfinClient.reportProgress(item.jellyfinId, pos, paused).catch(() => {});
    }
  }

  function readStartTimeOffset(url) {
    try {
      const parsed = new URL(String(url || ''), 'http://local');
      const ticks = Number(parsed.searchParams.get('StartTimeTicks'));
      return Number.isFinite(ticks) && ticks > 0 ? ticks / 10000 : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Absolute content position. AVPlay reports time relative to the current HLS
   * playlist; if that playlist was created with StartTimeTicks, the content
   * offset has to be added back before saving or reporting to Jellyfin.
   */
  function playbackPositionMs() {
    if (!engine) return 0;
    const raw = Number.isFinite(engine.reportableTime) ? engine.reportableTime : engine.currentTime || 0;
    return Math.max(0, raw + transcodeStartOffsetMs);
  }

  function seekPlaybackTo(ms) {
    if (!engine) return;
    const target = Math.max(0, Number(ms) || 0);
    engine.seek(Math.max(0, target - transcodeStartOffsetMs));
  }

  /**
   * Flushes the final playhead before the player is torn down.
   *
   * Both Progress and Stopped are sent with the same absolute PositionTicks.
   * Stopped is what Jellyfin uses for resume state; Progress makes the update
   * visible immediately on servers/builds where the stop handler is delayed.
   * Requests run in parallel and exit waits at most `timeoutMs`, so a slow or
   * offline server can never leave the TV stuck on a black player screen.
   */
  async function flushPlaybackOnExit({ completed = false, timeoutMs = 2000 } = {}) {
    if (!item || live || !engine) return;
    const pos = playbackPositionMs();
    const dur = engine?.duration || 0;
    try {
      await saveHistory(item, pos, dur, completed || (dur > 0 && pos / dur > 0.92));
    } catch (err) {
      console.warn('[player] history save failed', err);
    }
    if (!jellyfinClient || !item.jellyfinId || !prefs.get('reportProgress')) return;

    const requests = [
      jellyfinClient.reportProgress(item.jellyfinId, pos, true, { timeout: timeoutMs }).catch(() => {}),
      jellyfinClient.reportStop(item.jellyfinId, pos, { timeout: timeoutMs }).catch(() => {}),
    ];
    await Promise.race([
      Promise.allSettled(requests),
      new Promise((resolve) => setTimeout(resolve, timeoutMs + 250)),
    ]);
  }

  /** Detail route for whatever is playing; an episode belongs to its series' detail screen. */
  function detailTarget() {
    if (!item) return null;
    if (item.kind === 'episode' && item.seriesId) {
      const params = { id: `jf_${item.seriesId}` };
      if (item.seasonId) params.seasonId = item.seasonId;
      // Keep the played episode targeted so the season screen restores its
      // "Continue SxxEyy" action and focus instead of flipping to "Play season".
      if (item.id) params.targetEpisodeId = item.id;
      return params;
    }
    if (item.kind === 'movie' || item.kind === 'series' || item.kind === 'musicvideo') {
      return item.id ? { id: item.id } : null;
    }
    return null;
  }

  function returnToDetail() {
    const target = detailTarget();
    if (!target) {
      router.back('home');
      return;
    }
    // Playback entries (including autoplay "next episode" hops) must not linger in history.
    router.dropTrailing('player');
    const under = router.stack[router.stack.length - 1];
    if (under?.name === 'detail' && String(under.params?.id || '') === target.id) {
      // We came from this detail screen: show it again without stacking another entry.
      router.replaceCurrent('detail', target);
    } else {
      router.navigate('detail', target);
    }
  }

  async function leave() {
    if (destroyed) return;
    destroyed = true;
    stopTimers();
    // Freeze the playhead before the async flush so the reported position is the
    // exact frame the user was watching, not wherever playback drifted while the
    // network request completed.
    try {
      engine?.pause?.();
    } catch {
      /* engine may be closing */
    }
    if (item && !live && !exitSyncStarted) {
      exitSyncStarted = true;
      await flushPlaybackOnExit();
    }
    destroyEngine();
    renderer?.destroy();
    returnToDetail();
  }

  /* ------------------------------ media resolution ------------------------------ */

  async function resolveItem() {
    const catalog = await loadCatalog();
    let media = findPlayable(catalog, params?.id);
    if (!media && String(params?.id || '').startsWith('jf_')) {
      const sources = await getSources();
      for (const source of sources.filter((s) => s.type === 'jellyfin')) {
        try {
          const client = await jellyfinClientFor(source.id);
          const raw = await client.getItem(params.id.slice(3));
          media = normalizeJellyfinItem(raw, client, source);
          break;
        } catch {
          /* try next */
        }
      }
    }
    if (!media) throw new Error('This item is not available. It may have been removed from its source.');
    item = normalizeEpisodeForPlayback(media);

    if (item.id.startsWith('jf_')) {
      jellyfinClient = await jellyfinClientFor(item.sourceId);
      audioPref = getAudioPreference({ itemId: item.jellyfinId, seriesId: item.seriesId });
      // Reuse the exact index immediately for the same item; series/fallback
      // preferences are language-based and resolved after MediaStreams arrive.
      const initialAudioIndex =
        audioPref?.scope === 'item' && Number.isInteger(audioPref.index) ? audioPref.index : null;
      mediaSource = await jellyfinClient.getPlaybackInfo(item.jellyfinId, params?.mediaSourceId || '', {
        audioStreamIndex: initialAudioIndex,
      });
      try {
        jellyfinClient
          .getItem(item.jellyfinId)
          .then((full) => {
            chapters = (full.Chapters || []).map((c) => ({
              start: (c.StartPositionTicks || 0) / 10000,
              name: c.Name || '',
            }));
            drawChapters();
          })
          .catch(() => {});
        const segs = await jellyfinClient.getSegments(item.jellyfinId);
        segments = (segs || [])
          .map((s) => ({
            type: s.Type,
            start: (s.StartTicks || 0) / 10000,
            end: (s.EndTicks || 0) / 10000,
          }))
          .filter((s) => s.end > s.start);
      } catch {
        /* optional */
      }
    }

    if (params?.catchup) {
      const catalogNow = await loadCatalog();
      const channel = (catalogNow.channels || []).find((c) => c.id === params.id);
      if (channel) {
        catchupProgramme = (catalogNow.epg?.programmes || []).find((p) => p.id === params.catchup) || null;
        const source = findSourceConfig(catalogNow, channel.sourceId);
        const url = buildCatchupUrl(channel, catchupProgramme, source);
        if (url) item.url = url;
      }
    }

    if (item.kind === 'live') live = true;
    if (!item.url && !item.jellyfinId) throw new Error('This item has no playable stream URL.');

    titleEl.textContent = item.name || item.title || 'Playback';
    subEl.textContent = [item.seriesName, item.season ? `S${String(item.season).padStart(2, '0')}E${String(item.episode || 1).padStart(2, '0')}` : '', item.group, item.sourceName]
      .filter(Boolean)
      .join('  ·  ');
    liveBadge.classList.toggle('hidden', !live);
    liveBadge.textContent = catchupProgramme ? 'CATCH-UP' : 'LIVE';
    if (live) {
      nextButton.classList.add('hidden');
      timeline.style.opacity = '0.35';
      timeline.style.pointerEvents = 'none';
    }

    if (jellyfinClient && item.jellyfinId) {
      try {
        queue = await buildQueue();
      } catch {
        queue = [];
      }
    }
  }

  async function buildQueue() {
    if (!jellyfinClient || !item.seriesId) return [];
    if (item.kind === 'episode' && item.seasonId) {
      const episodes = await jellyfinClient.getEpisodes(item.seriesId, item.seasonId);
      const source = { id: item.sourceId, name: item.sourceName };
      const normalized = episodes.map((ep) => normalizeJellyfinItem(ep, jellyfinClient, source));
      const idx = normalized.findIndex((e) => e.id === item.id);
      if (idx >= 0 && normalized[idx + 1]) {
        nextButton.classList.remove('hidden');
        queueIndex = idx;
      }
      return normalized;
    }
    return [];
  }

  function nextItem() {
    if (!queue.length) return null;
    const idx = queue.findIndex((e) => e.id === item.id);
    return queue[idx + 1] || null;
  }

  async function playNext() {
    const next = nextItem();
    if (!next) {
      showToast('No next episode');
      return;
    }
    destroyed = true;
    stopTimers();
    try {
      engine?.pause?.();
    } catch {
      /* engine may be closing */
    }
    if (item && !live && !exitSyncStarted) {
      exitSyncStarted = true;
      // Mark the finished episode as complete before the next one starts.
      await flushPlaybackOnExit({ completed: true, timeoutMs: 1500 });
    }
    destroyEngine();
    router.navigate('player', { id: next.id });
  }

  /* ------------------------------ engine loading ------------------------------ */

  function canDirectPlayInBrowser(source) {
    const container = String(source?.Container || '').toLowerCase();
    const mimeByContainer = {
      mp4: 'video/mp4',
      m4v: 'video/mp4',
      webm: 'video/webm',
    };
    const mime = mimeByContainer[container];
    if (!mime) return false;

    const probe = document.createElement('video');
    if (typeof probe.canPlayType !== 'function' || !probe.canPlayType(mime)) return false;

    const streams = source?.MediaStreams || [];
    const videoStream = streams.find((s) => s.Type === 'Video');
    const audioStream = streams.find((s) => s.Type === 'Audio');

    if (videoStream?.Codec) {
      const vCodec = String(videoStream.Codec).toLowerCase();
      if (['hevc', 'h265', 'vc1', 'mpeg2video', 'mpeg1video'].includes(vCodec)) {
        if (vCodec === 'hevc' || vCodec === 'h265') {
          if (!probe.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"')) return false;
        } else {
          return false;
        }
      } else if (vCodec === 'av1' && !probe.canPlayType('video/mp4; codecs="av01.0.04M.08"')) {
        return false;
      }
    }

    if (audioStream?.Codec) {
      const aCodec = String(audioStream.Codec).toLowerCase();
      if (['ac3', 'eac3', 'dts', 'truehd', 'mlp', 'dca'].includes(aCodec)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Codecs/containers that a Samsung AVPlay decoder cannot reliably render. They often
   * still play their audio track, which looks like "sound but no picture", so start those
   * on a server-side H.264 transcode instead of direct play.
   */
  function avPlayNeedsTranscode(source) {
    const streams = source?.MediaStreams || [];
    const video = streams.find((s) => s.Type === 'Video');
    if (!video) return false;
    const codec = String(video.Codec || '').toLowerCase();
    const rangeType = String(video.VideoRangeType || video.VideoRange || '').toUpperCase();
    if (['vc1', 'mpeg2video', 'mpeg1video', 'msmpeg4v3', 'av1'].includes(codec)) return true;
    if (rangeType.includes('DOVI') || rangeType.includes('DOLBY')) return true;
    // 10-bit H.264 is not supported by Tizen's hardware decoder.
    if (codec === 'h264' && Number(video.BitDepth) > 8) return true;
    return false;
  }

  function shouldTranscode() {
    if (!item.jellyfinId || retriedTranscode) return false;
    const canDirectOnBrowser = canDirectPlayInBrowser(mediaSource);
    return Boolean(
      mediaSource?.SupportsDirectPlay === false ||
        (engine?.name === 'AVPlay' ? avPlayNeedsTranscode(mediaSource) : !canDirectOnBrowser),
    );
  }

  function chooseStreamUrl() {
    if (item.jellyfinId) {
      return jellyfinClient.streamUrl(item.jellyfinId, mediaSource, {
        transcode: shouldTranscode(),
        audioStreamIndex: selectedAudioIndex,
      });
    }
    return item.url || item.sources?.[0]?.url || '';
  }

  function currentAudioStreams() {
    return (mediaSource?.MediaStreams || [])
      .filter((stream) => stream.Type === 'Audio')
      .slice()
      .sort((a, b) => (a.Index ?? 0) - (b.Index ?? 0));
  }

  /**
   * Maps the remembered preference onto the streams of the media source that is
   * about to play. Language wins over a raw index because the same index means
   * different languages in different episodes/files.
   */
  function findPreferredAudioStream() {
    if (!audioPref) return null;
    const streams = currentAudioStreams();
    if (!streams.length) return null;

    const wanted = normalizeAudioLanguage(audioPref.language);
    if (wanted) {
      const matches = streams.filter((s) => normalizeAudioLanguage(s.Language) === wanted);
      if (matches.length) {
        // Only an item-scoped index is guaranteed to identify the same track.
        // Series/fallback preferences are language-only, because stream indexes
        // can shift between episodes (and may point at a commentary track).
        if (audioPref.scope === 'item' && Number.isInteger(audioPref.index)) {
          const exact = matches.find((s) => s.Index === audioPref.index);
          if (exact) return exact;
        }
        return matches[0];
      }
    }

    // Some containers omit Language and only carry a descriptive title.
    if (audioPref.scope !== 'fallback' && audioPref.title) {
      const title = String(audioPref.title).toLowerCase();
      const byTitle = streams.find((s) =>
        String(s.DisplayTitle || s.Title || '')
          .toLowerCase()
          .includes(title),
      );
      if (byTitle) return byTitle;
    }

    // A stored item index is exact and safe to reuse for the same item.
    if (audioPref.scope === 'item' && Number.isInteger(audioPref.index)) {
      return streams.find((s) => s.Index === audioPref.index) || null;
    }
    return null;
  }

  /**
   * Applies the remembered track before the stream URL is chosen. A transcode
   * must be created with AudioStreamIndex up front; adding the query parameter
   * to an already-created job does not change the muxed track.
   */
  async function applyPreferredAudio() {
    if (!item?.jellyfinId || !jellyfinClient) return;
    if (!audioPref) {
      audioPref = getAudioPreference({ itemId: item.jellyfinId, seriesId: item.seriesId });
    }
    const stream = findPreferredAudioStream();
    if (!stream || !Number.isInteger(stream.Index)) return;
    selectedAudioIndex = stream.Index;
    if (!shouldTranscode()) return;

    const existing = readAudioStreamIndex(mediaSource?._transcodingUrl || mediaSource?.TranscodingUrl || '');
    if (existing === selectedAudioIndex) return;
    try {
      const fresh = await jellyfinClient.getPlaybackInfo(item.jellyfinId, mediaSource?.Id || '', {
        forceTranscode: true,
        audioStreamIndex: selectedAudioIndex,
      });
      if (fresh) mediaSource = fresh;
    } catch (err) {
      console.warn('[player] could not apply saved audio track', err);
    }
  }

  function readAudioStreamIndex(url) {
    try {
      const parsed = new URL(String(url || ''), 'http://local');
      const value = Number(parsed.searchParams.get('AudioStreamIndex'));
      return Number.isInteger(value) ? value : null;
    } catch {
      return null;
    }
  }

  /**
   * Direct-play streams expose multiple native audio tracks, so the remembered
   * choice can be applied in place after the file has loaded.
   */
  async function applyPreferredAudioToEngine() {
    if (!item?.jellyfinId || !audioPref || !engine) return;
    const engineTracks = engine.audioTracks || [];
    if (engineTracks.length < 2) return;

    const streams = currentAudioStreams();
    const stream = streams.find((s) => s.Index === selectedAudioIndex);
    const wanted = normalizeAudioLanguage(audioPref.language);
    const byLanguage = wanted
      ? engineTracks.find((track) => normalizeAudioLanguage(track.language) === wanted)
      : null;
    const byPosition = stream ? engineTracks[streams.indexOf(stream)] : null;
    const target = byLanguage || byPosition;
    if (!target) return;
    let ok = await engine.selectTrack('AUDIO', target.index);
    if (!ok) {
      // AVPlay occasionally rejects track selection for a moment right after
      // play() starts; one short retry avoids falling back to the first track.
      await new Promise((resolve) => setTimeout(resolve, 700));
      ok = await engine.selectTrack('AUDIO', target.index);
    }
    if (ok) console.info('[player] restored audio track', { language: target.language, index: target.index });
  }

  function rememberAudioSelection(track) {
    if (!item?.jellyfinId) return;
    const index = Number.isInteger(track.jellyfinIndex) ? track.jellyfinIndex : track.index;
    const entry = {
      index: Number.isInteger(index) ? index : null,
      language: track.language || '',
      title: track.title || '',
    };
    audioPref = { ...entry, scope: 'item' };
    selectedAudioIndex = entry.index;
    saveAudioPreference({
      itemId: item.jellyfinId,
      seriesId: item.seriesId,
      ...entry,
    });
  }

  /**
   * Starts a fresh Jellyfin transcode session and returns its HLS URL. Asking
   * PlaybackInfo again (with direct play disabled) is important: the URL then
   * carries the live PlaySessionId, DeviceId and ApiKey that AVPlay needs.
   */
  async function requestTranscodeUrl() {
    if (!item?.jellyfinId || !jellyfinClient) return '';
    try {
      const fresh = await jellyfinClient.getPlaybackInfo(item.jellyfinId, mediaSource?.Id || '', {
        forceTranscode: true,
        audioStreamIndex: selectedAudioIndex,
      });
      if (fresh) mediaSource = fresh;
    } catch (err) {
      console.warn('[player] transcode PlaybackInfo request failed', err);
    }
    return jellyfinClient.streamUrl(item.jellyfinId, mediaSource, {
      transcode: true,
      audioStreamIndex: selectedAudioIndex,
    });
  }

  async function start() {
    errorEl.classList.add('hidden');
    loading.classList.remove('hidden');
    loading.innerHTML = '';
    loading.append(h('div', { class: 'spinner' }), h('span', { text: 'Preparing playback…' }));

    try {
      if (!item) await resolveItem();
    } catch (err) {
      showError(err);
      return;
    }

    destroyEngine();
    clear(stage);

    const mode = prefs.get('playerEngine');
    engine = await createEngine(stage, { mode });

    renderer = new SubtitleRenderer(subtitleHost);
    renderer.applyStyle();

    // Make sure a remembered audio choice is part of the PlaybackInfo request
    // before the transcode URL is built.
    await applyPreferredAudio();

    currentUrl = chooseStreamUrl();
    if (!currentUrl) throw new Error('No stream URL available');
    transcodeStartOffsetMs = readStartTimeOffset(currentUrl);

    wireEngineEvents();

    const loadStart = {
      url: currentUrl,
      poster: item.backdrop || item.logo || '',
      format: /\.m3u8(\?|$)/i.test(currentUrl) ? 'HLS' : '',
    };

    try {
      await engine.load(loadStart);
    } catch (err) {
      // Retry once with a server transcode if direct play failed.
      if (item.jellyfinId && !retriedTranscode) {
        retriedTranscode = true;
        try {
          showToast('Direct play failed, switching to transcode…', { type: 'error' });
          // Keep the position if AVPlay had already advanced before failing;
          // otherwise the transcode fallback restarts from the beginning.
          const resumeAt = playbackPositionMs();
          currentUrl = await requestTranscodeUrl();
          transcodeStartOffsetMs = readStartTimeOffset(currentUrl);
          await engine.load({ ...loadStart, url: currentUrl, format: 'HLS' });
          if (resumeAt > 1000) seekPlaybackTo(resumeAt);
          loading.classList.add('hidden');
        } catch (retryErr) {
          showError(retryErr);
          return;
        }
      } else {
        showError(err);
        return;
      }
    }

    // Direct-play files expose multiple native audio tracks; re-apply a
    // remembered language choice now that the engine has enumerated them.
    await applyPreferredAudioToEngine();

    loading.classList.add('hidden');
    setControlsVisible(false);
    focusManager.pushScope(root, { focus: false });

    // Resume position comes from Jellyfin's resume state (or an explicit
    // timestamp passed from the Continue watching row). Local history is
    // never used as a fallback.
    const jellyfinResumeMs = item.playbackPositionTicks ? item.playbackPositionTicks / 10_000 : 0;
    const resumeMs = Number(params?.t || 0) * 1000 || jellyfinResumeMs || 0;
    if (resumeMs > 15_000 && !live && !catchupProgramme) {
      seekPlaybackTo(resumeMs);
      showOSD('clock', `Resumed at ${formatTime(resumeMs)}`);
    }

    // subtitles: auto-load previously saved external subtitle, else configure server tracks.
    await setupSubtitles();

    if (jellyfinClient && item.jellyfinId) {
      jellyfinClient.reportStart(item.jellyfinId, resumeMs).catch(() => {});
      lastReported = resumeMs;
    }

    startTimers();
    updatePlayButton();

    if (resumeMs > 30_000 && !live) {
      showToast('Resuming where you left off');
    }
  }

  function startTimers() {
    stopTimers();
    saveTimer = setInterval(async () => {
      // Do not persist the optimistic seek target before AVPlay has actually
      // settled there; a failed/unfinished seek would otherwise become resume
      // state and pull the next session to the wrong position.
      if (!item || live || engine?.seeking) return;
      const pos = playbackPositionMs();
      if (Math.abs(pos - lastSaved) > 4000) {
        lastSaved = pos;
        await persist();
      }
    }, SAVE_INTERVAL_MS);

    reportTimer = setInterval(() => {
      if (!jellyfinClient || !item?.jellyfinId || !prefs.get('reportProgress') || live || engine?.seeking) return;
      const pos = playbackPositionMs();
      if (Math.abs(pos - lastReported) > 9000) {
        lastReported = pos;
        jellyfinClient.reportProgress(item.jellyfinId, pos, paused).catch(() => {});
      }
    }, REPORT_INTERVAL_MS);

    timeTimer = setInterval(() => updateProgressUI(), 250);
  }

  function wireEngineEvents() {
    engine.on('time', () => {
      // AVPlay on some Tizen firmwares fires a late onbufferingprogress event after
      // playback has started, which used to re-show the "Preparing playback…" overlay
      // with no subsequent state change to hide it again. Advancing time is the
      // authoritative signal that the video is visible, so always hide it here.
      if (engine.currentTime > 0) {
        loading.classList.add('hidden');
        if (!hasPlayed) {
          hasPlayed = true;
          paused = false;
          updatePlayButton();
        }
      }
      updateProgressUI();
      renderer?.update(engine.currentTime);
      updateSkipButton();
      lastSaved = lastSaved || 0;
    });
    engine.on('duration', () => updateProgressUI());
    engine.on('state', (state) => {
      if (state === 'playing') {
        paused = false;
        hasPlayed = true;
        loading.classList.add('hidden');
      } else if (state === 'paused') {
        paused = true;
        if (hasPlayed) setControlsVisible(true);
      } else if (state === 'buffering') {
        // Once the playhead has advanced, keep the preparing overlay off-screen.
        if (engine.currentTime > 0) loading.classList.add('hidden');
        else loading.classList.remove('hidden');
      } else if (state === 'ended') {
        onEnded();
      }
      updatePlayButton();
    });
    engine.on('error', async (err) => {
      if (item?.jellyfinId && !retriedTranscode) {
        retriedTranscode = true;
        try {
          showToast('Playback error — switching to transcode', { type: 'error' });
          // Preserve the playhead across the stream restart. Without this the
          // fallback silently returns to 0:00 in the middle of a movie.
          const resumeAt = playbackPositionMs();
          currentUrl = await requestTranscodeUrl();
          transcodeStartOffsetMs = readStartTimeOffset(currentUrl);
          await engine.load({ url: currentUrl, format: 'HLS' });
          if (resumeAt > 1000) seekPlaybackTo(resumeAt);
          loading.classList.add('hidden');
          return;
        } catch (retryErr) {
          showError(retryErr);
          return;
        }
      }
      showError(err);
    });
    engine.on('tracks', (tracks) => {
      audioTracks = (tracks || []).filter((t) => t.type === 'AUDIO');
      engineSubtitleTracks = (tracks || []).filter((t) => t.type === 'TEXT');
    });
    engine.on('autoplay-blocked', () => {
      setControlsVisible(true, { focus: true });
      showToast('Press play to start playback');
    });
    engine.on('buffering', (pct) => {
      // Never cover a video that is already advancing: AVPlay buffering percentages
      // are unreliable and may arrive out of order on Tizen.
      if (engine.currentTime > 0) {
        loading.classList.add('hidden');
        return;
      }
      if (!(Number.isFinite(pct) && pct >= 100)) loading.classList.remove('hidden');
    });
  }

  function updatePlayButton() {
    const playing = !paused && engine?.state === 'playing';
    playButton.replaceChildren(icon(playing ? 'pause' : 'play'), h('span', { text: playing ? 'Pause' : 'Play' }));
  }

  function updateProgressUI() {
    if (!engine) return;
    const time = engine.currentTime || 0;
    const duration = engine.duration || 0;
    timeEl.textContent = formatTime(live ? time : time);
    endTimeEl.textContent = live ? 'LIVE' : formatTime(duration);
    if (!live && duration > 0) {
      const pct = clamp(time / duration, 0, 1);
      railPlayed.style.width = `${pct * 100}%`;
      knob.style.left = `${pct * 100}%`;
    }
    if (engine.buffered && duration > 0) {
      railBuffered.style.width = `${clamp(engine.buffered / duration, 0, 1) * 100}%`;
    }
    drawChapters();
  }

  let chapterDrawn = false;
  function drawChapters() {
    if (chapterDrawn || !chapters.length || !engine?.duration) return;
    chapterDrawn = true;
    for (const ch of chapters) {
      const marker = h('div', {
        style: {
          position: 'absolute',
          top: '0',
          bottom: '0',
          left: `${(ch.start / engine.duration) * 100}%`,
          width: '2px',
          background: 'rgba(255,255,255,.55)',
          zIndex: '2',
        },
        title: ch.name,
      });
      rail.appendChild(marker);
    }
  }

  function updateSkipButton() {
    if (!segments.length || !engine) {
      skipButton.classList.add('hidden');
      return;
    }
    const t = playbackPositionMs();
    const segment = segments.find((s) => t >= s.start && t < s.end);
    if (segment && ['Intro', 'Outro', 'Preview', 'Commercial'].includes(segment.type)) {
      skipButton.classList.remove('hidden');
      skipButton.textContent =
        segment.type === 'Intro' ? 'Skip intro' : segment.type === 'Outro' ? 'Skip credits' : `Skip ${segment.type.toLowerCase()}`;
      skipButton.onclick = () => seekPlaybackTo(segment.end + 500);
    } else {
      skipButton.classList.add('hidden');
    }
  }

  async function onEnded() {
    if (prefs.get('autoPlayNext') && nextItem()) {
      showToast('Playing next episode…');
      await playNext();
      return;
    }
    await leave();
  }

  /* ------------------------------ subtitles ------------------------------ */

  async function activateLiveSubtitle({ cues, language = '', title = 'Subtitles', provider = 'external' }) {
    let trackIndex = -1;
    if (typeof engine?.addSubtitleTrack === 'function') {
      // Attach directly to <video> without calling video.load() so playback never restarts.
      renderer.clear();
      const vttText = cuesToVtt(cues, renderer.offsetMs || 0);
      trackIndex = engine.addSubtitleTrack({ vttText, language, title, activate: true });
    } else {
      try {
        await engine?.selectTrack('TEXT', -1);
      } catch {
        /* optional */
      }
      renderer.setCues(cues, { language, title });
    }
    subtitleMeta = {
      language,
      title,
      cues,
      provider,
      trackIndex,
      savedAt: Date.now(),
    };
    return subtitleMeta;
  }

  function updateSubtitleTracksFromStreams(streams = [], fallbackMeta = null) {
    const subStreams = (streams || []).filter((s) => s.Type === 'Subtitle');
    if (!subStreams.length) return;
    subtitleTracks = subStreams.map((s) => {
      const rawLang = s.Language && s.Language !== 'und' ? s.Language : '';
      const lang =
        rawLang ||
        (s.IsExternal && fallbackMeta?.language ? fallbackMeta.language : '');
      const rawTitle = s.DisplayTitle || '';
      const isUndefTitle = /niet gedefinieerd|undefined|unknown/i.test(rawTitle);
      const title =
        (!isUndefTitle && rawTitle) ||
        (s.IsExternal && fallbackMeta?.title) ||
        (lang ? `${lang.toUpperCase()} Subtitle` : `Track ${s.Index}`);
      return {
        index: s.Index,
        language: lang,
        title,
        codec: s.Codec || '',
        external: Boolean(s.IsExternal),
        provider: 'jellyfin',
        url:
          s.IsExternal && jellyfinClient
            ? jellyfinClient.subtitleUrl(item.jellyfinId, mediaSource?.Id || item.jellyfinId, s.Index, 'vtt')
            : '',
      };
    });
  }

  async function refreshJellyfinSubtitles(onUpdated, { triggerRefresh = false, fallbackMeta = null } = {}) {
    if (!jellyfinClient || !item?.jellyfinId) return;
    try {
      if (triggerRefresh) {
        await jellyfinClient.refreshItem(item.jellyfinId);
      }
      const fresh = await jellyfinClient.getItem(item.jellyfinId);
      const freshSource =
        (fresh?.MediaSources || []).find((s) => s.Id === mediaSource?.Id) || fresh?.MediaSources?.[0];
      const hasSubs = freshSource?.MediaStreams?.some((s) => s.Type === 'Subtitle');
      if (hasSubs) {
        mediaSource = freshSource;
        updateSubtitleTracksFromStreams(freshSource.MediaStreams, fallbackMeta || subtitleMeta);
        onUpdated?.();
      } else {
        const playbackSource = await jellyfinClient.getPlaybackInfo(item.jellyfinId, mediaSource?.Id || '');
        if (playbackSource?.MediaStreams?.some((s) => s.Type === 'Subtitle')) {
          mediaSource = playbackSource;
          updateSubtitleTracksFromStreams(playbackSource.MediaStreams, fallbackMeta || subtitleMeta);
          onUpdated?.();
        }
      }
    } catch (err) {
      console.warn('[player] background subtitle metadata refresh failed', err);
    }
  }

  async function setupSubtitles() {
    let restoredSaved = false;
    let savedSub = null;
    // Restore previously downloaded subtitle, if any.
    try {
      savedSub = await loadSavedSubtitle(item.id);
      if (savedSub?.cues?.length) {
        await activateLiveSubtitle({
          cues: savedSub.cues,
          language: savedSub.language,
          title: savedSub.title,
          provider: savedSub.provider || 'saved',
        });
        restoredSaved = true;
        showToast(`Subtitle loaded: ${savedSub.language || savedSub.title || 'external'}`);
      }
    } catch {
      /* ignore */
    }

    // Always discover Jellyfin server subtitle tracks so JELLYFIN SERVER TRACKS stays populated across refreshes.
    if (mediaSource?.MediaStreams?.some((s) => s.Type === 'Subtitle')) {
      updateSubtitleTracksFromStreams(mediaSource.MediaStreams, savedSub);
    } else if (jellyfinClient && item?.jellyfinId) {
      await refreshJellyfinSubtitles(null, { fallbackMeta: savedSub });
    }

    if (!restoredSaved && subtitleTracks.length) {
      // Auto-select the preferred language track when available.
      const preferred = prefs.get('subtitleLanguage');
      const match = preferred && subtitleTracks.find((t) => String(t.language).startsWith(preferred));
      if (match) loadJellyfinSubtitle(match, { silent: true });
    }
  }

  async function loadJellyfinSubtitle(track, { silent = false } = {}) {
    if (!jellyfinClient || !item.jellyfinId) return false;
    try {
      const url = jellyfinClient.subtitleUrl(item.jellyfinId, mediaSource?.Id || item.jellyfinId, track.index, 'vtt');
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const cues = parseSubtitle(text);
      if (!cues.length) throw new Error('Subtitle is empty');
      // Avoid showing a native player track at the same time as the DOM overlay.
      try {
        await engine?.selectTrack('TEXT', -1);
      } catch {
        /* optional */
      }
      renderer.setCues(cues, { language: track.language, title: track.title });
      subtitleMeta = { language: track.language, title: track.title, cues, provider: 'jellyfin' };
      if (!silent) showToast(`Subtitle: ${track.title || track.language}`);
      return true;
    } catch (err) {
      if (!silent) showToast(`Could not load subtitle: ${err.message}`, { type: 'error' });
      return false;
    }
  }

  function openSubtitleDialog() {
    setControlsVisible(true);
    const body = h('div');

    const currentLine = h('p', {
      class: 'modal-text',
      text: subtitleMeta
        ? `Active: ${subtitleMeta.title || subtitleMeta.language || 'External subtitle'}${subtitleMeta.provider ? ` · ${subtitleMeta.provider}` : ''}`
        : 'No external subtitle loaded. Embedded tracks can be selected below.',
    });

    // Offset controls
    const offsetValue = h('div', { class: 'offset-value', text: `${(renderer.offsetMs / 1000).toFixed(1)}s` });
    const applyOffset = (delta) => {
      renderer.nudgeOffset(delta);
      offsetValue.textContent = `${(renderer.offsetMs / 1000).toFixed(1)}s`;
    };

    // Player-native tracks and Jellyfin server tracks
    const trackList = h('div', { class: 'sub-list' });
    const sectionLabel = (text) =>
      h('h3', { style: { fontSize: '13px', color: 'var(--text-faint)', margin: '8px 0 2px' }, text });
    const turnOff = () =>
      h(
        'button',
        {
          class: `sub-row ${!subtitleMeta ? 'active' : ''}`,
          'data-focusable': 'true',
          onclick: async () => {
            renderer.clear();
            subtitleMeta = null;
            await engine.selectTrack('TEXT', -1);
            showToast('Subtitles off');
            close();
          },
        },
        h('div', { class: 'sub-row-main' }, h('h4', { text: 'Off' }), h('p', { text: 'Disable subtitles' })),
        !subtitleMeta ? h('span', { class: 'pill accent', text: 'Active' }) : null,
      );

    function renderTrackList() {
      clear(trackList);
      currentLine.textContent = subtitleMeta
        ? `Active: ${subtitleMeta.title || subtitleMeta.language || 'External subtitle'}${subtitleMeta.provider ? ` · ${subtitleMeta.provider}` : ''}`
        : 'No external subtitle loaded. Embedded tracks can be selected below.';

      const rawEngineTracks = engineSubtitleTracks.length
        ? engineSubtitleTracks
        : engine?.tracks?.filter((t) => t.type === 'TEXT') || [];
      const seenEngine = new Set();
      const engineTracks = rawEngineTracks.filter((t) => {
        const key = `${String(t.language || '').toLowerCase()}::${String(t.title || '').toLowerCase()}`;
        if (seenEngine.has(key)) return false;
        seenEngine.add(key);
        return true;
      });
      if (engineTracks.length || subtitleTracks.length) {
        trackList.appendChild(turnOff());
      }

      if (engineTracks.length) {
        trackList.appendChild(sectionLabel('PLAYER TRACKS'));
        for (const track of engineTracks) {
          const isActive =
            subtitleMeta?.trackIndex !== undefined && subtitleMeta.trackIndex === track.index;
          trackList.appendChild(
            h(
              'button',
              {
                class: `sub-row ${isActive ? 'active' : ''}`,
                'data-focusable': 'true',
                onclick: async () => {
                  renderer.clear();
                  subtitleMeta = { language: track.language, title: track.title, provider: 'player', trackIndex: track.index };
                  await engine.selectTrack('TEXT', track.index);
                  showToast(`Subtitle: ${track.title || track.language || track.index}`);
                  close();
                },
              },
              h('span', { class: 'sub-lang', text: track.language || '—' }),
              h(
                'div',
                { class: 'sub-row-main' },
                h('h4', { text: track.title || `Track ${track.index}` }),
                h('p', { text: [track.codec, 'native player track'].filter(Boolean).join(' · ') }),
              ),
              isActive ? h('span', { class: 'pill accent', text: 'Selected ✓' }) : null,
            ),
          );
        }
      }

      if (subtitleTracks.length) {
        trackList.appendChild(sectionLabel('JELLYFIN SERVER TRACKS'));
        const seenServer = new Set();
        for (const track of subtitleTracks) {
          if (seenServer.has(track.index)) continue;
          seenServer.add(track.index);
          const isActive =
            subtitleMeta?.provider === 'jellyfin' && subtitleMeta?.serverIndex === track.index;
          trackList.appendChild(
            h(
              'button',
              {
                class: `sub-row ${isActive ? 'active' : ''}`,
                'data-focusable': 'true',
                onclick: async () => {
                  const ok = await loadJellyfinSubtitle(track);
                  if (ok) {
                    subtitleMeta.serverIndex = track.index;
                    close();
                  }
                },
              },
              h('span', { class: 'sub-lang', text: track.language || '—' }),
              h(
                'div',
                { class: 'sub-row-main' },
                h('h4', { text: track.title || 'Subtitle' }),
                h('p', { text: [track.codec, track.external ? 'external' : 'embedded', `#${track.index}`].filter(Boolean).join(' · ') }),
              ),
              isActive ? h('span', { class: 'pill accent', text: 'Selected ✓' }) : null,
            ),
          );
        }
      }

      if (!engineTracks.length && !subtitleTracks.length) {
        trackList.appendChild(h('p', { class: 'muted', style: { fontSize: '13px' }, text: 'No server subtitle tracks available.' }));
      }
    }

    renderTrackList();

    // Remote search
    const searchResults = h('div', { class: 'sub-list' });
    const providerSelect = h(
      'select',
      { class: 'text-input select-input', style: { height: '42px', width: '220px' }, 'data-focusable': 'true' },
      h('option', { value: 'jellyfin' }, 'Jellyfin'),
      h('option', { value: 'opensubtitles' }, 'OpenSubtitles.com'),
    );
    providerSelect.value = prefs.get('subtitleProvider') || 'jellyfin';
    const languageSelect = h(
      'select',
      {
        class: 'text-input select-input',
        style: { height: '42px', width: '190px' },
        'data-focusable': 'true',
        'aria-label': 'Subtitle language',
        onchange: () => {
          prefs.set('subtitleLanguage', languageSelect.value);
        },
      },
      ...SUBTITLE_LANGUAGES.map((lang) => h('option', { value: lang.code }, lang.label)),
    );
    const savedLang = normalizeSubtitleLanguage(prefs.get('subtitleLanguage')) || 'nl';
    languageSelect.value = SUBTITLE_LANGUAGES.some((l) => l.code === savedLang) ? savedLang : 'nl';
    const languagePicker = h('div', { class: 'sub-lang-picker' }, icon('globe'), languageSelect);

    const defaultSearchTitle =
      item.kind === 'episode' && item.seriesName
        ? `${item.seriesName} S${String(item.season || 1).padStart(2, '0')}E${String(item.episode || 1).padStart(2, '0')}`
        : item.name || item.title || '';
    const titleInput = h('input', {
      class: 'text-input',
      placeholder: 'Search title…',
      value: defaultSearchTitle,
      style: { flex: '1 1 220px', minWidth: '180px' },
      'data-focusable': 'true',
      'aria-label': 'Subtitle search title',
    });
    const searchButton = h(
      'button',
      { class: 'btn primary small', 'data-focusable': 'true' },
      icon('search'),
      'Search',
    );

    searchButton.onclick = async () => {
      clear(searchResults);
      searchResults.appendChild(h('div', { class: 'setup-loading' }, h('div', { class: 'spinner small' }), 'Searching…'));
      const service = new SubtitleService({ jellyfinClient, media: item });
      try {
        const results = await service.search({
          provider: providerSelect.value,
          language: languageSelect.value || 'nl',
          jellyfinItemId: item.jellyfinId,
          season: item.season,
          episode: item.episode,
          title: titleInput.value.trim() || item.seriesName || item.name,
          year: item.year,
        });
        clear(searchResults);
        if (!results.length) {
          const langLabel = SUBTITLE_LANGUAGES.find((l) => l.code === languageSelect.value)?.label || languageSelect.value;
          searchResults.appendChild(
            h('p', {
              class: 'muted',
              style: { fontSize: '13px' },
              text: `No ${langLabel} subtitles found. Try adjusting the title or provider.`,
            }),
          );
          return;
        }
        for (const result of results.slice(0, 40)) {
          const row = h(
            'button',
            { class: 'sub-row', 'data-focusable': 'true' },
            h('span', { class: 'sub-lang', text: result.language || '?' }),
            h(
              'div',
              { class: 'sub-row-main' },
              h('h4', { text: result.title || result.release || 'Subtitle' }),
              h('p', {
                text: [
                  result.provider,
                  result.format,
                  result.downloads ? `${result.downloads} downloads` : '',
                  result.release ? result.release.slice(0, 64) : '',
                ]
                  .filter(Boolean)
                  .join(' · '),
              }),
            ),
            h('span', { class: 'pill', text: 'Download' }),
          );
          row.onclick = async () => {
            row.dataset.disabled = 'true';
            row.querySelector('.pill').textContent = '…';
            try {
              const file = await service.download(result);
              const cues = parseSubtitle(file.text);
              if (!cues.length) throw new Error('The subtitle file contains no cues');
              const meta = await activateLiveSubtitle({
                cues,
                language: file.language,
                title: file.title,
                provider: result.provider,
              });
              await saveSubtitle(item.id, meta);
              renderTrackList();
              refreshJellyfinSubtitles(
                () => {
                  if (trackList.isConnected) renderTrackList();
                },
                { triggerRefresh: true, fallbackMeta: meta },
              );
              showToast('Subtitle activated');
              close();
            } catch (err) {
              row.dataset.disabled = 'false';
              row.querySelector('.pill').textContent = 'Download';
              showToast(`Download failed: ${err.message}`, { type: 'error' });
            }
          };
          searchResults.appendChild(row);
        }
      } catch (err) {
        clear(searchResults);
        searchResults.appendChild(h('div', { class: 'form-error', text: err.message || String(err) }));
      }
    };

    const fileInput = h('input', {
      type: 'file',
      accept: '.srt,.vtt,text/plain',
      style: { display: 'none' },
      onchange: async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const cues = parseSubtitle(text);
          if (!cues.length) throw new Error('No subtitle cues found in this file');
          const meta = await activateLiveSubtitle({
            cues,
            language: prefs.get('subtitleLanguage'),
            title: file.name,
            provider: 'local',
          });
          await saveSubtitle(item.id, meta);
          renderTrackList();
          showToast('Subtitle loaded');
          close();
        } catch (err) {
          showToast(`Could not read subtitle: ${err.message}`, { type: 'error' });
        }
      },
    });

    body.append(
      currentLine,
      h(
        'div',
        { class: 'offset-control' },
        h('button', { class: 'btn small', 'data-focusable': 'true', onclick: () => applyOffset(-500) }, '−0.5s'),
        h('button', { class: 'btn small', 'data-focusable': 'true', onclick: () => applyOffset(-100) }, '−0.1s'),
        offsetValue,
        h('button', { class: 'btn small', 'data-focusable': 'true', onclick: () => applyOffset(100) }, '+0.1s'),
        h('button', { class: 'btn small', 'data-focusable': 'true', onclick: () => applyOffset(500) }, '+0.5s'),
      ),
      h('p', { class: 'offset-hint', text: 'Positive values show subtitles earlier. Offset is saved automatically.' }),
      trackList,
      h('div', { class: 'sub-toolbar', style: { marginTop: '18px' } }, h('h3', { style: { fontSize: '13px', color: 'var(--text-faint)' }, text: 'SEARCH ONLINE' })),
      h(
        'div',
        { class: 'sub-toolbar' },
        titleInput,
        providerSelect,
        languagePicker,
        searchButton,
        h(
          'button',
          {
            class: 'btn ghost small',
            'data-focusable': 'true',
            onclick: () => fileInput.click(),
          },
          icon('download'),
          'Local file',
        ),
        fileInput,
      ),
      searchResults,
    );

    const modal = showModal({
      title: 'Subtitles',
      subtitle: 'Search, load a local file, or fine-tune the sync offset',
      width: '840px',
      body,
      actions: [
        {
          label: 'Disable subtitles',
          onClick: (close) => {
            renderer.clear();
            subtitleMeta = null;
            showToast('Subtitles off');
            close();
          },
        },
        { label: 'Done', primary: true, onClick: (close) => close() },
      ],
      onClose: () => setControlsVisible(true),
    });

    function close() {
      modal.close();
    }
    return modal;
  }

  /**
   * All audio streams Jellyfin knows about for the current media source.
   *
   * An HLS transcode only muxes the single audio track the server selected, so
   * AVPlay reports one AUDIO track even when the file has five. The Jellyfin
   * MediaStreams list is the complete, authoritative set and must be used for the
   * audio selector. `index` is the position (for engine track mapping) while
   * `jellyfinIndex` is the real MediaStreams Index sent back to the server.
   */
  function sourceAudioTracks() {
    const streams = (mediaSource?.MediaStreams || []).filter((stream) => stream.Type === 'Audio');
    return streams
      .slice()
      .sort((a, b) => (a.Index ?? 0) - (b.Index ?? 0))
      .map((stream, position) => {
        const codec = [String(stream.Codec || '').toUpperCase(), stream.Channels ? `${stream.Channels} ch` : '']
          .filter(Boolean)
          .join(' · ');
        return {
          type: 'AUDIO',
          index: position,
          jellyfinIndex: Number.isInteger(stream.Index) ? stream.Index : position,
          language: stream.Language || '',
          title: stream.DisplayTitle || stream.Title || `Audio ${position + 1}`,
          codec,
          isDefault: Boolean(stream.IsDefault),
        };
      });
  }

  /**
   * Switches audio. Direct play can change embedded tracks in-place when AVPlay
   * exposes them. HLS transcodes must be restarted because the selected audio is
   * muxed into the stream by the server, so request a fresh PlaybackInfo with
   * AudioStreamIndex and reload its TranscodingUrl.
   */
  async function selectAudioTrack(track) {
    if (!track || !engine) return false;

    if (track.jellyfinIndex == null) {
      // Non-Jellyfin source: the engine track index is all we have.
      const ok = await engine.selectTrack('AUDIO', track.index);
      if (ok) {
        rememberAudioSelection(track);
        showToast(`Audio: ${track.title || track.language || track.index}`);
      }
      return ok;
    }

    const engineTracks = engine.audioTracks || [];
    const isHls = /master\.m3u8/i.test(engine.media?.url || currentUrl || '');
    if (!isHls && engineTracks.length > 1) {
      const target = engineTracks[track.index] || engineTracks.find((entry) => entry.index === track.index);
      if (target && (await engine.selectTrack('AUDIO', target.index))) {
        rememberAudioSelection(track);
        showToast(`Audio: ${track.title}`);
        return true;
      }
    }

    if (!item?.jellyfinId || !jellyfinClient) {
      showToast('This stream cannot switch audio tracks', { type: 'error' });
      return false;
    }

    const positionMs = playbackPositionMs();
    const wasPaused = engine.state === 'paused';
    loading.classList.remove('hidden');
    loading.innerHTML = '';
    loading.append(h('div', { class: 'spinner' }), h('span', { text: 'Switching audio…' }));

    try {
      const fresh = await jellyfinClient.getPlaybackInfo(item.jellyfinId, mediaSource?.Id || '', {
        forceTranscode: true,
        audioStreamIndex: track.jellyfinIndex,
      });
      if (fresh) mediaSource = fresh;
      currentUrl = jellyfinClient.streamUrl(item.jellyfinId, mediaSource, {
        transcode: true,
        audioStreamIndex: track.jellyfinIndex,
      });
      transcodeStartOffsetMs = readStartTimeOffset(currentUrl);
      // The error retry must not silently restore the previous/default audio.
      retriedTranscode = true;
      await engine.load({ url: currentUrl, poster: item.backdrop || item.logo || '', format: 'HLS' });
      if (positionMs > 1000) seekPlaybackTo(positionMs);
      if (wasPaused) engine.pause();
      // Only remember the choice once the new stream actually loaded, so a
      // failed switch cannot poison the stored preference.
      rememberAudioSelection(track);
      loading.classList.add('hidden');
      jellyfinClient.reportProgress(item.jellyfinId, positionMs, wasPaused).catch(() => {});
      showToast(`Audio: ${track.title}`);
      return true;
    } catch (err) {
      loading.classList.add('hidden');
      console.warn('[player] audio switch failed', err);
      showToast(`Could not switch audio: ${err?.message || err}`, { type: 'error' });
      return false;
    }
  }

  function openAudioDialog() {
    const fromSource = sourceAudioTracks();
    const tracks = fromSource.length ? fromSource : engine?.audioTracks?.length ? engine.audioTracks : audioTracks;
    const body = h('div');
    if (!tracks.length) {
      body.appendChild(h('p', { class: 'modal-text', text: 'No selectable audio tracks were reported by the engine.' }));
    } else {
      for (const track of tracks) {
        const meta = [track.codec || '', track.isDefault ? 'Default' : '', `Track ${track.index + 1}`]
          .filter(Boolean)
          .join(' · ');
        body.appendChild(
          h(
            'button',
            {
              class: 'sub-row',
              'data-focusable': 'true',
              onclick: async () => {
                // Close first so the "Switching audio…" overlay is visible during
                // the transcode restart.
                close();
                await selectAudioTrack(track);
              },
            },
            h('span', { class: 'sub-lang', text: track.language || '—' }),
            h('div', { class: 'sub-row-main' }, h('h4', { text: track.title || `Track ${track.index + 1}` }), h('p', { text: meta })),
          ),
        );
      }
    }
    const modal = showModal({
      title: 'Audio tracks',
      body,
      actions: [{ label: 'Close', primary: true, onClick: (close) => close() }],
    });
    const close = () => modal.close();
  }

  /* ------------------------------ controls ------------------------------ */

  async function togglePlay() {
    if (!engine) return;
    if (!controlsVisible) {
      setControlsVisible(true);
      return;
    }
    if (engine.state === 'playing') engine.pause();
    else await engine.play();
    setControlsVisible(true);
  }

  function seekBy(delta) {
    if (!engine || live) return;
    engine.seekBy(delta);
    showOSD(delta < 0 ? 'back' : 'chevron', `${delta < 0 ? '−' : '+'}${Math.round(Math.abs(delta) / 1000)}s`);
    setControlsVisible(true);
  }

  function zapChannel(direction) {
    const catalog = loadCatalogCache();
    const channels = (catalog?.channels || []).filter((c) => c.kind === 'live');
    if (!channels.length) return;
    const idx = channels.findIndex((c) => c.id === item?.id);
    const next = channels[(idx + direction + channels.length) % channels.length];
    if (next) {
      destroyed = true;
      stopTimers();
      destroyEngine();
      router.navigate('player', { id: next.id, live: 1 });
    }
  }

  let catalogCache = null;
  function loadCatalogCache() {
    if (catalogCache) return catalogCache;
    loadCatalog().then((c) => (catalogCache = c));
    return catalogCache;
  }

  /* ------------------------------ key handling ------------------------------ */

  function handleKey(event) {
    const code = keyCode(event);
    const typing =
      event.target?.tagName === 'INPUT' ||
      event.target?.tagName === 'TEXTAREA' ||
      event.target?.tagName === 'SELECT';
    if (typing) return false;

    if (isModalOpen()) {
      if (isBackEvent(event)) {
        event.preventDefault();
        closeTopModal();
        return true;
      }
      return false;
    }

    if (isBackEvent(event)) {
      event.preventDefault();
      if (controlsVisible) setControlsVisible(false);
      else leave();
      return true;
    }

    if (
      code === KEY.MEDIA_PLAY_PAUSE ||
      code === KEY.MEDIA_PLAY ||
      code === KEY.MEDIA_PAUSE ||
      isEnterEvent(event) ||
      code === 32
    ) {
      if (isEnterEvent(event) && controlsVisible && document.activeElement?.matches?.('[data-focusable]') && document.activeElement !== timeline) {
        return false; // allow focused control activation
      }
      event.preventDefault();
      togglePlay();
      return true;
    }

    if (code === KEY.MEDIA_FF) {
      event.preventDefault();
      seekBy(prefs.get('seekForwardMs'));
      return true;
    }
    if (code === KEY.MEDIA_RW) {
      event.preventDefault();
      seekBy(-prefs.get('seekBackMs'));
      return true;
    }
    if (code === KEY.MEDIA_STOP) {
      event.preventDefault();
      leave();
      return true;
    }

    if (code === KEY.CHANNEL_UP || code === KEY.CHANNEL_DOWN) {
      event.preventDefault();
      zapChannel(code === KEY.CHANNEL_UP ? 1 : -1);
      return true;
    }

    if (code === KEY.LEFT || code === KEY.RIGHT) {
      // When controls are visible and focus is on the timeline, seek; otherwise move focus.
      if (controlsVisible && focusManager.current === timeline) {
        event.preventDefault();
        seekBy(code === KEY.LEFT ? -prefs.get('seekBackMs') : prefs.get('seekForwardMs'));
        return true;
      }
      if (controlsVisible && focusManager.current && focusManager.current !== timeline) {
        return false; // focus manager moves between controls
      }
      event.preventDefault();
      if (!live) seekBy(code === KEY.LEFT ? -prefs.get('seekBackMs') : prefs.get('seekForwardMs'));
      else zapChannel(code === KEY.LEFT ? -1 : 1);
      return true;
    }

    if (code === KEY.UP || code === KEY.DOWN) {
      event.preventDefault();
      if (!controlsVisible) {
        setControlsVisible(true, { focus: true });
        return true;
      }

      const cur = focusManager.current;
      if (cur && playerButtonsEl?.contains(cur)) {
        lastBottomControl = cur;
      }

      const canFocusTimeline = !live && timeline.isConnected;
      if (cur === backButton) {
        if (code === KEY.DOWN) {
          if (canFocusTimeline) focusManager.focus(timeline, { scroll: false });
          else focusBottomControl();
        }
      } else if (cur === timeline) {
        if (code === KEY.UP) {
          focusManager.focus(backButton, { scroll: false });
        } else {
          focusBottomControl();
        }
      } else if (cur && playerButtonsEl?.contains(cur)) {
        if (code === KEY.UP) {
          if (canFocusTimeline) focusManager.focus(timeline, { scroll: false });
          else focusManager.focus(backButton, { scroll: false });
        }
      } else if (cur === skipButton) {
        if (code === KEY.UP) focusManager.focus(backButton, { scroll: false });
        else if (canFocusTimeline) focusManager.focus(timeline, { scroll: false });
        else focusBottomControl();
      } else {
        focusBottomControl();
      }

      setControlsVisible(true);
      return true;
    }

    return false;
  }

  /* ------------------------------ boot ------------------------------ */

  await start();
  loadCatalog()
    .then((c) => (catalogCache = c))
    .catch(() => {});
  requestAnimationFrame(() => root.focus({ preventScroll: true }));
  if (!paused && errorEl.classList.contains('hidden')) setControlsVisible(false);

  function handlePageHide() {
    if (!item || live || !jellyfinClient || !item.jellyfinId || !engine) return;
    // keepalive lets the request outlive WebView teardown when the TV is
    // powered off or the app is killed while the player is open.
    jellyfinClient
      .reportStop(item.jellyfinId, playbackPositionMs(), { timeout: 1200, keepalive: true })
      .catch(() => {});
  }

  function handleVisibilityChange() {
    if (!document.hidden || !item || live || !jellyfinClient || !item.jellyfinId || !engine) return;
    // TV power-off/backgrounding can suspend the app without a pagehide event.
    // Persist the playhead as progress (not stopped) so a resume keeps the
    // existing session and current timestamp.
    jellyfinClient
      .reportProgress(item.jellyfinId, playbackPositionMs(), true, { timeout: 1200, keepalive: true })
      .catch(() => {});
  }

  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('beforeunload', handlePageHide);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  return {
    el: root,
    handleKey,
    destroy: () => {
      destroyed = true;
      stopTimers();
      if (!exitSyncStarted && item && !live && engine) {
        exitSyncStarted = true;
        // The router destroys screens synchronously, so this cannot be awaited.
        // playhead is captured synchronously, and the requests continue after
        // the engine is torn down.
        flushPlaybackOnExit();
      }
      destroyEngine();
      renderer?.destroy();
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    },
  };
}
