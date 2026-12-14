/* ------------------------------------------------------------------
   Home: hero, Jellyfin libraries, resume, Next Up and catalog rows
------------------------------------------------------------------ */

import { favoriteIds, loadCatalog, loadUserState, totalCounts } from '../../state.js';
import { allMovies, allMusicVideos, allSeries, refreshJellyfinUserRows } from '../../data/catalog.js';
import { filterBlocked } from '../../data/merge.js';
import { router } from '../../core/router.js';
import { collectAvailableGenres, getProfileGenres, getSources, prefs } from '../../core/storage.js';
import { clear, formatRuntime, h } from '../../core/util.js';
import {
  emptyState,
  icon,
  loadingView,
  mediaRow,
  posterBackground,
  screenShell,
  showToast,
} from '../components.js';

const LIBRARY_META = {
  movies: { route: 'movies', label: 'Movies', icon: 'movie' },
  tvshows: { route: 'series', label: 'Series', icon: 'series' },
  musicvideos: { route: 'music', label: 'Music Videos', icon: 'music' },
};

function parental() {
  return {
    enabled: prefs.get('parentalEnabled'),
    parentalHideAdult: prefs.get('parentalHideAdult'),
  };
}

function categoryOf(item) {
  return [item.group, item.name, ...(item.genres || [])].filter(Boolean).join(' ');
}

/**
 * Continue watching / Next up land on the season screen for episodes (the episode
 * list with the current season selected) rather than the standalone episode detail.
 */
function openPlayableDetail(item) {
  if (item?.kind === 'episode' && item.seriesId) {
    const params = { id: `jf_${item.seriesId}` };
    if (item.seasonId) params.seasonId = item.seasonId;
    // The season screen focuses this episode and offers a direct Continue action.
    params.targetEpisodeId = item.id;
    router.navigate('detail', params);
    return;
  }
  router.navigate('detail', { id: item.id });
}

function positionTicks(item) {
  return item?.userData?.PlaybackPositionTicks || item?.playbackPositionTicks || 0;
}

function resumePositionMs(item) {
  return Math.max(0, positionTicks(item) / 10_000);
}

function resumeProgress(item) {
  const total = item?.runtimeTicks || 0;
  const pos = positionTicks(item);
  if (!total || !pos) return 0;
  return Math.min(1, pos / total);
}

function minutesLeft(item) {
  const total = item?.runtimeTicks || 0;
  const pos = positionTicks(item);
  if (!total) return 'Resume';
  return `${Math.max(1, Math.round((total - pos) / 600_000_000))} min left`;
}

function episodeLabel(item) {
  const code = item.season ? `S${String(item.season).padStart(2, '0')}E${String(item.episode || 1).padStart(2, '0')}` : '';
  return [item.seriesName, code, item.group].filter(Boolean).join('  ·  ');
}

function continueWatchingSubtitle(item) {
  const remaining = minutesLeft(item);
  if (item?.kind === 'episode' || item?.seriesName) {
    const code = item.season ? `S${String(item.season).padStart(2, '0')}E${String(item.episode || 1).padStart(2, '0')}` : '';
    const seriesLine = [item.seriesName, code].filter(Boolean).join(' · ');
    return seriesLine ? [seriesLine, remaining] : remaining;
  }
  return remaining;
}

function isHeroEligible(item) {
  if (!item) return false;
  if (item.jellyfinType) {
    return item.jellyfinType === 'Series' || item.jellyfinType === 'Movie';
  }
  return item.kind === 'series' || item.kind === 'movie';
}

