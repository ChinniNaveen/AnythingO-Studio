import Picklist from './Picklist.jsx';
import { useState } from 'react';
import GenerationProgress from './GenerationProgress.jsx';
import { displayOutput } from './workflow.mjs';
import MediaPreview, { findMedia, localMedia } from './MediaPreview.jsx';
import { statusLabel } from './statusLabels.js';
import PictureField from './PictureField.jsx';
import InputMedia from './InputMedia.jsx';
import { inputMedia } from './media-locator.mjs';
import { fieldHint } from './hints.mjs';

export function downloadJson(value, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ScreenForm({ pending, onRespond }) {
  const [answers, setAnswers] = useState(() => Object.fromEntries(pending.fields.map((f) => [f.name, f.value || ''])));
  const [copied, setCopied] = useState(false);
  const previous = typeof pending.input === 'string' ? pending.input : '';
  return <form className="review-box" onSubmit={(e) => { e.preventDefault(); onRespond(answers); }}>
    <div className="action-label">YOUR INPUT NEEDED</div><strong className="action-title">{pending.title}</strong>
    {pending.prompt && <p>{pending.prompt}</p>}
    {previous && <details className="handoff-details" open>
      <summary>Information from the previous step</summary>
      <pre>{previous}</pre>
      <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(previous); setCopied(true); } catch { setCopied(false); } }}>{copied ? 'Copied' : 'Copy text'}</button>
    </details>}
    {pending.fields.map((field) => {
      const set = (value) => setAnswers((a) => ({ ...a, [field.name]: value }));
      const choices = (field.options || '').split(',').map((o) => o.trim()).filter(Boolean);
      const hasMediaHint = field.type === 'text' && /(?:^|[_\s-])(still|image|picture|photo|video|clip)(?:$|[_\s-])/i.test(`${field.name || ''} ${field.label || ''}`);
      const hintKind = hasMediaHint ? (/video|clip/i.test(`${field.name} ${field.label}`) ? 'video' : 'image') : '';
      const media = inputMedia(answers[field.name], hintKind);
      return <label key={field.name}>{field.label || field.name}
        {field.type === 'choice' && choices.length
          ? <Picklist value={answers[field.name]} onChange={(e) => set(e.target.value)}>
              {!choices.includes(answers[field.name]) && <option value="">Choose…</option>}
              {field.optionGroups ? field.optionGroups.map((group) => <optgroup key={group.label} label={group.label}>
                {group.options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
              </optgroup>) : choices.map((c) => <option key={c}>{c}</option>)}
            </Picklist>
          : field.type === 'picture'
            ? <PictureField value={answers[field.name]} onChange={set} />
          : field.type === 'text' && (media || (!answers[field.name] && hasMediaHint))
            ? <InputMedia value={answers[field.name]} onChange={set} desktop={window.desktop} kind={media?.kind || hintKind} />
          : field.type === 'long text'
            ? <textarea rows={3} value={answers[field.name]} placeholder={fieldHint(field)} onChange={(e) => set(e.target.value)} />
            : <input type={field.type === 'number' ? 'number' : 'text'} value={answers[field.name]} placeholder={fieldHint(field)} onChange={(e) => set(e.target.value)} />}
      </label>;
    })}
    <div className="button-row"><button className="primary" type="submit">Continue to next step →</button></div>
  </form>;
}

export default function RunPanel({ run, nodes, pending, onRespond, onSelect, onClear, logs, vars }) {
  const [tab, setTab] = useState('steps');
  const results = Object.entries(run.steps).filter(([, step]) => step.status === 'done');
  // Pass-through steps (like Output or End) repeat earlier media, so each item is shown once.
  const seen = new Set();
  const gallery = results.filter(([, step]) => {
    const fresh = [...findMedia(step.output), ...localMedia(step.output)].filter((m) => !seen.has(m.src || m.html));
    fresh.forEach((m) => seen.add(m.src || m.html));
    return fresh.length > 0;
  });
  const titles = Object.fromEntries(nodes.map((n) => [n.id, n.data.title]));
  const completedCount = Object.values(run.steps).filter((step) => step.status === 'done').length;
  return (
    <section className="run-panel" aria-label="Workflow run">
      <div className="run-heading"><h4>{run.debug ? 'Debug run' : 'Workflow run'}</h4><span className={`status ${run.status}`}>{statusLabel(run.status)}</span></div>
      <p className="run-message" role="status">{run.message}</p>
      {run.status !== 'running' && <button type="button" onClick={onClear}>Clear run results</button>}
      <p className="run-progress-text">{completedCount} of {nodes.length} steps completed <span>· Some paths may be skipped</span></p>

      {pending?.kind === 'review' && <div className="review-box">
        <div className="action-label">REVIEW NEEDED</div><strong className="action-title">{pending.title}</strong>
        <p>Check the information below. Approve to continue, or reject to stop this run.</p>
        <MediaPreview value={pending.input} />
        <pre>{displayOutput(pending.input)}</pre>
        <div className="button-row">
          <button className="primary" onClick={() => onRespond(true)}>Approve & continue</button>
          <button onClick={() => onRespond(false)}>Reject</button>
        </div>
      </div>}
      {pending?.kind === 'screen' && <ScreenForm key={`${pending.id}:${pending.prompt}`} pending={pending} onRespond={onRespond} />}
      {pending?.kind === 'step' && <div className="review-box">
        <strong>Next: {pending.title}</strong>
        <p className="hint">Debug mode stops before each step. Check the Variables and Log tabs, then continue.</p>
        <div className="button-row">
          <button className="primary" onClick={() => onRespond('step')}>Run this step</button>
          <button onClick={() => onRespond('all')}>Run to the end</button>
        </div>
      </div>}

      <div className="tabs" role="tablist">
        {[['steps', 'Steps'], ['vars', 'Variables'], ['log', `Log (${logs.length})`], ['gallery', `Gallery (${gallery.length})`]].map(([key, label]) =>
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}
      </div>
      {tab === 'steps' && <ol className="run-steps">
        {nodes.map((node) => {
          const step = run.steps[node.id];
          return <li key={node.id}>
            <button className="step-link" onClick={() => onSelect(node.id)}>{node.data.title}</button>
            {step?.progress && <div><span className="hint small">{step.progress}</span><GenerationProgress text={step.progress} /></div>}
            {step?.status && step.status !== 'pending' && <span className={`status ${step.status}`}>{statusLabel(step.status)}</span>}
          </li>;
        })}
      </ol>}
      {tab === 'vars' && (Object.keys(vars).length
        ? <pre>{displayOutput(vars)}</pre>
        : <p className="hint">No variables yet. Add them with Start, Screen or Assignment.</p>)}
      {tab === 'log' && <ol className="run-log">
        {logs.map((entry, i) => <li key={i}>
          <span className="hint small">{new Date(entry.at).toLocaleTimeString()}</span>{' '}
          <button className="step-link" onClick={() => onSelect(entry.id)}>{entry.title}</button>: {entry.message}
        </li>)}
      </ol>}
      {tab === 'gallery' && (gallery.length
        ? gallery.map(([id, step]) => <div key={id}><strong className="small">{titles[id]}</strong><MediaPreview value={step.output} /></div>)
        : <p className="hint">Pictures, video, sound and games made by this run show up here.</p>)}

      {results.length > 0 && <button onClick={() => downloadJson({ status: run.status, variables: vars,
        outputs: Object.fromEntries(results.map(([id, step]) => [id, step.output])) }, 'workflow-results.json')}>Download results</button>}
    </section>
  );
}
