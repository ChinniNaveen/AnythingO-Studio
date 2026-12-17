import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HINGE_EDGES, PHYSICS_MODES, blockWall, normalizeCloth, normalizePhysics, propMotion, shotStartFrames } from '../src/prop-physics.mjs';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';

// Issue #191: physics and cloth in a shot, baked in the Blender build (electron/blender_physics.py).
const here = path.dirname(fileURLToPath(import.meta.url));
const sceneScript = path.join(here, '..', 'electron', 'blender_scene.py');

test('physics and cloth settings are cleaned, and a prop is a solid or a cloth, never both', () => {
  assert.ok(PHYSICS_MODES.some(([id]) => id === 'hinged'));
  assert.deepEqual(HINGE_EDGES.map(([id]) => id), ['near', 'far', 'left', 'right']);
  assert.deepEqual(normalizePhysics({ mode: 'falls', shot: 'b', at: 1.234, push: 'strong', toward: 'left' }, ['a', 'b']),
    { mode: 'falls', shot: 'b', at: 1.23, push: 'strong', toward: 'left' });
  assert.deepEqual(normalizePhysics({ mode: 'falls', shot: 'gone', at: 99, push: 'huge' }, ['a']), { mode: 'falls', at: 60, push: 'none', toward: 'front' });
  assert.deepEqual(normalizePhysics({ mode: 'hinged', shot: 'b', at: 1.5, push: 'gentle', toward: 'back', hingeEdge: 'near' }, ['a', 'b']),
    { mode: 'hinged', hingeEdge: 'near', shot: 'b', at: 1.5, push: 'gentle', toward: 'back' });
  assert.deepEqual(normalizePhysics({ mode: 'hinged', hingeEdge: 'invalid' }, ['a']),
    { mode: 'hinged', hingeEdge: 'far', at: 0, push: 'none', toward: 'front' });
  assert.deepEqual(normalizePhysics({ mode: 'static', at: 3 }), { mode: 'static' });
  assert.equal(normalizePhysics({ mode: 'explode' }), undefined);
  assert.deepEqual(normalizeCloth({ preset: 'flag' }), { preset: 'flag', pin: 'top', wind: 'off' });
  assert.equal(normalizeCloth({ preset: 'hair' }), undefined);
  assert.deepEqual(propMotion({ kind: 'box', physics: { mode: 'falls' }, cloth: { preset: 'cape', pin: 'character', wind: 'light' } }, []),
    { cloth: { preset: 'cape', pin: 'character', wind: 'light' } }, 'cloth wins');
  assert.deepEqual(propMotion({ kind: 'assembly', cloth: { preset: 'cape' }, physics: { mode: 'static' } }, []), { physics: { mode: 'static' } }, 'blocks cannot be cloth');
  const plan = normalizeScenePlan({ title: 'P', characters: [], shots: [{ id: 's1', title: 'A', duration: 3 }], props: [
    { kind: 'wall', name: 'W', physics: { mode: 'falls', shot: 's1', at: 1, push: 'gentle' } },
    { kind: 'box', name: 'B' },
    { kind: 'box', name: 'Bridge deck', physics: { mode: 'hinged', hingeEdge: 'far', shot: 's1', at: 1.5, push: 'strong', toward: 'front' } },
  ] });
  assert.deepEqual(plan.props[0].physics, { mode: 'falls', shot: 's1', at: 1, push: 'gentle', toward: 'front' });
  assert.equal('physics' in plan.props[1] || 'cloth' in plan.props[1], false);
  assert.deepEqual(plan.props[2].physics, { mode: 'hinged', hingeEdge: 'far', shot: 's1', at: 1.5, push: 'strong', toward: 'front' });
});

