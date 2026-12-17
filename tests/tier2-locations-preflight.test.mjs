import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { filmPlanProblems, filmPlanSummary, planProblems, thingsToAvoid } from '../src/plan-check.mjs';
import { applyChanges, changeLabel, createBoardUndo } from '../src/board-undo.mjs';
import { patchFilmDetails, readFilmBoard, updateFilmDetails } from '../electron/film-board.mjs';
import { rebaseFilmDetails, relativizeFilmDetails } from '../electron/path-rel.mjs';
import { analyzeStorage, pruneUnpickedTakes } from '../electron/storage-manager.mjs';
import { scanWorkspaceMedia } from '../electron/media-health.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const FORBIDDEN_WORDS = /Like the Rain|Last Light|Dance Relay|Old Faithful|Two Windows|BLACKOUT|Naveen|RTX 4070|\b4070\b|D:\\\\AI-|F:\\\\Projects/;

async function makeTemp(t, prefix = 'tier2-loc-pf-') {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeRel(root, relPath, content = 'x') {
  const full = path.join(root, relPath);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, content);
  return full;
}

async function compileAndLoadComponent(relFile) {
  const absPath = path.join(repoRoot, relFile);
  const source = await readFile(absPath, 'utf8');

  const transformed = await transform(source, {
    loader: 'jsx',
    jsx: 'automatic',
    format: 'esm',
    target: 'es2022',
    sourcefile: relFile,
  });
  assert.equal(transformed.warnings.length, 0, `${relFile} esbuild warnings`);
  assert.match(transformed.code, /(?:export\s+default\s+|\bas\s+default\b)/);

  const bundled = await build({
    entryPoints: [absPath],
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime'],
    logLevel: 'silent',
  });
  assert.equal(bundled.errors.length, 0, `${relFile} bundle errors`);
  assert.equal(bundled.warnings.length, 0, `${relFile} bundle warnings`);

  // Check LineIcon usage, hook placement, plain words, theme tokens, <select> safety, and security
  const iconSource = await readFile(path.join(repoRoot, 'src/LineIcon.jsx'), 'utf8');
  for (const m of source.matchAll(/<LineIcon\s+name=['"]([A-Za-z0-9_]+)['"]/g)) {
    assert.match(iconSource, new RegExp(`\\b${m[1]}\\s*:`), `${relFile} uses unknown LineIcon "${m[1]}"`);
  }
  const shown = source.split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  assert.doesNotMatch(shown, FORBIDDEN_WORDS, `${relFile} must avoid forbidden personal/film words`);
  assert.match(source, /var\(--st-|var\(--fd-/, `${relFile} must use Studio theme CSS variables`);
  for (const tag of source.match(/<select\b[\s\S]*?>/g) || []) {
    assert.doesNotMatch(tag, /\bbackground\s*:/, `${relFile} must not inline background shorthand on <select>`);
  }
  assert.doesNotMatch(source, /dangerouslySetInnerHTML|\beval\s*\(|https?:\/\//i);

  // Load compiled ESM into a temp file inside repo so node_modules/react resolves cleanly
  const scratchDir = await mkdtemp(path.join(tmpdir(), 'jsx-ssr-'));
  try {
    const outFile = path.join(scratchDir, `${path.basename(relFile, '.jsx')}.mjs`);
    const reactBuilt = await build({
      entryPoints: [absPath],
      bundle: true,
      write: true,
      outfile: outFile,
      format: 'esm',
      platform: 'node',
      jsx: 'automatic',
      external: ['react', 'react-dom', 'react/jsx-runtime'],
    });
    assert.equal(reactBuilt.errors.length, 0);
    // Resolve external imports relative to repoRoot via a small loader wrapper inside tmp? Node checks relative to outfile unless node_modules is reachable; instead, bundle react/jsx-runtime? No, share React instance by passing a small dynamic import shim or rewriting bare 'react' imports to repo node_modules URLs!
    const code = await readFile(outFile, 'utf8');
    const reactUrl = pathToFileURL(path.join(repoRoot, 'node_modules/react/index.js')).href;
    const jsxRuntimeUrl = pathToFileURL(path.join(repoRoot, 'node_modules/react/jsx-runtime.js')).href;
    const reactDomUrl = pathToFileURL(path.join(repoRoot, 'node_modules/react-dom/index.js')).href;
    const rewritten = code
      .replace(/from\s+["']react\/jsx-runtime["']/g, `from "${jsxRuntimeUrl}"`)
      .replace(/from\s+["']react-dom["']/g, `from "${reactDomUrl}"`)
      .replace(/from\s+["']react["']/g, `from "${reactUrl}"`);
    await writeFile(outFile, rewritten, 'utf8');
    const mod = await import(pathToFileURL(outFile).href);
    return mod.default;
  } finally {
    await rm(scratchDir, { recursive: true, force: true });
  }
}

test('filmPlanSummary separates blockers (direction, missingSpeaker) from craft warnings and keeps legacy exports unchanged', () => {
  const cast = [{ name: 'Meera' }, { name: 'Ravi' }];

  const emptySummary = filmPlanSummary({});
  assert.deepEqual(emptySummary, {
    errors: [],
    warnings: [],
    errorCount: 0,
    warningCount: 0,
    readyToRender: true,
  });

  const board = {
    cast,
    shots: [
      // Direction error + dialogue warning
      {
        id: '1.1',
        number: '1.1',
        title: 'Smile Back',
        camera: 'From behind her',
        action: 'Meera smiles warmly at the camera.',
        duration: 3,
        lines: [
          { speaker: ' meera ', line: 'Every single key and ledger from the upstairs study disappeared long before midnight arrived today.' },
        ],
      },
      // Missing speaker error (deduplicated per shot) + fixed shoulder warning + fixed absent warning
      {
        id: '1.2',
        number: '1.2',
        title: 'Stranger Calls',
        camera: 'Over-the-shoulder',
        characters: 'Meera',
        action: 'Meera listens in an empty street, no cars.',
        duration: 10,
        lines: [
          { speaker: 'Caretaker', line: 'Who is at the gate?' },
          { speaker: 'caretaker', line: 'Answer me.' },
          { speaker: '   ', line: 'Ignored blank speaker' },
          { speaker: 'RAVI', line: 'Wait.' },
        ],
      },
      // Distance + method craft warnings only (no errors)
      {
        id: '1.3',
        number: '1.3',
        title: 'Approach',
        camera: 'Medium',
        action: 'Use FFGO as Ravi walks forward and stops 20 cm away from the desk.',
        duration: 5,
        lines: [],
      },
      // Edit-only and CUT shots must be skipped entirely
      {
        id: '1.4',
        number: '1.4',
        title: 'Title Card',
        editOnly: true,
        camera: 'From behind',
        action: 'Smiles at camera.',
        lines: [{ speaker: 'Ghost', line: 'Hello' }],
      },
      {
        id: '1.5',
        number: '1.5',
        title: 'Removed Shot',
        mark: 'CUT',
        camera: 'From behind',
        action: 'Smiles at camera.',
        lines: [{ speaker: 'Ghost', line: 'Hello' }],
      },
      {
        id: '1.6',
        number: '1.6',
        title: 'Legacy No Render',
        note: 'NO RENDER - black slug',
        lines: [{ speaker: 'Ghost', line: 'Hello' }],
      },
    ],
  };

  const summary = filmPlanSummary(board);
  assert.equal(summary.readyToRender, false);
  assert.equal(summary.errorCount, 2);
  assert.equal(summary.errors.length, 2);
  assert.equal(summary.warningCount, 5);
  assert.equal(summary.warnings.length, 5);

  const [dirErr, speakerErr] = summary.errors;
  assert.deepEqual(dirErr, {
    id: '1.1',
    number: '1.1',
    title: 'Smile Back',
    kind: 'direction',
    severity: 'error',
    fixed: false,
    why: 'The camera is behind them, but the action needs their face. Move the camera in front, or take the face out of the action.',
  });
  assert.deepEqual(speakerErr, {
    id: '1.2',
    number: '1.2',
    title: 'Stranger Calls',
    kind: 'missingSpeaker',
    severity: 'error',
    fixed: false,
    why: 'Speaker "Caretaker" is not in Cast yet. Add them to Characters or fix the speaker name.',
  });

  const warnKinds = summary.warnings.map((w) => [w.id, w.kind, w.severity, w.fixed]);
  assert.deepEqual(warnKinds, [
    ['1.1', 'dialogue', 'warn', false],
    ['1.2', 'shoulder', 'warn', true],
    ['1.2', 'absent', 'warn', true],
    ['1.3', 'method', 'warn', false],
    ['1.3', 'distance', 'warn', false],
  ]);
  for (const entry of [...summary.errors, ...summary.warnings]) {
    assert.deepEqual(Object.keys(entry).sort(), ['fixed', 'id', 'kind', 'number', 'severity', 'title', 'why']);
  }

  // Soft-gate: warnings alone still leave readyToRender: true
  const warnOnly = filmPlanSummary({
    cast,
    shots: [board.shots[2]],
  });
  assert.equal(warnOnly.readyToRender, true);
  assert.equal(warnOnly.errorCount, 0);
  assert.equal(warnOnly.warningCount, 2);

  // Empty board.cast skips missingSpeaker check
  const noCast = filmPlanSummary({
    cast: [],
    shots: [{ id: '2.1', number: '2.1', title: 'Intro', lines: [{ speaker: 'Anyone', line: 'Hi.' }] }],
  });
  assert.equal(noCast.errorCount, 0);
  assert.equal(noCast.readyToRender, true);

  // Backward compatibility: planProblems / filmPlanProblems / thingsToAvoid behave identically
  assert.deepEqual(
    planProblems(board.shots[1], cast).map((p) => p.kind),
    ['shoulder', 'absent'],
  );
  assert.equal(
    filmPlanProblems(board).some((row) => row.problems.some((p) => p.kind === 'missingSpeaker')),
    false,
  );
  assert.deepEqual(thingsToAvoid({ firstFrame: 'Quiet lane, no cars.', neverShow: 'a red hat' }), ['red hat', 'cars']);
});

test('PreflightBanner and LocationAnglesEditor compile cleanly and render expected states', async () => {
  const PreflightBanner = await compileAndLoadComponent('src/PreflightBanner.jsx');
  const LocationAnglesEditor = await compileAndLoadComponent('src/LocationAnglesEditor.jsx');

  // Empty board -> renders nothing
  assert.equal(renderToStaticMarkup(React.createElement(PreflightBanner, { board: { shots: [] } })), '');

  // Clean board -> calm ready strip
  const cleanHtml = renderToStaticMarkup(React.createElement(PreflightBanner, {
    board: { cast: [{ name: 'Meera' }], shots: [{ id: '1.1', number: '1.1', title: 'Calm', lines: [] }] },
  }));
  assert.match(cleanHtml, /class="preflight-banner is-ready"/);
  assert.match(cleanHtml, /Ready to render · No storyboard blockers or craft notes\./);

  // Warnings only -> collapsed by default, shows craft note count & Details toggle
  const warnHtml = renderToStaticMarkup(React.createElement(PreflightBanner, {
    board: {
      cast: [{ name: 'Meera' }],
      shots: [{ id: '1.2', number: '1.2', title: 'Stop', action: 'Stops 20 cm away.', lines: [] }],
    },
  }));
  assert.match(warnHtml, /1 craft note/);
  assert.match(warnHtml, />Details</);
  assert.doesNotMatch(warnHtml, /class="preflight-list"/);

  // Errors present -> expanded by default with shot link button
  const errHtml = renderToStaticMarkup(React.createElement(PreflightBanner, {
    board: {
      cast: [{ name: 'Meera' }],
      shots: [{ id: '1.3', number: '1.3', title: 'Gate', lines: [{ speaker: 'Guard', line: 'Halt.' }] }],
    },
  }));
  assert.match(errHtml, /1 blocker/);
  assert.match(errHtml, />Hide details</);
  assert.match(errHtml, /Shot 1\.3 · Gate/);
  assert.match(errHtml, /Speaker &quot;Guard&quot; is not in Cast yet/);

  // LocationAnglesEditor renders presets, existing angles, MediaZoom thumbnail, buttons, and max-12 guard
  const angles = Array.from({ length: 12 }, (_, i) => ({
    id: `ang-${i + 1}`,
    label: i === 0 ? 'Wide / Establishing' : `Angle ${i + 1}`,
    image: i === 0 ? 'C:\\Film\\02-look\\wide.png' : '',
  }));
  const editorHtml = renderToStaticMarkup(React.createElement(LocationAnglesEditor, {
    location: { key: 'alley', name: 'Rainy Alley', angles },
    desktop: { filmBoardPickMedia: async () => '' },
    onUpdateAngle: () => {},
    onGenerateAngle: () => {},
  }));
  assert.match(editorHtml, /class="location-angles-editor"/);
  assert.match(editorHtml, /Wide \/ Establishing/);
  assert.match(editorHtml, /Reverse Angle/);
  assert.match(editorHtml, /Close Detail/);
  assert.match(editorHtml, /Exterior/);
  assert.match(editorHtml, /Interior/);
  assert.match(editorHtml, /file:\/\/\/C:\/Film\/02-look\/wide\.png/);
  assert.match(editorHtml, /Pick image/);
  assert.match(editorHtml, /Generate/);
  assert.match(editorHtml, /Remove/);
  assert.match(editorHtml, /Add angle/);
  assert.match(editorHtml, /Maximum of 12 angles per location reached\./);
});

test('locationAngle add, rename, setImage, remove, validation, and undo/redo work end-to-end without deleting files', async (t) => {
  const root = await makeTemp(t);
  const baseImg = await writeRel(root, '02-look/locations/alley-base.png', 'base');
  const wideImg = await writeRel(root, '02-look/locations/alley-wide.png', 'wide');
  const revImg = await writeRel(root, '02-look/locations/alley-rev.png', 'rev');
  const modelGlb = await writeRel(root, '04-layout/alley.glb', 'glb');
  const badTxt = await writeRel(root, '02-look/locations/notes.txt', 'txt');

  await writeRel(root, '01-story/bible.json', JSON.stringify({
    locations: {
      alley: { name: 'Alley', description: 'Narrow wet lane', image: '02-look/locations/alley-base.png', model: '04-layout/alley.glb' },
      removed: { name: 'Removed Dock', description: 'Gone' },
    },
  }));

  const history = createBoardUndo();
  const trackFor = (change) => (before, after) => history.record(root, before, after, changeLabel(change));

  await updateFilmDetails(root, { removeLocation: 'removed' }, { portable: true });

  // 1. Add angle with empty image (slot first) and sanitized angleId
  const add1 = { locationAngle: { action: 'add', key: 'alley', angleId: 'Wide / Establishing!', label: 'Wide / Establishing', image: '' } };
  let board = await updateFilmDetails(root, add1, { portable: true, track: trackFor(add1) });
  let alley = board.sets.find((s) => s.key === 'alley');
  assert.equal(alley.image, baseImg, 'location.image preserved');
  assert.equal(alley.model, modelGlb, 'location.model preserved');
  assert.deepEqual(alley.angles, [{ id: 'Wide-Establishing', label: 'Wide / Establishing', image: '' }]);

  // 2. Add second angle with real image and auto-generated unique ID; verify portable path on disk
  const add2 = { locationAngle: { action: 'add', key: 'alley', label: 'Reverse Angle', image: revImg } };
  board = await updateFilmDetails(root, add2, { portable: true, track: trackFor(add2) });
  alley = board.sets.find((s) => s.key === 'alley');
  assert.equal(alley.angles.length, 2);
  const revId = alley.angles[1].id;
  assert.ok(revId && revId.length >= 6);
  assert.equal(alley.angles[1].image, revImg);

  const rawDetails = JSON.parse(await readFile(path.join(root, 'flows-film-details.json'), 'utf8'));
  assert.equal(rawDetails.locations.alley.angles[1].image, '02-look/locations/alley-rev.png');

  // 3. setImage on angle 1, clear to '', then set again
  const set1 = { locationAngle: { action: 'setImage', key: 'alley', angleId: 'Wide-Establishing', image: wideImg } };
  board = await updateFilmDetails(root, set1, { portable: true, track: trackFor(set1) });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles[0].image, wideImg);
  const clr1 = { locationAngle: { action: 'setImage', key: 'alley', angleId: 'Wide-Establishing', image: '' } };
  board = await updateFilmDetails(root, clr1, { portable: true });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles[0].image, '');
  board = await updateFilmDetails(root, set1, { portable: true });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles[0].image, wideImg);

  // 4. Rename angle 1
  const ren1 = { locationAngle: { action: 'rename', key: 'alley', angleId: 'Wide-Establishing', label: '  Main Establishing Wide  ' } };
  board = await updateFilmDetails(root, ren1, { portable: true, track: trackFor(ren1) });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles[0].label, 'Main Establishing Wide');

  // Editing location metadata preserves angles
  board = await updateFilmDetails(root, {
    location: { key: 'alley', name: 'Alleyway', description: 'Updated', lighting: 'Neon', notes: '' },
  }, { portable: true });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles.length, 2);

  // 5. Remove angle 2 — file on disk MUST remain intact
  const rem2 = { locationAngle: { action: 'remove', key: 'alley', angleId: revId } };
  board = await updateFilmDetails(root, rem2, { portable: true, track: trackFor(rem2) });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles.length, 1);
  assert.equal((await stat(revImg)).isFile(), true, 'removing an angle must never delete the image on disk');

  // Undo remove -> restores angle 2; Redo remove -> removes angle 2 again
  assert.equal(history.state(root).undoLabel, 'removing a location angle');
  const undoStep = history.undo(root);
  board = await patchFilmDetails(root, (d) => applyChanges(d, undoStep.changes, 'before'), { portable: true });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles.length, 2);
  const redoStep = history.redo(root);
  board = await patchFilmDetails(root, (d) => applyChanges(d, redoStep.changes, 'after'), { portable: true });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles.length, 1);

  // Undo back through rename -> restores previous label
  history.undo(root); // undo remove -> 2 angles
  const undoRen = history.undo(root); // undo rename
  board = await patchFilmDetails(root, (d) => applyChanges(d, undoRen.changes, 'before'), { portable: true });
  assert.equal(board.sets.find((s) => s.key === 'alley').angles[0].label, 'Wide / Establishing');

  // Validation: removed key, unknown key, unknown angleId, empty label, bad ext, UNC path, max 12
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'add', key: 'removed', label: 'Wide', image: '' } }),
    /could not be found/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'add', key: 'missing', label: 'Wide', image: '' } }),
    /could not be found/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'rename', key: 'alley', angleId: 'nope', label: 'X' } }),
    /could not be found/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'setImage', key: 'alley', angleId: 'nope', image: wideImg } }),
    /could not be found/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'remove', key: 'alley', angleId: 'nope' } }),
    /could not be found/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'add', key: 'alley', label: '   ', image: '' } }),
    /label/i,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'rename', key: 'alley', angleId: 'Wide-Establishing', label: '  ' } }),
    /label/i,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'add', key: 'alley', label: 'Bad', image: badTxt } }),
    /valid picture/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'setImage', key: 'alley', angleId: 'Wide-Establishing', image: '\\\\server\\share\\x.png' } }),
    /Network folders are not supported/,
  );

  // Add up to 12 angles, then 13th must reject
  while ((await readFilmBoard(root)).sets.find((s) => s.key === 'alley').angles.length < 12) {
    await updateFilmDetails(root, { locationAngle: { action: 'add', key: 'alley', label: 'Extra Angle', image: '' } }, { portable: true });
  }
  await assert.rejects(
    updateFilmDetails(root, { locationAngle: { action: 'add', key: 'alley', label: '13th Angle', image: '' } }),
    /up to 12 angles/,
  );

  // changeLabel coverage
  assert.equal(changeLabel({ locationAngle: { action: 'add' } }), 'adding a location angle');
  assert.equal(changeLabel({ locationAngle: { action: 'rename' } }), 'renaming a location angle');
  assert.equal(changeLabel({ locationAngle: { action: 'setImage' } }), 'changing a location angle picture');
  assert.equal(changeLabel({ locationAngle: { action: 'remove' } }), 'removing a location angle');
  assert.equal(changeLabel({ locationAngle: {} }), 'a location angle change');
});

