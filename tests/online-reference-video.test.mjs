import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ONLINE_REFERENCE_MODELS, onlineModelOptions, onlinePrice, onlineRequest, pickedOnlineModel, onlineSeconds } from '../src/online-reference-video.mjs';
import { MANNEQUIN_OVERRIDE_CLAUSE, MUTED_BLOCKOUT_CLAUSE, buildCameraBrief } from '../src/camera-brief.mjs';
import { makeOnlineReferenceTake } from '../electron/online-reference-run.mjs';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';

test('two models from day one: Seedance and Kling, both on fal', () => {
  const ids = onlineModelOptions().map((option) => option.id);
  assert.deepEqual(ids, ['seedance-2.5-reference', 'kling-3-motion-control']);
  for (const option of onlineModelOptions()) {
    assert.ok(option.takes.length > 20, `${option.id} says in plain words what it takes`);
    assert.match(option.priceText, /\$/);
  }
});

test('a third model added to the list shows in the dropdown and is priced, with no screen code change', () => {
  const extra = { id: 'test-model', name: 'Test model', provider: 'fal', path: 'test/ref', takes: 'A test model that takes one reference video.',
    maxPictures: 2, resolutions: null, seconds: { min: 2, max: 8 }, price: { kind: 'second', usd: 0.1 }, priceText: '$0.10 a second', source: '',
    request: ({ prompt, video }) => ({ prompt, video_url: video }) };
  ONLINE_REFERENCE_MODELS.push(extra);
  try {
    assert.ok(onlineModelOptions().some((option) => option.id === 'test-model'));
    assert.equal(onlinePrice('test-model', { seconds: 5 }), 0.5);
    assert.deepEqual(onlineRequest('test-model', { prompt: 'Go', video: 'data:video/mp4;base64,AA', seconds: 5 }).input, { prompt: 'Go', video_url: 'data:video/mp4;base64,AA' });
  } finally { ONLINE_REFERENCE_MODELS.pop(); }
});

test('prices follow the provider pages (fal, 16 Nov 2026)', () => {
  assert.equal(onlinePrice('kling-3-motion-control', { seconds: 5 }), 0.84);
  // Seedance bills the preview seconds too: 854 x 480 x (5 + 5) x 24 / 1024 tokens at $0.0214 per 1,000, x 0.6 with a video.
  assert.equal(onlinePrice('seedance-2.5-reference', { seconds: 5, resolution: '480p', referenceSeconds: 5 }), 1.24);
  assert.equal(onlinePrice('seedance-2.5-reference', { seconds: 5, resolution: '720p', referenceSeconds: 5 }), 2.78);
  assert.ok(onlinePrice('seedance-2.5-reference', { seconds: 5, resolution: '720p' }) > onlinePrice('seedance-2.5-reference', { seconds: 5, resolution: '480p' }), 'switching resolution changes the price');
});

test('the shot keeps its own model, else the scene default, else the first model', () => {
  const plan = { onlineModel: 'kling-3-motion-control', shots: [{ onlineModel: 'seedance-2.5-reference' }, {}, { onlineModel: 'gone' }] };
  assert.equal(pickedOnlineModel(plan, 0), 'seedance-2.5-reference');
  assert.equal(pickedOnlineModel(plan, 1), 'kling-3-motion-control');
  assert.equal(pickedOnlineModel(plan, 2), 'kling-3-motion-control', 'an unknown pick falls back');
  assert.equal(pickedOnlineModel({ shots: [{}] }, 0), 'seedance-2.5-reference');
});

test('the picks survive saving and reopening the scene plan', () => {
  const plan = normalizeScenePlan({ title: 'Test', onlineModel: 'kling-3-motion-control', characters: [{ name: 'A' }],
    shots: [{ title: 'One', duration: 4, onlineModel: 'seedance-2.5-reference' }, { title: 'Two', duration: 4, onlineModel: 'nonsense' }] });
  const reopened = normalizeScenePlan(JSON.parse(JSON.stringify(plan)));
  assert.equal(reopened.onlineModel, 'kling-3-motion-control');
  assert.equal(reopened.shots[0].onlineModel, 'seedance-2.5-reference');
  assert.equal(reopened.shots[1].onlineModel, undefined, 'unknown models are dropped');
});

