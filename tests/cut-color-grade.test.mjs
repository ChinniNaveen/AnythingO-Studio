// Studio Cut Stage 1 (0.6.288): Per-clip colour grading, .cube 3D LUTs & Copy/Paste Grade.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTempDir } from './helpers/temp-dir.mjs';
import {
  COMMANDS, GRADE_DEFAULTS, GRADE_PRESETS, GRADE_PRESET_IDS,
  commandSchemas, cutSummary, edit, newCut, readCut, redo, undo,
} from '../src/cut-model.mjs';
import {
  COLOR_LOOK_PRESETS, gradeCssFilter, gradeFilterChain, isNeutralGrade, parseCubeLut, resolveGrade,
} from '../src/cut-color.mjs';
import { swapTakeCommand } from '../src/cut-preview.mjs';
import { exportArgs, exportCut, frameArgs, frameAt } from '../electron/cut-render.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { rebaseCut, relativizeCut } from '../electron/path-rel.mjs';
import { CUT_TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const textIo = { fontFile: () => 'font.ttf', textFile: () => 'text.txt' };
const graphOf = (args) => args[args.indexOf('-filter_complex') + 1];
const media = {
  '/f/a.mp4': { seconds: 10, audio: true, video: true },
  '/f/b.mp4': { seconds: 8, audio: true, video: true },
  '/f/c.mp4': { seconds: 6, audio: true, video: true },
  '/f/song.mp3': { seconds: 30, audio: true, video: false },
  '/f/logo.png': { seconds: 0, audio: false, video: true, still: true, alpha: true },
};

function findFfmpeg() {
  const candidates = [
    process.env.FILM_FFMPEG_PATH,
    path.join(REPO_ROOT, 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return 'ffmpeg';
}

function runFfmpeg(ffmpegPath, args) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 24 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().slice(-500)));
      else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function sampleCenterRgb(ffmpegPath, imagePath, { x = 80, y = 45 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      ffmpegPath,
      ['-hide_banner', '-v', 'error', '-i', imagePath, '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'],
      { windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 64 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(String(stderr || err.message)));
        else resolve([stdout[0], stdout[1], stdout[2]]);
      },
    );
  });
}

