// Issue #125: a film can be Tall (9:16). Every picture, clip, join and export of a tall film is tall; wide films are unchanged.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScene, joinFilter, firstFrameGraph, commercialFirstFrameGraph, nextFrameGraph, clipGraph } from '../electron/film-scene.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { talkGraph } from '../electron/film-voice.mjs';
import { exportArgs } from '../electron/film-export.mjs';
import { shapeSizes, lookWithShape, shapeNote, filmShape } from '../src/film-shape.mjs';

const template = JSON.parse(await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8'));

function fakeComfy() {
  const jobs = [];
  const fetcher = async (url, options) => {
    if (url.endsWith('/prompt')) { jobs.push(JSON.parse(options.body).prompt); return { ok: true, json: async () => ({ prompt_id: String(jobs.length) }) }; }
    const id = url.split('/').pop();
    const video = Object.values(jobs[id - 1]).some((node) => node.class_type === 'SaveVideo');
    return { ok: true, json: async () => ({ [id]: { status: { completed: true }, outputs: { 1: { images: [{ filename: video ? `c${id}.mp4` : `p${id}.png`, subfolder: '', type: 'output' }] } } } }) };
  };
  return { jobs, fetcher };
}

async function film() {
  const root = await mkdtemp(join(tmpdir(), 'film-shape-'));
  const sheet = join(root, 'mira.png');
  await writeFile(sheet, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }],
    cast: [{ name: 'Mira', image: sheet, description: 'Red scarf.' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Lantern', characters: 'Mira', action: 'She lifts the lantern.', camera: 'Wide', videoPrompt: 'Look. 0-2s: she lifts it. 2-5s: it glows.', stillPrompt: 'Mira lifts a lantern.', lines: [] },
      { id: '1.2', number: '1.2', scene: '1', title: 'Talks', characters: 'Mira', action: 'She talks.', camera: 'Close-up', lines: [{ speaker: 'Mira', screen: 'on-screen', line: 'Look up' }] }] }));
  // #257: these tests are about start and end frames, so the film draws both (Studio's default draws an end frame only when asked).
  await updateFilmDetails(root, { makers: { frames: 'both' } });
  return root;
}
const tools = (comfy, extra = {}) => ({ fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
  save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, list, final) => { await copyFile(parts[0], final); }, template, ...extra });

// The size a picture graph makes: its empty latent, or the scale the edit model starts from.
const pictureSize = (graph) => {
  const node = Object.values(graph).find((n) => ['EmptyLatentImage', 'EmptySD3LatentImage'].includes(n.class_type)) || Object.values(graph).find((n) => n.class_type === 'ImageScale');
  return { width: node.inputs.width, height: node.inputs.height };
};
const isVideo = (graph) => Object.values(graph).some((n) => n.class_type === 'SaveVideo');
const TALL_WORK = { width: 720, height: 1280 };

test('the shape is saved with the film, survives reopening, and a film with none is wide', async () => {
  const root = await film();
  assert.equal((await readFilmBoard(root)).shape, 'wide');
  await updateFilmDetails(root, { shape: 'tall' });
  assert.equal((await readFilmBoard(root)).shape, 'tall');
  const saved = JSON.parse(await readFile(join(root, 'flows-film-details.json'), 'utf8'));
  assert.equal(saved.shape, 'tall');
  await updateFilmDetails(root, { shape: 'square' });
  assert.equal((await readFilmBoard(root)).shape, 'wide', 'anything but tall is wide');
  assert.equal(filmShape(undefined), 'wide');
});

test('a tall film makes its start and end pictures 720x1280 on every local picture route', async () => {
  const root = await film();
  await updateFilmDetails(root, { shape: 'tall' });
  for (const commercial of [false, true]) {
    const comfy = fakeComfy();
    const fresh = await film();
    await updateFilmDetails(fresh, { shape: 'tall' });
    await runScene(fresh, '1', 'frames', tools(comfy, { only: '1.1', commercial }));
    assert.ok(comfy.jobs.length >= 2, 'a first and a last frame');
    for (const job of comfy.jobs) assert.deepEqual(pictureSize(job), TALL_WORK, `${commercial ? 'commercial' : 'plain'} route`);
  }
  // Exact motion: frames drawn over the shot's 3D layout pictures by the edit model.
  const layout = [join(root, 'l1.png'), join(root, 'l2.png')];
  for (const file of layout) await writeFile(file, 'x');
  await updateFilmDetails(root, { shotRoute: { id: '1.1', route: 'exact', layout } });
  const comfy = fakeComfy();
  await runScene(root, '1', 'frames', tools(comfy, { only: '1.1' }));
  assert.ok(comfy.jobs.length >= 2);
  for (const job of comfy.jobs) assert.deepEqual(pictureSize(job), TALL_WORK, 'exact-motion route');
  // The graph builders on their own, including commercial with references (the edit model on an empty canvas).
  for (const graph of [firstFrameGraph({ prompt: 'p', images: [], seed: 1, steps: 8, prefix: 'x', shape: 'tall' }), commercialFirstFrameGraph({ prompt: 'p', seed: 1, prefix: 'x', shape: 'tall' }),
    commercialFirstFrameGraph({ prompt: 'p', images: ['a.png'], seed: 1, prefix: 'x', shape: 'tall' }), nextFrameGraph({ prompt: 'p', images: ['a.png'], seed: 1, prefix: 'x', shape: 'tall' })]) assert.deepEqual(pictureSize(graph), TALL_WORK);
});

