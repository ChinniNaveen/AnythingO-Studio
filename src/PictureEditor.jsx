import './picture-editor.css';
import VideoMaker from './VideoMaker.jsx';
import { brainItemsFor } from './brain-recall.mjs';
import { brainPromptLine } from './project-brain.mjs';
import VideoChange from './VideoChange.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import OnlineJobRecoveryBar from './OnlineJobRecoveryBar.jsx';
import { ensureComfy } from './comfy-start.mjs';
import MediaZoom from './MediaZoom.jsx';
import { COMFY_URL, QUALITY, addSpoken, addVersion, buildEditGraph, comfyName, encodeWav, finalRedo, loadImageName, randomSeed, resample,
  savedPicture, versionLabel, viewUrl } from './picture-edit.mjs';
import { PAGE_PICTURE_KEY, PICTURE_MAKERS, pagePicturePick, pagePictureRows } from './shot-model.mjs';
import { PageVideoChooser } from './ShotChooser.jsx';
import { relativeToFilm, withStyle } from './style-lock.mjs';
import { isSendEnter } from './enter-key.mjs';
import { plainError } from './plain-error.mjs';

const clean = (e) => plainError(e?.message || e);
const COMFY_NODE = [{ data: { execution: { url: `${COMFY_URL}/prompt` } } }]; // tells ensureComfy this page needs ComfyUI
const LIVE_PAUSE_MS = 900;
let jobCount = 0;

/**
 * Change a picture by typing or talking, and see it change in a few seconds.
 * Each change is made from the picture you are looking at and becomes a new version below,
 * so you can go back to any version and carry on from there. Final redoes a change at full quality.
 */
