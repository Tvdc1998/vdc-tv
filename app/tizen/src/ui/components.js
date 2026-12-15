/* ------------------------------------------------------------------
   Shared UI building blocks: header shell, cards, rows, modal, PIN gate
------------------------------------------------------------------ */

import vdcTvLogo from '../assets/vdc-tv-logo.png';
import { focusManager } from '../core/focus.js';
import { router } from '../core/router.js';
import { getProfileOverride, getSources, prefs } from '../core/storage.js';
import { clear, escapeHtml, formatClock, formatRuntime, h, hashString, sha256 } from '../core/util.js';

/* ------------------------------- Icons ------------------------------- */

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-6h6v6"/>',
  live: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M8 3l4 3 4-3"/>',
  guide: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  movie: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 15h18M9 4v16"/>',
  series: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 3h8M10 11l5 3-5 3z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  heart: '<path d="M20.8 5.6a5.5 5.5 0 0 0-7.8 0L12 6.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 22l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21h-4v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3v-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6V3h4v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.1v4h-.1a1.7 1.7 0 0 0-1.6 1z"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
  back: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
  star: '<path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5L3.6 9.8l6.5-.9z"/>',
  cc: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 10a2 2 0 1 0 0 4M17 10a2 2 0 1 0 0 4"/>',
  audio: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11"/>',
  speed: '<path d="M12 20a8 8 0 1 1 8-8"/><path d="m12 12 4-4"/><path d="M4 12h2M18 12h2M12 4v2M12 18v2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.2-2.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/><path d="M10 11v6M14 11v6"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M17 4a4 4 0 0 1 0 8M22 21a6 6 0 0 0-4-5.6"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 21h16"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  radio: '<circle cx="12" cy="12" r="3"/><path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 17.7a8 8 0 0 0 0-11.4M3.5 3.5a12 12 0 0 0 0 17M20.5 20.5a12 12 0 0 0 0-17"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="m21 16-5-5-4 4-3-3-6 5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  rewind: '<path d="M11 19V5l-8 7z"/><path d="M21 19V5l-8 7z"/>',
  forward: '<path d="M13 5v14l8-7z"/><path d="M3 5v14l8-7z"/>',
  restart: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  next: '<path d="M5 5l9 7-9 7z"/><path d="M19 5v14"/>',
  chapters: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  stats: '<path d="M4 20V11M10 20V4M16 20v-8M22 20H2"/>',
};

export function icon(name, className = 'ico') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  svg.innerHTML = ICONS[name] || '';
  return svg;
}

/* ------------------------------- Header ------------------------------- */

const NAV = [
  { route: 'home', label: 'Home', icon: 'home' },
  { route: 'favorites', label: 'Favorites', icon: 'heart' },
  { route: 'search', label: 'Search', icon: 'search' },
  { route: 'settings', label: 'Settings', icon: 'settings' },
];

let activeProfileCache = prefs.get('activeProfile') || null;

export function setActiveProfileCache(profile) {
  activeProfileCache = profile || null;
  try {
    prefs.set('activeProfile', activeProfileCache);
  } catch {
    /* ignore */
  }
}

function buildUserAvatarUrl(server, userId, token, tag = '') {
  const base = String(server || '').replace(/\/+$/, '');
  if (!base || !userId) return '';
  const q = new URLSearchParams({ maxWidth: '160', quality: '90' });
  if (tag) q.set('tag', tag);
  if (token) q.set('api_key', token);
  return `${base}/Users/${encodeURIComponent(userId)}/Images/Primary?${q}`;
}

