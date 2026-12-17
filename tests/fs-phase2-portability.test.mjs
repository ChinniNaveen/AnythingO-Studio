import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readFilmBoard, saveBoardNotes, updateFilmDetails } from '../electron/film-board.mjs';
import { chooseMusic, placeCue, readMusic } from '../electron/film-music.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { openFilmStudioScene, saveFilmStudioScene } from '../electron/film-studio.mjs';
import { addLibraryItem, LIBRARY_FILE, readLibrary } from '../electron/sound-studio.mjs';
import { NARRATORS_FILE, readNarrators, tagNarrator } from '../electron/narrate.mjs';
import { stillsFolder, undoStill, watchStills } from '../electron/stills-watch.mjs';
import { setMadeWith } from '../electron/made-with.mjs';
import { addShot, setShotFrames } from '../electron/agent-shots.mjs';
import { inFolder as pageVideoInFolder } from '../electron/page-video.mjs';

const require = createRequire(import.meta.url);
const studioFoldersMod = require('../electron/studio-folders.cjs');
const recentFilesMod = require('../electron/recent-files.cjs');
const pictureEditMod = require('../electron/picture-edit.cjs');

const makeTemp = async (prefix = 'fs-p2-') => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
};

test('film persistence writes portable POSIX relative paths and survives physically moving/renaming the film folder', async () => {
  const { dir, done } = await makeTemp();
  try {
    const origFilm = path.join(dir, 'Original Film');
    const movedFilm = path.join(dir, "O'Brien's Moved Film");
    await mkdir(path.join(origFilm, '03-stills'), { recursive: true });
    await mkdir(path.join(origFilm, '06-video'), { recursive: true });
    await mkdir(path.join(origFilm, '05-music'), { recursive: true });
    await mkdir(path.join(origFilm, '02-cast'), { recursive: true });
    await mkdir(path.join(origFilm, '07-export'), { recursive: true });
    await mkdir(path.join(origFilm, '3d-scenes'), { recursive: true });

    const startStill = path.join(origFilm, '03-stills', 's1-start.png');
    const clipFile = path.join(origFilm, '06-video', 's1-v2.mp4');
    const musicFile = path.join(origFilm, '05-music', 'theme-v001.mp3');
    const castImg = path.join(origFilm, '02-cast', 'meera.png');
    const glbFile = path.join(origFilm, '3d-scenes', 'chair.glb');
    for (const f of [startStill, clipFile, musicFile, castImg, glbFile]) await writeFile(f, 'data');

    await writeFile(path.join(origFilm, 'flows-storyboard.json'), JSON.stringify({
      scenes: [{ scene: '1', title: 'Opening' }],
      cast: [{ key: 'meera', name: 'Meera', image: '02-cast/meera.png' }],
      shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Arrival', action: 'Meera arrives.', takes: [{ file: '06-video/s1-v2.mp4' }], lines: [] }],
    }, null, 2));

    // Write details with portable: true (including frameChecks[id].files keys)
    await updateFilmDetails(origFilm, { shotFrame: { id: '1.1', kind: 'start', file: startStill } }, { portable: true });
    await updateFilmDetails(origFilm, { frameCheck: { id: '1.1', file: startStill, ok: true, note: 'Sharp' } }, { portable: true });
    await updateFilmDetails(origFilm, { shotVideo: { id: '1.1', file: clipFile } }, { portable: true });
    await saveBoardNotes(origFilm, { shots: { '1.1': { mark: 'OK', pick: clipFile } }, scenes: {} });

    // Raw JSON on disk MUST have portable POSIX relative paths!
    const rawDetails = JSON.parse(await readFile(path.join(origFilm, 'flows-film-details.json'), 'utf8'));
    assert.equal(rawDetails.shotFrames['1.1'].start, '03-stills/s1-start.png');
    assert.equal(rawDetails.shotVideos['1.1'], '06-video/s1-v2.mp4');
    assert.ok(rawDetails.frameChecks['1.1'].files['03-stills/s1-start.png'], 'frameChecks key stored relatively');
    const rawNotes = JSON.parse(await readFile(path.join(origFilm, 'flows-board.json'), 'utf8'));
    assert.equal(rawNotes.shots['1.1'].pick, '06-video/s1-v2.mp4');

    // Music with portable: true
    await writeFile(path.join(origFilm, 'flows-music.json'), JSON.stringify({
      style: 'cinematic',
      chosen: '',
      cues: [{ id: 'c1', target: 'film', title: 'Theme', file: musicFile }],
      placed: [],
    }, null, 2));
    await chooseMusic(origFilm, musicFile, { portable: true });
    await placeCue(origFilm, { file: musicFile, time: 0, lane: 'sound' }, { portable: true });
    const rawMusic = JSON.parse(await readFile(path.join(origFilm, 'flows-music.json'), 'utf8'));
    assert.equal(rawMusic.chosen, '05-music/theme-v001.mp3');
    assert.equal(rawMusic.placed[0].file, '05-music/theme-v001.mp3');

    // Cut with portable: true
    let activeFilm = origFilm;
    const tools = createCutTools({
      filmRoot: () => activeFilm,
      extraRoots: async () => [],
      info: async () => ({ seconds: 5, audio: true, video: true }),
      ffmpeg: async () => '',
      fontFile: () => 'f',
      readBoard: (r) => readFilmBoard(r),
      portable: true,
    });
    await tools.run('cut_new', { name: 'trailer' });
    await tools.run('cut_edit', { cut: 'trailer', edit: { command: 'addItem', lane: 'video', start: 0, path: clipFile, length: 4 } });
    const rawCut = JSON.parse(await readFile(path.join(origFilm, '07-export', 'trailer.cut.json'), 'utf8'));
    assert.equal(rawCut.lanes[0].items[0].path, '06-video/s1-v2.mp4');

    // Linked 3D scene writes relative paths
    const opened3d = await openFilmStudioScene(origFilm, { sceneKey: '1' });
    await saveFilmStudioScene(origFilm, opened3d.link, {
      ...opened3d.plan,
      props: [{ kind: 'glb', name: 'Chair', file: glbFile, x: 0, y: 0 }],
      music: { file: musicFile, offset: 0 },
    });
    const rawScene = JSON.parse(await readFile(path.join(origFilm, '3d-scenes', `${opened3d.link.sceneId}.scene`), 'utf8'));
    assert.equal(rawScene.props[0].file, '3d-scenes/chair.glb');
    assert.equal(rawScene.music.file, '05-music/theme-v001.mp3');

    // Now PHYSICALLY MOVE the entire film folder to a brand-new name & location!
    await rename(origFilm, movedFilm);
    activeFilm = movedFilm;

    // Every reader transparently resolves paths to movedFilm!
    const movedBoard = await readFilmBoard(movedFilm);
    const shot = movedBoard.shots.find((s) => s.id === '1.1');
    const expectedStill = path.join(movedFilm, '03-stills', 's1-start.png');
    const expectedClip = path.join(movedFilm, '06-video', 's1-v2.mp4');
    assert.equal(shot.start, expectedStill);
    assert.equal(shot.picked, expectedClip);
    assert.equal(shot.checks[expectedStill]?.note, 'Sharp');

    const movedMusic = await readMusic(movedFilm);
    assert.equal(movedMusic.chosen, path.join(movedFilm, '05-music', 'theme-v001.mp3'));
    assert.equal(movedMusic.placed[0].file, path.join(movedFilm, '05-music', 'theme-v001.mp3'));

    const movedCut = await tools.person('cut_get', { cut: 'trailer' });
    assert.equal(movedCut.data.lanes[0].items[0].path, expectedClip);

    const moved3d = await openFilmStudioScene(movedFilm, { sceneId: opened3d.link.sceneId });
    assert.equal(moved3d.plan.props[0].file, path.join(movedFilm, '3d-scenes', 'chair.glb'));
    assert.equal(moved3d.plan.music.file, path.join(movedFilm, '05-music', 'theme-v001.mp3'));

    // Stills watch + undoStill work cleanly on moved film even with relative details on disk!
    const stDir = await stillsFolder(movedFilm);
    const stillDrop = path.join(stDir, '1.1.png');
    await writeFile(stillDrop, 'new-still');
    const events = [];
    const watcher = watchStills(movedFilm, {
      every: 1e9,
      readBoard: () => readFilmBoard(movedFilm),
      apply: async ({ shot: s, kind, file }) => {
        const before = s.start || '';
        await updateFilmDetails(movedFilm, { shotFrame: { id: s.id, kind, file } }, { portable: true });
        return { before };
      },
      say: (e) => events.push(e),
      now: () => Date.now() + 10_000,
    });
    await watcher.look();
    watcher.stop();
    assert.equal(events.length, 1);
    const undone = await undoStill(movedFilm, events[0]);
    assert.equal(undone.board.shots.find((s) => s.id === '1.1').start, expectedStill);
  } finally {
    await done();
  }
});

