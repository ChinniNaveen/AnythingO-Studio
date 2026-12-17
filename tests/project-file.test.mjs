import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmLink, filmTarget, isProjectText, projectDocument, readProject, safeProjectName } from '../src/project-file.mjs';
import { normalizeWorkflow } from '../src/workflow.mjs';
import { createFilm } from '../electron/film-new.mjs';
import { readFilmBoard } from '../electron/film-board.mjs';

const step = (id) => ({ id, type: 'step', position: { x: 0, y: 0 }, data: { stepType: 'text', title: 'Write', description: '', files: [], details: [], status: 'todo' } });

test('a project file keeps every workflow tab, the one in front and the film link', () => {
  const doc = projectDocument({ name: 'The Last Bus Home', purpose: 'showcase', film: 'The Last Bus Home.films', active: 1,
    workflows: [{ name: 'Stills', nodes: [step('a')], edges: [] }, { name: 'Clips', purpose: 'video', nodes: [], edges: [] }] });
  assert.equal(doc.kind, 'project');
  assert.equal(isProjectText(doc), true);
  const back = readProject(JSON.parse(JSON.stringify(doc)), normalizeWorkflow);
  assert.equal(back.name, 'The Last Bus Home');
  assert.equal(back.active, 1);
  assert.deepEqual(back.workflows.map((wf) => wf.name), ['Stills', 'Clips']);
  assert.equal(back.workflows[1].purpose, 'video');
  assert.equal(back.film, 'The Last Bus Home.films');
});

test('a broken workflow or a .flow file is not taken for a project', () => {
  assert.throws(() => readProject({ name: 'x', nodes: [], edges: [] }, normalizeWorkflow), /not an AnythingO Studio project/);
  const bad = projectDocument({ name: 'x', workflows: [{ name: 'Bad', nodes: [step('a'), step('a')], edges: [] }] });
  assert.throws(() => readProject(bad, normalizeWorkflow), /Workflow 1 \(Bad\)/);
});

test('the film link is relative inside the project folder, so the folder can move', () => {
  const file = 'D:\\Projects\\Bus\\Bus.anythingo';
  assert.equal(filmLink(file, 'D:\\Projects\\Bus\\Bus.films'), 'Bus.films');
  assert.equal(filmLink(file, 'D:\\Projects\\Bus'), '.');
  assert.equal(filmLink(file, 'D:\\The-Last-Light-Project'), 'D:\\The-Last-Light-Project');
  assert.equal(filmTarget({ file, film: 'Bus.films' }), 'D:\\Projects\\Bus\\Bus.films');
  assert.equal(filmTarget({ file, film: '.' }), 'D:\\Projects\\Bus');
  assert.equal(filmTarget({ file, film: 'D:\\Other' }), 'D:\\Other');
  assert.equal(filmTarget({ file: '', film: 'Bus.films' }), '');
  assert.equal(safeProjectName('a/b:c. '), 'a b c');
});

test('a new film is made inside the project folder as <name>.films, and a second one gets its own folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'project-'));
  const files = { storyboard: { name: 'Bus', scenes: [], shots: [] }, sceneDetails: [], characters: [] };
  const film = await createFilm('/unused', files, { into: root });
  assert.equal(film, join(root, 'Bus.films'));
  assert.equal(JSON.parse(await readFile(film, 'utf8')).kind, 'film');
  assert.ok((await readdir(root)).includes('project.json'));
  const board = await readFilmBoard(film);
  assert.equal(board.root, root);
  const second = await createFilm('/unused', { ...files, storyboard: { ...files.storyboard, name: 'Bus' } }, { into: root });
  assert.equal(second, join(root, 'Bus'));
  await writeFile(join(root, 'x.txt'), '');
});

