/* ------------------------------------------------------------------
   DOM subtitle renderer
   Used for downloaded / external subtitles so that we can apply an
   arbitrary sync offset and TV font styling on both engines.
------------------------------------------------------------------ */

import { findCue, shiftCues } from '../api/subtitles.js';
import { prefs } from '../core/storage.js';
import { h } from '../core/util.js';

export class SubtitleRenderer {
  constructor(container) {
    this.el = h('div', { class: 'subtitle-layer', 'aria-live': 'polite' });
    this.textEl = h('div', { class: 'subtitle-text' });
    this.el.appendChild(this.textEl);
    container.appendChild(this.el);
    this.cues = [];
    this.shifted = [];
    this.offsetMs = prefs.get('subtitleOffsetMs') || 0;
    this.active = null;
    this.meta = null;
    this.applyStyle();
  }

  applyStyle() {
    const size = prefs.get('subtitleFontSize') || 44;
    this.el.style.setProperty('--subtitle-size', `${size}px`);
    this.el.style.setProperty('--subtitle-color', prefs.get('subtitleColor') || '#fff');
    this.el.style.setProperty('--subtitle-bg', prefs.get('subtitleBackground') || 'rgba(0,0,0,.55)');
    this.el.classList.toggle('no-outline', !prefs.get('subtitleOutline'));
  }

  setCues(cues, meta = {}) {
    this.cues = Array.isArray(cues) ? cues : [];
    this.meta = meta;
    this.applyOffset();
  }

  setOffset(ms) {
    this.offsetMs = Number(ms) || 0;
    this.applyOffset();
    prefs.set('subtitleOffsetMs', this.offsetMs);
  }

  nudgeOffset(delta) {
    this.setOffset(this.offsetMs + delta);
    return this.offsetMs;
  }

  applyOffset() {
    // Positive offset means the subtitle is displayed earlier:
    // subtract the offset from cue timestamps.
    this.shifted = shiftCues(this.cues, -this.offsetMs);
    this.active = null;
    this.textEl.textContent = '';
  }

  update(timeMs) {
    if (!this.cues.length) return;
    const cue = findCue(this.shifted, timeMs);
    if (cue === this.active) return;
    this.active = cue;
    if (!cue) {
      this.textEl.textContent = '';
      return;
    }
    this.textEl.innerHTML = cue.text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replace(/\n/g, '<br />');
  }

  clear() {
    this.cues = [];
    this.shifted = [];
    this.active = null;
    this.textEl.textContent = '';
  }

  destroy() {
    this.el.remove();
  }
}