test('a block wall is 18 separate blocks standing on the floor', () => {
  const { parts } = blockWall();
  assert.equal(parts.length, 18);
  assert.equal(Math.min(...parts.map(({ at, size }) => at[1] - size[1] / 2)), 0);
  assert.doesNotThrow(() => normalizeScenePlan({ title: 'P', characters: [], shots: [{ title: 'A', duration: 3 }], props: [{ kind: 'assembly', ...blockWall() }] }));
});

test('shot start frames match blender_physics.py and the Blender shot loop', (t) => {
  const source = readFileSync(path.join(here, '..', 'electron', 'blender_physics.py'), 'utf8');
  const fn = /^def shot_start_frames\(.*?(?=^\S)/ms.exec(source)?.[0];
  assert.ok(fn);
  const shots = [{ duration: 3 }, { duration: 1.02 }, { duration: 0.01 }, { duration: 7.5 }];
  let out = '';
  for (const command of ['python3', 'python', 'py']) {
    try { out = execFileSync(command, ['-I', '-c', `import json, math\n${fn}\nprint(json.dumps([shot_start_frames(${JSON.stringify(shots)}, f) for f in (12, 24)]))`], { encoding: 'utf8', windowsHide: true }); break; } catch { /* next */ }
  }
  if (!out) { t.skip('Python is not installed'); return; }
  assert.deepEqual(JSON.parse(out), [shotStartFrames(shots, 12), shotStartFrames(shots, 24)]);
});

// Blender: FLOWS_TEST_BLENDER (blender.exe, or a Python with the bpy module), else `blender` on the PATH.
function findBlender() {
  for (const candidate of [process.env.FLOWS_TEST_BLENDER, 'blender'].filter(Boolean)) {
    try { execFileSync(candidate, candidate.includes('python') ? ['-c', 'import bpy'] : ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 60000 }); return candidate; } catch { /* next */ }
  }
  return '';
}

