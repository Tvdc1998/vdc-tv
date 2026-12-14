/* ------------------------------------------------------------------
   Universal search across movies, series and music videos
------------------------------------------------------------------ */

import { allMusicVideos, allMovies, allSeries, jellyfinClientFor } from '../../data/catalog.js';
import { filterBlocked } from '../../data/merge.js';
import { router } from '../../core/router.js';
import { prefs } from '../../core/storage.js';
import { clear, debounce, h, normalizeTitle } from '../../core/util.js';
import { icon, mediaCard, screenShell } from '../components.js';
import { loadCatalog } from '../../state.js';

function parental() {
  return {
    enabled: prefs.get('parentalEnabled'),
    parentalHideAdult: prefs.get('parentalHideAdult'),
  };
}

function badgeFor(item) {
  if (item.kind === 'series') return 'Series';
  if (item.kind === 'musicvideo') return 'Music';
  return 'Movie';
}

function categoryOf(item) {
  return [item.group, item.name, ...(item.genres || [])].filter(Boolean).join(' ');
}

export async function searchScreen(params) {
  const shell = screenShell({ active: 'search', title: 'Search', subtitle: 'Find movies, series and music videos in your library' });
  const catalog = await loadCatalog();

  const movies = filterBlocked(allMovies(catalog), parental(), categoryOf);
  const series = filterBlocked(allSeries(catalog), parental(), categoryOf);
  const musicVideos = filterBlocked(allMusicVideos(catalog), parental(), categoryOf);

  const results = h('div', { style: { paddingBottom: '60px' } });

  const input = h('input', {
    type: 'search',
    placeholder: 'Search titles, artists, genres…',
    value: params?.q || '',
    'data-focusable': 'true',
    'data-autofocus': 'true',
    autocomplete: 'off',
    spellcheck: 'false',
  });

  const bar = h('div', { class: 'search-bar' }, icon('search'), input);
  shell.content.append(bar, results);

  let serverTimeout = null;

  function localMatches(term) {
    const q = normalizeTitle(term);
    if (!q) return { movies: [], series: [], musicVideos: [] };
    const match = (item) => {
      const hay = normalizeTitle(
        `${item.name || item.title || ''} ${item.group || ''} ${item.albumArtist || ''} ${(item.artists || []).join(' ')} ${(item.genres || []).join(' ')}`,
      );
      return hay.includes(q);
    };
    return {
      movies: movies.filter(match).slice(0, 30),
      series: series.filter(match).slice(0, 30),
      musicVideos: musicVideos.filter(match).slice(0, 24),
    };
  }

  function render(term) {
    clear(results);
    if (!term.trim()) {
      results.appendChild(
        h(
          'div',
          { class: 'empty-state' },
          icon('search'),
          h('h2', { text: 'Search your library' }),
          h('p', { text: 'Type a movie title, series, artist or genre. Results update as you type.' }),
        ),
      );
      return;
    }

    const local = localMatches(term);
    const combined = [...local.movies, ...local.series, ...local.musicVideos];
    let found = combined.length;

    if (combined.length) {
      results.appendChild(
        h(
          'div',
          { class: 'media-row' },
          h('div', { class: 'row-head' }, h('h2', { text: `In your library · ${combined.length}` })),
          h(
            'div',
            { class: 'media-grid', 'data-focus-row': 'true' },
            ...combined.map((item) =>
              mediaCard(item, {
                badge: badgeFor(item),
                subtitle: item.albumArtist || item.artists?.join(', ') || undefined,
                onSelect: () => router.navigate('detail', { id: item.id }),
              }),
            ),
          ),
        ),
      );
    }

    const serverResults = h('div');
    results.appendChild(serverResults);

    const jellyfinSources = (catalog?.sourceConfigs || []).filter((s) => s.type === 'jellyfin');
    if (jellyfinSources.length) {
      clearTimeout(serverTimeout);
      serverTimeout = setTimeout(async () => {
        const blocks = [];
        for (const source of jellyfinSources) {
          try {
            const client = await jellyfinClientFor(source.id);
            const items = await client.search(term, 30);
            if (!items.length) continue;
            const { normalizeJellyfinItem } = await import('../../api/jellyfin.js');
            blocks.push(...items.map((item) => normalizeJellyfinItem(item, client, { id: source.id, name: source.name })));
          } catch (err) {
            console.warn('[search] Jellyfin search failed', err);
          }
        }
        if (!blocks.length) return;
        found += blocks.length;
        serverResults.appendChild(
          h(
            'div',
            { class: 'media-row' },
            h('div', { class: 'row-head' }, h('h2', { text: `From your server · ${blocks.length}` })),
            h(
              'div',
              { class: 'media-grid', 'data-focus-row': 'true' },
              ...blocks.map((item) =>
                mediaCard(item, {
                  badge: badgeFor(item),
                  onSelect: () => router.navigate('detail', { id: item.id }),
                }),
              ),
            ),
          ),
        );
      }, 350);
    }

    if (!found) {
      results.appendChild(
        h(
          'div',
          { class: 'empty-state' },
          icon('search'),
          h('h2', { text: `No results for “${term}”` }),
          h('p', { text: 'Try a different spelling, an artist name, or a genre.' }),
        ),
      );
    }
  }

  const debouncedRender = debounce((value) => {
    render(value);
    const url = new URL(window.location.href);
    if (value) url.hash = `#/search?q=${encodeURIComponent(value)}`;
    else url.hash = '#/search';
    window.history.replaceState(null, '', url);
  }, 220);

  input.addEventListener('input', () => debouncedRender(input.value));
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      debouncedRender(input.value);
    }
  });
  requestAnimationFrame(() => {
    input.focus();
    const rect = input.getBoundingClientRect();
    // Only scroll if the input is off-screen.
    if (rect.bottom > window.innerHeight - 40) input.scrollIntoView({ block: 'center', behavior: 'auto' });
    render(input.value || '');
  });

  return { el: shell.el, destroy: () => shell.destroy?.() };
}
