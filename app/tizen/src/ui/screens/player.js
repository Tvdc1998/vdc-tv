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
import { KEY, isBackEvent, isEnterEvent, isMediaKey, isPlayPauseKey, keyCode } from '../../core/keys.js';
import { focusManager } from '../../core/focus.js';
import { router } from '../../core/router.js';
import {
  getAudioPreference,
  getSources,
  isFavorite as dbIsFavorite,
  normalizeAudioLanguage,
  prefs,
  saveAudioPreference,
  saveHistory,
  toggleFavorite as dbToggleFavorite,
} from '../../core/storage.js';
import { clamp, clear, formatTime, h } from '../../core/util.js';
import {
  closeTopModal,
  icon,
  isModalOpen,
  showToast,
} from '../components.js';
import { SubtitleRenderer } from '../../player/subtitleRenderer.js';
import { createEngine, engineLabel } from '../../player/engines.js';
import { loadCatalog } from '../../state.js';

const SAVE_INTERVAL_MS = 5000;
const REPORT_INTERVAL_MS = 10000;

const SUBTITLE_CODEC_LABELS = {
  subrip: 'SRT',
  srt: 'SRT',
  ass: 'ASS',
  ssa: 'SSA',
  vtt: 'VTT',
  webvtt: 'VTT',
  pgssub: 'PGS',
  pgs: 'PGS',
  dvdsub: 'DVD',
  dvbsub: 'DVB',
  vobsub: 'VOBSUB',
  mov_text: 'TX3G',
  microdvd: 'SUB',
  subviewer: 'SUB',
  sami: 'SMI',
  ttml: 'TTML',
  eia_608: 'CC',
};

const LANGUAGE_NAMES = {
  en: 'English', eng: 'English',
  nl: 'Dutch', dut: 'Dutch', nld: 'Dutch',
  fr: 'French', fre: 'French', fra: 'French',
  de: 'German', ger: 'German', deu: 'German',
  es: 'Spanish', spa: 'Spanish',
  it: 'Italian', ita: 'Italian',
  pt: 'Portuguese', por: 'Portuguese',
  ru: 'Russian', rus: 'Russian',
  ja: 'Japanese', jpn: 'Japanese',
  ko: 'Korean', kor: 'Korean',
  zh: 'Chinese', chi: 'Chinese', zho: 'Chinese',
  ar: 'Arabic', ara: 'Arabic',
  pl: 'Polish', pol: 'Polish',
  sv: 'Swedish', swe: 'Swedish',
  no: 'Norwegian', nor: 'Norwegian', nb: 'Norwegian',
  da: 'Danish', dan: 'Danish',
  fi: 'Finnish', fin: 'Finnish',
  cs: 'Czech', cze: 'Czech', ces: 'Czech',
  hu: 'Hungarian', hun: 'Hungarian',
  tr: 'Turkish', tur: 'Turkish',
  el: 'Greek', gre: 'Greek', ell: 'Greek',
  he: 'Hebrew', heb: 'Hebrew',
  hi: 'Hindi', hin: 'Hindi',
  uk: 'Ukrainian', ukr: 'Ukrainian',
  ro: 'Romanian', rum: 'Romanian', ron: 'Romanian',
  bg: 'Bulgarian', bul: 'Bulgarian',
  hr: 'Croatian', hrv: 'Croatian',
  sr: 'Serbian', srp: 'Serbian',
  sk: 'Slovak', slk: 'Slovak',
  sl: 'Slovenian', slv: 'Slovenian',
  et: 'Estonian', est: 'Estonian',
  lv: 'Latvian', lav: 'Latvian',
  lt: 'Lithuanian', lit: 'Lithuanian',
  is: 'Icelandic', ice: 'Icelandic', isl: 'Icelandic',
  th: 'Thai', tha: 'Thai',
  vi: 'Vietnamese', vie: 'Vietnamese',
  id: 'Indonesian', ind: 'Indonesian',
  ms: 'Malay', may: 'Malay', msa: 'Malay',
  tl: 'Tagalog', tgl: 'Tagalog', fil: 'Filipino',
  bn: 'Bengali', ben: 'Bengali',
  ta: 'Tamil', tam: 'Tamil',
  te: 'Telugu', tel: 'Telugu',
  ur: 'Urdu', urd: 'Urdu',
  fa: 'Persian', per: 'Persian', fas: 'Persian',
};

const HIDDEN_NATIVE_AUDIO_CODECS = new Set(['dts', 'truehd', 'mlp', 'dca']);
const HIDDEN_NATIVE_TEXT_CODECS = new Set(['pgssub', 'pgs', 'dvdsub', 'dvbsub', 'vobsub', 'hdmv_pgs_subtitle']);

function languageName(code) {
  const raw = String(code || '').trim().toLowerCase();
  if (!raw || raw === 'und' || raw === 'unknown' || raw === 'none') return '';
  return LANGUAGE_NAMES[raw] || LANGUAGE_NAMES[raw.split('-')[0]] || raw.split('-')[0].toUpperCase();
}

function languageCode(code) {
  const raw = String(code || '').trim().toLowerCase();
  if (!raw || raw === 'und' || raw === 'unknown' || raw === 'none') return '';
  return raw.toUpperCase();
}

function codecLabel(codec, kind = '') {
  const raw = String(codec || '').trim().toLowerCase();
  if (!raw) return '';
  if (kind === 'sub' && SUBTITLE_CODEC_LABELS[raw]) return SUBTITLE_CODEC_LABELS[raw];
  return raw.toUpperCase();
}

function isUsefulTitle(value) {
  const text = String(value || '').trim();
  if (!text) return false;
  if (/^(niet gedefinieerd|undefined|unknown|und|none)$/i.test(text)) return false;
  if (/^(text|audio|subtitle|track)\s*\d+$/i.test(text)) return false;
  if (/native player track/i.test(text)) return false;
  return true;
}

function streamTitle(stream, position, kind) {
  const explicit = [stream?.DisplayTitle, stream?.Title].find(isUsefulTitle);
  if (explicit) return String(explicit).trim();
  const lang = languageName(stream?.Language);
  if (kind === 'audio') return lang || `Audio ${position}`;
  return lang ? `${lang} Subtitle` : `Subtitle ${position}`;
}

function subtitleStreamIsExternal(stream) {
  return (
    stream?.IsExternal === true ||
    String(stream?.DeliveryMethod || '').trim().toLowerCase() === 'external'
  );
}

function subtitleStreamDetail(stream) {
  const parts = [];
  const codec = codecLabel(stream?.Codec, 'sub');
  if (codec) parts.push(codec);
  parts.push(subtitleStreamIsExternal(stream) ? 'External' : 'Embedded');
  const lang = languageCode(stream?.Language);
  if (lang) parts.push(lang);
  if (stream?.IsDefault) parts.push('Default');
  if (stream?.IsForced) parts.push('Forced');
  if (stream?.IsHearingImpaired) parts.push('SDH');
  return parts.join(' · ');
}

function channelLabel(channels, layout) {
  const channelLayout = String(layout || '').trim();
  if (channelLayout) return channelLayout;
  const count = Number(channels);
  if (!Number.isFinite(count) || count <= 0) return '';
  if (count === 1) return '1.0';
  if (count === 2) return '2.0';
  if (count === 6) return '5.1';
  if (count === 8) return '7.1';
  return `${count}ch`;
}

function audioStreamDetail(stream) {
  const parts = [];
  const lang = languageCode(stream?.Language);
  if (lang) parts.push(lang);
  const codecProfile = [codecLabel(stream?.Codec), String(stream?.Profile || '').trim()].filter(Boolean).join(' ');
  if (codecProfile) parts.push(codecProfile);
  const channels = channelLabel(stream?.Channels, stream?.ChannelLayout);
  if (channels) parts.push(channels);
  if (stream?.IsDefault) parts.push('Default');
  if (stream?.IsForced) parts.push('Forced');
  if (stream?.IsExternal) parts.push('External');
  return parts.join(' · ');
}

function cleanEngineTrackTitle(track, kind, position) {
  const raw = String(track?.title || '').trim();
  const lang = languageName(track?.language);
  const generic = !isUsefulTitle(raw) || raw.toLowerCase() === String(track?.language || '').toLowerCase();
  if (!generic) return raw;
  if (kind === 'audio') return lang || `Audio ${position}`;
  return lang ? `${lang} Subtitle` : `Subtitle ${position}`;
}

