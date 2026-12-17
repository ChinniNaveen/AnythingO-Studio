// "Make it overnight": takes a whole film from where it is to every clip made, with nobody there. It never waits for a
// person. A step that fails gets one more try, then the run moves on and says so in the morning report. Everything it
// needs to carry on is worked out from the saved film, so a shutdown only costs the step that was running.
import { filmPlan, namedInShot, JOB_MINUTES } from './film-run.mjs';
import { motionFixLine, sameFailure } from './retry-fix.mjs';

export const STEP_TRIES = 2;
export const MAX_REMAKES = 2; // A clip that fails its check is made again at most this often. After that it's a capability gap.
const stepName = { frames: 'frames', first: 'first frame', later: 'later frames', check: 'picture check', voice: 'voice', shot: 'video', talk: 'talking video' };
const usesComfy = (phase) => phase !== 'voice' && phase !== 'check';

/** How long a step may take before it counts as stuck: six times its usual time, and never less than 45 minutes. */
export const stepLimitMinutes = (phase) => Math.max(45, (JOB_MINUTES[phase] || 10) * 6);

const STUCK = Symbol('stuck');
const STOPPED = Symbol('stopped');
/** Minutes the character and place pictures may take: 10 a picture, never less than 45 (B16: it hung all night). */
export const picturesLimitMinutes = (count) => Math.max(45, (Number(count) || 0) * 10);

/**
 * It works in phases: every shot's first frame, a picture check of them all, every shot's later frames, the check again,
 * the voices, then the videos. One kind of job at a time keeps one model loaded in ComfyUI instead of swapping models
 * for every shot. A frame that fails the check is made again (FRAME_REMAKES times), then the shot goes on the re-make
 * list and gets no video until someone presses Re-make.
 * tools: read() -> board, ready() -> '' or a problem, pictures() (characters and places), runStep(scene, phase, id, { remake }),
 * canCheck() -> bool (a vision model is there), remake(id, { what, why }) (puts a shot on the re-make list), only: Set of ids,
 * setLeft(id, name), review(file) -> { motion }, say(text), stopped() -> bool, save(report), now() -> time
 * Optional: fix(id, { video, videoWhy }) saves the line a clip re-make is told (#200; empty video clears it), clock() -> milliseconds, restartComfy() -> { how, problem }, cancel() (stops a stuck step),
 * timer(fn, ms) -> clear, so a stuck step can be given up on. whilePaused() -> a promise that settles when Pause is let
 * go (or Stop is pressed); it is asked before each step, so a pause starts after the step being made. finish: { music() -> { file }, film(music) -> { file, seconds,
 * clips, missing }, vertical(music) -> { file } } makes the finished film after the clips.
 */
