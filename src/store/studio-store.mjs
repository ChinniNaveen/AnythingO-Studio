// Scoped Zustand store for hot AnythingO Studio UI slices (Wave 2/3).
// Built on zustand/vanilla so pure Node unit tests can import and verify every slice without a DOM.
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';

const MAX_RECENT_COMMANDS = 8;

export function createStudioStore(initial = {}) {
  return createStore((set, get) => ({
    // Command Palette slice
    commandPaletteOpen: false,
    recentCommands: [],
    openCommandPalette: () => set((s) => ({
      commandPaletteOpen: true,
      overlayStack: s.overlayStack.includes('command-palette')
        ? s.overlayStack
        : [...s.overlayStack, 'command-palette'],
    })),
    closeCommandPalette: () => set((s) => ({
      commandPaletteOpen: false,
      overlayStack: s.overlayStack.filter((id) => id !== 'command-palette'),
    })),
    toggleCommandPalette: () => {
      if (get().commandPaletteOpen) get().closeCommandPalette();
      else get().openCommandPalette();
    },
    recordRecentCommand: (commandId) => {
      if (!commandId) return;
      set((s) => ({
        recentCommands: [commandId, ...s.recentCommands.filter((id) => id !== commandId)].slice(0, MAX_RECENT_COMMANDS),
      }));
    },

    // Active workspace slice
    activeWorkspace: initial.activeWorkspace || 'make',
    setActiveWorkspace: (workspace) => set((s) => (
      s.activeWorkspace === workspace ? s : { activeWorkspace: workspace }
    )),

    // Hot selection metadata slice (avoids prop-drilling hot selection labels across shells)
    selection: {
      workspace: 'make',
      itemId: '',
      itemLabel: '',
      kind: '',
    },
    setSelection: (patch) => set((s) => ({
      selection: { ...s.selection, ...patch },
    })),
    clearSelectionMeta: () => set({
      selection: { workspace: get().activeWorkspace, itemId: '', itemLabel: '', kind: '' },
    }),

    // CutEditor playhead metadata slice (throttled/summary metadata, never 60 Hz React churn)
    playheadMeta: {
      cutFile: '',
      time: 0,
      duration: 0,
      playing: false,
    },
    setPlayheadMeta: (patch) => set((s) => {
      const next = { ...s.playheadMeta, ...patch };
      if (
        next.cutFile === s.playheadMeta.cutFile &&
        next.time === s.playheadMeta.time &&
        next.duration === s.playheadMeta.duration &&
        next.playing === s.playheadMeta.playing
      ) return s;
      return { playheadMeta: next };
    }),

    // Topmost overlay stack for clean Esc/Tab gating
    overlayStack: [],
    pushOverlay: (id) => {
      if (!id) return;
      set((s) => ({
        overlayStack: [...s.overlayStack.filter((x) => x !== id), id],
      }));
    },
    popOverlay: (id) => set((s) => ({
      overlayStack: id
        ? s.overlayStack.filter((x) => x !== id)
        : s.overlayStack.slice(0, -1),
    })),
    topOverlay: () => {
      const stack = get().overlayStack;
      return stack.length ? stack[stack.length - 1] : null;
    },
  }));
}

export const studioStore = createStudioStore();

export function useStudioStore(selector) {
  return useStore(studioStore, selector);
}
