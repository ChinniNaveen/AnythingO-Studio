// #278 (release gate): one chooser per shot, in plain goals. The film's choice first, then every way to make the video,
// each with the model in small words, the price and the time. One that can't be used yet stays in the list, greyed, with
// the reason and the one fix. The rows come from chooserRows in src/shot-model.mjs, so the screen, the agents and the run agree.
import { useEffect, useId, useRef, useState } from 'react';
import { H3_LICENCE_POINTS, H3_MODES, H3_MODE_IDS, chooserRows, cleanH3Mode, isExactH3Mode } from './shot-model.mjs';
import './shot-chooser.css';

/** The MiniMax H3 licence, read before H3 is switched on for a film. Nothing is switched on until "I agree". */
export function H3LicenceAsk({ onAgree, onCancel }) {
  const id = useId();
  return <div className="h3-licence" role="group" aria-labelledby={`${id}-t`}>
    <strong id={`${id}-t`}>Before you switch on MiniMax H3</strong>
    <p className="hint">MiniMax H3 is a free video model that runs on this PC. Its makers allow it only on these terms:</p>
    <ul>{H3_LICENCE_POINTS.map((line) => <li key={line}>{line}</li>)}</ul>
    <p className="hint">If it is not on this PC yet, download it from AI models and keys. Studio shows its size first.</p>
    <div className="movie-actions"><button type="button" onClick={onCancel}>Not now</button><button type="button" className="primary" onClick={onAgree}>I agree, switch it on</button></div>
  </div>;
}

/**
 * Naveen, 18 Nov: "we need to give same details once selected or in a pick list value". One format for a maker, used by
 * every row of the list and by the chosen line: goal, model, price, time, then any reason or note.
 */
export function MakerFacts({ r, id }) {
  return <span className="maker-facts"><b id={id}>{r.goal}</b>{r.suggested && <em className="model-pick-suggested">Suggested for this shot</em>}<small>{r.model}</small><span id={`${id}-d`} hidden>{[r.model, r.id && r.cost, r.time, r.reason, r.ready && r.note].filter(Boolean).join('. ')}</span>
    {r.id && <span className="shot-chooser-tags"><em className={r.cost === 'Free' ? 'ok' : 'paid'}>{r.cost}</em>{r.time && <em>{r.time}</em>}</span>}
    {r.reason && <small className="shot-chooser-why">{r.reason}</small>}
    {r.note && r.ready && <small className="shot-chooser-why">{r.note}</small>}
  </span>;
}

/** The rows of a chooser: the goal, the model in small words, price and time, and a greyed row's reason with its one fix. */
export function ChooserRows({ rows, name, falKey, onPick, onKeys, onLicence, disabled = false, onChosen }) {
  return <>
    {rows.map((r) => <label key={r.id || 'film'} className={`shot-chooser-row${r.ready ? '' : ' off'}`}>
      {/* The goal names the choice; the model, price, time and any reason are read after it. */}
      <input type="radio" name={name} value={r.id} checked={r.on} disabled={disabled || !r.ready} onChange={() => onPick(r.id)} onClick={(e) => { if (e.detail > 0) onChosen?.(); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(r.id); onChosen?.(); } }} aria-labelledby={`${name}-${r.id || 'film'}`} aria-describedby={`${name}-${r.id || 'film'}-d`} />
      <MakerFacts r={r} id={`${name}-${r.id || 'film'}`} />
      {r.fix === 'h3' && <button type="button" className="link" onClick={(e) => { e.preventDefault(); onLicence(); }}>Read the licence</button>}
      {r.fix === 'h3-on' && <button type="button" className="link" onClick={(e) => { e.preventDefault(); onLicence(); }}>Switch MiniMax H3 on</button>}
      {r.fix === 'online' && <button type="button" className="link" onClick={(e) => { e.preventDefault(); if (falKey) onPick('fal-wan3'); else onKeys(); }}>{falKey ? 'Make it online' : 'Add a fal key'}</button>}
      {r.fix === 'fal' && <button type="button" className="link" onClick={(e) => { e.preventDefault(); onKeys(); }}>Add a fal key</button>}
    </label>)}
  </>;
}

/**
 * Naveen, 18 Nov: "models selection will fill the screen if there are 10 models or apis". So every chooser is one line: the
 * choice, its model, price and time, and Change. Change opens the list: the film's choice first, then On this computer and
 * Online, a search box once there are more than 6, and greyed makers with their reason and one fix. Picking closes it.
 */
