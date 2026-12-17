// The project as the window sees it: every workflow (the Steps tabs), 3D layout and edit in one piece, plus the film link.
// On disk it is one folder with a main <name>.anythingo and each part in its own subfolder (electron/project-store.mjs).

export const PROJECT_EXT = '.anythingo';
export const FILM_EXT = '.films';
export const PROJECT_KIND = 'project';

const text = (value, max = 4000) => (typeof value === 'string' ? value.slice(0, max) : '');

/** The JSON written to a .anythingo file. `workflows` are { name, purpose, nodes, edges } in tab order. */
// `scenes` (3D layouts) and `edits` (Studio edits) are kept as they are, each { name, source?, data }, so a save never drops them.
export function projectDocument({ name, purpose = '', workflows = [], active = 0, film = '', created = '', scenes = [], edits = [], missing = [] }) {
  return {
    app: 'AnythingO Studio', kind: PROJECT_KIND, version: 1,
    name: text(name, 200) || 'My project',
    ...(purpose ? { purpose: text(purpose) } : {}),
    ...(created ? { created } : {}),
    saved: new Date().toISOString(),
    film: text(film, 1000),
    active: Math.max(0, Math.min(Number(active) || 0, Math.max(workflows.length - 1, 0))),
    workflows: workflows.map((wf) => ({
      name: text(wf.name, 200) || 'Workflow', ...(wf.purpose ? { purpose: text(wf.purpose) } : {}),
      nodes: wf.nodes || [], edges: wf.edges || [], ...(wf.filmProject ? { filmProject: wf.filmProject } : {}), ...(wf.source ? { source: text(wf.source, 1000) } : {}), ...(wf.file ? { file: text(wf.file, 1000) } : {}),
    })),
    scenes: cleanParts(scenes),
    edits: cleanParts(edits),
    ...(cleanMissing(missing).length ? { missing: cleanMissing(missing) } : {}),
  };
}

// Parts listed in the main file whose own file could not be read: kept so a save does not drop them from the list.
const cleanMissing = (list) => (Array.isArray(list) ? list : []).filter((m) => m && ['workflows', 'scenes', 'edits'].includes(m.key) && typeof m.file === 'string')
  .map((m) => ({ key: m.key, name: text(m.name, 200), file: text(m.file, 1000), ...(m.why ? { why: text(m.why, 200) } : {}) }));

const cleanParts = (list) => (Array.isArray(list) ? list : []).filter((part) => part && typeof part === 'object' && part.data && typeof part.data === 'object')
  .map((part) => ({ name: text(part.name, 200) || 'Untitled', ...(part.source ? { source: text(part.source, 1000) } : {}), ...(part.kind ? { kind: text(part.kind, 40) } : {}), ...(part.file ? { file: text(part.file, 1000) } : {}), data: part.data }));

export const isProjectText = (raw) => !!raw && typeof raw === 'object' && raw.kind === PROJECT_KIND && Array.isArray(raw.workflows);

/** Reads a .anythingo file. Every workflow is checked with `normalize` (normalizeWorkflow), so a bad step stops the open. */
export function readProject(raw, normalize) {
  if (!isProjectText(raw)) throw new Error('This is not an AnythingO Studio project file.');
  const workflows = raw.workflows.map((wf, index) => {
    try {
      const clean = normalize({ name: wf.name, nodes: wf.nodes || [], edges: wf.edges || [] });
      return { ...clean, purpose: text(wf.purpose), filmProject: typeof wf.filmProject === 'string' ? wf.filmProject : '', source: text(wf.source, 1000), file: text(wf.file, 1000) };
    } catch (error) { throw new Error(`Workflow ${index + 1} (${text(wf?.name, 80) || 'no name'}) could not be read: ${error.message}`); }
  });
  return {
    name: text(raw.name, 200) || 'My project', purpose: text(raw.purpose), created: text(raw.created, 40),
    film: text(raw.film, 1000), active: Math.max(0, Math.min(Number(raw.active) || 0, Math.max(workflows.length - 1, 0))), workflows,
    scenes: cleanParts(raw.scenes), edits: cleanParts(raw.edits), missing: cleanMissing(raw.missing),
  };
}

// Paths are handled as text here, so this also runs in the window (no Node path module).
const sep = (root) => (root.includes('\\') || /^[A-Za-z]:/.test(root) ? '\\' : '/');
export const folderOf = (file) => String(file || '').replace(/[\\/][^\\/]*$/, '');
export const fileName = (file) => String(file || '').split(/[\\/]/).pop();

/** The film the project points to, as a full path: a .films file or a film folder. Relative links are inside the project folder. */
export function filmTarget(project) {
  const film = project?.film || '';
  if (!film) return '';
  if (/^(?:[A-Za-z]:[\\/]|[\\/])/.test(film)) return film;
  const root = folderOf(project.file);
  if (!root) return '';
  return film === '.' ? root : `${root}${sep(root)}${film}`;
}

/** How a project stores a film link: relative when the film is inside the project folder, so the folder can move. */
export function filmLink(projectFile, target) {
  const root = folderOf(projectFile);
  if (!target || !root) return target || '';
  const lower = (p) => p.replace(/\//g, '\\').toLowerCase();
  if (lower(target) === lower(root)) return '.';
  const prefix = lower(root) + '\\';
  return lower(target).startsWith(prefix) ? target.slice(root.length + 1) : target;
}

export const safeProjectName = (name) => String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 80) || 'My project';