async function resolveActiveProfile() {
  try {
    const sources = await getSources();
    const jf = sources.find((s) => s.type === 'jellyfin');
    if (!jf) return activeProfileCache;

    let tag = jf.primaryImageTag || (activeProfileCache?.userId === jf.userId ? activeProfileCache?.primaryImageTag || '' : '');
    let name = jf.userName || jf.name || 'Profile';

    if (!tag && jf.server && jf.userId && jf.token) {
      try {
        const { JellyfinClient } = await import('../api/jellyfin.js');
        const user = await new JellyfinClient({ baseUrl: jf.server, token: jf.token, userId: jf.userId }).getCurrentUser();
        if (user) {
          tag = user.PrimaryImageTag || '';
          name = user.Name || name;
        }
      } catch {
        /* optional */
      }
    }

    const override = jf.server && jf.userId ? getProfileOverride(`${jf.server}::${jf.userId}`) : null;
    const resolved = {
      sourceId: jf.id,
      userId: jf.userId || '',
      name: override?.name || name,
      primaryImageTag: tag,
      avatarUrl: override?.avatarUrl || buildUserAvatarUrl(jf.server, jf.userId, jf.token, tag),
    };
    setActiveProfileCache(resolved);
    return resolved;
  } catch {
    return activeProfileCache;
  }
}

function renderProfileAvatarContent(btn, profile) {
  if (!profile) {
    btn.replaceChildren(h('span', { class: 'profile-avatar-initial', text: '' }));
    return;
  }
  const name = profile.name || 'User';
  const initial = name.trim().charAt(0).toUpperCase() || 'U';
  const avatarKey = `${profile.userId || 'none'}-${profile.primaryImageTag || 'none'}-${profile.avatarUrl || 'none'}`;
  btn.title = `Switch profile (${name})`;
  btn.setAttribute('aria-label', `Switch profile: ${name}`);

  const existingImg = btn.querySelector('img.profile-avatar-img');
  if (existingImg && existingImg.dataset.avatarKey === avatarKey) {
    return;
  }

  const fallback = () => h('span', { class: 'profile-avatar-initial', text: initial });
  if (profile.avatarUrl) {
    const img = h('img', {
      class: 'profile-avatar-img',
      src: profile.avatarUrl,
      alt: name,
      decoding: 'async',
      'data-avatar-key': avatarKey,
      onerror: (e) => {
        if (e.target.dataset.avatarKey === avatarKey) {
          e.target.replaceWith(fallback());
        }
      },
    });
    btn.replaceChildren(img);
  } else {
    btn.replaceChildren(fallback());
  }
}

export function screenShell({ active = 'home', title = '', subtitle = '', transparent = false } = {}) {
  const clock = h('div', { class: 'clock', text: formatClock(Date.now()) });
  const profileBtn = h('button', {
    class: `profile-avatar-btn ${active === 'profiles' ? 'active' : ''}`,
    'data-focusable': 'true',
    'aria-label': 'Switch profile',
    onclick: () => router.navigate('profiles'),
  });
  renderProfileAvatarContent(profileBtn, activeProfileCache);
  resolveActiveProfile().then((profile) => {
    if (profile && profileBtn.isConnected) renderProfileAvatarContent(profileBtn, profile);
  });

  const nav = h(
    'nav',
    { class: 'main-nav', 'data-focus-row': 'true' },
    ...NAV.map((item) =>
      h(
        'button',
        {
          class: `nav-item ${active === item.route ? 'active' : ''}`,
          'data-focusable': 'true',
          'data-autofocus': active === item.route ? 'true' : null,
          onclick: () => router.navigate(item.route),
        },
        icon(item.icon),
        h('span', { text: item.label }),
      ),
    ),
  );

  const header = h(
    'header',
    { class: `app-header ${transparent ? 'transparent' : ''}` },
    h(
      'div',
      { class: 'brand', onclick: () => router.navigate('home'), 'aria-label': 'VDC TV home' },
      h('img', { class: 'brand-logo', src: vdcTvLogo, alt: 'VDC TV', draggable: 'false' }),
    ),
    nav,
    h(
      'div',
      { class: 'header-right' },
      profileBtn,
      clock,
    ),
  );

  const content = h('div', { class: 'screen-content' });
  const el = h('div', { class: 'screen' }, header, content);

  const timer = setInterval(() => {
    clock.textContent = formatClock(Date.now());
  }, 30_000);

  el._destroy = () => clearInterval(timer);

  if (title) {
    content.appendChild(
      h(
        'div',
        { class: 'screen-heading' },
        h('h1', { text: title }),
        subtitle ? h('p', { text: subtitle }) : null,
      ),
    );
  }

  return { el, content, header, nav, destroy: () => clearInterval(timer) };
}

