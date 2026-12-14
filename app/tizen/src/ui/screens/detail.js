/* ------------------------------------------------------------------
   Detail screen for movies, series, episodes and music videos
------------------------------------------------------------------ */

import { jellyfinClientFor, allMusicVideos, allMovies, allSeries, refreshJellyfinUserRows } from '../../data/catalog.js';
import { isBackEvent, KEY, keyCode } from '../../core/keys.js';
import { focusManager } from '../../core/focus.js';
import { router } from '../../core/router.js';
import {
  getHistory,
  getSources,
  isFavorite as dbIsFavorite,
  toggleFavorite,
} from '../../core/storage.js';
import { normalizeJellyfinItem } from '../../api/jellyfin.js';
import { clear, formatRuntime, h } from '../../core/util.js';
import {
  emptyState,
  icon,
  loadingView,
  mediaCard,
  mediaRow,
  posterEl,
  screenShell,
  showModal,
  showToast,
} from '../components.js';
import { loadCatalog } from '../../state.js';

const lastSeasonFocusBySeries = new Map();
const FOCUSABLE_SEL = '[data-focusable]:not([disabled]):not([data-disabled="true"])';

function focusableChildren(container) {
  if (!container?.isConnected) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SEL));
}

function nearestHorizontally(candidates, fromEl) {
  if (!candidates.length) return null;
  if (!fromEl || candidates.length === 1) return candidates[0];
  const fromRect = fromEl.getBoundingClientRect();
  const fromX = fromRect.left + fromRect.width / 2;
  let best = candidates[0];
  let bestDx = Infinity;
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    const dx = Math.abs(r.left + r.width / 2 - fromX);
    if (dx < bestDx) {
      bestDx = dx;
      best = el;
    }
  }
  return best;
}

function hasVerticalNeighborInContainer(container, active, direction) {
  const activeRect = active.getBoundingClientRect();
  const activeY = activeRect.top + activeRect.height / 2;
  for (const el of focusableChildren(container)) {
    if (el === active) continue;
    const r = el.getBoundingClientRect();
    const dy = r.top + r.height / 2 - activeY;
    if (direction === 'down' && dy > 8) return true;
    if (direction === 'up' && dy < -8) return true;
  }
  return false;
}

function findItem(catalog, id) {
  return (
    allMovies(catalog).find((i) => i.id === id) ||
    allSeries(catalog).find((i) => i.id === id) ||
    allMusicVideos(catalog).find((i) => i.id === id) ||
    (catalog?.jellyfin?.nextUp || []).find((i) => i.id === id) ||
    (catalog?.jellyfin?.latest || []).find((i) => i.id === id) ||
    (catalog?.jellyfin?.resume || []).find((i) => i.id === id) ||
    null
  );
}

function metaLine(item) {
  return [
    item.year,
    item.rating ? `★ ${item.rating}` : '',
    item.runtimeMinutes ? formatRuntime(item.runtimeMinutes) : '',
    item.officialRating,
    item.albumArtist || item.artists?.join(', '),
  ].filter(Boolean);
}

function formatVersionBadges(ms) {
  const streams = ms?.MediaStreams || [];
  const video = streams.find((s) => s.Type === 'Video');
  const badges = [];
  if (video?.Height >= 2100 || video?.Width >= 3800) badges.push('4K');
  else if (video?.Height >= 1000 || video?.Width >= 1900) badges.push('1080p');
  else if (video?.Height >= 700 || video?.Width >= 1200) badges.push('720p');
  if (video?.VideoDoViTitle) badges.push('DV');
  else if (video?.VideoRangeType && video.VideoRangeType !== 'SDR') badges.push('HDR');
  if (video?.Codec) {
    const codec = String(video.Codec).toUpperCase();
    badges.push(codec === 'H264' ? 'H.264' : codec);
  }
  return badges;
}

function extractVersions(fullItem, fallbackItem) {
  const sources = fullItem?.MediaSources || [];
  return sources.map((ms, i) => {
    const rawName = ms.Name || ms.Path?.split(/[\\/]/).pop() || `Version ${i + 1}`;
    return {
      id: ms.Id,
      itemId: ms.ItemId || fallbackItem.jellyfinId,
      name: rawName,
      badges: formatVersionBadges(ms),
      container: String(ms.Container || '').toUpperCase(),
    };
  });
}

function syncCatalogPlayed(catalog, jellyfinId, played) {
  if (!catalog?.jellyfin) return;
  const lists = [
    catalog.jellyfin.movies,
    catalog.jellyfin.series,
    catalog.jellyfin.musicVideos,
    catalog.jellyfin.resume,
    catalog.jellyfin.nextUp,
    catalog.jellyfin.latest,
  ];
  for (const list of lists) {
    for (const entry of list || []) {
      if (entry.jellyfinId === jellyfinId) {
        entry.played = played;
        entry.userData = { ...(entry.userData || {}), Played: played };
        if (played) entry.playbackPositionTicks = 0;
      }
    }
  }
}