function engineTrackDetail(track, kind) {
  const parts = [];
  const lang = languageCode(track?.language);
  if (lang) parts.push(lang);
  const codec = codecLabel(track?.codec, kind === 'sub' ? 'sub' : '');
  if (codec) parts.push(codec);
  if (kind === 'audio') {
    const channels = channelLabel(track?.channels, track?.channelLayout);
    if (channels) parts.push(channels);
  }
  return parts.join(' · ');
}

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
  let selectedAudioEngineIndex = null;
  let mediaStreamsChecked = false;
  let mediaStreamsLoading = false;
  let mediaStreamsLookup = null;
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
  // Jellyfin trickplay sprite sheet for the current media source (when the server
  // has generated one). Shape: { width, Width, Height, TileWidth, TileHeight,
  // ThumbnailCount, Interval }.
  let trickplayInfo = null;
  let trickplayHideTimer = null;
  let statsVisible = false;

  const seekBackSec = Math.round(prefs.get('seekBackMs') / 1000);
  const seekFwdSec = Math.round(prefs.get('seekForwardMs') / 1000);

  const trickplayStrip = h('div', { class: 'trickplay-strip hidden', 'aria-hidden': 'true' });

  const titleEl = h('h1', { text: 'Loading…' });
  const subEl = h('p', { text: '' });
  const backButton = h(
    'button',
    {
      class: 'icon-btn player-back-btn',
      'data-focusable': 'true',
      'aria-label': 'Back',
      onclick: () => leave(),
    },
    icon('back'),
  );

  function playerButton({ id, label, iconName, onClick, hidden = false, text = '', active = false }) {
    const btn = h(
      'button',
      {
        class: `player-btn ${text ? 'has-text' : ''} ${active ? 'active' : ''}`,
        'data-focusable': 'true',
        'data-control': id,
        'aria-label': label,
        onclick: (event) => {
          event.stopPropagation();
          onClick?.();
        },
      },
      icon(iconName),
      text ? h('span', { class: 'player-btn-text', text }) : null,
      h('span', { class: 'player-btn-tip', text: label }),
    );
    if (hidden) btn.classList.add('hidden');
    return btn;
  }

  const previousButton = playerButton({
    id: 'previous',
    label: 'Previous',
    iconName: 'restart',
    onClick: () => seekPlaybackTo(0),
  });
  const playButton = playerButton({
    id: 'playPause',
    label: 'Play',
    iconName: 'play',
    onClick: () => togglePlay(),
    primary: true,
  });
  const seekBackButton = playerButton({
    id: 'rewind',
    label: `Rewind ${seekBackSec}s`,
    iconName: 'rewind',
    onClick: () => seekBy(-prefs.get('seekBackMs')),
  });
  const seekFwdButton = playerButton({
    id: 'forward',
    label: `Fast-forward ${seekFwdSec}s`,
    iconName: 'forward',
    onClick: () => seekBy(prefs.get('seekForwardMs')),
  });
  const nextButton = playerButton({
    id: 'next',
    label: 'Next episode',
    iconName: 'next',
    onClick: () => playNext(),
    hidden: true,
  });
  const favoriteButton = playerButton({
    id: 'favorite',
    label: 'Add to Favorites',
    iconName: 'heart',
    onClick: () => toggleFavoriteInPlayer(),
  });
  const speedButton = playerButton({
    id: 'speed',
    label: 'Playback Speed',
    iconName: 'speed',
    text: '1.0x',
    onClick: () => cycleSpeed(),
  });
  const subtitleButton = playerButton({
    id: 'subtitles',
    label: 'Subtitles',
    iconName: 'cc',
    onClick: () => openSubtitleDrawer(),
  });
  const audioButton = playerButton({
    id: 'audio',
    label: 'Audio',
    iconName: 'audio',
    onClick: () => openAudioDrawer(),
  });
  const chaptersButton = playerButton({
    id: 'chapters',
    label: 'Chapters & More',
    iconName: 'chapters',
    onClick: () => openMoreDrawer(),
  });
  const statsButton = playerButton({
    id: 'info',
    label: 'Media Info',
    iconName: 'stats',
    onClick: () => toggleStats(),
  });
  const skipButton = h(
    'button',
    {
      class: 'player-skip-btn hidden',
      'data-focusable': 'true',
    },
    icon('forward'),
    h('span', { text: 'Skip intro' }),
  );

  const timeEl = h('span', { class: 'time', text: '0:00' });
  const endTimeEl = h('span', { class: 'time end', text: '0:00' });
  const endsAtEl = h('span', { class: 'ends-at', text: '' });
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
        // Keyboard / D-pad Enter produces a click with detail 0: treat it as play/pause.
        if (event.detail === 0) {
          togglePlay();
          return;
        }
        if (!engine || engine.isLive) return;
        const rect = timeline.getBoundingClientRect();
        const pct = clamp((event.clientX - rect.left) / rect.width, 0, 1);
        seekPlaybackTo(pct * (engine.duration || 0));
      },
    },
    rail,
    knob,
  );
  timeline.addEventListener('focus', () => {
    if (engine) renderTrickplay(engine.currentTime || 0);
  });
  timeline.addEventListener('blur', () => hideTrickplay());
  timeline.addEventListener('pointermove', (event) => {
    if (!trickplayInfo || !engine || live) return;
    const rect = timeline.getBoundingClientRect();
    if (!rect.width) return;
    const pct = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    renderTrickplay(pct * (engine.duration || 0), { sticky: true });
  });
  timeline.addEventListener('pointerleave', () => {
    if (focusManager.current !== timeline) hideTrickplay();
  });

  const controls = h(
    'div',
    { class: 'player-controls' },
    h(
      'div',
      { class: 'player-top' },
      backButton,
      h('div', { class: 'player-titles' }, titleEl, subEl),
      h('span', { class: 'badge player-live-badge hidden', text: 'LIVE' }),
    ),
    h(
      'div',
      { class: 'player-bottom' },
      h(
        'div',
        { class: 'player-timeline-wrap' },
        trickplayStrip,
        h(
          'div',
          { class: 'player-timeline' },
          timeEl,
          timeline,
          h('div', { class: 'player-trailing' }, endTimeEl, endsAtEl),
        ),
      ),
      h(
        'div',
        { class: 'player-buttons', 'data-focus-row': 'true' },
        previousButton,
        seekBackButton,
        playButton,
        seekFwdButton,
        nextButton,
        favoriteButton,
        speedButton,
        subtitleButton,
        audioButton,
        chaptersButton,
        statsButton,
      ),
    ),
  );

  // Moonfin right-side overlay drawer for subtitle, audio and chapter menus.
  const drawerTitleEl = h('h2', { class: 'drawer-title', text: '' });
  const drawerSubEl = h('p', { class: 'drawer-sub', text: '' });
  const drawerBodyEl = h('div', { class: 'drawer-body' });
  const drawerFootEl = h('div', { class: 'drawer-foot' });
  const drawer = h(
    'aside',
    { class: 'player-drawer', 'aria-hidden': 'true' },
    h('div', { class: 'drawer-surface' }, drawerTitleEl, drawerSubEl, drawerBodyEl, drawerFootEl),
  );
  let drawerMode = null;
  let drawerReturnFocus = null;
  let drawerSearchResults = null;
  let drawerDownloadQuery = null;

  const lastBottomControl = { el: playButton };
  const playerButtonsEl = controls.querySelector('.player-buttons');

  function focusBottomControl() {
    const target =
      lastBottomControl.el?.isConnected &&
      !lastBottomControl.el.classList.contains('hidden') &&
      playerButtonsEl?.contains(lastBottomControl.el)
        ? lastBottomControl.el
        : playButton;
    focusManager.focus(target, { scroll: false });
  }

  const liveBadge = controls.querySelector('.badge');
  root.append(stage, subtitleHost, controls, drawer, osd, statsEl, skipButton, loading, errorEl);

  /* ------------------------------ trickplay ------------------------------ */

  function setupTrickplay(full) {
    const map = full?.Trickplay || null;
    if (!map || typeof map !== 'object') return;
    const sourceIds = [mediaSource?.Id, full?.MediaSources?.[0]?.Id, item?.jellyfinId].filter(Boolean);
    let byWidth = null;
    for (const sid of sourceIds) {
      if (map[sid]) {
        byWidth = map[sid];
        break;
      }
    }
    if (!byWidth) byWidth = Object.values(map)[0];
    if (!byWidth || typeof byWidth !== 'object') return;
    const widths = Object.keys(byWidth)
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);
    if (!widths.length) return;
    // Moonfin uses the widest sheet up to 320 px.
    const chosen = widths.filter((w) => w <= 320).pop() || widths[0];
    const info = byWidth[String(chosen)] || byWidth[chosen];
    if (!info || !(info.Interval > 0) || !(info.ThumbnailCount > 0) || !info.TileWidth || !info.TileHeight) return;
    trickplayInfo = { width: chosen, ...info };
  }

  function trickplayTileAt(ms) {
    const info = trickplayInfo;
    if (!info || !Number.isFinite(ms)) return null;
    const index = Math.floor(Math.max(0, ms) / info.Interval);
    if (index < 0 || index >= info.ThumbnailCount) return null;
    const perSheet = info.TileWidth * info.TileHeight;
    const inSheet = index % perSheet;
    return {
      imageIndex: Math.floor(index / perSheet),
      x: (inSheet % info.TileWidth) * info.Width,
      y: Math.floor(inSheet / info.TileWidth) * info.Height,
      width: info.Width,
      height: info.Height,
      sheetWidth: info.Width * info.TileWidth,
      sheetHeight: info.Height * info.TileHeight,
    };
  }

  function trickplayUrl(imageIndex) {
    if (!jellyfinClient || !item?.jellyfinId || !trickplayInfo) return '';
    const sourceId = mediaSource?.Id || item.jellyfinId;
    const params = new URLSearchParams({
      MediaSourceId: sourceId,
      ApiKey: jellyfinClient.token || '',
    });
    return `${jellyfinClient.baseUrl}/Videos/${encodeURIComponent(item.jellyfinId)}/Trickplay/${trickplayInfo.width}/${imageIndex}.jpg?${params}`;
  }

  function positionTrickplayStrip(ms, duration) {
    const wrap = trickplayStrip.parentElement;
    if (!wrap) return;
    const rect = timeline.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    if (!rect.width || !wrapRect.width) return;
    const pct = duration > 0 ? clamp(ms / duration, 0, 1) : 0;
    const centerX = rect.left - wrapRect.left + pct * rect.width;
    const stripW = trickplayStrip.offsetWidth || 600;
    const half = Math.min(stripW / 2, wrapRect.width / 2);
    const left = clamp(centerX, half, wrapRect.width - half);
    trickplayStrip.style.left = `${left}px`;
  }

  // Moonfin trickplay strip: a horizontal row of preview cards around the scrub
  // position, with the active frame highlighted in the blue accent.
  function renderTrickplay(ms, { sticky = false } = {}) {
    if (!trickplayInfo || live || !engine) {
      hideTrickplay();
      return;
    }
    const duration = engine.duration || 0;
    const step = Math.max(1000, trickplayInfo.Interval || 10000);
    const cards = [];
    for (let offset = -2; offset <= 2; offset += 1) {
      const targetMs = clamp(ms + offset * step, 0, duration || ms);
      const tile = trickplayTileAt(targetMs);
      if (!tile) continue;
      const tileWidth = offset === 0 ? 176 : 132;
      const scale = tileWidth / tile.width;
      const width = Math.round(tile.width * scale);
      const height = Math.round(tile.height * scale);
      const img = h('div', { class: 'trickplay-card-img' });
      img.style.width = `${width}px`;
      img.style.height = `${height}px`;
      img.style.backgroundImage = `url("${trickplayUrl(tile.imageIndex)}")`;
      img.style.backgroundSize = `${tile.sheetWidth * scale}px ${tile.sheetHeight * scale}px`;
      img.style.backgroundPosition = `-${tile.x * scale}px -${tile.y * scale}px`;
      cards.push(
        h(
          'div',
          { class: `trickplay-card ${offset === 0 ? 'active' : ''}` },
          img,
          h('span', { class: 'trickplay-card-time', text: formatTime(targetMs, false) }),
        ),
      );
    }
    if (!cards.length) {
      hideTrickplay();
      return;
    }
    trickplayStrip.replaceChildren(...cards);
    trickplayStrip.classList.remove('hidden');
    positionTrickplayStrip(ms, duration);
    clearTimeout(trickplayHideTimer);
    if (!sticky) {
      trickplayHideTimer = setTimeout(() => {
        if (focusManager.current !== timeline) hideTrickplay();
      }, 1800);
    }
  }

  function hideTrickplay() {
    clearTimeout(trickplayHideTimer);
    trickplayHideTimer = null;
    trickplayStrip.classList.add('hidden');
  }

  /* ------------------------------ playback info ------------------------------ */

  function toggleStats(force) {
    statsVisible = typeof force === 'boolean' ? force : !statsVisible;
    statsEl.classList.toggle('hidden', !statsVisible);
    if (statsVisible) updateStats();
  }

  function updateStats() {
    if (!statsVisible) return;
    const streams = mediaSource?.MediaStreams || [];
    const video = streams.find((s) => s.Type === 'Video');
    const audio = streams.find((s) => s.Type === 'Audio');
    const rows = [
      ['Title', item?.name || item?.title || '—'],
      ['Player', engineLabel(engine)],
      ['Stream', item?.jellyfinId ? (shouldTranscode() ? 'Jellyfin transcode (HLS)' : 'Direct play') : 'Source URL'],
      [
        'Video',
        video
          ? [video.DisplayTitle || [video.Width && video.Height ? `${video.Width}×${video.Height}` : '', video.Codec].filter(Boolean).join(' · ')].join('')
          : engine?.name === 'HTML5'
            ? `${engine.video?.videoWidth || 0}×${engine.video?.videoHeight || 0}`
            : '—',
      ],
      ['Audio', audio ? [audio.DisplayTitle || audio.Language || '', audio.Codec].filter(Boolean).join(' · ') : '—'],
      ['State', engine?.state || '—'],
      ['Position', formatTime(playbackPositionMs())],
      ['Duration', engine?.duration ? formatTime(engine.duration) : 'LIVE'],
      ['Buffered', engine?.buffered ? formatTime(engine.buffered) : '—'],
    ];
    clear(statsEl);
    for (const [label, value] of rows) {
      statsEl.append(
        h('div', { class: 'stats-row' }, h('b', { text: `${label}: ` }), h('span', { text: String(value || '—') })),
      );
    }
  }

  /* ------------------------------ right-side drawer ------------------------------ */

  function drawerRow({ label, detail = '', selected = false, id = '', onClick }) {
    return h(
      'button',
      {
        class: `drawer-row ${selected ? 'selected' : ''}`,
        'data-focusable': 'true',
        'data-drawer-row': id,
        onclick: (event) => {
          event.stopPropagation();
          onClick?.();
        },
      },
      h('span', { class: `drawer-radio ${selected ? 'on' : ''}`, 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'drawer-row-main' },
        h('span', { class: 'drawer-row-label', text: label }),
        detail ? h('span', { class: 'drawer-row-detail', text: detail }) : null,
      ),
      selected ? h('span', { class: 'drawer-selected-mark', text: '✓' }) : null,
    );
  }

  function drawerActionRow({ label, detail = '', onClick }) {
    return h(
      'button',
      {
        class: 'drawer-row drawer-action-row',
        'data-focusable': 'true',
        onclick: (event) => {
          event.stopPropagation();
          onClick?.();
        },
      },
      h(
        'div',
        { class: 'drawer-row-main' },
        h('span', { class: 'drawer-row-label', text: label }),
        detail ? h('span', { class: 'drawer-row-detail', text: detail }) : null,
      ),
      icon('chevron'),
    );
  }

  const drawerDivider = () => h('div', { class: 'drawer-divider' });

  function setDrawerFooterCancel(onClick = () => closeDrawer()) {
    clear(drawerFootEl);
    drawerFootEl.appendChild(
      h(
        'button',
        {
          class: 'drawer-cancel',
          'data-focusable': 'true',
          onclick: (event) => {
            event.stopPropagation();
            onClick();
          },
        },
        'Cancel',
      ),
    );
  }

  function openDrawer(mode, returnFocus = null) {
    drawerMode = mode;
    drawerReturnFocus = returnFocus || focusManager.current || playButton;
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    setControlsVisible(true);
    if (mode === 'subs') renderSubtitleDrawer();
    else if (mode === 'audio') renderAudioDrawer();
    else if (mode === 'more') renderMoreDrawer();
    requestAnimationFrame(() => {
      const first =
        drawer.querySelector('.drawer-row.selected') ||
        drawer.querySelector('.drawer-row') ||
        drawer.querySelector('[data-focusable]');
      if (first) focusManager.focus(first, { scroll: false });
    });
  }

  function closeDrawer() {
    if (!drawerMode) return;
    drawerMode = null;
    drawerSearchResults = null;
    drawerDownloadQuery = null;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    clear(drawerBodyEl);
    clear(drawerFootEl);
    setControlsVisible(true);
    const back =
      drawerReturnFocus &&
      drawerReturnFocus.isConnected &&
      !drawerReturnFocus.classList.contains('hidden') &&
      controls.contains(drawerReturnFocus)
        ? drawerReturnFocus
        : playButton;
    requestAnimationFrame(() => focusManager.focus(back, { scroll: false }));
  }

  const ASPECT_MODES = ['Fit', 'Fill', 'Stretch'];
  let aspectIndex = 0;

  function applyAspectMode() {
    const mode = ASPECT_MODES[aspectIndex];
    if (engine?.video) {
      engine.video.style.objectFit = mode === 'Fill' ? 'cover' : mode === 'Stretch' ? 'fill' : 'contain';
    } else if (engine?.avplay) {
      try {
        engine.avplay.setDisplayMethod(mode === 'Fit' ? 'PLAYER_DISPLAY_MODE_LETTER_BOX' : 'PLAYER_DISPLAY_MODE_FULL_SCREEN');
      } catch {
        /* optional */
      }
    }
    showToast(`Aspect ratio: ${mode}`);
  }

  function renderMoreDrawer() {
    drawerTitleEl.textContent = 'Chapters & More';
    drawerSubEl.textContent = 'Aspect ratio and chapter navigation';
    clear(drawerBodyEl);
    const aspectDetail = h('span', { class: 'drawer-row-detail', text: ASPECT_MODES[aspectIndex] });
    drawerBodyEl.appendChild(
      h(
        'button',
        {
          class: 'drawer-row drawer-action-row',
          'data-focusable': 'true',
          onclick: (event) => {
            event.stopPropagation();
            aspectIndex = (aspectIndex + 1) % ASPECT_MODES.length;
            aspectDetail.textContent = ASPECT_MODES[aspectIndex];
            applyAspectMode();
          },
        },
        h('div', { class: 'drawer-row-main' }, h('span', { class: 'drawer-row-label', text: 'Aspect Ratio' }), aspectDetail),
        icon('chevron'),
      ),
    );
    if (chapters.length) {
      drawerBodyEl.appendChild(drawerDivider());
      const current = playbackPositionMs();
      chapters.forEach((chapter) => {
        const next = chapters[chapters.indexOf(chapter) + 1];
        const active = current >= chapter.start && (!next || current < next.start);
        drawerBodyEl.appendChild(
          drawerRow({
            label: chapter.name || 'Chapter',
            detail: formatTime(chapter.start, false),
            selected: active,
            onClick: () => {
              seekPlaybackTo(chapter.start + 500);
              closeDrawer();
            },
          }),
        );
      });
    } else {
      drawerBodyEl.appendChild(h('p', { class: 'drawer-empty', text: 'No chapters are available for this title.' }));
    }
    setDrawerFooterCancel();
  }

  function openMoreDrawer() {
    openDrawer('more', chaptersButton);
  }

  /* ------------------------------ favorites & speed ------------------------------ */

  let favoriteOn = false;

  function updateFavoriteButton() {
    favoriteButton.classList.toggle('active', favoriteOn);
    favoriteButton.setAttribute('aria-label', favoriteOn ? 'Remove from Favorites' : 'Add to Favorites');
    const tip = favoriteButton.querySelector('.player-btn-tip');
    if (tip) tip.textContent = favoriteOn ? 'Remove from Favorites' : 'Add to Favorites';
  }

  async function toggleFavoriteInPlayer() {
    if (!item) return;
    favoriteOn = await dbToggleFavorite(item);
    if (item.jellyfinId && jellyfinClient) {
      jellyfinClient.setFavorite(item.jellyfinId, favoriteOn).catch(() => {});
    }
    updateFavoriteButton();
    showToast(favoriteOn ? 'Added to favorites' : 'Removed from favorites');
  }

  const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2];
  let speedIndex = 1;
  let playbackRate = 1;

  function speedLabel(rate) {
    return rate === 1 ? '1.0x' : `${String(rate).replace(/\.0$/, '')}x`;
  }

  function applyPlaybackRate(rate) {
    playbackRate = rate;
    try {
      if (typeof engine?.setPlaybackRate === 'function') engine.setPlaybackRate(rate);
      else if (engine?.video) engine.video.playbackRate = rate;
    } catch {
      /* optional */
    }
    const textEl = speedButton.querySelector('.player-btn-text');
    if (textEl) textEl.textContent = speedLabel(rate);
  }

  function cycleSpeed() {
    speedIndex = (speedIndex + 1) % PLAYBACK_SPEEDS.length;
    const rate = PLAYBACK_SPEEDS[speedIndex];
    applyPlaybackRate(rate);
    const tip = speedButton.querySelector('.player-btn-tip');
    if (tip) tip.textContent = `Playback Speed (${speedLabel(rate)})`;
    showToast(`Playback speed ${speedLabel(rate)}`);
  }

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
        if (!isModalOpen() && !drawerMode) setControlsVisible(false);
      }, 5500);
      if (focus) {
        if (!focusManager.current || !controls.contains(focusManager.current)) {
          // Moonfin opens the controls on the seek bar; live streams have no bar.
          const initial = !live ? timeline : playButton;
          focusManager.focus(initial, { scroll: false });
        } else {
          focusManager.setCurrent(focusManager.current);
        }
      }
    } else {
      hideTrickplay();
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

  /** Merges fresh Jellyfin metadata without losing the active transcode session fields. */
  function mergeMediaSourceMetadata(source) {
    if (!source?.MediaStreams?.length) return false;
    const previous = mediaSource || {};
    const merged = { ...previous, ...source };
    for (const key of ['_playSessionId', '_transcodingUrl', '_transcodingSubProtocol', '_transcodingContainer']) {
      if (previous[key]) merged[key] = previous[key];
    }
    mediaSource = merged;
    mediaStreamsChecked = true;
    return true;
  }

  /** Fetches MediaStreams metadata when PlaybackInfo did not include it. */
  async function ensureJellyfinStreams() {
    if (!jellyfinClient || !item?.jellyfinId) return false;
    if ((mediaSource?.MediaStreams || []).length) {
      mediaStreamsChecked = true;
      return true;
    }
    if (mediaStreamsLookup) return mediaStreamsLookup;
    mediaStreamsLookup = (async () => {
      try {
        const playback = await jellyfinClient.getPlaybackInfo(item.jellyfinId, mediaSource?.Id || params?.mediaSourceId || '', {
          audioStreamIndex: Number.isInteger(selectedAudioIndex) ? selectedAudioIndex : null,
        });
        if (mergeMediaSourceMetadata(playback)) return true;
      } catch (err) {
        console.warn('[player] PlaybackInfo stream metadata fetch failed', err);
      }
      try {
        const full = await jellyfinClient.getItem(item.jellyfinId);
        const sources = full?.MediaSources || [];
        const source = (mediaSource?.Id && sources.find((s) => s.Id === mediaSource.Id)) || sources[0];
        if (mergeMediaSourceMetadata(source)) return true;
      } catch (err) {
        console.warn('[player] item stream metadata fetch failed', err);
      }
      return Boolean(mediaSource?.MediaStreams?.length);
    })().finally(() => {
      mediaStreamsLookup = null;
      mediaStreamsChecked = true;
      if (mediaSource?.MediaStreams?.length) {
        updateSubtitleTracksFromStreams(mediaSource.MediaStreams, subtitleMeta);
        if (!Number.isInteger(selectedAudioIndex)) selectedAudioIndex = detectActiveAudioIndex();
      }
    });
    return mediaStreamsLookup;
  }

  function detectActiveAudioIndex() {
    const fromUrl = readAudioStreamIndex(mediaSource?._transcodingUrl || mediaSource?.TranscodingUrl || currentUrl);
    if (fromUrl != null) return fromUrl;
    const streams = currentAudioStreams();
    const hint = mediaSource?.DefaultAudioStreamIndex;
    if (Number.isInteger(hint) && streams.some((s) => s.Index === hint)) return hint;
    const fallback = streams.find((s) => s.IsDefault) || streams[0];
    return Number.isInteger(fallback?.Index) ? fallback.Index : null;
  }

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
      mediaStreamsChecked = Boolean(mediaSource?.MediaStreams?.length);
      if (mediaStreamsChecked) updateSubtitleTracksFromStreams(mediaSource.MediaStreams);
      if (!Number.isInteger(selectedAudioIndex)) selectedAudioIndex = detectActiveAudioIndex();
      try {
        jellyfinClient
          .getItem(item.jellyfinId)
          .then((full) => {
            chapters = (full.Chapters || []).map((c) => ({
              start: (c.StartPositionTicks || 0) / 10000,
              name: c.Name || '',
            }));
            drawChapters();
            if (drawerMode === 'more') renderMoreDrawer();
            setupTrickplay(full);
            if (focusManager.current === timeline) renderTrickplay(engine?.currentTime || 0, { sticky: true });
            if (!mediaStreamsChecked) {
              const sources = full?.MediaSources || [];
              const source = (mediaSource?.Id && sources.find((s) => s.Id === mediaSource.Id)) || sources[0];
              if (mergeMediaSourceMetadata(source)) {
                updateSubtitleTracksFromStreams(mediaSource.MediaStreams, subtitleMeta);
                if (!Number.isInteger(selectedAudioIndex)) selectedAudioIndex = detectActiveAudioIndex();
                if (drawerMode === 'subs' && drawerTitleEl.textContent === 'Subtitle Track') renderSubtitleDrawer();
                if (drawerMode === 'audio') renderAudioDrawer();
              }
            }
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
    try {
      favoriteOn = Boolean(await dbIsFavorite(item.id));
      updateFavoriteButton();
    } catch {
      /* local favorites optional */
    }
    liveBadge.classList.toggle('hidden', !live);
    liveBadge.textContent = catchupProgramme ? 'CATCH-UP' : 'LIVE';
    if (live) {
      nextButton.classList.add('hidden');
      restartButton.classList.add('hidden');
      seekBackButton.classList.add('hidden');
      seekFwdButton.classList.add('hidden');
      timeline.style.opacity = '0.35';
      timeline.style.pointerEvents = 'none';
      timeline.removeAttribute('data-focusable');
      timeline.setAttribute('tabindex', '-1');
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
    function nativeAudioTracks() {
    const fromEngine = engine?.audioTracks;
    if (Array.isArray(fromEngine) && fromEngine.length) return fromEngine;
    return audioTracks || [];
  }

  function nativeSubtitleTracks() {
    const fromEngine = engine?.subtitleTracks;
    if (Array.isArray(fromEngine) && fromEngine.length) return fromEngine;
    return engineSubtitleTracks || [];
  }

  function mapAudioStreamToNative(stream, streams = currentAudioStreams()) {
    const native = nativeAudioTracks();
    if (!native.length || !stream) return null;
    let candidates = streams.slice();
    if (candidates.length !== native.length) {
      const notHidden = (s) => !HIDDEN_NATIVE_AUDIO_CODECS.has(String(s.Codec || '').toLowerCase());
      const withTarget = candidates.filter((s) => s.Index === stream.Index || notHidden(s));
      candidates = withTarget.length === native.length ? withTarget : withTarget.filter(notHidden);
    }
    const pos = candidates.findIndex((s) => s.Index === stream.Index);
    if (pos >= 0 && pos < native.length) return native[pos];
    const lang = normalizeAudioLanguage(stream.Language);
    if (lang) {
      const matches = native.filter((track) => normalizeAudioLanguage(track.language) === lang);
      if (matches.length === 1) return matches[0];
    }
    return null;
  }

  function currentSubtitleStreams() {
    return (mediaSource?.MediaStreams || [])
      .filter((stream) => stream.Type === 'Subtitle')
      .slice()
      .sort((a, b) => (a.Index ?? 0) - (b.Index ?? 0));
  }

  function mapSubtitleStreamToNative(stream, streams = currentSubtitleStreams()) {
    const native = nativeSubtitleTracks();
    if (!native.length || !stream) return null;
    let candidates = streams.slice();
    if (candidates.length !== native.length) {
      const notHidden = (s) => !HIDDEN_NATIVE_TEXT_CODECS.has(String(s.Codec || '').toLowerCase());
      const withTarget = candidates.filter((s) => s.Index === stream.Index || notHidden(s));
      candidates = withTarget.length === native.length ? withTarget : withTarget.filter(notHidden);
    }
    const pos = candidates.findIndex((s) => s.Index === stream.Index);
    if (pos >= 0 && pos < native.length) return native[pos];
    const lang = String(stream.Language || '').toLowerCase();
    if (lang && lang !== 'und' && lang !== 'unknown') {
      const matches = native.filter((track) => {
        const trackLang = String(track.language || '').toLowerCase();
        return trackLang && (trackLang === lang || trackLang.startsWith(lang) || lang.startsWith(trackLang));
      });
      if (matches.length === 1) return matches[0];
    }
    return null;
  }

  async function applyPreferredAudioToEngine() {
    if (!item?.jellyfinId || !audioPref || !engine) return;
    const streams = currentAudioStreams();
    const stream = streams.find((s) => s.Index === selectedAudioIndex) || findPreferredAudioStream();
    if (!stream) return;
    const target = mapAudioStreamToNative(stream, streams);
    if (!target) return;
    let ok = await engine.selectTrack('AUDIO', target.index);
    if (!ok) {
      // AVPlay occasionally rejects track selection for a moment right after
      // play() starts; one short retry avoids falling back to the first track.
      await new Promise((resolve) => setTimeout(resolve, 700));
      ok = await engine.selectTrack('AUDIO', target.index);
    }
    if (ok) {
      selectedAudioEngineIndex = target.index;
      console.info('[player] restored audio track', { language: target.language, index: target.index, jellyfinIndex: stream.Index });
    }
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
    if (playbackRate !== 1) applyPlaybackRate(playbackRate);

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
    const oldIcon = playButton.querySelector('svg.ico');
    const nextIcon = icon(playing ? 'pause' : 'play');
    if (oldIcon) oldIcon.replaceWith(nextIcon);
    else playButton.appendChild(nextIcon);
    const tip = playButton.querySelector('.player-btn-tip');
    if (tip) tip.textContent = playing ? 'Pause' : 'Play';
    playButton.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }

  function formatEndsAt(remainingMs) {
    if (!Number.isFinite(remainingMs) || remainingMs <= 0) return '';
    const end = new Date(Date.now() + Math.max(0, remainingMs));
    const hh = String(end.getHours()).padStart(2, '0');
    const mm = String(end.getMinutes()).padStart(2, '0');
    return `Ends at ${hh}:${mm}`;
  }

  function updateProgressUI() {
    if (!engine) return;
    const time = engine.currentTime || 0;
    const duration = engine.duration || 0;
    timeEl.textContent = formatTime(time);
    endTimeEl.textContent = live ? 'LIVE' : formatTime(duration);
    endsAtEl.textContent = live ? '' : formatEndsAt(duration - time);
    if (!live && duration > 0) {
      const pct = clamp(time / duration, 0, 1);
      railPlayed.style.width = `${pct * 100}%`;
      knob.style.left = `${pct * 100}%`;
    }
    if (engine.buffered && duration > 0) {
      railBuffered.style.width = `${clamp(engine.buffered / duration, 0, 1) * 100}%`;
    }
    drawChapters();
    if (!trickplayStrip.classList.contains('hidden') && focusManager.current === timeline) {
      positionTrickplayStrip(time, duration);
    }
    updateStats();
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
      const label =
        segment.type === 'Intro' ? 'Skip intro' : segment.type === 'Outro' ? 'Skip credits' : `Skip ${segment.type.toLowerCase()}`;
      const labelEl = skipButton.querySelector('span');
      if (labelEl) labelEl.textContent = label;
      skipButton.setAttribute('aria-label', label);
      skipButton.onclick = () => seekPlaybackTo(segment.end + 500);
    } else {
      if (focusManager.current === skipButton) focusBottomControl();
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
    const subStreams = (streams || [])
      .filter((s) => s.Type === 'Subtitle')
      .slice()
      .sort((a, b) => (a.Index ?? 0) - (b.Index ?? 0));
    subtitleTracks = subStreams.map((s, position) => {
      const external = subtitleStreamIsExternal(s);
      const rawLang = s.Language && s.Language !== 'und' ? s.Language : '';
      const lang = rawLang || (external && fallbackMeta?.language ? fallbackMeta.language : '');
      const fallbackTitle =
        external && fallbackMeta?.title && isUsefulTitle(fallbackMeta.title) ? String(fallbackMeta.title).trim() : '';
      const serverTitle = [s.DisplayTitle, s.Title].find(isUsefulTitle);
      const title = serverTitle ? String(serverTitle).trim() : fallbackTitle || streamTitle(s, position + 1, 'sub');
      return {
        index: s.Index,
        position: position + 1,
        language: lang,
        title,
        codec: s.Codec || '',
        external,
        forced: Boolean(s.IsForced),
        default: Boolean(s.IsDefault),
        hearingImpaired: Boolean(s.IsHearingImpaired),
        deliveryMethod: s.DeliveryMethod || '',
        provider: 'jellyfin',
        raw: s,
        url:
          external && jellyfinClient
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
      if (freshSource?.MediaStreams?.length) {
        mergeMediaSourceMetadata(freshSource);
        updateSubtitleTracksFromStreams(mediaSource.MediaStreams, fallbackMeta || subtitleMeta);
        if (!Number.isInteger(selectedAudioIndex)) selectedAudioIndex = detectActiveAudioIndex();
        onUpdated?.();
      } else {
        const playbackSource = await jellyfinClient.getPlaybackInfo(item.jellyfinId, mediaSource?.Id || '');
        if (playbackSource?.MediaStreams?.length) {
          mergeMediaSourceMetadata(playbackSource);
          updateSubtitleTracksFromStreams(mediaSource.MediaStreams, fallbackMeta || subtitleMeta);
          if (!Number.isInteger(selectedAudioIndex)) selectedAudioIndex = detectActiveAudioIndex();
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
    const rawStreams = currentSubtitleStreams();
    const rawStream =
      rawStreams.find((s) => s.Index === track.index) ||
      track.raw ||
      {
        Index: track.index,
        Codec: track.codec,
        Language: track.language,
        IsExternal: track.external,
        DeliveryMethod: track.deliveryMethod,
      };
    const nativeTrack = mapSubtitleStreamToNative(rawStream, rawStreams);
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
      renderer.clear();
      renderer.setCues(cues, { language: track.language, title: track.title });
      subtitleMeta = {
        language: track.language,
        title: track.title,
        cues,
        provider: 'jellyfin',
        serverIndex: track.index,
        trackIndex: -1,
      };
      if (!silent) showToast(`Subtitle: ${track.title || track.language}`);
      return true;
    } catch (err) {
      // Bitmap/PGS tracks cannot always be converted to WebVTT. If the same
      // stream is exposed by the player as a native track, switch to that.
      if (!track.external && nativeTrack) {
        try {
          renderer.clear();
          const ok = await engine?.selectTrack('TEXT', nativeTrack.index);
          if (ok !== false) {
            subtitleMeta = {
              language: track.language,
              title: track.title,
              provider: 'jellyfin',
              serverIndex: track.index,
              trackIndex: nativeTrack.index,
              native: true,
            };
            if (!silent) showToast(`Subtitle: ${track.title || track.language}`);
            return true;
          }
        } catch {
          /* fall through to the error below */
        }
      }
      if (!silent) showToast(`Could not load subtitle: ${err.message}`, { type: 'error' });
      return false;
    }
  }

  function collectSubtitleTracks() {
    const seenServer = new Set();
    const serverTracks = [];
    for (const track of subtitleTracks) {
      if (seenServer.has(track.index)) continue;
      seenServer.add(track.index);
      serverTracks.push(track);
    }
    // Jellyfin MediaStreams is authoritative. Only use raw player tracks when
    // the server did not give us any subtitle metadata at all.
    if (serverTracks.length) return { engineTracks: [], serverTracks };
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
    return { engineTracks, serverTracks };
  }

  function subtitleTrackDetail(track) {
    return subtitleStreamDetail({
      Codec: track.codec,
      IsExternal: track.external,
      DeliveryMethod: track.deliveryMethod,
      Language: track.language,
      IsDefault: track.default,
      IsForced: track.forced,
      IsHearingImpaired: track.hearingImpaired,
    });
  }

  function focusDrawerDefault() {
    requestAnimationFrame(() => {
      if (!drawerMode) return;
      const first =
        drawer.querySelector('.drawer-row.selected') ||
        drawer.querySelector('.drawer-row') ||
        drawer.querySelector('[data-focusable]');
      if (first) focusManager.focus(first, { scroll: false });
    });
  }

  function buildSubtitleDelayRow() {
    const valueEl = h('span', { class: 'drawer-delay-value', text: `${Math.round(renderer?.offsetMs || 0)} ms` });
    const bump = (delta) => {
      renderer.nudgeOffset(delta);
      valueEl.textContent = `${Math.round(renderer.offsetMs || 0)} ms`;
      if (subtitleMeta?.native && typeof engine?.setSubtitlePosition === 'function') {
        engine.setSubtitlePosition(Math.round(renderer.offsetMs || 0));
      }
    };
    return h(
      'div',
      { class: 'drawer-offset-row' },
      h('div', { class: 'drawer-offset-head' }, h('span', { class: 'drawer-row-label', text: 'Subtitle Delay' }), valueEl),
      h(
        'div',
        { class: 'drawer-offset-buttons' },
        h(
          'button',
          { class: 'drawer-chip', 'data-focusable': 'true', onclick: (e) => { e.stopPropagation(); bump(-100); } },
          '-100ms',
        ),
        h(
          'button',
          { class: 'drawer-chip', 'data-focusable': 'true', onclick: (e) => { e.stopPropagation(); bump(-(renderer.offsetMs || 0)); } },
          'Reset',
        ),
        h(
          'button',
          { class: 'drawer-chip', 'data-focusable': 'true', onclick: (e) => { e.stopPropagation(); bump(100); } },
          '+100ms',
        ),
      ),
    );
  }

  function renderSubtitleDrawer() {
    drawerMode = 'subs';
    drawerTitleEl.textContent = 'Subtitle Track';
    drawerSubEl.textContent = subtitleMeta
      ? `Active: ${subtitleMeta.title || subtitleMeta.language || 'External subtitle'}`
      : 'Off';
    clear(drawerBodyEl);
    const activeEngineIndex = subtitleMeta && subtitleMeta.provider !== 'jellyfin' ? subtitleMeta.trackIndex : undefined;
    const activeServerIndex = subtitleMeta?.serverIndex;
    drawerBodyEl.appendChild(
      drawerRow({
        id: 'off',
        label: 'Off',
        selected: !subtitleMeta,
        onClick: async () => {
          renderer.clear();
          subtitleMeta = null;
          try {
            await engine?.selectTrack('TEXT', -1);
          } catch {
            /* optional */
          }
          showToast('Subtitles off');
          closeDrawer();
        },
      }),
    );
    if (mediaStreamsLoading) {
      drawerBodyEl.appendChild(h('p', { class: 'drawer-empty', text: 'Loading Jellyfin track metadata…' }));
    } else {
      const { engineTracks, serverTracks } = collectSubtitleTracks();
      for (const track of serverTracks) {
        const isActive = activeServerIndex !== undefined && activeServerIndex === track.index;
        drawerBodyEl.appendChild(
          drawerRow({
            id: `server-${track.index}`,
            label: `${track.position || 1} - ${track.title}`,
            detail: subtitleTrackDetail(track),
            selected: isActive,
            onClick: async () => {
              const ok = await loadJellyfinSubtitle(track);
              if (ok) closeDrawer();
            },
          }),
        );
      }
      for (const track of engineTracks) {
        const isActive = activeEngineIndex !== undefined && activeEngineIndex === track.index;
        drawerBodyEl.appendChild(
          drawerRow({
            id: `engine-${track.index}`,
            label: cleanEngineTrackTitle(track, 'sub', track.index + 1),
            detail: engineTrackDetail(track, 'sub'),
            selected: isActive,
            onClick: async () => {
              const ok = await engine?.selectTrack('TEXT', track.index);
              if (ok === false) {
                showToast('Could not switch subtitle', { type: 'error' });
                return;
              }
              renderer.clear();
              subtitleMeta = { language: track.language, title: track.title, provider: 'player', trackIndex: track.index };
              showToast(`Subtitle: ${cleanEngineTrackTitle(track, 'sub', track.index + 1)}`);
              closeDrawer();
            },
          }),
        );
      }
      if (!engineTracks.length && !serverTracks.length) {
        drawerBodyEl.appendChild(h('p', { class: 'drawer-empty', text: 'No subtitle tracks available for this title.' }));
      }
    }
    drawerBodyEl.appendChild(drawerDivider());
    drawerBodyEl.appendChild(
      drawerActionRow({
        label: 'Download subtitles...',
        detail: 'Search using OpenSubtitles',
        onClick: () => renderDownloadDrawer(),
      }),
    );
    drawerBodyEl.appendChild(drawerDivider());
    drawerBodyEl.appendChild(buildSubtitleDelayRow());
    setDrawerFooterCancel();
  }

  function renderDownloadDrawer() {
    drawerMode = 'subs';
    drawerTitleEl.textContent = 'Download Subtitles';
    drawerSubEl.textContent = 'Search using OpenSubtitles';
    clear(drawerBodyEl);
    clear(drawerFootEl);
    drawerSearchResults = h('div');
    const currentProvider = () => prefs.get('subtitleProvider') || 'opensubtitles';
    const savedLang = normalizeSubtitleLanguage(prefs.get('subtitleLanguage')) || 'nl';
    let langCode = SUBTITLE_LANGUAGES.some((l) => l.code === savedLang) ? savedLang : SUBTITLE_LANGUAGES[0]?.code || 'en';
    const defaultSearchTitle =
      item.kind === 'episode' && item.seriesName
        ? `${item.seriesName} S${String(item.season || 1).padStart(2, '0')}E${String(item.episode || 1).padStart(2, '0')}`
        : item.name || item.title || '';
    const titleInput = h('input', {
      class: 'drawer-input',
      placeholder: 'Search title…',
      value: defaultSearchTitle,
      'data-focusable': 'true',
      'aria-label': 'Subtitle search title',
    });
    const runSearch = async () => {
      clear(drawerSearchResults);
      drawerSearchResults.appendChild(h('p', { class: 'drawer-empty', text: 'Searching…' }));
      const service = new SubtitleService({ jellyfinClient, media: item });
      try {
        const results = await service.search({
          provider: currentProvider(),
          language: langCode,
          jellyfinItemId: item.jellyfinId,
          season: item.season,
          episode: item.episode,
          title: titleInput.value.trim() || item.seriesName || item.name,
          year: item.year,
        });
        clear(drawerSearchResults);
        if (!results.length) {
          drawerSearchResults.appendChild(h('p', { class: 'drawer-empty', text: 'No subtitles found.' }));
          return;
        }
        for (const result of results.slice(0, 30)) {
          const detail = [result.provider, result.format, result.language, result.downloads ? `${result.downloads} downloads` : '']
            .filter(Boolean)
            .join(' · ');
          const row = drawerActionRow({
            label: result.title || result.release || 'Subtitle',
            detail,
            onClick: async () => {
              row.dataset.disabled = 'true';
              const detailEl = row.querySelector('.drawer-row-detail');
              if (detailEl) detailEl.textContent = 'Downloading…';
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
                refreshJellyfinSubtitles(null, { triggerRefresh: true, fallbackMeta: meta });
                showToast('Subtitle activated');
                closeDrawer();
              } catch (err) {
                row.dataset.disabled = 'false';
                if (detailEl) detailEl.textContent = detail;
                showToast(`Download failed: ${err.message}`, { type: 'error' });
              }
            },
          });
          drawerSearchResults.appendChild(row);
        }
      } catch (err) {
        clear(drawerSearchResults);
        drawerSearchResults.appendChild(h('p', { class: 'drawer-empty', text: err.message || String(err) }));
      }
    };
    titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        runSearch();
      }
    });
    const localFileInput = h('input', {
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
          showToast('Subtitle loaded');
          closeDrawer();
        } catch (err) {
          showToast(`Could not read subtitle: ${err.message}`, { type: 'error' });
        }
      },
    });
    const providerLabel = currentProvider() === 'opensubtitles' ? 'OpenSubtitles.com' : 'Jellyfin';
    const langLabel = SUBTITLE_LANGUAGES.find((l) => l.code === langCode)?.label || langCode;
    drawerBodyEl.append(
      drawerActionRow({ label: 'Back to subtitles', onClick: () => { renderSubtitleDrawer(); focusDrawerDefault(); } }),
      drawerDivider(),
      h('div', { class: 'drawer-field-label', text: 'Title' }),
      titleInput,
      drawerActionRow({
        label: 'Provider',
        detail: providerLabel,
        onClick: () => {
          prefs.set('subtitleProvider', currentProvider() === 'opensubtitles' ? 'jellyfin' : 'opensubtitles');
          renderDownloadDrawer();
          focusDrawerDefault();
        },
      }),
      drawerActionRow({
        label: 'Language',
        detail: langLabel,
        onClick: () => {
          const idx = SUBTITLE_LANGUAGES.findIndex((l) => l.code === langCode);
          langCode = SUBTITLE_LANGUAGES[(idx + 1) % SUBTITLE_LANGUAGES.length].code;
          prefs.set('subtitleLanguage', langCode);
          renderDownloadDrawer();
          focusDrawerDefault();
        },
      }),
      drawerActionRow({ label: 'Search', detail: 'Search online subtitle providers', onClick: runSearch }),
      drawerActionRow({ label: 'Local file', detail: 'Load an .srt or .vtt file', onClick: () => localFileInput.click() }),
      localFileInput,
      drawerSearchResults,
    );
    setDrawerFooterCancel(() => {
      renderSubtitleDrawer();
      focusDrawerDefault();
    });
  }

  function openSubtitleDrawer() {
    const needsFetch = !mediaStreamsChecked && Boolean(jellyfinClient && item?.jellyfinId);
    if (needsFetch) {
      mediaStreamsLoading = true;
      openDrawer('subs', subtitleButton);
      ensureJellyfinStreams().finally(() => {
        mediaStreamsLoading = false;
        if (drawerMode === 'subs' && drawerTitleEl.textContent === 'Subtitle Track') {
          renderSubtitleDrawer();
          focusDrawerDefault();
        }
      });
      return;
    }
    openDrawer('subs', subtitleButton);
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
    return currentAudioStreams().map((stream, position) => ({
      type: 'AUDIO',
      index: position,
      position: position + 1,
      jellyfinIndex: Number.isInteger(stream.Index) ? stream.Index : position,
      language: stream.Language || '',
      title: streamTitle(stream, position + 1, 'audio'),
      codec: stream.Codec || '',
      profile: stream.Profile || '',
      channels: stream.Channels,
      channelLayout: stream.ChannelLayout || '',
      isDefault: Boolean(stream.IsDefault),
      isForced: Boolean(stream.IsForced),
      isExternal: stream.IsExternal === true,
      detail: audioStreamDetail(stream),
      raw: stream,
    }));
  }

  /**
   * Switches audio. Direct play changes embedded tracks in place when the
   * player exposes them. HLS transcodes must be restarted because the server
   * muxes only the selected audio stream into the HLS job, so request fresh
   * PlaybackInfo with AudioStreamIndex and reload its TranscodingUrl.
   */
  async function selectAudioTrack(track) {
    if (!track || !engine) return false;

    if (track.jellyfinIndex == null) {
      // Non-Jellyfin source: the engine track index is all we have.
      const nativeIndex = Number.isInteger(track.engineIndex) ? track.engineIndex : track.index;
      const ok = await engine.selectTrack('AUDIO', nativeIndex);
      if (ok) {
        selectedAudioEngineIndex = nativeIndex;
        showToast(`Audio: ${cleanEngineTrackTitle(track, 'audio', (track.position || nativeIndex + 1))}`);
      }
      return ok;
    }

    const streams = currentAudioStreams();
    const rawStream = streams.find((s) => s.Index === track.jellyfinIndex) || track.raw || null;
    const isHls = /\.m3u8(\?|$)/i.test(engine.media?.url || currentUrl || '');
    const nativeTracks = nativeAudioTracks();
    if (!isHls && nativeTracks.length > 1 && rawStream) {
      const target = mapAudioStreamToNative(rawStream, streams);
      if (target) {
        let ok = await engine.selectTrack('AUDIO', target.index);
        if (!ok) {
          await new Promise((resolve) => setTimeout(resolve, 700));
          ok = await engine.selectTrack('AUDIO', target.index);
        }
        if (ok) {
          selectedAudioEngineIndex = target.index;
          selectedAudioIndex = track.jellyfinIndex;
          if (mediaSource) mediaSource = { ...mediaSource, DefaultAudioStreamIndex: track.jellyfinIndex };
          rememberAudioSelection(track);
          showToast(`Audio: ${track.title}`);
          return true;
        }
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
      if (fresh) {
        mediaSource = fresh;
        mediaStreamsChecked = Boolean(fresh.MediaStreams?.length);
      }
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
      selectedAudioEngineIndex = null;
      selectedAudioIndex = track.jellyfinIndex;
      rememberAudioSelection(track);
      if (mediaSource?.MediaStreams?.length) updateSubtitleTracksFromStreams(mediaSource.MediaStreams, subtitleMeta);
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

  function renderAudioDrawer() {
    drawerMode = 'audio';
    drawerTitleEl.textContent = 'Audio Track';
    drawerSubEl.textContent = 'Choose the spoken language';
    clear(drawerBodyEl);
    if (mediaStreamsLoading) {
      drawerBodyEl.appendChild(h('p', { class: 'drawer-empty', text: 'Loading Jellyfin track metadata…' }));
      setDrawerFooterCancel();
      return;
    }
    const fromSource = sourceAudioTracks();
    const usingServer = fromSource.length > 0;
    const fallbackTracks = engine?.audioTracks?.length ? engine.audioTracks : audioTracks;
    const tracks = usingServer ? fromSource : fallbackTracks;
    if (!tracks.length) {
      drawerBodyEl.appendChild(h('p', { class: 'drawer-empty', text: 'No selectable audio tracks were reported.' }));
    } else if (usingServer) {
      const activeIndex = Number.isInteger(selectedAudioIndex) ? selectedAudioIndex : detectActiveAudioIndex();
      for (const track of tracks) {
        const isActive = activeIndex != null && track.jellyfinIndex === activeIndex;
        drawerBodyEl.appendChild(
          drawerRow({
            id: `audio-${track.jellyfinIndex}`,
            label: `${track.position} - ${track.title}`,
            detail: track.detail,
            selected: isActive,
            onClick: async () => {
              closeDrawer();
              await selectAudioTrack(track);
            },
          }),
        );
      }
    } else {
      const activeEngine = Number.isInteger(selectedAudioEngineIndex) ? selectedAudioEngineIndex : null;
      tracks.forEach((track, position) => {
        const isActive = activeEngine != null ? track.index === activeEngine : position === 0;
        drawerBodyEl.appendChild(
          drawerRow({
            id: `audio-engine-${track.index}`,
            label: cleanEngineTrackTitle(track, 'audio', position + 1),
            detail: engineTrackDetail(track, 'audio'),
            selected: isActive,
            onClick: async () => {
              closeDrawer();
              await selectAudioTrack({ ...track, engineIndex: track.index, jellyfinIndex: null, position: position + 1 });
            },
          }),
        );
      });
    }
    setDrawerFooterCancel();
  }

  function openAudioDrawer() {
    const needsFetch = !mediaStreamsChecked && Boolean(jellyfinClient && item?.jellyfinId);
    if (needsFetch) {
      mediaStreamsLoading = true;
      openDrawer('audio', audioButton);
      ensureJellyfinStreams().finally(() => {
        mediaStreamsLoading = false;
        if (drawerMode === 'audio' && drawerTitleEl.textContent === 'Audio Track') {
          renderAudioDrawer();
          focusDrawerDefault();
        }
      });
      return;
    }
    openDrawer('audio', audioButton);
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
    const target = playbackPositionMs();
    showOSD(delta < 0 ? 'back' : 'chevron', `${delta < 0 ? '−' : '+'}${Math.round(Math.abs(delta) / 1000)}s`);
    setControlsVisible(true);
    renderTrickplay(target);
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

  function drawerFocusables() {
    return Array.from(drawer.querySelectorAll('[data-focusable]:not(.hidden)')).filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  }

  function moveDrawerFocus(direction) {
    const list = drawerFocusables();
    if (!list.length) return;
    const idx = list.indexOf(focusManager.current);
    const next = idx < 0 ? (direction > 0 ? 0 : list.length - 1) : clamp(idx + direction, 0, list.length - 1);
    focusManager.focus(list[next], { scroll: true });
  }

  function handleDrawerKey(event, code) {
    if (isBackEvent(event)) {
      event.preventDefault();
      if (drawerTitleEl.textContent === 'Download Subtitles') {
        renderSubtitleDrawer();
        focusDrawerDefault();
      } else {
        closeDrawer();
      }
      return true;
    }
    if (isEnterEvent(event)) return false;
    const cur = focusManager.current;
    if (code === KEY.UP || code === KEY.DOWN) {
      event.preventDefault();
      moveDrawerFocus(code === KEY.UP ? -1 : 1);
      return true;
    }
    if (code === KEY.LEFT || code === KEY.RIGHT) {
      event.preventDefault();
      const row = cur?.closest?.('.drawer-offset-row');
      if (row) {
        const buttons = Array.from(row.querySelectorAll('[data-focusable]'));
        const i = buttons.indexOf(cur);
        const next = buttons[clamp(i + (code === KEY.LEFT ? -1 : 1), 0, buttons.length - 1)];
        if (next) focusManager.focus(next, { scroll: false });
        return true;
      }
      if (code === KEY.LEFT) closeDrawer();
      return true;
    }
    return true;
  }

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

    // The right-side drawer traps focus until Back/Cancel or Left returns to the OSD.
    if (drawerMode && !isMediaKey(code, 'playpause')) {
      return handleDrawerKey(event, code);
    }

    // Any key while the OSD is shown restarts its hide timer (Moonfin behavior).
    if (controlsVisible) setControlsVisible(true);

    if (isBackEvent(event)) {
      event.preventDefault();
      if (drawerMode) closeDrawer();
      else if (controlsVisible) setControlsVisible(false);
      else leave();
      return true;
    }

    if (isMediaKey(code, 'playpause') || isPlayPauseKey(code)) {
      event.preventDefault();
      togglePlay();
      return true;
    }

    if (isPlayPauseKey(code) || code === 32) {
      event.preventDefault();
      togglePlay();
      return true;
    }

    if (isMediaKey(code, 'ff')) {
      event.preventDefault();
      seekBy(prefs.get('seekForwardMs'));
      return true;
    }
    if (isMediaKey(code, 'rw')) {
      event.preventDefault();
      seekBy(-prefs.get('seekBackMs'));
      return true;
    }
    if (isMediaKey(code, 'stop')) {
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
      // Timeline focus seeks with Left/Right; the button row moves inside the row.
      if (controlsVisible && focusManager.current === timeline) {
        event.preventDefault();
        seekBy(code === KEY.LEFT ? -prefs.get('seekBackMs') : prefs.get('seekForwardMs'));
        return true;
      }
      if (controlsVisible && focusManager.current && controls.contains(focusManager.current)) {
        const cur = focusManager.current;
        event.preventDefault();
        if (cur === skipButton) {
          if (code === KEY.LEFT) {
            if (!live) focusManager.focus(timeline, { scroll: false });
            else focusBottomControl();
          }
          return true;
        }
        if (cur === backButton) return true;
        const moved = focusManager.move(code === KEY.LEFT ? 'left' : 'right');
        // Right at the last button reaches the skip prompt when it is shown.
        if (!moved && code === KEY.RIGHT && !skipButton.classList.contains('hidden')) {
          focusManager.focus(skipButton, { scroll: false });
        }
        return true;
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
        lastBottomControl.el = cur;
      }

      const canFocusTimeline = !live && timeline.isConnected && timeline.hasAttribute('data-focusable');
      if (cur === backButton) {
        if (code === KEY.DOWN) {
          if (canFocusTimeline) focusManager.focus(timeline, { scroll: false });
          else focusBottomControl();
        }
      } else if (cur === timeline) {
        if (code === KEY.UP) {
          if (!skipButton.classList.contains('hidden')) focusManager.focus(skipButton, { scroll: false });
          else focusManager.focus(backButton, { scroll: false });
        } else {
          // Moonfin: Down from the progress bar lands on Play/Pause.
          focusManager.focus(playButton, { scroll: false });
          lastBottomControl.el = playButton;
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

    if (isEnterEvent(event)) {
      if (!controlsVisible) {
        event.preventDefault();
        setControlsVisible(true, { focus: true });
        return true;
      }
      const active = document.activeElement;
      if (active && active.matches?.('[data-focusable]') && active !== timeline && controls.contains(active)) {
        return false; // let the focused control click itself
      }
      if (active === timeline) {
        event.preventDefault();
        togglePlay();
        return true;
      }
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
