// Every option Studio's film page offers, against every kind of shot (Naveen, 17 Nov 2026: "we need to test every edge
// case, every option we are providing"). Each combination of Made with > Pictures, Videos, Shape, Picture size, MiniMax H3,
// Auto's spending, the voice gate and the approval stops is run through everything that plans, prices or routes a film, and
// the rules that must always hold are checked: nothing throws, no NaN, a paid model is never picked without the person's
// yes, a free film costs nothing, H3 never appears while it is off, and every shot gets a method with a label and a reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAKERS } from '../src/film-makers.mjs';
import { filmPlan } from '../src/film-run.mjs';
import { autoPlan, comparePlans, costSentence, estimateCost, onlineFlags, shotRoutes } from '../src/model-profiles.mjs';
import { SHOT_METHODS, pickShotModel, shotMethod, splitPlan, sheetSize, talkH3For } from '../src/shot-model.mjs';
import { shapeNote } from '../src/film-shape.mjs';
import { RECIPES, STOPS, stopBefore } from '../src/recipes.mjs';
import { pictureSize } from '../electron/film-scene.mjs';
import { wontFitBlock } from '../src/model-profiles.mjs';

const cast = [{ name: 'Sky', image: 'sky.png', description: 'Sky', voice: { file: 'sky.wav', status: 'picked' } }, { name: 'Ravi', image: 'ravi.png', description: 'Ravi', voice: {} }, { name: 'Meera', image: '', description: 'Meera', voice: {} }];
const say = (...who) => who.map((speaker) => ({ speaker, screen: 'on screen', line: 'Hi.' }));
// One of every kind of shot the page can hold.
const SHOTS = [
  { title: 'Text card', editOnly: true },
  { title: 'Close-up', characters: 'Sky', camera: 'Close-up', location: 'Her room', action: 'Sky smiles.' },
  { title: 'Rain', characters: 'Sky', camera: 'Close-up', action: 'Sky runs through heavy rain.' },
  { title: 'Rooftop', characters: 'Sky', camera: 'Wide', location: 'Rooftop', action: 'Sky looks down from the rooftop edge.' },
  { title: 'No cast', characters: '', camera: 'Wide', location: 'City', action: 'Traffic at dusk.' },
  { title: 'No sheet', characters: 'Meera', camera: 'Close-up', location: 'Kitchen', action: 'Meera waits.' },
  { title: 'Exact', characters: 'Sky and Ravi', route: 'exact', layout: ['a.png', 'b.png'], action: 'They cross.' },
  { title: 'Talk 1', characters: 'Sky', action: 'Sky speaks.', lines: say('Sky') },
  { title: 'Talk 2', characters: 'Sky and Ravi', action: 'They talk.', lines: say('Sky', 'Ravi') },
  { title: 'Talk 3', characters: 'Sky, Ravi and Meera', action: 'They argue.', lines: say('Sky', 'Ravi') },
  { title: 'Talk chosen H3', characters: 'Sky', action: 'Sky speaks.', lines: say('Sky'), talkRoute: 'h3' },
  { title: 'Unknown speaker', characters: 'Sky', action: 'A voice calls.', lines: say('Stranger') },
  { title: 'Fight', characters: 'Sky and Ravi', action: 'Sky and Ravi fight on the bridge. Ravi falls.', duration: 6 },
  { title: 'Fight one line', characters: 'Sky and Ravi', action: 'They fight.', duration: 6 },
  { title: 'Bridge fight (part 2)', characters: 'Sky and Ravi', action: 'They fight. He falls.' },
  { title: 'Chosen H3', characters: 'Sky', action: 'Sky walks in the rain.', videoModel: 'h3' },
  { title: 'Chosen Wan', characters: 'Sky', camera: 'Close-up', action: 'Sky smiles.', videoModel: 'wan' },
  { title: 'Has frames', characters: 'Sky', action: 'Sky turns.', start: 'a.png', end: 'b.png' },
  { title: 'Has clip', characters: 'Sky', action: 'Done.', start: 'a.png', end: 'b.png', picked: 'clip.mp4', clip: 'clip.mp4' },
  { title: 'Zero length', characters: 'Sky', action: 'Blink.', duration: 0 },
  { title: 'Very long', characters: 'Sky', action: 'Sky walks. Sky stops. Sky turns. Sky leaves.', duration: 30 },
].map((s, i) => ({ id: `s${i}`, number: `1.${i + 1}`, scene: '1', camera: 'Medium shot', location: 'Street', lines: [], audio: [], duration: 5, ...s }));