/* ------------------------------- Posters ------------------------------- */

function hueFor(text = '') {
  return parseInt(hashString(text).slice(0, 4), 16) % 360;
}

export function posterBackground(item) {
  const hue = hueFor(item.name || item.title || item.id || '');
  return `linear-gradient(150deg, hsl(${hue} 42% 26%), hsl(${(hue + 48) % 360} 38% 12%) 65%, #0b0d12)`;
}

function sizedCardImageUrl(url, maxWidth, quality = 80) {
  if (!url || typeof url !== 'string') return '';
  if (!url.includes('/Images/') || !url.includes('maxWidth=')) return url;
  return url
    .replace(/([?&])maxWidth=\d+/, `$1maxWidth=${maxWidth}`)
    .replace(/([?&])quality=\d+/, `$1quality=${quality}`);
}

export function posterEl(item, { badge = '', progress = 0, wide = false } = {}) {
  const wrap = h('div', { class: `poster ${wide ? 'wide' : ''}` });
  wrap.style.background = posterBackground(item);
  const initials = (item.logoText || item.name || item.title || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  wrap.appendChild(h('div', { class: 'poster-initials', text: initials }));
  const targetWidth = wide ? 480 : 320;
  const rawPrimary = wide ? item.thumb || item.backdrop || item.logo : item.logo || item.backdrop;
  const rawFallback = wide ? item.backdrop || item.logo : item.backdrop;
  const primaryImg = sizedCardImageUrl(rawPrimary, targetWidth);
  const fallbackImg = sizedCardImageUrl(rawFallback, targetWidth);
  if (primaryImg) {
    const img = h('img', {
      class: 'poster-img',
      src: primaryImg,
      alt: '',
      loading: 'lazy',
      decoding: 'async',
      onerror: (e) => {
        if (fallbackImg && e.target.src !== fallbackImg) {
          e.target.src = fallbackImg;
        } else {
          e.target.remove();
        }
      },
    });
    wrap.appendChild(img);
  }
  if (badge) wrap.appendChild(h('span', { class: 'badge', text: badge }));
  if (item.locked) wrap.appendChild(h('span', { class: 'badge lock-badge' }, icon('lock')));
  if (progress > 0.01) {
    wrap.appendChild(
      h('div', { class: 'card-progress' }, h('span', { style: { width: `${Math.min(100, progress * 100)}%` } })),
    );
  }
  return wrap;
}

export function mediaCard(item, { onSelect, subtitle, badge, progress = 0, wide = false } = {}) {
  const sub =
    subtitle ??
    [item.year, item.rating ? `★ ${item.rating}` : '', item.group].filter(Boolean).join('  ·  ');
  const subLines = Array.isArray(sub) ? sub.filter(Boolean) : sub ? [sub] : [];
  return h(
    'button',
    {
      class: `media-card ${wide ? 'wide' : ''}`,
      'data-focusable': 'true',
      onclick: () => onSelect?.(item),
    },
    posterEl(item, { badge, progress, wide }),
    h('div', { class: 'card-title', text: item.name || item.title || 'Untitled' }),
    ...subLines.map((line) => h('div', { class: 'card-sub', text: line })),
  );
}

export function mediaRow({ title, items, onSelect, subtitleFn, badgeFn, progressFn, moreRoute, wide = false } = {}) {
  if (!items?.length) return null;
  const row = h('div', { class: `media-row ${wide ? 'wide' : ''}`, 'data-focus-row': 'true' });
  const head = h(
    'div',
    { class: 'row-head' },
    h('h2', { text: title }),
    moreRoute
      ? h(
          'button',
          {
            class: 'text-btn',
            'data-focusable': 'true',
            onclick: () => router.navigate(moreRoute, moreRoute === 'movies' ? { type: 'movies' } : {}),
          },
          'See all',
          icon('chevron'),
        )
      : null,
  );
  const scroller = h(
    'div',
    { class: `row-scroller ${wide ? 'wide' : ''}` },
    ...items.slice(0, 16).map((item) =>
      mediaCard(item, {
        onSelect,
        subtitle: subtitleFn?.(item),
        badge: badgeFn?.(item),
        progress: progressFn?.(item) || 0,
        wide,
      }),
    ),
  );
  row.append(head, scroller);
  return row;
}

export function viewModeToggle({ mode = 'poster', onToggle } = {}) {
  const isThumb = mode === 'thumb';
  return h(
    'button',
    {
      class: `chip view-mode-btn ${isThumb ? 'active' : ''}`,
      'data-focusable': 'true',
      'data-view-mode': isThumb ? 'thumb' : 'poster',
      'aria-label': isThumb ? 'Switch to poster view' : 'Switch to thumbnail view',
      onclick: () => onToggle?.(isThumb ? 'poster' : 'thumb'),
    },
    icon('image'),
    h('span', { text: isThumb ? 'Thumbnail' : 'Poster' }),
  );
}

/* ------------------------------- Feedback ------------------------------- */

export function showToast(message, { type = 'info', duration = 3200 } = {}) {
  const el = h('div', { class: `toast ${type}` }, icon(type === 'error' ? 'info' : 'check'), h('span', { text: message }));
  document.getElementById('portal')?.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, duration);
}

