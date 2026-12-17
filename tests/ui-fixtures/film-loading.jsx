import MovieEditor from '../../src/MovieEditor.jsx';
import React from 'react';
import { createRoot } from 'react-dom/client';
import FilmBoard from '../../src/FilmBoard.jsx';
import { appleChip, fitJobs, parseWinCards, pcLine, pickGpu } from '../../src/pc-check.mjs';
import '../../src/styles.css';
const board = { name: 'Large film test', root: 'D:/test-film', description: 'Loading fixture', shots: [], scenes: [], cast: [], sets: [], problems: [], counts: {}, steps: {}, look: {}, bible: { characters: {}, locations: {} } };
if (location.search.includes('large')) {
 for (let scene = 1; scene <= 100; scene++) {
  board.scenes.push({ scene: String(scene), title: 'Scene ' + scene, total: 10, seconds: 50 });
  for (let shot = 1; shot <= 10; shot++) board.shots.push({ id: scene + '.' + shot, scene: String(scene), number: scene + '.' + shot, title: 'Shot ' + shot, duration: 5, action: '', characters: '', lines: [], speakers: [], otherStills: [], takes: [], steps: {}, stage: 'story' });
 }
}
// 16 Nov 2026: Story changes and Lines need voices.
if (location.search.includes('stale')) {
 board.shots[1].start = 'D:/test-film/1.2.png'; board.shots[1].stale = { frames: ['action'], fields: ['action'] };
 board.shots[2].lines = [{ speaker: 'Surya', screen: '', line: 'I will.' }]; board.shots[2].speakers = ['Surya'];
 board.cast = [{ key: 'surya', name: 'Surya', scenes: ['1'], voice: { status: 'choosing' } }];
}
// #187: a film with MiniMax H3 (makers.h3) and a close-up of Sky with her sheet, next to a rain shot.
if (location.search.includes('h3')) {
 board.cast = [{ key: 'sky', name: 'Sky', description: 'Young woman, red scarf', image: 'D:/test-film/sky.png', scenes: ['1'], voice: {} }];
 Object.assign(board.shots[0], { title: 'Sky looks up', characters: 'Sky', camera: 'Close-up', location: 'Her room', action: 'Sky looks up and smiles.' });
 Object.assign(board.shots[1], { title: 'Rain run', characters: 'Sky', camera: 'Close-up', location: 'Street', action: 'Sky runs through heavy rain.' });
 board.makers = location.search.includes('h3on') ? { h3: 'on' } : {};
 if (location.search.includes('askh3')) board.shots[0].videoModel = 'h3'; // #255: asks for H3 while it is off
 // #53 (?group): a fight to split, and a talking shot with three people.
 if (location.search.includes('group')) { board.cast.push({ key: 'ravi', name: 'Ravi', description: 'Old man', image: 'D:/test-film/ravi.png', scenes: ['1'], voice: {} }, { key: 'meera', name: 'Meera', description: 'Girl', image: 'D:/test-film/meera.png', scenes: ['1'], voice: {} });
 Object.assign(board.shots[2], { title: 'Bridge fight', characters: 'Sky and Ravi', camera: 'Wide', location: 'Bridge', action: 'Sky and Ravi fight on the bridge. Sky ducks and shoves him back.' });
 Object.assign(board.shots[3], { title: 'All three talk', characters: 'Sky, Ravi and Meera', camera: 'Medium shot', location: 'Kitchen', action: 'They argue.', lines: [{ speaker: 'Sky', screen: 'on screen', line: 'Stop.' }], speakers: ['Sky'], audio: [] }); }
}
// #267 (?h3nobody): shot 1.3 has nobody in it; scene 1 has a place picture, so Auto makes it with H3 from that picture.
if (location.search.includes('h3nobody')) { Object.assign(board.shots[2], { title: 'Empty tunnel', characters: '', camera: 'Wide shot', location: 'Tunnel', action: 'Water drips in the tunnel.' }); board.scenes[0].pictures = ['D:/test-film/tunnel.png']; board.scenes[0].places = {}; }
if (location.search.includes('startonly')) board.shots[1].start = 'D:/test-film/rain-start.png'; // #257: one given start frame
if (location.search.includes('framewarn')) board.shots[0].frameWarning = 'Frame 2, which Studio drew itself without being asked, failed its check (3 people, the card lists 1). It was taken off, and the video is made from the frame before it.'; // #257
if (location.search.includes('character')) board.cast = [{ key: 'keeper', name: 'Keeper', description: 'A keeper', image: 'D:/test-film/keeper.png', scenes: [], voice: {} }];
const undoState = location.search.includes('undo') ? { undo: 1, redo: 0, undoLabel: 'moving a shot', redoLabel: '' } : { undo: 0, redo: 0, undoLabel: '', redoLabel: '' };
// #170 (?mem): the memory check before a video run, with the 14 Nov 2026 numbers (9 GB free, a leftover Python, Claude windows).
const GB = 1024 ** 3;
const memRaw = { totalBytes: 32 * GB, freeBytes: (location.search.includes('memok') ? 20 : 9) * GB, ownPids: [60], pageFile: { drive: 'C:', usedMb: 37 * 1024 }, pageDriveFreeBytes: 1.8 * GB, processes: [
  { pid: 10, name: 'python', command: 'python ComfyUI\\main.py', bytes: 20 * GB }, { pid: 11, name: 'python', command: 'python leftover.py', bytes: 9.8 * GB },
  ...Array.from({ length: 10 }, (_, i) => ({ pid: 20 + i, name: 'claude', bytes: 0.45 * GB })), { pid: 40, name: 'chrome', bytes: 1.5 * GB }, { pid: 60, name: 'AnythingO Studio', bytes: 1 * GB }] };
