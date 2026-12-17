import './template-gallery.css';
import './plugins-panel.css';
// #219 part 1 (release gate): "Set up this computer". What this computer can do, job by job, then one of two choices:
// set up the free tools (links to each maker's own page, models through the store's Install with its licence) or use
// online models. Nothing is downloaded or installed from here. Shown once to a new computer, and any time from Settings.
import { useCallback, useEffect, useState } from 'react';
import { computerPlan, toolPage } from './first-run.mjs';
import { pcLine } from './pc-check.mjs';
import { plainError } from './plain-error.mjs';

export const SETUP_KEY = 'flows-setup';
/** The saved choice ({ choice: 'free'|'online', at }), or null. Browser storage can be missing: then nothing is saved. */
export function savedSetup() { try { return JSON.parse(localStorage.getItem(SETUP_KEY) || 'null'); } catch { return null; } }
/** Closing without a choice also saves (choice ''), so the screen shows once; Settings opens it again. */
const saveSetup = (choice) => { try { localStorage.setItem(SETUP_KEY, JSON.stringify({ choice, at: new Date().toISOString().slice(0, 10) })); } catch { /* not saved: shown again next time */ } };

const WHERE = { here: 'On this computer', online: 'Online' };

export default function FirstRun({ desktop, onClose: close }) {
  const onClose = useCallback(() => { if (!savedSetup()) saveSetup(''); close(); }, [close]);
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [locating, setLocating] = useState('');
  const [locateNote, setLocateNote] = useState('');
  const [error, setError] = useState('');
  const [choice, setChoice] = useState(() => savedSetup()?.choice || '');
  const runCheck = useCallback(async (refresh = false) => {
    if (!desktop?.firstRunCheck) return;
    setChecking(true);
    setError('');
    try {
      const next = await desktop.firstRunCheck(refresh ? { refresh: true } : undefined);
      if (next) setCheck(next);
    } catch (e) {
      setError(plainError(e?.message || e));
    } finally {
      setChecking(false);
    }
  }, [desktop]);
  useEffect(() => { runCheck(false); }, [runCheck]);
  useEffect(() => { const close = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close); }, [onClose]);
  const locateTool = async (toolId) => {
    if (!desktop?.firstRunLocate || locating) return;
    setLocating(toolId);
    setLocateNote('');
    try {
      const res = await desktop.firstRunLocate(toolId);
      if (res?.located || res?.ok) {
        await runCheck(true);
      } else if (res?.error) {
        setLocateNote(res.error);
      }
    } catch (e) {
      setLocateNote(plainError(e?.message || e));
    } finally {
      setLocating('');
    }
  };
  const plan = check && computerPlan(check.computer);
  const pick = (value) => { setChoice(value); saveSetup(value); };
  const keys = () => window.dispatchEvent(new Event('flows-open-plugins'));
  return <div className="gallery-backdrop" role="dialog" aria-modal="true" aria-labelledby="first-run-title">
    <div className="gallery first-run">
      <div className="gallery-head">
        <div><span className="help-kicker">SET UP THIS COMPUTER</span><h2 id="first-run-title">What this computer can make</h2></div>
        <div className="first-run-head-actions">
          {desktop?.firstRunCheck && <button type="button" className="first-run-recheck" disabled={checking} onClick={() => runCheck(true)}>{checking ? 'Checking…' : 'Check again'}</button>}
          <button aria-label="Close set up" onClick={onClose}>✕</button>
        </div>
      </div>
      {error && <p className="movie-message" role="alert">This computer could not be checked: {error}</p>}
      {!plan && !error && <p className="hint" role="status">Checking this computer…</p>}
      {plan && <>
        <p className="first-run-pc">{pcLine({ gpu: check.computer.gpu, totalBytes: check.computer.ramGb * 2 ** 30 })}</p>
        <p className="first-run-headline" role="status">{plan.headline}</p>
        <ul className="first-run-jobs">{plan.jobs.map((j) => <li key={j.key}>
          <strong>{j.job}</strong>
          <em className={j.where}>{j.where === 'online' && j.rented ? 'Online or a rented graphics card' : WHERE[j.where]}</em>
          <small>{j.why}</small>
        </li>)}</ul>
        <fieldset className="first-run-choice">
          <legend>How do you want to start?</legend>
          <label className="first-run-option"><input type="radio" name="first-run" checked={choice === 'free'} onChange={() => pick('free')} />
            <span><b>Set up the free tools for me</b><small>Free, and your work stays on this computer. Only what this computer can run.</small></span></label>
          <label className="first-run-option"><input type="radio" name="first-run" checked={choice === 'online'} onChange={() => pick('online')} />
            <span><b>Use online models</b><small>Nothing to install. You add your own key and pay that company for what you make.</small></span></label>
        </fieldset>
        {choice === 'free' && <section className="first-run-steps" aria-label="The free tools">
          {plan.tools.length === 0 && <p className="hint">This computer can't run the free picture and video tools, so they are left out. Use online models for those.</p>}
          {plan.tools.length > 0 && <ol>{plan.tools.map((t) => {
            const page = toolPage({ tools: check.tools }, t.id);
            const canLocate = !t.have && Boolean(desktop?.firstRunLocate) && (t.id === 'comfyui' || t.id === 'blender');
            return <li key={t.id}>
              <span><b>{t.name}</b><small>It {t.does}.{t.licence ? ` Licence: ${t.licence}.` : ' Its licence is on its page.'}</small></span>
              {t.have ? <em className="here">Already on this computer</em> : <span className="first-run-tool-actions">
                {canLocate && <button type="button" className="first-run-locate" disabled={Boolean(locating) || checking} onClick={() => locateTool(t.id)}>{locating === t.id ? 'Checking…' : t.id === 'comfyui' ? 'Locate folder…' : 'Locate…'}</button>}
                {page ? <a href={page} target="_blank" rel="noreferrer">Get it from its maker ↗</a> : <small>Its download page is not in Studio's list yet.</small>}
              </span>}
            </li>;
          })}</ol>}
          {locateNote && <p className="hint" role="status">{locateNote}</p>}
          {plan.packs.length > 0 && <>
            <p><b>Models for the jobs above:</b> {plan.packs.map((p) => `${p.name} (${p.size})`).join(', ')}. About {plan.setupSize} in all{plan.freeSize ? `; ${plan.freeSize} is free on this computer` : ''}.</p>
            {plan.fits === false && <p className="movie-message" role="alert">There is not enough free space for all of them. Free up space, or pick fewer in AI models and keys.</p>}
            <p className="hint">Nothing downloads from here. In AI models and keys, each model shows its size and licence, and downloads only when you press Install.</p>
            <div className="movie-actions"><button className="primary" onClick={keys}>Choose the models</button></div>
          </>}
        </section>}
        {choice === 'online' && <section className="first-run-steps" aria-label="Online models">
          <p>Add a key for an online company, such as fal for pictures and video. Each model shows its price, and Studio counts it towards the spending limit you set.</p>
          <div className="movie-actions"><button className="primary" onClick={keys}>Add a key</button></div>
        </section>}
        <p className="hint">You can change this any time: Settings, Set up this computer.</p>
      </>}
    </div>
  </div>;
}
