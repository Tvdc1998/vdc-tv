/* ------------------------------------------------------------------
   Spatial focus navigation for TV remotes (zero-reflow fast paths)
------------------------------------------------------------------ */

const FOCUSABLE = '[data-focusable]:not([disabled]):not([data-disabled="true"])';
const NATIVE_FOCUSABLE_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA']);
const ROW_SELECTOR = '.row-scroller, .avatar-row, .main-nav, .hero-actions, .hero-dots, .profiles-actions, .profile-edit-actions, .password-input-row';

function ensureTabIndex(el) {
  if (!el || NATIVE_FOCUSABLE_TAGS.has(el.tagName)) return;
  if (!el.hasAttribute('tabindex') && el.tabIndex < 0) {
    el.tabIndex = 0;
  }
}

function isVisible(el) {
  if (!el || !el.isConnected) return false;
  if (el.offsetParent === null && el.tagName !== 'BODY') return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  return true;
}

function center(rect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

export class FocusManager {
  constructor() {
    this.scopes = [];
    this.current = null;
    document.addEventListener('focusin', (e) => {
      if (e.target?.matches?.(FOCUSABLE)) this.setCurrent(e.target);
    });
    document.addEventListener('focusout', (e) => {
      if (e.target === this.current) {
        e.target.classList.remove('focused');
        e.target.removeAttribute('data-focused');
      }
    });
  }

  get scope() {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i]?.isConnected) return this.scopes[i];
    }
    return document.getElementById('app') || document.body;
  }

  pushScope(el, { focus = true } = {}) {
    if (!el) return;
    this.scopes.push(el);
    if (focus) requestAnimationFrame(() => this.focusFirst(el));
  }

  popScope() {
    this.scopes.pop();
    requestAnimationFrame(() => this.focusFirst());
  }

  list(container = this.scope) {
    const raw = container.querySelectorAll(FOCUSABLE);
    const items = [];
    for (let i = 0; i < raw.length; i++) {
      const el = raw[i];
      if (isVisible(el)) {
        ensureTabIndex(el);
        items.push(el);
      }
    }
    return items;
  }

  setCurrent(el) {
    if (this.current === el) return;
    if (this.current) {
      this.current.classList.remove('focused');
      this.current.removeAttribute('data-focused');
    }
    this.current = el;
    el.classList.add('focused');
    el.setAttribute('data-focused', 'true');
  }

  scrollIntoViewFast(el) {
    const hPadding = 64;
    const hScroller = el.closest('.row-scroller, .avatar-row');
    if (hScroller && hScroller.scrollWidth > hScroller.clientWidth) {
      const left = el.offsetLeft - hScroller.offsetLeft;
      const right = left + el.offsetWidth;
      const viewLeft = hScroller.scrollLeft;
      const viewRight = viewLeft + hScroller.clientWidth;
      if (left < viewLeft + hPadding) {
        hScroller.scrollLeft = Math.max(0, left - hPadding);
      } else if (right > viewRight - hPadding) {
        hScroller.scrollLeft = right - hScroller.clientWidth + hPadding;
      }
    }

    const vScroller = el.closest('.screen-content, .profiles-screen.avatar-picker-mode');
    if (vScroller && vScroller.scrollHeight > vScroller.clientHeight) {
      const vPadding = 80;
      const elRect = el.getBoundingClientRect();
      const sRect = vScroller.getBoundingClientRect();
      if (elRect.top < sRect.top + vPadding) {
        vScroller.scrollTop -= sRect.top + vPadding - elRect.top;
      } else if (elRect.bottom > sRect.bottom - vPadding) {
        vScroller.scrollTop += elRect.bottom - (sRect.bottom - vPadding);
      }
    }
  }

  focus(el, { scroll = true } = {}) {
    if (!el || !isVisible(el)) return false;
    ensureTabIndex(el);
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
    this.setCurrent(el);
    if (scroll) {
      this.scrollIntoViewFast(el);
    }
    return true;
  }

  focusFirst(container = this.scope) {
    const list = this.list(container);
    if (!list.length) return false;
    const preferred = list.find((el) => el.dataset.autofocus === 'true') || list[0];
    return this.focus(preferred, { scroll: false });
  }

  focusSelector(selector) {
    const el = this.scope.querySelector(selector);
    return el ? this.focus(el) : false;
  }

  refresh() {
    if (!this.current || !isVisible(this.current)) this.focusFirst();
    else this.setCurrent(this.current);
  }

  move(direction) {
    const current = isVisible(this.current) ? this.current : null;
    if (!current) {
      this.focusFirst();
      return;
    }

    // Fast path: horizontal movement within the same row (zero getBoundingClientRect loop).
    if (direction === 'left' || direction === 'right') {
      // The header is a single visual strip even though the nav and the profile avatar live in
      // different containers. Treat it as one row so Settings <-> profile always lands correctly
      // instead of scoring against grid cards below.
      const row = current.closest('.app-header') || current.closest(ROW_SELECTOR);
      if (row) {
        const siblings = row.querySelectorAll(FOCUSABLE);
        let idx = -1;
        for (let i = 0; i < siblings.length; i++) {
          if (siblings[i] === current) {
            idx = i;
            break;
          }
        }
        if (idx !== -1) {
          const step = direction === 'right' ? 1 : -1;
          for (let j = idx + step; j >= 0 && j < siblings.length; j += step) {
            const candidate = siblings[j];
            if (isVisible(candidate)) {
              this.focus(candidate);
              return;
            }
          }
        }
      }
    }

    // General spatial navigation (used for Up/Down and cross-container Left/Right).
    const list = this.list();
    const from = current.getBoundingClientRect();
    const origin = center(from);

    let best = null;
    let bestScore = Infinity;

    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (el === current) continue;
      const rect = el.getBoundingClientRect();
      const c = center(rect);
      const dx = c.x - origin.x;
      const dy = c.y - origin.y;

      let primary;
      let secondary;
      if (direction === 'left') {
        if (dx > -8) continue;
        primary = -dx;
        secondary = Math.abs(dy);
      } else if (direction === 'right') {
        if (dx < 8) continue;
        primary = dx;
        secondary = Math.abs(dy);
      } else if (direction === 'up') {
        if (dy > -8) continue;
        primary = -dy;
        secondary = Math.abs(dx);
      } else {
        if (dy < 8) continue;
        primary = dy;
        secondary = Math.abs(dx);
      }

      const overlap =
        direction === 'left' || direction === 'right'
          ? Math.max(0, Math.min(from.bottom, rect.bottom) - Math.max(from.top, rect.top))
          : Math.max(0, Math.min(from.right, rect.right) - Math.max(from.left, rect.left));
      const overlapBonus = Math.min(overlap, 240) * 1.6;

      const score = primary + secondary * 1.7 - overlapBonus;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (best) this.focus(best);
  }
}

export const focusManager = new FocusManager();
