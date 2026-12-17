import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  biblePlates,
  patchFilmDetails,
  readFilmBoard,
  updateFilmDetails,
} from '../electron/film-board.mjs';
import { makeFilmPictures } from '../electron/film-scene.mjs';
import { filmStudioAssets } from '../electron/film-studio.mjs';
import { rebaseFilmDetails, relativizeFilmDetails } from '../electron/path-rel.mjs';
import { analyzeStorage, pruneUnpickedTakes } from '../electron/storage-manager.mjs';
import { applyChanges, changeLabel, createBoardUndo } from '../src/board-undo.mjs';

const require = createRequire(import.meta.url);

async function makeTempFilm(t, prefix = 'loc-edit-') {
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function writeRel(root, relPath, content = 'x') {
  const full = join(root, relPath);
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, content);
  return full;
}

function fakeComfy() {
  const jobs = [];
  const fetcher = async (url, options) => {
    if (url.endsWith('/prompt')) {
      jobs.push(JSON.parse(options.body).prompt);
      return { ok: true, json: async () => ({ prompt_id: String(jobs.length) }) };
    }
    const id = url.split('/').pop();
    return {
      ok: true,
      json: async () => ({
        [id]: {
          status: { completed: true },
          outputs: { 1: { images: [{ filename: `place-${id}.png`, subfolder: '', type: 'output' }] } },
        },
      }),
    };
  };
  return { jobs, fetcher };
}

test('1. adding a new location persists portable paths and appears in board.sets, board.bible.locations, and filmStudioAssets', async (t) => {
  const root = await makeTempFilm(t);
  await writeRel(root, '01-story/bible.json', JSON.stringify({
    look: { style: 'Moody 35mm cinema' },
    characters: {},
    locations: {},
  }));
  await writeRel(root, '01-story/shots/scene-01/1.1.md', [
    'SHOT: 1.1 — Terrace view',
    'LOCATION: Rooftop Cafe',
    'CHARACTERS: Maya',
    'ACTION: She looks across the skyline.',
    'CAMERA: wide',
    'DURATION: 4',
  ].join('\n'));
  const imgPath = await writeRel(root, '02-look/locations/rooftop.png', 'png');
  const glbPath = await writeRel(root, '04-layout/rooftop.glb', 'glb');

  const board = await updateFilmDetails(root, {
    location: {
      name: 'Rooftop Cafe',
      description: 'Open terrace above the street with iron tables',
      lighting: 'Warm golden sunset',
      notes: 'Keep fairy lights subtle',
      image: imgPath,
      model: glbPath,
    },
  }, { portable: true });

  const rawDetails = JSON.parse(await readFile(join(root, 'flows-film-details.json'), 'utf8'));
  const keys = Object.keys(rawDetails.locations || {});
  assert.equal(keys.length, 1);
  const key = keys[0];
  assert.ok(key.startsWith('location-'));
  assert.equal(rawDetails.locations[key].image, '02-look/locations/rooftop.png');
  assert.equal(rawDetails.locations[key].model, '04-layout/rooftop.glb');

  const reopened = await readFilmBoard(root);
  for (const b of [board, reopened]) {
    const loc = b.sets.find((s) => s.key === key);
    assert.ok(loc, 'new location appears in board.sets');
    assert.equal(loc.name, 'Rooftop Cafe');
    assert.equal(loc.description, 'Open terrace above the street with iron tables');
    assert.equal(loc.lighting, 'Warm golden sunset');
    assert.equal(loc.notes, 'Keep fairy lights subtle');
    assert.equal(loc.image, imgPath);
    assert.equal(loc.model, glbPath);
    assert.deepEqual(loc.scenes, ['1']);
    assert.deepEqual(b.bible.locations[key], {
      name: 'Rooftop Cafe',
      description: 'Open terrace above the street with iron tables',
    });
  }

  const assets = await filmStudioAssets(root);
  const assetSet = assets.sets.find((s) => s.key === key);
  assert.deepEqual(assetSet, {
    key,
    name: 'Rooftop Cafe',
    reference: imgPath,
    description: 'Open terrace above the street with iron tables',
    model: glbPath,
  });
});

