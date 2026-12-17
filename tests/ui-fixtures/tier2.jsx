import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import '../../src/styles.css';
import '../../src/studio-theme.css';
import '../../src/wave4-flagship.css';
import '../../src/character-filter.css';
import FilmBoard from '../../src/FilmBoard.jsx';
import StudioPage from '../../src/StudioPage.jsx';
import { edit, itemsAt, newCut, redo, undo } from '../../src/cut-model.mjs';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') || 'story';

function svgCard(label, bg1, bg2, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>`
    + `<rect width="320" height="180" fill="url(#g)"/>`
    + `<circle cx="250" cy="52" r="28" fill="${accent}" opacity="0.36"/>`
    + `<rect x="18" y="122" width="284" height="40" rx="8" fill="rgba(8,10,16,0.72)"/>`
    + `<text x="28" y="147" fill="#f0f2f6" font-family="sans-serif" font-size="14" font-weight="700">${label}</text>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makeContactSheetDataUrl() {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 180;
  const g = canvas.getContext('2d');
  const palette = ['#19253b', '#2b2038', '#1d3234', '#33241c'];
  for (let i = 0; i < 4; i += 1) {
    const x = i * 120;
    g.fillStyle = palette[i];
    g.fillRect(x + 4, 8, 112, 164);
    g.fillStyle = '#e6b84c';
    g.fillRect(x + 16, 134, 88, 22);
    g.fillStyle = '#0b0c10';
    g.font = 'bold 12px sans-serif';
    g.fillText(`Shot ${i + 1}`, x + 36, 149);
  }
  return canvas.toDataURL('image/png');
}

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

const SAMPLE_SCRIPT = [
  'SCENE 1: Rooftop Beacon',
  'Maya climbs to the relay mast as coastal fog rolls across the steel railing. Tariq checks the battery pack.',
  'MAYA: As you already know, this changes everything!!',
  'TARIQ: Keep your voice down and watch the harbour lights.',
  '',
  'SCENE 2: Flooded Dock',
  'Tariq wades along the timber pier carrying the signal case toward the boat.',
  'TARIQ: I feel so betrayed right now, Maya.',
  'MAYA: Save the lantern and climb aboard before the tide turns.',
].join('\n');

function makeStoryFixture() {
  const board = {
    name: 'Harbor Relay',
    root: 'D:/films/HarborRelay',
    shape: 'wide',
    description: SAMPLE_SCRIPT,
    makers: { image: 'auto', video: 'h3' },
    cast: [
      { key: 'maya', name: 'Maya', description: 'Signal engineer', image: PNG_1PX, scenes: ['1', '2'], voice: { status: 'picked' } },
      { key: 'tariq', name: 'Tariq', description: 'Harbour pilot', image: PNG_1PX, scenes: ['1', '2'], voice: { status: 'picked' } },
    ],
    sets: [
      { key: 'pier', name: 'Timber Pier', description: 'Wet cedar deck and sodium lamps', angles: [] },
    ],
    scenes: [
      { scene: '1', title: 'Rooftop Beacon', total: 1, seconds: 4, pictures: [] },
      { scene: '2', title: 'Flooded Dock', total: 1, seconds: 5, pictures: [] },
    ],
    shots: [
      {
        id: '1.1',
        scene: '1',
        number: '1.1',
        title: 'Beacon climb',
        duration: 4,
        action: 'Maya steps onto the wet roof.',
        lines: [],
        speakers: [],
        otherStills: [],
        takes: [],
        audio: [],
        steps: {},
        stage: 'story',
      },
    ],
    problems: [],
    counts: {},
    steps: {},
    look: { file: 'D:/films/HarborRelay/01-story/look.json', style: 'Coastal chiaroscuro' },
    bible: { characters: {}, locations: {} },
  };
  window.__tier2StoryUpdates = [];
  return {
    desktop: {
      filmBoardRead: async () => structuredClone(board),
      filmBoardUndoState: async () => ({ undo: 0, redo: 0, undoLabel: '', redoLabel: '' }),
      filmBoardSave: async () => true,
      filmBoardUpdateDetails: async (change) => {
        window.__tier2StoryUpdates.push(structuredClone(change));
        if (Object.hasOwn(change, 'description')) {
          board.description = String(change.description || '');
        }
        return structuredClone(board);
      },
      videoBreakdownPick: async () => 'D:/ref/chase-reference.mp4',
      videoBreakdownRun: async ({ file, threshold }) => ({
        fileName: String(file || '').split(/[\\/]/).pop() || 'chase-reference.mp4',
        shotCount: 4,
        duration: 9.2,
        avgShotSec: 2.3,
        minShotSec: 1.4,
        maxShotSec: 3.6,
        paceLabel: threshold <= 0.25 ? 'Fast action cut' : 'Brisk pacing',
        shots: [
          { label: 'Shot 1', start: 0, end: 2.1, length: 2.1 },
          { label: 'Shot 2', start: 2.1, end: 3.5, length: 1.4 },
          { label: 'Shot 3', start: 3.5, end: 7.1, length: 3.6 },
          { label: 'Shot 4', start: 7.1, end: 9.2, length: 2.1 },
        ],
        contactSheet: '',
        contactSheetUrl: makeContactSheetDataUrl(),
        file,
      }),
      pluginStatus: async () => ({ providers: [] }),
      onlineJobsPending: async () => [],
      movieStatus: async () => ({}),
    },
    render: (desktop) => (
      <div className="movie-page film-dark">
        <FilmBoard desktop={desktop} view="story" visible linkedProject="D:/films/HarborRelay" />
      </div>
    ),
  };
}

function makeLocationsFixture() {
  const mainImg = svgCard('Pier Establishing', '#18243a', '#0c111b', '#e6b84c');
  const reverseImg = svgCard('Pier Reverse Angle', '#1c2f36', '#0d151b', '#5eead4');
  const pickedImg = svgCard('Close Lantern Detail', '#2f2238', '#110d18', '#f5b544');
  const board = {
    name: 'Harbor Relay',
    root: 'D:/films/HarborRelay',
    shape: 'wide',
    description: 'Coastal storm relay.',
    makers: { image: 'auto', video: 'h3' },
    cast: [],
    sets: [
      {
        key: 'pier',
        name: 'Timber Pier',
        description: 'Weathered planks with swaying sodium lamps along the water.',
        lighting: 'Blue-hour drizzle with warm dock amber.',
        notes: 'Keep dock pilings visible on reverse angles.',
        image: mainImg,
        model: '',
        scenes: ['1', '2'],
        angles: [
          { id: 'rev-1', label: 'Reverse Angle', image: reverseImg },
        ],
      },
    ],
    scenes: [{ scene: '1', title: 'Rooftop Beacon', total: 1, seconds: 4, pictures: [] }],
    shots: [],
    problems: [],
    counts: {},
    steps: {},
    look: {},
    bible: { characters: {}, locations: {} },
  };
  window.__tier2AnglePayloads = [];
  window.__tier2GenerateEvents = [];
  let seq = 1;
  return {
    desktop: {
      filmBoardRead: async () => structuredClone(board),
      filmBoardUndoState: async () => ({ undo: 0, redo: 0, undoLabel: '', redoLabel: '' }),
      filmBoardSave: async () => true,
      filmBoardPickMedia: async (kind) => (kind === 'image' ? pickedImg : ''),
      filmBoardUpdateDetails: async (change) => {
        window.__tier2AnglePayloads.push(structuredClone(change));
        if (change.locationAngle) {
          const la = change.locationAngle;
          const loc = board.sets.find((s) => s.key === la.key);
          if (loc) {
            loc.angles ||= [];
            if (la.action === 'add') {
              seq += 1;
              loc.angles.push({ id: la.angleId || `angle-${seq}`, label: la.label, image: la.image || '' });
            } else if (la.action === 'rename') {
              const target = loc.angles.find((a) => a.id === la.angleId);
              if (target) target.label = la.label;
            } else if (la.action === 'setImage') {
              const target = loc.angles.find((a) => a.id === la.angleId);
              if (target) target.image = la.image || '';
            } else if (la.action === 'remove') {
              loc.angles = loc.angles.filter((a) => a.id !== la.angleId);
            }
          }
        }
        return structuredClone(board);
      },
      pluginStatus: async () => ({ providers: [] }),
      onlineJobsPending: async () => [],
      movieStatus: async () => ({}),
    },
    render: (desktop) => (
      <div className="movie-page film-dark">
        <FilmBoard desktop={desktop} view="locations" visible linkedProject="D:/films/HarborRelay" />
      </div>
    ),
  };
}

function makeShotsFixture() {
  const board = {
    name: 'Harbor Relay',
    root: 'D:/films/HarborRelay',
    shape: 'wide',
    description: 'Pre-flight check fixture.',
    makers: { h3: 'on', image: 'auto', video: 'h3' },
    cast: [
      { key: 'maya', name: 'Maya', description: 'Signal engineer', image: PNG_1PX, scenes: ['1'], voice: { status: 'picked' } },
      { key: 'tariq', name: 'Tariq', description: 'Harbour pilot', image: PNG_1PX, scenes: ['1'], voice: { status: 'picked' } },
    ],
    sets: [],
    scenes: [{ scene: '1', title: 'Timber Pier', total: 2, seconds: 8, pictures: [] }],
    shots: [
      {
        id: '1.1',
        scene: '1',
        number: '1.1',
        title: 'Dockside face-off',
        duration: 4,
        camera: 'From behind',
        location: 'Timber Pier',
        characters: 'Maya',
        action: 'Maya smiles straight into the camera as waves hit the dock.',
        lines: [{ speaker: 'Stranger', screen: 'on screen', line: 'Turn the beacon off now.' }],
        speakers: ['Stranger'],
        videoModel: 'h3',
        otherStills: [],
        takes: [],
        audio: [],
        steps: {},
        stage: 'story',
      },
      {
        id: '1.2',
        scene: '1',
        number: '1.2',
        title: 'Lantern warning',
        duration: 4,
        camera: 'Medium close',
        location: 'Timber Pier',
        characters: 'Maya, Tariq',
        action: 'Tariq stops 3 meters from the boat mooring.',
        lines: [{ speaker: 'Maya', screen: 'on screen', line: 'Stay by the railing.' }],
        speakers: ['Maya'],
        videoModel: 'h3',
        otherStills: [],
        takes: [],
        audio: [],
        steps: {},
        stage: 'story',
      },
    ],
    problems: [],
    counts: {},
    steps: {},
    look: {},
    bible: { characters: {}, locations: {} },
  };
  return {
    desktop: {
      filmBoardRead: async () => structuredClone(board),
      filmBoardUndoState: async () => ({ undo: 0, redo: 0, undoLabel: '', redoLabel: '' }),
      filmBoardSave: async () => true,
      filmBoardUpdateDetails: async () => structuredClone(board),
      filmH3Drive: async () => '',
      h3Licence: async () => ({ agreed: true }),
      pluginStatus: async () => ({ providers: [] }),
      onlineJobsPending: async () => [],
      movieStatus: async () => ({}),
    },
    render: (desktop) => (
      <div className="movie-page film-dark">
        <FilmBoard desktop={desktop} view="shots" visible linkedProject="D:/films/HarborRelay" />
      </div>
    ),
  };
}

function makeCutFixture() {
  const root = 'D:/films/HarborRelay';
  const shots = [
    { number: '1.1', title: 'Pier wide', file: `${root}/06-video/shot-1-1.mp4`, picked: true, chosen: `${root}/06-video/shot-1-1.mp4`, takes: [], skip: false },
    { number: '1.2', title: 'Lantern close', file: `${root}/06-video/shot-1-2.mp4`, picked: true, chosen: `${root}/06-video/shot-1-2.mp4`, takes: [], skip: false },
  ];
  const cuts = new Map();
  let clock = 1000;
  let lastCutFile = '';
  window.__tier2CutCalls = [];
  const save = (file, data) => { lastCutFile = file; cuts.set(file, { data, changed: ++clock }); };
  const fileOf = (ref) => (String(ref).includes('/') ? ref : `${root}/07-export/${ref}.cut.json`);
  const mediaInfo = (p) => {
    if (/\.wav$/i.test(p)) return { seconds: 3.0, audio: true, video: false, still: false };
    if (/\.png$/i.test(p)) return { seconds: 4.0, audio: false, video: true, still: true };
    return { seconds: 4.0, audio: true, video: true, still: false };
  };
  const mediaFor = (c) => {
    const collect = (cmd) => (cmd.command === 'batch' ? cmd.commands.flatMap(collect) : cmd.clips ? cmd.clips.map((x) => x.path) : cmd.path ? [cmd.path] : []);
    return Object.fromEntries(collect(c).map((p) => [p, mediaInfo(p)]));
  };
  function picture(cut, t) {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const g = canvas.getContext('2d');
    g.fillStyle = '#101522';
    g.fillRect(0, 0, 160, 90);
    for (const item of itemsAt(cut, t).flatMap((l) => l.items)) {
      if (item.path) {
        g.fillStyle = item.path.includes('still') ? '#2c4c6e' : '#3a4a68';
        g.fillRect(8, 8, 144, 74);
      }
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }
  const name = (file) => file.split('/').pop().replace(/\.cut\.json$/, '');
  const tools = {
    cut_film: () => ({ root, name: 'Harbor', shots, shape: 'wide', music: '' }),
    cut_list: () => ({ cuts: [...cuts.entries()].map(([file, c]) => ({ cut: name(file), file, size: `${c.data.size.w}x${c.data.size.h}`, changed: new Date(c.changed).toISOString() })) }),
    cut_new: (a) => { const file = fileOf(a.name); save(file, newCut({})); return { cut: a.name, file }; },
    cut_from_film: (a) => {
      const made = tools.cut_new({ name: a.name || 'Harbor' });
      tools.cut_edit({ cut: made.file, edit: { command: 'addSequence', lane: 'video', clips: shots.map((s) => ({ path: s.file })) } });
      return made;
    },
    cut_from_stills: (a) => {
      const made = tools.cut_new({ name: a.name || 'Harbor-stills' });
      const stillClips = [
        { path: 'https://studio.local/03-stills/shot-1-1.png', length: 3.4, fit: { mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.5, y: 0.5, zoom: 1.12 } } },
        { path: 'https://studio.local/03-stills/shot-1-2.png', length: 3.4, fit: { mode: 'custom', x: 0.5, y: 0.5, zoom: 1.12, end: { x: 0.5, y: 0.5, zoom: 1 } } },
      ];
      tools.cut_edit({ cut: made.file, edit: { command: 'addSequence', lane: 'video', clips: stillClips } });
      const vidItems = cuts.get(made.file).data.lanes.find((l) => l.id === 'video').items;
      tools.cut_edit({
        cut: made.file,
        edit: {
          command: 'batch',
          commands: [
            { command: 'addItem', lane: 'dialogue', start: 0, length: 3.0, path: `${root}/05-voice/maya-1.wav`, follows: vidItems[0].id },
            { command: 'addItem', lane: 'dialogue', start: 3.4, length: 3.0, path: `${root}/05-voice/tariq-2.wav`, follows: vidItems[1].id },
          ],
        },
      });
      return { ...made, missing: [], note: 'Every still is in, in board order. The spoken lines of 2 shots are on the dialogue lane.' };
    },
    cut_audible_spans: (a) => {
      const file = fileOf(a.cut);
      const cut = cuts.get(file).data;
      const dialogue = cut.lanes.find((l) => l.id === 'dialogue')?.items || [];
      const spans = Object.fromEntries(
        dialogue.map((item) => [
          item.id,
          { start: 0.45, end: 2.35, duration: 1.9, totalSeconds: 3.0, trimmedLead: 0.45, trimmedTail: 0.65, silent: false },
        ]),
      );
      return { spans };
    },
    cut_get: (a) => { const file = fileOf(a.cut); lastCutFile = file; const c = cuts.get(file); return { cut: name(file), file, data: structuredClone(c.data), changed: c.changed }; },
    cut_changed: (a) => ({ changed: cuts.get(fileOf(a.cut))?.changed || 0 }),
    cut_edit: (a) => { const file = fileOf(a.cut); const placed = []; save(file, edit(cuts.get(file).data, a.edit, { media: mediaFor(a.edit), placed }).cut); return { done: true, placed }; },
    cut_undo: (a) => { const file = fileOf(a.cut); save(file, undo(cuts.get(file).data).cut); return {}; },
    cut_redo: (a) => { const file = fileOf(a.cut); save(file, redo(cuts.get(file).data).cut); return {}; },
    cut_wave: () => ({ seconds: 3, peaks: Array.from({ length: 150 }, (_, i) => 0.25 + 0.4 * Math.abs(Math.sin(i / 5))) }),
    cut_strip: () => {
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 45;
      return { seconds: 4, frames: 4, image: canvas.toDataURL('image/jpeg').split(',')[1] };
    },
    cut_frame: (a) => ({ mimeType: 'image/png', image: picture(cuts.get(fileOf(a.cut)).data, a.time) }),
  };
  window.__getTier2CutData = (ref) => {
    const target = cuts.get(ref ? fileOf(ref) : lastCutFile)?.data || [...cuts.values()].at(-1)?.data;
    return target ? structuredClone(target) : null;
  };
  return {
    desktop: {
      cutRun: async (tool, args) => {
        window.__tier2CutCalls.push([tool, args || {}]);
        return structuredClone(await tools[tool](args || {}));
      },
      showFolder: async () => '',
      soundLibrary: async () => ({
        folder: 'D:/sounds',
        items: [
          { id: 'v1', kind: 'voice', name: 'Maya: "Watch the beacon."', file: `${root}/05-voice/maya-1.wav` },
          { id: 'v2', kind: 'voice', name: 'Tariq: "Save the lantern."', file: `${root}/05-voice/tariq-2.wav` },
        ],
      }),
    },
    render: (desktop) => <StudioPage visible desktop={desktop} onClose={() => {}} request={null} />,
  };
}

const factory = mode === 'locations'
  ? makeLocationsFixture
  : mode === 'shots'
    ? makeShotsFixture
    : mode === 'cut'
      ? makeCutFixture
      : makeStoryFixture;

const setup = factory();

function AppShell() {
  const [dark, setDark] = useState(true);
  useEffect(() => {
    window.setTier2Theme = (name) => setDark(name === 'dark');
    const onGen = (event) => {
      (window.__tier2GenerateEvents ||= []).push(event.detail);
    };
    window.addEventListener('flows-generate-frame', onGen);
    return () => window.removeEventListener('flows-generate-frame', onGen);
  }, []);
  return (
    <div className={`app film-ui ${dark ? 'dark' : 'light'}`} data-style="studio">
      {setup.render(setup.desktop)}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<AppShell />);
