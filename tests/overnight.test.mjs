import test from 'node:test';
import assert from 'node:assert/strict';
import { runOvernight, reportLines, MAX_REMAKES, stepLimitMinutes } from '../src/overnight.mjs';

/** A small pretend film whose steps change it the way the real ones do. */
function film({ failing = {}, flag = {}, problem = '', badFrames = new Set(), badShots = {} } = {}) {
  const board = {
    cast: [{ key: 'A', name: 'Ann', image: 'a.png' }, { key: 'T', name: 'Tom', image: 't.png' }],
    scenes: [{ scene: '1', pictures: ['p.png'] }],
    shots: [
      { id: '1.1', number: '1.1', scene: '1', characters: 'Ann', lines: [], audio: [], takes: [], lastFrame: 'Ann sits.' }, // asks for an end frame (#257)
      { id: '1.2', number: '1.2', scene: '1', characters: 'Ann, Tom', lines: [{ speaker: 'Ann', line: 'Hi', screen: 'on-screen' }], audio: [], takes: [] },
      { id: '1.3', number: '1.3', scene: '1', characters: 'Tom', lines: [], audio: [], takes: [], lastFrame: 'Tom sits.' }, // asks for an end frame (#257)
    ],
  };
  const log = []; const saved = []; let stop = false;
  let clip = 0;
  let frameNo = 0;
  // A pretend picture check: frames listed in bad fail. remake drops them, like the real one does.
  const check = (shot) => {
    const frames = [shot.start, shot.end].filter(Boolean);
    shot.checks ||= {};
    const results = [];
    for (const [i, file] of frames.entries()) {
      if (shot.checks[file]) continue;
      const ok = !badFrames.has(file) && !(badShots[shot.id] > 0);
      if (!ok && badShots[shot.id] > 0) badShots[shot.id] -= 1;
      shot.checks[file] = { ok, why: ok ? '' : '3 people in the picture, but the shot has 1.' };
      results.push({ frame: i + 1, file, ok, why: shot.checks[file].why });
    }
    const bad = results.find((r) => !r.ok);
    if (!bad) return { checks: [{ shot: shot.id, number: shot.number, results, dropped: 0 }] };
    if ((shot.checkFails || 0) < 2) { shot.checkFails = (shot.checkFails || 0) + 1; if (bad.frame === 1) { delete shot.start; delete shot.end; } else delete shot.end; return { checks: [{ shot: shot.id, number: shot.number, results, dropped: 1 }] }; }
    shot.remake = { what: 'frames', why: `Frame ${bad.frame}: ${bad.why}` };
    return { checks: [{ shot: shot.id, number: shot.number, results, dropped: 0, listed: true }] };
  };
  const tools = {
    read: async () => structuredClone(board),
    ready: async () => problem,
    pictures: async () => { log.push('pictures'); board.cast.forEach((c) => { c.image = 'x.png'; }); board.scenes.forEach((s) => { s.pictures = ['p.png']; }); },
    runStep: async (_scene, phase, id) => {
      log.push(`${id} ${phase}`);
      if (failing[`${id} ${phase}`] > 0) { failing[`${id} ${phase}`] -= 1; throw new Error(`broke ${id}`); }
      const shot = board.shots.find((s) => s.id === id);
      if (phase === 'frames') { shot.start = 'f.png'; if (!shot.lines.length) shot.end = 'l.png'; }
      if (phase === 'first') shot.start = `${id}-f${(frameNo += 1)}.png`;
      if (phase === 'later') shot.end = `${id}-l${(frameNo += 1)}.png`;
      if (phase === 'check') return check(shot, board);
      if (phase === 'voice') shot.audio = ['v.wav'];
      if (phase === 'shot' || phase === 'talk') { clip += 1; shot.picked = `${id}-${clip}.mp4`; }
      return { made: 1, failed: 0 };
    },
    setLeft: async (id, name) => { log.push(`left ${id} ${name}`); board.shots.find((s) => s.id === id).talkLeft = name; },
    // flag[file]: true (or 'still') = hardly moves, 'jump' = a sudden jump.
    review: async (file) => ({ motion: flag[file] === 'jump' ? { flag: 'jump', note: 'A sudden jump at 2.00 s.' } : flag[file] ? { flag: 'still', note: 'Almost no movement in this clip.' } : { flag: '', note: '' } }),
    fixes: [],
    fix: async (id, fix) => { tools.fixes.push({ id, ...fix }); log.push(`fix ${id} ${fix.video ? 'video' : 'clear'}`); },
    say: () => {},
    stopped: () => stop,
    save: async (report) => { saved.push(report); },
    now: () => 'time',
    stopNow: () => { stop = true; },
  };
  return { tools, board, log, saved };
}

