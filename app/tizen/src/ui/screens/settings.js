/* ------------------------------------------------------------------
   Settings: playback, subtitles, parental controls, network, data
------------------------------------------------------------------ */

import {
  collectAvailableGenres,
  getProfileGenres,
  getSources,
  prefs,
  clearAllData,
  setProfileGenres,
  storageUsage,
} from '../../core/storage.js';
import { JellyfinClient } from '../../api/jellyfin.js';
import { router } from '../../core/router.js';
import { sha256, h, clear } from '../../core/util.js';
import {
  confirmDialog,
  icon,
  labeledInput,
  screenShell,
  setSessionUnlocked,
  showModal,
  showToast,
} from '../components.js';
import { allMovies, allMusicVideos, allSeries } from '../../data/catalog.js';
import { loadCatalog, refreshCatalog } from '../../state.js';
import { applyTextSize, currentTextSize, TEXT_SIZES } from '../../core/appearance.js';

function applyAppearance() {
  applyTextSize();
  document.body.classList.toggle('reduced-motion', Boolean(prefs.get('reducedMotion')));
}

export async function settingsScreen() {
  const shell = screenShell({ active: 'settings', title: 'Settings', subtitle: 'Playback, subtitles, parental controls and sources' });
  const catalog = await loadCatalog().catch(() => null);
  const sources = await getSources();
  const activeJf = sources.find((s) => s.type === 'jellyfin') || null;
  let serverGenres = [];
  if (activeJf?.server && activeJf?.token && activeJf?.userId) {
    serverGenres = await new JellyfinClient({
      baseUrl: activeJf.server,
      token: activeJf.token,
      userId: activeJf.userId,
    })
      .getGenres()
      .catch(() => []);
  }
  const availableGenres = collectAvailableGenres(catalog, serverGenres);
  const activeProfileId = activeJf?.userId || 'default';
  const activeProfileName = activeJf?.userName || activeJf?.name || 'Profile';

  const container = h('div');
  shell.content.appendChild(container);

  function section(title, ...rows) {
    return h('section', { class: 'settings-section' }, h('h2', { text: title }), ...rows.filter(Boolean));
  }

  function toggleRow({ title, description, key, onChange }) {
    const knob = h('div', { class: `toggle ${prefs.get(key) ? 'on' : ''}` });
    const row = h(
      'div',
      { class: 'setting-row', 'data-focusable': 'true', tabindex: '0' },
      h('div', { class: 'setting-copy' }, h('h3', { text: title }), description ? h('p', { text: description }) : null),
      h('div', { class: 'setting-control' }, knob),
    );
    const flip = () => {
      const next = !prefs.get(key);
      prefs.set(key, next);
      knob.classList.toggle('on', next);
      onChange?.(next);
    };
    row.addEventListener('click', flip);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        flip();
      }
    });
    return row;
  }

  function selectRow({ title, description, key, options, onChange }) {
    const value = prefs.get(key);
    const select = h(
      'select',
      {
        class: 'text-input select-input',
        style: { width: '220px', height: '42px' },
        'data-focusable': 'true',
        onchange: (e) => {
          prefs.set(key, e.target.value);
          onChange?.(e.target.value);
        },
      },
      ...options.map((opt) => h('option', { value: opt.value, selected: String(opt.value) === String(value) }, opt.label)),
    );
    return h(
      'div',
      { class: 'setting-row' },
      h('div', { class: 'setting-copy' }, h('h3', { text: title }), description ? h('p', { text: description }) : null),
      h('div', { class: 'setting-control' }, select),
    );
  }

  function actionRow({ title, description, label, onClick, iconName = 'chevron', danger = false }) {
    const btn = h(
      'button',
      {
        class: `btn ${danger ? 'danger' : 'ghost'} small`,
        'data-focusable': 'true',
        onclick: onClick,
      },
      iconName ? icon(iconName) : null,
      label,
    );
    return h(
      'div',
      { class: 'setting-row' },
      h('div', { class: 'setting-copy' }, h('h3', { text: title }), description ? h('p', { text: description }) : null),
      h('div', { class: 'setting-control' }, btn),
    );
  }

  function navRow({ title, description, route, label = 'Open' }) {
    return h(
      'div',
      { class: 'setting-row' },
      h('div', { class: 'setting-copy' }, h('h3', { text: title }), description ? h('p', { text: description }) : null),
      h(
        'button',
        { class: 'btn ghost small', 'data-focusable': 'true', onclick: () => router.navigate(route) },
        label,
        icon('chevron'),
      ),
    );
  }

  function rangeRow({ title, description, key, min, max, step, suffix = '' }) {
    const display = h('span', { class: 'setting-value', text: `${prefs.get(key)}${suffix}` });
    const input = h('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      value: prefs.get(key),
      class: 'range-input',
      style: { width: '220px' },
      'data-focusable': 'true',
      oninput: (e) => {
        const v = Number(e.target.value);
        display.textContent = `${v}${suffix}`;
        prefs.set(key, v);
      },
    });
    return h(
      'div',
      { class: 'setting-row' },
      h('div', { class: 'setting-copy' }, h('h3', { text: title }), description ? h('p', { text: description }) : null),
      h('div', { class: 'setting-control' }, input, display),
    );
  }

  function openTextSizeDialog(labelEl) {
    const activeValue = currentTextSize().value;
    const optionButtons = TEXT_SIZES.map((size) => {
      const btn = h(
        'button',
        {
          class: `text-size-option ${size.value === activeValue ? 'active' : ''}`,
          'data-focusable': 'true',
          'data-autofocus': size.value === activeValue ? 'true' : null,
          onclick: () => {
            prefs.set('textSize', size.value);
            applyTextSize(size.value);
            for (const other of optionButtons) other.classList.toggle('active', other === btn);
            if (labelEl?.isConnected) labelEl.textContent = size.label;
            showToast(`Text size: ${size.label}`);
          },
        },
        h('span', { class: 'text-size-option-label', text: size.label }),
        h('span', { class: 'text-size-option-preview', style: { fontSize: `${Math.round(20 * size.scale)}px` }, text: 'Aa' }),
      );
      return btn;
    });

    showModal({
      title: 'Text size',
      subtitle: 'Scale titles, descriptions and lists across the app. Cards and buttons keep their layout.',
      width: '760px',
      className: 'text-size-modal',
      body: h('div', { class: 'text-size-options' }, ...optionButtons),
      actions: [{ label: 'Done', primary: true }],
    });
  }

  function textSizeRow() {
    const valueEl = h('span', { text: currentTextSize().label });
    const button = h(
      'button',
      {
        class: 'btn ghost small',
        'data-focusable': 'true',
        onclick: () => openTextSizeDialog(valueEl),
      },
      icon('settings'),
      valueEl,
    );
    return h(
      'div',
      { class: 'setting-row' },
      h(
        'div',
        { class: 'setting-copy' },
        h('h3', { text: 'Text size' }),
        h('p', { text: 'Choose Normal, Large or Extra Large for titles, descriptions and lists.' }),
      ),
      h('div', { class: 'setting-control' }, button),
    );
  }

  function render() {
    clear(container);

    /* ------------------------------ Sources ------------------------------ */
    container.appendChild(
      section(
        'Library',
        h(
          'div',
          { class: 'setting-row' },
          h(
            'div',
            { class: 'setting-copy' },
            h('h3', { text: 'Sources' }),
            h('p', {
              text: `${sources.length} connected · ${allMovies(catalog).length} movies · ${allSeries(catalog).length} series · ${
                allMusicVideos(catalog).length
              } music videos`,
            }),
          ),
          h(
            'button',
            { class: 'btn primary small', 'data-focusable': 'true', onclick: () => router.navigate('sources') },
            icon('server'),
            'Manage',
          ),
        ),
        actionRow({
          title: 'Refresh library',
          description: 'Re-fetch movies, series and music videos from every source.',
          label: 'Refresh',
          iconName: 'refresh',
          onClick: async () => {
            showToast('Refreshing library…');
            try {
              await refreshCatalog();
              showToast('Library updated');
              render();
            } catch (err) {
              showToast(`Refresh failed: ${err.message}`, { type: 'error' });
            }
          },
        }),
      ),
    );

    /* ------------------------------ Genre Tabs ------------------------------ */
    if (availableGenres.length) {
      let enabledGenres = getProfileGenres(activeProfileId, availableGenres);
      let expanded = true;

      const summaryEl = h('p', { class: 'muted', style: { margin: 0, fontSize: '13px' } });
      const chipGrid = h('div', { class: 'genre-chip-grid', 'data-focus-row': 'true' });
      const toggleExpandBtn = h('button', {
        class: 'btn ghost small',
        'data-focusable': 'true',
        onclick: () => {
          expanded = !expanded;
          renderGenreCard();
        },
      });

      const saveAndNotify = (next) => {
        enabledGenres = setProfileGenres(activeProfileId, next);
        window.dispatchEvent(
          new CustomEvent('vdc:genres-changed', {
            detail: { userId: activeProfileId, genres: enabledGenres },
          }),
        );
        renderGenreCard();
      };

      const renderGenreCard = () => {
        summaryEl.textContent = `${enabledGenres.length} of ${availableGenres.length} genres enabled for ${activeProfileName}`;
        toggleExpandBtn.textContent = expanded ? 'Collapse' : 'Expand';
        chipGrid.classList.toggle('hidden', !expanded);
        clear(chipGrid);
        for (const genre of availableGenres) {
          const active = enabledGenres.some((g) => g.toLowerCase() === genre.toLowerCase());
          chipGrid.appendChild(
            h(
              'button',
              {
                class: `chip genre-toggle-chip ${active ? 'active' : ''}`,
                'data-focusable': 'true',
                onclick: () => {
                  const next = active
                    ? enabledGenres.filter((g) => g.toLowerCase() !== genre.toLowerCase())
                    : [...enabledGenres, genre];
                  saveAndNotify(next);
                },
              },
              active ? `✓ ${genre}` : genre,
            ),
          );
        }
      };

      const genreCard = h(
        'div',
        { class: 'genre-settings-card' },
        h(
          'div',
          { class: 'genre-settings-head' },
          h('div', {}, h('h3', { style: { margin: '0 0 4px', fontSize: '17px' }, text: `Genre Tabs · ${activeProfileName}` }), summaryEl),
          h(
            'div',
            { class: 'chip-row', style: { margin: 0 }, 'data-focus-row': 'true' },
            h(
              'button',
              {
                class: 'btn ghost small',
                'data-focusable': 'true',
                onclick: () => saveAndNotify(availableGenres),
              },
              'Enable All',
            ),
            h(
              'button',
              {
                class: 'btn ghost small',
                'data-focusable': 'true',
                onclick: () => saveAndNotify([]),
              },
              'Clear All',
            ),
            toggleExpandBtn,
          ),
        ),
        chipGrid,
      );

      renderGenreCard();
      container.appendChild(section(`Genre Tabs (${activeProfileName})`, genreCard));
    }

    /* ------------------------------ Playback ------------------------------ */
    container.appendChild(
      section(
        'Playback',
        selectRow({
          title: 'Video engine',
          description: 'Auto uses Tizen AVPlay on Samsung TVs and HLS.js elsewhere.',
          key: 'playerEngine',
          options: [
            { value: 'auto', label: 'Auto (recommended)' },
            { value: 'avplay', label: 'AVPlay only' },
            { value: 'html5', label: 'HTML5 / HLS.js' },
          ],
        }),
        selectRow({
          title: 'Preferred quality',
          description: 'Used when the server must transcode.',
          key: 'preferredQuality',
          options: [
            { value: 'auto', label: 'Auto' },
            { value: '1080p', label: '1080p' },
            { value: '720p', label: '720p' },
            { value: '480p', label: '480p' },
          ],
        }),
        rangeRow({ title: 'Seek back', description: 'Rewind step in milliseconds.', key: 'seekBackMs', min: 5000, max: 30000, step: 1000, suffix: 'ms' }),
        rangeRow({ title: 'Seek forward', description: 'Fast-forward step in milliseconds.', key: 'seekForwardMs', min: 5000, max: 60000, step: 1000, suffix: 'ms' }),
        toggleRow({ title: 'Autoplay next episode', description: 'Continue to the next episode when one ends.', key: 'autoPlayNext' }),
        toggleRow({ title: 'Report progress to Jellyfin', description: 'Sync playback position back to your server.', key: 'reportProgress' }),
      ),
    );

    /* ------------------------------ Subtitles ------------------------------ */
    const subtitleProvider = prefs.get('subtitleProvider');
    container.appendChild(
      section(
        'Subtitles',
        selectRow({
          title: 'Subtitle provider',
          description: 'Where to search when you open the subtitle dialog.',
          key: 'subtitleProvider',
          options: [
            { value: 'jellyfin', label: 'Jellyfin (server side)' },
            { value: 'opensubtitles', label: 'OpenSubtitles.com' },
          ],
        }),
        subtitleProvider === 'opensubtitles'
          ? h(
              'div',
              { style: { padding: '0 4px 10px' } },
              labeledInput({
                label: 'OpenSubtitles API key',
                value: prefs.get('opensubtitlesApiKey'),
                placeholder: 'Your api.opensubtitles.com key',
                onInput: (v) => prefs.set('opensubtitlesApiKey', v.trim()),
              }),
              h(
                'div',
                { class: 'form-grid' },
                labeledInput({
                  label: 'Username',
                  value: prefs.get('opensubtitlesUsername'),
                  onInput: (v) => prefs.set('opensubtitlesUsername', v.trim()),
                }),
                labeledInput({
                  label: 'Password',
                  type: 'password',
                  value: prefs.get('opensubtitlesPassword'),
                  onInput: (v) => prefs.set('opensubtitlesPassword', v),
                }),
              ),
            )
          : null,
        selectRow({
          title: 'Subtitle language',
          description: 'Used for remote subtitle search.',
          key: 'subtitleLanguage',
          options: [
            { value: '', label: 'Default' },
            { value: 'en', label: 'English' },
            { value: 'es', label: 'Spanish' },
            { value: 'fr', label: 'French' },
            { value: 'de', label: 'German' },
            { value: 'it', label: 'Italian' },
            { value: 'pt', label: 'Portuguese' },
            { value: 'nl', label: 'Dutch' },
            { value: 'pl', label: 'Polish' },
            { value: 'ru', label: 'Russian' },
            { value: 'ar', label: 'Arabic' },
            { value: 'tr', label: 'Turkish' },
          ],
        }),
        rangeRow({ title: 'Subtitle size', description: 'On-screen caption size.', key: 'subtitleFontSize', min: 24, max: 72, step: 2, suffix: 'px' }),
        toggleRow({ title: 'Text outline', description: 'Add a drop shadow for readability.', key: 'subtitleOutline' }),
        actionRow({
          title: 'Subtitle sync offset',
          description: `Current offset: ${(prefs.get('subtitleOffsetMs') / 1000).toFixed(1)}s`,
          label: 'Reset to 0s',
          iconName: 'clock',
          onClick: () => {
            prefs.set('subtitleOffsetMs', 0);
            showToast('Subtitle offset reset');
            render();
          },
        }),
        h(
          'div',
          { class: 'form-grid' },
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label', text: 'Subtitle colour' }),
            h('input', {
              type: 'color',
              value: prefs.get('subtitleColor'),
              class: 'text-input',
              style: { height: '52px', padding: '6px' },
              'data-focusable': 'true',
              oninput: (e) => prefs.set('subtitleColor', e.target.value),
            }),
          ),
        ),
      ),
    );

    /* ------------------------------ Home ------------------------------ */
    container.appendChild(
      section(
        'Home screen',
        toggleRow({ title: 'Continue watching', description: 'Show locally-tracked resume row.', key: 'homeContinueWatching' }),
        toggleRow({ title: 'Next up', description: 'Show next episodes from Jellyfin.', key: 'homeNextUp' }),
        toggleRow({ title: 'Recently added', description: 'Show the latest additions from your server.', key: 'homeLatest' }),
        toggleRow({ title: 'Music videos', description: 'Show a music videos row from Jellyfin.', key: 'homeMusicVideos' }),
        toggleRow({ title: 'Favorites suggestions', description: 'Suggest titles based on favorites.', key: 'homeSuggestions' }),
      ),
    );

    /* ------------------------------ Parental ------------------------------ */
    const parentalOn = prefs.get('parentalEnabled');

    container.appendChild(
      section(
        'Parental controls',
        toggleRow({
          title: 'Enable parental controls',
          description: 'Require a PIN to unlock restricted content.',
          key: 'parentalEnabled',
          onChange: async (on) => {
            if (on) {
              const created = await setPinDialog();
              if (!created) {
                prefs.set('parentalEnabled', false);
                render();
                return;
              }
              setSessionUnlocked(true);
            } else {
              setSessionUnlocked(false);
            }
            render();
          },
        }),
        parentalOn
          ? h(
              'div',
              {},
              actionRow({
                title: 'Change PIN',
                description: prefs.get('parentalPinHash') ? 'Update the 4–8 digit unlock code.' : 'No PIN set yet.',
                label: 'Set PIN',
                iconName: 'lock',
                onClick: () => setPinDialog(),
              }),
              toggleRow({
                title: 'Hide adult content',
                description: 'Hide titles whose genres or names look like adult content (e.g. XXX, 18+).',
                key: 'parentalHideAdult',
              }),
              h(
                'div',
                { class: 'setting-row' },
                h(
                  'div',
                  { class: 'setting-copy' },
                  h('h3', { text: 'Session lock' }),
                  h('p', { text: 'Parental restrictions stay unlocked until the app restarts.' }),
                ),
                h(
                  'button',
                  { class: 'btn primary small', 'data-focusable': 'true', onclick: () => setSessionUnlocked(true) || showToast('Parental controls unlocked for this session') },
                  icon('unlock'),
                  'Unlock',
                ),
              ),
            )
          : h('p', { class: 'muted', style: { fontSize: '13px', padding: '0 4px' }, text: 'Enable parental controls to set a PIN and hide adult content.' }),
      ),
    );

    /* ------------------------------ Network ------------------------------ */
    container.appendChild(
      section(
        'Network',
        h(
          'div',
          { style: { padding: '0 4px 12px' } },
          labeledInput({
            label: 'CORS proxy (optional)',
            value: prefs.get('corsProxy'),
            placeholder: 'https://proxy.example/?url={url}',
            onInput: (v) => prefs.set('corsProxy', v.trim()),
          }),
          h('p', { class: 'muted', style: { fontSize: '12px', marginTop: '-8px' }, text: 'Use {url} for the encoded target URL or {raw} for the raw URL. Needed only when a provider does not allow browser requests.' }),
        ),
        rangeRow({ title: 'Request timeout', description: 'Network timeout in seconds.', key: 'requestTimeoutMs', min: 5000, max: 60000, step: 5000, suffix: 'ms' }),
      ),
    );

    /* ------------------------------ Appearance ------------------------------ */
    container.appendChild(
      section(
        'Appearance & behaviour',
        toggleRow({ title: 'Show clock in header', description: 'Display the current time.', key: 'showClock', onChange: () => document.body.classList.toggle('hide-clock', !prefs.get('showClock')) }),
        toggleRow({
          title: 'Reduce motion',
          description: 'Disable screen transitions and animations.',
          key: 'reducedMotion',
          onChange: applyAppearance,
        }),
        textSizeRow(),
        actionRow({
          title: 'Reset all preferences',
          description: 'Restore default settings. Sources and history are kept.',
          label: 'Reset',
          iconName: 'refresh',
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Reset preferences?',
              message: 'All settings return to their defaults. Sources, favorites and history are kept.',
              confirmLabel: 'Reset',
              danger: true,
            });
            if (!ok) return;
            prefs.reset();
            applyAppearance();
            showToast('Preferences reset');
            render();
          },
        }),
      ),
    );

    /* ------------------------------ Data ------------------------------ */
    const usage = h('span', { class: 'setting-value', text: 'Calculating…' });
    storageUsage().then(({ usage: used, quota }) => {
      usage.textContent = quota
        ? `${(used / 1_048_576).toFixed(1)} MB of ${(quota / 1_048_576).toFixed(0)} MB`
        : `${(used / 1_048_576).toFixed(1)} MB used`;
    });
    container.appendChild(
      section(
        'Data & storage',
        h(
          'div',
          { class: 'setting-row' },
          h('div', { class: 'setting-copy' }, h('h3', { text: 'Local storage' }), h('p', { text: 'Catalog cache, favorites, history and subtitles.' })),
          h('div', { class: 'setting-control' }, usage),
        ),
        actionRow({
          title: 'Clear all local data',
          description: 'Remove sources, favorites, history, subtitles and preferences from this device.',
          label: 'Clear data',
          iconName: 'trash',
          danger: true,
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Clear all local data?',
              message: 'This removes every connected source, favorite, watch position and preference. It cannot be undone.',
              confirmLabel: 'Clear everything',
              danger: true,
            });
            if (!ok) return;
            await clearAllData();
            showToast('Local data cleared');
            router.navigate('setup');
          },
        }),
      ),
    );

    /* ------------------------------ About ------------------------------ */
    container.appendChild(
      section(
        'About',
        h(
          'div',
          { class: 'setting-row' },
          h(
            'div',
            { class: 'setting-copy' },
            h('h3', { text: 'VDC TV for Samsung Tizen' }),
            h('p', {
              text: `Version 1.0.0 · ${catalog?.sourceCount || 0} sources · Library built ${
                catalog?.builtAt ? new Date(catalog.builtAt).toLocaleString() : 'never'
              }`,
            }),
          ),
          h('div', { class: 'setting-control' }, h('span', { class: 'pill accent', text: 'Tizen 6+' })),
        ),
      ),
    );
  }

  async function setPinDialog() {
    return new Promise((resolve) => {
      let pin = '';
      let confirm = '';
      const error = h('div', { class: 'form-error hidden' });
      let settled = false;
      const modal = showModal({
        title: prefs.get('parentalPinHash') ? 'Change PIN' : 'Create a PIN',
        subtitle: 'Use a 4–8 digit PIN. You will need it to unlock restricted content.',
        width: '520px',
        body: h(
          'div',
          {},
          labeledInput({ label: 'New PIN', type: 'password', onInput: (v) => (pin = v) }),
          labeledInput({ label: 'Confirm PIN', type: 'password', onInput: (v) => (confirm = v) }),
          error,
        ),
        actions: [
          {
            label: 'Cancel',
            onClick: (close) => {
              settled = true;
              close();
              resolve(false);
            },
          },
          {
            label: 'Save PIN',
            primary: true,
            onClick: async (close) => {
              error.classList.add('hidden');
              if (!/^\d{4,8}$/.test(pin)) {
                error.textContent = 'PIN must be 4–8 digits';
                error.classList.remove('hidden');
                return;
              }
              if (pin !== confirm) {
                error.textContent = 'PINs do not match';
                error.classList.remove('hidden');
                return;
              }
              prefs.set('parentalPinHash', await sha256(pin));
              setSessionUnlocked(true);
              settled = true;
              close();
              showToast('PIN saved');
              resolve(true);
            },
          },
        ],
        onClose: () => {
          if (!settled) resolve(false);
        },
      });
      return modal;
    });
  }

  applyAppearance();
  document.body.classList.toggle('hide-clock', !prefs.get('showClock'));
  render();

  return {
    el: shell.el,
    destroy: () => {
      shell.destroy?.();
    },
  };
}