test('requests carry the 3D preview as the reference video, the pictures and the prompt', () => {
  const video = 'data:video/mp4;base64,AAAA';
  const seed = onlineRequest('seedance-2.5-reference', { prompt: 'They run across the bridge.', pictures: ['data:image/png;base64,A', 'data:image/png;base64,B'], video, seconds: 5, resolution: '480p' });
  assert.equal(seed.path, 'bytedance/seedance-2.5/reference-to-video');
  assert.deepEqual(seed.input.video_urls, [video]);
  assert.equal(seed.input.image_urls.length, 2);
  assert.equal(seed.input.resolution, '480p');
  assert.equal(seed.input.duration, '5');
  assert.match(seed.input.prompt, /@Video1[\s\S]*@Image1, @Image2[\s\S]*bridge/);
  const kling = onlineRequest('kling-3-motion-control', { prompt: 'She runs.', pictures: ['data:image/png;base64,A', 'data:image/png;base64,B'], video, seconds: 5 });
  assert.equal(kling.path, 'fal-ai/kling-video/v3/pro/motion-control');
  assert.equal(kling.input.video_url, video);
  assert.equal(kling.input.image_url, 'data:image/png;base64,A', 'one character only');
  assert.equal(kling.input.character_orientation, 'video');
  assert.throws(() => onlineRequest('kling-3-motion-control', { prompt: 'x', video, seconds: 5 }), /needs 1 character picture/);
  assert.throws(() => onlineRequest('seedance-2.5-reference', { prompt: 'x', seconds: 5 }), /motion preview/);
  assert.equal(onlineSeconds(ONLINE_REFERENCE_MODELS[0], 2), 4, 'kept inside what the model allows');
});

async function files() {
  const dir = await mkdtemp(join(tmpdir(), 'online-ref-'));
  const video = join(dir, 'shot-01-motion.mp4');
  const picture = join(dir, 'sheet.png');
  await writeFile(video, Buffer.from('fake video'));
  await writeFile(picture, Buffer.from('fake png'));
  return { dir, video, picture };
}

function mockFal(calls) {
  return async (url, options = {}) => {
    calls.push({ url, options });
    const json = (body, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body, body: new Response('clip bytes').body });
    if (options.method === 'POST') return json({ request_id: 'r1', status_url: `${url}/requests/r1/status`, response_url: `${url}/requests/r1` });
    if (url.endsWith('/status')) return json({ status: 'COMPLETED' });
    if (url.endsWith('/requests/r1')) return json({ video: { url: 'https://fal.media/out.mp4' } });
    return json({});
  };
}

test('both models: one request each, saved as two takes labelled by model (mocked fal, no real call)', async () => {
  const { dir, video, picture } = await files();
  const calls = [];
  const charged = [];
  const headers = async (url, usd) => { charged.push(usd); return { Authorization: 'Key test' }; };
  const takes = [];
  for (const model of ['seedance-2.5-reference', 'kling-3-motion-control']) {
    takes.push(await makeOnlineReferenceTake({ model, video, referenceSeconds: 5, pictures: [picture], prompt: 'A chase.', seconds: 5, resolution: '480p', folder: join(dir, 'online'), shotIndex: 0 },
      { headers, fetcher: mockFal(calls), pollMs: 1 }));
  }
  assert.deepEqual(takes.map((take) => take.video.split(/[\\/]/).pop()), ['shot-01-seedance-2.5-reference-v001.mp4', 'shot-01-kling-3-motion-control-v001.mp4']);
  assert.deepEqual(charged, [1.24, 0.84], 'each request reserves its own price against the spending limit');
  const posts = calls.filter((call) => call.options.method === 'POST');
  assert.equal(posts.length, 2);
  assert.match(JSON.parse(posts[0].options.body).video_urls[0], /^data:video\/mp4;base64,/);
  assert.equal(await readFile(takes[1].video, 'utf8'), 'clip bytes');
  assert.equal(JSON.parse(await readFile(takes[0].record, 'utf8')).model, 'seedance-2.5-reference');
});

