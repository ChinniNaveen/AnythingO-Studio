import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseShotCard, planShot, shotId, updateSceneState } from '../src/shot-card.mjs';
import { stillChecks, scoreStill, scoreTake, pickBest, describeFor, stillSchema, readStillAnswer, stillQuestion } from '../src/gates.mjs';
import { resolveProject, scenePaths } from '../src/film-project.mjs';
import { normalizeWorkflow, validateExecution, executeWorkflow } from '../src/workflow.mjs';

const CARD = `SHOT: 16.2 — Arjun is grabbed

LOCATION:
Rudra’s damaged apartment, near the entrance door.

TIME AND WEATHER:
Night. Heavy rain outside.

LIGHTING:
Cold blue light from the broken window.
Dust in the air.

CHARACTERS:
Arjun, Surya, Rudra, two Moon Walkers.

CHARACTER POSITIONS AT START:
Rudra is at the entrance holding a chair.

ACTION:
A Moon Walker grabs Arjun's backpack and pulls him towards the door.

DIALOGUE:
Arjun: "Surya!"

EMOTION:
Arjun is terrified.

FACIAL EXPRESSION AND VOICE:
Arjun's eyes widen; he shouts in panic.
Surya's jaw tightens; his voice is urgent and breathless.

OBJECT CONTINUITY:
Arjun still wears the olive backpack in this shot. He loses it in the following shot.

CHARACTER POSITIONS AT END:
Arjun is being pulled towards the doorway. Surya is holding his wrist.

CAMERA:
Medium-wide shot from inside the room, facing the entrance.

REFERENCE:
Use Rudra's apartment master image and the four approved character sheets.

AVOID:
Extra attackers, changed clothing, comic styling, gore, magical glow or larger creatures.
`;

const BIBLE = {
  look: 'Cinematic film still.',
  avoid_always: ['text'],
  characters: {
    arjun: { name: 'Arjun', image: 'C:\\b\\arjun.png', description: 'young man, dark curly hair, grey zip jacket, olive backpack' },
    surya: { name: 'Surya', image: 'C:\\b\\surya.png', description: 'young man, wavy hair, black hoodie' },
    rudra: { name: 'Rudra', image: 'C:\\b\\rudra.png', description: 'tall man, short beard, olive shirt' },
    meera: { name: 'Meera', image: 'C:\\b\\meera.png', description: 'young woman, braid, mustard kurta' },
    'moon-walker': { name: 'Moon Walker', plural: 'Moon Walkers', image: 'C:\\b\\mw.png', description: 'ordinary person, white eyes' },
  },
  locations: {
    apt: { name: "Rudra's apartment", match: ["rudra's apartment", 'apartment master'], image: 'C:\\b\\apt.png',
      description: 'a modest apartment', damaged_image: 'C:\\b\\apt-damaged.png', damaged_description: 'the apartment after the blast' },
  },
};

test('parses a shot card with multi-line sections and curly quotes', () => {
  const card = parseShotCard(CARD);
  assert.equal(card.shot, '16.2 — Arjun is grabbed');
  assert.equal(card.lighting, 'Cold blue light from the broken window. Dust in the air.');
  assert.equal(card.location, "Rudra's damaged apartment, near the entrance door.", 'curly quotes become straight');
  assert.deepEqual(shotId(card.shot), { id: 'scene-16-2', number: '16.2', scene: '16', title: 'Arjun is grabbed' });
  assert.throws(() => parseShotCard('LOCATION: nowhere'), /SHOT/);
});

test('resolves the bible: damaged location, character sheets, counts, avoid and end still', () => {
  const plan = planShot(parseShotCard(CARD), BIBLE, { stillsDir: 'D:\\film\\stills', cardsDir: 'D:\\film\\shots\\scene-16' });
  assert.equal(plan.refs, 'C:\\b\\apt-damaged.png,C:\\b\\arjun.png,C:\\b\\surya.png,C:\\b\\rudra.png');
  assert.deepEqual(plan.unresolved, ['Moon Walker (more than 4 references)']);
  assert.match(plan.stillPrompt, /Exactly 5 people in the frame\./);
  assert.match(plan.stillPrompt, /2 Moon Walkers: ordinary person, white eyes\./);
  assert.match(plan.stillPrompt, /The apartment after the blast\. The place looks exactly like image 1\./);
  assert.match(plan.stillPrompt, /Arjun: young man, dark curly hair, grey zip jacket, olive backpack \(same person as image 2\)/);
  assert.match(plan.stillPrompt, /No extra attackers, no changed clothing, .*no larger creatures, no text\./);
  assert.ok(!/Surya!/.test(plan.stillPrompt), 'dialogue never goes into the picture');
  assert.match(plan.endPrompt, /^Edit image 1\. .*Arjun is being pulled towards the doorway/);
  assert.match(plan.videoOptions, /^mode=hero \| end=D:\\film\\stills\\scene-16-2-end\.png \| neg=extra attackers/);
  assert.match(plan.motionText, /eyes widen; he shouts in panic/);
  assert.ok(!/voice/.test(plan.motionText), 'voice notes stay out of the video prompt');
  assert.equal(plan.audio.dialogue, 'Arjun: "Surya!"');
  assert.equal(plan.statePath, 'D:\\film\\shots\\scene-16\\scene-16.state.json');
  assert.equal(plan.seeds, '101,202');
});

