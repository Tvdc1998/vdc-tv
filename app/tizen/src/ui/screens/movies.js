/* ------------------------------------------------------------------
   Movies library with virtualized grid, group filters and progress
------------------------------------------------------------------ */

import { allMovies } from '../../data/catalog.js';
import { filterBlocked } from '../../data/merge.js';
import { focusManager } from '../../core/focus.js';
import { currentTextSize } from '../../core/appearance.js';
import { KEY, keyCode } from '../../core/keys.js';
import { router } from '../../core/router.js';
import { getHistory, prefs } from '../../core/storage.js';
import { clear, h, ratio } from '../../core/util.js';
import { emptyState, loadingView, mediaCard, screenShell, viewModeToggle } from '../components.js';
import { loadCatalog } from '../../state.js';

const PORTRAIT_W = 210;
const WIDE_W = 340;
const COL_GAP = 22;
const BUFFER_ROWS = 2;
const POSTER_H = 315;
const WIDE_POSTER_H = 191;
const CARD_GAP = 10;
const CARD_BOTTOM_ROOM = 24;

/**
 * Virtual rows must grow with the text-size preset: card titles wrap to two lines
 * and can be up to ~24px at Extra Large, so a fixed 398/274px row would clip them.
 */
function cardRowHeight(wide) {
  const scale = currentTextSize().scale;
  const titleH = Math.ceil(18 * scale * 1.25 * 2);
  const subH = Math.ceil(13 * scale * 1.3);
  const posterH = wide ? WIDE_POSTER_H : POSTER_H;
  return posterH + CARD_GAP * 2 + titleH + subH + CARD_BOTTOM_ROOM;
}

let cachedMoviesKey = '';
let cachedMoviesList = [];
/** Last movie card that was activated, so Back from detail can restore focus to it. */
let lastFocusedMovieId = '';

function parental() {
  return {
    enabled: prefs.get('parentalEnabled'),
    parentalHideAdult: prefs.get('parentalHideAdult'),
  };
}

function categoryOf(item) {
  return [item.group, item.name, ...(item.genres || [])].filter(Boolean).join(' ');
}

