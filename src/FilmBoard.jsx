import './film-board.css';
import { filmSession } from './film-session.mjs';
import { WRITERS } from './presets.js';
import { FRAME_TIME_NOTE, aboutTime, filmPlan } from './film-run.mjs';
import { runOvernight, reportLines } from './overnight.mjs';
import { MODEL_PROFILES, autoPlan, comparePlans, costSentence, estimateCost, fitChoices, fitNotice, jobStates, priceText, shotRoutes, usdText, wontFitBlock } from './model-profiles.mjs';
import { RECIPES, STOPS, addRules, recipeOf, stopBefore, stopsLeft } from './recipes.mjs';
import { comfyGate, ensureComfy, restartComfy } from './comfy-start.mjs';
import { DEFAULT_STYLE, LONGEST, SHORTEST } from './music-options.mjs';
import { shotPrompts, needsVoice, promptTokens, PROMPT_TOKEN_LIMIT } from './shot-prompt.mjs';
import { splitOldLook } from './character-look.mjs';
import { planProblems, filmPlanProblems } from './plan-check.mjs';
import { remakeItems, remakeChanges } from './remake-list.mjs';
import Picklist from './Picklist.jsx';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fileUrl } from './MediaPreview.jsx';
import MediaZoom from './MediaZoom.jsx';
import { LOOK_FIELDS, lookLine } from './art-bible.mjs';
import { styleImageOf, styleCandidatePrompt, relativeToFilm } from './style-lock.mjs';
import { continuityOf } from './continuity.mjs';
import { splitScenes, breakdownMessages, breakdownRequest, parseBreakdown, shotCardText, cardFileName, ollamaChoices } from './story-breakdown.mjs';
import { agentModelText } from './agent.mjs';
import LineIcon from './LineIcon.jsx';
import { shapeNote } from './film-shape.mjs';
import { videoWarning } from './frame-check.mjs';
import { TALK_H3_LICENCE, TALK_ROUTES, isH3Talk } from './talk-h3.mjs';
import ShotChooser, { H3LicenceAsk } from './ShotChooser.jsx';
import ShowPrompt from './ShowPrompt.jsx';
import OnlineJobRecoveryBar from './OnlineJobRecoveryBar.jsx';
import { SHEET_LICENCE, SHOT_METHODS, SHOT_MODELS, FRAME_RULES, fallbackLine, frameRule, framesNeeded, fromSheets, h3On, pickShotModel, shotMethod, startsGiven, talkH3For } from './shot-model.mjs';
import { brainUsedWords, messagesWithBrain, recall } from './project-brain.mjs';
import { RememberThis } from './BrainPage.jsx';
import { studioBusy, stopAction, carryOnFrom } from './night-state.mjs';
import { typingIn } from './board-undo.mjs';
import { FILM_LENGTHS, FILM_STYLES, filmSize, scriptMessages, reviseMessages, cleanScript, looksLikeScript, scriptRequest, outlineMessages, sceneMessages, parseOutline, parseShots, filmFiles, editOnlyFiles, planRequest, bestLocalWriter, localWriters } from './film-plan.mjs';
import { isEditOnly } from './edit-only.mjs';
import { staleWords, FIELD_WORDS } from './story-stale.mjs';
import { linesNeedVoices } from './voice-gate.mjs';
import { RAM_MIN_GB, memoryCheck } from './pc-check.mjs';
import { MAKERS } from './film-makers.mjs';
import { runNow } from './run-status.mjs';
import { plainError } from './plain-error.mjs';
import { SLOW_CHOICES, slowBlock, slowOf } from './slow-motion.mjs';
import { NarratorPick } from './VoicePick.jsx';
import { narratorFor } from './voice-fit.mjs';
import PreflightBanner from './PreflightBanner.jsx';

const withProjectToolsCss = (loader) => () => Promise.all([import('./project-tools.css'), loader()]).then(([, m]) => m);
const AnimaticPlayerModal = lazy(withProjectToolsCss(() => import('./AnimaticPlayerModal.jsx')));
const AuditPreviewView = lazy(() => import('./AuditPreviewModal.jsx').then((m) => ({ default: m.AuditPreviewView })));
const ContinuityMatrixPanel = lazy(withProjectToolsCss(() => import('./ContinuityMatrixPanel.jsx')));
const StoryToolsPanel = lazy(withProjectToolsCss(() => import('./StoryToolsPanel.jsx')));
const VideoBreakdownModal = lazy(withProjectToolsCss(() => import('./VideoBreakdownModal.jsx')));
const LocationAnglesEditor = lazy(() => import('./LocationAnglesEditor.jsx'));

const KEY = 'flows-film-folder';
const STAGE = { story: 'Story only', still: 'Still ready', video: 'Clip made', done: 'In the edit' };
const STEP = { image: 'Image', voice: 'Voice picked', clip: 'Clip', talk: 'Talking shot', approved: 'Approved' };
const FILTERS = [['all', 'All'], ['still', 'Needs a picture'], ['clip', 'Needs a clip'], ['talk', 'Talking'], ['redo', 'Redo'], ['notes', 'My notes']];
const MARKS = ['OK', 'REDO', 'TODO', 'CUT']; // CUT: taken out of the story, kept on the board, never made (16 Nov 2026)
const remembered = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
const clean = (e) => plainError(e.message || e);
const colorOf = (name) => `hsl(${[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 55% 45%)`;

/** Storyboard and Progress pages of the Movie section. Both read the same film folder; marks, notes and picks are saved to flows-board.json there. */
// Runs take hours and go on while someone looks at another tab, which closes this page. Their state lives out here, so
// coming back shows the run and its Stop button, and nobody can start a second one on top of it (found 5 Nov 2026).
const runStates = filmSession.values;
const runListeners = filmSession.listeners;
const pauseWaiters = new Set(); // the overnight run waits on these while it is paused
/** A thin bar for how far something being made has got (0–100). */
function RunBar({ value = 0, label }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return <span className="run-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v}><span style={{ width: `${v}%` }} /></span>;
}

// Studio asks before closing while a run is going: closing stops it. The main side is told what is running, in words.
let toldBusy = '';
function tellBusy() {
  const shots = Object.values(runStates.get('shots') || {});
  const writing = [...runStates].some(([k,v]) => v && (/^story:.*:busy$/.test(k) || /^new-film:.*:status$/.test(k)));
  const text = writing ? 'Writing your film' : runStates.get('nightRunning') ? `Making it overnight: ${runStates.get('film') || 'running'}` : runStates.get('film') || runStates.get('pictures') || (shots.length ? `Making ${shots.length === 1 ? 'a shot' : `${shots.length} shots`}: ${shots[0]}` : '');
  if (text === toldBusy) return;
  toldBusy = text;
  window.desktop?.filmBusy?.(text);
}

function useRunState(key, first) {
  const [, redraw] = useState(0);
  useEffect(() => { const listen = () => redraw((n) => n + 1); runListeners.add(listen); return () => { runListeners.delete(listen); }; }, []);
  filmSession.init(key, first);
  const set = useCallback((next) => { filmSession.set(key, next); tellBusy(); }, [key]);
  set.preset = useCallback((next) => filmSession.preset(key, next), [key]);
  return [runStates.get(key), set];
}

