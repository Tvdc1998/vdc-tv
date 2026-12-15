/* ------------------------------------------------------------------
   Playback engines
   - AvPlayEngine: Samsung Tizen webapis.avplay (native TS/MKV/AC3,
     embedded + external subtitle tracks)
   - Html5Engine: <video> with HLS.js fallback for desktop testing
------------------------------------------------------------------ */

import { clamp } from '../core/util.js';

export function hasAvPlay() {
  return typeof window !== 'undefined' && typeof window.webapis !== 'undefined' && Boolean(window.webapis?.avplay);
}

function detectFormat(url = '') {
  const clean = String(url).split('?')[0].toLowerCase();
  if (clean.endsWith('.m3u8')) return 'HLS';
  if (clean.endsWith('.mpd')) return 'DASH';
  if (clean.endsWith('.mkv')) return 'MKV';
  if (clean.endsWith('.ts')) return 'TS';
  if (clean.endsWith('.mp4') || clean.endsWith('.m4v')) return 'MP4';
  if (clean.endsWith('.webm')) return 'WEBM';
  if (clean.endsWith('.avi')) return 'AVI';
  if (clean.endsWith('.mov')) return 'MOV';
  return '';
}

export class BaseEngine {
  constructor() {
    this.handlers = new Map();
    this.durationMs = 0;
    this.timeMs = 0;
    this.state = 'idle';
  }

  on(event, handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(handler);
    return () => this.handlers.get(event)?.delete(handler);
  }

  emit(event, payload) {
    for (const handler of this.handlers.get(event) || []) {
      try {
        handler(payload);
      } catch (err) {
        console.error(`[player] ${event} handler failed`, err);
      }
    }
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emit('state', state);
  }

  get isLive() {
    return false;
  }
}

/* ------------------------------- AVPlay ------------------------------- */

export class AvPlayEngine extends BaseEngine {
  constructor(host) {
    super();
    if (!hasAvPlay()) throw new Error('Tizen AVPlay API is not available');
    this.name = 'AVPlay';
    this.host = host;
    this.avplay = window.webapis.avplay;
    this.media = null;
    this.tracks = [];
    this.pollTimer = null;
    this.listenersBound = false;
    this.prepared = false;
    this.volume = 100;
    // Seek stabilisation. AVPlay can keep reporting the old playhead after
    // seekTo() on an HLS transcode, and getCurrentTime()/oncurrentplaytime can
    // disagree while the seek settles. Track the intended position separately
    // and ignore stale reports until the player actually arrives near it.
    this.seekTargetMs = null;
    this.seekIssuedAt = 0;
    this.seekFlushTimer = null;
    this.lastSeekToAt = 0;
    this.lastAcceptedMs = 0;
    this.settleUntil = 0;
    this.settledAt = 0;
  }

