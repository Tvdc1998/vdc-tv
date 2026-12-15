/* ------------------------------------------------------------------
   VDC TV application bootstrap
------------------------------------------------------------------ */

import './styles/main.css';
import { focusManager } from './core/focus.js';
import { applyTextSize } from './core/appearance.js';
import { KEY, isBackEvent, isEnterEvent, isTizen, keyCode, registerTizenKeys } from './core/keys.js';
import { router } from './core/router.js';
import { getSources, prefs } from './core/storage.js';
import { isProfileSelected } from './state.js';
import { closeAllModals, closeTopModal, isModalOpen, showToast } from './ui/components.js';

import { homeScreen } from './ui/screens/home.js';
import { setupScreen } from './ui/screens/setup.js';
import { moviesScreen } from './ui/screens/movies.js';
import { seriesScreen } from './ui/screens/series.js';
import { musicScreen } from './ui/screens/music.js';
import { favoritesScreen } from './ui/screens/favorites.js';
import { searchScreen } from './ui/screens/search.js';
import { settingsScreen } from './ui/screens/settings.js';
import { sourcesScreen } from './ui/screens/sources.js';
import { detailScreen } from './ui/screens/detail.js';
import { genreScreen } from './ui/screens/genre.js';
import { playerScreen } from './ui/screens/player.js';
import { profilesScreen } from './ui/screens/profiles.js';

router.register('home', homeScreen);
router.register('setup', setupScreen);
router.register('movies', moviesScreen);
router.register('series', seriesScreen);
router.register('music', musicScreen);
router.register('genre', genreScreen);
router.register('favorites', favoritesScreen);
router.register('search', searchScreen);
router.register('settings', settingsScreen);
router.register('sources', sourcesScreen);
router.register('detail', detailScreen);
router.register('player', playerScreen);
router.register('profiles', profilesScreen);

const BOOT_MIN_MS = 1950;
const bootStartedAt = Date.now();
let bootDismissed = false;
let bootTimer = null;

function dismissBoot(immediate = false) {
  if (bootDismissed) return;
  const bootEl = document.getElementById('boot');
  if (!bootEl) {
    bootDismissed = true;
    return;
  }
  const reduced =
    Boolean(prefs.get('reducedMotion')) ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const elapsed = Date.now() - bootStartedAt;
  const wait = immediate || reduced ? 0 : Math.max(0, BOOT_MIN_MS - elapsed);

  clearTimeout(bootTimer);
  bootTimer = setTimeout(() => {
    bootDismissed = true;
    bootEl.classList.add('hide');
  }, wait);
}

// Allow skipping the splash intro on any key press or pointer tap.
window.addEventListener('keydown', () => {
  if (!bootDismissed) dismissBoot(true);
}, { capture: true });
window.addEventListener('pointerdown', () => {
  if (!bootDismissed) dismissBoot(true);
}, { capture: true });

router.onAfterRender = (name, view) => {
  // Remember the last top-level screen so a cold start returns there.
  if (!['player', 'detail', 'profiles'].includes(name)) {
    try {
      prefs.set('lastRoute', name);
    } catch {
      /* ignore storage failures */
    }
  }
  focusManager.scopes = [];
  focusManager.current = null;
  if (router.current?.el) {
    focusManager.scopes.push(router.current.el);
  }
  if (name !== 'player') {
    requestAnimationFrame(() => {
      if (isModalOpen()) return;
      // Screens may ask for a specific element to own initial focus (e.g. restore the
      // previously selected movie card when returning from its detail screen).
      const custom = view?.initialFocus;
      const target = typeof custom === 'function' ? custom() : custom;
      if (target) {
        focusManager.focus(target, { scroll: false });
        return;
      }
      focusManager.focusFirst(router.current?.el || document.getElementById('app'));
    });
  }
  dismissBoot(name === 'player');
  const app = document.getElementById('app');
  if (app) app.focus({ preventScroll: true });
};

