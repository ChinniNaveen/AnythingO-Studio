import { useEffect, useId, useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { buildCameraBrief } from './camera-brief.mjs';
import { checkedText } from './model-profiles.mjs';
import { DEFAULT_ONLINE_RESOLUTION, ONLINE_PRICES_CHECKED, dollars, onlineModel, onlineModelOptions, onlinePrice, onlineSeconds, pickedOnlineModel } from './online-reference-video.mjs';
import { plainError } from './plain-error.mjs';

const short = (file) => String(file || '').split(/[\\/]/).pop();

/**
 * #188: make a 3D Studio shot on a paid model, with the shot's motion preview as the reference video. Two models from day one
 * (Seedance, Kling), picked per shot with a scene default, or "Make both" to compare. The price shows first and nothing is
 * sent without the tick. Models and prices: online-reference-video.mjs. Guide: knowledge base filmmaking/complex-shots-which-route.md.
 */
export default function OnlineReferenceVideo({ desktop, plan, result, stale, shotIndex, prompt, busy, framed = true, onPlanChange, onOpenTake, onTakeCreated }) {
  const id = useId();
  const shot = plan.shots[shotIndex];
  const picked = pickedOnlineModel(plan, shotIndex);
  const model = onlineModel(picked);
  const [resolution, setResolution] = useState(DEFAULT_ONLINE_RESOLUTION);
  const [pictures, setPictures] = useState([]);
  const [agreed, setAgreed] = useState(false);
  const [hasKey, setHasKey] = useState(null);
  const [working, setWorking] = useState('');
  const [status, setStatus] = useState('');
  const [takes, setTakes] = useState([]);
  const [error, setError] = useState('');
  const [includeBrief, setIncludeBrief] = useState(true);
  const cameraBrief = useMemo(() => buildCameraBrief(plan, shotIndex), [plan, shotIndex]);

  useEffect(() => { setAgreed(false); setTakes([]); setError(''); setStatus(''); }, [shot?.id]);
  useEffect(() => { setAgreed(false); }, [picked, resolution, pictures.length]); // a new price needs a new tick
  useEffect(() => {
    let live = true;
    desktop?.pluginStatus?.().then((state) => { if (live) setHasKey(Boolean(state?.providers?.find((p) => p.id === 'fal')?.hasKey)); }).catch(() => live && setHasKey(false));
    return () => { live = false; };
  }, [desktop]);
  useEffect(() => desktop?.onOnlineReferenceEvent?.((update) => setStatus(`${onlineModel(update.model)?.name || 'Online model'}: ${update.words}`)), [desktop]);
  if (!desktop || !model) return null;

  const ready = Boolean(result?.motionFile && result?.directory && !stale);
  const seconds = (m) => onlineSeconds(m, shot?.duration);
  const priceOf = (m) => onlinePrice(m, { seconds: seconds(m), resolution: m.resolutions?.includes(resolution) ? resolution : m.resolutions?.[0], referenceSeconds: Number(shot?.duration) || seconds(m) });
  const all = onlineModelOptions().map((option) => onlineModel(option.id));
  const both = all.reduce((sum, m) => sum + priceOf(m), 0);
  const tooFewPictures = (m) => (m.minPictures || 0) > pictures.length;
  const blocked = busy || Boolean(working) || !ready || !hasKey || !String(prompt || '').trim() || !framed;
  const hasSeparateAudio = Boolean(plan?.music?.path || plan?.music?.file);

  const setShotModel = (value) => onPlanChange?.({ shots: plan.shots.map((s, i) => i === shotIndex ? { ...s, onlineModel: value } : s) });
  const setDefault = () => onPlanChange?.({ onlineModel: picked });
  const pick = async () => { const [file] = await desktop.pickFiles('picture'); if (file) setPictures((current) => [...current.filter((p) => p !== file.path), file.path].slice(0, 9)); };

  const make = async (list, label) => {
    setWorking(label); setError(''); setStatus('Sending…');
    try {
      for (const m of list) {
        const take = await desktop.onlineReferenceVideo({ model: m.id, directory: result.directory, shotIndex, prompt, pictures, seconds: seconds(m),
          referenceSeconds: Number(shot?.duration) || seconds(m), resolution: m.resolutions?.includes(resolution) ? resolution : m.resolutions?.[0] || '',
          cameraBrief: includeBrief ? cameraBrief : null,
          muteBlockoutVideo: includeBrief ? Boolean(cameraBrief?.muteBlockoutVideo) : false,
          hasSeparateAudio });
        if (take) {
          setTakes((current) => [...current, take]);
          onTakeCreated?.(take);
        }
      }
      setStatus('Done. The takes are saved next to the build, in its online folder.');
    } catch (err) { setError(plainError(err)); setStatus(''); }
    finally { setWorking(''); setAgreed(false); }
  };

  return <div className="ss-online-ref" aria-labelledby={`${id}-title`}>
    <div className="ss-card-head"><span className="ss-num"><LineIcon name="globe" size={14} /></span><div><b id={`${id}-title`}>Make with an online model</b>
      <small>Paid. The shot's motion preview goes as the reference video, so the camera move and where everyone stands come from your 3D. Your pictures set who they are.</small></div></div>
    {!ready && <p className="hint">Build the motion preview first: each shot's motion video is the reference.</p>}
    {hasKey === false && <p className="scene-callout">Add your fal key in Plugins (fal) to use online models. Nothing is sent without it.</p>}

    <label htmlFor={`${id}-model`}>Model for shot {shotIndex + 1}</label>
    <select id={`${id}-model`} value={picked} aria-describedby={`${id}-takes`} disabled={Boolean(working)} onChange={(e) => setShotModel(e.target.value)}>
      {onlineModelOptions().map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>
    <small id={`${id}-takes`}>{model.takes} {model.priceText}, checked {checkedText(ONLINE_PRICES_CHECKED)}.</small>
    {plan.onlineModel !== picked && <button type="button" className="link" disabled={Boolean(working)} onClick={setDefault}>Use {model.name} for every shot of this scene</button>}

    {model.resolutions && <><label htmlFor={`${id}-size`}>Size</label>
      <select id={`${id}-size`} value={resolution} disabled={Boolean(working)} onChange={(e) => setResolution(e.target.value)}>
        {model.resolutions.map((size) => <option key={size} value={size}>{size === DEFAULT_ONLINE_RESOLUTION ? `${size} draft (cheapest)` : size}</option>)}
      </select></>}

    <button type="button" className={`ss-pick${pictures.length ? ' done' : ''}`} disabled={Boolean(working)} onClick={pick}>
      <span>{pictures.length ? `Pictures (${pictures.length})` : 'Pictures'}</span><b title={pictures.join('\n')}>{pictures.length ? pictures.map(short).join(', ') : 'Add character sheets and the set plate…'}</b></button>
    {pictures.length > 0 && <button type="button" className="link" disabled={Boolean(working)} onClick={() => setPictures([])}>Clear pictures</button>}
    <small>{model.minPictures ? `${model.name} uses ${model.maxPictures} character picture.` : `Up to ${model.maxPictures} pictures. The prompt above is sent too.`}</small>

    <label className="ss-online-agree">
      <input type="checkbox" checked={includeBrief} disabled={Boolean(working)}
        aria-describedby={cameraBrief?.shotSummary ? `${id}-brief` : undefined}
        onChange={(e) => setIncludeBrief(e.target.checked)} />
      Include timed camera brief
    </label>
    {cameraBrief?.shotSummary && <p className="hint" id={`${id}-brief`}>
      {cameraBrief.shotSummary}{includeBrief && cameraBrief.muteBlockoutVideo ? ' · Muted blockout audio' : ''}
    </p>}

    <p className="ss-online-price" id={`${id}-price`}>{model.name}: {seconds(model)} s, about <b>{dollars(priceOf(model))}</b>
      {all.length > 1 && <> · both models about <b>{dollars(both)}</b></>}. Estimates from the providers' pages; fal bills the real amount.
      {all.length > 1 && ' Make both sends one model after the other, so if your Plugins spending limit runs out, the second one is not sent.'}</p>
    <label className="ss-online-agree"><input type="checkbox" checked={agreed} disabled={Boolean(working)} aria-describedby={`${id}-price`} onChange={(e) => setAgreed(e.target.checked)} />
      I agree to pay this from my fal account</label>
    <div className="ss-row">
      <button className="primary" disabled={blocked || !agreed || tooFewPictures(model)} onClick={() => make([model], 'one')}>
        <LineIcon name="play" size={15} />{working === 'one' ? 'Making…' : `Make with ${model.name}`}</button>
      {all.length > 1 && <button disabled={blocked || !agreed || all.some(tooFewPictures)} onClick={() => make(all, 'both')}>
        {working === 'both' ? 'Making both…' : 'Make both'}</button>}
    </div>
    {tooFewPictures(model) && <small>Choose a character picture first.</small>}
    {ready && !framed && <small>Check the framing at the top of Render first, so you don't pay for a wrong camera.</small>}
    <p className="hint" role="status">{status}</p>
    {working && <button onClick={() => desktop.onlineReferenceStop()}><LineIcon name="stop" size={14} />Stop waiting (fal may still finish and charge)</button>}
    {takes.length > 0 && <ul className="ss-online-takes">{takes.map((take) => <li key={take.video}>
      <span>{take.name} · about {dollars(take.usd)}</span>
      <button type="button" onClick={() => (onOpenTake ? onOpenTake(take.video) : desktop.openFile?.(take.video))}>Play</button>
      <button type="button" className="ss-icon" aria-label="Open externally" title="Open externally" onClick={() => desktop.openFile?.(take.video)}><LineIcon name="external" size={13} /></button>
      <button type="button" onClick={() => desktop.showFolder?.(take.video.replace(/[\\/][^\\/]*$/, ''))}>Show</button></li>)}</ul>}
    {error && <p className="scene-callout" role="alert">{error}</p>}
  </div>;
}