test('2. editing an existing bible location updates fields, feeds biblePlates & filmStudioAssets, computes scenes, and clears image/model', async (t) => {
  const root = await makeTempFilm(t);
  const oldImg = await writeRel(root, '02-look/locations/street-old.png', 'old');
  const newImg = await writeRel(root, '02-look/locations/street-new.png', 'new');
  const glbPath = await writeRel(root, '04-layout/street.glb', 'glb');

  await writeRel(root, '01-story/bible.json', JSON.stringify({
    locations: {
      'rainy-street': {
        name: 'Rainy street',
        description: 'Old cobbled road',
        image: '02-look/locations/street-old.png',
      },
    },
  }));
  const card = (n, tTitle, where) => `SHOT: ${n} — ${tTitle}\nLOCATION: ${where}\nCHARACTERS: Alex\nACTION: Walks\nCAMERA: wide\nDURATION: 3\n`;
  await writeRel(root, '01-story/shots/scene-01/1.1.md', card('1.1', 'Arrival', 'Rainy street, near the lamppost'));
  await writeRel(root, '01-story/shots/scene-02/2.1.md', card('2.1', 'Crossing', 'The rainy-street'));
  await writeRel(root, '01-story/shots/scene-03/3.1.md', card('3.1', 'Tram', 'Rainy streetcar depot'));

  let board = await updateFilmDetails(root, {
    location: {
      key: 'rainy-street',
      name: 'Rainy lane',
      description: 'Slick wet cobblestones and brick walls',
      lighting: 'Cool blue sodium lamps',
      notes: 'Keep puddle reflections visible',
      image: newImg,
      model: glbPath,
    },
  }, { portable: true });

  const loc = board.sets.find((s) => s.key === 'rainy-street');
  assert.ok(loc);
  assert.equal(loc.name, 'Rainy lane');
  assert.equal(loc.description, 'Slick wet cobblestones and brick walls');
  assert.equal(loc.lighting, 'Cool blue sodium lamps');
  assert.equal(loc.notes, 'Keep puddle reflections visible');
  assert.equal(loc.image, newImg);
  assert.equal(loc.model, glbPath);
  // Matches both shot 1.1 ("Rainy street" -> matches key rainy-street) and shot 2.1 ("The rainy-street" -> matches key), NOT "Rainy streetcar"
  assert.deepEqual(loc.scenes, ['1', '2']);
  assert.deepEqual(board.bible.locations['rainy-street'], {
    name: 'Rainy lane',
    description: 'Slick wet cobblestones and brick walls',
  });

  // Feeds updated picture into biblePlates() and scene.pictures
  const scene1 = board.scenes.find((s) => s.scene === '1');
  assert.deepEqual(scene1.pictures, [newImg]);
  assert.equal(scene1.places['rainy street'], newImg);
  assert.deepEqual(biblePlates(board.shots, board.sets, '1').pictures, [newImg]);
  assert.notEqual(biblePlates(board.shots, board.sets, '1').pictures[0], oldImg);

  // Feeds filmStudioAssets()
  const assets = await filmStudioAssets(root);
  assert.deepEqual(assets.sets.find((s) => s.key === 'rainy-street'), {
    key: 'rainy-street',
    name: 'Rainy lane',
    reference: newImg,
    description: 'Slick wet cobblestones and brick walls',
    model: glbPath,
  });

  // Clear image and model back to ''
  board = await updateFilmDetails(root, {
    location: {
      key: 'rainy-street',
      name: 'Rainy lane',
      description: 'Slick wet cobblestones and brick walls',
      lighting: 'Cool blue sodium lamps',
      notes: 'Keep puddle reflections visible',
      image: '',
      model: '',
    },
  }, { portable: true });

  const cleared = board.sets.find((s) => s.key === 'rainy-street');
  assert.equal(cleared.image, null);
  assert.equal(cleared.model, '');
  assert.deepEqual(board.scenes.find((s) => s.scene === '1').pictures, []);
  assert.deepEqual(biblePlates(board.shots, board.sets, '1'), { places: {}, pictures: [] });
  assert.deepEqual((await filmStudioAssets(root)).sets.find((s) => s.key === 'rainy-street'), {
    key: 'rainy-street',
    name: 'Rainy lane',
    reference: '',
    description: 'Slick wet cobblestones and brick walls',
    model: '',
  });
});

