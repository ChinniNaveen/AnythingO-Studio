// Central global keymap, topmost-overlay Esc/Tab gating, and < 20 ms fuzzy matcher for AnythingO Studio.

export const WORKSPACE_SHORTCUTS = Object.freeze([
  { key: '1', id: 'make', label: 'Make', hint: 'Make a picture, video, voice or text', icon: 'play' },
  { key: '2', id: 'steps', label: 'Steps', hint: 'Build and run workflows', icon: 'nodes' },
  { key: '3', id: 'image', label: 'Image & Video', hint: 'Create and edit images and videos', icon: 'palette' },
  { key: '4', id: 'films', label: 'Films', hint: 'Write and plan films', icon: 'film' },
  { key: '5', id: '3d', label: '3D Studio', hint: 'Build scenes and direct shots', icon: 'cube' },
  { key: '6', id: 'sound', label: 'Sound', hint: 'Dialogue, voices, ambience, effects and music', icon: 'music' },
  { key: '7', id: 'editor', label: 'Editor', hint: 'Assemble clips and audio in Studio Cut', icon: 'cut' },
]);

export const WORKSPACE_BY_DIGIT = Object.freeze(
  Object.fromEntries(WORKSPACE_SHORTCUTS.map((w) => [w.key, w.id])),
);

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function isTypingTarget(target) {
  if (!target) return false;
  if (typeof target.closest === 'function') {
    return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
  }
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

const NON_BLOCKING_OVERLAYS = new Set(['project-files', 'header-menu']);

/**
 * Pure keymap dispatcher: decides what global action (if any) a KeyboardEvent triggers.
 * Prevents overlay shortcut leaks:
 *  - Ctrl+K always toggles Command Palette (highest precedence).
 *  - Escape closes ONLY the topmost active overlay first (never leaks behind overlays).
 *  - When a blocking modal/overlay is open, Tab is flagged for focus trapping and background shortcuts are blocked.
 *  - Non-blocking drawers (e.g. Project Files) still allow Escape to close and Ctrl+B to toggle when not typing.
 *  - Ctrl+1..7 switches workspaces (when not inside a blocking modal).
 */
export function resolveGlobalKeyAction(event, state = {}) {
  const ctrl = Boolean(event.ctrlKey || event.metaKey);
  const alt = Boolean(event.altKey);
  const shift = Boolean(event.shiftKey);
  const rawKey = String(event.key || '');
  const key = rawKey.toLowerCase();
  const typing = Boolean(state.typing ?? isTypingTarget(event.target));
  const paletteOpen = Boolean(state.paletteOpen);
  const topOverlay = state.topOverlay || null;
  const modalBlocking = Boolean(
    state.modalBlocking ?? (topOverlay && !NON_BLOCKING_OVERLAYS.has(topOverlay)),
  );
  const canvasOverlay = Boolean(state.canvasOverlay);
  const busy = Boolean(state.busy);

  // 1. Ctrl+K / Cmd+K: Toggle Command Palette from anywhere.
  if (ctrl && !alt && !shift && key === 'k') {
    return { type: 'toggle-palette', preventDefault: true };
  }

  // 2. Escape closes topmost overlay cleanly (Command Palette -> top modal/drawer -> header menu).
  if (rawKey === 'Escape') {
    if (paletteOpen) return { type: 'close-palette', preventDefault: true };
    if (topOverlay) return { type: 'close-top-overlay', overlay: topOverlay, preventDefault: true };
    if (!canvasOverlay && !typing && state.hasCanvasSelection) {
      return { type: 'clear-selection', preventDefault: true };
    }
    return null;
  }

  // 3. While palette or blocking modal is open, trap Tab inside the topmost overlay and block background shortcuts.
  if (paletteOpen || modalBlocking) {
    if (rawKey === 'Tab') {
      return { type: 'trap-tab', shift, overlay: paletteOpen ? 'command-palette' : topOverlay, preventDefault: false };
    }
    return null;
  }

  // 4. Ctrl+1..7: Global workspace switching across all 7 tabs.
  if (ctrl && !alt && !shift && WORKSPACE_BY_DIGIT[key]) {
    return { type: 'open-workspace', workspace: WORKSPACE_BY_DIGIT[key], preventDefault: true };
  }

  // 5. Ctrl+B: Toggle Project Files drawer across all workspaces.
  if (ctrl && !alt && !shift && key === 'b' && state.canToggleProjectFiles && !typing) {
    return { type: 'toggle-project-files', preventDefault: true };
  }

  // 6. Workflow canvas shortcuts (only when on Steps / Make without full-page overlays).
  if (canvasOverlay) return null;

  if (ctrl && !alt && key === 's') return { type: 'save', preventDefault: true };
  if (ctrl && !alt && key === 'enter') return { type: 'run', preventDefault: true };
  if (typing) return null;
  if (rawKey === 'F1') return { type: 'help', preventDefault: true };
  if (!ctrl || alt || busy) return null;
  if (key === 'z') return { type: 'history', direction: shift ? 1 : -1, preventDefault: true };
  if (key === 'y') return { type: 'history', direction: 1, preventDefault: true };
  if (key === 't') return { type: 'templates', preventDefault: true };
  if (key === 'n') return { type: 'new-workflow', preventDefault: true };
  if (key === 'o' && state.canOpenDesktop) return { type: 'open-workflow', preventDefault: true };
  if (key === 'd' && state.hasSelectedNodes) return { type: 'duplicate', preventDefault: true };
  if (key === 'a') return { type: 'select-all', preventDefault: true };
  return null;
}

/** Keep Tab / Shift+Tab cycling strictly inside the topmost active modal container so focus never leaks behind overlays. */
export function trapFocusInContainer(container, event) {
  if (!container || event.key !== 'Tab') return false;
  const focusables = [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    return !el.closest('[hidden], [aria-hidden="true"]');
  });
  if (!focusables.length) {
    event.preventDefault();
    return true;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (!container.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return true;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

/**
 * Fast (< 1 ms for 1,000+ commands) fuzzy subsequence scorer for Ctrl+K Command Palette.
 * Supports `>` command prefix filtering and MRU boost for recent commands.
 */
export function scoreFuzzyMatch(text, query) {
  if (!query) return 1;
  const hay = String(text || '').toLowerCase();
  const needle = String(query || '').toLowerCase();
  if (!hay) return -1;
  if (hay === needle) return 1000;
  if (hay.startsWith(needle)) return 600 - Math.min(200, hay.length - needle.length);
  const subIdx = hay.indexOf(needle);
  if (subIdx >= 0) {
    const wordStart = subIdx === 0 || /[\s\-_/.:]/.test(hay[subIdx - 1]);
    return (wordStart ? 460 : 320) - subIdx;
  }
  // Subsequence matching with consecutive & word-boundary bonuses
  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let hi = 0; hi < hay.length && qi < needle.length; hi += 1) {
    if (hay[hi] === needle[qi]) {
      streak += 1;
      const boundary = hi === 0 || /[\s\-_/.:]/.test(hay[hi - 1]);
      score += 12 + streak * 6 + (boundary ? 18 : 0);
      qi += 1;
    } else {
      streak = 0;
    }
  }
  return qi === needle.length ? Math.max(1, score - Math.floor(hay.length * 0.15)) : -1;
}

export function fuzzyFilterCommands(commands, rawQuery = '', recentIds = []) {
  const trimmed = String(rawQuery || '').trim();
  const commandMode = trimmed.startsWith('>');
  const query = commandMode ? trimmed.slice(1).trim() : trimmed;
  const recentRank = new Map();
  recentIds.forEach((id, idx) => recentRank.set(id, (recentIds.length - idx) * 25));

  const scored = [];
  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    if (cmd.disabled) continue;
    if (commandMode && cmd.kind === 'step') continue;
    const labelScore = scoreFuzzyMatch(cmd.label, query);
    const kwScore = cmd.keywords ? Math.round(scoreFuzzyMatch(cmd.keywords, query) * 0.8) : -1;
    const catScore = cmd.category ? Math.round(scoreFuzzyMatch(cmd.category, query) * 0.65) : -1;
    const best = Math.max(labelScore, kwScore, catScore);
    if (best < 0) continue;
    const mru = query ? Math.round((recentRank.get(cmd.id) || 0) * 0.35) : (recentRank.get(cmd.id) || 0);
    scored.push({ cmd, score: best + mru, index: i });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored.map((s) => s.cmd);
}
