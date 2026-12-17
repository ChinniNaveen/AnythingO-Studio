import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { clipTime, strideOf } from '../src/walk-sync.mjs';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';

// Walk speed matched to the path: one clip loop per stride, so the feet stay planted.
test('the clip advances by distance walked, holds when the actor stands, and uses the clock without a stride', () => {
  assert.equal(clipTime({ seconds: 3, distance: 0.7, stride: 1.4, duration: 1 }), 0.5);
  assert.equal(clipTime({ seconds: 9, distance: 2.8, stride: 1.4, duration: 1.2 }), 0, 'two whole strides = two whole loops');
  assert.equal(clipTime({ seconds: 1, distance: 2, stride: 1.4, duration: 1 }), clipTime({ seconds: 5, distance: 2, stride: 1.4, duration: 1 }), 'standing still holds the pose');
  assert.ok(Math.abs(clipTime({ seconds: 2.25, distance: 0, stride: 0, duration: 1 }) - 0.25) < 1e-9);
  assert.equal(clipTime({ seconds: 1, distance: 1, stride: 1, duration: 0 }), 0);
});

test('a stride set on the character wins, else the clip\'s own travel, and silly values are refused', () => {
  assert.equal(strideOf(1.1, 1.6), 1.1);
  assert.equal(strideOf(undefined, 1.6), 1.6);
  assert.equal(strideOf('', 0), 0, 'an in-place clip with no setting plays on the clock');
  assert.equal(strideOf(50, 1), 0);
  const plan = normalizeScenePlan({ characters: [{ name: 'Mira', model: 'mira.glb', animation: 'walk', stride: 1.234 }, { name: 'Ravi', stride: 1 }], shots: [{ duration: 2 }] });
  assert.equal(plan.characters[0].stride, 1.23);
  assert.equal(plan.characters[1].stride, undefined, 'only a GLB with a clip has a stride');
});

test('the Blender renderer times the clip by the same rule', (t) => {
  const source = readFileSync(new URL('../electron/blender_scene.py', import.meta.url), 'utf8');
  const fns = ['stride_of', 'clip_time'].map(name => new RegExp(`^def ${name}\\(.*?(?=^\\S)`, 'ms').exec(source)?.[0]);
  assert.ok(fns.every(Boolean), 'blender_scene.py defines stride_of and clip_time');
  const cases = [[3, 0.7, 1.4, 24], [9, 2.8, 1.4, 30], [2.25, 0, 0, 24], [1, 5.3, 1.1, 20]];
  const script = `import json, math\n${fns.join('\n')}\nprint(json.dumps([clip_time(s, d, stride_of(None, st), n) for s, d, st, n in ${JSON.stringify(cases)}]))`;
  let out = '';
  for (const command of ['python3', 'python', 'py']) {
    try { out = execFileSync(command, ['-I', '-c', script], { encoding: 'utf8', windowsHide: true }); break; } catch { /* next */ }
  }
  if (!out) { t.skip('Python is not installed'); return; }
  JSON.parse(out).forEach((value, i) => {
    const [seconds, distance, stride, duration] = cases[i];
    assert.ok(Math.abs(value - clipTime({ seconds, distance, stride: strideOf(undefined, stride), duration })) < 1e-9);
  });
});

test('the Blender script defines each helper before the top-level code first calls it', () => {
  // Regression: a GLB with a walk clip crashed "Build in Blender" with NameError: clip_travel.
  const lines = readFileSync(new URL('../electron/blender_scene.py', import.meta.url), 'utf8').split('\n');
  const defs = new Map(lines.flatMap((line, i) => { const m = /^def (\w+)\(/.exec(line); return m ? [[m[1], i]] : []; }));
  let inDef = false;
  lines.forEach((line, i) => {
    if (/^def /.test(line)) inDef = true; else if (/^\S/.test(line)) inDef = false;
    if (inDef) return;
    for (const [name, at] of defs) if (new RegExp(`\\b${name}\\(`).test(line)) assert.ok(at < i, `${name} is called on line ${i + 1} before its def on line ${at + 1}`);
  });
});
