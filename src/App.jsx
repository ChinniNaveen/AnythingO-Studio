import { filmSession } from './film-session.mjs';
import { isGithubUpdate, pickUpdate } from './github-update.mjs';
import LineIcon from './LineIcon.jsx';
import Picklist from './Picklist.jsx';
import PanelBoundary from './PanelBoundary.jsx';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { outputHandles } from './step-handles.mjs';
import { PLAIN_GROUPS, STEP_TYPES, typeInfo, searchSteps } from './stepTypes.js';
import MediaPreview, { tilePictures } from './MediaPreview.jsx';
import MediaZoom from './MediaZoom.jsx';
import { findMedia, inputMedia, localMedia } from './media-locator.mjs';
import { displayOutput, executeWorkflow, executionConfig, isBackEdge, normalizeWorkflow, programSteps, runOrder, validateExecution, availableValues } from './workflow.mjs';
import { brainItemsFor } from './brain-recall.mjs';
import { answersWithBrain, brainPromptLine, brainUsedWords } from './project-brain.mjs';
import { requestHttp } from '../electron/http.mjs';
import { statusLabel } from './statusLabels.js';
import { duplicateSelection, separateOverlappingSteps } from './canvas-edit.mjs';
import aoIcon from '../build/icon.png';
import { decideClose, readBaseline, readBoolean, workflowSignature, writePreference } from './save-state.mjs';
import { STUDIO_STYLES, readStudioStyle, writeStudioStyle } from './studio-styles.mjs';
import { isArtStyleThemeLoaded, loadArtStyleTheme } from './theme-loader.mjs';
import { studioStore, useStudioStore } from './store/studio-store.mjs';
import { WORKSPACE_SHORTCUTS, resolveGlobalKeyAction, trapFocusInContainer } from './keymap.mjs';
import CommandPalette from './CommandPalette.jsx';
import SaveSettings from './SaveSettings.jsx';
import SimpleView from './SimpleView.jsx';
import FileMenu from './FileMenu.jsx';
import WindowControls from './WindowControls.jsx';
import { filmLink, filmTarget, folderOf, isProjectText, projectDocument, readProject } from './project-file.mjs';
import { TABS_KEY, closeTab, createTab, findTabByPath, isBlankTab, isTabDirty, restoreTabs, serializeTabs, tabTitle } from './workflow-tabs.mjs';
import { ensureComfy } from './comfy-start.mjs';
import { applyCardField, cardAnswers } from './card-fields.mjs';
import { simpleScreen } from './simple-view.mjs';
import { advanceSchedule, createSchedule, dueSchedules, nextRun } from './schedule.mjs';
import { createHistory, record, step as historyStep, current as historyCurrent, canUndo, canRedo } from './history.mjs';
import { plainError } from './plain-error.mjs';
import { persistLastProject, restoreLastProject } from './scene-project-scope.mjs';
// Pages, workspaces and modals that aren't on screen at start load on demand so startup stays lean.
const loadStepsCanvas = () => import('./StepsCanvas.jsx');
const loadSceneStudio = () => {
  import('./SceneViewport3D.jsx').catch(() => {});
  return import('./SceneStudio.jsx');
};
const loadPictureEditor = () => import('./PictureEditor.jsx');
const loadMovieEditor = () => import('./MovieEditor.jsx');
const loadStudioPage = () => import('./StudioPage.jsx');
const loadPluginsPanel = () => import('./PluginsPanel.jsx');
const loadAboutPage = () => import('./AboutPage.jsx');
const loadHelpPage = () => import('./HelpPage.jsx');
const preloadTab = (id) => {
  if (id === '3d') loadSceneStudio().catch(() => {});
  else if (id === 'steps') loadStepsCanvas().catch(() => {});
  else if (id === 'films' || id === 'sound') loadMovieEditor().catch(() => {});
  else if (id === 'editor') loadStudioPage().catch(() => {});
  else if (id === 'image') loadPictureEditor().catch(() => {});
};
function downloadJson(value, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const WorkspaceLoading = ({ name }) => (
  <div className="workspace-loading" role="status" aria-live="polite">
    <div className="workspace-loading-card">
      <span className="workspace-loading-dot" aria-hidden="true" />
      <span>Opening {name}…</span>
    </div>
  </div>
);
const StepsCanvas = lazy(loadStepsCanvas);
const BoxHelper = lazy(() => import('./BoxHelper.jsx'));
const ExecutionSettings = lazy(() => import('./ExecutionSettings.jsx'));
const RunPanel = lazy(() => import('./RunPanel.jsx'));
const QuickStart = lazy(() => import('./QuickStart.jsx'));
const NewFlowDetails = lazy(() => import('./NewFlowDetails.jsx'));
const ProjectDetails = lazy(() => import('./ProjectDetails.jsx'));
const DefaultFoldersModal = lazy(() => import('./DefaultFoldersModal.jsx'));
const RestorePointsModal = lazy(() => import('./RestorePointsModal.jsx'));
const MediaHealthModal = lazy(() => import('./MediaHealthModal.jsx'));
const ProjectFilesDrawer = lazy(() => import('./ProjectFilesDrawer.jsx'));
const StorageManagerModal = lazy(() => import('./StorageManagerModal.jsx'));
const PackageProjectModal = lazy(() => import('./PackageProjectModal.jsx'));
const AboutPage = lazy(loadAboutPage);
const SceneStudio = lazy(loadSceneStudio);
const PictureEditor = lazy(loadPictureEditor);
const HelpPage = lazy(loadHelpPage);
const BrainWindow = lazy(() => import('./BrainPage.jsx').then((m) => ({ default: m.BrainWindow })));
const MovieEditor = lazy(loadMovieEditor);
const StudioPage = lazy(loadStudioPage);
const PluginsPanel = lazy(loadPluginsPanel);
const TemplateGallery = lazy(() => import('./TemplateGallery.jsx'));
const Welcome = lazy(() => import('./Welcome.jsx'));
const FirstRun = lazy(() => import('./FirstRun.jsx')); // #219: set up this computer
const BrandKitModal = lazy(() => Promise.all([import('./project-tools.css'), import('./BrandKitModal.jsx')]).then(([, m]) => m));
const SchedulePanel = lazy(() => import('./SchedulePanel.jsx'));
const ChatPanel = lazy(() => import('./ChatPanel.jsx'));

const STORAGE_KEY = 'anythingoflow-autosave';
const AUTO_SAVE_KEY = 'anythingoflow-autosave-enabled';
const DISK_AUTO_SAVE_KEY = 'flows-disk-autosave';
const ASK_EXIT_KEY = 'anythingoflow-ask-before-exit';
const WORKFLOW_BASELINE_KEY = 'anythingoflow-workflow-file-baseline';
const desktop = window.desktop; // undefined when running in a plain browser

const newId = () => `step-${crypto.randomUUID()}`;
const WELCOME_KEY = 'flows-welcome-seen';
const NEW_FOLDER_KEY = 'flows-new-flow-folder';
const PROJECT_KEY = 'flows-open-project'; // the open project's file, name and film link (persisted across restarts)
const PROJECT_FOLDER_KEY = 'flows-new-project-folder';
const EMPTY_PROJECT = { file: '', name: '', purpose: '', created: '', film: '', scenes: [], edits: [], missing: [] };
const SCHEDULES_KEY = 'flows-schedules';
const loadSchedules = () => { try { return JSON.parse(localStorage.getItem(SCHEDULES_KEY)) || []; } catch { return []; } };
// Desktop notification, shown only when Flows is not the window in front.
const notify = (title, body = '') => { try { if (!document.hasFocus()) new Notification(title, { body }); } catch { /* notifications are optional */ } };
const SHORTCUTS = [['Ctrl+K', 'Command palette'], ['Ctrl+1–7', 'Switch workspace'], ['Ctrl+Enter', 'Run workflow'], ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Ctrl+S', 'Save'], ['Ctrl+O', 'Open'], ['Ctrl+N', 'New workflow'],
  ['Ctrl+T', 'Templates'], ['Ctrl+D', 'Duplicate selected'], ['Ctrl+A', 'Select all'], ['Delete', 'Delete selected'], ['Esc', 'Clear selection'], ['F1', 'Help & guide']];
const emptyRun = () => ({ status: 'idle', steps: {}, message: '' });
const stopped = () => new DOMException('Run stopped.', 'AbortError');

function loadSaved() {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (!text) return { name: 'My workflow', nodes: [], edges: [] };
    const raw = JSON.parse(text);
    return { ...normalizeWorkflow(raw), filmProject: typeof raw.filmProject === 'string' ? raw.filmProject : '' };
  } catch {
    return { name: 'My workflow', nodes: [], edges: [], restoreError: 'Could not restore autosave. The stored data has been preserved. Open a workflow or start New to re-enable autosave.' };
  }
}

// Open workflow tabs come back when auto-save is on; the active project reference always comes back across restarts.
function loadSession() {
  const restored = readBoolean(localStorage, AUTO_SAVE_KEY) ? (() => { try { return restoreTabs(localStorage.getItem(TABS_KEY), normalizeWorkflow); } catch { return null; } })() : null;
  const project = restoreLastProject(typeof localStorage !== 'undefined' ? localStorage : null, PROJECT_KEY, EMPTY_PROJECT);
  if (restored) {
    const active = restored.tabs.find((tab) => tab.id === restored.activeId);
    return { ...active, tabs: restored.tabs, activeId: restored.activeId, project, restoredFromTabs: true };
  }
  const saved = loadSaved();
  const tab = createTab({ name: saved.name, nodes: saved.nodes, edges: saved.edges, filmProject: saved.filmProject });
  return { ...saved, savedSignature: undefined, tabs: [tab], activeId: tab.id, project, restoredFromTabs: false };
}

