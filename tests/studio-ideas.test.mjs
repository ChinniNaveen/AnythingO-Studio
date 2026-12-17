import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RECIPES, STOPS, addRules, stopBefore, stopsLeft } from '../src/recipes.mjs';
import { REACH } from '../src/automation-reach.mjs';
import { comparePlans, profileOf, shotRoutes } from '../src/model-profiles.mjs';
import { edlText, fcpxmlText, otioText, writeTimeline } from '../electron/film-timeline.mjs';
import { addGeneration, generationRecord, readGenerations } from '../electron/generation-log.mjs';
import { createFilmFromPlan, filmPlanGuide } from '../electron/agent-film.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';

const board = () => ({
  cast: [{ name: 'Ann', image: 'a.png' }, { name: 'Tom', image: 't.png' }, { name: 'Sam', image: 's.png' }],
  scenes: [{ scene: '1', pictures: ['p.png'] }],
  shots: [
    { id: '1.1', number: '1.1', scene: '1', characters: 'Ann', lines: [], audio: [], duration: 5 },
    { id: '1.2', number: '1.2', scene: '1', characters: 'Ann', lines: [{ speaker: 'Ann', line: 'Hi', screen: 'on-screen' }], audio: [] },
    { id: '1.3', number: '1.3', scene: '1', characters: 'Ann, Tom, Sam', lines: [{ speaker: 'Tom', line: 'Hi', screen: 'on-screen' }], audio: [] },
    { id: '1.4', number: '1.4', scene: '1', characters: 'Ann', picked: 'x.mp4', lines: [], audio: [] },
  ],
});

test('the plan finder prices the same work on every model, cheapest first, and unconfirmed last', () => {
  const plans = comparePlans(board(), { scene: '1' }).video;
  const free = plans.find((p) => p.id === 'local-wan');
  const wan3 = plans.find((p) => p.id === 'fal-wan3');
  assert.equal(free.likely, 0);
  assert.ok(Math.abs(wan3.likely - 1 * 5 * 0.1 * 4) < 1e-9);
  assert.equal(plans[0].id, 'local-wan');
  assert.equal(plans.at(-1).likely, null);
  assert.equal(wan3.connected, true, 'fal runs with the person\'s own key since 0.6.92');
  const pictures = comparePlans(board()).image;
  assert.ok(pictures.findIndex((p) => p.id === 'fal-nano-banana-21') < pictures.findIndex((p) => p.id === 'fal-nano-banana-pro'));
});

test('credits show the real price beside them', () => {
  assert.equal(profileOf('flows-online-video').price.realUsd, 0.5);
  assert.match(profileOf('flows-online-video').price.text, /\$0\.65.*\$0\.50/);
  assert.equal(profileOf('flows-online-image').price.realUsd, 0.044);
});

test('each shot goes down its own route', () => {
  const routes = shotRoutes(board());
  assert.deepEqual(routes.find((r) => r.route === 'video').shots, ['1.1']);
  assert.deepEqual(routes.find((r) => r.route === 'talk').shots, ['1.2']);
  assert.deepEqual(routes.find((r) => r.route === 'person').shots, ['1.3']);
  assert.equal(routes.some((r) => r.shots.includes('1.4')), false);
});

test('every recipe has rules and known stops, and the ad never invents logos', () => {
  assert.deepEqual(RECIPES.map((r) => r.id), ['short-drama', 'product-ad', 'showcase', 'shorts-loop']);
  for (const recipe of RECIPES) { assert.ok(recipe.rules.length); for (const stop of recipe.stops) assert.ok(STOPS[stop]); }
  const [system, user] = addRules([{ role: 'system', content: 'Write.' }, { role: 'user', content: 'Idea' }], 'product-ad');
  assert.match(system.content, /Do not invent logos/);
  assert.equal(user.content, 'Idea');
  assert.deepEqual(addRules([{ role: 'system', content: 'Write.' }], ''), [{ role: 'system', content: 'Write.' }]);
});

