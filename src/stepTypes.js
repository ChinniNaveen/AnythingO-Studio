import { matchesQuery } from './search.mjs';

// Step types shown in the left palette. Add new ones here.
// `group` places a type in the palette; `control` types have fixed behavior (like Salesforce Flow elements).
export const STEP_GROUPS = ['Flow logic', 'Generate', 'Finish'];
// Plain-words groups for the redesigned palette (2026-11-01).
export const PLAIN_GROUPS = ['Ask', 'Make', 'Check', 'Finish', 'Logic'];

export const STEP_TYPES = [
  { type: 'start', plain: 'Start', plainGroup: 'Logic', label: 'Start', icon: '▶️', color: '#16a34a', group: 'Flow logic', control: true,
    hint: 'Where the flow begins. Set starting values (variables).' },
  { type: 'screen', plain: 'Ask me something', plainGroup: 'Ask', label: 'Screen (ask me)', icon: '🧾', color: '#0891b2', group: 'Flow logic', control: true,
    hint: 'Pauses and shows a small form to fill in.' },
  { type: 'assign', plain: 'Set a value', plainGroup: 'Logic', label: 'Assignment', icon: '🟰', color: '#ea580c', group: 'Flow logic', control: true,
    hint: 'Sets or changes variables.' },
  { type: 'decision', plain: 'Choose a path', plainGroup: 'Check', label: 'Decision', icon: '🔀', color: '#d97706', group: 'Flow logic', control: true,
    hint: 'Chooses a path based on rules.' },
  { type: 'loop', plain: 'Repeat for each', plainGroup: 'Logic', label: 'Loop', icon: '🔁', color: '#db2777', group: 'Flow logic', control: true,
    hint: 'Repeats steps for each item in a list.' },
  { type: 'agent', plain: 'AI agent', plainGroup: 'Logic', label: 'AI Agent', icon: '🤖', color: '#0f766e', group: 'Flow logic', control: true,
    hint: 'Works toward a goal by itself, using the steps on its Tools dot.' },
  { type: 'review', plain: 'Let me approve', plainGroup: 'Check', label: 'Review / Approve', icon: '✅', color: '#a855f7', group: 'Flow logic',
    hint: 'Pauses until you approve or reject.' },
  { type: 'input', plain: 'My idea', plainGroup: 'Ask', label: 'Input / Idea', icon: '💡', color: '#6366f1', group: 'Generate',
    hint: 'Your starting idea, topic or notes.' },
  { type: 'script', plain: 'Write with AI', plainGroup: 'Make', label: 'Script / Text', icon: '📝', color: '#0ea5e9', group: 'Generate',
    hint: 'Writes or edits text, like a script or prompt.' },
  { type: 'image', plain: 'Make a picture', plainGroup: 'Make', label: 'Image Generation', icon: '🖼️', color: '#14b8a6', group: 'Generate',
    hint: 'Makes a picture from a description.' },
  { type: 'video', plain: 'Make a video', plainGroup: 'Make', label: 'Video Generation', icon: '🎬', color: '#ef4444', group: 'Generate',
    hint: 'Turns a picture or description into a clip.' },
  { type: 'upscale', plain: 'Make it sharper', plainGroup: 'Make', label: 'Upscale / Enhance', icon: '🔍', color: '#7c3aed', group: 'Generate',
    hint: 'Makes an image or video sharper and bigger.' },
  { type: 'audio', plain: 'Make a voice or sound', plainGroup: 'Make', label: 'Audio Generation', icon: '🎵', color: '#f59e0b', group: 'Generate',
    hint: 'Makes voice, music or sound.' },
  { type: 'game', plain: 'Make a game', plainGroup: 'Make', label: 'Game Generation', icon: '🎮', color: '#22c55e', group: 'Generate',
    hint: 'Builds a small game from a description.' },
  { type: 'output', plain: 'Save the result', plainGroup: 'Finish', label: 'Output / Publish', icon: '📦', color: '#64748b', group: 'Finish',
    hint: 'Saves or shares the final result.' },
  { type: 'end', plain: 'End', plainGroup: 'Finish', label: 'End', icon: '⏹️', color: '#1e293b', group: 'Finish', control: true,
    hint: 'Where a path finishes.' },
  { type: 'custom', plain: 'Run my own program', plainGroup: 'Make', label: 'Custom Step', icon: '⚙️', color: '#334155', group: 'Generate',
    hint: 'Runs your own script, program or web request.' },
];

export const typeInfo = (type) => STEP_TYPES.find((t) => t.type === type) ?? STEP_TYPES.at(-1);

/** Step types matching a palette search (label, hint or group), in palette order. */
export function searchSteps(query) {
  return STEP_TYPES.filter((t) => matchesQuery(`${t.plain ?? ''} ${t.label} ${t.hint ?? ''} ${t.group}`, query));
}
