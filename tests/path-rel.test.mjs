import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  STUDIO_SUBFOLDER_MARKERS,
  isUncPath,
  toStoredPath,
  fromStoredPath,
  rebaseFilmDetails,
  relativizeFilmDetails,
  rebaseBoardNotes,
  relativizeBoardNotes,
  rebaseCut,
  relativizeCut,
  rebaseScene,
  relativizeScene,
  rebaseMusic,
  relativizeMusic,
  rebaseSoundLibrary,
  relativizeSoundLibrary,
  rebaseNarrators,
  relativizeNarrators,
  rebaseWorkflow,
  relativizeWorkflow,
} from '../electron/path-rel.mjs';

const makeTemp = async (prefix = 'path-rel-') => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
};

test('toStoredPath converts paths inside root to POSIX relative paths, preserves casing, and keeps external paths absolute', () => {
  const root = 'D:\\O\'Brien\'s Films\\Sky Story';
  assert.equal(
    toStoredPath(root, 'D:\\O\'Brien\'s Films\\Sky Story\\03-stills\\Shot_01.PNG'),
    '03-stills/Shot_01.PNG',
  );
  // Case-insensitive match on Windows drive and folder names while keeping exact filename casing
  assert.equal(
    toStoredPath(root, 'd:\\o\'brien\'s films\\sky story\\media\\Hero\'s Intro.MP4'),
    'media/Hero\'s Intro.MP4',
  );
  // Relative input with backslashes is normalized to POSIX
  assert.equal(toStoredPath(root, 'narrators\\arjun\\calm.wav'), 'narrators/arjun/calm.wav');
  assert.equal(toStoredPath(root, './05-voice/line-1.wav'), '05-voice/line-1.wav');
  // Root itself becomes '.'
  assert.equal(toStoredPath(root, 'd:\\o\'brien\'s films\\sky story\\'), '.');
  // Sibling prefix trap must NOT match root
  assert.equal(
    toStoredPath(root, 'D:\\O\'Brien\'s Films\\Sky Story 2\\03-stills\\shot.png'),
    'D:\\O\'Brien\'s Films\\Sky Story 2\\03-stills\\shot.png',
  );
  // Different drive stays absolute
  assert.equal(
    toStoredPath(root, 'C:\\External Assets\\logo.png'),
    'C:\\External Assets\\logo.png',
  );
  // Empty / nullish returns ''
  assert.equal(toStoredPath(root, ''), '');
  assert.equal(toStoredPath(root, null), '');
});

test('UNC paths are rejected safely without probing the network', () => {
  assert.equal(isUncPath('\\\\server\\share\\clip.mp4'), true);
  assert.equal(isUncPath('//server/share/clip.mp4'), true);
  assert.equal(isUncPath('\\/server\\share\\clip.mp4'), true);
  assert.equal(isUncPath('/\\server/share/clip.mp4'), true);
  assert.equal(isUncPath('\\\\?\\UNC\\server\\share\\clip.mp4'), true);
  assert.equal(isUncPath('\\\\?\\C:\\Users\\demo\\clip.mp4'), false);
  assert.equal(isUncPath('D:\\Films\\clip.mp4'), false);
  assert.equal(isUncPath('/home/user/clip.mp4'), false);

  assert.throws(() => toStoredPath('\\\\server\\share\\film', 'a.png'), /network/i);
  assert.throws(() => toStoredPath('\\/server\\share\\film', 'a.png'), /network/i);
  assert.equal(toStoredPath('D:\\Films\\A', '\\\\server\\share\\clip.mp4'), '');
  assert.equal(toStoredPath('D:\\Films\\A', '/\\server/share/clip.mp4'), '');

  let probed = false;
  const result = fromStoredPath('D:\\Films\\A', '\\\\evil-host\\share\\leak.png', {
    existsSync: () => { probed = true; return true; },
  });
  const mixedResult = fromStoredPath('D:\\Films\\A', '\\/evil-host\\share\\leak.png', {
    existsSync: () => { probed = true; return true; },
  });
  assert.equal(result, '');
  assert.equal(mixedResult, '');
  assert.equal(probed, false, 'UNC path must never trigger existsSync');
  assert.throws(() => fromStoredPath('\\\\server\\share\\film', 'media/a.mp4'), /network/i);
});

