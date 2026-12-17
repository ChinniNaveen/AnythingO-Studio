import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import { COMMANDS, cutChanges, cutSummary, edit, newCut, readCut, redo, undo } from '../src/cut-model.mjs';
import { readFilmBoard, mergeBoardNotes } from '../electron/film-board.mjs';
import { setShotNote } from '../electron/agent-shots.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';
import { STUDIO_LIB_FILES } from '../electron/motion-render.mjs';
import { STUDIO_SHADERS, buildFullscreenShaderHtml, getStudioShader, listStudioShaders } from '../src/studio-shaders.mjs';

const require = createRequire(import.meta.url);

test('cut-model keeps zero static imports for standalone agent-plugin packaging', async () => {
  const src = await readFile(new URL('../src/cut-model.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^\s*import\s+/m);
  assert.ok(COMMANDS.addFramePin && COMMANDS.resolveFramePin && COMMANDS.removeFramePin);
});

test('addFramePin, resolveFramePin, removeFramePin support normalized & pixel bboxes with undo/redo and diffing', () => {
  let cut = newCut();
  const addedNorm = edit(cut, {
    command: 'addFramePin',
    time: 2.5,
    bbox: { x: 0.25, y: 0.4, w: 0.15, h: 0.2 },
    note: 'Fix eye blink timing',
    shot: '1.2',
  });
  cut = addedNorm.cut;
  assert.equal(addedNorm.done.id, 'pin1');
  assert.equal(cut.framePins.length, 1);

  const addedPx = edit(cut, {
    command: 'addFramePin',
    time: 1.2,
    bbox: { x: 128, y: 72, w: 256, h: 144, fw: 1280, fh: 720 },
    note: 'Remove stray prop',
  });
  cut = addedPx.cut;
  assert.equal(addedPx.done.id, 'pin2');
  // Sorted chronologically by time
  assert.deepEqual(cut.framePins.map((p) => p.id), ['pin2', 'pin1']);
  assert.deepEqual(cut.framePins[0].bbox, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });

  const resolved = edit(cut, { command: 'resolveFramePin', id: 'pin1', resolved: true });
  cut = resolved.cut;
  assert.equal(resolved.done.resolved, true);
  assert.equal(cut.framePins.find((p) => p.id === 'pin1').resolved, true);

  const summary = cutSummary(cut);
  assert.equal(summary.framePins.length, 2);

  // Diff tracking between summaries
  const removed = edit(cut, { command: 'removeFramePin', id: 'pin2' });
  let next = removed.cut;
  const diff = cutChanges(summary, cutSummary(next));
  assert.deepEqual(diff.pins_removed, ['pin2']);
  assert.equal(readCut(JSON.parse(JSON.stringify(next))).framePins.length, 1);

  // Undo & redo restore exact pin state
  const undone = undo(next);
  next = undone.cut;
  assert.equal(next.framePins.length, 2);
  const redone = redo(next);
  next = redone.cut;
  assert.equal(next.framePins.length, 1);
});

test('setShotNote accepts circle-on-frame pin, persists to FilmBoard, and exposes clear_pins', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'radar-board-'));
  try {
    await writeFile(path.join(root, 'flows-storyboard.json'), JSON.stringify({
      version: 1,
      scenes: [{ scene: '1', title: 'Intro' }],
      shots: [{ id: '1.1', scene: '1', title: 'Hero closes door', takes: [] }],
    }));

    const res = await setShotNote(root, {
      shot: '1.1',
      pin: { time: 3.4, bbox: { x: 0.5, y: 0.25, w: 0.12, h: 0.18 }, note: 'Shadow pops on doorframe' },
    });
    assert.equal(res.saved, true);
    assert.equal(res.framePins.length, 1);
    assert.equal(res.framePins[0].id, 'pin1');
    assert.match(res.note, /\[0:03\.4 @ 50%,25%\] Shadow pops on doorframe/);

    // Note merges without dropping framePins when only note/mark changes
    await mergeBoardNotes(root, { shots: { '1.1': { mark: 'REDO' } } });
    let board = await readFilmBoard(root);
    assert.equal(board.shots[0].mark, 'REDO');
    assert.equal(board.shots[0].framePins.length, 1);
    assert.equal(board.shots[0].framePins[0].note, 'Shadow pops on doorframe');

    await setShotNote(root, { shot: '1.1', clear_pins: true });
    board = await readFilmBoard(root);
    assert.equal(board.shots[0].framePins, undefined);

    const setShotNoteTool = TOOLS.find((t) => t.name === 'set_shot_note');
    assert.ok(setShotNoteTool.inputSchema.properties.pin);
    assert.ok(setShotNoteTool.inputSchema.properties.clear_pins);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('cherry-picked MIT glsl-studies pack exposes 4 WebGL2 shaders across offline bundle & extraResources', async () => {
  assert.equal(STUDIO_SHADERS.length, 4);
  const categories = new Set(listStudioShaders().map((s) => s.category));
  assert.deepEqual([...categories].sort(), ['atmosphere', 'cloth', 'optics', 'water']);

  for (const shader of STUDIO_SHADERS) {
    assert.equal(shader.license, 'MIT');
    assert.match(shader.fragmentShader, /^#version 300 es/);
    assert.doesNotMatch(shader.fragmentShader, /#include/);
    const html = buildFullscreenShaderHtml(shader.id, { width: 1080, height: 1920 });
    assert.match(html, /webgl2/);
    assert.ok(html.includes(shader.id));
  }

  assert.ok(getStudioShader('optics-anamorphic'));
  assert.equal(getStudioShader('missing-id'), null);
  assert.equal(STUDIO_LIB_FILES['glsl-studies-pack.js'], 'text/javascript; charset=utf-8');

  const pack = require('../vendor/motion-kit/glsl-studies-pack.js');
  assert.equal(pack.shaders.length, 4);
  assert.equal(typeof pack.mountShader, 'function');
  assert.ok(pack.get('atmosphere-sun-shaft'));

  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const extras = pkg.build?.extraResources || [];
  assert.ok(extras.some((e) => e.from === 'vendor/motion-kit/glsl-studies-pack.js' && e.to === 'motion-libs/glsl-studies-pack.js'));
});
