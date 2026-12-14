/* ------------------------------------------------------------------
   Onboarding / connect your Jellyfin server
------------------------------------------------------------------ */

import vdcTvLogo from '../../assets/vdc-tv-logo.png';
import { JellyfinClient } from '../../api/jellyfin.js';
import { markProfileSelected, refreshCatalog } from '../../state.js';
import { router } from '../../core/router.js';
import { getSources, saveSource } from '../../core/storage.js';
import { clear, h } from '../../core/util.js';
import { icon, labeledInput, showToast } from '../components.js';

export async function setupScreen() {
  const sources = await getSources();

  const status = h('div', { class: 'setup-status' });

  const serverInput = { value: '' };
  const userInput = { value: '' };
  const passInput = { value: '' };

  const el = h(
    'div',
    { class: 'setup-screen' },
    h(
      'div',
      { class: 'setup-brand' },
      h('img', { class: 'setup-logo', src: vdcTvLogo, alt: 'VDC TV', draggable: 'false' }),
      h('p', { text: 'Your Jellyfin movies, series and music videos on the big screen.' }),
    ),
    h(
      'div',
      { class: 'setup-grid' },
      h(
        'section',
        { class: 'setup-card' },
        h(
          'div',
          { class: 'setup-card-head' },
          icon('server'),
          h(
            'div',
            {},
            h('h2', { text: 'Connect Jellyfin' }),
            h('p', { text: 'Sign in to your Jellyfin server to stream your own media library.' }),
          ),
        ),
        labeledInput({
          label: 'Server URL',
          placeholder: 'http://192.168.1.10:8096',
          onInput: (v) => (serverInput.value = v),
        }),
        labeledInput({ label: 'Username', onInput: (v) => (userInput.value = v) }),
        labeledInput({ label: 'Password', type: 'password', onInput: (v) => (passInput.value = v) }),
        h(
          'button',
          { class: 'btn primary wide', 'data-focusable': 'true', 'data-autofocus': 'true', onclick: connectJellyfin },
          'Connect Jellyfin',
        ),
        sources.length
          ? h(
              'button',
              {
                class: 'btn wide',
                style: { marginTop: '10px' },
                'data-focusable': 'true',
                onclick: () => router.navigate('sources'),
              },
              `Manage ${sources.length} connected source${sources.length === 1 ? '' : 's'}`,
            )
          : null,
      ),
    ),
    status,
  );

  async function run(label, fn) {
    clear(status);
    status.appendChild(h('div', { class: 'setup-loading' }, h('div', { class: 'spinner small' }), label));
    try {
      await fn();
    } catch (err) {
      console.error(err);
      clear(status);
      status.appendChild(h('div', { class: 'form-error', text: err.message || String(err) }));
      showToast(err.message || 'Something went wrong', { type: 'error' });
    }
  }

  async function finish(message) {
    status.innerHTML = '';
    const count = (await getSources()).filter((source) => source.type === 'jellyfin').length;
    if (count) {
      markProfileSelected();
      showToast(message);
      await refreshCatalog();
      router.navigate('home');
    }
  }

  async function connectJellyfin() {
    await run('Connecting to Jellyfin…', async () => {
      if (!serverInput.value) throw new Error('Enter the Jellyfin server URL');
      if (!userInput.value) throw new Error('Enter your username');
      const result = await JellyfinClient.connect({
        server: serverInput.value,
        username: userInput.value,
        password: passInput.value,
      });
      await saveSource({
        type: 'jellyfin',
        name: result.serverName,
        server: result.baseUrl,
        token: result.accessToken,
        userId: result.userId,
        userName: result.userName,
        serverId: result.serverId,
        priority: (await getSources()).length,
      });
      await finish(`Connected to ${result.serverName}`);
    });
  }

  return {
    el,
    destroy: () => {
      clear(status);
    },
  };
}
