#!/usr/bin/env node
// Checks that a project is all in one place: the .anythingo, its film, its workflows' source files, its 3D layouts and
// every file a workflow step points to should be inside the project folder. Nothing is changed; it only reports.
//
//   node scripts/check-project.mjs "C:\Projects\My-Film\My-Film.anythingo" [--no-disk]
//
// --no-disk skips the "is the file there" check (only says inside or outside the folder).
import { stat } from 'node:fs/promises';
import { readProjectFile } from '../electron/project-store.mjs';
import { basename } from 'node:path';
import { normalizeWorkflow } from '../src/workflow.mjs';
import { filmTarget, folderOf, readProject } from '../src/project-file.mjs';

// Full Windows paths written anywhere in a step: D:\a\b c\d.png. A space is kept inside a name, but " -" or " /" ends the path.
// The drive letter must stand alone ("Step:\\n" in a prompt is not a path), and a path has at least one folder or file name.
const PATH = /(?<![\w{}])[A-Za-z]:[\\/](?:[^\s"'<>|*?\\/,;{}]+(?: (?![-/])[^\s"'<>|*?\\/,;{}]+)*[\\/]?)+/g;

// Full Mac/Linux file paths (a folder and a file with an extension), not web addresses: /home/me/film/shot.png.
const POSIX = /(?<=^|[\s"'(=])\/(?:[^\s"'<>|*?\/,;:]+\/)+[^\s"'<>|*?\/,;:]+\.[A-Za-z0-9]{2,5}(?=$|[\s"',;)])/g;

export function pathsIn(value, found = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.match(PATH) || []) { const clean = match.replace(/[\\/.]+$/, ''); if (!/^[A-Za-z]:[\\/]?[^\\/]?$/.test(clean)) found.add(clean); } // "a:\\n" is a line break in a prompt
    for (const match of value.match(POSIX) || []) found.add(match);
  }
  else if (Array.isArray(value)) value.forEach((item) => pathsIn(item, found));
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => pathsIn(item, found));
  return found;
}

// Programs a step runs (python.exe, a venv, ComfyUI's folder, a model) are tools on this PC, not project files: they stay where they are.
export const isTool = (p) => /\.(exe|bat|cmd|ps1)$/i.test(p) || /[\\/](venv|\.venv|python\d*|ComfyUI[^\\/]*|models?)([\\/]|$)/i.test(p);
const norm = (p) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
export const isInside = (root, p) => { const r = norm(root); const x = norm(p); return x === r || x.startsWith(`${r}\\`); };
const join = (root, rel) => { const sep = root.includes('\\') ? '\\' : '/'; return `${root}${sep}${rel.split(/[\\/]+/).join(sep)}`; };
const there = async (p) => { try { await stat(p); return true; } catch { return false; } };

/** Every file the project points to, each { what, path, inside, exists }. `disk: false` leaves exists as null. */
export async function checkProject(file, { disk = true } = {}) {
  const raw = await readProjectFile(file); // the main file with every part from flows, scenes and edits
  const project = { ...readProject(raw, normalizeWorkflow), file };
  const root = folderOf(file);
  const items = [];
  const add = async (what, path) => items.push({ what, path, inside: isInside(root, path), tool: isTool(path), exists: disk ? await there(path) : null });
  const film = filmTarget(project);
  if (film) await add('Film', film); else items.push({ what: 'Film', path: '', inside: false, exists: false, problem: 'The project has no film linked.' });
  for (const wf of project.workflows) {
    if (wf.file) await add(`Workflow "${wf.name}" is kept in`, join(root, wf.file));
    if (wf.source && wf.source !== wf.file) await add(`Workflow "${wf.name}" came from`, /^[A-Za-z]:|^[\\/]/.test(wf.source) ? wf.source : join(root, wf.source));
    for (const p of pathsIn(wf.nodes)) await add(`Workflow "${wf.name}" uses`, p);
  }
  for (const part of [...project.scenes.map((s) => ['3D layout', s]), ...project.edits.map((e) => ['Edit', e])]) {
    const [kind, item] = part;
    if (item.file) await add(`${kind} "${item.name}" is kept in`, join(root, item.file));
    if (item.source) await add(`${kind} "${item.name}" came from`, /^[A-Za-z]:|^[\\/]/.test(item.source) ? item.source : join(root, item.source));
    for (const p of pathsIn(item.data)) await add(`${kind} "${item.name}" uses`, p);
  }
  const outside = items.filter((item) => item.path && !item.inside && !item.tool);
  const tools = items.filter((item) => item.path && !item.inside && item.tool);
  for (const gone of raw.missing || []) items.push({ what: `Part "${gone.name}" listed in the main file`, path: join(root, gone.file), inside: isInside(root, join(root, gone.file)), tool: false, exists: false });
  const missing = items.filter((item) => item.exists === false);
  return { name: project.name, root, workflows: project.workflows.length, scenes: project.scenes.length, edits: project.edits.length, items, outside, tools, missing, onePlace: !outside.length };
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!file) { console.error('Usage: node scripts/check-project.mjs <project.anythingo> [--no-disk]'); process.exit(2); }
  checkProject(file, { disk: !process.argv.includes('--no-disk') }).then((r) => {
    console.log(`${r.name}: ${r.workflows} workflows, ${r.scenes} 3D layouts, ${r.edits} edits, ${r.items.length} files pointed to, in ${r.root}`);
    const byFolder = new Map();
    for (const item of r.outside) { const top = item.path.split(/[\\/]/).slice(0, 3).join('\\'); byFolder.set(top, [...(byFolder.get(top) || []), item]); }
    console.log(r.onePlace ? 'All in one place: every file is inside the project folder.' : `Outside the project folder: ${r.outside.length} (${new Set(r.outside.map((i) => i.path)).size} different files)`);
    for (const [top, list] of byFolder) { console.log(`  ${top}  (${list.length})`); for (const i of list.slice(0, 8)) console.log(`    ${i.exists === false ? 'MISSING ' : ''}${i.path}   <- ${i.what}`); if (list.length > 8) console.log(`    … ${list.length - 8} more`); }
    if (r.tools.length) console.log(`Tools on this PC (not project files, they stay where they are): ${new Set(r.tools.map((i) => i.path)).size}`);
    const missingInside = r.missing.filter((i) => i.inside);
    if (missingInside.length) { console.log(`Missing inside the folder: ${missingInside.length}`); for (const i of missingInside.slice(0, 20)) console.log(`    ${i.path}   <- ${i.what}`); }
    if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
  }).catch((error) => { console.error(error.message); process.exit(1); });
}
