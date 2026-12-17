import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DIRECTING_PLAN_RULES_TEXT,
  DIRECTING_RULES,
  auditBoardDirecting,
  auditCutDirecting,
} from '../src/directing-rules.mjs';
import { filmDirectingNotes, filmPlanSummary, planProblems } from '../src/plan-check.mjs';
import { auditBoard, auditCut } from '../src/film-audit.mjs';
import { outlineMessages, sceneMessages } from '../src/film-plan.mjs';
import { GUIDE } from '../integrations/agent-plugin/server/studio-guide.mjs';

test('DIRECTING_RULES catalog covers all 24 rules and highlights core continuity/craft guidance', () => {
  assert.equal(DIRECTING_RULES.length, 24);
  const ids = DIRECTING_RULES.map((r) => r.ruleId);
  assert.deepEqual(ids, Array.from({ length: 24 }, (_, i) => i + 1));
  for (const r of DIRECTING_RULES) {
    assert.ok(r.id && r.category && r.title && r.principle && r.fix);
  }
  assert.match(DIRECTING_PLAN_RULES_TEXT, /180-degree line/i);
  assert.match(DIRECTING_PLAN_RULES_TEXT, /Motivated camera/i);
  assert.match(DIRECTING_PLAN_RULES_TEXT, /Shot-size contrast/i);
  assert.match(DIRECTING_PLAN_RULES_TEXT, /Motivated light/i);
  assert.match(DIRECTING_PLAN_RULES_TEXT, /J-cut\/L-cut/i);
});

test('auditBoardDirecting detects 180-degree line flips while respecting crossing cues and reverse-shot eyelines', () => {
  const flipped = auditBoardDirecting({
    shots: [
      { id: '1.1', number: '1.1', scene: '1', camera: 'Medium', characters: 'Arjun', prompt: 'Arjun facing left at the gate.' },
      { id: '1.2', number: '1.2', scene: '1', camera: 'Close-up', characters: 'Arjun', prompt: 'Arjun facing right near the gate.' },
      { id: '2.1', number: '2.1', scene: '2', camera: 'Wide', prompt: 'Subject in left profile.' },
      { id: '2.2', number: '2.2', scene: '2', camera: 'Close-up', prompt: 'Subject in right profile.' },
      { id: '3.1', number: '3.1', scene: '3', camera: 'Medium', prompt: 'Runner enters on screen left.' },
      { id: '3.2', number: '3.2', scene: '3', camera: 'Medium', prompt: 'Runner pauses on screen right.' },
    ],
  });
  const lineNotes = flipped.filter((n) => n.code === '180-degree-line');
  assert.equal(lineNotes.length, 3);
  assert.equal(lineNotes[0].shot, '1.2');
  assert.equal(lineNotes[1].shot, '2.2');
  assert.equal(lineNotes[2].shot, '3.2');
  assert.equal(lineNotes[0].severity, 'warn');

  // Neutral / crossing / re-establishing cue clears the flip
  const bridged = auditBoardDirecting({
    shots: [
      { id: '1.1', number: '1.1', scene: '1', camera: 'Medium', characters: 'Arjun', prompt: 'Arjun looking left.' },
      { id: '1.2', number: '1.2', scene: '1', camera: 'Wide', characters: 'Arjun', prompt: 'Re-establishing wide shot as Arjun crosses the line, looking right.' },
    ],
  });
  assert.equal(bridged.filter((n) => n.code === '180-degree-line').length, 0);

  // Disjoint two-person shot/reverse-shot (A looks right, B looks left) is valid 180-degree grammar
  const reverseShot = auditBoardDirecting({
    shots: [
      { id: '1.1', number: '1.1', scene: '1', camera: 'Medium close-up', characters: 'Meera', prompt: 'Meera looking screen-right.' },
      { id: '1.2', number: '1.2', scene: '1', camera: 'Medium close-up', characters: 'Ravi', prompt: 'Ravi looking screen-left.' },
    ],
  });
  assert.equal(reverseShot.filter((n) => n.code === '180-degree-line').length, 0);

  // Different scenes do not trigger cross-scene 180-degree flips
  const multiScene = auditBoardDirecting({
    shots: [
      { id: '1.1', number: '1.1', scene: '1', camera: 'Medium', prompt: 'Hero facing left.' },
      { id: '2.1', number: '2.1', scene: '2', camera: 'Medium', prompt: 'Hero facing right.' },
    ],
  });
  assert.equal(multiScene.filter((n) => n.code === '180-degree-line').length, 0);
});

