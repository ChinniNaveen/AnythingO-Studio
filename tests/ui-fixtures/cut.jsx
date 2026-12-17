// The Editor tab (Studio Cut, #94) with a stand-in desktop: the real cut model in memory, a drawn frame instead of
// ffmpeg. ?nofilm opens it with no film. window.cutCalls lists every call; window.agentEdit(command) is an agent's edit.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/styles.css';
import StudioPage from '../../src/StudioPage.jsx';
import { edit, itemsAt, newCut, redo, undo } from '../../src/cut-model.mjs';
import { gradeCssFilter } from '../../src/cut-color.mjs';
import { buildEntriesFromBoard, buildEntriesFromMediaFiles, buildEntriesFromTimings, searchFootageIndex } from '../../src/cut-footage-search.mjs';
import { thumbSize, thumbWords } from '../../src/cut-thumb.mjs';

const noFilm = location.search.includes('nofilm');
const hybridMode = location.search.includes('hybrid');
let root = 'D:/films/Bridge'; let filmName = 'Bridge';
let shots = (hybridMode
  ? [
      ['1.1', 'Arrival', 'arrival-4s.mp4', { location: 'Old Iron Bridge', characters: 'Asha', lighting: 'Storm twilight rain', action: 'Asha steps onto the wet iron bridge beneath flickering streetlights.', note: 'Hero opening wide establishing shot.' }],
      ['1.2', 'The lamp', 'lamp.mp4', { location: 'Bridge Lantern Post', characters: 'Asha', lighting: 'Warm amber glow', action: 'Close-up of the brass lantern swaying in the rain.', dialogue: 'Asha: "Keep the lantern lit until midnight."' }],
      ['1.3', 'Walking off', 'walk.mp4', { location: 'Foggy Riverside Road', characters: 'Asha, Vikram', lighting: 'Blue hour mist', action: 'Asha walks off into the mist while Vikram watches from the ridge.' }],
    ]
  : [
      ['1.1', 'Arrival', 'arrival.mp4', { location: 'Old Iron Bridge', characters: 'Asha', lighting: 'Storm twilight rain', action: 'Asha steps onto the wet iron bridge beneath flickering streetlights.', note: 'Hero opening wide establishing shot.' }],
      ['1.2', 'The lamp', 'lamp.mp4', { location: 'Bridge Lantern Post', characters: 'Asha', lighting: 'Warm amber glow', action: 'Close-up of the brass lantern swaying in the rain.', dialogue: 'Asha: "Keep the lantern lit until midnight."' }],
      ['1.3', 'Walking off', 'walk.mp4', { location: 'Foggy Riverside Road', characters: 'Asha, Vikram', lighting: 'Blue hour mist', action: 'Asha walks off into the mist while Vikram watches from the ridge.' }],
    ]
).map(([number, title, f, meta]) => ({ number, title, ...meta, file: `${root}/06-video/${f}`, picked: true, chosen: `${root}/06-video/${f}`, takes: [{ file: `${root}/06-video/${f}`, name: f }], skip: false }));
const fixtureMediaFiles = () => (noFilm ? [] : [`${root}/media/asha-narration.mp3`, `${root}/media/night-theme.mp3`]);
const fixtureTimings = () => ({
  segments: [
    {
      text: 'The bridge was the last thing standing when the lights went out.',
      start: 0.0,
      end: 4.6,
      words: [
        { word: 'The', start: 0.0, end: 0.25 },
        { word: 'bridge', start: 0.25, end: 0.65 },
        { word: 'was', start: 0.65, end: 0.9 },
        { word: 'the', start: 0.9, end: 1.1 },
        { word: 'last', start: 1.1, end: 1.45 },
        { word: 'thing', start: 1.45, end: 1.8 },
        { word: 'standing', start: 1.8, end: 2.35 },
        { word: 'when', start: 2.45, end: 2.75 },
        { word: 'the', start: 2.75, end: 2.95 },
        { word: 'lights', start: 2.95, end: 3.45 },
        { word: 'went', start: 3.45, end: 3.9 },
        { word: 'out.', start: 3.9, end: 4.55 },
      ],
    },
  ],
});
// Shot 1.2 was re-made: an older take of it, lamp-take1.mp4, is also kept.
shots[1].takes.push({ file: `${root}/06-video/lamp-take1.mp4`, name: 'lamp-take1.mp4' });
// The board picks another take of a shot (its tile's "Use this take").
window.pickOnBoard = (number, name) => { const s = shots.find((x) => x.number === number); s.chosen = s.file = `${root}/06-video/${name}`; };
const media = (file) => (/\.webm$/.test(file) ? { seconds: 57, audio: false, video: true, still: false, alpha: true, codec: 'vp9' } // #301: a drawn animation
  : /narration-6s/.test(file) ? { seconds: 6, audio: true, video: false, still: false }
  : /arrival-4s/.test(file) ? { seconds: 4, audio: false, video: true, still: false }
  : { seconds: /extra/.test(file) ? 4 : 5, audio: true, video: !/\.mp3$/.test(file), still: /\.png$/.test(file) });