test('3. change.locationImage updates and clears an existing location picture cleanly', async (t) => {
  const root = await makeTempFilm(t);
  const pic1 = await writeRel(root, '02-look/locations/cafe-1.png', 'p1');
  const pic2 = await writeRel(root, '02-look/locations/cafe-2.png', 'p2');
  const glb = await writeRel(root, '04-layout/cafe.glb', 'glb');

  await writeRel(root, 'flows-storyboard.json', JSON.stringify({
    scenes: [{ scene: '1', title: 'Opening' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Enter', location: 'Corner Cafe', lines: [] }],
    cast: [],
    sets: [{ key: 'cafe', name: 'Corner Cafe', description: 'Warm wood counter', image: pic1, model: glb }],
  }));

  await updateFilmDetails(root, {
    location: { key: 'cafe', name: 'Corner Cafe', description: 'Warm wood counter', lighting: 'Morning sun', notes: 'Chalkboard menu', image: pic1, model: glb },
  }, { portable: true });

  let board = await updateFilmDetails(root, {
    locationImage: { key: 'cafe', file: pic2 },
  }, { portable: true });
  let cafe = board.sets.find((s) => s.key === 'cafe');
  assert.equal(cafe.image, pic2);
  assert.equal(cafe.lighting, 'Morning sun');
  assert.equal(cafe.notes, 'Chalkboard menu');
  assert.equal(cafe.model, glb);

  const raw = JSON.parse(await readFile(join(root, 'flows-film-details.json'), 'utf8'));
  assert.equal(raw.locations.cafe.image, '02-look/locations/cafe-2.png');

  board = await updateFilmDetails(root, {
    locationImage: { key: 'cafe', file: '' },
  }, { portable: true });
  cafe = board.sets.find((s) => s.key === 'cafe');
  assert.equal(cafe.image, null);
  assert.equal(cafe.name, 'Corner Cafe');
  assert.equal(cafe.model, glb);
});

test('4. change.removeLocation hides the location from board.sets and board.bible.locations without deleting files on disk', async (t) => {
  const root = await makeTempFilm(t);
  const pic = await writeRel(root, '02-look/locations/harbor.png', 'img');
  const glb = await writeRel(root, '04-layout/harbor.glb', 'glb');

  await writeRel(root, '01-story/bible.json', JSON.stringify({
    locations: {
      harbor: { name: 'Harbor', description: 'Wooden pier', image: '02-look/locations/harbor.png', model: '04-layout/harbor.glb' },
      station: { name: 'Station', description: 'Old stone hall' },
    },
  }));
  await writeRel(root, '01-story/shots/scene-01/1.1.md', 'SHOT: 1.1 — Pier\nLOCATION: Harbor\nACTION: Boats bob.\nCAMERA: wide\nDURATION: 3\n');

  const board = await updateFilmDetails(root, { removeLocation: 'harbor' }, { portable: true });
  assert.equal(board.sets.some((s) => s.key === 'harbor'), false);
  assert.equal(Object.hasOwn(board.bible.locations, 'harbor'), false);
  assert.ok(board.sets.some((s) => s.key === 'station'));
  assert.ok(board.bible.locations.station);
  assert.deepEqual(board.scenes.find((s) => s.scene === '1').pictures, []);

  assert.equal((await stat(pic)).isFile(), true);
  assert.equal((await stat(glb)).isFile(), true);
});

test('5. undo and redo round-trip restores an edited and deleted location cleanly', async (t) => {
  const root = await makeTempFilm(t);
  const pic1 = await writeRel(root, '02-look/locations/hall-1.png', '1');
  const pic2 = await writeRel(root, '02-look/locations/hall-2.png', '2');

  await writeRel(root, '01-story/bible.json', JSON.stringify({
    locations: {
      hall: { name: 'Main Hall', description: 'Original marble hall', image: '02-look/locations/hall-1.png' },
    },
  }));

  const history = createBoardUndo();
  const track = (label) => (before, after) => history.record(root, before, after, label);

  await updateFilmDetails(root, {
    location: {
      key: 'hall',
      name: 'Grand Hall',
      description: 'Tall vaulted ceiling',
      lighting: 'Chandelier glow',
      notes: 'Echoing footsteps',
      image: pic2,
      model: '',
    },
  }, { portable: true, track: track(changeLabel({ location: {} })) });

  let board = await updateFilmDetails(root, {
    removeLocation: 'hall',
  }, { portable: true, track: track(changeLabel({ removeLocation: 'hall' })) });

  assert.equal(board.sets.length, 0);
  assert.deepEqual(history.state(root), {
    undo: 2,
    redo: 0,
    undoLabel: 'removing a location',
    redoLabel: '',
  });

  // Undo delete
  const undoDelete = history.undo(root);
  board = await patchFilmDetails(root, (d) => applyChanges(d, undoDelete.changes, 'before'), { portable: true });
  assert.equal(board.sets.length, 1);
  assert.equal(board.sets[0].name, 'Grand Hall');
  assert.equal(board.sets[0].image, pic2);

  // Redo delete
  const redoDelete = history.redo(root);
  board = await patchFilmDetails(root, (d) => applyChanges(d, redoDelete.changes, 'after'), { portable: true });
  assert.equal(board.sets.length, 0);

  // Undo delete, then undo edit -> back to original bible state
  board = await patchFilmDetails(root, (d) => applyChanges(d, history.undo(root).changes, 'before'), { portable: true });
  assert.equal(board.sets[0].name, 'Grand Hall');
  board = await patchFilmDetails(root, (d) => applyChanges(d, history.undo(root).changes, 'before'), { portable: true });
  assert.equal(board.sets.length, 1);
  assert.equal(board.sets[0].name, 'Main Hall');
  assert.equal(board.sets[0].description, 'Original marble hall');
  assert.equal(board.sets[0].image, pic1);

  // Redo edit -> edited state again
  board = await patchFilmDetails(root, (d) => applyChanges(d, history.redo(root).changes, 'after'), { portable: true });
  assert.equal(board.sets[0].name, 'Grand Hall');
  assert.equal(board.sets[0].lighting, 'Chandelier glow');
  assert.equal(board.sets[0].image, pic2);
});

test('6. changeLabel returns plain-word labels for location, locationImage, and removeLocation', () => {
  assert.equal(changeLabel({ location: { name: 'Alley' } }), 'a location change');
  assert.equal(changeLabel({ locationImage: { key: 'k', file: 'p.png' } }), 'a location change');
  assert.equal(changeLabel({ removeLocation: 'k' }), 'removing a location');
});

test('7. validation rejects empty name, duplicate name, unknown key, invalid image/model extensions, and UNC paths', async (t) => {
  const root = await makeTempFilm(t);
  const badTxt = await writeRel(root, '02-look/locations/notes.txt', 'not-img');
  await writeRel(root, '01-story/bible.json', JSON.stringify({
    locations: {
      station: { name: 'Train Station', description: 'Platform 2' },
      market: { name: 'Night Market', description: 'Lantern stalls' },
    },
  }));

  await assert.rejects(
    updateFilmDetails(root, { location: { name: '   ' } }),
    /Give the location a name/,
  );
  await assert.rejects(
    updateFilmDetails(root, { location: { name: 'train station' } }),
    /already exists/,
  );
  await assert.rejects(
    updateFilmDetails(root, { location: { key: 'market', name: 'TRAIN STATION' } }),
    /already exists/,
  );
  await assert.rejects(
    updateFilmDetails(root, { location: { key: 'missing-key', name: 'Harbor' } }),
    /could not be found/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationImage: { key: 'missing-key', file: '' } }),
    /could not be found/,
  );
  await assert.rejects(
    updateFilmDetails(root, { removeLocation: 'missing-key' }),
    /could not be found/,
  );
  await assert.rejects(
    updateFilmDetails(root, { location: { name: 'Pier', image: badTxt } }),
    /valid picture/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationImage: { key: 'station', file: badTxt } }),
    /valid picture/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationImage: { key: 'station', file: join(root, '02-look/locations/does-not-exist.png') } }),
    /valid picture/,
  );
  await assert.rejects(
    updateFilmDetails(root, { location: { name: 'Pier', model: join(root, '04-layout/pier.gltf') } }),
    /valid 3D model/,
  );
  await assert.rejects(
    updateFilmDetails(root, { location: { name: 'Pier', image: '\\\\server\\share\\pic.png' } }),
    /Network folders are not supported/,
  );
  await assert.rejects(
    updateFilmDetails(root, { location: { name: 'Pier', model: '//server/share/set.glb' } }),
    /Network folders are not supported/,
  );
  await assert.rejects(
    updateFilmDetails(root, { locationImage: { key: 'station', file: '\\\\server\\share\\pic.png' } }),
    /Network folders are not supported/,
  );
});