export function loadingView(label = 'Loading…') {
  return h(
    'div',
    { class: 'loading-view' },
    h('div', { class: 'spinner' }),
    h('p', { text: label }),
  );
}

export function emptyState(title, text, action) {
  return h(
    'div',
    { class: 'empty-state' },
    icon('film'),
    h('h2', { text: title }),
    h('p', { text }),
    action
      ? h(
          'button',
          {
            class: 'btn primary',
            'data-focusable': 'true',
            'data-autofocus': 'true',
            onclick: action.onClick,
          },
          action.label,
        )
      : null,
  );
}

/* ------------------------------- Modal ------------------------------- */

const modalStack = [];

export function isModalOpen() {
  return modalStack.length > 0;
}

export function closeTopModal(result) {
  const top = modalStack[modalStack.length - 1];
  if (top) top.close(result);
  return Boolean(top);
}

export function closeAllModals() {
  while (modalStack.length) closeTopModal();
}

export function showModal({
  title,
  subtitle,
  body,
  actions = [],
  width = '720px',
  dismissible = true,
  className = '',
  onClose,
} = {}) {
  const previousFocus = document.activeElement;
  const footer = h(
    'div',
    { class: 'modal-actions' },
    ...actions.map((action) =>
      h(
        'button',
        {
          class: `btn ${action.primary ? 'primary' : ''} ${action.danger ? 'danger' : ''}`,
          'data-focusable': 'true',
          'data-autofocus': action.autofocus ? 'true' : null,
          onclick: () => action.onClick?.(close, overlay),
        },
        action.label,
      ),
    ),
    dismissible && !actions.length
      ? h('button', { class: 'btn', 'data-focusable': 'true', onclick: () => close() }, 'Close')
      : null,
  );

  const dialog = h(
    'div',
    { class: `modal ${className}`, style: { maxWidth: width }, role: 'dialog', 'aria-modal': 'true' },
    h(
      'div',
      { class: 'modal-head' },
      h('div', {}, h('h2', { text: title || '' }), subtitle ? h('p', { text: subtitle }) : null),
      dismissible
        ? h(
            'button',
            {
              class: 'icon-btn',
              'data-focusable': 'true',
              'aria-label': 'Close',
              onclick: () => close(),
            },
            icon('close'),
          )
        : null,
    ),
    h('div', { class: 'modal-body' }, body || null),
    footer.childNodes.length ? footer : null,
  );

  const overlay = h(
    'div',
    {
      class: 'modal-overlay',
      onclick: (e) => {
        if (e.target === overlay && dismissible) close();
      },
    },
    dialog,
  );

  document.getElementById('portal').appendChild(overlay);
  modalStack.push({ overlay, dialog, close });
  focusManager.pushScope(dialog, { focus: false });
  requestAnimationFrame(() => focusManager.focusFirst(dialog));

  function close(result) {
    const idx = modalStack.findIndex((m) => m.overlay === overlay);
    if (idx === -1) return;
    modalStack.splice(idx, 1);
    focusManager.popScope();
    overlay.classList.add('closing');
    setTimeout(() => overlay.remove(), 180);
    try {
      onClose?.(result);
    } finally {
      if (previousFocus && previousFocus.isConnected) focusManager.focus(previousFocus, { scroll: false });
    }
  }

  return { overlay, dialog, body: dialog.querySelector('.modal-body'), close, actions: footer };
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmLabel = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    showModal({
      title,
      body: h('p', { class: 'modal-text', text: message }),
      actions: [
        { label: 'Cancel', onClick: (close) => { close(); done(false); } },
        {
          label: confirmLabel,
          primary: !danger,
          danger,
          autofocus: true,
          onClick: (close) => {
            close();
            done(true);
          },
        },
      ],
      onClose: () => done(false),
    });
  });
}