test('auditBoardDirecting detects light-direction flips and unmotivated/flat lighting', () => {
  const badLight = auditBoardDirecting({
    shots: [
      { id: '1.1', number: '1.1', scene: '1', location: 'Courtyard', lighting: 'Warm sun from left', camera: 'Wide' },
      { id: '1.2', number: '1.2', scene: '1', location: 'Courtyard', lighting: 'Warm sun from right', camera: 'Close-up' },
      { id: '1.3', number: '1.3', scene: '1', location: 'Study', setting: 'inside', lighting: 'Flat lighting', prompt: 'Interior study.' },
      { id: '1.4', number: '1.4', scene: '1', location: 'Hallway', setting: 'inside', prompt: 'Interior night hallway, she waits quietly.' },
    ],
  });

  const flips = badLight.filter((n) => n.code === 'light-direction-flip');
  assert.equal(flips.length, 1);
  assert.equal(flips[0].shot, '1.2');
  assert.equal(flips[0].severity, 'warn');

  const motivated = badLight.filter((n) => n.code === 'motivated-light');
  assert.equal(motivated.length, 2);
  assert.equal(motivated[0].shot, '1.3');
  assert.equal(motivated[0].severity, 'warn');
  assert.equal(motivated[1].shot, '1.4');
  assert.equal(motivated[1].severity, 'note');

  // Consistent sun from left + right-falling shadows + practical lamp passes cleanly
  const cleanLight = auditBoardDirecting({
    sceneDetails: [{ scene: '1', setting: { light: 'Pendant lamp over table from camera-left' } }],
    shots: [
      { id: '1.1', number: '1.1', scene: '1', location: 'Kitchen', setting: 'inside', lighting: 'Pendant lamp from camera-left, shadows fall right', camera: 'Wide' },
      { id: '1.2', number: '1.2', scene: '1', location: 'Kitchen', setting: 'inside', lighting: 'Pendant lamp from camera-left, fill bounce from window on right', camera: 'Close-up' },
    ],
  });
  assert.equal(cleanLight.filter((n) => n.code === 'light-direction-flip' || n.code === 'motivated-light').length, 0);
});

test('auditBoardDirecting flags 3+ consecutive identical shot sizes and unmotivated camera drift', () => {
  const board = {
    shots: [
      { id: '1.1', number: '1.1', scene: '1', camera: 'Medium shot', cameraMove: 'static', action: 'She listens.' },
      { id: '1.2', number: '1.2', scene: '1', camera: 'Medium', cameraMove: 'unmotivated orbit', action: 'He sits still.' },
      { id: '1.3', number: '1.3', scene: '1', scale: 'mid-shot', cameraMove: 'slow push-in', action: 'They sit quietly talking.', lines: [{ speaker: 'Meera', line: 'Wait.' }] },
      { id: '1.4', number: '1.4', scene: '1', camera: 'Close-up', cameraMove: 'tracks with her', action: 'She stands up and walks to open the door.' },
    ],
  };
  const notes = auditBoardDirecting(board);

  const sizeNotes = notes.filter((n) => n.code === 'shot-size-contrast');
  assert.equal(sizeNotes.length, 1);
  assert.equal(sizeNotes[0].shot, '1.3');
  assert.equal(sizeNotes[0].severity, 'warn');

  const camNotes = notes.filter((n) => n.code === 'motivated-camera');
  assert.equal(camNotes.length, 2);
  assert.equal(camNotes[0].shot, '1.2');
  assert.equal(camNotes[0].severity, 'warn');
  assert.equal(camNotes[1].shot, '1.3');
  assert.equal(camNotes[1].severity, 'note');

  // Edit-only and CUT shots are excluded
  const skipped = auditBoardDirecting({
    shots: [
      { id: '1.1', number: '1.1', scene: '1', camera: 'Medium', editOnly: true, prompt: 'Random pan, flat lighting, facing left' },
      { id: '1.2', number: '1.2', scene: '1', camera: 'Medium', mark: 'CUT', prompt: 'Facing right' },
    ],
  });
  assert.deepEqual(skipped, []);
});

test('auditCutDirecting flags hard-cut dialogue locks, praises existing J/L bridges, and checks scale/cadence contrast', () => {
  const hardCut = {
    lanes: [
      {
        id: 'video',
        kind: 'video',
        items: [
          { id: 'v1', start: 0, length: 4, camera: 'Medium', path: 'v1.mp4' },
          { id: 'v2', start: 4, length: 4, camera: 'Medium', path: 'v2.mp4' },
          { id: 'v3', start: 8, length: 4, camera: 'Medium', path: 'v3.mp4' },
        ],
      },
      {
        id: 'dialogue',
        kind: 'sound',
        role: 'voice',
        items: [
          { id: 'd1', start: 0, length: 4, follows: 'v1', path: 'd1.wav' },
          { id: 'd2', start: 4, length: 4, follows: 'v2', path: 'd2.wav' },
          { id: 'd3', start: 8, length: 4, follows: 'v3', path: 'd3.wav' },
        ],
      },
    ],
  };

  const hardNotes = auditCutDirecting(hardCut);
  const jlWarn = hardNotes.filter((n) => n.code === 'j-l-cut');
  assert.equal(jlWarn.length, 1);
  assert.equal(jlWarn[0].severity, 'warn');
  assert.match(jlWarn[0].message, /J-cut|L-cut/i);

  const scaleNotes = hardNotes.filter((n) => n.code === 'cut-scale-contrast');
  assert.ok(scaleNotes.length >= 1);

  // Existing L-cut (0.6s carry-over) and J-cut (0.5s audio lead) are recognized positively
  const bridgedCut = {
    lanes: [
      {
        id: 'video',
        kind: 'video',
        items: [
          { id: 'v1', start: 0, length: 3, camera: 'Wide', path: 'v1.mp4' },
          { id: 'v2', start: 3, length: 2, camera: 'Close-up', path: 'v2.mp4' },
          { id: 'v3', start: 5, length: 4, camera: 'Medium', path: 'v3.mp4' },
        ],
      },
      {
        id: 'dialogue',
        kind: 'sound',
        role: 'voice',
        items: [
          { id: 'd1', start: 0, length: 3.6, follows: 'v1', path: 'd1.wav' },
          { id: 'd2', start: 4.5, length: 4.5, follows: 'v3', path: 'd3.wav' },
        ],
      },
    ],
  };

  const bridgedNotes = auditCutDirecting(bridgedCut);
  const jlPraise = bridgedNotes.filter((n) => n.code === 'j-l-cut');
  assert.equal(jlPraise.length, 2);
  assert.ok(jlPraise.every((n) => n.severity === 'note'));
  assert.match(jlPraise[0].message, /L-cut/i);
  assert.match(jlPraise[1].message, /J-cut/i);
  assert.equal(bridgedNotes.filter((n) => n.code === 'cut-scale-contrast').length, 0);
});

