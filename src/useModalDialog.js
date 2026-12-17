import { useLayoutEffect, useRef } from 'react';

const TABBABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  'details > summary:first-of-type',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK']);

const activeModals = [];
const inertLocks = new WeakMap();

function isFocusCandidate(el, { requireTabbable = true } = {}) {
  if (!(el instanceof HTMLElement)) return false;
  if (requireTabbable && el.tabIndex < 0) return false;
  if (el.hasAttribute('disabled') || el.closest('fieldset[disabled]')) return false;
  if (el.hidden || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  const closedDetails = el.closest('details:not([open])');
  if (closedDetails && !(el.tagName === 'SUMMARY' && el.parentElement === closedDetails)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  return el.getClientRects().length > 0;
}

/** Return visible, enabled, non-inert tabbable controls inside `container` in DOM order. */
export function getTabbableElements(container) {
  if (!(container instanceof HTMLElement)) return [];
  const all = container.querySelectorAll(TABBABLE_SELECTOR);
  const out = [];
  for (const el of all) {
    if (isFocusCandidate(el, { requireTabbable: true })) out.push(el);
  }
  return out;
}

function lockBackground(container, { keepHeaderInteractive = false } = {}) {
  const host = container.closest('.app') || container.parentElement || document.body;
  if (!host) return [];
  let branch = container;
  while (branch && branch.parentElement !== host) branch = branch.parentElement;
  const locked = [];
  for (const el of host.children) {
    if (el === branch) continue;
    if (el.classList?.contains('window-controls')) continue;
    if (keepHeaderInteractive && (el.classList?.contains('app-shell-header') || el.classList?.contains('chat-fab'))) continue;
    if (SKIP_TAGS.has(el.tagName)) continue;
    let entry = inertLocks.get(el);
    if (!entry) {
      entry = {
        count: 0,
        hadInert: Boolean(el.inert),
        prevAriaHidden: el.getAttribute('aria-hidden'),
      };
      inertLocks.set(el, entry);
    }
    entry.count += 1;
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    locked.push(el);
  }
  return locked;
}

function unlockBackground(locked) {
  for (const el of locked) {
    const entry = inertLocks.get(el);
    if (!entry) continue;
    entry.count -= 1;
    if (entry.count > 0) continue;
    inertLocks.delete(el);
    el.inert = entry.hadInert;
    if (!entry.hadInert) el.removeAttribute('inert');
    if (entry.prevAriaHidden === null) el.removeAttribute('aria-hidden');
    else el.setAttribute('aria-hidden', entry.prevAriaHidden);
  }
}

/**
 * Shared accessible modal behavior: captures the opening element, marks background siblings inert,
 * moves initial focus into `containerRef`, traps Tab/Shift+Tab within visible dialog controls,
 * handles Escape, and unlocks background before restoring focus to the opening element.
 */
export function useModalDialog(containerRef, { onClose, onEscape, initialFocusRef, enabled = true, keepHeaderInteractive = false } = {}) {
  const callbacksRef = useRef({ onClose, onEscape, initialFocusRef });
  callbacksRef.current = { onClose, onEscape, initialFocusRef };

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!enabled || !(container instanceof HTMLElement)) return undefined;

    // Capture opener BEFORE locking background inert, because setting inert blurs it.
    const rawActive = document.activeElement;
    const opener =
      rawActive instanceof HTMLElement &&
      rawActive !== document.body &&
      rawActive !== document.documentElement &&
      !container.contains(rawActive)
        ? rawActive
        : null;

    const token = { container };
    activeModals.push(token);
    const locked = lockBackground(container, { keepHeaderInteractive });

    const isTopmost = () => activeModals[activeModals.length - 1] === token;

    const focusInitial = () => {
      const active = document.activeElement;
      if (active && active !== container && container.contains(active)) return;

      const requested = callbacksRef.current.initialFocusRef?.current;
      if (requested && container.contains(requested) && isFocusCandidate(requested, { requireTabbable: false })) {
        requested.focus({ preventScroll: true });
        return;
      }

      const autoFocused = container.querySelector('[autofocus]');
      if (autoFocused && isFocusCandidate(autoFocused, { requireTabbable: false })) {
        autoFocused.focus({ preventScroll: true });
        return;
      }

      const tabbables = getTabbableElements(container);
      (tabbables[0] || container).focus({ preventScroll: true });
    };

    focusInitial();

    const onKeyDown = (event) => {
      if (!isTopmost()) return;

      if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const tabbables = getTabbableElements(container);
        if (!tabbables.length) {
          event.preventDefault();
          container.focus({ preventScroll: true });
          return;
        }
        const first = tabbables[0];
        const last = tabbables[tabbables.length - 1];
        const active = document.activeElement;

        if (!active || !container.contains(active) || active === container) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
          return;
        }

        const idx = tabbables.indexOf(active);
        if (idx >= 0) {
          if (event.shiftKey && idx === 0) {
            event.preventDefault();
            last.focus({ preventScroll: true });
            return;
          }
          if (!event.shiftKey && idx === tabbables.length - 1) {
            event.preventDefault();
            first.focus({ preventScroll: true });
            return;
          }
          return;
        }

        // Focus is on a non-tabbable container inside the modal (for example, Plugins detail pane).
        if (event.shiftKey) {
          const hasPreceding = tabbables.some(
            (el) => (active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0 && !active.contains(el),
          );
          if (!hasPreceding) {
            event.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else {
          const hasFollowing = tabbables.some(
            (el) => (active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          );
          if (!hasFollowing) {
            event.preventDefault();
            first.focus({ preventScroll: true });
          }
        }
        return;
      }

      if (event.key === 'Escape') {
        if (event.defaultPrevented) return;
        const { onEscape: customEscape, onClose: closeDialog } = callbacksRef.current;
        if (customEscape) {
          customEscape(event);
        } else if (closeDialog) {
          event.preventDefault();
          closeDialog();
        }
      }
    };

    const onFocusIn = (event) => {
      if (!isTopmost()) return;
      const target = event.target;
      if (
        target instanceof Node &&
        (container.contains(target) ||
          target.closest?.('.window-controls') ||
          (keepHeaderInteractive && (target.closest?.('.app-shell-header') || target.closest?.('.chat-fab'))))
      ) {
        return;
      }
      const tabbables = getTabbableElements(container);
      (tabbables[0] || container).focus({ preventScroll: true });
    };

    // Use bubble phase so React child onKeyDown handlers (like LicenceAsk calling stopPropagation) run first.
    document.addEventListener('keydown', onKeyDown, false);
    document.addEventListener('focusin', onFocusIn);

    return () => {
      const stackIdx = activeModals.lastIndexOf(token);
      if (stackIdx >= 0) activeModals.splice(stackIdx, 1);
      document.removeEventListener('keydown', onKeyDown, false);
      document.removeEventListener('focusin', onFocusIn);

      const active = document.activeElement;
      const shouldRestore =
        !active ||
        active === document.body ||
        active === document.documentElement ||
        container.contains(active) ||
        !active.isConnected;

      // Unlock background BEFORE restoring focus so opener is no longer inert.
      unlockBackground(locked);

      if (shouldRestore && opener && opener.isConnected && !opener.hasAttribute('disabled')) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [containerRef, enabled, keepHeaderInteractive]);
}
