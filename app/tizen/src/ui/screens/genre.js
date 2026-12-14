/* ------------------------------------------------------------------
   Dynamic Genre Tabs library screen (per-profile)
------------------------------------------------------------------ */

import { allMovies, allMusicVideos, allSeries } from '../../data/catalog.js';
import { filterBlocked } from '../../data/merge.js';
import { router } from '../../core/router.js';
import {
  collectAvailableGenres,
  getHistory,
  getProfileGenres,
  getSources,
  prefs,
} from '../../core/storage.js';
import { clear, h, ratio } from '../../core/util.js';
import { emptyState, loadingView, mediaCard, screenShell, viewModeToggle } from '../components.js';
import { loadCatalog } from '../../state.js';

function parental() {
  return {
    enabled: prefs.get('parentalEnabled'),
    parentalHideAdult: prefs.get('parentalHideAdult'),
  };
}

function categoryOf(item) {
  return [item.group, item.name, ...(item.genres || [])].filter(Boolean).join(' ');
}

export async function genreScreen(params) {
  const initialName = params?.name || 'Genres';
  const shell = screenShell({ active: 'home', title: initialName, subtitle: 'Browse by genre' });
  shell.content.appendChild(loadingView('Loading genre…'));

  const [catalog, history, sources] = await Promise.all([
    loadCatalog(),
    getHistory(),
    getSources(),
  ]);
  const historyById = new Map(history.map((e) => [e.id, e]));
  const activeJf = sources.find((s) => s.type === 'jellyfin') || null;
  const activeProfileId = activeJf?.userId || 'default';

  const allItems = filterBlocked(
    [...allMovies(catalog), ...allSeries(catalog), ...allMusicVideos(catalog)],
    parental(),
    categoryOf,
  );
  const availableGenres = collectAvailableGenres(catalog);
  const enabledGenres = getProfileGenres(activeProfileId, availableGenres);
  const tabs = enabledGenres.length ? enabledGenres : availableGenres.slice(0, 6);

  let activeGenre =
    tabs.find((g) => g.toLowerCase() === String(params?.name || '').toLowerCase()) ||
    params?.name ||
    tabs[0] ||
    '';
  let sort = params?.sort === 'year' ? 'year' : params?.sort === 'rating' ? 'rating' : 'name';
  let viewMode = prefs.get('viewModeMovies') === 'thumb' ? 'thumb' : 'poster';

  clear(shell.content);
  const heading = h(
    'div',
    { class: 'screen-heading' },
    h('h1', { text: activeGenre || 'Genres' }),
    h('p', { text: 'Configured for the active profile in Settings' }),
  );
  shell.content.appendChild(heading);

  if (!tabs.length && !allItems.length) {
    shell.content.appendChild(
      emptyState('No genres available', 'Enable genre tabs in Settings or connect a Jellyfin library.', {
        label: 'Open Settings',
        onClick: () => router.navigate('settings'),
      }),
    );
    return shell;
  }

  const tabRow = h('div', { class: 'chip-row', 'data-focus-row': 'true' });
  const sortRow = h('div', { class: 'chip-row', style: { marginTop: '-12px' }, 'data-focus-row': 'true' });
  const grid = h('div', { class: `media-grid ${viewMode === 'thumb' ? 'wide' : ''}`, 'data-focus-row': 'true' });
  shell.content.append(tabRow, sortRow, grid);

  const sortOptions = [
    { value: 'name', label: 'A–Z' },
    { value: 'year', label: 'Newest' },
    { value: 'rating', label: 'Top rated' },
  ];

  function matchesGenre(item, genre) {
    if (!genre) return true;
    const target = genre.toLowerCase();
    return (item.genres || []).some((g) => String(g).toLowerCase() === target);
  }

  function currentItems() {
    const list = allItems.filter((item) => matchesGenre(item, activeGenre));
    if (sort === 'year') list.sort((a, b) => (b.year || 0) - (a.year || 0));
    else if (sort === 'rating') list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    else list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return list;
  }

  function renderTabs() {
    heading.querySelector('h1').textContent = activeGenre || 'Genres';
    clear(tabRow);
    const listToShow = tabs.includes(activeGenre) || !activeGenre ? tabs : [activeGenre, ...tabs];
    for (const genre of listToShow) {
      const count = allItems.filter((i) => matchesGenre(i, genre)).length;
      tabRow.appendChild(
        h(
          'button',
          {
            class: `chip ${genre.toLowerCase() === activeGenre.toLowerCase() ? 'active' : ''}`,
            'data-focusable': 'true',
            onclick: () => {
              activeGenre = genre;
              renderTabs();
              renderGrid();
            },
          },
          `${genre} · ${count}`,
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
            onclick: () => {
              sort = option.value;
              renderTabs();
              renderGrid();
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
          renderTabs();
          renderGrid();
        },
      }),
    );
  }

  function renderGrid() {
    clear(grid);
    const wide = viewMode === 'thumb';
    grid.className = `media-grid ${wide ? 'wide' : ''}`;
    const items = currentItems();
    if (!items.length) {
      grid.appendChild(
        emptyState(`No titles in ${activeGenre}`, 'Try another genre tab or adjust Genre Tabs in Settings.'),
      );
      return;
    }
    for (const item of items) {
      const entry = historyById.get(item.id);
      grid.appendChild(
        mediaCard(item, {
          wide,
          badge: item.kind === 'series' ? 'Series' : item.kind === 'musicvideo' ? 'Music' : '',
          progress: entry && entry.durationMs ? ratio(entry.positionMs, entry.durationMs) : 0,
          subtitle: [item.year, item.rating ? `★ ${item.rating}` : '', item.group].filter(Boolean).join('  ·  '),
          onSelect: () => router.navigate('detail', { id: item.id }),
        }),
      );
    }
  }

  renderTabs();
  renderGrid();

  return {
    el: shell.el,
    destroy: () => shell.destroy?.(),
  };
}
