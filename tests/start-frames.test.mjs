// #257: use only the start frames we give. Studio drew end frames nobody asked for (tiny people in them), and its own
// picture check then held the shots. End frames are now drawn only when asked and never for H3; "only the frames I
// give" draws nothing; Wan makes a clip from the start frame alone; Studio's own end frame never holds a shot.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { writeFile, readFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { endWanted, framesNeeded, frameRule, FRAME_RULES } from '../src/shot-model.mjs';
import { filmPlan } from '../src/film-run.mjs';
import { workLeft } from '../src/model-profiles.mjs';
import { runScene, clipGraph } from '../electron/film-scene.mjs';
import { readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { madeWithChange } from '../electron/made-with.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const sky = { name: 'Sky', image: 'sky.png' };
const plain = { id: '1.1', number: '1.1', scene: '1', characters: 'Sky', camera: 'Wide', location: 'Street', action: 'Sky walks.', lines: [], audio: [] };

test('an end frame only when asked: the film says both, the shot says its last frame, or one was given', () => {
  const board = { cast: [sky], makers: {} };
  assert.equal(endWanted(plain, board), false, 'nothing asked: the start frame only');
  assert.equal(framesNeeded(plain, board), 1);
  assert.equal(endWanted({ ...plain, lastFrame: 'Sky at the door.' }, board), true, 'the shot says what its last frame shows');
  assert.equal(endWanted(plain, { ...board, makers: { frames: 'both' } }), true);
  assert.equal(endWanted({ ...plain, end: 'e.png' }, { ...board, makers: { frames: 'given' } }), true, 'a given end frame is always used');
  assert.equal(endWanted({ ...plain, lastFrame: 'Sky at the door.' }, { ...board, makers: { frames: 'given' } }), false, 'only the frames I give: nothing drawn');
  assert.equal(endWanted({ ...plain, lastFrame: 'x', frameWarning: 'Frame 2 failed.' }, board), false, 'after the check took Studio\'s end frame off');
  // Never for H3: a close-up from the sheets, and a talking shot.
  assert.equal(endWanted({ ...plain, camera: 'Close-up', lastFrame: 'x' }, { cast: [sky], makers: { h3: 'on', frames: 'both' } }), false);
  assert.equal(endWanted({ ...plain, lines: [{ speaker: 'Sky', line: 'Hi', screen: 'on-screen' }] }, { ...board, makers: { frames: 'both' } }), false);
  assert.deepEqual([frameRule({}), frameRule({ makers: { frames: 'given' } }), frameRule({ makers: { frames: 'odd' } })], ['', 'given', '']);
  assert.deepEqual(Object.keys(FRAME_RULES), ['', 'both', 'given']);
});

test('the plan: a start frame alone goes to its video; with only given frames nothing is drawn and a shot with none waits', () => {
  const board = { cast: [sky], makers: {}, shots: [{ ...plain, start: 's.png' }, { ...plain, id: '1.2', number: '1.2' }] };
  const phased = filmPlan(board, { phased: true });
  assert.deepEqual([phased.stage, phased.part, phased.steps.map((s) => `${s.shot.id} ${s.phase}`)], ['frames', 'first', ['1.2 first']], 'no later frame for 1.1');
  const ready = filmPlan({ ...board, shots: [board.shots[0]] }, { phased: true });
  assert.deepEqual(ready.steps.map((s) => `${s.shot.id} ${s.phase}`), ['1.1 shot'], 'straight to the video');
  const given = { ...board, makers: { frames: 'given' } };
  for (const options of [{ phased: true }, {}]) {
    const plan = filmPlan(given, options);
    assert.deepEqual(plan.steps.map((s) => `${s.shot.id} ${s.phase}`), ['1.1 shot'], 'nothing is drawn');
    assert.match(plan.waiting.find((w) => w.number === '1.2').why, /has no start frame, and this film uses only the frames you give/);
  }
  // The time estimate counts no end frames that won't be drawn.
  assert.deepEqual([workLeft(board).firstFrames, workLeft(board).laterFrames], [1, 0]);
  assert.deepEqual([workLeft(given).firstFrames, workLeft(given).laterFrames], [0, 0]);
  assert.equal(workLeft({ ...board, makers: { frames: 'both' } }).laterFrames, 2);
});

test('Wan makes a clip from the start frame alone, and between frames when there is an end frame', async () => {
  const template = JSON.parse(await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8'));
  const one = clipGraph({ first: 'a.png', prompt: 'x', seconds: 5, seed: 1, prefix: 'p', template });
  assert.equal(one['12'].class_type, 'WanImageToVideo');
  assert.equal(one['12'].inputs.end_image, undefined);
  assert.equal(one.last, undefined);
  const two = clipGraph({ first: 'a.png', last: 'b.png', prompt: 'x', seconds: 5, seed: 1, prefix: 'p', template });
  assert.equal(two['12'].class_type, 'WanFirstLastFrameToVideo');
  assert.deepEqual(two['12'].inputs.end_image, ['last', 0]);
});

// A real scene run with a fake ComfyUI.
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
const template = await readFile(new URL('../src/video-graph.json', import.meta.url), 'utf8');
const tools = (comfy, extra = {}) => ({ fetcher: comfy.fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, upload: async (file) => ({ filename: file.split(/[\\/]/).pop(), subfolder: '', type: 'input' }),
  save: async (url, file) => { await writeFile(file, url); return file; }, join: async (parts, _l, final) => { await copyFile(parts[0], final); },
  template: JSON.parse(template), lookDone: async () => {}, remake: async () => {}, ...extra });
const good = { people_count: 1, most_arms_on_one_person: 2, most_hands_on_one_person: 2, same_person_twice: false, eyes_wrong: false, melted_face_or_hands: false, writing: false, person_1_matches: true, person_1_differs: '' };
const tiny = { ...good, people_count: 3 }; // the G1/G2 end frames: tiny extra people
async function film({ lastFrame = '', makers = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'start-frames-'));
  const sheet = join(root, 'sky.png'); await writeFile(sheet, 'x');
  const given = join(root, 'g1.png'); await writeFile(given, 'x');
  await writeFile(join(root, 'flows-storyboard.json'), JSON.stringify({ scenes: [{ scene: '1', title: 'One' }], cast: [{ name: 'Sky', image: sheet }],
    shots: [{ ...plain, title: 'Walk', videoPrompt: 'Look. 0-5s: Sky walks.', lastFrame }, { ...plain, id: '1.2', number: '1.2', title: 'Turn', action: 'Sky turns.', videoPrompt: 'Look. 0-5s: Sky turns.' }] }));
  if (Object.keys(makers).length) await updateFilmDetails(root, { makers });
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'start', file: given } }); // the start frame we give
  return { root, given };
}

