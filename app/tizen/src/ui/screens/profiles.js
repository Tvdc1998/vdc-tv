/* ------------------------------------------------------------------
   Netflix / Disney+ style Profile Switcher, Editor & Avatar Picker
------------------------------------------------------------------ */

import avatarManifest from '../../data/avatars.json';
import { JellyfinClient } from '../../api/jellyfin.js';
import { focusManager } from '../../core/focus.js';
import { isBackEvent } from '../../core/keys.js';
import { router } from '../../core/router.js';
import {
  getCachedProfiles,
  getProfileCredentials,
  getProfileOverride,
  getSources,
  prefs,
  saveCachedProfiles,
  saveProfileCredentials,
  saveProfileOverride,
  saveSource,
} from '../../core/storage.js';
import { clear, h, hashString } from '../../core/util.js';
import { isProfileSelected, loadUserState, markProfileSelected, refreshCatalog } from '../../state.js';
import {
  closeTopModal,
  emptyState,
  icon,
  isModalOpen,
  loadingView,
  setActiveProfileCache,
  showModal,
  showToast,
} from '../components.js';

function avatarGradient(name = '') {
  const hue = parseInt(hashString(name).slice(0, 4), 16) % 360;
  return `linear-gradient(145deg, hsl(${hue} 58% 42%), hsl(${(hue + 40) % 360} 52% 22%))`;
}

function renderAvatarVisual(box, { name, avatarUrl, initialClass = 'profile-card-initial', size = 180, lazy = false } = {}) {
  const initial = (name || 'U').trim().charAt(0).toUpperCase() || 'U';
  if (avatarUrl) {
    box.appendChild(
      h('img', {
        src: avatarUrl,
        alt: name || 'Avatar',
        width: size,
        height: size,
        loading: lazy ? 'lazy' : 'eager',
        decoding: 'async',
        onerror: (e) => {
          e.target.replaceWith(h('span', { class: initialClass, text: initial }));
        },
      }),
    );
  } else {
    box.appendChild(h('span', { class: initialClass, text: initial }));
  }
}