test('duration, takes, continues-from and unknown references', () => {
  const card = parseShotCard(`SHOT: 3.4 — Walk\nCHARACTERS: Meera and a stranger\nDURATION: 3\nTAKES: 3\nCONTINUES FROM: 3.3\nREFERENCE: the old poster.png, the moon map\nCHARACTER POSITIONS AT END: same`);
  const plan = planShot(card, BIBLE, { stillsDir: 'S' });
  assert.match(plan.videoOptions, /len=49/);
  assert.equal(plan.seeds, '101,202,303');
  assert.equal(plan.continuesFrom, 'scene-3-3');
  assert.ok(plan.unresolved.includes('REFERENCE "the moon map"'));
  assert.ok(plan.unresolved.includes('CHARACTERS "a stranger" (not in the bible)'));
  assert.ok(plan.refs.includes('the old poster.png'));
  assert.equal(plan.endPrompt.startsWith('Edit image 1'), true);
});

test('a place named inside a longer place name does not count, and "none" means nobody', () => {
  const bible = { ...BIBLE, locations: { ...BIBLE.locations,
    street: { name: "the street outside Rudra's apartment", match: ['main road'], image: 'C:\\b\\street.png', description: 'a wet road' } } };
  const plan = planShot(parseShotCard("SHOT: 14.2 — Crash\nLOCATION: The main road, the street outside Rudra's apartment.\nCHARACTERS: none"), bible, {});
  assert.equal(plan.refs, 'C:\\b\\street.png');
  assert.deepEqual(plan.unresolved, []);
  assert.match(plan.stillPrompt, /A wet road\./);
  assert.ok(!/Exactly/.test(plan.stillPrompt));
});

test('scene state keeps the order and the last shot', () => {
  const plan = planShot(parseShotCard(CARD), BIBLE, {});
  const state = updateSceneState({}, plan, { clip: 'c.mp4' });
  assert.deepEqual(state.order, ['scene-16-2']);
  assert.equal(state.last, 'scene-16-2');
  assert.match(state.shots['scene-16-2'].positionsAtEnd, /doorway/);
  assert.equal(updateSceneState(state, plan).order.length, 1);
});

test('check 1 asks about people by look and skips future continuity', () => {
  const plan = planShot(parseShotCard(CARD), BIBLE, {});
  const checks = stillChecks(plan, plan.cast);
  assert.ok(checks.some((c) => /2 people who look like: ordinary person, white eyes/.test(c)));
  assert.ok(checks.some((c) => /the young man, dark curly hair, grey zip jacket still wears the olive backpack/.test(c)));
  assert.ok(!checks.some((c) => /following shot/.test(c)));
  assert.equal(describeFor("Rudra's chair", plan.cast), "the tall man, short beard, olive shirt's chair");
});

test('check scores: right head count and props beat extra people and avoided things', () => {
  const cast = [{ name: 'A', count: 2 }, { name: 'B', count: 1 }];
  const checks = ['x', 'y'];
  const good = scoreStill({ people_count: 3, answers: [true, true], avoid_seen: [], location_ok: true, quality: 8 }, { checks, cast, avoid: ['gore'] });
  const bad = scoreStill({ people_count: 6, answers: [true, false], avoid_seen: ['gore'], location_ok: false, quality: 3 }, { checks, cast, avoid: ['gore'] });
  assert.equal(good.score, 96);
  assert.ok(bad.score < 40);
  assert.ok(bad.reasons.some((r) => /6 people, expected 3/.test(r)));
  assert.ok(bad.reasons.some((r) => /shows: gore/.test(r)));
  assert.equal(scoreStill(null, { checks, cast }).score, 10);
  const pick = pickBest([{ score: 50 }, { score: 81 }, { score: 70 }], 60);
  assert.equal(pick.best.index, 1);
  assert.equal(pick.pass, true);
  assert.equal(pickBest([{ score: 40 }], 60).pass, false);
});

test('check 1 asks one named yes/no field per statement and reads it back', () => {
  const schema = stillSchema(['a', 'b'], ['gore']);
  assert.deepEqual(schema.required, ['people_count', 'location_ok', 'quality', 'check_1', 'check_2', 'avoid_1']);
  const answer = readStillAnswer({ people_count: 2, location_ok: true, quality: 7, check_1: true, check_2: false, avoid_1: true }, ['a', 'b'], ['gore']);
  assert.deepEqual(answer.answers, [true, false]);
  assert.deepEqual(answer.avoid_seen, ['gore']);
  assert.match(stillQuestion({ checks: ['a'], avoid: ['gore'], location: 'x' }), /avoid_1: true ONLY if the image clearly contains gore/);
});