test('with no fal key nothing is sent', async () => {
  const { dir, video, picture } = await files();
  const calls = [];
  await assert.rejects(makeOnlineReferenceTake({ model: 'kling-3-motion-control', video, pictures: [picture], prompt: 'x', seconds: 5, folder: dir },
    { headers: async () => { throw new Error('Add a key for fal in Plugins.'); }, fetcher: mockFal(calls) }), /Add a key for fal/);
  assert.equal(calls.length, 0);
});

test('when the Plugins spending limit is reached nothing is sent', async () => {
  const { dir, video, picture } = await files();
  const calls = [];
  await assert.rejects(makeOnlineReferenceTake({ model: 'seedance-2.5-reference', video, pictures: [picture], prompt: 'x', seconds: 5, folder: dir },
    { headers: async () => { throw new Error('Estimated budget cap reached. Increase the cap or lower the estimate in Plugins.'); }, fetcher: mockFal(calls) }), /budget cap/);
  assert.equal(calls.length, 0);
});

test('optional cameraBrief + muted-blockout guidance wire cleanly without breaking omitted calls', () => {
  const video = 'data:video/mp4;base64,AAAA';
  const pic = 'data:image/png;base64,A';
  const scene = {
    characters: [{ name: 'Surya', puppet: { height: 1.76 } }],
    music: { file: 'theme.mp3', cues: [{ time: 1.0, label: 'Drop' }] },
    shots: [{
      title: 'Push in',
      duration: 4,
      cameraKeys: [
        { time: 0, position: [0, 1.6, 6], target: [0, 1.4, 0], fov: 40 },
        { time: 4, position: [0, 1.6, 3], target: [0, 1.4, 0], fov: 40 },
      ],
    }],
  };
  const brief = buildCameraBrief(scene, 0);

  // Omitted cameraBrief remains clean (no brief text or mute guidance injected)
  const plainSeed = onlineRequest('seedance-2.5-reference', { prompt: 'A chase.', pictures: [pic], video, seconds: 4 });
  assert.ok(!plainSeed.input.prompt.includes('Camera Brief'));
  assert.ok(!plainSeed.input.prompt.includes(MUTED_BLOCKOUT_CLAUSE));

  // With cameraBrief object (includes mannequin override + muted blockout from scene.music)
  const withBriefSeed = onlineRequest('seedance-2.5-reference', { prompt: 'A chase.', pictures: [pic], video, seconds: 4, cameraBrief: brief });
  assert.ok(withBriefSeed.input.prompt.includes('0.00-4.00s'));
  assert.ok(withBriefSeed.input.prompt.includes(MANNEQUIN_OVERRIDE_CLAUSE));
  assert.ok(withBriefSeed.input.prompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(withBriefSeed.input.generate_audio, false);

  // Kling with separate audio flag only (no cameraBrief) still emits muted-blockout guidance
  const mutedKling = onlineRequest('kling-3-motion-control', { prompt: 'He sprints.', pictures: [pic], video, seconds: 4, hasSeparateAudio: true });
  assert.ok(mutedKling.input.prompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(mutedKling.input.keep_original_sound, false);
});

function onlineBriefFixture({ withMusic = true, withActors = true } = {}) {
  const scene = {
    ...(withActors ? { characters: [{ name: 'Surya', puppet: { height: 1.76 } }] } : {}),
    ...(withMusic ? { music: { file: 'theme.mp3', cues: [{ time: 1.0, label: 'Drop' }] } } : {}),
    shots: [{
      id: 's1',
      title: 'Push in',
      duration: 5,
      cameraKeys: [
        { time: 0, position: [0, 1.6, 6], target: [0, 1.4, 0], fov: 40 },
        { time: 5, position: [0, 1.6, 3], target: [0, 1.4, 0], fov: 40 },
      ],
    }],
  };
  return { scene, brief: buildCameraBrief(scene, 0) };
}

async function runMockOnlineTake(job) {
  const { dir, video, picture } = await files();
  const calls = [];
  const take = await makeOnlineReferenceTake(
    {
      model: 'seedance-2.5-reference',
      video,
      referenceSeconds: 5,
      pictures: [picture],
      seconds: 5,
      resolution: '480p',
      folder: join(dir, 'online'),
      shotIndex: 0,
      ...job,
    },
    { headers: async () => ({ Authorization: 'Key test' }), fetcher: mockFal(calls), pollMs: 1 }
  );
  const post = calls.find((call) => call.options.method === 'POST');
  const body = JSON.parse(post.options.body);
  const record = JSON.parse(await readFile(take.record, 'utf8'));
  return { take, body, record };
}

test('makeOnlineReferenceTake forwards cameraBrief + audio flags and writes sidecar metadata', async () => {
  const { brief } = onlineBriefFixture({ withMusic: true, withActors: true });

  const seedTake = await runMockOnlineTake({
    model: 'seedance-2.5-reference',
    prompt: 'A chase.',
    cameraBrief: brief,
    muteBlockoutVideo: true,
    hasSeparateAudio: true,
  });
  assert.ok(seedTake.body.prompt.includes('0.00-5.00s'));
  assert.ok(seedTake.body.prompt.includes(MANNEQUIN_OVERRIDE_CLAUSE));
  assert.ok(seedTake.body.prompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(seedTake.body.generate_audio, false);
  assert.equal(seedTake.record.cameraBriefIncluded, true);
  assert.equal(seedTake.record.muteBlockoutVideo, true);

  const klingTake = await runMockOnlineTake({
    model: 'kling-3-motion-control',
    prompt: 'He sprints.',
    cameraBrief: brief,
    muteBlockoutVideo: true,
    hasSeparateAudio: true,
  });
  assert.ok(klingTake.body.prompt.includes('0.00-5.00s'));
  assert.ok(klingTake.body.prompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(klingTake.body.keep_original_sound, false);
  assert.equal(klingTake.record.cameraBriefIncluded, true);
  assert.equal(klingTake.record.muteBlockoutVideo, true);

  const briefOff = await runMockOnlineTake({
    model: 'seedance-2.5-reference',
    prompt: 'A chase.',
    cameraBrief: null,
    muteBlockoutVideo: false,
    hasSeparateAudio: true,
  });
  assert.ok(!briefOff.body.prompt.includes('Camera Brief'));
  assert.ok(!briefOff.body.prompt.includes('0.00-5.00s'));
  assert.ok(!briefOff.body.prompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(briefOff.record.cameraBriefIncluded, false);
  assert.equal(briefOff.record.muteBlockoutVideo, false);

  const quiet = onlineBriefFixture({ withMusic: false, withActors: false }).brief;
  const quietTake = await runMockOnlineTake({
    model: 'seedance-2.5-reference',
    prompt: 'Empty room.',
    cameraBrief: quiet,
    muteBlockoutVideo: false,
    hasSeparateAudio: false,
  });
  assert.ok(quietTake.body.prompt.includes('0.00-5.00s'));
  assert.ok(!quietTake.body.prompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(quietTake.record.cameraBriefIncluded, true);
  assert.equal(quietTake.record.muteBlockoutVideo, false);
});

test('makeOnlineReferenceTake suppresses duplicate pasted camera briefs while preserving muteBlockoutVideo / hasSeparateAudio', async () => {
  const { brief } = onlineBriefFixture({ withMusic: true, withActors: true });

  // 1. Pasted promptBlock already present -> do not duplicate brief, keep Seedance muted-blockout guidance
  const pastedBlock = await runMockOnlineTake({
    model: 'seedance-2.5-reference',
    prompt: `A chase.\n\n${brief.promptBlock}`,
    cameraBrief: brief,
  });
  assert.equal(pastedBlock.body.prompt.match(/0\.00-5\.00s/g)?.length, 1);
  assert.equal(pastedBlock.body.prompt.match(/Camera Brief:/gi)?.length, 1);
  assert.ok(pastedBlock.body.prompt.includes(`Keep @Video1 muted: ${MUTED_BLOCKOUT_CLAUSE}`));
  assert.equal(pastedBlock.record.cameraBriefIncluded, true);
  assert.equal(pastedBlock.record.muteBlockoutVideo, true);

  // 2. Pasted "CAMERA BRIEF" heading without mute clause still preserves muteBlockoutVideo from brief
  const pastedHeaderOnly = await runMockOnlineTake({
    model: 'kling-3-motion-control',
    prompt: 'He sprints.\nCAMERA BRIEF — manual timing',
    cameraBrief: brief,
  });
  assert.ok(!pastedHeaderOnly.body.prompt.includes('0.00-5.00s'));
  assert.ok(pastedHeaderOnly.body.prompt.includes(MUTED_BLOCKOUT_CLAUSE));
  assert.equal(pastedHeaderOnly.record.cameraBriefIncluded, true);
  assert.equal(pastedHeaderOnly.record.muteBlockoutVideo, true);

  // 3. Matching custom briefText substring (without "CAMERA BRIEF") suppressed while preserving hasSeparateAudio
  const customBrief = '0.00-5.00s: slow crane up over bridge';
  const pastedCustom = await runMockOnlineTake({
    model: 'seedance-2.5-reference',
    prompt: `Action.\n${customBrief}`,
    cameraBrief: customBrief,
    hasSeparateAudio: true,
  });
  assert.equal(pastedCustom.body.prompt.match(/slow crane up over bridge/g)?.length, 1);
  assert.ok(pastedCustom.body.prompt.includes(`Keep @Video1 muted: ${MUTED_BLOCKOUT_CLAUSE}`));
  assert.equal(pastedCustom.record.cameraBriefIncluded, true);
  assert.equal(pastedCustom.record.muteBlockoutVideo, true);
});

test('OnlineReferenceVideo.jsx wires default-on camera brief checkbox, shotSummary hint, and desktop forwarding', async () => {
  const jsxPath = fileURLToPath(new URL('../src/OnlineReferenceVideo.jsx', import.meta.url));
  const source = await readFile(jsxPath, 'utf8');

  const guardIdx = source.indexOf('if (!desktop || !model) return null;');
  assert.ok(guardIdx > 0);
  assert.doesNotMatch(source.slice(guardIdx), /\buse(State|Effect|Memo|Ref|Callback|LayoutEffect)\s*\(/);
  assert.match(source, /useMemo\(\(\)\s*=>\s*buildCameraBrief\(plan,\s*shotIndex\),\s*\[plan,\s*shotIndex\]\)/);
  assert.match(source, /useState\(true\)/);
  assert.match(source, /desktop\.onlineReferenceVideo\([\s\S]*cameraBrief:\s*includeBrief\s*\?\s*cameraBrief\s*:\s*null[\s\S]*muteBlockoutVideo:\s*includeBrief\s*\?\s*Boolean\(cameraBrief\?\.muteBlockoutVideo\)\s*:\s*false[\s\S]*hasSeparateAudio/);

  const bundled = await build({
    entryPoints: [jsxPath],
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime'],
    logLevel: 'silent',
  });
  assert.equal(bundled.errors.length, 0);
  assert.equal(bundled.warnings.length, 0);

  const reactUrl = new URL('../node_modules/react/index.js', import.meta.url).href;
  const jsxRuntimeUrl = new URL('../node_modules/react/jsx-runtime.js', import.meta.url).href;
  const rewritten = bundled.outputFiles[0].text
    .replace(/from\s*["']react["']/g, `from "${reactUrl}"`)
    .replace(/from\s*["']react\/jsx-runtime["']/g, `from "${jsxRuntimeUrl}"`);
  const mod = await import(`data:text/javascript;base64,${Buffer.from(rewritten).toString('base64')}`);
  const OnlineReferenceVideo = mod.default;

  const { scene, brief } = onlineBriefFixture({ withMusic: true, withActors: true });
  const html = renderToStaticMarkup(React.createElement(OnlineReferenceVideo, {
    desktop: { onlineReferenceVideo: async () => ({}) },
    plan: scene,
    result: { directory: 'D:\\scenes\\out', motionFile: 'D:\\scenes\\out\\motion.mp4' },
    stale: false,
    shotIndex: 0,
    prompt: 'A chase.',
    busy: false,
    framed: true,
    onPlanChange: () => {},
  }));
  assert.match(html, /Include timed camera brief/);
  assert.match(html, /type="checkbox"[^>]*checked=""/);
  assert.ok(html.includes(brief.shotSummary));
  assert.match(html, /class="hint"[^>]*>[^<]*Push in/);
});