test('a tall film makes its clips at 720x1280 and finishes them at 1080x1920 with RIFE and lanczos', async () => {
  const root = await film();
  await updateFilmDetails(root, { shape: 'tall' });
  const comfy = fakeComfy();
  await runScene(root, '1', 'frames', tools(comfy, { only: '1.1' }));
  await runScene(root, '1', 'videos', tools(comfy, { only: '1.1' }));
  const clip = comfy.jobs.find(isVideo);
  assert.equal(clip[12].class_type, 'WanFirstLastFrameToVideo');
  assert.equal(clip[12].inputs.width, 720); assert.equal(clip[12].inputs.height, 1280);
  assert.equal(clip.rife.class_type, 'RIFE VFI');
  assert.deepEqual([clip.scale.inputs.upscale_method, clip.scale.inputs.width, clip.scale.inputs.height], ['lanczos', 1080, 1920]);
  // Continue from the last frame uses the same clip graph, with the earlier clip's end as its start picture.
  const next = clipGraph({ first: 'end-of-last.png', last: 'b.png', prompt: 'p', seconds: 5, seed: 1, prefix: 'x', template, shape: 'tall' });
  assert.deepEqual([next[12].inputs.width, next[12].inputs.height, next.scale.inputs.width, next.scale.inputs.height], [720, 1280, 1080, 1920]);
});

test('a tall film\'s talking shot is made tall and finished at 1080x1920', async () => {
  const root = await film();
  await updateFilmDetails(root, { shape: 'tall' });
  const comfy = fakeComfy();
  const finished = [];
  const voiceTools = { design: async (d, l, out) => writeFile(out, 'v'), speak: async (ref, text, emo, out) => writeFile(out, 's'), joinVoice: async (parts, out) => writeFile(out, 'j'), seconds: async () => 3.2, uploadAudio: async (f) => f.split(/[\\/]/).pop(), finishTalk: async (raw, out, shape) => { finished.push(shape); await writeFile(out, 'f'); } };
  await runScene(root, '1', 'frames', tools(comfy, { only: '1.2' }));
  await runScene(root, '1', 'voice', tools(comfy, { only: '1.2', ...voiceTools }));
  await runScene(root, '1', 'talk', tools(comfy, { only: '1.2', ...voiceTools }));
  const talk = comfy.jobs.find((job) => job[15]?.class_type === 'WanInfiniteTalkToVideo');
  assert.deepEqual([talk[15].inputs.width, talk[15].inputs.height], [544, 960]);
  assert.deepEqual(finished, ['tall'], 'the finish step is told the shape, so it scales to 1080x1920');
  assert.deepEqual([talkGraph({ image: 'a', audio: 'b', prompt: 'p', frames: 81, seed: 1, prefix: 'x' })[15].inputs.width], [960], 'wide talk is as before');
});

test('joining and exporting a tall film keeps 1080x1920 without cropping; wide films and the vertical cut are as before', () => {
  assert.equal(joinFilter(shapeSizes('tall').final), 'scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,fps=32');
  assert.equal(joinFilter(shapeSizes('wide').final), 'scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=32', 'wide join unchanged');
  const parts = [{ file: 'a.mp4', seconds: 5, audio: false }];
  const filter = (options) => exportArgs(parts, { out: 'o.mp4', total: 5, ...options }).find((a) => a.includes('[v0]'));
  assert.match(filter({ shape: 'tall' }), /scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920/);
  assert.doesNotMatch(filter({ shape: 'tall' }), /crop=/, 'a tall film is never cropped');
  assert.doesNotMatch(filter({ shape: 'tall', vertical: true }), /crop=/, 'a tall film\'s vertical cut is the film itself');
  assert.match(filter({}), /scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080/, 'wide export unchanged');
  assert.match(filter({ vertical: true }), /scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920/, 'the vertical cut of a wide film is unchanged');
  assert.match(filter({ shape: 'tall', preview: true }), /pad=540:960/);
});

