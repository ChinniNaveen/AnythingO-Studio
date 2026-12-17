// #281 part 1: Image & Video uses the shot card's makers, so both offer the same ways, prices and fixes.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PAGE_VIDEO_MAKERS, VIDEO_MAKERS, pageVideoPick, pageVideoRows } from '../src/shot-model.mjs';

test('the page lists this PC and online, from the same makers as the shot card, with their goals and prices', () => {
  const all = pageVideoRows('wan', { falKey: true, h3Agreed: true });
  const rows = all.filter((r) => r.id !== 'h3-picture');
  assert.deepEqual(all.map((r) => r.id), ['wan', 'h3-picture', 'fal-wan3']);
  for (const r of rows) assert.equal(r.goal, VIDEO_MAKERS[r.id].goal);
  assert.equal(rows[0].cost, 'Free');
  assert.match(rows[1].cost, /^about \$[\d.]+ a 5 s clip/);
  assert.ok(all.every((r) => r.ready));
  assert.deepEqual(all.map((r) => r.on), [true, false, false]);
});

test('online without a fal key is greyed with the reason and the fix; a too-small card greys this PC', () => {
  const [, , online] = pageVideoRows('wan');
  assert.equal(online.ready, false);
  assert.equal(online.fix, 'fal');
  assert.match(online.reason, /Needs your fal key/);
  const [here] = pageVideoRows('wan', { tooSmall: true, falKey: true, h3Agreed: true });
  assert.equal(here.ready, false);
  assert.equal(here.fix, 'online');
});

test('the saved pick is used when it can run, else the one that can; nothing unknown is ever picked', () => {
  assert.equal(pageVideoPick('fal-wan3', { falKey: true }), 'fal-wan3');
  assert.equal(pageVideoPick('fal-wan3', { falKey: false }), 'wan');
  assert.equal(pageVideoPick('wan', { tooSmall: true, falKey: true }), 'fal-wan3'); // H3 is not agreed here, so online is the one that can run
  assert.equal(pageVideoPick('h3', { falKey: true }), 'wan');
  assert.equal(pageVideoPick(undefined), 'wan');
  assert.ok(PAGE_VIDEO_MAKERS.every((id) => VIDEO_MAKERS[id]));
});

test('the page no longer says it is always local Wan 2.2, and a missing model points to AI models and keys', async () => {
  const src = await readFile(fileURLToPath(new URL('../src/VideoMaker.jsx', import.meta.url)), 'utf8');
  assert.doesNotMatch(src, /Local Wan 2\.2 ·/);
  assert.doesNotMatch(src, /Check the installed video models in ComfyUI/);
  assert.match(src, /Download it in AI models and keys, or make it online/);
});

// The main-process side: what is read, what is sent to fal and held against the limit, and where the clip goes.
import { readFile as readBack } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePageVideo, pictureView } from '../electron/page-video.mjs';
import { FAL_MODELS, heldUsd } from '../electron/fal-jobs.mjs';

const ok = (bytes) => ({ ok: true, headers: new Map(), arrayBuffer: async () => bytes });

test('only a picture name from ComfyUI is read: no slashes, no "..", no absolute folder, a known type', () => {
  for (const bad of [{ filename: '../x.png' }, { filename: 'a/b.png' }, { filename: 'a\\b.png' }, { filename: 'x.exe' }, { filename: '' },
    { filename: 'x.png', subfolder: '../..' }, { filename: 'x.png', subfolder: 'C:\\Windows' }, { filename: 'x.png', subfolder: '/etc' }]) {
    assert.throws(() => pictureView(bad), /Choose a picture first/, JSON.stringify(bad));
  }
  const view = pictureView({ filename: 'street.png', subfolder: 'Flows', type: 'bogus' });
  assert.match(view.url, /^http:\/\/127\.0\.0\.1:8188\/view\?filename=street\.png&subfolder=Flows&type=output$/);
  assert.equal(view.kind, 'image/png');
});