export async function moviesScreen(params) {
  const shell = screenShell({ active: 'home', title: 'Movies', subtitle: 'Your film library' });
  shell.content.appendChild(loadingView('Loading movies…'));

  const [catalog, history] = await Promise.all([loadCatalog(), getHistory()]);
  const historyById = new Map(history.map((e) => [e.id, e]));
  const p = parental();
  const rawMovies = allMovies(catalog);
  const cacheKey = `${rawMovies.length}:${p.enabled}:${p.parentalHideAdult}`;
  if (cacheKey !== cachedMoviesKey) {
    cachedMoviesList = filterBlocked(rawMovies, p, categoryOf);
    cachedMoviesKey = cacheKey;
  }
  const movies = cachedMoviesList;

  shell.content.innerHTML = '';

  if (!movies.length) {
    shell.content.appendChild(
      emptyState('No movies yet', 'Movies from your Jellyfin library appear here.', {
        label: 'Manage sources',
        onClick: () => router.navigate('sources'),
      }),
    );
    return shell;
  }

  const groups = ['All', ...[...new Set(movies.map((m) => m.group || 'Movies'))].sort()];
  let activeGroup = params?.group && groups.includes(params.group) ? params.group : 'All';
  let sort = params?.sort === 'year' ? 'year' : params?.sort === 'rating' ? 'rating' : 'name';
  let viewMode = prefs.get('viewModeMovies') === 'thumb' ? 'thumb' : 'poster';

  const sortOptions = [
    { value: 'name', label: 'A–Z' },
    { value: 'year', label: 'Newest' },
    { value: 'rating', label: 'Top rated' },
  ];

  const toolbar = h('div', { class: 'chip-row', 'data-focus-row': 'true' });
  const sortRow = h('div', { class: 'chip-row', style: { marginTop: '-12px' }, 'data-focus-row': 'true' });
  const vGrid = h('div', { class: 'virtual-grid' });
  const rowsHost = h('div', { class: 'virtual-grid-rows' });
  vGrid.appendChild(rowsHost);
  shell.content.append(toolbar, sortRow, vGrid);

  let currentList = [];
  let cols = 7;
  let rowH = cardRowHeight(false);
  let totalRows = 0;
  let renderedStart = -1;
  let renderedEnd = -1;
  let focusedIdx = -1;
  const rowCache = new Map();
  const cardsByIdx = new Map();
  let scrollRaf = 0;

  function computeList() {
    const list = activeGroup === 'All' ? movies.slice() : movies.filter((m) => (m.group || 'Movies') === activeGroup);
    if (sort === 'year') list.sort((a, b) => (b.year || 0) - (a.year || 0));
    else if (sort === 'rating') list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    else list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return list;
  }

  function computeLayout() {
    const wide = viewMode === 'thumb';
    const cardW = wide ? WIDE_W : PORTRAIT_W;
    rowH = wide ? cardRowHeight(true) : cardRowHeight(false);
    const availW = Math.max(cardW, (shell.content.clientWidth || 1920) - 128);
    cols = Math.max(1, Math.floor((availW + COL_GAP) / (cardW + COL_GAP)));
    totalRows = Math.ceil(currentList.length / cols);
    vGrid.style.height = `${totalRows * rowH}px`;
  }

  function buildRow(rowIdx) {
    const cached = rowCache.get(rowIdx);
    if (cached) return cached;

    const wide = viewMode === 'thumb';
    const rowEl = h('div', {
      class: `virtual-grid-row ${wide ? 'wide' : ''}`,
      style: { gridTemplateColumns: `repeat(${cols}, ${wide ? WIDE_W : PORTRAIT_W}px)`, height: `${rowH}px` },
    });
    const start = rowIdx * cols;
    const end = Math.min(currentList.length, start + cols);

    for (let i = start; i < end; i++) {
      const movie = currentList[i];
      const entry = historyById.get(movie.id);
      const card = mediaCard(movie, {
        wide,
        badge: movie.id?.startsWith('jf_') ? 'Jellyfin' : '',
        progress: entry && entry.durationMs ? ratio(entry.positionMs, entry.durationMs) : 0,
        subtitle: [movie.year, movie.rating ? `★ ${movie.rating}` : '', movie.group].filter(Boolean).join('  ·  '),
        onSelect: () => {
          lastFocusedMovieId = movie.id;
          router.navigate('detail', { id: movie.id });
        },
      });
      card.dataset.gridIdx = String(i);
      cardsByIdx.set(i, card);
      rowEl.appendChild(card);
    }

    rowCache.set(rowIdx, rowEl);
    return rowEl;
  }

  function updateWindow(force = false) {
    if (!totalRows) {
      clear(rowsHost);
      renderedStart = -1;
      renderedEnd = -1;
      return;
    }

    const scrollTop = shell.content.scrollTop || 0;
    const viewH = shell.content.clientHeight || 960;
    const gridOffset = vGrid.offsetTop || 140;
    const relTop = Math.max(0, scrollTop - gridOffset);

    const firstVis = Math.floor(relTop / rowH);
    const lastVis = Math.min(totalRows - 1, Math.floor((relTop + viewH) / rowH));
    const start = Math.max(0, firstVis - BUFFER_ROWS);
    const end = Math.min(totalRows - 1, lastVis + BUFFER_ROWS);

    if (!force && start === renderedStart && end === renderedEnd) return;
    renderedStart = start;
    renderedEnd = end;

    rowsHost.style.transform = `translate3d(0, ${start * rowH}px, 0)`;
    const frag = document.createDocumentFragment();
    for (let r = start; r <= end; r++) {
      frag.appendChild(buildRow(r));
    }
    rowsHost.replaceChildren(frag);
  }

  function focusGridIndex(idx) {
    const card = ensureIndexRendered(idx);
    if (card) focusManager.focus(card, { scroll: false });
  }

  /** Scrolls the target row into view, materialises it and returns its card element. */
  function ensureIndexRendered(idx) {
    if (!currentList.length) return null;
    const clamped = Math.max(0, Math.min(currentList.length - 1, idx));
    focusedIdx = clamped;
    const rowIdx = Math.floor(clamped / cols);
    const gridOffset = vGrid.offsetTop || 140;
    const rowTop = gridOffset + rowIdx * rowH;
    const rowBottom = rowTop + rowH;
    const viewTop = shell.content.scrollTop;
    const viewH = shell.content.clientHeight || 960;
    const pad = 64;

    if (rowTop < viewTop + pad) {
      shell.content.scrollTop = Math.max(0, rowTop - pad);
    } else if (rowBottom > viewTop + viewH - pad) {
      shell.content.scrollTop = rowBottom - viewH + pad;
    }

    updateWindow();
    return cardsByIdx.get(clamped) || null;
  }

  function focusSoon(el) {
    if (!el) return;
    requestAnimationFrame(() => {
      if (el.isConnected) focusManager.focus(el, { scroll: false });
    });
  }

  /** The control strip immediately above the grid (Poster toggle first, then sort chips). */
  function focusControls() {
    const target =
      sortRow.querySelector('.view-mode-btn') ||
      sortRow.querySelector('[data-focusable]') ||
      toolbar.querySelector('[data-focusable]');
    if (!target) return false;
    return focusManager.focus(target, { scroll: true });
  }

  /** Focuses the first-row card closest to the given control, so Poster -> last column. */
  function focusFirstRowNear(control) {
    const count = Math.min(cols, currentList.length);
    if (!count) return false;
    const rect = control.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    let best = 0;
    let bestDx = Infinity;
    for (let i = 0; i < count; i++) {
      const card = cardsByIdx.get(i);
      if (!card) continue;
      const cardRect = card.getBoundingClientRect();
      const dx = Math.abs(cardRect.left + cardRect.width / 2 - x);
      if (dx < bestDx) {
        bestDx = dx;
        best = i;
      }
    }
    focusGridIndex(best);
    return true;
  }

  function chipBy(container, attr, value) {
    return [...container.querySelectorAll(`[${attr}]`)].find((el) => el.getAttribute(attr) === value) || null;
  }

  function renderChips() {
    clear(toolbar);
    for (const group of groups) {
      const count = group === 'All' ? movies.length : movies.filter((m) => (m.group || 'Movies') === group).length;
      toolbar.appendChild(
        h(
          'button',
          {
            class: `chip ${group === activeGroup ? 'active' : ''}`,
            'data-focusable': 'true',
            'data-group': group,
            onclick: () => {
              activeGroup = group;
              renderChips();
              renderGrid();
              focusSoon(chipBy(toolbar, 'data-group', group));
            },
          },
          `${group} · ${count}`,
        ),
      );
    }
    clear(sortRow);
    sortRow.appendChild(h('span', { class: 'muted', style: { fontSize: '13px', alignSelf: 'center', marginRight: '6px' }, text: 'Sort' }));
    for (const option of sortOptions) {
      sortRow.appendChild(
        h(
          'button',
          {
            class: `chip ${sort === option.value ? 'active' : ''}`,
            'data-focusable': 'true',
            'data-sort': option.value,
            onclick: () => {
              sort = option.value;
              renderChips();
              renderGrid();
              focusSoon(chipBy(sortRow, 'data-sort', option.value));
            },
          },
          option.label,
        ),
      );
    }
    sortRow.appendChild(
      viewModeToggle({
        mode: viewMode,
        onToggle: (next) => {
          viewMode = next;
          prefs.set('viewModeMovies', next);
          renderChips();
          renderGrid();
          // The toggle is rebuilt with the chips; keep D-pad focus on it.
          focusSoon(sortRow.querySelector('.view-mode-btn'));
        },
      }),
    );
  }

  function renderGrid() {
    currentList = computeList();
    rowCache.clear();
    cardsByIdx.clear();
    focusedIdx = -1;
    shell.content.scrollTop = 0;
    computeLayout();
    updateWindow(true);
  }

  const onScroll = () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      updateWindow();
    });
  };
  shell.content.addEventListener('scroll', onScroll, { passive: true });

  renderChips();
  renderGrid();
  const restoreIndex = lastFocusedMovieId
    ? currentList.findIndex((movie) => movie.id === lastFocusedMovieId)
    : -1;
  requestAnimationFrame(() => {
    computeLayout();
    updateWindow(true);
  });

  return {
    el: shell.el,
    initialFocus: () => (restoreIndex >= 0 ? ensureIndexRendered(restoreIndex) : null),
    handleKey: (event) => {
      const code = keyCode(event);
      if (code !== KEY.LEFT && code !== KEY.RIGHT && code !== KEY.UP && code !== KEY.DOWN) {
        return false;
      }
      const active = document.activeElement;

      // Top bar (nav + profile avatar): Down drops into the library controls (the Poster
      // toggle) instead of scoring against the first grid row.
      if (active && shell.header.contains(active)) {
        if (code === KEY.DOWN && currentList.length) {
          event.preventDefault();
          return focusControls();
        }
        return false;
      }

      // Sort row (Poster toggle lives here): Down goes to the card directly below it.
      if (active && sortRow.contains(active) && code === KEY.DOWN && currentList.length) {
        event.preventDefault();
        return focusFirstRowNear(active);
      }

      if (!active || !vGrid.contains(active)) return false;

      const idx = Number(active.dataset.gridIdx);
      if (!Number.isFinite(idx)) return false;
      event.preventDefault();

      if (code === KEY.RIGHT) {
        if (idx + 1 < currentList.length) focusGridIndex(idx + 1);
      } else if (code === KEY.LEFT) {
        if (idx > 0) focusGridIndex(idx - 1);
      } else if (code === KEY.DOWN) {
        if (idx + cols < currentList.length) focusGridIndex(idx + cols);
      } else if (code === KEY.UP) {
        if (idx - cols >= 0) {
          focusGridIndex(idx - cols);
        } else {
          // From the first row, Up returns to the controls row, not a random chip.
          focusedIdx = -1;
          shell.content.scrollTop = 0;
          focusControls();
        }
      }
      return true;
    },
    destroy: () => {
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      shell.content.removeEventListener('scroll', onScroll);
      shell.destroy?.();
    },
  };
}