test('a whole film goes from nothing to every clip with nobody there', async () => {
  const { tools, board, log } = film();
  const report = await runOvernight(tools);
  assert.ok(board.shots.every((s) => s.picked), JSON.stringify(board.shots));
  assert.equal(report.failed.length, 0);
  assert.ok(report.finishedAt);
  assert.ok(log.includes('1.2 talk'));
  assert.ok(log.indexOf('1.2 voice') < log.indexOf('1.2 talk'), 'the voice comes before the talking video');
  assert.ok(log.indexOf('1.1 first') < log.indexOf('1.1 later') && log.indexOf('1.1 later') < log.indexOf('1.1 shot'), 'frames come before videos');
  // In phases: every first frame before any later frame, so one picture model stays loaded.
  assert.ok(Math.max(log.indexOf('1.1 first'), log.indexOf('1.2 first'), log.indexOf('1.3 first')) < Math.min(log.indexOf('1.1 later'), log.indexOf('1.3 later')));
});

test('a two-person shot gets a side chosen, and the report says so', async () => {
  const { tools, log } = film();
  const report = await runOvernight(tools);
  assert.ok(log.includes('left 1.2 Ann'));
  assert.deepEqual(report.chosen, [{ shot: '1.2', choice: 'Ann on the left' }]);
  assert.match(reportLines(report).join(' '), /Please check this/);
});

test('a step that fails once is tried again', async () => {
  const { tools, board, log } = film({ failing: { '1.1 first': 1 } });
  const report = await runOvernight(tools);
  assert.equal(log.filter((l) => l === '1.1 first').length, 2);
  assert.equal(report.failed.length, 0);
  assert.ok(board.shots[0].picked);
});

test('a shot that keeps failing is reported, and the others still get made', async () => {
  const { tools, board } = film({ failing: { '1.1 first': 9 } });
  const report = await runOvernight(tools);
  assert.deepEqual(report.failed.map((f) => [f.shot, f.step]), [['1.1', 'first frame']]);
  assert.match(report.failed[0].why, /broke 1\.1/);
  assert.ok(board.shots[2].picked, 'shot 1.3 still got its video');
  assert.ok(board.shots[1].picked, 'shot 1.2 still got its video');
  assert.ok(!board.shots[0].picked);
});

test('a frozen clip gets one more go and is reported', async () => {
  const { tools, log } = film({ flag: { '1.1-1.mp4': true } });
  const report = await runOvernight(tools);
  assert.equal(log.filter((l) => l === '1.1 shot').length, 2);
  assert.equal(report.flagged[0].shot, '1.1');
  assert.match(report.flagged[0].after, /looks fine/);
});

test('a start problem is reported and nothing runs', async () => {
  const { tools, log } = film({ problem: 'ComfyUI could not start.' });
  const report = await runOvernight(tools);
  assert.deepEqual(log, []);
  assert.deepEqual(reportLines(report), ['It could not start: ComfyUI could not start.']);
});

test('carrying on after a restart skips what is done and keeps the earlier notes', async () => {
  const { tools, board, log } = film();
  board.shots[0].start = 'f.png'; board.shots[0].end = 'l.png';
  const report = await runOvernight(tools, { startedAt: 'earlier', made: [{ shot: '1.1', step: 'frames' }], restarts: 1 });
  assert.ok(!log.includes('1.1 first') && !log.includes('1.1 later'));
  assert.equal(report.restarts, 2);
  assert.equal(report.startedAt, 'earlier');
  assert.equal(report.made[0].shot, '1.1');
  assert.match(reportLines(report).join(' '), /after 2 restarts/);
});