function typingTarget(target) {
  return (
    target &&
    ((target.tagName === 'INPUT' && target.type !== 'range') ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  );
}

function isNativeActivatable(el) {
  if (!el) return false;
  if (el.tagName === 'BUTTON' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'A' && el.hasAttribute('href')) return true;
  if (el.tagName === 'INPUT' && ['button', 'submit', 'reset', 'checkbox', 'radio'].includes(el.type)) return true;
  return false;
}

document.addEventListener('keydown', (event) => {
  const code = keyCode(event);
  const target = event.target;
  const typing = typingTarget(target);

  // Screens get first refusal (the player needs raw seek/transport keys).
  if (router.current?.handleKey?.(event)) return;

  if (isBackEvent(event)) {
    if (typing) {
      event.preventDefault();
      target.blur();
      focusManager.refresh();
      return;
    }
    event.preventDefault();
    if (isModalOpen()) {
      closeTopModal();
      return;
    }
    router.back('home');
    return;
  }

  const isArrow = code === KEY.LEFT || code === KEY.UP || code === KEY.RIGHT || code === KEY.DOWN;
  if (isArrow) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // Let text inputs use Left/Right for caret movement and range sliders use Left/Right for values,
    // but allow Up/Down (and Left/Right on <select>) to move spatial focus so D-pad users aren't trapped.
    if (typing && target.tagName !== 'SELECT' && (code === KEY.LEFT || code === KEY.RIGHT)) return;
    if (target?.tagName === 'INPUT' && target.type === 'range' && (code === KEY.LEFT || code === KEY.RIGHT)) return;
    event.preventDefault();
    const direction = code === KEY.LEFT ? 'left' : code === KEY.UP ? 'up' : code === KEY.RIGHT ? 'right' : 'down';
    focusManager.move(direction);
    return;
  }

  if (typing) return;

  if (isEnterEvent(event)) {
    const active = document.activeElement;
    if (active?.matches?.('[data-focusable]')) {
      if (isNativeActivatable(active)) {
        // Activate explicitly: Android WebView D-pad center (keyCode 23) does not
        // always trigger the browser's default button click.
        if (!event.defaultPrevented) {
          event.preventDefault();
          active.click?.();
        }
        return;
      }
      if (!event.defaultPrevented) {
        event.preventDefault();
        active.click?.();
      }
      return;
    }
    event.preventDefault();
    const first = focusManager.list()[0];
    if (first) {
      focusManager.focus(first);
      first.click?.();
    }
    return;
  }

  if (code === KEY.MEDIA_PLAY_PAUSE) {
    // Handled by the player; elsewhere it is a no-op.
    return;
  }
});

// Keep media key names registered on Tizen (also enables the smart remote).
if (isTizen()) {
  try {
    registerTizenKeys();
  } catch (err) {
    console.warn('[app] key registration failed', err);
  }
}

// Pause playback when the app goes to the background.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) closeAllModals();
});

window.addEventListener('error', (event) => {
  console.error('[app] uncaught error', event.error || event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  console.error('[app] unhandled rejection', event.reason);
});

(async function boot() {
  try {
    // Apply globally-persisted appearance settings before the first paint.
    applyTextSize();
    document.body.classList.toggle('reduced-motion', Boolean(prefs.get('reducedMotion')));
    document.body.classList.toggle('hide-clock', !prefs.get('showClock'));
    document.body.classList.toggle('kids-theme', Boolean(prefs.get('kidsTheme')));

    const sources = await getSources();
    const activeJf = sources.find((source) => source.type === 'jellyfin');
    if (activeJf?.server && activeJf?.userId && activeJf?.token) {
      import('./api/jellyfin.js')
        .then(({ JellyfinClient }) =>
          new JellyfinClient({
            baseUrl: activeJf.server,
            token: activeJf.token,
            userId: activeJf.userId,
          }).getCurrentUser(),
        )
        .then((user) => {
          if (!user?.Policy) return;
          const rating = user.Policy.MaxParentalRating ?? null;
          const isKids = rating !== null && rating !== undefined;
          prefs.set('kidsTheme', isKids);
          document.body.classList.toggle('kids-theme', isKids);
        })
        .catch(() => {});
    }
    const hasContent = sources.some((source) => source.type === 'jellyfin');
    // Old bookmarks to the removed Live TV / Guide screens fall back to Home.
    if (/^#\/(live|guide)(\?|$)/.test(window.location.hash)) {
      window.history.replaceState(null, '', '#/home');
    }
    if (!hasContent) {
      if (!window.location.hash) {
        router.start('setup');
      } else {
        router.renderFromHash();
      }
      showToast('Welcome! Connect your Jellyfin server to get started.');
    } else if (!isProfileSelected() && !/^#\/(setup|sources|profiles)(\?|$)/.test(window.location.hash)) {
      if (!window.location.hash) {
        router.start('profiles');
      } else {
        router.navigate('profiles', {}, { replace: true });
      }
    } else if (!window.location.hash) {
      router.start('profiles');
    } else {
      router.renderFromHash();
    }
  } catch (err) {
    console.error('[app] boot failed', err);
    document.getElementById('app').innerHTML = `<div class="fatal-error"><h1>Failed to start</h1><p>${String(
      err?.message || err,
    )}</p></div>`;
    document.getElementById('boot')?.classList.add('hide');
  }
})();

// Basic Tizen AVPlay lifecycle safety.
window.addEventListener('unload', () => {
  try {
    if (typeof window.webapis !== 'undefined') {
      window.webapis?.avplay?.close();
    }
  } catch {
    /* ignore */
  }
});