const OPTIONS = {
  image: [undefined, ...MAKERS.image.map((m) => m.value), 'flows-online'],
  video: [undefined, ...MAKERS.video.map((m) => m.value), 'flows-online'],
  shape: ['wide', 'tall'],
  pictures: ['best', 'fast'],
  h3: ['', 'on'],
  autoPaid: ['', 'yes'],
  voiceGate: [false, true],
  // No recipe, each recipe with nothing approved, and each recipe with every stop approved.
  recipe: [{ id: undefined, approvals: {} }, ...RECIPES.map((r) => ({ id: r.id, approvals: {} })), ...RECIPES.map((r) => ({ id: r.id, approvals: Object.fromEntries((r.stops || []).map((k) => [k, true])) }))],
};
const LOCAL = new Set([undefined, 'local-qwen', 'local-qwen-2512', 'local-wan']);
const PAID = new Set(['fal-nano-banana-21', 'fal-nano-banana-pro', 'openai-image', 'fal-wan3', 'seedance', 'replicate']);
const each = function* () {
  for (const image of OPTIONS.image) for (const video of OPTIONS.video) for (const shape of OPTIONS.shape) for (const pictures of OPTIONS.pictures)
    for (const h3 of OPTIONS.h3) for (const autoPaid of OPTIONS.autoPaid) for (const voiceGate of OPTIONS.voiceGate) for (const recipe of OPTIONS.recipe)
      yield { image, video, shape, pictures, h3, autoPaid, voiceGate, recipe };
};
const boardFor = (o) => ({ root: 'D:/film', shape: o.shape, voiceGate: o.voiceGate, ...(o.recipe.id ? { recipe: o.recipe.id } : {}), approvals: o.recipe.approvals, cast, scenes: [{ scene: '1', title: 'One', pictures: ['plate.png'] }],
  makers: Object.fromEntries(Object.entries({ image: o.image, video: o.video, pictures: o.pictures, h3: o.h3, autoPaid: o.autoPaid }).filter(([, v]) => v !== undefined)), shots: structuredClone(SHOTS) });
const finite = (n, what) => assert.ok(Number.isFinite(n) && n >= 0, `${what} is ${n}`);

test('every Made with option list is complete: a value and a label each, no repeats', () => {
  for (const kind of ['image', 'video']) {
    const values = MAKERS[kind].map((m) => m.value);
    assert.equal(new Set(values).size, values.length, kind);
    for (const m of MAKERS[kind]) { assert.ok(m.value, kind); assert.ok(m.label && !/undefined|NaN/.test(m.label), `${kind} ${m.value}: ${m.label}`); }
    assert.ok(values.includes('auto'), `${kind} offers Auto`);
  }
});