// Builds the scene with blender_scene.py (stills and video skipped, so no GPU is needed) and reads back
// every block's position and the cloth's points.
function build(blender, plan) {
  const dir = mkdtempSync(path.join(tmpdir(), 'physics-'));
  const planFile = path.join(dir, 'plan.json');
  writeFileSync(planFile, JSON.stringify(plan));
  const result = path.join(dir, 'result.json');
  const code = `import sys, json
script = ${JSON.stringify(sceneScript)}
src = open(script, encoding='utf-8').read().replace('bpy.ops.render.render(', '(lambda **k: None)(')
exec(compile(src, script, 'exec'), {'__name__': '__main__', '__file__': script})
import bpy
sc = bpy.context.scene
blocks, cloth = {}, {}
sheet = sc.objects.get('Flag - cloth')
pinned = sheet.vertex_groups['Pinned'].index if sheet else -1
start = sheet.modifiers['Cloth'].point_cache.frame_start if sheet else 1
for f in [start, *range(sc.frame_start, sc.frame_end + 1)]:
    sc.frame_set(f)
    blocks[f] = {o.name: list(o.matrix_world.translation) for o in sc.objects if o.name.startswith('Block wall ') and o.type == 'MESH'}
    if sheet and f in (start, 1, sc.frame_end):
        ev = sheet.evaluated_get(bpy.context.evaluated_depsgraph_get())
        mesh = ev.to_mesh()
        cloth[f] = [[*(sheet.matrix_world @ v.co), any(g.group == pinned for g in sheet.data.vertices[v.index].groups)] for v in mesh.vertices]
        ev.to_mesh_clear()
json.dump({'blocks': blocks, 'cloth': cloth, 'clothStart': start, 'end': sc.frame_end, 'renders': json.load(open(${JSON.stringify(path.join(dir, 'renders.json'))}))}, open(${JSON.stringify(result)}, 'w'))
`;
  const args = blender.includes('python') ? ['-c', code, '--', planFile, dir]
    : ['--background', '--factory-startup', '--python-exit-code', '1', '--python-expr', code, '--', planFile, dir];
  execFileSync(blender, args, { stdio: 'ignore', windowsHide: true, timeout: 300000 });
  return JSON.parse(readFileSync(result, 'utf8'));
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('Blender: a 6x3 block wall pushed at 1 s falls, a pinned flag stays put and starts settled, two builds match', (t) => {
  const blender = findBlender();
  if (!blender) { t.skip('Blender is not installed (set FLOWS_TEST_BLENDER)'); return; }
  const plan = normalizeScenePlan({ title: 'Physics', fps: 24, setting: 'exterior', characters: [{ name: 'Surya' }],
    shots: [{ id: 's1', title: 'The wall falls', duration: 3 }],
    props: [{ kind: 'assembly', ...blockWall(), x: 0, y: 2, physics: { mode: 'falls', shot: 's1', at: 1, push: 'strong', toward: 'front' } },
      { kind: 'wall', name: 'Flag', x: 3, y: 0, elevation: 1, scale: [0.6, 0.6, 1], rotation: [70, 0, 0], cloth: { preset: 'flag', pin: 'top', wind: 'off' } },
      // A cape just behind the stand-in's back: pinned where it touches the character.
      { kind: 'wall', name: 'Cape', x: 0, y: 0.2, elevation: 0.3, scale: [0.2, 0.5, 1], cloth: { preset: 'cape', pin: 'character', wind: 'light' } }] });
  const first = build(blender, plan);
  const { blocks, cloth, end } = first;
  const names = Object.keys(blocks[1]);
  assert.equal(names.length, 18);
  // Held still until the trigger (frame 25 = 1 s at 24 fps), then knocked over toward the front (-y in Blender).
  for (const name of names) assert.ok(dist(blocks[1][name], blocks[24][name]) < 1e-6, `${name} moved before 1 s`);
  const moved = names.map((name) => dist(blocks[1][name], blocks[end][name]));
  assert.ok(Math.min(...moved) > 0.3, `every block moved (least ${Math.min(...moved).toFixed(2)} m)`);
  const forward = names.reduce((sum, name) => sum + blocks[1][name][1] - blocks[end][name][1], 0) / names.length;
  assert.ok(forward > 0.5, `fell toward the front (${forward.toFixed(2)} m)`);
  assert.deepEqual(first.renders.physics[0], { prop: 'Block wall', physics: 'falls', pieces: first.renders.physics[0].pieces, startFrame: 25, push: 'strong' });

  // The flag: its pinned top edge never moves, and it has settled before frame 1.
  const pins = cloth[1].map((point, i) => point[3] ? i : -1).filter((i) => i >= 0);
  assert.ok(pins.length >= 2);
  for (const i of pins) assert.ok(dist(cloth[1][i], cloth[end][i]) < 1e-4, 'pinned point moved');
  // Settled: by frame 1 the tilted flag has already swung down most of the way to where it hangs at the end.
  const meanDist = (a, b) => a.reduce((sum, point, i) => sum + dist(point, b[i]), 0) / a.length;
  const placed = cloth[first.clothStart], fromStart = meanDist(placed, cloth[end]), fromFrame1 = meanDist(cloth[1], cloth[end]);
  assert.ok(first.clothStart < 1 && fromStart > 0.2, 'the flag starts tilted, before frame 1');
  assert.ok(fromFrame1 < fromStart * 0.25, `cloth still falling at frame 1 (${fromFrame1.toFixed(3)} m from its end shape, ${fromStart.toFixed(3)} at placement)`);

  const cape = first.renders.physics.find((item) => item.prop === 'Cape');
  assert.equal(cape.pinnedTo, 'Surya');
  assert.ok(cape.pinnedPoints > 25 && cape.pinnedPoints < 625 / 3, `cape pinned at ${cape.pinnedPoints} points`);

  // Baked: the same plan builds the same motion.
  const second = build(blender, plan);
  assert.deepEqual(second.blocks, blocks);
  assert.deepEqual(second.cloth, cloth);
});