export async function profilesScreen() {
  const launchMode = !isProfileSelected();
  const root = h('div', { class: 'screen profiles-screen' });
  const stage = h('div', { class: 'profiles-stage' });
  root.appendChild(stage);
  stage.appendChild(loadingView('Loading profiles…'));

  const sources = (await getSources()).filter((s) => s.type === 'jellyfin');
  if (!sources.length) {
    clear(stage);
    stage.appendChild(
      emptyState('No Jellyfin server connected', 'Connect a Jellyfin server first to switch profiles.', {
        label: 'Connect Jellyfin',
        onClick: () => router.navigate('setup'),
      }),
    );
    return { el: root };
  }

  const activeSource = sources[0];
  const profileMap = new Map();

  // Seed immediately from localStorage cache so all profiles appear right away.
  const cachedProfiles = getCachedProfiles(activeSource.server);
  for (const cached of cachedProfiles) {
    const key = cached.key || `${activeSource.server}::${cached.userId}`;
    profileMap.set(key, {
      key,
      userId: cached.userId || '',
      jellyfinName: cached.jellyfinName || cached.name || 'User',
      name: cached.name || cached.jellyfinName || 'User',
      server: cached.server || activeSource.server,
      serverName: cached.serverName || activeSource.name || 'Jellyfin',
      token: '',
      sourceId: cached.sourceId || activeSource.id,
      hasPassword: Boolean(cached.hasPassword),
      maxParentalRating: cached.maxParentalRating ?? null,
      primaryImageTag: cached.primaryImageTag || '',
      avatarUrl: cached.avatarUrl || '',
      active: cached.userId === activeSource.userId,
    });
  }

  for (const src of sources) {
    const client = new JellyfinClient({
      baseUrl: src.server,
      token: src.token,
      userId: src.userId,
      sourceId: src.id,
    });
    const key = `${src.server}::${src.userId}`;
    const existing = profileMap.get(key);
    const jellyfinName = src.userName || src.name || existing?.jellyfinName || 'User';
    const nextTag = src.primaryImageTag || existing?.primaryImageTag || '';
    const reuseCachedAvatar = existing?.avatarUrl && existing.primaryImageTag === nextTag;
    const avatarUrl = reuseCachedAvatar
      ? existing.avatarUrl
      : src.userId
        ? client.userImageUrl(src.userId, { maxWidth: 320, tag: nextTag })
        : '';
    profileMap.set(key, {
      key,
      userId: src.userId || '',
      jellyfinName,
      name: jellyfinName,
      server: src.server,
      serverName: src.name || 'Jellyfin',
      token: src.token || '',
      sourceId: src.id,
      hasPassword: existing?.hasPassword ?? false,
      maxParentalRating: existing?.maxParentalRating ?? null,
      primaryImageTag: nextTag,
      avatarUrl,
      active: src.id === activeSource.id && src.userId === activeSource.userId,
    });
  }

  function hydrateProfiles(list) {
    return list.map((profile) => {
      const override = getProfileOverride(profile.key);
      if (override?.name) profile.name = override.name;
      if (override?.avatarUrl) profile.avatarUrl = override.avatarUrl;

      const creds = getProfileCredentials(profile.key);
      if (creds?.token && !profile.token) {
        profile.token = creds.token;
      }
      if (creds?.primaryImageTag && !profile.primaryImageTag) {
        profile.primaryImageTag = creds.primaryImageTag;
      }
      if (creds && (profile.maxParentalRating === null || profile.maxParentalRating === undefined)) {
        profile.maxParentalRating = creds.maxParentalRating ?? null;
      }
      profile.savedPassword = creds?.password || '';
      profile.requirePassword = Boolean(creds?.requirePassword);
      profile.remembered = creds ? Boolean(creds.remembered) : Boolean(profile.token);

      if (profile.token && !creds) {
        saveProfileCredentials(profile.key, {
          token: profile.token,
          userId: profile.userId,
          jellyfinName: profile.jellyfinName,
          primaryImageTag: profile.primaryImageTag,
          maxParentalRating: profile.maxParentalRating ?? null,
          remembered: true,
          requirePassword: false,
        });
      }
      return profile;
    });
  }

  let profiles = hydrateProfiles([...profileMap.values()]);

  // Refresh the Jellyfin user list in the background so "Who's watching?" renders immediately.
  {
    const client = new JellyfinClient({
      baseUrl: activeSource.server,
      token: activeSource.token,
      userId: activeSource.userId,
      sourceId: activeSource.id,
    });
    Promise.race([
      client.getUsers(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
    ])
      .then((users) => {
        if (!Array.isArray(users) || !users.length || !root.isConnected) return;
        let changed = false;
        for (const user of users) {
          const key = `${activeSource.server}::${user.Id}`;
          const existing = profileMap.get(key);
          const nextTag = user.PrimaryImageTag || '';
          const maxParentalRating = user.Policy?.MaxParentalRating ?? null;
          if (existing) {
            const nameChanged = existing.jellyfinName !== (user.Name || existing.jellyfinName);
            const pwChanged = existing.hasPassword !== Boolean(user.HasPassword);
            const tagChanged = Boolean(nextTag) && existing.primaryImageTag !== nextTag;
            if (nameChanged || pwChanged || tagChanged) {
              changed = true;
            }
            existing.jellyfinName = user.Name || existing.jellyfinName;
            existing.name = existing.jellyfinName;
            if (nextTag) existing.primaryImageTag = nextTag;
            // Reuse cached avatar URL unless the image tag changed or we have no URL yet.
            if (!existing.avatarUrl || tagChanged) {
              existing.avatarUrl = client.userImageUrl(user.Id, { maxWidth: 320, tag: existing.primaryImageTag });
            }
            existing.hasPassword = Boolean(user.HasPassword);
            existing.maxParentalRating = maxParentalRating;
          } else {
            changed = true;
            const jellyfinName = user.Name || 'User';
            profileMap.set(key, {
              key,
              userId: user.Id,
              jellyfinName,
              name: jellyfinName,
              server: activeSource.server,
              serverName: activeSource.name || 'Jellyfin',
              token: '',
              sourceId: activeSource.id,
              hasPassword: Boolean(user.HasPassword),
              maxParentalRating,
              primaryImageTag: nextTag,
              avatarUrl: client.userImageUrl(user.Id, { maxWidth: 320, tag: nextTag }),
              active: user.Id === activeSource.userId,
            });
          }
        }
        const refreshed = hydrateProfiles([...profileMap.values()]);
        saveCachedProfiles(activeSource.server, refreshed);
        if (changed) {
          profiles = refreshed;
          if (viewMode === 'list' && !editMode) {
            renderListView();
          }
        }
      })
      .catch(() => {});
  }

  let viewMode = 'list'; // 'list' | 'edit' | 'avatar'
  let editMode = false;
  let editingProfile = null;
  let draft = { name: '', avatarUrl: '', avatarChanged: false, requirePassword: false };

  function focusStage() {
    requestAnimationFrame(() => {
      if (!root.isConnected || isModalOpen()) return;
      focusManager.focusFirst(stage);
    });
  }

  async function activateProfile(profile, password = '', { rememberOnTv = !profile.requirePassword, forceAuth = false } = {}) {
    let token = profile.token;
    let userId = profile.userId;
    let jellyfinName = profile.jellyfinName || profile.name;
    let primaryImageTag = profile.primaryImageTag || '';
    let maxParentalRating = profile.maxParentalRating ?? null;
    let savedPassword = profile.savedPassword || '';

    if (!token || forceAuth) {
      const auth = await JellyfinClient.connect({
        server: profile.server,
        username: jellyfinName,
        password,
      });
      token = auth.accessToken;
      userId = auth.userId || userId;
      jellyfinName = auth.userName || jellyfinName;
      primaryImageTag = auth.primaryImageTag || primaryImageTag;
      maxParentalRating = auth.maxParentalRating ?? maxParentalRating;
      if (rememberOnTv && password) {
        savedPassword = password;
      } else if (!rememberOnTv) {
        savedPassword = '';
      }
    }

    let client = new JellyfinClient({ baseUrl: profile.server, token, userId });
    if (!primaryImageTag || maxParentalRating === null || maxParentalRating === undefined) {
      try {
        const freshUser = await client.getCurrentUser();
        if (freshUser) {
          if (!primaryImageTag) primaryImageTag = freshUser.PrimaryImageTag || '';
          if (freshUser.Policy && (maxParentalRating === null || maxParentalRating === undefined)) {
            maxParentalRating = freshUser.Policy.MaxParentalRating ?? null;
          }
        }
      } catch (err) {
        if (err?.status === 401 && savedPassword) {
          const auth = await JellyfinClient.connect({
            server: profile.server,
            username: jellyfinName,
            password: savedPassword,
          });
          token = auth.accessToken;
          userId = auth.userId || userId;
          primaryImageTag = auth.primaryImageTag || primaryImageTag;
          maxParentalRating = auth.maxParentalRating ?? maxParentalRating;
          client = new JellyfinClient({ baseUrl: profile.server, token, userId });
        }
      }
    }

    const isKids = maxParentalRating !== null && maxParentalRating !== undefined;
    prefs.set('kidsTheme', isKids);
    document.body.classList.toggle('kids-theme', isKids);

    profile.token = token;
    profile.userId = userId;
    profile.primaryImageTag = primaryImageTag;
    profile.maxParentalRating = maxParentalRating;
    profile.savedPassword = savedPassword;
    profile.remembered = Boolean(rememberOnTv);
    profile.requirePassword = !rememberOnTv;

    saveProfileCredentials(profile.key, {
      token,
      userId,
      jellyfinName,
      primaryImageTag,
      maxParentalRating,
      password: rememberOnTv ? savedPassword : '',
      remembered: Boolean(rememberOnTv),
      requirePassword: !rememberOnTv,
    });
    saveCachedProfiles(activeSource.server, profiles);

    await saveSource({
      ...activeSource,
      id: profile.sourceId || activeSource.id,
      server: profile.server,
      token,
      userId,
      userName: jellyfinName,
      primaryImageTag,
      maxParentalRating,
      priority: 0,
    });

    if (profile.sourceId && profile.sourceId !== activeSource.id) {
      await saveSource({ ...activeSource, priority: 1 });
    }

    const override = getProfileOverride(profile.key);
    const displayName = override?.name || profile.name || jellyfinName;
    const displayAvatar = override?.avatarUrl || profile.avatarUrl || client.userImageUrl(userId, { maxWidth: 160, tag: primaryImageTag });

    setActiveProfileCache({
      sourceId: profile.sourceId || activeSource.id,
      userId,
      name: displayName,
      primaryImageTag,
      avatarUrl: displayAvatar,
    });

    markProfileSelected();
    showToast(launchMode ? `Welcome, ${displayName}` : `Switched to ${displayName}`);
    await Promise.allSettled([refreshCatalog(), loadUserState({ refresh: true })]);
    router.navigate('home', {}, { replace: launchMode });
  }

  function promptPasswordAndSwitch(profile) {
    let password = '';
    let visible = false;
    let rememberOnTv = !profile.requirePassword;
    const errEl = h('div', { class: 'form-error hidden' });
    const input = h('input', {
      class: 'text-input',
      type: 'password',
      placeholder: 'Enter profile password',
      'data-focusable': 'true',
      'data-autofocus': 'true',
      autocomplete: 'off',
      oninput: (e) => (password = e.target.value),
      onkeydown: (e) => {
        if (e.key === 'Enter') {
          e.stopPropagation();
          submit();
        }
      },
    });
    const toggleVisBtn = h(
      'button',
      {
        class: 'btn ghost small',
        type: 'button',
        'data-focusable': 'true',
        onclick: () => {
          visible = !visible;
          input.type = visible ? 'text' : 'password';
          toggleVisBtn.textContent = visible ? 'Hide' : 'Show';
        },
      },
      'Show',
    );
    const rememberToggleEl = h('span', { class: `toggle ${rememberOnTv ? 'on' : ''}` });
    const rememberRow = h(
      'button',
      {
        class: 'setting-row profile-toggle-row',
        type: 'button',
        'data-focusable': 'true',
        'aria-pressed': String(rememberOnTv),
        onclick: () => {
          rememberOnTv = !rememberOnTv;
          rememberToggleEl.classList.toggle('on', rememberOnTv);
          rememberRow.setAttribute('aria-pressed', String(rememberOnTv));
        },
      },
      h(
        'div',
        { class: 'setting-copy' },
        h('strong', { text: 'Remember on this TV' }),
        h('p', { text: 'Skip typing your password on future launches on this device.' }),
      ),
      h('div', { class: 'setting-control' }, rememberToggleEl),
    );

    const modal = showModal({
      title: `Sign in as ${profile.name}`,
      subtitle: `${profile.serverName} · Password required`,
      width: '520px',
      body: h(
        'div',
        {},
        h(
          'label',
          { class: 'field' },
          h('span', { class: 'field-label', text: 'Password' }),
          h('div', { class: 'password-input-row', 'data-focus-row': 'true' }, input, toggleVisBtn),
        ),
        rememberRow,
        errEl,
      ),
      actions: [
        { label: 'Cancel', onClick: (close) => close() },
        { label: 'Submit', primary: true, onClick: () => submit() },
      ],
    });

    async function submit() {
      errEl.classList.add('hidden');
      try {
        await activateProfile(profile, password, { rememberOnTv, forceAuth: true });
        modal.close();
      } catch (err) {
        errEl.textContent = err?.message ? `Authentication failed: ${err.message}` : 'Incorrect password or sign in failed';
        errEl.classList.remove('hidden');
      }
    }
  }

  async function onSelectProfile(profile) {
    if (editMode) {
      editingProfile = profile;
      draft = {
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        avatarChanged: false,
        requirePassword: Boolean(profile.requirePassword),
      };
      renderEditView();
      return;
    }
    if (!launchMode && profile.active) {
      markProfileSelected();
      router.navigate('home');
      return;
    }
    const needsUnlock = profile.hasPassword === true && (profile.requirePassword || !profile.remembered || !profile.token);
    if (needsUnlock) {
      promptPasswordAndSwitch(profile);
      return;
    }
    if (profile.token) {
      try {
        await activateProfile(profile, profile.savedPassword || '', {
          rememberOnTv: profile.remembered && !profile.requirePassword,
        });
      } catch (err) {
        if (err?.status === 401) {
          promptPasswordAndSwitch(profile);
          return;
        }
        showToast(`Could not switch profile: ${err.message}`, { type: 'error' });
      }
      return;
    }
    try {
      await activateProfile(profile, '', { rememberOnTv: true, forceAuth: true });
    } catch {
      promptPasswordAndSwitch(profile);
    }
  }

  function renderAvatarPickerView() {
    viewMode = 'avatar';
    root.classList.add('avatar-picker-mode');
    clear(stage);

    const categories = avatarManifest?.categories || [];
    const backBtn = h(
      'button',
      {
        class: 'btn ghost avatar-picker-back',
        'data-focusable': 'true',
        'data-autofocus': !draft.avatarUrl ? 'true' : null,
        onclick: () => renderEditView(),
      },
      icon('back'),
      'Back',
    );

    const header = h(
      'div',
      { class: 'avatar-picker-header' },
      backBtn,
      h('h1', { class: 'avatar-picker-title', text: 'Choose Avatar' }),
    );

    const listEl = h('div', { class: 'avatar-categories' });
    if (!categories.length) {
      listEl.appendChild(
        h('p', {
          class: 'profiles-sub',
          text: 'No bundled avatars found. Run npm run sync-avatars to import avatars.',
        }),
      );
    } else {
      let focusedFirst = false;
      for (const category of categories) {
        const row = h('div', { class: 'avatar-row', 'data-focus-row': 'true' });
        for (const avatar of category.avatars || []) {
          const isCurrent = draft.avatarUrl === avatar.url;
          const shouldAutofocus = isCurrent && !focusedFirst;
          if (shouldAutofocus) focusedFirst = true;

          row.appendChild(
            h(
              'button',
              {
                class: `avatar-choice ${isCurrent ? 'active' : ''}`,
                'data-focusable': 'true',
                'data-autofocus': shouldAutofocus ? 'true' : null,
                'aria-label': `${category.name} — ${avatar.name}`,
                title: avatar.name,
                onclick: () => {
                  draft.avatarUrl = avatar.url;
                  draft.avatarChanged = true;
                  renderEditView();
                },
              },
              h('img', {
                class: 'avatar-choice-img',
                src: avatar.url,
                alt: avatar.name,
                width: 128,
                height: 128,
                loading: 'lazy',
                decoding: 'async',
              }),
            ),
          );
        }
        listEl.appendChild(
          h(
            'section',
            { class: 'avatar-category' },
            h('h2', { class: 'avatar-category-title', text: category.name }),
            row,
          ),
        );
      }
    }

    stage.append(header, listEl);
    focusStage();
  }

  function renderEditView() {
    viewMode = 'edit';
    root.classList.remove('avatar-picker-mode');
    clear(stage);

    const avatarBox = h('div', {
      class: 'profile-edit-avatar-circle',
      style: { background: avatarGradient(draft.name || editingProfile.name) },
    });
    renderAvatarVisual(avatarBox, {
      name: draft.name || editingProfile.name,
      avatarUrl: draft.avatarUrl,
      initialClass: 'profile-card-initial',
    });

    const avatarBtn = h(
      'button',
      {
        class: 'profile-edit-avatar-btn',
        type: 'button',
        'data-focusable': 'true',
        'data-autofocus': 'true',
        'aria-label': 'Choose Avatar',
        onclick: () => renderAvatarPickerView(),
      },
      avatarBox,
      h('span', { class: 'profile-edit-avatar-badge', title: 'Choose Avatar' }, icon('pencil')),
    );

    const nameInput = h('input', {
      class: 'text-input profile-edit-input',
      type: 'text',
      value: draft.name,
      maxLength: 48,
      placeholder: 'Profile name',
      'data-focusable': 'true',
      oninput: (e) => {
        draft.name = e.target.value;
      },
      onkeydown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveChanges();
        }
      },
    });

    let saving = false;

    async function saveChanges() {
      if (saving) return;
      const nextName = draft.name.trim() || editingProfile.jellyfinName || editingProfile.name;
      const nameChanged = nextName !== (editingProfile.jellyfinName || editingProfile.name);
      const avatarChanged = Boolean(draft.avatarChanged && draft.avatarUrl);
      let nextAvatar = draft.avatarUrl || editingProfile.avatarUrl;
      let nextTag = editingProfile.primaryImageTag || '';

      if (editingProfile.server && editingProfile.userId && (nameChanged || avatarChanged)) {
        const token = editingProfile.token || activeSource.token || '';
        const authUserId = editingProfile.token ? editingProfile.userId : activeSource.userId;
        if (!token) {
          showToast('Sign in to this profile first to sync changes to Jellyfin.', { type: 'error' });
          return;
        }

        saving = true;
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving…';

        try {
          const jfClient = new JellyfinClient({
            baseUrl: editingProfile.server,
            token,
            userId: authUserId,
            sourceId: editingProfile.sourceId,
          });
          if (nameChanged) {
            await jfClient.updateUser(editingProfile.userId, { Name: nextName });
          }
          if (avatarChanged) {
            await jfClient.uploadUserImage(editingProfile.userId, draft.avatarUrl);
          }
          const freshUser = await jfClient.getUser(editingProfile.userId);
          nextTag = freshUser?.PrimaryImageTag || nextTag;
          const baseImg = jfClient.userImageUrl(editingProfile.userId, { maxWidth: 320, tag: nextTag });
          if (baseImg && (avatarChanged || !nextAvatar.startsWith('./avatars/'))) {
            nextAvatar = `${baseImg}&t=${Date.now()}`;
          }
        } catch (err) {
          saving = false;
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save';
          const msg = String(err?.message || err || 'Unknown error');
          const friendly = msg.includes('403')
            ? 'Jellyfin rejected the update: user policy does not allow profile or image changes.'
            : `Could not update Jellyfin profile: ${msg}`;
          showToast(friendly, { type: 'error' });
          return;
        }
      }

      saveProfileOverride(editingProfile.key, {
        name: nextName,
        avatarUrl: nextAvatar,
      });
      editingProfile.jellyfinName = nextName;
      editingProfile.name = nextName;
      editingProfile.primaryImageTag = nextTag;
      editingProfile.avatarUrl = nextAvatar;

      if (editingProfile.hasPassword) {
        const requirePassword = Boolean(draft.requirePassword);
        editingProfile.requirePassword = requirePassword;
        if (requirePassword) {
          editingProfile.remembered = false;
          editingProfile.savedPassword = '';
        }
        saveProfileCredentials(editingProfile.key, {
          requirePassword,
          remembered: requirePassword ? false : editingProfile.remembered,
          password: requirePassword ? '' : editingProfile.savedPassword || '',
          jellyfinName: nextName,
          primaryImageTag: nextTag,
        });
      } else if (editingProfile.token) {
        saveProfileCredentials(editingProfile.key, {
          jellyfinName: nextName,
          primaryImageTag: nextTag,
        });
      }

      if (activeSource && activeSource.userId === editingProfile.userId) {
        activeSource.userName = nextName;
        activeSource.primaryImageTag = nextTag;
        await saveSource(activeSource).catch(() => {});
      }

      const cached = prefs.get('activeProfile');
      if (cached && cached.userId === editingProfile.userId) {
        setActiveProfileCache({
          ...cached,
          name: nextName,
          primaryImageTag: nextTag,
          avatarUrl: nextAvatar,
        });
      }

      showToast(`Saved ${nextName}`);
      saveCachedProfiles(activeSource.server, profiles);
      renderListView();
    }

    const requirePwToggle = h('span', { class: `toggle ${draft.requirePassword ? 'on' : ''}` });
    const requirePwRow = editingProfile.hasPassword
      ? h(
          'button',
          {
            class: 'setting-row profile-toggle-row',
            type: 'button',
            'data-focusable': 'true',
            'aria-pressed': String(Boolean(draft.requirePassword)),
            onclick: () => {
              draft.requirePassword = !draft.requirePassword;
              requirePwToggle.classList.toggle('on', draft.requirePassword);
              requirePwRow.setAttribute('aria-pressed', String(draft.requirePassword));
            },
          },
          h(
            'div',
            { class: 'setting-copy' },
            h('strong', { text: 'Require password every time' }),
            h('p', { text: 'Ask for your password on each TV launch instead of remembering unlock.' }),
          ),
          h('div', { class: 'setting-control' }, requirePwToggle),
        )
      : null;

    const saveBtn = h(
      'button',
      {
        class: 'btn primary',
        type: 'button',
        'data-focusable': 'true',
        onclick: saveChanges,
      },
      'Save',
    );
    const cancelBtn = h(
      'button',
      {
        class: 'btn ghost',
        type: 'button',
        'data-focusable': 'true',
        onclick: () => renderListView(),
      },
      'Cancel',
    );

    stage.append(
      h('h1', { class: 'profiles-title', text: 'Edit Profile' }),
      h('p', { class: 'profiles-sub', text: 'Select the avatar to choose a new look' }),
      h(
        'div',
        { class: 'profile-edit-stage' },
        avatarBtn,
        h(
          'label',
          { class: 'field profile-edit-field' },
          h('span', { class: 'field-label', text: 'Profile Name' }),
          nameInput,
        ),
        requirePwRow,
        h('div', { class: 'profile-edit-actions', 'data-focus-row': 'true' }, saveBtn, cancelBtn),
      ),
    );
    focusStage();
  }

  function renderListView() {
    viewMode = 'list';
    root.classList.remove('avatar-picker-mode');
    clear(stage);

    const grid = h('div', { class: 'profile-grid', 'data-focus-row': 'true' });

    for (const profile of profiles) {
      const avatarBox = h('div', {
        class: 'profile-card-avatar',
        style: { background: avatarGradient(profile.name) },
      });
      renderAvatarVisual(avatarBox, {
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        initialClass: 'profile-card-initial',
      });

      if (editMode) {
        avatarBox.appendChild(h('span', { class: 'badge profile-edit-badge', title: 'Edit profile' }, icon('pencil')));
      } else if (profile.active) {
        avatarBox.appendChild(h('span', { class: 'badge profile-active-badge', text: 'Active' }));
      } else if (profile.hasPassword && (profile.requirePassword || !profile.remembered || !profile.token)) {
        avatarBox.appendChild(h('span', { class: 'badge lock-badge', title: 'Password required' }, icon('lock')));
      }
      if (profile.maxParentalRating !== null && profile.maxParentalRating !== undefined) {
        avatarBox.appendChild(h('span', { class: 'badge profile-kids-badge', text: 'Kids' }));
      }

      grid.appendChild(
        h(
          'button',
          {
            class: `profile-card ${profile.active ? 'active' : ''} ${editMode ? 'editing' : ''}`,
            'data-focusable': 'true',
            'data-autofocus': profile.active ? 'true' : null,
            onclick: () => onSelectProfile(profile),
          },
          avatarBox,
          h('span', { class: 'profile-card-name', text: profile.name }),
        ),
      );
    }

    const editToggleBtn = h(
      'button',
      {
        class: `btn ${editMode ? 'primary' : 'ghost'} profiles-edit-btn`,
        'data-focusable': 'true',
        onclick: () => {
          editMode = !editMode;
          renderListView();
        },
      },
      editMode ? null : icon('pencil'),
      editMode ? 'Done' : 'Edit Profiles',
    );

    const backBtn =
      launchMode || editMode
        ? null
        : h(
            'button',
            {
              class: 'btn ghost profiles-cancel',
              'data-focusable': 'true',
              onclick: () => router.back('home'),
            },
            icon('back'),
            'Back',
          );

    stage.append(
      h('h1', { class: 'profiles-title', text: "Who's watching?" }),
      h('p', {
        class: 'profiles-sub',
        text: editMode ? 'Select a profile to edit' : 'Select a profile to continue',
      }),
      grid,
      h('div', { class: 'profiles-actions', 'data-focus-row': 'true' }, editToggleBtn, backBtn),
    );
    focusStage();
  }

  renderListView();

  return {
    el: root,
    handleKey: (event) => {
      if (!isBackEvent(event)) return false;
      if (isModalOpen()) {
        event.preventDefault();
        closeTopModal();
        return true;
      }
      if (viewMode === 'avatar') {
        event.preventDefault();
        renderEditView();
        return true;
      }
      if (viewMode === 'edit') {
        event.preventDefault();
        renderListView();
        return true;
      }
      if (editMode) {
        event.preventDefault();
        editMode = false;
        renderListView();
        return true;
      }
      if (launchMode) {
        event.preventDefault();
        return true;
      }
      return false;
    },
  };
}