  async load(media) {
    this.media = media;
    this.durationMs = 0;
    this.timeMs = 0;
    this.seekTargetMs = null;
    this.seekIssuedAt = 0;
    this.lastSeekToAt = 0;
    this.lastAcceptedMs = 0;
    this.settleUntil = 0;
    this.settledAt = 0;
    clearTimeout(this.seekFlushTimer);
    this.seekFlushTimer = null;
    this.setState('buffering');

    document.documentElement.classList.add('avplay-active');
    document.body.classList.add('avplay-active');
    if (this.host && !this.avPlayerObj) {
      // On Tizen the AVPlay video plane is drawn behind the WebView, positioned by this
      // object element. Keep it in the normal stacking order (never negative z-index) so
      // the video plane is not discarded as an invisible layer.
      const obj = document.createElement('object');
      obj.id = 'av-player';
      obj.type = 'application/avplayer';
      obj.setAttribute('aria-hidden', 'true');
      obj.style.cssText =
        'position:fixed;left:0;top:0;width:1920px;height:1080px;z-index:0;pointer-events:none;background:transparent;';
      this.host.appendChild(obj);
      this.avPlayerObj = obj;
    }

    try {
      this.avplay.close();
    } catch {
      /* nothing was open */
    }

    const format = media.format || detectFormat(media.url);
    if (media.subtitleUrl) {
      try {
        this.avplay.setExternalSubtitlePath(media.subtitleUrl);
      } catch (err) {
        console.warn('[avplay] external subtitle not accepted', err);
      }
    }

    this.avplay.open(media.url);
    try {
      this.avplay.setDisplayRect(0, 0, 1920, 1080);
    } catch {
      /* older firmware */
    }
    try {
      this.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
    } catch {
      /* optional */
    }
    if (format === 'HLS') {
      try {
        this.avplay.setStreamingProperty('ADAPTIVE_INFO', 'STARTBITRATE=HIGHEST');
        this.avplay.setStreamingProperty('PLAYER_MODE', 'FULL');
      } catch {
        /* optional */
      }
    }
    try {
      this.avplay.setTimeoutForBuffering(30_000);
    } catch {
      /* optional */
    }

    this.bindListeners();

    await new Promise((resolve, reject) => {
      try {
        this.avplay.prepareAsync(
          () => resolve(),
          (err) => {
            // Tizen passes a WebAPIError/string here; log the raw value so the exact
            // AVPlay error code is visible in the TV console.
            console.error('[avplay] prepareAsync failed', {
              error: err,
              code: err?.code,
              name: err?.name,
              message: err?.message,
              url: media.url,
              format,
            });
            reject(
              new Error(
                `AVPlay prepare failed: ${err?.code ?? err?.message ?? err ?? 'unknown'}`,
              ),
            );
          },
        );
      } catch (err) {
        console.error('[avplay] prepareAsync threw', err, { url: media.url, format });
        reject(err);
      }
    });

    this.prepared = true;
    try {
      this.durationMs = this.avplay.getDuration() || 0;
    } catch {
      this.durationMs = 0;
    }
    // Some firmwares only apply the display rect once the stream is prepared.
    try {
      this.avplay.setDisplayRect(0, 0, 1920, 1080);
    } catch {
      /* older firmware */
    }
    this.readTracks();

    // Audio-only guard: if AVPlay reports audio but no video track for a video item,
    // the codec/container was accepted but the picture cannot be rendered. Throwing here
    // lets the player retry with a server-side H.264 transcode instead of playing sound
    // over a black screen.
    const hasVideo = this.tracks.some((track) => track.type === 'VIDEO');
    const hasAudio = this.tracks.some((track) => track.type === 'AUDIO');
    const isTranscode = /master\.m3u8/i.test(this.media?.url || '');
    if (!hasVideo && hasAudio && !isTranscode && !this.media?.audioOnly) {
      throw new Error('AVPlay stream has no video track (audio-only)');
    }

    this.emit('duration', this.durationMs);
    this.startPolling();

    try {
      this.avplay.setVolume(this.volume);
    } catch {
      /* optional */
    }
    await this.play();
    this.setState('playing');
  }

  bindListeners() {
    this.avplay.setListener({
      onbufferingstart: () => this.setState('buffering'),
      onbufferingprogress: (percent) => this.emit('buffering', percent),
      onbufferingcomplete: () => this.setState('playing'),
      oncurrentplaytime: (ms) => {
        try {
          const accepted = this.acceptTimeUpdate(ms);
          // Some Tizen firmwares begin advancing time before/without delivering
          // onbufferingcomplete. Treat that as playback having started so the UI
          // can drop its "Preparing playback…" overlay.
          if (accepted && Number(ms) > 0 && this.state === 'buffering') this.setState('playing');
        } catch (err) {
          // Should never block playback, but surface the raw payload if it happens.
          console.error('[avplay] oncurrentplaytime error', err, { value: ms });
        }
      },
      onstreamcompleted: () => {
        this.setState('ended');
        this.emit('ended');
      },
      onerror: (err) => {
        // Log the raw AVPlay error object (code/message) plus the stream that failed.
        console.error('[avplay] onerror', {
          error: err,
          code: err?.code,
          name: err?.name,
          message: err?.message,
          url: this.media?.url,
          state: this.state,
          currentTime: this.timeMs,
          duration: this.durationMs,
        });
        this.setState('error');
        this.emit('error', new Error(`AVPlay error: ${err?.code ?? err?.message ?? err ?? 'unknown'}`));
      },
      onsubtitlechange: (duration, text) => this.emit('subtitle', { duration, text }),
      onevent: (event) => this.emit('event', event),
      ondrmevent: () => {},
    });
    this.listenersBound = true;
  }