test('a run with a given start frame draws no end frame and makes the video from the start frame alone', async () => {
  const { root, given } = await film();
  const comfy = fakeComfy();
  await runScene(root, '1', 'frames', tools(comfy, { only: '1.1' }));
  assert.equal(comfy.jobs.length, 0, 'nothing drawn for 1.1: it has its start frame and asked for no end frame');
  await runScene(root, '1', 'shot', tools(comfy, { only: '1.1' }));
  assert.equal(comfy.jobs.length, 1, 'one clip');
  assert.ok(Object.values(comfy.jobs[0]).some((n) => n.class_type === 'WanImageToVideo'));
  const shot = (await readFilmBoard(root)).shots.find((s) => s.id === '1.1');
  assert.equal(shot.start, given);
  assert.ok(shot.picked);
});

test('"only the frames I give": a frames run draws nothing and says why', async () => {
  const { root } = await film({ makers: { frames: 'given' } });
  const comfy = fakeComfy(); const said = [];
  await runScene(root, '1', 'frames', tools(comfy, { emit: (e) => said.push(e.text) }));
  assert.equal(comfy.jobs.length, 0, 'not even 1.2\'s start frame');
  assert.ok(said.some((t) => /uses only the frames you give, so Studio draws no start frame/.test(t)), said.join(' | '));
});

test('an end frame Studio drew itself that fails the check is taken off with a warning, never held', async () => {
  // Asked for (the shot says its last frame), so it is drawn: the G1/G2 case with tiny people in it.
  const { root, given } = await film({ lastFrame: 'Sky at the corner.' });
  await runScene(root, '1', 'frames', tools(fakeComfy(), { only: '1.1' }));
  let shot = (await readFilmBoard(root)).shots.find((s) => s.id === '1.1');
  assert.ok(shot.end && shot.drawn.includes(shot.end) && !shot.drawn.includes(given), 'Studio drew the end frame, not the start');
  // Out of tries (or a check without redraws): taken off, a warning, and no re-make list.
  const look = async (file) => (file === given ? good : tiny);
  const result = await runScene(root, '1', 'check', tools(fakeComfy(), { only: '1.1', look, remake: false }));
  shot = (await readFilmBoard(root)).shots.find((s) => s.id === '1.1');
  assert.equal(shot.remake, null, 'not held');
  assert.ok(!shot.end, 'the bad end frame was taken off');
  assert.equal(shot.start, given, 'the given start frame stays');
  assert.match(shot.frameWarning, /^Frame 2, which Studio drew itself, failed its check \(.+\)\. It was taken off, and the video is made from the frame before it\.$/);
  assert.equal(result.checks[0].warned, shot.frameWarning);
  // The plan goes on to the video, from the start frame alone.
  const board = await readFilmBoard(root);
  assert.deepEqual(filmPlan({ ...board, shots: [shot] }, { phased: true, checks: true }).steps.map((s) => s.phase), ['shot']);
  // A new frame given by a person clears the warning.
  const mine = join(root, 'mine.png'); await writeFile(mine, 'x');
  await updateFilmDetails(root, { shotFrame: { id: '1.1', kind: 'end', file: mine } });
  assert.equal((await readFilmBoard(root)).shots.find((s) => s.id === '1.1').frameWarning, '');
});