test('one 5 s Wan 3.0 clip is sent with the price shown held, and saved in the folder given', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'page-video-'));
  const calls = [];
  const fetcher = async (url) => (String(url).startsWith('http://127.0.0.1') ? ok(Buffer.from('png')) : ok(Buffer.from('mp4 bytes')));
  const falRun = async (path, input, usd, tools) => { calls.push({ path, input, usd, headers: typeof tools.headers }); return 'https://v.fal.media/clip.mp4'; };
  const { file } = await makePageVideo({ picture: { filename: 'street.png' }, prompt: ' Rain falls. ' }, { folder, fetcher, falRun, headers: async () => ({}) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, FAL_MODELS['fal-wan3'].path);
  assert.equal(calls[0].usd, heldUsd('fal-wan3'));
  assert.equal(calls[0].headers, 'function');
  assert.deepEqual({ ...calls[0].input, start_image_url: calls[0].input.start_image_url.slice(0, 22) },
    { prompt: 'Rain falls.', start_image_url: 'data:image/png;base64,', resolution: '720p', duration: 5, audio: false, enable_prompt_expansion: false });
  assert.equal(String(await readBack(file)), 'mp4 bytes');
  assert.ok(file.startsWith(folder));
});

test('nothing is sent for an empty prompt, an unreadable or too-big picture; a clip that cannot be saved names fal\'s address', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'page-video-'));
  let sent = 0;
  const falRun = async () => { sent += 1; return 'https://v.fal.media/clip.mp4'; };
  const picture = { filename: 'street.png' };
  await assert.rejects(makePageVideo({ picture, prompt: '  ' }, { folder, falRun, fetcher: async () => ok(Buffer.from('p')) }), /Say what moves first/);
  await assert.rejects(makePageVideo({ picture, prompt: 'x' }, { folder, falRun, fetcher: async () => ({ ok: false }) }), /could not be read/);
  await assert.rejects(makePageVideo({ picture, prompt: 'x' }, { folder, falRun, fetcher: async () => ok(Buffer.alloc(10 * 2 ** 20 + 1)) }), /over 10 MB/);
  assert.equal(sent, 0);
  const failSave = async (url) => (String(url).startsWith('http://127.0.0.1') ? ok(Buffer.from('p')) : { ok: false });
  await assert.rejects(makePageVideo({ picture, prompt: 'x' }, { folder, falRun, fetcher: failSave }), /Open it from fal within a day: https:\/\/v\.fal\.media\/clip\.mp4/);
  const httpRun = async () => 'http://evil.example/clip.mp4';
  let fetchedEvil = false;
  const watch = async (url) => { if (String(url).includes('evil')) fetchedEvil = true; return ok(Buffer.from('p')); };
  await assert.rejects(makePageVideo({ picture, prompt: 'x' }, { folder, falRun: httpRun, fetcher: watch }), /could not be saved here/);
  assert.equal(fetchedEvil, false);
});

test('#281 part 2b: MiniMax H3 from your picture is listed, greyed until its licence is agreed, then can be picked', () => {
  const h3 = pageVideoRows('wan').find((r) => r.id === 'h3-picture');
  assert.equal(h3.goal, 'Like my picture, with sound');
  assert.equal(h3.model, 'MiniMax H3 from your picture, on this PC');
  assert.equal(h3.cost, 'Free');
  assert.equal(h3.ready, false);
  assert.equal(h3.fix, 'h3');
  assert.match(h3.reason, /licence/);
  const on = pageVideoRows('h3-picture', { h3Agreed: true }).find((r) => r.id === 'h3-picture');
  assert.equal(on.ready, true); assert.equal(on.on, true);
  assert.match(on.note, /does not start exactly on it/);
  assert.equal(pageVideoPick('h3-picture', { h3Agreed: true }), 'h3-picture');
  assert.equal(pageVideoPick('h3-picture', { h3Agreed: false }), 'wan');
});