test('approval stops hold each job until a person has passed them', () => {
  const film = { recipe: 'short-drama', approvals: {} };
  assert.deepEqual(stopsLeft(film), ['shotList', 'stills']);
  assert.match(stopBefore(film, 'frames'), /Shot list/);
  assert.match(stopBefore(film, 'overnight'), /Shot list/);
  film.approvals.shotList = 'now';
  assert.equal(stopBefore(film, 'frames'), '');
  assert.match(stopBefore(film, 'videos'), /Stills/);
  assert.match(stopBefore(film, 'overnight'), /Stills/);
  film.approvals.stills = 'now';
  assert.equal(stopBefore(film, 'overnight'), '');
  assert.equal(stopBefore({}, 'overnight'), '');
});

const parts = [
  { file: 'D:\\Films\\A & B\\shot 1.mp4', seconds: 5, audio: false },
  { file: 'D:\\Films\\A & B\\shot-2.mp4', seconds: 3.04, audio: true },
];

test('FCPXML lists the clips in order with escaped names', () => {
  const text = fcpxmlText('Ann & "Tom"', parts);
  assert.match(text, /<fcpxml version="1\.10">/);
  assert.match(text, /name="Ann &amp; &quot;Tom&quot;"/);
  assert.match(text, /offset="0\/24s" start="0s" duration="120\/24s"/);
  assert.match(text, /offset="120\/24s" start="0s" duration="73\/24s"/);
  assert.match(text, /<sequence format="r1" duration="193\/24s"/);
  assert.match(text, /src="file:\/\/\/D:\/Films\/A%20&amp;%20B\/shot%201\.mp4"/);
  assert.equal((text.match(/<asset /g) || []).length, 2);
});

test('EDL events follow CMX3600 and add up', () => {
  const lines = edlText('Film', parts).split('\n');
  assert.equal(lines[0], 'TITLE: Film');
  assert.equal(lines[1], 'FCM: NON-DROP FRAME');
  assert.equal(lines[3], '001  AX       AA/V  C        00:00:00:00 00:00:05:00 01:00:00:00 01:00:05:00');
  assert.equal(lines[4], '* FROM CLIP NAME: shot 1.mp4');
  assert.equal(lines[6], '002  AX       AA/V  C        00:00:00:00 00:00:03:01 01:00:05:00 01:00:08:01');
});

test('OTIO has a video track, and an audio track with a gap for a silent clip', () => {
  const timeline = JSON.parse(otioText('Film', parts));
  assert.equal(timeline.OTIO_SCHEMA, 'Timeline.1');
  const [video, audio] = timeline.tracks.children;
  assert.equal(video.kind, 'Video');
  assert.equal(video.children[1].source_range.duration.value, 73);
  assert.equal(audio.kind, 'Audio');
  assert.equal(audio.children[0].OTIO_SCHEMA, 'Gap.1');
  assert.equal(audio.children[1].OTIO_SCHEMA, 'Clip.2');
});

test('timeline files get a new number each time, and need clips', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-'));
  const exists = async (file) => { try { statSync(file); return true; } catch { return false; } };
  const first = await writeTimeline(root, 'My: film', parts, exists);
  assert.match(first.fcpxml, /My film-timeline-v001\.fcpxml$/);
  assert.match(readFileSync(first.edl, 'utf8'), /FROM CLIP NAME/);
  const second = await writeTimeline(root, 'My: film', parts, exists);
  assert.match(second.otio, /v002\.otio$/);
  await assert.rejects(writeTimeline(root, 'x', [], exists), /no finished clips/);
});

test('each generation records its model and who paid', async () => {
  const local = generationRecord({ file: 'D:\\f\\shot-1.1-first.png', phase: 'frames', shot: '1.1', scene: '1', at: 't' });
  assert.equal(local.profile, 'local-qwen');
  assert.equal(local.paid_by, 'This PC, free');
  assert.equal(local.usd, 0);
  assert.equal(generationRecord({ file: 'shot-1.1-last.png', phase: 'frames' }).profile, 'local-qwen-edit');
  assert.equal(generationRecord({ file: 'shot-1.2-talk.mp4', phase: 'talk' }).profile, 'local-infinitetalk');
  const paid = generationRecord({ file: 'clip.mp4', phase: 'shot', online: { video: true, image: false }, account: 'me@example.com', at: 't' });
  assert.equal(paid.paid_by, 'AnythingO Studio account (me@example.com)');
  assert.equal(paid.usd, 0.65);
  assert.equal(paid.real_usd, 0.5);
  assert.equal(generationRecord({ file: 'still-first.png', phase: 'frames', online: { video: true, image: false } }).paid_by, 'This PC, free');

  const root = mkdtempSync(join(tmpdir(), 'log-'));
  assert.deepEqual(await readGenerations(root), { rows: [], totals: [] });
  await addGeneration(root, local); await addGeneration(root, paid); await addGeneration(root, paid);
  const log = await readGenerations(root);
  assert.equal(log.rows[0].file, 'clip.mp4');
  assert.equal(log.totals.find((t) => /account/.test(t.paid_by)).count, 2);
  assert.ok(Math.abs(log.totals.find((t) => /account/.test(t.paid_by)).usd - 1.3) < 1e-9);
  await addGeneration(join(root, 'no', 'such', 'folder'), local); // Must not throw.
});