test('a tall film\'s look line says 9:16; a wide film\'s look is kept as written', async () => {
  assert.equal(lookWithShape('Cinematic film still, 35mm photo, photorealistic, 16:9, no text', 'tall'), 'Cinematic film still, 35mm photo, photorealistic, 9:16, no text');
  assert.equal(lookWithShape('A widescreen frame, 16 : 9', 'tall'), 'A tall frame, 9:16');
  assert.equal(lookWithShape('Anything 9:16 or 16:9', 'wide'), 'Anything 9:16 or 16:9');
  const root = await film();
  await mkdir(join(root, '01-story'), { recursive: true });
  await writeFile(join(root, '01-story', 'bible.json'), JSON.stringify({ look: { style: 'Painterly, 16:9, no text' } }));
  assert.equal((await readFilmBoard(root)).look.style, 'Painterly, 16:9, no text', 'a wide film reads its look as written');
  await updateFilmDetails(root, { shape: 'tall' });
  assert.equal((await readFilmBoard(root)).look.style, 'Painterly, 9:16, no text');
});

test('the Storyboard says what each maker does with the tall shape before anything is spent', () => {
  assert.match(shapeNote({}), /720x1280.*1080x1920/);
  assert.match(shapeNote({ image: 'fal-nano-banana-21', video: 'local-wan' }), /Online pictures are asked for 9:16/);
  assert.match(shapeNote({ image: 'local-qwen', video: 'fal-wan3' }), /no shape setting: it follows the start picture/);
});

test('online pictures for a tall film are asked for 9:16', async () => {
  const { onlineJobs } = await import('../electron/online-jobs.mjs');
  const sent = [];
  const fetcher = async (url, options = {}) => { if (options.body) sent.push(JSON.parse(options.body)); return { ok: true, json: async () => (options.body ? { id: 'j1' } : { state: 'done', files: ['https://x/p.png'] }) }; };
  const jobs = onlineJobs({ api: 'https://api', token: async () => 't', fetcher, pollMs: 1 });
  await jobs.picture({ prompt: 'p', files: [], shape: 'tall' });
  await jobs.picture({ prompt: 'p', files: [] });
  assert.deepEqual(sent.map((b) => b.input.aspect_ratio), ['9:16', '16:9']);
});

test('a two-person talking shot in a tall film gets masks the size of the tall talking picture', async () => {
  const { talkMaskArgs } = await import('../electron/film-voice.mjs');
  const vf = (side, shape) => { const a = talkMaskArgs(side, 'm.png', shape); return [a[a.indexOf('-i') + 1], a[a.indexOf('-vf') + 1]]; };
  assert.deepEqual(vf('left'), ['color=white:s=480x544', 'pad=960:544:0:0:black,format=rgb24'], 'wide masks as before');
  assert.deepEqual(vf('right'), ['color=white:s=480x544', 'pad=960:544:480:0:black,format=rgb24']);
  assert.deepEqual(vf('left', 'tall'), ['color=white:s=272x960', 'pad=544:960:0:0:black,format=rgb24']);
  assert.deepEqual(vf('right', 'tall'), ['color=white:s=272x960', 'pad=544:960:272:0:black,format=rgb24']);
});

test('saving a tall film\'s look keeps the bible\'s own 16:9, so switching back to wide is as before', async () => {
  const { saveLook } = await import('../electron/film-board.mjs');
  const root = await film();
  await mkdir(join(root, '01-story'), { recursive: true });
  const bible = join(root, '01-story', 'bible.json');
  await writeFile(bible, JSON.stringify({ look: { style: 'Painterly, 16:9, no text' } }));
  await updateFilmDetails(root, { shape: 'tall' });
  const shown = (await readFilmBoard(root)).look;
  await saveLook(bible, { ...shown, style: `${shown.style}, soft light` }, { shape: 'tall' });
  assert.match(JSON.parse(await readFile(bible, 'utf8')).look.style, /^Painterly, 16:9, no text, soft light$/);
  assert.equal((await readFilmBoard(root)).look.style, 'Painterly, 9:16, no text, soft light');
  await updateFilmDetails(root, { shape: 'wide' });
  assert.equal((await readFilmBoard(root)).look.style, 'Painterly, 16:9, no text, soft light');
});

test('Auto with paid steps allowed is warned too, because it may pick an online video maker', () => {
  assert.match(shapeNote({ video: 'auto', autoPaid: 'yes' }), /follows the start picture/);
  assert.doesNotMatch(shapeNote({ video: 'auto' }), /follows the start picture/);
});