test('sound library and narrators store relative paths and survive moving the Sound folder', async () => {
  const { dir, done } = await makeTemp();
  try {
    const origSound = path.join(dir, 'Old Sound');
    const movedSound = path.join(dir, 'Moved Sound Folder');
    await mkdir(path.join(origSound, 'narrators', 'arjun-1'), { recursive: true });
    const track = path.join(origSound, 'rain-v001.mp3');
    const calm = path.join(origSound, 'narrators', 'arjun-1', 'calm.wav');
    await writeFile(track, 'mp3');
    await writeFile(calm, 'wav');

    await addLibraryItem(origSound, { id: 'm1', kind: 'music', name: 'Rain', file: track });
    await writeFile(path.join(origSound, NARRATORS_FILE), JSON.stringify({
      narrators: [{ id: 'n1', name: 'Arjun', gender: 'm', calm, tense: '' }],
    }, null, 2));
    await tagNarrator(origSound, 'Arjun', { tones: ['warm'] });

    // Stored relatively on disk
    const rawLib = JSON.parse(await readFile(path.join(origSound, LIBRARY_FILE), 'utf8'));
    assert.equal(rawLib.items[0].file, 'rain-v001.mp3');
    const rawNarr = JSON.parse(await readFile(path.join(origSound, NARRATORS_FILE), 'utf8'));
    assert.equal(rawNarr.narrators[0].calm, 'narrators/arjun-1/calm.wav');

    // Move sound folder -> zero missing items!
    await rename(origSound, movedSound);
    const lib = await readLibrary(movedSound);
    assert.equal(lib.items[0].missing, false);
    assert.equal(lib.items[0].file, path.join(movedSound, 'rain-v001.mp3'));
    const narr = await readNarrators(movedSound);
    assert.equal(narr.narrators[0].missing, false);
    assert.equal(narr.narrators[0].calm, path.join(movedSound, 'narrators', 'arjun-1', 'calm.wav'));
  } finally {
    await done();
  }
});