test('make-project gathers every .flow and 3D layout into one .anythingo, keeps the originals and lists what it skipped', async () => {
  const { makeProject } = await import('../scripts/make-project.mjs');
  const { mkdir } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(), 'film-'));
  await mkdir(join(root, 'flows', 'generated'), { recursive: true });
  await mkdir(join(root, '04-layout', 'blender-layout'), { recursive: true });
  await writeFile(join(root, 'project.json'), JSON.stringify({ name: 'The Last Light', paths: { shots: '01-story/shots' } }));
  await writeFile(join(root, 'flows', 'b.flow'), JSON.stringify({ name: 'B', nodes: [step('b')], edges: [] }));
  await writeFile(join(root, 'flows', 'generated', 'scene-1.flow'), JSON.stringify({ name: 'Scene 1', nodes: [], edges: [] }));
  await writeFile(join(root, 'old.flow.json'), JSON.stringify({ name: 'Old', nodes: [step('o')], edges: [] }));
  await writeFile(join(root, 'flows', 'broken.flow'), '{ not json');
  await writeFile(join(root, '04-layout', 'blender-layout', 'scene-14-2a.json'), JSON.stringify({ objects: [], camera: {} }));
  await writeFile(join(root, '04-layout', 'notes.json'), JSON.stringify({ other: 1 }));
  const result = await makeProject(root, 'The Last Light');
  assert.deepEqual(result.workflows.map((f) => f.replace(/\\/g, '/')), ['flows/b.flow', 'flows/generated/scene-1.flow', 'old.flow.json']);
  assert.equal(result.scenes.length, 1);
  assert.equal(result.skipped.length, 1);
  const { readProjectFile } = await import('../electron/project-store.mjs');
  const doc = readProject(await readProjectFile(result.file), normalizeWorkflow);
  assert.equal(doc.workflows.length, 3);
  // Files already in flows\ keep their names (other things may point to them); the others are copied into flows\; the 3D layout goes to scenes\.
  assert.deepEqual(doc.workflows.map((wf) => wf.file), ['flows\\b.flow', 'flows\\generated\\scene-1.flow', 'flows\\Old.flow']);
  assert.deepEqual(await readdir(join(root, 'scenes')), ['scene-14-2a.scene']);
  assert.ok((await readdir(root)).includes('old.flow.json')); // the original is still there
  assert.equal(doc.scenes[0].name, 'scene-14-2a');
  assert.equal(doc.film, 'The Last Light.films');
  const film = JSON.parse(await readFile(result.filmFile, 'utf8'));
  assert.equal(film.kind, 'film');
  assert.equal(film.paths.shots, '01-story/shots');
  assert.deepEqual((await readdir(join(root, 'flows'))).sort(), ['Old.flow', 'b.flow', 'broken.flow', 'generated'].sort()); // originals stay
  await assert.rejects(makeProject(root, 'The Last Light'), /already exists/);
});

test('a new project keeps everything in one folder, and still opens after the folder is moved', async () => {
  const { checkProject } = await import('../scripts/check-project.mjs');
  const { mkdir, cp, rm } = await import('node:fs/promises');
  const parent = await mkdtemp(join(tmpdir(), 'projects-'));
  const root = join(parent, 'Bus');
  await mkdir(root);
  // New project, then New film inside it: the layout the app makes.
  const film = await createFilm('/unused', { storyboard: { name: 'Bus', scenes: [], shots: [] }, sceneDetails: [], characters: [] }, { into: root });
  const file = join(root, 'Bus.anythingo');
  const picture = join(root, '03-stills', 'shot-1.png');
  await mkdir(join(root, '03-stills')); await writeFile(picture, '');
  const wf = { name: 'Stills', nodes: [{ ...step('a'), data: { ...step('a').data, description: `Save to ${picture}` } }], edges: [] };
  await writeFile(file, JSON.stringify(projectDocument({ name: 'Bus', workflows: [wf], film: filmLink(file, film) })));
  assert.deepEqual((await readdir(root)).sort(), ['03-stills', 'Bus.anythingo', 'Bus.films', 'flows-storyboard.json', 'project.json']);
  const check = await checkProject(file);
  assert.equal(check.onePlace, true);
  assert.equal(check.missing.length, 0);
  assert.equal(check.items.length, 2);
  // Moved to another place: the film link is relative, so the film still opens; the full path in the step is now outside.
  const moved = join(parent, 'Moved Bus');
  await cp(root, moved, { recursive: true }); await rm(root, { recursive: true });
  const after = await checkProject(join(moved, 'Bus.anythingo'));
  assert.equal(after.items[0].exists, true);
  assert.equal((await readFilmBoard(join(moved, 'Bus.films'))).root, moved);
  assert.equal(after.onePlace, false);
  assert.deepEqual(after.outside.map((i) => i.path), [picture]);
});

test('the project check finds files a workflow points to outside the project folder', async () => {
  const { checkProject, pathsIn } = await import('../scripts/check-project.mjs');
  assert.deepEqual([...pathsIn({ a: String.raw`python D:\Sample-Project\tools\one scene.py --shot 14 C:/Users/creator/x.png, {{vars.x}}` })],
    [String.raw`D:\Sample-Project\tools\one scene.py`, 'C:/Users/creator/x.png']);
  const root = await mkdtemp(join(tmpdir(), 'film-'));
  const file = join(root, 'Film.anythingo');
  const wf = { name: 'Voice', nodes: [{ ...step('a'), data: { ...step('a').data, description: String.raw`Run D:\AI-Voice\chatterbox\run.py` } }], edges: [] };
  await writeFile(file, JSON.stringify(projectDocument({ name: 'Film', workflows: [wf], film: '' })));
  const check = await checkProject(file, { disk: false });
  assert.equal(check.onePlace, false);
  assert.equal(check.outside[0].path, String.raw`D:\AI-Voice\chatterbox\run.py`);
  assert.equal(check.items[0].problem, 'The project has no film linked.');
});
