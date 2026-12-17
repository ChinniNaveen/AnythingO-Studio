import { executionConfig } from './workflow.mjs';

// Named output dots for logic elements. Each becomes a separate path on the canvas.
export function outputHandles(data) {
  if (data.stepType === 'decision') {
    return [...executionConfig(data).outcomes.map((o) => ({ id: o.id, label: o.label || 'Outcome' })), { id: 'default', label: 'Otherwise' }];
  }
  if (data.stepType === 'loop') return [{ id: 'each', label: 'For each item' }, { id: 'done', label: 'After last item' }];
  if (data.stepType === 'agent') return [{ id: 'tools', label: 'Tools' }, { id: 'default', label: 'When done' }];
  if (data.stepType === 'end') return [];
  return null;
}
