/* ------------------------------------------------------------------
   Sources manager: Jellyfin servers only
------------------------------------------------------------------ */

import { JellyfinClient } from '../../api/jellyfin.js';
import { deleteSource, getSources, saveSource } from '../../core/storage.js';
import { clear, h } from '../../core/util.js';
import {
  confirmDialog,
  emptyState,
  icon,
  labeledInput,
  screenShell,
  showModal,
  showToast,
} from '../components.js';
import { refreshCatalog } from '../../state.js';

export async function sourcesScreen() {
  const shell = screenShell({ active: 'settings', title: 'Sources', subtitle: 'Jellyfin servers and libraries' });

  const listEl = h('div');
  const statusEl = h('div');

  const actions = h(
    'div',
    { class: 'chip-row', 'data-focus-row': 'true' },
    h('button', { class: 'btn primary', 'data-focusable': 'true', 'data-autofocus': 'true', onclick: () => addJellyfin() }, icon('server'), 'Add Jellyfin'),
    h('button', { class: 'btn ghost', 'data-focusable': 'true', onclick: () => refresh() }, icon('refresh'), 'Refresh library'),
  );

  shell.content.append(actions, statusEl, listEl);

  async function rebuild() {
    try {
      await refreshCatalog();
    } catch (err) {
      console.warn('[sources] rebuild failed', err);
    }
  }

  async function render() {
    const sources = await getSources();
    clear(listEl);
    if (!sources.length) {
      listEl.appendChild(
        emptyState('No Jellyfin server connected', 'Add your Jellyfin server to load movies, series and music videos.', {
          label: 'Add Jellyfin',
          onClick: () => addJellyfin(),
        }),
      );
      return;
    }
    for (const [index, source] of sources.entries()) {
      const isJellyfin = source.type === 'jellyfin';
      const subtitle = isJellyfin
        ? `${source.server} · ${source.userName || 'user'}`
        : 'Legacy source — not loaded in this Jellyfin-only build';
      listEl.appendChild(
        h(
          'div',
          { class: 'source-item' },
          h('div', { class: 'source-icon' }, icon(isJellyfin ? 'server' : 'film')),
          h(
            'div',
            { class: 'source-body' },
            h('h3', { text: source.name || 'Source' }),
            h('p', { text: `${String(source.type || '').toUpperCase()} · ${subtitle || ''}` }),
          ),
          h(
            'div',
            { class: 'source-actions' },
            h(
              'button',
              {
                class: 'btn ghost small',
                'data-focusable': 'true',
                onclick: () => moveSource(sources, index, -1),
                'data-disabled': index === 0 ? 'true' : null,
                'aria-label': 'Move up',
              },
              '↑',
            ),
            h(
              'button',
              {
                class: 'btn ghost small',
                'data-focusable': 'true',
                onclick: () => moveSource(sources, index, 1),
                'data-disabled': index === sources.length - 1 ? 'true' : null,
                'aria-label': 'Move down',
              },
              '↓',
            ),
            h(
              'button',
              {
                class: 'btn danger small',
                'data-focusable': 'true',
                onclick: async () => {
                  const ok = await confirmDialog({
                    title: `Remove ${source.name || 'source'}?`,
                    message: 'The source will be removed. Favorites and history remain on this device.',
                    confirmLabel: 'Remove',
                    danger: true,
                  });
                  if (!ok) return;
                  await deleteSource(source.id);
                  await rebuild();
                  showToast('Source removed');
                  render();
                },
              },
              icon('trash'),
            ),
          ),
        ),
      );
    }
  }

  async function moveSource(sources, index, delta) {
    const target = index + delta;
    if (target < 0 || target >= sources.length) return;
    const arr = sources.map((s, i) => ({ ...s, priority: i }));
    [arr[index].priority, arr[target].priority] = [arr[target].priority, arr[index].priority];
    for (const s of arr) await saveSource(s);
    render();
  }

  async function refresh() {
    clear(statusEl);
    statusEl.appendChild(h('div', { class: 'setup-loading' }, h('div', { class: 'spinner small' }), 'Rebuilding library…'));
    try {
      const catalog = await refreshCatalog();
      clear(statusEl);
      const jf = catalog.jellyfin || {};
      statusEl.appendChild(
        h('div', {
          class: 'form-error',
          style: { color: 'var(--accent)', background: 'rgba(56,214,164,.1)', borderColor: 'rgba(56,214,164,.3)' },
          text: `Library rebuilt in ${(catalog.buildMs / 1000).toFixed(1)}s · ${(jf.movies || []).length} movies · ${(jf.series || []).length} series · ${(jf.musicVideos || []).length} music videos`,
        }),
      );
      showToast('Library refreshed');
    } catch (err) {
      clear(statusEl);
      statusEl.appendChild(h('div', { class: 'form-error', text: err.message || String(err) }));
      showToast('Refresh failed', { type: 'error' });
    }
  }

  /* ------------------------------- add form ------------------------------- */

  function addJellyfin() {
    const values = { name: '', server: '', user: '', pass: '' };
    const error = h('div', { class: 'form-error hidden' });
    const modal = showModal({
      title: 'Add Jellyfin server',
      subtitle: 'Sign in with your Jellyfin username and password',
      body: h(
        'div',
        {},
        labeledInput({ label: 'Display name (optional)', placeholder: 'Home server', onInput: (v) => (values.name = v) }),
        labeledInput({ label: 'Server URL', placeholder: 'http://192.168.1.20:8096', onInput: (v) => (values.server = v) }),
        labeledInput({ label: 'Username', onInput: (v) => (values.user = v) }),
        labeledInput({ label: 'Password', type: 'password', onInput: (v) => (values.pass = v) }),
        error,
      ),
      actions: [
        { label: 'Cancel', onClick: (close) => close() },
        {
          label: 'Connect',
          primary: true,
          onClick: async (close) => {
            error.classList.add('hidden');
            try {
              if (!values.server || !values.user) throw new Error('Server URL and username are required');
              const result = await JellyfinClient.connect({
                server: values.server,
                username: values.user,
                password: values.pass,
              });
              await saveSource({
                type: 'jellyfin',
                name: values.name || result.serverName,
                server: result.baseUrl,
                token: result.accessToken,
                userId: result.userId,
                userName: result.userName,
                serverId: result.serverId,
                priority: (await getSources()).length,
              });
              close();
              await rebuild();
              showToast(`Connected to ${result.serverName}`);
              render();
            } catch (err) {
              error.textContent = err.message || String(err);
              error.classList.remove('hidden');
            }
          },
        },
      ],
    });
    return modal;
  }

  await render();
  return { el: shell.el, destroy: () => shell.destroy?.() };
}