test('fromStoredPath resolves relative paths, keeps existing legacy absolutes, and auto-rebases moved folders via Studio markers', async () => {
  const { dir, done } = await makeTemp();
  try {
    const movedRoot = path.join(dir, "O'Brien's Moved Film");
    const markersToTest = [
      '01-story', '02-look', '02-cast', '03-stills', '04-layout',
      '05-voice', '05-music', '05-sound', '06-video', '07-export',
      'media', 'stills', '3d-scenes', 'flows', 'scenes', 'edits', 'outputs', 'narrators',
    ];
    for (const marker of markersToTest) {
      assert.ok(STUDIO_SUBFOLDER_MARKERS.includes(marker), `marker ${marker} exported`);
      const folder = path.join(movedRoot, marker, 'sub');
      await mkdir(folder, { recursive: true });
      const actual = path.join(folder, "clip O'Brien.dat");
      await writeFile(actual, 'ok');

      // (a) Relative stored path resolves under movedRoot
      assert.equal(fromStoredPath(movedRoot, `${marker}/sub/clip O'Brien.dat`), actual);

      // (c) Missing legacy absolute from another drive/PC auto-rebases transparently
      const legacy = `Z:\\Old PC\\Different Name\\${marker}\\sub\\clip O'Brien.dat`;
      assert.equal(fromStoredPath(movedRoot, legacy), actual);
    }

    // (b) Existing legacy absolute path is returned as-is (not hijacked by local folder)
    const externalDir = path.join(dir, 'External Shared', 'media');
    await mkdir(externalDir, { recursive: true });
    const existingExternal = path.join(externalDir, "clip O'Brien.dat");
    await writeFile(existingExternal, 'external');
    assert.equal(fromStoredPath(movedRoot, existingExternal), existingExternal);

    // Ancestor coincidence: C:\flows\OldFilm\03-stills\sub\clip O'Brien.dat still finds 03-stills/sub/...
    const ancestorTrap = "C:\\flows\\OldFilm\\03-stills\\sub\\clip O'Brien.dat";
    assert.equal(
      fromStoredPath(movedRoot, ancestorTrap),
      path.join(movedRoot, '03-stills', 'sub', "clip O'Brien.dat"),
    );

    // Missing legacy absolute that does not exist in movedRoot either stays as stored (so media-health can report missing)
    const trulyMissing = 'Z:\\Gone\\06-video\\never-existed.mp4';
    assert.equal(fromStoredPath(movedRoot, trulyMissing), trulyMissing);

    // Relative path traversal outside root is rejected
    assert.equal(fromStoredPath(movedRoot, '../../outside-secret.txt'), '');
    // Legacy marker with embedded traversal is never resolved outside movedRoot
    const evilLegacy = 'Z:\\Old\\media\\..\\..\\External Shared\\media\\clip O\'Brien.dat';
    assert.equal(fromStoredPath(movedRoot, evilLegacy), evilLegacy);
  } finally {
    await done();
  }
});