/** Builds a valid Adobe/Iridas 2x2x2 3D .cube LUT mapping (r,g,b) -> (boostR, g, reduceB). */
function makeWarmShiftCubeLut({ title = 'Warm Shift Test', rBoost = 0.25, bCut = 0.25 } = {}) {
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const lines = [
    '# Synthetic 2x2x2 test LUT',
    `TITLE "${title}"`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
    'LUT_3D_SIZE 2',
  ];
  // .cube 3D order: R fastest, then G, then B slowest
  for (let b = 0; b <= 1; b += 1) {
    for (let g = 0; g <= 1; g += 1) {
      for (let r = 0; r <= 1; r += 1) {
        const outR = clamp01(r + rBoost * (1 - r * 0.2));
        const outG = clamp01(g);
        const outB = clamp01(b * (1 - bCut));
        lines.push(`${outR.toFixed(6)} ${outG.toFixed(6)} ${outB.toFixed(6)}`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

test('packaging & standalone guards: cut-model.mjs has zero imports and package.json ships cut-color.mjs', async () => {
  const modelSrc = await readFile(path.join(REPO_ROOT, 'src', 'cut-model.mjs'), 'utf8');
  assert.doesNotMatch(modelSrc, /^\s*import\s+/m, 'src/cut-model.mjs ships standalone in extraResources and must import nothing');

  const pkg = JSON.parse(await readFile(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('src/cut-color.mjs'), 'package.json build.files must include src/cut-color.mjs');
  assert.ok(
    pkg.build.extraResources.some((r) => r.from === 'src/cut-color.mjs' && r.to === 'agent-plugin/server/cut-color.mjs'),
    'package.json build.extraResources must include src/cut-color.mjs',
  );
});

test('legacy .cut.json compatibility: ungraded cuts omit grade and generate identical neutral FFmpeg filtergraphs', () => {
  let cut = newCut({ width: 1280, height: 720 });
  cut = edit(cut, { command: 'addSequence', lane: 'video', clips: [{ path: '/f/a.mp4', length: 4 }, { path: '/f/b.mp4', length: 4 }] }, { media }).cut;
  const parsed = readCut(JSON.parse(JSON.stringify(cut)));
  const summary = cutSummary(parsed);
  assert.equal(summary.lanes[0].items[0].grade, undefined);
  assert.equal(isNeutralGrade(parsed.lanes[0].items[0].grade), true);
  assert.equal(gradeCssFilter(parsed.lanes[0].items[0].grade), '');
  assert.equal(gradeFilterChain(parsed.lanes[0].items[0].grade), '');

  const exp = exportArgs(parsed, 'out.mp4', textIo);
  const frm = frameArgs(parsed, 1, 'frame.png', textIo);
  for (const g of [graphOf(exp.args), graphOf(frm)]) {
    assert.doesNotMatch(g, /\beq=|\bcolorbalance=|\blut3d=/, 'ungraded clips must not inject grading filters');
  }
});

test('setGrade & copyGrade schemas are exposed to MCP cut_edit and support presets, sliders, all, clear, undo/redo, split & swapTake', () => {
  assert.ok(COMMANDS.setGrade && COMMANDS.copyGrade);
  const schemas = commandSchemas();
  assert.ok(schemas.some((s) => s.title === 'setGrade'));
  assert.ok(schemas.some((s) => s.title === 'copyGrade'));
  const mcpEdit = CUT_TOOLS.find((t) => t.name === 'cut_edit');
  assert.ok(mcpEdit.inputSchema.properties.edit.oneOf.some((s) => s.title === 'setGrade'));
  assert.ok(mcpEdit.inputSchema.properties.edit.oneOf.some((s) => s.title === 'copyGrade'));

  assert.equal(COLOR_LOOK_PRESETS.length, 8);
  assert.deepEqual(COLOR_LOOK_PRESETS.map((p) => p.id), [...GRADE_PRESET_IDS]);

  let cut = newCut();
  cut = edit(cut, {
    command: 'addSequence',
    lane: 'video',
    clips: [{ path: '/f/a.mp4', length: 6 }, { path: '/f/b.mp4', length: 5 }, { path: '/f/c.mp4', length: 4 }],
  }, { media }).cut;
  const [v1, v2, v3] = cut.lanes[0].items;

  // Apply built-in look preset
  let next = edit(cut, { command: 'setGrade', id: v1.id, preset: 'warm-cinema' }).cut;
  assert.equal(next.lanes[0].items[0].grade.preset, 'warm-cinema');
  assert.equal(next.lanes[0].items[0].grade.temperature, GRADE_PRESETS['warm-cinema'].grade.temperature);
  assert.equal(cutSummary(next).lanes[0].items[0].grade.preset, 'warm-cinema');

  // Hand-tweaking a slider preserves other values and drops the preset tag
  next = edit(next, { command: 'setGrade', id: v1.id, exposure: 0.65, lut: '/f/look.cube', lutStrength: 0.7 }).cut;
  assert.equal(next.lanes[0].items[0].grade.preset, undefined);
  assert.equal(next.lanes[0].items[0].grade.exposure, 0.65);
  assert.equal(next.lanes[0].items[0].grade.lut, '/f/look.cube');
  assert.equal(next.lanes[0].items[0].grade.lutStrength, 0.7);

  // Split preserves colour grade on both halves
  const splitCut = edit(next, { command: 'split', id: v1.id, at: 3 }).cut;
  assert.deepEqual(splitCut.lanes[0].items[1].grade, splitCut.lanes[0].items[0].grade);

  // swapTakeCommand preserves colour grade
  const swappedCmd = swapTakeCommand({ ...next.lanes[0].items[0], lane: 'video' }, '/f/b.mp4');
  assert.deepEqual(swappedCmd.commands[1].grade, next.lanes[0].items[0].grade);

  // copyGrade copies from v1 to v2 and v3 in one atomic undoable step
  const copied = edit(next, { command: 'copyGrade', fromId: v1.id, toIds: [v2.id, v3.id] }).cut;
  assert.deepEqual(copied.lanes[0].items[1].grade, copied.lanes[0].items[0].grade);
  assert.deepEqual(copied.lanes[0].items[2].grade, copied.lanes[0].items[0].grade);

  const undoneCopy = undo(copied).cut;
  assert.equal(undoneCopy.lanes[0].items[1].grade, undefined);
  assert.equal(undoneCopy.lanes[0].items[2].grade, undefined);

  const redoneCopy = redo(undoneCopy).cut;
  assert.deepEqual(redoneCopy.lanes[0].items[1].grade, copied.lanes[0].items[0].grade);

  // Copying from an ungraded clip resets target to neutral
  const backToNeutral = edit(undoneCopy, { command: 'copyGrade', fromId: v2.id, toIds: [v1.id] }).cut;
  assert.equal(backToNeutral.lanes[0].items[0].grade, undefined);

  // setGrade all: true skips locked video lanes
  let multi = edit(cut, { command: 'addLane', kind: 'video', id: 'video-2' }).cut;
  multi = edit(multi, { command: 'addItem', lane: 'video-2', start: 0, path: '/f/a.mp4', length: 3 }, { media }).cut;
  multi = edit(multi, { command: 'setLane', lane: 'video-2', locked: true }).cut;
  const allGraded = edit(multi, { command: 'setGrade', all: true, preset: 'cool-noir' }).cut;
  assert.equal(allGraded.lanes.find((l) => l.id === 'video').items[0].grade.preset, 'cool-noir');
  assert.equal(allGraded.lanes.find((l) => l.id === 'video-2').items[0].grade, undefined, 'locked lane skipped by setGrade all');
  // copyGrade into a locked lane is refused
  assert.throws(
    () => edit(allGraded, { command: 'copyGrade', fromId: v1.id, toIds: [allGraded.lanes.find((l) => l.id === 'video-2').items[0].id] }),
    /locked/i,
  );

  // Clear resets back to neutral and strips grade key; undo brings it back
  const cleared = edit(next, { command: 'setGrade', id: v1.id, clear: true }).cut;
  assert.equal(cleared.lanes[0].items[0].grade, undefined);
  assert.deepEqual(undo(cleared).cut.lanes[0].items[0].grade, next.lanes[0].items[0].grade);
});

test('setGrade & copyGrade refuse bad inputs with plain-word messages', () => {
  let cut = newCut();
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4', length: 4 }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'sound', start: 0, path: '/f/song.mp3', length: 4 }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'title', start: 0, length: 2, text: 'Hello' }).cut;
  const v1 = cut.lanes.find((l) => l.id === 'video').items[0].id;
  const s1 = cut.lanes.find((l) => l.id === 'sound').items[0].id;
  const t1 = cut.lanes.find((l) => l.id === 'title').items[0].id;

  const badCases = [
    [{ command: 'setGrade', id: v1, all: true, exposure: 0.5 }, /id or all, not both/],
    [{ command: 'setGrade', exposure: 0.5 }, /needs id or all/],
    [{ command: 'setGrade', id: v1 }, /needs preset/],
    [{ command: 'setGrade', id: v1, clear: true, exposure: 0.5 }, /clear or grade settings/],
    [{ command: 'setGrade', id: v1, exposure: 5 }, /at most 2/],
    [{ command: 'setGrade', id: v1, contrast: 0.1 }, /at least 0.5/],
    [{ command: 'setGrade', id: v1, lut: '/f/not-a-lut.png' }, /\.cube/],
    [{ command: 'setGrade', id: v1, preset: 'nonexistent-look' }, /no colour look preset/],
    [{ command: 'setGrade', id: s1, exposure: 0.5 }, /Only video clips/],
    [{ command: 'setGrade', id: t1, exposure: 0.5 }, /Only video clips/],
    [{ command: 'copyGrade', fromId: s1, toIds: [v1] }, /Only video clips/],
    [{ command: 'copyGrade', fromId: v1, toIds: [t1] }, /not a video clip/],
  ];
  for (const [cmd, pattern] of badCases) {
    assert.throws(() => edit(cut, cmd), pattern);
  }
});

test('parseCubeLut validates 3D/1D .cube LUTs and gradeFilterChain escapes Windows paths & blends strength', () => {
  const valid3d = makeWarmShiftCubeLut();
  const parsed = parseCubeLut(valid3d);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.kind, '3d');
  assert.equal(parsed.size, 2);
  assert.equal(parsed.count, 8);
  assert.equal(parsed.title, 'Warm Shift Test');

  const valid1d = 'LUT_1D_SIZE 2\n0.0 0.0 0.0\n1.0 1.0 1.0\n';
  assert.equal(parseCubeLut(valid1d).kind, '1d');

  assert.throws(() => parseCubeLut(''), /empty/i);
  assert.throws(() => parseCubeLut('TITLE "Bad"\n0 0 0\n'), /missing LUT_3D_SIZE/i);
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 2\n0 0 0\n1 1 1\n'), /declares 8 colour entries, but contains 2/i);
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 2\nLUT_1D_SIZE 2\n'), /both/i);
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 2\n0 0 nope\n'), /invalid RGB/i);

  const winLut = "C:\\Users\\Me\\O'Neill\\warm.cube";
  const fullChain = gradeFilterChain({ exposure: 0.3, temperature: 0.25, lut: winLut, lutStrength: 1 }, { label: 'gr0' });
  assert.match(fullChain, /^eq=.*colorbalance=.*format=gbrp,lut3d=file='C\\:\/Users\/Me\/O\\'Neill\/warm\.cube':interp=tetrahedral$/);

  const halfChain = gradeFilterChain({ lut: winLut, lutStrength: 0.5 }, { label: 'gr2' });
  assert.match(halfChain, /format=gbrp,split\[gr2a\]\[gr2b\];\[gr2b\]lut3d=file=.*\[gr2l\];\[gr2a\]\[gr2l\]blend=all_mode=normal:all_opacity=0\.5/);

  const css = gradeCssFilter(resolveGrade({ preset: 'warm-cinema', ...GRADE_PRESETS['warm-cinema'].grade }));
  assert.match(css, /brightness\(/);
  assert.match(css, /contrast\(/);
  assert.match(css, /saturate\(/);
});

test('relativizeCut & rebaseCut preserve portable relative .cube LUT paths across moved project folders', () => {
  const rootA = 'C:\\Films\\Alpha';
  const rootB = 'D:\\Moved\\Alpha';
  let cut = newCut();
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: `${rootA}\\06-video\\shot1.mp4`, length: 4 }, {
    media: { [`${rootA}\\06-video\\shot1.mp4`]: { seconds: 5, audio: true, video: true } },
  }).cut;
  cut = edit(cut, { command: 'setGrade', id: 'v1', lut: `${rootA}\\media\\cinema.cube`, lutStrength: 0.8 }).cut;

  const rel = relativizeCut(rootA, cut, { platform: 'win32' });
  assert.equal(rel.lanes[0].items[0].grade.lut, 'media/cinema.cube');
  assert.equal(rel.history.undo[1].do.lut, 'media/cinema.cube');

  const rebased = rebaseCut(rootB, rel, { platform: 'win32' });
  assert.equal(rebased.lanes[0].items[0].grade.lut, `${rootB}\\media\\cinema.cube`);
  assert.equal(rebased.history.undo[1].do.lut, `${rootB}\\media\\cinema.cube`);
});

test('cut-tools enforces allowed-folder security, validates .cube files, and busts frame cache on LUT changes', async () => {
  await withTempDir('studio-cut-lut-sec-', async (dir) => {
    const filmDir = path.join(dir, 'film');
    const outsideDir = path.join(dir, 'outside');
    await mkdir(path.join(filmDir, 'media'), { recursive: true });
    await mkdir(outsideDir, { recursive: true });

    const clipPath = path.join(filmDir, 'media', 'clip.mp4');
    const goodLut = path.join(filmDir, 'media', 'warm.cube');
    const badLut = path.join(filmDir, 'media', 'broken.cube');
    const outsideLut = path.join(outsideDir, 'secret.cube');
    await writeFile(clipPath, 'stub');
    await writeFile(goodLut, makeWarmShiftCubeLut());
    await writeFile(badLut, 'LUT_3D_SIZE 2\n0 0 0\n');
    await writeFile(outsideLut, makeWarmShiftCubeLut());

    const tools = createCutTools({
      filmRoot: () => filmDir,
      extraRoots: async () => [],
      info: async () => ({ seconds: 5, audio: false, video: true, still: false }),
      ffmpeg: async () => '',
      fontFile: () => 'font.ttf',
    });

    await tools.run('cut_new', { name: 'grade-sec' });
    await tools.run('cut_edit', { cut: 'grade-sec', edit: { command: 'addItem', lane: 'video', start: 0, path: 'media/clip.mp4', length: 3 } });

    // Agent cannot load a LUT outside the open film folder
    await assert.rejects(
      () => tools.run('cut_edit', { cut: 'grade-sec', edit: { command: 'setGrade', id: 'v1', lut: outsideLut } }),
      /open film|allowed/i,
    );

    // Malformed .cube file is refused before modifying the cut
    await assert.rejects(
      () => tools.run('cut_edit', { cut: 'grade-sec', edit: { command: 'setGrade', id: 'v1', lut: 'media/broken.cube' } }),
      /declares 8 colour entries/i,
    );

    // Valid relative LUT inside the film folder succeeds
    const res = await tools.run('cut_edit', { cut: 'grade-sec', edit: { command: 'setGrade', id: 'v1', lut: 'media/warm.cube', lutStrength: 0.75 } });
    assert.equal(res.ok, true);
    const read = await tools.run('cut_read', { cut: 'grade-sec' });
    assert.equal(read.lanes[0].items[0].grade.lut, path.resolve(goodLut));
    assert.equal(read.lanes[0].items[0].grade.lutStrength, 0.75);
  });
});

test('real FFmpeg verification: colour sliders, .cube 3D LUT (100% & 50% blend), pure letterbox bars & MP4 export', async () => {
  const ffmpegPath = findFfmpeg();
  await withTempDir('studio-cut-grade-ffmpeg-', async (dir) => {
    const grayClip = path.join(dir, 'gray-16x9.mp4');
    const squareClip = path.join(dir, 'gray-square.mp4');
    const lutPath = path.join(dir, "warm O'Neill.cube"); // exercises Windows drive colon + space + apostrophe!
    await writeFile(lutPath, makeWarmShiftCubeLut({ rBoost: 0.35, bCut: 0.45 }));

    // Generate deterministic neutral mid-gray (#808080) test clips
    await runFfmpeg(ffmpegPath, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x808080:s=160x90:r=24:d=1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '10', grayClip]);
    await runFfmpeg(ffmpegPath, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x808080:s=90x90:r=24:d=1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '10', squareClip]);

    const ffmpegRunner = (args, onStdout, opts) => new Promise((resolve, reject) => {
      const child = execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 24, signal: opts?.signal }, (err, _o, stderr) => {
        if (err) reject(new Error(String(stderr || err.message).trim().slice(-600)));
        else resolve(String(stderr || ''));
      });
      if (onStdout) child.stdout.on('data', onStdout);
    });
    const renderTools = { ffmpeg: ffmpegRunner, fontFile: () => 'font.ttf' };
    const m = {
      [grayClip]: { seconds: 1, audio: false, video: true },
      [squareClip]: { seconds: 1, audio: false, video: true },
    };

    const baseCut = edit(newCut({ width: 160, height: 90, fps: 24 }), {
      command: 'addItem', lane: 'video', start: 0, path: grayClip, length: 0.8,
    }, { media: m }).cut;

    // 1. Neutral baseline
    const neutralPng = path.join(dir, 'neutral.png');
    await writeFile(neutralPng, await frameAt(baseCut, 0.2, renderTools));
    const [nr, ng, nb] = await sampleCenterRgb(ffmpegPath, neutralPng);
    assert.ok(Math.abs(nr - 128) <= 6 && Math.abs(ng - 128) <= 6 && Math.abs(nb - 128) <= 6, `expected neutral ~128, got ${nr},${ng},${nb}`);

    // 2. Exposure + warmth sliders
    const warmCut = edit(baseCut, { command: 'setGrade', id: 'v1', exposure: 0.7, temperature: 0.6 }).cut;
    const warmPng = path.join(dir, 'warm.png');
    await writeFile(warmPng, await frameAt(warmCut, 0.2, renderTools));
    const [wr, wg, wb] = await sampleCenterRgb(ffmpegPath, warmPng);
    assert.ok(wr > nr + 25, `warm+exposure should boost red (${wr} vs ${nr})`);
    assert.ok(wr > wb + 20, `warmth should push red strongly above blue (${wr} vs ${wb})`);

    // 3. Real .cube LUT at 100% and 50% strength (also proves Windows drive + apostrophe escaping works!)
    const lutFullCut = edit(baseCut, { command: 'setGrade', id: 'v1', lut: lutPath, lutStrength: 1 }).cut;
    const lutHalfCut = edit(baseCut, { command: 'setGrade', id: 'v1', lut: lutPath, lutStrength: 0.5 }).cut;
    const lutFullPng = path.join(dir, 'lut-full.png');
    const lutHalfPng = path.join(dir, 'lut-half.png');
    await writeFile(lutFullPng, await frameAt(lutFullCut, 0.2, renderTools));
    await writeFile(lutHalfPng, await frameAt(lutHalfCut, 0.2, renderTools));
    const [fr, , fb] = await sampleCenterRgb(ffmpegPath, lutFullPng);
    const [hr, , hb] = await sampleCenterRgb(ffmpegPath, lutHalfPng);
    assert.ok(fr > nr + 40 && fb < nb - 30, `100% LUT should shift R up (${fr}) and B down (${fb}) from (${nr},${nb})`);
    assert.ok(hr > nr + 15 && hr < fr - 15, `50% LUT blend should sit midway on red (${nr} < ${hr} < ${fr})`);
    assert.ok(hb < nb - 10 && hb > fb + 10, `50% LUT blend should sit midway on blue (${fb} < ${hb} < ${nb})`);

    // 4. Letterbox bars stay untouched pure black even when clip has heavy exposure + LUT
    let barCut = edit(newCut({ width: 160, height: 90, fps: 24, background: '#000000' }), {
      command: 'addItem', lane: 'video', start: 0, path: squareClip, length: 0.8,
    }, { media: m }).cut;
    barCut = edit(barCut, { command: 'setGrade', id: 'v1', exposure: 1.5, lut: lutPath, lutStrength: 1 }).cut;
    const barPng = path.join(dir, 'bars.png');
    await writeFile(barPng, await frameAt(barCut, 0.2, renderTools));
    const [barR, barG, barB] = await sampleCenterRgb(ffmpegPath, barPng, { x: 4, y: 45 });
    const [midR] = await sampleCenterRgb(ffmpegPath, barPng, { x: 80, y: 45 });
    assert.deepEqual([barR, barG, barB], [0, 0, 0], 'letterbox bar must stay pure black #000000');
    assert.ok(midR > 200, `graded center pixel should be bright (${midR})`);

    // 5. Real MP4 export with both sliders and .cube LUT completes cleanly
    const mp4Out = path.join(dir, 'graded-export.mp4');
    const exportCutData = edit(baseCut, { command: 'setGrade', id: 'v1', preset: 'warm-cinema', lut: lutPath, lutStrength: 0.65 }).cut;
    await exportCut(exportCutData, mp4Out, () => {}, renderTools, { encoder: 'libx264' });
    const info = await stat(mp4Out);
    assert.ok(info.size > 1000, `expected valid non-empty graded MP4, got ${info.size} bytes`);
  });
});
