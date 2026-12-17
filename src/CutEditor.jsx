// Studio Cut (#91), stage 2 (#94): the editor in the Editor tab. It edits the same <name>.cut.json an agent edits,
// through the same cut tools (desktop.cutRun). Every change is one cut command, so undo and redo cover the person's
// edits and the agent's alike, and an agent sees each change through cut_read.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { studioStore } from './store/studio-store.mjs';
import { COUNTER_FORMATS, HOUSE_GROUPS, HOUSE_STYLES, ROLE_LANE, STUDIO_FONTS, STYLE_DEFAULTS, duckRanges, isOwnLane, laneDip, laneInUse, laneDucks, laneName, laneRole, mixOf, fadeLevel, highlightAt, isSoundFile, soundLevel, textAt, textMotionAt } from './cut-model.mjs';
import { COLOR_LOOK_PRESETS, gradeCssFilter, isNeutralGrade, resolveGrade } from './cut-color.mjs';
import { SPEED_RAMP_LOOKS, evaluateRampCurve, hasSpeedRamp, rampStats } from './cut-speed-ramp.mjs';
import { formatHitRange, splitHighlightSegments } from './cut-footage-search.mjs';
import { fileUrl } from './media-locator.mjs';
import { filmShape } from './film-shape.mjs';
import { cutShape, fitStyle, isPicture, loopRange, nextVideo, outdatedTakes, playAt, playLayers, playbackSpeedAt, playTick, shotOfClip, sourceTime, swapTakeCommand } from './cut-preview.mjs';
import { beatTimes, clipShots } from './cut-grid.mjs';
import { stackRows, stemsCommand } from './cut-cues.mjs';
import { ENCODER_WORDS, PRESETS, defaultPreset, presetPlan } from './cut-presets.mjs';
import { clipLabel, soundFor, trackTag, trackTitle } from './cut-labels.mjs';
import { addFilesCommand, laneForFile, clock, cutEnd, dragCommand, itemAt, laneEnd, rulerMarks, snapPoints, toPx, toSeconds } from './cut-timeline.mjs';
import { snapClipsToBeats, timingsToCaptionItems } from './narration-timings.mjs';
import { isDialogueLane, planDialogueTightenCommands } from './audible-span.mjs';
import { buildHybridFitCommands, planHybridRetime } from './hybrid-retime.mjs';
import { plainError } from './plain-error.mjs';
import { auditCut } from './film-audit.mjs';
import CutThumbnail from './CutThumbnail.jsx';
import BrandKitModal from './BrandKitModal.jsx';
import MotionPresetModal from './MotionPresetModal.jsx';
import AuditPreviewModal from './AuditPreviewModal.jsx';
import LanguagesPanel from './LanguagesPanel.jsx';
import CodeShortPanel from './CodeShortPanel.jsx';

const clean = (e) => plainError(e?.message || e);
const fileName = (p) => String(p || '').split(/[\\/]/).pop();
const ITEM_NAMES = { video: 'Video', overlay: 'Picture on top', title: 'Title', caption: 'Caption', sound: 'Score', songs: 'Song', dialogue: 'Dialogue', effects: 'Sound effect', ambience: 'Ambience' };
const LANE_HEIGHT = { video: 56, overlay: 34, title: 34, caption: 34, sound: 46, songs: 46, dialogue: 46, effects: 46, ambience: 46 };
/** What an item is called in the side panel: by its lane, or for an added lane by its kind or sound role (#270). */
const itemName = (item) => ITEM_NAMES[item.lane] || ITEM_NAMES[ROLE_LANE[item.role]] || ITEM_NAMES[item.laneKind] || 'Item';
// An empty sound lane other than the score is drawn short, so five sound lanes (#166) don't push the timeline off screen.
const ROW = 26; // #166: sounds playing at once on one lane are stacked in rows of this height
const laneHeight = (lane) => {
  if (lane.kind !== 'sound') return LANE_HEIGHT[lane.id] || LANE_HEIGHT[lane.kind] || 40;
  if (lane.id !== 'sound' && !lane.items.length) return 26;
  const { rows } = stackRows(lane.items);
  return rows > 1 ? rows * ROW + 8 : LANE_HEIGHT[lane.id] || LANE_HEIGHT.sound;
};
const POLL_MS = 2000;
// #270: the Editor shows a lane only when something is on it, it was added by hand (keep), or it is the first video or
// the score lane, so a cut of one clip and one song shows two lanes. Video lanes are shown top lane first (the one
// drawn on top), then the lanes on top, titles, captions and the sound lanes in the cut's order.
const KIND_ORDER = ['video', 'overlay', 'title', 'caption', 'sound'];
export function shownLanes(lanes) {
  const order = (lane) => KIND_ORDER.indexOf(lane.kind) * 1000 + (lane.kind === 'video' ? -1 : 1) * lanes.indexOf(lane);
  return lanes.filter(laneInUse).sort((a, b) => order(a) - order(b));
}
const same = (a, b) => String(a || '').replace(/\\/g, '/').toLowerCase() === String(b || '').replace(/\\/g, '/').toLowerCase();