test('8. folders source resolves bible.locations image and model via fromStoredPath without double-joining', async (t) => {
  const root = await makeTempFilm(t);
  const legacyImg = await writeRel(root, '02-look/locations/courtyard.png', 'img');
  const legacyModel = await writeRel(root, '04-layout/courtyard.glb', 'glb');
  const relImg = await writeRel(root, '02-look/locations/shed.png', 'img2');
  const relModel = await writeRel(root, '04-layout/shed.glb', 'glb2');

  await writeRel(root, '01-story/bible.json', JSON.stringify({
    locations: {
      courtyard: {
        name: 'Courtyard',
        image: 'Z:\\MovedDrive\\OldFilm\\02-look\\locations\\courtyard.png',
        model: 'Z:\\MovedDrive\\OldFilm\\04-layout\\courtyard.glb',
      },
      shed: {
        name: 'Tool Shed',
        image: '02-look/locations/shed.png',
        model: '04-layout/shed.glb',
      },
      unc: {
        name: 'Unc Safe',
        image: '\\\\server\\share\\bad.png',
        model: '\\\\server\\share\\bad.glb',
      },
    },
  }));

  const board = await readFilmBoard(root);
  const courtyard = board.sets.find((s) => s.key === 'courtyard');
  assert.equal(courtyard.image, legacyImg);
  assert.equal(courtyard.model, legacyModel);

  const shed = board.sets.find((s) => s.key === 'shed');
  assert.equal(shed.image, relImg);
  assert.equal(shed.model, relModel);

  const unc = board.sets.find((s) => s.key === 'unc');
  assert.equal(unc.image, null);
  assert.equal(unc.model, '');
});