test('plan-check, film-audit, film-plan, and studio-guide integrations preserve contracts and expose directing rules', async () => {
  const cleanBoard = {
    cast: [{ name: 'Meera' }],
    shots: [
      { id: '1.1', number: '1.1', scene: '1', camera: 'Wide', lighting: 'Sun from left', prompt: 'Meera facing left.', start: 's1.png', picked: 'v1.mp4', emotion: 'calm' },
      { id: '1.2', number: '1.2', scene: '1', camera: 'Close-up', lighting: 'Sun from right', prompt: 'Meera facing right.', start: 's2.png', picked: 'v2.mp4', emotion: 'tense' },
    ],
  };

  // filmPlanSummary & planProblems remain unchanged in keys and warning/error counts
  assert.deepEqual(filmPlanSummary({}), { errors: [], warnings: [], errorCount: 0, warningCount: 0, readyToRender: true });
  assert.deepEqual(planProblems({ camera: 'Medium shot', characters: 'Meera', action: 'Meera sits.', lines: [] }, [{ name: 'Meera' }]), []);

  const planNotes = filmDirectingNotes(cleanBoard);
  assert.ok(planNotes.some((n) => n.code === '180-degree-line'));
  assert.ok(planNotes.some((n) => n.code === 'light-direction-flip'));

  // auditBoard & auditCut expose directingNotes additively without breaking ok/counts
  const boardAudit = auditBoard(cleanBoard);
  assert.equal(boardAudit.ok, true);
  assert.equal(boardAudit.counts.error, 0);
  assert.ok(Array.isArray(boardAudit.directingNotes));
  assert.ok(boardAudit.directingNotes.some((n) => n.code === '180-degree-line'));
  assert.ok(boardAudit.directingNotes.some((n) => n.code === 'light-direction-flip'));

  const cutAudit = auditCut({
    size: { w: 1920, h: 1080 },
    lanes: [
      { id: 'video', kind: 'video', items: [{ id: 'v1', start: 0, length: 3, path: 'a.mp4' }, { id: 'v2', start: 3, length: 3, path: 'b.mp4' }] },
      { id: 'dialogue', kind: 'sound', role: 'voice', items: [{ id: 'd1', start: 0, length: 3, follows: 'v1' }, { id: 'd2', start: 3, length: 3, follows: 'v2' }] },
    ],
  });
  assert.equal(cutAudit.ok, true);
  assert.ok(Array.isArray(cutAudit.directingNotes));
  assert.ok(cutAudit.directingNotes.some((n) => n.code === 'j-l-cut'));

  // film-plan outlineMessages & sceneMessages include directing guidance
  const outlineSys = outlineMessages({ name: 'Test', script: 'SCENE 1: Room', minutes: 1 })[0].content;
  assert.match(outlineSys, /motivated by a real source and direction/i);
  const sceneSys = sceneMessages({
    description: 'd',
    look: 'Natural film',
    characters: [],
    places: [],
    objects: [],
    scenes: [{ title: 'Room', description: 'd', place: 'Room', look: 'Quiet', setting: { light: 'Lamp left' } }],
  }, 0, { name: 'Test', shots: 3 })[0].content;
  assert.match(sceneSys, /180-degree line/i);
  assert.match(sceneSys, /J-cut\/L-cut/i);

  // studio-guide.mjs includes directing_rules and remains completely zero-import standalone
  assert.ok(GUIDE.directing_rules?.summary);
  assert.ok(Array.isArray(GUIDE.directing_rules?.core_craft) && GUIDE.directing_rules.core_craft.length >= 4);
  assert.ok(Array.isArray(GUIDE.directing_rules?.checks) && GUIDE.directing_rules.checks.length >= 5);
  const guideSource = await readFile(new URL('../integrations/agent-plugin/server/studio-guide.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(guideSource, /^\s*import\s+/m, 'studio-guide.mjs must have zero imports for packaged app');
});