test('stopping ends the run and says so', async () => {
  const { tools, log } = film();
  const real = tools.runStep;
  tools.runStep = async (...args) => { const out = await real(...args); tools.stopNow(); return out; };
  const report = await runOvernight(tools);
  assert.equal(log.length, 1);
  assert.equal(report.stopped, true);
});

test('missing pictures are made first', async () => {
  const { tools, board, log } = film();
  board.cast[0].image = null;
  await runOvernight(tools);
  assert.equal(log[0], 'pictures');
});

test('a clip that keeps failing its check is made again twice, then flagged as a capability gap', async () => {
  // #200: the failures differ each time (still, jump, still); the same failure twice stops sooner (test below).
  const { tools, log } = film({ flag: { '1.1-1.mp4': true, '1.1-2.mp4': 'jump', '1.1-3.mp4': true } });
  const report = await runOvernight(tools);
  assert.equal(log.filter((l) => l === '1.1 shot').length, 1 + MAX_REMAKES);
  assert.deepEqual(report.remade, [{ shot: '1.1', times: 2 }]);
  assert.equal(report.gaps.length, 1);
  assert.equal(report.gaps[0].tries, 3);
  assert.match(reportLines(report).join(' '), /capability gap/);
});

test('a second re-make that passes is not a gap', async () => {
  // #200: the first re-make fails differently (a jump, not stillness), so there is a second one.
  const { tools } = film({ flag: { '1.1-1.mp4': true, '1.1-2.mp4': 'jump' } });
  const report = await runOvernight(tools);
  assert.equal(report.gaps.length, 0);
  assert.match(report.flagged[0].after, /third try looks fine/);
});

test('a failed picture or video step brings ComfyUI back before the next try', async () => {
  const { tools, board } = film({ failing: { '1.1 first': 1, '1.2 voice': 1 } });
  let restarts = 0;
  tools.restartComfy = async () => { restarts += 1; return { how: 'restarted', problem: '' }; };
  const report = await runOvernight(tools);
  assert.equal(restarts, 1, 'the voice step does not use ComfyUI');
  assert.equal(report.comfyRestarts, 1);
  assert.ok(board.shots[0].picked);
  assert.match(reportLines(report).join(' '), /ComfyUI was brought back 1 time/);
});

test('a stuck step is stopped, ComfyUI is restarted, and the step is tried again', async () => {
  const { tools, board } = film();
  const real = tools.runStep;
  let hung = false; let cancelled = 0; let restarts = 0;
  tools.runStep = async (...args) => { if (!hung && args[2] === '1.1' && args[1] === 'shot') { hung = true; return new Promise(() => {}); } return real(...args); };
  tools.timer = (fn) => { const t = setTimeout(fn, 1); return () => clearTimeout(t); };
  tools.cancel = async () => { cancelled += 1; };
  tools.restartComfy = async () => { restarts += 1; return { how: 'restarted', problem: '' }; };
  const report = await runOvernight(tools);
  assert.equal(cancelled, 1);
  assert.equal(restarts, 1);
  assert.ok(board.shots[0].picked);
  assert.ok(report.steps.some((s) => s.shot === '1.1' && s.step === 'video' && !s.ok));
});

test('every step is timed for the run log', async () => {
  const { tools } = film();
  let ms = 0;
  tools.clock = () => { ms += 30000; return ms; };
  const report = await runOvernight(tools);
  assert.ok(report.steps.length >= 7);
  assert.ok(report.steps.every((s) => s.seconds === 30 && s.ok));
});

test('stepLimitMinutes gives slow steps more time', () => {
  assert.equal(stepLimitMinutes('voice'), 45);
  assert.equal(stepLimitMinutes('shot'), 60);
});

