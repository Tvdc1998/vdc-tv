/* ------------------------------------------------------------------
   Music videos library
------------------------------------------------------------------ */

import { allMusicVideos } from '../../data/catalog.js';
import { filterBlocked } from '../../data/merge.js';
import { router } from '../../core/router.js';
import { getHistory, prefs } from '../../core/storage.js';
import { clear, h, ratio } from '../../core/util.js';
import { emptyState, loadingView, mediaCard, screenShell, viewModeToggle } from '../components.js';
import { loadCatalog } from '../../state.js';

function parental() {
  return {
    enabled: prefs.get('parentalEnabled'),
    parentalHideAdult: prefs.get('parentalHideAdult'),
  };
}

function adultHaystack(video) {
  return [video.group, video.name, video.albumArtist, ...(video.artists || []), ...(video.genres || [])]
    .filter(Boolean)
    .join(' ');
}

function categoryOf(video) {
  return video.genres?.[0] || video.genre || 'Music Videos';
}

export async function musicScreen(params) {
  const shell = screenShell({ active: 'home', title: 'Music Videos', subtitle: 'Concerts, videos and live sessions' });
  shell.content.appendChild(loadingView('Loading music videos…'));

  const catalog = await loadCatalog();
  const history = await getHistory();
  const historyById = new Map(history.map((e) => [e.id, e]));
  const videos = filterBlocked(allMusicVideos(catalog), parental(), adultHaystack);

  shell.content.innerHTML = '';

  if (!videos.length) {
    shell.content.appendChild(
      emptyState('No music videos yet', 'Music videos from your Jellyfin library appear here.', {
        label: 'Manage sources',
        onClick: () => router.navigate('sources'),
      }),
    );
    return shell;
  }

  const categories = ['All', ...[...new Set(videos.map((v) => categoryOf(v)))].sort()];
  let activeCategory = params?.genre && categories.includes(params.genre) ? params.genre : 'All';
  let sort = params?.sort === 'year' ? 'year' : 'name';
  let viewMode = prefs.get('viewModeMusic') === 'poster' ? 'poster' : 'thumb';

  const toolbar = h('div', { class: 'chip-row', 'data-focus-row': 'true' });
  const sortRow = h('div', { class: 'chip-row', style: { marginTop: '-12px' }, 'data-focus-row': 'true' });
  const grid = h('div', { class: `media-grid ${viewMode === 'thumb' ? 'wide' : ''}`, 'data-focus-row': 'true' });
  shell.content.append(toolbar, sortRow, grid);

  function current() {
    const list = activeCategory === 'All' ? videos.slice() : videos.filter((v) => categoryOf(v) === activeCategory);
    if (sort === 'year') list.sort((a, b) => (b.year || 0) - (a.year || 0));
    else list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return list;
  }

  function renderChips() {
    clear(toolbar);
    for (const category of categories) {
      const count = category === 'All' ? videos.length : videos.filter((v) => categoryOf(v) === category).length;
      toolbar.appendChild(
        h(
          'button',
          {
            class: `chip ${category === activeCategory ? 'active' : ''}`,
            'data-focusable': 'true',
            onclick: () => {
              activeCategory = category;
              renderChips();
              renderGrid();
            },
          },
          `${category} · ${count}`,
        ),
      );
    }
    clear(sortRow);
    sortRow.appendChild(h('span', { class: 'muted', style: { fontSize: '13px', alignSelf: 'center', marginRight: '6px' }, text: 'Sort' }));
    for (const option of [
      { value: 'name', label: 'A–Z' },
      { value: 'year', label: 'Newest' },
    ]) {
      sortRow.appendChild(
        h(
          'button',
          {
            class: `chip ${sort === option.value ? 'active' : ''}`,
            'data-focusable': 'true',
            onclick: () => {
              sort = option.value;
              renderChips();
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
          prefs.set('viewModeMusic', next);
          renderChips();
          renderGrid();
        },
      }),
    );
  }

  function renderGrid() {
    clear(grid);
    const wide = viewMode === 'thumb';
    grid.className = `media-grid ${wide ? 'wide' : ''}`;
    for (const video of current()) {
      const entry = historyById.get(video.id);
      grid.appendChild(
        mediaCard(video, {
          wide,
          badge: 'Music',
          progress: entry && entry.durationMs ? ratio(entry.positionMs, entry.durationMs) : 0,
          subtitle: [video.albumArtist || video.artists?.join(', '), video.year].filter(Boolean).join('  ·  '),
          onSelect: () => router.navigate('detail', { id: video.id }),
        }),
      );
    }
  }

  renderChips();
  renderGrid();

  return {
    el: shell.el,
    destroy: () => shell.destroy?.(),
  };
}