function heroItemsFor(catalog, { movies = [], series = [] } = {}) {
  const resumeIds = new Set((catalog?.jellyfin?.resume || []).map((r) => r.id));
  const eligible = (list) =>
    list.filter((item) => isHeroEligible(item) && !resumeIds.has(item.id) && (item.backdrop || item.logo));

  const scoreSort = (a, b) => {
    const aArt = a.hasBackdrop ? 1 : 0;
    const bArt = b.hasBackdrop ? 1 : 0;
    if (bArt !== aArt) return bArt - aArt;
    return (b.rating || 0) - (a.rating || 0) || (b.year || 0) - (a.year || 0);
  };

  const recLatest = eligible(catalog?.jellyfin?.latest || []).map((item) => ({
    item,
    label: item.kind === 'series' ? 'Recommended series' : 'Recommended movie',
  }));
  const recMovies = eligible(movies)
    .slice()
    .sort(scoreSort)
    .map((item) => ({ item, label: 'Recommended movie' }));
  const recSeries = eligible(series)
    .slice()
    .sort(scoreSort)
    .map((item) => ({ item, label: 'Recommended series' }));

  const seen = new Set();
  const picked = [];
  const pushUnique = (entry) => {
    if (!entry || seen.has(entry.item.id)) return;
    seen.add(entry.item.id);
    picked.push(entry);
  };

  // Interleave latest, top movies, and top series for a balanced showcase.
  const maxLen = Math.max(recLatest.length, recMovies.length, recSeries.length);
  for (let i = 0; i < maxLen && picked.length < 8; i++) {
    if (recMovies[i]) pushUnique(recMovies[i]);
    if (picked.length < 8 && recSeries[i]) pushUnique(recSeries[i]);
    if (picked.length < 8 && recLatest[i]) pushUnique(recLatest[i]);
  }
  return picked;
}

function heroBlock(heroItems) {
  let index = 0;
  let current = heroItems[0];

  const bgImgEl = h('img', {
    class: 'hero-bg-img hidden',
    alt: '',
    decoding: 'async',
    onerror: () => {
      bgImgEl.classList.add('hidden');
      bgImgEl.removeAttribute('src');
      bgEl.style.background = posterBackground(current.item);
    },
  });
  const bgEl = h('div', { class: 'hero-bg' }, bgImgEl);
  const kickerIcon = h('span', { class: 'hero-kicker-icon' });
  const kickerText = h('span', { class: 'hero-kicker-text' });
  const titleEl = h('h1', { class: 'hero-title' });
  const metaEl = h('div', { class: 'hero-meta' });
  const plotEl = h('p', { class: 'hero-plot' });
  const playBtn = h(
    'button',
    {
      class: 'btn primary',
      'data-focusable': 'true',
      'data-autofocus': 'true',
      onclick: () => {
        if (current.item.kind === 'series') {
          router.navigate('detail', { id: current.item.id });
          return;
        }
        router.navigate('player', { id: current.item.id });
      },
    },
    icon('play'),
    h('span', { text: 'Play' }),
  );
  const detailsBtn = h(
    'button',
    {
      class: 'btn',
      'data-focusable': 'true',
      onclick: () => router.navigate('detail', { id: current.item.id }),
    },
    icon('info'),
    'Details',
  );

  const dotsWrap = h('div', { class: 'hero-dots', 'data-focus-row': 'true' });
  const counterEl = h('span', { class: 'hero-counter' });

  const renderSlide = (nextIndex) => {
    index = (nextIndex + heroItems.length) % heroItems.length;
    current = heroItems[index];
    const { item, label } = current;
    const bg = item.backdrop || item.thumb || item.logo;
    if (bg) {
      bgEl.style.background = '';
      bgImgEl.src = bg;
      bgImgEl.classList.remove('hidden');
    } else {
      bgImgEl.classList.add('hidden');
      bgImgEl.removeAttribute('src');
      bgEl.style.background = posterBackground(item);
    }

    kickerIcon.replaceChildren(icon(item.kind === 'series' ? 'series' : 'movie'));
    kickerText.textContent = label;
    titleEl.textContent = item.name || item.title || 'Untitled';

    const meta = [
      item.year,
      item.rating ? `★ ${item.rating}` : '',
      item.runtimeMinutes ? formatRuntime(item.runtimeMinutes) : '',
      item.group,
    ].filter(Boolean);
    metaEl.replaceChildren(
      ...meta.flatMap((part, i) =>
        i ? [h('span', { class: 'dot' }), h('span', { text: String(part) })] : [h('span', { text: String(part) })],
      ),
    );

    if (item.plot) {
      plotEl.textContent = item.plot;
      plotEl.classList.remove('hidden');
    } else {
      plotEl.textContent = '';
      plotEl.classList.add('hidden');
    }

    playBtn.replaceChildren(icon('play'), item.kind === 'series' ? 'View episodes' : 'Play');

    if (heroItems.length > 1) {
      counterEl.textContent = `${index + 1} / ${heroItems.length}`;
      dotsWrap.replaceChildren(
        ...heroItems.map((entry, idx) =>
          h('button', {
            class: `hero-dot ${idx === index ? 'active' : ''}`,
            'data-focusable': 'true',
            'aria-label': `Show ${entry.item.name || entry.item.title || `item ${idx + 1}`}`,
            onclick: () => renderSlide(idx),
          }),
        ),
      );
    }
  };

  const prevBtn =
    heroItems.length > 1
      ? h(
          'button',
          {
            class: 'hero-arrow prev',
            'data-focusable': 'true',
            'aria-label': 'Previous recommended title',
            onclick: () => renderSlide(index - 1),
          },
          icon('chevron'),
        )
      : null;

  const nextBtn =
    heroItems.length > 1
      ? h(
          'button',
          {
            class: 'hero-arrow next',
            'data-focusable': 'true',
            'aria-label': 'Next recommended title',
            onclick: () => renderSlide(index + 1),
          },
          icon('chevron'),
        )
      : null;

  const hero = h(
    'section',
    { class: 'hero' },
    bgEl,
    prevBtn,
    nextBtn,
    h(
      'div',
      { class: 'hero-inner' },
      h('div', { class: 'hero-kicker' }, kickerIcon, kickerText),
      titleEl,
      metaEl,
      plotEl,
      h('div', { class: 'hero-actions', 'data-focus-row': 'true' }, playBtn, detailsBtn),
    ),
    heroItems.length > 1 ? h('div', { class: 'hero-pager' }, dotsWrap, counterEl) : null,
  );

  // Horizontal touch/pointer swipe & trackpad wheel support.
  if (heroItems.length > 1) {
    let startX = null;
    let startY = null;
    let wheelLock = false;

    hero.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      startX = e.clientX;
      startY = e.clientY;
    });
    hero.addEventListener('pointerup', (e) => {
      if (startX === null) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      startX = null;
      startY = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
        renderSlide(dx < 0 ? index + 1 : index - 1);
      }
    });
    hero.addEventListener(
      'wheel',
      (e) => {
        if (wheelLock || Math.abs(e.deltaX) < 28 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
        wheelLock = true;
        renderSlide(e.deltaX > 0 ? index + 1 : index - 1);
        setTimeout(() => {
          wheelLock = false;
        }, 350);
      },
      { passive: true },
    );
  }

  renderSlide(0);

  let timer = null;
  if (heroItems.length > 1 && !prefs.get('reducedMotion')) {
    timer = setInterval(() => {
      if (!hero.isConnected) return;
      if (hero.contains(document.activeElement)) return;
      renderSlide(index + 1);
    }, 8000);
  }

  return {
    el: hero,
    destroy: () => {
      if (timer) clearInterval(timer);
    },
  };
}