  /**
   * Accepts a playhead value from AVPlay only when it is trustworthy.
   *
   * On an HLS transcode, native seekTo() is asynchronous: for a few seconds
   * AVPlay may deliver oncurrentplaytime/getCurrentTime values from before the
   * seek, then from the segment boundary before the target, then from the real
   * position. Feeding all of those straight into the UI makes the timeline (and
   * the saved/report position) bounce backwards and forwards.
   *
   * Rules:
   * - While a seek is pending, ignore reports more than 1.5 s away from the
   *   target. Accept the first report near the target and resume normal updates.
   * - If no report gets near the target within 8 s, resync to the actual position
   *   so a failed seek cannot freeze progress forever.
   * - Outside a seek, ignore backwards jumps larger than 1.5 s. Small jitter at
   *   segment boundaries is still accepted.
   */
  acceptTimeUpdate(rawMs) {
    const ms = Number(rawMs);
    if (!Number.isFinite(ms) || ms < 0) return false;

    const now = Date.now();

    if (this.seekTargetMs != null) {
      const target = this.seekTargetMs;
      if (Math.abs(ms - target) <= 1500) {
        this.seekTargetMs = null;
        this.lastAcceptedMs = ms;
        this.timeMs = ms;
        this.settledAt = ms;
        this.settleUntil = now + 2000;
        this.emit('time', ms);
        return true;
      }
      if (now - this.seekIssuedAt < 8000) return false;
      // Seek never settled: trust the player again instead of freezing at a
      // position that was never reached.
      console.warn('[avplay] seek did not settle, resyncing', {
        target,
        reported: ms,
      });
      this.seekTargetMs = null;
      this.lastAcceptedMs = ms;
      this.timeMs = ms;
      this.settledAt = ms;
      this.settleUntil = now + 2000;
      this.emit('time', ms);
      return true;
    }

    // For a short while after a seek settles, ignore out-of-order callbacks
    // from before the seek (which can otherwise jump the playhead forward when
    // seeking backwards). Natural playback moves only a few seconds in 2 s.
    if (this.settleUntil && now < this.settleUntil && Math.abs(ms - this.settledAt) > 3000) {
      return false;
    }

    if (ms < this.lastAcceptedMs - 1500) return false;
    this.lastAcceptedMs = ms;
    this.timeMs = ms;
    this.emit('time', ms);
    return true;
  }