/** A cut's file name, the way the cut tools make it (safeName in electron/cut-tools.mjs). */
const cutName = (name) => String(name || '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/ /g, '-');
/** The cut that belongs to the open film: the one named after it. */
const filmCut = (cuts, filmName) => cuts.find((c) => !c.problem && cutName(filmName) && c.cut.toLowerCase() === cutName(filmName).toLowerCase()) || null;
/** #301: the drawing's progress in words: frames drawn, then saving the video. */
export function drawingWords(p) {
  if (p?.stage === 'frames' && p.frames) return `Drawing the animation… frame ${p.frame} of ${p.frames} (${Math.floor((p.frame / p.frames) * 100)}%).`;
  if (p?.stage === 'encode' || p?.stage === 'sound' || p?.stage === 'done') return 'Saving the animation as a see-through video…';
  return 'Drawing the animation… a minute-long one takes about 3 minutes.';
}
/** A name no cut has yet: the name, then name-2, name-3… */
function freeName(name, cuts) {
  const base = cutName(name).slice(0, 54) || 'cut';
  const taken = new Set(cuts.map((c) => c.cut.toLowerCase()));
  let next = base;
  for (let n = 2; taken.has(next.toLowerCase()); n += 1) next = `${base}-${n}`;
  return next;
}

export function resolveCutMediaSrc(got, fallbackMime = 'image/png', mediaFileUrl = null) {
  if (!got) return '';
  if (typeof got.url === 'string' && got.url) return got.url;
  if (typeof got.mediaUrl === 'string' && got.mediaUrl) return got.mediaUrl;
  if (got.image) return `data:${got.mimeType || fallbackMime};base64,${got.image}`;
  if (typeof got.file === 'string' && got.file && typeof mediaFileUrl === 'function') return mediaFileUrl(got.file);
  return '';
}

function playBoundarySignature(cut, time) {
  if (!cut) return '';
  const layers = playLayers(cut, time);
  const coming = nextVideo(cut, time);
  const { sounds, texts } = playAt(cut, time);
  const vIds = layers.map((l) => `${l.item.id}:${l.opacity < 0.999 ? 'f' : '1'}`).join(',');
  const nId = coming && coming.start - time < 3 ? coming.id : '';
  const sIds = sounds.map((s) => s.id).join(',');
  const tIds = texts.map((t) => `${t.id}:${t.highlight ? highlightAt(t, time) : ''}:${t.counter ? textAt(t, time) : ''}`).join(',');
  return `${vIds}|${nId}|${sIds}|${tIds}`;
}

export default function CutEditor({ desktop, visible, request, projectHome = '', projectSession = 0, projectRootSyncSeq = 0 }) {
  const bridge = desktop || (typeof window !== 'undefined' ? window.flows : null);
  const run = useCallback((name, args) => bridge.cutRun(name, args), [bridge]);
  const findVersions = useCallback((p) => run('cut_versions', { path: p }), [run]); // #166 part D
  const [film, setFilm] = useState({ root: '', name: '', shots: [], shape: 'wide', music: '' });
  const [cuts, setCuts] = useState([]);
  const [current, setCurrent] = useState(null); // { cut, file, data, changed }
  const [selected, setSelected] = useState('');
  const [playhead, setPlayhead] = useState(0);
  const [zoom, setZoom] = useState(40); // pixels per second
  const [frame, setFrame] = useState('');
  const [frameNote, setFrameNote] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [job, setJob] = useState(null);
  const exportBox = useRef(null); // the export choice (#155): a native modal <dialog>
  const thumbBox = useRef(null); // build order item 4: the thumbnail maker
  const [activeBrand, setActiveBrand] = useState(null);
  const [showBrandKits, setShowBrandKits] = useState(false);
  const [showMotionPresets, setShowMotionPresets] = useState(false);
  const [showLanguages, setShowLanguages] = useState(false);
  const [showCodeShort, setShowCodeShort] = useState(false);
  const [lastThumb, setLastThumb] = useState('');
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [auditResult, setAuditResult] = useState(null);
  const [auditOpts, setAuditOpts] = useState({});
  const [auditFromExport, setAuditFromExport] = useState(false);
  const auditSeqRef = useRef(0);
  useEffect(() => {
    if (!desktop?.brandList) return undefined;
    let alive = true;
    const loadBrands = () => {
      Promise.resolve(desktop.brandList()).then((res) => {
        if (!alive) return;
        const list = Array.isArray(res?.brands) ? res.brands : [];
        setActiveBrand(list.find((b) => b.id === res?.activeId) || null);
      }).catch(() => {});
    };
    loadBrands();
    window.addEventListener('flows-brand-changed', loadBrands);
    return () => { alive = false; window.removeEventListener('flows-brand-changed', loadBrands); };
  }, [desktop, visible]);
  const [choice, setChoice] = useState({ preset: 'youtube', fit: 'bars', stems: false });
  const [drag, setDrag] = useState(null); // { item, mode, x, command }
  const [dropping, setDropping] = useState(false);
  const [naming, setNaming] = useState(null); // { name, vertical } for a new cut
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1); // 1, or 2 after L is pressed twice (#152)
  // Circle-on-frame visual review pin mode (inspired by MIT final-phase-lite)
  const [pinMode, setPinMode] = useState(false);
  const [pinStroke, setPinStroke] = useState([]); // normalized [x, y] points during active drag
  const [pinDraft, setPinDraft] = useState(null); // { time, bbox: { x, y, w, h }, note, alsoShot, shot }
  const [pinActiveId, setPinActiveId] = useState('');
  const pinScreenRef = useRef(null);
  const pinPointerRef = useRef(null);
  const pinStrokeRef = useRef([]);
  const [loop, setLoop] = useState(false);
  const [big, setBig] = useState(false); // the viewer over the whole window (#152)
  // #270 part 2: the timeline's height, set with the handle between the preview and the timeline (0: as tall as its
  // tracks, up to 45% of the space). Kept in this browser only, as a convenience.
  const [timelineHeight, setTimelineHeight] = useState(() => { try { return Number(localStorage.getItem('cut-timeline-height')) || 0; } catch { return 0; } });
  const workRef = useRef(null);
  // A track's own height, set with the handle under its name (#270 part 2), for this visit only.
  const [heights, setHeights] = useState({});
  // A track can be made taller by hand, but a sound track never shorter than its stacked rows (review, #270 part 2).
  const fewest = (lane) => (lane.kind === 'sound' ? Math.max(24, stackRows(lane.items).rows * ROW + (stackRows(lane.items).rows > 1 ? 8 : 0)) : 24);
  const heightOf = (lane) => (heights[lane.id] ? Math.max(fewest(lane), heights[lane.id]) : laneHeight(lane));
  const setHeight = (id, h) => setHeights((had) => ({ ...had, [id]: Math.round(Math.min(160, Math.max(24, h))) }));
  // One drag at a time; its listeners go on pointerup, pointercancel or when the editor closes, never left behind.
  // The work area's and the timeline's real heights, for the handle's aria values (measured, never read during render).
  const [sizes, setSizes] = useState({ work: 600, timeline: 240 });
  const dragOff = useRef(null);
  useEffect(() => () => dragOff.current?.(), []);
  const follow = (move, done = () => {}) => {
    dragOff.current?.();
    const end = (e) => { off(); done(e); };
    const off = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', off); window.removeEventListener('blur', off); dragOff.current = null; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', off); window.addEventListener('blur', off);
    dragOff.current = off;
  };
  const laneResize = (event, lane) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const from = event.clientY; const was = heightOf(lane);
    follow((e) => setHeight(lane.id, was + e.clientY - from));
  };
  const laneResizeKey = (event, lane) => {
    event.stopPropagation(); // Delete, S, Home and so on on a handle don't reach the editor's own keys
    const by = { ArrowDown: 8, ArrowUp: -8 }[event.key];
    if (by) { event.preventDefault(); setHeight(lane.id, heightOf(lane) + by); }
    else if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); setHeights(({ [lane.id]: _gone, ...rest }) => rest); }
  };
  const keepHeight = (h) => { setTimelineHeight(h); try { if (h) localStorage.setItem('cut-timeline-height', String(h)); else localStorage.removeItem('cut-timeline-height'); } catch { /* private window: not kept */ } };
  const heightLimits = () => { const box = workRef.current?.getBoundingClientRect(); return { min: 110, max: Math.max(140, (box?.height || 600) - 190), box }; };
  const timelineNow = () => timelineHeight || workRef.current?.querySelector('.cut-timeline-wrap')?.getBoundingClientRect().height || 240;
  const resizeStart = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const { min, max, box } = heightLimits();
    const at = (e) => Math.round(Math.min(max, Math.max(min, box.bottom - e.clientY - 5)));
    follow((e) => setTimelineHeight(at(e)), (e) => keepHeight(at(e)));
  };
  const resizeKey = (event) => {
    event.stopPropagation();
    const { min, max } = heightLimits();
    const step = event.shiftKey ? 80 : 24;
    const to = { ArrowUp: timelineNow() + step, ArrowDown: timelineNow() - step, Home: max, End: min }[event.key];
    if (to !== undefined) { event.preventDefault(); keepHeight(Math.round(Math.min(max, Math.max(min, to)))); }
    else if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); keepHeight(0); }
  };
  const [strips, setStrips] = useState({}); // path -> { image, frames, seconds }: pictures along each clip (#153)
  const [waves, setWaves] = useState({}); // path -> { peaks, seconds }: each sound's wave (#153)
  const [sounds, setSounds] = useState([]); // the Sound page's made sounds: a voice clip shows its words, a song its name
  const [bpm, setBpm] = useState(0); // the beat grid's tempo: the film music's, or typed in (#153)
  const [beats, setBeats] = useState(true);
  const [detectedBeats, setDetectedBeats] = useState([]); // detected onset markers in timeline seconds (Wave 3)
  const [findingBeats, setFindingBeats] = useState(false);
  const [tighteningDialogue, setTighteningDialogue] = useState(false);
  const [copiedGrade, setCopiedGrade] = useState(null); // { fromId, grade } for Copy/Paste colour grade (Stage 1)
  const [footageQuery, setFootageQuery] = useState('');
  const [footageKind, setFootageKind] = useState('all');
  const [footageSearch, setFootageSearch] = useState(null); // null | { loading, hits, totalHits, indexedFiles, error }
  const footageSearchSeqRef = useRef(0);
  const [snap, setSnap] = useState(true); // drags snap to clip edges, the playhead and beats; Alt while dragging does the opposite
  const asked = useRef(new Set());
  const [handPicked, setHandPicked] = useState(() => new Set()); // clips whose take was picked here, so the board's pick doesn't nag about them
  const playheadRef = useRef(0);
  playheadRef.current = playhead;
  const playheadLineRef = useRef(null);
  const playheadBubbleRef = useRef(null);
  const transportTimeRef = useRef(null);
  const playLayerSyncRef = useRef(null);
  const dragRef = useRef(null);
  dragRef.current = drag;
  const busyRef = useRef('');
  busyRef.current = busy;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const cutRef = useRef(null);
  const loaded = useRef({ key: '', root: null, projectHome: '', projectSession: -1, projectRootSyncSeq: -1 });
  const currentRef = useRef(null);
  currentRef.current = current;
  const openSeqRef = useRef(0);
  const frameAsk = useRef(0);
  const prevScopeRef = useRef({ projectHome, projectSession });
  const cut = current?.data;
  cutRef.current = cut;
  const file = current?.file || '';
  useEffect(() => {
    if (prevScopeRef.current.projectHome === projectHome && prevScopeRef.current.projectSession === projectSession) return;
    prevScopeRef.current = { projectHome, projectSession };
    openSeqRef.current += 1;
    frameAsk.current += 1;
    loaded.current = { key: '', root: null, projectHome: '', projectSession: -1, projectRootSyncSeq: -1 };
    setCurrent(null);
    setCuts([]);
    setFilm({ root: '', name: '', shots: [], shape: 'wide', music: '' });
    setFrame('');
    setFrameNote('');
    setPlaying(false);
    setSelected('');
    setPlayhead(0);
    setMessage('');
    setBusy('');
    setNaming(null);
    setDetectedBeats([]);
    setLastThumb('');
    setCopiedGrade(null);
    footageSearchSeqRef.current += 1;
    setFootageQuery('');
    setFootageKind('all');
    setFootageSearch(null);
    auditSeqRef.current += 1;
    setAuditOpen(false);
    setAuditLoading(false);
    setAuditResult(null);
    setAuditError('');
    setAuditOpts({});
    setAuditFromExport(false);
    setStrips({});
    setWaves({});
    asked.current = new Set();
    setHandPicked(new Set());
    setJob((prev) => (prev?.state === 'running' ? prev : null));
  }, [projectHome, projectSession]);
  useEffect(() => {
    const work = workRef.current; if (!work) return undefined;
    const look = () => setSizes({ work: work.getBoundingClientRect().height, timeline: work.querySelector('.cut-timeline-wrap')?.getBoundingClientRect().height || 240 });
    const watch = new ResizeObserver(look); watch.observe(work); const tl = work.querySelector('.cut-timeline-wrap'); if (tl) watch.observe(tl);
    look();
    return () => watch.disconnect();
  }, [visible, !!file]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = useCallback(async (ref) => {
    const seq = ++openSeqRef.current;
    const got = await run('cut_get', { cut: ref });
    if (openSeqRef.current !== seq) return null;
    setCurrent(got);
    return got;
  }, [run]);
  const refreshList = useCallback(async () => {
    try { const { cuts: list } = await run('cut_list', {}); setCuts(list); return list; } catch { setCuts([]); return []; }
  }, [run]);
  useEffect(() => {
    if (!desktop?.cutRun) return undefined;
    const reload = async (event) => {
      const detail = event?.detail || {};
      const list = await refreshList();
      const got = await run('cut_film', {}).catch(() => null);
      if (got) setFilm({ root: '', name: '', shape: 'wide', music: '', ...got, shots: Array.isArray(got.shots) ? got.shots : [] });
      const activeFile = (detail.reloadHint === 'cut' && detail.targetFile) ? detail.targetFile : currentRef.current?.file;
      if (activeFile) {
        const hit = list.find((c) => !c.problem && c.file && c.file.toLowerCase() === String(activeFile).toLowerCase());
        if (hit) open(hit.file).catch(() => {});
      }
    };
    window.addEventListener('flows-workspace-restored', reload);
    window.addEventListener('flows-workspace-relinked', reload);
    return () => {
      window.removeEventListener('flows-workspace-restored', reload);
      window.removeEventListener('flows-workspace-relinked', reload);
    };
  }, [desktop, run, open, refreshList]);

  // Opening the tab: the requested cut, else the open film's own cut (made from its shots the first time), else the
  // newest. It looks again whenever the tab is shown, so opening another film in Films brings that film's cut.
  const loadSeqRef = useRef(0);
  useEffect(() => {
    if (!visible || !desktop?.cutRun) return undefined;
    let gone = false;
    const loadSeq = ++loadSeqRef.current;
    (async () => {
      // #279: a missing answer is read as no film open, never as a crash.
      const got = await run('cut_film', {}).catch(() => null);
      const shown = { root: '', name: '', shape: 'wide', music: '', ...(got || {}), shots: Array.isArray(got?.shots) ? got.shots : [] };
      if (gone || loadSeqRef.current !== loadSeq) return;
      setFilm(shown);
      const key = JSON.stringify(request || null);
      if (
        loaded.current.key === key &&
        loaded.current.root === shown.root &&
        loaded.current.projectHome === projectHome &&
        loaded.current.projectSession === projectSession &&
        loaded.current.projectRootSyncSeq === projectRootSyncSeq &&
        currentRef.current
      ) return;
      loaded.current = { key, root: shown.root, projectHome, projectSession, projectRootSyncSeq };
      openSeqRef.current += 1;
      frameAsk.current += 1;
      setBusy('Opening…'); setMessage(''); setSelected(''); setPlayhead(0);
      setFrame(''); setFrameNote(''); setPlaying(false); setDetectedBeats([]); setLastThumb('');
      setJob((prev) => (prev?.state === 'running' ? prev : null));
      try {
        let list = await refreshList();
        if (gone || loadSeqRef.current !== loadSeq) return;
        if (request?.cut) { await open(request.cut); return; }
        const mine = shown.root ? filmCut(list, shown.name) : null;
        if (mine) { await open(mine.file); return; }
        if (shown.root && shown.shots.length) {
          let made;
          if (shown.shots.some((s) => s.picked && !s.skip)) made = await run('cut_from_film', { name: shown.name });
          else {
            // No chosen takes yet: each shot's first take, in board order, so the shots still show. The cut has the
            // film's shape and its chosen music, the same as cut_from_film (#151).
            const clips = shown.shots.filter((s) => !s.skip).map((s) => ({ path: s.file }));
            made = await run('cut_new', { name: shown.name, vertical: shown.shape === 'tall' });
            if (gone || loadSeqRef.current !== loadSeq) return;
            if (clips.length) {
              await run('cut_edit', { cut: made.file, edit: { command: 'addSequence', lane: 'video', clips } });
              if (gone || loadSeqRef.current !== loadSeq) return;
            }
            if (clips.length && shown.music) {
              await run('cut_add_music', { cut: made.file }).catch(() => {});
              if (gone || loadSeqRef.current !== loadSeq) return;
            }
          }
          if (gone || loadSeqRef.current !== loadSeq) return;
          list = await refreshList();
          if (gone || loadSeqRef.current !== loadSeq) return;
          await open(made.file);
          return;
        }
        const newest = [...list].filter((c) => !c.problem).sort((a, b) => String(b.changed).localeCompare(String(a.changed)))[0];
        if (newest) await open(newest.file);
        else {
          openSeqRef.current += 1;
          frameAsk.current += 1;
          setCurrent(null);
          setFrame('');
          setFrameNote('');
        }
      } catch (e) {
        if (!gone && loadSeqRef.current === loadSeq) setMessage(clean(e));
      } finally {
        if (loadSeqRef.current === loadSeq) setBusy('');
      }
    })();
    return () => { gone = true; };
  }, [visible, request, desktop, run, open, refreshList, projectHome, projectSession, projectRootSyncSeq]);

  // An agent's edit to the open cut shows here: subscribe to main-process push events when available,
  // falling back to 2 s polling only for standalone/mock environments without onCutChanged.
  useEffect(() => {
    if (!visible || !file) return undefined;
    if (typeof bridge?.onCutChanged === 'function') {
      return bridge.onCutChanged((evt) => {
        if (dragRef.current || busyRef.current) return;
        const openFile = currentRef.current?.file;
        if (!openFile) return;
        if (evt?.file && !same(evt.file, openFile)) return;
        if (evt?.changed && evt.changed === currentRef.current?.changed) return;
        open(openFile).catch(() => {});
      });
    }
    const timer = setInterval(async () => {
      if (dragRef.current || busyRef.current) return;
      try { const { changed } = await run('cut_changed', { cut: file }); if (changed && changed !== currentRef.current?.changed) await open(file); } catch { /* the next tick tries again */ }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [visible, file, bridge, run, open]);

  useEffect(() => {
    frameAsk.current += 1;
    setFrame('');
    setFrameNote('');
    setPlaying(false);
    setHandPicked(new Set());
    setDetectedBeats([]);
    setLastThumb('');
    setCopiedGrade(null);
    footageSearchSeqRef.current += 1;
    setFootageQuery('');
    setFootageKind('all');
    setFootageSearch(null);
    auditSeqRef.current += 1;
    setAuditOpen(false);
    setAuditLoading(false);
    setAuditResult(null);
    setAuditError('');
    setAuditOpts({});
    setAuditFromExport(false);
    setJob((prev) => (prev?.state === 'running' ? prev : null));
  }, [file]);

  // The finished frame at the playhead, the same picture cut_frame gives an agent and the export makes.
  // Requests cached flows-media:// URL when available (preferUrl: true), with full legacy base64 fallback.
  useEffect(() => {
    if (!file || !cut) {
      frameAsk.current += 1;
      setFrame('');
      setFrameNote('');
      return undefined;
    }
    if (!visible || playing) return undefined;
    const ask = ++frameAsk.current;
    const timer = setTimeout(async () => {
      if (!cutEnd(cut)) {
        if (ask === frameAsk.current) { setFrame(''); setFrameNote('Add a clip, a title or a caption to see the picture.'); }
        return;
      }
      try {
        const got = await run('cut_frame', { cut: file, time: Math.min(playhead, Math.max(0, cutEnd(cut) - 0.01)), preferUrl: true });
        if (ask === frameAsk.current) {
          const src = resolveCutMediaSrc(got, 'image/png', bridge?.mediaFileUrl);
          setFrame(src);
          setFrameNote('');
        }
      } catch (e) { if (ask === frameAsk.current) setFrameNote(clean(e)); }
    }, 180);
    return () => clearTimeout(timer);
  }, [visible, file, cut, playhead, playing, run, bridge]);

  // Play: ref-driven CSS transform on the playhead needle + throttled DOM timecode (< 2 React commits/sec).
  // CutEditor itself stays at 0 React commits/sec during playback; PlayLayer syncs only on clip boundaries or ~1 Hz.
  const endRef = useRef(0);
  endRef.current = cut ? cutEnd(cut) : 0;
  const selectedRef = useRef(null);
  const paintPlayheadDom = useCallback((t) => {
    const px = toPx(t, zoomRef.current);
    const line = playheadLineRef.current;
    if (line) {
      line.style.transform = `translateX(${px}px)`;
      line.classList.toggle('at-start', px < 30);
    }
    const label = clock(t);
    const bubble = playheadBubbleRef.current;
    if (bubble && bubble.textContent !== label) bubble.textContent = label;
    const transport = transportTimeRef.current;
    if (transport) {
      const nextText = `${label} / ${clock(endRef.current)}`;
      if (transport.textContent !== nextText) transport.textContent = nextText;
    }
  }, []);

  useEffect(() => {
    studioStore.getState().setPlayheadMeta({
      cutFile: file,
      time: Math.round(playheadRef.current * 10) / 10,
      duration: endRef.current,
      playing,
    });
  }, [file, playhead, playing, cut]);

  useEffect(() => {
    if (!playing) { setRate(1); return undefined; }
    if (!visible || !endRef.current) { setPlaying(false); return undefined; }
    // Loop plays the selected item round and round (the whole cut when nothing is selected); Play starts from the
    // playhead, or from the start of the range when the playhead is outside it or at its end (#152).
    const range = loopRange(endRef.current, loop ? selectedRef.current : null);
    const at = playheadRef.current;
    const from = at < range.from - 0.01 || at >= range.to - 0.05 ? range.from : at;
    const started = performance.now();
    let frameId = 0;
    let lastTextPaint = 0;
    let lastLayerSync = started;
    let lastSig = playBoundarySignature(cutRef.current, from);
    playheadRef.current = from;
    paintPlayheadDom(from);
    playLayerSyncRef.current?.(from);

    const tick = (now) => {
      const { time, ended } = playTick(from, (now - started) / 1000, { rate, range, loop });
      playheadRef.current = time;
      const px = toPx(time, zoomRef.current);
      const line = playheadLineRef.current;
      if (line) {
        line.style.transform = `translateX(${px}px)`;
        line.classList.toggle('at-start', px < 30);
      }
      if (now - lastTextPaint >= 80 || ended) {
        lastTextPaint = now;
        const label = clock(time);
        const bubble = playheadBubbleRef.current;
        if (bubble && bubble.textContent !== label) bubble.textContent = label;
        const transport = transportTimeRef.current;
        if (transport) {
          const nextText = `${label} / ${clock(endRef.current)}`;
          if (transport.textContent !== nextText) transport.textContent = nextText;
        }
      }
      const sig = playBoundarySignature(cutRef.current, time);
      const hasActiveRamp = playLayers(cutRef.current, time).some((l) => hasSpeedRamp(l.item));
      if (sig !== lastSig || now - lastLayerSync >= (hasActiveRamp ? 120 : 900)) {
        lastSig = sig;
        lastLayerSync = now;
        playLayerSyncRef.current?.(time);
      }
      if (ended) {
        setPlayhead(time);
        setPlaying(false);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };
    frameId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frameId);
      setPlayhead(playheadRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, visible, rate, loop, loop ? selected : '']);

  // Export progress: subscribe to main-process push events when available, and reconcile via cut_export_status
  // if a fast export finished before subscribing or no push events arrive (e.g. standalone/browser mocks).
  const runningJobId = job?.state === 'running' ? (job.id || job.job || '') : '';
  useEffect(() => {
    if (!runningJobId) return undefined;
    let active = true;
    let lastPushAt = 0;
    const unsub = typeof bridge?.onCutExportProgress === 'function'
      ? bridge.onCutExportProgress((update) => {
        if (!active || !update) return;
        const updateId = update.id || update.job || '';
        if (updateId && updateId !== runningJobId) return;
        lastPushAt = Date.now();
        setJob(update);
      })
      : null;
    const poll = async () => {
      if (!active) return;
      if (lastPushAt && Date.now() - lastPushAt < 650) return;
      try {
        const next = await run('cut_export_status', { job: runningJobId });
        if (active && next) setJob(next);
      } catch (e) {
        if (active) setJob((prev) => (prev ? { ...prev, state: 'failed', error: clean(e) } : null));
      }
    };
    const quick = setTimeout(poll, 250);
    const timer = setInterval(poll, 700);
    return () => {
      active = false;
      clearTimeout(quick);
      clearInterval(timer);
      if (typeof unsub === 'function') unsub();
    };
  }, [runningJobId, run, bridge]);

  // #153: each clip's picture strip and each sound's wave, asked for once per file in the background. They are made
  // once on the desktop side and kept in a cache folder, so opening the cut again is quick.
  useEffect(() => {
    if (!visible || !cut || !bridge?.cutRun) return;
    for (const lane of cut.lanes) for (const item of lane.items) {
      if (!item.path || isPicture(item.path)) continue;
      const kind = lane.kind === 'sound' ? 'wave' : lane.kind === 'video' ? 'strip' : '';
      const key = `${kind}|${item.path}`;
      if (!kind || asked.current.has(key)) continue;
      asked.current.add(key);
      run(kind === 'wave' ? 'cut_wave' : 'cut_strip', kind === 'strip' ? { path: item.path, preferUrl: true } : { path: item.path })
        .then((got) => (kind === 'wave' ? setWaves : setStrips)((had) => ({ ...had, [item.path]: got })))
        .catch(() => { /* no pictures for this one: the plain bar stays */ });
    }
  }, [visible, cut, bridge, run]);
  useEffect(() => { setBpm(film.tempo || 0); }, [film.tempo]);
  // The sounds made on the Sound page, read each time the tab is shown: a narration made meanwhile shows its words.
  useEffect(() => {
    if (!visible || !desktop?.soundLibrary) return undefined;
    let gone = false;
    Promise.resolve(desktop.soundLibrary()).then((got) => { if (!gone) setSounds(Array.isArray(got?.items) ? got.items : []); }).catch(() => {});
    return () => { gone = true; };
  }, [visible, desktop]);
  /** What a clip says on the timeline: its shot's title, its song's name, or the words it speaks. */
  const labelOf = (lane, item) => (item.text ? { text: textAt(item, item.start), words: false } : clipLabel(item, { shot: lane.kind === 'video' ? byClip.get(item.id) : null, sound: lane.kind === 'sound' ? soundFor(sounds, item.path) : null }));

  /** One edit, then the cut is read again. */
  const apply = useCallback(async (edit, note = '') => {
    if (!file) return;
    setMessage('');
    // #270: when Studio made a new track for what was added, it says so (the note of the edit wins).
    try { const got = await run('cut_edit', { cut: file, edit }); await open(file); const made = [...(got?.placed || []).filter((p) => p.includes('a new track')), ...(got?.copied || [])]; if (note || made.length) setMessage(note || made.join(' ')); return true; }
    catch (e) { setMessage(clean(e)); return false; }
  }, [file, run, open]);
  const step = async (name) => { try { await run(name, { cut: file }); await open(file); } catch (e) { setMessage(clean(e)); } };

  const total = cut ? cutEnd(cut) : 0;
  const mix = mixOf(cut);
  const dips = useMemo(() => (cut ? duckRanges(cut) : []), [cut]);
  const items = useMemo(() => (cut ? cut.lanes.flatMap((lane) => lane.items.map((item) => ({ ...item, lane: lane.id, laneKind: lane.kind, role: laneRole(lane), ducks: laneDucks(lane) }))) : []), [cut]);
  const hasDialogueClips = useMemo(
    () => Boolean(cut?.lanes?.some((lane) => isDialogueLane(lane) && !lane.locked && Array.isArray(lane.items) && lane.items.some((item) => item?.id && item?.path))),
    [cut],
  );
  const chosen = items.find((i) => i.id === selected) || null;
  const laneChosen = selected.startsWith('lane:') ? cut?.lanes.find((l) => `lane:${l.id}` === selected) || null : null;
  selectedRef.current = chosen;
  const { marks } = rulerMarks(total, zoom);
  // #153: which shot and scene each clip is, where scenes start, and the beat grid from the music's tempo.
  const videoItems = useMemo(() => (cut?.lanes.filter((l) => l.kind === 'video').flatMap((l) => l.items).sort((a, b) => a.start - b.start) || []), [cut]);
  const { byClip, marks: sceneMarks } = useMemo(() => clipShots(videoItems, film.shots), [videoItems, film.shots]);
  const framePins = useMemo(() => (Array.isArray(cut?.framePins) ? cut.framePins : []), [cut]);
  const activeVideoAtPlayhead = useMemo(
    () => videoItems.find((item) => playhead >= item.start && playhead < item.start + item.length) || null,
    [videoItems, playhead],
  );
  const shotAtPlayhead = useMemo(
    () => (activeVideoAtPlayhead ? (byClip.get(activeVideoAtPlayhead.id) || shotOfClip(film.shots, activeVideoAtPlayhead.path)) : null),
    [activeVideoAtPlayhead, byClip, film.shots],
  );
  const visiblePinsOnFrame = useMemo(() => {
    if (playing) return [];
    return framePins.filter((p) => p.id === pinActiveId || Math.abs(p.time - playhead) <= 0.35);
  }, [framePins, pinActiveId, playhead, playing]);

  const pointInScreen = (e) => {
    const el = pinScreenRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return null;
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ];
  };
  const finishPinStroke = (points) => {
    pinStrokeRef.current = [];
    setPinStroke([]);
    pinPointerRef.current = null;
    if (!Array.isArray(points) || points.length < 2) return;
    let x0 = 1; let y0 = 1; let x1 = 0; let y1 = 0;
    for (const [px, py] of points) {
      x0 = Math.min(x0, px); y0 = Math.min(y0, py);
      x1 = Math.max(x1, px); y1 = Math.max(y1, py);
    }
    const w = Math.max(0.03, Math.min(1 - x0, x1 - x0));
    const h = Math.max(0.03, Math.min(1 - y0, y1 - y0));
    if (x1 - x0 < 0.01 && y1 - y0 < 0.01) {
      // Click without drag: drop a centered 12% circle around click point
      const cx = x0; const cy = y0;
      const bw = 0.14; const bh = 0.14;
      x0 = Math.max(0, Math.min(1 - bw, cx - bw / 2));
      y0 = Math.max(0, Math.min(1 - bh, cy - bh / 2));
      setPinDraft({
        time: Math.round(playhead * 1000) / 1000,
        bbox: { x: Math.round(x0 * 10000) / 10000, y: Math.round(y0 * 10000) / 10000, w: bw, h: bh },
        note: '',
        alsoShot: Boolean(shotAtPlayhead?.id),
        shot: shotAtPlayhead || null,
        itemId: activeVideoAtPlayhead?.id || '',
      });
      return;
    }
    setPinDraft({
      time: Math.round(playhead * 1000) / 1000,
      bbox: {
        x: Math.round(x0 * 10000) / 10000,
        y: Math.round(y0 * 10000) / 10000,
        w: Math.round(w * 10000) / 10000,
        h: Math.round(h * 10000) / 10000,
      },
      note: '',
      alsoShot: Boolean(shotAtPlayhead?.id),
      shot: shotAtPlayhead || null,
      itemId: activeVideoAtPlayhead?.id || '',
    });
  };
  const submitPinDraft = async (e) => {
    e?.preventDefault();
    if (!pinDraft || !file) return;
    const cleanNote = String(pinDraft.note || '').trim();
    if (!cleanNote) return;
    const cmd = {
      command: 'addFramePin',
      time: pinDraft.time,
      bbox: pinDraft.bbox,
      note: cleanNote,
      ...(pinDraft.shot?.number ? { shot: String(pinDraft.shot.number) } : {}),
      ...(pinDraft.itemId ? { itemId: String(pinDraft.itemId) } : {}),
    };
    const ok = await apply(cmd, `Pinned visual note at ${clock(pinDraft.time)}. Undo puts it back.`);
    if (!ok) return;
    if (pinDraft.alsoShot && pinDraft.shot?.id && desktop?.filmBoardUpdateDetails) {
      try {
        const existingPins = Array.isArray(pinDraft.shot.framePins) ? pinDraft.shot.framePins : [];
        const nextPinId = `pin${1 + Math.max(0, ...existingPins.map((p) => Number(String(p.id).replace(/\D/g, '')) || 0))}`;
        const nextPins = [...existingPins, { id: nextPinId, time: pinDraft.time, bbox: pinDraft.bbox, note: cleanNote }];
        const summaryLine = `[${clock(pinDraft.time)} @ ${Math.round(pinDraft.bbox.x * 100)}%,${Math.round(pinDraft.bbox.y * 100)}%] ${cleanNote}`;
        const nextShotNote = pinDraft.shot.note ? `${pinDraft.shot.note}\n${summaryLine}` : summaryLine;
        await desktop.filmBoardUpdateDetails({ notes: { patch: { shots: { [pinDraft.shot.id]: { framePins: nextPins, note: nextShotNote } } } } });
      } catch { /* cut pin already succeeded; board sync best-effort */ }
    }
    setPinDraft(null);
    setPinMode(false);
  };
  const grid = useMemo(() => (beats && bpm > 0 ? beatTimes(bpm, 0, Math.max(total, 10) + 10) : []), [beats, bpm, total]);
  const beatSource = useMemo(() => {
    const scoreClip = cut?.lanes
      ?.filter((l) => l.kind === 'sound' && ['songs', 'music'].includes(laneRole(l)))
      .flatMap((l) => l.items)[0];
    if (scoreClip?.path) return scoreClip;
    const anySound = cut?.lanes?.filter((l) => l.kind === 'sound').flatMap((l) => l.items)[0];
    if (anySound?.path) return anySound;
    return film.music ? { path: film.music, start: 0, in: 0, speed: 1 } : null;
  }, [cut, film.music]);
  const findBeatsOnTimeline = async () => {
    if (!beatSource?.path || findingBeats) return;
    setFindingBeats(true);
    setMessage('');
    try {
      const got = await run('cut_beats', { path: beatSource.path });
      const speed = Number(beatSource.speed) || 1;
      const inSec = Number(beatSource.in) || 0;
      const clipStart = Number(beatSource.start) || 0;
      const maxEnd = Math.max(total, 10) + 10;
      const mapped = (Array.isArray(got?.onsets) ? got.onsets : [])
        .map((o) => ({
          time: Math.round((clipStart + ((Number(o.time) || 0) - inSec) / speed) * 1000) / 1000,
          strength: Number(o.strength) || 0,
        }))
        .filter((o) => o.time >= 0 && o.time <= maxEnd);
      setDetectedBeats(mapped);
      if (Number(got?.bpm) > 0) setBpm(Math.round(Number(got.bpm)));
      setBeats(true);
      setMessage(`Found ${mapped.length} beat${mapped.length === 1 ? '' : 's'}${got?.bpm ? ` (${Math.round(Number(got.bpm))} BPM)` : ''}.`);
    } catch (e) {
      setMessage(`Could not detect beats: ${clean(e)}`);
    } finally {
      setFindingBeats(false);
    }
  };
  const snapVideoClipsToBeats = async () => {
    const targets = detectedBeats.length ? detectedBeats : grid;
    if (!videoItems.length || !targets.length) return;
    const res = snapClipsToBeats(videoItems, targets, 0.25);
    if (!res.commands.length) {
      setMessage('All video clips are already aligned to the nearest beats.');
      return;
    }
    await apply({ command: 'batch', commands: res.commands }, `Snapped ${res.moved} clip${res.moved === 1 ? '' : 's'} to beats.`);
  };
  const readClipTimings = useCallback(async (audioPath) => {
    if (!audioPath) return { found: false, timings: null };
    if (desktop?.cutTimings) return desktop.cutTimings(audioPath);
    return run('cut_timings', { path: audioPath });
  }, [desktop, run]);
  const generateAutoCaptions = async (item, preloadedTimings = null) => {
    if (!item?.path) return;
    setMessage('');
    try {
      const res = preloadedTimings ? { found: true, timings: preloadedTimings } : await readClipTimings(item.path);
      if (!res?.found || !res?.timings) {
        setMessage('No narration timings found beside this audio clip. Narrate a script in Sound to create timed captions automatically.');
        return;
      }
      const capLane = cut?.lanes?.find((l) => l.id === 'caption');
      const styleId = capLane?.style?.house || 'caption';
      const commands = timingsToCaptionItems({
        timings: res.timings,
        clipStart: item.start || 0,
        clipIn: item.in || 0,
        clipLength: item.length,
        speed: item.speed || 1,
        styleId,
        lane: 'caption',
        highlightColour: '#FFD400',
      });
      if (!commands.length) {
        setMessage('No spoken words fell inside this clip range.');
        return;
      }
      await apply(
        { command: 'batch', commands },
        `Added ${commands.length} timed caption${commands.length === 1 ? '' : 's'} with word highlights.`,
      );
    } catch (e) {
      setMessage(clean(e));
    }
  };
  const width = toPx(Math.max(total, 10) + 10, zoom);

  // Dragging an item: the command is worked out on every move and drawn, then sent once on release.
  const startDrag = (event, item, mode) => {
    event.stopPropagation(); event.preventDefault();
    setSelected(item.id);
    // #270: an item on a locked track is selected but not dragged.
    if (cut?.lanes.find((l) => l.items.some((i) => i.id === item.id))?.locked) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag({ item, mode, x: event.clientX, y: event.clientY, command: null });
  };
  const moveDrag = (event) => {
    if (!drag) return;
    const delta = toSeconds(event.clientX - drag.x, zoom);
    const points = [...snapPoints(cut, { except: drag.item.id, playhead }), ...grid.map((b) => b.time), ...(beats ? detectedBeats.map((b) => b.time) : [])];
    // #166: a sound dragged up or down onto another sound lane moves there (the lane under the pointer); #270: a clip
    // onto another video lane too, and so on for each kind. A locked lane takes nothing.
    const over = drag.mode === 'move' ? document.elementsFromPoint(event.clientX, event.clientY).find((el) => el.dataset?.lane)?.dataset : null;
    const from = cut.lanes.find((l) => l.items.some((i) => i.id === drag.item.id));
    const target = over && cut.lanes.find((l) => l.id === over.lane);
    const toLane = target && from && target.kind === from.kind && target.id !== from.id && !target.locked ? target.id : '';
    let command = dragCommand(drag.item, drag.mode, delta, (snap ? event.altKey : !event.altKey) ? {} : { points, within: toSeconds(8, zoom) });
    if (toLane) command = { command: 'move', id: drag.item.id, start: command?.start ?? drag.item.start, lane: toLane };
    setDrag({ ...drag, command, toLane });
  };
  const endDrag = async () => {
    if (!drag) return;
    const { command } = drag;
    setDrag(null);
    if (command) await apply(command);
  };
  /** Where an item is drawn: its own place, or where the drag would put it. */
  const shape = (item) => {
    const c = drag?.item.id === item.id ? drag.command : null;
    if (!c) return { start: item.start, length: item.length };
    return { start: c.start ?? item.start, length: c.length ?? item.length };
  };

  const timelineRef = useRef(null);
  const scrubCleanupRef = useRef(null);
  useEffect(() => () => scrubCleanupRef.current?.(), []);
  const timeAt = (clientX) => { const box = timelineRef.current.getBoundingClientRect(); const fps = cut?.fps || 30; return Math.max(0, Math.round(toSeconds(clientX - box.left - timelineRef.current.clientLeft + timelineRef.current.scrollLeft, zoom) * fps) / fps); };
  const scrub = (event) => {
    if (event.button !== 0) return;
    scrubCleanupRef.current?.();
    setPlaying(false);
    setPlayhead(Math.min(timeAt(event.clientX), Math.max(total, 0)));
    const move = (e) => { if (timelineRef.current) setPlayhead(Math.min(timeAt(e.clientX), Math.max(total, 0))); };
    const done = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      if (scrubCleanupRef.current === done) scrubCleanupRef.current = null;
    };
    scrubCleanupRef.current = done;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
  };
  // #243: with a film open, files from other folders are copied into its media folder first (a bar shows how far).
  const [bringing, setBringing] = useState(null);
  // #301: how far an animation page's drawing is (frames, then saving), with Stop.
  const [drawingAnim, setDrawingAnim] = useState(null);
  useEffect(() => desktop.onCutAnimationProgress?.((p) => setDrawingAnim((had) => (had ? p : had))), [desktop]);
  // Copies started here or by an agent's add_media both report through cut-media-progress.
  useEffect(() => desktop.onCutMediaProgress?.((p) => setBringing(p.fraction < 1 ? p : null)), [desktop]);
  const bring = async (paths) => {
    paths = paths.filter((p) => laneForFile(p)); // only footage, pictures and sound are copied in
    if (!film.root || !desktop.cutBringMedia || !paths.length) return paths;
    setBringing({ fraction: 0, name: '' });
    try { return await desktop.cutBringMedia(paths); }
    catch (e) { setMessage(`The files could not be copied into the film: ${plainError(e?.message || e)}`); return []; }
    finally { setBringing(null); }
  };
  const dropFiles = async (event) => {
    event.preventDefault(); setDropping(false);
    const dropped = [...(event.dataTransfer?.files || [])].map((f) => desktop.pathForFile?.(f)).filter(Boolean);
    const paths = await bring(dropped);
    const edit = addFilesCommand(paths, timeAt(event.clientX));
    if (edit) await apply(edit); else if (dropped.length && !dropped.some((p) => laneForFile(p))) setMessage('Drop videos, pictures or sound files.');
  };
  const addFiles = async () => {
    const paths = await bring(await desktop.cutPickMedia());
    const edit = addFilesCommand(paths, laneEnd(cut, 'video'));
    if (edit) await apply(edit);
  };
  const addMedia = (path, at) => { const edit = addFilesCommand([path], at === undefined ? laneEnd(cut, 'video') : at); if (edit) apply(edit, `${fileName(path)} added.`); };
  const addShot = (shot, at) => apply({ command: 'addSequence', lane: 'video', ...(at === undefined ? {} : { start: at }), clips: [{ path: shot.file }] }, `Shot ${shot.number} added.`);
  // Stage 3 (0.6.290): Searchable Footage Bin — debounced zero-GPU search over dialogue timings, subtitles & visual notes.
  useEffect(() => {
    const trimmed = footageQuery.trim();
    const seq = ++footageSearchSeqRef.current;
    if (!visible || !desktop?.cutRun || !trimmed) {
      setFootageSearch(null);
      return undefined;
    }
    setFootageSearch((prev) => ({ hits: prev?.hits || [], totalHits: prev?.totalHits || 0, indexedFiles: prev?.indexedFiles || 0, loading: true, error: '' }));
    const timer = setTimeout(async () => {
      try {
        const res = await run('cut_search_footage', { query: trimmed, kind: footageKind, limit: 15, ...(file ? { cut: file } : {}) });
        if (footageSearchSeqRef.current !== seq) return;
        setFootageSearch({
          loading: false,
          hits: Array.isArray(res?.hits) ? res.hits : [],
          totalHits: Number(res?.totalHits) || 0,
          indexedFiles: Number(res?.indexedFiles) || 0,
          error: '',
        });
      } catch (e) {
        if (footageSearchSeqRef.current !== seq) return;
        setFootageSearch({ loading: false, hits: [], totalHits: 0, indexedFiles: 0, error: clean(e) });
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [visible, desktop, run, footageQuery, footageKind, file, film.root]);

  const timelineMatchForHit = useCallback((hit) => {
    if (!hit?.file || !items.length) return null;
    const matches = items.filter((item) => item.path && same(item.path, hit.file));
    if (!matches.length) return null;
    const t = Number(hit.start) || 0;
    const covering = matches.find((item) => {
      const clipIn = Number(item.in) || 0;
      const clipOut = clipIn + (Number(item.length) || 0) * (Number(item.speed) || 1);
      return t >= clipIn - 0.05 && t <= clipOut + 0.05;
    });
    return covering || matches[0];
  }, [items]);

  const jumpToHit = useCallback((hit) => {
    const match = timelineMatchForHit(hit);
    if (!match) return;
    const speed = Number(match.speed) > 0 ? Number(match.speed) : 1;
    const clipIn = Number(match.in) || 0;
    const hitTime = Number(hit.start) || 0;
    const offset = Math.max(0, (hitTime - clipIn) / speed);
    const target = Math.round(Math.max(match.start, Math.min(match.start + match.length, match.start + offset)) * 1000) / 1000;
    setPlaying(false);
    setSelected(match.id);
    setPlayhead(target);
    const range = formatHitRange(hit.start, hit.end);
    setMessage(`Jumped to ${hit.clipName}${range ? ` (${range})` : ''}.`);
  }, [timelineMatchForHit]);

  const dropHit = useCallback(async (hit) => {
    if (!file || !hit?.file) return;
    const at = Math.round(Math.min(playhead, Math.max(total, 0)) * 1000) / 1000;
    const hitStart = Math.max(0, Number(hit.start) || 0);
    const hitEnd = Number(hit.end) || 0;
    const hasSubclip = hitEnd > hitStart && (hit.matchKind === 'dialogue' || hitStart > 0);
    const subLength = hasSubclip ? Math.max(0.25, Math.round((hitEnd - hitStart) * 1000) / 1000) : 0;
    const range = hasSubclip ? formatHitRange(hitStart, hitEnd) : '';
    const subCmd = {
      command: 'addItem',
      start: at,
      path: hit.file,
      ...(hasSubclip ? { in: Math.round(hitStart * 1000) / 1000, length: subLength } : {}),
    };
    const note = `Dropped ${hit.clipName}${range ? ` (${range})` : ''} at playhead.`;
    const ok = await apply(subCmd, note);
    if (ok) {
      setPlaying(false);
      setPlayhead(at);
      return;
    }
    if (hasSubclip) {
      const fallbackOk = await apply({ command: 'addItem', start: at, path: hit.file }, `Dropped ${hit.clipName} at playhead.`);
      if (fallbackOk) {
        setPlaying(false);
        setPlayhead(at);
      }
    }
  }, [file, playhead, total, apply]);
  // #244: a picture (such as a logo) on the overlay lane, at the playhead, above the video. #301: or a see-through video.
  const addPicture = async () => {
    const paths = await bring(await desktop.cutPickMedia());
    if (!paths.length) return;
    const pictures = paths.every((p) => isPicture(p));
    await apply({ command: 'batch', commands: paths.map((path) => ({ command: 'addItem', lane: 'overlay', start: Math.min(playhead, Math.max(total, 0)), path })) }, pictures ? 'Picture added on top. Move and size it in the panel.' : 'Added on top. Move and size it in the panel.');
  };
  const pickLut = useCallback(async () => {
    if (!desktop?.cutPickLut) return '';
    try { return String((await desktop.cutPickLut()) || ''); }
    catch (e) { setMessage(clean(e)); return ''; }
  }, [desktop]);
  // #301: an animation page (captions, countdown, HUD, end card drawn in code) drawn see-through and laid on top.
  const addAnimation = async () => {
    const page = await desktop.cutPickPage?.();
    if (!page) return;
    setBusy('Drawing the animation… a minute-long one takes about 3 minutes.'); setMessage(''); setDrawingAnim({ stage: 'start' });
    try {
      const got = await run('cut_add_animation', { cut: file, page, start: Math.min(playhead, Math.max(total, 0)) });
      await open(file);
      setMessage(`Animation added on top, ${Math.round(got.seconds * 10) / 10} s${got.drawn_again ? '' : ' (drawn before, so used again)'}.`);
    } catch (e) { setMessage(clean(e)); } finally { setBusy(''); setDrawingAnim(null); }
  };
  const addMotionPresetFromModal = async (payload) => {
    if (!file || !desktop?.wave4AddMotionPreset) return;
    setBusy('Adding motion graphic…'); setMessage(''); setDrawingAnim({ stage: 'start' });
    try {
      const saved = await desktop.wave4AddMotionPreset({
        cutFile: file,
        presetId: payload.presetId,
        format: payload.format,
        duration: payload.duration,
        ...(payload.options || {}),
        html: payload.html,
      });
      if (!saved?.file) throw new Error('Motion graphic HTML could not be saved.');
      const got = await run('cut_add_animation', { cut: file, page: saved.file, start: Math.min(playhead, Math.max(total, 0)) });
      await open(file);
      setMessage(`Motion graphic added on top, ${Math.round((got?.seconds || payload.duration || 3) * 10) / 10} s.`);
    } catch (e) { setMessage(clean(e)); throw e; } finally { setBusy(''); setDrawingAnim(null); }
  };
  const exportPostPack = async () => {
    if (!file || !desktop?.wave4ExportPostPack) return;
    setBusy('Exporting Post Pack…'); setMessage('');
    try {
      const captionLines = (cut?.lanes || [])
        .filter((l) => l.kind === 'caption' || l.kind === 'title')
        .flatMap((l) => l.items || [])
        .filter((i) => i.text)
        .sort((a, b) => (a.start || 0) - (b.start || 0))
        .map((i) => i.text.trim())
        .filter(Boolean);
      const videoPath = job?.state === 'done' && job.file ? job.file : (videoItems[0]?.path || '');
      const packLabel = current?.cut || film?.name || 'post-pack';
      const res = await desktop.wave4ExportPostPack({
        packName: packLabel,
        title: packLabel,
        videoPath,
        thumbnailPath: lastThumb || '',
        captionText: captionLines.join('\n'),
        brandId: activeBrand?.id || '',
        brand: activeBrand || null,
        cutFile: file,
      });
      if (res && !res.canceled) {
        const count = Array.isArray(res.files) ? res.files.length : 0;
        setMessage(`Post pack saved to ${res.folder || res.manifestFile} (${count} file${count === 1 ? '' : 's'}).`);
      }
    } catch (e) { setMessage(clean(e)); } finally { setBusy(''); }
  };
  const addText = (lane) => apply({ command: 'addItem', lane, start: Math.min(playhead, Math.max(total, 0)), length: 3, text: lane === 'title' ? 'Title' : 'Caption' });
  const split = () => {
    const target = chosen && playhead > chosen.start && playhead < chosen.start + chosen.length ? chosen : cut.lanes.filter((l) => l.kind === 'video').map((l) => itemAt(l, playhead)).filter(Boolean).at(-1);
    if (!target) { setMessage('Put the playhead over a clip to split it.'); return; }
    apply({ command: 'split', id: target.id, at: playhead });
  };
  /** Swaps a clip for another take of its shot: the same length when the take is long enough, else the whole take. */
  const swapTake = async (item, take) => {
    try { await run('cut_edit', { cut: file, edit: swapTakeCommand(item, take) }); }
    catch (e) {
      if (!/is only [\d.]+ s long/.test(clean(e))) throw e;
      await run('cut_edit', { cut: file, edit: swapTakeCommand(item, take, { keepLength: false }) });
    }
  };
  const useTake = async (item, take) => { setMessage(''); try { await swapTake(item, take); setHandPicked((had) => new Set(had).add(item.id)); await open(file); setMessage(`${fileName(take)} is in.`); } catch (e) { setMessage(clean(e)); } };
  const outdated = cut ? outdatedTakes(cut, film.shots).filter((o) => !handPicked.has(o.item.id)) : [];
  const useChosenTakes = async () => {
    setMessage('');
    try { for (const o of outdated) await swapTake(o.item, o.file); await open(file); setMessage(`Swapped in the chosen take of ${outdated.map((o) => `shot ${o.shot.number}`).join(', ')}.`); }
    catch (e) { await open(file).catch(() => {}); setMessage(clean(e)); }
  };
  // #151: a cut that is not the film's shape (made before the film was tall, or before the fix), and a cut without the
  // film's music, each get one button.
  const wrongShape = !!(cut && film.root && cutShape(cut) !== filmShape(film.shape) && same(file.replace(/[\\/][^\\/]+$/, ''), `${film.root}/07-export`));
  const reshape = () => apply(film.shape === 'tall' ? { command: 'setSize', width: 1080, height: 1920 } : { command: 'setSize', width: 1920, height: 1080 }, `The cut is ${film.shape === 'tall' ? '1080 x 1920 (9:16)' : '1920 x 1080 (16:9)'} now. Undo puts it back.`).then(refreshList);
  const noMusic = !!(cut && film.music && total > 0 && !items.some((i) => same(i.path, film.music)));
  const addMusic = async () => { setMessage(''); try { await run('cut_add_music', { cut: file }); await open(file); setMessage(`${fileName(film.music)} is on the Sound lane.`); } catch (e) { setMessage(clean(e)); } };
  const remove = () => { if (chosen) { apply({ command: 'remove', id: chosen.id }); setSelected(''); } };
  // Export asks where the video is going first (#155), then starts with that preset.
  const askExport = () => { setChoice((c) => ({ ...c, preset: defaultPreset(cut) })); exportBox.current?.showModal(); };
  const exportIt = async () => { setMessage(''); try { setJob({ ...(await run('cut_export', { cut: file, preset: choice.preset, fit: choice.fit, ...(choice.stems ? { stems: true } : {}) })), state: 'running', step: 'starting', progress: 0 }); } catch (e) { setMessage(clean(e)); } };
  const stopExport = async () => { try { setJob(await run('cut_export_stop', { job: job?.job || job?.id })); } catch (e) { setMessage(clean(e)); } };
  const chosenPlan = cut ? presetPlan(cut, choice.preset, choice.fit) : null;
  const quickAudit = useMemo(() => (cut ? auditCut(cut) : null), [cut]);
  const runCutAudit = async (opts = {}, { fromExport = false } = {}) => {
    if (!file) return;
    const reqSeq = ++auditSeqRef.current;
    const targetFile = file;
    const nextOpts = { ...opts };
    setAuditOpts(nextOpts);
    setAuditFromExport(Boolean(fromExport));
    setAuditOpen(true);
    setAuditLoading(true);
    setAuditError('');
    try {
      const res = await run('cut_audit', { cut: targetFile, ...nextOpts, inlineImages: false });
      if (reqSeq !== auditSeqRef.current || currentRef.current?.file !== targetFile) return;
      setAuditResult(res);
    } catch (e) {
      if (reqSeq !== auditSeqRef.current || currentRef.current?.file !== targetFile) return;
      setAuditError(clean(e) || 'Could not audit this cut.');
    } finally {
      if (reqSeq === auditSeqRef.current) setAuditLoading(false);
    }
  };
  const closeAudit = () => {
    setAuditOpen(false);
    setAuditFromExport(false);
  };
  const jumpToAuditIssue = (issue) => {
    closeAudit();
    setPlaying(false);
    const beat = issue?.beatIndex != null
      ? auditResult?.beats?.find((b) => Number(b.index) === Number(issue.beatIndex))
      : null;
    const targetItemId = issue?.itemId || beat?.itemId || '';
    const rawStart = issue?.start ?? beat?.start;
    const hasStart = rawStart !== undefined && rawStart !== null && rawStart !== '' && Number.isFinite(Number(rawStart));
    if (targetItemId) setSelected(targetItemId);
    if (hasStart) {
      const t = Math.max(0, Math.min(Number(rawStart), Math.max(total, 0)));
      setPlayhead(t);
      if (timelineRef.current) {
        const targetX = Math.max(0, toPx(t, zoom) - Math.round(timelineRef.current.clientWidth * 0.35));
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
        timelineRef.current.scrollTo({ left: targetX, behavior: reduced ? 'auto' : 'smooth' });
      }
    }
  };
  const makeCut = async () => {
    try {
      const made = await run('cut_new', { name: naming.name, vertical: naming.vertical });
      setNaming(null); await refreshList(); await open(made.file); setSelected(''); setPlayhead(0);
    } catch (e) { setMessage(clean(e)); }
  };
  const openAssembly = async () => {
    try {
      const movie = await desktop.openMovie?.();
      if (!movie) return;
      const made = await run('cut_from_movie', { movie, name: freeName(movie.name || 'assembly', cuts) });
      await refreshList(); await open(made.file);
    } catch (e) { setMessage(clean(e)); }
  };
  const fromFilm = async () => {
    try { const made = await run('cut_from_film', { name: freeName(`${film.name}-takes`, cuts) }); await refreshList(); await open(made.file); setMessage(made.note || ''); }
    catch (e) { setMessage(clean(e)); }
  };
  const fromStills = async () => {
    try {
      const made = await run('cut_from_stills', { name: freeName(`${film.name || 'film'}-stills`, cuts) });
      await refreshList();
      await open(made.file);
      setSelected('');
      setPlayhead(0);
      setMessage(made.note || '');
    } catch (e) {
      setMessage(clean(e));
    }
  };
  const tightenDialogue = async () => {
    if (!file || !cut || !hasDialogueClips || tighteningDialogue) return;
    setTighteningDialogue(true);
    setMessage('');
    try {
      const spanRes = await run('cut_audible_spans', { cut: file });
      const spans = spanRes?.spans || {};
      const plan = planDialogueTightenCommands(cut, spans);
      if (!plan.commands.length) {
        setMessage('Dialogue clips are already tight.');
        return;
      }
      const parts = [];
      if (plan.tightenedCount > 0) parts.push(`trimmed ${plan.tightenedCount} clip${plan.tightenedCount === 1 ? '' : 's'}`);
      if (plan.overlappedCount > 0) parts.push(`overlapped ${plan.overlappedCount} seam${plan.overlappedCount === 1 ? '' : 's'}`);
      const summary = parts.length
        ? `Tightened dialogue (${parts.join(', ')}). Undo puts it back.`
        : `Tightened dialogue (${plan.commands.length} edit${plan.commands.length === 1 ? '' : 's'}). Undo puts it back.`;
      await apply({ command: 'batch', commands: plan.commands }, summary);
    } catch (e) {
      setMessage(clean(e));
    } finally {
      setTighteningDialogue(false);
    }
  };

  // Keys: Space plays and pauses; Delete removes, S splits, Ctrl+Z / Ctrl+Y undo and redo, arrows step a frame, Home / End jump.
  const keyHandlerRef = useRef(null);
  keyHandlerRef.current = (e) => {
    if (auditOpen || showLanguages || showCodeShort || /input|textarea|select/i.test(e.target?.tagName || '') || e.target?.closest?.('[role=separator], dialog')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); step(e.shiftKey ? 'cut_redo' : 'cut_undo'); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); step('cut_redo'); }
    else if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); if (total && job?.state !== 'done') setPlaying((p) => !p); }
    // J / K / L (#152): K stops, L plays and a second L plays at double speed, J stops and goes back 2 s.
    else if (e.key.toLowerCase() === 'k' && !e.ctrlKey && !e.metaKey) setPlaying(false);
    else if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey) { if (!total || job?.state === 'done') return; if (playing) setRate(2); else setPlaying(true); }
    else if (e.key.toLowerCase() === 'j' && !e.ctrlKey && !e.metaKey) { setPlaying(false); setPlayhead((t) => Math.max(0, t - 2)); }
    else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) setBig((b) => !b);
    else if (e.key.toLowerCase() === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey) { if (cut && total) { setPlaying(false); setPinMode((m) => !m); } }
    else if (e.key === 'Escape' && pinDraft) { setPinDraft(null); }
    else if (e.key === 'Escape' && pinMode) { setPinMode(false); setPinStroke([]); }
    else if (e.key === 'Escape' && big) setBig(false);
    else if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) split();
    else if (e.key === 'ArrowLeft') { setPlaying(false); setPlayhead((t) => Math.max(0, t - 1 / (cut?.fps || 30))); }
    else if (e.key === 'ArrowRight') { setPlaying(false); setPlayhead((t) => Math.min(total, t + 1 / (cut?.fps || 30))); }
    else if (e.key === 'Home') { setPlaying(false); setPlayhead(0); }
    else if (e.key === 'End') { setPlaying(false); setPlayhead(total); }
  };
  useEffect(() => {
    if (!visible || !file) return undefined;
    const onKey = (e) => keyHandlerRef.current?.(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, file]);

  if (!desktop?.cutRun) return <main className="movie-content"><p className="help-info">Open the AnythingO Studio desktop app to use the editor.</p></main>;
  const undoSteps = cut?.history?.undo?.length || 0; const redoSteps = cut?.history?.redo?.length || 0;
  const tall = cut && cut.size.h > cut.size.w;
  // #244: the overlay lane is last in the file but shown under the video lane, where it is drawn.
  const lanesShown = (cut?.lanes ? shownLanes(cut.lanes) : null) || [{ id: 'video', kind: 'video', items: [] }, { id: 'sound', kind: 'sound', items: [] }];
  // What a track is called on screen and to a screen reader: its number and name, as in its header (V2 B-roll).
  const nameOf = (lane) => (cut ? [trackTag(cut, lane), trackTitle(cut, lane)].filter(Boolean).join(' ') : lane.kind === 'video' ? 'V1 Video' : 'A1 Score');
  const addTrack = (kind) => apply({ command: 'addLane', kind, keep: true, ...(kind === 'sound' ? { role: 'music' } : {}) });

  return <div className="cut-editor">
    <div className="cut-toolbar" role="toolbar" aria-label="Cut">
      <label className="cut-pick">Cut<select value={file} onChange={(e) => { if (e.target.value) open(e.target.value).then(() => { setSelected(''); setPlayhead(0); }).catch((er) => setMessage(clean(er))); }}>
        {!file && <option value="">No cut yet</option>}
        {cuts.filter((c) => !c.problem).map((c) => <option key={c.file} value={c.file}>{c.cut} · {c.size}</option>)}
      </select></label>
      <span className="cut-sep" aria-hidden="true" />
      <button onClick={() => setNaming({ name: freeName(film.name ? `${film.name}-short` : 'my-cut', cuts), vertical: true })}><LineIcon name="plus" /> New cut</button>
      {film.root && <button onClick={fromFilm} title="A new cut with every chosen take of the film, in board order">From the film's takes</button>}
      {film.root && <button type="button" disabled={!!busy} onClick={fromStills} title="A new narrated-stills cut from the film's approved shot stills and spoken lines">From stills</button>}
      <button onClick={openAssembly} title="Open a saved .movie.json assembly as a new cut">Open assembly</button>
      <span className="cut-gap" />
      <span className="cut-pair">
      <button disabled={!undoSteps} onClick={() => step('cut_undo')} aria-label="Undo" title="Undo (Ctrl+Z)"><LineIcon name="undo" /></button>
      <button disabled={!redoSteps} onClick={() => step('cut_redo')} aria-label="Redo" title="Redo (Ctrl+Y)"><LineIcon name="redo" /></button>
      </span>
      {cut && <label className="check cut-loud" title="Makes the export about as loud as YouTube, Instagram and other sites expect (-14 LUFS)"><input type="checkbox" checked={mix.loudness} onChange={(e) => apply({ command: 'setMix', loudness: e.target.checked })} /> Level for posting</label>}
      {desktop?.brandList && <button type="button" className={activeBrand ? 'cut-brand-active' : ''} onClick={() => setShowBrandKits(true)} title={activeBrand ? `Active brand: ${activeBrand.name}. Manage Brand Kits or apply to this cut.` : 'Manage Brand Kits and apply brand styles to this cut'}><LineIcon name="palette" size={14} /> Brand</button>}
      <button disabled={!file || !total} onClick={() => thumbBox.current?.open(Math.min(playhead, Math.max(0, total - 0.01)))} title="A picture for YouTube from the frame at the playhead, with big words">Thumbnail</button>
      {desktop?.wave4ExportPostPack && <button type="button" disabled={!file || !total || !!busy} onClick={exportPostPack} title="Export a ready-to-post folder with video, thumbnail, captions and manifest">Post pack</button>}
      <button type="button" onClick={() => setShowLanguages(true)} title="Build and verify 1:1 synced multi-language audio tracks (Telugu, Hindi, or any Maya 2 language) with two-pass -14 LUFS ducked mix"><LineIcon name="globe" size={14} /> Languages</button>
      <button type="button" onClick={() => setShowCodeShort(true)} title="Code-Drawn Short Runner: bind external HTML/Canvas/Three.js scene folder, pass Voice & 12-frame Keyframes gates, render 1080x1920 30fps and run Whisper + LUFS QA"><LineIcon name="code" size={14} /> Code Short</button>
      <button type="button" disabled={!file || !total || !!busy} onClick={() => runCutAudit()} title="Audit & Preview: check timeline for repeated clips, gaps, over-trims, static holds, and preview video/sheets"><LineIcon name="eye" size={14} /> Audit</button>
      <button className="primary" disabled={!file || !total || job?.state === 'running'} onClick={askExport}><LineIcon name="film" /> Export MP4</button>
    </div>
    {naming && <form className="cut-naming" onSubmit={(e) => { e.preventDefault(); makeCut(); }}>
      <label>Name<input autoFocus value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} /></label>
      <label className="check"><input type="checkbox" checked={naming.vertical} onChange={(e) => setNaming({ ...naming, vertical: e.target.checked })} /> Vertical (1080 x 1920, for Shorts)</label>
      <button className="primary" type="submit">Make it</button><button type="button" onClick={() => setNaming(null)}>Cancel</button>
    </form>}
    {(message || busy) && <p className={`movie-message${drawingAnim ? ' cut-drawing' : ''}`} role="status">{busy ? (drawingAnim ? drawingWords(drawingAnim) : busy) : message}{drawingAnim && <button type="button" onClick={() => desktop.cutAnimationStop?.()}>Stop</button>}</p>}
    <CutThumbnail ref={thumbBox} run={run} file={file} wide={!cut || cut.size.w >= cut.size.h} activeBrand={activeBrand} onSaved={(got) => setLastThumb(got?.file || '')} onShowFolder={(f) => desktop.showFolder?.(f.replace(/[\\/][^\\/]+$/, ''))} />
    {showBrandKits && (
      <BrandKitModal
        open={showBrandKits}
        onClose={() => setShowBrandKits(false)}
        desktop={desktop}
        cut={cut}
        onPickLogo={desktop?.brandPickLogo}
        onChange={({ brands, activeId }) => {
          setActiveBrand((brands || []).find((b) => b.id === activeId) || null);
          window.dispatchEvent(new Event('flows-brand-changed'));
        }}
        onApplyToCut={async (brand, batch) => {
          const edit = Array.isArray(batch) ? { command: 'batch', commands: batch } : batch;
          if (edit?.commands?.length) await apply(edit, `Applied "${brand.name}" to this cut.`);
        }}
      />
    )}
    {showMotionPresets && (
      <MotionPresetModal
        open={showMotionPresets}
        onClose={() => setShowMotionPresets(false)}
        activeBrand={activeBrand}
        initialFormat={tall ? 'vertical' : 'wide'}
        onAddToTimeline={addMotionPresetFromModal}
      />
    )}
    {showLanguages && (
      <LanguagesPanel
        open={showLanguages}
        onClose={() => setShowLanguages(false)}
        desktop={desktop}
        cut={cut}
        cutFile={file}
        film={film}
        projectHome={projectHome}
      />
    )}
    {showCodeShort && (
      <CodeShortPanel
        open={showCodeShort}
        onClose={() => setShowCodeShort(false)}
        desktop={desktop}
        film={film}
        projectHome={projectHome}
      />
    )}
    <dialog ref={exportBox} className="cut-export-choice" aria-labelledby="cut-export-title" closedby="any" onClose={(e) => { const go = e.currentTarget.returnValue === 'export'; e.currentTarget.returnValue = ''; if (go) exportIt(); }}>
      <form method="dialog">
        <h2 id="cut-export-title">Where is this video going?</h2>
        <fieldset className="cut-presets" aria-label="Export preset">
          {PRESETS.map((p) => { const plan = cut ? presetPlan(cut, p.id) : null; return <label key={p.id} className={choice.preset === p.id ? 'on' : ''}>
            <input type="radio" name="preset" value={p.id} checked={choice.preset === p.id} onChange={() => setChoice({ ...choice, preset: p.id })} />
            <span><b>{p.name}</b>{plan ? <em>{plan.w} x {plan.h}</em> : null}<small>{p.note}</small></span></label>; })}
        </fieldset>
        {chosenPlan && chosenPlan.fit !== 'none' && <fieldset className="cut-fit"><legend>This cut is {cut.size.h > cut.size.w ? 'tall' : 'wide'} and {PRESETS.find((p) => p.id === choice.preset)?.name} is {chosenPlan.h > chosenPlan.w ? 'tall' : 'wide'}. Fit it how?</legend>
          <label><input type="radio" name="fit" value="bars" checked={choice.fit === 'bars'} onChange={() => setChoice({ ...choice, fit: 'bars' })} /> The whole picture, with bars</label>
          <label><input type="radio" name="fit" value="fill" checked={choice.fit === 'fill'} onChange={() => setChoice({ ...choice, fit: 'fill' })} /> Fill the frame from the centre (the edges are cut off)</label>
        </fieldset>}
        <label className="cut-stems-choice"><input type="checkbox" checked={choice.stems} onChange={(e) => setChoice({ ...choice, stems: e.target.checked })} /> Also save the sound stems (one WAV per lane) and a cue sheet, to finish the mix in any audio app or DAW (such as Logic, Ableton, Pro Tools, or FL Studio)</label>
        <p className="hint">The cut itself is not changed. Studio uses your graphics card's video encoder when it works, else the processor.</p>
        {quickAudit?.counts?.error > 0 && (() => {
          const topIssue = quickAudit.issues?.find((i) => i.severity === 'error') || quickAudit.issues?.[0];
          const topSummary = topIssue ? `${topIssue.badge ? `${topIssue.badge}: ` : ''}${topIssue.message}` : '';
          return (
            <div className="cut-export-audit-warn" role="alert">
              <div>
                <strong>{quickAudit.counts.error} audit error{quickAudit.counts.error === 1 ? '' : 's'} detected</strong>
                {topSummary ? <span> ({topSummary})</span> : null}
                <span> — Review Audit or Export Anyway</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  exportBox.current?.close();
                  runCutAudit({}, { fromExport: true });
                }}
              >
                Review Audit
              </button>
            </div>
          );
        })()}
        <div className="cut-export-buttons"><button value="cancel">Cancel</button><button value="export" className="primary" autoFocus>{quickAudit?.counts?.error > 0 ? 'Export MP4 anyway' : 'Export MP4'}</button></div>
      </form>
    </dialog>
    <AuditPreviewModal
      open={auditOpen}
      onClose={closeAudit}
      loading={auditLoading}
      error={auditError}
      result={auditResult}
      mediaUrl={fileUrl}
      onRerun={(nextOpts) => runCutAudit({ ...auditOpts, ...(nextOpts || {}) }, { fromExport: auditFromExport })}
      onJumpToIssue={jumpToAuditIssue}
      onShowFolder={desktop?.showFolder ? () => {
        const target = auditResult?.outputDir
          || auditResult?.sheets?.[0]?.file?.replace(/[\\/][^\\/]+$/, '')
          || auditResult?.video?.file?.replace(/[\\/][^\\/]+$/, '')
          || file.replace(/[\\/][^\\/]+$/, '');
        if (target) desktop.showFolder(target);
      } : undefined}
      exportPrompt={auditFromExport && auditResult?.counts?.error > 0 ? `${auditResult.counts.error} audit error${auditResult.counts.error === 1 ? '' : 's'} found before export.` : ''}
      onExportAnyway={auditFromExport ? () => { closeAudit(); exportIt(); } : null}
      onOpenFile={desktop?.openFile ? async (p) => {
        try {
          const problem = await desktop.openFile(p);
          if (problem) setMessage(problem);
        } catch (e) { setMessage(clean(e)); }
      } : null}
    />
    {job && <div className="cut-export" role="status">
      {job.state === 'running' && <><span>{job.step === 'loudness' ? 'Measuring the loudness of' : job.step === 'stems' ? 'Saving the sound stems of' : job.step === 'peak' ? 'Keeping the loudest peaks under -1.5 dBFS in' : job.step === 'flash' ? 'Checking for flashing in' : 'Exporting'} {fileName(job.file)}{job.preset ? ` · ${PRESETS.find((p) => p.id === job.preset)?.name} ${job.size?.replace('x', ' x ')}` : ''}{job.encoder ? ` · ${ENCODER_WORDS[job.encoder] || job.encoder}` : ''}</span>{job.step === 'flash' ? <progress aria-label="Export progress" /> : <><progress max="1" value={job.progress || 0} aria-label="Export progress" /><span>{Math.round((job.progress || 0) * 100)}%</span></>}<button onClick={stopExport}><LineIcon name="stop" size={14} /> Stop</button></>}
      {job.state === 'stopped' && <><span>Export stopped. The half-made file was removed.</span><button onClick={() => setJob(null)}>Close</button></>}
      {job.state === 'done' && <><span>Exported {fileName(job.file)}{job.took ? ` in ${job.took} s` : ''}{job.encoder ? `, ${ENCODER_WORDS[job.encoder] || job.encoder}` : ''}.{job.stem_files ? ` Stems and a cue sheet (${job.cues} cue${job.cues === 1 ? '' : 's'}) are in "${fileName(job.stems)}".` : ''}{job.peak_note ? ` ${job.peak_note}` : ''}</span>{job.flash_note && <span className={job.flash?.ok ? 'cut-flash ok' : 'cut-flash'}>{job.flash_note}</span>}{job.flash && !job.flash.ok && <button onClick={() => { setPlaying(false); setPlayhead(job.flash.at); }}>Go to it ({job.flash.at} s)</button>}{job.seams_note && <span className="cut-seams">{job.seams_note}</span>}{Array.isArray(job.seams) && job.seams.length > 0 && [...new Set(job.seams.map((s) => s.at))].slice(0, 5).map((at) => <button type="button" className="cut-seam-go" key={`seam-${at}`} onClick={() => { setPlaying(false); setPlayhead(at); }}>Check {at} s</button>)}<button onClick={() => desktop.showFolder?.(job.stems || job.file.replace(/[\\/][^\\/]+$/, ''))}>Show folder</button><button onClick={() => setJob(null)}>Close</button></>}
      {job.state === 'failed' && <><span>The export failed: {job.error}</span><button onClick={() => setJob(null)}>Close</button></>}
    </div>}

    <div className="cut-work" ref={workRef} style={timelineHeight ? { '--cut-timeline': `min(${timelineHeight}px, calc(100% - 162px))` } : undefined}>
      <aside className="cut-side" aria-label="Shots and files">
        <div className="cut-side-head"><strong>{film.root ? film.name : 'Files'}</strong><button onClick={addFiles} disabled={!file || !!bringing} title={film.root ? 'Files from other folders are copied into the film\'s media folder' : ''}><LineIcon name="folder" /> {film.root ? 'Add media' : 'Add files'}</button></div>
        <div className="cut-footage-search" role="search" aria-label="Search footage">
          <div className="cut-search-bar">
            <LineIcon name="search" size={14} />
            <input
              type="search"
              value={footageQuery}
              onChange={(e) => setFootageQuery(e.target.value)}
              placeholder="Search dialogue or visuals…"
              aria-label="Search footage"
            />
            {footageQuery && (
              <button
                type="button"
                className="cut-search-clear"
                onClick={() => setFootageQuery('')}
                aria-label="Clear footage search"
                title="Clear search"
              >
                <LineIcon name="close" size={12} />
              </button>
            )}
          </div>
          <div className="cut-search-pills" role="radiogroup" aria-label="Search filter">
            {[['all', 'All'], ['dialogue', 'Spoken'], ['visual', 'Visual']].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={footageKind === id}
                className={`cut-search-pill${footageKind === id ? ' active' : ''}`}
                onClick={() => setFootageKind(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {footageQuery.trim() && footageSearch && (
            <div className="cut-search-results" aria-live="polite">
              <div className="cut-search-meta">
                {footageSearch.loading ? 'Searching…'
                  : footageSearch.error ? footageSearch.error
                  : footageSearch.hits.length ? `${footageSearch.hits.length} match${footageSearch.hits.length === 1 ? '' : 'es'}`
                  : 'No matching clips found.'}
              </div>
              {footageSearch.hits.length > 0 && (
                <ul className="cut-search-list">
                  {footageSearch.hits.map((hit, idx) => {
                    const range = formatHitRange(hit.start, hit.end);
                    const onTimeline = !!timelineMatchForHit(hit);
                    const badgeText = hit.matchKind === 'dialogue' ? 'Spoken' : hit.matchKind === 'note' ? 'Note' : 'Visual';
                    const parts = splitHighlightSegments(hit.snippet, hit.matchedTerms);
                    return (
                      <li key={`${hit.file}-${hit.start}-${hit.matchKind}-${idx}`} className="cut-search-hit">
                        <div className="cut-search-hit-head">
                          <span className="cut-hit-badge" data-kind={hit.matchKind}>{badgeText}</span>
                          {range && <span className="cut-hit-time">{range}</span>}
                        </div>
                        <div className="cut-search-hit-title" title={hit.clipName}>
                          {hit.shotNumber ? <b>{hit.shotNumber}</b> : null}
                          <span>{hit.clipName}</span>
                        </div>
                        <p className="cut-search-hit-snippet">
                          {parts.map((part, pIdx) => (part.hit ? <mark key={pIdx}>{part.text}</mark> : <span key={pIdx}>{part.text}</span>))}
                        </p>
                        <div className="cut-search-hit-actions">
                          {onTimeline && (
                            <button
                              type="button"
                              className="cut-hit-btn"
                              onClick={() => jumpToHit(hit)}
                              aria-label={`Jump to ${hit.clipName}`}
                              title="Jump playhead to this match on the timeline"
                            >
                              <LineIcon name="playhead" size={12} /> Jump
                            </button>
                          )}
                          <button
                            type="button"
                            className="cut-hit-btn primary"
                            disabled={!file}
                            onClick={() => dropHit(hit)}
                            aria-label={`Drop ${hit.clipName} at playhead`}
                            title={range && (hit.matchKind === 'dialogue' || hit.start > 0) ? `Drop subclip (${range}) at playhead` : 'Drop clip at playhead'}
                          >
                            <LineIcon name="plus" size={12} /> Drop
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
        {bringing && <div className="cut-bringing" role="status"><span>Copying into the film{bringing.name ? `: ${bringing.name}` : ''}</span><progress value={bringing.fraction} max="1" aria-label="Copying files into the film" /></div>}
        {film.root && !film.shots.length && !film.media?.length && <p className="hint">No shot in this film has a clip yet. Add media brings your own footage in.</p>}
        {!film.root && <p className="hint">Open a film in Films to see its shots here, or add files from any folder.</p>}
        <ul className="cut-shots">{film.shots.map((shot) => <li key={`${shot.number}-${shot.file}`} className={shot.skip ? 'skip' : ''}>
          <span><b>{shot.number}</b> {shot.title || fileName(shot.file)}<small>{fileName(shot.file)}{shot.picked ? '' : ' · first take'}{shot.skip ? ' · NO RENDER' : ''}</small></span>
          <button disabled={!file} onClick={() => addShot(shot)} aria-label={`Add shot ${shot.number} at the end`} title="Add at the end"><LineIcon name="plus" size={15} /></button>
          <button disabled={!file} onClick={() => addShot(shot, playhead)} title="Add at the playhead" aria-label={`Add shot ${shot.number} at the playhead`}><LineIcon name="playhead" size={15} /></button>
        </li>)}</ul>
        {film.media?.length > 0 && <><h3 className="cut-side-sub">Media</h3>
          <ul className="cut-shots">{film.media.map((path) => <li key={path}>
            <span>{fileName(path)}<small>{isSoundFile(path) ? 'sound' : isPicture(path) ? 'picture' : 'video'}</small></span>
            <button disabled={!file} onClick={() => addMedia(path)} aria-label={`Add ${fileName(path)} at the end`} title="Add at the end"><LineIcon name="plus" size={15} /></button>
            <button disabled={!file} onClick={() => addMedia(path, playhead)} title="Add at the playhead" aria-label={`Add ${fileName(path)} at the playhead`}><LineIcon name="playhead" size={15} /></button>
          </li>)}</ul></>}
      </aside>
      <section className={`cut-viewer${big ? ' big' : ''}`} aria-label="Preview">
        <div className="cut-stage"><div ref={pinScreenRef} className={`cut-screen${tall ? ' tall' : ''}${pinMode ? ' pin-mode' : ''}`} style={cut ? { '--cut-ratio': cut.size.w / cut.size.h, background: cut.background } : undefined}>
          {cut && job?.state === 'done' ? <video key={job.file} src={fileUrl(job.file)} controls autoPlay aria-label="Exported video" />
            : playing && cut ? <PlayLayer cut={cut} initialTime={playhead} syncRef={playLayerSyncRef} rate={rate} />
            : cut && frame ? <img src={frame} alt={`The frame at ${clock(playhead)}`} /> : cut ? <span className="hint">{frameNote}</span> : <div className="cut-empty-stage"><LineIcon name="cut" size={28} /><span className="hint">Make a cut to start.</span></div>}
          {cut && (pinMode || pinDraft || visiblePinsOnFrame.length > 0) && (
            <svg
              className={`cut-pin-overlay${pinMode ? ' drawing' : ''}`}
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-label={pinMode ? 'Draw a circle on the frame to pin a note' : 'Pinned frame review regions'}
              onPointerDown={(e) => {
                if (!pinMode || e.button !== 0) return;
                e.preventDefault();
                setPlaying(false);
                const pt = pointInScreen(e);
                if (!pt) return;
                pinPointerRef.current = e.pointerId;
                e.currentTarget.setPointerCapture(e.pointerId);
                pinStrokeRef.current = [pt];
                setPinStroke([pt]);
              }}
              onPointerMove={(e) => {
                if (!pinMode || pinPointerRef.current !== e.pointerId) return;
                const pt = pointInScreen(e);
                if (pt) {
                  const next = [...pinStrokeRef.current, pt];
                  pinStrokeRef.current = next;
                  setPinStroke(next);
                }
              }}
              onPointerUp={(e) => {
                if (pinPointerRef.current !== e.pointerId) return;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
                finishPinStroke(pinStrokeRef.current);
              }}
              onPointerCancel={(e) => {
                if (pinPointerRef.current === e.pointerId) {
                  pinPointerRef.current = null;
                  pinStrokeRef.current = [];
                  setPinStroke([]);
                }
              }}
              onLostPointerCapture={() => {
                if (pinPointerRef.current !== null) {
                  pinPointerRef.current = null;
                  pinStrokeRef.current = [];
                  setPinStroke([]);
                }
              }}
            >
              {visiblePinsOnFrame.map((pin) => {
                const cx = (pin.bbox.x + pin.bbox.w / 2) * 1000;
                const cy = (pin.bbox.y + pin.bbox.h / 2) * 1000;
                const rx = Math.max(14, (pin.bbox.w / 2) * 1000);
                const ry = Math.max(14, (pin.bbox.h / 2) * 1000);
                return (
                  <g key={pin.id} className={`cut-pin-shape${pin.resolved ? ' resolved' : ''}${pin.id === pinActiveId ? ' active' : ''}`}>
                    <ellipse cx={cx} cy={cy} rx={rx} ry={ry} />
                  </g>
                );
              })}
              {pinDraft && (
                <ellipse
                  className="cut-pin-shape draft"
                  cx={(pinDraft.bbox.x + pinDraft.bbox.w / 2) * 1000}
                  cy={(pinDraft.bbox.y + pinDraft.bbox.h / 2) * 1000}
                  rx={Math.max(14, (pinDraft.bbox.w / 2) * 1000)}
                  ry={Math.max(14, (pinDraft.bbox.h / 2) * 1000)}
                />
              )}
              {pinStroke.length > 1 && (
                <polyline
                  className="cut-pin-stroke"
                  points={pinStroke.map(([x, y]) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`).join(' ')}
                />
              )}
            </svg>
          )}
        </div></div>
        <div className="cut-transport">
          <button onClick={() => { setPlaying(false); setPlayhead(0); }} aria-label="Go to start" title="Go to start (Home)"><LineIcon name="toStart" /></button>
          <button onClick={() => { setPlaying(false); setPlayhead((t) => Math.max(0, t - 1 / (cut?.fps || 30))); }} aria-label="One frame back" title="One frame back (←)"><LineIcon name="frameBack" /></button>
          <button className="cut-play" disabled={!total || job?.state === 'done'} onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space or K)' : 'Play (Space). L twice plays at double speed, J goes back 2 s. Play shows the clips as they are; the still frame is the exact export picture.'}><LineIcon name={playing ? 'pause' : 'play'} /></button>
          <span ref={transportTimeRef} className="cut-time" aria-label="Playhead">{clock(playhead)} / {clock(total)}</span>
          <button onClick={() => { setPlaying(false); setPlayhead((t) => Math.min(total, t + 1 / (cut?.fps || 30))); }} aria-label="One frame on" title="One frame on (→)"><LineIcon name="frameOn" /></button>
          <button onClick={() => { setPlaying(false); setPlayhead(total); }} aria-label="Go to end" title="Go to end (End)"><LineIcon name="toEnd" /></button>
          <span className="cut-sep" aria-hidden="true" />
          <button className={loop ? 'on' : ''} aria-pressed={loop} onClick={() => setLoop((l) => !l)} title={chosen ? 'Loop the selected item' : 'Loop the whole cut'}><LineIcon name="loop" /> Loop</button>
          <button type="button" className={pinMode ? 'on' : ''} aria-pressed={pinMode} disabled={!cut || !total || job?.state === 'done'} onClick={() => { setPlaying(false); setPinMode((m) => !m); setPinDraft(null); }} title="Circle on frame & pin review note (P)"><LineIcon name="pin" size={14} /> Circle &amp; pin</button>
          {playing && rate !== 1 && <span className="cut-rate" role="status">{rate}x</span>}
          <button aria-pressed={big} onClick={() => setBig((b) => !b)} title={big ? 'Back to the editor (Esc)' : 'Bigger: the viewer over the whole window (F)'} aria-label={big ? 'Smaller' : 'Bigger'}><LineIcon name={big ? 'shrink' : 'expand'} />{big ? ' Smaller' : ''}</button>
          {cut && job?.state === 'done' && <button onClick={() => setJob(null)}>Back to the frame</button>}
        </div>
        {pinMode && !pinDraft && (
          <div className="cut-pin-hint" role="status">
            <span>Drag a circle around anything on the paused frame at {clock(playhead)} to pin a note (Esc to cancel).</span>
          </div>
        )}
        {pinDraft && (
          <form className="cut-pin-composer" onSubmit={submitPinDraft}>
            <div className="cut-pin-composer-head">
              <strong>Pin at {clock(pinDraft.time)}</strong>
              <span className="cut-pin-coords">{Math.round(pinDraft.bbox.x * 100)}%, {Math.round(pinDraft.bbox.y * 100)}% · {Math.round(pinDraft.bbox.w * 100)}×{Math.round(pinDraft.bbox.h * 100)}%</span>
            </div>
            <div className="cut-pin-composer-row">
              <input
                type="text"
                autoFocus
                maxLength={500}
                value={pinDraft.note}
                onChange={(e) => setPinDraft((d) => ({ ...d, note: e.target.value }))}
                placeholder="What should change inside this circle?"
                aria-label="Frame pin note"
              />
              <button type="submit" className="primary" disabled={!pinDraft.note.trim()}>Pin note</button>
              <button type="button" onClick={() => setPinDraft(null)}>Cancel</button>
            </div>
            {pinDraft.shot && desktop?.filmBoardUpdateDetails && (
              <label className="check cut-pin-shot-sync">
                <input type="checkbox" checked={pinDraft.alsoShot} onChange={(e) => setPinDraft((d) => ({ ...d, alsoShot: e.target.checked }))} />
                Also pin onto Shot {pinDraft.shot.number} on the Storyboard
              </label>
            )}
          </form>
        )}
        {wrongShape && <div className="cut-outdated" role="status"><span>This film is {film.shape === 'tall' ? 'tall (9:16)' : 'wide (16:9)'}, but this cut is {cutShape(cut) === 'tall' ? 'tall' : 'wide'}.</span><button onClick={reshape}>Make it {film.shape === 'tall' ? '9:16' : '16:9'}</button></div>}
        {noMusic && <div className="cut-outdated" role="status"><span>The film's music ({fileName(film.music)}) is not in this cut.</span><button onClick={addMusic}><LineIcon name="plus" size={14} /> Add the film's music</button></div>}
        {outdated.length > 0 && <div className="cut-outdated" role="status"><span>{outdated.length === 1 ? `Shot ${outdated[0].shot.number} has` : `${outdated.length} shots have`} a different chosen take on the board now.</span><button onClick={useChosenTakes}>Use the chosen take{outdated.length === 1 ? '' : 's'}</button></div>}
      </section>
      <aside className="cut-inspector" aria-label="Selected item">
        {!chosen && !laneChosen && <><strong>Nothing selected</strong><p className="hint">Click an item on the timeline to change it. Drag it to move it, or drag its edges to trim.</p>
          <div className="cut-buttons"><button disabled={!file} onClick={() => addText('title')}><LineIcon name="plus" size={14} /> Title</button><button disabled={!file} onClick={() => addText('caption')}><LineIcon name="plus" size={14} /> Caption</button><button disabled={!file} onClick={addPicture} title="A logo, a picture or a see-through video drawn above the video"><LineIcon name="plus" size={14} /> Picture on top</button><button disabled={!file || !!busy} onClick={addAnimation} title="An animation page drawn in code (captions, countdown, HUD tags, an end card), drawn see-through over the video"><LineIcon name="plus" size={14} /> Animation</button>{desktop?.wave4AddMotionPreset && <button type="button" className="wide" disabled={!file || !!busy} onClick={() => setShowMotionPresets(true)} title="Add a branded animated title, lower third, countdown or end card"><LineIcon name="sparkle" size={14} /> Motion preset</button>}<button className="wide" disabled={!file} onClick={split}><LineIcon name="cut" size={14} /> Split at playhead</button></div>
          <FillAll cut={cut} apply={apply} />
          {framePins.length > 0 && (
            <div className="cut-section cut-pins-panel">
              <h3>Frame review pins ({framePins.length})</h3>
              <ul className="cut-pins-list">
                {framePins.map((pin) => (
                  <li key={pin.id} className={`cut-pin-item${pin.resolved ? ' resolved' : ''}${pin.id === pinActiveId ? ' active' : ''}`}>
                    <button
                      type="button"
                      className="cut-pin-jump"
                      onClick={() => { setPlaying(false); setPlayhead(pin.time); setPinActiveId(pin.id); }}
                      title={`Jump to ${clock(pin.time)}`}
                    >
                      <b>{clock(pin.time)}</b>
                      <span>{pin.note}</span>
                    </button>
                    <div className="cut-pin-actions">
                      <button type="button" onClick={() => apply({ command: 'resolveFramePin', id: pin.id, resolved: !pin.resolved })} title={pin.resolved ? 'Reopen pin' : 'Mark resolved'} aria-label={pin.resolved ? 'Reopen pin' : 'Mark resolved'}>
                        <LineIcon name="check" size={12} />
                      </button>
                      <button type="button" onClick={() => apply({ command: 'removeFramePin', id: pin.id })} title="Delete pin" aria-label="Delete pin">
                        <LineIcon name="trash" size={12} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}</>}
        {laneChosen && (laneChosen.kind === 'title' || laneChosen.kind === 'caption' ? <TextLaneInspector key={`${laneChosen.id}-${current.changed}`} lane={laneChosen} cut={cut} apply={apply} onGone={() => setSelected('')} />
          : laneChosen.kind === 'overlay' ? <div className="cut-inspect" key={`${laneChosen.id}-${current.changed}`}><strong>{laneName(cut, laneChosen)} lane</strong><p className="hint">Pictures here are drawn above the video, such as a logo.</p><TrackFields lane={laneChosen} cut={cut} apply={apply} onGone={() => setSelected('')} /></div>
          : <LaneInspector key={`${laneChosen.id}-${current.changed}`} lane={laneChosen} cut={cut} apply={apply} onGone={() => setSelected('')} />)}
        {chosen && <Inspector key={`${chosen.id}-${current.changed}`} item={chosen} cut={cut} byClip={byClip} findVersions={findVersions} readTimings={readClipTimings} onAutoCaptions={generateAutoCaptions} shot={chosen.lane === 'video' ? shotOfClip(film.shots, chosen.path) : null} onTake={useTake} copiedGrade={copiedGrade} onCopyGrade={(grade, fromId) => { setCopiedGrade({ fromId, grade: grade ? structuredClone(grade) : null }); setMessage(grade ? 'Colour grade copied. Select another clip and press Paste grade.' : 'Copied neutral colour grade.'); }} onPickLut={pickLut} apply={apply} onRemove={remove} onSplit={split} addText={addText} />}
      </aside>
      <div className="cut-split" role="separator" aria-orientation="horizontal" aria-label="Timeline height" tabIndex={0}
        aria-valuemin={110} aria-valuemax={Math.round(Math.max(140, sizes.work - 190))} aria-valuenow={Math.round(sizes.timeline)} aria-valuetext={`${Math.round(sizes.timeline)} pixels`}
        title="Drag to give the preview or the timeline more room. Arrow keys move it; Enter or a double-click puts it back."
        onPointerDown={resizeStart} onKeyDown={resizeKey} onDoubleClick={() => keepHeight(0)}><span aria-hidden="true" /></div>

    <div className="cut-timeline-wrap">
      <div className="cut-zoom" role="toolbar" aria-label="Timeline"><label title="Drop files from a folder onto the timeline.">Zoom<input type="range" min="8" max="200" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom" /></label>
        <label className="check" title="Drags snap to clip edges, the playhead and beats. Alt while dragging does the opposite."><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap</label>
        <label className="check" title="Lines on every beat of the music; drags snap to them"><input type="checkbox" checked={beats} onChange={(e) => setBeats(e.target.checked)} /> Beats</label>
        <label className="cut-bpm">BPM<input type="number" min="40" max="240" step="1" value={bpm || ''} placeholder={film.tempo ? String(film.tempo) : '—'} onChange={(e) => setBpm(Number(e.target.value) || 0)} aria-label="Beats per minute" title={film.tempo ? `The film's music is ${film.tempo} BPM` : 'Type the music\'s tempo to see the beat grid'} /></label>
        <button type="button" className="cut-beats-btn" disabled={!file || findingBeats || !beatSource?.path} onClick={findBeatsOnTimeline} title="Detect beats and tempo from the score or audio track">{findingBeats ? 'Finding beats…' : 'Find beats'}</button>
        <button type="button" className="cut-beats-btn" disabled={!file || !videoItems.length || (!detectedBeats.length && !grid.length)} onClick={snapVideoClipsToBeats} title="Snap video clip starts to the nearest beat markers in one undoable step">Snap clips to beats</button>
        <button type="button" className="cut-beats-btn cut-tighten-dialogue-btn" disabled={!file || !hasDialogueClips || tighteningDialogue || !!busy} onClick={tightenDialogue} title="Trim silence around spoken lines and tighten dialogue seams with J/L-cut overlap in one undoable step">{tighteningDialogue ? 'Tightening…' : 'Tighten dialogue'}</button>{cut && <><label className="check" title="The music goes quieter wherever a video clip has its own sound, such as talking"><input type="checkbox" checked={mix.duck} onChange={(e) => apply({ command: 'setMix', duck: e.target.checked })} /> Dip the music under talking</label>
          {mix.duck && <label className="cut-dip">by<select value={mix.duckAmount} onChange={(e) => apply({ command: 'setMix', duckAmount: Number(e.target.value) })} aria-label="How much the music dips">{[...new Set([6, 10, 14, 20, mix.duckAmount])].sort((a, b) => a - b).map((db) => <option key={db} value={db}>{db} dB{db === 10 ? ' (usual)' : ''}</option>)}</select></label>}</>}
        </div>
      <div className="cut-timeline-box">
      <div className="cut-lane-names"><span className="cut-ruler-gap" aria-hidden="true">{bpm ? <b className="cut-ruler-bpm">{bpm} BPM</b> : null}</span>{lanesShown.map((lane) => <span key={lane.id} className={`cut-lane-name ${lane.kind || lane.id}${heightOf(lane) < 32 ? ' short' : ''}${lane.muted ? ' muted' : ''}${lane.hidden ? ' hidden' : ''}${selected === `lane:${lane.id}` ? ' chosen' : ''}`} style={{ height: heightOf(lane) }}>
        {cut ? <button className="cut-lane-pick" onClick={() => setSelected(`lane:${lane.id}`)} title={lane.kind === 'title' || lane.kind === 'caption' ? `The look new ${lane.kind === 'title' ? 'titles' : 'captions'} take, and the track's name` : 'This track: its name, what it holds, hiding and level'}><TrackName cut={cut} lane={lane} />{lane.level !== undefined && lane.level !== 1 ? <small>{Math.round(lane.level * 100)}%</small> : null}</button> : <span className="cut-lane-pick" aria-hidden="true">{nameOf(lane)}</span>}
        {cut && <span className="cut-lane-tools">
          <button className="cut-mute cut-lock" aria-pressed={!!lane.locked} aria-label={`${lane.locked ? 'Unlock' : 'Lock'} the ${nameOf(lane)} track`} title={lane.locked ? 'Locked: nothing on it can be moved or changed. Click to unlock.' : 'Lock this track'} onClick={() => apply({ command: 'setLane', lane: lane.id, locked: !lane.locked })}><LineIcon name="lock" size={12} /></button>
          {lane.kind !== 'sound' && <button className="cut-mute cut-hide" aria-pressed={!!lane.hidden} aria-label={`${lane.hidden ? 'Show' : 'Hide'} the ${nameOf(lane)} track`} title={lane.hidden ? 'Hidden: not drawn in Play or the export. Click to show it.' : `Hide this track${lane.kind === 'video' ? ' (its sound still plays)' : ''}`} onClick={() => apply({ command: 'setLane', lane: lane.id, hidden: !lane.hidden })}><LineIcon name={lane.hidden ? 'eyeOff' : 'eye'} size={14} /></button>}
          {(lane.kind === 'video' || lane.kind === 'sound') && <>
          <button className="cut-mute cut-solo" aria-pressed={!!lane.solo} aria-label={`${lane.solo ? 'Stop soloing' : 'Solo'} the ${nameOf(lane)} lane`} title={lane.solo ? 'Solo: only solo lanes are heard. Click to hear all.' : 'Solo: hear only this lane'} onClick={() => apply({ command: 'setLane', lane: lane.id, solo: !lane.solo })}>S</button>
          <button className="cut-mute" aria-pressed={!!lane.muted} aria-label={`${lane.muted ? 'Turn on' : 'Mute'} the ${nameOf(lane)} lane's sound`} title={lane.muted ? 'Muted: click to hear it again' : 'Mute this lane'} onClick={() => apply({ command: 'setLane', lane: lane.id, muted: !lane.muted })}><LineIcon name={lane.muted ? 'muted' : 'speaker'} size={14} /></button></>}
        </span>}
        {cut && <span className="cut-lane-resize" role="separator" aria-orientation="horizontal" tabIndex={0} aria-label={`${nameOf(lane)} track height`} aria-valuemin={24} aria-valuemax={160} aria-valuenow={heightOf(lane)} title="Drag to make this track taller or shorter. Arrow keys work too; Enter puts it back."
          onPointerDown={(e) => laneResize(e, lane)} onKeyDown={(e) => laneResizeKey(e, lane)} onDoubleClick={() => setHeights(({ [lane.id]: _gone, ...rest }) => rest)} />}</span>)}
        {cut && <span className="cut-add-track" role="group" aria-label="Add a track">
          <button onClick={() => addTrack('video')} title="Add a video track. Clips on it are drawn over the tracks under it. Usually not needed: a clip dropped where the video is busy gets a new track by itself.">+ Video</button>
          <button onClick={() => addTrack('sound')} title="Add an audio track. Usually not needed: each sound goes on the track for what it is (voice, music, effects) by itself.">+ Audio</button>
        </span>}</div>
      <div className={`cut-timeline${dropping ? ' dropping' : ''}`} ref={timelineRef}
        onDragOver={(e) => { if (file && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDropping(true); } }} onDragLeave={() => setDropping(false)} onDrop={file ? dropFiles : undefined}>
        <div className="cut-track-area" style={{ width }}>
          <div className="cut-ruler" onPointerDown={scrub} aria-label="Ruler">{marks.map((t) => <span key={t} style={{ left: toPx(t, zoom) }}>{clock(t).replace(/\.0$/, '')}</span>)}
            {beats && detectedBeats.map((b, i) => <i key={`onset-${b.time}-${i}`} className="cut-beat-onset" style={{ left: toPx(b.time, zoom) }} title={`Beat at ${clock(b.time)}`} />)}
            {framePins.map((pin) => <button key={pin.id} type="button" className={`cut-ruler-pin${pin.resolved ? ' resolved' : ''}${pin.id === pinActiveId ? ' active' : ''}`} style={{ left: toPx(pin.time, zoom) }} title={`${clock(pin.time)}: ${pin.note}`} aria-label={`Jump to pin at ${clock(pin.time)}: ${pin.note}`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setPlaying(false); setPlayhead(pin.time); setPinActiveId(pin.id); }} />)}
            {sceneMarks.map((m) => <b key={`scene-${m.time}`} className="cut-scene-mark" style={{ left: toPx(m.time, zoom) }} title={`Scene ${m.scene} starts`}>Scene {m.scene}</b>)}</div>
          {grid.length > 0 && <div className="cut-beats" aria-hidden="true">{grid.map((b) => <i key={b.time} className={b.bar ? 'bar' : ''} style={{ left: toPx(b.time, zoom) }} />)}</div>}
          {lanesShown.map((lane) => (
            <TimelineLane
              key={lane.id}
              lane={lane}
              laneTitle={nameOf(lane)}
              height={heightOf(lane)}
              cut={cut}
              dips={dips}
              byClip={byClip}
              sounds={sounds}
              strips={strips}
              waves={waves}
              zoom={zoom}
              playhead={playhead}
              selected={selected}
              drag={drag}
              mediaFileUrl={bridge?.mediaFileUrl}
              onSelect={setSelected}
              onScrub={scrub}
              onStartDrag={startDrag}
              onMoveDrag={moveDrag}
              onEndDrag={endDrag}
              onCancelDrag={() => setDrag(null)}
            />
          ))}
          <div
            ref={playheadLineRef}
            className={`cut-playhead${toPx(playhead, zoom) < 30 ? ' at-start' : ''}`}
            style={{ left: 0, transform: `translateX(${toPx(playhead, zoom)}px)`, willChange: 'transform' }}
            aria-hidden="true"
          >
            <span ref={playheadBubbleRef} className="cut-playhead-time">{clock(playhead)}</span>
          </div>
        </div>
      </div>
      </div>
    </div>
    </div>
  </div>;
}

/** Memoized timeline lane so edits or UI state outside a lane skip redrawing its clips, strips and waveforms. */
const TimelineLane = memo(function TimelineLane({
  lane,
  laneTitle,
  height,
  cut,
  dips,
  byClip,
  sounds,
  strips,
  waves,
  zoom,
  playhead,
  selected,
  drag,
  mediaFileUrl,
  onSelect,
  onScrub,
  onStartDrag,
  onMoveDrag,
  onEndDrag,
  onCancelDrag,
}) {
  const stack = lane.kind === 'sound' ? stackRows(lane.items) : null;
  const shapeOf = (item) => {
    const c = drag?.item.id === item.id ? drag.command : null;
    if (!c) return { start: item.start, length: item.length };
    return { start: c.start ?? item.start, length: c.length ?? item.length };
  };
  const labelOf = (item) => (item.text
    ? { text: textAt(item, item.start), words: false }
    : clipLabel(item, {
      shot: lane.kind === 'video' ? byClip.get(item.id) : null,
      sound: lane.kind === 'sound' ? soundFor(sounds, item.path) : null,
    }));

  return (
    <div
      data-lane={lane.id}
      data-kind={lane.kind}
      className={`cut-lane ${lane.id} ${lane.kind || ''}${lane.locked ? ' locked' : ''}${lane.hidden ? ' hidden' : ''}${drag?.toLane === lane.id ? ' drop-target' : ''}`}
      style={{ height }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) { onSelect(''); onScrub(e); } }}
    >
      {lane.items.map((item) => {
        const s = shapeOf(item);
        const label = labelOf(item);
        const live = playhead >= s.start && playhead < s.start + s.length;
        const own = item.text ? label.text : fileName(item.path);
        const itemDrag = drag?.item.id === item.id ? drag.command : null;
        return (
          <div
            key={item.id}
            role="button"
            tabIndex={0}
            title={label.text}
            aria-label={`${laneTitle} ${own} from ${clock(s.start)} to ${clock(s.start + s.length)}${label.text === own ? '' : byClip.get(item.id) ? `, shot ${byClip.get(item.id).number} ${label.text}` : `, ${label.text}`}`}
            className={`cut-item ${lane.kind || lane.id} ${lane.id}${lane.kind === 'sound' ? ` role-${laneRole(lane) || 'music'}` : ''}${label.words ? ' words' : ''}${live ? ' live' : ''}${item.id === selected ? ' selected' : ''}${drag?.item.id === item.id ? ' dragging' : ''}`}
            style={{ left: toPx(s.start, zoom), width: Math.max(6, toPx(s.length, zoom)), ...(stack?.rows > 1 ? { top: 4 + stack.row.get(item.id) * ROW, height: ROW - 3, bottom: 'auto' } : {}) }}
            onPointerDown={(e) => onStartDrag(e, item, 'move')}
            onPointerMove={onMoveDrag}
            onPointerUp={onEndDrag}
            onPointerCancel={onCancelDrag}
            onKeyDown={(e) => { if (e.key === 'Enter') onSelect(item.id); }}
          >
            <span className="cut-edge start" onPointerDown={(e) => onStartDrag(e, item, 'start')} onPointerMove={onMoveDrag} onPointerUp={onEndDrag} aria-hidden="true" />
            {item.transitionIn && <span className="cut-transition" style={{ width: toPx(item.transitionIn.length || 1, zoom) }} title={`${item.transitionIn.kind} ${item.transitionIn.length || 1} s`} />}
            {lane.kind === 'video' && strips[item.path] && <ClipStrip strip={strips[item.path]} item={item} drag={itemDrag} zoom={zoom} mediaFileUrl={mediaFileUrl} />}
            {lane.kind === 'video' && isPicture(item.path) && <span className="cut-strip still" style={{ backgroundImage: `url("${fileUrl(item.path)}")` }} aria-hidden="true" />}
            {lane.kind === 'sound' && waves[item.path] && <SoundWave wave={waves[item.path]} item={item} cut={cut} dips={dips} at={live ? playhead : null} drag={itemDrag} />}
            <span className="cut-item-label">{item.follows && <i className="cut-tie" role="img" title="Moves with its clip" aria-label="tied to its clip" />}{lane.kind === 'video' && item.grade && !isNeutralGrade(item.grade) && <i className="cut-grade-dot" role="img" title="Colour graded" aria-label="colour graded" />}{lane.kind === 'video' && hasSpeedRamp(item) && <i className="cut-ramp-dot" role="img" title="Speed ramp active" aria-label="speed ramp active" />}{!hasSpeedRamp(item) && Number(item.speed) > 0 && Math.abs(Number(item.speed) - 1) > 1e-3 && <span className="cut-speed-pill" title={`Playback speed ${Number(item.speed).toFixed(2)}x`}>{Number(item.speed).toFixed(2)}x</span>}{byClip.get(item.id) ? <b>{byClip.get(item.id).number}</b> : null}{byClip.get(item.id) ? ' ' : ''}{label.text}</span>
            <span className="cut-edge end" onPointerDown={(e) => onStartDrag(e, item, 'end')} onPointerMove={onMoveDrag} onPointerUp={onEndDrag} aria-hidden="true" />
          </div>
        );
      })}
    </div>
  );
});

/** A track's name in its header: the track number (V1, A1) small above the name, as editors show it. */
const TrackName = memo(function TrackName({ cut, lane }) {
  const tag = trackTag(cut, lane);
  return <span className={`cut-track-name${tag ? '' : ' plain'}`}>{tag && <><small className="cut-lane-tag">{tag}</small>{' '}</>}<span className="cut-lane-title">{trackTitle(cut, lane)}</span></span>;
});

/**
 * The pictures along a clip (#153): one strip covers the whole file, so it is sized to the file's length at this zoom
 * and moved left by the clip's in point. Supports flows-media:// cached URLs alongside legacy base64.
 */
const ClipStrip = memo(function ClipStrip({ strip, item, drag, zoom, mediaFileUrl }) {
  const speed = Number(item.speed) || 1;
  const inPoint = drag?.in ?? item.in ?? 0;
  const full = toPx(strip.seconds / speed, zoom);
  const src = resolveCutMediaSrc(strip, 'image/jpeg', mediaFileUrl);
  return <span className="cut-strip" aria-hidden="true" style={{ ...(src ? { backgroundImage: `url("${src}")` } : {}), backgroundSize: `${full}px 100%`, backgroundPosition: `${-toPx(inPoint / speed, zoom)}px 0` }} />;
});

/**
 * A sound's wave (#153): the part of the file the item plays, drawn as bars from the middle, shaped by the mix (#154).
 * at: the playhead while it is over this sound; the part already played is drawn darker (21 Nov, the timeline look).
 */
const SoundWave = memo(function SoundWave({ wave, item, cut, dips, drag, at = null }) {
  const speed = Number(item.speed) || 1;
  const inPoint = drag?.in ?? item.in ?? 0; const length = drag?.length ?? item.length;
  const per = wave.peaks.length / Math.max(0.001, wave.seconds);
  const from = Math.max(0, Math.floor(inPoint * per)); const to = Math.min(wave.peaks.length, Math.ceil((inPoint + length * speed) * per));
  const part = wave.peaks.slice(from, to);
  if (!part.length) return null;
  // Quiet recordings still show: the wave is scaled to the loudest point of the whole file.
  const scale = 1 / Math.max(0.05, ...wave.peaks.slice(0, 20000));
  // #154: the wave follows the fades, the music dip and mute, so the mix can be seen (not the volume: that is a number).
  const shaped = { ...item, start: drag?.start ?? item.start, length };
  const own = Math.max(0.001, item.volume ?? 1);
  const shape = (i) => Math.min(1, soundLevel(cut, shaped, shaped.start + ((from + i) / per - inPoint) / speed, dips) / own);
  const bars = part.map((p, i) => { const h = Math.max(0.5, Math.min(46, p * scale * 46 * shape(i))); return `M${i} ${50 - h}V${50 + h}`; });
  // The bar the playhead is on: everything before it has been heard.
  const split = at === null ? 0 : Math.max(0, Math.min(bars.length, Math.round((at - shaped.start) * speed * per)));
  return <svg className="cut-wave" viewBox={`0 0 ${part.length} 100`} preserveAspectRatio="none" aria-hidden="true">
    {split > 0 && <path className="played" d={bars.slice(0, split).join('')} vectorEffect="non-scaling-stroke" />}
    <path d={bars.slice(split).join('')} vectorEffect="non-scaling-stroke" /></svg>;
});

/** A sound lane's (or the video lane's) mix (#166): its level, mute and solo, all one setLane each. */
function LaneInspector({ lane, cut, apply, onGone }) {
  const [level, setLevel] = useState(lane.level ?? 1);
  const name = laneName(cut, lane);
  const send = () => { if (Number(level) !== (lane.level ?? 1)) apply({ command: 'setLane', lane: lane.id, level: Number(level) }); };
  const soloing = cut.lanes.some((l) => l.solo);
  return <div className="cut-inspect">
    <strong>{name} lane</strong>
    <p className="hint">{lane.items.length ? `${lane.items.length} item${lane.items.length === 1 ? '' : 's'} on it.` : lane.kind === 'video' ? 'Nothing on it yet. Drag a clip onto it from another video track.' : 'Nothing on it yet. Drag a sound onto it from another sound lane.'}{laneRole(lane) === 'voice' ? ' The music and ambience dip under it when "Dip the music under talking" is on.' : ''}{lane.kind === 'video' && cut.lanes.filter((l) => l.kind === 'video').length > 1 ? ` ${cut.lanes.filter((l) => l.kind === 'video').indexOf(lane) ? 'Its clips are drawn over the video tracks under it.' : 'It is the bottom video track: the others are drawn over it.'}` : ''}</p>
    <div className="cut-fields cut-sound-fields">
      <label>Lane level <output>{Math.round(Number(level) * 100)}%</output><input type="range" min="0" max="2" step="0.05" value={level} onChange={(e) => setLevel(e.target.value)} onPointerUp={send} onKeyUp={send} aria-label={`${name} lane level`} /></label>
    </div>
    <div className="cut-buttons">
      <button aria-pressed={!!lane.muted} onClick={() => apply({ command: 'setLane', lane: lane.id, muted: !lane.muted })}><LineIcon name={lane.muted ? 'muted' : 'speaker'} size={14} /> {lane.muted ? 'Muted' : 'Mute'}</button>
      <button aria-pressed={!!lane.solo} onClick={() => apply({ command: 'setLane', lane: lane.id, solo: !lane.solo })}>{lane.solo ? 'Solo on' : 'Solo'}</button>
    </div>
    {laneDucks(lane) && <div className="cut-fields">
      <label>Dips under talking by<select value={laneDip(cut, lane)} onChange={(e) => apply({ command: 'setLane', lane: lane.id, dip: Number(e.target.value) })} disabled={!mixOf(cut).duck}>
        {[...new Set([0, 3, 6, 10, 14, 20, laneDip(cut, lane)])].sort((a, b) => a - b).map((db) => <option key={db} value={db}>{db ? `${db} dB` : 'Never dips'}</option>)}</select></label>
      {!mixOf(cut).duck && <p className="hint">Tick "Dip the music under talking" above the timeline to use it.</p>}
    </div>}
    {soloing && !lane.solo && <p className="hint">Another lane is solo, so this one is not heard.</p>}
    {lane.kind === 'video' && <FillAll cut={cut} apply={apply} />}
    <TrackFields lane={lane} cut={cut} apply={apply} onGone={onGone} />
  </div>;
}

/**
 * #270: a track's name, lock and (for picture tracks) hiding, and Remove for an empty track that was added. Each is one
 * setLane or removeLane, so undo takes it back.
 */
function TrackFields({ lane, cut, apply, onGone }) {
  const [name, setName] = useState(lane.name || '');
  const usual = laneName({ lanes: cut.lanes.map((l) => (l === lane ? { ...l, name: '' } : l)) }, { ...lane, name: '' });
  const sendName = () => { if (name.trim() !== (lane.name || '')) apply({ command: 'setLane', lane: lane.id, name: name.trim() }); };
  return <div className="cut-track-fields">
    <label>Track name<input type="text" maxLength={40} value={name} placeholder={usual} onChange={(e) => setName(e.target.value)} onBlur={sendName} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
    <label className="check"><input type="checkbox" checked={!!lane.locked} onChange={(e) => apply({ command: 'setLane', lane: lane.id, locked: e.target.checked })} /> Locked: nothing on it can be moved or changed</label>
    {lane.kind !== 'sound' && <label className="check"><input type="checkbox" checked={!!lane.hidden} onChange={(e) => apply({ command: 'setLane', lane: lane.id, hidden: e.target.checked })} /> Hidden: not drawn in Play or the export{lane.kind === 'video' ? ' (its sound still plays)' : ''}</label>}
    {lane.kind === 'sound' && !isOwnLane(lane) && <label>Holds<select value={laneRole(lane)} onChange={(e) => apply({ command: 'setLane', lane: lane.id, role: e.target.value })}>
      <option value="music">Music (dips under talking)</option><option value="songs">Songs (dips under talking)</option><option value="voice">Voice (the music dips under it)</option><option value="effects">Effects</option><option value="ambience">Ambience (dips a little under talking)</option></select></label>}
    {!isOwnLane(lane) && !lane.items.length && <button onClick={async () => { if (await apply({ command: 'removeLane', lane: lane.id })) onGone?.(); }}>Remove this track</button>}
  </div>;
}

/** #244: the look new titles or captions on a lane take, and restyling the lane to it. */
function TextLaneInspector({ lane, cut, apply, onGone }) {
  const name = lane.kind === 'title' ? 'titles' : 'captions';
  const look = lane.style;
  return <div className="cut-inspect">
    <strong>{laneName(cut, lane)} lane</strong>
    <p className="hint">{look ? `New ${name} take this lane's look: ${[look.font, look.size && `size ${Math.round(look.size * 1000) / 10}%`, look.colour].filter(Boolean).join(', ')}.` : `New ${name} look like the one before them. Choose one and press "Use this look for new ${name}" to set the lane's look.`}</p>
    {look && <div className="cut-buttons">
      <button className="wide" disabled={!lane.items.length} onClick={() => apply({ command: 'setLaneStyle', lane: lane.id, apply: true })}>Give every {name.slice(0, -1)} this look</button>
      <button className="wide" onClick={() => apply({ command: 'setLaneStyle', lane: lane.id, clear: true })}>Forget the lane's look</button>
    </div>}
    <TrackFields lane={lane} cut={cut} apply={apply} onGone={onGone} />
  </div>;
}

/** #244: where a picture on the overlay lane sits, how big and solid it is, and how it fades. */
function PlaceFields({ item, apply }) {
  const [form, setForm] = useState(() => ({ ...item.place, fadeIn: item.fadeIn || 0, fadeOut: item.fadeOut || 0 }));
  const send = (key) => (e) => { const v = Number(e?.currentTarget?.value ?? form[key]); /* the last key press may not be in form yet */ if (v !== (key.startsWith('fade') ? item[key] || 0 : item.place[key])) apply({ command: 'setPlace', id: item.id, [key]: v }); };
  const slider = (key, label, min, max, step) => <label key={key}>{label}<input type="range" min={min} max={max} step={step} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} onPointerUp={send(key)} onKeyUp={send(key)} /></label>;
  const seconds = (key, label) => <label key={key}>{label}<input type="number" min="0" max={item.length} step="0.1" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} onBlur={send(key)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>;
  return <>
    <div className="cut-fields two">{slider('x', 'Across', 0, 1, 0.01)}{slider('y', 'Up and down', 0, 1, 0.01)}</div>
    <div className="cut-fields two">{slider('width', 'Size', 0.02, 1, 0.01)}{slider('opacity', 'Solid', 0, 1, 0.05)}</div>
    <div className="cut-fields two">{seconds('fadeIn', 'Fades in (s)')}{seconds('fadeOut', 'Fades out (s)')}</div>
  </>;
}

/** #244: how a title or caption comes in and goes out. */
function TextMotionFields({ item, apply }) {
  const row = (key, label) => {
    const motion = item[key];
    const send = (kind, length) => apply({ command: 'setTextMotion', id: item.id, [key]: kind === 'none' ? { kind: 'none' } : { kind, length: Math.min(5, Math.max(0.05, Number(length) || 0.3)) } });
    return <div className="cut-fields two" key={key}>
      <label>{label}<select value={motion?.kind || 'none'} onChange={(e) => send(e.target.value, motion?.length ?? 0.3)}>
        <option value="none">At once</option><option value="fade">Fades</option><option value="pop">Pops</option></select></label>
      {motion && <label>Over (s)<input type="number" min="0.05" max="5" step="0.05" defaultValue={motion.length} onBlur={(e) => { if (Number(e.target.value) !== motion.length) send(motion.kind, e.target.value); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>}
    </div>;
  };
  return <>{row('textIn', 'Comes in')}{row('textOut', 'Goes out')}</>;
}

const FORMAT_NAMES = { seconds: 'Seconds (10)', tenths: 'Tenths (9.5)', mmss: 'Minutes and seconds (01:30)' };
/** #244: a title that counts down or up over its length: a countdown or a timer. */
function CounterFields({ item, apply }) {
  const counter = item.counter;
  const set = (patch) => apply({ command: 'setCounter', id: item.id, ...patch });
  const field = (key, label) => <label>{label}<input type="number" min="0" step="1" defaultValue={counter[key]} onBlur={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n !== counter[key]) set({ [key]: n }); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>;
  return <div className="cut-fields">
    <label className="check"><input type="checkbox" checked={!!counter} onChange={(e) => set(e.target.checked ? { from: Math.max(1, Math.round(item.length)), to: 0 } : { off: true })} /> Counts down or up</label>
    {counter && <>
      <div className="cut-fields two">{field('from', 'From')}{field('to', 'To')}</div>
      <label>Shows<select value={counter.format} onChange={(e) => set({ format: e.target.value })}>{COUNTER_FORMATS.map((f) => <option key={f} value={f}>{FORMAT_NAMES[f]}</option>)}</select></label>
      <p className="hint">{counter.to < counter.from ? 'Counts down' : 'Counts up'} over the {item.length} s it shows. Put {'{n}'} in the words to show text around the number, such as "Starts in {'{n}'}".</p>
    </>}
  </div>;
}

/** For a tall cut (#242): every clip and picture fills the frame, with no bars. One undo puts each back as it was. */
function FillAll({ cut, apply }) {
  const video = (cut?.lanes || []).filter((l) => l.kind === 'video').flatMap((l) => l.items);
  if (!cut || cutShape(cut) !== 'tall' || !video.length) return null;
  const left = video.filter((item) => item.fit?.mode !== 'fill').length;
  return <div className="cut-fill-all">
    <button disabled={!left} onClick={() => apply({ command: 'setFit', all: true, mode: 'fill' })}>Fill all</button>
    <p className="hint">{left ? 'Every clip and picture fills the tall frame, with no bars. Their edges are cut off.' : 'Every clip and picture fills the frame.'}</p>
  </div>;
}

const FIT_WORDS = { bars: 'The whole picture, with bars', fill: 'Fill the frame (cuts off the edges)', custom: 'Choose the part and the zoom' };
/**
 * How a clip or picture sits in the frame (#242): bars, fill, or a chosen part and zoom, which can move slowly to
 * another by the clip's end (a push-in). Each slider is sent when it is let go, so one move is one undo.
 */
function FitFields({ item, apply }) {
  const fit = item.fit || { mode: 'bars' };
  const start = { x: fit.x ?? 0.5, y: fit.y ?? 0.5, zoom: fit.zoom ?? 1 };
  const [form, setForm] = useState(() => ({ ...start, moves: !!fit.end, end: { ...start, ...(fit.end || {}) } }));
  const send = (next) => apply({ command: 'setFit', id: item.id, mode: 'custom', x: next.x, y: next.y, zoom: next.zoom, ...(next.moves ? { end: next.end } : {}) });
  const slider = (key, label, atEnd = false) => {
    const value = atEnd ? form.end[key] : form[key];
    const at = (f, v) => (atEnd ? { ...f, end: { ...f.end, [key]: v } } : { ...f, [key]: v });
    const change = (e) => { const v = Number(e.target.value); setForm((f) => at(f, v)); };
    // The slider's own value, not the form's: the last key press may not be in the form yet.
    const done = (e) => send(at(form, Number(e.currentTarget.value)));
    return <label>{label} <output>{key === 'zoom' ? `${Number(value).toFixed(2)}x` : `${Math.round(value * 100)}%`}</output>
      <input type="range" min={key === 'zoom' ? 1 : 0} max={key === 'zoom' ? 4 : 1} step="0.01" value={value} onChange={change} onPointerUp={done} onKeyUp={done} aria-label={`${label}${atEnd ? ' at the end' : ''}`} /></label>;
  };
  return <div className="cut-fields cut-fit-fields">
    <label>Fits the frame<select value={fit.mode} onChange={(e) => { const mode = e.target.value; if (mode === 'custom') send(form); else apply({ command: 'setFit', id: item.id, mode }); }}>
      {Object.entries(FIT_WORDS).map(([mode, words]) => <option key={mode} value={mode}>{words}</option>)}</select></label>
    {fit.mode === 'custom' && <>
      <div className="cut-fields two">{slider('x', 'Across')}{slider('y', 'Up and down')}</div>
      {slider('zoom', 'Picture zoom')}
      <label className="check"><input type="checkbox" checked={form.moves} onChange={(e) => {
        // Ticked, it starts as a gentle push-in (a little closer by the end), since an end the same as the start is no move.
        const next = { ...form, moves: e.target.checked, end: e.target.checked ? { x: form.x, y: form.y, zoom: Math.min(4, Math.round((form.zoom + 0.2) * 100) / 100) } : form.end };
        setForm(next); send(next); }} /> Move slowly to another part by the end</label>
      {form.moves && <>
        <p className="hint">Where it is when the clip ends. It eases in and out.</p>
        <div className="cut-fields two">{slider('x', 'Across', true)}{slider('y', 'Up and down', true)}</div>
        {slider('zoom', 'Picture zoom', true)}
      </>}
    </>}
  </div>;
}

/**
 * Stage 1 (0.6.288): Per-clip colour grading (look presets, sliders, .cube 3D LUT, copy/paste, apply to all, reset).
 * Each slider sends one setGrade on release, so every adjustment is a single undoable step.
 */
function GradeFields({ item, cut, copiedGrade, onCopyGrade, onPickLut, apply }) {
  const [form, setForm] = useState(() => resolveGrade(item.grade));
  const neutral = isNeutralGrade(item.grade);
  const activePreset = isNeutralGrade(form) ? 'neutral' : (form.preset || '');
  const unlockedVideoCount = (cut?.lanes || []).filter((l) => l.kind === 'video' && !l.locked).reduce((n, l) => n + l.items.length, 0);

  const sendSlider = (key) => (e) => {
    const v = Number(e?.currentTarget?.value ?? form[key]);
    const current = resolveGrade(item.grade)[key];
    if (Math.abs(v - current) > 1e-6) apply({ command: 'setGrade', id: item.id, [key]: v });
  };
  const fmtSigned = (v) => `${v > 0.004 ? '+' : ''}${Math.round(v * 100)}`;
  const fmtExposure = (v) => `${v > 0.004 ? '+' : ''}${Number(v).toFixed(2)} EV`;
  const fmtPct = (v) => `${Math.round(Number(v) * 100)}%`;

  const slider = (key, label, min, max, step, format, full = false) => (
    <label key={key} className={full ? 'cut-grade-wide' : undefined}>
      <span className="cut-grade-row"><span>{label}</span><output>{format(Number(form[key]))}</output></span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={form[key]}
        aria-label={label}
        onChange={(e) => setForm((f) => ({ ...f, preset: '', [key]: Number(e.target.value) }))}
        onPointerUp={sendSlider(key)}
        onKeyUp={sendSlider(key)}
      />
    </label>
  );

  const pickPreset = (preset) => {
    setForm((f) => ({ ...f, ...preset.grade, preset: preset.id === 'neutral' ? '' : preset.id }));
    apply({ command: 'setGrade', id: item.id, preset: preset.id });
  };

  const handleLoadLut = async () => {
    const picked = await onPickLut?.();
    if (!picked) return;
    setForm((f) => ({ ...f, lut: picked, lutStrength: 1 }));
    apply({ command: 'setGrade', id: item.id, lut: picked, lutStrength: 1 }, `Loaded LUT ${fileName(picked)}.`);
  };

  const handlePaste = () => {
    if (!copiedGrade) return;
    const src = cut?.lanes?.filter((l) => l.kind === 'video').flatMap((l) => l.items).find((i) => i.id === copiedGrade.fromId);
    const sameAsSource = src && src.id !== item.id && JSON.stringify(src.grade || null) === JSON.stringify(copiedGrade.grade || null);
    if (sameAsSource) {
      apply({ command: 'copyGrade', fromId: src.id, toIds: [item.id] }, 'Pasted colour grade.');
    } else if (copiedGrade.grade && !isNeutralGrade(copiedGrade.grade)) {
      apply({ command: 'setGrade', id: item.id, replace: true, ...copiedGrade.grade }, 'Pasted colour grade.');
    } else {
      apply({ command: 'setGrade', id: item.id, clear: true }, 'Pasted neutral colour grade.');
    }
  };

  const handleApplyAll = () => {
    if (neutral) {
      apply({ command: 'setGrade', all: true, clear: true }, 'Reset colour on all video clips.');
    } else {
      apply({ command: 'setGrade', all: true, replace: true, ...item.grade }, 'Applied colour grade to all video clips.');
    }
  };

  return <div className="cut-fields cut-grade-fields">
    <div className="cut-look-grid" role="radiogroup" aria-label="Color look presets">
      {COLOR_LOOK_PRESETS.map((preset) => {
        const on = activePreset === preset.id;
        return (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={on}
            className={`cut-look-btn${on ? ' active' : ''}`}
            title={preset.words}
            onClick={() => pickPreset(preset)}
          >
            <span className="cut-look-swatch" style={{ background: preset.swatch }} aria-hidden="true" />
            <span className="cut-look-label">{preset.name}</span>
          </button>
        );
      })}
    </div>
    {slider('exposure', 'Exposure', -2, 2, 0.05, fmtExposure, true)}
    <div className="cut-fields two">
      {slider('contrast', 'Contrast', 0.5, 1.8, 0.02, fmtPct)}
      {slider('saturation', 'Saturation', 0, 2, 0.02, fmtPct)}
    </div>
    <div className="cut-fields two">
      {slider('temperature', 'Warmth', -1, 1, 0.02, fmtSigned)}
      {slider('tint', 'Tint', -1, 1, 0.02, fmtSigned)}
    </div>
    <div className="cut-fields two">
      {slider('highlights', 'Highlights', -1, 1, 0.02, fmtSigned)}
      {slider('shadows', 'Shadows', -1, 1, 0.02, fmtSigned)}
    </div>
    <div className="cut-lut-box">
      <div className="cut-lut-row">
        <button type="button" onClick={handleLoadLut}>{form.lut ? 'Change .cube LUT' : 'Load .cube LUT'}</button>
        {form.lut && <button type="button" onClick={() => { setForm((f) => ({ ...f, lut: '', lutStrength: 1 })); apply({ command: 'setGrade', id: item.id, lut: '' }, 'Removed .cube LUT.'); }}>Clear LUT</button>}
      </div>
      {form.lut && <>
        <span className="cut-lut-name" title={form.lut}>{fileName(form.lut)}</span>
        {slider('lutStrength', 'LUT strength', 0, 1, 0.02, fmtPct, true)}
      </>}
    </div>
    <div className="cut-buttons">
      <button type="button" onClick={() => onCopyGrade?.(item.grade || null, item.id)}>Copy grade</button>
      <button type="button" disabled={!copiedGrade} onClick={handlePaste}>Paste grade</button>
      <button type="button" disabled={unlockedVideoCount < 2} onClick={handleApplyAll}>Apply to all clips</button>
      <button type="button" disabled={neutral} onClick={() => apply({ command: 'setGrade', id: item.id, clear: true }, 'Reset colour grade.')}>Reset color</button>
    </div>
  </div>;
}

const RAMP_VB_W = 240;
const RAMP_VB_H = 88;
const RAMP_PAD_LEFT = 32;
const RAMP_PAD_RIGHT = 10;
const RAMP_PAD_Y = 10;
const rampXOf = (u) => RAMP_PAD_LEFT + Math.max(0, Math.min(1, u)) * (RAMP_VB_W - RAMP_PAD_LEFT - RAMP_PAD_RIGHT);
const rampYOf = (speed) => {
  const norm = Math.log2(Math.max(0.25, Math.min(4, speed)) / 0.25) / 4; // 0.25x -> 0, 1x -> 0.5, 4x -> 1
  return RAMP_VB_H - RAMP_PAD_Y - norm * (RAMP_VB_H - RAMP_PAD_Y * 2);
};
const rampSpeedFromY = (y) => {
  const norm = Math.max(0, Math.min(1, (RAMP_VB_H - RAMP_PAD_Y - y) / (RAMP_VB_H - RAMP_PAD_Y * 2)));
  return Math.round(0.25 * (2 ** (norm * 4)) * 20) / 20;
};
const rampUFromX = (x) => Math.max(0, Math.min(1, (x - RAMP_PAD_LEFT) / (RAMP_VB_W - RAMP_PAD_LEFT - RAMP_PAD_RIGHT)));

/**
 * Stage 2 (0.6.289): Smooth keyframed speed ramp controls with preset chips, interactive SVG curve + draggable
 * keyframes, point speed/easing controls, and Mute ramped audio toggle. Each change is one atomic undo step.
 */
function SpeedRampFields({ item, apply }) {
  const active = hasSpeedRamp(item);
  const initialPts = active ? item.speedRamp.points : SPEED_RAMP_LOOKS[0].points;
  const [points, setPoints] = useState(() => initialPts.map((p) => ({ ...p })));
  const [selectedIdx, setSelectedIdx] = useState(() => (initialPts.length > 2 ? 1 : 0));
  const [dragging, setDragging] = useState(null);
  const svgRef = useRef(null);
  const muteAudio = active ? item.speedRamp.muteAudio !== false : true;
  const activePreset = !active ? 'normal' : (item.speedRamp.preset || '');
  const draftRamp = useMemo(() => ({ points, muteAudio }), [points, muteAudio]);
  const curve = useMemo(() => evaluateRampCurve(draftRamp, 48), [draftRamp]);
  const stats = useMemo(() => rampStats(draftRamp), [draftRamp]);
  const safeIdx = Math.max(0, Math.min(points.length - 1, selectedIdx));
  const selectedPt = points[safeIdx] || points[0];

  const linePath = useMemo(() => curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${rampXOf(p.u).toFixed(1)} ${rampYOf(p.speed).toFixed(1)}`).join(' '), [curve]);
  const areaPath = useMemo(() => `${linePath} L${rampXOf(1).toFixed(1)} ${(RAMP_VB_H - RAMP_PAD_Y).toFixed(1)} L${rampXOf(0).toFixed(1)} ${(RAMP_VB_H - RAMP_PAD_Y).toFixed(1)} Z`, [linePath]);

  const commitPoints = (nextPts, nextMute = muteAudio) => {
    const cleaned = nextPts.map((p) => ({ at: Math.round(p.at * 1000) / 1000, speed: Math.round(Math.max(0.25, Math.min(4, p.speed)) * 100) / 100, ease: p.ease || 'smooth' }));
    cleaned[0].at = 0;
    cleaned[cleaned.length - 1].at = 1;
    if (cleaned.every((p) => Math.abs(p.speed - 1) <= 0.01)) {
      apply({ command: 'setSpeedRamp', id: item.id, clear: true }, 'Reset speed ramp.');
    } else {
      apply({ command: 'setSpeedRamp', id: item.id, points: cleaned, muteAudio: nextMute });
    }
  };

  const pickPreset = (look) => {
    if (look.id === 'normal') {
      setPoints(look.points.map((p) => ({ ...p })));
      setSelectedIdx(0);
      apply({ command: 'setSpeedRamp', id: item.id, clear: true }, 'Speed set to normal.');
      return;
    }
    setPoints(look.points.map((p) => ({ ...p })));
    setSelectedIdx(look.points.length > 2 ? 1 : 0);
    apply({ command: 'setSpeedRamp', id: item.id, preset: look.id, muteAudio }, `Applied ${look.name} speed ramp.`);
  };

  const updatePointFromPointer = (idx, clientX, clientY) => {
    const svg = svgRef.current;
    if (!svg) return points;
    const rect = svg.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return points;
    const vx = ((clientX - rect.left) / rect.width) * RAMP_VB_W;
    const vy = ((clientY - rect.top) / rect.height) * RAMP_VB_H;
    const nextSpeed = Math.max(0.25, Math.min(4, rampSpeedFromY(vy)));
    const next = points.map((p) => ({ ...p }));
    next[idx].speed = nextSpeed;
    if (idx > 0 && idx < next.length - 1) {
      const lo = next[idx - 1].at + 0.05;
      const hi = next[idx + 1].at - 0.05;
      next[idx].at = Math.round(Math.max(lo, Math.min(hi, rampUFromX(vx))) * 100) / 100;
    }
    setPoints(next);
    return next;
  };

  const startHandleDrag = (e, idx) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedIdx(idx);
    setDragging(idx);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const moveHandleDrag = (e) => {
    if (dragging === null) return;
    updatePointFromPointer(dragging, e.clientX, e.clientY);
  };
  const endHandleDrag = (e) => {
    if (dragging === null) return;
    const next = updatePointFromPointer(dragging, e.clientX, e.clientY);
    setDragging(null);
    commitPoints(next);
  };

  const addPoint = () => {
    if (points.length >= 8) return;
    let bestIdx = 0;
    let bestSpan = -1;
    for (let i = 0; i < points.length - 1; i += 1) {
      const span = points[i + 1].at - points[i].at;
      if (span > bestSpan) { bestSpan = span; bestIdx = i; }
    }
    const a = points[bestIdx];
    const b = points[bestIdx + 1];
    const midAt = Math.round(((a.at + b.at) / 2) * 100) / 100;
    const midSpeed = Math.round(((a.speed + b.speed) / 2) * 100) / 100;
    const next = [...points.slice(0, bestIdx + 1), { at: midAt, speed: midSpeed, ease: a.ease || 'smooth' }, ...points.slice(bestIdx + 1)];
    setPoints(next);
    setSelectedIdx(bestIdx + 1);
    commitPoints(next);
  };

  const removePoint = () => {
    if (points.length <= 2 || safeIdx <= 0 || safeIdx >= points.length - 1) return;
    const next = points.filter((_, i) => i !== safeIdx);
    setPoints(next);
    setSelectedIdx(Math.min(safeIdx, next.length - 1));
    commitPoints(next);
  };

  const canRemovePt = points.length > 2 && safeIdx > 0 && safeIdx < points.length - 1;
  const y1x = rampYOf(1);

  return <div className="cut-fields cut-ramp-fields">
    <div className="cut-ramp-presets" role="radiogroup" aria-label="Speed ramp presets">
      {SPEED_RAMP_LOOKS.map((look) => {
        const on = activePreset === look.id;
        return (
          <button
            key={look.id}
            type="button"
            role="radio"
            aria-checked={on}
            className={`cut-ramp-chip${on ? ' active' : ''}`}
            title={look.words}
            onClick={() => pickPreset(look)}
          >
            {look.name}
          </button>
        );
      })}
    </div>
    <div className="cut-ramp-graph-wrap">
      <svg
        ref={svgRef}
        className="cut-ramp-svg"
        viewBox={`0 0 ${RAMP_VB_W} ${RAMP_VB_H}`}
        role="img"
        aria-label="Speed ramp curve"
        onPointerMove={moveHandleDrag}
        onPointerUp={endHandleDrag}
        onPointerCancel={() => setDragging(null)}
      >
        <line className="cut-ramp-grid" x1={RAMP_PAD_LEFT} y1={RAMP_PAD_Y} x2={RAMP_VB_W - RAMP_PAD_RIGHT} y2={RAMP_PAD_Y} />
        <line className="cut-ramp-ref" x1={RAMP_PAD_LEFT} y1={y1x} x2={RAMP_VB_W - RAMP_PAD_RIGHT} y2={y1x} />
        <line className="cut-ramp-grid" x1={RAMP_PAD_LEFT} y1={RAMP_VB_H - RAMP_PAD_Y} x2={RAMP_VB_W - RAMP_PAD_RIGHT} y2={RAMP_VB_H - RAMP_PAD_Y} />
        <text className="cut-ramp-axis" x={4} y={RAMP_PAD_Y + 3}>4x</text>
        <text className="cut-ramp-axis" x={4} y={y1x + 3}>1x</text>
        <text className="cut-ramp-axis" x={4} y={RAMP_VB_H - RAMP_PAD_Y + 3}>0.25x</text>
        <path className="cut-ramp-area" d={areaPath} />
        <path className="cut-ramp-line" d={linePath} />
        {points.map((pt, idx) => (
          <circle
            key={`pt-${idx}`}
            className={`cut-ramp-handle${idx === safeIdx ? ' selected' : ''}`}
            cx={rampXOf(pt.at)}
            cy={rampYOf(pt.speed)}
            r={idx === safeIdx ? 5.5 : 4.5}
            tabIndex={0}
            role="slider"
            aria-label={`Speed point ${idx + 1} (${Math.round(pt.at * 100)}%)`}
            aria-valuemin={0.25}
            aria-valuemax={4}
            aria-valuenow={Number(pt.speed.toFixed(2))}
            onPointerDown={(e) => startHandleDrag(e, idx)}
            onClick={(e) => { e.stopPropagation(); setSelectedIdx(idx); }}
            onKeyDown={(e) => {
              const delta = e.key === 'ArrowUp' ? 0.1 : e.key === 'ArrowDown' ? -0.1 : 0;
              if (!delta) return;
              e.preventDefault();
              const next = points.map((p, i) => (i === idx ? { ...p, speed: Math.round(Math.max(0.25, Math.min(4, p.speed + delta)) * 100) / 100 } : { ...p }));
              setPoints(next);
              commitPoints(next);
            }}
          />
        ))}
      </svg>
      <p className="cut-ramp-summary">
        {active
          ? `${stats.min.toFixed(2)}x – ${stats.max.toFixed(2)}x · avg ${stats.avg.toFixed(2)}x · ${item.length.toFixed(1)} s`
          : `Constant ${(Number(item.speed) || 1).toFixed(2)}x · ${item.length.toFixed(1)} s`}
      </p>
    </div>
    {selectedPt && (
      <div className="cut-fields">
        <label className="cut-grade-wide">
          <span className="cut-grade-row">
            <span>Point {safeIdx + 1} speed ({Math.round(selectedPt.at * 100)}%)</span>
            <output>{Number(selectedPt.speed).toFixed(2)}x</output>
          </span>
          <input
            type="range"
            min="0.25"
            max="4"
            step="0.05"
            value={selectedPt.speed}
            aria-label="Selected point speed"
            onChange={(e) => {
              const v = Number(e.target.value);
              setPoints((prev) => prev.map((p, i) => (i === safeIdx ? { ...p, speed: v } : p)));
            }}
            onPointerUp={(e) => {
              const v = Number(e.currentTarget.value);
              const next = points.map((p, i) => (i === safeIdx ? { ...p, speed: v } : p));
              commitPoints(next);
            }}
            onKeyUp={(e) => {
              const v = Number(e.currentTarget.value);
              const next = points.map((p, i) => (i === safeIdx ? { ...p, speed: v } : p));
              commitPoints(next);
            }}
          />
        </label>
      </div>
    )}
    <div className="cut-buttons">
      <button type="button" disabled={points.length >= 8} onClick={addPoint}>+ Add point</button>
      <button type="button" disabled={!canRemovePt} onClick={removePoint}>Remove point</button>
      {selectedPt && safeIdx < points.length - 1 && (
        <button
          type="button"
          onClick={() => {
            const nextEase = selectedPt.ease === 'linear' ? 'smooth' : 'linear';
            const next = points.map((p, i) => (i === safeIdx ? { ...p, ease: nextEase } : p));
            setPoints(next);
            commitPoints(next);
          }}
        >
          Ease: {selectedPt.ease === 'linear' ? 'Linear' : 'Smooth'}
        </button>
      )}
      <button type="button" disabled={!active} onClick={() => apply({ command: 'setSpeedRamp', id: item.id, clear: true }, 'Reset speed ramp.')}>Reset speed</button>
    </div>
    {active && (
      <label className="check">
        <input
          type="checkbox"
          checked={muteAudio}
          onChange={(e) => apply({ command: 'setSpeedRamp', id: item.id, muteAudio: e.target.checked })}
        /> Mute ramped audio
      </label>
    )}
  </div>;
}

/** Opt-in pairing between a dialogue clip and its overlapping/tied video clip for hybrid retiming. */
function findHybridPairForItem(item, cut) {
  if (!item || !cut) return null;
  const lanes = cut.lanes || [];
  const videos = lanes.filter((l) => l.kind === 'video').flatMap((l) => l.items || []);
  const sounds = lanes.filter((l) => l.kind === 'sound').flatMap((l) => (l.items || []).map((s) => ({ ...s, lane: l.id, role: laneRole(l) })));
  const overlap = (a, b) => Math.max(0, Math.min(a.start + a.length, b.start + b.length) - Math.max(a.start, b.start));
  const isVoiceLike = (s) => s.role === 'voice' || s.lane === 'dialogue' || !!s.follows;

  let soundItem = null;
  let videoItem = null;
  if (item.laneKind === 'sound' && isVoiceLike(item)) {
    soundItem = item;
    videoItem = (item.follows && videos.find((v) => v.id === item.follows))
      || videos.map((v) => ({ v, ov: overlap(item, v) })).filter((x) => x.ov > 0.05).sort((a, b) => b.ov - a.ov)[0]?.v
      || null;
  } else if (item.laneKind === 'video') {
    videoItem = item;
    const tied = sounds.filter((s) => s.follows === item.id);
    soundItem = tied.find((s) => s.role === 'voice' || s.lane === 'dialogue') || tied[0]
      || sounds.filter((s) => s.role === 'voice' || s.lane === 'dialogue').map((s) => ({ s, ov: overlap(item, s) })).filter((x) => x.ov > 0.05).sort((a, b) => b.ov - a.ov)[0]?.s
      || null;
  }
  if (!soundItem || !videoItem) return null;

  const audioDuration = (Number(soundItem.length) || 0) * (Number(soundItem.speed) || 1);
  const videoDuration = (Number(videoItem.length) || 0) * (Number(videoItem.speed) || 1);
  if (!(audioDuration > 0) || !(videoDuration > 0)) return null;

  const alreadyFitted = Math.abs((Number(soundItem.speed) || 1) - 1) > 1e-3 || Math.abs((Number(videoItem.speed) || 1) - 1) > 1e-3;
  if (!alreadyFitted && Math.abs(audioDuration - videoDuration) <= 0.02) return null;

  const plan = planHybridRetime({ audioDuration, targetDuration: videoDuration, videoDuration });
  const captions = lanes.filter((l) => l.kind === 'caption').flatMap((l) => l.items || []).filter((c) => c && overlap(soundItem, c) > 0.05);
  const capById = new Map(captions.map((c) => [c.id, c]));
  const commands = buildHybridFitCommands({ soundItem, videoItem, captionItem: captions, plan }).filter((cmd) => {
    if (cmd.command !== 'setHighlight') return true;
    const prev = capById.get(cmd.id)?.highlight?.times || [];
    return prev.length !== cmd.times.length || cmd.times.some((t, i) => Math.abs(t - Number(prev[i])) >= 1e-3);
  });
  return { soundItem, videoItem, captions, plan, commands, alreadyFitted };
}

/** Compact opt-in Hybrid Retiming card shown in Sound/Picture Inspector when speech & video durations differ. */
function HybridRetimeCard({ item, cut, apply }) {
  const info = useMemo(() => findHybridPairForItem(item, cut), [item, cut]);
  if (!info) return null;
  const { videoItem, captions, plan, commands, alreadyFitted } = info;
  const rampBlocked = hasSpeedRamp(videoItem);
  const applied = alreadyFitted && !commands.length;
  const speechTag = `${plan.audioTempo.toFixed(2)}x`;
  const picTag = `${plan.videoRate.toFixed(2)}x`;
  const ptsTag = `${plan.videoSetpts.toFixed(2)}x pts`;
  const onFit = () => {
    if (!commands.length || rampBlocked) return;
    apply(
      { command: 'batch', commands },
      `Fitted speech (${speechTag}) and picture (${picTag} · ${ptsTag}) to ${plan.effectiveDuration.toFixed(2)} s.`,
    );
  };
  return (
    <div className="cut-hybrid-box" data-testid="hybrid-retime-box">
      <div className="cut-hybrid-head">
        <span className="cut-hybrid-title">Hybrid speech &amp; picture</span>
        <span className={`cut-hybrid-badge${applied ? ' fitted' : ''}`}>{applied ? 'Fitted' : (plan.mode === 'overflow' ? 'Clamped' : 'Ready')}</span>
      </div>
      <div className="cut-hybrid-metrics">
        <span>Speech: <b>{speechTag}</b> ({plan.adjustedAudioDuration.toFixed(2)} s)</span>
        <span>Picture: <b>{picTag}</b> ({ptsTag})</span>
      </div>
      {captions.length > 0 && <p className="hint">{captions.length} caption{captions.length === 1 ? '' : 's'} scale with speech.</p>}
      {rampBlocked && <p className="hint">Clear the video speed ramp first to use hybrid fit.</p>}
      {plan.warning && <p className="hint">{plan.warning}</p>}
      <div className="cut-buttons">
        <button
          type="button"
          className="wide"
          disabled={!commands.length || rampBlocked}
          onClick={onFit}
          title="Opt-in hybrid retiming: squeeze speech up to 1.25x (atempo) and stretch paired video smoothly (setpts) in one undoable step"
        >
          <LineIcon name="clock" size={14} /> Fit speech &amp; picture (Hybrid)
        </button>
      </div>
    </div>
  );
}

/** The selected item's numbers and words. Each change is sent when the field is left or Enter is pressed. */
function Inspector({ item, cut, byClip, findVersions, readTimings, onAutoCaptions, shot, onTake, copiedGrade, onCopyGrade, onPickLut, apply, onRemove, onSplit, addText }) {
  const [form, setForm] = useState(() => ({ start: item.start, length: item.length, in: item.in ?? 0, text: item.text || '', ...(item.style || {}), kind: item.transitionIn?.kind || 'none', tlength: item.transitionIn?.length || 1, volume: item.volume ?? 1, fadeIn: item.fadeIn || 0, fadeOut: item.fadeOut || 0 }));
  const [timingsInfo, setTimingsInfo] = useState(null);
  useEffect(() => {
    if (item.laneKind !== 'sound' || !item.path || !readTimings) { setTimingsInfo(null); return undefined; }
    let live = true;
    readTimings(item.path).then((res) => { if (live) setTimingsInfo(res?.found ? res.timings : null); }).catch(() => { if (live) setTimingsInfo(null); });
    return () => { live = false; };
  }, [item.laneKind, item.path, readTimings]);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const commit = (edit) => apply(edit);
  const num = (key, label, onDone, props = {}) => <label>{label}<input type="number" step="0.1" min="0" value={form[key]} onChange={set(key)} onBlur={onDone} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} {...props} /></label>;
  const isText = item.laneKind === 'title' || item.laneKind === 'caption';
  // #270 part 2: the panel is in sections, so a long one (a title's) reads in parts and nothing is cut off.
  const hasSound = (!isText && item.audio !== false) || item.laneKind === 'sound';
  const hasPicture = item.laneKind === 'video' || item.laneKind === 'overlay';
  const changedTiming = () => {
    const start = Number(form.start); const length = Number(form.length); const inPoint = Number(form.in);
    if (start === item.start && length === item.length && (isText || inPoint === (item.in ?? 0))) return;
    commit({ command: 'trim', id: item.id, start, length, ...(isText ? {} : { in: inPoint }) });
  };
  const style = (patch) => commit({ command: 'setStyle', id: item.id, style: patch });
  const sound = (patch) => { if (patch.volume === undefined || patch.volume !== (item.volume ?? 1)) commit({ command: 'setSound', id: item.id, ...patch }); };
  return <div className="cut-inspect">
    <strong>{itemName(item)}{isText ? '' : `: ${fileName(item.path)}`}</strong>
    <section className="cut-section" aria-labelledby={`${item.id}-time`}><h3 id={`${item.id}-time`}>Time</h3>
    <div className="cut-fields two">
      {num('start', 'Starts at (s)', changedTiming)}
      {num('length', 'Length (s)', changedTiming, { min: 0.04 })}
      {!isText && item.laneKind !== 'overlay' && num('in', 'From the clip at (s)', changedTiming)}
    </div>
    {shot && shot.takes?.length > 1 && <div className="cut-fields">
      <label>Take of shot {shot.number}<select value={(shot.takes.find((t) => same(t.file, item.path)) || {}).file || item.path} onChange={(e) => onTake(item, e.target.value)}>
        {shot.takes.map((take, n) => <option key={take.file} value={take.file}>Take {shot.takes.length - n}: {take.name || fileName(take.file)}{same(take.file, shot.chosen) ? ' (chosen on the board)' : ''}</option>)}
      </select></label>
    </div>}
    </section>
    {hasSound && <section className="cut-section" aria-labelledby={`${item.id}-sound`}><h3 id={`${item.id}-sound`}>Sound</h3>
    {!isText && item.audio !== false && <div className="cut-fields cut-sound-fields">
      <label>Volume <output>{Math.round(Number(form.volume) * 100)}%</output><input type="range" min="0" max="4" step="0.05" value={form.volume} onChange={set('volume')} onPointerUp={() => sound({ volume: Number(form.volume) })} onKeyUp={() => sound({ volume: Number(form.volume) })} aria-label="Volume" /></label>
      <div className="cut-fields two">
        {num('fadeIn', 'Sound fades in (s)', () => { if (Number(form.fadeIn) !== (item.fadeIn || 0)) sound({ fadeIn: Number(form.fadeIn) || 0 }); }, { max: item.length })}
        {num('fadeOut', 'Sound fades out (s)', () => { if (Number(form.fadeOut) !== (item.fadeOut || 0)) sound({ fadeOut: Number(form.fadeOut) || 0 }); }, { max: item.length })}
      </div>
      {Number(form.volume) > 1 && <p className="hint">Above 100% is louder in the export. Play here stops at 100%.</p>}
    </div>}
    {item.laneKind === 'sound' && <TieRow item={item} cut={cut} byClip={byClip} apply={commit} />}
    {item.laneKind === 'sound' && <CueVersions item={item} findVersions={findVersions} apply={commit} />}
    {item.laneKind === 'sound' && onAutoCaptions && (timingsInfo || item.role === 'voice' || item.lane === 'dialogue') && (
      <div className="cut-buttons">
        <button
          type="button"
          className="wide"
          onClick={() => onAutoCaptions(item, timingsInfo)}
          title="Generate word-highlighted captions from this narration's saved timings in one undoable step"
        >
          <LineIcon name="sparkle" size={14} /> {timingsInfo ? `Auto-captions (${timingsInfo.segments?.length || 0} lines)` : 'Auto-captions'}
        </button>
      </div>
    )}
    {item.laneKind === 'sound' && <HybridRetimeCard item={item} cut={cut} apply={commit} />}
    </section>}
    {hasPicture && <section className="cut-section" aria-labelledby={`${item.id}-picture`}><h3 id={`${item.id}-picture`}>Picture</h3>
    {item.laneKind === 'video' && <div className="cut-fields">
      <label>Comes in with<select value={form.kind} onChange={(e) => { setForm({ ...form, kind: e.target.value }); commit({ command: 'setTransition', id: item.id, kind: e.target.value, ...(e.target.value === 'none' ? {} : { length: Number(form.tlength) || 1 }) }); }}>
        <option value="none">A straight cut</option><option value="dissolve">A dissolve</option><option value="fade">A fade from the background</option></select></label>
      {form.kind !== 'none' && num('tlength', 'Over (s)', () => commit({ command: 'setTransition', id: item.id, kind: form.kind, length: Number(form.tlength) || 1 }), { min: 0.04, max: 5 })}
    </div>}
    {item.laneKind === 'video' && <FitFields item={item} apply={commit} />}
    {item.laneKind === 'video' && <HybridRetimeCard item={item} cut={cut} apply={commit} />}
    {item.laneKind === 'overlay' && item.sourceLength && !['vp9', 'vp8'].includes(item.codec) && <p className="hint">Play can't show this see-through video (it is not a WebM). The still frame and the export show it. Remove it and add it on top again: Studio then saves a WebM copy that Play shows too.</p>}
    {item.laneKind === 'overlay' && <PlaceFields item={item} apply={commit} />}
    </section>}
    {item.laneKind === 'video' && <section className="cut-section" aria-labelledby={`${item.id}-color`}><h3 id={`${item.id}-color`}>Color</h3>
      <GradeFields item={item} cut={cut} copiedGrade={copiedGrade} onCopyGrade={onCopyGrade} onPickLut={onPickLut} apply={commit} />
    </section>}
    {item.laneKind === 'video' && item.sourceLength !== null && <section className="cut-section" aria-labelledby={`${item.id}-speed`}><h3 id={`${item.id}-speed`}>Speed ramp</h3>
      <SpeedRampFields item={item} apply={commit} />
    </section>}
    {isText && <section className="cut-section" aria-labelledby={`${item.id}-text`}><h3 id={`${item.id}-text`}>Text</h3>
      <label>Words<textarea rows="3" value={form.text} onChange={set('text')} onBlur={() => { if (form.text.trim() && form.text !== item.text) commit({ command: 'setText', id: item.id, text: form.text }); }} /></label>
      {/* #299: the Shorts house styles and the fonts that come with Studio. */}
      {/* Each choice is shown in its own font (customizable select, Chromium 135+), so the look is seen before it is picked. */}
      <label>House style<select className="cut-rich-pick" value={houseAsIs(form) ? form.house : ''} onChange={(e) => { if (!e.target.value) return; setForm({ ...form, ...HOUSE_STYLES[e.target.value].style, house: e.target.value }); style({ house: e.target.value }); }}>
        <button><selectedcontent></selectedcontent></button>
        <option value=""><span className="cut-pick-name">{form.house ? `Changed by hand, from ${HOUSE_STYLES[form.house]?.name || form.house}` : 'None'}</span></option>
        {HOUSE_GROUPS.map((g) => <optgroup key={g} label={g}>{Object.entries(HOUSE_STYLES).filter(([, h]) => h.group === g).map(([id, h]) =>
          <option key={id} value={id}><span className="cut-pick-name" style={{ fontFamily: `"${h.style.font}", Arial, sans-serif` }}>{h.name}<span className="cut-vh">.</span></span> <span className="cut-pick-words">{h.words}</span></option>)}</optgroup>)}</select></label>
      <label>Font<select className="cut-rich-pick" value={form.font || 'Arial'} onChange={(e) => { setForm({ ...form, font: e.target.value }); style({ font: e.target.value }); }}>
        <button><selectedcontent></selectedcontent></button>
        <optgroup label="Comes with Studio">{STUDIO_FONTS.map((f) => <option key={f} value={f}><span className="cut-pick-name" style={{ fontFamily: `"${f}", Arial, sans-serif` }}>{f}</span></option>)}</optgroup>
        <optgroup label="On this PC">{[...new Set(['Arial', 'Segoe UI', 'Impact', 'Verdana', 'Georgia', form.font].filter((f) => f && !STUDIO_FONTS.includes(f)))].map((f) => <option key={f} value={f}><span className="cut-pick-name" style={{ fontFamily: `"${f}", Arial, sans-serif` }}>{f}</span></option>)}</optgroup></select></label>
      <div className="cut-fields two">
        <label>Outline<input type="range" min="0" max="0.02" step="0.001" value={form.outline ?? 0} onChange={set('outline')} onPointerUp={() => style({ outline: Number(form.outline ?? 0) })} onKeyUp={() => style({ outline: Number(form.outline ?? 0) })} /></label>
        <label>Soft halo<input type="range" min="0" max="0.03" step="0.001" value={form.halo ?? 0} onChange={set('halo')} onPointerUp={() => style({ halo: Number(form.halo ?? 0) })} onKeyUp={() => style({ halo: Number(form.halo ?? 0) })} /></label>
      </div>
      {/* Build order item 4: letter and line spacing, and a drop shadow, drawn the same in Play and the export. */}
      <div className="cut-fields two">
        {!item.counter && <label>Letter spacing<input type="range" min="-0.05" max="0.4" step="0.01" value={form.letterSpacing ?? 0} onChange={set('letterSpacing')} onPointerUp={() => style({ letterSpacing: Number(form.letterSpacing ?? 0) })} onKeyUp={() => style({ letterSpacing: Number(form.letterSpacing ?? 0) })} /></label>}
        <label>Line spacing<input type="range" min="0.8" max="3" step="0.05" value={form.lineSpacing ?? 1.3} onChange={set('lineSpacing')} onPointerUp={() => style({ lineSpacing: Number(form.lineSpacing ?? 1.3) })} onKeyUp={() => style({ lineSpacing: Number(form.lineSpacing ?? 1.3) })} /></label>
        <label>Drop shadow<input type="range" min="0" max="0.015" step="0.001" value={form.shadow ?? 0} onChange={set('shadow')} onPointerUp={() => style({ shadow: Number(form.shadow ?? 0) })} onKeyUp={() => style({ shadow: Number(form.shadow ?? 0) })} /></label>
        {Number(form.shadow) > 0 && <label>Shadow colour<input type="color" value={String(form.shadowColour || '#000000A6').slice(0, 7)} onChange={(e) => { const shadowColour = `${e.target.value}${String(form.shadowColour || '#000000A6').slice(7) || ''}`.toUpperCase(); setForm({ ...form, shadowColour }); style({ shadowColour }); }} /></label>}
      </div>
      <div className="cut-fields">
        <label>Size<input type="range" min="0.02" max="0.15" step="0.005" value={form.size} onChange={set('size')} onPointerUp={() => style({ size: Number(form.size) })} onKeyUp={() => style({ size: Number(form.size) })} /></label>
        <label>Height on screen<input type="range" min="0.05" max="0.95" step="0.01" value={form.y} onChange={set('y')} onPointerUp={() => style({ y: Number(form.y) })} onKeyUp={() => style({ y: Number(form.y) })} /></label>
        <label>Colour<input type="color" value={String(form.colour || '#FFFFFF').slice(0, 7)} onChange={(e) => { setForm({ ...form, colour: e.target.value }); style({ colour: e.target.value }); }} /></label>
        <label className="check"><input type="checkbox" checked={!!form.box} onChange={(e) => { setForm({ ...form, box: e.target.checked }); style({ box: e.target.checked }); }} /> Box behind the words</label>
      </div>
      {form.box && <div className="cut-fields two">
        <label>Box padding<input type="range" min="0" max="1.5" step="0.05" value={form.boxPadding ?? 0.4} onChange={set('boxPadding')} onPointerUp={() => style({ boxPadding: Number(form.boxPadding ?? 0.4) })} onKeyUp={() => style({ boxPadding: Number(form.boxPadding ?? 0.4) })} /></label>
        <label>Round corners<input type="range" min="0" max="1" step="0.05" value={form.boxRadius ?? 0.3} onChange={set('boxRadius')} onPointerUp={() => style({ boxRadius: Number(form.boxRadius ?? 0.3) })} onKeyUp={() => style({ boxRadius: Number(form.boxRadius ?? 0.3) })} /></label>
      </div>}
      {!item.counter && <div className="cut-fields two">
        <label className="check"><input type="checkbox" checked={!!item.highlight} onChange={(e) => commit({ command: 'setHighlight', id: item.id, ...(e.target.checked ? { colour: '#FFD400' } : { off: true }) })} /> Light up each word in turn</label>
        {item.highlight && <label>Lit word colour<input type="color" value={item.highlight.colour.slice(0, 7)} onChange={(e) => commit({ command: 'setHighlight', id: item.id, colour: e.target.value })} /></label>}
      </div>}
      {item.highlight && <p className="hint">{item.highlight.times ? 'Each word lights at its own time (set by an agent from the voice timings).' : 'The words light one after another, spread evenly over the item.'}</p>}
      <TextMotionFields item={item} apply={commit} />
      {!item.highlight && <CounterFields item={item} apply={commit} />}
      <div className="cut-buttons"><button className="wide" onClick={() => commit({ command: 'setLaneStyle', lane: item.lane, style: { ...item.style } })} title={`New ${item.lane === 'title' ? 'titles' : 'captions'} take this look`}>Use this look for new {item.lane === 'title' ? 'titles' : 'captions'}</button></div>
    </section>}
    <div className="cut-buttons">
      <button onClick={() => addText('title')}><LineIcon name="plus" size={14} /> Title</button><button onClick={() => addText('caption')}><LineIcon name="plus" size={14} /> Caption</button>
      <button className="wide" onClick={onSplit}><LineIcon name="cut" size={14} /> Split at playhead</button>
      <button className="wide cut-remove" onClick={onRemove}><LineIcon name="trash" size={14} /> Remove</button>
    </div>
  </div>;
}

/**
 * #166 part D: another version of the cue (a remix, another take of Studio's music) swapped in place, its stems in
 * place of the mixed file, and whether it dips under talking.
 */
function CueVersions({ item, findVersions, apply }) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    let live = true;
    findVersions?.(item.path).then((f) => { if (live) setFound(f); }).catch(() => {});
    return () => { live = false; };
  }, [item.path, findVersions]);
  const versions = found?.versions || []; const stems = found?.stems || [];
  const current = versions.find((v) => same(v.file, item.path))?.file || item.path;
  return <>
    {versions.length > 1 && <div className="cut-fields"><label>Version<select value={current} onChange={(e) => apply({ command: 'swapSound', id: item.id, path: e.target.value })}>
      {versions.map((v) => <option key={v.file} value={v.file}>{v.name}{v.seconds ? ` (${clock(v.seconds).replace(/\.0$/, '')})` : ''}</option>)}</select></label></div>}
    {stems.length > 0 && <div className="cut-stems"><button onClick={() => apply(stemsCommand(item, stems))}>Use the stems ({stems.length} parts)</button>
      <p className="hint">{stems.map((s) => s.name.replace(/\.[^.]+$/, '')).join(', ')}. Drums and bass keep playing under talking; the rest dips.</p></div>}
    {item.ducks && <label className="check"><input type="checkbox" checked={item.duck !== false} onChange={(e) => apply({ command: 'setSound', id: item.id, duck: e.target.checked })} /> Dips under talking</label>}
  </>;
}

/** #166: a sound tied to a video clip moves when the clip moves (a shot's lines, a cue placed at a shot). */
function TieRow({ item, cut, byClip, apply }) {
  const videos = cut.lanes.filter((l) => l.kind === 'video').flatMap((l) => l.items).sort((a, b) => a.start - b.start);
  const name = (clip) => (byClip?.get(clip.id) ? `shot ${byClip.get(clip.id).number}` : fileName(clip.path));
  const tied = item.follows && videos.find((v) => v.id === item.follows);
  const under = videos.filter((v) => v.start <= item.start + 0.001 && item.start < v.start + v.length - 0.001).at(-1);
  if (tied) return <div className="cut-tie-row"><p className="hint">Moves with {name(tied)}.</p><button onClick={() => apply({ command: 'tie', id: item.id, to: '' })}>Untie</button></div>;
  if (!under) return null;
  return <div className="cut-tie-row"><p className="hint">Stays where it is when clips move.</p><button onClick={() => apply({ command: 'tie', id: item.id, to: under.id })}>Tie to {name(under)}</button></div>;
}

/**
 * The screen while playing: the clips under the playhead from their own files, the sounds, and the titles and
 * captions. During a dissolve the clip underneath shows too and the new one fades in over it; a fade comes up from
 * the background (playLayers, #152). The next clip is already loaded, hidden and paused at its in point, so a cut
 * shows no black blink (#151): it keeps its key when it starts, so React keeps the same element. Text sizes are
 * fractions of the frame height, in cqb units of the screen box.
 */
const PlayLayer = memo(function PlayLayer({ cut, initialTime = 0, syncRef, rate }) {
  const [time, setTime] = useState(initialTime);
  useEffect(() => {
    setTime(initialTime);
  }, [initialTime]);
  useEffect(() => {
    if (!syncRef) return undefined;
    syncRef.current = setTime;
    return () => { if (syncRef.current === setTime) syncRef.current = null; };
  }, [syncRef]);
  const { sounds, texts } = playAt(cut, time);
  const dips = useMemo(() => duckRanges(cut), [cut]);
  const gain = (item) => soundLevel(cut, item, time, dips); // volume, fades, the music dip and mute (#154)
  const layers = playLayers(cut, time);
  const coming = nextVideo(cut, time);
  const shown = new Set(layers.map((l) => l.item.id));
  const clips = [...layers, ...(coming && !shown.has(coming.id) && coming.start - time < 3 ? [{ item: coming, opacity: 0, waiting: true }] : [])];
  // Each file's own size, once loaded, so fill and custom fits are drawn where the export puts them (#242).
  const [sizes, setSizes] = useState({});
  const sized = (path) => (e) => { const el = e.currentTarget; const w = el.videoWidth || el.naturalWidth; const h = el.videoHeight || el.naturalHeight; if (w && h) setSizes((s) => (s[path]?.w === w && s[path]?.h === h ? s : { ...s, [path]: { w, h } })); };
  const place = (item) => fitStyle(item, sizes[item.path], cut.size, time);
  return <div className="cut-play-layer" aria-label="Playing">
    {clips.map(({ item, opacity, waiting, fadingOut }) => {
      const filter = gradeCssFilter(item.grade);
      return isPicture(item.path)
        ? <img key={item.id} src={fileUrl(item.path)} alt="" className={waiting ? 'waiting' : ''} style={{ opacity, ...place(item), ...(filter ? { filter } : {}) }} onLoad={sized(item.path)} />
        : <PlayMedia key={item.id} kind="video" item={item} time={time} rate={rate} active={!waiting} opacity={opacity} level={(fadingOut ?? opacity) * gain(item)} placed={place(item)} filter={filter} onSize={sized(item.path)} />;
    })}
    {/* #270: a hidden video track is not drawn, but its clips' sound still plays */}
    {cut.lanes.filter((l) => l.kind === 'video' && l.hidden).flatMap((l) => l.items).filter((item) => item.audio && item.start <= time && time < item.start + item.length).map((item) => <PlayMedia key={`heard-${item.id}`} kind="audio" item={item} time={time} rate={rate} active level={gain(item)} />)}
    {cut.lanes.filter((l) => l.kind === 'overlay' && !l.hidden).flatMap((l) => l.items).filter((item) => item.start <= time && time < item.start + item.length).map((item) => { const at = { left: `${item.place.x * 100}%`, top: `${item.place.y * 100}%`, width: `${item.place.width * 100}%` };
      // #301: a see-through video (such as a drawn animation) plays in step with the playhead, silent.
      // Play can show only a WebM see-through. Studio saves other kinds as a WebM copy when they are added, so only a
      // hand-made cut can still hold one; it shows in the still frame and the export.
      if (item.sourceLength && !['vp9', 'vp8'].includes(item.codec)) return null;
      return item.sourceLength ? <PlayMedia key={item.id} kind="video" item={item} time={time} rate={rate} active opacity={item.place.opacity * fadeLevel(item, time)} level={0} placed={at} extraClass="cut-play-overlay" />
        : <img key={item.id} src={fileUrl(item.path)} alt="" className="cut-play-overlay" style={{ ...at, opacity: item.place.opacity * fadeLevel(item, time) }} />; })}
    {sounds.map((item) => <PlayMedia key={item.id} kind="audio" item={item} time={time} rate={rate} active level={gain(item)} />)}
    {texts.map((item) => { const st = { ...STYLE_DEFAULTS[item.lane], ...(item.style || {}) }; const motion = textMotionAt(item, time);
      // The stroke is drawn half under the letters (paint-order puts it behind), so it is twice the export's outline,
      // which is never thinner than 1/400 of the frame (#244).
      const stroke = st.outline ? `max(2px, ${2 * Math.max(st.outline, 1 / 400) * 100}cqb) ${st.outlineColour}` : undefined;
      // The box is padded and rounded by shares of the text height (em), as the export draws it (#244).
      const box = st.box ? { background: st.boxColour, padding: `${st.boxPadding ?? 0.4}em`, borderRadius: `${st.boxRadius ?? 0.3}em` } : { background: 'transparent' };
      // #299: the soft halo, two blurred shadows, close to the export's three fading edges.
      const halo = st.halo > 0 ? `0 0 ${r3(st.halo * 50)}cqb ${st.haloColour || '#000000B3'}, 0 0 ${r3(st.halo * 100)}cqb ${st.haloColour || '#000000B3'}` : undefined;
      // A drop shadow is offset down and right by its share of the frame height, sharp like the export's.
      const drop = st.shadow > 0 ? `${r3(st.shadow * 100)}cqb ${r3(st.shadow * 100)}cqb 0 ${st.shadowColour || '#000000A6'}` : undefined;
      const shadows = [drop, halo].filter(Boolean).join(', ') || undefined;
      // Letter spacing is a share of the text height (em); a counting number keeps the font's own, as in the export.
      const spacing = st.letterSpacing && !item.counter ? `${st.letterSpacing}em` : undefined;
      // CSS adds the spacing after the last letter too, so the same goes before the first, and the words stay centred.
      const even = spacing ? { paddingInlineStart: `calc(${st.box ? `${st.boxPadding ?? 0.4}em` : '0.35em'} + ${spacing})` } : {};
      // The line's own leading is trimmed (text-box, Chromium 133+), so the line spacing never moves a single line and
      // the box hugs the words, as in the export.
      return <span key={item.id} className="cut-play-text" style={{ left: `${st.x * 100}%`, top: `${st.y * 100}%`, fontFamily: `"${st.font}", Arial, sans-serif`, fontSize: `max(8px, ${st.size * 100}cqb)`, color: st.colour, ...box, WebkitTextStroke: stroke, textShadow: shadows, letterSpacing: spacing, ...even, lineHeight: st.lineSpacing || 1.3, textBox: 'trim-both text', opacity: motion.alpha, transform: motion.scale === 1 ? undefined : `translate(-50%, -50%) scale(${motion.scale})` }}>{item.highlight ? <LitWords item={item} time={time} /> : textAt(item, time)}</span>; })}
  </div>;
});

// #299: the item still looks exactly like its house style (a slider or font changed by hand makes it "Changed by hand").
const houseAsIs = (form) => !!HOUSE_STYLES[form.house] && Object.entries(HOUSE_STYLES[form.house].style).every(([key, value]) => (typeof value === 'number' ? Math.abs(Number(form[key]) - value) < 1e-9 : typeof value === 'string' ? String(form[key]).toUpperCase() === value.toUpperCase() : form[key] === value));
const r3 = (n) => Math.round(n * 1000) / 1000;
/** #244: the words of a title or caption, with the one being said in the highlight colour. */
function LitWords({ item, time }) {
  const lit = highlightAt(item, time); let n = -1;
  return item.text.split(/(\s+)/).map((part, i) => (/^\s*$/.test(part) ? part : <span key={i} className={(n += 1) === lit ? 'lit' : undefined} style={n === lit ? { color: item.highlight.colour } : undefined}>{part}</span>));
}

/**
 * One clip or sound kept in step with the clock: it seeks when it drifts more than a quarter second (more at double
 * speed). A clip that is not playing yet (active false) waits hidden and muted at its in point. opacity is how much
 * of the picture shows; level is how loud it plays: its volume, fades, the music dip and mute (soundLevel, #154), times
 * a dissolve's cross-fade. A level above 1 plays at full volume here: the export makes it louder.
 */
function PlayMedia({ kind, item, time, rate = 1, active, opacity = 1, level = 1, placed, filter = '', onSize, extraClass = '' }) {
  const ref = useRef(null);
  const want = active ? sourceTime(item, time) : sourceTime(item, item.start);
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    el.muted = !active;
    el.currentTime = want;
    if (active) el.play?.().catch(() => { /* a file that can't play shows nothing */ }); else el.pause?.();
    return () => el.pause?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.path, active]);
  const speedNow = playbackSpeedAt(item, active ? time : item.start);
  useEffect(() => { const el = ref.current; if (el) el.playbackRate = Math.max(0.25, Math.min(4, speedNow * rate)); }, [speedNow, rate]);
  useEffect(() => { const el = ref.current; if (el) el.volume = Math.max(0, Math.min(1, level)); }, [level]);
  useEffect(() => { const el = ref.current; if (el && active && Math.abs(el.currentTime - want) > 0.25 * rate) el.currentTime = want; }, [want, active, rate]);
  return kind === 'video' ? <video ref={ref} src={fileUrl(item.path)} playsInline preload="auto" className={[active ? '' : 'waiting', extraClass].filter(Boolean).join(' ') || undefined} style={{ opacity, ...placed, ...(filter ? { filter } : {}) }} onLoadedMetadata={onSize} /> : <audio ref={ref} src={fileUrl(item.path)} preload="auto" />;
}