// With followProject, Films shows only the open project's film (linkedProject), never the last film from before:
// no film yet means the Start a new film page. Making or opening a film tells the project (onFilmChange).
export default function FilmBoard({ desktop, visible = true, pendingAgentCommandsRef = null, view, onGo, onOpen3D, onBoardChange, storyboardReturn, linkedProject = '', followProject = false, projectFolder = '', onFilmChange }) {
  const openEditorFor = useRef(''); // #243: a just-made edit-only film, to open in the Editor once it has loaded
  const [folder, setFolderState] = useState(() => followProject ? linkedProject : linkedProject || remembered());
  useEffect(() => { if (followProject || linkedProject) setFolderState(linkedProject); }, [linkedProject, followProject]);
  const setFolder = (next) => { setFolderState(next); if (followProject) onFilmChange?.(next); };
  const hadFolderRef = useRef(Boolean(folder));
  useEffect(() => {
    if (folder) {
      hadFolderRef.current = true;
      return;
    }
    if (hadFolderRef.current) {
      hadFolderRef.current = false;
      desktop?.filmBoardClear?.();
    }
  }, [folder, desktop]); // Music and pictures must not keep using the film before
  const [board, setBoard] = useState(null);
  const filmStyle = board ? styleImageOf({ look: board.look }, board.root) : ''; // sent with every picture made for the film (#104)
  const filmStyleLine = filmStyle ? lookLine({ look: board.look }) : ''; // the look in words, sent with the style picture
  useEffect(() => { onBoardChange?.(board); }, [board, onBoardChange]);
  const loadingRequest = useRef(0);
  const [loadingFilm, setLoadingFilm] = useState(!!folder);
  const [notes, setNotes] = useState({ shots: {}, scenes: {} });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [person, setPerson] = useState('');
  const [panelsOpen, setPanelsOpen] = useState(() => { try { return !!localStorage.getItem('flows-board-panels'); } catch { return false; } }); // Make and finish panels, closed by default so the scenes come first
  const [dropScene, setDropScene] = useState('');
  const [sceneDrop, setSceneDrop] = useState(null);
  const [open, setOpen] = useState(null);
  const [showAnimatic, setShowAnimatic] = useState(false);
  const [loadedFolder, setLoadedFolder] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [auditResult, setAuditResult] = useState(null);
  const [auditOpts, setAuditOpts] = useState({});
  const auditReqRef = useRef(0);
  const auditAutoRanFolderRef = useRef('');
  const [pendingAuditJump, setPendingAuditJump] = useState(null);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [continuitySheets, setContinuitySheets] = useState(null);
  const [openingScene, setOpeningScene] = useState('');
  const [boardLayout, setBoardLayout] = useState(() => { try { return localStorage.getItem('flows-board-layout') === 'grid' ? 'grid' : 'strip'; } catch { return 'strip'; } });
  const [boardDensity, setBoardDensity] = useState(() => { try { const v = localStorage.getItem('flows-board-density'); return ['sm', 'md', 'lg'].includes(v) ? v : 'md'; } catch { return 'md'; } });
  const pickBoardLayout = (next) => { setBoardLayout(next); try { localStorage.setItem('flows-board-layout', next); } catch { /* fine */ } };
  const pickBoardDensity = (next) => { setBoardDensity(next); try { localStorage.setItem('flows-board-density', next); } catch { /* fine */ } };
  useEffect(() => {
    if (view !== 'continuity' || !board?.root || !desktop?.wave4ContinuityCheck) return undefined;
    let live = true;
    desktop.wave4ContinuityCheck().then((res) => {
      if (live && Array.isArray(res?.scannedSheets)) setContinuitySheets(res.scannedSheets);
    }).catch(() => {});
    return () => { live = false; };
  }, [view, board?.root, board?.cast?.length, desktop]);
  const handledReturn = useRef(null);
  useEffect(() => {
    // Sound's "Go to Storyboard" returns with no film ({}), so there may be no board yet.
    if (!storyboardReturn || !board || handledReturn.current === storyboardReturn || view !== 'board' || board.root !== storyboardReturn.root) return;
    const scene = board.scenes.find(item => item.studioId === storyboardReturn.sceneId || item.scene === storyboardReturn.sceneKey);
    if (!scene) return;
    const frame = requestAnimationFrame(() => {
      handledReturn.current = storyboardReturn;
      document.getElementById('scene-' + scene.scene)?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [storyboardReturn, view, board]);
  const openSceneInStudio = async (scene) => {
    setOpeningScene(scene.scene);
    setError('');
    try {
      const result = await desktop.filmStudioOpen(board.root, { sceneId: scene.studioId, sceneKey: scene.scene });
      setBoard(current => current?.root === result.link.root ? {
        ...current, studioId: result.link.filmId,
        scenes: current.scenes.map(item => item.scene === scene.scene ? { ...item, studioId: result.link.sceneId } : item),
      } : current);
      onOpen3D(result);
    } catch (error) { setError(clean(error)); }
    finally { setOpeningScene(''); }
  };

  const [tab, setTab] = useState('shots');
  const [sceneDetails, setSceneDetails] = useState(null);
  const [addingScene, setAddingScene] = useState(false);
  const [shotDraft, setShotDraft] = useState(null);
  const [characterDraft, setCharacterDraft] = useState(null);
  const [locationDraft, setLocationDraft] = useState(null);
  const [sceneDraft, setSceneDraft] = useState({ id: '', title: '', action: '' });
  const [editingDescription, setEditingDescription] = useState(false);
  const [filmName, setFilmName] = useState('');
  const [objectsText, setObjectsText] = useState('');
  const [description, setDescription] = useState('');
  const timer = useRef(null);
  const pendingNotes = useRef(null); // notes waiting for their save (#132)
  const detailSaves = useRef(Promise.resolve());
  const folderRef = useRef('');
  const [picturesStatus, setPicturesStatus] = useRunState('pictures', '');
  const [picturesHidden, setPicturesHidden] = useState({});
  const [picturesLive, setPicturesLive] = useRunState('picturesLive', null); // { making: 'cast:key' or 'place:name', percent, overall } while a picture is made
  const [shotRuns, setShotRuns] = useRunState('shots', {}); // shot id -> what it's doing now, while it's waiting or being made
  const [shotPercent, setShotPercent] = useRunState('shotPercent', {}); // shot id -> percent of the frame or video being made now
  const [stills, setStills] = useRunState('stills', []); // #258: what the stills folder put on cards (or could not), newest last
  useEffect(() => desktop?.onFilmScene?.((u) => {
    if (u.still) setStills((now) => [...(now || []).filter((n) => n.id !== u.still.id), u.still].slice(-5));
    if (u.shot) setShotRuns((now) => (now[u.shot] ? { ...now, [u.shot]: u.text } : now));
    if (u.shot && typeof u.percent === 'number') setShotPercent((now) => ({ ...now, [u.shot]: u.percent }));
    if (u.shot && u.done) setShotPercent((now) => { if (!Object.hasOwn(now, u.shot)) return now; const { [u.shot]: _done, ...rest } = now; return rest; });
    if (u.pictures) { setPicturesStatus(u.done ? '' : u.text); if (u.done) setPicturesLive(null); else if (u.making) setPicturesLive({ making: u.making, percent: u.percent || 0, overall: u.overall || 0 }); }
    // An agent's change (set_made_with) is an undo step too, so the Undo button follows it.
    if (u.refresh) { load(folderRef.current); Promise.resolve(desktop?.filmBoardUndoState?.()).then((s) => s && setUndoState(s)).catch(() => {}); }
  }), [desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const reload = () => {
      if (folderRef.current) load(folderRef.current);
      Promise.resolve(desktop?.filmBoardUndoState?.()).then((s) => s && setUndoState(s)).catch(() => {});
    };
    window.addEventListener('flows-workspace-restored', reload);
    window.addEventListener('flows-workspace-relinked', reload);
    return () => {
      window.removeEventListener('flows-workspace-restored', reload);
      window.removeEventListener('flows-workspace-relinked', reload);
    };
  }, [desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  // A run that ends while this page is closed still gets its message shown, and each step refreshes what's on screen.
  const [runError, setRunError] = useRunState('error', '');
  useEffect(() => { if (runError) { setError(runError); setRunError(''); } }, [runError, setRunError]);
  // A job made on fal with the person's own key doesn't need ComfyUI, so it isn't started or waited for (a PC without a
  // strong graphics card may not have it at all).
  const onFal = (kind) => /^fal-/.test(board?.makers?.[kind] || '');
  const needsComfy = (phase) => ((phase === 'shot' || phase === 'videos') ? !onFal('video') : (phase === 'pictures' || !['voice', 'talk', 'check'].includes(phase)) ? !onFal('image') : true);
  const makePictures = async (only) => {
    setError(''); setPicturesStatus('Getting ready…');
    try {
      const issue = !needsComfy('pictures') ? '' : await ensureComfy(desktop, [{ data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } }], { onWait: (text) => setPicturesStatus(text) });
      if (issue) throw new Error(issue);
      await desktop.filmPicturesRun(only);
    } catch (e) { setRunError(clean(e)); noteFailed('pictures', clean(e)); } finally { setPicturesStatus(''); setPicturesLive(null); load(folderRef.current); }
  };
  const framesIn = (s) => [s.start, ...(s.between || []), s.end].filter(Boolean).length;
  const isTextShot = (s) => isEditOnly(s);
  // #187: a shot MiniMax H3 makes from the sheets never lacks frames.
  const lacksFrames = (s) => !isTextShot(s) && !s.picked && !fromSheets(s, board) && framesIn(s) < (needsVoice(s) ? 1 : framesNeeded(s, board)); // #257
  const makeShot = async (shot, phase = 'shot') => {
    setError(''); setShotRuns((now) => ({ ...now, [shot.id]: 'Waiting its turn…' })); setShotPercent((now) => { const { [shot.id]: _old, ...rest } = now; return rest; });
    try {
      const issue = !needsComfy(phase) ? '' : await ensureComfy(desktop, [{ data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } }], { onWait: (text) => setShotRuns((now) => ({ ...now, [shot.id]: text })) });
      if (issue) throw new Error(issue);
      await desktop.filmSceneRun(shot.scene, phase, shot.id);
    } catch (e) { setError(clean(e)); } finally {
      setShotRuns((now) => { const { [shot.id]: _done, ...rest } = now; return rest; });
      setShotPercent((now) => { const { [shot.id]: _done, ...rest } = now; return rest; });
    }
  };
  const [jobs, setJobs] = useState(null); const [pcInfo, setPcInfo] = useState(''); // #50: the graphics card and RAM line
  const [accountOpen, setAccountOpen] = useState(false);
  useEffect(() => { desktop?.flowsAccountStatus?.().then((s) => setAccountOpen(!!s?.open && !!s?.jobs)).catch(() => {}); }, [desktop]);
  const [jobsBusy, setJobsBusy] = useState('');
  useEffect(() => { desktop?.filmJobsCheck?.().then(setJobs).catch(() => {}); }, [desktop]);
  // #187: with MiniMax H3 switched on, say when its model sits on a USB drive (it can hang at the first step there).
  const [h3Drive, setH3Drive] = useState('');
  const h3Switched = h3On(board);
  const [h3Ask, setH3Ask] = useState(false); // #278: the licence is read before H3 is switched on
  // Build order item 4: the licence is agreed once on this computer, then H3 switches on in any film with no ask.
  const [h3Agreed, setH3Agreed] = useState(false);
  useEffect(() => { let live = true; desktop.h3Licence?.().then((r) => { if (live) setH3Agreed(!!r?.agreed); }).catch(() => {}); return () => { live = false; }; }, [desktop]);
  const h3TurnOn = (agreedNow = false) => {
    if (agreedNow) { setH3Agreed(true); desktop.h3LicenceAgree?.().catch(() => {}); }
    setH3Ask(false);
    saveDetails({ makers: { h3: 'on', h3Licence: `agreed ${new Date().toISOString().slice(0, 10)}` } }, true);
  };
  // Voices that fit the story: the person's narrators, for the film's narrator and each scene's.
  const [narrators, setNarrators] = useState([]);
  useEffect(() => {
    let live = true;
    const read = () => desktop.narrators?.().then((list) => { if (live) setNarrators(list?.narrators || []); }).catch(() => {});
    read();
    // A narrator added or tagged on the Sound page (or by an agent) shows here at once.
    const off = desktop.onSoundMake?.((update) => { if (update?.refresh) read(); });
    return () => { live = false; off?.(); };
  }, [desktop]);
  useEffect(() => { let live = true; setH3Drive(''); if (h3Switched) desktop?.filmH3Drive?.().then((w) => { if (live) setH3Drive(w || ''); }).catch(() => {}); return () => { live = false; }; }, [desktop, h3Switched]);
  const checkJobs = async () => {
    setJobsBusy('Checking…');
    try {
      await ensureComfy(desktop, [{ data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } }], { onWait: setJobsBusy });
      setJobs(await desktop.filmJobsCheck());
    } catch (e) { setError(clean(e)); } finally { setJobsBusy(''); }
  };
  const [exportMusic, setExportMusic] = useState('');
  useEffect(() => { if (view === 'progress' && board?.root) desktop.filmMusicPlan?.().then((m) => setExportMusic(m?.chosen || '')).catch(() => {}); }, [view, board?.root, desktop]); // the Music tab's chosen piece
  const [exportSubtitles, setExportSubtitles] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const runTimeline = async () => { setError(''); try { setTimeline(await desktop.filmTimelineExport()); } catch (e) { setError(clean(e)); } };
  const runExport = async (vertical = false) => {
    setError(''); setExporting(true); setExported(null);
    try { setExported(await desktop.filmExport({ music: exportMusic, subtitles: vertical ? false : exportSubtitles, vertical })); }
    catch (e) { setError(clean(e)); } finally { setExporting(false); }
  };
  const [filmRun, setFilmRun] = useRunState('film', '');
  const [filmStoppedNow, setFilmStopped] = useRunState('filmStopped', false);
  const filmStopped = { get current() { return runStates.get('filmStopped'); }, set current(value) { setFilmStopped(value); } };
  // Make the film (or one scene): the stage that's next, in phases, one kind of job at a time. Frames are checked by the
  // vision model when there is one; a bad frame is made again, up to 2 times, then the shot goes on the re-make list.
  const lastFailed = useRef([]); // the latest failed steps with their reasons, for studio_status
  // #256: a run that stops before any shot (ComfyUI didn't start) is in last_failed too, so an agent learns why.
  const noteFailed = (step, why, shot = '') => { lastFailed.current = [...lastFailed.current.filter((f) => f.shot !== shot || f.step !== step), { shot, step, why, at: new Date().toISOString() }].slice(-30); };
  const [videoMemory, setVideoMemory] = useState(false); const [videoLow, setVideoLow] = useState(false); const [memoryOk, setMemoryOk] = useState(''); // #170: the memory check shown on Make all the videos
  const runFilm = async (only, fresh, { ids, allStages = false } = {}) => {
    const scoped = (b) => (only ? { ...b, shots: b.shots.filter((s) => String(s.scene) === String(only)) } : b);
    filmStopped.current = false; setError(''); setSaved(''); setFilmRun('Getting ready…'); setVideoMemory(false);
    const failed = [];
    const skip = new Set();
    // The run log records every step, so a plain scene run has honest numbers too.
    const record = { startedAt: new Date().toISOString(), steps: [], failed: [], remade: [], gaps: [], notes: [] };
    const label = { frames: 'frames', first: 'first frame', later: 'later frames', check: 'picture check', voice: 'voice', talk: 'talking video', shot: 'video' };
    const say = { frames: 'making frames', first: 'making the first frame', later: 'making the later frames', check: 'checking the pictures', voice: 'making the voice', talk: 'making the talking video', shot: 'making the video' };
    try {
      const issue = onFal('image') && onFal('video') ? '' : await ensureComfy(desktop, [{ data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } }], { onWait: setFilmRun });
      if (issue) throw new Error(issue);
      let checks = !!(await desktop.filmVisionModel?.().catch(() => ''));
      const planNow = async () => filmPlan(scoped(await desktop.filmBoardRead(folderRef.current)), { phased: true, checks, skip, only: ids });
      let plan = fresh ? filmPlan(scoped(fresh), { phased: true, checks, only: ids }) : await planNow();
      const stage = plan.stage;
      while ((allStages || plan.stage === stage) && plan.steps.length && !filmStopped.current) {
        for (const [i, step] of plan.steps.entries()) {
          if (filmStopped.current) break;
          setFilmRun(`Shot ${step.shot.number}: ${say[step.phase]} (${i + 1} of ${plan.steps.length})`);
          const began = Date.now();
          let ok = true;
          let why = '';
          try {
            const result = await desktop.filmSceneRun(step.shot.scene, step.phase, step.shot.id, step.phase === 'check' ? { remake: true } : undefined);
            if (result?.stopped) break;
            if (result?.skipped) checks = false;
            if (result?.failed) { failed.push(step.shot.number); ok = false; why = String(result.why || result.error || ''); }
            for (const note of result?.notes || []) record.notes.push(note); // #255: a shot made with another model than it asked for
          } catch (e) { if (step.phase === 'check') checks = false; else if (!filmStopped.current) { failed.push(step.shot.number); ok = false; why = clean(e); } }
          if (!ok) skip.add(step.shot.id);
          record.steps.push({ shot: step.shot.number, step: label[step.phase] || step.phase, try: 1, seconds: Math.round((Date.now() - began) / 1000), ok });
          // 17 Nov 2026: the reason was thrown away, so a talking shot that failed ("its lines run for 8 seconds") looked
          // like it never started. Now the run log, the error line and studio_status (last_failed) all say why.
          if (!ok) { record.failed.push({ shot: step.shot.number, step: label[step.phase] || step.phase, why }); lastFailed.current = [...lastFailed.current.filter((f) => f.shot !== step.shot.number), { shot: step.shot.number, step: label[step.phase] || step.phase, why, at: new Date().toISOString() }].slice(-30); }
          await load(folderRef.current);
        }
        plan = await planNow();
      }
      if (failed.length) setRunError(`These shots failed: ${record.failed.map((f) => (f.why ? `${f.shot} (${f.why.replace(/\.$/, '')})` : f.shot)).filter((v, i, all) => all.indexOf(v) === i).join('; ')}. Fix what it says, or press the button again to retry them.`);
      else if (filmStopped.current) setSaved('Stopped. Press the button again to carry on from here.');
    } catch (e) { setRunError(clean(e)); noteFailed(only ? `scene ${only}` : 'film run', clean(e)); } finally {
      if (record.steps.length) desktop.filmRunLogSave?.({ ...record, stopped: filmStopped.current, finishedAt: new Date().toISOString() }, { kind: only ? `scene ${only}` : 'film' }).catch(() => {});
      setFilmRun(''); setMemoryOk(''); setShotPercent({}); setPicturesLive(null); load(folderRef.current);
    }
  };
  // The re-make list's one button: every shot on it is set up again, then made, frames first and videos after.
  const remakeAll = async (picked) => {
    if (studioBusy({ film: runStates.get('film'), nightRunning: runStates.get('nightRunning') })) return { started: false, note: 'Studio is already making something.' };
    const fresh = await desktop.filmBoardRead(folderRef.current);
    const items = remakeItems(fresh).filter((item) => !picked || picked.includes(item.id) || picked.includes(item.number));
    if (!items.length) return { started: false, note: 'The re-make list is empty.' };
    setSaved('Setting up the re-makes…');
    for (const item of items) {
      const shot = fresh.shots.find((s) => s.id === item.id);
      for (const change of remakeChanges(item, shot)) await desktop.filmBoardUpdateDetails(change);
    }
    const ids = new Set(items.map((item) => item.id));
    runFilm(undefined, undefined, { ids, allStages: true });
    return { started: true, shots: items.map((item) => ({ shot: item.number, what: item.what, why: item.why })) };
  };
  // The person's own Claude Code or Codex asks through here, so a run looks and stops like one started with the buttons.
  const agentCommand = useRef(null);
  const finishing = useRef('');
  const finishingAt = useRef(0);
  const agentStarting = useRef(false); // #256: an agent's job is checking ComfyUI before it starts
  const lastFinish = useRef(null);
  agentCommand.current = async ({ name, args }) => {
    if (name === 'status') { const run = runNow({ get: (key) => runStates.get(key), since: filmSession.since, finishing: finishing.current ? { text: finishing.current, at: finishingAt.current } : null }); return { films_tab: true, making: run?.doing || '', running: run, ...(lastFinish.current ? { last_finish: lastFinish.current } : {}), ...(lastFailed.current.length ? { last_failed: lastFailed.current } : {}) }; }
    // B17: stop also ends a night, even one left "active" by a closed or stuck Studio, so a new night can start.
    if (name === 'stop') {
      const action = stopAction({ nightRunning: !!runStates.get('nightRunning'), active: !!overnight?.active });
      filmStopped.current = true; letGo(); await desktop.filmSceneStop();
      if (action === 'end') await endStaleNight();
      return { stopped: true, ...(action === 'stop' ? { night: 'stopping' } : action === 'end' ? { night: 'ended' } : {}) };
    }
    if (name === 'open-film') { if (runStates.get('film')) return { opened: false, note: 'Studio is making something, so the film was saved but not opened.' }; const root = String(args.root); if (args.openEditor) openEditorFor.current = root; folderRef.current = root; setFolder(root); await load(root); return { opened: true }; } // B9: set the folder too, so a night run started next finds the film
    // B12: a night is busy only while it really runs here. One left "active" by a closed Studio is carried on instead.
    // #256: never "started" for nothing. ComfyUI is checked first: started when Studio can, refused with the reason when not.
    // While it checks, the job counts as busy, so a second ask (or a button) can't start another on top of it.
    const comfyFirst = async (...phases) => {
      if (!phases.some((phase) => needsComfy(phase))) return {};
      agentStarting.current = true;
      let gate;
      try { gate = await comfyGate(desktop); } finally { agentStarting.current = false; }
      if (!gate.ok) throw new Error(`Not started. ${gate.problem}`);
      return gate.comfyui === 'starting' ? { comfyui: 'Studio is starting ComfyUI. The work begins when it answers, usually within a minute or two. If it fails to start, studio_status says why under last_failed.' } : {};
    };
    const busyNow = () => agentStarting.current || studioBusy({ film: runStates.get('film'), pictures: runStates.get('pictures'), nightRunning: runStates.get('nightRunning'), shots: Object.keys(shotRuns).length });
    if (name === 'make-pictures') {
      if (busyNow()) throw new Error('Studio is already making something. One job at a time.');
      const fresh = await desktop.filmBoardRead(folderRef.current);
      const people = fresh.cast.filter((c) => !c.image).map((c) => c.name); const places = fresh.scenes.filter((s) => !s.pictures?.length).map((s) => s.scene);
      if (!people.length && !places.length) return { started: false, note: 'Every character and place already has its picture.' };
      const comfy = await comfyFirst('pictures');
      makePictures();
      return { started: true, ...comfy, characters: people, scenes_without_a_place_picture: places, next: 'When studio_status shows nothing being made, look at the pictures with list_shots or in Studio, then start_overnight or start_scene.' };
    }
    if (name === 'start-overnight') {
      if (busyNow()) throw new Error('Studio is already making something. One job at a time.');
      const fresh = await desktop.filmBoardRead(folderRef.current);
      const held = stopBefore(fresh, 'overnight');
      if (held) throw new Error(`Not started. ${held} The person does this in Studio.`);
      const plan = filmPlan(fresh);
      if (plan.stage === 'done') return { started: false, note: 'Every shot has its clip.' };
      const carried = carryOnFrom(overnight); // B12: a night stopped by a closed Studio carries on
      const comfy = await comfyFirst('pictures', 'frames', 'voice', 'videos');
      setResumeIn(0); setStoppedEarly(false);
      overnightRun(carried || {});
      return { started: true, ...comfy, ...(carried ? { carried_on: 'the night that stopped when Studio closed' } : {}), stage: plan.stage, next: 'It runs by itself: pictures, first frames, picture check, later frames, voices, videos. Read read_morning_report when it is done, and remake_list for what to make again.' };
    }
    if (name === 'remake') {
      if (busyNow()) throw new Error('Studio is already making something. One job at a time.');
      const comfy = await comfyFirst('frames', 'voice', 'talk', 'videos');
      const made = await remakeAll(Array.isArray(args.shots) && args.shots.length ? args.shots.map(String) : undefined);
      return made.started ? { ...made, ...comfy } : made;
    }
    // 17 Nov 2026: finishing takes minutes, but the plugin waits only seconds for an answer, so it said the film
    // failed while the export went on, and a second call made a second copy. Now it answers at once and runs on.
    if (name === 'finish') {
      if (busyNow() || finishing.current) throw new Error(finishing.current ? 'Studio is already finishing the film. studio_status shows when it is done.' : 'Studio is already making something. One job at a time.');
      // Said at once, not later in last_finish: before, a film with no clips answered started: true and then failed.
      const now = await desktop.filmBoardRead?.(folderRef.current).catch(() => null);
      if (now && !now.shots?.some((s) => s.picked)) throw new Error('This film has no finished clips yet. Make the videos first (start_scene), then finish the film.');
      const music = (await desktop.filmMusicPlan?.().catch(() => null))?.chosen || '';
      finishing.current = 'Finishing the film'; finishingAt.current = Date.now();
      desktop.filmExport({ music, subtitles: !args.vertical, vertical: !!args.vertical })
        .then((done) => { lastFinish.current = { done, at: new Date().toISOString() }; })
        .catch((e) => { lastFinish.current = { problem: clean(e), at: new Date().toISOString() }; })
        .finally(() => { finishing.current = ''; });
      return { started: true, note: "Finishing the film. The file goes in the film's 07-export folder. studio_status says 'Finishing the film' until it is done, then last_finish shows the file." };
    }
    if (name !== 'start-scene') throw new Error('Unknown request.');
    if (agentStarting.current || runStates.get('film') || Object.keys(shotRuns).length) throw new Error(`Studio is already making something: ${runStates.get('film') || 'a shot'}. One job at a time.`);
    const fresh = await desktop.filmBoardRead(folderRef.current);
    const shots = fresh.shots.filter((s) => String(s.scene) === String(args.scene));
    const activeShots = shots.filter((s) => !s.editOnly && s.mark !== 'CUT');
    const needsPictures = !startsGiven(fresh) && !(activeShots.length > 0 && activeShots.every((s) => Boolean(s.start)));
    if (needsPictures && (fresh.cast.some((c) => !c.image) || fresh.scenes.some((s) => String(s.scene) === String(args.scene) && !s.pictures?.length))) throw new Error('Not started. This film still needs its character and place pictures. Make them in Studio first.');
    const plan = filmPlan({ ...fresh, shots });
    const held = plan.steps.length ? stopBefore(fresh, plan.stage) : '';
    if (held) throw new Error(`Not started. ${held} The person does this in Studio.`);
    if (!plan.steps.length) return { started: false, stage: plan.stage, waiting: plan.waiting, note: plan.waiting.length ? 'These shots need the person first.' : 'Every shot in this scene has its clip.' };
    const comfy = await comfyFirst(...new Set(plan.steps.map((step) => step.phase)));
    runFilm(args.scene, fresh);
    return { started: true, ...comfy, stage: plan.stage, steps: plan.steps.length, pc_minutes: plan.minutes, ...(plan.stage === 'frames' ? { pc_minutes_note: FRAME_TIME_NOTE } : {}), next: plan.stage === 'frames' ? 'Frames and voices first. When the person has checked them, call start_scene again for the videos.' : 'Making the videos.' };
  };
  useEffect(() => {
    const dispatch = (command) => {
      if (command.name.startsWith('studio3d_')) return;
      Promise.resolve().then(() => agentCommand.current(command)).then((result) => desktop.agentReply(command.id, result)).catch((e) => desktop.agentReply(command.id, null, clean(e)));
    };
    if (pendingAgentCommandsRef?.current?.length) {
      const queued = pendingAgentCommandsRef.current.splice(0);
      for (const cmd of queued) dispatch(cmd);
    }
    return desktop?.onAgentCommand?.(dispatch);
  }, [desktop, pendingAgentCommandsRef]);
  // Make it overnight. The run lives outside this page, like the others, so tabs can change while it works.
  const [overnight, setOvernight] = useState(null);
  const [reopen, setReopen] = useState(true);
  const [askStop, setAskStop] = useState(false);
  const [stoppedEarly, setStoppedEarly] = useRunState('stoppedEarly', false);
  const [resumeIn, setResumeIn] = useRunState('resumeIn', 0);
  // Pause lets the step being made finish, then waits; Stop ends the night now. Both keep everything already made.
  const [nightRunning, setNightRunning] = useRunState('nightRunning', false);
  const [paused, setPaused] = useRunState('paused', false);
  const [pauseWaiting, setPauseWaiting] = useRunState('pauseWaiting', false);
  const letGo = () => { setPaused(false); setPauseWaiting(false); pauseWaiters.forEach((done) => done()); pauseWaiters.clear(); };
  const pauseNight = () => setPaused(true);
  const carryOn = () => { letGo(); setFilmRun('Carrying on…'); };
  // A night marked active that is not running here (Studio closed, or it got stuck): end it and keep its report.
  const endStaleNight = async () => { setResumeIn(0); setStoppedEarly(false); const report = overnight?.report || {}; await desktop.filmOvernightSet({ active: false, report }).catch(() => {}); setOvernight({ ...(overnight || {}), active: false, report }); };
  const stopNight = () => { filmStopped.current = true; letGo(); desktop.filmSceneStop(); setFilmRun('Stopping…'); };
  const overnightRun = async (earlier = {}) => {
    setVideoMemory(false); // #170: a memory box left open must not start the videos by itself after the night
    filmStopped.current = false; setError(''); setSaved(''); setResumeIn(0); setStoppedEarly(false); setFilmRun('Getting ready…'); setNightRunning(true); setPaused(false); setPauseWaiting(false);
    const startedAt = earlier.startedAt || new Date().toISOString();
    await desktop.filmOvernightSet({ active: true, report: { ...earlier, startedAt } }, { reopen });
    const root = folderRef.current;
    let last = null;
    try {
      // The Showcase recipe also finishes the film: music (ACE-Step on this PC, unless a piece is already chosen), the film
      // and a vertical cut for Shorts.
      const finishing = recipeOf((await desktop.filmBoardRead(root).catch(() => null))?.recipe)?.finish && desktop.filmExport ? {
        music: async () => {
          const plan = await desktop.filmMusicPlan?.();
          if (!plan) throw new Error('The Music tab is not available.');
          if (plan.chosen) return { file: plan.chosen };
          const issue = await ensureComfy(desktop, [{ data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } }], { onWait: setFilmRun });
          if (issue) throw new Error(issue);
          const made = await desktop.filmMusicMake({ target: 'film', seconds: Math.min(LONGEST, Math.max(SHORTEST, Math.round(plan.seconds || 60))), style: plan.style || DEFAULT_STYLE, bpm: 80, key: 'E minor' });
          if (made?.file && !(await desktop.filmMusicPlan())?.chosen) await desktop.filmMusicChoose(made.file);
          return made;
        },
        film: (music) => desktop.filmExport({ music, subtitles: true }),
        vertical: (music) => desktop.filmExport({ music, subtitles: false, vertical: true }),
      } : undefined;
      last = await runOvernight({
        read: () => desktop.filmBoardRead(root),
        ready: async () => { try { const jobs = await desktop.filmJobsCheck?.(); const missing = (jobs?.jobs || []).filter((j) => j.state === 'missing' && !/writ/i.test(`${j.key} ${j.job}`)); if (missing.length) return `Models are missing for: ${missing.map((j) => j.job || j.key).join(', ')}.`; const tooBig = wontFitBlock(await desktop.filmBoardRead(root), jobs, { account: accountOpen }); if (tooBig) return tooBig; } catch { /* the check itself failing shouldn't stop the night */ } return ensureComfy(desktop, [{ data: { execution: { url: 'http://127.0.0.1:8188/prompt' } } }], { onWait: setFilmRun }); },
        pictures: () => desktop.filmPicturesRun(),
        runStep: (scene, phase, id, options) => desktop.filmSceneRun(scene, phase, id, options),
        canCheck: async () => !!(await desktop.filmVisionModel?.().catch(() => '')),
        remake: (id, entry) => desktop.filmBoardUpdateDetails({ remake: { id, ...entry, from: 'overnight' } }),
        fix: (id, fix) => desktop.filmBoardUpdateDetails({ retryFix: { id, ...fix } }), // #200: what a clip re-make is told
        setLeft: (id, name) => desktop.filmBoardUpdateDetails({ shotDetails: { id, talkLeft: name } }),
        review: (file) => desktop.filmClipReview(file),
        say: (text) => { setFilmRun(text); load(folderRef.current); },
        stopped: () => filmStopped.current,
        save: (report) => { last = report; return desktop.filmOvernightSet({ active: !report.finishedAt, report }, { reopen }); },
        now: () => new Date().toISOString(),
        // A failed or stuck picture or video step: bring ComfyUI back before the next try.
        restartComfy: () => restartComfy(desktop, { onWait: setFilmRun, free: (tool) => desktop.executeHttp(crypto.randomUUID(), { method: 'POST', url: new URL('/free', tool.url || 'http://127.0.0.1:8188').href, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }), timeout: 30, token: '' }) }),
        cancel: () => desktop.filmSceneStop(),
        whilePaused: () => (runStates.get('paused') && !filmStopped.current ? new Promise((done) => { pauseWaiters.add(done); setPauseWaiting(true); setFilmRun('Paused. Nothing is being made now.'); }) : null),
        timer: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
        finish: finishing,
      }, { ...earlier, startedAt: earlier.madeAny ? startedAt : earlier.startedAt });
    } catch (e) { setRunError(clean(e)); } finally {
      // The run log: honest numbers for this night, saved in the film's run-logs folder.
      if (last?.finishedAt) { try { const saved = await desktop.filmRunLogSave?.(last, { kind: 'overnight' }); if (saved) last = { ...last, honest: saved.honest, logFile: saved.file }; } catch { /* The morning report still shows without the log. */ } }
      await desktop.filmOvernightSet({ active: false, report: last || earlier }).catch(() => {});
      setOvernight({ active: false, report: last || earlier }); setFilmRun(''); setNightRunning(false); setShotPercent({}); setPicturesLive(null); letGo(); load(folderRef.current);
    }
  };
  // Back after a shutdown: it carries on by itself after a short wait, unless someone says no.
  useEffect(() => {
    if (!desktop?.filmOvernightGet || !board?.root || runStates.get('film')) return;
    let live = true;
    desktop.filmOvernightGet(board.root).then(async (state) => {
      if (!live) return; setOvernight(state);
      if (!state?.active || runStates.get('film') || runStates.get('resumeIn') || runStates.get('nightRunning')) return;
      // Only when Windows opened Studio for the night does it carry on by itself; otherwise the person chooses.
      const auto = desktop.filmOvernightAuto ? await desktop.filmOvernightAuto().catch(() => false) : true;
      if (!live) return;
      if (auto && !runStates.get('nightAutoUsed')) { runStates.set('nightAutoUsed', true); setResumeIn(30); } else setStoppedEarly(true);
    }).catch(() => {});
    return () => { live = false; };
  }, [desktop, board?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!resumeIn || !overnight?.active) return undefined;
    const tick = setTimeout(() => { if (resumeIn === 1) { setResumeIn(0); overnightRun({ ...(overnight.report || {}), startedAt: overnight.report?.startedAt || new Date().toISOString() }); } else setResumeIn(resumeIn - 1); }, 1000);
    return () => clearTimeout(tick);
  }, [resumeIn, overnight]); // eslint-disable-line react-hooks/exhaustive-deps
  const combineScene = async (scene) => {
    setError(''); setSaved('Joining the clips…');
    try {
      const made = await desktop.filmSceneCombine(scene);
      setSaved(`Scene ${scene} joined from ${made.count} clips${made.missing.length ? `. Shots with no clip yet: ${made.missing.join(', ')}` : ''}.`);
      openFile(made.file);
    } catch (e) { setSaved(''); setError(clean(e)); }
  };
  const [providers, setProviders] = useState([]); // from the Models section, where keys are entered
  useEffect(() => { desktop?.pluginStatus?.().then((s) => setProviders(s?.providers || [])).catch(() => {}); }, [desktop, view]);
  const load = useCallback(async (target) => {
    if (!desktop?.filmBoardRead || !target) return;
    const request = ++loadingRequest.current;
    setLoadingFilm(true); setBusy(true); setError('');
    try {
      const next = await desktop.filmBoardRead(target);
      if (request !== loadingRequest.current) return;
      setBoard(next);
      setLoadedFolder(target);
      setNotes({ shots: Object.fromEntries(next.shots.filter((s) => s.mark || s.note || s.picked).map((s) => [s.id, { mark: s.mark, note: s.note, pick: s.picked }])),
        scenes: Object.fromEntries(next.scenes.filter((s) => s.note || s.sceneLook).map((s) => [s.scene, { note: s.note, look: s.sceneLook }])) });
      try { localStorage.setItem(KEY, target); } catch { /* Remembering is a convenience. */ }
    } catch (e) { if (request === loadingRequest.current) { setBoard(null); setLoadedFolder(''); setError(clean(e)); } } finally { if (request === loadingRequest.current) { setBusy(false); setLoadingFilm(false); } }
  }, [desktop]);
  useEffect(() => {
    auditReqRef.current += 1;
    auditAutoRanFolderRef.current = '';
    setAuditResult(null);
    setAuditError('');
    setAuditLoading(false);
    setAuditOpts({});
    setPendingAuditJump(null);
    if (folder) load(folder);
    else { loadingRequest.current += 1; setBoard(null); setLoadedFolder(''); setLoadingFilm(false); }
    // A note still waiting to save goes to the film it was typed in, before another film (another project) is read and
    // becomes the open one; saved later, it landed in that other film's notes (25 Nov 2026).
    return () => { loadingRequest.current += 1; flushNotes(); };
  }, [folder, load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (folderRef.current) load(folderRef.current); }, [filmRun]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only the fields changed here are sent and merged into the file on disk, so a note the plugin (or a person) wrote
  // there while this page was open is never overwritten by this page's older copy (16 Nov 2026).
  const editShot = (id, patch) => {
    setNotes((n) => ({ ...n, shots: { ...n.shots, [id]: { ...n.shots[id], ...patch } } }));
    queueSave('shots', id, patch);
  };
  const editScene = (scene, note) => { setNotes((n) => ({ ...n, scenes: { ...n.scenes, [scene]: { ...n.scenes[scene], note } } })); queueSave('scenes', scene, { note }); };
  function queueSave(group, id, change) {
    setSaved('Saving…'); clearTimeout(timer.current);
    const next = pendingNotes.current || { shots: {}, scenes: {} };
    next[group][id] = { ...next[group][id], ...Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v ?? ''])) };
    pendingNotes.current = next;
    timer.current = setTimeout(() => { flushNotes(); }, 600);
  }
  // Writes waiting notes now (Undo must not drop a note typed a moment before, #132).
  async function flushNotes() {
    clearTimeout(timer.current);
    const next = pendingNotes.current; pendingNotes.current = null;
    if (!next) return;
    try { await desktop.filmBoardSave({ patch: next }); setSaved(`Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`); } catch (e) { setSaved(`Not saved: ${clean(e)}`); }
  }
  folderRef.current = folder;
  useEffect(() => {
    const chosen = () => load(folderRef.current);
    window.addEventListener('flows-frame-chosen', chosen);
    return () => window.removeEventListener('flows-frame-chosen', chosen);
  }, [load]);
  const choose = async () => { const next = await desktop.filmBoardChoose(); if (next) { setFolder(next); if (next === folder) load(next); } };
  const saveDetails = (change, keepOpen = false) => {
    const performSave = async () => {
    setBusy(true); setError('');
    try { const next = await desktop.filmBoardUpdateDetails(change, { undoable: true }); setBoard(next); refreshUndo(); if (change.sceneDetails) setNotes(n => ({ ...n, scenes: { ...n.scenes, [change.sceneDetails.scene]: { note: change.sceneDetails.note, look: change.sceneDetails.look } } })); if (!keepOpen) { setSceneDetails(null); setAddingScene(false); setShotDraft(null); setCharacterDraft(null); setLocationDraft(null); setEditingDescription(false); setSceneDraft({ id: '', title: '', action: '' }); } setSaved(change.moveScene ? 'Scene order saved' : change.scene ? 'Scene added' : change.shot ? 'Shot added' : change.character ? 'Character saved' : change.location ? 'Location saved' : change.removeLocation ? 'Location removed' : change.locationImage ? 'Location picture saved' : change.locationAngle ? 'Location angle saved' : change.shotTitle ? 'Title saved' : change.sceneDetails ? 'Scene saved' : change.sceneNarrator ? 'Narrator saved' : change.makers?.narrator !== undefined ? 'Narrator saved' : change.storyKeep ? 'Kept as it is' : change.remake ? 'On the re-make list' : Object.hasOwn(change, 'voiceGate') ? (change.voiceGate ? 'Talking shots wait for picked voices' : 'Voice gate off') : 'Description saved'); }
    catch (e) { setError(clean(e)); } finally { setBusy(false); }
    };
    detailSaves.current = detailSaves.current.then(performSave, performSave);
    return detailSaves.current;
  };
  const updateLocationAngle = (locationAngle) => {
    const run = async () => {
      setBusy(true);
      setError('');
      try {
        const next = await desktop.filmBoardUpdateDetails({ locationAngle }, { undoable: true });
        if (next) setBoard(next);
        refreshUndo();
        setSaved(
          locationAngle.action === 'add' ? 'Location angle added'
            : locationAngle.action === 'remove' ? 'Location angle removed'
              : locationAngle.action === 'rename' ? 'Location angle renamed'
                : 'Location angle updated',
        );
      } catch (e) {
        setError(clean(e));
        throw e;
      } finally {
        setBusy(false);
      }
    };
    const pending = detailSaves.current.then(run, run);
    detailSaves.current = pending.catch(() => {});
    return pending;
  };
  const insertStoryBrief = (briefText) => {
    const text = String(briefText || '').trim();
    if (!text) return Promise.resolve();
    const run = async () => {
      setBusy(true);
      setError('');
      try {
        const currentDesc = String(board?.description || '').trim();
        const nextDesc = currentDesc ? `${currentDesc}\n\n${text}` : text;
        if (desktop?.filmBoardUpdateDetails) {
          const next = await desktop.filmBoardUpdateDetails({ description: nextDesc }, { undoable: true });
          if (next) setBoard(next);
          refreshUndo();
        } else {
          setBoard((b) => (b ? { ...b, description: nextDesc } : b));
        }
        setSaved('Inserted into Story');
      } catch (e) {
        setError(clean(e));
        throw e;
      } finally {
        setBusy(false);
      }
    };
    const pending = detailSaves.current.then(run, run);
    detailSaves.current = pending.catch(() => {});
    return pending;
  };
  // #212: the choices on a job that won't fit this computer (src/model-profiles.mjs `fitChoices`). One click, one undo step.
  const falKey = providers.some((x) => x.id === 'fal' && x.hasKey && x.installed !== false && x.enabled !== false);
  const fitButtons = (choices) => (choices.length ? <span className="job-choices">{choices.map((c) => (c.id === 'done' ? <small key={c.id}>{c.label}</small> : <button key={c.id} disabled={busy || !!filmRun || !!overnight?.active} title={filmRun || overnight?.active ? 'Wait for the run to finish, or stop it first' : undefined} onClick={() => (c.change ? saveDetails(c.change, true) : window.dispatchEvent(new Event('flows-open-plugins')))}>{c.label}</button>))}</span> : null);
  // #132: undo and redo of card edits (text, move, add, remove) and board settings. The history is kept by the main
  // side per film and is emptied when another film opens. Ctrl+Z / Ctrl+Y in a text field stay that field's own undo.
  const [undoState, setUndoState] = useState({ undo: 0, redo: 0, undoLabel: '', redoLabel: '' });
  const barRef = useRef(null);
  const refreshUndo = useCallback(() => { Promise.resolve(desktop?.filmBoardUndoState?.()).then((s) => s && setUndoState(s)).catch(() => {}); }, [desktop]);
  useEffect(() => { refreshUndo(); }, [board?.root, refreshUndo]);
  const busyRef = useRef(false); busyRef.current = busy;
  const undoBoard = useCallback((which) => {
    if (!desktop?.filmBoardUndo || busyRef.current) return;
    // In line after any edit still being saved, so Undo takes back that edit and not the one before it.
    const run = async () => {
      await flushNotes(); // a note typed a moment ago is saved first, never dropped
      try {
        const r = await desktop.filmBoardUndo(which);
        if (r?.state) setUndoState(r.state);
        if (r?.board) { setBoard(r.board); setSaved(r.did); }
      } catch (e) { setError(clean(e)); }
    };
    detailSaves.current = detailSaves.current.then(run, run);
    return detailSaves.current;
  }, [desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || typingIn(e.target)) return;
      if (!barRef.current || barRef.current.offsetParent === null) return; // the storyboard isn't on screen
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoBoard('undo'); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); undoBoard('redo'); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [undoBoard]);
  // #258: one picture from the stills folder taken off its card again, and the folder itself.
  const undoStill = (id) => {
    const run = async () => {
      try {
        const r = await desktop.filmStillUndo(id);
        if (r?.state) setUndoState(r.state);
        if (r?.board) setBoard(r.board);
        setStills((now) => (now || []).map((n) => (n.id === id ? { ...n, undone: r?.did || 'Undone.' } : n)));
      } catch (e) { setStills((now) => (now || []).map((n) => (n.id === id ? { ...n, undoProblem: clean(e) } : n))); }
    };
    detailSaves.current = detailSaves.current.then(run, run);
  };
  const openStills = async () => {
    try { const r = await desktop.filmStillsOpen(); if (r?.problem) setError(`The stills folder is ${r.folder}, but it could not be opened: ${r.problem}`); else setSaved(`Stills folder: ${r.folder}. Save a picture as the shot number (1.2.png) and it goes onto that card.`); }
    catch (e) { setError(clean(e)); }
  };
  // Arrow keys on a scene's handle move it one place (the drag handle had no keyboard way before).
  const sceneKeyMove = (scenes, index, step) => {
    const to = index + step;
    if (to < 0 || to >= scenes.length) return undefined;
    return step < 0 ? scenes[to].scene : scenes[to + 1]?.scene ?? null;
  };
  const moveScene = (scene, beforeScene) => {
    if (busy || scene === beforeScene) return;
    return saveDetails({ moveScene: { scene, beforeScene } }, true);
  };
  const openFile = async (file) => {
    try {
      const openTarget = desktop?.filmBoardOpen || desktop?.openFile;
      if (!openTarget) return;
      const problem = await openTarget(file);
      if (problem) setError(problem);
    } catch (e) { setError(clean(e)); }
  };

  // Notes are applied on top of what the folder holds, so marks change the Approved step at once.
  const shots = useMemo(() => (board?.shots || []).map((s) => {
    const n = notes.shots[s.id] || {};
    return { ...s, mark: n.mark || '', note: n.note || '', picked: n.pick || s.picked, steps: { ...s.steps, approved: n.mark === 'OK' } };
  }), [board, notes]);
  const preflightBoard = useMemo(() => (board ? { ...board, shots } : null), [board, shots]);
  const matches = (s) => {
    const q = query.trim().toLowerCase();
    if (q && !`${s.scene} ${board.scenes.find(sc => sc.scene === s.scene)?.title || ""} ${s.number} ${s.title} ${s.action} ${s.characters} ${s.lines.map((l) => `${l.speaker} ${l.line}`).join(' ')}`.toLowerCase().includes(q)) return false;
    if (person && !new RegExp(`(^|[^a-z0-9])${person.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`, 'i').test(`${s.characters} ${s.speakers.join(' ')}`)) return false;
    return { all: true, talk: s.lines.length > 0, video: s.takes.length > 0, still: !s.start, clip: !s.takes.length, missing: !s.start && !s.takes.length, redo: s.mark === 'REDO', todo: s.mark === 'TODO', notes: !!s.note }[filter];
  };

  // #243: an edit-only film (made with no plan) has no shots to make: a new one opens straight in the Editor. Opening it
  // again later shows the board's short page, so Studio never jumps to the Editor by itself at start.
  const editOnly = !!board?.editOnly && !board.shots?.length;
  useEffect(() => {
    const want = openEditorFor.current;
    if (!editOnly || !want || !(want === board.root || /^[\\/]/.test(want.slice(String(board.root).replace(/[\\/]+$/, '').length)) && want.startsWith(String(board.root).replace(/[\\/]+$/, '')))) return; // in a project, the new film's file is inside its folder
    openEditorFor.current = '';
    window.dispatchEvent(new CustomEvent('flows-open-cut', { detail: '' }));
  }, [editOnly, board?.root]);
  const runBoardAudit = useCallback(async (opts = {}) => {
    if (!desktop?.filmAudit) {
      setAuditError('Storyboard audit is not available in this build.');
      setAuditLoading(false);
      return;
    }
    const reqId = ++auditReqRef.current;
    const targetFolder = folderRef.current;
    const nextOpts = { ...opts };
    setAuditOpts(nextOpts);
    setAuditLoading(true);
    setAuditError('');
    try {
      let res;
      try {
        res = await desktop.filmAudit(nextOpts);
      } catch (e) {
        if (!/Open a film folder first/i.test(String(e?.message || e)) || !targetFolder || !desktop?.filmBoardRead) throw e;
        await desktop.filmBoardRead(targetFolder);
        if (reqId !== auditReqRef.current || folderRef.current !== targetFolder) return;
        res = await desktop.filmAudit(nextOpts);
      }
      if (reqId !== auditReqRef.current || folderRef.current !== targetFolder) return;
      if (!res) throw new Error('Storyboard audit is not available in this build.');
      setAuditResult(res);
    } catch (e) {
      if (reqId !== auditReqRef.current || folderRef.current !== targetFolder) return;
      setAuditError(clean(e) || 'Could not audit storyboard.');
    } finally {
      if (reqId === auditReqRef.current) setAuditLoading(false);
    }
  }, [desktop]);
  useEffect(() => {
    if (!visible || view !== 'audit') return;
    if (!board?.root || loadingFilm || (folder && loadedFolder !== folder)) return;
    if (auditResult || auditLoading || auditError || !shots.length) return;
    const scopeKey = board.root || folder || '';
    if (!scopeKey || auditAutoRanFolderRef.current === scopeKey) return;
    auditAutoRanFolderRef.current = scopeKey;
    runBoardAudit();
  }, [visible, view, board?.root, folder, loadedFolder, loadingFilm, auditResult, auditLoading, auditError, shots.length, runBoardAudit]);
  const jumpToAuditIssue = (issue) => {
    const targetShotId = issue?.shotId
      || (issue?.beatIndex != null
        ? auditResult?.beats?.find((b) => Number(b.index) === Number(issue.beatIndex))?.shotId
        : '')
      || '';
    if (!targetShotId) return;
    const targetShot = shots.find((s) => String(s.id) === String(targetShotId));
    const resolvedId = targetShot ? targetShot.id : targetShotId;
    if (targetShot && !matches(targetShot)) {
      setQuery('');
      setFilter('all');
      setPerson('');
    }
    onGo?.('board');
    setOpen(resolvedId);
    setPendingAuditJump({ id: String(resolvedId), seq: Date.now() });
  };
  useEffect(() => {
    if (!pendingAuditJump?.id || view !== 'board' || !board) return undefined;
    const shotId = pendingAuditJump.id;
    let frame2 = 0;
    const frame1 = requestAnimationFrame(() => {
      frame2 = requestAnimationFrame(() => {
        const sel = `[data-shot-id="${CSS.escape(String(shotId))}"]`;
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
        document.querySelector(sel)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
        setPendingAuditJump((cur) => (cur === pendingAuditJump ? null : cur));
      });
    });
    return () => {
      cancelAnimationFrame(frame1);
      if (frame2) cancelAnimationFrame(frame2);
    };
  }, [pendingAuditJump, view, board]);
  const bar = <div className="board-bar" ref={barRef}>
    <div className="board-film"><div className="film-title-line"><strong>{board?.name || 'Your film'}</strong>{board && <button className="film-edit-description" aria-label="Change the film's name" title="Change the film's name" onClick={() => { setFilmName(board.name || ''); setObjectsText(board.objectsText || ''); setDescription(board.description || ''); setEditingDescription(true); }}><LineIcon name="edit" size={16} /></button>}{folder && <details className="film-info"><summary aria-label="Project information" title="Project information"><LineIcon name="info" size={17} /></summary><div className="film-info-popover"><p>Film location: <span className="movie-path">{folder}</span></p>{followProject ? <small className="hint">One film per project. To work on another film, open or make another project from File.</small> : <><button disabled={busy} onClick={choose}>Open a different film</button><button onClick={() => { setBoard(null); setFolder(''); }}>Start a new film</button></>}{desktop.showFolder && <button onClick={() => desktop.showFolder(folder)}>Show in folder</button>}</div></details>}{folder && !followProject && <button className="film-new-btn" disabled={busy} title="Start a new film. This film stays saved; Open a different film (under ⓘ) brings it back." onClick={() => { setBoard(null); setFolder(''); }}><LineIcon name="plus" size={15} /> New film</button>}</div>{board && view !== 'story' && view !== 'audit' && <div className="film-description-line"><p className="film-description">{board.description || 'Add a short project description.'}</p><button className="film-edit-description" aria-label="Edit project description" title="Edit description" onClick={() => { setFilmName(board.name || ''); setObjectsText(board.objectsText || ''); setDescription(board.description || ''); setEditingDescription(true); }}><LineIcon name="edit" size={16} /></button></div>}{board && folder && <p className="film-where-line" title={folder}><LineIcon name="folder" size={13} /><span className="movie-path">{folder}</span>{desktop.showFolder && <button type="button" onClick={() => desktop.showFolder(folder)}>Show in folder</button>}</p>}</div>
    {saved && <span className="hint">{saved}</span>}
    {folder && view !== 'characters' && <button className="icon-button" disabled={busy} onClick={() => load(folder)} title="Refresh" aria-label="Refresh"><LineIcon name="refresh" /></button>}
    {board && desktop.filmBoardUndo && <span className="board-undo" role="group" aria-label="Undo and redo">
      <button className="icon-button" disabled={busy || !undoState.undo} onClick={() => undoBoard('undo')} aria-label="Undo edit" title={undoState.undo ? `Undo ${undoState.undoLabel} (Ctrl+Z)` : 'Nothing to undo'}><LineIcon name="undo" /></button>
      <button className="icon-button" disabled={busy || !undoState.redo} onClick={() => undoBoard('redo')} aria-label="Redo edit" title={undoState.redo ? `Redo ${undoState.redoLabel} (Ctrl+Y)` : 'Nothing to redo'}><LineIcon name="redo" /></button>
    </span>}
    {board && view === 'board' && desktop.filmBoardUpdateDetails && <button className="primary" disabled={busy} onClick={() => setAddingScene(true)}>＋ Add scene</button>}
    {board && view === 'board' && <button disabled={busy || !shots.length} onClick={() => setShowAnimatic(true)} title="Watch the storyboard in order as an animatic, or export and import an offline client review reel"><LineIcon name="play" /> Play animatic</button>}
    {board && view === 'board' && desktop.cutRun && <button disabled={busy} onClick={() => window.dispatchEvent(new CustomEvent('flows-open-cut', { detail: '' }))} title="Open the Editor with this film's shots on the timeline, every chosen take in order"><LineIcon name="cut" /> Edit in Studio Cut</button>}

  </div>;
  if (!desktop) return <main className="movie-content"><p className="help-info">Open the AnythingO Studio desktop app to read a film folder.</p></main>;
  if (!board && (loadingFilm || (folder && !error))) return <main className="movie-content" aria-busy="true"><div role="status"><h2>Opening your film…</h2><p>Loading scenes, shots and media.</p><progress aria-label="Opening film" /></div></main>;
  if (!board) return <main className="movie-content">{error && <p className="movie-message">{error}</p>}
    <NewFilm desktop={desktop} visible={visible} into={followProject ? projectFolder : ''} onCreated={(root, { editOnly: fresh = false } = {}) => { if (fresh) openEditorFor.current = root; setFolder(root); }} />
    <section className="film-open-other"><span>Already have a film folder?</span><button disabled={busy} onClick={choose}><LineIcon name="folder" /> Open a film</button></section>
