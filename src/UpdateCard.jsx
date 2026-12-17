import { useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';

const message = (e) => plainError(e?.message || e);
const STEPS = [
  ['get', 'Get the new code', 'Downloads the newest changes from GitHub into your build folder.'],
  ['parts', 'Install its parts', 'Gets the libraries Studio is built from.'],
  ['test', 'Test it on this PC', 'Runs all of Studio\'s tests on Windows. If one fails, nothing is built or installed.'],
  ['build', 'Build the new Studio', 'Makes the new installer.'],
  ['install', 'Close, install and open again', 'Studio asks once, closes, installs the new version and opens again.'],
];
const seconds = (ms) => (ms >= 60e3 ? `${Math.round(ms / 60e3)} min` : `${Math.max(1, Math.round(ms / 1e3))} s`);
const MARK = { done: 'check', failed: 'close' };

/**
 * The update details card (#148), redesigned in 0.6.163: the version and Update now at the top, what's new, the steps
 * as a stepper that ticks off as it runs, and a failure as one red box with the log folded inside "Show the log".
 */
export default function UpdateCard({ desktop, found, onDone }) {
  // An update keeps running in Studio when About is closed; opening it again picks up the same steps (found.progress).
  const [steps, setSteps] = useState(found?.progress?.steps || {});
  const [running, setRunning] = useState(!!found?.building);
  const [waiting, setWaiting] = useState(found?.progress?.waiting || '');
  // 18 Nov 2026: the install (not the build) waits for a film run or the ComfyUI Studio started; this stops that job.
  const [canStopJob, setCanStopJob] = useState(!!found?.progress?.canStopJob);
  const [note, setNote] = useState({ text: '', bad: false });
  const [log, setLog] = useState([]);
  const [copied, setCopied] = useState(false);
  const [canSkip, setCanSkip] = useState(false);
  const show = (result) => {
    setRunning(false); setWaiting(''); setCanStopJob(false);
    if (result?.installing) setNote({ text: 'Installing. AnythingO Studio opens again when it is done.' });
    else if (result?.stopped) setNote({ text: 'Stopped. Nothing was installed; the Studio you have is unchanged.' });
    else if (result?.failed) { setNote({ text: result.message, bad: true }); setLog(result.log || []); setCanSkip(!!result.canSkipTests); }
    else if (result?.ready) setNote({ text: `AnythingO Studio ${result.built || found.version} is built. Press Update now again when you are ready to install it.` });
    else if (result?.upToDate) setNote({ text: 'AnythingO Studio is up to date.' });
    else if (result?.error) setNote({ text: result.error, bad: true });
    if (!result?.installing) onDone?.(result);
  };
  useEffect(() => desktop?.onAppSource?.((e) => {
    if (e.final) show(e.final);
    else if (e.id === 'wait') { setWaiting(e.reason || ''); setCanStopJob(!!e.canStopJob); }
    else if (e.id) { setRunning(true); setSteps((was) => ({ ...was, [e.id]: e })); }
  }), [desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!found?.version) return null;
  const skipBuild = found.built;
  // #203: after a test failure, Update without the tests runs the same update with the test step left out.
  const update = async (options) => {
    setRunning(true); setNote({ text: '' }); setLog([]); setWaiting(''); setCanStopJob(false); setCanSkip(false); setSteps(skipBuild ? { get: { state: 'done', ms: 0 }, parts: { state: 'done', ms: 0 }, test: { state: 'done', ms: 0 }, build: { state: 'done', ms: 0 } } : options?.skipTests ? { test: { state: 'skipped', ms: 0 } } : {});
    try { await desktop.appSourceUpdate(options); } catch (e) { setRunning(false); setNote({ text: message(e), bad: true }); }
  };
  const done = STEPS.filter(([id]) => ['done', 'skipped'].includes(steps[id]?.state)).length;
  const failed = STEPS.some(([id]) => steps[id]?.state === 'failed');
  return <section className="update-card" aria-labelledby="update-card-title">
    <div className="update-hero">
      <span className="update-badge" aria-hidden="true"><LineIcon name="sparkle" size={20} /></span>
      <div className="update-title">
        <h3 id="update-card-title">AnythingO Studio {found.version} is on GitHub</h3>
        <p><span className="update-chip">You have {found.current}</span>{found.commit && <span className="update-chip dim">newest change {found.commit}</span>}</p>
      </div>
      <div className="update-go">{running ? <button onClick={() => desktop.appSourceStop()}><LineIcon name="stop" size={14} />Stop</button> : <button className="primary" disabled={found.dirty} onClick={() => update()}>Update now</button>}</div>
    </div>
    {running && <div className="update-progress"><progress max={STEPS.length} value={done} aria-label="Update progress" /><span>{done} of {STEPS.length}</span></div>}
    {running && waiting && <div className="update-wait" role="status"><LineIcon name="clock" size={15} /><p>Waiting: {waiting} It carries on by itself.</p>
      {canStopJob && <button type="button" onClick={() => desktop.appSourceStopJob?.()}><LineIcon name="stop" size={14} />Stop the job and update</button>}</div>}
    {note.text && <div className={`update-note${note.bad ? ' bad' : ''}`} role="status">
      <LineIcon name={note.bad ? 'alert' : 'check'} size={16} /><p>{note.text}</p>
    </div>}
    {canSkip && !running && <p className="update-skip"><button type="button" onClick={() => update({ skipTests: true })}>Update without the tests</button><small>Only if you trust the change: the failed test may be the test's own fault.</small></p>}
    {log.length > 0 && <details className="update-log-box">
      <summary>Show the log</summary>
      <pre className="update-log" tabIndex={0}>{log.slice(-20).join('\n')}</pre>
      <button onClick={async () => { await navigator.clipboard.writeText(log.join('\n')); setCopied(true); setTimeout(() => setCopied(false), 2000); }}><LineIcon name={copied ? 'check' : 'code'} size={14} />{copied ? 'Copied' : 'Copy log'}</button>
    </details>}
    <h4>What's new</h4>
    {found.news?.length ? <ul className="update-news">{found.news.map((n) => <li key={`${n.version}-${n.title}`}><span className="update-chip gold">{n.version}</span><span>{n.title}</span></li>)}</ul> : <p className="update-dim">Small fixes and changes.</p>}
    <h4>What happens when you click Update now</h4>
    <ol className="update-steps">{STEPS.map(([id, label, text]) => {
      const s = steps[id];
      return <li key={id} className={`update-step ${s?.state || 'todo'}`}>
        <span className="update-dot" aria-hidden="true">{MARK[s?.state] ? <LineIcon name={MARK[s.state]} size={13} /> : s?.state === 'running' ? <i className="update-spin" /> : null}</span>
        <div><strong>{label}</strong>{s?.state === 'skipped' ? <small>Left out this time (Update without the tests).</small> : skipBuild && id !== 'install' ? <small>Already built by this PC, so this step is skipped.</small> : <small>{text}{id === 'build' && found.minutes ? ` Takes ${found.minutes}.` : ''}</small>}</div>
        {s?.ms > 0 && <small className="update-time">{seconds(s.ms)}</small>}
      </li>;
    })}</ol>
    <h4>Before you start</h4>
    <ul className="update-before">
      <li><LineIcon name="chip" size={15} />It builds at low priority beside whatever ComfyUI is doing. Only the install waits, for a film run or the ComfyUI Studio started, since closing Studio would stop them.</li>
      <li><LineIcon name="check" size={15} />Studio stays usable while it builds. It only closes at the last step, after asking you. Your films, settings and keys are kept.</li>
      {found.dirty && <li className="warn"><LineIcon name="alert" size={15} /><span><strong>Your build folder has local changes or commits that are not on GitHub.</strong> The update won't touch them; commit and push them, or remove them, in {found.dir} first.</span></li>}
    </ul>
  </section>;
}
