#!/usr/bin/env node
// Gathers a film's workflows (.flow) and 3D layouts (scene .json) into one <name>.anythingo project file in the film folder,
// with a <name>.films file for the film. Nothing is moved, changed or deleted: the originals stay where they are.
//
//   node scripts/make-project.mjs --folder "C:\Projects\My-Film" --name "My Film" [--dry-run]
//
// It looks in the whole folder (skipping .git, node_modules and 99-archive) for *.flow, *.flow.json and 3D scene plans
// (JSON in 04-layout with objects/camera/shots), checks every workflow the way Studio does, and lists any it had to skip.
import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, relative, basename, extname } from 'node:path';
import { normalizeWorkflow } from '../src/workflow.mjs';
import { projectDocument, safeProjectName } from '../src/project-file.mjs';
import { writeProject } from '../electron/project-store.mjs';

const SKIP = new Set(['.git', 'node_modules', '99-archive']);
// Workflows in these folders come first, in this order; everything else after, by path.
const ORDER = ['flows', 'flows\\generated', 'flows/generated'];

export async function findParts(root) {
  const flows = []; const scenes = [];
  async function walk(dir) {
    let entries = [];
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { if (!SKIP.has(entry.name)) await walk(full); continue; }
      const rel = relative(root, full);
      if (/\.flow(\.json)?$/i.test(entry.name)) flows.push(rel);
      else if (/\.json$/i.test(entry.name) && /^04-layout[\\/]/i.test(rel)) scenes.push(rel);
    }
  }
  await walk(root);
  const rank = (rel) => { const dir = rel.split(/[\\/]/).slice(0, -1).join('\\'); const i = ORDER.findIndex((o) => o.replace(/\//g, '\\') === dir); return i < 0 ? ORDER.length : i; };
  flows.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  scenes.sort((a, b) => a.localeCompare(b));
  return { flows, scenes };
}

export async function makeProject(root, name, { dryRun = false } = {}) {
  const safe = safeProjectName(name);
  const file = join(root, `${safe}.anythingo`);
  const filmFile = join(root, `${safe}.films`);
  try { await stat(file); throw new Error(`${file} already exists. Open it in Studio; nothing was changed.`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const { flows, scenes: sceneFiles } = await findParts(root);
  const workflows = []; const skipped = []; const scenes = [];
  for (const rel of flows) {
    try {
      const raw = JSON.parse(await readFile(join(root, rel), 'utf8'));
      const wf = normalizeWorkflow(raw);
      workflows.push({ name: wf.name || basename(rel).replace(/\.flow(\.json)?$/i, ''), purpose: typeof raw.purpose === 'string' ? raw.purpose : '',
        nodes: wf.nodes, edges: wf.edges, ...(typeof raw.filmProject === 'string' ? { filmProject: raw.filmProject } : {}), source: rel });
    } catch (error) { skipped.push({ file: rel, why: error.message }); }
  }
  for (const rel of sceneFiles) {
    try {
      const data = JSON.parse(await readFile(join(root, rel), 'utf8'));
      if (!data || typeof data !== 'object' || !['objects', 'camera', 'shots', 'characters'].some((key) => key in data)) continue;
      scenes.push({ name: basename(rel, extname(rel)) === 'scene' ? rel.split(/[\\/]/).slice(-2, -1)[0] : basename(rel, extname(rel)), source: rel, kind: 'blender-layout', data });
    } catch (error) { skipped.push({ file: rel, why: error.message }); }
  }
  // The film's own file: a copy of project.json (its folder layout) marked as a film, so Studio reads the film from it.
  let filmRaw = {};
  try { filmRaw = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')); } catch { /* default layout */ }
  const film = { ...filmRaw, app: 'AnythingO Studio', kind: 'film', name: filmRaw.name || name };
  const doc = projectDocument({ name, purpose: '', created: new Date().toISOString(), film: basename(filmFile), workflows, scenes, active: 0 });
  if (!dryRun) {
    await writeFile(filmFile, JSON.stringify(film, null, 2), { flag: 'wx' }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    await writeProject(file, doc); // the main file, each workflow in flows\, each 3D layout in scenes\
  }
  return { file, filmFile, workflows: workflows.map((wf) => wf.source), scenes: scenes.map((s) => s.source), skipped };
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const arg = (key) => { const i = process.argv.indexOf(key); return i > 0 ? process.argv[i + 1] : ''; };
  const folder = arg('--folder'); const name = arg('--name');
  if (!folder || !name) { console.error('Usage: node scripts/make-project.mjs --folder <film folder> --name <project name> [--dry-run]'); process.exit(2); }
  makeProject(folder, name, { dryRun: process.argv.includes('--dry-run') }).then((result) => {
    console.log(`${process.argv.includes('--dry-run') ? 'Would write' : 'Wrote'} ${result.file}`);
    console.log(`Film file: ${result.filmFile}`);
    console.log(`Workflows (${result.workflows.length}):\n  ${result.workflows.join('\n  ')}`);
    console.log(`3D layouts (${result.scenes.length}):\n  ${result.scenes.join('\n  ')}`);
    if (result.skipped.length) console.log(`Skipped (${result.skipped.length}):\n  ${result.skipped.map((s) => `${s.file}: ${s.why}`).join('\n  ')}`);
  }).catch((error) => { console.error(error.message); process.exit(1); });
}