test('every combination of options plans, prices and routes every kind of shot, and the rules hold', () => {
  let combos = 0;
  for (const o of each()) {
    combos += 1;
    const board = boardFor(o);
    const where = JSON.stringify(o);
    // Planning, both ways the page asks.
    for (const phased of [false, true]) {
      const plan = filmPlan(board, { phased });
      assert.ok(['frames', 'videos', 'done'].includes(plan.stage), where);
      finite(plan.minutes, `minutes ${where}`);
      for (const step of plan.steps) assert.ok(SHOTS.some((s) => s.title === step.shot.title), where);
      if (o.h3 !== 'on') assert.ok(!plan.steps.some((s) => s.phase === 'shot' && !(s.shot.start && s.shot.end) && s.shot.videoModel !== 'h3' && !s.shot.talkRoute), `no H3 shots while off ${where}`);
      // The edit-only card and the finished clip are never made again.
      assert.ok(!plan.steps.some((s) => s.shot.editOnly || s.shot.picked), where);
    }
    // Ungated, the same plan does voice Ravi's lines (so the gate check above means something).
    // Picture size: Fast is 1024, Best (and nothing chosen) 1536.
    assert.equal(pictureSize(board.makers), o.pictures === 'fast' ? 1024 : 1536, where);
    // Approval stops: a recipe with a Shot list stop holds frames until it is approved; no recipe holds nothing.
    const recipe = RECIPES.find((r) => r.id === o.recipe.id);
    const holds = !!recipe?.stops?.includes('shotList') && !o.recipe.approvals.shotList;
    assert.equal(!!stopBefore(board, 'frames'), holds, `frames stop ${where}`);
    if (holds) assert.match(stopBefore(board, 'frames'), new RegExp(STOPS.shotList.label));
    const videoHold = !!recipe && (recipe.stops || []).some((k) => !o.recipe.approvals[k]);
    assert.equal(!!stopBefore(board, 'videos'), videoHold, `videos stop ${where}`);
    // Price and time.
    const cost = estimateCost(board, board.makers);
    finite(cost.usd, `usd ${where}`); finite(cost.likely, `likely ${where}`); finite(cost.minutes, `minutes ${where}`);
    assert.equal(typeof costSentence(cost), 'string');
    assert.doesNotMatch(costSentence(cost), /NaN|undefined/, where);
    if (LOCAL.has(o.image) && LOCAL.has(o.video)) { assert.equal(cost.usd, 0, `a film made on this PC is free ${where}`); assert.equal(cost.paid, false, where); }
    if (PAID.has(o.image) || PAID.has(o.video)) assert.equal(cost.paid, true, `a paid maker is priced ${where}`);
    const compared = comparePlans(board);
    for (const row of [...compared.image, ...compared.video]) assert.ok(row.likely === null || Number.isFinite(row.likely), where);
    // Auto: never paid without the yes, and never online without the account.
    for (const account of [false, true]) {
      const auto = autoPlan({ jobs: {}, account, allowPaid: o.autoPaid === 'yes' });
      for (const row of auto.rows) {
        if (o.autoPaid !== 'yes' || !account) assert.equal(row.paid, false, `Auto spent without the yes ${where}`);
        assert.ok(row.why && !/undefined|NaN/.test(row.why), where);
      }
      const flags = onlineFlags(board.makers, { jobs: {}, account, allowPaid: o.autoPaid === 'yes' });
      assert.equal(flags.image, o.image === 'flows-online', `online pictures only when chosen (local is ready) ${where}`);
      assert.equal(flags.video, o.video === 'flows-online', `online videos only when chosen (local is ready) ${where}`);
      // With the local model missing, Auto goes online only with the account and the yes.
      const gone = onlineFlags(board.makers, { jobs: { picture: 'missing', edit: 'missing', video: 'missing' }, account, allowPaid: o.autoPaid === 'yes' });
      if (o.video === 'auto') assert.equal(gone.video, account && o.autoPaid === 'yes', `Auto online video ${where}`);
      if (o.image === 'auto') assert.equal(gone.image, account && o.autoPaid === 'yes', `Auto online pictures ${where}`);
    }
    // Routes and every card's method.
    for (const group of shotRoutes(board)) { assert.ok(group.label); assert.ok(group.shots.length); }
    for (const shot of board.shots) {
      const method = shotMethod(shot, board);
      assert.ok(SHOT_METHODS[method.method]?.label, `${shot.title} ${where}`);
      assert.ok(method.why && method.why.length > 5 && !/undefined|NaN/.test(method.why), `${shot.title} ${where}`);
      assert.ok(!method.suggest.some((s) => s.kind === 'paid' && /NaN|undefined/.test(s.why)), where);
      if (o.h3 !== 'on' && !shot.videoModel && !shot.talkRoute) assert.ok(!/h3/.test(method.method), `H3 while off: ${shot.title} ${where}`);
      if (o.h3 === 'on' && (LOCAL.has(o.video) || o.video === 'auto') && shot.title === 'Close-up') assert.equal(method.method, 'h3', `H3 on picks it for a close-up ${where}`);
      if (o.h3 === 'on' && shot.title === 'Talk 3') assert.equal(method.method, 'talk-h3', where);
      if (o.h3 !== 'on' && shot.title === 'Talk 3') assert.equal(method.method, 'talk-waits', where);
      if (shot.title === 'Rain' || shot.title === 'Rooftop') assert.equal(method.method, 'wan', `weather and height stay on Wan ${where}`);
      const pick = pickShotModel(shot, board);
      assert.ok(['h3', 'wan', 'talk', 'text'].includes(pick.model), where);
      if (!LOCAL.has(o.video) && o.video !== 'auto' && !shot.videoModel) assert.notEqual(pick.model, 'h3', `films whose videos are made online keep H3 out ${where}`);
      assert.equal(typeof talkH3For(shot, board), 'boolean');
    }
    assert.equal(typeof shapeNote(board.makers), 'string');
    const size = sheetSize(o.shape);
    assert.equal(size.width > size.height, o.shape !== 'tall', where);
  }
  assert.equal(combos, OPTIONS.image.length * OPTIONS.video.length * 2 * 2 * 2 * 2 * 2 * OPTIONS.recipe.length);
});