test('studio-folders v2 supports PICTURES, VIDEOS, atomic folders.json overrides, reload, and UNC rejection', async () => {
  const { dir, done } = await makeTemp();
  try {
    assert.ok(Array.isArray(studioFoldersMod.PICTURES) && studioFoldersMod.PICTURES.length >= 1);
    assert.ok(Array.isArray(studioFoldersMod.VIDEOS) && studioFoldersMod.VIDEOS.length >= 1);
    assert.ok(typeof studioFoldersMod.writeFolderOverrides === 'function');

    const settings = path.join(dir, 'settings');
    const docs = path.join(dir, 'Docs');
    const music = path.join(dir, 'Music');
    const pics = path.join(dir, 'Pics');
    const vids = path.join(dir, 'Vids');
    await mkdir(settings, { recursive: true });

    const f = studioFoldersMod.studioFolders({ settings, documents: docs, music, pictures: pics, videos: vids });
    assert.equal(f.pictures('pictures'), path.join(pics, 'AnythingO Studio'));
    assert.equal(f.videos('videos'), path.join(vids, 'AnythingO Studio'));

    const customProjects = path.join(dir, 'Custom Projects');
    const customVideos = path.join(dir, 'Custom Videos');
    await studioFoldersMod.writeFolderOverrides(f.in('defaultFolders'), { projects: customProjects, videos: customVideos });
    f.reload();
    assert.equal(f.documents('projects'), customProjects);
    assert.equal(f.videos('videos'), customVideos);
    // Un-overridden roots stay at default
    assert.equal(f.documents('films'), path.join(docs, 'AnythingO Studio Films'));

    // UNC override is rejected
    await assert.rejects(() => studioFoldersMod.writeFolderOverrides(f.in('defaultFolders'), { projects: '\\\\server\\share\\proj' }), /network/i);
  } finally {
    await done();
  }
});

test('recent-files v2 stores typed entries, strips project/film/scene suffixes, reads legacy string lists, and supports relocate()', async () => {
  const { dir, done } = await makeTemp();
  try {
    const store = path.join(dir, 'recent-files.json');
    const proj = path.join(dir, 'Space Opera.anythingo');
    const film = path.join(dir, 'Neon Rain.films');
    const scene = path.join(dir, 'Courtyard.scene');
    const movedScene = path.join(dir, 'Courtyard Moved.scene');
    await writeFile(proj, '{}');
    await writeFile(film, '{}');
    await writeFile(movedScene, '{}');

    // Seed legacy string-array format to prove backward compatibility
    await writeFile(store, JSON.stringify([proj, film, scene]));

    const r = recentFilesMod.recentFiles(store);
    const items = r.items();
    assert.deepEqual(
      items.map((i) => [i.name, i.kind, i.missing]),
      [
        ['Space Opera', 'project', false],
        ['Neon Rain', 'film', false],
        ['Courtyard', 'scene', true],
      ],
    );

    // Relocate updates the missing entry in-place to the new location without losing the list
    assert.equal(typeof r.relocate, 'function');
    r.relocate(scene, movedScene);
    const after = recentFilesMod.recentFiles(store).items();
    const relocated = after.find((i) => i.path === path.resolve(movedScene));
    assert.ok(relocated, 'relocated entry present');
    assert.equal(relocated.name, 'Courtyard Moved');
    assert.equal(relocated.kind, 'scene');
    assert.equal(relocated.missing, false);
    assert.ok(relocated.lastOpened, 'persisted rich object has lastOpened');
  } finally {
    await done();
  }
});