test('rebaseFilmDetails and relativizeFilmDetails convert all fields including frameChecks[id].files keys without mutating input', async () => {
  const { dir, done } = await makeTemp();
  try {
    const filmRoot = path.join(dir, "Sky's Film");
    const files = [
      '03-stills/s1-start.png',
      '03-stills/s1-mid.png',
      '03-stills/s1-end.png',
      '06-video/s1-v2.mp4',
      '05-voice/s1-line1.wav',
      '05-voice/meera-ref.wav',
      '02-cast/meera.png',
      '02-look/market.png',
      '04-layout/s1-layout.png',
      '06-video/s1-v2-last.png',
    ];
    for (const rel of files) {
      const full = path.join(filmRoot, ...rel.split('/'));
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, 'x');
    }
    const oldRoot = 'C:\\OldPC\\My Film';
    const old = (rel) => `${oldRoot}\\${rel.replaceAll('/', '\\')}`;
    const externalFile = 'E:\\Outside\\keep-me.png';

    const legacyDetails = {
      filmName: "Sky's Film",
      shotFrames: {
        '1.1': { start: old('03-stills/s1-start.png'), between1: old('03-stills/s1-mid.png'), end: old('03-stills/s1-end.png') },
      },
      shotVideos: { '1.1': old('06-video/s1-v2.mp4') },
      shotVoices: { '1.1': [old('05-voice/s1-line1.wav')] },
      characterVoices: { Meera: old('05-voice/meera-ref.wav') },
      voicePicks: { Meera: { file: old('05-voice/meera-ref.wav'), at: '2026-11-20T00:00:00Z' } },
      characters: {
        meera: {
          name: 'Meera',
          image: old('02-cast/meera.png'),
          voice: { status: 'picked', reference: old('05-voice/meera-ref.wav') },
        },
        guest: { name: 'Guest', image: externalFile },
      },
      scenePictures: { '1': [old('02-look/market.png')] },
      scenePlaces: { '1': { market: old('02-look/market.png') } },
      lastFrames: { '1.1': { video: old('06-video/s1-v2.mp4'), file: old('06-video/s1-v2-last.png') } },
      continuity: { '1.2': { used: { video: old('06-video/s1-v2.mp4'), file: old('06-video/s1-v2-last.png') } } },
      shotRoutes: { '1.1': { route: 'exact', layout: [old('04-layout/s1-layout.png')] } },
      drawnFrames: { '1.1': [old('03-stills/s1-end.png')] },
      frameChecks: {
        '1.1': {
          fails: 0,
          files: {
            [old('03-stills/s1-start.png')]: { ok: true, why: '', note: 'Good' },
            [old('03-stills/s1-end.png')]: { ok: true, kept: true },
          },
        },
      },
    };
    const snapshotBefore = JSON.stringify(legacyDetails);

    // Read-rebase transparently recovers every moved file
    const rebased = rebaseFilmDetails(filmRoot, legacyDetails);
    assert.equal(JSON.stringify(legacyDetails), snapshotBefore, 'input object must not be mutated');
    const resolvedStart = path.join(filmRoot, '03-stills', 's1-start.png');
    const resolvedEnd = path.join(filmRoot, '03-stills', 's1-end.png');
    assert.equal(rebased.shotFrames['1.1'].start, resolvedStart);
    assert.equal(rebased.shotFrames['1.1'].between1, path.join(filmRoot, '03-stills', 's1-mid.png'));
    assert.equal(rebased.shotFrames['1.1'].end, resolvedEnd);
    assert.equal(rebased.shotVideos['1.1'], path.join(filmRoot, '06-video', 's1-v2.mp4'));
    assert.deepEqual(rebased.shotVoices['1.1'], [path.join(filmRoot, '05-voice', 's1-line1.wav')]);
    assert.equal(rebased.characterVoices.Meera, path.join(filmRoot, '05-voice', 'meera-ref.wav'));
    assert.equal(rebased.voicePicks.Meera.file, path.join(filmRoot, '05-voice', 'meera-ref.wav'));
    assert.equal(rebased.characters.meera.image, path.join(filmRoot, '02-cast', 'meera.png'));
    assert.equal(rebased.characters.meera.voice.reference, path.join(filmRoot, '05-voice', 'meera-ref.wav'));
    assert.equal(rebased.characters.guest.image, externalFile);
    assert.deepEqual(rebased.scenePictures['1'], [path.join(filmRoot, '02-look', 'market.png')]);
    assert.equal(rebased.scenePlaces['1'].market, path.join(filmRoot, '02-look', 'market.png'));
    assert.equal(rebased.lastFrames['1.1'].video, path.join(filmRoot, '06-video', 's1-v2.mp4'));
    assert.equal(rebased.lastFrames['1.1'].file, path.join(filmRoot, '06-video', 's1-v2-last.png'));
    assert.equal(rebased.continuity['1.2'].used.file, path.join(filmRoot, '06-video', 's1-v2-last.png'));
    assert.deepEqual(rebased.shotRoutes['1.1'].layout, [path.join(filmRoot, '04-layout', 's1-layout.png')]);
    assert.deepEqual(rebased.drawnFrames['1.1'], [resolvedEnd]);
    assert.deepEqual(Object.keys(rebased.frameChecks['1.1'].files).sort(), [resolvedEnd, resolvedStart].sort());
    assert.equal(rebased.frameChecks['1.1'].files[resolvedStart].note, 'Good');

    // Write-relativize turns internal paths into portable POSIX relative paths (including frameChecks keys)
    const stored = relativizeFilmDetails(filmRoot, rebased);
    assert.equal(stored.shotFrames['1.1'].start, '03-stills/s1-start.png');
    assert.equal(stored.shotVideos['1.1'], '06-video/s1-v2.mp4');
    assert.equal(stored.characters.guest.image, externalFile);
    assert.deepEqual(Object.keys(stored.frameChecks['1.1'].files).sort(), ['03-stills/s1-end.png', '03-stills/s1-start.png']);
    assert.equal(stored.frameChecks['1.1'].files['03-stills/s1-start.png'].ok, true);

    // mode: 'write' option on rebaseFilmDetails behaves identically to relativizeFilmDetails
    assert.deepEqual(rebaseFilmDetails(filmRoot, rebased, { mode: 'write' }), stored);
  } finally {
    await done();
  }
});