export async function detailScreen(params) {
  const shell = screenShell({ active: 'detail' });
  shell.content.appendChild(loadingView('Loading details…'));

  const catalog = await loadCatalog();
  let item = findItem(catalog, params?.id);

  // Episodes opened from a season screen are fetched on demand, so they are not
  // necessarily present in the cached catalog rows. Resolve them from Jellyfin.
  if (!item && String(params?.id || '').startsWith('jf_')) {
    try {
      const sources = await getSources();
      for (const source of sources.filter((s) => s.type === 'jellyfin')) {
        try {
          const client = await jellyfinClientFor(source.id);
          const raw = await client.getItem(params.id.slice(3));
          if (raw?.Id) {
            item = normalizeJellyfinItem(raw, client, source);
            break;
          }
        } catch {
          /* try the next source */
        }
      }
    } catch (err) {
      console.warn('[detail] item lookup failed', err);
    }
  }

  if (!item) {
    shell.content.innerHTML = '';
    shell.content.appendChild(
      emptyState('Item not found', 'This item is no longer in your library.', {
        label: 'Back home',
        onClick: () => router.navigate('home'),
      }),
    );
    return shell;
  }

  // Live channel detail used to live here; this build is Jellyfin-only.

  const isSeries = item.kind === 'series';
  const isEpisode = item.kind === 'episode';
  const isMusicVideo = item.kind === 'musicvideo';
  const isMovie = item.kind === 'movie';
  const activeSeasonId = isSeries && params?.seasonId ? String(params.seasonId) : '';
  const history = await getHistory();
  const entry = history.find((e) => e.id === item.id);

  let jfClient = null;
  let fullItem = null;
  if (item.id.startsWith('jf_') && item.sourceId) {
    try {
      jfClient = await jellyfinClientFor(item.sourceId);
      fullItem = await jfClient.getItem(item.jellyfinId);
      if (fullItem?.UserData) {
        item.userData = fullItem.UserData;
        item.played = Boolean(fullItem.UserData.Played);
        item.playbackPositionTicks = fullItem.UserData.PlaybackPositionTicks || 0;
      }
    } catch (err) {
      console.warn('[detail] live item fetch failed', err);
    }
  }

  const versions = isMovie ? extractVersions(fullItem, item) : [];
  let selectedVersion = versions[0] || null;

  const serverResumeMs = item.playbackPositionTicks ? item.playbackPositionTicks / 10_000 : 0;
  let favorite = await dbIsFavorite(item.id);
  let watched = Boolean(item.played);

  shell.content.innerHTML = '';

  /* ------------------------------ hero ------------------------------ */
  const details = h('div', { class: 'detail-info' });

  const playButton = h(
    'button',
    { class: 'btn primary', 'data-focusable': 'true', 'data-autofocus': 'true', onclick: () => play(item, entry) },
    icon('play'),
    isSeries ? 'Play first episode' : serverResumeMs > 30_000 || entry?.positionMs > 30_000 ? 'Resume' : 'Play',
  );

  let versionButton = null;
  function updateVersionButton() {
    if (!versionButton || !selectedVersion) return;
    const badgeText = selectedVersion.badges.slice(0, 2).join(' · ');
    versionButton.replaceChildren(
      icon('film'),
      h('span', { class: 'version-btn-label', text: `Version: ${selectedVersion.name}` }),
      badgeText ? h('span', { class: 'pill accent', text: badgeText }) : null,
      icon('chevron'),
    );
  }

  function openVersionPicker() {
    const body = h('div', { class: 'sub-list', 'data-focus-row': 'true' });
    for (const version of versions) {
      const active = selectedVersion?.id === version.id;
      const meta = [version.container, ...version.badges].filter(Boolean).join(' · ');
      body.appendChild(
        h(
          'button',
          {
            class: `sub-row ${active ? 'active' : ''}`,
            'data-focusable': 'true',
            'data-autofocus': active ? 'true' : null,
            onclick: () => {
              selectedVersion = version;
              updateVersionButton();
              closeModal();
              showToast(`Selected version: ${version.name}`);
            },
          },
          h('span', { class: 'sub-lang', text: version.badges[0] || version.container || 'VER' }),
          h(
            'div',
            { class: 'sub-row-main' },
            h('h4', { text: version.name }),
            meta ? h('p', { text: meta }) : null,
          ),
          active ? h('span', { class: 'pill accent', text: 'Selected ✓' }) : null,
        ),
      );
    }
    const modal = showModal({
      title: 'Select Version',
      subtitle: item.name || item.title,
      body,
      width: '680px',
    });
    function closeModal() {
      modal.close();
    }
  }

  if (versions.length > 1) {
    versionButton = h('button', {
      class: 'btn version-btn',
      'data-focusable': 'true',
      onclick: openVersionPicker,
    });
    updateVersionButton();
  }

  const watchedButton = h('button', {
    class: `btn ${watched ? 'watched-active' : ''}`,
    'data-focusable': 'true',
    onclick: () => toggleItemWatched(),
  });

  function updateWatchedButton() {
    watchedButton.className = `btn ${watched ? 'watched-active' : ''}`;
    watchedButton.replaceChildren(icon('check'), watched ? 'Watched ✓' : 'Mark as Watched');
  }
  updateWatchedButton();

  let refreshEpisodeUI = null;

  async function toggleItemWatched(forceState) {
    const nextPlayed = typeof forceState === 'boolean' ? forceState : !watched;
    try {
      const client = jfClient || (item.sourceId ? await jellyfinClientFor(item.sourceId) : null);
      if (!client) throw new Error('Jellyfin client unavailable');
      await client.setPlayed(item.jellyfinId, nextPlayed);
      watched = nextPlayed;
      item.played = nextPlayed;
      item.userData = { ...(item.userData || {}), Played: nextPlayed };
      if (nextPlayed) item.playbackPositionTicks = 0;
      syncCatalogPlayed(catalog, item.jellyfinId, nextPlayed);
      if (isSeries && item._episodes?.length) {
        for (const ep of item._episodes) {
          ep.played = nextPlayed;
          ep.userData = { ...(ep.userData || {}), Played: nextPlayed };
          if (nextPlayed) ep.playbackPositionTicks = 0;
        }
        refreshEpisodeUI?.();
      }
      updateWatchedButton();
      if (!isSeries) {
        const resumeNow = item.playbackPositionTicks ? item.playbackPositionTicks / 10_000 : 0;
        playButton.replaceChildren(icon('play'), resumeNow > 30_000 ? 'Resume' : 'Play');
      }
      refreshJellyfinUserRows(catalog).catch(() => {});
      showToast(nextPlayed ? 'Marked as watched' : 'Marked as unwatched');
    } catch (err) {
      console.warn('[detail] toggle watched failed', err);
      showToast(`Could not update watched status: ${err.message}`, { type: 'error' });
    }
  }

  const favButton = h(
    'button',
    {
      class: `btn ${favorite ? 'primary' : ''}`,
      'data-focusable': 'true',
      onclick: async () => {
        favorite = await toggleFavorite(item);
        favButton.className = `btn ${favorite ? 'primary' : ''}`;
        favButton.replaceChildren(icon(favorite ? 'check' : 'heart'), favorite ? 'Favorited' : 'Favorite');
        if (item.id.startsWith('jf_') && item.sourceId) {
          try {
            const client = jfClient || (await jellyfinClientFor(item.sourceId));
            await client.setFavorite(item.jellyfinId, favorite);
          } catch (err) {
            console.warn('[detail] server favorite failed', err);
          }
        }
        showToast(favorite ? 'Added to favorites' : 'Removed from favorites');
      },
    },
    icon(favorite ? 'check' : 'heart'),
    favorite ? 'Favorited' : 'Favorite',
  );

  const editButton =
    (isMovie || isSeries || isMusicVideo) && item.id.startsWith('jf_')
      ? h(
          'button',
          {
            class: 'btn ghost',
            'data-focusable': 'true',
            'aria-label': 'Edit metadata and images',
            onclick: () => openEditModal(),
          },
          icon('pencil'),
          'Edit',
        )
      : null;

  const titleHeading = h('h1', { text: item.name || item.title });
  const plotPara = item.plot ? h('p', { class: 'detail-plot', text: item.plot }) : h('p', { class: 'detail-plot hidden', text: '' });

  const actionsRow = h(
    'div',
    { class: 'detail-actions', 'data-focus-row': 'true' },
    playButton,
    versionButton,
    watchedButton,
    favButton,
    editButton,
    h(
      'button',
      {
        class: 'btn ghost',
        'data-focusable': 'true',
        onclick: () => openSubtitleHelp(item),
      },
      icon('cc'),
      'Subtitles',
    ),
  );

  for (const node of [
    h('div', { class: 'hero-kicker' }, icon(isSeries ? 'series' : isMusicVideo ? 'music' : 'movie'), h('span', { text: item.sourceName || 'Library' })),
    titleHeading,
    h(
      'div',
      { class: 'detail-meta' },
      ...metaLine(item).flatMap((part, i) => (i ? [h('span', { class: 'dot' }), h('span', { text: String(part) })] : [h('span', { text: String(part) })])),
      item.group ? h('span', { class: 'pill', text: item.group }) : null,
    ),
    plotPara,
    item.genres?.length
      ? h(
          'div',
          { class: 'detail-meta', style: { marginBottom: '18px' } },
          ...item.genres.slice(0, 6).map((g) => h('span', { class: 'pill', text: g })),
        )
      : null,
    actionsRow,
  ]) {
    if (node) details.appendChild(node);
  }

  const poster = h('div', { class: 'detail-poster' });
  function renderHeroPoster(srcUrl) {
    clear(poster);
    if (srcUrl) {
      poster.style.background = '';
      poster.appendChild(
        h('img', {
          src: srcUrl,
          alt: '',
          onerror: (e) => {
            e.target.remove();
            poster.style.background = 'linear-gradient(150deg,#1b2430,#0b0d12)';
          },
        }),
      );
    } else {
      poster.style.background = 'linear-gradient(150deg,#1b2430,#0b0d12)';
      poster.appendChild(
        h('div', {
          class: 'poster-initials',
          style: { fontSize: '64px' },
          text: (item.name || '?').slice(0, 2).toUpperCase(),
        }),
      );
    }
  }
  renderHeroPoster(item.logo || item.backdrop);

  const heroBackdropEl = h('div', {
    class: `detail-backdrop ${item.backdrop ? '' : 'hidden'}`,
    style: item.backdrop ? { backgroundImage: `url("${item.backdrop}")` } : {},
  });

  const hero = h(
    'section',
    { class: 'detail-hero' },
    heroBackdropEl,
    poster,
    details,
  );
  shell.content.appendChild(hero);

  function updateHeroBackdrop(url) {
    if (!url) return;
    item.backdrop = url;
    heroBackdropEl.classList.remove('hidden');
    heroBackdropEl.style.backgroundImage = `url("${url}")`;
  }

  async function refreshItemFromServer({ bustCache = false } = {}) {
    try {
      const client = jfClient || (await jellyfinClientFor(item.sourceId));
      const freshRaw = await client.getItem(item.jellyfinId);
      fullItem = freshRaw;
      const { normalizeJellyfinItem } = await import('../../api/jellyfin.js');
      const normalized = normalizeJellyfinItem(freshRaw, client, { id: item.sourceId, name: item.sourceName });
      const stamp = bustCache ? `&_t=${Date.now()}` : '';
      Object.assign(item, {
        name: normalized.name,
        title: normalized.title,
        year: normalized.year,
        plot: normalized.plot,
        rating: normalized.rating,
        officialRating: normalized.officialRating,
        genres: normalized.genres,
        artists: normalized.artists,
        albumArtist: normalized.albumArtist,
        album: normalized.album,
        logo: normalized.logo ? `${normalized.logo}${stamp}` : '',
        thumb: normalized.thumb ? `${normalized.thumb}${stamp}` : '',
        backdrop: normalized.backdrop ? `${normalized.backdrop}${stamp}` : '',
        userData: normalized.userData,
        played: normalized.played,
      });
      titleHeading.textContent = item.name || item.title;
      if (item.plot) {
        plotPara.textContent = item.plot;
        plotPara.classList.remove('hidden');
      }
      renderHeroPoster(item.logo || item.backdrop);
      if (item.backdrop) updateHeroBackdrop(item.backdrop);
      for (const list of [
        catalog?.jellyfin?.movies,
        catalog?.jellyfin?.series,
        catalog?.jellyfin?.musicVideos,
        catalog?.jellyfin?.latest,
      ]) {
        const match = (list || []).find((entry) => entry.jellyfinId === item.jellyfinId);
        if (match) Object.assign(match, item);
      }
    } catch (err) {
      console.warn('[detail] refresh item failed', err);
    }
  }

  async function openEditModal() {
    const client = jfClient || (await jellyfinClientFor(item.sourceId));
    let activeTab = 'identify';
    let replaceAllImages = true;
    let selectedImageSlot = null;
    let imageCacheBust = 0;

    const tabsRow = h('div', { class: 'chip-row edit-modal-tabs', 'data-focus-row': 'true' });
    const panel = h('div', { class: 'edit-modal-panel' });
    const body = h('div', {}, tabsRow, panel);

    const modal = showModal({
      title: `Edit · ${item.name || item.title}`,
      subtitle: 'Identify metadata or pick artwork from Jellyfin remote providers',
      width: '940px',
      body,
      onClose: () => {
        document.removeEventListener('keydown', onModalKeyDown, true);
      },
    });

    function onModalKeyDown(event) {
      if (activeTab === 'images' && selectedImageSlot && isBackEvent(event)) {
        event.preventDefault();
        event.stopPropagation();
        selectedImageSlot = null;
        renderImagesPanel();
      }
    }
    document.addEventListener('keydown', onModalKeyDown, true);

    function renderTabs() {
      clear(tabsRow);
      for (const tab of [
        { id: 'identify', label: 'Identify' },
        { id: 'images', label: 'Images' },
      ]) {
        tabsRow.appendChild(
          h(
            'button',
            {
              class: `chip ${activeTab === tab.id ? 'active' : ''}`,
              'data-focusable': 'true',
              onclick: () => {
                activeTab = tab.id;
                renderTabs();
                renderPanel();
              },
            },
            tab.label,
          ),
        );
      }
    }

    function renderIdentifyPanel() {
      clear(panel);
      const nameInput = h('input', {
        class: 'text-input',
        value: item.name || item.title || '',
        placeholder: 'Title',
        'data-focusable': 'true',
      });
      const yearInput = h('input', {
        class: 'text-input',
        value: item.year ? String(item.year) : '',
        placeholder: 'Year',
        style: { width: '110px' },
        'data-focusable': 'true',
      });
      const tmdbInput = h('input', {
        class: 'text-input',
        value: fullItem?.ProviderIds?.Tmdb || '',
        placeholder: 'TMDB ID (optional)',
        'data-focusable': 'true',
      });
      const imdbInput = h('input', {
        class: 'text-input',
        value: fullItem?.ProviderIds?.Imdb || '',
        placeholder: 'IMDb ID (optional)',
        'data-focusable': 'true',
      });
      const tvdbInput = isSeries
        ? h('input', {
            class: 'text-input',
            value: fullItem?.ProviderIds?.Tvdb || '',
            placeholder: 'TVDB ID (optional)',
            'data-focusable': 'true',
          })
        : null;
      const mbInput = isMusicVideo
        ? h('input', {
            class: 'text-input',
            value: fullItem?.ProviderIds?.MusicBrainzTrack || fullItem?.ProviderIds?.Imvdb || '',
            placeholder: 'MusicBrainz / IMVDb ID',
            'data-focusable': 'true',
          })
        : null;
      const artistInput = isMusicVideo
        ? h('input', {
            class: 'text-input',
            value: (item.artists || []).join(', ') || item.albumArtist || '',
            placeholder: 'Artists (comma-separated)',
            'data-focusable': 'true',
          })
        : null;
      const overviewInput = h('input', {
        class: 'text-input',
        value: item.plot || '',
        placeholder: 'Overview / description (optional)',
        style: { flex: '1 1 100%' },
        'data-focusable': 'true',
      });

      const replaceBtn = h(
        'button',
        {
          class: `chip ${replaceAllImages ? 'active' : ''}`,
          'data-focusable': 'true',
          onclick: () => {
            replaceAllImages = !replaceAllImages;
            replaceBtn.className = `chip ${replaceAllImages ? 'active' : ''}`;
            replaceBtn.textContent = `Replace all images: ${replaceAllImages ? 'Yes' : 'No'}`;
          },
        },
        `Replace all images: ${replaceAllImages ? 'Yes' : 'No'}`,
      );

      const resultsEl = h('div', { class: 'identify-results' });
      const searchBtn = h(
        'button',
        {
          class: 'btn primary small',
          'data-focusable': 'true',
          onclick: () => runSearch(),
        },
        icon('search'),
        'Search',
      );
      const saveManualBtn = h(
        'button',
        {
          class: 'btn ghost small',
          'data-focusable': 'true',
          onclick: async () => {
            try {
              showToast('Saving metadata & syncing…');
              const artists = artistInput
                ? artistInput.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                : undefined;
              await client.updateItem(item.jellyfinId, {
                Name: nameInput.value.trim() || item.name,
                ProductionYear: yearInput.value ? Number(yearInput.value) || null : null,
                Overview: overviewInput.value.trim(),
                Artists: artists,
                ProviderIds: {
                  Tmdb: tmdbInput.value,
                  Imdb: imdbInput.value,
                  Tvdb: tvdbInput?.value,
                  Imvdb: mbInput?.value,
                },
              });
              await refreshItemFromServer({ bustCache: true });
              showToast('Metadata saved & synced');
              modal.close();
            } catch (err) {
              showToast(`Save failed: ${err.message}`, { type: 'error' });
            }
          },
        },
        icon('check'),
        'Save & Sync',
      );

      async function runSearch() {
        clear(resultsEl);
        resultsEl.appendChild(loadingView('Searching providers…'));
        try {
          const results = await client.remoteSearch({
            type: isSeries ? 'Series' : isMusicVideo ? 'MusicVideo' : 'Movie',
            name: nameInput.value,
            year: yearInput.value,
            providerIds: {
              Tmdb: tmdbInput.value,
              Imdb: imdbInput.value,
              Tvdb: tvdbInput?.value,
              Imvdb: mbInput?.value,
            },
          });
          clear(resultsEl);
          if (!results.length) {
            resultsEl.appendChild(
              h('p', {
                class: 'muted',
                text: isMusicVideo
                  ? 'No remote music video provider results found. Edit the fields above and press "Save & Sync" to update and link metadata directly.'
                  : 'No matching titles found. Adjust the fields above to search again or press "Save & Sync".',
              }),
            );
            return;
          }
          for (const match of results.slice(0, 20)) {
            resultsEl.appendChild(
              h(
                'button',
                {
                  class: 'identify-result',
                  'data-focusable': 'true',
                  onclick: async () => {
                    try {
                      showToast('Applying metadata…');
                      await client.applyRemoteSearch(item.jellyfinId, match, { replaceAllImages });
                      await refreshItemFromServer({ bustCache: true });
                      showToast(`Updated: ${match.Name || item.name}`);
                      modal.close();
                    } catch (err) {
                      showToast(`Apply failed: ${err.message}`, { type: 'error' });
                    }
                  },
                },
                match.ImageUrl
                  ? h('img', { class: 'identify-thumb', src: match.ImageUrl, alt: '', onerror: (e) => e.target.remove() })
                  : h('div', { class: 'identify-thumb placeholder' }, icon(isSeries ? 'series' : isMusicVideo ? 'music' : 'movie')),
                h(
                  'div',
                  { class: 'identify-copy' },
                  h('h4', { text: `${match.Name || 'Untitled'}${match.ProductionYear ? ` (${match.ProductionYear})` : ''}` }),
                  match.SearchProviderName ? h('span', { class: 'pill', text: match.SearchProviderName }) : null,
                  match.Overview ? h('p', { text: match.Overview }) : null,
                ),
                h('span', { class: 'pill accent', text: 'Apply' }),
              ),
            );
          }
        } catch (err) {
          clear(resultsEl);
          resultsEl.appendChild(h('div', { class: 'form-error', text: err.message || String(err) }));
        }
      }

      panel.append(
        h(
          'div',
          { class: 'identify-form', 'data-focus-row': 'true' },
          nameInput,
          yearInput,
          artistInput,
          tmdbInput,
          imdbInput,
          tvdbInput,
          mbInput,
          overviewInput,
          replaceBtn,
          searchBtn,
          saveManualBtn,
        ),
        resultsEl,
      );
    }

    function renderImagesPanel() {
      clear(panel);
      const categories = [
        { type: 'Primary', label: 'Poster' },
        { type: 'Thumb', label: 'Thumbnail' },
        { type: 'Logo', label: 'Logo' },
        { type: 'Backdrop', label: 'Backdrop' },
      ];

      function currentImageUrlFor(type) {
        const stamp = imageCacheBust ? `&_t=${imageCacheBust}` : '';
        if (type === 'Primary') {
          const tag = fullItem?.ImageTags?.Primary;
          return tag ? `${client.imageUrl(item.jellyfinId, 'Primary', { maxWidth: 600, tag })}${stamp}` : item.logo || '';
        }
        if (type === 'Thumb') {
          const tag = fullItem?.ImageTags?.Thumb;
          return tag ? `${client.imageUrl(item.jellyfinId, 'Thumb', { maxWidth: 800, tag })}${stamp}` : item.thumb || '';
        }
        if (type === 'Logo') {
          const tag = fullItem?.ImageTags?.Logo;
          return tag ? `${client.imageUrl(item.jellyfinId, 'Logo', { maxWidth: 800, tag })}${stamp}` : '';
        }
        if (type === 'Backdrop') {
          const tag = fullItem?.BackdropImageTags?.[0];
          return tag ? `${client.imageUrl(item.jellyfinId, 'Backdrop', { maxWidth: 1200, tag })}${stamp}` : '';
        }
        return '';
      }

      if (!selectedImageSlot) {
        const overviewGrid = h('div', { class: 'current-image-grid', 'data-focus-row': 'true' });
        for (const cat of categories) {
          const currentUrl = currentImageUrlFor(cat.type);
          overviewGrid.appendChild(
            h(
              'button',
              {
                class: `current-image-card type-${cat.type.toLowerCase()}`,
                'data-focusable': 'true',
                onclick: () => {
                  selectedImageSlot = cat.type;
                  renderImagesPanel();
                },
              },
              h(
                'div',
                { class: 'current-image-preview' },
                currentUrl
                  ? h('img', {
                      src: currentUrl,
                      alt: cat.label,
                      onerror: (e) => {
                        e.target.replaceWith(h('div', { class: 'current-image-empty', text: 'No image set' }));
                      },
                    })
                  : h('div', { class: 'current-image-empty', text: 'No image set' }),
              ),
              h(
                'div',
                { class: 'current-image-footer' },
                h('span', { class: 'current-image-label', text: cat.label }),
                h('span', { class: 'pill accent', text: 'Change / Search' }),
              ),
            ),
          );
        }
        panel.append(
          h('p', { class: 'muted', style: { margin: '0 0 12px', fontSize: '13px' }, text: 'Select an image slot to search and replace it.' }),
          overviewGrid,
        );
        requestAnimationFrame(() => focusManager.focusFirst(overviewGrid));
        return;
      }

      const activeType = selectedImageSlot;
      const activeLabel = categories.find((c) => c.type === activeType)?.label || activeType;
      const backBtn = h(
        'button',
        {
          class: 'btn ghost small',
          'data-focusable': 'true',
          'data-autofocus': 'true',
          onclick: () => {
            selectedImageSlot = null;
            renderImagesPanel();
          },
        },
        icon('back'),
        'Back to Current Images',
      );
      const headerBar = h(
        'div',
        { class: 'remote-image-header', 'data-focus-row': 'true' },
        backBtn,
        h('h3', { style: { margin: 0, fontSize: '16px' }, text: `Choose ${activeLabel}` }),
      );
      const gridEl = h('div', { class: `remote-image-grid type-${activeType.toLowerCase()}` });
      panel.append(headerBar, gridEl);
      gridEl.appendChild(loadingView(`Searching ${activeLabel.toLowerCase()} images…`));

      (async () => {
        try {
          const res = await client.getRemoteImages(item.jellyfinId, { type: activeType, limit: 30 });
          const images = res?.Images || [];
          clear(gridEl);
          if (!images.length) {
            gridEl.appendChild(h('p', { class: 'muted', text: `No remote ${activeLabel.toLowerCase()} images found.` }));
            return;
          }
          for (const img of images) {
            const dims = img.Width && img.Height ? `${img.Width}×${img.Height}` : '';
            const meta = [dims, img.Language ? img.Language.toUpperCase() : '', img.ProviderName].filter(Boolean).join(' · ');
            gridEl.appendChild(
              h(
                'button',
                {
                  class: 'remote-image-card',
                  'data-focusable': 'true',
                  onclick: async () => {
                    try {
                      showToast(`Saving ${activeLabel.toLowerCase()}…`);
                      await client.downloadRemoteImage(item.jellyfinId, { type: activeType, imageUrl: img.Url });
                      imageCacheBust = Date.now();
                      if (activeType === 'Backdrop') {
                        updateHeroBackdrop(img.Url);
                      }
                      await refreshItemFromServer({ bustCache: true });
                      selectedImageSlot = null;
                      renderImagesPanel();
                      showToast(`${activeLabel} updated`);
                    } catch (err) {
                      showToast(`Image update failed: ${err.message}`, { type: 'error' });
                    }
                  },
                },
                h('div', { class: 'remote-image-preview' }, h('img', { src: img.ThumbnailUrl || img.Url, alt: '', loading: 'lazy' })),
                meta ? h('div', { class: 'remote-image-meta', text: meta }) : null,
              ),
            );
          }
        } catch (err) {
          clear(gridEl);
          gridEl.appendChild(h('div', { class: 'form-error', text: err.message || String(err) }));
        }
      })();
    }

    function renderPanel() {
      if (activeTab === 'identify') renderIdentifyPanel();
      else renderImagesPanel();
    }

    renderTabs();
    renderPanel();
  }

  function play(target, targetEntry) {
    const serverMs = target.playbackPositionTicks ? target.playbackPositionTicks / 10_000 : 0;
    const resumeMs = serverMs > 15_000 ? serverMs : targetEntry?.positionMs || 0;
    const t = resumeMs > 15_000 ? Math.floor(resumeMs / 1000) : undefined;
    if (target.kind === 'series') {
      loadEpisodes(target).then((episodes) => {
        if (!episodes.length) {
          showToast('No episodes found for this series', { type: 'error' });
          return;
        }
        const next = episodes.find((ep) => {
          const epServerMs = ep.playbackPositionTicks ? ep.playbackPositionTicks / 10_000 : 0;
          return !ep.played && !(epServerMs > 15_000) && !ep._resumeMs;
        }) || episodes.find((ep) => !ep.played) || episodes[0];
        const nextServerMs = next.playbackPositionTicks ? next.playbackPositionTicks / 10_000 : 0;
        router.navigate('player', { id: next.id, t: Math.floor((nextServerMs || next._resumeMs || 0) / 1000) });
      });
      return;
    }
    const playParams = { id: target.id, t };
    if (isMovie && selectedVersion) {
      if (selectedVersion.itemId && selectedVersion.itemId !== target.jellyfinId) {
        playParams.id = `jf_${selectedVersion.itemId}`;
      }
      playParams.mediaSourceId = selectedVersion.id;
    }
    router.navigate('player', playParams);
  }

  async function loadEpisodes(show) {
    if (show._episodes) return show._episodes;
    let episodes = [];
    try {
      if (show.id.startsWith('jf_')) {
        const client = await jellyfinClientFor(show.sourceId);
        const seasons = await client.getSeasons(show.jellyfinId);
        const results = await Promise.all(seasons.map((season) => client.getEpisodes(show.jellyfinId, season.Id)));
        const { normalizeJellyfinItem } = await import('../../api/jellyfin.js');
        const source = { id: show.sourceId, name: show.sourceName };
        episodes = results.flat().map((ep) => normalizeJellyfinItem(ep, client, source));
      }
    } catch (err) {
      console.warn('[detail] episode load failed', err);
      showToast(`Could not load episodes: ${err.message}`, { type: 'error' });
    }
    show._episodes = episodes;
    return episodes;
  }

  let seasonGrid = null;
  let castRow = null;

  /* ------------------------------ series / season ------------------------------ */
  if (isSeries && activeSeasonId) {
    // Dedicated Season Detail view
    lastSeasonFocusBySeries.set(item.id, activeSeasonId);
    clear(shell.content);
    shell.content.appendChild(loadingView('Loading season…'));

    const client = jfClient || (await jellyfinClientFor(item.sourceId));
    const seasonsList = await client.getSeasons(item.jellyfinId);
    const seasonObj =
      seasonsList.find((s) => s.Id === activeSeasonId) ||
      seasonsList.find((s) => String(s.IndexNumber) === activeSeasonId) ||
      seasonsList[0];

    const rawEpisodes = seasonObj ? await client.getEpisodes(item.jellyfinId, seasonObj.Id) : [];
    const { normalizeJellyfinItem } = await import('../../api/jellyfin.js');
    const source = { id: item.sourceId, name: item.sourceName };
    const seasonEps = rawEpisodes.map((ep) => normalizeJellyfinItem(ep, client, source));

    const seasonNumber = seasonObj?.IndexNumber ?? seasonEps[0]?.season ?? 1;
    const seasonTitle = seasonObj?.Name || `Season ${seasonNumber}`;
    const seasonOverview = seasonObj?.Overview || item.plot || '';
    const seasonPosterUrl = seasonObj?.ImageTags?.Primary
      ? client.imageUrl(seasonObj.Id, 'Primary', { tag: seasonObj.ImageTags.Primary })
      : item.logo || item.backdrop || '';

    // Resolve resume progress from both Jellyfin and the local history written when the
    // player closes. Deriving the continue episode from the season itself (not only from
    // a targetEpisodeId param) keeps the primary action on "Continue SxxEyy" when coming
    // back from the player or opening the season from the Seasons grid.
    const targetEpisodeId = params?.targetEpisodeId ? String(params.targetEpisodeId) : '';
    const targetEp = targetEpisodeId ? seasonEps.find((ep) => ep.id === targetEpisodeId) || null : null;

    const episodeResumeMs = (ep) => {
      if (!ep || ep.played) return 0;
      const entry = history.find((item) => item.id === ep.id);
      const serverMs = ep.playbackPositionTicks ? ep.playbackPositionTicks / 10_000 : 0;
      const localMs = entry?.positionMs || 0;
      const durationMs = ep.runtimeTicks ? ep.runtimeTicks / 10_000 : entry?.durationMs || 0;
      const resumeMs = Math.max(serverMs, localMs);
      // Ignore positions at the very end; those episodes are effectively finished.
      if (durationMs > 0 && resumeMs / durationMs > 0.95) return 0;
      return resumeMs;
    };

    const inProgressEp =
      seasonEps
        .map((ep) => ({ ep, resumeMs: episodeResumeMs(ep) }))
        .filter((entry) => entry.resumeMs > 15_000)
        .sort((a, b) => b.resumeMs - a.resumeMs)[0] || null;

    // Continue watching / Next up target wins; otherwise use the season's most
    // recently progressed episode. A finished target episode must not become a
    // "Continue" action that replays it from the start.
    const continueEp = (targetEp && !targetEp.played ? targetEp : null) || inProgressEp?.ep || null;
    const continueEpResumeMs = episodeResumeMs(continueEp);
    const continueEpHasResume = continueEpResumeMs > 15_000;
    const epCode = continueEp
      ? `S${String(continueEp.season ?? seasonNumber).padStart(2, '0')}E${String(continueEp.episode ?? '').padStart(2, '0')}`
      : '';

    clear(shell.content);

    const seasonHeroPoster = h('div', { class: 'detail-poster' });
    if (seasonPosterUrl) {
      seasonHeroPoster.appendChild(
        h('img', {
          src: seasonPosterUrl,
          alt: '',
          onerror: (e) => {
            if (item.logo && e.target.src !== item.logo) {
              e.target.src = item.logo;
            } else {
              e.target.remove();
              seasonHeroPoster.style.background = 'linear-gradient(150deg,#1b2430,#0b0d12)';
            }
          },
        }),
      );
    } else {
      seasonHeroPoster.style.background = 'linear-gradient(150deg,#1b2430,#0b0d12)';
    }

    const nextSeasonEp =
      seasonEps.find((ep) => !ep.played && !(episodeResumeMs(ep) > 15_000)) ||
      seasonEps.find((ep) => !ep.played) ||
      seasonEps[0];

    const seasonPlayBtn = h(
      'button',
      {
        class: continueEp ? 'btn' : 'btn primary',
        'data-focusable': 'true',
        'data-autofocus': continueEp ? null : 'true',
        onclick: () => {
          if (!nextSeasonEp) {
            showToast('No episodes found in this season', { type: 'error' });
            return;
          }
          const epMs = episodeResumeMs(nextSeasonEp);
          router.navigate('player', { id: nextSeasonEp.id, t: epMs > 15_000 ? Math.floor(epMs / 1000) : undefined });
        },
      },
      icon('play'),
      'Play season',
    );

    const continueEpisodeBtn = continueEp
      ? h(
          'button',
          {
            class: 'btn primary',
            'data-focusable': 'true',
            'data-autofocus': 'true',
            onclick: () => {
              router.navigate('player', {
                id: continueEp.id,
                t: continueEpHasResume ? Math.floor(continueEpResumeMs / 1000) : undefined,
              });
            },
          },
          icon('play'),
          continueEpHasResume ? `Continue ${epCode}` : `Next episode ${epCode}`,
        )
      : null;

    const seasonWatchBtn = h('button', {
      class: 'btn season-watch-btn',
      'data-focusable': 'true',
      onclick: () => toggleSeasonWatched(),
    });

    const backToSeriesBtn = h(
      'button',
      {
        class: 'btn ghost',
        'data-focusable': 'true',
        onclick: () => router.back('detail', { id: item.id }),
      },
      icon('back'),
      'All seasons',
    );

    const seasonDetails = h(
      'div',
      { class: 'detail-info' },
      h('div', { class: 'hero-kicker' }, icon('series'), h('span', { text: item.name || item.title })),
      h('h1', { text: seasonTitle }),
      h(
        'div',
        { class: 'detail-meta' },
        h('span', { text: `${seasonEps.length} episode${seasonEps.length === 1 ? '' : 's'}` }),
        item.year ? h('span', { class: 'dot' }) : null,
        item.year ? h('span', { text: String(item.year) }) : null,
      ),
      seasonOverview ? h('p', { class: 'detail-plot', text: seasonOverview }) : null,
      h('div', { class: 'detail-actions', 'data-focus-row': 'true' }, continueEpisodeBtn, seasonPlayBtn, seasonWatchBtn, backToSeriesBtn),
    );

    shell.content.appendChild(
      h(
        'section',
        { class: 'detail-hero' },
        item.backdrop ? h('div', { class: 'detail-backdrop', style: { backgroundImage: `url("${item.backdrop}")` } }) : null,
        seasonHeroPoster,
        seasonDetails,
      ),
    );

    const epHead = h(
      'div',
      { class: 'screen-heading', style: { marginTop: '10px' } },
      h('h1', { style: { fontSize: 'calc(24px * var(--text-scale))' }, text: 'Episodes' }),
    );
    const listEl = h('div', { class: 'episode-list' });
    shell.content.append(epHead, listEl);

    const updateSeasonWatchBtn = () => {
      const allSeasonWatched = seasonEps.length > 0 && seasonEps.every((ep) => ep.played);
      seasonWatchBtn.className = `btn season-watch-btn ${allSeasonWatched ? 'watched-active' : ''}`;
      seasonWatchBtn.replaceChildren(
        icon('check'),
        allSeasonWatched ? 'Season Watched ✓' : 'Mark Season Watched',
      );
    };

    const toggleSeasonWatched = async () => {
      const allWatched = seasonEps.length > 0 && seasonEps.every((ep) => ep.played);
      const nextPlayed = !allWatched;
      try {
        await Promise.all(seasonEps.map((ep) => client.setPlayed(ep.jellyfinId, nextPlayed)));
        for (const ep of seasonEps) {
          ep.played = nextPlayed;
          ep.userData = { ...(ep.userData || {}), Played: nextPlayed };
          if (nextPlayed) ep.playbackPositionTicks = 0;
          syncCatalogPlayed(catalog, ep.jellyfinId, nextPlayed);
        }
        item._episodes = null;
        renderSeasonEpisodes();
        refreshJellyfinUserRows(catalog).catch(() => {});
        showToast(nextPlayed ? `${seasonTitle} marked as watched` : `${seasonTitle} marked as unwatched`);
      } catch (err) {
        console.warn('[detail] season watched toggle failed', err);
        showToast(`Could not update season: ${err.message}`, { type: 'error' });
      }
    };

    const toggleEpisodeWatched = async (ep) => {
      const nextPlayed = !ep.played;
      try {
        await client.setPlayed(ep.jellyfinId, nextPlayed);
        ep.played = nextPlayed;
        ep.userData = { ...(ep.userData || {}), Played: nextPlayed };
        if (nextPlayed) ep.playbackPositionTicks = 0;
        syncCatalogPlayed(catalog, ep.jellyfinId, nextPlayed);
        item._episodes = null;
        renderSeasonEpisodes();
        refreshJellyfinUserRows(catalog).catch(() => {});
        showToast(nextPlayed ? 'Episode marked as watched' : 'Episode marked as unwatched');
      } catch (err) {
        console.warn('[detail] episode watched toggle failed', err);
        showToast(`Could not update episode: ${err.message}`, { type: 'error' });
      }
    };

    let targetEpisodeRowEl = null;
    let targetEpisodeScrolled = false;

    const renderSeasonEpisodes = () => {
      updateSeasonWatchBtn();
      clear(listEl);
      if (!seasonEps.length) {
        listEl.appendChild(h('p', { class: 'muted', text: 'No episodes are available in this season.' }));
        return;
      }
      for (const ep of seasonEps) {
        const epEntry = history.find((e) => e.id === ep.id);
        const progress = ep.runtimeTicks
          ? ep.playbackPositionTicks / ep.runtimeTicks
          : epEntry && epEntry.durationMs
            ? epEntry.positionMs / epEntry.durationMs
            : 0;
        const isTargetEpisode = Boolean(continueEp && ep.id === continueEp.id);
        const episodeItem = h(
          'div',
          {
            class: `episode-item ${isTargetEpisode ? 'target-episode' : ''}`,
            'data-focus-row': 'true',
            'data-target-episode': isTargetEpisode ? 'true' : null,
          },
            h(
              'button',
              {
                class: 'episode-row',
                'data-focusable': 'true',
                'data-autofocus': isTargetEpisode && !continueEpisodeBtn ? 'true' : null,
                onclick: () => router.navigate('detail', { id: ep.id }),
              },
              h('span', { class: 'episode-num', text: String(ep.episode ?? '') }),
              h(
                'div',
                { class: 'episode-body' },
                h('h3', { text: ep.name || ep.title || `Episode ${ep.episode}` }),
                h('p', {
                  text:
                    ep.plot ||
                    [ep.runtimeMinutes ? formatRuntime(ep.runtimeMinutes) : '', ep.officialRating].filter(Boolean).join(' · ') ||
                    'Episode',
                }),
              ),
              ep.played
                ? h('span', { class: 'pill accent', text: 'Watched ✓' })
                : progress > 0.02 && progress < 0.98
                  ? h('span', { class: 'episode-progress', text: `${Math.round(progress * 100)}%` })
                  : h('span', { class: 'muted', text: ep.runtimeMinutes ? formatRuntime(ep.runtimeMinutes) : '' }),
            ),
            h(
              'button',
              {
                class: `episode-watch-btn ${ep.played ? 'watched' : ''}`,
                'data-focusable': 'true',
                'aria-label': ep.played ? 'Unmark episode as watched' : 'Mark episode as watched',
                onclick: () => toggleEpisodeWatched(ep),
              },
              icon('check'),
              h('span', { text: ep.played ? 'Watched' : 'Mark' }),
            ),
        );
        if (targetEp && isTargetEpisode && !targetEpisodeScrolled) targetEpisodeRowEl = episodeItem;
        listEl.appendChild(episodeItem);
      }
      if (targetEpisodeRowEl && !targetEpisodeScrolled) {
        targetEpisodeScrolled = true;
        requestAnimationFrame(() => {
          if (targetEpisodeRowEl?.isConnected) {
            targetEpisodeRowEl.scrollIntoView({ block: 'nearest', behavior: 'auto' });
          }
        });
      }
    };

    renderSeasonEpisodes();
  } else if (isSeries) {
    const seasonsHead = h(
      'div',
      { class: 'screen-heading', style: { marginTop: '10px' } },
      h('h1', { style: { fontSize: 'calc(24px * var(--text-scale))' }, text: 'Seasons' }),
    );
    seasonGrid = h('div', { class: 'season-grid', 'data-focus-row': 'true' });
    shell.content.append(seasonsHead, seasonGrid);
    seasonGrid.appendChild(loadingView('Loading seasons…'));

    let seasonsList = [];
    try {
      const client = jfClient || (await jellyfinClientFor(item.sourceId));
      seasonsList = await client.getSeasons(item.jellyfinId);
    } catch (err) {
      console.warn('[detail] seasons load failed', err);
      showToast(`Could not load seasons: ${err.message}`, { type: 'error' });
    }

    const renderSeasonCards = () => {
      clear(seasonGrid);
      if (!seasonsList.length) {
        seasonGrid.appendChild(h('p', { class: 'muted', text: 'No seasons are available for this series.' }));
        return;
      }
      const focusTargetId = lastSeasonFocusBySeries.get(item.id);
      if (focusTargetId) playButton.removeAttribute('data-autofocus');

      for (const season of seasonsList) {
        const epCount = season.ChildCount ?? season.RecursiveItemCount ?? 0;
        const seasonWatched = Boolean(season.UserData?.Played) || watched;
        const unplayedCount = season.UserData?.UnplayedItemCount;
        const subtitle =
          epCount > 0
            ? `${epCount} episode${epCount === 1 ? '' : 's'}${
                typeof unplayedCount === 'number' && unplayedCount > 0 && unplayedCount < epCount
                  ? ` · ${unplayedCount} left`
                  : ''
              }`
            : season.ProductionYear
              ? String(season.ProductionYear)
              : 'Season';

        const seasonCardItem = {
          id: `jf_${season.Id}`,
          name: season.Name || `Season ${season.IndexNumber ?? ''}`,
          logo:
            season.ImageTags?.Primary && jfClient
              ? jfClient.imageUrl(season.Id, 'Primary', { tag: season.ImageTags.Primary })
              : item.logo || '',
          backdrop: item.backdrop || item.logo || '',
        };

        const card = mediaCard(seasonCardItem, {
          badge: seasonWatched ? 'Watched ✓' : '',
          subtitle,
          onSelect: () => {
            lastSeasonFocusBySeries.set(item.id, season.Id);
            router.navigate('detail', { id: item.id, seasonId: season.Id });
          },
        });
        card.classList.add('season-card');
        if (focusTargetId && focusTargetId === season.Id) {
          card.setAttribute('data-autofocus', 'true');
        }
        seasonGrid.appendChild(card);
      }
    };

    refreshEpisodeUI = () => {
      for (const season of seasonsList) {
        season.UserData = { ...(season.UserData || {}), Played: watched };
      }
      renderSeasonCards();
    };

    renderSeasonCards();
  }

  /* ------------------------------ extra info ------------------------------ */
  if (isEpisode && item.seriesName) {
    shell.content.appendChild(
      h(
        'div',
        { class: 'muted', style: { marginTop: '10px', fontSize: '14px' } },
        h('span', { text: `${item.seriesName} · S${String(item.season || 1).padStart(2, '0')}E${String(item.episode || 1).padStart(2, '0')}` }),
      ),
    );
  }

  /* ------------------------------ cast ------------------------------ */
  const people = (fullItem?.People || [])
    .filter((p) => p?.Name)
    .sort((a, b) => (a.Type === 'Actor' ? 0 : 1) - (b.Type === 'Actor' ? 0 : 1))
    .slice(0, 20);

  if (people.length) {
    castRow = h('div', { class: 'cast-row', 'data-focus-row': 'true' });
    for (const person of people) {
      const initial = person.Name.trim().slice(0, 2).toUpperCase() || '?';
      const avatarUrl =
        jfClient && person.Id && person.PrimaryImageTag
          ? jfClient.imageUrl(person.Id, 'Primary', { maxWidth: 240, quality: 80, tag: person.PrimaryImageTag })
          : '';
      const avatarEl = h('div', { class: 'cast-avatar' });
      if (avatarUrl) {
        avatarEl.appendChild(
          h('img', {
            src: avatarUrl,
            alt: person.Name,
            width: 136,
            height: 136,
            loading: 'lazy',
            decoding: 'async',
            onerror: (e) => {
              e.target.replaceWith(h('span', { class: 'cast-initial', text: initial }));
            },
          }),
        );
      } else {
        avatarEl.appendChild(h('span', { class: 'cast-initial', text: initial }));
      }

      castRow.appendChild(
        h(
          'button',
          {
            class: 'cast-card',
            type: 'button',
            'data-focusable': 'true',
          },
          avatarEl,
          h('div', { class: 'cast-name', text: person.Name }),
          person.Role || person.Type
            ? h('div', { class: 'cast-role', text: person.Role || person.Type })
            : null,
        ),
      );
    }
    shell.content.appendChild(
      h(
        'section',
        { class: 'detail-section' },
        h('div', { class: 'row-head' }, h('h2', { text: 'Cast' })),
        castRow,
      ),
    );
  }

  /* ------------------------------ collection ------------------------------ */
  if (jfClient && item.jellyfinId && !isEpisode) {
    const collectionHost = h('div', { class: 'detail-collection-host' });
    shell.content.appendChild(collectionHost);
    jfClient
      .getCollectionItems(item.jellyfinId)
      .then(async (collection) => {
        if (!collection?.items?.length || !collectionHost.isConnected) return;
        const { normalizeJellyfinItem } = await import('../../api/jellyfin.js');
        const normalized = collection.items.map((raw) =>
          normalizeJellyfinItem(raw, jfClient, { id: item.sourceId, name: item.sourceName }),
        );
        const row = mediaRow({
          title: collection.name ? `More in ${collection.name}` : 'More from this collection',
          items: normalized,
          onSelect: (entry) => router.navigate('detail', { id: entry.id }),
        });
        if (row) collectionHost.replaceChildren(row);
      })
      .catch(() => {});
  }

  return {
    el: shell.el,
    handleKey: (event) => {
      const code = keyCode(event);
      if (code !== KEY.UP && code !== KEY.DOWN) return false;
      if (event.altKey || event.ctrlKey || event.metaKey) return false;
      const active = document.activeElement;
      if (!active || activeSeasonId) return false;

      if (actionsRow.isConnected && actionsRow.contains(active) && code === KEY.DOWN) {
        const firstSeason = focusableChildren(seasonGrid)[0];
        if (firstSeason) {
          event.preventDefault();
          focusManager.focus(firstSeason);
          return true;
        }
        const firstCast = focusableChildren(castRow)[0];
        if (firstCast) {
          event.preventDefault();
          focusManager.focus(firstCast);
          return true;
        }
        return false;
      }

      if (seasonGrid?.isConnected && seasonGrid.contains(active)) {
        if (code === KEY.UP && !hasVerticalNeighborInContainer(seasonGrid, active, 'up')) {
          const target = nearestHorizontally(focusableChildren(actionsRow), active);
          if (target) {
            event.preventDefault();
            focusManager.focus(target);
            return true;
          }
        }
        if (code === KEY.DOWN && !hasVerticalNeighborInContainer(seasonGrid, active, 'down')) {
          const target = nearestHorizontally(focusableChildren(castRow), active);
          if (target) {
            event.preventDefault();
            focusManager.focus(target);
            return true;
          }
        }
        return false;
      }

      if (castRow?.isConnected && castRow.contains(active) && code === KEY.UP) {
        const seasons = focusableChildren(seasonGrid);
        if (seasons.length) {
          const maxY = Math.max(...seasons.map((el) => el.getBoundingClientRect().top));
          const bottomRow = seasons.filter((el) => el.getBoundingClientRect().top >= maxY - 8);
          const target = nearestHorizontally(bottomRow, active);
          if (target) {
            event.preventDefault();
            focusManager.focus(target);
            return true;
          }
        }
        const actionTarget = nearestHorizontally(focusableChildren(actionsRow), active);
        if (actionTarget) {
          event.preventDefault();
          focusManager.focus(actionTarget);
          return true;
        }
      }

      return false;
    },
    destroy: () => shell.destroy?.(),
  };
}

async function openSubtitleHelp(item) {
  showModal({
    title: 'Subtitles',
    subtitle: 'Search and sync subtitles while watching',
    body: h(
      'div',
      {},
      h('p', { class: 'modal-text', text: 'Subtitle search is available inside the player. Press the CC button in the playback controls to:' }),
      h(
        'div',
        { class: 'confirm-list' },
        ...[
          'Search Jellyfin remote subtitles (server-side OpenSubtitles)',
          'Search OpenSubtitles.com by title, IMDb id, file hash or season/episode',
          'Load a local .srt / .vtt file from your device',
          'Shift the timing by ±0.5s to fix sync',
        ].map((line) => h('div', { class: 'sub-row' }, icon('check'), h('span', { text: line }))),
      ),
      h('p', { class: 'modal-text', style: { marginTop: '16px' }, text: 'Configure the provider and API key in Settings → Subtitles.' }),
    ),
    actions: [
      {
        label: 'Play now',
        primary: true,
        onClick: (close) => {
          close();
          router.navigate('player', { id: item.id });
        },
      },
    ],
  });
}