test('9. rebaseFilmDetails and relativizeFilmDetails round-trip details.locations image and model', async (t) => {
  const root = await makeTempFilm(t);
  const img = await writeRel(root, '02-look/locations/tower.png', 'img');
  const glb = await writeRel(root, '04-layout/tower.glb', 'glb');

  const input = {
    locations: {
      tower: {
        name: 'Signal Tower',
        description: 'Steel mast',
        lighting: 'Foggy dawn',
        notes: 'Keep guard rail',
        image: img,
        model: glb,
      },
      blank: {
        name: 'Empty',
        image: '',
        model: '',
      },
    },
  };

  const stored = relativizeFilmDetails(root, input);
  assert.equal(stored.locations.tower.image, '02-look/locations/tower.png');
  assert.equal(stored.locations.tower.model, '04-layout/tower.glb');
  assert.equal(stored.locations.blank.image, '');
  assert.equal(stored.locations.blank.model, '');

  const rebased = rebaseFilmDetails(root, stored);
  assert.equal(rebased.locations.tower.image, img);
  assert.equal(rebased.locations.tower.model, glb);

  const movedRebased = rebaseFilmDetails(root, {
    locations: {
      tower: {
        name: 'Signal Tower',
        image: 'D:\\OldPc\\OldProject\\02-look\\locations\\tower.png',
        model: 'D:\\OldPc\\OldProject\\04-layout\\tower.glb',
      },
    },
  });
  assert.equal(movedRebased.locations.tower.image, img);
  assert.equal(movedRebased.locations.tower.model, glb);
});