  startPolling() {
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      try {
        const t = this.avplay.getCurrentTime();
        if (Number.isFinite(t)) this.acceptTimeUpdate(t);
        const d = this.avplay.getDuration();
        if (Number.isFinite(d) && Math.abs(d - this.durationMs) > 500) {
          this.durationMs = d;
          this.emit('duration', d);
        }
      } catch {
        /* player may be closing */
      }
    }, 500);
  }

  readTracks() {
    this.tracks = [];
    try {
      const info = this.avplay.getTotalTrackInfo() || [];
      for (const track of info) {
        const type = String(track.type || '').toUpperCase();
        if (!['AUDIO', 'TEXT', 'VIDEO'].includes(type)) continue;
        this.tracks.push({
          type,
          index: track.index,
          language: track.extra_info?.language || '',
          title: track.extra_info?.title || track.extra_info?.description || `${type} ${track.index}`,
          codec: track.extra_info?.codec || '',
          raw: track,
        });
      }
    } catch {
      /* optional */
    }
    this.emit('tracks', this.tracks);
  }

  get audioTracks() {
    return this.tracks.filter((t) => t.type === 'AUDIO');
  }

  get subtitleTracks() {
    return this.tracks.filter((t) => t.type === 'TEXT');
  }

  async selectTrack(type, index) {
    try {
      if (index === -1) {
        if (type === 'TEXT') this.avplay.setSilentSubtitle(true);
        return true;
      }
      if (type === 'TEXT') this.avplay.setSilentSubtitle(false);
      this.avplay.setSelectTrack(type, index);
      return true;
    } catch (err) {
      console.warn('[avplay] track selection failed', err);
      return false;
    }
  }

  setSubtitlePosition(ms) {
    try {
      if (typeof this.avplay.setSubtitlePosition === 'function') {
        this.avplay.setSubtitlePosition(ms);
        return true;
      }
    } catch (err) {
      console.warn('[avplay] subtitle position unsupported', err);
    }
    return false;
  }

  async play() {
    this.avplay.play();
    this.setState('playing');
  }

  pause() {
    this.avplay.pause();
    this.setState('paused');
  }

  async toggle() {
    if (this.state === 'playing') this.pause();
    else await this.play();
  }

  seek(ms) {
    const target = Math.max(0, this.durationMs ? clamp(ms, 0, this.durationMs - 1000) : ms);
    // Show the requested position immediately; acceptTimeUpdate() keeps stale
    // pre-seek callbacks from pulling it back.
    this.seekTargetMs = target;
    this.seekIssuedAt = Date.now();
    this.lastAcceptedMs = target;
    this.timeMs = target;
    this.emit('time', target);

    // Coalesce key-repeat/burst seeks: only the latest target is sent to AVPlay,
    // at most roughly once per 300 ms. Replacing an in-flight seekTo() on a
    // transcode playlist is what caused the playhead to fight itself.
    if (this.seekFlushTimer) return target;
    const sinceLast = Date.now() - this.lastSeekToAt;
    const delay = sinceLast < 350 ? 300 : 0;
    this.seekFlushTimer = setTimeout(() => {
      this.seekFlushTimer = null;
      this.flushSeek();
    }, delay);
    return target;
  }

  flushSeek() {
    if (!this.prepared || this.seekTargetMs == null) return;
    const target = this.seekTargetMs;
    this.lastSeekToAt = Date.now();
    this.seekIssuedAt = this.lastSeekToAt;
    try {
      console.info('[avplay] seekTo', { target, duration: this.durationMs });
      this.avplay.seekTo(target);
    } catch (err) {
      console.warn('[avplay] seek failed', err);
      this.seekTargetMs = null;
      // Resync with whatever position the player is actually at.
      this.lastAcceptedMs = 0;
    }
  }

  seekBy(delta) {
    this.seek(this.timeMs + delta);
  }

  setPlaybackRate(rate) {
    try {
      if (typeof this.avplay?.setSpeed === 'function') this.avplay.setSpeed(rate);
    } catch {
      /* firmware may not support speed */
    }
  }

  setVolume(value) {
    this.volume = clamp(value, 0, 100);
    try {
      this.avplay.setVolume(this.volume);
    } catch {
      /* optional */
    }
  }

  mute(muted) {
    try {
      this.avplay.setVolume(muted ? 0 : this.volume);
    } catch {
      /* optional */
    }
  }

  get currentTime() {
    return this.timeMs;
  }

  /**
   * Position that should be persisted/reported when playback stops.
   *
   * While a seek is still in flight, `timeMs` is the optimistic target. If the
   * native playhead has not reached it yet (a slow HLS transcode seek), the
   * requested target is the correct resume position; otherwise the fresh native
   * time is. This keeps "closed the player mid-seek" from saving either the old
   * position or a position the user never reached.
   */
  get reportableTime() {
    let native = this.timeMs;
    try {
      const t = this.avplay.getCurrentTime();
      if (Number.isFinite(t) && t >= 0) native = t;
    } catch {
      /* player may be closing */
    }
    if (this.seekTargetMs != null && Math.abs(native - this.seekTargetMs) > 1500) {
      return this.seekTargetMs;
    }
    return native;
  }

  get duration() {
    return this.durationMs;
  }

  get seeking() {
    return this.seekTargetMs != null;
  }

  get isLive() {
    return this.durationMs <= 0;
  }

  destroy() {
    clearInterval(this.pollTimer);
    this.pollTimer = null;
    clearTimeout(this.seekFlushTimer);
    this.seekFlushTimer = null;
    this.seekTargetMs = null;
    try {
      this.avplay.stop();
    } catch {
      /* ignore */
    }
    try {
      this.avplay.close();
    } catch {
      /* ignore */
    }
    document.documentElement.classList.remove('avplay-active');
    document.body.classList.remove('avplay-active');
    if (this.avPlayerObj) {
      this.avPlayerObj.remove();
      this.avPlayerObj = null;
    }
    this.emit('destroyed');
  }
}