if (location.search.includes('memvideo')) for (const shot of board.shots) Object.assign(shot, { start: 'D:/test-film/a.png', end: 'D:/test-film/b.png' });
// 17 Nov 2026 (?options): the rest of the film page's options on screen: a recipe with approval stops, Auto makers, a
// picked clip so Finish the film shows, and one talking shot.
if (location.search.includes('options')) {
  board.recipe = 'short-drama'; board.approvals = {}; board.makers = { image: 'auto', video: 'auto' };
  board.cast = [{ key: 'sky', name: 'Sky', description: 'Young woman', image: 'D:/test-film/sky.png', scenes: ['1'], voice: { status: 'picked' } }];
  board.shots[0].picked = 'D:/test-film/1.1.mp4';
  Object.assign(board.shots[2], { title: 'Sky speaks', characters: 'Sky', action: 'Sky turns to the window.', lines: [{ speaker: 'Sky', screen: 'on screen', line: 'Not tonight.' }], speakers: ['Sky'], audio: ['D:/test-film/1.3.wav'] });
  for (const shot of board.shots) shot.layout = [];
}
const optionsDesktop = location.search.includes('options') ? {
  filmExport: async (args) => { (window.exports ||= []).push(args); return { seconds: 5, clips: 1, missing: ['1.2'], file: 'D:/test-film/film.mp4', vertical: !!args.vertical }; },
  filmTimelineExport: async () => { (window.exports ||= []).push({ timeline: true }); return { clips: 1, missing: [], fcpxml: 'D:/test-film/edit/film.fcpxml' }; },
  filmBoardPickMedia: async (kind) => (kind === 'audio' ? 'D:/music/rain song.mp3' : kind === 'layout' ? ['D:/test-film/l1.png', 'D:/test-film/l2.png'] : ''),
  filmMusicPlan: async () => ({ chosen: '' }),
  filmBoardOpen: async (file) => { (window.opened ||= []).push(file); return ''; },
} : {};
// #211: other kinds of computer, through the real rules (src/pc-check.mjs): ?maccard, ?builtin, ?amdcard.
const CARD_GB = 1024 ** 3;
const otherRam = (location.search.includes('maccard') ? 36 : location.search.includes('builtin') ? 8 : 32) * CARD_GB;
const otherCard = location.search.includes('maccard') ? appleChip('Apple M3 Pro', otherRam)
  : location.search.includes('builtin') ? pickGpu({ cards: parseWinCards(JSON.stringify([{ name: 'Intel(R) UHD Graphics 620', bytes: String(CARD_GB) }])) })
    : location.search.includes('card4') ? { name: 'NVIDIA GeForce GTX 1650', totalGb: 4, usedGb: 0, vendor: 'nvidia' }
    : location.search.includes('card8') ? { name: 'NVIDIA GeForce RTX 3060 Ti', totalGb: 8, usedGb: 0, vendor: 'nvidia' }
    : location.search.includes('amdcard') ? pickGpu({ cards: parseWinCards(JSON.stringify([{ name: 'AMD Radeon RX 7800 XT', bytes: String(16 * CARD_GB) }])) }) : null;