</main>;
  if (editOnly) return <main className="movie-content board-wide">{bar}{error && <p className="movie-message">{error}</p>}
    <section className="film-edit-only" aria-label="Edit-only film"><h2>This film is edited, not made</h2>
      <p>It has no shots for Studio to make. Bring your footage in and cut it in the Editor. Files from other folders are copied into the film's media folder, so it keeps everything it uses.</p>
      <button className="primary" onClick={() => window.dispatchEvent(new CustomEvent('flows-open-cut', { detail: '' }))}><LineIcon name="cut" size={16} /> Open in the Editor</button></section>
  </main>;

  const drawerShot = shots.find((s) => s.id === open);
  const selectShotVideo = async (shot, file) => {
    try { if (!file) return; const next = await desktop.filmBoardUpdateDetails({ shotVideo: { id: shot.id, file } }); setBoard(next); setNotes(n => ({ ...n, shots: { ...n.shots, [shot.id]: { ...n.shots[shot.id], pick: file } } })); setSaved('Video selected'); }
    catch (e) { setError(clean(e)); }
  };
  const moveShotToScene = async (id, scene, beforeId) => {
    const shot = shots.find(s => s.id === id);
    if (!shot || id === beforeId) return;
    try { const next = await desktop.filmBoardUpdateDetails({ moveShot: { id, scene, beforeId } }, { undoable: true }); setBoard(next); refreshUndo(); setSaved('Shot moved'); }
    catch (e) { setError(clean(e)); }
  };
  const chooseShotVideo = async (shot) => { try { await selectShotVideo(shot, await desktop.filmBoardPickMedia('video')); } catch (e) { setError(clean(e)); } };
  const chooseScenePicture = async (scene, number, remove = false) => {
    try {
      const file = remove ? '' : await desktop.filmBoardPickMedia('image');
      if (!remove && !file) return;
      setBoard(await desktop.filmBoardUpdateDetails({ scenePicture: { scene, number, file } })); setSaved(`Picture ${remove ? 'removed' : 'saved'}`);
    } catch (e) { setError(clean(e)); }
  };
  const chooseShotFrame = async (shot, kind, remove = false) => {
    try {
      const file = remove ? '' : await desktop.filmBoardPickMedia('image');
      if (!remove && !file) return;
      const next = await desktop.filmBoardUpdateDetails({ shotFrame: { id: shot.id, kind, file } });
      setBoard(next); setSaved(`Frame ${remove ? 'removed' : 'saved'}`);
    } catch (e) { setError(clean(e)); }
  };
  const dropShotFrame = async (shot, kind, file) => {
    if (!file) return;
    try {
      const next = await desktop.filmBoardUpdateDetails({ shotFrame: { id: shot.id, kind, file } }, { undoable: true });
      refreshUndo();
      setBoard(next);
      setSaved('Frame saved');
    } catch (e) { setError(clean(e)); }
  };
  const dropShotMedia = async (shot, files) => {
    const list = Array.from(files || []);
    const pic = list.find((f) => /\.(png|jpe?g|webp|bmp)$/i.test(f.name || ''));
    const vid = list.find((f) => /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(f.name || ''));
    if (pic) {
      const filePath = desktop?.pathForFile?.(pic) || '';
      if (filePath) await dropShotFrame(shot, 'start', filePath);
      return;
    }
    if (vid) {
      const filePath = desktop?.pathForFile?.(vid) || '';
      if (filePath) await selectShotVideo(shot, filePath);
    }
  };
  const drawer = drawerShot && <ShotDrawer brain={board.brain} desktop={desktop} onDropFrame={(kind, file) => dropShotFrame(drawerShot, kind, file)} onRemember={desktop.brainChange ? async (kind, add, scope = 'film') => { try { await desktop.brainChange({ scope, kind, add }); setSaved(scope === 'studio' ? 'Saved in the Studio brain, for every project' : 'Saved in this film\'s brain'); return true; } catch (e) { setError(clean(e)); return false; } } : null} shape={board.shape} filmStyle={filmStyle} filmStyleLine={filmStyleLine} allShots={board.shots} onContinue={desktop.filmContinueShot ? async () => { try { setBoard(await desktop.filmContinueShot(drawerShot.id)); setSaved('Starts from the end of the shot before'); } catch(e) { setError(clean(e)); } } : null} onContinueOff={(off) => saveDetails({ continuity: { id: drawerShot.id, off } }, true)} shot={drawerShot} list={shots} cast={board.cast} makers={board.makers || {}} falKey={falKey} tooSmall={jobs?.jobs?.find((j) => j.key === 'video')?.state === 'wontfit'} h3Agreed={h3Agreed} onH3On={() => h3TurnOn(true)} onSplit={desktop.filmSplitShot ? async () => { try { setBoard(await desktop.filmSplitShot(drawerShot.id)); setSaved('Split into 2 shots. Undo puts it back.'); refreshUndo(); } catch (e) { setError(clean(e)); } } : null} objects={board.objects} onMove={setOpen} onClose={() => setOpen(null)} onEdit={(id, patch) => patch.pick ? selectShotVideo(drawerShot, patch.pick) : editShot(id, patch)} onOpenFile={openFile} scenes={board.scenes} onSceneChange={async scene => { try { const next = await desktop.filmBoardUpdateDetails({ moveShot: { id: drawerShot.id, scene } }, { undoable: true }); refreshUndo(); setBoard(next); setSaved('Shot moved'); } catch(e) { setError(clean(e)); } }} onDelete={async () => { await saveDetails({ removeShot: drawerShot.id }, true); }} onDetails={async patch => { try { const next = await desktop.filmBoardUpdateDetails({ shotDetails: { id: drawerShot.id, ...patch } }, { undoable: true }); refreshUndo(); setBoard(next); setSaved('Shot saved'); return true; } catch(e) { setError(clean(e)); return false; } }} onRename={title => saveDetails({ shotTitle: { id: drawerShot.id, title } }, true)} onChooseFrame={(kind, remove) => chooseShotFrame(drawerShot, kind, remove)} onChooseVideo={() => chooseShotVideo(drawerShot)} makeStatus={shotRuns[drawerShot.id]} makePercent={shotPercent[drawerShot.id]} onMake={() => makeShot(drawerShot)} onMakeFrames={() => makeShot(drawerShot, 'frames')} onCheck={desktop.filmSceneRun ? () => makeShot(drawerShot, 'check') : undefined} onKeepFrame={async file => { try { const next = await desktop.filmBoardUpdateDetails({ frameCheck: { id: drawerShot.id, file, kept: true } }); setBoard(next); setSaved('Frame kept'); } catch(e) { setError(clean(e)); } }} onMakeVoice={() => makeShot(drawerShot, 'voice')} onMakeTalk={() => makeShot(drawerShot, 'talk')} onRoute={desktop.filmBoardUpdateDetails ? (route) => saveDetails({ shotRoute: { id: drawerShot.id, ...route } }, true) : null} />;
  // No start frame yet: show a stand-in (the first other still) dimmed, so the strip still reads as pictures.
  const thumb = (s) => s.start ? <img src={fileUrl(s.start)} alt="" loading="lazy" />
    : s.otherStills[0] ? <img className="stand-in" src={fileUrl(s.otherStills[0])} alt="Stand-in" loading="lazy" /> : <span>{s.takes.length ? 'Clip, no still' : 'Still to make'}</span>;

  const detailsDialog = (addingScene || editingDescription || shotDraft || characterDraft || locationDraft || sceneDetails) && <div className="film-dialog-backdrop"><section className="film-dialog" onBlur={e => { if (!e.target.matches('input,textarea') || e.relatedTarget?.closest?.('.film-dialog button')) return; if (sceneDetails && sceneDetails.title.trim()) saveDetails({ sceneDetails }, true); else if (editingDescription) saveDetails({ description, filmName, objects: objectsText }, true); else if (characterDraft?.key && characterDraft.name.trim()) saveDetails({ character: characterDraft }, true); else if (locationDraft?.key && locationDraft.name.trim()) saveDetails({ location: locationDraft }, true); }} role="dialog" aria-modal="true" aria-labelledby="film-details-title"><div className="film-dialog-top"><h2 id="film-details-title">{sceneDetails ? 'Scene details' : addingScene ? 'Add a scene' : shotDraft ? `Add shot to scene ${shotDraft.scene}` : characterDraft ? (characterDraft.key ? 'Edit character' : 'Add character') : locationDraft ? (locationDraft.key ? 'Edit location' : 'Add location') : 'Film details'}</h2><span className="tick-cross"><button type="button" className="icon-button tick" disabled={busy} aria-label="Save" title="Save" onClick={() => saveDetails(sceneDetails ? { sceneDetails } : characterDraft ? { character: characterDraft } : locationDraft ? { location: locationDraft } : shotDraft ? { shot: shotDraft } : addingScene ? { scene: sceneDraft } : { description, filmName, objects: objectsText })}><LineIcon name="check" size={17} /></button><button type="button" className="icon-button film-dialog-close" aria-label="Close" title="Close" onClick={() => { setSceneDetails(null); setAddingScene(false); setShotDraft(null); setCharacterDraft(null); setLocationDraft(null); setEditingDescription(false); }}><LineIcon name="close" size={16} /></button></span></div>
    {sceneDetails ? <><label>Scene title<input value={sceneDetails.title} onChange={e => setSceneDetails({ ...sceneDetails, title: e.target.value })} /></label><label>Description<textarea rows={4} value={sceneDetails.description} onChange={e => setSceneDetails({ ...sceneDetails, description: e.target.value })} /></label><label>Scene look<textarea rows={4} value={sceneDetails.look || ''} placeholder="Lighting, colours and mood for this scene" onChange={e => setSceneDetails({ ...sceneDetails, look: e.target.value })} /></label><div className="scene-setting" data-box-help aria-label="Shared by every shot in this scene"><strong>Shared by every shot in this scene</strong>{[['time', 'Time', 'Late afternoon'], ['weather', 'Weather', 'Just after rain'], ['light', 'Main light', 'Low warm sun from frame right'], ['wind', 'Wind', 'Light wind from the left'], ['colours', 'Colours', 'Amber, slate, moss, cream'], ['sound', 'Sound', 'Rain on tin roof, distant traffic']].map(([key, label, hint]) => <label key={key}>{label}<input value={sceneDetails.setting?.[key] || ''} placeholder={hint} onChange={e => setSceneDetails({ ...sceneDetails, setting: { ...sceneDetails.setting, [key]: e.target.value } })} />{key === 'light' && <small className="hint">Pictures follow this. A film look that names other light will fight it.</small>}</label>)}<label className="scene-outfits">Outfits (only if someone's clothes differ in this scene)<textarea rows={2} value={sceneDetails.setting?.outfits || ''} placeholder={'Sam: wet grey hoodie, torn sleeve'} onChange={e => setSceneDetails({ ...sceneDetails, setting: { ...sceneDetails.setting, outfits: e.target.value } })} /><small className="hint">One outfit per person per scene. Two outfits in one prompt makes the model mix them.</small></label></div><label>Notes<textarea rows={4} value={sceneDetails.note} onChange={e => setSceneDetails({ ...sceneDetails, note: e.target.value })} /></label>
      {desktop.narrators && <label className="film-maker scene-narrator">Narrator<NarratorPick label="Narrator for this scene" narrators={narrators} story={`${sceneDetails.title}. ${sceneDetails.description || ''}. ${board?.description || ''}`} value={board?.scenes.find((x) => x.scene === sceneDetails.scene)?.narrator || ''} empty={narratorFor(board).name ? `The film's (${narratorFor(board).name})` : "The film's"} onChange={(narrator) => saveDetails({ sceneNarrator: { scene: sceneDetails.scene, narrator } }, true)} /><small className="hint">Another voice for this scene only, such as a flashback or a letter read aloud.</small></label>}
      <div className="scene-pictures"><strong>Scene pictures</strong><div className="frames">{(() => { const pictures = board?.scenes.find((s) => s.scene === sceneDetails.scene)?.pictures || []; return [...pictures, null].map((file, i) => { const number = i + 1; const label = `Picture ${number}`;
        const generate = () => window.dispatchEvent(new CustomEvent('flows-generate-frame', { detail: { id: `scene-${sceneDetails.scene}`, scene: sceneDetails.scene, number: sceneDetails.scene, pictureNumber: number, title: sceneDetails.title, kind: `picture${number}`, file: file || '', reference: file || pictures[i - 1] || '', style: filmStyle, styleLine: filmStyleLine, prompt: [sceneDetails.look, sceneDetails.description].filter(Boolean).join(' ') } }));
        return <figure key={label}><div className="shot-frame-slot">{file ? <><MediaZoom src={fileUrl(file)} label={label} className="media-zoom-thumb"><img src={fileUrl(file)} alt={label} /></MediaZoom><button className="frame-remove" aria-label={`Remove ${label}`} title="Remove this picture" onClick={() => chooseScenePicture(sceneDetails.scene, number, true)}><LineIcon name="close" size={16} /></button><button className="frame-change" aria-label={`Change ${label}`} title="Pick another picture" onClick={() => chooseScenePicture(sceneDetails.scene, number)}><LineIcon name="edit" /></button></> : <div className="frame-choices"><button className="frame-gen" title="Make options in Image, pick the best and bring it back here" onClick={generate}>Generate</button><button title="Pick a picture from your files" onClick={() => chooseScenePicture(sceneDetails.scene, number)}>Pick</button></div>}</div><figcaption>{file ? label : 'Add a picture'}</figcaption>{file && <button className="frame-generate" title="Improve this picture in Image" onClick={generate}>Improve</button>}</figure>; }); })()}</div><p className="hint">Picture 1 shows the place. New first frames in this scene copy its room and layout.</p></div></> : locationDraft ? <><label>Location name<input maxLength={100} value={locationDraft.name} placeholder="e.g. Rainy alleyway, Old lighthouse" onChange={e => setLocationDraft({ ...locationDraft, name: e.target.value })} /></label><label>Visual description<textarea rows={4} maxLength={4000} value={locationDraft.description || ''} placeholder="Layout, architecture, materials, landmarks and key props" onChange={e => setLocationDraft({ ...locationDraft, description: e.target.value })} /></label><label>Lighting and atmosphere<textarea rows={2} maxLength={1000} value={locationDraft.lighting || ''} placeholder="Time of day, light direction, weather, colours" onChange={e => setLocationDraft({ ...locationDraft, lighting: e.target.value })} /></label><label>Notes<textarea rows={2} maxLength={4000} value={locationDraft.notes || ''} placeholder="Continuity notes, camera angles or what to avoid" onChange={e => setLocationDraft({ ...locationDraft, notes: e.target.value })} /></label>{locationDraft.image && <div className="location-dialog-preview"><img src={fileUrl(locationDraft.image)} alt={locationDraft.name || 'Location preview'} /></div>}<div className="movie-actions"><button type="button" onClick={async () => { const file = await desktop.filmBoardPickMedia('image'); if (file) setLocationDraft(d => ({ ...d, image: file })); }}>Choose picture</button>{locationDraft.key && <button type="button" onClick={() => { const cur = locationDraft; setLocationDraft(null); window.dispatchEvent(new CustomEvent('flows-generate-frame', { detail: { locationKey: cur.key, id: 'location-' + cur.key, number: '', title: cur.name || 'Location', kind: 'location', file: cur.image || '', reference: cur.image || '', style: filmStyle, styleLine: filmStyleLine, prompt: [cur.name, cur.description, cur.lighting].filter(Boolean).join('. ') } })); }}>{locationDraft.image ? 'Improve in Image' : 'Generate in Image'}</button>}<span>{locationDraft.image ? locationDraft.image.split(/[\\/]/).pop() : 'No picture selected'}</span>{locationDraft.image && <button type="button" disabled={busy} onClick={() => { const next = { ...locationDraft, image: '' }; setLocationDraft(next); if (next.key) saveDetails({ location: next }, true); }}>Remove picture</button>}</div><div className="movie-actions"><button type="button" onClick={async () => { const file = await desktop.filmBoardPickMedia('model'); if (file) setLocationDraft(d => ({ ...d, model: file })); }}>Choose 3D model (GLB)</button><span>{locationDraft.model ? locationDraft.model.split(/[\\/]/).pop() : 'No 3D model selected'}</span>{locationDraft.model && <button type="button" disabled={busy} onClick={() => { const next = { ...locationDraft, model: '' }; setLocationDraft(next); if (next.key) saveDetails({ location: next }, true); }}>Remove model</button>}</div><p className="hint">Selected files stay where they are. Keep a 3D model inside the film folder to drop it directly into 3D Studio.</p></> : characterDraft ? <><label>Character name<input value={characterDraft.name} onChange={e => setCharacterDraft({ ...characterDraft, name: e.target.value })} /></label><label>Kind<input value={characterDraft.kind || ''} placeholder="Person, robot, animal or creature" onChange={e => setCharacterDraft({ ...characterDraft, kind: e.target.value })} /></label>{[['subject', 'Subject', 'Kind, age, face, skin, build', 3], ['hair', 'Hair', 'Length, shape, finish, colour', 2], ['wardrobe', 'Wardrobe', 'Usual clothes, shoes, accessories', 3]].map(([key, label, hint, rows]) => <label key={key}>{label}<textarea rows={rows} value={characterDraft[key] || ''} placeholder={hint} onChange={e => setCharacterDraft({ ...characterDraft, [key]: e.target.value })} />{key === 'subject' && <small className="hint">End with one or two features that set them apart, in the same words every time.</small>}{key === 'subject' && (characterDraft.subject || '').length > 900 && <small className="hint">Long: pictures use about the first 900 characters. Put clothes in Wardrobe so they are never cut.</small>}</label>)}<label>Personality and emotions<textarea rows={3} value={characterDraft.profileEmotion} onChange={e => setCharacterDraft({ ...characterDraft, profileEmotion: e.target.value })} /></label><label>Story notes<textarea rows={3} value={characterDraft.storyNote} onChange={e => setCharacterDraft({ ...characterDraft, storyNote: e.target.value })} /></label><div className="movie-actions"><button onClick={async () => { const file = await desktop.filmBoardPickMedia('image'); if (file) setCharacterDraft(d => ({ ...d, image: file })); }}>Choose picture</button><span>{characterDraft.image ? characterDraft.image.split(/[\\/]/).pop() : 'No picture selected'}</span>{characterDraft.image && <button disabled={busy} onClick={() => { const next = { ...characterDraft, image: '' }; setCharacterDraft(next); if (next.key) saveDetails({ character: next }, true); }}>Remove picture</button>}</div><label>Voice name or description<input value={characterDraft.voicePick} onChange={e => setCharacterDraft({ ...characterDraft, voicePick: e.target.value })} /></label><div className="movie-actions"><button onClick={async () => { const file = await desktop.filmBoardPickMedia('audio'); if (file) setCharacterDraft(d => ({ ...d, voiceReference: file })); }}>Choose voice recording</button><span>{characterDraft.voiceReference ? characterDraft.voiceReference.split(/[\\/]/).pop() : 'No voice recording selected'}</span>{characterDraft.voiceReference && <button onClick={() => setCharacterDraft(d => ({ ...d, voiceReference: '' }))}>Remove recording</button>}</div><p className="hint">The selected files stay where they are. Keep them there so the picture and voice remain available.</p></> : shotDraft ? <><p>Add a smaller shot inside scene {shotDraft.scene}.</p><p className="hint">The next shot number is assigned automatically.</p><label>Shot title<input value={shotDraft.title} onChange={e => setShotDraft({ ...shotDraft, title: e.target.value })} /></label><label>What happens in this shot?<textarea rows={4} value={shotDraft.action} onChange={e => setShotDraft({ ...shotDraft, action: e.target.value })} /></label><div className="movie-actions"><button onClick={async () => { const file = await desktop.filmBoardPickMedia('image'); if (file) setShotDraft(d => ({ ...d, start: file })); }}>Choose picture</button><span>{shotDraft.start ? shotDraft.start.split(/[\\/]/).pop() : 'No picture selected'}</span></div><div className="movie-actions"><button onClick={async () => { const file = await desktop.filmBoardPickMedia('video'); if (file) setShotDraft(d => ({ ...d, video: file })); }}>Choose video</button><span>{shotDraft.video ? shotDraft.video.split(/[\\/]/).pop() : 'No video selected'}</span></div><p className="hint">Pictures and videos stay in their original locations.</p></> : addingScene ? <><p>Start with a scene and its first shot. Existing scenes and media stay as they are.</p><label>Scene number<input value={sceneDraft.id} placeholder="For example, 23 or 17B" onChange={e => setSceneDraft({ ...sceneDraft, id: e.target.value })} /></label><label>Scene title<input value={sceneDraft.title} placeholder="What is this scene called?" onChange={e => setSceneDraft({ ...sceneDraft, title: e.target.value })} /></label><label>What happens?<textarea rows={4} value={sceneDraft.action} placeholder="Describe the first shot or the scene in a few words" onChange={e => setSceneDraft({ ...sceneDraft, action: e.target.value })} /></label></> : <><label>Film name<input maxLength={120} value={filmName} onChange={e => setFilmName(e.target.value)} /></label><label>About this film<textarea rows={4} maxLength={1200} value={description} placeholder="A short description of your film" onChange={e => setDescription(e.target.value)} /></label><label>Important objects<textarea rows={4} maxLength={4000} value={objectsText} placeholder={'Paper boat: small, folded from bright blue paper'} onChange={e => setObjectsText(e.target.value)} /></label><p className="hint">One on each line: its name, a colon, then how it looks. Any shot that names it gets this look.</p></>}
    {error && <p className="movie-message" role="alert">{error}</p>}{sceneDetails && <div className="film-dialog-footer"><button className="scene-delete-action" onClick={() => { if (confirm(`Remove scene ${sceneDetails.scene} and its shots from this storyboard? Your media files will be kept.`)) saveDetails({ removeScene: sceneDetails.scene }); }}>Delete scene</button></div>}{locationDraft?.key && <div className="film-dialog-footer"><button type="button" className="scene-delete-action" onClick={() => { if (confirm(`Remove "${locationDraft.name}" from Locations? Your pictures and 3D model files will be kept.`)) saveDetails({ removeLocation: locationDraft.key }); }}>Delete location</button></div>}</section></div>;

  const syncNotesFromBoard = (nextBoard) => {
    setBoard(nextBoard);
    setNotes({
      shots: Object.fromEntries((nextBoard.shots || []).filter((s) => s.mark || s.note || s.picked).map((s) => [s.id, { mark: s.mark, note: s.note, pick: s.picked }])),
      scenes: Object.fromEntries((nextBoard.scenes || []).filter((s) => s.note || s.sceneLook).map((s) => [s.scene, { note: s.note, look: s.sceneLook }])),
    });
  };
  const animaticModal = showAnimatic && (
    <Suspense fallback={null}>
    <AnimaticPlayerModal
      open={showAnimatic}
      onClose={() => setShowAnimatic(false)}
      film={board}
      desktop={desktop}
      mediaUrl={fileUrl}
      onExportReviewReel={desktop?.wave4ExportAnimatic
        ? ({ film: f, timeline: tl, scene }) => desktop.wave4ExportAnimatic({ scene: scene ?? tl?.scene ?? '', title: f?.name || '' })
        : undefined}
      onImportReviewJson={desktop?.wave4ImportReview
        ? () => desktop.wave4ImportReview({ apply: false })
        : undefined}
      onApplyFeedback={async ({ review, diff, selectedIds, appendNotes }) => {
        if (desktop?.wave4ImportReview && review) {
          const res = await desktop.wave4ImportReview({
            reviewJson: review,
            onlySelectedIds: selectedIds,
            appendNotes,
            apply: true,
          });
          if (res?.board) syncNotesFromBoard(res.board);
          else if (folder) await load(folder);
          setSaved('Applied client review feedback');
          return;
        }
        const picked = new Set(selectedIds || []);
        for (const entry of (diff?.entries || [])) {
          if (!picked.has(entry.shotId)) continue;
          const patch = {};
          if (entry.nextMark) patch.mark = entry.nextMark;
          if (entry.note) patch.note = entry.note;
          if (Object.keys(patch).length) editShot(entry.shotId, patch);
        }
        await flushNotes();
      }}
    />
    </Suspense>
  );

  if (view === 'audit') {
    return <main className="movie-content board-wide audit-tab-main">
      {!shots.length && bar}
      {error && <p className="movie-message" role="alert">{error}</p>}
      {!shots.length ? (
        <div className="movie-empty">
          <p>Add shots on Storyboard first to run Audit &amp; Preview.</p>
          <button type="button" className="primary" onClick={() => onGo?.('board')}><LineIcon name="layout" size={15} /> Go to Storyboard</button>
        </div>
      ) : (
        <div className="audit-tab-workspace">
          <Suspense fallback={null}>
          <AuditPreviewView
            inline
            visible={visible}
            filmTitle={board?.name || ''}
            filmPath={folder || ''}
            loading={auditLoading}
            error={auditError}
            result={auditResult}
            mediaUrl={fileUrl}
            onRerun={(nextOpts) => runBoardAudit({ ...auditOpts, ...(nextOpts || {}) })}
            onJumpToIssue={jumpToAuditIssue}
            onShowFolder={desktop?.showFolder ? () => {
              const target = auditResult?.outputDir
                || auditResult?.sheets?.[0]?.file?.replace(/[\\/][^\\/]+$/, '')
                || auditResult?.video?.file?.replace(/[\\/][^\\/]+$/, '')
                || board?.root;
              if (target) desktop.showFolder(target);
            } : undefined}
            signedOff={!!board?.approvals?.stills}
            onOpenFile={openFile}
            onSignOff={desktop?.filmBoardUpdateDetails ? async () => {
              await saveDetails({ approval: { stop: 'stills', on: true } }, true);
              setSaved('Storyboard audited & signed off for video generation');
            } : null}
          />
          </Suspense>
        </div>
      )}
      {detailsDialog}
    </main>;
  }

  if (view === 'locations') return <main className="movie-content board-wide">{bar}{error && <p className="movie-message">{error}</p>}
    <div className="film-section-heading"><div><h2>Locations</h2><p>Reference pictures, visual notes and 3D sets for the places in this film.</p></div>{desktop.filmBoardUpdateDetails && <button type="button" className="primary" disabled={busy} onClick={() => setLocationDraft({ name: '', description: '', lighting: '', notes: '', image: '', model: '' })}>＋ Add location</button>}</div>
    <div className="location-profiles">{board.sets.map((l) => <article className="location-profile" key={l.key}>
      <div className="location-picture">
        {l.image ? <MediaZoom src={fileUrl(l.image)} label={l.name} className="media-zoom-thumb board-media"><img src={fileUrl(l.image)} alt={l.name} loading="lazy" /></MediaZoom> : null}
        {picturesLive?.making === `set:${l.key}` ? <div className="character-making" role="status"><span>{l.image ? 'Making a new picture' : 'Making the picture'}: {picturesLive.percent ? `${picturesLive.percent}%` : (picturesStatus.split(': ')[1] || 'starting')}</span><RunBar value={picturesLive.percent} label={`Picture of ${l.name}`} /></div> : l.image && desktop.filmPicturesRun && <button type="button" className="character-remake" disabled={!!picturesStatus} title="Makes a new picture from this location's details. The old one stays on your PC." onClick={() => makePictures(`set:${l.key}`)}>Make again</button>}
        {l.image || picturesLive?.making === `set:${l.key}` ? null : <span className="character-none"><span>No picture yet</span><span className="location-none-actions">{desktop.filmPicturesRun && <button type="button" disabled={!!picturesStatus} onClick={() => makePictures(`set:${l.key}`)}>Make a picture</button>}<button type="button" onClick={() => window.dispatchEvent(new CustomEvent('flows-generate-frame', { detail: { locationKey: l.key, id: 'location-' + l.key, number: '', title: l.name || 'Location', kind: 'location', file: l.image || '', reference: l.image || '', style: filmStyle, styleLine: filmStyleLine, prompt: [l.name, l.description, l.lighting].filter(Boolean).join('. ') } }))}>Generate</button></span></span>}
      </div>
      <div className="location-details">
        <div className="location-title"><h3>{l.name}</h3>{desktop.filmBoardUpdateDetails && <button type="button" onClick={() => setLocationDraft({ key: l.key, name: l.name || '', description: l.description || '', lighting: l.lighting || '', notes: l.notes || '', image: l.image || '', model: l.model || '' })}>Edit location</button>}</div>
        <p>{l.description || 'Add a visual description to keep this place consistent.'}</p>
        {l.lighting && <><h4>Lighting and atmosphere</h4><p>{l.lighting}</p></>}
        {l.notes && <details><summary>Notes</summary><p>{l.notes}</p></details>}
        {l.model && <p className="location-model-badge"><LineIcon name="cube" size={14} /><span>3D set: {l.model.split(/[\\/]/).pop()}</span></p>}
        <small>Used in scenes: {l.scenes?.length ? l.scenes.join(', ') : 'Not recorded'}</small>
        <Suspense fallback={null}>
        <LocationAnglesEditor
          location={l}
          desktop={desktop}
          busy={busy}
          onUpdateAngle={desktop.filmBoardUpdateDetails ? updateLocationAngle : undefined}
          onGenerateAngle={(angle, loc) => window.dispatchEvent(new CustomEvent('flows-generate-frame', {
            detail: {
              locationKey: loc.key,
              locationAngleId: angle.id,
              id: `location-${loc.key}-angle-${angle.id}`,
              number: '',
              title: `${loc.name || 'Location'} · ${angle.label}`,
              kind: 'location',
              file: angle.image || '',
              reference: angle.image || loc.image || '',
              style: filmStyle,
              styleLine: filmStyleLine,
              prompt: [loc.name, angle.label, loc.description, loc.lighting].filter(Boolean).join('. '),
            },
          }))}
        />
        </Suspense>
      </div>
    </article>)}</div>
    {!board.sets.length && <p className="movie-empty">Add your first location to keep every place consistent across your shots.</p>}
    {detailsDialog}
  </main>;
  if (view === 'characters') return <main className="movie-content board-wide">{bar}{error && <p className="movie-message">{error}</p>}<div className="film-section-heading"><div><h2>Characters</h2><p>See each character's picture, details, emotions and voice.</p></div><button className="primary" onClick={() => setCharacterDraft({ name: '', subject: '', hair: '', wardrobe: '', storyNote: '', profileEmotion: '', image: '', voicePick: '', voiceReference: '' })}>＋ Add character</button></div><div className="character-profiles">{board.cast.map(c => { const emotionShots = shots.filter(s => s.emotion && (`${s.characters} ${s.speakers.join(' ')}`).toLowerCase().includes(c.name.toLowerCase())).slice(0, 5); return <article className="character-profile" key={c.key}><div className="character-picture">{c.image ? <MediaZoom src={fileUrl(c.image)} label={c.name} className="media-zoom-thumb board-media"><img src={fileUrl(c.image)} alt={c.name} loading="lazy" /></MediaZoom> : null}{picturesLive?.making === `cast:${c.key}` ? <div className="character-making" role="status"><span>{c.image ? 'Making a new picture' : 'Making the picture'}: {picturesLive.percent ? `${picturesLive.percent}%` : (picturesStatus.split(': ')[1] || 'starting')}</span><RunBar value={picturesLive.percent} label={`Picture of ${c.name}`} /></div> : c.image && desktop.filmPicturesRun && <button className="character-remake" disabled={!!picturesStatus} title="Makes a new picture from this character's details. The old one stays on your PC." onClick={() => makePictures(c.key)}>Make again</button>}{c.image || picturesLive?.making === `cast:${c.key}` ? null : <span className="character-none"><span>No picture yet</span>{desktop.filmPicturesRun && <button disabled={!!picturesStatus} onClick={() => makePictures(c.key)}>Make a picture</button>}</span>}</div><div className="character-details"><div className="character-title"><h3>{c.name}</h3><button onClick={() => setCharacterDraft({ key: c.key, name: c.name, ...draftLook(c), storyNote: c.storyNote || '', profileEmotion: c.profileEmotion || '', image: c.image || '', voicePick: c.voice?.pick || '', voiceReference: c.voice?.reference || '' })}>Edit character</button></div><p>{c.description || 'Add a description to remember their appearance.'}</p>{c.profileEmotion && <><h4>Personality and emotions</h4><p>{c.profileEmotion}</p></>}{c.storyNote && <details><summary>Story notes</summary><p>{c.storyNote}</p></details>}<h4>Voice</h4><p>{c.voice?.pick || 'No voice selected yet'}</p>{c.voice?.pending && <p>{c.voice.pending}</p>}{c.voice?.reference && <audio controls preload="metadata" src={fileUrl(c.voice.reference)} />}<details><summary>Scene emotion notes</summary>{emotionShots.length ? <ul>{emotionShots.map(s => <li key={s.id}>Scene {s.scene}, shot {s.number}: {s.emotion}</li>)}</ul> : <p>No scene notes yet.</p>}<small>These describe the shot and may include more than one character.</small></details><small>Appears in scenes: {c.scenes.join(', ') || 'Not recorded'}</small></div></article>; })}</div>{!board.cast.length && <p className="movie-empty">Add your first character to begin.</p>}{detailsDialog}</main>;

  if (view === 'story') {
    const editAbout = () => { setFilmName(board.name || ''); setObjectsText(board.objectsText || ''); setDescription(board.description || ''); setEditingDescription(true); };
    return <main className="movie-content story-v2">{bar}{error && <p className="movie-message">{error}</p>}
      <section className="story-hero">
        <div className="story-hero-text"><span className="story-kicker">Story</span>
          <p className={board.description ? '' : 'empty'}>{board.description || 'Add what this film is about, and any extra details that should guide it.'}</p>
          <div className="story-stats">{[[board.scenes.length, 'scene'], [board.shots.length, 'shot'], [board.cast.length, 'character'], [board.sets.length, 'place']].map(([n, w]) => <span key={w}><b>{n}</b> {w}{n === 1 ? '' : 's'}</span>)}</div></div>
        <button className="story-edit" onClick={editAbout}><LineIcon name="edit" size={15} />Edit</button>
      </section>
      <StoryToolsSection
        desktop={desktop}
        board={board}
        onInsertBrief={insertStoryBrief}
        onOpenBreakdown={() => setShowBreakdown(true)}
      />
      <StoryPage desktop={desktop} board={board} onSaved={() => load(folder)} />
      <details className="story-step story-look" open={!!board.look?.style}>
        <summary><span className="story-num">3</span><span className="story-step-title"><b>Look of the whole film</b><small>Style, colours and lighting added to every picture and clip prompt, so shots match.</small></span><LineIcon name="arrow" size={16} /></summary>
        <LookPage key={board.look?.file} root={board.root} look={board.look} desktop={desktop} onSaved={(look) => setBoard((b) => ({ ...b, look }))} onOpenFile={openFile} />
        <p className="hint story-look-note">A single scene's own look is in its details: press the arrow beside the scene in Storyboard.</p>
      </details>
      {showBreakdown && (
        <Suspense fallback={null}>
        <VideoBreakdownModal
          visible={showBreakdown}
          desktop={desktop}
          onClose={() => setShowBreakdown(false)}
          onInsertBrief={insertStoryBrief}
        />
        </Suspense>
      )}
      {detailsDialog}</main>;
  }

  if (view === 'progress') {
    const total = shots.length || 1;
    const steps = Object.fromEntries(Object.keys(STEP).map((k) => [k, shots.filter((s) => s.steps[k]).length]));
    return <main className="movie-content board-wide">{bar}{error && <p className="movie-message">{error}</p>}
      <div className="plugin-tabs">{[['shots', 'Shot status'], ['cast', `Cast & voices (${board.cast.length})`]].map(([id, label]) =>
        <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>)}</div>
      {tab === 'shots' && <>
        <section className="progress-summary">{Object.entries(STEP).map(([k, label]) => <div key={k} className="progress-tile"><span>{label}</span><strong>{steps[k]}<small> / {shots.length}</small></strong>
          <div className="progress-mini"><span style={{ width: `${(steps[k] / total) * 100}%` }} /></div></div>)}</section>
        {board.scenes.map((sc) => <section key={sc.scene} className="progress-scene"><h3>Scene {sc.scene} <small>{sc.total} shots · {Math.round(sc.seconds)} s · {shots.filter((s) => s.scene === sc.scene && s.steps.approved).length} approved</small></h3>
          <div className="progress-shots">{shots.filter((s) => s.scene === sc.scene).map((s) => <button key={s.id} className="progress-shot" onClick={() => setOpen(s.id)}>
            <div className="board-frame small">{thumb(s)}</div>
            <div><strong>{s.number} · {s.title}</strong>
              <div className="step-bar" title={Object.entries(STEP).map(([k, l]) => `${l}: ${s.steps[k] ? 'done' : 'not yet'}`).join('\n')}>{Object.keys(STEP).map((k) => <span key={k} className={s.steps[k] ? 'on' : ''} />)}</div>
              <small>{s.takes.length} take{s.takes.length === 1 ? '' : 's'}{s.speakers.length ? ` · ${s.speakers.join(', ')}` : ''}{s.mark ? ` · ${s.mark}` : ''}</small></div></button>)}</div></section>)}
        <p className="hint">Steps: an image, a picked voice for every speaker (from voice-picks.json), a clip, a talking take for on-screen dialogue (a file name with talk, lip or s2v), and Approved when you mark the shot OK.</p>
      </>}
      {tab === 'cast' && <div className="cast-grid">{board.cast.map((c) => <article key={c.key} className="board-card">
        <div className="board-frame tall">{c.image ? <MediaZoom src={fileUrl(c.image)} label={c.name} className="media-zoom-thumb board-media"><img src={fileUrl(c.image)} alt={c.name} loading="lazy" /></MediaZoom> : <span>No sheet</span>}</div>
        <div className="board-text"><strong>{c.name}</strong>
          <span className={`plugin-status ${c.voice?.status === 'picked' ? 'ready' : c.voice ? 'warn' : 'off'}`}>{c.voice ? `Voice ${c.voice.status}` : 'No voice yet'}</span>
          {c.voice?.pick && <small>Pick: {c.voice.pick}</small>}{c.voice?.pending && <small>Pending: {c.voice.pending}</small>}
          {c.voice?.reference && <audio controls preload="none" src={fileUrl(c.voice.reference)} />}
          <small>In scenes: {c.scenes.join(', ') || '—'}</small></div></article>)}
        {!board.cast.length && <p className="hint">Add characters to the film bible (01-story/bible.json) to see them here.</p>}</div>}

      {drawer}{detailsDialog}
    </main>;
  }

  if (view === 'continuity') {
    const ssimByShot = Object.fromEntries(
      shots
        .map((s) => [s.id, typeof s.frameDrift?.score === 'number' ? s.frameDrift.score : s.frameDrift?.ssim])
        .filter(([, score]) => typeof score === 'number'),
    );
    return <main className="movie-content board-wide">{bar}{error && <p className="movie-message">{error}</p>}
      <Suspense fallback={null}>
      <ContinuityMatrixPanel
        film={board}
        ssimByShot={ssimByShot}
        existingSheets={continuitySheets}
        onUpdateSceneContinuity={async (payload) => {
          if (!desktop?.filmBoardUpdateDetails) return;
          const next = await desktop.filmBoardUpdateDetails({ sceneContinuity: payload });
          if (next) setBoard(next);
          setSaved(`Saved continuity for Scene ${payload.sceneId}`);
        }}
        onGenerateVariantSheet={async ({ characterName }) => {
          const member = board.cast.find((c) => c.name.toLowerCase() === String(characterName || '').toLowerCase());
          if (member && desktop?.filmPicturesRun) await makePictures(member.key);
        }}
        onSendToRemakeList={async (actions) => {
          if (!desktop?.wave4SendToRemake) return;
          const res = await desktop.wave4SendToRemake({ actions });
          if (res?.board) syncNotesFromBoard(res.board);
          else if (folder) await load(folder);
          setSaved(`Sent ${actions.length} item${actions.length === 1 ? '' : 's'} to the re-make list`);
        }}
        onSelectShot={(shotId) => {
          onGo?.('board');
          setOpen(shotId);
        }}
      />
      </Suspense>
      {drawer}{detailsDialog}
    </main>;
  }

  const shown = shots.filter(matches);
  const sceneShots = new Map();
  const visibleSceneShots = new Map();
  for (const shot of shots) {
    if (!sceneShots.has(shot.scene)) sceneShots.set(shot.scene, []);
    sceneShots.get(shot.scene).push(shot);
  }
  for (const shot of shown) {
    if (!visibleSceneShots.has(shot.scene)) visibleSceneShots.set(shot.scene, []);
    visibleSceneShots.get(shot.scene).push(shot);
  }
  const done = shots.filter((s) => s.stage === 'done' || s.stage === 'video').length;
  return <div className={`board-layout${board.shape === 'tall' ? ' film-tall' : ''} board-density-${boardDensity}${boardLayout === 'grid' ? ' board-grid-mode' : ''}`}>
    <aside className="board-scenes" aria-label="Scenes"><h4>SCENES</h4><p className="scene-order-hint">Drag to reorder</p>{board.scenes.map((sc, sceneIndex) => {
      const list = sceneShots.get(sc.scene) || [];
      const dot = (n) => n === list.length ? 'full' : n ? 'some' : '';
      return <div className={`scene-nav-row${sceneDrop?.scene === sc.scene ? ` scene-drop-${sceneDrop.after ? 'after' : 'before'}` : ''}`} key={sc.scene}
        onDragOver={e => { if (!busy && e.dataTransfer.types.includes('application/x-flows-scene')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setSceneDrop({ scene: sc.scene, after: e.clientY > e.currentTarget.getBoundingClientRect().top + e.currentTarget.getBoundingClientRect().height / 2 }); } }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setSceneDrop(null); }}
        onDrop={e => { if (!e.dataTransfer.types.includes('application/x-flows-scene')) return; e.preventDefault(); const scene = e.dataTransfer.getData('application/x-flows-scene'); const after = e.clientY > e.currentTarget.getBoundingClientRect().top + e.currentTarget.getBoundingClientRect().height / 2; setSceneDrop(null); if (scene && scene !== sc.scene) moveScene(scene, after ? board.scenes[sceneIndex + 1]?.scene ?? null : sc.scene); }}>
        <button className="scene-drag-handle" type="button" disabled={busy} draggable={!busy} aria-label={`Reorder scene ${sc.scene}`} title="Drag to reorder scene, or use the up and down arrow keys" onKeyDown={e => { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); const target = sceneKeyMove(board.scenes, sceneIndex, e.key === 'ArrowUp' ? -1 : 1); if (target !== undefined) Promise.resolve(moveScene(sc.scene, target)).then(() => requestAnimationFrame(() => document.querySelector(`.scene-drag-handle[aria-label="Reorder scene ${CSS.escape(String(sc.scene))}"]`)?.focus())); }} onDragStart={e => { e.dataTransfer.setData('application/x-flows-scene', sc.scene); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setSceneDrop(null)}><svg width="12" height="18" viewBox="0 0 12 18" aria-hidden="true" fill="currentColor">{[3,9,15].map(y => <g key={y}><circle cx="3" cy={y} r="1.5"/><circle cx="9" cy={y} r="1.5"/></g>)}</svg></button>
        <a href={`#scene-${sc.scene}`} className={shown.some((s) => s.scene === sc.scene) ? '' : 'dim'}>
        <strong>{sc.scene}</strong><small title={`${sc.total} shots · ${Math.round(sc.seconds)} s`}>{sc.title || `${sc.total} shots`}</small>
        <span className="dots" title="still · video · voice"><i className={dot(list.filter((s) => s.start).length)} /><i className={dot(list.filter((s) => s.takes.length).length)} /><i className={dot(list.filter((s) => s.steps.voice).length)} /></span></a><button className="scene-details-arrow" aria-label={`Scene ${sc.scene} details`} title="Scene details" onClick={() => setSceneDetails({ scene: sc.scene, title: sc.title || `Scene ${sc.scene}`, description: sc.description || '', note: sc.note || notes.scenes[sc.scene]?.note || '', look: sc.sceneLook || notes.scenes[sc.scene]?.look || '', setting: sc.setting || {} })}><LineIcon name="arrow" /></button></div>;
    })}</aside>
    <main className="board-main">
      {bar}{error && <p className="movie-message">{error}</p>}
      <OnlineJobRecoveryBar desktop={desktop} visible={visible} />
      <div className="board-toolbar">
        <div className="film-search"><LineIcon name="search" size={16} /><input type="search" aria-label="Search your storyboard" placeholder="Search scenes and shots" value={query} onChange={(e) => setQuery(e.target.value)} />{query && <button type="button" aria-label="Clear search" title="Clear search" onClick={() => setQuery('')}>×</button>}</div>
        <div className="board-chips" role="group" aria-label="Show">{FILTERS.map(([id, label]) => <button key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>{label}</button>)}</div>
        {board.cast.length > 0 && (() => { const who = board.cast.find((c) => c.name === person); return <details className="cast-pick" onMouseLeave={(e) => { e.currentTarget.open = false; }}>
          <summary className={who ? 'active' : ''} title="Show one character's shots">{who ? (who.image ? <img src={fileUrl(who.image)} alt="" /> : <span className="cast-dot" style={{ background: colorOf(who.name) }}>{who.name[0]}</span>) : <LineIcon name="people" size={15} />}<span>{who ? who.name : 'Everyone'}</span>{who ? <span role="button" tabIndex={0} className="cast-clear" aria-label={`Stop showing only ${who.name}: show everyone`} title="Show everyone" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setPerson(''); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setPerson(''); } }}><LineIcon name="close" size={12} /></span> : <LineIcon name="arrow" size={12} />}</summary>
          <div className="cast-pick-list" onClick={(e) => { if (e.target.closest('button')) e.currentTarget.closest('details').open = false; }}>
            <div className="cast-pick-head"><b>Show shots with</b><button className="link-button" onClick={() => onGo?.('characters')}>Character profiles <LineIcon name="arrow" size={13} /></button></div>
            <div className="cast-strip" aria-label="Filter shots by character"><button className={person ? '' : 'active'} onClick={() => setPerson('')}><span className="cast-dot all"><LineIcon name="people" size={15} /></span><small>Everyone</small></button>{board.cast.map((c) => <button key={c.key} className={person === c.name ? 'active' : ''} title={`Show ${c.name}'s shots`} onClick={() => setPerson(person === c.name ? '' : c.name)}>
              {c.image ? <img src={fileUrl(c.image)} alt="" /> : <span style={{ background: colorOf(c.name) }}>{c.name[0]}</span>}<small>{c.name}</small></button>)}</div></div></details>; })()}
        {desktop.filmStillsOpen && <button type="button" className="board-stills" title="Pictures saved in this folder go onto their shot cards by themselves: 1.2.png becomes shot 1.2's start frame, 1.2-end.png its end frame." onClick={openStills}><LineIcon name="folder" size={14} /> Stills folder</button>}
        <div className="board-view-controls" role="group" aria-label="Storyboard layout and zoom">
          <button type="button" className={boardLayout === 'strip' ? 'active' : ''} aria-pressed={boardLayout === 'strip'} onClick={() => pickBoardLayout('strip')} title="Horizontal scene filmstrip">Strip</button>
          <button type="button" className={boardLayout === 'grid' ? 'active' : ''} aria-pressed={boardLayout === 'grid'} onClick={() => pickBoardLayout('grid')} title="Multi-row overview grid">Grid</button>
          <span className="board-density-pills" role="group" aria-label="Card zoom">
            {[['sm', 'S', 'Compact overview'], ['md', 'M', 'Standard cards'], ['lg', 'L', 'Large detail']].map(([id, label, title]) => (
              <button key={id} type="button" className={boardDensity === id ? 'active' : ''} aria-pressed={boardDensity === id} onClick={() => pickBoardDensity(id)} title={title}>{label}</button>
            ))}
          </span>
        </div>
        <span className="board-count" title={`${shots.filter((s) => s.start).length} stills`}><b>{done}</b>/{shots.length} clips · <b>{shots.filter((s) => s.start).length}</b> stills</span>
      </div>
      {board.scenes.length > 1 && (
        <nav className="board-scene-minimap" aria-label="Scene overview minimap">
          {board.scenes.map((sc) => {
            const list = sceneShots.get(sc.scene) || [];
            const real = list.filter((s) => !isTextShot(s));
            const clips = real.filter((s) => s.picked).length;
            const pct = real.length ? Math.round((clips / real.length) * 100) : 0;
            const visibleCount = (visibleSceneShots.get(sc.scene) || []).length;
            return (
              <button
                key={`mini-${sc.scene}`}
                type="button"
                className={`board-mini-pill${visibleCount ? '' : ' dim'}${pct === 100 && real.length ? ' done' : ''}`}
                title={`Jump to Scene ${sc.scene}${sc.title ? `: ${sc.title}` : ''} (${clips}/${real.length} clips)`}
                onClick={() => document.getElementById(`scene-${sc.scene}`)?.scrollIntoView({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 'auto' : 'smooth' })}
              >
                <b>{sc.scene}</b>
                <span>{real.length}</span>
                <i aria-hidden="true"><b style={{ width: `${pct}%` }} /></i>
              </button>
            );
          })}
        </nav>
      )}
      {desktop.filmSceneRun && <RemakeList board={board} running={!!filmRun || !!overnight?.active} onOpen={setOpen} onRemake={remakeAll} />}
      {desktop.filmBoardUpdateDetails && <StoryChanges board={board} onOpen={setOpen} saveDetails={saveDetails} />}
      <PreflightBanner board={preflightBoard} onOpenShot={setOpen} />
      <StillsNotices items={(stills || []).filter((n) => samePlace(n.root, board.root))} onClose={(id) => setStills((now) => (now || []).filter((n) => n.id !== id))} onUndo={undoStill} />
      {(() => { const note = jobs && fitNotice(board, jobs, { account: accountOpen, falKey }); return note && <div className="film-fit-notice" role="status"><span>{note.text}</span>{fitButtons(note.choices)}</div>; })()}
      {(() => { const live = (nightRunning && paused && (pauseWaiting ? 'Paused. Nothing is being made now.' : `Pausing after this step. ${filmRun}`)) || filmRun || picturesStatus || (exporting && 'Finishing the film…') || (resumeIn && `Carrying on in ${resumeIn} s…`) || (overnight?.active && 'Making it overnight…'); const nextLine = filmPlan(board).stage === 'done' ? 'Every shot has its clip. Finish the film, or make a vertical cut.' : (board.cast.some((c) => !c.image) || board.scenes.some((sc) => !sc.pictures?.length)) && !picturesHidden[board.root] ? 'Next: pictures of your characters and places' : 'Make frames, voices and videos, overnight or now';
        return <details className={`board-panels${live ? ' live' : ''}`} open={panelsOpen} onToggle={(e) => { const o = e.currentTarget.open; setPanelsOpen(o); try { localStorage.setItem('flows-board-panels', o ? '1' : ''); } catch { /* fine */ } }}>
        <summary><span className="board-panels-icon"><LineIcon name={live ? 'play' : 'film'} size={15} /></span><span className="board-panels-title"><b>Make and finish</b><small>{live || nextLine}</small></span>{live && !paused && <span className="music-spinner" aria-hidden="true" />}{nightRunning && <span className="night-controls">{paused ? <button className="primary" onClick={(e) => { e.preventDefault(); e.stopPropagation(); carryOn(); }}><LineIcon name="play" size={13} /> Carry on</button> : <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); pauseNight(); }}>Pause</button>}<button onClick={(e) => { e.preventDefault(); e.stopPropagation(); setAskStop(true); setPanelsOpen(true); }}>Stop</button></span>}<span className="board-panels-more">{panelsOpen ? 'Hide' : 'Show'}<LineIcon name="arrow" size={13} /></span></summary>
        <div className="board-panels-body">
      {desktop.filmBoardUpdateDetails && <RecipeStops board={board} saveDetails={saveDetails} />}
        {desktop.filmOvernightSet && board.shots.length > 0 && <OvernightPanel pcCheck={desktop.pcCheck || null} board={board} report={overnight?.report} active={!!overnight?.active} running={nightRunning} busy={!!filmRun && !nightRunning} status={filmRun} resumeIn={resumeIn} reopen={reopen} setReopen={setReopen} held={stopBefore(board, 'overnight')} stoppedEarly={stoppedEarly && !!overnight?.active} paused={paused} waiting={pauseWaiting} askStop={askStop} setAskStop={setAskStop}
          onStart={() => overnightRun()} onCarryOnNight={() => overnightRun({ ...(overnight?.report || {}), startedAt: overnight?.report?.startedAt || new Date().toISOString() })} onPause={pauseNight} onCarryOn={carryOn} onStop={() => { setAskStop(false); stopNight(); }}
          onDontCarryOn={() => { setResumeIn(0); setStoppedEarly(false); desktop.filmOvernightSet({ active: false, report: overnight?.report || {} }); setOvernight({ ...overnight, active: false }); }} />}
        {desktop.filmSceneRun && (() => {
        const waitingForPictures = !picturesHidden[board.root] && desktop.filmPicturesRun && (picturesStatus || board.cast.some((c) => !c.image) || board.scenes.some((s) => !s.pictures?.length));
        if (waitingForPictures && !filmRun) return null;
        if (nightRunning) return null; // the overnight box says what is being made
        const plan = filmPlan(board);
        if (plan.stage === 'done' && !filmRun) return null;
        const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
        const frames = plan.steps.filter((s) => s.phase === 'frames').length; const voices = plan.steps.filter((s) => s.phase === 'voice').length;
        const title = plan.stage === 'frames' ? 'Next: all the frames and voices' : 'Next: all the videos';
        const text = plan.stage === 'frames' ? `${[frames && `${count(frames, 'shot')} ${frames === 1 ? 'needs' : 'need'} frames`, voices && `${count(voices, 'shot')} ${voices === 1 ? 'needs' : 'need'} a voice`].filter(Boolean).join(' and ')}. Roughly ${aboutTime(plan.minutes).replace('about ', '')} on a mid-range graphics card (varies by your hardware or online provider; redrawn frames add time). It stops afterwards so you can check them before the slow part.` : plan.steps.length ? `${count(plan.steps.length, 'video')} to make, one at a time. Roughly ${aboutTime(plan.minutes).replace('about ', '')} on a mid-range graphics card (varies by your hardware or online provider). You can stop and carry on later.` : 'Only the shots below are left, and they need you first.';
        return <section className="film-next" aria-label="Make the whole film"><div><strong>{title}</strong><p className="hint">{filmRun || text}</p>{!filmRun && plan.waiting.map((w) => <p key={w.number} className="hint">Shot {w.number} {w.why}.</p>)}{videoMemory && !filmRun && <RunMemory read={desktop.pcCheck} onLow={setVideoLow} onRead={(check) => { if (!check?.ask) { setVideoMemory(false); setMemoryOk(check?.line || ''); runFilm(); } }} />}{filmRun && memoryOk && <p className="hint run-memory-ok">Memory: {memoryOk}</p>}</div><div className="movie-actions">{filmRun ? <button onClick={() => { filmStopped.current = true; desktop.filmSceneStop(); }}>Stop</button> : plan.steps.length > 0 && (videoMemory ? <><button onClick={() => setVideoMemory(false)}>Cancel</button><button className="primary" disabled={!videoLow} onClick={() => { setVideoMemory(false); runFilm(); }}><LineIcon name="play" /> {videoLow ? 'Start anyway' : 'Checking…'}</button></> : <button className="primary" disabled={!!stopBefore(board, plan.stage)} title={stopBefore(board, plan.stage)} onClick={() => (plan.stage !== 'frames' && desktop.pcCheck ? setVideoMemory(true) : runFilm())}><LineIcon name="play" /> {plan.stage === 'frames' ? 'Make frames and voices' : 'Make all the videos'}</button>)}</div></section>;
      })()}
        {desktop.filmExport && board.shots.some((s) => s.picked) && (() => { const left = board.shots.filter((s) => !s.picked && !isEditOnly(s)).length; return <section className="film-next film-export" aria-label="Finish the film"><div><strong>Finish the film</strong><p className="hint">{exporting ? 'Joining your clips. This takes a minute or two…' : left ? `Joins the clips made so far. ${left} ${left === 1 ? 'shot has' : 'shots have'} no clip yet and will be left out.` : 'Joins every clip into one video, ready to share.'}</p>
        {desktop.filmTimelineExport && <p className="hint"><button disabled={exporting} onClick={runTimeline}>Files for Resolve or Premiere</button> {timeline && <span role="status">Saved {timeline.clips} clips as FCPXML and OTIO for Resolve, and EDL for Premiere.{timeline.missing.length ? ` Left out: shots ${timeline.missing.join(', ')}.` : ''} <button onClick={() => openFile(timeline.fcpxml.replace(/[\\/][^\\/]+$/, ''))}>Open the folder</button></span>}</p>}<div className="film-export-options"><label><input type="checkbox" checked={exportSubtitles} disabled={exporting} onChange={(e) => setExportSubtitles(e.target.checked)} /> Subtitles</label><button disabled={exporting} onClick={async () => { const file = await desktop.filmBoardPickMedia('audio'); if (file) setExportMusic(file); }}>{exportMusic ? `Music: ${exportMusic.split(/[\\/]/).pop()}` : 'Add music'}</button>{exportMusic && <button disabled={exporting} onClick={() => setExportMusic('')}>No music</button>}</div>
        {exported && <p role="status">Finished{exported.vertical ? ' (vertical)' : ''}: {Math.round(exported.seconds)} seconds from {exported.clips} clips.{exported.missing.length ? ` Left out: shots ${exported.missing.join(', ')}.` : ''} <button onClick={() => openFile(exported.file)}>Open the film</button></p>}</div><div className="movie-actions"><button disabled={exporting} title={board.shape === 'tall' ? 'A 1080x1920 cut for Shorts and Reels: this film is already tall, so nothing is cut off' : 'A 1080x1920 cut for Shorts and Reels, filled from the centre of each clip'} onClick={() => runExport(true)}>Vertical for Shorts</button><button className="primary" disabled={exporting} onClick={() => runExport()}><LineIcon name="check" /> {exporting ? 'Finishing…' : 'Finish the film'}</button></div></section>; })()}
        {(() => { const people = board.cast.filter((c) => !c.image); const scenesLeft = board.scenes.filter((s) => !s.pictures?.length); const hidden = picturesHidden[board.root]; if (!desktop.filmPicturesRun || hidden || nightRunning || (!people.length && !scenesLeft.length && !picturesStatus)) return null; return <section className="film-next" aria-label="Next step"><div><strong>Next: pictures of your characters and places</strong>{picturesLive && <RunBar value={picturesLive.overall} label="All the pictures" />}<p className="hint">{picturesStatus || `So every shot matches. ${people.length} ${people.length === 1 ? 'character needs' : 'characters need'} a picture, and ${scenesLeft.length} ${scenesLeft.length === 1 ? 'scene needs' : 'scenes need'} a place. They're made one at a time, about a minute each.`}</p></div><div className="movie-actions">{picturesStatus ? <button onClick={() => desktop.filmSceneStop()}>Stop</button> : <><button onClick={() => setPicturesHidden((h) => ({ ...h, [board.root]: true }))}>Not now</button><button className="primary" onClick={() => makePictures()}>Make the pictures</button></>}</div></section>; })()}{desktop.filmBoardUpdateDetails && <section className="film-makers" aria-label="What this film is made with"><strong>Made with</strong>
        {[['image', 'Pictures'], ['video', 'Videos']].map(([key, label]) => { const options = accountOpen ? [...MAKERS[key], { value: 'flows-online', label: 'AnythingO Studio online (uses your credits)' }] : MAKERS[key]; const active = options.find((m) => m.value === board.makers?.[key]) || options[0]; return <label className="film-maker" key={key}>{label}<Picklist aria-label={`${label} made with`} value={active.value} onChange={(e) => saveDetails({ makers: { [key]: e.target.value } }, true)}>{options.map((m) => { const keyed = providers.some((x) => x.id === m.provider && x.hasKey && x.installed !== false && x.enabled !== false); const usable = !m.provider || (m.provider === 'fal' && keyed); return <option key={m.value} value={m.value} disabled={!usable}>{m.label}{m.value === active.value ? ' · Active' : !m.provider ? ' · Available' : usable ? ' · Your fal key, you pay fal' : keyed ? ' · Key added, not connected yet' : ' · Add your key in Plugins'}</option>; })}</Picklist></label>; })}
        <label className="film-maker">Shape<Picklist aria-label="Film shape" value={board.shape === 'tall' ? 'tall' : 'wide'} onChange={(e) => saveDetails({ shape: e.target.value }, true)}><option value="wide">Wide 16:9: films and YouTube (the usual)</option><option value="tall">Tall 9:16: Shorts, Reels, vertical music videos</option></Picklist>{board.shape === 'tall' && <small className="hint film-shape-note">{shapeNote(board.makers)}</small>}</label>
        <label className="film-maker">Picture size<Picklist aria-label="Picture size" value={board.makers?.pictures === 'fast' ? 'fast' : 'best'} onChange={(e) => saveDetails({ makers: { pictures: e.target.value } }, true)}><option value="best">Best: 1536, sharper faces (the usual)</option><option value="fast">Fast: 1024, quicker frames for a first look</option></Picklist></label>
        {/* #257: which frames Studio draws. Studio's own end frames are drawn only when asked, and never for MiniMax H3. */}
        {/* Build order item 3: smooth slow motion for every shot that has none of its own, whatever makes it. */}
        <label className="film-maker">Slow motion<Picklist aria-label="Slow motion for the film" value={String(Number(board.makers?.slow) > 1 ? Number(board.makers.slow) : 1)} onChange={(e) => saveDetails({ makers: { slow: e.target.value } }, true)}>{SLOW_CHOICES.map((c) => <option key={c.value} value={String(c.value)}>{c.value === 1 ? 'Normal speed (the usual)' : c.label}</option>)}</Picklist><small className="hint">Each shot can choose its own on its card. Talking shots keep normal speed.</small></label>
        {desktop.narrators && <label className="film-maker">Narrator<NarratorPick label="Narrator for the film" narrators={narrators} story={[board.title, board.description, ...board.scenes.map((x) => `${x.title || ''}. ${x.description || ''}`)].filter(Boolean).join('. ')} value={board.makers?.narrator || ''} empty="Choose when narrating" onChange={(narrator) => saveDetails({ makers: { narrator } }, true)} /></label>}
        <label className="film-maker">Frames Studio draws<Picklist aria-label="Frames Studio draws" value={frameRule(board)} onChange={(e) => saveDetails({ makers: { frames: e.target.value } }, true)}>{Object.entries(FRAME_RULES).map(([value, label]) => <option key={value || 'auto'} value={value}>{label}</option>)}</Picklist></label>
        <div className="film-h3"><label className="film-overnight-reopen"><input type="checkbox" checked={h3Switched || h3Ask} onChange={(e) => { if (e.target.checked) { if (h3Agreed) h3TurnOn(); else setH3Ask(true); } else { setH3Ask(false); saveDetails({ makers: { h3: '' } }, true); } }} /> Make character shots from their sheets with MiniMax H3</label>
          {h3Ask && !h3Switched && <H3LicenceAsk onCancel={() => setH3Ask(false)} onAgree={() => h3TurnOn(true)} />}
          <small className="hint">Free on this PC, about a minute a shot, and no frames to draw, so no extra arms or changed faces. Auto uses it for close, indoor and character shots, and for shots with nobody in them (made from the shot's picture); rain, storms and heights stay on Wan. Each shot can be changed on its card. {SHEET_LICENCE}</small>
          {h3Switched && h3Drive && <p className="movie-message" role="alert">{h3Drive}</p>}</div>
        <FilmCost board={board} desktop={desktop} accountOpen={accountOpen} saveDetails={saveDetails} />
        {jobs && (() => { const missing = jobs.jobs.filter((j) => j.state === 'missing').length; const unknown = jobs.jobs.filter((j) => j.state === 'unknown').length; const WORD = { ready: 'Ready', missing: 'Missing', unknown: 'Not checked', wontfit: "Won't fit this PC" };
          return <details className={`film-jobs${missing || jobs.jobs.some((j) => j.state === 'wontfit') ? ' has-missing' : ''}`} onToggle={(e) => { if (e.currentTarget.open && !pcInfo && desktop.pcCheck) desktop.pcCheck().then((c) => setPcInfo(c?.pc || '')).catch(() => {}); }}><summary>Models for each job: {jobs.jobs.some((j) => j.state === 'wontfit') ? `${jobs.jobs.filter((j) => j.state === 'wontfit').length} ${jobs.jobs.some((j) => j.state === 'wontfit' && j.word) ? 'to make online or on a rented GPU' : "won't fit this PC"}${missing ? `, ${missing} missing` : ''}` : missing ? `${missing} missing` : unknown ? `${jobs.jobs.length - unknown} ready, ${unknown} not checked` : 'all ready'}</summary>{pcInfo && <p className="hint film-pc">{pcInfo}</p>}<ul>{jobs.jobs.map((j) => <li key={j.key}><span className="job-name">{j.job}</span><span className="job-model">{j.model}</span><span className={`job-state ${j.state}`}>{j.word || WORD[j.state]}</span>{j.detail && <small>{j.detail}</small>}{j.fit && <small className="job-fit">{j.fit}</small>}{fitButtons(fitChoices(j, { makers: board.makers || {}, account: accountOpen, falKey }))}</li>)}</ul><div className="movie-actions"><button disabled={!!jobsBusy} onClick={checkJobs}>{jobsBusy || 'Check again'}</button>{missing > 0 && <button className="primary" onClick={() => window.dispatchEvent(new Event('flows-open-plugins'))}>Open AI models and keys</button>}</div></details>; })()}
        </section>}
        </div></details>; })()}
      {board.scenes.map((sc) => {
        const list = visibleSceneShots.get(sc.scene) || [];
        if (!list.length && (query || person || filter !== 'all')) return null;
        return <section key={sc.scene} id={`scene-${sc.scene}`} className={`board-scene${dropScene === sc.scene ? ' shot-drop-target' : ''}`} onDragOver={e => { if (e.dataTransfer.types.includes('application/x-flows-shot')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropScene(sc.scene); } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDropScene(''); }} onDrop={e => { e.preventDefault(); setDropScene(''); const id = e.dataTransfer.getData('application/x-flows-shot'); if (id) moveShotToScene(id, sc.scene); }}>
          <div className="scene-head"><span className="scene-number">{sc.scene}</span><div><strong>Scene {sc.scene}{sc.title ? ` · ${sc.title}` : ''}</strong><small>{(() => { const real = list.filter((s) => !isTextShot(s)); const clips = real.filter((s) => s.picked).length; const voice = real.filter((s) => !s.picked && needsVoice(s) && !s.audio?.length).length; const redo = list.filter((s) => s.mark === 'REDO').length; return [`${clips} of ${real.length} clips made`, `${Math.round(sc.seconds)} s`, voice && `${voice} ${voice === 1 ? 'needs' : 'need'} voice`, redo && `${redo} redo`].filter(Boolean).join(' · '); })()}</small>{(() => { const real = list.filter((s) => !isTextShot(s)); const clips = real.filter((s) => s.picked).length; return real.length > 0 && <i className={`scene-progress${clips === real.length ? ' full' : ''}`} role="progressbar" aria-label="Clips made" aria-valuemin={0} aria-valuemax={real.length} aria-valuenow={clips}><b style={{ width: `${(clips / real.length) * 100}%` }} /></i>; })()}</div>
              {desktop.filmStudioOpen && onOpen3D && <button className="scene-open-3d" type="button" disabled={!!openingScene}
                onClick={() => openSceneInStudio(sc)}><LineIcon name="cube" size={16} />
                {openingScene === sc.scene ? 'Opening 3D scene…' : sc.studioId ? 'Open in 3D' : 'Create 3D scene'}
              </button>}
              {desktop.filmSceneRun && <div className="scene-make">{(() => {
                const running = list.some((s) => shotRuns[s.id]);
                const toMake = list.filter((s) => !isTextShot(s) && !needsVoice(s) && !s.picked);
                const lacking = list.filter(lacksFrames);
                const hasClips = list.some((s) => s.picked);
                const shots = (n) => `${n} ${n === 1 ? 'shot' : 'shots'}`;
                const combine = (primary) => <button className={primary ? 'primary' : ''} disabled={!hasClips} title="Join this scene's finished clips, in order, into one video" onClick={() => combineScene(sc.scene)}>Combine clips</button>;
                const combineIsNext = !running && !lacking.length && !toMake.length && hasClips;
                return <>
                  {running && <button onClick={() => desktop.filmSceneStop()}>Stop</button>}
                  {!running && lacking.length > 0 && <button className="primary" title={`Makes the missing frames for shots ${lacking.map((s) => s.number).join(', ')}, one at a time. It makes no videos.`} onClick={() => lacking.forEach((s) => makeShot(s, 'frames'))}>Make frames for {shots(lacking.length)}</button>}
                  {!running && toMake.length > 0 && <button className={lacking.length ? '' : 'primary'} disabled={lacking.length > 0} title={lacking.length ? 'Make the missing frames first' : `Makes the videos for shots ${toMake.map((s) => s.number).join(', ')}, one after another. Talking shots wait for their voice.`} onClick={() => toMake.forEach((s) => makeShot(s))}><LineIcon name="play" /> Make {shots(toMake.length)}</button>}
                  {combineIsNext && combine(true)}
                  <details className="scene-more" onMouseLeave={(e) => { e.currentTarget.open = false; }}><summary>More <span aria-hidden="true">▾</span></summary><div className="scene-more-list" onClick={(e) => { e.currentTarget.closest('details').open = false; }}>{!combineIsNext && combine(false)}<button title="See this scene's flow, one card per shot" onClick={async () => { try { window.dispatchEvent(new CustomEvent('flows-open-flow', { detail: await desktop.filmSceneFlow(sc.scene) })); } catch (e) { setError(clean(e)); } }}>See its flow</button></div></details>
                </>; })()}</div>}
            </div>
          <div className="filmstrip">{list.map((s) => <button key={s.id} data-shot-id={s.id} className={`shot-tile${open === s.id ? ' active' : ''}`} draggable onDragOver={e => { if (e.dataTransfer.types.includes('application/x-flows-shot')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; } else if (e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes('application/x-flows-scene')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={e => { e.preventDefault(); e.stopPropagation(); setDropScene(''); const id = e.dataTransfer.getData('application/x-flows-shot'); if (id) { const after = e.clientX > e.currentTarget.getBoundingClientRect().left + e.currentTarget.getBoundingClientRect().width / 2; const next = list[list.findIndex(x => x.id === s.id) + 1]; moveShotToScene(id, sc.scene, after ? next?.id : s.id); } else if (e.dataTransfer.files?.length) { dropShotMedia(s, e.dataTransfer.files); } }} onDragStart={e => { e.dataTransfer.setData('application/x-flows-shot', s.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDropScene('')} title="Drag to reorder, move to another scene, or drop a picture or video here" onClick={() => setOpen(s.id)}>
            <div className="board-frame">{thumb(s)}<TileClip file={s.picked || s.takes[0]?.file} /><span className={`board-stage ${s.stage}`}>{STAGE[s.stage]}</span>{s.mark && <span className={`shot-mark ${s.mark.toLowerCase()}`}>{s.mark}</span>}{!s.mark && s.remake && <span className="shot-mark redo" title={s.remake.why}>Re-make</span>}{!s.mark && !s.remake && s.stale && <span className="shot-mark todo" title={staleWords(s.stale)}>Story changed</span>}{desktop.filmSceneRun && !isTextShot(s) && !s.picked && !shotRuns[s.id] && <span className="shot-play waits" title={needsVoice(s) ? (s.audio?.length ? 'Its voice is ready, so it can have its talking video' : 'Someone speaks in this shot, so it needs its voice first') : 'How many frames this shot has. A video needs at least 2.'}>{needsVoice(s) ? (s.audio?.length ? 'Voice ready' : 'Needs voice') : `${framesIn(s)} ${framesIn(s) === 1 ? 'frame' : 'frames'}`}</span>}{shotRuns[s.id] && <span className="shot-making" role="status">{shotRuns[s.id]}{typeof shotPercent[s.id] === 'number' && <RunBar value={shotPercent[s.id]} label={`Shot ${s.number}`} />}</span>}</div>
            <div className="shot-tile-text"><strong>Shot {s.number.split('.').pop()}</strong><span>{s.title}</span>{s.picked && <small className="chosen-video" title={s.picked}>Video: {s.takes.find(t => t.file === s.picked)?.name || s.picked.split(/[\\/]/).pop()}</small>}
              <small>{s.takes.length > 0 && `${s.takes.length} take${s.takes.length > 1 ? 's' : ''} · `}{s.duration && `${s.duration}s`}{s.lines.length > 0 && ' · talks'}{s.note && ' · note'}</small></div></button>)}<button className="shot-add-tile" aria-label={`Add shot to scene ${sc.scene}`} title="Add shot" onClick={() => setShotDraft({ scene: sc.scene, title: '', action: '', start: '', video: '' })}><LineIcon name="plus" size={28} /><span>Add shot</span></button></div>
        </section>;
      })}
      {!shown.length && <p className="movie-empty">{shots.length ? 'No shots match.' : 'No shot cards found in 01-story/shots.'}</p>}
      {board.problems.length > 0 && <details className="movie-card"><summary>{board.problems.length} shot card(s) could not be read</summary><ul>{board.problems.map((p) => <li key={p}>{p}</li>)}</ul></details>}
    </main>
    {drawer}{detailsDialog}{animaticModal}
  </div>;
}

/** #170: free memory before a video run and the big programs holding it. Studio only names them; it never closes one. The
 * limit ("Ask below N GB free") is kept for all of Studio and applied here without reading the PC again. */
const RAM_KEY = 'flows-ram-min';
const savedRamMin = () => { try { return Number(localStorage.getItem(RAM_KEY)) || RAM_MIN_GB; } catch { return RAM_MIN_GB; } };
export function RunMemory({ read, onLow, onRead }) {
  const [raw, setRaw] = useState(null); const [failed, setFailed] = useState(false); const [min, setMin] = useState(savedRamMin);
  useEffect(() => { let live = true; read(savedRamMin()).then((c) => { if (!live) return; setRaw(c?.raw || null); onRead?.(c?.raw ? memoryCheck({ ...c.raw, minFreeGb: savedRamMin() }) : null); }).catch(() => { if (live) { setFailed(true); onRead?.(null); } }); return () => { live = false; }; }, [read]); // eslint-disable-line react-hooks/exhaustive-deps -- read once per box
  const check = raw ? memoryCheck({ ...raw, minFreeGb: min }) : null;
  useEffect(() => { onLow?.(!!check?.ask); }, [check?.ask, onLow]);
  if (failed) return null;
  if (!check) return <p className="hint run-memory" role="status">Checking free memory…</p>;
  return <div className={`run-memory${check.ask ? ' low' : ''}`} role={check.ask ? 'alert' : 'status'}>
    <p><b>Memory:</b> {check.line}</p>
    {check.warnings.map((w) => <p key={w} className="run-memory-warn">{w}</p>)}
    <label className="run-memory-min">Ask below <input type="number" min="4" max="128" step="1" value={min} onChange={(e) => { const v = Math.max(4, Math.min(128, Math.round(Number(e.target.value)) || RAM_MIN_GB)); setMin(v); try { localStorage.setItem(RAM_KEY, String(v)); } catch { /* this session only */ } }} /> GB free</label>
  </div>;
}

/** Make it overnight. The button asks first, with what will happen and what to leave alone, so it never starts by a slip of the
 * mouse; while it runs it says the same, with Pause (after the step being made) and Stop (asked once). */
function OvernightPanel({ pcCheck = null, board, report, active, running, busy, status, resumeIn, reopen, setReopen, held, stoppedEarly, paused, waiting, askStop, setAskStop, onStart, onCarryOnNight, onPause, onCarryOn, onStop, onDontCarryOn }) {
  const [asking, setAsking] = useState(false);
  const [memoryLow, setMemoryLow] = useState(false);
  const lines = reportLines(report);
  const done = filmPlan(board).stage === 'done';
  const cost = asking ? costSentence(estimateCost(board, board.makers || {})) : '';
  const leaveAlone = <ul className="night-rules">
    <li>Leave Studio open and the PC switched on. It keeps the PC awake, and if Windows restarts it carries on by itself.</li>
    <li>Don't use the graphics card for anything else: no games, no other ComfyUI jobs. ComfyUI must stay running.</li>
    <li>Pause lets the step it's on finish, then waits. Stop ends it now. Both keep everything already made, and the same button carries on from there.</li>
    <li>In the morning the report is here, and any shot that went wrong is on the re-make list with its reason.</li>
  </ul>;
  let text;
  if (resumeIn) text = `Carrying on from where it stopped in ${resumeIn} seconds…`;
  else if (stoppedEarly && !running) text = 'The last night\'s run stopped before the end: Studio was closed or the PC restarted. Everything it made is kept. Carry on from where it stopped?';
  else if (running) text = paused ? (waiting ? 'Paused. Nothing is being made now. Carry on when you want it to go on.' : `Pausing after this step. ${status}`) : status;
  else if (busy) text = status;
  else if (done) text = 'Every shot has its clip.';
  else text = 'One button, then go to sleep. It makes the pictures, then every first frame, checks each frame for extra people and wrong eyes, then the later frames, voices and videos, with nobody there. In the morning it tells you what went wrong, and the re-make list has the rest.';
  let actions = null;
  if (resumeIn) actions = <button onClick={onDontCarryOn}>Don't carry on</button>;
  else if (stoppedEarly && !running) actions = <><button onClick={onDontCarryOn}>Leave it</button><button className="primary" onClick={onCarryOnNight}><LineIcon name="play" /> Carry on</button></>;
  else if (running && askStop) actions = <><button onClick={() => setAskStop(false)}>Keep going</button><button className="night-stop" onClick={onStop}>Stop now</button></>;
  else if (running) actions = <>{paused ? <button className="primary" onClick={onCarryOn}><LineIcon name="play" /> Carry on</button> : <button onClick={onPause}>Pause</button>}<button onClick={() => setAskStop(true)}>Stop</button></>;
  else if (asking) actions = <><button onClick={() => setAsking(false)}>Cancel</button><button className="primary" onClick={() => { setAsking(false); onStart(); }}><LineIcon name="play" /> {memoryLow ? 'Start anyway' : 'Start the night'}</button></>;
  else if (!busy && !done) actions = <button className="primary" disabled={!!held} title={held} onClick={() => setAsking(true)}><LineIcon name="play" /> Make it overnight</button>;
  return <section className={`film-next film-overnight${asking || running ? ' asking' : ''}`} aria-label="Make it overnight"><div>
    <strong>{asking ? 'Start making it overnight?' : running && askStop ? 'Stop the night now?' : 'Make it overnight'}</strong>
    <p className="hint" role={running ? 'status' : undefined}>{running && askStop ? `${waiting ? 'Nothing is being made right now, so nothing is lost.' : 'The step being made now is lost; everything finished before it stays.'} Make it overnight carries on from there later.` : asking ? `It makes everything that's left, one step after another, for hours. ${cost}` : text}</p>
    {(asking || (running && !askStop)) && leaveAlone}
    {asking && pcCheck && <RunMemory read={pcCheck} onLow={setMemoryLow} />}
    {asking && <label className="film-overnight-reopen"><input type="checkbox" checked={reopen} onChange={(e) => setReopen(e.target.checked)} /> Open Studio by itself after a restart, during this run only</label>}
    {!active && !running && !asking && lines.length > 0 && <details open className="film-overnight-report"><summary>Last night's report</summary><ul>{lines.map((line, i) => <li key={i}>{line}</li>)}</ul></details>}
  </div><div className="movie-actions">{actions}</div></section>;
}

/** What's left will cost, every model's price with the day it was read, and what Auto would pick for each step. */
export function FilmCost({ board, desktop, accountOpen, saveDetails }) {
  const [jobs, setJobs] = useState(null);
  const makers = board.makers || {};
  const auto = makers.image === 'auto' || makers.video === 'auto';
  useEffect(() => { if (!auto) return undefined; let live = true; desktop.filmJobsCheck?.().then((check) => { if (live) setJobs(jobStates(check)); }).catch(() => { if (live) setJobs({}); }); return () => { live = false; }; }, [auto, desktop]);
  const plan = auto ? autoPlan({ jobs: jobs || {}, account: !!accountOpen, allowPaid: makers.autoPaid === 'yes' }) : null;
  const picks = plan ? Object.fromEntries([makers.image === 'auto' && ['picture', plan.byStep.picture], makers.video === 'auto' && ['video', plan.byStep.video]].filter((pair) => pair && pair[1].id)) : undefined;
  const scenes = board.scenes.map((s) => ({ scene: s.scene, cost: estimateCost(board, makers, { scene: s.scene, picks }) })).filter((s) => s.cost.work.shots);
  const [compareScene, setCompareScene] = useState('');
  const plans = comparePlans(board, { scene: compareScene || undefined });
  const planRows = (rows) => rows.map((p) => <tr key={p.id}><td>{p.name}<small>{p.connected ? p.where : `${p.where}, not connected yet`}</small></td><td>{p.likely === null ? 'Price not confirmed' : p.likely === 0 ? 'Free' : `About ${usdText(p.likely)}`}{p.realLikely !== null && p.likely > 0 && <small>{usdText(p.realLikely)} at the real price</small>}<small>{p.text}</small></td></tr>);
  const [paid, setPaid] = useState(null);
  const lookPaid = (e) => { if (e.target.open) desktop.filmGenerations?.().then(setPaid).catch(() => {}); };
  return <div className="film-cost">
    <p className="hint" role="status"><strong>Cost of what's left: </strong>{costSentence(estimateCost(board, makers, { picks }))}</p>
    {scenes.length > 0 && <details><summary>Cost of each scene</summary><ul>{scenes.map(({ scene, cost }) => <li key={scene}><strong>Scene {scene}:</strong> {costSentence(cost)}<small>{cost.lines.join('. ')}</small></li>)}</ul></details>}
    <details><summary>Compare models</summary><label className="film-compare-scene">Price<Picklist aria-label="Scene to price" value={compareScene} onChange={(e) => setCompareScene(e.target.value)}><option value="">The whole film</option>{board.scenes.map((s) => <option key={s.scene} value={s.scene}>Scene {s.scene}</option>)}</Picklist></label><p className="hint">{plans.pictures} {plans.pictures === 1 ? 'picture' : 'pictures'} and {plans.clips} {plans.clips === 1 ? 'clip' : 'clips'} left, at {plans.tries} tries per kept shot. Lip sync and voices stay on this PC.</p><table className="film-prices"><tbody><tr><th colSpan="2">Pictures</th></tr>{planRows(plans.image)}<tr><th colSpan="2">Videos</th></tr>{planRows(plans.video)}</tbody></table></details>
    <details onToggle={lookPaid}><summary>What was made, and who paid</summary>{!paid?.rows.length ? <p className="hint">Nothing has been made since this was added.</p> : <><ul>{paid.totals.map((t) => <li key={t.paid_by}><strong>{t.paid_by}:</strong> {t.count} {t.count === 1 ? 'file' : 'files'}{t.usd > 0 ? `, ${usdText(t.usd)}` : ''}</li>)}</ul><table className="film-prices"><tbody>{paid.rows.slice(0, 50).map((row, i) => <tr key={`${row.file}${i}`}><td>{row.shot ? `Shot ${row.shot}` : `Scene ${row.scene}`}<small>{row.file.split(/[\\/]/).pop()}</small></td><td>{row.model}<small>{row.paid_by}</small></td></tr>)}</tbody></table></>}</details>
    {plan && <details open><summary>What Auto picks</summary><ul>{plan.rows.map((row) => <li key={row.step}><strong>{row.label}:</strong> {row.name || 'Nothing yet'}<small>{row.why}</small></li>)}{shotRoutes(board).map((group) => <li key={group.route}><strong>{group.label}{group.model ? ` (${group.model})` : ''}:</strong> {group.shots.length === 1 ? 'shot' : 'shots'} {group.shots.map((n, i) => <span key={n} tabIndex={group.why?.[n] ? 0 : undefined} title={group.why?.[n] || ''}>{i ? ', ' : ''}{n}</span>)}</li>)}</ul>
      <label className="film-overnight-reopen"><input type="checkbox" checked={makers.autoPaid === 'yes'} onChange={(e) => saveDetails({ makers: { autoPaid: e.target.checked ? 'yes' : '' } }, true)} /> Let Auto spend my credits when nothing free can do a step</label></details>}
    <details><summary>Prices of all models</summary><table className="film-prices"><tbody>{MODEL_PROFILES.map((p) => <tr key={p.id}><td>{p.name}<small>{p.where}{p.runs ? '' : ', not connected yet'}</small></td><td>{priceText(p)}{p.price.note && <small>{p.price.note}</small>}</td></tr>)}</tbody></table><p className="hint">Each price shows the day we read it on the company's page. Prices change, so check that page before a big run. These are estimates, not your bill.</p></details>
  </div>;
}
/** Every shot to make again, each with its reason, and one button for all of them. One slim bar, folded by default. */
function RemakeList({ board, running, onOpen, onRemake }) {
  const [open, setOpen] = useState(false);
  const items = remakeItems(board);
  const rows = filmPlanProblems(board);
  const plan = rows.map((row) => ({ ...row, problems: row.problems.filter((p) => !p.fixed) })).filter((row) => row.problems.length);
  const fixed = rows.filter((row) => row.problems.some((p) => p.fixed)).length;
  if (!items.length && !plan.length) return null;
  const title = items.length ? `Re-make list: ${items.length} ${items.length === 1 ? 'shot' : 'shots'}` : 'Check the plan';
  const line = items.length ? `Shot ${items[0].number}: ${items[0].why}` : `${plan.length} ${plan.length === 1 ? 'shot needs' : 'shots need'} a look at the plan`;
  return <details className="board-panels remake-bar" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary><span className="board-panels-icon"><LineIcon name="refresh" size={15} /></span><span className="board-panels-title"><b>{title}</b><small>{line}</small></span>
      {items.length > 0 && <button className="primary" disabled={running} title={running ? 'Studio is making something. Wait for it to finish.' : 'Takes off what failed and makes it again: frames first, then the videos'} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onRemake(); }}>Re-make {items.length === 1 ? 'it' : `all ${items.length}`}</button>}
      <span className="board-panels-more">{open ? 'Hide' : 'Show'}<LineIcon name="arrow" size={13} /></span></summary>
    {open && <div className="remake-body">
      {items.length > 0 && <ul>{items.map((item) => <li key={item.id}><button className="link-button" onClick={() => onOpen(item.id)}>Shot {item.number}</button> <span className="remake-what">{item.what === 'frames' ? 'frames and video' : 'video'}</span> {item.why}</li>)}</ul>}
      {plan.length > 0 && <><h6>Check the plan{fixed ? <small> · {fixed} more {fixed === 1 ? 'was' : 'were'} fixed by itself</small> : null}</h6><ul>{plan.map((row) => <li key={row.id}><button className="link-button" onClick={() => onOpen(row.id)}>Shot {row.number}</button> {row.problems.map((p) => p.why).join(' ')}</li>)}</ul></>}
    </div>}
  </details>;
}

/**
 * Story changes (16 Nov 2026): by scene, which shots' made frames, videos or voices no longer match their story, and which
 * lines still need a picked voice. Keep as is, or put the shot on the re-make list; nothing is made again by itself.
 */
function StoryChanges({ board, onOpen, saveDetails }) {
  const [open, setOpen] = useState(false);
  const stale = board.shots.filter((s) => s.stale);
  const voices = linesNeedVoices(board);
  const lines = voices.reduce((n, sc) => n + sc.shots.length, 0);
  if (!stale.length && !lines && !board.voiceGate) return null;
  const scenes = [...new Set(stale.map((s) => s.scene))];
  const title = stale.length ? `Story changes: ${stale.length} ${stale.length === 1 ? 'shot is' : 'shots are'} out of date` : lines ? `Lines need voices: ${lines} ${lines === 1 ? 'shot' : 'shots'}` : 'Talking shots wait for picked voices';
  const line = stale.length ? `Shot ${stale[0].number}: ${staleWords(stale[0].stale)}` : lines ? `Shot ${voices[0].shots[0].number}: ${voices[0].shots[0].needs[0].why}` : 'Every line has a picked voice.';
  return <details className="board-panels remake-bar story-changes" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary><span className="board-panels-icon"><LineIcon name="refresh" size={15} /></span><span className="board-panels-title"><b>{title}</b><small>{line}</small></span>
      <span className="board-panels-more">{open ? 'Hide' : 'Show'}<LineIcon name="arrow" size={13} /></span></summary>
    {open && <div className="remake-body">
      {scenes.map((scene) => { const sc = board.scenes.find((x) => x.scene === scene); return <section key={scene}><h6>Scene {scene}{sc?.title ? ` · ${sc.title}` : ''}</h6><ul>{stale.filter((s) => s.scene === scene).map((s) => <li key={s.id}>
        <button className="link-button" onClick={() => onOpen(s.id)}>Shot {s.number}</button> {staleWords(s.stale)}{' '}
        <button onClick={() => saveDetails({ storyKeep: { ids: [s.id] } }, true)} title="The files are fine as they are">Keep as is</button>{' '}
        <button onClick={() => saveDetails({ remake: { id: s.id, what: s.stale.frames ? 'frames' : 'video', why: `The story changed: ${s.stale.fields.map((f) => FIELD_WORDS[f] || f).join(', ')}`, from: 'story' } }, true)} title="Puts it on the re-make list">Re-make</button>
      </li>)}</ul></section>; })}
      <h6>Lines need voices</h6>
      <label className="film-overnight-reopen"><input type="checkbox" checked={!!board.voiceGate} onChange={(e) => saveDetails({ voiceGate: e.currentTarget.checked }, true)} /> Talking shots wait until every speaker has a picked voice (Studio never makes one up by itself)</label>
      {lines ? <ul>{voices.flatMap((sc) => sc.shots).map((s) => <li key={s.id}><button className="link-button" onClick={() => onOpen(s.id)}>Shot {s.number}</button> {[...new Set(s.needs.map((n) => n.why))].join('; ')}</li>)}</ul> : <p className="hint">Every line has a picked voice.</p>}
    </div>}
  </details>;
}

/** A recipe's approval stops. Only a person can pass one, here. */
function RecipeStops({ board, saveDetails }) {
  const recipe = recipeOf(board.recipe);
  if (!recipe) return null;
  const framesLeft = filmPlan(board).stage === 'frames';
  const left = stopsLeft(board);
  return <section className="film-next film-stops" aria-label="Approval stops"><div><strong>{recipe.name}: {left.length ? 'approval needed' : 'all approved'}</strong>{recipe.stops.map((stop) => { const done = !!board.approvals?.[stop]; const early = stop === 'stills' && framesLeft; return <label key={stop} className="film-overnight-reopen"><input type="checkbox" checked={done} disabled={early && !done} onChange={(e) => saveDetails({ approval: { stop, on: e.target.checked } }, true)} /> {STOPS[stop].label}{!done && <small> {early ? 'Make the frames first, then look at them.' : STOPS[stop].ask}</small>}</label>; })}</div></section>;
}

/** Plays a shot's clip, silently, while the pointer rests on its tile. Nothing loads until then. */
function TileClip({ file }) {
  const [playing, setPlaying] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!file) return null;
  return <span className={`tile-clip${playing ? ' on' : ''}`} onMouseEnter={() => { clearTimeout(timer.current); timer.current = setTimeout(() => setPlaying(true), 200); }} onMouseLeave={() => { clearTimeout(timer.current); setPlaying(false); }}>{playing && <video src={fileUrl(file)} autoPlay muted loop playsInline onCanPlay={(e) => e.currentTarget.classList.add('ready')} />}</span>;
}

/** The way in for a new customer: a name and an idea become a whole storyboard, with every field filled in. */
function NewFilm({ desktop, onCreated, into = '', visible = true }) {
  const [name, setName] = useRunState('new-film:' + into + ':name', '');
  const [idea, setIdea] = useRunState('new-film:' + into + ':idea', '');
  const [minutes, setMinutes] = useRunState('new-film:' + into + ':minutes', 1);
  const [writer, setWriter] = useRunState('new-film:' + into + ':writer', '');
  const [locals, setLocals] = useState([]);
  const [script, setScript] = useRunState('new-film:' + into + ':script', null); // null until there's a script to read
  const [change, setChange] = useRunState('new-film:' + into + ':change', '');
  const [style, setStyle] = useRunState('new-film:' + into + ':style', '');
  const [status, setStatus] = useRunState('new-film:' + into + ':status', '');
  const [error, setError] = useRunState('new-film:' + into + ':error', '');
  const stop = useRef(false);
  // Where the film will be saved, shown before anything is written. Outside a project the folder can be changed, and is remembered.
  const [parent, setParent] = useState(() => { try { return localStorage.getItem('flows-new-film-parent') || ''; } catch { return ''; } });
  const [where, setWhere] = useState(null);
  useEffect(() => { let live = true; desktop?.filmNewWhere?.(into, parent).then((w) => { if (live) setWhere(w); }).catch(() => {}); return () => { live = false; }; }, [desktop, into, parent]);
  const chooseParent = async () => { const picked = await desktop.filmBoardChoose?.(); if (!picked) return; setParent(picked); try { localStorage.setItem('flows-new-film-parent', picked); } catch { /* remembering is a convenience */ } };
  const sep = where?.parent?.includes('\\') ? '\\' : '/';
  const whereLine = where && <p className="film-where hint"><LineIcon name="folder" size={14} /> Saved in <span className="movie-path">{where.parent}{sep}{name.trim() || 'your film name'}</span>{!where.inProject && desktop.filmBoardChoose && <button type="button" disabled={!!status} onClick={chooseParent}>Change…</button>}{where.inProject && <small> (inside this project)</small>}</p>;
  useEffect(() => {
    let live = true;
    if (!desktop?.executeHttp) return;
    desktop.executeHttp(crypto.randomUUID(), { method: 'GET', url: 'http://127.0.0.1:11434/api/tags', headers: {}, timeout: 12, token: '' })
      .then(async (r) => {
        const tags = typeof r === 'string' ? JSON.parse(r) : r;
        const chosen = await Promise.resolve(desktop.localWriterGet?.()).catch(() => '');
        if (!live) return;
        const best = bestLocalWriter(tags, chosen);
        setLocals(localWriters(tags)); setWriter.preset((w) => w || best || WRITERS[0]?.[0] || ''); // #131: Studio's pick is not an edit
      })
      .catch(() => { if (live) { setLocals([]); setWriter.preset((w) => w || WRITERS[0]?.[0] || ''); } });
    return () => { live = false; };
  }, [desktop]);
  // Every text model in Ollama is offered, so a new one can be tried without a Flows update. The one picked is remembered
  // for the box helper, the chat and the Models for each job check too.
  const writers = [...locals.map((value) => [value, `${value.slice('ollama:'.length)} (free, on this PC)`]), ...WRITERS];
  const chooseWriter = (value) => { setWriter(value); if (value.startsWith('ollama:')) Promise.resolve(desktop.localWriterSet?.(value)).catch(() => {}); };
  const [recipe, setRecipe] = useState('');
  // A customer's one step: a key for the writer they chose. Say so before they press anything.
  const [keys, setKeys] = useState(null);
  useEffect(() => {
    if (!visible) return undefined;
    const look = () => desktop.pluginStatus?.().then((s) => setKeys(s.providers.filter((p) => p.hasKey && p.installed && p.enabled).map((p) => p.id))).catch(() => {});
    look(); window.addEventListener('focus', look);
    const closed = setInterval(look, 4000);
    return () => { window.removeEventListener('focus', look); clearInterval(closed); };
  }, [desktop, visible]);
  const needsKey = !!keys && !!writer && !writer.startsWith('ollama:') && !keys.includes(writer.split(':')[0]);
  const { scenes, shotsPerScene } = filmSize(minutes);
  const ask = async (messages, json = true) => {
    const call = json ? planRequest(writer, messages) : scriptRequest(writer, messages);
    if (!call) throw new Error('Choose a writer first.');
    return agentModelText(writer, await desktop.executeHttp(crypto.randomUUID(), { ...call, token: '' }));
  };
  const twice = async (messages, read) => { try { return read(await ask(messages)); } catch (e) { if (stop.current) throw e; return read(await ask(messages)); } };
  const trouble = (e) => { setError(stop.current ? '' : `${clean(e).replace(/in Plugins first/i, 'in AI models and keys first')} Nothing was lost.`); setStatus(''); };
  const scriptFrom = async (messages) => { let draft = cleanScript(await ask(messages, false)); if (!looksLikeScript(draft) && !stop.current) draft = cleanScript(await ask(messages, false)); if (!stop.current && !looksLikeScript(draft)) throw new Error('The writer did not give back a script. Please try again, or choose another writer.'); return draft; };
  const writeScript = async () => {
    stop.current = false; setError(''); setStatus('Writing your script…');
    try {
      const draft = await scriptFrom(addRules(scriptMessages({ name, idea, minutes }), recipe));
      if (stop.current) { setStatus(''); return; }
      setScript(draft); setStatus('');
    } catch (e) { trouble(e); }
  };
  const revise = async () => {
    stop.current = false; setError(''); setStatus('Changing your script…');
    try {
      const next = await scriptFrom(reviseMessages(script, change));
      if (stop.current) { setStatus(''); return; }
      if (next.length < script.length / 3) throw new Error('The writer gave back too little, so your script was kept as it was.');
      setScript(next); setChange(''); setStatus('');
    } catch (e) { trouble(e); }
  };
  const makeFilm = async () => {
    stop.current = false; setError('');
    try {
      const parts = splitScenes(script);
      const perScene = Math.max(2, Math.round((minutes * 60 / 5) / parts.length));
      setStatus('Listing the characters, places and scenes…');
      const outline = await twice(addRules(outlineMessages({ name, script, minutes, style }), recipe), parseOutline);
      const written = [];
      for (let i = 0; i < outline.scenes.length; i += 1) {
        if (stop.current) { setStatus(''); return; }
        setStatus(`Writing the shots for scene ${i + 1} of ${outline.scenes.length}: ${outline.scenes[i].title}…`);
        written.push(await twice(addRules(sceneMessages(outline, i, { name, shots: perScene, sceneText: parts[i]?.text || '' }), recipe), parseShots));
      }
      if (stop.current) { setStatus(''); return; }
      const created = await desktop.filmNewCreate({ ...filmFiles(name.trim(), outline, written, script), recipe, makers: recipeOf(recipe)?.makers }, into, parent);
      setStatus(''); onCreated(created);
    } catch (e) { trouble(e); }
  };
  // #243: a film with no plan, for cutting footage that already exists.
  const [editShape, setEditShape] = useState('wide');
  const makeEditOnly = async () => {
    setError('');
    try { const created = await desktop.filmNewCreate(editOnlyFiles(name.trim(), { shape: editShape, description: idea.trim() }), into, parent); onCreated(created, { editOnly: true }); }
    catch (e) { trouble(e); }
  };
  const working = status ? <div className="film-new-working" role="status"><i className="pe-spin" /><span>{status}</span><button onClick={() => { stop.current = true; setStatus('Stopping after this step…'); }}>Stop</button></div> : null;
  const sceneCount = script ? splitScenes(script).length : 0;
  if (script !== null) return <section className="film-new"><h2>{name || 'Your film'}: the script</h2><p>Read it and change anything. Nothing is made until you say so.</p>
    <label>Your script<textarea className="film-new-script" rows={16} value={script} disabled={!!status} placeholder={'SCENE 1: The title\nWhat we see, in plain words.\nName: "What they say."'} onChange={(e) => setScript(e.target.value)} /></label>
    <label>Ask the AI to change it<span className="film-new-change"><input value={change} disabled={!!status} placeholder="Make the ending sadder" onChange={(e) => setChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && change.trim() && !status && script.trim()) revise(); }} /><button disabled={!!status || !change.trim() || !script.trim()} onClick={revise}>Change it</button></span></label>
    <div className="film-new-row"><label>Film name<input value={name} disabled={!!status} onChange={(e) => setName(e.target.value)} /></label><label>How long?<Picklist aria-label="How long" value={String(minutes)} disabled={!!status} onChange={(e) => setMinutes(Number(e.target.value))}>{FILM_LENGTHS.map(([m, label]) => <option key={m} value={m}>{label}</option>)}</Picklist></label></div>
    <p className="hint">{sceneCount} {sceneCount === 1 ? 'scene' : 'scenes'} and about {Math.round(minutes * 60 / 5)} shots.</p>
    {error && <p className="movie-message" role="alert">{error}</p>}
    {working || <div className="movie-actions"><button onClick={() => { setScript(null); setError(''); }}>Back</button><button className="primary" disabled={!script.trim() || !name.trim() || !writer} onClick={makeFilm}><LineIcon name="play" /> Turn it into shots</button></div>}
  </section>;
  return <section className="film-new"><LineIcon name="film" size={36} /><h2>{status ? (name || 'Your film') + ': work in progress' : 'Start a new film'}</h2><p>Tell us your idea. The AI helps you write the script, then plans every shot. You can change anything.</p>
    <label>Start from a recipe<Picklist aria-label="Recipe" value={recipe} disabled={!!status} onChange={(e) => { const chosen = recipeOf(e.target.value); setRecipe(e.target.value); if (chosen) { setMinutes(chosen.minutes); setStyle(chosen.style); } }}><option value="">No recipe</option>{RECIPES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Picklist>{recipeOf(recipe) && <small className="hint">{recipeOf(recipe).hint} It will stop for your approval: {recipeOf(recipe).stops.map((stop) => STOPS[stop].label.toLowerCase()).join(' and ')}.</small>}</label>
    <label>Film name<input value={name} disabled={!!status} placeholder="The Keeper" onChange={(e) => setName(e.target.value)} /></label>{whereLine}
    <label>What is your film about?<textarea rows={4} value={idea} disabled={!!status} placeholder="A lonely lighthouse keeper finds a small broken robot on the beach after a storm." onChange={(e) => setIdea(e.target.value)} /></label>
    <div className="film-new-row"><label>How long?<Picklist aria-label="How long" value={String(minutes)} disabled={!!status} onChange={(e) => setMinutes(Number(e.target.value))}>{FILM_LENGTHS.map(([m, label]) => <option key={m} value={m}>{label}</option>)}</Picklist></label>
      <label>Picture style<Picklist aria-label="Picture style" value={style} disabled={!!status} onChange={(e) => setStyle(e.target.value)}>{FILM_STYLES.map(([value, label]) => <option key={label} value={value}>{label}</option>)}</Picklist></label>
      <label>Written by<Picklist aria-label="Written by" value={writer} disabled={!!status} onChange={(e) => chooseWriter(e.target.value)}>{writers.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Picklist></label></div>
    <p className="hint">About {scenes} scenes and {scenes * shotsPerScene} shots.</p>
    {needsKey && <div className="film-next" role="status"><div><strong>Add a key to start</strong><p className="hint">This writer is an online service, so it needs your key. You only do this once, and the key stays on this PC.</p></div><div className="movie-actions"><button className="primary" onClick={() => window.dispatchEvent(new Event('flows-open-plugins'))}>Add a key</button></div></div>}
    {error && <p className="movie-message" role="alert">{error}</p>}
    {working || <div className="movie-actions"><button className="primary" disabled={!name.trim() || !idea.trim() || !writer || needsKey} onClick={writeScript}><LineIcon name="play" /> Write my script</button><button disabled={!name.trim()} title="Type or paste a script you wrote yourself" onClick={() => { setError(''); setScript(''); }}>I have my own script</button></div>}
    <div className="film-edit-only-start"><div><strong>Already have the footage?</strong><p className="hint">An edit-only film has no shots for Studio to make. It opens in the Editor, and files you add are copied into its media folder.</p></div>
      <div className="movie-actions"><Picklist aria-label="Shape of the edit" value={editShape} disabled={!!status} onChange={(e) => setEditShape(e.target.value)}><option value="wide">Wide (16:9)</option><option value="tall">Tall (9:16, for Shorts)</option></Picklist>
        <button disabled={!name.trim() || !!status} title={name.trim() ? '' : 'Type the film name first'} onClick={makeEditOnly}><LineIcon name="cut" size={15} /> Make an edit-only film</button></div></div>
  </section>;
}

function ShotDrawer({ desktop = null, onDropFrame = null, makers = {}, falKey = false, tooSmall = false, h3Agreed = false, onH3On = () => {}, onSplit = null, brain = null, onRemember = null, shape = 'wide', filmStyle = '', filmStyleLine = '', allShots = [], onContinue, onContinueOff, objects, makeStatus, makePercent, onMake, onMakeFrames, onMakeVoice, onMakeTalk, onCheck, onRoute, shot, list, cast, onMove, onClose, onEdit, onOpenFile, onChooseVideo, scenes, onSceneChange, onRename, onChooseFrame, onDetails, onDelete, onKeepFrame = null }) {
  const [titleDraft, setTitleDraft] = useState(shot.title);
  useEffect(() => setTitleDraft(shot.title), [shot.id, shot.title]);
  const index = list.findIndex((s) => s.id === shot.id);
  const [clip, setClip] = useState(shot.picked);
  const frameList = [shot.start, ...(shot.between || []), shot.end].filter(Boolean);
  const speaks = needsVoice(shot); const textShot = isEditOnly(shot);
  // #187: which model makes the video. A shot MiniMax H3 makes from the character sheets needs no frames.
  const pickBoard = { makers, cast, scenes }; // #267: the scenes' place pictures count, as in the run
  const pick = pickShotModel(shot, pickBoard);
  const sheet = pick.model === 'h3' && !pick.fromPicture; // #278: Like my picture needs its start frame
  const need = framesNeeded(shot, pickBoard); // #257: 1 when Wan makes it from the start frame alone
  // #53: the method for every shot, its reason, and suggestions (split, a paid model) that only the person acts on.
  const method = shotMethod(shot, pickBoard);
  const framesWanted = sheet ? 0 : speaks ? 1 : 2;
  const framesDone = frameList.length >= framesWanted;
  // Continuity (#111): a shot that continues the one before starts from the real last frame of its kept clip.
  const continuity = continuityOf({ shots: allShots.length ? allShots : list }, shot);
  const fromLabel = continuity.from ? `shot ${continuity.from.number}` : '';
  const saveFeel = (i, change) => onDetails({ lineFeels: shot.lines.map((_, n) => ({ ...(shot.lineFeels?.[n] || {}), ...(n === i ? change : {}) })) });
  const seen = cast.filter((c) => new RegExp(`(^|[^a-z0-9])${c.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(String(shot.characters || '').toLowerCase()));
  const h3Talk = isH3Talk(shot) || talkH3For(shot, { makers, cast });
  const talkBlock = !speaks || h3Talk ? '' : seen.length > 2 ? 'Lip sync works for up to two faces. Make it the H3 way below, split the shot, or list only the two who are seen.' : seen.length === 2 && !seen.some((c) => c.name === shot.talkLeft) ? 'Choose who is on the left in the picture first' : '';
  // #107: Make video first says when a frame was never checked or failed its check; the person can still go on.
  const [showThirds, setShowThirds] = useState(false);
  const [showSafeArea, setShowSafeArea] = useState(false);
  const [videoWarn, setVideoWarn] = useState(null);
  useEffect(() => setVideoWarn(null), [shot.id]);
  const guard = (run) => () => { const words = onCheck ? videoWarning(shot, frameList) : ''; if (words) setVideoWarn({ words, run }); else run(); };
  const warnBlock = videoWarn && <div className="video-warn" role="alert"><p>{videoWarn.words}</p><div className="movie-actions"><button className="primary" onClick={() => { setVideoWarn(null); onCheck(); }}>Check frames first</button><button onClick={() => { const { run } = videoWarn; setVideoWarn(null); run(); }}>Make it anyway</button></div></div>;
  const framesControl = !makeStatus && !textShot && !framesDone && <button className="primary" title="Makes only the frames this shot is missing, from its details. It makes no video." onClick={onMakeFrames}>{speaks ? 'Make its picture' : 'Make missing frames'}</button>;
  const makeControl = makeStatus || textShot ? null : speaks ? <button className={shot.audio.length && frameList.length ? 'primary' : ''} disabled={!shot.audio.length || !frameList.length || !!talkBlock} title={!frameList.length ? 'Make its picture first' : !shot.audio.length ? 'Make the voice first' : talkBlock || 'Makes the mouth move with the voice, and keeps the clip here'} onClick={guard(onMakeTalk)}><LineIcon name="play" /> {shot.picked ? 'Make talking video again' : 'Make talking video'}</button> : sheet ? <button className={pick.problem ? '' : 'primary'} disabled={!!pick.problem} title={pick.problem || (seen.length ? 'MiniMax H3 makes the video from the character sheets and the place picture, about a minute, and keeps it here' : 'MiniMax H3 makes the video from the shot\'s picture, about a minute, and keeps it here')} onClick={onMake}><LineIcon name="play" /> {shot.picked ? 'Generate again' : 'Generate video'}</button> : <button className={frameList.length < need ? '' : 'primary'} disabled={frameList.length < need} title={frameList.length < need ? (frameList.length ? 'Add its end frame first' : 'Add its start frame first') : frameList.length === 1 ? 'Makes a video from this start frame and the shot\'s details with Wan, and keeps it here' : `Makes a video from these ${frameList.length} frames and the shot's details, and keeps it here`} onClick={guard(onMake)}><LineIcon name="play" /> {shot.picked ? 'Generate again' : 'Generate video'}</button>;
  const prompts = shotPrompts(shot, { look: scenes.find((s) => s.scene === shot.scene)?.sceneLook || '', setting: scenes.find((s) => s.scene === shot.scene)?.setting, cast, objects, brain });
  const brainLine = brainUsedWords(prompts.brainUsed || []);
  const problems = planProblems(shot, cast);
  const promptTooLong = promptTokens(prompts.video) > PROMPT_TOKEN_LIMIT;
  useEffect(() => setClip(shot.picked), [shot.id, shot.picked]);
  useEffect(() => {
    const key = (e) => { if (e.target.closest?.('textarea, input')) return;
      if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight' && list[index + 1]) onMove(list[index + 1].id); if (e.key === 'ArrowLeft' && index > 0) onMove(list[index - 1].id); };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [index, list, onClose, onMove]);
  const current = shot.takes.find((t) => t.file === clip);
  const color = (name) => { const c = cast.find((x) => x.name.toLowerCase() === name.toLowerCase()); return c ? `hsl(${[...c.name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7)} 55% 45%)` : '#6b7280'; };
  return <aside className="shot-drawer" aria-label={`Shot ${shot.number}`}>
    <header><button disabled={index <= 0} onClick={() => onMove(list[index - 1].id)} aria-label="Previous shot">‹</button>
      <div><strong>{shot.number} · {shot.title}</strong><small>Scene {shot.scene}{shot.duration ? ` · ${shot.duration}s` : ''}{shot.continuesFrom ? ` · continues from ${shot.continuesFrom}` : ''}</small></div>
      <button disabled={index >= list.length - 1} onClick={() => onMove(list[index + 1].id)} aria-label="Next shot">›</button><button className="icon-button" onClick={onClose} aria-label="Back to the storyboard" title="Close (Esc)"><LineIcon name="close" size={16} /></button></header>
    <div className="drawer-body">
      {makeStatus && <div className="shot-making-line" role="status">{makeStatus}{typeof makePercent === 'number' && <RunBar value={makePercent} label={`Shot ${shot.number}`} />}</div>}
      <section className="shot-step"><h5><span className={framesDone ? 'done' : ''}>{framesDone ? '✓' : '1'}</span>Frames
        <span className="shot-guide-toggles" role="group" aria-label="Framing guides">
          <button type="button" className={showThirds ? 'active' : ''} aria-pressed={showThirds} onClick={() => setShowThirds((v) => !v)} title="Toggle Rule of Thirds framing guide">Thirds</button>
          <button type="button" className={showSafeArea ? 'active' : ''} aria-pressed={showSafeArea} onClick={() => setShowSafeArea((v) => !v)} title="Toggle 90% Action / 80% Title Safe guides">Safe</button>
        </span>
        <small>{sheet && !frameList.length ? 'not needed' : `${frameList.length} of ${framesWanted}${frameList.length > framesWanted ? '+' : ''}`}</small></h5>
{continuity.state !== 'none' && <div className={`shot-continuity continuity-${continuity.state}`} role="note"><span>{continuity.words}</span>
        {onContinue && (continuity.state === 'stale' || (continuity.state === 'ready' && frameList[0])) && <button disabled={!!makeStatus} title={`Replaces this shot's frames with the last frame of ${fromLabel}'s kept clip`} onClick={onContinue}>{continuity.state === 'stale' ? `Make again from the end of ${fromLabel}` : `Use the end of ${fromLabel}`}</button>}
        {onContinueOff && continuity.from && continuity.state !== 'off' && <button className="continuity-switch" title="Draw this shot's start frame instead of using the end of the shot before" onClick={() => onContinueOff(true)}>Draw a new start frame instead</button>}
        {onContinueOff && continuity.state === 'off' && <button className="continuity-switch" onClick={() => onContinueOff(false)}>{`Start from the end of ${fromLabel || 'the shot before'}`}</button>}</div>}
<div className="frames">{[...frameList, null].map((file, i) => { const label = `Frame ${i + 1}`; const kind = `frame${i + 1}`;
        const drawIt = () => window.dispatchEvent(new CustomEvent('flows-generate-frame', { detail: { shape, id: shot.id, number: shot.number, title: shot.title, kind, file: file || '', reference: file || frameList[i - 1] || '', style: filmStyle, styleLine: filmStyleLine, prompt: prompts.still } }));
        // A continuing shot's first frame is the end of the shot before, never a new drawing (#111).
        const generate = i === 0 && !file && continuity.state === 'ready' && onContinue ? onContinue : drawIt;
        return <figure key={kind}>
        <div className="shot-frame-slot" onDragOver={(e) => { if (onDropFrame && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={(e) => { if (!onDropFrame) return; const pic = Array.from(e.dataTransfer?.files || []).find((f) => /\.(png|jpe?g|webp|bmp)$/i.test(f.name || '')); if (!pic) return; e.preventDefault(); e.stopPropagation(); const p = desktop?.pathForFile?.(pic) || ''; if (p) onDropFrame(kind, p); }}>{file ? <><MediaZoom src={fileUrl(file)} label={label} className="media-zoom-thumb"><img src={fileUrl(file)} alt={label} /></MediaZoom>{(showThirds || showSafeArea) && <FramingGuides thirds={showThirds} safe={showSafeArea} />}<button className="frame-remove" aria-label={`Remove ${label}`} title="Remove this frame" onClick={() => onChooseFrame(kind, true)}><LineIcon name="close" size={16} /></button><button className="frame-change" aria-label={`Change ${label}`} title="Pick another picture" onClick={() => onChooseFrame(kind)}><LineIcon name="edit" /></button></> : makeStatus ? <div className="frame-choices frame-busy" role="status"><span>{/is ready/i.test(makeStatus) ? 'Starting this frame…' : /frame|turn|getting|loading|ComfyUI/i.test(makeStatus) ? makeStatus : 'This shot is being made. Wait for it to finish.'}</span>{/frame/i.test(makeStatus) && typeof makePercent === 'number' && <RunBar value={makePercent} label={label} />}</div> : <div className="frame-choices"><button className="frame-gen" disabled={i === 0 && continuity.state === 'waiting'} title={i === 0 && continuity.state === 'waiting' ? continuity.words : i === 0 && continuity.state === 'ready' ? `Uses the last frame of ${fromLabel}'s kept clip` : 'Make options in Image & Video, pick the best and bring it back here'} onClick={generate}>Generate</button><button title="Pick a picture from your files" onClick={() => onChooseFrame(kind)}>Pick</button></div>}</div><figcaption>{file ? (i === 0 && continuity.state === 'using' ? `${label} · end of ${fromLabel}` : label) : makeStatus && /frame/i.test(makeStatus) ? `${label}: being made` : frameList.length ? 'Add a frame' : i === 0 && continuity.state === 'ready' ? `Starts from the end of ${fromLabel}` : i === 0 && continuity.state === 'waiting' ? 'Waits for the shot before' : 'Add the first frame'}</figcaption>{file && <button className="frame-generate" title="Improve this picture in Image & Video" onClick={generate}>Improve</button>}</figure>; })}</div>
      <p className="hint">{sheet ? (seen.length ? 'Not needed: MiniMax H3 makes this shot from the character sheets and the place picture.' : 'Not needed: nobody from the cast is in it, so MiniMax H3 makes it from the shot\'s picture.') : 'Two frames side by side make one clip of 3 or 5 seconds.'}</p>{framesControl && <div className="movie-actions">{framesControl}</div>}
      {onCheck && !makeStatus && frameList.length > 0 && <div className="movie-actions"><button title="A vision model on this PC counts the people, arms and hands, and checks each person against their sheet" onClick={onCheck}>Check frames</button></div>}
      {frameList.some((f) => shot.checks?.[f]) && <ul className="frame-checks" aria-label="Picture check">{frameList.map((f, i) => { const c = shot.checks?.[f]; return c && <li key={f} className={c.ok ? 'ok' : 'bad'}><LineIcon name={c.ok ? 'check' : 'close'} size={13} /> Frame {i + 1}: {c.ok ? (c.kept ? 'you kept it' : 'the picture check found nothing wrong') : c.why}{c.note ? <small> ({c.note})</small> : null}{!c.ok && onKeepFrame && <button className="link-button" title="You looked and the frame is right: Studio keeps it and does not make it again" onClick={() => onKeepFrame(f)}>Keep this frame</button>}</li>; })}</ul>}
      {shot.remake && <p className="movie-message" role="status">On the re-make list: {shot.remake.why}</p>}
      {problems.length > 0 && <ul className="plan-checks" aria-label="Plan check">{problems.map((p, i) => <li key={i} className={p.fixed ? 'fixed' : 'warn'}><b>{p.fixed ? 'Fixed by itself:' : 'Check the plan:'}</b> {p.why}</li>)}</ul>}
      {!textShot && onRoute && <div className="shot-route"><span>How it moves</span><div className="seg" role="radiogroup" aria-label="How it moves"><button role="radio" aria-checked={shot.route !== 'exact'} className={shot.route !== 'exact' ? 'on' : ''} onClick={() => onRoute({ route: '', layout: shot.layout })}>Normal</button><button role="radio" aria-checked={shot.route === 'exact'} className={shot.route === 'exact' ? 'on' : ''} title="The frames are drawn over 2 or 3 pictures of the shot's 3D layout, so everyone stands and moves where the layout puts them" onClick={() => onRoute({ route: 'exact', layout: shot.layout })}>Exact motion</button></div>
        {shot.route === 'exact' && <><p className="hint">{shot.layout.length >= 2 ? `${shot.layout.length} layout pictures. The frames are drawn over them, in order: start, ${shot.layout.length === 3 ? 'middle, ' : ''}end.` : 'Choose 2 or 3 pictures of this shot from 3D Studio\'s 3D layout: start, middle and end.'}</p>{shot.layout.length > 0 && <div className="other-stills">{shot.layout.map((f) => <MediaZoom key={f} src={fileUrl(f)} label="Layout picture" className="media-zoom-thumb"><img src={fileUrl(f)} alt="Layout picture" loading="lazy" /></MediaZoom>)}</div>}<div className="movie-actions"><button onClick={async () => { const files = await window.desktop?.filmBoardPickMedia?.('layout'); if (files?.length) onRoute({ route: 'exact', layout: files.slice(0, 3) }); }}>{shot.layout.length ? 'Choose other layout pictures' : 'Choose layout pictures'}</button>{frameList.length > 0 && shot.layout.length >= 2 && <small className="hint">Remove the frames to draw them again from the layout.</small>}</div></>}</div>}
      </section>
      {shot.lines.length > 0 && <section className="shot-step"><h5><span className={shot.audio.length ? 'done' : ''}>{shot.audio.length ? '✓' : '2'}</span>Voice</h5>
        {shot.lines.map((l, i) => <p key={i} className="shot-line"><strong>{l.speaker}</strong> {l.line}{shot.audio[i] && <audio controls preload="none" src={fileUrl(shot.audio[i])} />}<span className="line-feel"><label>How it's said<input key={`${shot.id}-${i}-${shot.lineFeels?.[i]?.emotion || ''}`} defaultValue={shot.lineFeels?.[i]?.emotion || ''} placeholder={shot.emotion || 'Feeling, how loud, how fast'} onBlur={(e) => { if (e.target.value !== (shot.lineFeels?.[i]?.emotion || '')) saveFeel(i, { emotion: e.target.value }); }} /></label><label>Strength<select value={shot.lineFeels?.[i]?.strength || 'normal'} onChange={(e) => saveFeel(i, { strength: e.target.value })}><option value="soft">Soft</option><option value="normal">Normal</option><option value="strong">Strong</option></select></label></span></p>)}
        {!makeStatus && !textShot && <div className="movie-actions"><button className={shot.audio.length ? '' : 'primary'} title="Makes each speaker's voice if needed, then speaks these lines. It uses the graphics card for a few minutes." onClick={onMakeVoice}>{shot.audio.length ? 'Make the voice again' : 'Make the voice'}</button></div>}
        {speaks && <div className="talk-left" title={TALK_H3_LICENCE}><span>How the mouths move</span><div className="movie-actions">{Object.entries(TALK_ROUTES).map(([key, route]) => { const on = key === 'h3' ? h3Talk : !h3Talk; return <button key={key} className={on ? 'primary' : ''} aria-pressed={on} title={route.words} onClick={() => onDetails({ talkRoute: key === 'h3' ? 'h3' : '' })}>{route.label}</button>; })}</div><small>{h3Talk ? TALK_ROUTES.h3.words : TALK_ROUTES.infinitetalk.words}</small></div>}
        {speaks && !h3Talk && seen.length === 2 && <div className="talk-left"><span>Who is on the left in the picture?</span><div className="movie-actions">{seen.map((c) => <button key={c.name} className={shot.talkLeft === c.name ? 'primary' : ''} aria-pressed={shot.talkLeft === c.name} onClick={() => onDetails({ talkLeft: c.name })}>{c.name}</button>)}</div></div>}
        {speaks && seen.length > 2 && <p className="hint">{talkBlock}</p>}</section>}
      <section className="shot-step"><h5><span className={shot.picked ? 'done' : ''}>{shot.picked ? '✓' : shot.lines.length ? '3' : '2'}</span>Video</h5>
      {!speaks && !textShot && <ShotChooser shot={shot} board={pickBoard} falKey={falKey} tooSmall={tooSmall} pick={pick} onPick={(id) => onDetails({ videoModel: id })} onH3Mode={(h3Mode) => onDetails({ h3Mode })} h3Agreed={h3Agreed} onH3On={onH3On} onKeys={() => window.dispatchEvent(new Event('flows-open-plugins'))} />}
      {shot.frameDrift?.suggestRemake && !textShot && (
        <div className="drift-badge" role="status">
          <span><strong>Frame-0 drift:</strong> {shot.frameDrift.message}</span>
          {!shot.remake && desktop?.filmBoardUpdateDetails && (
            <button type="button" onClick={() => desktop.filmBoardUpdateDetails({ remake: { id: shot.id, what: 'video', why: shot.frameDrift.message, from: 'drift' } }).catch(() => {})}>
              Add to re-make list
            </button>
          )}
        </div>
      )}
      {pick.fallback && !speaks && !textShot && <p className="movie-message shot-fallback" role="alert">{fallbackLine(pick)}</p>}
      {!speaks && !textShot && <SlowPick shot={shot} board={pickBoard} onPick={(slow) => onDetails({ slow })} />}
      {speaks && !textShot && slowOf({}, pickBoard).factor > 1 && <p className="hint shot-slow-note">Slow motion is on for the film, but talking shots keep normal speed, so the voice still matches the mouths.</p>}
      {!speaks && !textShot && !pick.online && <ShowPrompt shot={shot} board={{ ...pickBoard, objects, brain }} pick={pick} />}
      {shot.frameWarning && !textShot && <p className="movie-message shot-fallback frame-warning" role="status">{shot.frameWarning}</p>}
      {!textShot && speaks && <p className="hint shot-method" role="status"><b>Made with:</b> {SHOT_METHODS[method.method]?.label}{/^(Auto: )?Wan between frames\.$/.test(method.why) ? '' : `. ${method.why.replace(/^Auto: /, '')}`}</p>}
      {method.suggest.map((s) => <div key={s.kind} className={`shot-suggest shot-suggest-${s.kind}`} role="note"><p>{s.why}</p>{s.kind === 'split' && onSplit && <div className="movie-actions"><button disabled={!!makeStatus} title="Part 1 keeps this shot's frames, video and lines; part 2 is a new card right after it" onClick={onSplit}>Split into 2 shots</button></div>}</div>)}
      {shot.takes.length > 0 ? <>
        {current && <div className="shot-video-wrap"><video key={current.file} controls preload="none" poster={shot.start ? fileUrl(shot.start) : undefined} src={fileUrl(current.file)} />{(showThirds || showSafeArea) && <FramingGuides thirds={showThirds} safe={showSafeArea} />}</div>}
        {current && <ClipCheck key={`check-${current.file}`} file={current.file} />}
        {warnBlock}<div className="movie-actions">{makeControl}<button onClick={onChooseVideo}>Change video from files</button></div>
        {shot.takes.length > 1 && <><p className="hint">Pick a take, then choose “Use this take”.</p><div className="clip-tabs">{shot.takes.map((t) => <button key={t.file} className={clip === t.file ? 'active' : ''} onClick={() => setClip(t.file)} title={t.name}>
          {shot.picked === t.file ? 'Chosen · ' : ''}{t.final ? 'Edit' : 'Take'}{t.time ? ` · ${new Date(t.time).toLocaleDateString([], { day: 'numeric', month: 'short' })}` : ''}{t.mb != null ? ` · ${t.mb} MB` : ''}</button>)}</div></>}
        {current && <div className="movie-actions"><MediaZoom src={fileUrl(current.file)} kind="video" label="Selected take" />{shot.takes.length > 1 && <button disabled={shot.picked === current.file} onClick={() => onEdit(shot.id, { pick: current.file })}><LineIcon name="check" /> Use this take</button>}<button onClick={() => onOpenFile(current.file)}><LineIcon name="external" /> Open in player</button></div>}
      </> : <div className="shot-video-empty"><p>{speaks ? 'No video yet.' : sheet ? 'No video yet. MiniMax H3 makes it from the character sheets.' : frameList.length < need ? (need === 2 ? 'No video yet. It needs its start and end frames first.' : 'No video yet. It needs its start frame first.') : 'No video yet. The frames are ready.'}</p>{warnBlock}<div className="movie-actions">{makeControl}<button onClick={onChooseVideo}>Choose a video from files</button></div></div>}
      <div className="mark-row">{MARKS.map((m) => <button key={m} className={`shot-mark ${m.toLowerCase()}${shot.mark === m ? ' on' : ''}`} onClick={() => onEdit(shot.id, { mark: shot.mark === m ? '' : m })}>{m === 'OK' ? <><LineIcon name="check" /> Looks right</> : m === 'REDO' ? <><LineIcon name="refresh" /> Redo</> : m === 'CUT' ? 'Cut' : 'To do'}</button>)}</div>
      {brainLine.words && <p className="brain-used" title={brainLine.list}><LineIcon name="brain" size={13} /> {brainLine.words}</p>}
      {onRemember && <RememberThis key={shot.id} shot={shot} onSave={onRemember} />}
      </section>
      {promptTooLong && <p className="hint" role="status">This video prompt is long. Wan reads about 500 words-pieces, so keep each line short.</p>}<ShotDetailsView key={shot.id} shot={shot} scene={scenes.find((s) => s.scene === shot.scene)} onSave={onDetails} onDelete={onDelete} />
      {shot.otherStills.length > 0 && <><h5>Other stills</h5><div className="other-stills">{shot.otherStills.map((f) => <MediaZoom key={f} src={fileUrl(f)} label="Other still" className="media-zoom-thumb"><img src={fileUrl(f)} alt="Other still" loading="lazy" /></MediaZoom>)}</div></>}
      {Array.isArray(shot.framePins) && shot.framePins.length > 0 && (
        <div className="shot-frame-pins" aria-label="Pinned frame review notes">
          <strong>Pinned frame notes ({shot.framePins.length})</strong>
          <ul>
            {shot.framePins.map((pin) => (
              <li key={pin.id} className={pin.resolved ? 'resolved' : ''}>
                <b>{Math.floor(pin.time / 60)}:{(pin.time % 60).toFixed(1).padStart(4, '0')}</b>
                <small>{Math.round(pin.bbox.x * 100)}%,{Math.round(pin.bbox.y * 100)}%</small>
                <span>{pin.note}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <label className="drawer-note">Your note<textarea rows={3} value={shot.note} placeholder="What to change, ideas…" onChange={(e) => onEdit(shot.id, { note: e.target.value })} /></label>
      <details className="shot-settings"><summary>Shot settings: rename, move or delete</summary><label>Shot title<input value={titleDraft} onChange={e => setTitleDraft(e.target.value)} onBlur={() => { if (titleDraft.trim() && titleDraft !== shot.title) onRename(titleDraft); }} /></label><label>Move to scene<Picklist aria-label="Move shot to scene" value={shot.scene} onChange={e => onSceneChange(e.target.value)}>{scenes.map(scene => <option key={scene.scene} value={scene.scene}>Scene {scene.scene} · {scene.title}</option>)}</Picklist></label><div className="shot-settings-actions">{shot.card && <button title="Opens this shot's text file, the card its details are saved in" onClick={() => onOpenFile(shot.card)}>Open shot's file</button>}<button className="delete-action" onClick={() => { if (confirm(`Delete shot ${shot.number} from the storyboard? Its pictures and videos stay on your PC.`)) onDelete(); }}>Delete shot</button></div></details>
    </div>
  </aside>;
}

// Opening an old character sorts its one description into the boxes, so saving it can never put clothes in Subject.
const draftLook = (c) => { const old = c.wardrobe ? null : splitOldLook(c.subject || c.description); return { subject: old ? old.subject : c.subject || '', hair: c.hair || '', wardrobe: old ? old.wardrobe : c.wardrobe }; };

function FramingGuides({ thirds = false, safe = false }) {
  if (!thirds && !safe) return null;
  return (
    <svg className="shot-framing-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {thirds && <>
        <line x1="33.33" y1="0" x2="33.33" y2="100" className="guide-thirds" />
        <line x1="66.67" y1="0" x2="66.67" y2="100" className="guide-thirds" />
        <line x1="0" y1="33.33" x2="100" y2="33.33" className="guide-thirds" />
        <line x1="0" y1="66.67" x2="100" y2="66.67" className="guide-thirds" />
      </>}
      {safe && <>
        <rect x="5" y="5" width="90" height="90" className="guide-safe-action" />
        <rect x="10" y="10" width="80" height="80" className="guide-safe-title" />
      </>}
    </svg>
  );
}

/** The contact sheet under a clip, and a plain warning if it hardly moves or jumps. Made once, with no graphics card. */
function ClipCheck({ file }) {
  const [review, setReview] = useState(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let live = true;
    if (!window.desktop?.filmClipReview) return undefined;
    window.desktop.filmClipReview(file).then((r) => { if (live) setReview(r); }).catch((e) => { if (live) setProblem(clean(e)); });
    return () => { live = false; };
  }, [file]);
  if (problem) return <p className="hint">The contact sheet could not be made: {problem}</p>;
  if (!review) return <p className="hint">Checking the clip…</p>;
  return <figure className="clip-check">{review.motion?.note && <p className="movie-message" role="status">{review.motion.note} Please look closely before using it.</p>}<MediaZoom className="media-zoom-thumb" src={fileUrl(review.image)} label="Contact sheet"><img src={fileUrl(review.image)} alt="Contact sheet: start, 25%, middle, 75% and end, then frames around the biggest movement" /></MediaZoom><figcaption className="hint">Top: start, 25%, middle, 75%, end. Bottom: around the biggest movement. Click to zoom.</figcaption></figure>;
}

const HEX = /^#[0-9a-f]{3,8}$/i;
function ShotDetailsView({ shot, scene, onSave, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const fields = [['firstFrame','First frame shows'],['lastFrame','Last frame shows'],['mustKeep','Must stay the same'],['setting','Inside or outside'],['neverShow','Never show'],['stillPrompt','Still prompt'],['videoPrompt','Video prompt'],['action','What happens'],['characters','Characters'],['location','Location'],['brief','Brief: what they feel and hide'],['lighting','Light, only if this shot differs from the scene'],['physics','How hair and cloth move'],['inFrame','Who may appear'],['camera','Camera framing'],['cameraMove','Camera movement'],['emotion','Emotion and delivery'],['sound','Sound'],['continuesFrom','Continues from shot'],['propsStart','Props at the start, such as: lantern dark'],['propsEnd','Props at the end, if they change, such as: lantern glowing'],['duration','Duration in seconds'],['dialogue','Dialogue']];
  const initial = () => ({ ...Object.fromEntries(fields.map(([key]) => [key, shot[key] || ''])), dialogue: shot.lines.map(line => `${line.speaker}: "${line.line}"`).join('\n'), editOnly: !!shot.editOnly });
  const [draft, setDraft] = useState(initial);
  return <section className="shot-edit-details"><div className={`movie-actions shot-details-head${editing ? ' editing' : ''}`}><h3>{editing ? 'Editing shot details' : 'Shot details'}</h3>{editing ? <span className="tick-cross"><button className="icon-button tick" disabled={busy} aria-label="Save" title="Save" onClick={async () => { setBusy(true); try { if (await onSave(draft)) setEditing(false); } finally { setBusy(false); } }}><LineIcon name="check" size={17} /></button><button className="icon-button" disabled={busy} aria-label="Cancel" title="Cancel" onClick={() => setEditing(false)}><LineIcon name="close" size={16} /></button></span> : <button onClick={() => { setDraft(initial()); setEditing(true); }}>Edit</button>}</div>{editing ? <><label className="shot-edit-only"><input type="checkbox" checked={!!draft.editOnly} onChange={e => setDraft({ ...draft, editOnly: e.target.checked })} /> Edit only: a title, black frame, freeze frame or caption made in the edit. It keeps its number and is never drawn or rendered.</label>{fields.map(([key,label]) => <label key={key}>{label}{key === 'videoPrompt' && <small>Describe the subject, light direction, camera and action. For a natural look, try one or two details such as distance haze or a subtle glow; review the result before adding more.</small>}{key === 'videoPrompt' && !draft.videoPrompt && <button type="button" onClick={() => setDraft({ ...draft, videoPrompt: [draft.action, draft.characters && `Characters: ${draft.characters}`, draft.location && `Setting: ${draft.location}`, draft.camera && `Framing: ${draft.camera}`, draft.cameraMove && `Camera movement: ${draft.cameraMove}`, (draft.lighting || scene?.setting?.light) && `Light: ${draft.lighting || scene.setting.light}`, scene?.sceneLook && `Look: ${scene.sceneLook}`].filter(Boolean).join('. ') })}>Create starting prompt</button>}{key === 'duration' ? <input type="number" min="0" max="86400" value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} /> : <textarea rows={key.endsWith('Prompt') ? 5 : key === 'action' || key === 'dialogue' ? 3 : 2} value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />}</label>)}</> : <dl className="shot-facts">{shot.editOnly && <div><dt>Edit only</dt><dd>Made in the edit. Studio never draws or renders this shot.</dd></div>}{!fields.some(([key]) => initial()[key]) && <div><dt>Production notes</dt><dd>Use Edit to add action, camera, dialogue, and sound details.</dd></div>}{fields.map(([key,label]) => { const value = initial()[key]; return value ? <div key={key}><dt>{label}{key.endsWith('Prompt') && <button className="copy-prompt" onClick={() => navigator.clipboard.writeText(String(value))}>Copy</button>}</dt><dd>{String(value)}</dd></div> : null; })}</dl>}</section>;
}

/** The art bible: one look for the whole film, saved in the film bible and added to every still and clip prompt. */
function LookPage({ root, look, desktop, onSaved, onOpenFile }) {
  const asText = (l) => ({ ...l, palette: (l?.palette || []).join(', '), avoid: (l?.avoid || []).join(', '), references: (l?.references || []).join('\n') });
  const [draft, setDraft] = useState(() => asText(look));
  const [status, setStatus] = useState('');
  const set = (key, value) => { setDraft((d) => ({ ...d, [key]: value })); setStatus('Not saved yet'); };
  // "Use as style" on the picture page saves the style picture straight into the bible; keep this page in step with it.
  useEffect(() => { setDraft((d) => (d.styleImage === (look?.styleImage || '') ? d : { ...d, styleImage: look?.styleImage || '' })); }, [look?.styleImage]);
  const shaped = { ...draft, palette: draft.palette.split(','), avoid: draft.avoid.split(','), references: draft.references.split(/\r?\n/) };
  const save = async () => {
    try { const next = await desktop.filmBoardSaveLook(shaped); onSaved(next); setStatus('Saved to the film bible'); } catch (e) { setStatus(`Not saved: ${clean(e)}`); }
  };
  const swatches = draft.palette.split(',').map((c) => c.trim()).filter(Boolean);
  const refs = draft.references.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  const full = (r) => (/^([a-z]:|[\\/])/i.test(r) ? r : `${root}/${r}`);
  const SHORT = { style: 'Cinematic film still, 35mm, photorealistic', palette: 'Muted teal, amber, #1d2b3a', lighting: 'Low-key moonlight, warm practical lamps', camera: 'Anamorphic 40mm, eye-level', texture: 'Subtle film grain, soft halation', mood: 'Quiet dread', video: 'Slow, steady camera; natural motion' };
  const styleFile = draft.styleImage ? full(draft.styleImage) : '';
  const chooseStyle = async () => { try { const [picked] = await desktop.pickFiles('picture'); if (picked?.path) set('styleImage', relativeToFilm(picked.path, root)); } catch (e) { setStatus(`Not chosen: ${clean(e)}`); } };
  const makeStyle = () => window.dispatchEvent(new CustomEvent('flows-generate-frame', { detail: { id: 'style', number: '', title: 'Style picture', kind: 'style', file: '', reference: '', root, look: shaped, prompt: styleCandidatePrompt(lookLine({ look: shaped, avoid_always: shaped.avoid })) } }));
  return <div className="look-page look-v2">
    <div className="look-fields">
      <div className="look-row look-style-row"><span className="look-label"><b>Style picture</b><small>One picture that shows the film's look. It is sent with every character, place and frame picture, which copy its style only.</small></span>
        <span className="look-input look-style">{styleFile ? <MediaZoom src={fileUrl(styleFile)} label="Style picture" className="media-zoom-thumb look-style-thumb"><img src={fileUrl(styleFile)} alt="Style picture" loading="lazy" /></MediaZoom> : <span className="look-style-none">No style picture yet</span>}
          <span className="look-style-actions"><button type="button" onClick={makeStyle} disabled={!lookLine({ look: shaped, avoid_always: shaped.avoid })} title={lookLine({ look: shaped, avoid_always: shaped.avoid }) ? 'Make several candidates from the look below and pick one' : 'Fill in the look first'}>Make candidates</button><button type="button" onClick={chooseStyle}>Choose picture</button>{styleFile && <button type="button" onClick={() => set('styleImage', '')}>Remove</button>}</span></span></div>
      {LOOK_FIELDS.map(([key, label, hint]) => <label key={key} className="look-row"><span className="look-label"><b>{label}</b><small>{hint.replace(/\s*E\.g\..*$/, '')}</small></span>
        <span className="look-input"><textarea rows={1} value={draft[key] || ''} placeholder={SHORT[key] ? `e.g. ${SHORT[key]}` : ''} onChange={(e) => set(key, e.target.value)} />
        {key === 'palette' && swatches.length > 0 && <span className="look-swatches">{swatches.map((c) => <span key={c} title={c} style={HEX.test(c) ? { background: c } : {}}>{HEX.test(c) ? '' : c}</span>)}</span>}</span></label>)}
      <label className="look-row"><span className="look-label"><b>Never show</b><small>Things to keep out of every shot, separated by commas.</small></span><span className="look-input"><textarea rows={1} value={draft.avoid} placeholder="e.g. comic styling, text, extra people" onChange={(e) => set('avoid', e.target.value)} /></span></label>
      <label className="look-row"><span className="look-label"><b>Look reference pictures</b><small>One path per line, inside the film folder.</small></span><span className="look-input"><textarea rows={2} value={draft.references} placeholder="e.g. 02-look/mood/night-street.jpg" onChange={(e) => set('references', e.target.value)} />
        {refs.length > 0 && <span className="look-refs">{refs.map((r) => <MediaZoom key={r} src={fileUrl(full(r))} label={r} className="media-zoom-thumb"><img src={fileUrl(full(r))} alt={r} loading="lazy" /></MediaZoom>)}</span>}</span></label>
    </div>
    <div className="look-preview-box"><span className="story-kicker">Every picture prompt ends with</span><p className="look-preview">{lookLine({ look: shaped, avoid_always: shaped.avoid }) || 'Nothing yet. Fill in the fields above.'}</p>
      {shaped.avoid.some((a) => a.trim()) && <p className="look-preview">No {shaped.avoid.map((a) => a.trim()).filter(Boolean).join(', no ')}.</p>}</div>
    <div className="look-save"><button className="primary" onClick={save}>Save look</button>{status && <span className={`look-status${/^Not/.test(status) ? ' warn' : ''}`}>{status}</span>}</div>
  </div>;
}

function StoryToolsSection({ desktop, board, onInsertBrief, onOpenBreakdown }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const listen = () => redraw((n) => n + 1);
    runListeners.add(listen);
    return () => { runListeners.delete(listen); };
  }, []);
  const savedScript = runStates.get(`story:${board.root}:script`)?.text || '';
  const draftScript = runStates.get(`story:${board.root}:scriptDraft`) || '';
  const scriptText = savedScript || draftScript || board.description || '';
  return (
    <Suspense fallback={null}>
    <StoryToolsPanel
      desktop={desktop}
      scriptText={scriptText}
      onInsertBrief={onInsertBrief}
      onOpenBreakdown={onOpenBreakdown}
    />
    </Suspense>
  );
}

// The online writers come from the plugin list, so a retired model is fixed there, without a new release.
const LOCAL_WRITER = ['ollama:qwen2.5:7b', 'Free, on this PC (Ollama qwen2.5:7b)'];
const storyModels = () => [LOCAL_WRITER, ...WRITERS];
/** Story: pick the script, let an AI split a scene into one-action shots, check them, save them as shot cards. */
function StoryPage({ desktop, board, onSaved }) {
  const [script, setScript] = useRunState('story:' + board.root + ':script', null);
  const [idea, setIdea] = useRunState('story:' + board.root + ':idea', '');
  const [scriptDraft, setScriptDraft] = useRunState('story:' + board.root + ':scriptDraft', '');
  const [model, setModel] = useState(() => { try { return localStorage.getItem('flows-story-model') || LOCAL_WRITER[0]; } catch { return LOCAL_WRITER[0]; } });
  const [scene, setScene] = useRunState('story:' + board.root + ':scene', null);
  const [shots, setShots] = useRunState('story:' + board.root + ':shots', []);
  const [status, setStatus] = useRunState('story:' + board.root + ':status', '');
  const [busy, setBusy] = useRunState('story:' + board.root + ':busy', false);
  const [local, setLocal] = useState([]);
  // Every model already pulled into Ollama on this PC joins the list, so a new one needs no Flows update.
  useEffect(() => {
    let live = true;
    if (!desktop?.executeHttp) return;
    desktop.executeHttp(crypto.randomUUID(), { method: 'GET', url: 'http://127.0.0.1:11434/api/tags', headers: {}, timeout: 12, token: '' })
      .then((r) => { if (live) setLocal(ollamaChoices(typeof r === 'string' ? JSON.parse(r) : r, storyModels())); })
      .catch(() => { /* Ollama not running: keep the fixed list. */ });
    return () => { live = false; };
  }, [desktop]);
  const choices = useMemo(() => [...storyModels(), ...local], [local]);
  const scenes = useMemo(() => (script ? splitScenes(script.text) : []), [script]);
  const existing = (n) => board.shots.filter((s) => s.scene === n).length;
  const ensureSelectedFilm = async () => {
    if (board?.root && desktop?.filmBoardRead) await desktop.filmBoardRead(board.root);
  };
  const pickScript = async () => {
    try {
      let s;
      try { s = await desktop.filmBoardPickScript(); }
      catch (e) {
        if (!/Open a film folder first/i.test(String(e?.message || e)) || !board?.root) throw e;
        await ensureSelectedFilm();
        s = await desktop.filmBoardPickScript();
      }
      if (s) { setScript(s); setScene(null); setShots([]); }
    } catch (e) { setStatus(clean(e)); }
  };
  const createScript = async () => {
    if (!idea.trim()) { setStatus('Describe your idea first.'); return; }
    setBusy(true); setStatus('Writing your script…');
    try {
      const messages = [{ role: 'system', content: 'Write a film script with scene headings in the form SCENE 1: title. Include action and dialogue. Follow the user’s idea. Return only the script.' }, { role: 'user', content: idea }];
      const call = scriptRequest(model, messages);
      if (!call) throw new Error('Choose a supported model.');
      const response = await desktop.executeHttp(crypto.randomUUID(), { ...call, token: '' });
      const draft = agentModelText(model, response).trim();
      if (!draft) throw new Error('The model returned an empty script.');
      setScriptDraft(draft); setStatus('Review and edit the draft, then save it.');
    } catch (e) { setStatus(`Could not create the script: ${clean(e)}`); } finally { setBusy(false); }
  };
  const saveScript = async () => {
    try {
      let file;
      try { file = await desktop.filmBoardSaveScript(scriptDraft); }
      catch (e) {
        if (!/Open a film folder first/i.test(String(e?.message || e)) || !board?.root) throw e;
        await ensureSelectedFilm();
        file = await desktop.filmBoardSaveScript(scriptDraft);
      }
      if (file) { setScript({ file, text: scriptDraft }); setScene(null); setShots([]); setStatus('Script saved. Choose a scene to break into shots.'); }
    } catch (e) { setStatus(`Could not save the script: ${clean(e)}`); }
  };
  const pickModel = (v) => { setModel(v); try { localStorage.setItem('flows-story-model', v); } catch { /* fine */ } };
  const breakDown = async (sc) => {
    const remembered = recall(board.brain, 'story', sc.text || '', { skipSeeded: true });
    setScene(sc); setShots([]); setBusy(true); setStatus(`Reading scene ${sc.scene}… a local model can take a few minutes.${remembered.length ? ` ${brainUsedWords(remembered).words}.` : ''}`);
    try {
      const call = breakdownRequest(model, messagesWithBrain(breakdownMessages(sc, board.bible || {}), remembered));
      if (!call) throw new Error('Choose another model for this.');
      const response = await desktop.executeHttp(crypto.randomUUID(), { ...call, token: '' });
      const next = parseBreakdown(agentModelText(model, response), sc.scene);
      setShots(next); setStatus(`${next.length} shots. Check them, change anything, then save.`);
    } catch (e) { setStatus(`Could not break it down: ${clean(e)}`); } finally { setBusy(false); }
  };
  const addReviewedShots = async () => {
    setBusy(true); setStatus('');
    try { await desktop.filmBoardUpdateDetails({ reviewedShots: shots }); setStatus(`Added ${shots.length} reviewed shots to the storyboard.`); onSaved(); }
    catch (e) { setStatus(`Could not add shots: ${clean(e)}`); } finally { setBusy(false); }
  };
  const edit = (i, patch) => setShots((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const save = async () => {
    setBusy(true);
    try {
      const draft = existing(scene.scene) > 0;
      const r = await desktop.filmBoardSaveCards(scene.scene, shots.map((s) => ({ name: cardFileName(s), text: shotCardText(s) })), { draft });
      setStatus(draft ? `Scene ${scene.scene} already has shot cards, so these ${r.written.length} were saved as a draft in ${r.folder}. They don't show on the board; compare them with yours and move any you want into the scene folder.`
        : `Saved ${r.written.length} shot cards${r.skipped.length ? `; ${r.skipped.length} already existed and were left as they were` : ''}.`);
      onSaved();
    } catch (e) { setStatus(`Not saved: ${clean(e)}`); } finally { setBusy(false); }
  };
  return <div className="story-page">
    <section className="story-step"><div className="story-step-head"><span className="story-num">1</span><span className="story-step-title"><b>Write the script</b><small>Describe your idea, characters, genre and length. The AI writes a draft you can change before saving.</small></span></div><label>Your idea<textarea aria-label="Your idea" rows={5} value={idea} onChange={e => setIdea(e.target.value)} placeholder="Describe the story you want to make" /></label><button className="primary" disabled={busy} onClick={createScript}>Create script</button>{scriptDraft && <><label>Review your script<textarea aria-label="Review your script" rows={18} value={scriptDraft} onChange={e => setScriptDraft(e.target.value)} /></label><button disabled={busy} onClick={saveScript}>Save script and choose scenes</button></>}</section>
    <section className="story-step"><div className="story-step-head"><span className="story-num">2</span><span className="story-step-title"><b>Turn the script into shots</b><small>Pick a scene and the AI splits it into short shots, one action each, using your film's names. Check them, then save them as shot cards.</small></span></div>
      <div className="movie-actions"><button className="primary" onClick={pickScript} disabled={busy}>{script ? 'Choose another script' : 'Choose script'}</button>
        <label className="story-model">AI<Picklist value={model} onChange={(e) => pickModel(e.target.value)}>{choices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Picklist></label></div>
      {script && <small className="hint">{script.file} · {scenes.length} scenes</small>}
      {status && <p className="hint" role="status">{status}</p>}</section>
    {scenes.length > 0 && <section className="story-step story-sub"><h3>Scenes in the script</h3><div className="story-scenes">{scenes.map((sc) => <div key={sc.scene} className={`story-scene${scene?.scene === sc.scene ? ' active' : ''}`}>
      <b>{sc.scene}</b><span>{sc.title || sc.text.slice(0, 60)}</span><small>{existing(sc.scene) ? `${existing(sc.scene)} shots already` : 'no shots yet'}</small>
      <button disabled={busy} onClick={() => breakDown(sc)}>Break into shots</button></div>)}</div></section>}
    {shots.length > 0 && <section className="story-step story-sub"><h3>Scene {scene.scene}: {shots.length} shots</h3>
      <table className="story-shots"><thead><tr><th>Shot</th><th>Title</th><th>What happens</th><th>Who</th><th>Seconds</th></tr></thead>
        <tbody>{shots.map((s, i) => <tr key={i}><td>{s.number}</td><td><input value={s.title} onChange={(e) => edit(i, { title: e.target.value })} /></td>
          <td><textarea rows={2} value={s.action} onChange={(e) => edit(i, { action: e.target.value })} />{s.dialogue && <small>{s.dialogue}</small>}</td>
          <td>{s.characters}</td><td>{s.duration}</td></tr>)}</tbody></table>
      <div className="movie-actions"><button className="primary" disabled={busy} onClick={save}>Save {shots.length} shot cards</button><button disabled={busy} onClick={addReviewedShots}>Add reviewed shots to storyboard</button><button disabled={busy} onClick={() => breakDown(scene)}>Try again</button></div></section>}
  </div>;
}

// The main side sends a resolved folder path; the board's root can be spelt another way (slashes, a trailing slash, case on Windows).
const samePlace = (a, b) => { const norm = (p) => String(p || '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase(); return !!a && norm(a) === norm(b); };
// #258: notices for pictures the stills folder put on cards. Each has its own Undo; a wrong name says how to name it.
function StillsNotices({ items, onClose, onUndo }) {
  if (!items.length) return null;
  return <div className="stills-notices" role="status" aria-label="Pictures from the stills folder">{items.map((n) => {
    const frame = n.kind === 'end' ? 'end frame' : 'start frame';
    const text = n.undone || (n.problem ? n.problem : n.resaved ? `Shot ${n.shot}: ${frame} updated, because stills/${n.name} was saved again.${n.hadVideo ? ' Its video was made from the earlier picture: put the shot on the re-make list to make it again.' : ''}` : `Shot ${n.shot}: ${frame} set from stills/${n.name}.${n.hadVideo ? ' Its video was made from the old frame: put the shot on the re-make list to make it again.' : ''}`);
    return <div key={n.id} className={`film-fit-notice stills-notice${n.problem && !n.undone ? ' problem' : ''}`}>
      <span>{text}{n.undoProblem && <><br /><small className="stills-undo-problem">{n.undoProblem}</small></>}</span>
      <span className="job-choices">{!n.problem && !n.undone && !n.undoProblem && !n.resaved && <button type="button" onClick={() => onUndo(n.id)}>Undo</button>}<button type="button" aria-label={`Close: ${n.name}`} title="Close" onClick={() => onClose(n.id)}>×</button></span>
    </div>;
  })}</div>;
}

/**
 * Build order item 3: smooth slow motion for this shot, whatever makes it (Wan, MiniMax H3, an online maker). "The film's"
 * follows Made with. New frames are drawn in between (RIFE, or the processor when RIFE is not set up).
 */
function SlowPick({ shot, board, onPick }) {
  const { factor, from } = slowOf(shot, board);
  const film = slowOf({}, board).factor;
  const own = Number(shot.slow) || 0;
  const options = [{ value: 0, short: `The film's (${SLOW_CHOICES.find((c) => c.value === film).short})` }, ...SLOW_CHOICES];
  return <div className="shot-slow" role="radiogroup" aria-label="Slow motion">
    <span>Slow motion</span>
    <div className="seg">{options.map((c) => <button key={c.value} type="button" role="radio" aria-checked={own === c.value} className={own === c.value ? 'on' : ''} title={c.label || 'Follows Made with'} onClick={() => onPick(c.value)}>{c.short}</button>)}</div>
    {factor > 1 && <small className="hint">{slowBlock(shot, factor) || `${from === 'film' ? 'From Made with: ' : ''}${factor === 2 ? 'half speed, so a 5 s clip plays 10 s' : 'quarter speed, so a 5 s clip plays 20 s'}, smooth, with new frames drawn in between. The slowed clip has no sound.`}</small>}
  </div>;
}