test('10. storage-manager analyzeStorage and pruneUnpickedTakes protect details.locations image and model', async (t) => {
  const root = await makeTempFilm(t);
  const locImg = await writeRel(root, '03-stills/from-flows/place-alley-v001.png', 'KEPT-LOC-PIC');
  const unusedStill = await writeRel(root, '03-stills/from-flows/place-unused-v001.png', 'UNUSED-PIC');
  const locModel = await writeRel(root, '04-layout/alley.glb', 'KEPT-LOC-GLB');

  await writeRel(root, '01-story/bible.json', JSON.stringify({ look: { style: '35mm' } }));
  await writeRel(root, 'flows-film-details.json', JSON.stringify({
    locations: {
      alley: {
        name: 'Alley',
        image: '03-stills/from-flows/place-alley-v001.png',
        model: '04-layout/alley.glb',
      },
    },
  }, null, 2));

  const analysis = await analyzeStorage({ filmRoot: root });
  const keptPaths = new Set(analysis.projectBreakdown.keptFinals.files.map((f) => f.path));
  const unpickedPaths = new Set(analysis.projectBreakdown.unpickedTakes.files.map((f) => f.path));

  assert.equal(keptPaths.has(locImg), true, 'details.locations.*.image stays in keptFinals');
  assert.equal(keptPaths.has(locModel), true, 'details.locations.*.model stays in keptFinals');
  assert.equal(unpickedPaths.has(locImg), false, 'details.locations.*.image is not marked unpicked');
  assert.equal(unpickedPaths.has(unusedStill), true, 'unreferenced still in 03-stills is unpicked');
  assert.equal(analysis.projectBreakdown.protectedCount, 2, 'protectedCount counts location image and model');

  const pruneResult = await pruneUnpickedTakes([locImg, locModel], {
    filmRoot: root,
    trashFn: async () => { throw new Error('Should never trash protected location files'); },
  });
  assert.equal(pruneResult.removed.length, 0);
  assert.equal(pruneResult.skipped.length, 2);
});

test('11. makeFilmPictures with only=set:<key> generates one picture with placePrompt and saves details.locations[key].image', async (t) => {
  const root = await makeTempFilm(t);
  await writeRel(root, 'flows-storyboard.json', JSON.stringify({
    scenes: [{ scene: '1', title: 'Rain', sceneLook: ' Moody monochrome noir.' }],
    cast: [{ key: 'hero', name: 'Alex', description: 'Grey coat' }],
    sets: [],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Wait', location: 'Old Pier', lines: [] }],
  }));

  const created = await updateFilmDetails(root, {
    location: {
      name: 'Old Pier',
      description: 'Weathered timber planks over dark water',
      lighting: 'Cold sodium lantern glow',
      notes: 'Empty at night',
      image: '',
      model: '',
    },
  }, { portable: true });
  const locKey = created.sets[0].key;

  const comfy = fakeComfy();
  const events = [];
  const save = async (url, file) => { await writeFile(file, url); return file; };

  const res = await makeFilmPictures(root, {
    only: `set:${locKey}`,
    fetcher: comfy.fetcher,
    base: 'http://127.0.0.1:8188',
    pollMs: 1,
    save,
    emit: (e) => events.push(e),
  });

  assert.deepEqual(res, { made: 1, total: 1 });
  assert.equal(comfy.jobs.length, 1, 'generates only the requested location picture');
  const prompt = comfy.jobs[0][6].inputs.prompt;
  assert.match(prompt, /Wide establishing view of Old Pier: Weathered timber planks over dark water/);
  assert.match(prompt, /Cold sodium lantern glow/);
  assert.match(prompt, /Only the place itself, completely empty/);
  assert.ok(events.some((e) => e.making === `set:${locKey}`), 'emits progress event for set:<key>');
  assert.equal(events.at(-1).done, true);

  const after = await readFilmBoard(root);
  const updatedLoc = after.sets.find((s) => s.key === locKey);
  assert.ok(updatedLoc.image && updatedLoc.image.endsWith('.png'));
  assert.equal((await stat(updatedLoc.image)).isFile(), true);
  assert.equal(after.cast.find((c) => c.key === 'hero').image, null, 'cast without images are untouched');

  const rawDetails = JSON.parse(await readFile(join(root, 'flows-film-details.json'), 'utf8'));
  assert.match(rawDetails.locations[locKey].image, /^03-stills\/from-flows\/place-old-pier-v\d+\.png$/);
});

