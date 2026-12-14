/* ------------------------------------------------------------------
   Series library
------------------------------------------------------------------ */

import { allSeries } from '../../data/catalog.js';
import { filterBlocked } from '../../data/merge.js';
import { focusManager } from '../../core/focus.js';
import { router } from '../../core/router.js';
import { prefs } from '../../core/storage.js';
import { clear, h } from '../../core/util.js';
import { emptyState, loadingView, mediaCard, screenShell, viewModeToggle } from '../components.js';
import { loadCatalog } from '../../state.js';

/** Last series card that was activated, so Back from series/season detail can restore focus to it. */
let lastFocusedSeriesId = '';

function parental() {
  return {
    enabled: prefs.get('parentalEnabled'),
    parentalHideAdult: prefs.get('parentalHideAdult'),
  };
}

function categoryOf(item) {
  return [item.group, item.name, ...(item.genres || [])].filter(Boolean).join(' ');
}

export async function seriesScreen(params) {
  const shell = screenShell({ active: 'home', title: 'Series', subtitle: 'Shows and episodic content' });
  shell.content.appendChild(loadingView('Loading series…'));

  const catalog = await loadCatalog();
  const series = filterBlocked(allSeries(catalog), parental(), categoryOf);

  shell.content.innerHTML = '';

  if (!series.length) {
    shell.content.appendChild(
      emptyState('No series yet', 'Series from your Jellyfin library appear here.', {
        label: 'Manage sources',
        onClick: () => router.navigate('sources'),
      }),
    );
    return shell;
  }

  const groups = ['All', ...[...new Set(series.map((s) => s.group || 'Series'))].sort()];
  let activeGroup = params?.group && groups.includes(params.group) ? params.group : 'All';
  let viewMode = prefs.get('viewModeSeries') === 'thumb' ? 'thumb' : 'poster';

  const toolbar = h('div', { class: 'chip-row', 'data-focus-row': 'true' });
  const grid = h('div', { class: `media-grid ${viewMode === 'thumb' ? 'wide' : ''}`, 'data-focus-row': 'true' });
  const cardsById = new Map();
  shell.content.append(toolbar, grid);

  function renderChips() {
    clear(toolbar);
    for (const group of groups) {
      const count = group === 'All' ? series.length : series.filter((s) => (s.group || 'Series') === group).length;
      toolbar.appendChild(
        h(
          'button',
          {
            class: `chip ${group === activeGroup ? 'active' : ''}`,
            'data-focusable': 'true',
            onclick: () => {
              activeGroup = group;
              renderChips();
              renderGrid();
            },
          },
          `${group} · ${count}`,
        ),
      );
    }
    toolbar.appendChild(
      viewModeToggle({
        mode: viewMode,
        onToggle: (next) => {
          viewMode = next;
          prefs.set('viewModeSeries', next);
          renderChips();
          renderGrid();
        },
      }),
    );
  }

  function renderGrid() {
    clear(grid);
    cardsById.clear();
    const wide = viewMode === 'thumb';
    grid.className = `media-grid ${wide ? 'wide' : ''}`;
    const list = activeGroup === 'All' ? series : series.filter((s) => (s.group || 'Series') === activeGroup);
    for (const show of list.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
      const card = mediaCard(show, {
        wide,
        subtitle: [show.year, show.rating ? `★ ${show.rating}` : '', show.group].filter(Boolean).join('  ·  '),
        onSelect: () => {
          lastFocusedSeriesId = show.id;
          router.navigate('detail', { id: show.id });
        },
      });
      cardsById.set(show.id, card);
      grid.appendChild(card);
    }
  }

  renderChips();
  renderGrid();

  return {
    el: shell.el,
    initialFocus: () => {
      const card = lastFocusedSeriesId ? cardsById.get(lastFocusedSeriesId) : null;
      if (!card || !card.isConnected) return null;
      focusManager.scrollIntoViewFast(card);
      return card;
    },
    destroy: () => shell.destroy?.(),
  };
}