test('undoStill and live film writers keep portable relative POSIX paths on disk (never clobbering back to absolute)', async () => {
  const { dir, done } = await makeTemp('fs-p2-writers-');
  try {
    const film = path.join(dir, 'Portable Film');
    await mkdir(path.join(film, '03-stills'), { recursive: true });
    const startStill = path.join(film, '03-stills', 's1-start.png');
    const endStill = path.join(film, '03-stills', 's1-end.png');
    await writeFile(startStill, 'png1');
    await writeFile(endStill, 'png2');
    await writeFile(path.join(film, 'flows-storyboard.json'), JSON.stringify({
      scenes: [{ scene: '1', title: 'Opening' }],
      cast: [],
      shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Walk', action: 'Walk.', lines: [] }],
    }, null, 2));

    // Seed portable relative frame
    await updateFilmDetails(film, { shotFrame: { id: '1.1', kind: 'start', file: startStill } }, { portable: true });

    // Live writer 1: openFilmStudioScene links scene & writes details
    await openFilmStudioScene(film, { sceneKey: '1' });
    let raw = JSON.parse(await readFile(path.join(film, 'flows-film-details.json'), 'utf8'));
    assert.equal(raw.shotFrames['1.1'].start, '03-stills/s1-start.png', 'openFilmStudioScene preserves relative paths');

    // Live writer 2: setMadeWith updates makers
    await setMadeWith(film, { picture: 'fast' });
    raw = JSON.parse(await readFile(path.join(film, 'flows-film-details.json'), 'utf8'));
    assert.equal(raw.shotFrames['1.1'].start, '03-stills/s1-start.png', 'setMadeWith preserves relative paths');

    // Live writer 3: agent-shots with { portable: true }
    await setShotFrames(film, { id: '1.1', end: endStill }, { portable: true });
    await addShot(film, { scene: '1', title: 'Turn', action: 'Turns.' }, { portable: true });
    raw = JSON.parse(await readFile(path.join(film, 'flows-film-details.json'), 'utf8'));
    assert.equal(raw.shotFrames['1.1'].start, '03-stills/s1-start.png', 'agent-shots preserves start relative path');
    assert.equal(raw.shotFrames['1.1'].end, '03-stills/s1-end.png', 'agent-shots stores end relative path');

    // Live writer 4: watchStills + undoStill preserves relative paths on disk
    const stDir = await stillsFolder(film);
    const drop = path.join(stDir, '1.1.png');
    await writeFile(drop, 'new-still');
    const events = [];
    const w = watchStills(film, {
      every: 1e9,
      readBoard: () => readFilmBoard(film),
      apply: async ({ shot, kind, file }) => {
        const before = shot.start || '';
        await updateFilmDetails(film, { shotFrame: { id: shot.id, kind, file } }, { portable: true });
        return { before };
      },
      say: (e) => events.push(e),
      now: () => Date.now() + 10_000,
    });
    await w.look();
    w.stop();
    assert.equal(events.length, 1);
    await undoStill(film, events[0]);
    raw = JSON.parse(await readFile(path.join(film, 'flows-film-details.json'), 'utf8'));
    assert.equal(raw.shotFrames['1.1'].start, '03-stills/s1-start.png', 'undoStill writes back relative POSIX path');

    // Windows case-insensitivity for inFolder in picture-edit.cjs and page-video.mjs
    if (process.platform === 'win32') {
      const upperFolder = film.toUpperCase();
      const lowerFile = path.join(film.toLowerCase(), '03-stills', 's1-start.png');
      assert.equal(pictureEditMod.inFolder(lowerFile, upperFolder), true);
      assert.equal(pageVideoInFolder(lowerFile, upperFolder), true);
    }
  } finally {
    await done();
  }
});
