import { workflowSignature } from './save-state.mjs';

// Workflow tabs on the Steps page: each open .flow has its own tab, like a browser.
// Only the tab in front lives in the editor's state; the others are kept here as snapshots.

export const NEW_TAB_NAME = 'New workflow';
export const TABS_KEY = 'flows-workflow-tabs';

let counter = 0;
export const newTabId = () => `tab-${Date.now().toString(36)}-${(counter++).toString(36)}`;

export function createTab(fields = {}) {
  const name = fields.name ?? NEW_TAB_NAME;
  const nodes = fields.nodes ?? [];
  const edges = fields.edges ?? [];
  return {
    id: fields.id || newTabId(),
    name, nodes, edges,
    filmProject: fields.filmProject || '',
    purpose: fields.purpose || '',
    folder: fields.folder || '',
    path: fields.path || '',
    source: fields.source || '', // the .flow file a workflow was brought in from, kept for reference
    file: fields.file || '', // its own file inside the project folder (flows\<name>.flow), set when the project is saved
    needsDetails: !!fields.needsDetails,
    savedSignature: fields.savedSignature ?? workflowSignature(name, nodes, edges),
  };
}

// A tab needs saving when its steps differ from the last save. An empty canvas never asks.
export function isTabDirty(tab) {
  if (!tab?.nodes?.length) return false;
  try { return workflowSignature(tab.name, tab.nodes, tab.edges) !== tab.savedSignature; } catch { return true; }
}

// An untouched blank tab is reused when a file is opened, instead of leaving an empty tab behind.
export function isBlankTab(tab) {
  return !!tab && !tab.nodes?.length && !tab.path;
}

export const tabTitle = (tab) => (tab?.name || '').trim() || 'Untitled';

const samePath = (a, b) => !!a && !!b && a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase();
export function findTabByPath(tabs, file) {
  return file ? tabs.find((tab) => samePath(tab.path, file)) || null : null;
}

// Removes a tab and says which tab comes to the front: the one to its right, else to its left.
// Closing the last tab leaves one fresh blank tab, so the Steps page is never without a workflow.
export function closeTab(tabs, id, activeId) {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return { tabs, activeId };
  const rest = tabs.filter((tab) => tab.id !== id);
  if (!rest.length) {
    const blank = createTab();
    return { tabs: [blank], activeId: blank.id };
  }
  if (id !== activeId) return { tabs: rest, activeId };
  return { tabs: rest, activeId: rest[Math.min(index, rest.length - 1)].id };
}

// What is kept between app starts: the documents only, not run results or undo history.
export function serializeTabs(tabs, activeId) {
  const plain = (list) => list.map((item) => ({ ...item, selected: false }));
  return JSON.stringify({
    activeId,
    tabs: tabs.map((tab) => ({
      id: tab.id, name: tab.name, nodes: plain(tab.nodes || []), edges: plain(tab.edges || []),
      filmProject: tab.filmProject || '', purpose: tab.purpose || '', folder: tab.folder || '', path: tab.path || '', source: tab.source || '', file: tab.file || '',
      needsDetails: !!tab.needsDetails, savedSignature: tab.savedSignature,
    })),
  });
}

export function restoreTabs(text, normalize) {
  if (!text) return null;
  try {
    const raw = JSON.parse(text);
    if (!Array.isArray(raw?.tabs) || !raw.tabs.length) return null;
    const tabs = raw.tabs.map((tab) => {
      const wf = normalize({ name: tab.name, nodes: tab.nodes || [], edges: tab.edges || [] });
      return createTab({ ...tab, name: wf.name, nodes: wf.nodes, edges: wf.edges,
        savedSignature: typeof tab.savedSignature === 'string' ? tab.savedSignature : undefined });
    });
    const activeId = tabs.some((tab) => tab.id === raw.activeId) ? raw.activeId : tabs[0].id;
    return { tabs, activeId };
  } catch { return null; }
}