export async function runOvernight(tools, earlier = {}) {
  const report = {
    startedAt: earlier.startedAt || tools.now(), restarts: earlier.startedAt ? (earlier.restarts || 0) + 1 : 0,
    made: earlier.made || [], failed: [], flagged: earlier.flagged || [], chosen: earlier.chosen || [],
    steps: earlier.steps || [], remade: earlier.remade || [], gaps: earlier.gaps || [], comfyRestarts: earlier.comfyRestarts || 0,
    checks: earlier.checks || [], listed: earlier.listed || [], fixes: earlier.fixes || [], notes: earlier.notes || [], checkSkipped: earlier.checkSkipped || '', pausedSeconds: earlier.pausedSeconds || 0,
    blocked: '', finishedAt: '',
  };
  const clock = tools.clock || (() => Date.now());
  const tries = new Map();
  const skip = new Set();
  const reviewed = new Set([...report.flagged.map((f) => f.shot), ...report.gaps.map((g) => g.shot)]);
  const save = async () => tools.save({ ...report });
  // B17: Stop ends the night even while a step's own job never comes back. Stop is looked at every 2 seconds, and a step
  // still running after its limit counts as stuck. Either way every timer is cleared when the step settles.
  const guarded = (promise, minutes) => {
    if (!tools.timer) return promise;
    const settled = Promise.resolve(promise);
    settled.catch(() => {}); // if Stop or Stuck wins the race, a late rejection from the cancelled step must not become an unhandled rejection
    const clears = [];
    let done = false;
    const stop = new Promise((resolve) => { const look = () => { if (done) return; if (tools.stopped()) resolve(STOPPED); else clears.push(tools.timer(look, 2000)); }; look(); });
    const late = minutes ? new Promise((resolve) => { clears.push(tools.timer(() => resolve(STUCK), minutes * 60000)); }) : null;
    return Promise.race([settled, stop, late].filter(Boolean)).finally(() => { done = true; clears.forEach((clear) => clear()); });
  };
  // Paused: nothing new starts until Carry on. The time paused is kept, so the run log counts only working time.
  const pause = async () => {
    if (!tools.whilePaused) return;
    const began = clock();
    await tools.whilePaused();
    const waited = Math.round((clock() - began) / 1000);
    if (waited > 0) { report.pausedSeconds += waited; await save(); }
  };
  // One timed run of a step. Returns '' or why it failed; a stuck step is cancelled and ComfyUI is brought back.
  const timed = async (step, label, at) => {
    const began = clock();
    let why = '';
    let stuck = false;
    let result = null;
    try {
      const again = await tools.ready();
      if (again) throw new Error(again);
      result = await guarded(tools.runStep(step.shot.scene, step.phase, step.shot.id, step.phase === 'check' ? { remake: true } : undefined), stepLimitMinutes(step.phase));
      if (result === STOPPED) { await tools.cancel?.(); return { stopped: true }; }
      if (result === STUCK) { stuck = true; why = `It was still running after ${stepLimitMinutes(step.phase)} minutes, so it was stopped.`; await tools.cancel?.(); }
      else if (result?.stopped) return { stopped: true };
      else if (result?.failed) why = 'It did not finish.';
    } catch (error) { why = String(error?.message || error); }
    report.steps.push({ shot: step.shot.number, step: label, try: at, seconds: Math.max(0, Math.round((clock() - began) / 1000)), ok: !why });
    // A failed picture or video step often means ComfyUI crashed, hung or filled the graphics card. Bring it back first.
    if (why && !tools.stopped() && tools.restartComfy && usesComfy(step.phase)) {
      tools.say(stuck ? 'A step got stuck. Restarting ComfyUI…' : 'A step failed. Checking ComfyUI…');
      const back = await tools.restartComfy().catch((e) => ({ how: 'none', problem: String(e?.message || e) }));
      if (back?.how && back.how !== 'none') report.comfyRestarts += 1;
    }
    return { why, result };
  };

  const problem = await tools.ready();
  if (problem) { report.blocked = problem; report.finishedAt = tools.now(); await save(); return report; }

  let canCheck = !report.checkSkipped && !!(await Promise.resolve(tools.canCheck?.()).catch(() => false));
  if (!canCheck && tools.canCheck && !report.checkSkipped) report.checkSkipped = 'There is no vision model in Ollama on this PC, so the pictures were not checked.';
  // B14: the night is saved as started at once, so the report never says nothing while a first step runs.
  await save();
  let board = await tools.read();
  const missing = board.cast.filter((c) => !c.image).length + board.scenes.filter((s) => !s.pictures?.length).length;
  if (missing && !tools.stopped()) {
    tools.say(`Making the pictures of the characters and places (${missing})…`);
    const began = clock();
    const limit = picturesLimitMinutes(missing);
    let why = '';
    try {
      const done = await guarded(Promise.resolve(tools.pictures()), limit);
      if (done === STUCK) { why = `They were still not made after ${limit} minutes, so the night went on without them. Shots are drawn from words where a place picture is missing.`; await tools.cancel?.(); }
      else if (done === STOPPED) await tools.cancel?.();
      else if (done?.stopped && !tools.stopped()) why = 'They were stopped before they were made.';
    } catch (error) { why = String(error?.message || error); }
    if (why) report.failed.push({ shot: 'pictures', step: 'characters and places', why });
    report.steps.push({ shot: 'pictures', step: 'characters and places', try: 1, seconds: Math.max(0, Math.round((clock() - began) / 1000)), ok: !why });
    await save();
  }

  while (!tools.stopped()) {
    await pause();
    if (tools.stopped()) break;
    board = await tools.read();
    const plan = filmPlan(board, { skip, only: tools.only, phased: true, checks: canCheck });
    // A two-person talking shot needs a left and a right. It makes its best choice, and the report says what it chose.
    let decided = false;
    for (const wait of plan.waiting) {
      if (wait.held) continue; // on the re-make list: it waits for a person, and the report says so
      if (wait.continuity) continue; // waits for the clip of the shot it continues; a later plan makes its frames (#111)
      const shot = board.shots.find((s) => s.number === wait.number);
      const named = shot ? namedInShot(shot, board.cast) : [];
      if (named.length === 2) {
        await tools.setLeft(shot.id, named[0].name);
        report.chosen.push({ shot: shot.number, choice: `${named[0].name} on the left` });
        decided = true;
      } else if (shot && !skip.has(shot.id)) {
        skip.add(shot.id);
        report.failed.push({ shot: shot.number, step: 'talking video', why: wait.why });
        decided = true;
      }
    }
    if (decided) { await save(); continue; }
    const step = plan.steps[0];
    if (!step) break;
    const key = `${step.shot.id}|${step.phase}`;
    const at = (tries.get(key) || 0) + 1;
    tries.set(key, at);
    const label = stepName[step.phase] || step.phase;
    tools.say(`Shot ${step.shot.number}: making the ${label}${at > 1 ? ', second try' : ''}`);
    const run = await timed(step, label, at);
    if (run.stopped || tools.stopped()) break;
    if (run.why) {
      if (step.phase === 'check') { canCheck = false; report.checkSkipped = `The picture check stopped working: ${run.why}`; await save(); continue; }
      if (at >= STEP_TRIES) { skip.add(step.shot.id); report.failed.push({ shot: step.shot.number, step: label, why: run.why }); }
      await save();
      continue;
    }
    tries.delete(key); // a frame made again after a failed check is a new job, not a second try
    if (step.phase === 'check') {
      const result = run.result || {};
      if (result.skipped) { canCheck = false; report.checkSkipped = result.skipped; }
      for (const one of result.checks || []) {
        for (const r of (one.results || []).filter((x) => !x.earlier)) report.checks.push({ shot: one.number || step.shot.number, frame: r.frame, ok: r.ok, why: r.why });
        const number = one.number || step.shot.number;
        const bad = (one.results || []).find((x) => !x.ok && !x.earlier);
        // #200: did the line the redraw was told help? Then the new line, if the frame is drawn again.
        if (one.tried) { const open = [...report.fixes].reverse().find((f) => f.shot === number && f.what === 'frames' && f.helped === null); if (open) open.helped = !bad; }
        if (one.fix && bad) report.fixes.push({ shot: number, what: 'frames', why: `Frame ${bad.frame}: ${bad.why}`, fix: one.fix, helped: null });
        if (one.listed) { const why = bad ? `Frame ${bad.frame}: ${bad.why}` : 'A frame failed its check.'; report.listed.push({ shot: number, why: one.same ? `Failed the same way twice: ${why}` : why }); }
      }
      await save();
      continue;
    }
    report.made.push({ shot: step.shot.number, step: label });
    for (const note of run.result?.notes || []) report.notes.push(note); // #255: made with Wan although it asked for H3
    if (run.result?.driftWarnings?.length) {
      report.driftWarnings = [...(report.driftWarnings || []), ...run.result.driftWarnings];
    }
    // Checks: a clip that hardly moves or jumps is made again, at most MAX_REMAKES times. Every try stays on disk.
    // If it still fails, it's a capability gap: this model can't do this shot, and the morning report says so.
    if ((step.phase === 'shot' || step.phase === 'talk') && !reviewed.has(step.shot.number)) {
      reviewed.add(step.shot.number);
      let clip = (await tools.read()).shots.find((s) => s.id === step.shot.id)?.picked;
      let check = clip ? await tools.review(clip).catch(() => null) : null;
      const first = check?.motion?.flag ? check.motion.note : '';
      let remakes = 0;
      let unfinished = false;
      let same = false;
      while (check?.motion?.flag && remakes < MAX_REMAKES && !tools.stopped()) {
        remakes += 1;
        // #200: the re-make is told what went wrong (EXPECTED / SAW), instead of only getting a new seed.
        const failed = check.motion;
        const fix = motionFixLine(failed.flag || failed.note);
        if (fix && tools.fix) await Promise.resolve(tools.fix(step.shot.id, { video: fix, videoWhy: failed.note })).catch(() => {});
        tools.say(`Shot ${step.shot.number}: ${failed.note} Making it again (${remakes} of ${MAX_REMAKES})`);
        const again = await timed(step, `${label} re-make`, remakes + 1);
        const later = (await tools.read()).shots.find((s) => s.id === step.shot.id)?.picked;
        if (again.stopped || again.why || !later || later === clip) { unfinished = true; break; }
        clip = later;
        check = await tools.review(clip).catch(() => null);
        if (fix) report.fixes.push({ shot: step.shot.number, what: 'video', why: failed.note, fix, helped: !check?.motion?.flag });
        // The same failure after a re-make: more tries won't help, so it's a gap now (#200).
        if (check?.motion?.flag && sameFailure(check.motion.flag, failed.flag)) { same = true; break; }
      }
      if (remakes && tools.fix) await Promise.resolve(tools.fix(step.shot.id, { video: '', videoWhy: '' })).catch(() => {});
      if (remakes) {
        report.remade.push({ shot: step.shot.number, times: remakes });
        const ok = !unfinished && !check?.motion?.flag;
        report.flagged.push({ shot: step.shot.number, why: first, remakes, after: unfinished ? 'The re-make did not finish.' : ok ? `The ${remakes === 1 ? 'second' : 'third'} try looks fine.` : check.motion.note });
        if (!ok && !unfinished && (remakes >= MAX_REMAKES || same)) {
          const why = same ? `Failed the same way twice: ${check.motion.note}` : check.motion.note;
          report.gaps.push({ shot: step.shot.number, why, tries: remakes + 1 });
          await tools.remake?.(step.shot.id, { what: 'video', why: same ? `The video failed its check the same way twice: ${check.motion.note}` : `The video still fails its check after ${remakes + 1} tries: ${check.motion.note}` })?.catch?.(() => {});
        }
      }
    }
    await save();
  }
  // The finish, for films that ask for it (the Showcase recipe): music, the finished film and a vertical cut for Shorts.
  if (tools.finish && !tools.stopped()) {
    report.finished = report.finished || {};
    const part = async (step, fn) => {
      await pause();
      if (tools.stopped()) return null;
      tools.say(`Finishing: ${step}…`);
      const began = clock();
      let out = null; let why = '';
      try { out = await fn(); } catch (error) { why = String(error?.message || error); }
      report.steps.push({ shot: 'finish', step, try: 1, seconds: Math.max(0, Math.round((clock() - began) / 1000)), ok: !why });
      if (why) report.failed.push({ shot: 'finish', step, why });
      await save();
      return out;
    };
    if (!report.finished.music) { const music = await part('music', tools.finish.music); if (music?.file) report.finished.music = music.file; }
    const film = await part('the film', () => tools.finish.film(report.finished.music || ''));
    if (film?.file) report.finished.film = { file: film.file, seconds: film.seconds, clips: film.clips, missing: film.missing || [] };
    if (tools.finish.vertical) { const tall = await part('vertical cut', () => tools.finish.vertical(report.finished.music || '')); if (tall?.file) report.finished.vertical = tall.file; }
  }
  report.stopped = tools.stopped();
  report.finishedAt = tools.now();
  await save();
  return report;
}