test('rebaseBoardNotes, rebaseCut, rebaseScene, rebaseMusic, rebaseSoundLibrary, and rebaseNarrators round-trip cleanly', async () => {
  const { dir, done } = await makeTemp();
  try {
    const filmRoot = path.join(dir, 'Film Move Test');
    const soundRoot = path.join(dir, 'Sound Move Test');
    const filmFiles = [
      '06-video/shot-1.mp4',
      'media/overlay.png',
      '05-music/score-v001.mp3',
      '05-music/raw/score-v001-raw.flac',
      '05-music/scene-1-v001.mp3',
      '02-cast/hero.png',
      '3d-scenes/hero.glb',
      '3d-scenes/hero-orig.glb',
      '3d-scenes/chair.glb',
    ];
    for (const rel of filmFiles) {
      const full = path.join(filmRoot, ...rel.split('/'));
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, 'data');
    }
    const soundFiles = [
      'rain-v001.mp3',
      'like-rain-song-v001/take-A-seed42/rain.mp3',
      'like-rain-song-v001/take-A-seed42/rain_master.wav',
      'like-rain-song-v001/take-A-seed42/rain_master.flac',
      'narrators/arjun-123/calm.wav',
      'narrators/arjun-123/tense.wav',
    ];
    for (const rel of soundFiles) {
      const full = path.join(soundRoot, ...rel.split('/'));
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, 'audio');
    }

    const oldFilm = (rel) => `Z:\\OldDrive\\Film\\${rel.replaceAll('/', '\\')}`;
    const oldSound = (rel) => `Z:\\OldDrive\\Music\\AnythingO Studio\\${rel.replaceAll('/', '\\')}`;

    // 1. Board notes
    const boardNotes = { shots: { '1.1': { mark: 'OK', pick: oldFilm('06-video/shot-1.mp4') } }, scenes: {} };
    const rebasedNotes = rebaseBoardNotes(filmRoot, boardNotes);
    assert.equal(rebasedNotes.shots['1.1'].pick, path.join(filmRoot, '06-video', 'shot-1.mp4'));
    assert.equal(relativizeBoardNotes(filmRoot, rebasedNotes).shots['1.1'].pick, '06-video/shot-1.mp4');

    // 2. Cut (lanes + undo/redo commands + history media keys)
    const legacyCut = {
      version: 1,
      size: { w: 1920, h: 1080 },
      fps: 30,
      lanes: [
        { id: 'video', kind: 'video', items: [{ id: 'v1', start: 0, length: 4, path: oldFilm('06-video/shot-1.mp4') }] },
        { id: 'overlay', kind: 'overlay', items: [{ id: 'o1', start: 1, length: 2, path: oldFilm('media/overlay.png') }] },
      ],
      history: {
        undo: [
          {
            do: { command: 'addSequence', lane: 'video', clips: [{ path: oldFilm('06-video/shot-1.mp4'), length: 4 }] },
            undo: { command: 'restore', lane: 'overlay', item: { id: 'o1', path: oldFilm('media/overlay.png') } },
            media: { [oldFilm('06-video/shot-1.mp4')]: { seconds: 4, video: true, audio: true } },
          },
        ],
        redo: [],
      },
    };
    const rebasedCut = rebaseCut(filmRoot, legacyCut);
    const fullShot = path.join(filmRoot, '06-video', 'shot-1.mp4');
    const fullOverlay = path.join(filmRoot, 'media', 'overlay.png');
    assert.equal(rebasedCut.lanes[0].items[0].path, fullShot);
    assert.equal(rebasedCut.lanes[1].items[0].path, fullOverlay);
    assert.equal(rebasedCut.history.undo[0].do.clips[0].path, fullShot);
    assert.equal(rebasedCut.history.undo[0].undo.item.path, fullOverlay);
    assert.ok(rebasedCut.history.undo[0].media[fullShot]);

    const relCut = relativizeCut(filmRoot, rebasedCut);
    assert.equal(relCut.lanes[0].items[0].path, '06-video/shot-1.mp4');
    assert.equal(relCut.lanes[1].items[0].path, 'media/overlay.png');
    assert.equal(relCut.history.undo[0].do.clips[0].path, '06-video/shot-1.mp4');
    assert.equal(relCut.history.undo[0].undo.item.path, 'media/overlay.png');
    assert.ok(relCut.history.undo[0].media['06-video/shot-1.mp4']);

    // 3. Scene
    const legacyScene = {
      version: 1,
      title: 'Market',
      characters: [{
        name: 'Hero',
        reference: oldFilm('02-cast/hero.png'),
        model: oldFilm('3d-scenes/hero.glb'),
        originalModel: oldFilm('3d-scenes/hero-orig.glb'),
      }],
      props: [{ kind: 'glb', name: 'Chair', file: oldFilm('3d-scenes/chair.glb') }, { kind: 'box', name: 'Box', file: '' }],
      music: { file: oldFilm('05-music/score-v001.mp3'), offset: 0 },
      shots: [{ title: 'Shot 1', duration: 3 }],
    };
    const rebasedScene = rebaseScene(filmRoot, legacyScene);
    assert.equal(rebasedScene.characters[0].reference, path.join(filmRoot, '02-cast', 'hero.png'));
    assert.equal(rebasedScene.characters[0].model, path.join(filmRoot, '3d-scenes', 'hero.glb'));
    assert.equal(rebasedScene.characters[0].originalModel, path.join(filmRoot, '3d-scenes', 'hero-orig.glb'));
    assert.equal(rebasedScene.props[0].file, path.join(filmRoot, '3d-scenes', 'chair.glb'));
    assert.equal(rebasedScene.props[1].file, '');
    assert.equal(rebasedScene.music.file, path.join(filmRoot, '05-music', 'score-v001.mp3'));

    const relScene = relativizeScene(filmRoot, rebasedScene);
    assert.equal(relScene.characters[0].model, '3d-scenes/hero.glb');
    assert.equal(relScene.props[0].file, '3d-scenes/chair.glb');
    assert.equal(relScene.music.file, '05-music/score-v001.mp3');

    // 4. Music
    const legacyMusic = {
      style: 'cinematic',
      chosen: oldFilm('05-music/score-v001.mp3'),
      cues: [{
        id: 'c1',
        file: oldFilm('05-music/score-v001.mp3'),
        raw: oldFilm('05-music/raw/score-v001-raw.flac'),
        parts: [{ scene: '1', file: oldFilm('05-music/scene-1-v001.mp3') }],
      }],
      placed: [{ id: 'p1', file: oldFilm('05-music/scene-1-v001.mp3'), lane: 'sound', time: 0 }],
    };
    const rebasedMusic = rebaseMusic(filmRoot, legacyMusic);
    assert.equal(rebasedMusic.chosen, path.join(filmRoot, '05-music', 'score-v001.mp3'));
    assert.equal(rebasedMusic.cues[0].raw, path.join(filmRoot, '05-music', 'raw', 'score-v001-raw.flac'));
    assert.equal(rebasedMusic.cues[0].parts[0].file, path.join(filmRoot, '05-music', 'scene-1-v001.mp3'));
    assert.equal(rebasedMusic.placed[0].file, path.join(filmRoot, '05-music', 'scene-1-v001.mp3'));
    const relMusic = relativizeMusic(filmRoot, rebasedMusic);
    assert.equal(relMusic.chosen, '05-music/score-v001.mp3');
    assert.equal(relMusic.cues[0].raw, '05-music/raw/score-v001-raw.flac');

    // 5. Sound library (both root-level audio and song subfolders!)
    const legacyLib = {
      items: [
        { id: 'm1', kind: 'music', file: oldSound('rain-v001.mp3') },
        {
          id: 's1',
          kind: 'music',
          file: oldSound('like-rain-song-v001/take-A-seed42/rain.mp3'),
          folder: oldSound('like-rain-song-v001/take-A-seed42'),
          song: {
            wav: oldSound('like-rain-song-v001/take-A-seed42/rain_master.wav'),
            flac: oldSound('like-rain-song-v001/take-A-seed42/rain_master.flac'),
          },
        },
      ],
    };
    const rebasedLib = rebaseSoundLibrary(soundRoot, legacyLib);
    assert.equal(rebasedLib.items[0].file, path.join(soundRoot, 'rain-v001.mp3'));
    assert.equal(rebasedLib.items[1].file, path.join(soundRoot, 'like-rain-song-v001', 'take-A-seed42', 'rain.mp3'));
    assert.equal(rebasedLib.items[1].folder, path.join(soundRoot, 'like-rain-song-v001', 'take-A-seed42'));
    assert.equal(rebasedLib.items[1].song.wav, path.join(soundRoot, 'like-rain-song-v001', 'take-A-seed42', 'rain_master.wav'));
    assert.equal(rebasedLib.items[1].song.flac, path.join(soundRoot, 'like-rain-song-v001', 'take-A-seed42', 'rain_master.flac'));
    const relLib = relativizeSoundLibrary(soundRoot, rebasedLib);
    assert.equal(relLib.items[0].file, 'rain-v001.mp3');
    assert.equal(relLib.items[1].song.wav, 'like-rain-song-v001/take-A-seed42/rain_master.wav');

    // 6. Narrators
    const legacyNarrators = {
      narrators: [{
        id: 'n1',
        name: 'Arjun',
        calm: oldSound('narrators/arjun-123/calm.wav'),
        tense: oldSound('narrators/arjun-123/tense.wav'),
      }],
    };
    const rebasedNarrators = rebaseNarrators(soundRoot, legacyNarrators);
    assert.equal(rebasedNarrators.narrators[0].calm, path.join(soundRoot, 'narrators', 'arjun-123', 'calm.wav'));
    assert.equal(rebasedNarrators.narrators[0].tense, path.join(soundRoot, 'narrators', 'arjun-123', 'tense.wav'));
    const relNarrators = relativizeNarrators(soundRoot, rebasedNarrators);
    assert.equal(relNarrators.narrators[0].calm, 'narrators/arjun-123/calm.wav');
    assert.equal(relNarrators.narrators[0].tense, 'narrators/arjun-123/tense.wav');

    // Array forms of sound library & narrators work cleanly too
    assert.equal(rebaseNarrators(soundRoot, legacyNarrators.narrators)[0].calm, path.join(soundRoot, 'narrators', 'arjun-123', 'calm.wav'));
    assert.equal(relativizeSoundLibrary(soundRoot, rebasedLib.items)[0].file, 'rain-v001.mp3');

    // 7. Cut batch + restoreLane + swapSound history commands & Workflow rebase/relativize
    const complexCut = {
      lanes: [],
      history: {
        undo: [{
          do: { command: 'batch', commands: [{ command: 'swapSound', id: 's1', path: oldFilm('05-music/score-v001.mp3') }] },
          undo: { command: 'restoreLane', lane: { id: 'video-2', items: [{ id: 'v9', path: oldFilm('06-video/shot-1.mp4') }] } },
        }],
        redo: [],
      },
    };
    const rebasedComplexCut = rebaseCut(filmRoot, complexCut);
    assert.equal(rebasedComplexCut.history.undo[0].do.commands[0].path, path.join(filmRoot, '05-music', 'score-v001.mp3'));
    assert.equal(rebasedComplexCut.history.undo[0].undo.lane.items[0].path, path.join(filmRoot, '06-video', 'shot-1.mp4'));
    const relComplexCut = relativizeCut(filmRoot, rebasedComplexCut);
    assert.equal(relComplexCut.history.undo[0].do.commands[0].path, '05-music/score-v001.mp3');
    assert.equal(relComplexCut.history.undo[0].undo.lane.items[0].path, '06-video/shot-1.mp4');

    const wf = {
      name: 'Main',
      filmProject: oldFilm('06-video/shot-1.mp4'),
      nodes: [{
        id: 'n1',
        data: {
          files: [{ name: 'overlay', path: oldFilm('media/overlay.png') }],
          execution: { motionLogo: oldFilm('02-cast/hero.png') },
        },
      }],
    };
    const rebasedWf = rebaseWorkflow(filmRoot, wf);
    assert.equal(rebasedWf.nodes[0].data.files[0].path, path.join(filmRoot, 'media', 'overlay.png'));
    assert.equal(rebasedWf.nodes[0].data.execution.motionLogo, path.join(filmRoot, '02-cast', 'hero.png'));
    const relWf = relativizeWorkflow(filmRoot, rebasedWf);
    assert.equal(relWf.nodes[0].data.files[0].path, 'media/overlay.png');
    assert.equal(relWf.nodes[0].data.execution.motionLogo, '02-cast/hero.png');
  } finally {
    await done();
  }
});
