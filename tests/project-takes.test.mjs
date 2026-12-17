import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { STUDIO_SUBFOLDER_MARKERS, rebaseScene, unwrapScenePlan } from '../electron/path-rel.mjs';
import { listProjectTakes } from '../electron/project-takes.mjs';

test('unwrapScenePlan unwraps project-store { kind: "scene", data } envelopes and leaves plain plans intact', () => {
  const inner = { id: 's1', title: 'Rooftop', characters: [{ name: 'Courier' }], shots: [{ title: 'Leap', duration: 3 }] };
  const envelope = { app: 'AnythingO Studio', kind: 'scene', name: 'Rooftop', data: inner };

  assert.deepEqual(unwrapScenePlan(envelope), inner);
  assert.deepEqual(unwrapScenePlan(inner), inner);
  assert.equal(unwrapScenePlan(null), null);
  assert.deepEqual(unwrapScenePlan({ kind: 'edit', data: { lanes: [] } }), { kind: 'edit', data: { lanes: [] } });
});

test('STUDIO_SUBFOLDER_MARKERS and rebaseScene cleanly rebase wrapped .scene files with sibling project folders', async () => {
  for (const marker of ['assets', 'takes', 'threejs_render']) {
    assert.ok(STUDIO_SUBFOLDER_MARKERS.includes(marker), `${marker} is in STUDIO_SUBFOLDER_MARKERS`);
  }

  const dir = await mkdtemp(path.join(tmpdir(), 'scene-rebase-'));
  try {
    const projectDir = path.join(dir, 'Rooftop Studio');
    const scenesDir = path.join(projectDir, 'scenes');
    const assetsDir = path.join(projectDir, 'assets');
    const takesDir = path.join(projectDir, 'takes');
    const threeDir = path.join(projectDir, 'threejs_render');
    await Promise.all([scenesDir, assetsDir, takesDir, threeDir].map((d) => mkdir(d, { recursive: true })));

    const courierImg = path.join(assetsDir, 'ref1_courier.png');
    const crateGlb = path.join(threeDir, 'crate.glb');
    const scoreMp3 = path.join(takesDir, 'score.mp3');
    await Promise.all([
      writeFile(courierImg, 'png'),
      writeFile(crateGlb, 'glb'),
      writeFile(scoreMp3, 'mp3'),
    ]);

    const wrapped = {
      app: 'AnythingO Studio',
      kind: 'scene',
      name: 'Rooftop Leap',
      data: {
        title: 'Rooftop Leap',
        characters: [
          { name: 'Courier', reference: 'Z:\\OldMachine\\Rooftop Studio\\assets\\ref1_courier.png' },
          { name: 'Partner', reference: '../assets/ref1_courier.png' },
          { name: 'Relative', reference: 'assets/ref1_courier.png' },
          { name: 'EvilUnc', reference: '\\\\server\\share\\leak.png' },
          { name: 'EvilTraverse', reference: '../../outside-secret.png' },
        ],
        props: [{ kind: 'glb', name: 'Crate', file: 'Z:\\OldMachine\\Rooftop Studio\\threejs_render\\crate.glb' }],
        music: { file: 'Z:\\OldMachine\\Rooftop Studio\\takes\\score.mp3' },
        shots: [{ id: 's1', title: 'Jump', duration: 3 }],
      },
    };

    const rebased = rebaseScene(scenesDir, unwrapScenePlan(wrapped));
    assert.equal(rebased.characters[0].reference, courierImg);
    assert.equal(rebased.characters[1].reference, courierImg);
    assert.equal(rebased.characters[2].reference, courierImg);
    assert.equal(rebased.characters[3].reference, '');
    assert.equal(rebased.characters[4].reference, '');
    assert.equal(rebased.props[0].file, crateGlb);
    assert.equal(rebased.music.file, scoreMp3);
    assert.equal(rebased.shots.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('listProjectTakes scans project takes, threejs_render, resultDir, and Flows-* folders and rejects UNC/outside dirs', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'project-takes-'));
  try {
    const projectRoot = path.join(dir, 'My Film Project');
    const takesDir = path.join(projectRoot, 'takes');
    const threeDir = path.join(projectRoot, 'threejs_render');
    const resultDir = path.join(projectRoot, 'scenes', 'Flows-three-111');
    const localShotDir = path.join(resultDir, 'local', 'shot-01-h3-local-v001');
    const onlineDir = path.join(resultDir, 'online');
    const siblingFlows = path.join(dir, 'Flows-scene-222');
    const outsideEvil = path.join(dir, 'UnrelatedFolder');

    await Promise.all([takesDir, threeDir, localShotDir, onlineDir, siblingFlows, outsideEvil].map((d) => mkdir(d, { recursive: true })));

    const finalTake = path.join(takesDir, '06_final_threejs_h3_1080p.mp4');
    const previs = path.join(threeDir, 'previs.mp4');
    const previsDepth = path.join(threeDir, 'previs-depth.mp4');
    const shotMotion = path.join(threeDir, 'shot-01-motion.mp4');
    const shotDepth = path.join(threeDir, 'shot-01-depth.mp4');
    const localTake = path.join(localShotDir, 'take.mp4');
    const ignoredControl = path.join(localShotDir, 'control-24fps.mp4');
    const onlineTake = path.join(onlineDir, 'shot-01-seedance.mp4');
    const siblingMotion = path.join(siblingFlows, 'shot-02-motion.mp4');
    const outsideTake = path.join(outsideEvil, 'take.mp4');

    await writeFile(finalTake, 'final-mp4');
    await writeFile(previs, 'previs-mp4');
    await writeFile(previsDepth, 'previs-depth-mp4');
    await writeFile(shotMotion, 'shot-motion-mp4');
    await writeFile(shotDepth, 'shot-depth-mp4');
    await writeFile(localTake, 'local-mp4');
    await writeFile(ignoredControl, 'control-mp4');
    await writeFile(path.join(localShotDir, 'take.json'), JSON.stringify({ controlMode: 'depth', strength: 0.78, endPercent: 0.62 }));
    await writeFile(onlineTake, 'online-mp4');
    await writeFile(path.join(onlineDir, 'shot-01-seedance.json'), JSON.stringify({ model: 'seedance', name: 'Seedance 2.0' }));
    await writeFile(siblingMotion, 'sibling-motion');
    await writeFile(outsideTake, 'evil-mp4');

    await writeFile(path.join(threeDir, 'renders.json'), JSON.stringify({ engine: 'three', shots: [{ start: 1, end: 73 }] }));
    await writeFile(path.join(threeDir, 'shot-handoff.json'), JSON.stringify({ version: 1, engine: 'three', depthReference: 'previs-depth.mp4' }));
    await writeFile(path.join(resultDir, 'renders.json'), JSON.stringify({ engine: 'three', fromResultDir: true, shots: [{ start: 1, end: 24 }] }));

    // Rejects UNC paths
    await assert.rejects(() => listProjectTakes({ projectRoot: '\\\\server\\share\\proj' }), /network/i);
    await assert.rejects(() => listProjectTakes({ projectRoot, resultDir: '\\\\server\\share\\out' }), /network/i);

    const res = await listProjectTakes({ projectRoot, resultDir });
    assert.equal(res.ok, true);
    assert.equal(res.rendersMeta?.fromResultDir, true);
    assert.equal(res.handoff?.depthReference, 'previs-depth.mp4');

    const paths = res.takes.map((t) => t.path);
    assert.ok(paths.includes(finalTake));
    assert.ok(paths.includes(localTake));
    assert.ok(paths.includes(onlineTake));
    assert.ok(paths.includes(previs));
    assert.ok(paths.includes(previsDepth));
    assert.ok(paths.includes(shotMotion));
    assert.ok(paths.includes(shotDepth));
    assert.ok(paths.includes(siblingMotion));
    assert.ok(!paths.includes(ignoredControl), 'control-* videos are excluded');
    assert.ok(!paths.includes(outsideTake), 'outside unauthorized result dir is excluded');

    const localItem = res.takes.find((t) => t.path === localTake);
    assert.equal(localItem.kind, 'final');
    assert.equal(localItem.shotIndex, 0);
    assert.equal(localItem.meta?.endPercent, 0.62);
    assert.equal(localItem.url, `flows-media://local?path=${encodeURIComponent(localTake)}`);

    const depthItem = res.takes.find((t) => t.path === shotDepth);
    assert.equal(depthItem.kind, 'depth');
    assert.equal(depthItem.shotIndex, 0);

    const previewItem = res.takes.find((t) => t.path === shotMotion);
    assert.equal(previewItem.kind, 'preview');
    assert.equal(previewItem.shotIndex, 0);

    // Attempting to scan an unrelated outside folder as resultDir ignores it
    const badResult = await listProjectTakes({ projectRoot, resultDir: outsideEvil });
    assert.ok(!badResult.takes.some((t) => t.path === outsideTake));

    // String shorthand works
    const strRes = await listProjectTakes(projectRoot);
    assert.equal(strRes.ok, true);
    assert.ok(strRes.takes.some((t) => t.path === finalTake));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
