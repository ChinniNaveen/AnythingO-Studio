import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { TAIL, chooseMusic, cueRequest, finishArgs, joinArgs, joinScenes, makeCue, missingForMusic, musicGraph, musicPlan, sceneLengths, readMusic } from '../electron/film-music.mjs';

const FFMPEG = resolve(import.meta.dirname, '../node_modules/ffmpeg-static/ffmpeg.exe');
const haveFfmpeg = existsSync(FFMPEG);
const run = (args) => new Promise((ok, no) => execFile(FFMPEG, args, { windowsHide: true, maxBuffer: 1 << 26 }, (e, _o, err) => (e ? no(new Error(String(err).slice(-600))) : ok())));
const info = (file) => new Promise((ok) => execFile(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, err) => { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(err)); ok({ seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0 }); }));

async function film() {
  const root = await mkdtemp(join(tmpdir(), 'music-'));
  await writeFile(join(root, 'project.json'), JSON.stringify({ name: 'Last Light' }));
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ name: 'Last Light', scenes: [{ scene: '1', title: 'Shore' }, { scene: '2', title: 'Storm' }], cast: [],
    shots: [{ id: '1.1', number: '1.1', scene: '1', duration: 6 }, { id: '1.2', number: '1.2', scene: '1' }, { id: '2.1', number: '2.1', scene: '2', duration: 8 }].map((s) => ({ title: '', takes: [], otherStills: [], audio: [], ...s })) }));
  return root;
}
const OBJECT_INFO = { 'TextEncodeAceStepAudio1.5': {}, 'EmptyAceStep1.5LatentAudio': {}, SaveAudioAdvanced: {},
  UNETLoader: { input: { required: { unet_name: [['acestep_v1.5_turbo.safetensors']] } } },
  DualCLIPLoader: { input: { required: { clip_name1: [['qwen_0.6b_ace15.safetensors', 'qwen_1.7b_ace15.safetensors']], clip_name2: [['qwen_0.6b_ace15.safetensors', 'qwen_1.7b_ace15.safetensors']] } } },
  VAELoader: { input: { required: { vae_name: [['ace_1.5_vae.safetensors']] } } } };

test('a cue request is kept in range and stays instrumental by default', () => {
  const cue = cueRequest({ seconds: 30.4, bpm: 999, key: 'Z minor' });
  assert.equal(cue.seconds, 30); assert.equal(cue.bpm, 200); assert.equal(cue.key, 'E minor');
  assert.equal(cue.lyrics, '[Instrumental]'); assert.match(cue.style, /no vocals/);
  assert.throws(() => cueRequest({ seconds: 2 }), /5 to 240 seconds/);
  assert.throws(() => cueRequest({ seconds: 600 }), /one cue per scene/);
  assert.equal(cueRequest({ seconds: 10, seed: 7 }).seed, 7);
});

test('the graph asks for the silent tail too, and matches the tested template', () => {
  const graph = musicGraph(cueRequest({ seconds: 52, style: 'piano', seed: 20261105, bpm: 60 }), 'Flows/music/x');
  assert.equal(graph[98].inputs.seconds, 52 + TAIL);
  assert.equal(graph[94].inputs.duration, 52 + TAIL);
  assert.equal(graph[94].inputs.tags, 'piano');
  assert.equal(graph[3].inputs.steps, 8); assert.equal(graph[3].inputs.cfg, 1);
  assert.equal(graph[105].inputs.type, 'ace');
  assert.equal(graph[107].inputs.filename_prefix, 'Flows/music/x');
});

test('missing nodes or models are said plainly', () => {
  assert.equal(missingForMusic(OBJECT_INFO), '');
  assert.match(missingForMusic({}), /ACE-Step 1.5 nodes/);
  const noBig = structuredClone(OBJECT_INFO); noBig.DualCLIPLoader.input.required.clip_name2 = [['qwen_0.6b_ace15.safetensors']];
  assert.match(missingForMusic(noBig), /qwen_1.7b_ace15/);
});

test('trim and join jobs keep the asked lengths', () => {
  const trim = finishArgs('raw.mp3', 'out.mp3', 30).join(' ');
  assert.match(trim, /atrim=0:30,/); assert.match(trim, /afade=t=out:st=28:d=2/); assert.match(trim, /alimiter/);
  const join = joinArgs([{ file: 'a.mp3', seconds: 10 }, { file: '', seconds: 4 }, { file: 'c.mp3', seconds: 8 }], 'score.mp3').join(' ');
  assert.match(join, /anullsrc/); assert.match(join, /concat=n=3:v=0:a=1/);
  assert.ok(!/\[0:a\][^;]*afade=t=in/.test(join), 'the first part does not fade in');
});

test('scene lengths come from planned shots, 5 s for a shot with none', async () => {
  const plan = await musicPlan(await film());
  assert.deepEqual(plan.scenes.map((s) => [s.scene, s.seconds]), [['1', 11], ['2', 8]]);
  assert.equal(plan.seconds, 19); assert.equal(plan.chosen, ''); assert.deepEqual(plan.cues, []);
});