function libraryTiles(catalog, counts) {
  const tiles = new Map();
  for (const view of catalog?.jellyfin?.views || []) {
    const meta = LIBRARY_META[view.type];
    if (!meta) continue;
    tiles.set(meta.route, {
      ...meta,
      name: view.name || meta.label,
      image: view.image || '',
      count: counts[meta.route] || 0,
    });
  }

  // Servers that hide Views (or a stale cache) still get useful tiles.
  if (!tiles.size) {
    for (const meta of Object.values(LIBRARY_META)) {
      const count = counts[meta.route] || 0;
      if (count) tiles.set(meta.route, { ...meta, name: meta.label, image: '', count });
    }
  }
  return [...tiles.values()];
}

function libraryCount(tile) {
  if (!tile.count) return 'Browse your library';
  if (tile.route === 'movies') return `${tile.count} movie${tile.count === 1 ? '' : 's'}`;
  if (tile.route === 'series') return `${tile.count} series`;
  return `${tile.count} music video${tile.count === 1 ? '' : 's'}`;
}

function libraryTile(tile) {
  return h(
    'button',
    {
      class: 'library-tile',
      'data-focusable': 'true',
      onclick: () => router.navigate(tile.route),
    },
    tile.image
      ? h('img', {
          class: 'library-tile-art',
          src: tile.image,
          alt: '',
          loading: 'lazy',
          onerror: (e) => e.target.remove(),
        })
      : null,
    h('div', { class: 'library-tile-icon' }, icon(tile.icon)),
    h(
      'div',
      { class: 'library-tile-copy' },
      h('h3', { text: tile.name }),
      h('p', { text: libraryCount(tile) }),
    ),
  );
}