/* ------------------------------- PIN gate ------------------------------- */

let sessionUnlocked = false;

export function setSessionUnlocked(value) {
  sessionUnlocked = Boolean(value);
}

export function isSessionUnlocked() {
  return sessionUnlocked;
}

export function parentalActive() {
  return Boolean(prefs.get('parentalEnabled') && prefs.get('parentalPinHash'));
}

export async function verifyPin(pin) {
  const stored = prefs.get('parentalPinHash');
  if (!stored) return true;
  return (await sha256(String(pin))) === stored;
}

export function promptPin({ title = 'Enter PIN', subtitle = 'Parental controls are enabled.' } = {}) {
  return new Promise((resolve) => {
    let value = '';
    let settled = false;
    const display = h('div', { class: 'pin-display', text: '••••' });
    const error = h('div', { class: 'pin-error', text: '' });

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (ok) setSessionUnlocked(true);
      modal.close();
      resolve(ok);
    };

    const update = () => {
      display.textContent = value.replace(/./g, '•').padEnd(4, '·');
    };

    const keypad = h('div', { class: 'pin-pad', 'data-focus-row': 'true' });
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'OK'];
    for (const key of keys) {
      keypad.appendChild(
        h(
          'button',
          {
            class: `pin-key ${key === 'OK' ? 'primary' : ''}`,
            'data-focusable': 'true',
            onclick: async () => {
              if (key === 'Clear') {
                value = value.slice(0, -1);
                error.textContent = '';
              } else if (key === 'OK') {
                if (await verifyPin(value)) finish(true);
                else {
                  error.textContent = 'Incorrect PIN';
                  value = '';
                }
              } else if (value.length < 8) {
                value += key;
              }
              update();
            },
          },
          key,
        ),
      );
    }

    const body = h(
      'div',
      { class: 'pin-body' },
      display,
      error,
      keypad,
      h(
        'button',
        {
          class: 'text-btn',
          'data-focusable': 'true',
          onclick: () => finish(false),
        },
        'Cancel',
      ),
    );

    const modal = showModal({
      title,
      subtitle,
      body,
      width: '460px',
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });
    requestAnimationFrame(() => focusManager.focusSelector?.('#portal .pin-key'));
  });
}

export async function guardParental() {
  if (!parentalActive() || isSessionUnlocked()) return true;
  return promptPin({ title: 'Parental lock', subtitle: 'Enter your PIN to open this content.' });
}

/* ------------------------------- Inputs ------------------------------- */

export function labeledInput({ label, value = '', placeholder = '', type = 'text', onInput, onEnter } = {}) {
  const input = h('input', {
    class: 'text-input',
    type,
    value,
    placeholder,
    'data-focusable': 'true',
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: (e) => onInput?.(e.target.value),
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.stopPropagation();
        onEnter?.(e.target.value);
      }
    },
  });
  return h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), input);
}

export function selectField({ label, value = '', options = [], onChange } = {}) {
  const select = h(
    'select',
    {
      class: 'text-input select-input',
      'data-focusable': 'true',
      onchange: (e) => onChange?.(e.target.value),
    },
    ...options.map((opt) =>
      h('option', { value: opt.value, selected: String(opt.value) === String(value) }, opt.label),
    ),
  );
  return h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), select);
}

export { clear, escapeHtml, formatRuntime, h };