const cuts = new Map(); let clock = 1000; const jobs = new Map();
window.cutCalls = [];
const save = (file, data) => { cuts.set(file, { data, changed: ++clock }); };
const fileOf = (ref) => (String(ref).includes('/') ? ref : `${noFilm ? 'C:/Users/me/Documents/AnythingO Studio Cuts' : `${root}/07-export`}/${ref}.cut.json`);
const paths = (c) => (c.command === 'batch' ? c.commands.flatMap(paths) : c.clips ? c.clips.map((x) => x.path) : c.path ? [c.path] : []);
const mediaFor = (c) => Object.fromEntries(paths(c).map((p) => [p, media(p)]));
const name = (file) => file.split('/').pop().replace(/\.cut\.json$/, '');
function picture(cut, t) {
  const canvas = document.createElement('canvas'); canvas.width = cut.size.w / 8; canvas.height = cut.size.h / 8;
  const g = canvas.getContext('2d'); g.fillStyle = cut.background; g.fillRect(0, 0, canvas.width, canvas.height);
  for (const item of itemsAt(cut, t).flatMap((l) => l.items)) {
    if (item.path) {
      g.save();
      const filter = gradeCssFilter(item.grade);
      if (filter) g.filter = filter;
      const n = Number(item.id.replace(/\D/g, ''));
      const grad = g.createLinearGradient(0, 0, canvas.width, canvas.height);
      const palettes = [['#4b6b88', '#b87654'], ['#3c7a62', '#c8a968'], ['#4b4f8c', '#986c82'], ['#7e6e48', '#52787d']];
      const [c1, c2] = palettes[n % 4];
      grad.addColorStop(0, c1); grad.addColorStop(1, c2);
      g.fillStyle = grad; g.fillRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = 'rgba(240, 232, 220, 0.35)';
      g.beginPath(); g.arc(canvas.width * 0.68, canvas.height * 0.38, canvas.height * 0.22, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    if (item.text) { g.fillStyle = item.style?.colour || '#fff'; g.font = `${Math.round(canvas.height * (item.style?.size || 0.06))}px sans-serif`; g.textAlign = 'center'; g.fillText(item.text, canvas.width * (item.style?.x ?? 0.5), canvas.height * (item.style?.y ?? 0.5)); }
  }
  return canvas.toDataURL('image/png').split(',')[1];
}
const tools = {
  cut_film: () => (noFilm ? { root: '', name: '', shots: [] } : { root, name: filmName, shots }),
  cut_search_footage: (a) => {
    const boardEntries = noFilm ? [] : buildEntriesFromBoard({ shots });
    const files = noFilm ? [] : [...shots.map((s) => ({ file: s.file, shotNumber: s.number, duration: 5 })), ...fixtureMediaFiles()];
    const mediaEntries = buildEntriesFromMediaFiles(files);
    const narrationEntries = noFilm ? [] : buildEntriesFromTimings(`${root}/media/asha-narration.mp3`, fixtureTimings(), { mediaKind: 'sound' });
    const entries = [...boardEntries, ...mediaEntries, ...narrationEntries];
    const res = searchFootageIndex(entries, { query: a.query, kind: a.kind || 'all', limit: a.limit || 12 });
    return { ...res, indexedFiles: files.length, indexedEntries: entries.length };
  },
  cut_list: () => ({ cuts: [...cuts.entries()].map(([file, c]) => ({ cut: name(file), file, size: `${c.data.size.w}x${c.data.size.h}`, changed: new Date(c.changed).toISOString() })) }),
  cut_new: (a) => { const file = fileOf(a.name); if (cuts.has(file)) throw new Error(`There is already a cut called ${a.name}.`); save(file, newCut(a.vertical ? { width: 1080, height: 1920 } : {})); return { cut: a.name, file }; },
  cut_from_film: (a) => {
    const made = tools.cut_new({ name: a.name || filmName });
    if (hybridMode) {
      tools.cut_edit({
        cut: made.file,
        edit: {
          command: 'batch',
          commands: [
            { command: 'addItem', lane: 'video', start: 0, path: shots[0].file, length: 4 },
            { command: 'addItem', lane: 'dialogue', start: 0, path: `${root}/media/narration-6s.wav`, length: 6, follows: 'v1' },
            {
              command: 'addItem',
              lane: 'caption',
              start: 0,
              length: 6,
              text: 'The bridge stood against the storm tonight.',
              highlight: { colour: '#FFD400', times: [0, 0.8, 1.6, 2.5, 3.3, 4.1, 5.0] },
            },
          ],
        },
      });
      return made;
    }
    tools.cut_edit({ cut: made.file, edit: { command: 'addSequence', clips: shots.map((s) => ({ path: s.file })) } });
    return made;
  },
  cut_timings: (a) => {
    const p = String(a?.path || '');
    if (p.includes('narration-6s')) {
      return {
        found: true,
        path: `${root}/media/narration-6s.timings.json`,
        timings: {
          version: 1,
          timingSource: 'voxcpm2-layer21',
          probeLayer: 21,
          totalSeconds: 6.0,
          segments: [{
            index: 0,
            text: 'The bridge stood against the storm tonight.',
            start: 0,
            end: 6.0,
            duration: 6.0,
            pauseAfter: 0,
            words: [
              { word: 'The', offset: 0, start: 0, end: 0.8 },
              { word: 'bridge', offset: 0.8, start: 0.8, end: 1.6 },
              { word: 'stood', offset: 1.6, start: 1.6, end: 2.5 },
              { word: 'against', offset: 2.5, start: 2.5, end: 3.3 },
              { word: 'the', offset: 3.3, start: 3.3, end: 4.1 },
              { word: 'storm', offset: 4.1, start: 4.1, end: 5.0 },
              { word: 'tonight.', offset: 5.0, start: 5.0, end: 6.0 },
            ],
          }],
        },
      };
    }
    if (p.includes('asha-narration')) return { found: true, path: `${root}/media/asha-narration.timings.json`, timings: fixtureTimings() };
    return { found: false, path: '', timings: null };
  },
  cut_get: (a) => { const file = fileOf(a.cut); const c = cuts.get(file); if (!c) throw new Error('There is no such cut.'); return { cut: name(file), file, data: structuredClone(c.data), changed: c.changed }; },
  cut_changed: (a) => ({ changed: cuts.get(fileOf(a.cut))?.changed || 0 }),
  cut_edit: (a) => { const file = fileOf(a.cut); const placed = []; save(file, edit(cuts.get(file).data, a.edit, { media: mediaFor(a.edit), placed }).cut); return { done: true, ...(placed.length ? { placed } : {}) }; },
  cut_undo: (a) => { const file = fileOf(a.cut); save(file, undo(cuts.get(file).data).cut); return {}; },
  cut_redo: (a) => { const file = fileOf(a.cut); save(file, redo(cuts.get(file).data).cut); return {}; },
  // Build order item 4: the thumbnail maker. The words are checked by the real rule; the picture is the frame drawn here.
  cut_thumbnail: (a) => { (window.thumbCalls ||= []).push(a); const c = cuts.get(fileOf(a.cut)).data; const words = thumbWords(a.words);
    const { w, h } = thumbSize(c); const shot = { ...c, size: { w, h }, lanes: [...c.lanes.filter((l) => l.kind !== 'title' && l.kind !== 'caption'), { id: 'title', kind: 'title', items: [{ id: 't', start: 0, length: 9, text: words, style: { size: 0.15, colour: '#FFD23F', y: { top: 0.2, middle: 0.5, bottom: 0.8 }[a.place || 'middle'] } }] }] };
    const shown = { time: a.time, width: w, height: h, mimeType: 'image/png', image: picture(shot, a.time) };
    return a.save ? { ...shown, file: `${root}/07-export/${fileOf(a.cut).split('/').pop().replace('.cut.json', '')} thumbnail.jpg`, bytes: 151000, note: `Saved at ${w}x${h}, 147 KB. Upload it as the video's thumbnail.` } : shown; },
  // #153 stand-ins: a wave that swells and fades, and a strip of coloured frames, so the timeline looks as in Studio.
  cut_wave: (a) => { const seconds = media(a.path).seconds; return { seconds, peaks: Array.from({ length: seconds * 50 }, (_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i / 7) * Math.sin(i / 53))) }; },
  cut_strip: (a) => { const seconds = media(a.path).seconds; const canvas = document.createElement('canvas'); canvas.width = 80 * seconds; canvas.height = 45; const g = canvas.getContext('2d');
    const hue = [...a.path].reduce((n, c) => n + c.charCodeAt(0), 0) % 360;
    for (let i = 0; i < seconds; i += 1) { const fill = g.createLinearGradient(i * 80, 0, i * 80 + 80, 45); fill.addColorStop(0, `hsl(${hue} 45% ${30 + i * 4}%)`); fill.addColorStop(1, `hsl(${(hue + 40) % 360} 50% 18%)`); g.fillStyle = fill; g.fillRect(i * 80, 0, 79, 45); }
    return { seconds, frames: seconds, image: canvas.toDataURL('image/jpeg').split(',')[1] }; },
  cut_frame: (a) => { const c = cuts.get(fileOf(a.cut)).data; return { mimeType: 'image/png', image: picture(c, a.time) }; },
  cut_export: (a) => { const id = `job-${jobs.size + 1}`; const file = `${fileOf(a.cut).replace(/\.cut\.json$/, '')}-v00${jobs.size + 1}.mp4`; jobs.set(id, { job: id, file, state: 'running', progress: 0 }); return { job: id, file }; },
  // #301: the page is "drawn" after a short wait (?animfails: the page never gets ready), then laid on top.
  cut_add_animation: async (a) => {
    // Progress like the real drawing; ?animslow keeps drawing until Stop is pressed.
    for (const listen of animListeners) listen({ stage: 'frames', frame: 12, frames: 48 });
    if (location.search.includes('animslow')) { await new Promise((_r, no) => { animStop = () => no(new Error('Stopped. Nothing was added.')); }); }
    await new Promise((r) => setTimeout(r, 400));
    if (location.search.includes('animfails')) throw new Error('The animation page did not get ready within a minute. It must set window.DUR and window.seek(t), and window.READY = true if it loads files first.');
    const out = `${root}/media/animations/kit-1080x1920-0a1b2c3d.webm`; tools.cut_edit({ cut: a.cut, edit: { command: 'addItem', lane: 'overlay', start: a.start, path: out, place: { x: 0.5, y: 0.5, width: 1 } } });
    return { ok: true, animation: out, seconds: 57, drawn_again: true }; },
  cut_export_status: (a) => { const job = jobs.get(a.job); job.progress = Math.min(1, job.progress + 0.5); if (job.progress >= 1) { job.state = 'done'; job.took = 1.5;
    // Build order item 4: every export is checked for flashing (?flashing: this one flashes at 6.2 s).
    Object.assign(job, location.search.includes('flashing') ? { flash: { ok: false, worst: 5, at: 6.2 }, flash_note: 'The picture flashes 5 times in one second around 6.2 s; at most 3 are safe for people with photosensitive epilepsy. Change that part before posting it.' } : { flash: { ok: true, worst: 0, at: 0 }, flash_note: 'No flashing: at most 3 flashes in any second.' }); } return { ...job }; },
};
window.agentEdit = (command) => { const [file] = cuts.keys(); tools.cut_edit({ cut: file, edit: command }); };
window.__getCurrentCut = () => { const [file] = cuts.keys(); return file ? structuredClone(cuts.get(file)?.data) : null; };
// Another film opened in Films: its folder and two shots (the Editor tab is hidden meanwhile, then shown again).
window.openOtherFilm = () => { root = 'D:/films/Harbour'; filmName = 'Harbour'; shots = [['2.1', 'Boats', 'boats.mp4'], ['2.2', 'Gulls', 'gulls.mp4']].map(([number, title, f]) => ({ number, title, file: `${root}/06-video/${f}`, picked: true, skip: false })); };
const animListeners = new Set(); let animStop = () => {};
const desktop = {
  onCutAnimationProgress: (callback) => { animListeners.add(callback); return () => animListeners.delete(callback); },
  cutAnimationStop: async () => { animStop(); return true; },
  cutRun: async (tool, args) => { window.cutCalls.push([tool, args]); return structuredClone(await tools[tool](args || {})); },
  cutPickMedia: async () => (window.pickLogo ? [`${root}/logo.png`] : [`${root}/extra.mp4`]),
  cutPickPage: async () => (window.noPage ? '' : `${root}/kit/index.html`),
  cutPickLut: async () => (window.noLut ? '' : (window.pickLut || `${root}/media/warm-cinema.cube`)),
  pathForFile: (f) => `D:/drop/${f.name}`,
  // #243: files from outside the film are copied into its media folder first (here: renamed, not copied).
  cutBringMedia: async (paths) => { (window.brought ||= []).push(paths); return paths.map((p) => (p.startsWith(`${root}/`) ? p : `${root}/media/${p.split('/').pop()}`)); },
  openMovie: async () => null,
  // The Sound page's made sounds: a narration knows its words, a song its name (the timeline shows them on the clips).
  soundLibrary: async () => ({ folder: 'D:/sounds', items: [
    { id: 'voice-1', kind: 'voice', name: 'Asha: “The bridge was the last…”', file: `${root}/media/asha-narration.mp3`, text: 'The bridge was the last thing standing when the lights went out.' },
    { id: 'music-1', kind: 'music', name: 'Night theme', file: `${root}/media/night-theme.mp3` }] }),
};
function Fixture() {
  const [visible, setVisible] = useState(true);
  useEffect(() => { window.showEditor = setVisible; }, []);
  return <div className="app film-ui dark"><StudioPage visible={visible} desktop={desktop} onClose={() => {}} request={null} /></div>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