export async function homeScreen() {
  const shell = screenShell({ active: 'home' });
  shell.content.appendChild(loadingView('Loading your library…'));

  let catalog;
  try {
    catalog = await loadCatalog();
    await loadUserState();
    // Resume/Next Up must come from Jellyfin every time Home is opened so
    // playback on other devices is reflected immediately.
    await refreshJellyfinUserRows(catalog);
  } catch (err) {
    shell.content.innerHTML = '';
    shell.content.appendChild(
      emptyState('Could not load your library', err.message || String(err), {
        label: 'Manage sources',
        onClick: () => router.navigate('sources'),
      }),
    );
    return shell;
  }

  const favorites = favoriteIds();
  const blocked = (list) => filterBlocked(list, parental(), categoryOf);
  const movies = blocked(allMovies(catalog));
  const series = blocked(allSeries(catalog));
  const musicVideos = blocked(allMusicVideos(catalog));
  const counts = totalCounts(catalog);

  // Continue watching is Jellyfin Resume only — no local or demo fallback.
  const resumeItems = (catalog?.jellyfin?.resume || []).map((item) => ({
    ...item,
    _positionMs: resumePositionMs(item),
    _progress: resumeProgress(item),
  }));
  const resumeIds = new Set(resumeItems.map((item) => item.id));
  const nextUp = (catalog?.jellyfin?.nextUp || []).filter((item) => !resumeIds.has(item.id));

  shell.content.innerHTML = '';

  const heroItems = heroItemsFor(catalog, { movies, series });
  const heroCtrl = heroItems.length ? heroBlock(heroItems) : null;
  if (heroCtrl) shell.content.appendChild(heroCtrl.el);

  // Active profile Library tiles + Genre rows
  const sources = await getSources().catch(() => []);
  const activeProfile = prefs.get('activeProfile');
  const activeUserId = sources.find((s) => s.type === 'jellyfin')?.userId || activeProfile?.userId || 'default';
  const allLibraryItems = [...movies, ...series, ...musicVideos];
  const availableGenres = collectAvailableGenres(catalog);
  const feedEl = h('div', { class: 'home-feed' });
  shell.content.append(feedEl);

  const tiles = libraryTiles(catalog, {
    movies: movies.length,
    series: series.length,
    music: musicVideos.length,
  });

  function matchesGenre(item, genre) {
    const target = String(genre || '').trim().toLocaleLowerCase();
    if (!target) return false;
    return (item.genres || []).some((g) => String(g || '').trim().toLocaleLowerCase() === target);
  }

  function renderFeed() {
    clear(feedEl);

    // My Media / Library tiles
    if (tiles.length) {
      feedEl.appendChild(
        h(
          'section',
          { class: 'library-row', 'data-focus-row': 'true' },
          h('div', { class: 'row-head' }, h('h2', { text: 'My Media' })),
          h('div', { class: 'library-tiles' }, ...tiles.map(libraryTile)),
        ),
      );
    }

    // Continue watching (GET /Users/{userId}/Items/Resume)
    if (prefs.get('homeContinueWatching') && resumeItems.length) {
      feedEl.appendChild(
        mediaRow({
          title: 'Continue watching',
          items: resumeItems,
          wide: true,
          progressFn: (item) => item._progress,
          subtitleFn: continueWatchingSubtitle,
          onSelect: (item) => {
            // Match the season view: open the season screen first, then let the user
            // choose an episode (or press Play inside it).
            openPlayableDetail(item);
          },
        }),
      );
    }

    // Next up (GET /Shows/NextUp)
    if (prefs.get('homeNextUp') && nextUp.length) {
      feedEl.appendChild(
        mediaRow({
          title: 'Next up',
          items: nextUp,
          wide: true,
          onSelect: (item) => openPlayableDetail(item),
          subtitleFn: episodeLabel,
        }),
      );
    }

    // Latest additions
    const latest = catalog?.jellyfin?.latest || [];
    if (prefs.get('homeLatest') && latest.length) {
      feedEl.appendChild(
        mediaRow({
          title: 'Recently added',
          items: latest,
          onSelect: (item) => router.navigate('detail', { id: item.id }),
        }),
      );
    }

    // Enabled Genre rows for the active profile
    const enabledGenres = getProfileGenres(activeUserId, availableGenres);
    const activeJf = sources.find((s) => s.type === 'jellyfin') || null;
    for (const genre of enabledGenres) {
      const matching = allLibraryItems.filter((item) => matchesGenre(item, genre));
      if (matching.length) {
        feedEl.appendChild(
          mediaRow({
            title: genre,
            items: matching,
            onSelect: (item) => router.navigate('detail', { id: item.id }),
          }),
        );
      } else if (activeJf?.server && activeJf?.token && activeJf?.userId) {
        // Fallback: query Jellyfin directly for this genre if cached catalog items lack genre tags.
        const placeholder = h('div', { class: 'genre-row-placeholder' });
        feedEl.appendChild(placeholder);
        Promise.all([import('../../api/jellyfin.js')])
          .then(async ([{ JellyfinClient, normalizeJellyfinItem }]) => {
            const client = new JellyfinClient({
              baseUrl: activeJf.server,
              token: activeJf.token,
              userId: activeJf.userId,
              sourceId: activeJf.id,
            });
            const raw = await client.getItems({
              genres: genre,
              includeItemTypes: 'Movie,Series,MusicVideo',
              recursive: true,
              limit: 24,
              sortBy: 'SortName',
            });
            const normalized = filterBlocked(
              (raw || []).map((it) => normalizeJellyfinItem(it, client, activeJf)),
              parental(),
              categoryOf,
            );
            if (!placeholder.isConnected) return;
            if (normalized.length) {
              const row = mediaRow({
                title: genre,
                items: normalized,
                onSelect: (item) => router.navigate('detail', { id: item.id }),
              });
              if (row) placeholder.replaceWith(row);
              else placeholder.remove();
            } else {
              placeholder.remove();
            }
          })
          .catch(() => placeholder.remove());
      }
    }

    // Music videos
    if (prefs.get('homeMusicVideos') && musicVideos.length) {
      feedEl.appendChild(
        mediaRow({
          title: 'Music videos',
          items: musicVideos,
          wide: true,
          moreRoute: 'music',
          onSelect: (item) => router.navigate('detail', { id: item.id }),
          subtitleFn: (i) => i.albumArtist || i.artists?.join(', ') || i.group,
        }),
      );
    }

    // Suggestions (favorites)
    if (prefs.get('homeSuggestions') && favorites.size) {
      const suggestions = [...movies, ...series, ...musicVideos].filter((i) => favorites.has(i.id));
      if (suggestions.length) {
        feedEl.appendChild(
          mediaRow({
            title: 'From your favorites',
            items: suggestions,
            onSelect: (item) => router.navigate('detail', { id: item.id }),
          }),
        );
      }
    }

    if (!movies.length && !series.length && !musicVideos.length && !nextUp.length && !latest.length) {
      feedEl.appendChild(
        emptyState(
          'Your library is empty',
          counts.sources
            ? 'Your Jellyfin server is connected, but no movies, series or music videos were found.'
            : 'Connect a Jellyfin server to browse your movies, series and music videos.',
          { label: counts.sources ? 'Manage sources' : 'Connect Jellyfin', onClick: () => router.navigate('sources') },
        ),
      );
    }
  }

  renderFeed();

  const onGenresChanged = () => {
    renderFeed();
  };
  window.addEventListener('vdc:genres-changed', onGenresChanged);

  // Footer status strip
  shell.content.appendChild(
    h(
      'div',
      { class: 'muted', style: { fontSize: '13px', padding: '20px 0 60px' } },
      h('span', {
        text: `${counts.movies} movies · ${counts.series} series · ${counts.musicVideos} music videos · ${counts.sources} source${
          counts.sources === 1 ? '' : 's'
        }${counts.errors ? ` · ${counts.errors} source error${counts.errors === 1 ? '' : 's'}` : ''}`,
      }),
    ),
  );

  if (counts.errors) {
    showToast(`${counts.errors} source${counts.errors === 1 ? '' : 's'} failed to load`, { type: 'error' });
  }

  return {
    ...shell,
    destroy: () => {
      window.removeEventListener('vdc:genres-changed', onGenresChanged);
      heroCtrl?.destroy?.();
      shell.destroy?.();
    },
  };
}
