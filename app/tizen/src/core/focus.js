/* ------------------------------------------------------------------
   Spatial focus navigation for TV remotes (Moonfin-inspired)

   - Horizontal moves inside a known row are a simple sibling walk.
   - Otherwise a directional move scores every visible focusable by how
     far it lies in the pressed direction and how far it is off the
     current cross axis. Edge gaps and cross distance are used instead
     of plain centre distance, so controls that are offset, have
     different sizes or sit in different rows still resolve to the
     nearest sensible target.
   - Strict pass: Moonfin-style "fully in that direction" candidates,
     scored by main edge gap + cross distance * 2.
   - Relaxed pass: when nothing lies fully in that direction (offset
     controls, overlapping rows) fall back to candidates whose centre
     is in that direction, scored by centre distance + cross distance * 2.
------------------------------------------------------------------ */

const FOCUSABLE = '[data-focusable]:not([disabled]):not([data-disabled="true"])';
const NATIVE_FOCUSABLE_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA']);
const ROW_SELECTOR =
  '.app-header, .row-scroller, .avatar-row, .hero-actions, .hero-dots, .profiles-actions, .profile-edit-actions, .password-input-row, .player-buttons, .player-timeline, .player-top-actions, .drawer-offset-buttons, .drawer-list, .chip-row, .modal-actions, .offset-control, .sub-toolbar, .detail-actions';

function ensureTabIndex(el) {
  if (!el || NATIVE_FOCUSABLE_TAGS.has(el.tagName)) return;
  if (!el.hasAttribute('tabindex') && el.tabIndex < 0) {
    el.tabIndex = 0;
  }
}

function isVisible(el) {
  if (!el || !el.isConnected) return false;
  if (el.disabled || el.dataset?.disabled === 'true') return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  // getClientRects also covers position:fixed elements (offsetParent is null for those).
  const rects = el.getClientRects();
  if (!rects.length) return false;
  const rect = rects[0];
  return rect.width > 0 && rect.height > 0;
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
    if (!el || this.current === el) return;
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

    const vScroller = el.closest('.screen-content, .profiles-screen.avatar-picker-mode, .modal-body, .sub-list');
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

  /** Moves focus inside the current row when the pressed direction is horizontal. */
  moveInRow(current, direction) {
    const row = current.closest(ROW_SELECTOR);
    if (!row || (direction !== 'left' && direction !== 'right')) return null;
    const siblings = row.querySelectorAll(FOCUSABLE);
    let idx = -1;
    for (let i = 0; i < siblings.length; i++) {
      if (siblings[i] === current) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return null;
    const step = direction === 'right' ? 1 : -1;
    for (let j = idx + step; j >= 0 && j < siblings.length; j += step) {
      const candidate = siblings[j];
      if (isVisible(candidate)) {
        this.focus(candidate);
        return true;
      }
    }
    // At the edge of an explicit row: stay put instead of jumping to another row.
    return false;
  }

  move(direction) {
    const current = isVisible(this.current) ? this.current : null;
    if (!current) {
      this.focusFirst();
      return false;
    }

    // Fast path: horizontal movement within the same row.
    if (direction === 'left' || direction === 'right') {
      const rowResult = this.moveInRow(current, direction);
      if (rowResult !== null) return rowResult;
    }

    const list = this.list();
    if (!list.length) return false;
    const from = current.getBoundingClientRect();
    const origin = center(from);
    const horizontal = direction === 'left' || direction === 'right';

    let bestStrict = null;
    let bestStrictScore = Infinity;
    let bestLoose = null;
    let bestLooseScore = Infinity;

    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (el === current) continue;
      const rect = el.getBoundingClientRect();
      const c = center(rect);

      // ---- Strict pass (edge based, like Moonfin's mosaic / panel mover) ----
      let strict = null;
      let main = 0;
      let cross = 0;
      let tie = 0;

      if (direction === 'right') {
        if (rect.left >= from.right - 1) {
          strict = 'right';
          main = Math.max(0, rect.left - from.right);
          // Vertical gap between the boxes; 0 when their rows overlap.
          cross = Math.max(0, Math.abs(c.y - origin.y) - (rect.height + from.height) / 2);
          tie = Math.abs(c.y - origin.y) * 0.02;
        }
      } else if (direction === 'left') {
        if (rect.right <= from.left + 1) {
          strict = 'left';
          main = Math.max(0, from.left - rect.right);
          cross = Math.max(0, Math.abs(c.y - origin.y) - (rect.height + from.height) / 2);
          tie = Math.abs(c.y - origin.y) * 0.02;
        }
      } else if (direction === 'down') {
        if (rect.top >= from.bottom - 1) {
          strict = 'down';
          main = Math.max(0, rect.top - from.bottom);
          cross = Math.abs(c.x - origin.x);
          // Overlap bonus: candidates sitting under the current box are preferred.
          const overlap = Math.max(0, Math.min(from.right, rect.right) - Math.max(from.left, rect.left));
          tie = -Math.min(overlap, 240) * 0.25;
        }
      } else if (direction === 'up') {
        if (rect.bottom <= from.top + 1) {
          strict = 'up';
          main = Math.max(0, from.top - rect.bottom);
          cross = Math.abs(c.x - origin.x);
          const overlap = Math.max(0, Math.min(from.right, rect.right) - Math.max(from.left, rect.left));
          tie = -Math.min(overlap, 240) * 0.25;
        }
      }

      if (strict) {
        const score = main + cross * 2 + tie;
        if (score < bestStrictScore) {
          bestStrictScore = score;
          bestStrict = el;
        }
        continue;
      }

      // ---- Relaxed pass (centre based) for offset / overlapping layouts ----
      const dx = c.x - origin.x;
      const dy = c.y - origin.y;
      let primary;
      let secondary;
      if (direction === 'right') {
        if (dx <= 1) continue;
        primary = dx;
        secondary = Math.abs(dy);
      } else if (direction === 'left') {
        if (dx >= -1) continue;
        primary = -dx;
        secondary = Math.abs(dy);
      } else if (direction === 'down') {
        if (dy <= 1) continue;
        primary = dy;
        secondary = Math.abs(dx);
      } else {
        if (dy >= -1) continue;
        primary = -dy;
        secondary = Math.abs(dx);
      }
      const overlap = horizontal
        ? Math.max(0, Math.min(from.bottom, rect.bottom) - Math.max(from.top, rect.top))
        : Math.max(0, Math.min(from.right, rect.right) - Math.max(from.left, rect.left));
      const score = primary + secondary * 2 - Math.min(overlap, 240) * 0.25;
      if (score < bestLooseScore) {
        bestLooseScore = score;
        bestLoose = el;
      }
    }

    const best = bestStrict || bestLoose;
    if (best) {
      this.focus(best);
      return true;
    }
    return false;
  }
}

export const focusManager = new FocusManager();