test('a showcase film is finished after its clips: music, the film and a vertical cut', async () => {
  const { tools, board } = film();
  const order = [];
  tools.finish = {
    music: async () => { order.push('music'); return { file: 'm.mp3' }; },
    film: async (music) => { order.push(`film ${music}`); assert.ok(board.shots.every((s) => s.picked)); return { file: 'f.mp4', seconds: 15, clips: 3, missing: [] }; },
    vertical: async (music) => { order.push(`vertical ${music}`); return { file: 'v.mp4' }; },
  };
  const report = await runOvernight(tools);
  assert.deepEqual(order, ['music', 'film m.mp3', 'vertical m.mp3']);
  assert.equal(report.finished.vertical, 'v.mp4');
  assert.match(reportLines(report).join(' '), /The film is finished: 15 seconds from 3 clips, with music, plus a vertical cut/);
});

test('a finish that fails is reported, and the film is still cut without music', async () => {
  const { tools } = film();
  tools.finish = { music: async () => { throw new Error('No music model.'); }, film: async (music) => ({ file: 'f.mp4', seconds: 15, clips: 3, missing: [], music }) };
  const report = await runOvernight(tools);
  assert.equal(report.finished.film.file, 'f.mp4');
  assert.match(reportLines(report).join(' '), /Finishing: music failed\. No music model\./);
});

test('with a vision model, every frame is checked before videos, and a wrong one is made again', async () => {
  const { tools, board, log } = film({ badShots: { '1.3': 1 } });
  tools.canCheck = async () => true;
  const report = await runOvernight(tools);
  assert.ok(log.indexOf('1.3 check') < log.indexOf('1.3 shot'), 'the check comes before the video');
  assert.equal(log.filter((l) => l === '1.3 first').length, 2, 'the wrong first frame was drawn again');
  assert.ok(board.shots[2].picked);
  assert.ok(report.checks.some((c) => !c.ok && c.shot === '1.3'));
  assert.match(reportLines(report).join(' '), /Picture check: \d+ frames checked, 1 was wrong/);
});

test('a frame that stays wrong goes on the re-make list and gets no video', async () => {
  const { tools, board, log } = film({ badShots: { '1.3': 9 } });
  tools.canCheck = async () => true;
  const report = await runOvernight(tools);
  assert.equal(log.filter((l) => l === '1.3 first').length, 3, 'made, then made again twice');
  assert.ok(!log.includes('1.3 shot'), 'no video from a bad frame');
  assert.ok(!board.shots[2].picked);
  assert.equal(report.listed[0].shot, '1.3');
  assert.match(reportLines(report).join(' '), /Shot 1\.3: on the re-make list\. Frame 1: 3 people/);
  assert.ok(board.shots[0].picked && board.shots[1].picked, 'the other shots still get their videos');
});

test('without a vision model the night still runs, and the report says the pictures were not checked', async () => {
  const { tools, board, log } = film();
  tools.canCheck = async () => false;
  const report = await runOvernight(tools);
  assert.ok(!log.some((l) => l.endsWith(' check')));
  assert.ok(board.shots.every((s) => s.picked));
  assert.match(reportLines(report).join(' '), /no vision model/);
});

test('Pause waits before the next step, and Stop while paused ends the night', async () => {
  const { tools, log } = film();
  let t = 0;
  tools.clock = () => t;
  let paused = false;
  let letGo = null;
  // Pause after the second step, and let go 10 minutes later.
  tools.whilePaused = () => (paused ? new Promise((done) => { letGo = done; }) : null);
  const run = tools.runStep;
  tools.runStep = async (...a) => { const out = await run(...a); if (log.length === 2) paused = true; return out; };
  const night = runOvernight(tools);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(log.length, 2, 'nothing new starts while paused');
  t += 600000; paused = false; letGo();
  const report = await night;
  assert.equal(report.pausedSeconds, 600);
  assert.ok(log.length > 2, 'it carries on after Carry on');
  assert.ok(reportLines(report).includes('It was paused for 10 minutes.'));

  const second = film();
  second.tools.whilePaused = () => new Promise((done) => setTimeout(() => { second.tools.stopNow(); done(); }, 5));
  const stopped = await runOvernight(second.tools);
  assert.deepEqual(second.log, [], 'Stop while paused makes nothing more');
  assert.equal(stopped.stopped, true);
});