const memDesktop = location.search.includes('mem') ? { pcCheck: async () => ({ raw: memRaw, pc: otherCard ? pcLine({ gpu: otherCard, totalBytes: otherRam }) : 'This PC: NVIDIA GeForce RTX 4070 with 12 GB of graphics memory, and 32 GB of RAM.' }), filmOvernightSet: async (state) => { (window.nightStarts ||= []).push(state); return true; }, filmOvernightGet: async () => ({ active: false, report: {} }), filmSceneRun: async () => ({ made: 0, failed: 0 }), filmSceneStop: async () => true, filmJobsCheck: async () => (otherCard ? { comfy: true, gpu: otherCard, jobs: fitJobs([{ key: 'video', job: 'Videos between frames', model: 'Wan 2.2 with RIFE', state: 'ready', detail: '' }, { key: 'picture', job: 'First frames', model: 'Qwen-Image 2.1', state: 'ready', detail: '' }, { key: 'speak', job: 'Voices', model: 'IndexTTS2', state: 'ready', detail: '' }], otherCard) } : location.search.includes('smallcard') ? { comfy: true, jobs: [{ key: 'video', job: 'Videos between frames', model: 'Wan 2.2 with RIFE', state: 'wontfit', detail: "Won't fit this PC: it needs at least 6 GB of graphics memory and this card has 4 GB." }, { key: 'picture', job: 'First frames', model: 'Qwen-Image 2.1', state: 'ready', detail: '', fit: 'Not tested on an 8 GB card (we run it on 12 GB): it may be very slow or stop part way.' }] } : { comfy: true, jobs: [{ key: 'video', job: 'Videos between frames', model: 'Wan 2.2 with RIFE', state: 'ready', detail: '' }] }) } : {};
const desktop = { ...memDesktop, ...optionsDesktop, ...(location.search.includes('acctopen') ? { flowsAccountStatus: async () => ({ open: true, jobs: true }) } : {}), ...(location.search.includes('falkey') ? { pluginStatus: async () => ({ providers: [{ id: 'fal', hasKey: true, installed: true, enabled: true }] }) } : {}), ...(location.search.includes('h3') ? { filmSplitShot: async (id) => { (window.splits ||= []).push(id); return structuredClone(board); }, filmSceneRun: async (...args) => { (window.sceneRuns ||= []).push(args); return { made: 0, failed: 0 }; } } : {}), filmBoardSave: async (notes) => { (window.undoCalls ||= []).push('save'); (window.savedNotes ||= []).push(notes); return true; }, filmBoardUndoState: async () => undoState, filmBoardUndo: async (which) => { (window.undoCalls ||= []).push(which); return { board: structuredClone(board), state: { undo: 0, redo: 1, undoLabel: '', redoLabel: 'moving a shot' }, did: 'Undid moving a shot' }; }, filmBoardUpdateDetails: async (change) => { (window.detailChanges ||= []).push(change); if (change.storyKeep) delete board.shots[1].stale; if (Object.hasOwn(change, 'voiceGate')) board.voiceGate = change.voiceGate; if (change.character) Object.assign(board.cast[0], change.character); if (change.makers) board.makers = { ...board.makers, ...change.makers }; if (change.shape) board.shape = change.shape; if (change.shotDetails) Object.assign(board.shots.find((x) => x.id === change.shotDetails.id), change.shotDetails); if (change.approval) board.approvals = { ...board.approvals, [change.approval.stop]: change.approval.on || undefined }; if (change.shotRoute) Object.assign(board.shots.find((x) => x.id === change.shotRoute.id), { route: change.shotRoute.route, layout: change.shotRoute.layout || [] }); if (change.shotTitle) board.shots.find((x) => x.id === change.shotTitle.id).title = change.shotTitle.title; if (change.moveShot) board.shots.find((x) => x.id === change.moveShot.id).scene = change.moveShot.scene; if (change.removeShot) board.shots = board.shots.filter((x) => x.id !== change.removeShot); return structuredClone(board); }, filmNewCreate: async (files, into, parent) => { (window.created ||= []).push({ files, into, parent }); return { root: 'D:/test-film' }; }, filmH3Drive: async () => (location.search.includes('usb') ? 'The MiniMax H3 model is on E: USB drive. From a slow drive it can stop at the first step: move it to an internal drive (NVMe or SSD) and point ComfyUI at it.' : ''), movieStatus: async () => ({}), executeHttp: async (id, config) => config?.method === 'POST' ? new Promise(resolve => { window.finishWriting = () => resolve({ message: { content: 'SCENE 1: Dawn\nA keeper opens the door.' }, response: 'SCENE 1: Dawn\nA keeper opens the door.' }); }) : ({}), filmBoardRead: () => { window.filmReadCount = (window.filmReadCount || 0) + 1; return new Promise((resolve) => { window.finishFilmLoad = () => resolve(board); }); } };
// #256 (?agent): an agent's make_pictures and studio_status through the Films tab. ?comfyon: ComfyUI answers;
// ?comfyoff: set up in Studio but not running (Studio starts it); otherwise not set up and not running.
if (location.search.includes('agent')) {
  board.cast = [{ key: 'sky', name: 'Sky', description: 'Young woman', scenes: ['1'], voice: {} }];
  const comfyTool = location.search.includes('comfyon') || location.search.includes('comfyoff') ? [{ id: 'c', name: 'ComfyUI', url: 'http://127.0.0.1:8188/', command: 'python.exe', running: location.search.includes('comfyon'), problem: '' }] : [];
  Object.assign(desktop, {
    filmBoardRead: async () => structuredClone(board),
    onAgentCommand: (callback) => { window.agentSend = (command) => callback(command); return () => {}; },
    agentReply: (id, result, problem) => { (window.agentReplies ||= {})[id] = problem ? { problem } : { result }; },
    studioStatus: async () => ({ tools: comfyTool }),
    studioStart: async (id) => { (window.comfyStarts ||= []).push(id); },
    comfyReachable: async () => location.search.includes('comfyon'),
    filmPicturesRun: (only) => { (window.pictureRuns ||= []).push(only ?? null); return new Promise(() => {}); },
  });
}
// #258 (?stills): the stills folder's notices come through onFilmScene; window.stillSend(event) plays one.
if (location.search.includes('stills')) {
  Object.assign(desktop, {
    filmBoardRead: async () => structuredClone(board),
    onFilmScene: (callback) => { window.stillSend = (still) => callback({ refresh: !still.problem, still: { root: 'D:/test-film', ...still } }); return () => {}; },
    filmStillsOpen: async () => { (window.stillsOpened ||= 0); window.stillsOpened += 1; return { folder: 'D:/test-film/stills', problem: '' }; },
    filmStillUndo: async (id) => { (window.stillUndos ||= []).push(id); if (id === 'changed') throw new Error("Shot 1.2's start frame was changed after 1.2.png was put on it, so nothing was undone."); return { board: structuredClone(board), state: { undo: 0, redo: 1, undoLabel: '', redoLabel: 'taking 1.1.png off shot 1.1' }, did: 'Shot 1.1 has its old start frame back.' }; },
  });
}
// ?voices: the person's narrators (voices that fit the story), and a scene's own narrator is kept.
if (location.search.includes('voices')) {
  board.description = 'A mystery: a lantern vanishes from a quiet village at night.';
  const update = desktop.filmBoardUpdateDetails;
  Object.assign(desktop, {
    narrators: async () => ({ narrators: [
      { name: 'Bright', gender: 'f', age: 'young', tones: ['bright', 'playful'], suits: ['kids', 'comedy'], languages: ['en'] },
      { name: 'Low', gender: 'm', age: 'adult', tones: ['deep', 'mysterious', 'calm'], suits: ['mystery', 'horror'], languages: ['en', 'te'] },
    ] }),
    filmBoardUpdateDetails: async (change, ...rest) => { if (change.sceneNarrator) { const scene = board.scenes.find((x) => x.scene === change.sceneNarrator.scene); if (scene) scene.narrator = change.sceneNarrator.narrator; } return update(change, ...rest); },
  });
}
// ?h3agreed: the MiniMax H3 licence was agreed once on this computer (build order item 4). window.h3Agreed counts agreements.
if (location.search.includes('h3agreed')) Object.assign(desktop, { h3Licence: async () => ({ agreed: true }) });
else Object.assign(desktop, { h3Licence: async () => ({ agreed: false }), h3LicenceAgree: async () => { window.h3Agreed = (window.h3Agreed || 0) + 1; return { agreed: true }; } });
if (location.search.includes('options')) window.desktop = desktop; // as the app's preload does: the card's layout button reads it
// 25 Nov 2026 (?switch): the project's film changes (another project opened) while a shot note is still waiting to save.
function SwitchingBoard() {
  const [film, setFilm] = React.useState('D:/test-film');
  window.switchFilm = () => setFilm('D:/other-film');
  return <FilmBoard desktop={desktop} view="shots" linkedProject={film} followProject />;
}
if (location.search.includes('switch')) {
  window.filmCalls = [];
  Object.assign(desktop, {
    filmBoardRead: async (target) => { window.filmCalls.push(`read ${target}`); return structuredClone(board); },
    filmBoardSave: async (notes) => { window.filmCalls.push(`save ${JSON.stringify(notes)}`); return true; },
  });
}
createRoot(document.getElementById('root')).render(location.search.includes('switch') ? <SwitchingBoard /> : location.search.includes('empty') ? <MovieEditor visible onStateChange={state => { window.filmCloseState = state; }} desktop={desktop} /> : location.search.includes('tabs') ? <MovieEditor visible onStateChange={state => { window.filmCloseState = state; }} desktop={desktop} filmProject="D:/test-film" /> : location.search.includes('shell') ? <div className="app film-ui dark"><FilmBoard desktop={desktop} view={location.search.includes('character') ? 'characters' : location.search.includes('large') ? 'shots' : 'story'} linkedProject="D:/test-film" /></div> : <FilmBoard desktop={desktop} view={location.search.includes('character') ? 'characters' : location.search.includes('large') ? 'shots' : 'story'} linkedProject="D:/test-film" />);
