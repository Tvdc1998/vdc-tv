/* ------------------------------------------------------------------
   Global appearance preferences (text scaling for couch readability)
------------------------------------------------------------------- */

import { prefs } from './storage.js';

export const TEXT_SIZES = [
  { value: 'normal', label: 'Normal', scale: 1 },
  { value: 'large', label: 'Large', scale: 1.15 },
  { value: 'xlarge', label: 'Extra Large', scale: 1.3 },
];

export function currentTextSize() {
  const value = prefs.get('textSize');
  return TEXT_SIZES.find((size) => size.value === value) || TEXT_SIZES[0];
}

/**
 * Applies the saved text size to the document root. CSS consumes the
 * `--text-scale` variable, so text grows while card/button boxes keep their
 * fixed dimensions (avoiding broken grid math on the TV).
 */
export function applyTextSize(value = prefs.get('textSize')) {
  const size = TEXT_SIZES.find((entry) => entry.value === value) || TEXT_SIZES[0];
  const root = document.documentElement;
  root.dataset.textSize = size.value;
  root.style.setProperty('--text-scale', String(size.scale));
  return size;
}