export default function PictureEditor({ visible, desktop, projectHome = '', projectSession = 0, onClose, frameRequest = null, section = 'image', tabs = null }) {
  const [versions, setVersions] = useState([]);
  const [selected, setSelected] = useState(null);
  const [pictureFit, setPictureFit] = useState('contain');
  const [text, setText] = useState('');
  const [speed, setSpeed] = useState('fast');
  const [live, setLive] = useState(() => { try { return localStorage.getItem('flows-edit-live') === 'on'; } catch { return false; } });
  const [preview, setPreview] = useState(null); // a live draft not kept yet: { parent, prompt, seed, quality, picture }
  const [working, setWorking] = useState(null); // { prompt, quality, progress }
  const [message, setMessage] = useState('');
  const [lastTime, setLastTime] = useState('');
  const [listening, setListening] = useState(false);
  const [hearing, setHearing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [startFromWords, setStartFromWords] = useState(false);
  // #281 part 2, "Pictures by": this PC or an online picture model; the last pick is this page's default. A film's frame
  // (frameRequest) keeps the film's own way on this PC, with its style picture.
  const [savedMaker, setSavedMaker] = useState(() => { try { return localStorage.getItem(PAGE_PICTURE_KEY) || 'qwen'; } catch { return 'qwen'; } });
  const [falKey, setFalKey] = useState(false);
  useEffect(() => {
    const read = () => desktop?.pluginStatus?.().then((st) => setFalKey((st?.providers || []).some((x) => x.id === 'fal' && x.hasKey && x.installed !== false && x.enabled !== false))).catch(() => {});
    read(); window.addEventListener('focus', read); return () => window.removeEventListener('focus', read);
  }, [desktop]);
  const maker = frameRequest ? 'qwen' : pagePicturePick(savedMaker, { falKey });
  const online = maker !== 'qwen';
  // A draft on screen is not what an online change would start from, so a new maker drops it.
  const chooseMaker = (id) => { setPreview(null); setSavedMaker(id); try { localStorage.setItem(PAGE_PICTURE_KEY, id); } catch { /* kept for this visit only */ } };
  const openKeys = () => window.dispatchEvent(new Event('flows-open-plugins'));
  const busyRef = useRef(false);
  const nextRef = useRef(null);
  const jobRef = useRef(null);
  const checked = useRef(false);
  const stateRef = useRef({});
  const sessionRef = useRef(projectSession);
  sessionRef.current = projectSession;
  const prevProjectSessionRef = useRef(projectSession);
  useEffect(() => {
    if (prevProjectSessionRef.current === projectSession) return;
    prevProjectSessionRef.current = projectSession;
    nextRef.current = null;
    jobRef.current = null;
    stateRef.current = { ...stateRef.current, versions: [], selected: null, text: '', preview: null };
    setVersions([]); setSelected(null); setPreview(null); setText('');
    setStartFromWords(false); setMessage(''); setLastTime(''); setWorking(null);
  }, [projectSession]);
  const framePrompt = (frameRequest?.prompt || '').replace(/\s*\(Image \d\)|\bImage \d\b/g, '').trim();
  useEffect(() => { // Opened from a storyboard shot: start clean, at the highest quality, with the shot's prompt ready.
    if (!frameRequest) return;
    nextRef.current = null;
    stateRef.current = { ...stateRef.current, versions: [], selected: null, preview: null };
    setVersions([]); setSelected(null); setPreview(null); setMessage(''); setLastTime('');
    setStartFromWords(true); setSpeed('detail'); setText(frameRequest.file || frameRequest.video ? '' : framePrompt);
    if (frameRequest.reference) usePicture(frameRequest.reference, true); // improve the frame, or carry on from the shot's start
  }, [frameRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  // A film's style picture (issue #104) goes with every picture made for the film, as a picture to copy the style from.
  const styleRef = useRef({ file: '', name: '', line: '' });
  styleRef.current.file = frameRequest?.kind !== 'style' ? frameRequest?.style || '' : '';
  styleRef.current.line = styleRef.current.file ? frameRequest?.styleLine || '' : '';
  const useForShot = async () => {
    const picked = stateRef.current.versions.find((v) => v.id === stateRef.current.selected);
    if (!picked?.picture) return;
    try {
      if (frameRequest.kind === 'style') { // Use as style: kept in the film folder and saved as the film's style picture
        const kept = await desktop.filmBoardKeepPicture(viewUrl(picked.picture), 'style', 'style');
        // The look as saved now, not the page's draft from when Make candidates was pressed: unsaved edits stay unsaved.
        const saved = (await desktop.filmBoardRead(frameRequest.root).catch(() => null))?.look || frameRequest.look || {};
        await desktop.filmBoardSaveLook({ ...saved, styleImage: relativeToFilm(kept, frameRequest.root) });
        window.dispatchEvent(new Event('flows-frame-chosen'));
        onClose();
        return;
      }
      if (frameRequest.locationKey) {
        const keepId = frameRequest.locationAngleId
          ? `location-${frameRequest.locationKey}-angle-${frameRequest.locationAngleId}`
          : `location-${frameRequest.locationKey}`;
        const keepKind = frameRequest.locationAngleId ? 'location-angle' : 'location';
        const file = await desktop.filmBoardKeepPicture(viewUrl(picked.picture), keepId, keepKind);
        if (frameRequest.locationAngleId) {
          await desktop.filmBoardUpdateDetails({
            locationAngle: {
              action: 'setImage',
              key: frameRequest.locationKey,
              angleId: frameRequest.locationAngleId,
              image: file,
            },
          }, { undoable: true });
        } else {
          await desktop.filmBoardUpdateDetails({ locationImage: { key: frameRequest.locationKey, file } }, { undoable: true });
        }
        window.dispatchEvent(new Event('flows-frame-chosen'));
        onClose();
        return;
      }
      const file = await desktop.filmBoardKeepPicture(viewUrl(picked.picture), frameRequest.id, frameRequest.kind);
      await desktop.filmBoardUpdateDetails(frameRequest.scene ? { scenePicture: { scene: frameRequest.scene, number: frameRequest.pictureNumber, file } } : { shotFrame: { id: frameRequest.id, kind: frameRequest.kind, file } });
      window.dispatchEvent(new Event('flows-frame-chosen'));
      onClose();
    } catch (e) { setMessage(clean(e)); }
  };
  const mic = useRef(null);
  const inputRef = useRef(null);
  stateRef.current = { versions, selected, text, preview, speed };

  useEffect(() => { try { localStorage.setItem('flows-edit-live', live ? 'on' : 'off'); } catch { /* only a convenience */ } }, [live]);

  const current = versions.find((v) => v.id === selected) || null;
  const showing = preview && preview.parent === (current?.id ?? null) && preview.prompt === text.trim() ? preview : null;

  /** Makes one change in ComfyUI. Only one runs at a time; a newer request waits and replaces older waiting ones. */
  const run = useCallback(async (request) => {
    if (busyRef.current) { nextRef.current = request; return; }
    const reqSession = sessionRef.current;
    busyRef.current = true; jobRef.current = request;
    setMessage(''); setWorking({ prompt: request.prompt, quality: request.quality, progress: request.maker ? `Sending to ${PICTURE_MAKERS[request.maker].model}…` : '' });
    const started = Date.now();
    try {
      if (request.maker) { // online: no ComfyUI, one paid picture, counted towards the spending limit
        if (!desktop.pagePictureOnline) throw new Error('Pictures online need the desktop app.');
        const parent = stateRef.current.versions.find((v) => v.id === request.parent);
        if (parent?.picture && !parent.picture.file) { // a picture made on this PC is read back from ComfyUI
          const problem = await ensureComfy(desktop, COMFY_NODE, { onWait: (m) => sessionRef.current === reqSession && setWorking((w) => w && { ...w, progress: m }) });
          if (sessionRef.current !== reqSession) return;
          if (problem) throw new Error(problem);
        }
        const remembered = await brainItemsFor(desktop, 'pictures', request.prompt);
        if (sessionRef.current !== reqSession) return;
        const off = desktop.onPagePictureEvent?.((u) => sessionRef.current === reqSession && setWorking((w) => w && { ...w, progress: `Picture ${u?.words || 'being made'}…` }));
        let made;
        try { made = await desktop.pagePictureOnline({ model: request.maker, prompt: [request.prompt, brainPromptLine(remembered)].filter(Boolean).join(' '), picture: parent?.picture || null }); }
        finally { off?.(); }
        if (sessionRef.current !== reqSession) return;
        setLastTime(`Made online in ${((Date.now() - started) / 1000).toFixed(1)} s`);
        const next = addVersion(stateRef.current.versions, { parent: request.parent, prompt: request.prompt, seed: 0, quality: '', maker: request.maker, picture: { file: made.file, url: made.url } });
        stateRef.current.versions = next;
        setVersions(next); setSelected(next.at(-1).id); setPreview(null);
        setText((t) => (t.trim() === request.prompt ? '' : t));
        return;
      }
      const problem = await ensureComfy(desktop, COMFY_NODE, { onWait: (m) => sessionRef.current === reqSession && setWorking((w) => w && { ...w, progress: m }) });
      if (sessionRef.current !== reqSession) return;
      if (problem) throw new Error(problem);
      if (!checked.current) {
        const issue = await desktop.pictureEditCheck(COMFY_URL);
        if (sessionRef.current !== reqSession) return;
        if (issue) throw new Error(issue);
        checked.current = true;
      }
      const parent = stateRef.current.versions.find((v) => v.id === request.parent);
      // The style picture goes with a picture started from words (a first frame, a scene picture). A change to an existing
      // picture starts from one that already has the style, and an extra picture in an edit duplicated people.
      const style = styleRef.current;
      let references = [];
      if (style.file && !parent) {
        if (style.name?.file !== style.file) {
          try { style.name = { file: style.file, name: loadImageName(await desktop.pictureEditUpload(style.file, COMFY_URL)) }; }
          catch { style.name = { file: style.file, name: '' }; if (sessionRef.current === reqSession) setMessage('The film\'s style picture could not be read, so this picture is made without it. Choose it again in Story → Look.'); }
          if (sessionRef.current !== reqSession) return;
        }
        references = style.name.name ? [style.name.name] : [];
      }
      const styled = style.file && !parent ? withStyle({ prompt: request.prompt, files: [], style: references[0] || '', limit: references.length, styleLine: style.line }).prompt : request.prompt;
      // The Studio brain (#115): its rules and facts for pictures, unless the prompt came from a shot (it has them already).
      const remembered = frameRequest ? [] : await brainItemsFor(desktop, 'pictures', request.prompt);
      if (sessionRef.current !== reqSession) return;
      const prompt = [styled, brainPromptLine(remembered)].filter(Boolean).join(' ');
      const graph = buildEditGraph({ image: parent ? await comfyName(desktop, parent.picture) : '', references, prompt, seed: request.seed, quality: request.quality });
      if (sessionRef.current !== reqSession) return;
      const queued = await desktop.executeHttp(`edit-${++jobCount}`, { url: `${COMFY_URL}/prompt`, method: 'POST', timeout: 60, body: JSON.stringify(graph) });
      if (sessionRef.current !== reqSession) return;
      const id = queued?.prompt_id;
      if (!id) throw new Error('ComfyUI did not take the job.');
      let picture = null;
      for (let tries = 0; !picture && tries < 4500; tries += 1) {
        await new Promise((r) => setTimeout(r, 400));
        if (sessionRef.current !== reqSession) return;
        const progress = await desktop.comfyProgress(id).catch(() => '');
        if (sessionRef.current !== reqSession) return;
        if (progress) setWorking((w) => w && { ...w, progress });
        picture = savedPicture(await desktop.executeHttp(`edit-${++jobCount}`, { url: `${COMFY_URL}/history/${id}`, method: 'GET', timeout: 30 }), id);
        if (sessionRef.current !== reqSession) return;
      }
      if (!picture) throw new Error('ComfyUI took too long. Open Studio to see what it is doing.');
      setLastTime(`${QUALITY[request.quality].label} made in ${((Date.now() - started) / 1000).toFixed(1)} s`);
      const made = { parent: request.parent, prompt: request.prompt, seed: request.seed, quality: request.quality, picture };
      if (jobRef.current?.keep) {
        const next = addVersion(stateRef.current.versions, made);
        stateRef.current.versions = next;
        setVersions(next); setSelected(next.at(-1).id); setPreview(null);
        if (request.clearText) setText((t) => (t.trim() === request.prompt ? '' : t));
      } else setPreview(made);
    } catch (e) {
      if (sessionRef.current === reqSession) { setMessage(clean(e)); nextRef.current = null; }
    } finally {
      busyRef.current = false; jobRef.current = null;
      if (sessionRef.current === reqSession) {
        setWorking(null);
        const next = nextRef.current; nextRef.current = null;
        if (next) run(next);
      } else {
        nextRef.current = null;
      }
    }
  }, [desktop]);

  // Change as I type: a fast draft from the picture you are looking at, a moment after you stop typing.
  useEffect(() => {
    if (!visible || !live || online || !desktop || (!versions.length && !startFromWords)) return undefined;
    const prompt = text.trim();
    if (!prompt) return undefined;
    const parent = current?.id ?? null;
    if (preview && preview.parent === parent && preview.prompt === prompt) return undefined;
    const timer = setTimeout(() => run({ parent, prompt, seed: preview?.parent === parent ? preview.seed : randomSeed(), quality: 'fast', keep: false }), LIVE_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text, live, visible, selected, startFromWords, online]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Enter / Change it: keep the change as a new version. A live draft of the same words is kept without making it again. */
  const keep = () => {
    const prompt = text.trim();
    if (!prompt) { setMessage('Type or say what should change.'); return; }
    const parent = current?.id ?? null;
    if (online) { if (busyRef.current) return; run({ parent, prompt, seed: 0, quality: '', maker, keep: true }); return; }
    if (showing && speed === 'fast') {
      const next = addVersion(versions, showing);
      setVersions(next); setSelected(next.at(-1).id); setPreview(null); setText(''); return;
    }
    const job = jobRef.current;
    if (job && !job.keep && job.parent === parent && job.prompt === prompt && job.quality === speed) { job.keep = true; job.clearText = true; return; }
    run({ parent, prompt, seed: preview?.parent === parent && preview?.prompt === prompt ? preview.seed : randomSeed(), quality: speed, keep: true, clearText: true });
  };

  const clearEditor = () => {
    if (working || listening || hearing) return;
    if (!confirm('Clear all pictures and versions from this editor? Saved files stay on disk.')) return;
    nextRef.current = null;
    stateRef.current = { ...stateRef.current, versions: [], selected: null, text: '', preview: null };
    setVersions([]); setSelected(null); setPreview(null); setText('');
    setStartFromWords(false); setMessage(''); setLastTime('');
  };

  const deleteVersion = () => {
    if (!current || working || listening || hearing) return;
    const removed = new Set([current.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const version of versions) {
        if (removed.has(version.parent) && !removed.has(version.id)) { removed.add(version.id); changed = true; }
      }
    }
    if (!confirm(`Delete this version${removed.size > 1 ? ` and ${removed.size - 1} edits based on it` : ''} from the editor? Saved files stay on disk.`)) return;
    const remaining = versions.filter((version) => !removed.has(version.id));
    const selection = remaining.find((version) => version.id === current.parent)?.id ?? remaining.at(-1)?.id ?? null;
    nextRef.current = null;
    stateRef.current = { ...stateRef.current, versions: remaining, selected: selection, text: '', preview: null };
    setVersions(remaining); setSelected(selection); setPreview(null); setText('');
    setStartFromWords(false); setLastTime(''); setMessage('Version removed from the editor.');
  };

  const makeFinal = () => {
    const redo = current && finalRedo(versions, current.id, speed === 'detail' ? 'detail' : 'final');
    if (redo) run({ ...redo, keep: true });
  };

  const usePicture = async (file, fromShot = false) => {
    if (!file || working || busyRef.current) return;
    if (!fromShot && versions.length > 1 && !confirm('Start again with this picture? Your versions stay in the ComfyUI output folder.')) return;
    const reqSession = sessionRef.current;
    setMessage(''); setWorking({ prompt: '', quality: 'fast', progress: online ? 'Getting the picture ready…' : 'Getting the picture maker ready…' });
    try {
      let picture;
      if (online && !fromShot && desktop.pagePictureImport) { const kept = await desktop.pagePictureImport(file); picture = { file: kept.file, url: kept.url }; } // changed online: ComfyUI is not needed
      else {
        const problem = await ensureComfy(desktop, COMFY_NODE, { onWait: (m) => sessionRef.current === reqSession && setWorking((w) => w && { ...w, progress: m }) });
        if (sessionRef.current !== reqSession) return;
        if (problem) throw new Error(problem);
        picture = await desktop.pictureEditUpload(file, COMFY_URL);
      }
      if (sessionRef.current !== reqSession) return;
      const next = addVersion([], { parent: null, prompt: '', seed: 0, quality: '', picture });
      stateRef.current = { ...stateRef.current, versions: next, selected: next[0].id };
      setVersions(next); setSelected(next[0].id); setPreview(null); setLastTime(''); setStartFromWords(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    } catch (e) { if (sessionRef.current === reqSession) setMessage(clean(e)); } finally { if (sessionRef.current === reqSession) setWorking(null); }
  };
  const choose = async () => { try { const [file] = await desktop.pickFiles('picture'); if (file) usePicture(file.path); } catch (e) { setMessage(clean(e)); } };
  const drop = (e) => { e.preventDefault(); setDragOver(false); const file = e.dataTransfer.files?.[0]; if (file) usePicture(desktop.pathForFile(file)); };
  const startWords = () => { setVersions([]); setSelected(null); setPreview(null); setStartFromWords(true); setTimeout(() => inputRef.current?.focus(), 50); };

  // ---- Microphone: record, then Faster-Whisper on this PC writes the words into the box.
  const startListening = async () => {
    setMessage('');
    try {
      const status = await desktop.listenStatus();
      if (!status.ready) { setMessage(status.problem); inputRef.current?.focus(); return; }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const node = context.createScriptProcessor(4096, 1, 1);
      const chunks = [];
      node.onaudioprocess = (event) => chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
      source.connect(node); node.connect(context.destination);
      mic.current = { stream, context, node, source, chunks };
      setListening(true);
    } catch (e) { setMessage(/Permission|NotAllowed|NotFound/i.test(String(e?.name || e)) ? 'AnythingO Studio could not use the microphone. Check it is plugged in and allowed in Windows Settings > Privacy > Microphone.' : clean(e)); }
  };
  const stopListening = async () => {
    const m = mic.current; mic.current = null; setListening(false);
    if (!m) return;
    m.node.disconnect(); m.source.disconnect(); m.stream.getTracks().forEach((t) => t.stop());
    const rate = m.context.sampleRate; await m.context.close();
    const samples = resample(m.chunks, rate);
    if (samples.length < 16000 * 0.3) { setMessage('That was too short. Press the microphone, talk, then press it again.'); return; }
    setHearing(true);
    try {
      const words = await desktop.listenHear(encodeWav(samples));
      if (!words) setMessage("AnythingO Studio didn't catch any words. Try again a little closer to the microphone.");
      setText((t) => addSpoken(t, words));
      inputRef.current?.focus();
    } catch (e) { setMessage(clean(e)); } finally { setHearing(false); }
  };
  useEffect(() => () => { const m = mic.current; if (m) { m.stream.getTracks().forEach((t) => t.stop()); m.context.close(); } }, []);

  if (!visible) return null;
  const empty = !versions.length && !startFromWords;
  const shown = showing || current;
  const shownUrl = shown?.picture && viewUrl(shown.picture);
  const finishQuality = speed === 'detail' ? 'detail' : 'final';
  const canFinal = current && finalRedo(versions, current.id, finishQuality);
  const picturesBy = !frameRequest && <PageVideoChooser legend="Pictures by" className="page-picture-chooser" rows={pagePictureRows(maker, { falKey })} falKey={falKey} onPick={chooseMaker} onKeys={openKeys} disabled={!!working} />;
  const finalHint = online ? 'Final quality is for pictures made on this computer.' : current?.maker ? 'This picture was made online. Change it again to make a new one.' : working ? 'Wait for the current picture to finish.' : showing ? 'Keep this draft with Change it before making the final version.' : !current?.prompt ? 'Make and select an edited version first.' : !canFinal ? 'This version already has this quality or higher.' : 'Repeat the selected edit from the same source and seed.';
  return <div className={`movie-page picture-editor film-dark pe-section-${section}`} role="dialog" aria-labelledby="pe-title"
    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }} onDrop={drop}>
    <div className="help-header"><div className="page-title"><button className="page-back" onClick={onClose}><LineIcon name="back" /> Back</button><h1 id="pe-title">Image &amp; Video</h1></div>{tabs}</div>
    {desktop && <OnlineJobRecoveryBar desktop={desktop} visible={visible} />}
    {!desktop ? <main className="movie-content"><p className="help-info">Open the AnythingO Studio desktop app to change pictures with ComfyUI.</p></main>
    : empty ? <main className={`pe-start${dragOver ? ' over' : ''}`}>
        <div className="pe-drop"><LineIcon name="palette" size={40} />
          <h2>Drop a picture here</h2>
          <p>Then type or say what should change, and watch it change in a few seconds.</p>
          <div className="movie-actions"><button className="primary" onClick={choose}><LineIcon name="folder" /> Choose a picture</button>
            <button onClick={startWords}>Create a picture from text</button></div>
          {picturesBy}
          {working && <p className="pe-status">{working.progress || 'Working…'}</p>}
          {message && <p className="pe-message" role="status">{message}</p>}
        </div>
        <div className="pe-video-start"><button className="primary" onClick={choose}>Choose a start image for your video</button>
          <VideoMaker desktop={desktop} projectHome={projectHome} projectSession={projectSession} picture={null} locked={false} />
          <VideoChange desktop={desktop} />
        </div></main>
    : <main className="pe-main">
        {frameRequest && <div className="pe-frame-request" role="status"><span>{frameRequest.kind === 'style' ? <>Making the <strong>style picture</strong> for this film from its look. Make several, click the one that shows the look best, then press Use as style. Every picture made for the film is then sent with it.</> : frameRequest.video ? <>Making the video for shot <strong>{frameRequest.number}</strong> · {frameRequest.title} from its {frameRequest.frames.length} frames. Check the prompt below, then generate it.</> : frameRequest.locationKey ? <>Making the reference picture for location <strong>{frameRequest.title}</strong>. {frameRequest.file ? 'Type what should improve. ' : ''}{frameRequest.style && !frameRequest.file && !frameRequest.reference ? 'The film\'s style picture is sent with it. ' : ''}Make as many as you like, click the best one below, then use it.</> : <>Making <strong>{frameRequest.scene ? `picture ${frameRequest.pictureNumber}` : (frameRequest.kind || '').replace(/^frame/, 'frame ')}</strong> for {frameRequest.scene ? 'scene' : 'shot'} <strong>{frameRequest.number}</strong> · {frameRequest.title}. {frameRequest.file ? 'Type what should improve. ' : frameRequest.reference ? (frameRequest.scene ? 'It starts from the picture before it. ' : 'It starts from the frame before it. ') : ''}{frameRequest.style && !frameRequest.file && !frameRequest.reference ? 'The film\'s style picture is sent with it. ' : ''}Make as many as you like, click the best one below, then use it.</>}</span>
          {!frameRequest.video && <div className="movie-actions"><button onClick={onClose}>{frameRequest.locationKey ? 'Back to locations' : `Back to the ${frameRequest.kind === 'style' ? 'look' : frameRequest.scene ? 'scene' : 'shot'}`}</button><button disabled={!!working || !(text.trim() || framePrompt)} onClick={() => run({ parent: versions[0]?.id ?? null, prompt: text.trim() || framePrompt, seed: randomSeed(), quality: speed, keep: true })}>Make another option</button>
            <button className="primary" disabled={!current?.picture || !!working || !!showing} onClick={useForShot}><LineIcon name="check" /> {frameRequest.kind === 'style' ? 'Use as style' : frameRequest.locationKey ? 'Use this for the location' : `Use this for the ${frameRequest.scene ? 'scene' : 'shot'}`}</button></div>}</div>}
        <div className="pe-image-toolbar" aria-label="Picture actions">
          <span className="pe-tools"><button className="pe-change-pic" onClick={choose} disabled={!!working} title="Use a different picture. You can also drop one here.">
            <LineIcon name="folder" /> {current?.picture ? 'Change picture' : 'Use a picture'}</button>
          {shownUrl && <MediaZoom src={shownUrl} label="Your picture" className="pe-open-preview" />}</span>
          {!frameRequest && <span className="pe-tools">{current?.picture && <>
            <button onClick={async () => { try { const f = await desktop.pictureEditSave(viewUrl(current.picture), `${current.prompt || 'picture'}.png`); if (f) setMessage(`Saved to ${f}`); } catch (e) { setMessage(clean(e)); } }}>Save picture</button>
            {projectHome && desktop?.saveMediaToProject && <button onClick={async () => { try { const saved = await desktop.saveMediaToProject(viewUrl(current.picture), 'picture', `${current.prompt || 'picture'}.png`); if (saved?.file) setMessage(`Saved to project: ${saved.name}`); } catch (e) { setMessage(clean(e)); } }}>Save to project</button>}
            {desktop?.showComfyOutput && <button onClick={async () => { const res = await desktop.showComfyOutput(viewUrl(current.picture)); if (res?.error) setMessage(res.error); }}>Show in folder</button>}
          </>}{(versions.length > 0 || startFromWords) && <button onClick={clearEditor} disabled={!!working || listening || hearing}>Clear editor</button>}</span>}
        </div>
        <div className={`pe-stage${dragOver ? ' over' : ''}`}>
          {shownUrl ? <img style={{ objectFit: pictureFit }} src={shownUrl} alt={shown.prompt || 'Your picture'} /> : <p className="pe-hint">Describe the picture you want below.</p>}
          {showing && <span className="pe-badge">Trying: {showing.prompt}. Press Enter to keep it.</span>}
          {working && <span className="pe-working"><i className="pe-spin" />{working.progress || `${QUALITY[working.quality].label}…`}</span>}
        </div>
        <div className="pe-bar">
          <textarea id="pe-instruction-text" ref={inputRef} className="pe-prompt" rows={2} value={text} disabled={hearing}
            placeholder={current?.picture ? 'What should change? e.g. make it night, add rain, give her a red scarf' : 'Describe the picture, e.g. a teapot on a wooden table, soft window light'}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (isSendEnter(e)) { e.preventDefault(); keep(); } }} />
          <button className={`pe-mic${listening ? ' on' : ''}`} onClick={listening ? stopListening : startListening} disabled={hearing}
            title={listening ? 'Stop and write what I said' : 'Talk instead of typing'} aria-label={listening ? 'Stop listening' : 'Talk'}>
            {hearing ? '…' : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>}
          </button>
          <button className="primary pe-go" onClick={keep} disabled={!text.trim() || (online && !!working)}>{current?.picture ? 'Change it' : 'Make it'}</button>
        </div>
        {picturesBy}
        <div className="pe-options">
          <span className="pe-seg" role="group" aria-label="Picture quality">
            {Object.entries(QUALITY).map(([key, q]) => <button type="button" key={key} disabled={!!working || online} aria-pressed={speed === key} className={speed === key ? 'active' : ''} title={`${q.steps || (key === 'fast' ? 2 : 8)} steps`} onClick={() => setSpeed(key)}>{q.label}</button>)}
          </span>
          <label className="plugin-toggle" title={online ? 'Off for online pictures: each one is paid for.' : undefined}><input type="checkbox" checked={live && !online} disabled={online} onChange={(e) => setLive(e.target.checked)} /> Change as I type</label>
          <button onClick={makeFinal} title={finalHint} disabled={!canFinal || !!working || !!showing || online} aria-describedby="pe-final-help">{finishQuality === 'detail' ? 'Render high detail' : 'Final quality'}</button>
          <button onClick={deleteVersion} disabled={!current || !!working || listening || hearing}>Delete version</button>
          {preview && <button disabled={!!working} onClick={() => { nextRef.current = null; setPreview(null); setText(''); }}>Discard draft</button>}
          <button disabled={!text || !!working || listening || hearing} onClick={() => { nextRef.current = null; setText(''); setPreview(null); }}>Clear text</button>
          <span className="pe-time">{listening ? 'Listening… press the microphone again when you finish.' : hearing ? 'Writing what you said…' : lastTime}</span>
        </div>
        <p className="pe-quality-help">{online ? `Online: ${PICTURE_MAKERS[maker].model} makes one picture each time you press ${current?.picture ? 'Change it' : 'Make it'}, and fal charges your key for it. Quality and Change as I type are for pictures made on this computer. ` : speed === 'detail' ? 'High detail: 80 steps without a draft LoRA. Slower than Final; compare results before choosing. ' : speed === 'final' ? 'Final: 50 steps without a draft LoRA. ' : 'Draft modes use fewer steps for faster previews. '}{online ? '' : 'The working resolution remains about 1 megapixel; this does not upscale the picture. Change as I type always uses Fast draft.'}</p>
        <p id="pe-final-help" className="pe-quality-help">{finalHint}</p>
        {message && <p className="pe-message" role="status">{message}</p>}
        <VideoMaker desktop={desktop} projectHome={projectHome} projectSession={projectSession} picture={shown?.picture} locked={!!working || !!showing} shot={frameRequest?.video ? frameRequest : null} onShotDone={onClose} />
        {versions.length > 0 && <div className="pe-versions" aria-label="Earlier pictures">
          {versions.map((v) => <button key={v.id} className={`pe-version${v.id === selected ? ' active' : ''}`} onClick={() => { setSelected(v.id); setPreview(null); }} title={versionLabel(v)}>
            <img src={viewUrl(v.picture)} alt="" /><span>{v.id}. {versionLabel(v)}</span></button>)}
        </div>}
      </main>}
  </div>;
}