test('the split works or says no for every kind of shot, and never loses time or makes a part longer than the shot', () => {
  for (const shot of SHOTS) {
    const plan = splitPlan(shot);
    if (!plan) continue;
    const total = Number(shot.duration) || 5;
    assert.ok(plan.first.duration > 0 && plan.second.duration > 0, shot.title);
    assert.ok(plan.first.duration < total || total <= 1, shot.title);
    assert.ok(plan.first.action && plan.second.action, shot.title);
    assert.ok(Math.abs(plan.first.duration + plan.second.duration - Math.max(total, plan.first.duration + 1)) < 1e-9 || total <= 1, shot.title);
  }
});

test('the night stops for a job that won\'t fit only when this film will really make it on this PC', () => {
  const check = (keys) => ({ jobs: ['picture', 'edit', 'video', 'talk'].map((key) => ({ key, job: key, state: keys.includes(key) ? 'wontfit' : 'ready' })) });
  const board = (makers = {}, shots = SHOTS) => ({ makers, cast, shots: structuredClone(shots), scenes: [] });
  assert.equal(wontFitBlock(board(), check([])), '', 'nothing too big');
  assert.match(wontFitBlock(board(), check(['video'])), /video \(choose an online maker under Made with > Videos\)/);
  assert.equal(wontFitBlock(board({ video: 'flows-online' }), check(['video'])), '', 'videos go online');
  assert.equal(wontFitBlock(board({ video: 'auto', autoPaid: 'yes' }), check(['video']), { account: true }), '', 'Auto takes them online with the yes');
  assert.match(wontFitBlock(board({ video: 'auto' }), check(['video']), { account: true }), /video/, 'Auto without the yes can\'t');
  assert.equal(wontFitBlock(board({ image: 'flows-online' }), check(['picture', 'edit'])), '');
  // Lip sync: only when a talking shot needs it, and not when those shots go the H3 way.
  const quiet = SHOTS.filter((s) => !s.lines.length);
  assert.equal(wontFitBlock(board({}, quiet), check(['talk'])), '', 'no talking shots');
  assert.match(wontFitBlock(board({}, SHOTS), check(['talk'])), /talk \(switch MiniMax H3 on/);
  const talkH3 = SHOTS.filter((s) => s.lines.length).map((s) => ({ ...s, talkRoute: 'h3' }));
  assert.equal(wontFitBlock(board({}, talkH3), check(['talk'])), '', 'every talking shot goes the H3 way');
  // Finished films need nothing.
  assert.equal(wontFitBlock(board({}, SHOTS.map((s) => ({ ...s, picked: 'x.mp4' }))), check(['picture', 'edit', 'video', 'talk'])), '');
});

test('the voice gate: with it on, a line whose speaker has no picked voice is never voiced by itself; off, it is', () => {
  const talk = { ...SHOTS.find((s) => s.title === 'Talk 2'), start: 'a.png' };
  const sky = { ...SHOTS.find((s) => s.title === 'Talk 1'), start: 'b.png' };
  const voiced = (gate) => filmPlan({ cast, scenes: [], voiceGate: gate, makers: {}, shots: [talk, sky] }, { phased: true }).steps.filter((s) => s.phase === 'voice').map((s) => s.shot.title);
  assert.deepEqual(voiced(false), ['Talk 2', 'Talk 1']);
  assert.deepEqual(voiced(true), ['Talk 1'], 'Sky has a picked voice, Ravi does not');
});