test('12. main.cjs supports model picker, opening set 3D models, and location- keep-picture stem', async (t) => {
  const dir = await makeTempFilm(t, 'loc-main-');
  const filmRoot = join(dir, 'film');
  await mkdir(filmRoot, { recursive: true });
  const extGlb = await writeRel(dir, 'outside/set.glb', 'glb');
  await writeRel(filmRoot, 'flows-storyboard.json', JSON.stringify({
    scenes: [{ scene: '1', title: 'One' }],
    shots: [],
    cast: [],
    sets: [{ key: 'pier', name: 'Pier', model: extGlb }],
  }));

  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      this.webContents.id = 9;
      this.webContents.send = () => {};
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.getURL = () => '';
      this.webContents.session = { setPermissionRequestHandler() {} };
    }
    setMenuBarVisibility() {}
    loadFile() {}
    loadURL() {}
    isDestroyed() { return false; }
    static fromWebContents() { return null; }
  }

  const dialogCalls = [];
  const openedPaths = [];
  const keptPictures = [];
  const fakeElectron = {
    app: { isPackaged: false, getPath: () => dir, setPath() {}, whenReady: () => Promise.resolve(), requestSingleInstanceLock: () => true, on() {}, quit() {} },
    BrowserWindow: FakeWindow,
    ipcMain,
    shell: { openPath: async (p) => { openedPaths.push(p); return ''; }, showItemInFolder() {}, trashItem: async () => {} },
    dialog: {
      showMessageBox: async () => ({ response: 0 }),
      showOpenDialog: async (_owner, opts) => {
        dialogCalls.push(opts);
        return { canceled: false, filePaths: [extGlb] };
      },
      showSaveDialog: async () => ({ canceled: true }),
    },
  };

  const electronDir = fileURLToPath(new URL('../electron', import.meta.url));
  const mainPath = join(electronDir, 'main.cjs');
  const electronRequire = createRequire(mainPath);
  const safeFsMod = await import('../electron/safe-fs.mjs');
  const filmBoardMod = await import('../electron/film-board.mjs');
  const source = readFileSync(mainPath, 'utf8')
    .replaceAll("import('./http.mjs')", 'Promise.resolve({})')
    .replaceAll("import('./scene-plan.mjs')", 'Promise.resolve({})')
    .replaceAll("import('./safe-fs.mjs')", 'Promise.resolve(__safeFs)')
    .replaceAll("import('./film-board.mjs')", 'Promise.resolve(__filmBoard)')
    .replaceAll("import('./film-scene.mjs')", 'Promise.resolve({ writeSceneFlows: async () => [] })')
    .replaceAll("import('./stills-watch.mjs')", 'Promise.resolve({ watchStills: () => ({ stop() {}, look: async () => {} }) })');

  vm.runInNewContext(source, {
    require: (name) => name === 'electron' ? fakeElectron
      : name === './agent-bridge.cjs' ? { createAgentBridge: () => ({ resume: async () => {}, stop() {} }), spareFolder: () => '' }
      : name === './movie-editor.cjs' ? { registerMovieEditor() {} }
      : name === './plugin-catalog.cjs' ? {}
      : name === './plugins.cjs' ? { createPluginStore() {} }
      : name === './chatgpt-account.cjs' ? { createChatGptAccount() {} }
      : name === './google-account.cjs' ? { createGoogleAccount() {} }
      : name === './inline-images.cjs' ? { inlineLocalImages: (b) => b }
      : name === './context-menu.cjs' ? { attachContextMenu() {} }
      : name === './picture-edit.cjs' ? { saveCopy: async (url, file) => { keptPictures.push({ url, file }); return file; } }
      : electronRequire(name),
    __safeFs: safeFsMod,
    __filmBoard: filmBoardMod,
    __dirname: electronDir,
    process, Buffer, setTimeout, clearTimeout, fetch,
  });
  await Promise.resolve();

  await handlers.get('film-board-read')({}, filmRoot);

  const pickedModel = await handlers.get('film-board-pick-media')({ sender: {} }, 'model');
  assert.equal(pickedModel, extGlb);
  assert.equal(dialogCalls[0].title, 'Choose a 3D model (GLB)');
  assert.deepEqual(JSON.parse(JSON.stringify(dialogCalls[0].filters)), [{ name: '3D Models (GLB)', extensions: ['glb'] }]);

  await handlers.get('film-board-open')({}, extGlb);
  assert.deepEqual(openedPaths, [extGlb]);

  const savedLocPic = await handlers.get('film-board-keep-picture')({}, 'http://127.0.0.1:8188/view?filename=loc.png', 'location-pier', 'location');
  assert.match(savedLocPic.replace(/\\/g, '/'), /03-stills\/from-flows\/location-pier-location-pick-001\.png$/);
  assert.equal(keptPictures.length, 1);
});