const minutesWords = (seconds) => { const m = Math.round(seconds / 60); return m >= 90 ? `${Math.round(m / 6) / 10} hours` : `${m} ${m === 1 ? 'minute' : 'minutes'}`; };

/** The morning report in plain words. */
export function reportLines(saved) {
  if (!saved) return [];
  // A night stopped in its first minute, or saved by an older Studio, can leave a report with only startedAt.
  const list = (key) => (Array.isArray(saved[key]) ? saved[key] : []);
  const report = { ...saved, made: list('made'), failed: list('failed'), flagged: list('flagged'), gaps: list('gaps'), chosen: list('chosen'), checks: list('checks'), listed: list('listed'), fixes: list('fixes'), notes: list('notes'), driftWarnings: list('driftWarnings') };
  if (report.blocked) return [`It could not start: ${report.blocked}`];
  const lines = [`Made ${report.made.length} ${report.made.length === 1 ? 'step' : 'steps'}.`];
  if (report.restarts) lines.push(`It carried on after ${report.restarts} ${report.restarts === 1 ? 'restart' : 'restarts'}.`);
  for (const f of report.failed) lines.push(f.shot === 'finish' ? `Finishing: ${f.step} failed. ${f.why}` : `Shot ${f.shot}: the ${f.step} failed. ${f.why}`);
  const gapShots = new Set((report.gaps || []).map((g) => g.shot));
  for (const f of report.flagged) if (!gapShots.has(f.shot)) lines.push(`Shot ${f.shot}: ${f.why} ${f.remakes > 1 ? `Made again ${f.remakes} times.` : ''} ${f.after}`.replace(/  +/g, ' '));
  for (const g of report.gaps || []) lines.push(`Shot ${g.shot}: capability gap. After ${g.tries} tries it still fails its check (${g.why.replace(/\.$/, '')}). This shot needs something the model can't do yet: a different model, a reference, or a simpler shot.`);
  const checks = report.checks || [];
  if (checks.length) {
    const bad = checks.filter((c) => !c.ok).length;
    lines.push(`Picture check: ${checks.length} ${checks.length === 1 ? 'frame' : 'frames'} checked, ${bad} ${bad === 1 ? 'was' : 'were'} wrong.${bad ? ' A wrong frame is made again, up to 2 times.' : ''}`);
  }
  for (const l of report.listed || []) lines.push(`Shot ${l.shot}: on the re-make list. ${l.why} It got no video.`);
  for (const d of report.driftWarnings || []) lines.push(`Shot ${d.shot}: ${d.message || 'Frame 0 drifted from the starting picture.'}`);
  for (const n of report.notes || []) lines.push(`Shot ${n.shot}: ${n.why}`);
  // #200: what each re-make was told, and whether it helped.
  for (const f of report.fixes) lines.push(`Shot ${f.shot}: tried "${f.fix}" after: ${String(f.why).replace(/\.?$/, '.')}${f.helped === true ? ' It helped.' : f.helped === false ? ' It did not help.' : ''}`);
  if (report.checkSkipped) lines.push(report.checkSkipped);
  if (report.comfyRestarts) lines.push(`ComfyUI was brought back ${report.comfyRestarts} ${report.comfyRestarts === 1 ? 'time' : 'times'}.`);
  for (const c of report.chosen) lines.push(`Shot ${c.shot}: it chose ${c.choice}. Please check this.`);
  if (report.pausedSeconds >= 60) lines.push(`It was paused for ${minutesWords(report.pausedSeconds)}.`);
  if (report.stopped) lines.push('It was stopped before the end.');
  const done = report.finished?.film;
  if (done) lines.push(`The film is finished: ${Math.round(done.seconds)} seconds from ${done.clips} clips${report.finished.music ? ', with music' : ''}${report.finished.vertical ? ', plus a vertical cut for Shorts' : ''}.${done.missing.length ? ` Left out: shots ${done.missing.join(', ')}.` : ''}`);
  if (report.honest) lines.push(`Run log: ${report.honest}.`);
  return lines;
}