test('a cue is made through ComfyUI, trimmed, kept and chosen for the film', { skip: !haveFfmpeg }, async () => {
  const root = await film();
  const asked = [];
  const comfy = async (url, options = {}) => {
    asked.push([url, options.method || 'GET']);
    if (url === '/object_info') return OBJECT_INFO;
    if (url === '/prompt') { assert.equal(options.body.prompt[98].inputs.seconds, 19 + TAIL); return { prompt_id: 'p1' }; }
    if (url === '/history/p1') return { p1: { status: { completed: true }, outputs: { 107: { audio: [{ filename: 'x_00001.mp3', subfolder: 'Flows/music', type: 'output' }] } } } };
    throw new Error(url);
  };
  const download = async (url, file) => { assert.match(url, /filename=x_00001\.mp3/); await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=f=220:d=${19 + TAIL}`, '-c:a', 'libmp3lame', file]); };
  const cue = await makeCue(root, { target: 'film', seconds: 19 }, { comfy, download, ffmpeg: run, wait: async () => {} });
  assert.match(cue.file, /05-music[\\/]film-v001\.mp3$/);
  assert.ok(Math.abs((await info(cue.file)).seconds - 19) < 0.2, 'the silent tail is cut');
  assert.equal((await readMusic(root)).chosen, cue.file, 'the first whole-film cue is chosen');
  const again = await makeCue(root, { target: 'film', seconds: 19 }, { comfy, download, ffmpeg: run, wait: async () => {} });
  assert.match(again.file, /film-v002\.mp3$/, 'nothing is overwritten');
  assert.equal((await readMusic(root)).chosen, cue.file, 'a later cue does not replace the choice');
  await chooseMusic(root, again.file);
  assert.equal((await readMusic(root)).chosen, again.file);
  await assert.rejects(chooseMusic(root, 'C:\\Windows\\win.ini'), /not one of this film/);
  await chooseMusic(root, '');
  assert.equal((await readMusic(root)).chosen, '');
});

test('music from a description is its own piece, named by the user, not chosen by itself', { skip: !haveFfmpeg }, async () => {
  const root = await film();
  const comfy = async (url) => (url === '/object_info' ? OBJECT_INFO : url === '/prompt' ? { prompt_id: 'p2' } : { p2: { status: { completed: true }, outputs: { 107: { audio: [{ filename: 'y.mp3' }] } } } });
  const download = async (_url, file) => run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=f=330:d=${12 + TAIL}`, '-c:a', 'libmp3lame', file]);
  const cue = await makeCue(root, { target: 'custom', seconds: 12, style: 'soft piano, rain', name: 'Rain theme' }, { comfy, download, ffmpeg: run, wait: async () => {} });
  assert.match(cue.file, /05-music[\\/]music-v001\.mp3$/);
  assert.equal(cue.title, 'Rain theme'); assert.equal(cue.target, 'custom');
  assert.equal((await readMusic(root)).chosen, '');
});

test('chosen clip lengths are read once each, a few at a time', async () => {
  const root = await film();
  const clip = join(root, 'a.mp4'); await writeFile(clip, 'x');
  const board = { scenes: [{ scene: '1' }, { scene: '2' }], shots: [{ scene: '1', picked: clip }, { scene: '1', picked: clip, duration: 3 }, { scene: '2', picked: join(root, 'gone.mp4'), duration: 4 }] };
  let calls = 0;
  const rows = await sceneLengths(board, { info: async () => { calls += 1; return { seconds: 7 }; } });
  assert.equal(calls, 1, 'the same clip is read once, a missing clip not at all');
  assert.deepEqual(rows.map((r) => [r.seconds, r.fromClips]), [[14, 2], [4, 0]]);
});

test('scene cues join into one track the length of the film', { skip: !haveFfmpeg }, async () => {
  const root = await film();
  await assert.rejects(joinScenes(root, { ffmpeg: run, info }), /at least one scene/);
  const one = join(root, 'one.mp3');
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=330:d=11', '-c:a', 'libmp3lame', one]);
  await writeFile(join(root, 'flows-music.json'), JSON.stringify({ cues: [{ id: 'a', target: '1', seconds: 11, file: one }] }));
  const done = await joinScenes(root, { ffmpeg: run, info });
  assert.deepEqual(done.silent, ['2']);
  assert.ok(Math.abs((await info(done.file)).seconds - 19) < 0.2);
  const saved = JSON.parse(await readFile(join(root, 'flows-music.json'), 'utf8'));
  assert.equal(saved.chosen, done.file);
});

test('a stop interrupts ComfyUI and keeps nothing', async () => {
  const root = await film();
  const stop = new AbortController(); stop.abort();
  const asked = [];
  const comfy = async (url) => { asked.push(url); return url === '/object_info' ? OBJECT_INFO : url === '/prompt' ? { prompt_id: 'p' } : {}; };
  assert.deepEqual(await makeCue(root, { target: '2', seconds: 8 }, { comfy, download: async () => {}, ffmpeg: async () => {}, signal: stop.signal }), { stopped: true });
  assert.ok(asked.includes('/interrupt'));
  assert.deepEqual((await readMusic(root)).cues, []);
  await assert.rejects(makeCue(root, { target: '9', seconds: 8 }, { comfy }), /no longer in this film/);
});
