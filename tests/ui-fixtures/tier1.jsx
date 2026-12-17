import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import '../../src/styles.css';
import '../../src/studio-theme.css';
import '../../src/wave4-flagship.css';
import '../../src/character-filter.css';
import FilmBoard from '../../src/FilmBoard.jsx';
import StudioPage from '../../src/StudioPage.jsx';
import PictureEditor from '../../src/PictureEditor.jsx';
import { edit, itemsAt, newCut, redo, undo } from '../../src/cut-model.mjs';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') || 'prompt';

// Tiny 1x1 PNG data URI so cast portraits render cleanly with zero external fetches.
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

function makePromptFixture() {
  const board = {
    name: 'Bridge Scene Test',
    root: 'D:/test-film',
    description: 'Two people on a footbridge during a blackout.',
    makers: { h3: 'on', image: 'auto', video: 'h3' },
    cast: [
      { key: 'sky', name: 'Sky', description: 'Young woman in dark jacket', image: PNG_1PX, scenes: ['1'], voice: { status: 'picked' } },
      { key: 'ravi', name: 'Ravi', description: 'Older man carrying a lantern', image: PNG_1PX, scenes: ['1'], voice: { status: 'picked' } },
    ],
    scenes: [
      { scene: '1', title: 'Glass Footbridge', total: 2, seconds: 9, pictures: [] },
    ],
    shots: [
      {
        id: '1.1',
        scene: '1',
        number: '1.1',
        title: 'Warning at the doorway',
        duration: 4,
        camera: 'Medium two-shot',
        location: 'Glass footbridge',
        characters: 'Sky and Ravi',
        action: 'Sky walks forward and stops 3 meters from the door while wind shakes the glass panes.',
        lines: [
          {
            speaker: 'Sky',
            screen: 'on screen',
            line: 'We cannot stay on this footbridge after midnight because every generator on the waterfront flooded when the storm wall broke and the last boat already left.',
          },
        ],
        speakers: ['Sky'],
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
        title: 'Lantern reach',
        duration: 5,
        camera: 'Medium close',
        location: 'Glass footbridge',
        characters: 'Sky and Ravi',
        action: 'Sky reaches out and stops 20 cm away from the brass lantern while rain blurs the glass.',
        lines: [],
        speakers: [],
        videoModel: 'h3',
        otherStills: [],
        takes: [],
        audio: [],
        steps: {},
        stage: 'story',
      },
    ],
    sets: [],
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
      <div className="movie-page film-dark" style={{ position: 'static', height: '100vh', minHeight: 0 }}>
        <FilmBoard desktop={desktop} view="shots" visible linkedProject="D:/test-film" />
      </div>
    ),
  };
}