test('an unasked end frame of Studio\'s that fails is taken off at once, with no redraw; a given frame that fails still holds', async () => {
  const { root, given } = await film({ makers: { frames: 'both' } }); // drawn because the film said both, then the film is switched back
  await runScene(root, '1', 'frames', tools(fakeComfy(), { only: '1.1' }));
  await updateFilmDetails(root, { makers: { frames: '' } });
  const look = async (file) => (file === given ? good : tiny);
  await runScene(root, '1', 'check', tools(fakeComfy(), { only: '1.1', look, remake: true }));
  const shot = (await readFilmBoard(root)).shots.find((s) => s.id === '1.1');
  assert.match(shot.frameWarning, /which Studio drew itself without being asked/);
  assert.equal(shot.remake, null);
  assert.equal(shot.fix.frames || '', '', 'no redraw was set up');
  // A frame the person gave is theirs: the check holds the shot as before.
  const two = await film();
  const end = join(two.root, 'given-end.png'); await writeFile(end, 'x');
  await updateFilmDetails(two.root, { shotFrame: { id: '1.1', kind: 'end', file: end } });
  await runScene(two.root, '1', 'check', tools(fakeComfy(), { only: '1.1', look: async (file) => (file === two.given ? good : tiny), remake: false }));
  const held = (await readFilmBoard(two.root)).shots.find((s) => s.id === '1.1');
  assert.equal(held.remake?.what, 'frames');
  assert.equal(held.frameWarning, '');
});

test('agents choose the frame rule with set_made_with, and the time estimate says it is rough', () => {
  assert.deepEqual(madeWithChange({ makers: {} }, { frames: 'given' }).change, { makers: { frames: 'given' } });
  assert.deepEqual(madeWithChange({ makers: { frames: 'given' } }, { frames: 'auto' }).change, { makers: { frames: '' } });
  assert.throws(() => madeWithChange({}, { frames: 'all' }), /frames is one of: auto, both, given/);
  const tool = TOOLS.find((t) => t.name === 'set_made_with');
  assert.deepEqual(tool.inputSchema.properties.frames.enum, ['auto', 'both', 'given']);
});

test('the frame stage\'s time is labelled a rough guess, and names what it leaves out', async () => {
  const { FRAME_TIME_NOTE } = await import('../src/film-run.mjs');
  assert.match(FRAME_TIME_NOTE, /^A rough guess/);
  assert.match(FRAME_TIME_NOTE, /drawn again/);
});

test('after review: no endless redraws, continuing shots with given frames wait, Re-make clears the warning', async () => {
  // A 3D-layout shot whose end frame the check took off goes to its video instead of drawing it again forever.
  const exact = { ...plain, start: 's.png', route: 'exact', layout: ['l1.png', 'l2.png'] };
  assert.equal(framesNeeded(exact, { cast: [sky] }), 2);
  assert.equal(framesNeeded({ ...exact, frameWarning: 'Frame 2 failed.' }, { cast: [sky] }), 1);
  assert.deepEqual(filmPlan({ cast: [sky], shots: [{ ...exact, frameWarning: 'Frame 2 failed.' }] }, { phased: true }).steps.map((s) => s.phase), ['shot']);
  // With only the given frames, a continuing shot takes the clip before's end only when it is ready; otherwise it waits.
  const before = { ...plain, start: 's.png', end: 'e.png', picked: 'a.mp4', clipEnd: 'end.png' };
  const after = { ...plain, id: '1.2', number: '1.2', continuesFrom: '1.1' };
  const given = { cast: [sky], makers: { frames: 'given' } };
  const ready = filmPlan({ ...given, shots: [before, after] }, { phased: true });
  assert.deepEqual(ready.steps.map((s) => `${s.shot.id} ${s.phase}`), ['1.2 first'], 'ready: the end of the clip before');
  const off = filmPlan({ ...given, shots: [before, { ...after, continueOff: true }] }, { phased: true });
  assert.equal(off.steps.length, 0, 'switched off: Studio would have to draw it, so nothing');
  assert.match(off.waiting.find((w) => w.number === '1.2').why, /no start frame/);
  // Re-make clears the warning, so the end frame can be drawn again.
  const { remakeChanges } = await import('../src/remake-list.mjs');
  assert.ok(remakeChanges({ id: '1.1', what: 'frames', frame: 2, from: 'check' }, { ...plain, start: 's.png', frameWarning: 'x' }).some((c) => c.frameWarning?.why === ''));
});

test('with only the given frames, a given frame that fails is held for the person, never deleted to be redrawn', async () => {
  const { root, given } = await film({ makers: { frames: 'given' } });
  await runScene(root, '1', 'check', tools(fakeComfy(), { only: '1.1', look: async () => tiny, remake: true }));
  const shot = (await readFilmBoard(root)).shots.find((s) => s.id === '1.1');
  assert.equal(shot.start, given, 'the person\'s frame stays');
  assert.equal(shot.remake?.what, 'frames');
});
