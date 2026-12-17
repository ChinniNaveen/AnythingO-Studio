// #256: no silent failures. make_pictures (and every tool that needs ComfyUI) checks ComfyUI before saying "started",
// and studio_status says what is running, which step, which shot and since when. ("Open a film first" with a film
// open is in film-selection.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { comfyGate, ensureComfy } from '../src/comfy-start.mjs';
import { runNow, stepOf } from '../src/run-status.mjs';
import { createFilmSession } from '../src/film-session.mjs';

const comfyNode = { data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } };
const wait = async () => {};
const pc = ({ tool, reachable, startFails, problemAfterStart, upAfterStart = false } = {}) => {
  let started = 0;
  return {
    get started() { return started; },
    studioStatus: async () => ({ tools: tool ? [{ id: 'c', name: 'ComfyUI', command: 'python.exe', running: tool.running || (started > 0 && upAfterStart), problem: started && problemAfterStart ? problemAfterStart : '' }] : [] }),
    studioStart: async () => { if (startFails) throw new Error(startFails); started += 1; },
    ...(reachable === undefined ? {} : { comfyReachable: async () => reachable }),
  };
};

test('the check passes at once when ComfyUI answers, set up in Studio or started by hand', async () => {
  const set = pc({ tool: { running: true } });
  assert.deepEqual(await comfyGate(set, { wait }), { ok: true, comfyui: 'running' });
  assert.equal(set.started, 0);
  assert.deepEqual(await comfyGate(pc({ reachable: true }), { wait }), { ok: true, comfyui: 'running' });
});

test('ComfyUI set up but not running: Studio starts it and says so; a start that fails is refused with the reason', async () => {
  const off = pc({ tool: { running: false } });
  assert.deepEqual(await comfyGate(off, { wait }), { ok: true, comfyui: 'starting' });
  assert.equal(off.started, 1, 'it was really started');
  assert.deepEqual(await comfyGate(pc({ tool: { running: false }, upAfterStart: true }), { wait }), { ok: true, comfyui: 'running' });
  const gone = await comfyGate(pc({ tool: { running: false }, problemAfterStart: 'AnythingO Studio could not find the program "python.exe".' }), { wait });
  assert.deepEqual(gone, { ok: false, problem: 'AnythingO Studio could not find the program "python.exe".' });
  const refused = await comfyGate(pc({ tool: { running: false }, startFails: 'Set the program that starts ComfyUI first.' }), { wait });
  assert.equal(refused.ok, false);
  assert.match(refused.problem, /^ComfyUI is not running, and Studio could not start it: Set the program/);
});

test('ComfyUI neither set up nor running: refused with what to do, never "started"', async () => {
  const none = await comfyGate(pc({ reachable: false }), { wait });
  assert.equal(none.ok, false);
  assert.match(none.problem, /not running, and it is not set up in Studio \(Plugins, ComfyUI\)/);
  // The run's own wait is unchanged: other screens and flows may use a ComfyUI on another address.
  assert.equal(await ensureComfy(pc({ reachable: false }), [comfyNode], { wait }), '');
  // Saved with an address but no program: running is fine, off is refused (Studio can't start it).
  const byHand = (running) => ({ studioStatus: async () => ({ tools: [{ id: 'h', name: 'ComfyUI', url: 'http://127.0.0.1:8190/', command: '', running }] }), comfyReachable: async () => false });
  assert.deepEqual(await comfyGate(byHand(true), { wait }), { ok: true, comfyui: 'running' });
  assert.match((await comfyGate(byHand(false), { wait })).problem, /started by hand/);
  // Outside Studio's app (no way to check), nothing is refused.
  assert.deepEqual(await comfyGate(pc({}), { wait }), { ok: true, comfyui: 'unknown' });
  assert.deepEqual(await comfyGate(null), { ok: true, comfyui: 'unknown' });
});

test('status names the run: the step and shot of a film run, since when, and the step\'s own start', () => {
  const states = new Map([['film', 'Shot 1.2: making the video (3 of 8)']]);
  const t0 = Date.parse('2026-11-18T10:00:00Z');
  const run = runNow({ get: (k) => states.get(k), since: (k) => (k === 'film' ? { started: t0, changed: t0 + 600000 } : {}), now: t0 + 900000 });
  assert.deepEqual(run, { what: 'film run', doing: 'Shot 1.2: making the video (3 of 8)', shot: '1.2', step: 'making the video', of: '3 of 8', since: '2026-11-18T10:00:00.000Z', step_since: '2026-11-18T10:10:00.000Z', minutes: 15 });
  assert.equal(runNow({ get: () => undefined }), null, 'nothing running');
  assert.deepEqual(stepOf('Getting ready…'), null);
});

test('status shows pictures being made, one shot being made, a night run and finishing, which it used to miss', () => {
  const at = (map) => (k) => map[k];
  const pictures = runNow({ get: at({ pictures: 'Making the pictures…', picturesLive: { making: 'cast:Sky', percent: 41.6 } }), since: () => ({ started: 1 }), now: 60001 });
  assert.deepEqual([pictures.what, pictures.step, pictures.percent, pictures.minutes], ['character and place pictures', 'making the character picture of Sky', 42, 1]);
  assert.equal(runNow({ get: at({ pictures: 'x', picturesLive: { making: 'place:Her room' } }) }).step, 'making the place picture of Her room');
  const shot = runNow({ get: at({ shots: { '2.1': 'Making the video' }, shotPercent: { '2.1': 70 } }) });
  assert.deepEqual([shot.what, shot.shot, shot.step, shot.percent], ['one shot', '2.1', 'Making the video', 70]);
  const night = runNow({ get: at({ nightRunning: true, film: 'Shot 3.1: making the first frame' }) });
  assert.deepEqual([night.what, night.shot, night.step], ['overnight run', '3.1', 'making the first frame']);
  const nightPic = runNow({ get: at({ nightRunning: true, film: 'Making pictures', picturesLive: { making: 'cast:Sky', percent: 55.4, overall: 28 } }) });
  assert.deepEqual([nightPic.what, nightPic.percent, nightPic.overall], ['overnight run', 55, 28]);
  const nightShotPct = runNow({ get: at({ nightRunning: true, film: 'Shot 2.1: making the video', shotPercent: { 'scene-2-1': 72 } }) });
  assert.equal(nightShotPct.percent, 72);
  assert.equal(runNow({ get: at({ nightRunning: true, film: 'Paused. Nothing is being made now.', shotPercent: { 'scene-2-1': 72 } }) }).percent, undefined);
  assert.equal(runNow({ get: at({ nightRunning: true, film: 'Paused. Nothing is being made now.' }) }).doing, 'Paused. Nothing is being made now.');
  const finishing = runNow({ get: at({}), finishing: { text: 'Finishing the film', at: 0 } });
  assert.equal(finishing.what, 'finishing the film');
});

test('the run states remember when they began and last changed, and forget it when they end', () => {
  const session = createFilmSession(null);
  const before = Date.now();
  session.set('film', 'Getting ready…');
  const one = session.since('film');
  assert.ok(one.started >= before && one.changed === one.started);
  session.set('film', 'Getting ready…');
  assert.deepEqual(session.since('film'), one, 'the same text again changes nothing');
  session.set('shots', {});
  assert.deepEqual(session.since('shots'), { started: 0, changed: 0 }, 'an empty list of shots is not a run');
  session.set('shots', { '1.1': 'Waiting its turn…' });
  assert.ok(session.since('shots').started > 0);
  session.set('film', '');
  assert.deepEqual(session.since('film'), { started: 0, changed: 0 });
});