function Editor() {
  const [saved] = useState(loadSession);
  const [tabs, setTabs] = useState(saved.tabs);
  const [activeTabId, setActiveTabId] = useState(saved.activeId);
  const activeTabMeta = tabs.find((tab) => tab.id === activeTabId) || tabs[0];
  const updateActiveMeta = (patch) => setTabs((list) => list.map((tab) => tab.id === activeTabId ? { ...tab, ...patch } : tab));
  // The open project: one .anythingo file with every workflow tab and a link to the project's film (.films).
  const [project, setProject] = useState(saved.project);
  const projectFileRef = useRef(project.file);
  projectFileRef.current = project.file;
  const [projectChanged, setProjectChanged] = useState(false); // tabs added, closed or renamed, or the film link changed
  useEffect(() => {
    persistLastProject(localStorage, PROJECT_KEY, project);
  }, [project]);
  const [projectForm, setProjectForm] = useState(null); // { mode: 'new' | 'save', then } while the project form shows
  const [projectFolder, setProjectFolder] = useState(() => { try { return localStorage.getItem(PROJECT_FOLDER_KEY) || ''; } catch { return ''; } });
  const [newFlowFolder, setNewFlowFolder] = useState(() => { try { return localStorage.getItem(NEW_FOLDER_KEY) || ''; } catch { return ''; } });
  useEffect(() => { if (!projectFolder) desktop?.defaultProjectFolder?.().then((folder) => { if (folder) setProjectFolder(folder); }).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!newFlowFolder) desktop?.defaultFlowFolder?.().then((folder) => { if (folder) setNewFlowFolder(folder); }).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const projectFilm = filmTarget(project);
  const [autoSave, setAutoSave] = useState(() => readBoolean(localStorage, AUTO_SAVE_KEY));
  const [diskAutoSave, setDiskAutoSave] = useState(() => readBoolean(localStorage, DISK_AUTO_SAVE_KEY));
  const [askBeforeExit, setAskBeforeExit] = useState(() => readBoolean(localStorage, ASK_EXIT_KEY, true)); // on unless turned off (Naveen, 25 Nov 2026)
  const [showDefaultFolders, setShowDefaultFolders] = useState(false);
  const [noticeFolder, setNoticeFolder] = useState('');
  const [fileDropActive, setFileDropActive] = useState(false);
  const [name, setName] = useState(saved.name);
  const [filmProject, setFilmProject] = useState(saved.filmProject || '');
  const [nodes, setNodes] = useState(saved.nodes);
  const [edges, setEdges] = useState(saved.edges);
  const [showOrder, setShowOrder] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  // Thumbnails of attached and generated pictures on the step tiles (canvas button; remembered).
  const [showPictures, setShowPictures] = useState(() => { try { return localStorage.getItem('flows-show-pictures') !== 'off'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem('flows-show-pictures', showPictures ? 'on' : 'off'); } catch { /* optional */ } }, [showPictures]);
  const [darkMode, setDarkMode] = useState(() => { try { return localStorage.getItem('flows-theme') !== 'light'; } catch { return true; } }) /* dark unless the person chose light */;
  const [artStyle, setArtStyle] = useState(() => readStudioStyle(typeof localStorage !== 'undefined' ? localStorage : null));
  const [appliedArtStyle, setAppliedArtStyle] = useState(() => (isArtStyleThemeLoaded(artStyle) ? artStyle : 'classic'));
  const [devMode, setDevMode] = useState(() => { try { const v = localStorage.getItem('flows-dev-mode'); return v === '1' || v === 'true'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('flows-dev-mode', devMode ? '1' : '0'); } catch { /* optional */ } }, [devMode]);
  const [showStudio, setShowStudio] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [chatOpen, setChatOpen] = useState(false); // point 9: the chat panel, on every page
  const [chatInitialized, setChatInitialized] = useState(false);
  const [showPlugins, setShowPlugins] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [upgrade, setUpgrade] = useState(null);
  const [upgrading, setUpgrading] = useState(null);
  const [githubUpdate, setGithubUpdate] = useState(null);
  // New changes on GitHub main (#148): looked for at start and every 30 minutes; the banner opens the details card in About.
  useEffect(() => { const look = () => window.desktop?.appSourceCheck?.().then((found) => setGithubUpdate((was) => (isGithubUpdate(found) ? (was?.version === found.version ? was : found) : null))).catch(() => {}); look(); const timer = setInterval(look, 30 * 60 * 1000); return () => clearInterval(timer); }, []);
  // The update check at start no longer waits on the plugin list: a list that fails to load (offline) used to skip it.
  useEffect(() => { window.desktop?.pluginCatalog?.().then(async (view) => { const { applyCatalog } = await import('./presets.js'); applyCatalog(view.catalog); }).catch(() => {}).then(() => window.desktop?.appUpgradeCheck?.()).then((next) => { if (next) setUpgrade(next); }).catch(() => {}); return window.desktop?.onAppUpgrade?.((update) => setUpgrading(update)); }, []);
  // A new build in the update folder shows up while Studio is open too (#122): look again every 30 minutes.
  useEffect(() => { const timer = setInterval(() => { window.desktop?.appUpgradeCheck?.().then((next) => { if (next) setUpgrade((was) => (was?.version === next.version ? was : next)); }).catch(() => {}); }, 30 * 60 * 1000); return () => clearInterval(timer); }, []);
  const installUpgrade = async () => {
    setUpgrading({ done: 0, total: upgrade.bytes });
    try { const result = await window.desktop.appUpgradeInstall(); if (result?.stopped) setUpgrade({ ...upgrade, note: 'Stopped. You can upgrade any time.' }); else if (result?.ready) setUpgrade({ ...upgrade, note: 'Downloaded. Press Upgrade when you are ready.' }); }
    catch (error) { setUpgrade({ ...upgrade, note: plainError(error.message) }); }
    finally { setUpgrading(null); }
  };
  useEffect(() => { const open = () => setShowPlugins(true); window.addEventListener('flows-open-plugins', open); return () => window.removeEventListener('flows-open-plugins', open); }, []);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showBrain, setShowBrain] = useState(false); // the Studio brain, from the brain button beside Templates
  const [restorePointsModal, setRestorePointsModal] = useState({ open: false, targetFile: '' });
  const [showMediaHealth, setShowMediaHealth] = useState(false);
  const [mediaHealth, setMediaHealth] = useState(null);
  const [mediaHealthDismissed, setMediaHealthDismissed] = useState(false);
  const hasHealthBar = !!(mediaHealth?.summary && ((Number(mediaHealth.summary.missingCount) || 0) > 0 || (Number(mediaHealth.summary.brokenCutCount) || 0) > 0) && !mediaHealthDismissed);
  const [showProjectFiles, setShowProjectFiles] = useState(false);
  const [showStorageManager, setShowStorageManager] = useState(false);
  const [showBrandKits, setShowBrandKits] = useState(false);
  const [showPackageModal, setShowPackageModal] = useState(false);
  const [pluginsInitialSection, setPluginsInitialSection] = useState(null);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [schedules, setSchedules] = useState(loadSchedules);
  const [showSchedules, setShowSchedules] = useState(false);
  const scheduledRun = useRef(null); // name of the schedule whose run is in progress
  const scheduleState = useRef(null);
  const scheduleWaiting = useRef(false);
  const [showFirstRun, setShowFirstRun] = useState(false); // #219: shown once to a new computer, and any time from Settings.
  useEffect(() => {
    if (!desktop?.firstRunCheck) return;
    try { if (localStorage.getItem('flows-setup')) return; } catch { return; }
    let live = true;
    desktop.firstRunCheck().then((check) => { if (live && check?.computer && !check.computer.have?.comfyui) setShowFirstRun(true); }).catch(() => {}); // no answer: say nothing
    return () => { live = false; };
  }, [desktop]);
  const [showWelcome, setShowWelcome] = useState(false); // The start screen now greets new users; the welcome guide stays in the File menu.
  const [history, setHistory] = useState(() => createHistory(workflowSignature(saved.name, saved.nodes, saved.edges), { name: saved.name, nodes: saved.nodes, edges: saved.edges }));
  // The desktop app always starts on Make, the first page; the web page keeps the last choice.
  const [simple, setSimple] = useState(() => { if (desktop) return true; try { return localStorage.getItem('flows-simple-view') !== 'off'; } catch { return true; } });
  const [simpleStart, setSimpleStart] = useState(true); // the "What do you want to make?" screen
  const [headerMenu, setHeaderMenu] = useState(null);
  const headerMenusRef = useRef(null);
  const showMore = headerMenu === 'more';
  const setShowMore = (value) => setHeaderMenu(value ? 'more' : null);
  useEffect(() => {
    if (!headerMenu) return;
    const dismiss = (event) => {
      if (event.type === 'keydown') {
        if (event.key !== 'Escape') return;
        (headerMenu === 'more' ? document.querySelector('.workflow-controls .more-menu button') : headerMenusRef.current?.querySelector('button[aria-expanded="true"]'))?.focus();
      } else if (headerMenusRef.current?.contains(event.target) || (headerMenu === 'more' && event.target.closest?.('.workflow-controls .more-menu'))) return;
      setHeaderMenu(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', dismiss);
    };
  }, [headerMenu]);
  const simpleAnswersRef = useRef(null);
  const cardAnswersRef = useRef(null);
  const [stepsInitialized, setStepsInitialized] = useState(() => !simple);
  const changeSimple = (value) => {
    setSimple(value);
    if (!value) setStepsInitialized(true);
    try { localStorage.setItem('flows-simple-view', value ? 'on' : 'off'); } catch { /* Only a convenience. */ }
  };
  // People start on the first page, Make (Naveen, 7 Nov 2026: a new user must see the first page). Films opens by itself only
  // when Windows starts Studio to carry on a night's run.
  const [showMovie, setShowMovie] = useState(false);
  // The Editor tab is Studio Cut (#94). A request names the cut to open ('' = the open film's own cut).
  const [cutRequest, setCutRequest] = useState(null);
  const [projectSession, setProjectSession] = useState(0);
  const [projectRootSyncSeq, setProjectRootSyncSeq] = useState(0);
  const [showMake, setShowMake] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [editInitialized, setEditInitialized] = useState(false);
  const applyLoadedRef = useRef(null);
  const openDocumentRef = useRef(null);
  const openProjectRef = useRef(null);
  const tabSwitchRef = useRef(null);
  const appRef = useRef(null);
  useLayoutEffect(() => { // The Image, Video, Films and Studio pages sit under the same top bar (and health strip when shown) as Make and Steps.
    const top = appRef.current?.querySelector(':scope > header');
    if (!top) return undefined;
    const bar = appRef.current?.querySelector(':scope > .media-health-bar');
    const measure = () => appRef.current?.style.setProperty('--flows-header', `${top.offsetHeight + (bar ? bar.offsetHeight : 0)}px`);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(top);
    if (bar) watch.observe(bar);
    return () => watch.disconnect();
  }, [hasHealthBar]);
  const [editSection, setEditSection] = useState('image'); // the Image and Video tabs are one page showing different parts
  const [frameRequest, setFrameRequest] = useState(null); // a storyboard shot waiting for a picture from Image & Video
  useEffect(() => {
    const open = (e) => { setFrameRequest(e.detail); setEditSection(e.detail.video ? 'video' : 'image'); setEditInitialized(true); setShowEdit(true); };
    window.addEventListener('flows-generate-frame', open);
    const openFlow = async (e) => { try { openDocumentRef.current(await desktop.openFlowPath(e.detail), e.detail); openTab('steps'); } catch (error) { setNotice(plainError(error)); } };
    window.addEventListener('flows-open-flow', openFlow);
    // "Edit in Studio Cut" (Storyboard, Film sound): the Editor tab, with that cut ('' = the open film's own cut).
    const openCut = (e) => { setShowMovie(false); setShowEdit(false); setShowStudio(false); setMakeInitialized(true); setShowMake(true); setCutRequest({ cut: String(e.detail || ''), at: Date.now() }); };
    window.addEventListener('flows-open-cut', openCut);
    return () => { window.removeEventListener('flows-generate-frame', open); window.removeEventListener('flows-open-flow', openFlow); window.removeEventListener('flows-open-cut', openCut); };
  }, []);
  const [makeInitialized, setMakeInitialized] = useState(false);
  const [soundMode, setSoundMode] = useState(false);
  const activeTab = showStudio ? '3d' : showEdit ? 'image' : showMake ? 'editor' : showMovie ? (soundMode ? 'sound' : 'films') : simple ? 'make' : 'steps';
  // One tool window at a time, so a new one is never opened behind or on top of another.
  const closeTools = () => { setShowBrain(false); setShowPlugins(false); setShowTemplates(false); setShowSchedules(false); setShowHelp(false); setShowAbout(false); setHeaderMenu(null); }; // Settings too
  const openTool = (open) => () => { closeTools(); open(); };
  // A tool window (templates, Plugins, Guide, About, 3D Studio, schedules) closes the chat panel, so the two never sit on
  // top of each other (Naveen, 7 Nov 2026: Start from a template with the chat open).
  const toolOpen = showPlugins || showTemplates || showSchedules || showHelp || showBrain || showAbout || showStudio;
  useEffect(() => { if (toolOpen) setChatOpen(false); }, [toolOpen]);
  // A run cut off by a restart carries on when Windows opens Studio for it: open its film. Opened by a person, Studio stays on
  // the first page and says that a night stopped early (Naveen, 7 Nov 2026: a new user must see the first page).
  useEffect(() => { desktop?.filmOvernightPending?.().then((pending) => { const root = typeof pending === 'string' ? pending : pending?.root; if (!root) return; if (pending?.auto === false) { setNotice(`A night's run${pending.film ? ` of ${pending.film}` : ''} stopped before the end. Open it in Films > Storyboard to carry on or leave it.`); return; } try { localStorage.setItem('flows-film-folder', root); } catch { /* it opens the last film instead */ } setProject((p) => p.film ? p : { ...p, film: p.file ? filmLink(p.file, root) : root }); setMovieInitialized(true); setShowMovie(true); }).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const openTab = (id) => {
    closeTools();
    if (id === 'make' && activeTab === 'make' && !busy) setSimpleStart(true);
    const picture = id === 'image' || id === 'video';
    const studio = id === '3d' || id === 'new-scene';
    setShowMovie(id === 'films' || id === 'sound');
    setSoundMode(id === 'sound');
    setShowEdit(picture);
    setShowMake(id === 'editor');
    setShowStudio(studio);
    if (studio) setStudioInitialized(true);
    if (id === 'new-scene') setOpenedScenePlan({ newScene: true, id: Date.now() });
    if (id === 'make') changeSimple(true);
    if (id === 'steps') changeSimple(false);
    if (picture) { setEditSection(id); setEditInitialized(true); }
    if (id === 'films' || id === 'sound') setMovieInitialized(true);
    if (id === 'editor') setMakeInitialized(true);
  };
  const [movieInitialized, setMovieInitialized] = useState(false);
  const pendingAgentFilmCommands = useRef([]);
  useEffect(() => {
    if (movieInitialized || !desktop?.onAgentCommand) return undefined;
    return desktop.onAgentCommand((command) => {
      if (command?.name?.startsWith('studio3d_')) return;
      pendingAgentFilmCommands.current.push(command);
      setMovieInitialized(true);
    });
  }, [movieInitialized, desktop]);
  const [movieState, setMovieState] = useState(null);
  const [openedScenePlan, setOpenedScenePlan] = useState(null);
  const [storyboardReturn, setStoryboardReturn] = useState(null);
  const openFilmScene = (scene) => { setOpenedScenePlan({ linkedScene: scene }); openTab('3d'); };
  const backToStoryboard = (scene) => { setStoryboardReturn({ ...scene }); openTab('films'); };
  const [studioInitialized, setStudioInitialized] = useState(false);
  const commandPaletteOpen = useStudioStore((s) => s.commandPaletteOpen);
  const recentCommands = useStudioStore((s) => s.recentCommands);
  useEffect(() => {
    studioStore.getState().setActiveWorkspace(activeTab);
  }, [activeTab]);
  const [run, setRun] = useState(emptyRun);
  const [pending, setPending] = useState(null);
  const [logs, setLogs] = useState([]);
  const [vars, setVars] = useState({});
  const [tokens, setTokens] = useState({});
  const [notice, setNotice] = useState(saved.restoreError || '');
  const [autosaveBlocked, setAutosaveBlocked] = useState(!!saved.restoreError);
  const [sceneState, setSceneState] = useState(null);
  const [savedRevision, setSavedRevision] = useState(0);
  const savedWorkflow = useRef(saved.savedSignature ?? readBaseline(localStorage, WORKFLOW_BASELINE_KEY,
    saved.nodes.length ? '' : workflowSignature(saved.name, saved.nodes, saved.edges)));
  const closeState = useRef(null);
  const shortcutState = useRef(null);
  const runControl = useRef(null);
  const respond = useRef(null);
  const stepMode = useRef(false);
  const simpleRef = useRef(false); // true while a run started from the simple view's Make button
  const busy = run.status === 'running';
  const screenToFlowRef = useRef(null);
  const fitPending = useRef(true);
  const selectedNodes = nodes.filter((node) => node.selected);
  const selectedEdges = edges.filter((edge) => edge.selected);
  const selected = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const selectedResult = selected && run.steps[selected.id];
  const selectedValues = useMemo(() => selected ? availableValues(nodes, edges, selected.id) : [], [selected, nodes, edges]);
  useEffect(() => {
    studioStore.getState().setSelection({
      workspace: activeTab,
      itemId: selected?.id || '',
      itemLabel: selected?.data?.title || '',
      kind: selected?.data?.stepType || '',
    });
  }, [activeTab, selected?.id, selected?.data?.title, selected?.data?.stepType]);
  const workflowDirty = useMemo(() => {
    try { return workflowSignature(name, nodes, edges) !== savedWorkflow.current; }
    catch { return true; }
  }, [name, nodes, edges, savedRevision]);
  useEffect(() => {
    try { localStorage.setItem('flows-theme', darkMode ? 'dark' : 'light'); } catch { /* optional preference */ }
  }, [darkMode]);
  useEffect(() => {
    writeStudioStyle(typeof localStorage !== 'undefined' ? localStorage : null, artStyle);
    if (isArtStyleThemeLoaded(artStyle)) {
      setAppliedArtStyle(artStyle);
      return undefined;
    }
    let cancelled = false;
    loadArtStyleTheme(artStyle).then(() => {
      if (!cancelled) setAppliedArtStyle(artStyle);
    });
    return () => { cancelled = true; };
  }, [artStyle]);
  // The window has no separate title bar, so the taskbar and Alt+Tab show the workflow's name.
  useEffect(() => { document.title = `${project.name || 'Untitled project'}${name ? ` · ${name}` : ''} — AnythingO Studio`; }, [name, project.name]);
  const orderInfo = useMemo(() => {
    try { return { nodes: runOrder(nodes, edges) }; }
    catch (error) { return { nodes: [], error: error.message }; }
  }, [nodes, edges]);
  const onAddPicture = useCallback(async (id) => {
    if (!desktop || runControl.current) return;
    const picked = await desktop.pickFiles('picture');
    if (picked?.length) setNodes((nds) => nds.map((n) => n.id === id ? { ...n, data: { ...n.data, files: [...n.data.files, ...picked] } } : n));
  }, [setNodes]);
  const onCardChange = useCallback((id, fieldId, value) => {
    if (runControl.current) return;
    setNodes((nds) => nds.map((n) => n.id !== id ? n : { ...n, data: { ...n.data, ...applyCardField(n.data, fieldId, value) } }));
  }, [setNodes]);
  const orderNumbers = useMemo(() => Object.fromEntries(orderInfo.nodes.map((n, i) => [n.id, i + 1])), [orderInfo]);
  const renderedNodes = useMemo(() => {
    const displayNodes = nodes.map((node) => ({ ...node,
      data: { ...node.data, order: orderNumbers[node.id], runStatus: run.steps[node.id]?.status, runProgress: run.steps[node.id]?.progress, runOutcome: run.steps[node.id]?.outcome, runOutput: run.steps[node.id]?.output, showPictures, onCardChange, onAddPicture, locked: run.status === 'running' },
    }));
    return run.status === 'idle' ? displayNodes : separateOverlappingSteps(displayNodes);
  }, [nodes, run.steps, run.status, showPictures, orderNumbers, onCardChange, onAddPicture]);
  // Paths out of Decisions and Loops are labelled with the outcome they belong to.
  const renderedEdges = useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return edges.map((edge) => {
      if (isBackEdge(edge, byId)) return { ...edge, label: 'Next item', className: 'edge-back' };
      const source = byId.get(edge.source);
      const handle = source && outputHandles(source.data)?.find((h) => h.id === (edge.sourceHandle || 'default'));
      return handle ? { ...edge, label: handle.label, className: `edge-${source.data.stepType}` } : edge;
    });
  }, [nodes, edges]);

  const autosaveDirtyRef = useRef(false);
  const autosavePayloadRef = useRef(null);
  autosavePayloadRef.current = { name, nodes, edges, filmProject, autosaveBlocked, autoSave, tabs, activeTabId, project };
  const flushAutosave = useCallback(() => {
    const p = autosavePayloadRef.current;
    if (!autosaveDirtyRef.current || !p || !p.autoSave || p.autosaveBlocked) return;
    autosaveDirtyRef.current = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ name: p.name, nodes: p.nodes, edges: p.edges, filmProject: p.filmProject }));
      localStorage.setItem(TABS_KEY, serializeTabs(p.tabs.map((tab) => tab.id === p.activeTabId ? { ...tab, name: p.name, nodes: p.nodes, edges: p.edges, filmProject: p.filmProject, savedSignature: savedWorkflow.current } : tab), p.activeTabId));
      persistLastProject(localStorage, PROJECT_KEY, p.project);
    }
    catch { setNotice('Autosave is unavailable. Use Save to keep your workflow.'); }
  }, []);
  useEffect(() => {
    if (!autoSave || autosaveBlocked) { autosaveDirtyRef.current = false; return undefined; }
    autosaveDirtyRef.current = true;
    const timer = setTimeout(flushAutosave, 250);
    return () => clearTimeout(timer);
  }, [name, nodes, edges, filmProject, autosaveBlocked, autoSave, tabs, activeTabId, savedRevision, project, flushAutosave]);
  useEffect(() => {
    const flush = () => flushAutosave();
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      flushAutosave();
    };
  }, [flushAutosave]);
  useEffect(() => () => runControl.current?.abort(), []);

  // Undo history. Adding, removing or loading steps is recorded at once; other edits (moving steps, typing)
  // once editing pauses briefly. Selecting steps is not a change.
  const historyRef = useRef(history);
  historyRef.current = history;
  const recordCurrent = (h) => {
    try {
      return record(h, workflowSignature(name, nodes, edges),
        { name, nodes: nodes.map((node) => ({ ...node, selected: false })), edges: edges.map((edge) => ({ ...edge, selected: false })) });
    } catch { return h; } // An invalid moment mid-edit is skipped.
  };
  useEffect(() => {
    if (busy) return undefined;
    const last = historyCurrent(historyRef.current).snapshot;
    if (last.nodes.length !== nodes.length || last.edges.length !== edges.length) {
      setHistory(recordCurrent);
      return undefined;
    }
    const timer = setTimeout(() => setHistory(recordCurrent), 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, nodes, edges, busy]);
  const goHistory = (direction) => {
    if (runControl.current) return;
    const base = recordCurrent(history); // keep an edit that was not recorded yet, so Redo can bring it back
    const next = historyStep(base, direction);
    if (next === base) { if (base !== history) setHistory(base); return; }
    const { snapshot } = historyCurrent(next);
    setHistory(next);
    setName(snapshot.name); setNodes(snapshot.nodes); setEdges(snapshot.edges);
  };
  const closeWelcome = () => {
    setShowWelcome(false);
    try { localStorage.setItem(WELCOME_KEY, 'true'); } catch { /* shows again next time */ }
  };

  const onConnectValidated = useCallback((next) => {
    if (runControl.current) return;
    try { runOrder(nodes, next); setEdges(next); setNotice(''); }
    catch (error) { setNotice(plainError(error)); }
  }, [nodes, setEdges]);

  const onDrop = useCallback((e) => {
    e.preventDefault();
    if (runControl.current) return;
    // Files dropped from Explorer onto a step card are attached to that step (its picture shows on the card).
    const dropped = [...(e.dataTransfer.files || [])];
    if (dropped.length) {
      const id = e.target.closest?.('.react-flow__node')?.dataset.id;
      const files = dropped.map((f) => ({ name: f.name, path: desktop?.pathForFile?.(f) || '', size: f.size }));
      if (!id) { setNotice('Drop the picture onto a step card to attach it to that step.'); return; }
      setNodes((nds) => nds.map((n) => n.id === id ? { ...n, selected: true, data: { ...n.data, files: [...n.data.files, ...files] } } : { ...n, selected: false }));
      return;
    }
    const stepType = e.dataTransfer.getData('application/anythingoflow');
    if (!stepType) return;
    const position = screenToFlowRef.current
      ? screenToFlowRef.current({ x: e.clientX, y: e.clientY })
      : { x: e.clientX, y: e.clientY };
    const node = {
      id: newId(), type: 'step', position, selected: true,
      data: { stepType, title: typeInfo(stepType).label, description: '', files: [], details: [], status: 'todo' },
    };
    setNodes((nds) => nds.map((n) => ({ ...n, selected: false })).concat(node));
  }, [setNodes]);

  const updateSelected = (patch) => {
    if (runControl.current || !selected) return;
    const data = { ...selected.data, ...patch };
    setNodes((nds) => nds.map((n) => (n.id === selected.id ? { ...n, data: { ...n.data, ...patch } } : n)));
    // Removing a Decision outcome (or changing type) removes the paths drawn from it.
    const handles = outputHandles(data)?.map((h) => h.id);
    setEdges((eds) => eds.filter((e) => e.source !== selected.id || !handles || handles.includes(e.sourceHandle || 'default'))
      .filter((e) => e.target !== selected.id || e.targetHandle !== 'next' || data.stepType === 'loop')
      .filter((e) => e.target !== selected.id || data.stepType !== 'start'));
  };

  const deleteSelected = () => {
    if (runControl.current) return;
    const ids = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
    setNodes((nds) => nds.filter((node) => !ids.has(node.id)));
    setEdges((eds) => eds.filter((edge) => !edge.selected && !ids.has(edge.source) && !ids.has(edge.target)));
  };

  const duplicateSelected = () => {
    if (runControl.current) return;
    try {
      const copy = duplicateSelection(nodes, edges, newId);
      setNodes(copy.nodes); setEdges(copy.edges);
      setNotice('Copied steps keep their settings and connections between selected steps. Check any references to other steps.');
    } catch (error) { setNotice(plainError(error)); }
  };

  const selectAll = () => {
    if (runControl.current) return;
    setNodes((current) => current.map((node) => ({ ...node, selected: true })));
  };

  const clearSelection = () => {
    setNodes((current) => current.map((node) => ({ ...node, selected: false })));
    setEdges((current) => current.map((edge) => ({ ...edge, selected: false })));
  };

  const addFiles = async (browserFiles) => {
    const picked = desktop
      ? await desktop.pickFiles()
      : [...browserFiles].map((f) => ({ name: f.name, path: '', size: f.size }));
    if (picked.length && !runControl.current) setNodes((nds) => nds.map((node) => node.id === selected.id
      ? { ...node, data: { ...node.data, files: [...node.data.files, ...picked] } } : node));
  };

  const markWorkflowSaved = (signature) => {
    savedWorkflow.current = signature;
    writePreference(localStorage, WORKFLOW_BASELINE_KEY, signature);
    setSavedRevision((revision) => revision + 1);
  };

  // File > Export workflow: one workflow as a .flow file, to share it on its own.
  const exportWorkflow = async () => {
    const workflow = { app: 'Flows', version: 1, name, ...(activeTabMeta.purpose ? { purpose: activeTabMeta.purpose } : {}), nodes, edges, ...(filmProject ? { filmProject } : {}) };
    try {
      if (desktop) await desktop.saveWorkflow(JSON.stringify(workflow, null, 2), name, { folder: folderOf(project.file) });
      else downloadJson(workflow, `${name || 'workflow'}.flow`);
    } catch (error) { setNotice(`Could not export: ${plainError(error)}`); }
  };

  // Every workflow tab, in order, as the project file stores them (the front tab from the editor's state).
  const liveTabs = () => tabs.map((tab) => tab.id === activeTabId ? { ...tab, name, nodes, edges, filmProject, savedSignature: savedWorkflow.current } : tab);
  const projectJson = (fields = project, list = liveTabs()) => JSON.stringify(projectDocument({ ...fields,
    active: list.findIndex((tab) => tab.id === activeTabId), workflows: list }), null, 2);
  // After a save every tab counts as saved.
  // `saved` (from project-save) says which file in flows\ each workflow went to, in tab order.
  const markProjectSaved = (list, saved) => {
    const fileOf = (id) => saved?.workflows?.[list.findIndex((item) => item.id === id)];
    setTabs((current) => current.map((tab) => { const done = list.find((item) => item.id === tab.id); return done ? { ...tab, savedSignature: workflowSignature(done.name, done.nodes, done.edges), needsDetails: false, ...(fileOf(tab.id) ? { file: fileOf(tab.id) } : {}) } : tab; }));
    if (saved) setProject((p) => ({ ...p, scenes: p.scenes.map((part, i) => ({ ...part, file: saved.scenes?.[i] || part.file })), edits: p.edits.map((part, i) => ({ ...part, file: saved.edits?.[i] || part.file })) }));
    markWorkflowSaved(workflowSignature(name, nodes, edges));
    setProjectChanged(false);
  };
  // Save (Ctrl+S) saves the whole project to its .anythingo file. A project without a file asks for a name and folder first.
  const save = async (asNew = false) => {
    try { if (filmSession.dirty()) filmSession.save(); } catch (error) { setNotice(plainError(error)); return false; }
    if (!desktop) {
      downloadJson(JSON.parse(projectJson({ ...project, name: project.name || name || 'My project' })), `${project.name || 'project'}.anythingo`);
      markProjectSaved(liveTabs());
      return true;
    }
    if (!project.file || asNew === true) return new Promise((resolve) => setProjectForm({ mode: 'save', then: resolve }));
    try {
      const list = liveTabs();
      const saved = await desktop.projectSave(project.file, projectJson(project, list));
      markProjectSaved(list, saved);
      return true;
    } catch (error) { setNotice(`Could not save the project: ${plainError(error)}`); return false; }
  };
  // The project form's Create / Save: makes the project folder and its .anythingo file.
  const finishProjectForm = async (details) => {
    const form = projectForm;
    const fields = { name: details.name, purpose: details.purpose, created: new Date().toISOString(), film: form.mode === 'save' ? project.film : '',
      scenes: form.mode === 'save' ? project.scenes : [], edits: form.mode === 'save' ? project.edits : [] };
    const list = form.mode === 'new' ? [createTab({ name: 'Workflow 1' })] : liveTabs();
    const inside = form.mode === 'save' && !!filmRoot();
    const file = desktop ? await desktop.projectCreate(details.folder, details.name, projectJson(fields, list), inside) : '';
    if (details.folder && !inside) { setProjectFolder(details.folder); writePreference(localStorage, PROJECT_FOLDER_KEY, details.folder); }
    // A film opened before the first save keeps its place; a film inside the new folder is linked relatively.
    const next = { ...EMPTY_PROJECT, ...fields, file, film: fields.film && file ? filmLink(file, filmTarget(project) || fields.film) : fields.film };
    // Saved once more: the film link is relative once the file has a folder, and each workflow learns its file in flows\.
    const saved = file ? await desktop.projectSave(file, projectJson(next, list)) : null;
    const placed = saved ? list.map((tab, i) => ({ ...tab, file: saved.workflows?.[i] || tab.file })) : list;
    setProjectForm(null);
    if (form.mode === 'new') showProject(next, placed, 0);
    else { setProject(next); markProjectSaved(list, saved); }
    form.then?.(true);
  };
  // A project opened from an older film (no .anythingo yet) saves its file into that film's folder.
  const filmRoot = () => (!project.file && /^(?:[A-Za-z]:[\\/]|\/)/.test(project.film) ? (/\.(films|json)$/i.test(project.film) ? folderOf(project.film) : project.film) : '');
  // Everything Studio makes while a project is open goes in the project's folder (outputs, 3D, edits, pictures saved).
  const projectHome = folderOf(project.file) || filmRoot();
  const mediaHealthReqRef = useRef(0);
  const lastRootSyncRef = useRef({ init: false, file: project.file, home: projectHome, session: projectSession });
  const refreshMediaHealth = useCallback(async () => {
    const reqId = ++mediaHealthReqRef.current;
    if (!desktop?.mediaHealthScan) return null;
    try {
      const scan = await desktop.mediaHealthScan();
      if (mediaHealthReqRef.current !== reqId) return null;
      if (scan && typeof scan === 'object') { setMediaHealth(scan); return scan; }
    } catch { /* non-blocking background health scan */ }
    return null;
  }, [desktop]);
  useEffect(() => {
    const reqId = ++mediaHealthReqRef.current;
    setMediaHealth(null);
    setMediaHealthDismissed(false);
    const prev = lastRootSyncRef.current;
    const rootChanged = !prev.init
      ? Boolean(projectHome)
      : (prev.file !== project.file || prev.home !== projectHome || prev.session !== projectSession);
    lastRootSyncRef.current = { init: true, file: project.file, home: projectHome, session: projectSession };
    let live = true;
    (async () => {
      if (rootChanged) {
        try { await desktop?.projectRootSet?.(projectHome)?.catch?.(() => {}); } catch { /* non-blocking */ }
        if (!live || mediaHealthReqRef.current !== reqId) return;
        setProjectRootSyncSeq((s) => s + 1);
      }
      await refreshMediaHealth();
    })();
    return () => {
      live = false;
      mediaHealthReqRef.current += 1;
    };
  }, [project.file, projectHome, projectFilm, projectSession, refreshMediaHealth]);
  useEffect(() => {
    const savedFile = saved.project?.file;
    if (!savedFile || !desktop?.projectOpenPath) return undefined;
    let live = true;
    const restoredDirty = Boolean(
      saved.restoredFromTabs && (
        saved.tabs?.some((tab) => isTabDirty(tab)) ||
        workflowSignature(saved.name, saved.nodes, saved.edges) !== saved.savedSignature
      )
    );
    desktop.projectOpenPath(savedFile).then((opened) => {
      if (!live) return;
      if (opened === null || opened === undefined) return;
      if (opened?.missing === true) {
        setProject((cur) => (cur.file === savedFile ? EMPTY_PROJECT : cur));
        persistLastProject(localStorage, PROJECT_KEY, EMPTY_PROJECT);
        return;
      }
      if (typeof opened?.text === 'string' && opened.text) {
        try {
          const read = readProject(JSON.parse(opened.text), normalizeWorkflow);
          if (projectFileRef.current !== savedFile) return;
          const list = read.workflows.map((wf) => createTab({
            name: wf.name, nodes: wf.nodes, edges: wf.edges,
            purpose: wf.purpose, filmProject: wf.filmProject, source: wf.source, file: wf.file,
          }));
          const ready = list.length ? list : [createTab({ name: 'Workflow 1' })];
          const front = ready[Math.min(read.active, ready.length - 1)] || ready[0];
          setProject((cur) => (cur.file === savedFile ? {
            ...EMPTY_PROJECT,
            file: opened.file || savedFile,
            name: read.name,
            purpose: read.purpose,
            created: read.created,
            film: read.film,
            scenes: read.scenes,
            edits: read.edits,
            missing: read.missing,
          } : cur));
          if (!restoredDirty) {
            setTabs(ready);
            setActiveTabId(front.id);
            setName(front.name);
            setFilmProject(front.filmProject || '');
            setNodes(front.nodes);
            setEdges(front.edges);
            setHistory(createHistory(
              workflowSignature(front.name, front.nodes, front.edges),
              { name: front.name, nodes: front.nodes, edges: front.edges }
            ));
            markWorkflowSaved(front.savedSignature ?? workflowSignature(front.name, front.nodes, front.edges));
            setProjectChanged(false);
            fitPending.current = true;
          }
        } catch { /* Keep current project if opened payload is unparseable. */ }
      }
    }).catch(() => {
      if (!live) return;
      setProject((cur) => (cur.file === savedFile ? EMPTY_PROJECT : cur));
      persistLastProject(localStorage, PROJECT_KEY, EMPTY_PROJECT);
    });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const hadProjectFilmRef = useRef(Boolean(projectFilm));
  const prevFilmSessionRef = useRef(projectSession);
  useEffect(() => {
    const sessionChanged = prevFilmSessionRef.current !== projectSession;
    prevFilmSessionRef.current = projectSession;
    if (movieInitialized) {
      hadProjectFilmRef.current = Boolean(projectFilm);
      return;
    }
    if (projectFilm) {
      hadProjectFilmRef.current = true;
      desktop?.filmBoardRead?.(projectFilm).catch(() => {});
    } else if (hadProjectFilmRef.current || sessionChanged) {
      hadProjectFilmRef.current = false;
      desktop?.filmBoardClear?.().catch(() => {});
    }
  }, [projectFilm, movieInitialized, projectSession]); // eslint-disable-line react-hooks/exhaustive-deps
  const openProjectFolder = () => { if (projectHome && desktop?.showFolder) desktop.showFolder(projectHome).catch(() => {}); };
  const openRestorePoints = (targetFile = '') => {
    setHeaderMenu(null);
    setShowMediaHealth(false);
    setRestorePointsModal({ open: true, targetFile: typeof targetFile === 'string' ? targetFile : '' });
  };
  const openMediaHealth = () => {
    setHeaderMenu(null);
    setShowMediaHealth(true);
  };
  const handleRestoredVersion = async (res) => {
    if (!res?.restored) return;
    if (res.reloadHint === 'project' && project.file && desktop?.projectOpenPath) {
      try {
        const reopened = await desktop.projectOpenPath(project.file);
        if (reopened) loadProject(reopened);
      } catch { /* keep current view if reload fails */ }
    } else if (res.reloadHint === 'scene' && res.targetFile) {
      const linkedMatch = /^(.+?)[\\/]3d-scenes[\\/]([a-f0-9-]{36})\.scene$/i.exec(res.targetFile);
      if (linkedMatch && desktop?.filmStudioOpen) {
        try {
          const reopened = await desktop.filmStudioOpen(linkedMatch[1], { sceneId: linkedMatch[2] });
          if (reopened) setOpenedScenePlan({ linkedScene: reopened, forceReload: true, id: Date.now() });
        } catch { /* ignore */ }
      } else if (desktop?.openScenePath) {
        try {
          const opened = await desktop.openScenePath(res.targetFile);
          if (opened?.text) setOpenedScenePlan({ scenePlan: opened.text, file: opened.file || res.targetFile, forceReload: true, id: Date.now() });
        } catch { /* ignore */ }
      }
    }
    window.dispatchEvent(new CustomEvent('flows-workspace-restored', { detail: res }));
    refreshMediaHealth();
  };
  const cancelProjectForm = () => { const form = projectForm; setProjectForm(null); form?.then?.(false); };

  // Asks Save / Don't Save / Cancel when the project has unsaved work. True means it is fine to go on.
  const projectDirty = () => projectChanged || workflowDirty || tabs.some((tab) => tab.id !== activeTabId && isTabDirty(tab));
  // The 3D scene and the Editor count too (25 Nov 2026): a box added in 3D Studio was lost without a word when another
  // project was opened or a new one started, because only the workflows were asked about.
  const settleProject = async (why) => {
    const scene = !!sceneState?.dirty, movie = !!movieState?.dirty;
    const workflows = projectDirty() && !(!nodes.length && tabs.length === 1 && !project.file && !projectChanged);
    if (!workflows && !scene && !movie) return true;
    const what = workflows ? (project.name || 'this project') : scene && !movie ? 'the 3D scene' : movie && !scene ? 'the edit' : 'the 3D scene and the edit';
    const title = `Save changes to ${what} before ${why}?`;
    const choice = desktop?.confirmSave ? await desktop.confirmSave(title, "If you don't save, the changes are lost.")
      : confirm(`${title}\n\nOK saves first. Cancel goes on without saving.`) ? 'save' : 'discard';
    if (choice === 'cancel') return false;
    if (choice !== 'save') return true;
    if (scene && !await sceneState.save?.()) return false;
    if (movie && movieState.save && !await movieState.save()) return false;
    return workflows ? save() : true;
  };
  // Puts a project on screen: its workflows become the tabs, and Films shows its film.
  const showProject = (next, list, active) => {
    const ready = list.length ? list : [createTab({ name: 'Workflow 1' })];
    const front = ready[Math.min(active, ready.length - 1)] || ready[0];
    setProject(next);
    setTabs(ready);
    setActiveTabId(front.id);
    showDocument(front);
    setProjectChanged(false);
    setOpenedScenePlan(null);
    setCutRequest(null);
    setFrameRequest(null);
    setProjectSession((s) => s + 1);
  };
  const newProject = async () => {
    if (runControl.current) { setNotice('Stop the run first, then start a new project.'); return; }
    if (!await settleProject('starting a new project')) return;
    if (!desktop) { showProject({ ...EMPTY_PROJECT, name: 'My project' }, [createTab({ name: 'Workflow 1' })], 0); return; }
    setProjectForm({ mode: 'new' });
  };
  // Opens a .anythingo project (or the project beside a .films film). A film with no project opens without a false unsaved dot.
  const loadProject = (opened) => {
    if (!opened) return;
    if (!opened.text) {
      const film = opened.film || opened.root || '';
      const label = (/project\.json$/i.test(film) ? folderOf(film) : film).split(/[\\/]/).pop().replace(/\.films$/i, '');
      showProject({ ...EMPTY_PROJECT, name: label, film }, [createTab({ name: 'Workflow 1' })], 0);
      setNotice('This film has no project file yet. Save (Ctrl+S) makes one.');
      return;
    }
    const read = readProject(JSON.parse(opened.text), normalizeWorkflow);
    const list = read.workflows.map((wf) => createTab({ name: wf.name, nodes: wf.nodes, edges: wf.edges, purpose: wf.purpose, filmProject: wf.filmProject, source: wf.source, file: wf.file }));
    showProject({ ...EMPTY_PROJECT, file: opened.file, name: read.name, purpose: read.purpose, created: read.created, film: read.film, scenes: read.scenes, edits: read.edits, missing: read.missing }, list, read.active);
    if (read.missing.length) setNotice(`${read.missing.length === 1 ? 'One part of this project is' : `${read.missing.length} parts of this project are`} missing: ${read.missing.map((m) => `${m.file} (${m.why || 'not found'})`).join(', ')}. The rest opened.`);
  };
  const openProject = async (opened) => {
    if (runControl.current) { setNotice('Stop the run first, then open another project.'); return; }
    if (opened?.file && project.file && opened.file.toLowerCase() === project.file.toLowerCase()) { setNotice(`${project.name || 'This project'} is already open.`); return; } // already open
    if (!await settleProject('opening another project')) return;
    try { loadProject(opened || await desktop.projectOpen()); }
    catch (error) { setNotice(`Could not open the project: ${plainError(error.message || error)}`); }
  };
  openProjectRef.current = openProject;
  tabSwitchRef.current = openTab;
  // Films picked or made a film: the project now points to it (and adopts its name when no .anythingo file exists yet).
  const linkFilm = useCallback((target) => {
    setProject((p) => {
      const film = p.file ? filmLink(p.file, target) : target;
      const derivedName = !p.file && target
        ? String(target).replace(/[\\/]+$/, '').split(/[\\/]/).pop().replace(/\.(films|json)$/i, '')
        : '';
      const nextName = (!p.file && derivedName && derivedName !== 'project') ? derivedName : p.name;
      if (film === p.film && nextName === p.name) return p;
      if (p.file) setProjectChanged(true);
      return { ...p, film, name: nextName };
    });
  }, []);

  // Workflow tabs. Only the tab in front lives in the editor; switching stores it and shows the other one.
  const currentSnapshot = () => ({ name, filmProject, savedSignature: savedWorkflow.current, history, run, logs, vars, tokens,
    nodes: nodes.map((node) => ({ ...node, selected: false })), edges: edges.map((edge) => ({ ...edge, selected: false })) });
  const showDocument = (tab) => {
    setName(tab.name); setFilmProject(tab.filmProject || ''); setNodes(tab.nodes); setEdges(tab.edges);
    setRun(tab.run || emptyRun()); setLogs(tab.logs || []); setVars(tab.vars || {}); setTokens(tab.tokens || {});
    setHistory(tab.history || createHistory(workflowSignature(tab.name, tab.nodes, tab.edges), { name: tab.name, nodes: tab.nodes, edges: tab.edges }));
    setNotice(''); setAutosaveBlocked(false); setSimpleStart(false);
    markWorkflowSaved(tab.savedSignature ?? workflowSignature(tab.name, tab.nodes, tab.edges));
    fitPending.current = true;
  };
  const switchTab = (id) => {
    if (id === activeTabId) return;
    if (runControl.current) { setNotice('Stop the run first, then switch to another workflow.'); return; }
    const target = tabs.find((tab) => tab.id === id);
    if (!target) return;
    const snapshot = currentSnapshot();
    setTabs((list) => list.map((tab) => tab.id === activeTabId ? { ...tab, ...snapshot } : tab));
    setActiveTabId(id);
    showDocument(target);
  };
  // Keeps the current workflow in its own tab and opens a new tab beside it.
  const addTab = (fields = {}) => {
    const snapshot = currentSnapshot();
    const tab = createTab(fields);
    setTabs((list) => {
      const next = list.map((item) => item.id === activeTabId ? { ...item, ...snapshot } : item);
      next.splice(next.findIndex((item) => item.id === activeTabId) + 1, 0, tab);
      return next;
    });
    setActiveTabId(tab.id);
    showDocument(tab);
    setProjectChanged(true);
    return tab;
  };
  const otherDirtyTabs = tabs.filter((tab) => tab.id !== activeTabId && isTabDirty(tab));
  const closeWorkflowTab = async (id) => {
    const isActive = id === activeTabId;
    if (isActive && runControl.current) { setNotice('Stop the run first, then close this workflow.'); return; }
    const tab = isActive ? { ...activeTabMeta, name, nodes, edges, filmProject, savedSignature: savedWorkflow.current } : tabs.find((item) => item.id === id);
    if (!tab) return;
    // Closing a tab takes the workflow out of the project. A workflow with steps is only taken out after a yes.
    if (tab.nodes.length) {
      const choice = desktop?.confirmCloseTab ? await desktop.confirmCloseTab(tabTitle(tab))
        : confirm(`Take "${tabTitle(tab)}" out of this project? Press Cancel to keep it.`) ? 'discard' : 'cancel';
      if (choice === 'cancel' || !choice) return;
      if (choice === 'save' && !await exportOne(tab, isActive)) return;
    }
    const next = closeTab(tabs, id, activeTabId);
    setTabs(next.tabs);
    setProjectChanged(true);
    if (isActive) {
      setActiveTabId(next.activeId);
      showDocument(next.tabs.find((item) => item.id === next.activeId));
    }
  };
  // "Save" when closing a tab keeps a copy of that workflow as its own .flow file, since the tab leaves the project.
  const exportOne = async (tab, isActive) => {
    const doc = isActive ? { ...tab, name, nodes, edges } : tab;
    const workflow = { app: 'Flows', version: 1, name: doc.name, ...(doc.purpose ? { purpose: doc.purpose } : {}), nodes: doc.nodes, edges: doc.edges };
    try {
      if (!desktop) { downloadJson(workflow, `${doc.name || 'workflow'}.flow`); return true; }
      return !!await desktop.saveWorkflow(JSON.stringify(workflow, null, 2), doc.name, { folder: folderOf(project.file) });
    } catch (error) { setNotice(`Could not save: ${plainError(error)}`); return false; }
  };
  const finishDetails = (details) => {
    setName(details.name);
    if (details.folder) {
      setNewFlowFolder(details.folder);
      try { localStorage.setItem(NEW_FOLDER_KEY, details.folder); } catch {}
    }
    updateActiveMeta({ needsDetails: false, purpose: details.purpose, ...(details.folder ? { folder: details.folder } : {}) });
    setProjectChanged(true);
  };

  const applyLoaded = (text, fromFile = true) => {
    applyLoadedRef.current = applyLoaded;
    if (runControl.current) return;
    const raw = JSON.parse(text);
    const wf = normalizeWorkflow(raw);
    if (fromFile) setShowMovie(false);
    setFilmProject(typeof raw.filmProject === 'string' && /^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(raw.filmProject) ? raw.filmProject : '');
    setSimpleStart(false);
    setName(wf.name);
    setNodes(wf.nodes);
    setEdges(wf.edges);
    setRun(emptyRun());
    setLogs([]);
    setVars({});
    setTokens({});
    setNotice('');
    setAutosaveBlocked(false);
    if (fromFile) markWorkflowSaved(workflowSignature(wf.name, wf.nodes, wf.edges));
    fitPending.current = true;
  };

  // Opens a workflow file in its own tab. An already open file comes to the front; an untouched blank tab is reused.
  // A .anythingo project opens as the project; a .flow is added to the open project as a new tab.
  const openDocument = (text, file = '', fromFile = true) => {
    if (runControl.current) { setNotice('Stop the current run, then open the workflow again.'); return; }
    // A project or film always goes through the project reader: since 0.6.60 a .anythingo is only an index, and its
    // workflows, scenes and edits are separate files in the project folder (opening the raw index showed nothing).
    if (/\.(films|anythingo)$/i.test(file) || (/[\\/]project\.json$/i.test(file) && typeof text === 'string' && !/^\s*\{[\s\S]*"nodes"\s*:/.test(text))) {
      desktop.projectOpenPath(file).then((opened) => openProject(opened)).catch((error) => setNotice(plainError(error)));
      return;
    }
    const existing = findTabByPath(tabs, file);
    if (existing) {
      switchTab(existing.id);
      if (activeTab !== 'make' && activeTab !== 'steps') openTab('steps');
      return;
    }
    const raw = JSON.parse(text);
    if (isProjectText(raw)) { openProject({ file, text }); return; }
    const wf = normalizeWorkflow(raw);
    const meta = { path: desktop ? file || '' : '', purpose: typeof raw.purpose === 'string' ? raw.purpose : '', needsDetails: false };
    if (isBlankTab({ ...activeTabMeta, nodes })) updateActiveMeta(meta);
    else addTab(meta);
    setProjectChanged(true);
    applyLoaded(text, fromFile);
    if (activeTab !== 'make' && activeTab !== 'steps') openTab('steps');
    setHistory(createHistory(workflowSignature(wf.name, wf.nodes, wf.edges), { name: wf.name, nodes: wf.nodes, edges: wf.edges }));
  };
  openDocumentRef.current = openDocument;

  const open = async (browserFile) => {
    if (runControl.current) return;
    try {
      if (desktop) {
        const text = await desktop.openWorkflow();
        if (text) openDocument(text, await desktop.lastOpenedFlow?.() || '');
      } else if (browserFile) {
        openDocument(await browserFile.text());
      }
    } catch (error) {
      setNotice(`Could not open workflow: ${plainError(error)}`);
    }
  };

  applyLoadedRef.current = applyLoaded;
  const openRecent = async (file) => {
    if (runControl.current) return;
    try {
      const text = await desktop.openRecent(file);
      if (!text) return;
      if (/\.scene$/i.test(file)) {
        setOpenedScenePlan({ scenePlan: text, file });
        openTab('3d');
        return;
      }
      openDocument(text, file);
    } catch (error) { setNotice(`Could not open ${/\.scene$/i.test(file) ? 'scene' : 'workflow'}: ${plainError(error)}`); }
  };

  // A .flow file double-clicked in Explorer: at start-up, or while Flows is already open. It opens in its own tab.
  const openedFile = useRef(null);
  openedFile.current = async () => {
    const text = await desktop?.takeOpenedFile?.();
    if (!text) return;
    if (typeof text.scenePlan === 'string') {
      setOpenedScenePlan(text);
      openTab('3d');
      return;
    }
    if (runControl.current) { setNotice('Stop the current run, then open the file again.'); return; }
    try { openDocument(text, await desktop.lastOpenedFlow?.() || ''); openTab('steps'); } catch (error) { setNotice(`Could not open workflow: ${plainError(error)}`); }
  };
  useEffect(() => {
    openedFile.current();
    return desktop?.onFileOpened?.(() => openedFile.current());
  }, []);

  // File > New workflow: a new tab beside the current one, which stays open. It starts with a short details form.
  const newWorkflow = () => {
    if (runControl.current) { setNotice('Stop the run first, then start a new workflow.'); return; }
    openTab('steps');
    addTab({ needsDetails: true });
  };

  const loadExample = async (key) => {
    if (runControl.current) return;
    const { EXAMPLES } = await import('./examples.js');
    const example = EXAMPLES.find((e) => e.key === key);
    if (!example || runControl.current) return;
    openDocument(JSON.stringify(example.flow), '', false); // in its own tab, unless this tab is still blank
    setShowTemplates(false);
  };

  const useSceneInWorkflow = async (plan, directory, hasMotion = false) => {
    if (runControl.current) return false;
    if (nodes.length && !confirm('Create a workflow from this scene? The current workflow will be replaced. Save it first if needed.')) return false;
    try {
      const { buildSceneWorkflow } = await import('../electron/scene-plan.mjs');
      const workflow = buildSceneWorkflow(plan, directory, hasMotion);
      setName(workflow.name); setNodes(workflow.nodes); setEdges(workflow.edges);
      setRun(emptyRun()); setLogs([]); setVars({}); setTokens({}); setNotice(''); setAutosaveBlocked(false);
      openTab('steps');
      fitPending.current = true;
      return true;
    } catch (error) { setNotice(plainError(error)); return false; }
  };

  closeState.current = { askBeforeExit, workflowDirty: projectDirty(), sceneState, movieState, busy, save };
  const onSceneStateChange = useCallback((state) => setSceneState(state), []);
  const onMovieStateChange = useCallback((state) => setMovieState(state), []);
  useEffect(() => {
    if (!desktop?.onCloseRequested) return undefined;
    return desktop.onCloseRequested(async () => {
      const current = closeState.current;
      try {
        let choice;
        const shouldClose = await decideClose(current, async (options) => { choice = await desktop.confirmExit(options); return choice; });
        if (!shouldClose && choice === 'save') setNotice('Work was not fully saved. The app is still open.');
        return shouldClose;
      } catch (error) { setNotice(`Could not finish saving: ${plainError(error)}`); return false; }
    });
  }, []);
  useEffect(() => {
    if (desktop) return undefined;
    const beforeUnload = (event) => {
      const current = closeState.current;
      if (current.askBeforeExit && (current.workflowDirty || current.sceneState?.dirty || current.movieState?.dirty || current.busy || current.sceneState?.running || current.movieState?.running)) {
        event.preventDefault(); event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  const changeAutoSave = (value) => { setAutoSave(value); writePreference(localStorage, AUTO_SAVE_KEY, value); };
  const changeDiskAutoSave = (value) => { setDiskAutoSave(value); writePreference(localStorage, DISK_AUTO_SAVE_KEY, value); };
  const changeAskBeforeExit = (value) => { setAskBeforeExit(value); writePreference(localStorage, ASK_EXIT_KEY, value); };
  const saveSettings = { autoSave, diskAutoSave, askBeforeExit, onAutoSave: changeAutoSave, onDiskAutoSave: changeDiskAutoSave, onAskBeforeExit: changeAskBeforeExit };

  // Optional 2-minute disk auto-save (off by default): only writes already-saved projects when idle and dirty.
  useEffect(() => {
    if (!diskAutoSave || !desktop || !project.file) return undefined;
    const timer = setInterval(() => {
      if (runControl.current || !closeState.current.workflowDirty) return;
      closeState.current.save?.().catch?.(() => {});
    }, 2 * 60 * 1000);
    return () => clearInterval(timer);
  }, [diskAutoSave, project.file]);

  // Universal window-level drag-and-drop for .anythingo, .films, .flow, and .scene files (strictly ignoring internal drags).
  useEffect(() => {
    let depth = 0;
    const isInternalDrag = (dt) => {
      const types = Array.from(dt?.types || []);
      return types.some((t) => /^application\/(anythingoflow|x-flows)/i.test(t));
    };
    const isExternalFiles = (dt) => {
      if (!dt || isInternalDrag(dt)) return false;
      return Array.from(dt.types || []).includes('Files');
    };
    const onDragEnter = (e) => {
      if (!isExternalFiles(e.dataTransfer)) return;
      depth += 1;
      setFileDropActive(true);
    };
    const onDragOver = (e) => {
      if (!isExternalFiles(e.dataTransfer)) return;
      if (!e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
    };
    const onDragLeave = (e) => {
      if (!isExternalFiles(e.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setFileDropActive(false);
    };
    const onWindowDrop = async (e) => {
      depth = 0;
      setFileDropActive(false);
      if (e.defaultPrevented || !isExternalFiles(e.dataTransfer)) return;
      const files = Array.from(e.dataTransfer.files || []);
      const picked = files.find((f) => /\.(anythingo|films|flow|scene)$/i.test(f.name || ''));
      if (!picked) return;
      e.preventDefault();
      const filePath = desktop?.pathForFile?.(picked) || '';
      const lower = (filePath || picked.name || '').toLowerCase();
      try {
        if (lower.endsWith('.scene')) {
          if (filePath && desktop?.openScenePath) {
            const loaded = await desktop.openScenePath(filePath);
            if (loaded?.text) { setOpenedScenePlan({ scenePlan: loaded.text, file: loaded.file || filePath }); tabSwitchRef.current?.('3d'); }
          } else {
            const text = await picked.text();
            setOpenedScenePlan({ scenePlan: text, file: filePath });
            tabSwitchRef.current?.('3d');
          }
        } else if (lower.endsWith('.anythingo') || lower.endsWith('.films')) {
          if (filePath && desktop?.projectOpenPath) {
            openProjectRef.current?.(await desktop.projectOpenPath(filePath));
          } else {
            openDocumentRef.current?.(await picked.text(), filePath);
          }
        } else if (lower.endsWith('.flow')) {
          if (filePath && desktop?.openFlowPath) {
            openDocumentRef.current?.(await desktop.openFlowPath(filePath), filePath);
          } else {
            openDocumentRef.current?.(await picked.text(), filePath);
          }
        }
      } catch (error) {
        setNotice(`Could not open dropped file: ${plainError(error)}`);
      }
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onWindowDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onWindowDrop);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Shows a question in the run panel (approval, screen or debug pause) and waits for the answer.
  const ask = (request, signal) => new Promise((resolve, reject) => {
    const finish = (answer, error) => {
      signal.removeEventListener('abort', abort);
      respond.current = null;
      setPending(null);
      if (error) reject(error); else resolve(answer);
    };
    const abort = () => finish(undefined, stopped());
    if (signal.aborted) { abort(); return; }
    respond.current = (answer) => finish(answer);
    signal.addEventListener('abort', abort, { once: true });
    setPending(request);
    if (scheduledRun.current && request.kind !== 'step') notify(`AnythingO Studio needs you: ${scheduledRun.current}`, `"${request.title}" is waiting for your answer.`);
  });

  const finishScheduled = (status, message) => {
    const scheduleName = scheduledRun.current;
    if (!scheduleName) return;
    scheduledRun.current = null;
    notify(`Scheduled run ${status === 'done' ? 'finished' : status}: ${scheduleName}`, message || '');
  };

  // After a run, the pictures, clips and sounds it made are saved into <project>\outputs\<workflow>\.
  // Only files made during this run are copied: pictures picked from anywhere as inputs are older, so they stay where they are.
  const keepRunOutputs = async (snapshot, made, started) => {
    if (!projectHome || !desktop?.projectKeepOutputs) return;
    const sources = snapshot.nodes.filter((node) => !['screen', 'input'].includes(node.data.stepType) && made[node.id] !== undefined)
      .flatMap((node) => [...findMedia(made[node.id]), ...localMedia(made[node.id])]).map((m) => m.src).filter(Boolean);
    if (!sources.length) return;
    try {
      const { folder, kept, skipped } = await desktop.projectKeepOutputs(snapshot.name || name, sources, started);
      const copied = kept.filter((item) => !item.already).length;
      const failed = skipped.filter((item) => !item.input);
      if (copied || failed.length) {
        setNoticeFolder(copied && folder ? folder : '');
        setNotice(`${copied ? `Saved ${copied} ${copied === 1 ? 'file' : 'files'} this run made in ${folder}.` : ''}${failed.length ? ` ${failed.length} could not be saved: ${failed[0].why}.` : ''}`.trim());
      }
    } catch (error) { setNotice(`The run's files could not be saved in the project folder: ${plainError(error.message || error)}`); }
  };

  // Runs the canvas workflow, or `source` (a scheduled copy). Trusted runs skip the program confirmation,
  // which was given when the schedule was made.
  const startRun = async (debug = false, source = null, { trusted = false } = {}) => {
    if (runControl.current) return;
    let snapshot;
    try {
      snapshot = normalizeWorkflow(source ?? { name, nodes, edges });
      const needsFilmRuntime = snapshot.nodes.some((node) => node.data.execution?.variables?.some((entry) => entry.value === '@anythingoflow-film'));
      if (needsFilmRuntime) {
        if (!desktop?.filmRuntime) throw new Error('The bundled film pipeline requires the desktop app.');
        const runtime = await desktop.filmRuntime();
        snapshot.nodes = snapshot.nodes.map((node) => ({ ...node, data: { ...node.data,
          ...(node.data.execution?.variables ? { execution: { ...node.data.execution,
            variables: node.data.execution.variables.map((entry) => entry.value === '@anythingoflow-film' ? { ...entry, value: runtime } : entry) } } : {}) } }));
      }
      validateExecution(snapshot.nodes, snapshot.edges);
    } catch (error) { setNotice(plainError(error)); finishScheduled('could not start', error.message); return; }
    const programs = programSteps(snapshot.nodes);
    if (programs.length && !trusted && !confirm(`This flow runs ${programs.length === 1 ? 'a program' : `${programs.length} programs`} on your PC:\n\n${
      programs.map((node) => `• ${node.data.title}: ${executionConfig(node.data).command}`).join('\n')}\n\nOnly continue if you trust this flow.`)) return;
    const controller = new AbortController();
    runControl.current = controller;
    setNotice('');
    setLogs([]);
    setVars({});
    stepMode.current = debug;
    simpleRef.current = simple && !source && !debug;
    // A run from Steps: a first question whose card is fully filled in isn't asked again.
    cardAnswersRef.current = !simple && !source && !debug ? cardAnswers(simpleScreen(runOrder(snapshot.nodes, snapshot.edges))) : null;
    const preset = simpleAnswersRef.current;
    if (simpleRef.current && preset?.input) snapshot.nodes = snapshot.nodes.map((node) => node.id === preset.id
      ? { ...node, data: { ...node.data, execution: { ...node.data.execution, text: preset.answers.text || executionConfig(node.data).text } } } : node);
    const comfyProblem = await ensureComfy(desktop, snapshot.nodes, { signal: controller.signal,
      onWait: (message) => setRun({ status: 'running', debug, message, steps: {} }) }).catch((error) => error.message);
    if (comfyProblem) { runControl.current = null; setRun({ status: 'failed', message: comfyProblem, steps: {} }); setNotice(comfyProblem); finishScheduled('could not start', comfyProblem); return; }
    setRun({ status: 'running', debug, message: debug ? 'Debugging: the run stops before each step.' : 'Running workflow…', steps: Object.fromEntries(snapshot.nodes.map((node) => [node.id, { status: 'pending' }])) });
    // The Studio brain (#115): Make's description gets the rules and facts for pictures and video, and every step can
    // use {{brain}} (an agent step gets it in its instructions). A brain that can't be read changes nothing.
    const brainItems = await brainItemsFor(desktop, 'video');
    const brainUsed = brainUsedWords(brainItems);
    if (brainItems.length) setRun((current) => ({ ...current, message: `${current.message} ${brainUsed.words}.`, brainList: brainUsed.list }));
    const started = Date.now() - 2000; // files changed after this were made by the run (2 s for clock rounding)
    const made = {}; // each step's latest output, so what the run made can be kept in the project folder afterwards
    try {
      const result = await executeWorkflow({ ...snapshot, brain: brainPromptLine(brainItems), signal: controller.signal, jobProgress: desktop?.comfyProgress,
        onStep: (id, patch) => { if (patch.output !== undefined) made[id] = patch.output; setRun((current) => ({ ...current, steps: { ...current.steps, [id]: { ...current.steps[id], ...patch } } })); },
        request: async (config, signal, nodeId) => {
          const requestConfig = { ...config, token: config.provider ? '' : (tokens[nodeId] || '') };
          if (!desktop) {
            if (config.provider) throw new Error('Plugin keys and their budget control are only available in the desktop app.');
            return requestHttp(requestConfig, signal);
          }
          if (signal.aborted) throw new DOMException('Run stopped.', 'AbortError');
          const requestId = crypto.randomUUID();
          const cancel = () => { desktop.cancelHttp(requestId).catch(() => {}); };
          signal.addEventListener('abort', cancel, { once: true });
          try { return await desktop.executeHttp(requestId, requestConfig); }
          finally { signal.removeEventListener('abort', cancel); }
        },
        requestChatgpt: desktop?.chatgptGenerate ? async (config, signal) => {
          if (signal.aborted) throw stopped();
          const requestId = crypto.randomUUID();
          const cancel = () => { desktop.cancelHttp(requestId).catch(() => {}); };
          signal.addEventListener('abort', cancel, { once: true });
          try { return await desktop.chatgptGenerate(requestId, config); }
          finally { signal.removeEventListener('abort', cancel); }
        } : undefined,
        runCommand: desktop?.runCommand ? async (config, signal, nodeId, onLine) => {
          if (signal.aborted) throw stopped();
          const runId = crypto.randomUUID();
          const cancel = () => { desktop.cancelHttp(runId).catch(() => {}); };
          const unsubscribe = desktop.onCommandOutput((id, line) => { if (id === runId) onLine(line); });
          signal.addEventListener('abort', cancel, { once: true });
          try { return await desktop.runCommand(runId, config); }
          catch (error) { if (signal.aborted) throw stopped(); throw new Error(plainError(error.message)); }
          finally { signal.removeEventListener('abort', cancel); unsubscribe(); }
        } : undefined,
        renderMotion: desktop?.motionRender ? async (job, signal, onProgress) => {
          if (signal.aborted) throw stopped();
          const stop = () => { desktop.motionRenderStop().catch(() => {}); };
          const unsubscribe = desktop.onMotionRenderProgress((progress) => onProgress(progress));
          signal.addEventListener('abort', stop, { once: true });
          try { return await desktop.motionRender(job); }
          catch (error) { if (signal.aborted) throw stopped(); throw new Error(plainError(error.message)); }
          finally { signal.removeEventListener('abort', stop); unsubscribe(); }
        } : undefined,
        saveMotion: desktop?.motionSave ? (files) => desktop.motionSave(files) : undefined,
        checkMotion: desktop?.motionCheck ? (job) => desktop.motionCheck(job) : undefined,
        finishMotion: desktop?.motionFinish ? (job) => desktop.motionFinish(job) : undefined,
        soundMotion: desktop?.motionSound ? async (job, signal, onProgress) => {
          if (signal.aborted) throw stopped();
          const stop = () => { desktop.motionRenderStop().catch(() => {}); };
          const unsubscribe = desktop.onMotionRenderProgress((progress) => { if (progress.text) onProgress(progress.text); });
          signal.addEventListener('abort', stop, { once: true });
          try { return await desktop.motionSound(job); }
          catch (error) { if (signal.aborted) throw stopped(); throw new Error(plainError(error.message)); }
          finally { signal.removeEventListener('abort', stop); unsubscribe(); }
        } : undefined,
        review: (node, input, signal) => ask({ kind: 'review', id: node.id, title: node.data.title, input }, signal),
        screen: async (node, form, signal) => {
          // In the simple view the first question was answered on the form before Make was pressed.
          const preset = simpleAnswersRef.current;
          if (simpleRef.current && preset?.id === node.id) return answersWithBrain(form.fields, preset.answers, brainItems).answers;
          if (cardAnswersRef.current?.id === node.id) return cardAnswersRef.current.answers;
          // Any Screen field with source "voice-models" lists the voice models installed on this PC.
          if (form.fields.some((field) => field.source === 'voice-models')) {
            if (!desktop?.installedVoiceModels) throw new Error('Choosing a voice model requires the desktop app.');
            const models = await desktop.installedVoiceModels();
            if (!models.length) throw new Error('No local voice models were found. Install a voice model before running this workflow.');
            let providers = [];
            try { providers = (await desktop.pluginStatus()).providers || []; } catch { /* The picker can still show local models. */ }
            const apiOptions = ['sarvam', 'openai', 'gemini', 'replicate'].flatMap((id) => {
              const provider = providers.find((p) => p.id === id);
              if (!provider?.hasKey || !provider.enabled) return [];
              const name = { sarvam: 'Sarvam AI', openai: 'OpenAI', gemini: 'Gemini', replicate: 'Replicate' }[id];
              return [{ value: `api:${id}`, label: `${name} — key saved; voice integration coming soon`, disabled: true }];
            });
            form.fields = form.fields.map((field) => field.source === 'voice-models' ? { ...field,
              optionGroups: [{ label: 'On this computer', options: models.map((model) => ({ value: model, label: model })) },
                ...(apiOptions.length ? [{ label: 'API providers', options: apiOptions }] : [])],
              options: models.join(', '), value: models.includes(field.value) ? field.value : models[0] } : field);
          }
          return ask({ kind: 'screen', id: node.id, title: node.data.title, ...form }, signal);
        },
        beforeStep: debug ? async (node, signal) => {
          if (!stepMode.current) return;
          const answer = await ask({ kind: 'step', id: node.id, title: node.data.title }, signal);
          if (answer === 'all') stepMode.current = false;
        } : undefined,
        onLog: (entry) => { setLogs((current) => [...current, entry]); setVars(entry.vars); },
      });
      setRun((current) => ({ ...current, status: result.status, message: result.message }));
      finishScheduled(result.status, result.message);
      keepRunOutputs(snapshot, made, started);
    } catch (error) {
      setRun((current) => ({ ...current, status: 'failed', message: plainError(error) }));
      finishScheduled('failed', error.message);
    } finally {
      runControl.current = null;
      setPending(null);
      respond.current = null;
    }
  };

  // Scheduled runs: saved with the app, checked every 15 seconds while Flows is open.
  useEffect(() => {
    try { localStorage.setItem(SCHEDULES_KEY, JSON.stringify(schedules)); }
    catch { setNotice('Schedules could not be saved on this PC.'); }
  }, [schedules]);
  const runSchedule = (schedule) => {
    const workflow = schedule.workflow;
    setName(workflow.name); setNodes(workflow.nodes); setEdges(workflow.edges);
    setRun(emptyRun()); setLogs([]); setVars({}); setNotice('');
    markWorkflowSaved(workflowSignature(workflow.name, workflow.nodes, workflow.edges));
    fitPending.current = true;
    scheduledRun.current = schedule.name;
    notify(`Scheduled run started: ${schedule.name}`);
    startRun(false, workflow, { trusted: true });
  };
  scheduleState.current = { schedules, busy, workflowDirty, runSchedule };
  useEffect(() => {
    const tick = () => {
      const s = scheduleState.current;
      const now = new Date();
      const { due, missed } = dueSchedules(s.schedules, now);
      if (!due.length && !missed.length) return;
      const changed = new Map(missed.map((m) => [m.id, advanceSchedule(m, now, false)]));
      const first = due[0];
      if (first && (s.busy || s.workflowDirty)) {
        if (!scheduleWaiting.current) setNotice(`Scheduled run "${first.name}" is waiting: ${s.busy ? 'another run is in progress' : 'save or undo your changes on the canvas first'}.`);
        scheduleWaiting.current = true;
      } else if (first) {
        scheduleWaiting.current = false;
        changed.set(first.id, advanceSchedule(first, now));
        s.runSchedule(first);
      }
      // Reported after any run starts, because starting a run clears the message bar.
      if (missed.length) {
        const names = missed.map((m) => m.name).join(', ');
        setNotice(`Missed while AnythingO Studio was closed: ${names}. ${missed.length === 1 ? 'It runs' : 'They run'} again at the next scheduled time.`);
        notify('Scheduled runs missed', names);
      }
      if (changed.size) setSchedules((list) => list.map((item) => changed.get(item.id) ?? item));
    };
    tick();
    const timer = setInterval(tick, 15000);
    return () => clearInterval(timer);
  }, []);
  const addSchedule = (fields) => {
    try {
      const workflow = normalizeWorkflow({ name, nodes, edges });
      validateExecution(workflow.nodes, workflow.edges);
      const programs = programSteps(workflow.nodes);
      if (programs.length && !confirm(`This schedule will run ${programs.length === 1 ? 'a program' : `${programs.length} programs`} on your PC without asking again:\n\n${
        programs.map((node) => `• ${node.data.title}: ${executionConfig(node.data).command}`).join('\n')}\n\nOnly continue if you trust this flow.`)) return 'Not scheduled.';
      const schedule = createSchedule(fields, workflow);
      setSchedules((list) => [...list, schedule]);
      return '';
    } catch (error) { return error.message; }
  };
  const toggleSchedule = (id) => setSchedules((list) => list.map((s) => {
    if (s.id !== id) return s;
    if (s.enabled) return { ...s, enabled: false };
    const next = nextRun(s, new Date());
    if (!next) { setNotice(`"${s.name}" was set for a time that has passed. Add a new schedule instead.`); return s; }
    return { ...s, enabled: true, nextRunAt: next.toISOString() };
  }));
  const deleteSchedule = (id) => {
    const schedule = schedules.find((s) => s.id === id);
    if (schedule && confirm(`Delete the schedule "${schedule.name}"?`)) setSchedules((list) => list.filter((s) => s.id !== id));
  };
  const runScheduleNow = (id) => {
    const schedule = schedules.find((s) => s.id === id);
    if (!schedule || runControl.current) return;
    if (workflowDirty && nodes.length && !confirm('Run this schedule now? The workflow on the canvas will be replaced and unsaved changes will be lost.')) return;
    setShowSchedules(false);
    setSchedules((list) => list.map((s) => s.id === id ? { ...s, lastRun: new Date().toISOString() } : s));
    runSchedule(schedule);
  };
  const activeSchedules = schedules.filter((s) => s.enabled).length;

  const handleOpenDrawerAsset = async (item) => {
    if (!item?.path || !desktop) return;
    try {
      if (item.openKind === 'project' && desktop.projectOpenPath) {
        const opened = await desktop.projectOpenPath(item.path);
        if (opened) await openProject(opened);
      } else if (item.openKind === 'film') {
        if (/\.films$/i.test(item.path) && desktop.projectOpenPath) {
          const opened = await desktop.projectOpenPath(item.path);
          if (opened) await openProject(opened);
        }
        openTab('films');
      } else if (item.openKind === 'workflow' && desktop.openFlowPath) {
        const text = await desktop.openFlowPath(item.path);
        openDocument(text, item.path);
      } else if (item.openKind === 'scene') {
        const linkedMatch = /^(.+?)[\\/]3d-scenes[\\/]([a-f0-9-]{36})\.scene$/i.exec(item.path);
        if (linkedMatch && desktop.filmStudioOpen) {
          try {
            const reopened = await desktop.filmStudioOpen(linkedMatch[1], { sceneId: linkedMatch[2] });
            if (reopened) {
              setOpenedScenePlan({ linkedScene: reopened, forceReload: true, id: Date.now() });
              openTab('3d');
              return;
            }
          } catch { /* fall back to standalone scene open if this film is not currently loaded */ }
        }
        if (desktop.openScenePath) {
          const opened = await desktop.openScenePath(item.path);
          if (opened?.text) {
            setOpenedScenePlan({ scenePlan: opened.text, file: opened.file || item.path, forceReload: true, id: Date.now() });
            openTab('3d');
          }
        }
      } else if (item.openKind === 'cut') {
        window.dispatchEvent(new CustomEvent('flows-open-cut', { detail: item.path }));
      } else if (desktop.openFile) {
        await desktop.openFile(item.path);
      }
    } catch (error) {
      setNotice(plainError(error));
    }
  };

  const topOverlay = commandPaletteOpen ? 'command-palette'
    : projectForm ? 'project-form'
    : showDefaultFolders ? 'default-folders'
    : restorePointsModal.open ? 'restore-points'
    : showMediaHealth ? 'media-health'
    : showStorageManager ? 'storage-manager'
    : showPackageModal ? 'package-modal'
    : showBrandKits ? 'brand-kits'
    : showFirstRun ? 'first-run'
    : showWelcome ? 'welcome'
    : showTemplates ? 'templates'
    : showSchedules ? 'schedules'
    : showAbout ? 'about'
    : showHelp ? 'help'
    : showBrain ? 'brain'
    : showPlugins ? 'plugins'
    : showProjectFiles ? 'project-files'
    : headerMenu ? 'header-menu'
    : null;

  const closeOverlayById = (id) => {
    if (id === 'command-palette') studioStore.getState().closeCommandPalette();
    else if (id === 'project-form') cancelProjectForm();
    else if (id === 'default-folders') setShowDefaultFolders(false);
    else if (id === 'restore-points') setRestorePointsModal({ open: false, targetFile: '' });
    else if (id === 'media-health') setShowMediaHealth(false);
    else if (id === 'storage-manager') setShowStorageManager(false);
    else if (id === 'package-modal') setShowPackageModal(false);
    else if (id === 'brand-kits') setShowBrandKits(false);
    else if (id === 'first-run') setShowFirstRun(false);
    else if (id === 'welcome') closeWelcome();
    else if (id === 'templates') setShowTemplates(false);
    else if (id === 'schedules') setShowSchedules(false);
    else if (id === 'about') setShowAbout(false);
    else if (id === 'help') setShowHelp(false);
    else if (id === 'brain') setShowBrain(false);
    else if (id === 'plugins') { setShowPlugins(false); setPluginsInitialSection(null); }
    else if (id === 'project-files') setShowProjectFiles(false);
    else if (id === 'header-menu') setHeaderMenu(null);
  };

  const paletteCommands = useMemo(() => {
    const list = [];
    for (const ws of WORKSPACE_SHORTCUTS) {
      list.push({
        id: `ws:${ws.id}`,
        kind: 'workspace',
        category: 'Workspace',
        label: ws.label,
        subtitle: ws.hint,
        icon: ws.icon,
        shortcut: `Ctrl+${ws.key}`,
        keywords: `tab workspace switch ${ws.id} ${ws.label} ${ws.hint}`,
        run: () => openTab(ws.id),
      });
    }
    list.push(
      { id: 'act:save', kind: 'action', category: 'Project', label: 'Save project', subtitle: project.name || 'Save current project', icon: 'check', shortcut: 'Ctrl+S', keywords: 'save project workflow', run: () => save() },
      { id: 'act:new-wf', kind: 'action', category: 'Workflow', label: 'New workflow', subtitle: 'Start a fresh workflow tab', icon: 'plus', shortcut: 'Ctrl+N', keywords: 'new workflow flow tab', disabled: busy, run: () => newWorkflow() },
      { id: 'act:new-scene', kind: 'action', category: '3D Studio', label: 'New 3D scene', subtitle: 'Open a fresh 3D Studio scene', icon: 'cube', keywords: 'new 3d scene studio', run: () => openTab('new-scene') },
      { id: 'act:templates', kind: 'action', category: 'Workflow', label: 'Browse templates', subtitle: 'Ready-made workflows and pipelines', icon: 'templates', shortcut: 'Ctrl+T', keywords: 'templates gallery examples', disabled: busy, run: openTool(() => setShowTemplates(true)) },
      { id: 'act:brain', kind: 'action', category: 'Studio', label: 'Open Studio brain', subtitle: 'Decisions and rules learned for projects', icon: 'brain', keywords: 'brain memory rules decisions', disabled: busy, run: openTool(() => setShowBrain(true)) },
      { id: 'act:plugins', kind: 'action', category: 'Studio', label: 'Open Plugins & AI models', subtitle: 'Local models, API keys, and providers', icon: 'plugin', keywords: 'plugins models keys comfyui ollama fal', run: openTool(() => setShowPlugins(true)) },
      { id: 'act:help', kind: 'action', category: 'Help', label: 'Open Guide & Help', subtitle: 'Documentation and shortcuts', icon: 'help', shortcut: 'F1', keywords: 'help guide docs shortcuts', run: openTool(() => setShowHelp(true)) },
      { id: 'act:theme-toggle', kind: 'action', category: 'Appearance', label: darkMode ? 'Switch to Light mode (Gallery Paper)' : 'Switch to Dark mode (Neutral Obsidian)', subtitle: 'Toggle dark and light surface palette', icon: darkMode ? 'sun' : 'moon', keywords: 'theme dark light mode obsidian paper', run: () => setDarkMode((d) => !d) },
    );
    if (desktop) {
      list.push(
        { id: 'act:open-wf', kind: 'action', category: 'Workflow', label: 'Open workflow…', icon: 'folder', shortcut: 'Ctrl+O', keywords: 'open file workflow', disabled: busy, run: () => open() },
        { id: 'act:new-project', kind: 'action', category: 'Project', label: 'New project…', icon: 'folder', keywords: 'new project anythingo', disabled: busy, run: () => newProject() },
        { id: 'act:open-project', kind: 'action', category: 'Project', label: 'Open project…', icon: 'folder', keywords: 'open project anythingo', disabled: busy, run: () => openProject() },
        { id: 'act:about', kind: 'action', category: 'Help', label: 'About AnythingO Studio', icon: 'info', keywords: 'about version updates', run: openTool(() => setShowAbout(true)) },
      );
    }
    if (desktop?.projectAssetsList) {
      list.push({ id: 'act:project-files', kind: 'action', category: 'Project', label: 'Toggle Project files drawer', icon: 'folder', shortcut: 'Ctrl+B', keywords: 'project files assets drawer', run: () => { setHeaderMenu(null); setShowProjectFiles((v) => !v); } });
    }
    if (desktop?.mediaHealthScan) {
      list.push({ id: 'act:media-health', kind: 'action', category: 'Project', label: 'Check project files (Media Health)', icon: 'alert', keywords: 'media health missing broken relink', run: () => openMediaHealth() });
    }
    if (desktop?.restorePointsList) {
      list.push({ id: 'act:restore-points', kind: 'action', category: 'Project', label: 'Restore earlier version…', icon: 'clock', keywords: 'restore points backup snapshot', run: () => openRestorePoints() });
    }
    if (desktop?.storageAnalyze) {
      list.push({ id: 'act:storage', kind: 'action', category: 'Project', label: 'Storage & Cache Manager', icon: 'sliders', keywords: 'storage cache clean disk', run: () => { setHeaderMenu(null); setShowStorageManager(true); } });
    }
    if (desktop?.brandList) {
      list.push({ id: 'act:brand-kits', kind: 'action', category: 'Studio', label: 'Manage Brand Kits', icon: 'palette', keywords: 'brand kit logo colors fonts', run: () => { setHeaderMenu(null); setShowBrandKits(true); } });
    }
    if (desktop?.chatSend) {
      list.push({ id: 'act:chat', kind: 'action', category: 'Assistant', label: chatOpen ? 'Close Chat panel' : 'Open Chat panel', icon: 'chat', keywords: 'chat assistant ai drawer', run: () => { closeTools(); setChatInitialized(true); setChatOpen((v) => !v); } });
    }
    for (const style of STUDIO_STYLES) {
      list.push({
        id: `style:${style.id}`,
        kind: 'theme',
        category: 'Style',
        label: `Style: ${style.label}`,
        subtitle: style.note,
        icon: 'palette',
        keywords: `style theme art ${style.id} ${style.label} ${style.note}`,
        run: () => setArtStyle(style.id),
      });
    }
    for (const node of nodes) {
      const label = node.data?.title || 'Untitled step';
      list.push({
        id: `step:${node.id}`,
        kind: 'step',
        category: 'Step',
        label,
        subtitle: typeInfo(node.data?.stepType).plain || typeInfo(node.data?.stepType).label,
        icon: 'nodes',
        keywords: `step node ${node.data?.stepType || ''} ${node.data?.description || ''}`,
        run: () => {
          openTab('steps');
          setInspectorOpen(true);
          setNodes((current) => current.map((n) => ({ ...n, selected: n.id === node.id })));
        },
      });
    }
    return list;
  }, [busy, project.name, darkMode, desktop, chatOpen, nodes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Central global keymap: Ctrl+K Command Palette, Ctrl+1..7 workspaces, topmost overlay Esc/Tab gating, and canvas shortcuts.
  shortcutState.current = {
    busy, desktop, nodes, selectedNodes, selectedEdges,
    paletteOpen: commandPaletteOpen,
    topOverlay,
    canvasOverlay: showWelcome || showSchedules || showTemplates || showPlugins || showHelp || showBrain || showAbout || showStudio || showMovie || showMake || showEdit || restorePointsModal.open || showMediaHealth || showStorageManager || showPackageModal || showDefaultFolders || showBrandKits || Boolean(projectForm),
    modalBlocking: showWelcome || showSchedules || showTemplates || showPlugins || showHelp || showBrain || showAbout || showFirstRun || showDefaultFolders || restorePointsModal.open || showMediaHealth || showStorageManager || showPackageModal || showBrandKits || Boolean(projectForm),
    save, open, openTab, newWorkflow, duplicateSelected, selectAll, clearSelection, startRun, goHistory, closeOverlayById,
  };
  useEffect(() => {
    const onKey = (event) => {
      if (event.defaultPrevented) return;
      const s = shortcutState.current;
      const action = resolveGlobalKeyAction(event, {
        paletteOpen: s.paletteOpen,
        topOverlay: s.topOverlay,
        modalBlocking: s.modalBlocking,
        canvasOverlay: s.canvasOverlay,
        busy: s.busy,
        canToggleProjectFiles: Boolean(s.desktop?.projectAssetsList),
        canOpenDesktop: Boolean(s.desktop),
        hasCanvasSelection: Boolean(s.selectedNodes.length || s.selectedEdges.length),
        hasSelectedNodes: Boolean(s.selectedNodes.length),
      });
      if (!action) return;
      if (action.type === 'trap-tab') {
        const topEl = document.querySelector(
          '.ao-cmd-dialog, [role="dialog"]:not([hidden]), dialog[open], .gallery-backdrop, .film-dialog-backdrop, .pf-drawer, .about-backdrop',
        );
        if (topEl) trapFocusInContainer(topEl, event);
        return;
      }
      if (action.preventDefault) event.preventDefault();
      if (action.type === 'toggle-palette') {
        setHeaderMenu(null);
        studioStore.getState().toggleCommandPalette();
      } else if (action.type === 'close-palette') {
        studioStore.getState().closeCommandPalette();
      } else if (action.type === 'close-top-overlay') {
        s.closeOverlayById(action.overlay);
      } else if (action.type === 'open-workspace') {
        studioStore.getState().closeCommandPalette();
        s.openTab(action.workspace);
      } else if (action.type === 'toggle-project-files') {
        setHeaderMenu(null);
        setShowProjectFiles((v) => !v);
      } else if (action.type === 'save') {
        s.save();
      } else if (action.type === 'run') {
        if (!s.busy && s.nodes.length) s.startRun(false);
      } else if (action.type === 'help') {
        setShowHelp(true);
      } else if (action.type === 'clear-selection') {
        s.clearSelection();
      } else if (action.type === 'history') {
        s.goHistory(action.direction);
      } else if (action.type === 'templates') {
        setShowTemplates(true);
      } else if (action.type === 'new-workflow') {
        s.newWorkflow();
      } else if (action.type === 'open-workflow') {
        s.open();
      } else if (action.type === 'duplicate') {
        s.duplicateSelected();
      } else if (action.type === 'select-all') {
        s.selectAll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div ref={appRef} data-theme={darkMode ? 'dark' : 'light'} data-product="studio" data-style={appliedArtStyle} className={`app ${darkMode ? 'dark' : 'light'} film-ui ${hasHealthBar ? 'has-health-bar' : ''} ${!inspectorOpen ? 'inspector-hidden' : ''} ${desktop ? 'desktop-app' : ''} ${simple ? 'simple-on' : ''} ${showPlugins || showHelp || showBrain || showStudio || showMovie || showMake || showEdit ? 'page-open' : ''} ${showTemplates || showAbout || showSchedules || showFirstRun || commandPaletteOpen ? 'popup-open' : ''} ${showTemplates || showAbout || showSchedules || showPlugins || showHelp || showBrain ? 'tool-open' : ''} ${chatOpen ? 'chat-open' : ''}`}>
      <CommandPalette
        open={commandPaletteOpen}
        commands={paletteCommands}
        recentIds={recentCommands}
        onClose={() => studioStore.getState().closeCommandPalette()}
        onExecute={(cmd) => {
          studioStore.getState().recordRecentCommand(cmd.id);
          cmd.run?.();
        }}
      />
      {!showAbout && pickUpdate(upgrade, githubUpdate) === 'github' && !githubUpdate.hidden && <div className="app-upgrade" role="status"><div><strong>New changes on GitHub: AnythingO Studio {githubUpdate.version}</strong><small>{githubUpdate.news?.[0]?.title || 'See what is new and update with one click.'}</small></div><button onClick={() => setGithubUpdate({ ...githubUpdate, hidden: true })}>Not now</button><button className="primary" onClick={() => setShowAbout(true)}>See details</button></div>}
      {pickUpdate(upgrade, githubUpdate) === 'folder' && !upgrade.hidden && <div className="app-upgrade" role="status"><div><strong>AnythingO Studio {upgrade.version} is ready</strong><small>{upgrading ? `Downloading: ${Math.round(upgrading.done / 1e6)} of ${Math.round(upgrading.total / 1e6)} MB` : upgrade.note || upgrade.notes || 'A new version of AnythingO Studio is ready to install.'}</small></div>{upgrading ? <button onClick={() => window.desktop.appUpgradeStop()}>Stop</button> : <><button onClick={() => setUpgrade({ ...upgrade, hidden: true })}>Not now</button><button className="primary" onClick={installUpgrade}>Upgrade</button></>}</div>}
      {showPlugins && <PanelBoundary name="Plugins" onClose={() => { setShowPlugins(false); setPluginsInitialSection(null); }}><Suspense fallback={<WorkspaceLoading name="Plugins" />}><PluginsPanel desktop={desktop} initialSelected={pluginsInitialSection} onClose={() => { setShowPlugins(false); setPluginsInitialSection(null); }} /></Suspense></PanelBoundary>}
      {movieInitialized && <PanelBoundary name={soundMode ? 'Sound' : 'Films'} visible={showMovie && !showEdit} onClose={() => setShowMovie(false)}><Suspense fallback={<WorkspaceLoading name={soundMode ? 'Sound' : 'Films'} />}><MovieEditor visible={showMovie && !showEdit} soundMode={soundMode} onOpenStoryboard={() => { setStoryboardReturn({}); openTab('films'); }} storyboardReturn={storyboardReturn} onOpen3D={openFilmScene}
        pendingAgentCommandsRef={pendingAgentFilmCommands}
        filmProject={projectFilm || filmProject} projectFilm={projectFilm || (!project.file ? filmProject : '')} projectFolder={folderOf(project.file)} onFilmChange={linkFilm} desktop={desktop} autoSave={autoSave} onClose={() => setShowMovie(false)} onStateChange={onMovieStateChange} onHelp={() => setShowHelp(true)} /></Suspense></PanelBoundary>}
      {studioInitialized && <PanelBoundary name="3D Studio" visible={showStudio} onClose={() => setShowStudio(false)}><Suspense fallback={<WorkspaceLoading name="3D Studio" />}><SceneStudio openedScenePlan={openedScenePlan} onNewScene={() => openTab('new-scene')} onBackToStoryboard={backToStoryboard} visible={showStudio} onUseInWorkflow={useSceneInWorkflow} darkMode={darkMode} onHelp={() => setShowHelp(true)}
        autoSave={autoSave} onSceneStateChange={onSceneStateChange} projectHome={projectHome} projectName={project.name}
         desktop={desktop} /></Suspense></PanelBoundary>}
      {/* Kept mounted once opened, so going Back and returning keeps your versions. */}
      {editInitialized && <PanelBoundary name="Image & Video" visible={showEdit} onClose={() => { setShowEdit(false); setFrameRequest(null); }}><Suspense fallback={<WorkspaceLoading name="Image & Video" />}><PictureEditor visible={showEdit} desktop={desktop} projectHome={projectHome} projectSession={projectSession} frameRequest={frameRequest} section={editSection} onClose={() => { setShowEdit(false); setFrameRequest(null); }}
        tabs={<div className="movie-tabs" role="tablist" aria-label="Image and video tools">
          {['image', 'video'].map((id) => <button key={id} role="tab" aria-selected={editSection === id} className={editSection === id ? 'active' : ''} onClick={() => setEditSection(id)}>{id === 'image' ? 'Image' : 'Video'}</button>)}
          {frameRequest && <button onClick={() => { setFrameRequest(null); openTab('films'); }}>Back to storyboard</button>}
        </div>} /></Suspense></PanelBoundary>}
      {makeInitialized && <PanelBoundary name="Editor" visible={showMake} onClose={() => setShowMake(false)}><Suspense fallback={<WorkspaceLoading name="Editor" />}><StudioPage visible={showMake} desktop={desktop} request={cutRequest} projectHome={projectHome} projectSession={projectSession} projectRootSyncSeq={projectRootSyncSeq} onClose={() => setShowMake(false)} /></Suspense></PanelBoundary>}
      {showHelp && <PanelBoundary name="Help" onClose={() => setShowHelp(false)}><Suspense fallback={null}><HelpPage onClose={() => setShowHelp(false)} /></Suspense></PanelBoundary>}
      {showBrain && <PanelBoundary name="Studio brain" onClose={() => setShowBrain(false)}><Suspense fallback={null}><BrainWindow desktop={desktop} onClose={() => setShowBrain(false)} /></Suspense></PanelBoundary>}
      {showFirstRun && <PanelBoundary name="Set up this computer" onClose={() => setShowFirstRun(false)}><Suspense fallback={null}><FirstRun desktop={desktop} onClose={() => setShowFirstRun(false)} /></Suspense></PanelBoundary>}
      {showAbout && <PanelBoundary name="About" onClose={() => setShowAbout(false)}><Suspense fallback={null}><AboutPage desktop={desktop} devMode={devMode} onStorageManager={desktop?.storageAnalyze ? () => { setShowAbout(false); setShowStorageManager(true); } : null} onClose={() => setShowAbout(false)} /></Suspense></PanelBoundary>}
      {showWelcome && <PanelBoundary name="Welcome" onClose={closeWelcome}><Suspense fallback={null}><Welcome onClose={closeWelcome}
        onPick={(key) => { closeWelcome(); loadExample(key); }}
        onTemplates={() => { closeWelcome(); setShowTemplates(true); }}
        onBlank={() => { closeWelcome(); if (nodes.length) newWorkflow(); }} /></Suspense></PanelBoundary>}
      {projectForm && <Suspense fallback={null}><ProjectDetails mode={projectForm.mode} desktop={desktop} initialName={projectForm.mode === 'save' ? project.name : ''} initialPurpose={projectForm.mode === 'save' ? project.purpose : ''}
        initialFolder={projectForm.mode === 'save' && filmRoot() ? filmRoot() : projectFolder} inside={projectForm.mode === 'save' && !!filmRoot()} onDone={finishProjectForm} onCancel={cancelProjectForm} /></Suspense>}
      {showSchedules && <PanelBoundary name="Schedules" onClose={() => setShowSchedules(false)}><Suspense fallback={null}><SchedulePanel schedules={schedules} workflowName={name} canSchedule={nodes.length > 0} busy={busy}
        onAdd={addSchedule} onToggle={toggleSchedule} onDelete={deleteSchedule} onRunNow={runScheduleNow} onClose={() => setShowSchedules(false)} /></Suspense></PanelBoundary>}
      {showTemplates && <PanelBoundary name="Templates" onClose={() => setShowTemplates(false)}><Suspense fallback={null}><TemplateGallery onPick={loadExample} onClose={() => setShowTemplates(false)} /></Suspense></PanelBoundary>}
      {showDefaultFolders && <Suspense fallback={null}><DefaultFoldersModal open={showDefaultFolders} desktop={desktop} onClose={() => setShowDefaultFolders(false)} /></Suspense>}
      {showBrandKits && (
        <Suspense fallback={null}>
          <BrandKitModal
            open={showBrandKits}
            onClose={() => setShowBrandKits(false)}
            desktop={desktop}
            onPickLogo={desktop?.brandPickLogo}
            onChange={() => window.dispatchEvent(new Event('flows-brand-changed'))}
          />
        </Suspense>
      )}
      {restorePointsModal.open && (
        <Suspense fallback={null}>
        <RestorePointsModal
          open={restorePointsModal.open}
          desktop={desktop}
          initialTargetFile={restorePointsModal.targetFile}
          onClose={() => setRestorePointsModal({ open: false, targetFile: '' })}
          onRestored={handleRestoredVersion}
        />
        </Suspense>
      )}
      {showMediaHealth && (
        <Suspense fallback={null}>
        <MediaHealthModal
          open={showMediaHealth}
          desktop={desktop}
          scan={mediaHealth}
          onScanChange={setMediaHealth}
          onOpenRestorePoints={(targetFile) => openRestorePoints(targetFile)}
          onUpdated={(detail) => { window.dispatchEvent(new CustomEvent('flows-workspace-relinked', { detail })); }}
          onClose={() => setShowMediaHealth(false)}
        />
        </Suspense>
      )}
      {showProjectFiles && (
        <Suspense fallback={null}>
        <ProjectFilesDrawer
          open={showProjectFiles}
          desktop={desktop}
          projectName={project.name}
          projectHome={projectHome}
          onOpenAsset={handleOpenDrawerAsset}
          onOpenProject={desktop ? () => { setShowProjectFiles(false); openProject(); } : null}
          onSaveProject={() => save()}
          onClose={() => setShowProjectFiles(false)}
        />
        </Suspense>
      )}
      {showStorageManager && (
        <Suspense fallback={null}>
        <StorageManagerModal
          open={showStorageManager}
          desktop={desktop}
          onOpenModelsFolder={() => { setShowStorageManager(false); closeTools(); setPluginsInitialSection('models-folder'); setShowPlugins(true); }}
          onClose={() => setShowStorageManager(false)}
        />
        </Suspense>
      )}
      {showPackageModal && (
        <Suspense fallback={null}>
        <PackageProjectModal
          open={showPackageModal}
          desktop={desktop}
          projectName={project.name}
          scan={mediaHealth}
          onScanChange={setMediaHealth}
          onOpenMediaHealth={() => { setShowPackageModal(false); openMediaHealth(); }}
          onClose={() => setShowPackageModal(false)}
        />
        </Suspense>
      )}
      {fileDropActive && <div className="window-drop-indicator" aria-hidden="true"><span>Drop a .anythingo project, .films, .flow, or .scene file to open</span></div>}
      <Suspense fallback={null}><BoxHelper desktop={desktop} /></Suspense>
      <header className="app-shell-header" ref={headerMenusRef}>
        <div className="header-left">
          <strong className="logo"><img src={aoIcon} alt="" /> <span className="logo-text">AnythingO Studio</span></strong>

            <FileMenu open={headerMenu === 'file'} setOpen={(value) => setHeaderMenu(value ? 'file' : null)} busy={busy} desktop={desktop} onNew={newWorkflow} onOpen={() => open()} onOpenRecent={openRecent} onBrowserOpen={(file) => open(file)}
            onSave={() => save()} onSaveAs={() => save(true)} onNewProject={newProject} onOpenProject={() => openProject()} onOpenProjectFolder={openProjectFolder}
            onProjectFiles={desktop?.projectAssetsList ? () => { setHeaderMenu(null); setShowProjectFiles((v) => !v); } : null}
            onPackageProject={desktop?.projectPackage ? () => { setHeaderMenu(null); setShowPackageModal(true); } : null}
            onRestorePoints={desktop?.restorePointsList ? () => openRestorePoints() : null}
            onCheckFiles={desktop?.mediaHealthScan ? () => openMediaHealth() : null}
            projectHome={projectHome} onExport={exportWorkflow} projectName={project.name} onWelcome={() => setShowWelcome(true)} showOrder={showOrder} onToggleOrder={() => setShowOrder((s) => !s)} />
            <div className="menu project-pill-wrap">
              <button
                type="button"
                className={`project-pill ${projectDirty() ? 'dirty' : ''}`}
                aria-label={`Current project: ${project.name || 'Untitled project'}${projectDirty() ? ' (unsaved changes)' : ''}`}
                aria-haspopup="menu"
                aria-expanded={headerMenu === 'project'}
                title={project.file ? `${project.name || 'Project'} (${project.file}) — click for project actions` : projectHome ? `${project.name || 'Project'} (${projectHome}) — click for project actions` : project.name ? `${project.name} — click for project actions` : 'Untitled project — click for project actions'}
                onClick={() => setHeaderMenu(headerMenu === 'project' ? null : 'project')}
              >
                <span className="project-pill-name">{project.name || 'Untitled project'}</span>
                {projectDirty() && <i className="project-pill-dot" aria-hidden="true" />}
              </button>
              {headerMenu === 'project' && (
                <div className="menu-list project-pill-menu" role="menu" aria-label="Project actions">
                  <div className="menu-heading">{project.name || 'Untitled project'}</div>
                  {desktop?.projectAssetsList && (
                    <button role="menuitem" onClick={() => { setHeaderMenu(null); setShowProjectFiles((v) => !v); }}>
                      <span>Project files</span><kbd>Ctrl+B</kbd>
                    </button>
                  )}
                  {desktop && projectHome && (
                    <button role="menuitem" onClick={() => { setHeaderMenu(null); openProjectFolder(); }}>
                      <span>Open project folder</span>
                    </button>
                  )}
                  <button role="menuitem" onClick={() => { setHeaderMenu(null); save(); }}>
                    <span>Save project</span><kbd>Ctrl+S</kbd>
                  </button>
                  {desktop && (
                    <button role="menuitem" disabled={busy} onClick={() => { setHeaderMenu(null); openProject(); }}>
                      <span>Open project…</span>
                    </button>
                  )}
                  <button role="menuitem" disabled={busy} onClick={() => { setHeaderMenu(null); newProject(); }}>
                    <span>New project…</span>
                  </button>
                  {desktop?.projectPackage && (
                    <button role="menuitem" disabled={busy} onClick={() => { setHeaderMenu(null); setShowPackageModal(true); }}>
                      <span>Package project…</span>
                    </button>
                  )}
                  {desktop?.restorePointsList && (
                    <button role="menuitem" disabled={busy} onClick={() => openRestorePoints()}>
                      <span>Restore earlier version…</span>
                    </button>
                  )}
                  {desktop?.mediaHealthScan && (
                    <button role="menuitem" disabled={busy} onClick={() => openMediaHealth()}>
                      <span>Check project files…</span>
                    </button>
                  )}
                </div>
              )}
            </div>
            <button className="bar-tool template-shortcut" aria-label="Templates" title="Templates" disabled={busy} onClick={openTool(() => setShowTemplates(true))}><LineIcon name="templates" size={18} /></button>
            <button className="bar-tool brain-shortcut" aria-label="Studio brain" title="Studio brain: what Studio has decided and learned, for every project" disabled={busy} onClick={openTool(() => setShowBrain(true))}><LineIcon name="brain" size={18} /></button>
        </div>
        <div className="header-center">
          <nav className="workspace-tabs" aria-label="Workspaces">
            {[['make', 'play', 'Make', 'Make a picture, video, voice or text'], ['steps', 'nodes', 'Steps', 'Build and run workflows'], ['image', 'palette', 'Image & Video', 'Create and edit images and videos'], ['films', 'film', 'Films', 'Write and plan films'], ['3d', 'cube', '3D Studio', 'Build scenes and direct shots'], ['sound', 'music', 'Sound', 'Dialogue, voices, ambience, effects, music and the mix for your film'], ['editor', 'cut', 'Editor', 'Assemble clips and audio']].map(([id, icon, label, title]) => <button key={id} className={`workspace-tab ${activeTab === id ? 'active' : ''}`} aria-current={activeTab === id ? 'page' : undefined} title={title} onPointerEnter={() => preloadTab(id)} onFocus={() => preloadTab(id)} onClick={() => openTab(id)}><LineIcon name={icon} size={16} />{label}</button>)}
          </nav>
        </div>
        <div className="header-right">
          <div className="bar-tools" role="toolbar" aria-label="Tools">
            <button className="bar-tool with-word" aria-label="Plugins" title="Plugins" onClick={openTool(() => setShowPlugins(true))}><LineIcon name="plugin" size={18} /><span>Plugins</span></button>
            <SaveSettings {...saveSettings} devMode={devMode} onDevModeChange={setDevMode} onDefaultFolders={desktop?.studioFoldersGet ? () => { setHeaderMenu(null); setShowDefaultFolders(true); } : null} onBrandKits={desktop?.brandList ? () => { setHeaderMenu(null); setShowBrandKits(true); } : null} onStorageManager={desktop?.storageAnalyze ? () => { setHeaderMenu(null); setShowStorageManager(true); } : null} onSetUp={desktop?.firstRunCheck ? () => { setHeaderMenu(null); setShowFirstRun(true); } : null} darkMode={darkMode} onThemeChange={setDarkMode} artStyle={artStyle} onArtStyleChange={setArtStyle} open={headerMenu === 'settings'} setOpen={(value) => setHeaderMenu(value ? 'settings' : null)} />
            <button className="bar-tool" aria-label="Guide" title="Guide" onPointerEnter={() => loadHelpPage().catch(() => {})} onFocus={() => loadHelpPage().catch(() => {})} onClick={openTool(() => setShowHelp(true))}><LineIcon name="help" size={18} /></button>
            {desktop && <button className="bar-tool" aria-label="About AnythingO Studio" title="About AnythingO Studio" onPointerEnter={() => loadAboutPage().catch(() => {})} onFocus={() => loadAboutPage().catch(() => {})} onClick={openTool(() => setShowAbout(true))}><LineIcon name="info" size={18} /></button>}

          </div>

        </div>
      </header>
      {hasHealthBar && (
        <div className="media-health-bar" role="status" aria-live="polite">
          <span className="media-health-dot" aria-hidden="true" />
          <span className="media-health-text">{mediaHealth.summary.headline}</span>
          <button type="button" className="media-health-fix" onClick={openMediaHealth}>Fix files</button>
          <button
            type="button"
            className="media-health-dismiss"
            aria-label="Dismiss file health notice"
            title="Dismiss"
            onClick={() => setMediaHealthDismissed(true)}
          >✕</button>
        </div>
      )}

      {simple && <SimpleView flowKey={activeTabId} onOpenTab={openTab} onHelp={() => setShowHelp(true)} showStart={simpleStart || !nodes.length} onPick={loadExample}
        onOpen={() => open()}
        onPickFile={async (file) => { if (runControl.current) return;
          try { openDocument(await desktop.openFlowPath(file), file); } catch (error) { setNotice(plainError(error)); } }} onOpenRecent={openRecent}
        onPlugins={() => setShowPlugins(true)} onStartOver={() => setSimpleStart(true)} name={name} orderedNodes={orderInfo.nodes} run={run} busy={busy} pending={pending} desktop={desktop} logs={logs} vars={vars}
        answersRef={simpleAnswersRef} onRespond={(answer) => respond.current?.(answer)} onRun={() => startRun(false)} onStop={() => runControl.current?.abort()}
        onAdvanced={() => changeSimple(false)} onStoryboard={filmProject ? () => openTab('films') : null} notice={notice} onDismissNotice={() => setNotice('')} />}
      <aside className="palette">
        {stepsInitialized && <Suspense fallback={null}><QuickStart busy={busy} onPick={loadExample} onTemplates={() => setShowTemplates(true)} /></Suspense>}
        <input className="palette-search" type="search" aria-label="Search steps" placeholder="Search steps…"
          value={paletteQuery} onChange={(e) => setPaletteQuery(e.target.value)} />
        <p className="hint">Drag a step onto the canvas. Hover one to see what it does.</p>
        {PLAIN_GROUPS.map((group) => {
          const matches = searchSteps(paletteQuery).filter((t) => t.plainGroup === group);
          return matches.length > 0 && <div key={group}>
            <h5 className="palette-group">{group}</h5>
            {matches.map((t) => (
              <div
                key={t.type}
                className="palette-item"
                title={t.hint}
                draggable={!busy}
                onDragStart={(e) => e.dataTransfer.setData('application/anythingoflow', t.type)}
              >
                <span className="palette-dot" style={{ background: t.color }} />{t.plain || t.label}
              </div>
            ))}
          </div>;
        })}
        {!searchSteps(paletteQuery).length && <p className="hint">No step matches “{paletteQuery}”.</p>}
      </aside>

      <main onDrop={onDrop} onDragOver={(e) => e.preventDefault()}>
        <div className="flow-tabs" role="tablist" aria-label="Workflows in this project">
          <span className={`project-label ${projectChanged || workflowDirty ? 'dirty' : ''}`} title={project.file || projectHome || 'This project has no file yet. Save (Ctrl+S) makes one.'}>
            <LineIcon name="folder" size={15} />{project.name || 'Untitled project'}</span>
          {tabs.map((tab) => {
            const live = tab.id === activeTabId;
            const shown = live ? { ...tab, name, nodes, edges } : tab;
            const dirty = live ? workflowDirty && nodes.length > 0 : isTabDirty(tab);
            return <div key={tab.id} className={`flow-tab ${live ? 'active' : ''}`}>
              <button type="button" role="tab" className="flow-tab-name" aria-selected={live} disabled={busy && !live} title={tab.path || tabTitle(shown)} onClick={() => switchTab(tab.id)}>
                {dirty && <i className="flow-tab-dot" title="Not saved yet">●</i>}{tabTitle(shown)}</button>
              <button type="button" className="flow-tab-close" aria-label={`Close ${tabTitle(shown)}`} title="Close this workflow" disabled={busy && live} onClick={() => closeWorkflowTab(tab.id)}><LineIcon name="close" size={14} /></button>
            </div>;
          })}
          <button type="button" className="flow-tab-new" aria-label="New workflow" title="New workflow (Ctrl+N)" disabled={busy} onClick={newWorkflow}><LineIcon name="plus" size={16} /></button>
        </div>
        <div className="name-bar">
          {!inspectorOpen && <button type="button" className="inspector-reopen" onClick={() => setInspectorOpen(true)} aria-label="Show inspector" title="Show inspector">Inspector</button>}
          <input className="wf-name" aria-label="Workflow name" title={name} disabled={busy} value={name} onChange={(e) => setName(e.target.value)} />
          <span className={["save-badge", workflowDirty ? "dirty" : ""].join(' ')} title={workflowDirty ? 'This workflow has changes that are not saved yet.' : 'All changes are saved.'}>
            <i aria-hidden="true" />{workflowDirty ? 'Unsaved' : 'Saved'}</span>
          <button type="button" className="wf-details-btn" disabled={busy} title={activeTabMeta.purpose || 'Name, what it is for and where it is saved'} onClick={() => updateActiveMeta({ needsDetails: true })}>Details</button>
          {activeTab === 'steps' && <div className="workflow-controls" role="group" aria-label="Workflow controls">
            <div className="nb-group" role="group" aria-label="Edit history">
              <button className="icon-btn" disabled={busy || !canUndo(history)} onClick={() => goHistory(-1)} title="Undo (Ctrl+Z)" aria-label="Undo"><LineIcon name="undo" size={16} /></button>
              <button className="icon-btn" disabled={busy || !canRedo(history)} onClick={() => goHistory(1)} title="Redo (Ctrl+Y)" aria-label="Redo"><LineIcon name="redo" size={16} /></button>
            </div>
            <div className="more-menu">
              <button className="bar-tool with-word" aria-expanded={showMore} onClick={() => setShowMore(!showMore)}>Run options</button>
              {showMore && <div className="toolbar-more">
                {activeTab === 'steps' && <>
                  <button onClick={openTool(() => setShowSchedules(true))}>Run on a schedule{activeSchedules ? ' (' + activeSchedules + ')' : ''}</button>
                  <button disabled={!nodes.length || busy} onClick={() => { setShowMore(false); startRun(true); }}>Run step by step</button>
                </>}
              </div>}
            </div>
            {busy ? <button className="stop run-btn" onClick={() => runControl.current?.abort()}><LineIcon name="stop" size={14} />Stop</button>
              : <button className="primary run-btn" disabled={!nodes.length} title="Run workflow (Ctrl+Enter)" onClick={() => startRun(false)}><LineIcon name="play" size={14} />Run</button>}
          </div>}
        </div>
        {activeTabMeta.needsDetails && !busy && !projectForm && <Suspense fallback={null}><NewFlowDetails key={activeTabId} desktop={desktop} initialName={name} initialPurpose={activeTabMeta.purpose} initialFolder={activeTabMeta.folder || (projectHome ? `${projectHome}\\flows` : newFlowFolder)}
          onStart={finishDetails} onSkip={() => updateActiveMeta({ needsDetails: false })} /></Suspense>}
        {stepsInitialized && (
          <Suspense fallback={<WorkspaceLoading name="Steps" />}>
            <StepsCanvas
              renderedNodes={renderedNodes}
              renderedEdges={renderedEdges}
              nodes={nodes}
              edges={edges}
              setNodes={setNodes}
              setEdges={setEdges}
              busy={busy}
              runActiveRef={runControl}
              simple={simple}
              fitPendingRef={fitPending}
              screenToFlowRef={screenToFlowRef}
              showPictures={showPictures}
              setShowPictures={setShowPictures}
              setInspectorOpen={setInspectorOpen}
              onConnectValidated={onConnectValidated}
            />
          </Suspense>
        )}
        {nodes.length === 0 && <div className="empty"><div>
          <strong>Start with an idea</strong>
          <span>Pick a ready-made workflow, or drag steps from the left.</span>
          <button className="primary" disabled={busy} onClick={() => setShowTemplates(true)}>Browse templates</button>
        </div></div>}
        {(selectedNodes.length > 0 || selectedEdges.length > 0) && <div className="canvas-actions" aria-label="Canvas editing actions">
          <span className="selection-count">{selectedNodes.length} step{selectedNodes.length === 1 ? '' : 's'}{selectedEdges.length ? `, ${selectedEdges.length} link${selectedEdges.length === 1 ? '' : 's'}` : ''} selected</span>
          <button disabled={busy || !selectedNodes.length} onClick={duplicateSelected} title="Ctrl+D">Duplicate</button>
          <button disabled={busy} onClick={deleteSelected} title="Delete">Delete</button>
          <button disabled={busy} onClick={selectAll} title="Ctrl+A">Select all</button>
          <button disabled={busy} onClick={clearSelection} title="Esc">Clear</button>
        </div>}
        {notice && <div className="notice" role="alert">
          <span>{notice}</span>
          {noticeFolder && desktop?.showFolder && <button type="button" className="notice-folder-btn" onClick={() => desktop.showFolder(noticeFolder).catch(() => {})}>Show in folder</button>}
          <button aria-label="Dismiss message" onClick={() => { setNotice(''); setNoticeFolder(''); }}>✕</button>
        </div>}
        {showOrder && (
          <div className="order">
            <h4>Run order</h4>
            {orderInfo.error ? <p role="alert">{orderInfo.error}</p> : <ol>{orderInfo.nodes.map((n) => <li key={n.id}>{typeInfo(n.data.stepType).icon} {n.data.title}</li>)}</ol>}
          </div>
        )}
      </main>

      <aside className="panel" aria-label="Inspector" aria-hidden={!inspectorOpen}>
        <div className="inspector-toolbar"><strong>Inspector</strong><button type="button" onClick={() => setInspectorOpen(false)} aria-label="Hide inspector" title="Hide inspector">×</button></div>
        {run.status !== 'idle' && <Suspense fallback={null}><RunPanel run={run} nodes={orderInfo.nodes.length ? orderInfo.nodes : nodes}
          pending={pending} onRespond={(answer) => respond.current?.(answer)} logs={logs} vars={vars}
          onClear={() => { setRun(emptyRun()); setLogs([]); setVars({}); }}
          onSelect={(id) => setNodes((current) => current.map((node) => ({ ...node, selected: node.id === id })))} /></Suspense>}
        {!selected ? (
          selectedNodes.length > 1
            ? <p className="hint">{selectedNodes.length} steps selected. Use the toolbar above the canvas to duplicate or delete them.</p>
            : <section className="inspector-empty">
              <p className="hint">Select a step, choose a tool, and add your text or pictures.</p>
              <h4>Keyboard shortcuts</h4>
              <dl className="shortcuts">
                {SHORTCUTS.map(([keys, label]) => <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{label}</dd></div>)}
              </dl>
            </section>
        ) : (
          <>
            <fieldset disabled={busy} className="step-editor">
            <h3 className="inspector-title">{orderNumbers[selected.id] ? <span className="step-order">{orderNumbers[selected.id]}</span> : null}{selected.data.title || 'Untitled step'}</h3>
            <p className="inspector-kind">{typeInfo(selected.data.stepType).plain || typeInfo(selected.data.stepType).label}. {typeInfo(selected.data.stepType).hint}</p>
            <label>Name<input placeholder="Short name, e.g. Make the rooftop still" value={selected.data.title} onChange={(e) => updateSelected({ title: e.target.value })} /></label>
            <label>Notes (optional)
              <textarea rows={3} value={selected.data.description} placeholder={selected.data.stepType === 'agent' ? 'What this agent should do, e.g. Write three loglines for my film' : 'What this step does, in a few words'}
                onChange={(e) => updateSelected({ description: e.target.value })} />
            </label>
            {/* Prompt-like details are what people change most, so they sit up front; the rest is under Advanced. */}
            {selected.data.details.map((d, i) => /prompt|idea|text|change|story/i.test(d.key) && <label key={`main-${i}`}>{d.key.charAt(0).toUpperCase() + d.key.slice(1)}
              <textarea rows={3} value={d.value} onChange={(e) => updateSelected({ details: selected.data.details.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
            </label>)}
            {selectedResult && <section className="step-result">
              <h4>Last run: {statusLabel(selectedResult.status)}</h4>
              {selectedResult.error && <p className="error-text" role="alert">{selectedResult.error}</p>}
              {selectedResult.outcome && <p className="hint">{selectedResult.outcome}</p>}
              {Object.hasOwn(selectedResult, 'output') && <MediaPreview value={selectedResult.output} />}
              {tilePictures([], selectedResult.output).filter((m) => m.kind === 'image').slice(0, 1).map((m) => <MediaZoom key={m.src} src={m.src} label="Result picture" className="media-zoom-thumb inspector-picture"><img src={m.src} alt="Result picture" /></MediaZoom>)}
            </section>}
            </fieldset>

            <fieldset disabled={busy} className="step-editor everyday-settings">
            <h4>Set up this step</h4>
            <p className="hint">Choose what to make and which tool to use. Expand Advanced settings for technical extras.</p>
            <Suspense fallback={null}><ExecutionSettings data={selected.data} onChange={updateSelected} token={tokens[selected.id]} values={selectedValues}
              onTokenChange={(token) => setTokens((current) => ({ ...current, [selected.id]: token }))} /></Suspense>
              <h4>Files</h4>
              <ul className="files">
                {selected.data.files.map((f, i) => (
                  <li key={i}>
                    <span className="fname" title={f.path} onClick={() => f.path && desktop?.openFile(f.path)}>📎 {f.name}</span>
                    <button title="Remove" onClick={() => updateSelected({ files: selected.data.files.filter((_, j) => j !== i) })}>✕</button>
                  </li>
                ))}
              </ul>
              {desktop ? (
                <button onClick={() => addFiles()}>+ Add files</button>
              ) : (
                <label className="btn">+ Add files<input type="file" multiple hidden onChange={(e) => addFiles(e.target.files)} /></label>
              )}
            </fieldset>

            <details className="advanced-settings">
            <summary>Advanced settings</summary>
            {selectedResult && Object.hasOwn(selectedResult, 'output') && <section className="step-result"><h4>Raw result</h4><pre>{displayOutput(selectedResult.output)}</pre>
              <button onClick={() => downloadJson(selectedResult.output, 'step-output.json')}>Download step output</button></section>}
            <fieldset disabled={busy} className="step-editor">


            <details className="more-options" open={selected.data.details.length > 0 || selected.data.files.length > 0}>
              <summary>More options</summary>
              {!typeInfo(selected.data.stepType).control && <>
                <label>Step type
                  <Picklist value={selected.data.stepType} onChange={(e) => updateSelected({ stepType: e.target.value })}>
                    {STEP_TYPES.filter((t) => !t.control).map((t) => <option key={t.type} value={t.type}>{t.icon} {t.label}</option>)}
                  </Picklist>
                </label>
                <label>Planning status
                  <Picklist value={selected.data.status} onChange={(e) => updateSelected({ status: e.target.value })}>
                    <option value="todo">Not started</option>
                    <option value="doing">In progress</option>
                    <option value="done">Completed</option>
                  </Picklist>
                  <span className="hint">Only for your own planning. A run shows its own progress.</span>
                </label>
              </>}

              <h4>Details</h4>
              <p className="hint">Extra values this step can use, like <code>{'{{details.prompt}}'}</code>.</p>
              {selected.data.details.map((d, i) => (
                <div className="kv" key={i}>
                  <input placeholder="name (e.g. prompt)" value={d.key} onChange={(e) => updateSelected({ details: selected.data.details.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)) })} />
                  <input placeholder="value" value={d.value} onChange={(e) => updateSelected({ details: selected.data.details.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
                  <button title="Remove" onClick={() => updateSelected({ details: selected.data.details.filter((_, j) => j !== i) })}>✕</button>
                  {inputMedia(d.value) && <MediaZoom src={inputMedia(d.value).src} kind={inputMedia(d.value).kind} label={d.key || 'Media'} className="media-zoom-thumb kv-picture">{inputMedia(d.value).kind === 'video' ? <video src={inputMedia(d.value).src} muted preload="metadata" /> : <img src={inputMedia(d.value).src} alt={d.key || 'Picture'} onError={(e) => { e.currentTarget.style.display = 'none'; }} />}</MediaZoom>}
                </div>
              ))}
              <button onClick={() => updateSelected({ details: [...selected.data.details, { key: '', value: '' }] })}>+ Add detail</button>

              <p className="hint step-id">Step ID: <code>{selected.id}</code></p>
            </details>

            </fieldset>
            </details>
            <button className="danger" disabled={busy} onClick={deleteSelected}>Delete step</button>
          </>
        )}
      </aside>
      {/* Last in the page on purpose: Electron applies drag regions in page order, so anything after the window buttons could swallow their clicks. */}
      {/* After the top bar on purpose: Electron applies drag regions in page order, so a later no-drag panel wins. */}
      {chatInitialized && <PanelBoundary name="Chat" variant="drawer" visible={chatOpen} onClose={() => setChatOpen(false)}><Suspense fallback={null}><ChatPanel desktop={desktop} open={chatOpen} onClose={() => setChatOpen(false)} page={{ make: 'Make', steps: 'Steps', films: 'Films', '3d': '3D Studio', editor: 'Editor', image: 'Image & Video' }[activeTab] || ''} onOpenPlugins={() => { setChatOpen(false); closeTools(); setShowPlugins(true); }} /></Suspense></PanelBoundary>}
      {desktop?.chatSend && (
        <button
          type="button"
          className={`chat-fab${chatOpen ? ' is-open' : ''}`}
          aria-label="Chat"
          aria-expanded={chatOpen}
          aria-pressed={chatOpen}
          title={chatOpen ? 'Close Chat' : 'Chat'}
          onClick={() => { closeTools(); setChatInitialized(true); setChatOpen(!chatOpen); }}
        >
          <svg className="chat-fab-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3.5c4.97 0 9 3.63 9 8.1 0 4.48-4.03 8.1-9 8.1-1.36 0-2.66-.27-3.82-.76L4 20.2l1.02-3.54A7.63 7.63 0 0 1 3 11.6C3 7.13 7.03 3.5 12 3.5Z" />
          </svg>
        </button>
      )}
      <WindowControls desktop={desktop} />
    </div>
  );
}

export default function App() {
  return <Editor />;
}

