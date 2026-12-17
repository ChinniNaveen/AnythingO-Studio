// Starts a new film from a written plan: in a new folder (never one that already exists), or in the open project's folder.
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { EXPORT_FILE, updateFilmDetails } from './film-board.mjs';
import { atomicWrite, safeFilename } from './safe-fs.mjs';

const exists = async (path) => { try { await stat(path); return true; } catch { return false; } };
const safeName = (name) => safeFilename(name, 'My film', 80);

// With `into` (the open project's folder), the film is made there instead, as long as that folder holds no film yet.
// The film's own file is <name>.films; project.json is written too, so older versions still read the folder.
export async function createFilm(parent, files, { into = '' } = {}) {
  let root;
  if (into && !await exists(join(into, EXPORT_FILE))) {
    root = into;
  } else {
    if (into) parent = into; // the project folder already holds a film: the new one gets its own folder inside it
    const base = join(parent, safeName(files.storyboard.name));
    root = base;
    for (let n = 2; await exists(root); n += 1) root = `${base} ${n}`;
  }
  await mkdir(root, { recursive: true });
  const filmFile = join(root, `${safeName(files.storyboard.name)}.films`);
  const identity = JSON.stringify({ app: 'AnythingO Studio', kind: 'film', name: files.storyboard.name }, null, 2);
  await writeFile(filmFile, identity, { flag: 'wx' }).catch(async (error) => { if (error.code !== 'EEXIST') throw error; });
  if (!await exists(join(root, 'project.json'))) await atomicWrite(join(root, 'project.json'), JSON.stringify({ name: files.storyboard.name }, null, 2));
  await atomicWrite(join(root, EXPORT_FILE), JSON.stringify(files.storyboard, null, 2));
  if (files.script) await atomicWrite(join(root, 'script.md'), files.script);
  if (files.recipe) await updateFilmDetails(root, { recipe: files.recipe }, { portable: true });
  if (files.shape) await updateFilmDetails(root, { shape: files.shape }, { portable: true });
  // #243: an edit-only film opens in the Editor, and its footage goes in media/.
  if (files.editOnly) { await updateFilmDetails(root, { editOnly: true }, { portable: true }); await mkdir(join(root, 'media'), { recursive: true }); }
  if (files.makers) await updateFilmDetails(root, { makers: { image: 'local-qwen-2512', ...files.makers } }, { portable: true });
  if (files.description) await updateFilmDetails(root, { description: files.description }, { portable: true });
  if (files.objects) await updateFilmDetails(root, { objects: files.objects }, { portable: true });
  for (const sceneDetails of files.sceneDetails) await updateFilmDetails(root, { sceneDetails }, { portable: true });
  for (const character of files.characters) await updateFilmDetails(root, { character }, { portable: true });
  return root === into ? filmFile : root;
}