export function ModelPicker({ rows, name, falKey, onPick, onKeys, onLicence, disabled = false, suggested = '' }) {
  const panel = useId();
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const changeRef = useRef(null);
  const now = rows.find((r) => r.on) || rows[0];
  const listRef = useRef(null);
  const close = () => { setOpen(false); setFind(''); changeRef.current?.focus(); };
  // Arrow keys move through the list and save as they go, like any radio list; a click, Enter or Space picks and closes.
  useEffect(() => { if (open) (listRef.current?.querySelector('input[type="radio"]:checked') || listRef.current?.querySelector('input'))?.focus(); }, [open]);
  const shown = rows.filter((r) => !find.trim() || `${r.goal} ${r.model} ${r.cost}`.toLowerCase().includes(find.trim().toLowerCase()));
  const groups = [['', shown.filter((r) => !r.id)], ['On this computer', shown.filter((r) => r.id && !r.online)], ['Online, you pay', shown.filter((r) => r.id && r.online)]].filter(([, list]) => list.length);
  const waiting = rows.filter((r) => r.id && !r.ready).length;
  return <div className="model-picker" onKeyDown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); close(); } }}>
    <div className="model-pick-now">
      <MakerFacts r={now} id={`${panel}-now`} />
      <button type="button" ref={changeRef} className="model-pick-change" aria-expanded={open} aria-controls={panel} disabled={disabled} onClick={() => (open ? close() : setOpen(true))}>{open ? 'Close' : 'Change'}</button>
    </div>
    {!open && waiting > 0 && <small className="model-pick-more">{rows.filter((r) => r.id).length} ways to make it, {waiting} need{waiting === 1 ? 's' : ''} a step first. Change shows them.</small>}
    {open && <div id={panel} ref={listRef} className="model-pick-list">
      {rows.length > 6 && <input type="search" className="model-pick-find" placeholder="Find a model" aria-label="Find a model" value={find} onChange={(e) => setFind(e.target.value)} />}
      {groups.map(([title, list]) => <div key={title || 'film'} className="model-pick-group" role="group" aria-label={title || undefined}>
        {title && <h4>{title} <span>{list.length}</span></h4>}
        <ChooserRows rows={list.map((r) => (r.id && r.id === suggested ? { ...r, suggested: true } : r))} name={name} falKey={falKey} onPick={onPick} onChosen={close} onKeys={onKeys} onLicence={onLicence} disabled={disabled} />
      </div>)}
      {!shown.length && <p className="hint">No model matches "{find}".</p>}
    </div>}
  </div>;
}

/** #281: the chooser on Image & Video, where there is no film: the saved pick, or the one that can run. Also "Pictures by" (part 2). */
export function PageVideoChooser({ rows, falKey, onPick, onKeys, onH3On, disabled, legend = 'How should this video be made?', className = 'page-video-chooser' }) {
  const name = useId();
  const [asking, setAsking] = useState(false);
  return <fieldset className={`shot-chooser shot-model ${className}`}>
    <legend>{legend}</legend>
    <ModelPicker rows={rows} name={name} falKey={falKey} onPick={onPick} onKeys={onKeys} onLicence={() => setAsking(true)} disabled={disabled} />
    {asking && <H3LicenceAsk onCancel={() => setAsking(false)} onAgree={() => { setAsking(false); onH3On?.(); }} />}
  </fieldset>;
}

export default function ShotChooser({ shot, board, falKey = false, tooSmall = false, h3Agreed = false, pick, onPick, onH3Mode, onH3On, onKeys }) {
  const name = useId();
  const [asking, setAsking] = useState(false);
  const rows = chooserRows(shot, board, { falKey, tooSmall, h3Agreed });
  const own = rows.find((r) => r.on && r.id);
  const h3Active = board?.makers?.h3 === 'on' && pick?.model === 'h3';
  const h3Mode = cleanH3Mode(shot?.h3Mode);
  const exactStart = isExactH3Mode(h3Mode);
  return <fieldset className="shot-chooser shot-model">
    <legend>How should this video be made?{own && <em className="shot-chooser-own">This shot's own choice</em>}</legend>
    <ModelPicker rows={rows} name={name} falKey={falKey} onPick={onPick} onKeys={onKeys} onLicence={() => (h3Agreed ? onH3On() : setAsking(true))} suggested={pick.auto ? pick.maker || pick.model : ''} />
    {asking && <H3LicenceAsk onCancel={() => setAsking(false)} onAgree={() => { setAsking(false); onH3On(); }} />}
    {h3Active && onH3Mode && (
      <div className="h3-mode-controls">
        <label className="h3-exact-toggle">
          <input
            type="checkbox"
            checked={exactStart}
            onChange={(e) => onH3Mode(e.target.checked ? 'fl2va' : 'ref2va')}
          />
          <span>
            <strong>Start exactly on my picture</strong>
            <small>
              {exactStart
                ? 'Pins frame 0 directly to this shot\'s start picture (plus optional end frame) with sound.'
                : 'Reference-guided cast-sheet video: follows faces and look closely, though frame 0 may shift slightly.'}
            </small>
          </span>
        </label>
        <label className="h3-mode-picker">
          <span>MiniMax H3 engine</span>
          <select
            className="h3-mode-select"
            aria-label="MiniMax H3 engine"
            value={h3Mode}
            onChange={(e) => onH3Mode(cleanH3Mode(e.target.value))}
          >
            {H3_MODE_IDS.map((id) => <option key={id} value={id}>{H3_MODES[id].label}</option>)}
          </select>
          <small>{H3_MODES[h3Mode].words}</small>
        </label>
      </div>
    )}
    {own && <button type="button" className="link shot-chooser-reset" onClick={() => onPick('')}>Use the film's choice</button>}
    <p className="hint" role="status">{pick.auto ? 'Auto: ' : ''}{pick.why}</p>
    {pick.problem && <p className="movie-message" role="alert">{pick.problem}</p>}
  </fieldset>;
}