test('two or more people the card does not list fail the still and the take', () => {
  const crowd = scoreStill({ people_count: 9, answers: [true], avoid_seen: [], location_ok: true, quality: 9 }, { checks: ['x'], cast: [] });
  assert.equal(crowd.score, 35);
  assert.ok(crowd.reasons.includes('FAIL: 9 people more than the card lists'));
  const one = scoreStill({ people_count: 1, answers: [true], avoid_seen: [], location_ok: true, quality: 9 }, { checks: ['x'], cast: [] });
  assert.ok(one.score > 60, 'one stray figure is a penalty, not a fail');
  const take = scoreTake([{ people_count: 0, distorted: false, quality: 9 }, { people_count: 0, distorted: false, quality: 9 },
    { people_count: 8, distorted: false, quality: 9, end_ok: true }], { cast: [], hasEnd: true });
  assert.equal(take.score, 35);
});

test('check 2 penalises melting and a missed end pose', () => {
  const cast = [{ count: 1 }];
  const clean = scoreTake([{ people_count: 1, distorted: false, quality: 8 }, { people_count: 1, distorted: false, quality: 8 },
    { people_count: 1, distorted: false, quality: 8, end_ok: true }], { cast, hasEnd: true });
  const melted = scoreTake([{ people_count: 1, distorted: false, quality: 8 }, { people_count: 2, distorted: true, quality: 4 },
    { people_count: 1, distorted: false, quality: 6, end_ok: false }], { cast, hasEnd: true });
  assert.ok(clean.score >= 90, String(clean.score));
  assert.ok(melted.score < clean.score - 30);
  assert.ok(melted.reasons.includes('end pose not reached'));
  assert.ok(melted.reasons.some((r) => /middle: melted/.test(r)));
});

test('projects resolve relative paths and name scene folders', () => {
  const project = resolveProject({ name: 'X', paths: { stills: 'S' } }, 'D:\\Films\\X\\project.json');
  assert.equal(project.root, 'D:\\Films\\X');
  assert.equal(project.paths.stills, 'D:\\Films\\X\\S');
  assert.match(project.paths.bible, /01-story[\\/]bible\.json$/);
  assert.equal(project.review.stills, 'auto');
  assert.match(scenePaths(project, 4).log, /scene-04[\\/]shot-log\.json$/);
});

test('the film scene workflow loops over the planned shots and runs each stage', async () => {
  const wf = normalizeWorkflow(JSON.parse(await readFile(new URL('../examples/film-scene.flow.json', import.meta.url), 'utf8')));
  validateExecution(wf.nodes, wf.edges);
  const calls = [];
  const result = await executeWorkflow({ nodes: wf.nodes, edges: wf.edges, review: async () => true,
    screen: async () => ({ project_file: 'D:\\F\\project.json', scene: '14', flash_before: 0, soundtrack: '' }),
    runCommand: async (config) => {
      const stage = config.args[1];
      calls.push(stage);
      return { exitCode: 0, stderr: '', stdout: stage === 'plan' ? JSON.stringify([{ id: 'scene-14-1' }, { id: 'scene-14-2' }]) : `${stage} ok` };
    } });
  assert.equal(result.status, 'done', result.message);
  assert.deepEqual(calls, ['plan', 'still', 'motion', 'render', 'state', 'still', 'motion', 'render', 'state', 'join']);
});

// A4 (Sky night run): a card with no CHARACTER POSITIONS AT START keeps its ACTION's first beat in the still.
test('a card without a start line gets the first beat of its ACTION in the still', () => {
  const card = parseShotCard('SHOT: 2.1 Ledge\nLOCATION: A wet window ledge at night.\nCHARACTERS: none\nACTION: 0-2s: A small girl climbs out of her window onto the ledge, exactly two arms, a dark lantern in her left hand. 2-5s: she steadies herself.');
  const plan = planShot(card, BIBLE, {});
  assert.match(plan.stillPrompt, /At the start: A small girl climbs out of her window onto the ledge, exactly two arms, a dark lantern in her left hand\./);
  assert.doesNotMatch(plan.stillPrompt, /steadies herself/);
});

test('a card with a start line keeps it and adds nothing from ACTION', () => {
  const card = parseShotCard('SHOT: 2.2 Ledge\nLOCATION: A wet window ledge at night.\nCHARACTERS: none\nCHARACTER POSITIONS AT START: The ledge is empty.\nACTION: 0-2s: A boot lands on the ledge.');
  const plan = planShot(card, BIBLE, {});
  assert.match(plan.stillPrompt, /The ledge is empty\./);
  assert.doesNotMatch(plan.stillPrompt, /At the start/);
});