const plan = { description: 'A test.', look: 'Soft light.', characters: [{ name: 'Ann', appearance: 'A woman', subject: 'A woman' }], places: [{ name: 'Kitchen', description: 'A small kitchen' }], objects: [],
  scenes: [{ title: 'Morning', description: 'Ann wakes.', shots: [{ title: 'Wakes', characters: 'Ann', location: 'Kitchen', duration: 5, action: 'Ann opens her eyes.', stillPrompt: 'Ann in bed', videoPrompt: '0-5s: Ann opens her eyes.' }, { title: 'Stands', characters: 'Ann', duration: 3, action: 'Ann stands.', stillPrompt: 'Ann stands', videoPrompt: '0-3s: Ann stands.' }] }] };

test('the plugin can create a real film from its own plan, recipe included', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'films-'));
  const made = await createFilmFromPlan(parent, { name: 'Morning', plan, script: 'SCENE 1: Morning', recipe: 'short-drama' });
  assert.deepEqual([made.scenes, made.shots], [1, 2]);
  const film = await readFilmBoard(made.root);
  assert.equal(film.name, 'Morning');
  assert.deepEqual(film.shots.map((s) => s.number), ['1.1', '1.2']);
  assert.equal(film.cast[0].name, 'Ann');
  assert.equal(film.recipe, 'short-drama');
  assert.match(stopBefore(film, 'frames'), /Shot list/);
  await updateFilmDetails(made.root, { approval: { stop: 'shotList', on: true } });
  const after = await readFilmBoard(made.root);
  assert.ok(after.approvals.shotList);
  assert.equal(stopBefore(after, 'frames'), '');
  await updateFilmDetails(made.root, { approval: { stop: 'shotList', on: false } });
  assert.equal((await readFilmBoard(made.root)).approvals.shotList, undefined);
  await assert.rejects(updateFilmDetails(made.root, { approval: { stop: 'nonsense', on: true } }));
});

test('a bad plan is refused before anything is written', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'films-'));
  await assert.rejects(createFilmFromPlan(parent, { plan }), /needs a name/);
  await assert.rejects(createFilmFromPlan(parent, { name: 'X', plan: { scenes: [] } }), /at least one scene/);
  await assert.rejects(createFilmFromPlan(parent, { name: 'X', plan, recipe: 'nope' }), /no recipe/);
  await assert.rejects(createFilmFromPlan(parent, { name: 'X', plan: { ...plan, scenes: [{ title: 'A', shots: [] }] } }), /Scene 1 needs at least one shot/);
});

test('the guide gives an agent the same rules as Studio\'s writer, plus the recipe', () => {
  const guide = filmPlanGuide({ recipe: 'product-ad' });
  assert.match(guide.shots, /One action per shot/);
  assert.match(guide.shots, /Do not invent logos/);
  assert.equal(guide.recipes.length, 4);
});

test('the list of limits has something in every group, including what is not ready', () => {
  for (const group of REACH) assert.ok(group.items.length, group.level);
  assert.ok(REACH.some((g) => /Not ready/.test(g.level)));
});

test('a first frame made for a showcase film is logged as Qwen-Image 2512, cleared for commercial use', () => {
  const row = generationRecord({ file: 'D:/f/1.1-first-v001.png', phase: 'frames', commercial: true, at: 't' });
  assert.equal(row.profile, 'local-qwen-2512');
  assert.match(row.model, /2512/);
  assert.equal(generationRecord({ file: 'D:/f/1.1-first-v001.png', phase: 'frames', at: 't' }).profile, 'local-qwen');
});
