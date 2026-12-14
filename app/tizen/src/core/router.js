/* ------------------------------------------------------------------
   Hash router with per-screen mount/unmount lifecycle
------------------------------------------------------------------ */

import { clear } from './util.js';

class Router {
  constructor() {
    this.routes = new Map();
    this.current = null;
    this.stack = [];
    this.onAfterRender = null;
    this.rendering = false;
    this.renderedHash = null;
    this.pendingHash = null;
    this.noPush = false;
    window.addEventListener('hashchange', () => this.renderFromHash());
  }

  register(name, factory) {
    this.routes.set(name, factory);
  }

  start(fallback = 'home') {
    if (!window.location.hash) {
      this.navigate(fallback, {}, { replace: true });
    } else {
      this.renderFromHash();
    }
  }

  parse() {
    const raw = window.location.hash.replace(/^#\/?/, '');
    const [name, query] = raw.split('?');
    const params = {};
    if (query) {
      new URLSearchParams(query).forEach((v, k) => {
        params[k] = v;
      });
    }
    return { name: name || 'home', params };
  }

  navigate(name, params = {}, { replace = false } = {}) {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
    }
    const hash = `#/${name}${query.toString() ? `?${query}` : ''}`;
    if (replace) {
      window.location.replace(hash);
      if (window.location.hash === hash) this.renderFromHash(true);
    } else if (window.location.hash === hash) {
      this.renderFromHash(true);
    } else {
      window.location.hash = hash;
    }
  }

  back(fallback = 'home') {
    if (this.stack.length > 1) {
      // Drop the current entry and return to the one below it without
      // pushing a duplicate entry (which otherwise causes back-loops).
      this.stack.pop();
      const prev = this.stack[this.stack.length - 1];
      this.noPush = true;
      this.navigate(prev.name, prev.params, { replace: true });
    } else {
      this.stack = [{ name: fallback, params: {} }];
      this.noPush = true;
      this.navigate(fallback, {}, { replace: true });
    }
  }

  /** Removes trailing history entries for a screen (e.g. autoplay hops between players). */
  dropTrailing(name) {
    while (this.stack.length && this.stack[this.stack.length - 1]?.name === name) {
      this.stack.pop();
    }
  }

  /** Shows a screen in place of the current one, without adding a Back entry. */
  replaceCurrent(name, params = {}) {
    this.noPush = true;
    this.navigate(name, params, { replace: true });
  }

  async renderFromHash(force = false) {
    const hash = window.location.hash;
    if (this.rendering) {
      this.pendingHash = hash;
      return;
    }
    if (!force && hash === this.renderedHash) return;

    this.rendering = true;
    const { name, params } = this.parse();
    const factory = this.routes.get(name) || this.routes.get('home');
    const root = document.getElementById('app');
    const pushEntry = !this.noPush && hash !== this.renderedHash;
    this.noPush = false;
    try {
      if (!factory) return;

      if (this.current?.destroy) {
        try {
          this.current.destroy();
        } catch (err) {
          console.error('[router] destroy failed', err);
        }
      }

      clear(root);
      document.body.dataset.screen = name;
      if (pushEntry) {
        this.stack.push({ name, params });
        if (this.stack.length > 30) this.stack.shift();
      }

      try {
        const view = await factory(params);
        if (!view?.el) throw new Error(`Screen "${name}" returned no element`);
        root.appendChild(view.el);
        this.current = view;
        this.onAfterRender?.(name, view);
      } catch (err) {
        console.error('[router] render failed', err);
        root.innerHTML = `<div class="fatal-error"><h1>Unable to open this screen</h1><p>${String(
          err?.message || err,
        )}</p></div>`;
      }
    } finally {
      this.rendering = false;
      this.renderedHash = hash;
      if (this.pendingHash && this.pendingHash !== hash) {
        this.pendingHash = null;
        this.renderFromHash();
      } else {
        this.pendingHash = null;
      }
    }
  }
}

export const router = new Router();