function makeCutFixture() {
  const root = 'D:/films/Bridge';
  const shots = [
    { number: '1.1', title: 'Dark tunnel', file: `${root}/06-video/dark.mp4`, picked: true, chosen: `${root}/06-video/dark.mp4`, takes: [], skip: false },
    { number: '1.2', title: 'Flashbang', file: `${root}/06-video/bright.mp4`, picked: true, chosen: `${root}/06-video/bright.mp4`, takes: [], skip: false },
  ];
  const cuts = new Map();
  let clock = 1000;
  const jobs = new Map();
  const save = (file, data) => cuts.set(file, { data, changed: ++clock });
  const fileOf = (ref) => (String(ref).includes('/') ? ref : `${root}/07-export/${ref}.cut.json`);
  const media = () => ({ seconds: 4, audio: true, video: true, still: false });
  const mediaFor = (c) => {
    const paths = c.clips ? c.clips.map((x) => x.path) : c.path ? [c.path] : [];
    return Object.fromEntries(paths.map((p) => [p, media(p)]));
  };
  function picture(cut, t) {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const g = canvas.getContext('2d');
    g.fillStyle = t >= 4 ? '#f2efe6' : '#111622';
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (const item of itemsAt(cut, t).flatMap((l) => l.items)) {
      if (item.path) {
        g.fillStyle = item.path.includes('bright') ? '#ebd8a0' : '#2a3750';
        g.fillRect(10, 10, 140, 70);
      }
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }
  const name = (file) => file.split('/').pop().replace(/\.cut\.json$/, '');
  const tools = {
    cut_film: () => ({ root, name: 'Bridge', shots }),
    cut_list: () => ({ cuts: [...cuts.entries()].map(([file, c]) => ({ cut: name(file), file, size: `${c.data.size.w}x${c.data.size.h}`, changed: new Date(c.changed).toISOString() })) }),
    cut_new: (a) => { const file = fileOf(a.name); save(file, newCut({})); return { cut: a.name, file }; },
    cut_from_film: (a) => {
      const made = tools.cut_new({ name: a.name || 'Bridge' });
      tools.cut_edit({ cut: made.file, edit: { command: 'addSequence', clips: shots.map((s) => ({ path: s.file })) } });
      return made;
    },
    cut_get: (a) => { const file = fileOf(a.cut); const c = cuts.get(file); return { cut: name(file), file, data: structuredClone(c.data), changed: c.changed }; },
    cut_changed: (a) => ({ changed: cuts.get(fileOf(a.cut))?.changed || 0 }),
    cut_edit: (a) => { const file = fileOf(a.cut); const placed = []; save(file, edit(cuts.get(file).data, a.edit, { media: mediaFor(a.edit), placed }).cut); return { done: true, placed }; },
    cut_undo: (a) => { const file = fileOf(a.cut); save(file, undo(cuts.get(file).data).cut); return {}; },
    cut_redo: (a) => { const file = fileOf(a.cut); save(file, redo(cuts.get(file).data).cut); return {}; },
    cut_wave: () => ({ seconds: 4, peaks: Array.from({ length: 200 }, (_, i) => 0.25 + 0.3 * Math.sin(i / 6)) }),
    cut_strip: () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 45;
      return { seconds: 4, frames: 4, image: canvas.toDataURL('image/jpeg').split(',')[1] };
    },
    cut_frame: (a) => ({ mimeType: 'image/png', image: picture(cuts.get(fileOf(a.cut)).data, a.time) }),
    cut_export: (a) => {
      const id = `job-${jobs.size + 1}`;
      const file = `${fileOf(a.cut).replace(/\.cut\.json$/, '')}-v00${jobs.size + 1}.mp4`;
      jobs.set(id, { job: id, file, state: 'running', progress: 0 });
      return { job: id, file };
    },
    cut_export_status: (a) => {
      const job = jobs.get(a.job);
      job.progress = 1;
      job.state = 'done';
      job.took = 1.2;
      job.flash = { ok: true, worst: 0, at: 0 };
      job.flash_note = 'No flashing: at most 3 flashes in any second.';
      job.seams = [{ at: 4, kind: 'brightness+audio', lumaDiff: 64, dbDiff: 13.5 }];
      job.seams_note = 'Noticeable jump between clips at 4 s (brightness +64, sound +13.5 dB). Check before posting.';
      return { ...job };
    },
  };
  return {
    desktop: {
      cutRun: async (tool, args) => structuredClone(await tools[tool](args || {})),
      showFolder: async (folder) => { (window.shownFolders ||= []).push(folder); return ''; },
      soundLibrary: async () => ({ folder: 'D:/sounds', items: [] }),
    },
    render: (desktop) => <StudioPage visible desktop={desktop} onClose={() => {}} request={null} />,
  };
}

function makeRecoveryFixture() {
  window.dismissedJobs = [];
  window.shownFolders = [];
  let pending = [
    {
      id: 'rec-pic-1',
      provider: 'fal',
      kind: 'picture',
      label: 'Nano Banana Pro (fal)',
      promptSnippet: 'Neon glass footbridge in pouring rain at midnight',
      status: 'completed',
      saveFolder: 'D:/test-film/outputs/pictures',
      createdAt: Date.now() - 60_000,
    },
    {
      id: 'rec-vid-2',
      provider: 'fal',
      kind: 'video',
      label: 'Clip from picture (fal)',
      promptSnippet: 'Slow push-in toward the open stairwell door',
      status: 'running',
      saveFolder: 'D:/test-film/outputs/videos',
      createdAt: Date.now() - 30_000,
    },
  ];
  return {
    desktop: {
      pluginStatus: async () => ({ providers: [{ id: 'fal', installed: true, enabled: true, hasKey: true }] }),
      pictureEditCheck: async () => ({ ok: false }),
      onlineJobsPending: async () => structuredClone(pending),
      onlineJobsRecover: async (id) => {
        pending = pending.filter((x) => x.id !== id);
        return {
          status: 'collected',
          id,
          file: 'D:\\test-film\\outputs\\pictures\\recovered-hero.png',
          url: PNG_1PX,
        };
      },
      onlineJobsDismiss: async (id) => {
        window.dismissedJobs.push(id);
        pending = pending.filter((x) => x.id !== id);
        return true;
      },
      showFolder: async (folder) => {
        window.shownFolders.push(folder);
        return '';
      },
    },
    render: (desktop) => <PictureEditor visible desktop={desktop} projectHome="D:/test-film" onClose={() => {}} />,
  };
}

const factory = mode === 'cut' ? makeCutFixture : mode === 'recovery' ? makeRecoveryFixture : makePromptFixture;
const setup = factory();

function AppShell() {
  const [dark, setDark] = useState(true);
  window.setTier1Theme = (name) => setDark(name === 'dark');
  return (
    <div className={`app film-ui ${dark ? 'dark' : 'light'}`} data-style="studio">
      {setup.render(setup.desktop)}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<AppShell />);
