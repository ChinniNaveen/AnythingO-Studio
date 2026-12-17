// The screen side of the Studio brain (#115): the items a step should use, from the Studio brain and the open film's,
// read through the desktop app. Any step on any page calls this before it writes a prompt; a brain that can't be read
// never stops the step (it just uses nothing).
import { combineBrains, recall } from './project-brain.mjs';

export async function brainItemsFor(desktop, area, about = '', { cap = 60 } = {}) {
  if (!desktop?.brainRead) return [];
  try {
    const got = await desktop.brainRead();
    return recall(combineBrains(got?.studio, got?.film), area, about, { cap, skipSeeded: true });
  } catch { return []; }
}
