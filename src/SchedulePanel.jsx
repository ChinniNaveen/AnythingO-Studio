import './template-gallery.css';
import Picklist from './Picklist.jsx';
import { useEffect, useState } from 'react';
import { DAY_NAMES, describeSchedule } from './schedule.mjs';

const pad = (n) => String(n).padStart(2, '0');
const inAnHour = () => {
  const d = new Date(Date.now() + 3600000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
};
const when = (iso) => iso ? new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

// Lists scheduled runs and adds a schedule for the workflow on the canvas.
export default function SchedulePanel({ schedules, workflowName, canSchedule, busy, onAdd, onToggle, onDelete, onRunNow, onClose }) {
  const [form, setForm] = useState({ name: workflowName, kind: 'daily', at: inAnHour(), time: '09:00', days: [1, 2, 3, 4, 5], minutes: 60 });
  const [error, setError] = useState('');
  const set = (patch) => { setForm((current) => ({ ...current, ...patch })); setError(''); };
  useEffect(() => {
    const close = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);
  const add = () => {
    const { name, kind } = form;
    const fields = { name: name.trim(), kind, ...(kind === 'once' ? { at: form.at } : {}), ...(kind === 'daily' || kind === 'weekly' ? { time: form.time } : {}),
      ...(kind === 'weekly' ? { days: form.days } : {}), ...(kind === 'interval' ? { minutes: form.minutes } : {}) };
    const problem = onAdd(fields);
    if (problem) setError(problem);
  };
  return <div className="gallery-backdrop" role="dialog" aria-modal="true" aria-labelledby="schedule-title" onClick={onClose}>
    <div className="gallery schedule" onClick={(event) => event.stopPropagation()}>
      <div className="gallery-head">
        <div><span className="help-kicker">SCHEDULED RUNS</span><h2 id="schedule-title">Run workflows automatically</h2></div>
        <button aria-label="Close schedules" onClick={onClose}>✕</button>
      </div>

      <section className="schedule-form">
        <h3>Schedule the workflow on the canvas</h3>
        {!canSchedule ? <p className="hint">Open or build a workflow first, then schedule it here.</p> : <>
          <div className="schedule-row">
            <label>Name<input value={form.name} onChange={(e) => set({ name: e.target.value })} /></label>
            <label>Repeat
              <Picklist value={form.kind} onChange={(e) => set({ kind: e.target.value })}>
                <option value="once">Once</option>
                <option value="daily">Every day</option>
                <option value="weekly">On chosen days</option>
                <option value="interval">Every few minutes</option>
              </Picklist>
            </label>
            {form.kind === 'once' && <label>Date and time<input type="datetime-local" value={form.at} onChange={(e) => set({ at: e.target.value })} /></label>}
            {(form.kind === 'daily' || form.kind === 'weekly') && <label>Time<input type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} /></label>}
            {form.kind === 'interval' && <label>Every (minutes)<input type="number" min="5" step="5" value={form.minutes} onChange={(e) => set({ minutes: e.target.value })} /></label>}
          </div>
          {form.kind === 'weekly' && <div className="schedule-days" role="group" aria-label="Days">
            {DAY_NAMES.map((day, index) => <label key={day} className={form.days.includes(index) ? 'on' : ''}>
              <input type="checkbox" checked={form.days.includes(index)}
                onChange={(e) => set({ days: e.target.checked ? [...form.days, index] : form.days.filter((d) => d !== index) })} />{day}</label>)}
          </div>}
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="primary" onClick={add}>＋ Add schedule</button>
          <p className="hint">The schedule keeps a copy of this workflow as it is now. AnythingO Studio must be open (it can be minimised) for runs to start.
            Steps that need your approval will wait and send a notification.</p>
        </>}
      </section>

      <h3 className="gallery-group">Your schedules</h3>
      {!schedules.length && <p className="hint">No schedules yet.</p>}
      <ul className="schedule-list">
        {schedules.map((s) => <li key={s.id} className={s.enabled ? '' : 'off'}>
          <div className="schedule-info">
            <strong>{s.name}</strong>
            <span>{describeSchedule(s)}</span>
            <small>{s.enabled ? `Next run: ${when(s.nextRunAt)}` : 'Off'}{s.lastRun ? ` · Last run: ${when(s.lastRun)}` : ''}</small>
          </div>
          <label className="switch" title={s.enabled ? 'Turn off' : 'Turn on'}>
            <input type="checkbox" checked={s.enabled} onChange={() => onToggle(s.id)} aria-label={`${s.name} on or off`} /> {s.enabled ? 'On' : 'Off'}</label>
          <button disabled={busy} onClick={() => onRunNow(s.id)}>▶ Run now</button>
          <button className="link-button" onClick={() => onDelete(s.id)} aria-label={`Delete ${s.name}`}>Delete</button>
        </li>)}
      </ul>
    </div>
  </div>;
}