/* ------------------------------- HTML5 ------------------------------- */

export class Html5Engine extends BaseEngine {
  constructor(host) {
    super();
    this.name = 'HTML5';
    this.host = host;
    this.video = document.createElement('video');
    this.video.className = 'video-engine';
    this.video.playsInline = true;
    this.video.preload = 'auto';
    this.host.appendChild(this.video);
    this.hls = null;
    this.media = null;
    this.subtitleBlobUrls = [];

    this.video.addEventListener('timeupdate', () => {
      this.timeMs = this.video.currentTime * 1000;
      this.emit('time', this.timeMs);
    });
    this.video.addEventListener('durationchange', () => {
      this.durationMs = Number.isFinite(this.video.duration) ? this.video.duration * 1000 : 0;
      this.emit('duration', this.durationMs);
    });
    this.video.addEventListener('play', () => this.setState('playing'));
    this.video.addEventListener('pause', () => this.setState('paused'));
    this.video.addEventListener('waiting', () => this.setState('buffering'));
    this.video.addEventListener('canplay', () => this.setState(this.video.paused ? 'paused' : 'playing'));
    this.video.addEventListener('ended', () => {
      this.setState('ended');
      this.emit('ended');
    });
    this.video.addEventListener('error', () => {
      const err = this.video.error;
      this.setState('error');
      this.emit('error', new Error(err?.message || `Media error ${err?.code || ''}`));
    });
    this.video.addEventListener('loadedmetadata', () => {
      this.emit('tracks', this.tracks);
    });
    this.video.addEventListener('loadeddata', () => {
      if (this.video.videoWidth === 0 && this.video.videoHeight === 0 && !this.media?.audioOnly) {
        console.warn('[html5] audio-only stream detected (videoWidth=0), requesting fallback');
        this.setState('error');
        this.emit('error', new Error('Video codec unsupported for direct play (audio-only)'));
      }
    });
  }

  get tracks() {
    const list = [];
    try {
      const audio = this.video.audioTracks;
      for (let i = 0; audio && i < audio.length; i++) {
        list.push({
          type: 'AUDIO',
          index: i,
          language: audio[i].language || '',
          title: audio[i].label || `Audio ${i + 1}`,
        });
      }
    } catch {
      /* unsupported */
    }
    const textTracks = this.video.textTracks || [];
    const seenText = new Set();
    for (let i = 0; i < textTracks.length; i++) {
      const track = textTracks[i];
      const lang = track.language || '';
      const title = track.label || track.language || `Subtitle ${i + 1}`;
      const dedupKey = `${lang.toLowerCase()}::${title.toLowerCase()}`;
      if (seenText.has(dedupKey)) continue;
      seenText.add(dedupKey);
      list.push({
        type: 'TEXT',
        index: i,
        language: lang,
        title,
      });
    }
    return list;
  }