test('a report with only a start time, from a night stopped at once, still reads', () => {
  assert.deepEqual(reportLines({ startedAt: '2026-11-07T03:40:00Z' }), ['Made 0 steps.']);
  assert.deepEqual(reportLines({ startedAt: 'x', made: null, failed: 'oops' }), ['Made 0 steps.']);
});

test('a shot that continues another waits for its clip, then gets its frames, and the run ends (#111)', async () => {
  const { tools, board, log } = film();
  board.shots[2].continuesFrom = '1.1';
  const read = tools.read;
  tools.read = async () => { if (log.length > 300) throw new Error('the run never ends'); return read(); };
  const report = await runOvernight(tools);
  assert.ok(board.shots.every((s) => s.picked), JSON.stringify(board.shots));
  assert.ok(log.indexOf('1.1 shot') < log.indexOf('1.3 first'), 'its first frame comes after the clip it continues');
  assert.ok(!log.includes('left 1.3 Tom'));
  assert.equal(report.failed.length, 0);
});

test('when the shot before keeps failing, the continuing shot waits and the run still ends (#111)', async () => {
  const { tools, board, log } = film({ failing: { '1.1 shot': 99 } });
  board.shots[2].continuesFrom = '1.1';
  const read = tools.read;
  tools.read = async () => { if (log.length > 300) throw new Error('the run never ends'); return read(); };
  const report = await runOvernight(tools);
  assert.ok(!log.includes('1.3 first'));
  assert.ok(report.failed.some((f) => f.shot === '1.1'));
});

// Sky night run, 13-14 Nov 2026 (B14, B16, B17).
test('B14: the night is saved as started before its first step', async () => {
  const { tools, saved } = film();
  const real = tools.read;
  let readsBeforeSave = 0;
  tools.read = async () => { if (!saved.length) readsBeforeSave += 1; return real(); };
  await runOvernight(tools);
  assert.equal(readsBeforeSave, 0);
});

test('B16: place pictures that never come back are given up on after their limit, and the night goes on', async () => {
  const { tools, board } = film();
  board.scenes[0].pictures = [];
  let cancelled = 0;
  tools.pictures = () => new Promise(() => {});
  tools.timer = (fn) => { const t = setTimeout(fn, 1); return () => clearTimeout(t); };
  tools.cancel = async () => { cancelled += 1; };
  const report = await runOvernight(tools);
  const failed = report.failed.find((f) => f.shot === 'pictures');
  assert.match(failed.why, /still not made after 45 minutes/);
  assert.ok(cancelled >= 1);
  assert.ok(board.shots[0].picked, 'the shots are still made');
});

test('B17: Stop ends the night while the pictures step hangs', async () => {
  const { tools, board } = film();
  board.scenes[0].pictures = [];
  let stop = false;
  tools.stopped = () => stop;
  tools.pictures = () => { setTimeout(() => { stop = true; }, 5); return new Promise(() => {}); };
  tools.timer = (fn, ms) => { const t = setTimeout(fn, ms > 10000 ? 10 ** 7 : 1); return () => clearTimeout(t); };
  const report = await runOvernight(tools);
  assert.equal(report.stopped, true);
  assert.ok(report.finishedAt);
  assert.ok(!board.shots[0].picked);
});

test('B17: Stop ends the night while a video step hangs', async () => {
  const { tools, board } = film();
  let stop = false;
  tools.stopped = () => stop;
  const real = tools.runStep;
  tools.runStep = async (...args) => { if (args[1] === 'shot') { setTimeout(() => { stop = true; }, 5); return new Promise(() => {}); } return real(...args); };
  tools.timer = (fn, ms) => { const t = setTimeout(fn, ms > 10000 ? 10 ** 7 : 1); return () => clearTimeout(t); };
  const report = await runOvernight(tools);
  assert.equal(report.stopped, true);
  assert.ok(!board.shots.some((s) => s.picked));
});

