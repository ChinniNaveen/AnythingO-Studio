import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THREE_RENDER_PRESETS,
  buildThreeHandoff,
  pngBufferFromDataUrl,
  threeConcatArgs,
  threeRenderPreset,
  threeRenderTimeline,
  threeShotEncodeArgs,
} from '../electron/three-render.mjs';

test('threeRenderPreset defaults to 1280x720 HD and exposes 1152x640 H3 Native and 960x540 Fast draft', () => {
  assert.deepEqual(threeRenderPreset('hd'), THREE_RENDER_PRESETS.hd);
  assert.deepEqual(threeRenderPreset('h3'), THREE_RENDER_PRESETS.h3);
  assert.deepEqual(threeRenderPreset('draft'), THREE_RENDER_PRESETS.draft);
  assert.deepEqual(threeRenderPreset('missing'), THREE_RENDER_PRESETS.hd);
  assert.equal(THREE_RENDER_PRESETS.hd.width, 1280);
  assert.equal(THREE_RENDER_PRESETS.hd.height, 720);
  assert.equal(THREE_RENDER_PRESETS.h3.width, 1152);
  assert.equal(THREE_RENDER_PRESETS.h3.height, 640);
  assert.equal(THREE_RENDER_PRESETS.draft.width, 960);
  assert.equal(THREE_RENDER_PRESETS.draft.height, 540);
});

test('threeRenderTimeline computes sequential 1-based ranges and [begin, mid, end] still offsets', () => {
  const timeline = threeRenderTimeline({
    fps: 24,
    shots: [
      { id: 's1', title: 'Shot One', duration: 2 },
      { id: 's2', title: 'Shot Two', duration: 1.5 },
    ],
  });
  assert.equal(timeline.fps, 24);
  assert.equal(timeline.totalFrames, 84);
  assert.deepEqual(timeline.shots[0], {
    index: 0,
    id: 's1',
    title: 'Shot One',
    duration: 2,
    start: 1,
    end: 48,
    frameCount: 48,
    stills: [0, 23, 47],
  });
  assert.deepEqual(timeline.shots[1], {
    index: 1,
    id: 's2',
    title: 'Shot Two',
    duration: 1.5,
    start: 49,
    end: 84,
    frameCount: 36,
    stills: [0, 17, 35],
  });

  const shortShot = threeRenderTimeline({ shots: [{ duration: 0.1 }] });
  assert.equal(shortShot.fps, 12);
  assert.equal(shortShot.shots[0].frameCount, 2);
  assert.deepEqual(shortShot.shots[0].stills, [0, 0, 1]);
});

test('FFmpeg argument builders format H.264 MP4 shot encodes and stream-copy concatenation', () => {
  const enc = threeShotEncodeArgs({ framesDir: 'D:/scene/_frames/shot-01', fps: 24, output: 'D:/scene/shot-01-motion.mp4' });
  const at = (flag) => enc[enc.indexOf(flag) + 1];
  assert.equal(at('-framerate'), '24');
  assert.equal(at('-i').replace(/\\/g, '/'), 'D:/scene/_frames/shot-01/f%05d.png');
  assert.equal(at('-c:v'), 'libx264');
  assert.equal(at('-pix_fmt'), 'yuv420p');
  assert.equal(at('-map_metadata'), '-1');
  assert.equal(at('-map_chapters'), '-1');
  assert.equal(at('-fflags'), '+bitexact');
  assert.equal(enc.at(-1), 'D:/scene/shot-01-motion.mp4');

  const concat = threeConcatArgs({ listFile: 'D:/scene/_frames/concat.txt', output: 'D:/scene/previs.mp4' });
  assert.equal(concat[concat.indexOf('-f') + 1], 'concat');
  assert.equal(concat[concat.indexOf('-c') + 1], 'copy');
  assert.equal(concat[concat.indexOf('-map_metadata') + 1], '-1');
  assert.equal(concat[concat.indexOf('-map_chapters') + 1], '-1');
  assert.equal(concat[concat.indexOf('-fflags') + 1], '+bitexact');
  assert.equal(concat.at(-1), 'D:/scene/previs.mp4');
});

test('pngBufferFromDataUrl accepts PNG base64 URLs and rejects invalid payloads', () => {
  const buf = pngBufferFromDataUrl(`data:image/png;base64,${Buffer.from('hello').toString('base64')}`);
  assert.equal(buf.toString('utf8'), 'hello');
  assert.throws(() => pngBufferFromDataUrl('data:image/jpeg;base64,AA=='), /Invalid PNG/);
  assert.throws(() => pngBufferFromDataUrl('not-a-data-url'), /Invalid PNG/);
});

test('buildThreeHandoff produces Blender-compatible renders.json and shot-handoff.json schemas', () => {
  const plan = {
    title: 'Rooftop leap',
    location: 'City roof',
    style: 'Claymation',
    renderStyle: 'claymation',
    characters: [{ name: 'Courier', animation: 'Run' }],
    props: [{ kind: 'glb', credit: 'Bench · Poly Haven (CC0)' }],
    shots: [{ title: 'Approach', action: 'Sprints to ledge', prompt: 'Clay rooftop sprint.', camera: 'wide', movement: 'pan', characterMovement: 'forward' }],
  };
  const shotsOutput = [{
    title: 'Approach',
    start: 1,
    end: 48,
    frames: ['shot-01-01.png', 'shot-01-02.png', 'shot-01-03.png'],
    cameraSamples: [{ frame: 1, position: [0, 2, 8], target: [0, 1, 0], fov: 50 }],
  }];
  const { handoff, renders } = buildThreeHandoff({ plan, shotsOutput, fps: 24, width: 1280, height: 720 });
  assert.equal(handoff.engine, 'three');
  assert.equal(handoff.renderStyle, 'claymation');
  assert.deepEqual(handoff.resolution, [1280, 720]);
  assert.equal(handoff.motionReference, 'previs.mp4');
  assert.equal(handoff.depthReference, undefined);
  assert.equal(handoff.shots[0].motionReference, 'shot-01-motion.mp4');
  assert.equal(handoff.shots[0].depthVideo, undefined);
  assert.equal(handoff.shots[0].firstFrame, 'shot-01-01.png');
  assert.equal(handoff.shots[0].lastFrame, 'shot-01-03.png');
  assert.deepEqual(handoff.characterMotion, [{ name: 'Courier', clip: 'Run' }]);
  assert.deepEqual(handoff.assetCredits, ['Bench · Poly Haven (CC0)']);
  assert.equal(renders.engine, 'three');
  assert.equal(renders.renderStyle, 'claymation');
  assert.deepEqual(renders.shots, shotsOutput);

  const withDepth = buildThreeHandoff({ plan, shotsOutput, fps: 24, width: 1152, height: 640, includeDepth: true });
  assert.deepEqual(withDepth.handoff.resolution, [1152, 640]);
  assert.equal(withDepth.handoff.depthReference, 'previs-depth.mp4');
  assert.equal(withDepth.handoff.shots[0].depthVideo, 'shot-01-depth.mp4');
});
