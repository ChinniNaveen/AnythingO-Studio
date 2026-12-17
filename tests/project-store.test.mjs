import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectDocument, readProject } from '../src/project-file.mjs';
import { normalizeWorkflow } from '../src/workflow.mjs';
import { readProjectFile, writeProject } from '../electron/project-store.mjs';

const step = (id) => ({ id, type: 'step', position: { x: 0, y: 0 }, data: { stepType: 'text', title: 'Write', description: '', files: [], details: [], status: 'todo' } });
const open = async (file) => readProject(await readProjectFile(file), normalizeWorkflow);

test('one project folder: the main .anythingo lists the parts, each in its own subfolder, and opens them all again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Bus-'));
  const file = join(root, 'Bus.anythingo');
  const doc = projectDocument({ name: 'Bus', film: 'films\\Bus', active: 1,
    workflows: [{ name: 'Scene 5: pictures', nodes: [step('a')], edges: [] }, { name: 'Voices', purpose: 'lines', nodes: [], edges: [] }],
    scenes: [{ name: 'Bus stop', kind: 'blender-layout', data: { objects: [] } }], edits: [{ name: 'First cut', data: { clips: [] } }] });
  const saved = await writeProject(file, doc);
  assert.deepEqual(saved.workflows, ['flows\\Scene 5 pictures.flow', 'flows\\Voices.flow']);
  assert.deepEqual((await readdir(root)).sort(), ['Bus.anythingo', 'edits', 'flows', 'scenes']);
  assert.deepEqual(await readdir(join(root, 'scenes')), ['Bus stop.scene']);
  assert.deepEqual(await readdir(join(root, 'edits')), ['First cut.edit']);
  const index = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(index.version, 2);
  assert.equal(index.workflows[0].nodes, undefined); // the main file only lists them
  const back = await open(file);
  assert.deepEqual(back.workflows.map((wf) => [wf.name, wf.nodes.length, wf.file]), [['Scene 5: pictures', 1, 'flows\\Scene 5 pictures.flow'], ['Voices', 0, 'flows\\Voices.flow']]);
  assert.equal(back.workflows[1].purpose, 'lines');
  assert.equal(back.active, 1);
  assert.equal(back.film, 'films\\Bus');
  assert.deepEqual(back.scenes[0].data, { objects: [] });
  assert.equal(back.edits[0].name, 'First cut');
});

test('renaming a workflow renames its file; two tabs never share a file; a .flow already in flows keeps its name', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Bus-'));
  const file = join(root, 'Bus.anythingo');
  await mkdir(join(root, 'flows'));
  await writeFile(join(root, 'flows', 'comfy-image.flow'), JSON.stringify({ name: 'Comfy image', nodes: [], edges: [] }));
  const first = await writeProject(file, projectDocument({ name: 'Bus', workflows: [{ name: 'Draft', nodes: [], edges: [] }, { name: 'Comfy image', source: 'flows\\comfy-image.flow', nodes: [], edges: [] }] }));
  assert.deepEqual(first.workflows, ['flows\\Draft.flow', 'flows\\comfy-image.flow']);
  const second = await writeProject(file, projectDocument({ name: 'Bus', workflows: [
    { name: 'Scene 1', file: first.workflows[0], nodes: [], edges: [] }, { name: 'Comfy image', file: first.workflows[1], source: 'flows\\comfy-image.flow', nodes: [], edges: [] },
    { name: 'Scene 1', file: first.workflows[0], nodes: [], edges: [] }] }));
  assert.deepEqual(second.workflows, ['flows\\Scene 1.flow', 'flows\\comfy-image.flow', 'flows\\Draft.flow']); // the copy keeps a file of its own
  assert.deepEqual((await readdir(join(root, 'flows'))).sort(), ['Draft.flow', 'Scene 1.flow', 'comfy-image.flow']);
});

test('a missing part is reported, the rest opens, and saving keeps it listed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Bus-'));
  const file = join(root, 'Bus.anythingo');
  await writeProject(file, projectDocument({ name: 'Bus', workflows: [{ name: 'A', nodes: [], edges: [] }, { name: 'B', nodes: [], edges: [] }] }));
  await rm(join(root, 'flows', 'B.flow'));
  const back = await open(file);
  assert.deepEqual(back.workflows.map((wf) => wf.name), ['A']);
  assert.deepEqual(back.missing.map((m) => [m.file, m.why]), [['flows\\B.flow', 'the file is gone']]);
  await writeProject(file, projectDocument({ ...back, workflows: back.workflows }));
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).workflows.map((w) => w.file), ['flows\\A.flow', 'flows\\B.flow']);
  // A link that leaves the project folder is never read.
  const raw = JSON.parse(await readFile(file, 'utf8'));
  raw.workflows.push({ name: 'Escape', file: '..\\other.flow' });
  await writeFile(file, JSON.stringify(raw));
  assert.equal((await readProjectFile(file)).missing.some((m) => m.why === 'not inside the project folder'), true);
});

test('an older all-in-one .anythingo opens as it is and is split into folders on the next save', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Old-'));
  const file = join(root, 'Old.anythingo');
  const old = projectDocument({ name: 'Old', workflows: [{ name: 'Stills', nodes: [step('s')], edges: [] }] });
  await writeFile(file, JSON.stringify(old));
  const back = await open(file);
  assert.equal(back.workflows[0].nodes.length, 1);
  await writeProject(file, projectDocument(back));
  assert.deepEqual(await readdir(join(root, 'flows')), ['Stills.flow']);
  assert.equal((await open(file)).workflows[0].nodes.length, 1);
});
