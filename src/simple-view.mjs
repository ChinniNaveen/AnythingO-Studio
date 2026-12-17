// Simple view: the flow's first Screen step becomes a form shown before the run, and the run's
// pictures, videos and sounds are shown as results. Works for any flow; nothing film-specific.
import { executionConfig } from './workflow.mjs';

// The first Screen step in run order, or null when the flow asks nothing.
export function simpleScreen(orderedNodes) {
  const node = orderedNodes.find((n) => ['screen', 'text'].includes(executionConfig(n.data).action) && ['screen', 'input'].includes(n.data.stepType));
  if (!node) return null;
  if (node.data.stepType === 'input') {
    // A "Your text" step: one big box, typed in the form instead of in the step's settings.
    return { id: node.id, title: node.data.title, prompt: '', input: true,
      fields: [{ name: 'text', label: node.data.title || 'Your text', type: 'long text', value: '', hint: executionConfig(node.data).text ? `e.g. ${executionConfig(node.data).text}` : '' }] };
  }
  const config = executionConfig(node.data);
  return { id: node.id, title: node.data.title, prompt: config.prompt || '', fields: config.fields || [] };
}

// Answers for the form: what the user typed, else the field's default.
export function simpleAnswers(screen, typed = {}) {
  if (!screen) return {};
  return Object.fromEntries(screen.fields.map((f) => [f.name, typed[f.name] ?? f.value ?? '']));
}

// The file name a media address points at, so a ComfyUI /view link and the saved copy count as one.
export function mediaName(src = '') {
  if (!/^(https?|file):/i.test(src)) return (src.split(/[\\/]/).pop() || src).toLowerCase();
  try {
    const url = new URL(src);
    const name = url.searchParams.get('filename') || url.pathname.split('/').pop();
    return decodeURIComponent(name || src).toLowerCase();
  } catch {
    return (src.split(/[\\/]/).pop() || src).toLowerCase();
  }
}

// Every picture, video or sound the run made, newest step last, each shown once.
// `media(output)` lists the media in one step's output (MediaPreview's findMedia + localMedia).
// The form's own step is left out, and so is anything it passed on (the user's reference pictures).
// When the same file shows up twice (a ComfyUI link, then the saved copy), the later copy wins.
export function simpleResults(run, orderedNodes, media) {
  const screen = simpleScreen(orderedNodes);
  const given = new Set();
  if (screen) for (const m of media(run.steps?.[screen.id]?.output)) given.add(m.html || mediaName(m.src));
  const byKey = new Map();
  for (const node of orderedNodes) {
    if (node.id === screen?.id) continue;
    const step = run.steps?.[node.id];
    if (step?.status !== 'done') continue;
    for (const m of media(step.output)) {
      const key = m.html || mediaName(m.src);
      if (given.has(key)) continue;
      byKey.delete(key);
      byKey.set(key, { ...m, step: node.data.title });
    }
  }
  return [...byKey.values()];
}

// Show a completed final text result, so written reports are visible in Make.
export function simpleTextResults(run, orderedNodes) {
  const results = [];
  for (const node of orderedNodes) {
    const step = run.steps?.[node.id];
    if (step?.status !== 'done' || executionConfig(node.data).action !== 'output' || typeof step.output !== 'string') continue;
    const text = step.output.trim();
    if (!text || /^(?:data:|https?:\/\/|file:\/\/)/i.test(text)) continue;
    results.push({ id: node.id, title: node.data.title || 'Result', text });
  }
  return results;
}

// One plain line about the run for the simple view.
export function simpleStatus(run, orderedNodes) {
  if (!run || run.status === 'idle') return '';
  const total = orderedNodes.length;
  const done = orderedNodes.filter((n) => run.steps?.[n.id]?.status === 'done').length;
  const current = orderedNodes.find((n) => ['running', 'waiting'].includes(run.steps?.[n.id]?.status));
  if (run.status === 'running' && !current && !done && run.message) return run.message;
  const detail = current && run.steps[current.id].progress ? `: ${run.steps[current.id].progress}` : '';
  if (run.status === 'running') return current ? `${current.data.title}${detail} (${done} of ${total} done)` : `Working (${done} of ${total} done)`;
  if (run.status === 'done') return 'Finished.';
  return run.message || 'Stopped.';
}

// Picture questions next to each other share one row; every other question stands alone.
export function groupFields(fields) {
  const groups = [];
  for (const field of fields) {
    const last = groups[groups.length - 1];
    if (field.type === 'picture' && last?.[0].type === 'picture') last.push(field);
    else groups.push([field]);
  }
  return groups;
}

