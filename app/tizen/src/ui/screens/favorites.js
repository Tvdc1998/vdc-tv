/* ------------------------------------------------------------------
   Favorites + watch history (locally persisted in IndexedDB)
------------------------------------------------------------------ */

import { router } from '../../core/router.js';
import { clearHistory, getFavorites, getHistory, removeHistory } from '../../core/storage.js';
import { clear, h, ratio } from '../../core/util.js';
import {
  confirmDialog,
  emptyState,
  icon,
  mediaCard,
  screenShell,
  showToast,
} from '../components.js';

export async function favoritesScreen(params) {
  const shell = screenShell({ active: 'favorites', title: 'Favorites & History', subtitle: 'Saved items and recent playback' });
  const favorites = (await getFavorites()).filter((item) => item.kind !== 'live');
  const history = (await getHistory()).filter((entry) => entry.media?.kind !== 'live');

  const tabs = h('div', { class: 'chip-row', 'data-focus-row': 'true' });
  const body = h('div');
  shell.content.append(tabs, body);

  let tab = params?.tab === 'history' ? 'history' : 'favorites';

  function renderTabs() {
    clear(tabs);
    const opts = [
      { id: 'favorites', label: `Favorites · ${favorites.length}` },
      { id: 'history', label: `Watch history · ${history.length}` },
    ];
    for (const opt of opts) {
      tabs.appendChild(
        h(
          'button',
          {
            class: `chip ${tab === opt.id ? 'active' : ''}`,
            'data-focusable': 'true',
            onclick: () => {
              tab = opt.id;
              renderTabs();
              renderBody();
            },
          },
          opt.label,
        ),
      );
    }
  }

  function renderBody() {
    clear(body);
    if (tab === 'favorites') {
      if (!favorites.length) {
        body.appendChild(
          emptyState('No favorites yet', 'Select Favorite on any movie, series or music video to save it here.', {
            label: 'Browse movies',
            onClick: () => router.navigate('movies'),
          }),
        );
        return;
      }
      const grid = h('div', { class: 'media-grid', 'data-focus-row': 'true' });
      for (const item of favorites) {
        grid.appendChild(
          mediaCard(item, {
            badge: item.kind === 'series' ? 'Series' : item.kind === 'musicvideo' ? 'Music' : 'Movie',
            onSelect: () => router.navigate('detail', { id: item.id }),
          }),
        );
      }
      body.appendChild(grid);
      return;
    }

    if (!history.length) {
      body.appendChild(emptyState('Nothing watched yet', 'Playback progress is stored on this device.', { label: 'Go home', onClick: () => router.navigate('home') }));
      return;
    }

    const list = h('div', { class: 'episode-list', 'data-focus-row': 'true' });
    for (const entry of history) {
      const progress = entry.durationMs ? ratio(entry.positionMs, entry.durationMs) : 0;
      list.appendChild(
        h(
          'div',
          { style: { display: 'flex', gap: '12px', alignItems: 'stretch' } },
          h(
            'button',
            {
              class: 'episode-row',
              'data-focusable': 'true',
              style: { flex: '1 1 auto' },
              onclick: () => router.navigate('player', { id: entry.id, t: Math.floor(entry.positionMs / 1000) }),
            },
            h(
              'span',
              { class: 'episode-num' },
              icon(entry.completed ? 'check' : 'play'),
            ),
            h(
              'div',
              { class: 'episode-body' },
              h('h3', { text: entry.media?.name || entry.media?.title || 'Unknown' }),
              h('p', {
                text: entry.completed
                  ? 'Completed'
                  : `${Math.floor(entry.positionMs / 60000)} min of ${Math.max(1, Math.round(entry.durationMs / 60000))} min · ${new Date(
                      entry.updatedAt,
                    ).toLocaleDateString()}`,
              }),
              h('div', { class: 'card-progress', style: { position: 'relative', left: 0, right: 0, bottom: 0, marginTop: '8px' } }, h('span', { style: { width: `${progress * 100}%` } })),
            ),
            h('span', { class: 'episode-progress', text: `${Math.round(progress * 100)}%` }),
          ),
          h(
            'button',
            {
              class: 'btn ghost small',
              'data-focusable': 'true',
              'aria-label': 'Remove from history',
              onclick: async () => {
                await removeHistory(entry.id);
                entry.removed = true;
                showToast('Removed from history');
              },
            },
            icon('close'),
          ),
        ),
      );
    }
    body.appendChild(list);

    body.appendChild(
      h(
        'div',
        { style: { marginTop: '20px' } },
        h(
          'button',
          {
            class: 'btn danger',
            'data-focusable': 'true',
            onclick: async () => {
              const ok = await confirmDialog({
                title: 'Clear watch history?',
                message: 'This removes all local playback progress. Favorites are kept.',
                confirmLabel: 'Clear history',
                danger: true,
              });
              if (!ok) return;
              await clearHistory();
              history.length = 0;
              renderTabs();
              renderBody();
              showToast('Watch history cleared');
            },
          },
          icon('trash'),
          'Clear watch history',
        ),
      ),
    );
  }

  renderTabs();
  renderBody();

  return { el: shell.el, destroy: () => shell.destroy?.() };
}