test('path-rel, storage-manager, and media-health handle location angles across moves, protection, and health classification', async (t) => {
  const dir = await makeTemp(t, 'tier2-loc-fs-');
  const filmRoot = path.join(dir, 'OriginalFilm');
  const movedRoot = path.join(dir, 'MovedFilm');
  const extDir = path.join(dir, 'ExternalShared');

  const mainImg = await writeRel(filmRoot, '02-look/locations/cafe-main.png', 'main');
  const angleOk = await writeRel(filmRoot, '03-stills/from-flows/cafe-reverse.png', 'angle-ok');
  const unpickedStill = await writeRel(filmRoot, '03-stills/from-flows/unused-still.png', 'unused');
  const angleExt = await writeRel(extDir, 'cafe-exterior.png', 'ext');

  const detailsInput = {
    removedLocations: ['gone'],
    locations: {
      cafe: {
        name: 'Cafe',
        image: mainImg,
        angles: [
          { id: 'rev', label: 'Reverse Angle', image: angleOk },
          { id: 'ext', label: 'Exterior', image: angleExt },
          { id: 'blank', label: 'Close Detail', image: '' },
        ],
      },
      gone: {
        name: 'Gone',
        image: '02-look/locations/gone.png',
        angles: [{ id: 'g1', label: 'Wide', image: '03-stills/from-flows/gone-angle.png' }],
      },
    },
  };

  // path-rel round-trip
  const stored = relativizeFilmDetails(filmRoot, detailsInput);
  assert.equal(stored.locations.cafe.image, '02-look/locations/cafe-main.png');
  assert.equal(stored.locations.cafe.angles[0].image, '03-stills/from-flows/cafe-reverse.png');
  assert.equal(stored.locations.cafe.angles[1].image, angleExt);
  assert.equal(stored.locations.cafe.angles[2].image, '');

  const rebased = rebaseFilmDetails(filmRoot, stored);
  assert.equal(rebased.locations.cafe.angles[0].image, angleOk);
  assert.equal(rebased.locations.cafe.angles[1].image, angleExt);

  // storage-manager protects active angle plate in 03-stills while leaving unreferenced still unpicked
  await writeRel(filmRoot, '01-story/bible.json', JSON.stringify({ look: { style: '35mm' } }));
  await writeFile(path.join(filmRoot, 'flows-film-details.json'), JSON.stringify(stored, null, 2));

  const analysis = await analyzeStorage({ filmRoot });
  const keptPaths = new Set(analysis.projectBreakdown.keptFinals.files.map((f) => f.path));
  const unpickedPaths = new Set(analysis.projectBreakdown.unpickedTakes.files.map((f) => f.path));
  assert.equal(keptPaths.has(angleOk), true, 'active angle image in 03-stills must stay in keptFinals');
  assert.equal(unpickedPaths.has(angleOk), false, 'active angle image must never be marked unpicked');
  assert.equal(unpickedPaths.has(unpickedStill), true, 'unreferenced still is still unpicked');

  const pruneRes = await pruneUnpickedTakes([angleOk], {
    filmRoot,
    trashFn: async () => { throw new Error('Must never trash active location angle plate'); },
  });
  assert.equal(pruneRes.removed.length, 0);
  assert.equal(pruneRes.skipped.length, 1);

  // media-health classifies present, external, missing, skips blank and removedLocations
  const health = scanWorkspaceMedia({
    filmRoot,
    filmDetails: {
      removedLocations: ['gone'],
      locations: {
        cafe: {
          name: 'Cafe',
          image: '02-look/locations/cafe-main.png',
          angles: [
            { id: 'rev', label: 'Reverse Angle', image: '03-stills/from-flows/cafe-reverse.png' },
            { id: 'ext', label: 'Exterior', image: angleExt },
            { id: 'miss', label: 'Night Detail', image: '02-look/locations/missing-detail.png' },
            { id: 'blank', label: 'Empty Slot', image: '' },
          ],
        },
        gone: {
          name: 'Gone',
          angles: [{ id: 'g1', label: 'Wide', image: '02-look/locations/deleted-missing.png' }],
        },
      },
    },
  });
  assert.deepEqual(
    health.ok.map((i) => i.refId),
    ['details:locations:cafe:image', 'details:locations:cafe:angle:rev'],
  );
  assert.deepEqual(
    health.external.map((i) => i.refId),
    ['details:locations:cafe:angle:ext'],
  );
  assert.deepEqual(
    health.missing.map((i) => i.refId),
    ['details:locations:cafe:angle:miss'],
  );

  // Moving the entire film folder preserves relative angle path resolution
  await rename(filmRoot, movedRoot);
  const movedBoard = await readFilmBoard(movedRoot);
  const movedCafe = movedBoard.sets.find((s) => s.key === 'cafe');
  assert.equal(movedCafe.angles[0].image, path.join(movedRoot, '03-stills', 'from-flows', 'cafe-reverse.png'));
});
