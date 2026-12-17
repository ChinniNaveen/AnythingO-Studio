import { useEffect, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import MediaZoom from './MediaZoom.jsx';
import { DEFAULT_DEPTH, DEFAULT_SEED, PIECE_FRAMES, planPieces, referenceSetup } from '../electron/photoreal.mjs';
import OnlineReferenceVideo from './OnlineReferenceVideo.jsx';
import LocalReferenceVideo from './LocalReferenceVideo.jsx';
import FramingStrip from './FramingStrip.jsx';
import { framingFrames } from './framing-check.mjs';
import { plainError } from './plain-error.mjs';
import BrainCueBar, { useBrainToggle } from './BrainCueBar.jsx';
import { brainItemsFor } from './brain-recall.mjs';
import { brainPromptLine } from './project-brain.mjs';

const short = (file) => String(file || '').split(/[\\/]/).pop();
const minutes = (seconds) => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

/**
 * The steps that turn a Studio shot into live-action-looking video, and match the set to a reference picture.
 * Recipe and numbers: knowledge base 3d-sets/3d-to-photoreal-video.md and docs/guides/3d-studio-production.md.
 */
export default function PhotorealPanel({ desktop, plan, result, stale, shotIndex, busy, onAddReference, onPlanChange, onFixCamera, onOpenTake, onTakeCreated }) {
  const shot = plan.shots[shotIndex];
  const hasBuild = Boolean(desktop && result?.directory && !stale);
  const built = Boolean(desktop && result?.blendFile && !stale);
  const [range, setRange] = useState(DEFAULT_DEPTH);
  const [depth, setDepth] = useState(null);
  const [look, setLook] = useState('');
  const [prompt, setPrompt] = useState('');
  const [useBrain, setUseBrain] = useBrainToggle('3d');
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [progress, setProgress] = useState(null);
  const [video, setVideo] = useState(null);
  const [reference, setReference] = useState('');
  const [measure, setMeasure] = useState(null);
  const [height, setHeight] = useState(1.6);
  const [scale, setScale] = useState(1);
  const [match, setMatch] = useState(null);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const job = useRef(null);
  // Framing check (#192): the build's own start, middle and end frames, confirmed once per build and shot
  // before any video is made from it.
  const [framedKeys, setFramedKeys] = useState([]);
  const framedKey = `${result?.directory || ''}|${shot?.id || ''}`;
  const buildFrames = result?.shots?.[shotIndex]?.frames || [];
  // An older build without its three stills can't be checked here, so it doesn't block (check in Camera instead).
  const framed = framedKeys.includes(framedKey) || buildFrames.length < 3;

  useEffect(() => { setPrompt(shot?.prompt || shot?.action || ''); setDepth(null); setVideo(null); setMatch(null); }, [shot?.id]);
  useEffect(() => desktop?.onPhotorealEvent?.((update) => setProgress(update)), [desktop]);
  if (!desktop) return null;

  const run = async (label, action) => {
    setWorking(label); setError('');
    try { await action(); } catch (err) { setError(plainError(err)); }
    finally { setWorking(''); job.current = null; }
  };
  const pick = async (set) => { const [file] = await desktop.pickFiles('picture'); if (file) set(file.path); };
  const blocked = busy || Boolean(working);
  const pieces = depth ? (() => { try { return planPieces(depth.frames).pieces.length; } catch { return 0; } })() : 0;

  return <section className="ss-card ss-photoreal" aria-label="Photoreal video">
    <div className="ss-card-head"><span className="ss-num"><LineIcon name="play" size={14} /></span><div><b>Photoreal video</b>
      <small>Exports a depth video from the shot camera, then paints it locally from your look picture. The 3D decides the layout: anything missing from the depth disappears.</small></div></div>
    {!hasBuild ? <p className="hint">Render with Three.js or build in Blender first. The video models follow that build, so render again after changes.</p>
      : !built && <p className="hint">Rendered with Three.js: Local H3 (Edges) and Online models below are ready. Z-depth and reference projection need a Blender build.</p>}
    <p className="hint">Shot {shotIndex + 1}: {shot?.title || 'Untitled shot'}</p>
    {hasBuild && buildFrames.length >= 3 && (framed
      ? <p className="hint ss-framed">Framing checked for this build. <button type="button" className="link" onClick={() => setFramedKeys((keys) => keys.filter((key) => key !== framedKey))}>Check again</button></p>
      : <FramingStrip title="Check the framing before making video"
        frames={framingFrames(shot?.duration, plan.fps).map((frame, i) => ({ ...frame, src: buildFrames[i] }))}
        note="These are the frames from this build, the same camera the video model gets."
        onOk={() => setFramedKeys((keys) => [...keys, framedKey])} onFix={onFixCamera} />)}
    <div className="ss-row">
      <label>Near (m)<input type="number" min="0.1" step="0.5" value={range.near} onChange={(e) => setRange({ ...range, near: Number(e.target.value) })} /></label>
      <label>Far (m)<input type="number" min="1" step="10" value={range.far} onChange={(e) => setRange({ ...range, far: Number(e.target.value) })} /></label>
    </div>
    <small>Near and nearer is white, far and beyond black. Keep one range for every shot of a scene (a drone shot over a town might use 20 to 700 m).</small>
    <button disabled={!built || blocked} onClick={() => run('depth', async () => {
      job.current = crypto.randomUUID();
      setDepth(await desktop.photorealDepth(job.current, result.blendFile, shotIndex, range)); setVideo(null);
    })}><LineIcon name="cube" size={15} />{working === 'depth' ? 'Rendering depth…' : 'Export depth video'}</button>
    {working === 'depth' && <button onClick={() => desktop.cancelScene(job.current)}><LineIcon name="stop" size={14} />Stop Blender</button>}
    {depth && <div className="animatic">
      {depth.first && <MediaZoom src={depth.first} label="First depth frame" className="media-zoom-thumb"><img src={depth.first} alt="First depth frame" /></MediaZoom>}
      <span>{depth.frames} frames at 16 fps ({depth.seconds.toFixed(2)} s) · {pieces} piece{pieces === 1 ? '' : 's'} of up to {PIECE_FRAMES} frames</span>
      <div className="ss-row"><button onClick={() => desktop.openFile(depth.video)}>Play depth</button><button onClick={() => desktop.showFolder(depth.folder)}>Open folder</button></div>
    </div>}

    <button className={`ss-pick${look ? ' done' : ''}`} disabled={blocked} onClick={() => pick(setLook)}><span>Look picture</span><b title={look}>{short(look) || 'Choose the photoreal first frame…'}</b></button>
    <small>One photoreal still of the shot's first frame, drawn from the first depth frame. Its model sets the licence of the video.</small>
    <label>Prompt<textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></label>
    <BrainCueBar desktop={desktop} area="3d" about={prompt} enabled={useBrain} onToggle={setUseBrain} />
    <details className="ss-advanced-inline">
      <summary>Advanced · Variation number (seed)</summary>
      <label>Variation number (seed)<input type="number" value={seed} onChange={(e) => setSeed(Number.parseInt(e.target.value, 10) || 0)} /></label>
    </details>
    {hasBuild && !framed && <small>Check the framing above first.</small>}
    <button className="primary" disabled={!depth || !look || !prompt.trim() || blocked || !framed} onClick={() => run('video', async () => {
      setProgress(null);
      let finalPrompt = prompt;
      if (useBrain) {
        const remembered = await brainItemsFor(desktop, '3d', prompt);
        const line = brainPromptLine(remembered);
        if (line) finalPrompt = `${prompt.trim()} ${line}`.trim();
      }
      setVideo(await desktop.photorealVideo({ folder: depth.folder, look, prompt: finalPrompt, seed }));
    })}><LineIcon name="play" size={15} />{working === 'video' ? 'Making video…' : 'Make photoreal video'}</button>
    {depth && pieces > 0 && !video && <small>Roughly {pieces * 20} min on a mid-range graphics card (varies by GPU). Other local render jobs wait.</small>}
    {working === 'video' && <><p className="hint" role="status">{progress?.piece ? `Piece ${progress.piece} of ${progress.of} · ${minutes(progress.seconds || 0)}` : 'Waiting for ComfyUI…'}</p>
      <button onClick={() => desktop.photorealStop()}><LineIcon name="stop" size={14} />Stop</button></>}
    {video && <div className="ss-row"><button onClick={() => desktop.openFile(video.video)}>Play photoreal video</button><button onClick={() => desktop.showFolder(video.folder)}>Open folder</button>
      {video.droppedFrames > 0 && <small>{video.droppedFrames} trailing depth frame(s) were too few for a piece and were left out.</small>}</div>}

    <hr />
    <LocalReferenceVideo desktop={desktop} plan={plan} result={result} stale={stale} shotIndex={shotIndex} prompt={prompt} onPromptChange={setPrompt} busy={busy} framed={framed} onOpenTake={onOpenTake} onTakeCreated={onTakeCreated} />

    <hr />
    <OnlineReferenceVideo desktop={desktop} plan={plan} result={result} stale={stale} shotIndex={shotIndex} prompt={prompt} busy={busy} framed={framed} onPlanChange={onPlanChange} onOpenTake={onOpenTake} onTakeCreated={onTakeCreated} />

    <hr />
    <div className="ss-card-head"><span className="ss-num"><LineIcon name="layout" size={14} /></span><div><b>Match a reference picture</b>
      <small>MoGe-2 measures the picture (lens and 3D shape). Add it as a camera and set, then check the build against the picture.</small></div></div>
    <button className={`ss-pick${reference ? ' done' : ''}`} disabled={blocked} onClick={() => pick((file) => { setReference(file); setMeasure(null); setMatch(null); })}><span>Reference</span><b title={reference}>{short(reference) || 'Choose a picture…'}</b></button>
    <button disabled={!reference || blocked} onClick={() => run('measure', async () => setMeasure(await desktop.photorealMeasure(reference)))}>
      {working === 'measure' ? 'Measuring…' : 'Measure with MoGe-2'}</button>
    {measure && <>
      <small>Lens {measure.fovYDegrees.toFixed(1)}° vertical. MoGe's size is approximate: set the scale from a known length (3.2 m floors), and the camera height.</small>
      <div className="ss-row">
        <label>Camera height (m)<input type="number" step="0.1" value={height} onChange={(e) => setHeight(Number(e.target.value))} /></label>
        <label>Scale<input type="number" min="0.01" max="20" step="0.01" value={scale} onChange={(e) => setScale(Number(e.target.value))} /></label>
      </div>
      <button disabled={blocked} onClick={() => run('add', async () => {
        const setup = referenceSetup({ fovYDegrees: measure.fovYDegrees, glbFile: measure.glb, height, scale });
        onAddReference(setup);
      })}>Add reference camera and set to shot {shotIndex + 1}</button>
    </>}
    <button disabled={!built || !reference || blocked} onClick={() => run('match', async () => {
      job.current = crypto.randomUUID();
      setMatch(await desktop.photorealMatch(job.current, result.blendFile, shotIndex, reference));
    })}>{working === 'match' ? 'Checking…' : 'Check match against the picture'}</button>
    {match && <div className="animatic">
      {match.compare && <MediaZoom src={match.compare} label="Reference, clay 3D, 50% overlay and projection" className="media-zoom-thumb"><img src={match.compare} alt="Reference, clay 3D, 50% overlay and projection" /></MediaZoom>}
      <span>Reference · clay 3D only · 50% overlay · projected. Judge the shape on the clay and overlay panels: a projection always matches from its own camera.</span>
      <div className="ss-row"><button onClick={() => desktop.showFolder(match.folder)}>Open folder</button><button onClick={() => desktop.openSceneBlend(match.projectedBlend).catch((err) => setError(plainError(err)))}>Open projected .blend</button></div>
    </div>}
    {error && <p className="scene-callout" role="alert">{error}</p>}
  </section>;
}
