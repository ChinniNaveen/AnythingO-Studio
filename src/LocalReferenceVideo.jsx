import { useEffect, useId, useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { buildCameraBrief } from './camera-brief.mjs';
import { plainError } from './plain-error.mjs';
import { DEFAULT_LOCAL_COMFY, LOCAL_CONTROL_MODES, LOCAL_REFERENCE_FPS, LOCAL_REFERENCE_LICENCE, LOCAL_REFERENCE_SEED, LOCAL_SIZES,
  LOCAL_STRENGTH_RANGE, MAX_LOCAL_PICTURES, localComfyAddress, localFrames, pictureRoleHint, promptSections } from './local-reference-video.mjs';

const short = (file) => String(file || '').split(/[\\/]/).pop();
const ADDRESS_KEY = 'flows.localReference.comfy';
const minutes = (seconds) => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
const remembered = () => { try { return localStorage.getItem(ADDRESS_KEY) || DEFAULT_LOCAL_COMFY; } catch { return DEFAULT_LOCAL_COMFY; } };
const EARLY_STOP_PRESETS = Object.freeze({
  canny: Object.freeze({ strength: 0.78, endPercent: 0.65 }),
  depth: Object.freeze({ strength: 0.78, endPercent: 0.62 }),
});

/**
 * Make a 3D Studio shot look real on this PC, free: the shot's motion preview steers MiniMax H3 (camera, blocking, timing)
 * and the pictures set who is in it and the place. Graph and numbers: local-reference-video.mjs. The paid version of the same
 * idea is OnlineReferenceVideo (Seedance / Kling). prompt and onPromptChange are the Photoreal card's shared prompt.
 */
export default function LocalReferenceVideo({ desktop, plan, result, stale, shotIndex, prompt, onPromptChange, busy, framed = true, onOpenTake, onTakeCreated }) {
  const id = useId();
  const shot = plan.shots[shotIndex];
  const [pictures, setPictures] = useState([]); // [{ file, role }]
  const [size, setSize] = useState('wide');
  const [seed, setSeed] = useState(LOCAL_REFERENCE_SEED);
  const [comfy, setComfy] = useState(remembered);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState(null);
  const [takes, setTakes] = useState([]);
  const [error, setError] = useState('');
  const [includeBrief, setIncludeBrief] = useState(true);
  const [controlMode, setControlMode] = useState('canny');
  const [strength, setStrength] = useState(LOCAL_STRENGTH_RANGE.default);
  const [endPercent, setEndPercent] = useState(1.0);
  const cameraBrief = useMemo(() => buildCameraBrief(plan, shotIndex), [plan, shotIndex]);
  const depthFile = result?.shots?.[shotIndex]?.depthFile || result?.depthFile || '';
  const hasThreeDepth = Boolean(depthFile);
  const hasBlend = Boolean(result?.blendFile);
  const hasDepth = hasThreeDepth || hasBlend;
  const activeControlMode = controlMode === 'depth' && hasDepth ? 'depth' : 'canny';

  useEffect(() => { setTakes([]); setError(''); }, [shot?.id]);
  useEffect(() => { if (!hasDepth && controlMode === 'depth') setControlMode('canny'); }, [hasDepth, controlMode]);
  useEffect(() => desktop?.onLocalReferenceEvent?.((update) => setProgress(update)), [desktop]);
  if (!desktop?.localReferenceVideo) return null;

  const ready = Boolean(result?.motionFile && result?.directory && !stale);
  let frames = 0;
  try { frames = localFrames(shot?.duration, LOCAL_SIZES[size].maxFrames); } catch { frames = 0; }
  let address = '';
  try { address = localComfyAddress(comfy); } catch { address = ''; }
  const longer = frames && Number(shot?.duration) * LOCAL_REFERENCE_FPS > frames + 1;
  const blocked = busy || working || !ready || !frames || !address || !String(prompt || '').trim() || !framed;
  const hasSeparateAudio = Boolean(plan?.music?.path || plan?.music?.file);
  const earlyPreset = EARLY_STOP_PRESETS[activeControlMode] || EARLY_STOP_PRESETS.canny;
  const earlyStopActive = Math.abs(strength - earlyPreset.strength) < 0.015 && Math.abs(endPercent - earlyPreset.endPercent) < 0.015;

  const add = async () => {
    const [file] = await desktop.pickFiles('picture');
    if (!file) return;
    setPictures((current) => [...current.filter((p) => p.file !== file.path), { file: file.path, role: '' }].slice(0, MAX_LOCAL_PICTURES));
  };
  const setRole = (index, role) => setPictures((current) => current.map((p, i) => i === index ? { ...p, role } : p));
  const remove = (index) => setPictures((current) => current.filter((_p, i) => i !== index));
  const keepAddress = (value) => { setComfy(value); try { localStorage.setItem(ADDRESS_KEY, value); } catch { /* not kept, still used */ } };
  const fillSections = () => onPromptChange?.([String(prompt || '').trim(), promptSections({ action: shot?.action, camera: shot?.camera,
    movement: shot?.movement, seconds: frames / LOCAL_REFERENCE_FPS, cameraBrief: includeBrief ? cameraBrief : null,
    hasSeparateAudio })].filter(Boolean).join('\n'));

  const make = async () => {
    setWorking(true); setError(''); setProgress(null);
    try {
      const take = await desktop.localReferenceVideo({ directory: result.directory, shotIndex, seconds: Number(shot?.duration), prompt, size, seed,
        comfy: address, pictures: pictures.map((p) => p.file), roles: pictures.map((p) => p.role),
        controlMode: activeControlMode, strength, endPercent, blendFile: result?.blendFile || '', depthFile,
        cameraBrief: includeBrief ? cameraBrief : null,
        muteBlockoutVideo: includeBrief ? Boolean(cameraBrief?.muteBlockoutVideo) : false,
        hasSeparateAudio });
      if (take) {
        setTakes((current) => [...current, take]);
        onTakeCreated?.(take);
      }
    } catch (err) { setError(plainError(err)); }
    finally { setWorking(false); }
  };

  return <div className="ss-local-ref" aria-labelledby={`${id}-title`}>
    <div className="ss-card-head"><span className="ss-num"><LineIcon name="play" size={14} /></span><div><b id={`${id}-title`}>Make real on this PC (free)</b>
      <small>MiniMax H3 follows the shot's motion preview (camera, where everyone stands, timing) and paints it from your pictures. Roughly 5 minutes for 4.5 s on a mid-range graphics card (varies by GPU), with sound.</small></div></div>
    {!ready && <p className="hint">Build the motion preview first: each shot's motion video steers the take.</p>}

    <button type="button" className={`ss-pick${pictures.length ? ' done' : ''}`} disabled={working || pictures.length >= MAX_LOCAL_PICTURES} onClick={add}>
      <span>{pictures.length ? `Pictures (${pictures.length})` : 'Pictures'}</span><b>{pictures.length ? 'Add another picture…' : 'Add the character sheet, then the place still…'}</b></button>
    {pictures.map((picture, i) => <div className="ss-local-picture" key={picture.file}>
      <label htmlFor={`${id}-role-${i}`}>Picture {i + 1}: <span title={picture.file}>{short(picture.file)}</span></label>
      <div className="ss-row">
        <input id={`${id}-role-${i}`} type="text" value={picture.role} placeholder={pictureRoleHint(i)} disabled={working}
          aria-describedby={`${id}-roles`} onChange={(e) => setRole(i, e.target.value)} />
        <button type="button" disabled={working} onClick={() => remove(i)} aria-label={`Remove picture ${i + 1}`}><LineIcon name="trash" size={13} /></button>
      </div>
    </div>)}
    <small id={`${id}-roles`}>Say who or what each picture is, for example "Maya: young woman, shoulder-length dark hair, denim jacket". Write &lt;Picture 1&gt; in the prompt to point at it. Up to {MAX_LOCAL_PICTURES}.</small>

    <label className="ss-online-agree">
      <input type="checkbox" checked={includeBrief} disabled={working}
        aria-describedby={cameraBrief?.shotSummary ? `${id}-brief` : undefined}
        onChange={(e) => setIncludeBrief(e.target.checked)} />
      Include timed camera brief
    </label>
    {cameraBrief?.shotSummary && <p className="hint" id={`${id}-brief`}>
      {cameraBrief.shotSummary}{includeBrief && cameraBrief.muteBlockoutVideo ? ' · Muted blockout audio' : ''}
    </p>}

    <button type="button" className="link" disabled={working} onClick={fillSections}>Add the prompt sections that work (summary, subject, timeline, camera, style, sound)</button>

    <div className="ss-row">
      <label htmlFor={`${id}-size`}>Size</label>
      <select id={`${id}-size`} value={size} disabled={working} onChange={(e) => setSize(e.target.value)}>
        {Object.entries(LOCAL_SIZES).map(([key, option]) => <option key={key} value={key}>{option.label}</option>)}
      </select>
      <label htmlFor={`${id}-seed`}>Seed</label>
      <input id={`${id}-seed`} type="number" value={seed} disabled={working} onChange={(e) => setSeed(Number.parseInt(e.target.value, 10) || 0)} />
    </div>

    <label htmlFor={`${id}-control-mode`}>Control guide</label>
    <select id={`${id}-control-mode`} value={activeControlMode} disabled={working} aria-describedby={`${id}-control-help`}
      onChange={(e) => setControlMode(e.target.value === 'depth' && hasDepth ? 'depth' : 'canny')}>
      {Object.entries(LOCAL_CONTROL_MODES).map(([key, option]) => (
        <option key={key} value={key} disabled={key === 'depth' && !hasDepth}>{option.label}</option>
      ))}
    </select>
    <p className="hint" id={`${id}-control-help`}>
      {!hasDepth
        ? 'Edges (Canny) follows the motion preview. Render a Metric Z-Depth pass in Three.js or Build the scene in Blender first to use Depth (Blender 3D).'
        : activeControlMode === 'depth'
          ? (hasThreeDepth
              ? 'Uses Three.js Metric 1/z Depth straight from the scene (skips Canny edge extraction).'
              : 'Uses Blender Z-Depth 24 fps video straight from the scene (skips Canny edge extraction).')
          : 'Extracts Canny edges from the motion preview.'}
    </p>

    <div className="ss-row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
      <label htmlFor={`${id}-strength`}>Control strength</label>
      <output htmlFor={`${id}-strength`} style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>{strength.toFixed(2)}</output>
    </div>
    <input id={`${id}-strength`} type="range" min={LOCAL_STRENGTH_RANGE.min} max={LOCAL_STRENGTH_RANGE.max} step={LOCAL_STRENGTH_RANGE.step}
      value={strength} disabled={working} style={{ padding: 0, border: 0, background: 'transparent', accentColor: 'var(--ss-gold)' }}
      onChange={(e) => setStrength(Number(e.target.value))} />

    <div className="ss-row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
      <label htmlFor={`${id}-control-end`}>Early-Stop Control End</label>
      <span className="ss-range-val" style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>{Math.round(endPercent * 100)}%</span>
    </div>
    <input id={`${id}-control-end`} type="range" min="0.2" max="1.0" step="0.01"
      value={endPercent} disabled={working} style={{ padding: 0, border: 0, background: 'transparent', accentColor: 'var(--ss-gold)' }}
      onChange={(e) => setEndPercent(Number(e.target.value))} />
    <div className="ss-row" style={{ alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
      <button
        type="button"
        className="ss-early-stop-btn"
        disabled={working}
        aria-pressed={earlyStopActive}
        title={earlyStopActive ? 'Reset to 1.00 / 100%' : `Apply Early-Stop H3 (${activeControlMode === 'depth' ? 'Depth 0.78 / 62%' : 'Canny 0.78 / 65%'})`}
        onClick={() => {
          if (earlyStopActive) {
            setStrength(LOCAL_STRENGTH_RANGE.default);
            setEndPercent(1.0);
          } else {
            setStrength(earlyPreset.strength);
            setEndPercent(earlyPreset.endPercent);
          }
        }}
      >
        Early-Stop H3
      </button>
      <small className="hint" style={{ margin: 0 }}>
        {earlyStopActive
          ? `${earlyPreset.strength.toFixed(2)} / ${Math.round(earlyPreset.endPercent * 100)}% (click for 1.00 / 100%)`
          : `${activeControlMode === 'depth' ? 'Depth 0.78 / 62%' : 'Canny 0.78 / 65%'} · full 1.00 / 100%`}
      </small>
    </div>

    <label htmlFor={`${id}-comfy`}>ComfyUI with H3</label>
    <input id={`${id}-comfy`} type="text" inputMode="url" autoCorrect="off" autoCapitalize="none" spellCheck="false" value={comfy} disabled={working}
      aria-invalid={address ? undefined : 'true'} aria-describedby={`${id}-comfy-help`} onChange={(e) => keepAddress(e.target.value)} />
    <small id={`${id}-comfy-help`}>{address ? 'The ComfyUI on this PC that has the H3 models (it may run on :8189).' : 'Use the ComfyUI on this PC, like http://127.0.0.1:8188.'}</small>

    <p className="hint" id={`${id}-length`}>{frames ? `${frames} frames at ${LOCAL_REFERENCE_FPS} fps (${(frames / LOCAL_REFERENCE_FPS).toFixed(2)} s).` : 'This shot is too short for H3 (at least 1 s).'}
      {longer && ' The shot is longer: this makes its first part. Split long shots into shots of up to 4.5 s.'}</p>
    <button type="button" className="primary" disabled={blocked} aria-describedby={`${id}-length`} onClick={make}>
      <LineIcon name="play" size={15} />{working ? 'Making…' : 'Make real on this PC'}</button>
    {ready && !framed && <small>Check the framing at the top of Render first.</small>}
    {working && <><p className="hint" role="status">{progress?.stage === 'making' ? `Making · ${minutes(progress.seconds || 0)} (the first minute or two is H3 reading the pictures)` : activeControlMode === 'depth' ? 'Rendering 3D depth control video…' : 'Preparing the control video…'}</p>
      <button type="button" onClick={() => desktop.photorealStop()}><LineIcon name="stop" size={14} />Stop</button></>}
    {takes.length > 0 && <ul className="ss-online-takes ss-local-takes">{takes.map((take) => <li key={take.video}>
      <span>{short(take.folder)} · {take.seconds} s</span>
      <button type="button" onClick={() => (onOpenTake ? onOpenTake(take.video) : desktop.openFile?.(take.video))}>Play</button>
      <button type="button" className="ss-icon" aria-label="Open externally" title="Open externally" onClick={() => desktop.openFile?.(take.video)}><LineIcon name="external" size={13} /></button>
      <button type="button" onClick={() => desktop.showFolder?.(take.folder)}>Show</button></li>)}</ul>}
    <small>Needs the H3 Ref2VA base on a fast internal drive, the Pika lite Ref2VA LoRA and the Fun ControlNet-Union 2.0 patch in ComfyUI's layout. Studio names anything missing before it starts. {LOCAL_REFERENCE_LICENCE}</small>
    {error && <p className="scene-callout" role="alert">{error}</p>}
  </div>;
}