// #200: re-makes learn from the check, and stop when the same failure comes back.
test('#200: a clip re-make is told what went wrong before it runs', async () => {
  const { tools, log } = film({ flag: { '1.1-1.mp4': true } });
  const report = await runOvernight(tools);
  const at = log.indexOf('fix 1.1 video');
  assert.ok(at > 0 && at < log.lastIndexOf('1.1 shot'), 'the fix is saved before the re-make');
  assert.match(tools.fixes[0].video, /^Clear, visible movement/);
  assert.match(tools.fixes[0].videoWhy, /Almost no movement/);
  assert.equal(report.fixes[0].shot, '1.1');
  assert.equal(report.fixes[0].helped, true);
  assert.match(reportLines(report).join(' '), /Shot 1\.1: tried "Clear, visible movement[^"]*" after: Almost no movement in this clip\. It helped\./);
});

test('#200: the same clip failure twice stops after one re-make and is a gap', async () => {
  const { tools, log } = film({ flag: { '1.1-1.mp4': true, '1.1-2.mp4': true, '1.1-3.mp4': true } });
  const report = await runOvernight(tools);
  assert.equal(log.filter((l) => l === '1.1 shot').length, 2, 'made once, then made again once');
  assert.deepEqual(report.remade, [{ shot: '1.1', times: 1 }]);
  assert.equal(report.gaps.length, 1);
  assert.equal(report.gaps[0].tries, 2);
  assert.match(report.gaps[0].why, /^Failed the same way twice: Almost no movement/);
  assert.equal(report.fixes[0].helped, false);
  assert.match(reportLines(report).join(' '), /It did not help\./);
});

test('#200: a different failure on the re-make still gets the next re-make, with its own fix', async () => {
  const { tools, log } = film({ flag: { '1.1-1.mp4': true, '1.1-2.mp4': 'jump' } });
  const report = await runOvernight(tools);
  assert.equal(log.filter((l) => l === '1.1 shot').length, 3);
  assert.equal(report.gaps.length, 0);
  assert.match(tools.fixes.find((f) => f.video && /jump/i.test(f.videoWhy)).video, /^Smooth, continuous motion/);
});

test('#200: frames that failed the same way twice are reported as such', async () => {
  const { tools } = film({ badShots: { '1.3': 9 } });
  tools.canCheck = async () => true;
  const runStep = tools.runStep;
  // The real check (film-scene.mjs) marks this; the pretend one only lists the shot.
  tools.runStep = async (...args) => { const out = await runStep(...args); if (args[1] === 'check' && out.checks?.[0]?.listed) out.checks[0].same = true; if (args[1] === 'check' && out.checks?.[0]?.dropped) out.checks[0].fix = 'Exactly 1 person in the frame, each one clearly visible.'; return out; };
  const report = await runOvernight(tools);
  assert.match(report.listed[0].why, /^Failed the same way twice: Frame 1: 3 people/);
  assert.ok(report.fixes.some((f) => f.shot === '1.3' && f.what === 'frames' && /Exactly 1 person/.test(f.fix)));
});

// #255: a shot made with Wan although it asked for MiniMax H3 is in the morning report.
test('the morning report lists shots made with another model than they asked for', () => {
  const why = 'This shot asked for MiniMax H3, but MiniMax H3 is switched off under Made with: making it with Wan between frames instead.';
  assert.ok(reportLines({ made: [{ shot: '1.1', step: 'video' }], notes: [{ shot: '1.1', why }] }).includes(`Shot 1.1: ${why}`));
  assert.ok(!reportLines({ made: [] }).some((l) => /asked for/.test(l)), 'an older report with no notes reads as before');
});
test('a night run keeps the note a video step gives back, and the report says it', async () => {
  const { tools } = film();
  const plain = tools.runStep;
  const why = 'This shot asked for MiniMax H3, but MiniMax H3 is switched off under Made with: making it with Wan between frames instead.';
  tools.runStep = async (scene, phase, id, opts) => { const out = await plain(scene, phase, id, opts); return phase === 'shot' && id === '1.3' ? { ...out, notes: [{ shot: '1.3', why }] } : out; };
  const report = await runOvernight(tools);
  assert.deepEqual(report.notes, [{ shot: '1.3', why }]);
  assert.ok(reportLines(report).includes(`Shot 1.3: ${why}`));
});
