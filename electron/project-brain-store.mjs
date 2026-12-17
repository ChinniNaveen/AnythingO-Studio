// The brain on disk (#115): <project>/brain/brain.json for each project, and the Studio brain (what holds for every
// project: films, music, pictures, 3D) in Studio's own data folder, both plain JSON that any tool can read. The first
// time a project is opened without one, it is built from what the project already has (src/project-brain.mjs seedBrain).
// Written through a temporary file and a rename, so a crash never leaves half a brain.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { changeBrain, normalizeBrain, seedBrain } from '../src/project-brain.mjs';

export const BRAIN_FOLDER = 'brain';
export const BRAIN_FILE = 'brain.json';
export const brainFile = (root) => join(root, BRAIN_FOLDER, BRAIN_FILE);

async function write(root, brain) {
  const file = brainFile(root);
  for (const kind of Object.keys(brain)) if (Array.isArray(brain[kind])) brain[kind] = brain[kind].map(({ scope, ...item }) => item); // where an item lives is the file it is in
  await mkdir(join(root, BRAIN_FOLDER), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.tmp`;
  await writeFile(temp, `${JSON.stringify(brain, null, 2)}\n`);
  await rename(temp, file);
  return brain;
}

/** The project's brain. With no brain yet and a board given, the seeded brain is saved and returned. */
export async function readBrain(root, board = null) {
  if (!root) return normalizeBrain(null);
  try { return normalizeBrain(JSON.parse(await readFile(brainFile(root), 'utf8'))); } catch (error) {
    if (error?.code !== 'ENOENT') throw new Error(`The project brain (${BRAIN_FOLDER}/${BRAIN_FILE}) could not be read: ${error.message}`);
  }
  if (!board) return normalizeBrain(null);
  // The first brain goes through the same queue as changes, and only when there is still none, so a change made at the
  // same moment is never overwritten by the seed.
  return queued(root, async () => {
    try { return normalizeBrain(JSON.parse(await readFile(brainFile(root), 'utf8'))); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    return write(root, seedBrain(board));
  });
}

// One change at a time per project, so two quick presses never lose one of them.
const queues = new Map();
function queued(root, job) {
  const run = (queues.get(root) || Promise.resolve()).then(job);
  queues.set(root, run.catch(() => {}));
  return run;
}
/** Applies one change (see changeBrain) and saves it. Returns the new brain. */
export function changeProjectBrain(root, change) {
  if (!root) return Promise.reject(new Error('Open a project first.'));
  return queued(root, async () => write(root, changeBrain(await readBrain(root), change)));
}

// The Studio brain's folder: Studio's data folder, set by main at start. Empty (tests, the agent plugin): no Studio brain.
let studioRoot = '';
export const setStudioBrainRoot = (folder) => { studioRoot = String(folder || ''); };
export const studioBrainRoot = () => studioRoot;
/** The Studio brain: what holds for every project. Never seeded. */
export const readStudioBrain = () => readBrain(studioRoot);

/** Counts each item a step used, so the Brain page can say how often a rule helped. Never fails the step. */
export async function markUsed(root, items = []) {
  for (const item of items) {
    const where = item.scope === 'studio' ? studioRoot : root;
    if (!where) continue;
    try { await changeProjectBrain(where, { id: item.id, used: true }); } catch { /* counting is a nicety */ }
  }
}
