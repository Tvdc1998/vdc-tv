/* ------------------------------------------------------------------
   Remote control / keyboard key mapping
------------------------------------------------------------------ */

export const KEY = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  ENTER: 13,
  DPAD_CENTER: 23,
  BACK: 10009, // Samsung Tizen RETURN
  BROWSER_BACK: 166,
  ESCAPE: 27,
  BACKSPACE: 8,
  MEDIA_PLAY_PAUSE: 10252,
  MEDIA_PLAY: 415,
  MEDIA_PAUSE: 19,
  MEDIA_STOP: 413,
  MEDIA_FF: 417,
  MEDIA_RW: 412,
  MEDIA_RECORD: 416,
  // Android TV / Chromecast / WebView hardware media keys.
  ANDROID_MEDIA_PLAY_PAUSE: 85,
  ANDROID_MEDIA_STOP: 86,
  ANDROID_MEDIA_PLAY: 126,
  ANDROID_MEDIA_PAUSE: 127,
  ANDROID_MEDIA_FF: 90,
  ANDROID_MEDIA_RW: 89,
  RED: 403,
  GREEN: 404,
  YELLOW: 405,
  BLUE: 406,
  CHANNEL_UP: 427,
  CHANNEL_DOWN: 428,
  VOLUME_UP: 447,
  VOLUME_DOWN: 448,
  MUTE: 449,
  INFO: 457,
  TOOLS: 459,
  GUIDE: 458,
  EXIT: 460,
};

const KEY_NAMES = {
  ArrowLeft: KEY.LEFT,
  ArrowUp: KEY.UP,
  ArrowRight: KEY.RIGHT,
  ArrowDown: KEY.DOWN,
  Enter: KEY.ENTER,
  Select: KEY.ENTER,
  Escape: KEY.ESCAPE,
  Backspace: KEY.BACKSPACE,
  BrowserBack: KEY.BROWSER_BACK,
  GoBack: KEY.BROWSER_BACK,
  XF86Back: KEY.BROWSER_BACK,
  MediaPlayPause: KEY.MEDIA_PLAY_PAUSE,
  MediaPlay: KEY.MEDIA_PLAY,
  MediaPause: KEY.MEDIA_PAUSE,
  MediaStop: KEY.MEDIA_STOP,
  MediaFastForward: KEY.MEDIA_FF,
  MediaRewind: KEY.MEDIA_RW,
};

export function keyCode(event) {
  return event.keyCode || keyCodeFromName(event.key);
}

function keyCodeFromName(name) {
  return KEY_NAMES[name] || 0;
}

export function isBackEvent(event) {
  const target = event.target;
  const typing =
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) &&
    target.type !== 'range';

  const code = keyCode(event);
  if (
    event.key === 'Escape' ||
    event.key === 'BrowserBack' ||
    event.key === 'GoBack' ||
    event.key === 'XF86Back' ||
    code === KEY.BACK ||
    code === KEY.BROWSER_BACK
  ) {
    return true;
  }

  // Backspace acts as back only outside text fields.
  if (code === KEY.BACKSPACE && !typing) return true;
  return false;
}

export function isEnterEvent(event) {
  const code = keyCode(event);
  return code === KEY.ENTER || code === KEY.DPAD_CENTER || event.key === 'Enter' || event.key === 'Select';
}

export function isPlayPauseKey(code) {
  return (
    code === KEY.MEDIA_PLAY_PAUSE ||
    code === KEY.MEDIA_PLAY ||
    code === KEY.MEDIA_PAUSE ||
    code === KEY.ANDROID_MEDIA_PLAY_PAUSE ||
    code === KEY.ANDROID_MEDIA_PLAY ||
    code === KEY.ANDROID_MEDIA_PAUSE
  );
}

export function isMediaKey(code, type) {
  if (type === 'ff') return code === KEY.MEDIA_FF || code === KEY.ANDROID_MEDIA_FF;
  if (type === 'rw') return code === KEY.MEDIA_RW || code === KEY.ANDROID_MEDIA_RW;
  if (type === 'stop') return code === KEY.MEDIA_STOP || code === KEY.ANDROID_MEDIA_STOP;
  return false;
}

/** Register media keys through the Tizen input device API when available. */
export function registerTizenKeys() {
  try {
    if (typeof window === 'undefined' || typeof window.tizen === 'undefined') return false;
    const tizen = window.tizen;
    if (!tizen?.tvinputdevice) return false;
    tizen.tvinputdevice.registerKeyBatch([
      'MediaPlayPause',
      'MediaPlay',
      'MediaPause',
      'MediaStop',
      'MediaFastForward',
      'MediaRewind',
      'MediaTrackPrevious',
      'MediaTrackNext',
      'ColorF0Red',
      'ColorF1Green',
      'ColorF2Yellow',
      'ColorF3Blue',
      'Info',
      'Tools',
      'Guide',
      'ChannelUp',
      'ChannelDown',
      'VolumeUp',
      'VolumeDown',
      'Mute',
    ]);
    return true;
  } catch (err) {
    console.warn('[keys] Tizen key registration failed', err);
    return false;
  }
}

export function isTizen() {
  return (
    typeof window !== 'undefined' &&
    (typeof window.tizen !== 'undefined' ||
      (typeof window.webapis !== 'undefined' && Boolean(window.webapis?.avplay)))
  );
}