  /**
   * Attach a WebVTT subtitle track directly to the active <video> element
   * without calling video.load() or interrupting playback.
   */
  addSubtitleTrack({ vttText, language = '', title = 'Subtitles', activate = true } = {}) {
    if (!this.video || !vttText) return -1;
    const cleanLang = String(language || '').trim();
    const cleanTitle = String(title || cleanLang || 'Subtitles').trim();
    const subKey = `${cleanLang.toLowerCase()}::${cleanTitle.toLowerCase()}`;

    const textTracks = this.video.textTracks || [];
    const existingEl = [...this.video.querySelectorAll('track[data-sub-key]')].find(
      (el) => el.dataset.subKey === subKey,
    );

    let targetIndex = -1;
    if (existingEl) {
      for (let i = 0; i < textTracks.length; i++) {
        if (textTracks[i] === existingEl.track) {
          targetIndex = i;
          break;
        }
      }
      if (activate && targetIndex >= 0) {
        for (let i = 0; i < textTracks.length; i++) {
          textTracks[i].mode = i === targetIndex ? 'showing' : 'disabled';
        }
      }
      this.emit('tracks', this.tracks);
      return targetIndex;
    }

    const blob = new Blob([vttText], { type: 'text/vtt;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    this.subtitleBlobUrls.push(blobUrl);

    const trackEl = document.createElement('track');
    trackEl.kind = 'subtitles';
    trackEl.label = cleanTitle;
    if (cleanLang) trackEl.srclang = cleanLang;
    trackEl.dataset.subKey = subKey;
    trackEl.src = blobUrl;
    if (activate) trackEl.default = true;
    this.video.appendChild(trackEl);

    const newIndex = textTracks.length - 1;
    if (activate) {
      for (let i = 0; i < textTracks.length; i++) {
        textTracks[i].mode = i === newIndex ? 'showing' : 'disabled';
      }
      if (trackEl.track) trackEl.track.mode = 'showing';
    }
    this.emit('tracks', this.tracks);
    return newIndex;
  }

  async load(media) {
    this.media = media;
    this.timeMs = 0;
    this.durationMs = 0;
    this.setState('buffering');

    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }

    const url = media.url;
    const isHls = /\.m3u8(\?|$)/i.test(url) || media.format === 'HLS';

    if (isHls) {
      const nativeHls = this.video.canPlayType('application/vnd.apple.mpegurl');
      let Hls = null;
      try {
        Hls = (await import('hls.js')).default;
      } catch {
        Hls = null;
      }
      if (Hls?.isSupported()) {
        let networkRetries = 0;
        let mediaRetries = 0;
        this.hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 60,
          maxBufferLength: 30,
        });
        this.hls.on(Hls.Events.ERROR, (_evt, data) => {
          console.warn('[hls]', data);
          if (data.fatal) {
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
              networkRetries += 1;
              this.hls.startLoad();
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
              mediaRetries += 1;
              this.hls.recoverMediaError();
            } else {
              this.setState('error');
              this.emit('error', new Error(data.details || 'HLS playback error'));
            }
          }
        });
        this.hls.loadSource(url);
        this.hls.attachMedia(this.video);
      } else if (nativeHls) {
        this.video.src = url;
      } else {
        throw new Error('HLS is not supported on this device');
      }
    } else {
      this.video.src = url;
    }

    if (media.poster) this.video.poster = media.poster;

    if (!this.hls) {
      // Direct file or native HLS: reset the element once before playback.
      this.video.load();
    }
    // HLS.js already owns a MediaSource after attachMedia(). Calling video.load()
    // here detaches it again and the picture never appears (black player). Wait
    // for the first decodable frame instead, then start playback.
    if (this.hls) await this.waitForCanPlay();
    await this.play();
  }

  /** Resolves when the element can start playback (or after a timeout). */
  waitForCanPlay(timeoutMs = 12_000) {
    if (this.video.readyState >= 3) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.video.removeEventListener('canplay', done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.video.addEventListener('canplay', done);
    });
  }

  async play() {
    try {
      await this.video.play();
      this.setState('playing');
    } catch (err) {
      // Only a real media-element error is fatal. A play() called before HLS.js
      // has data rejects with NotSupportedError on WebViews; that is not a
      // broken stream and must not tear the player down.
      if (this.video.error || (err?.name === 'NotSupportedError' && !this.hls)) {
        this.setState('error');
        const mediaErr = new Error(err?.message || this.video.error?.message || 'Unsupported media format');
        this.emit('error', mediaErr);
        throw mediaErr;
      }
      // Autoplay restrictions (e.g. NotAllowedError in browsers/WebViews).
      this.setState('paused');
      this.emit('autoplay-blocked', err);
    }
  }

  pause() {
    this.video.pause();
    this.setState('paused');
  }

  async toggle() {
    if (this.video.paused) await this.play();
    else this.pause();
  }

  seek(ms) {
    const duration = Number.isFinite(this.video.duration) ? this.video.duration * 1000 : 0;
    const target = duration ? clamp(ms, 0, duration - 500) : ms;
    try {
      this.video.currentTime = target / 1000;
      this.timeMs = target;
      this.emit('time', target);
    } catch (err) {
      console.warn('[html5] seek failed', err);
    }
  }

  seekBy(delta) {
    this.seek((this.video.currentTime * 1000 || this.timeMs) + delta);
  }

  setVolume(value) {
    this.video.volume = clamp(value, 0, 100) / 100;
  }

  mute(muted) {
    this.video.muted = Boolean(muted);
  }

  async selectTrack(type, index) {
    if (type === 'TEXT') {
      const tracks = this.video.textTracks || [];
      for (let i = 0; i < tracks.length; i++) tracks[i].mode = i === index ? 'showing' : 'disabled';
      return true;
    }
    if (type === 'AUDIO') {
      try {
        const tracks = this.video.audioTracks;
        for (let i = 0; i < tracks.length; i++) tracks[i].enabled = i === index;
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  get currentTime() {
    return (this.video.currentTime || 0) * 1000;
  }

  get reportableTime() {
    const native = (this.video.currentTime || 0) * 1000;
    return native || this.timeMs;
  }

  get duration() {
    return Number.isFinite(this.video.duration) ? this.video.duration * 1000 : this.durationMs;
  }

  get isLive() {
    return this.duration <= 0;
  }

  get buffered() {
    try {
      const b = this.video.buffered;
      return b.length ? b.end(b.length - 1) * 1000 : 0;
    } catch {
      return 0;
    }
  }

  setPlaybackRate(rate) {
    this.video.playbackRate = rate;
  }

  destroy() {
    if (this.hls) this.hls.destroy();
    this.hls = null;
    for (const url of this.subtitleBlobUrls || []) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
    }
    this.subtitleBlobUrls = [];
    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch {
      /* ignore */
    }
    this.video.remove();
    this.emit('destroyed');
  }
}

export async function createEngine(host, { mode = 'auto' } = {}) {
  if (mode !== 'html5' && hasAvPlay()) {
    try {
      const engine = new AvPlayEngine(host);
      console.info('[player] using Tizen AVPlay engine');
      return engine;
    } catch (err) {
      console.warn('[player] AVPlay unavailable, falling back to HTML5', err);
    }
  } else if (mode !== 'html5') {
    console.warn('[player] webapis.avplay not available (is $WEBAPIS/webapis/webapis.js loaded?); using HTML5 engine');
  }
  return new Html5Engine(host);
}

export function engineLabel(engine) {
  return engine?.name === 'AVPlay' ? 'Tizen AVPlay' : 'HTML5 / HLS.js';
}
