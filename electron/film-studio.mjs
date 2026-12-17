import { randomUUID } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { readFilmBoard, updateFilmDetails } from './film-board.mjs';
import { normalizeScenePlan, sceneLimits } from './scene-plan.mjs';
import { characterFromCast, filmAssetList, refreshCharacters } from '../src/film-assets.mjs';
import { atomicWrite, readJsonSafe, withFileQueue } from './safe-fs.mjs';
import { rebaseScene, relativizeScene } from './path-rel.mjs';
import { saveRestorePoint } from './restore-points.mjs';

const idPattern = /^[a-f0-9-]{36}$/i;
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

async function sceneFile(root, sceneId) {
  if (!idPattern.test(sceneId)) throw new Error('Invalid 3D scene link.');
  const base = await realpath(root);
  const folder = join(base, '3d-scenes');
  await mkdir(folder, { recursive: true });
  const rel = relative(fold(base), fold(await realpath(folder)));
  if (rel !== '3d-scenes' || isAbsolute(rel) || rel.startsWith('..' + sep)) throw new Error('Choose a 3D scenes folder inside this film.');
  return join(folder, sceneId + '.scene');
}

async function checkedFile(file) {
  const actual = await realpath(file);
  if (fold(actual) !== fold(file)) throw new Error('The linked plan must be a file inside the film.');
  return actual;
}

function briefFor(board, scene) {
  const shots = board.shots.filter(shot => shot.scene === scene.scene);
  const roster = board.cast.filter(actor => actor.scenes?.includes(scene.scene) || shots.some(shot =>
    shot.speakers?.includes(actor.name) || String(shot.characters || '').toLowerCase().includes(actor.name.toLowerCase())));
  const locationName = shots.find(shot => shot.location)?.location || '';
  const location = board.sets.find(set => set.name === locationName || set.key === locationName);
  const locationReference = scene.places?.[locationName] || scene.places?.[location?.key] || location?.image || '';
  const references = [...new Set([locationReference, ...(scene.pictures || [])].filter(Boolean))];
  const title = scene.title || 'Scene ' + scene.scene;
  const requiredProps = [...new Set([...shots.map(shot => shot.objects).filter(Boolean).flat(), ...(board.objects || [])]
    .map(prop => prop.name || prop))];
  const description = [scene.description, scene.note, location?.description, scene.sceneLook,
    ...Object.entries(scene.setting || {}).filter(([, value]) => value).map(([key, value]) => key + ': ' + value),
    requiredProps.length ? 'Required props: ' + requiredProps.join(', ') : '',
  ].filter(Boolean).join('\n');
  const normalizeFrame = (value) => /close/i.test(value) ? 'close' : /medium/i.test(value) ? 'medium' : 'wide';
  const normalizeMove = (value) => /push|dolly in/i.test(value) ? 'push' : /pan/i.test(value) ? 'pan' : 'static';
  const localGlb = (file) => {
    if (typeof file !== 'string' || !/\.glb$/i.test(file)) return '';
    const path = resolve(board.root, file);
    const rel = relative(board.root, path);
    return rel && !isAbsolute(rel) && !rel.startsWith('..' + sep) ? path : '';
  };
  const plan = normalizeScenePlan({
    title, description, location: location?.name || locationName, style: scene.sceneLook || '',
    characters: roster.slice(0, sceneLimits.characters).map(actor => ({
      ...characterFromCast({ ...actor, model: localGlb(actor.model) }),
    })),
    props: [localGlb(location?.model)].filter(Boolean).map(file => ({ kind: 'glb', name: location.name, file })),
    shots: (shots.length ? shots : [{ id: randomUUID(), title: 'New shot' }]).slice(0, sceneLimits.shots).map(shot => ({
      id: shot.id, title: shot.title, action: shot.action, prompt: [shot.camera, shot.cameraMove].filter(Boolean).join(' · '),
      duration: Math.max(1, Math.min(sceneLimits.duration, Number(shot.duration) || 3)),
      camera: normalizeFrame(shot.camera), movement: normalizeMove(shot.cameraMove),
      approval: shot.steps?.approved ? 'approved' : 'draft',
    })),
  });
  return { plan, references, assets: filmAssetList(board, localGlb), warning: shots.length > sceneLimits.shots || roster.length > sceneLimits.characters
    ? 'This 3D plan starts with up to 12 storyboard shots and 6 cast members. The full scene remains in Films.' : '' };
}

export async function openFilmStudioScene(root, { sceneKey, sceneId } = {}) {
  let board = await readFilmBoard(root);
  const match = scene => sceneId ? scene.studioId === sceneId : scene.scene === sceneKey;
  let scene = board.scenes.find(match);
  if (!scene) throw new Error('That scene is no longer in this film.');
  if (!board.studioId || !scene.studioId) {
    board = await updateFilmDetails(root, { linkStudioScene: scene.scene }, { portable: true });
    scene = board.scenes.find(match);
  }
  const file = await sceneFile(root, scene.studioId);
  let plan;
  try {
    const actual = await checkedFile(file);
    const res = await readJsonSafe(actual, { fallback: null, backup: true });
    if (res.error) throw res.error;
    if (!res.missing && res.data) plan = normalizeScenePlan(rebaseScene(board.root, res.data));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('The linked 3D plan could not be opened. Its file has been kept.');
  }
  const { plan: starter, warning, references, assets } = briefFor(board, scene);
  const link = { filmId: board.studioId, sceneId: scene.studioId, sceneKey: scene.scene, filmName: board.name,
    sceneName: scene.title || 'Scene ' + scene.scene, root: board.root, references, assets };
  if (!plan) return { link, plan: starter, saved: false, warning };
  // A saved 3D scene follows later changes to its cast in Films (pictures, models, names) and keeps its 3D edits.
  const { characters, updated } = refreshCharacters(plan.characters, assets.cast);
  if (!updated.length) return { link, plan, saved: true, warning: '' };
  const refreshed = { ...plan, characters };
  await saveFilmStudioScene(root, link, refreshed);
  return { link, plan: refreshed, saved: true, warning: 'Updated from the film: ' + updated.join(', ') + '.' };
}

/** The open film's cast and sets, for adding to any 3D scene, including a new one that is not in the story. */
export async function filmStudioAssets(root) {
  const board = await readFilmBoard(root);
  const inside = file => { const path = resolve(board.root, file); const rel = relative(board.root, path);
    return rel && !isAbsolute(rel) && !rel.startsWith('..' + sep) ? path : ''; };
  return filmAssetList(board, inside);
}

export async function saveFilmStudioScene(root, link, plan) {
  if (!link || typeof link.sceneId !== 'string' || !idPattern.test(link.sceneId)) {
    throw new Error('That 3D scene is no longer linked to this film.');
  }
  const key = join(resolve(root), '3d-scenes', link.sceneId + '.scene');
  return withFileQueue(key, async () => {
    const board = await readFilmBoard(root);
    if (board.studioId !== link.filmId || !board.scenes.some(scene => scene.studioId === link.sceneId)) {
      throw new Error('That 3D scene is no longer linked to this film.');
    }
    const file = await sceneFile(root, link.sceneId);
    const portable = relativizeScene(board.root, normalizeScenePlan(plan));
    try { await saveRestorePoint(file, { maxSnapshots: 10 }); } catch { /* snapshot failure never blocks saving */ }
    await atomicWrite(file, JSON.stringify(portable, null, 2), { backup: true });
    return true;
  });
}
