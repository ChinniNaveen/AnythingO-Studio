import { useEffect, useState } from 'react';
import { describeSchedule, DAY_NAMES } from './schedule.mjs';
import { StoreShell } from './StorePage.jsx';
import { JobArt } from './ModelStore.jsx';
import { plainError } from './plain-error.mjs';

// The YouTube plugin page (#63, #64): sign in with the person's own channel, then the post queue. Shorts are sent as
// Private with a publish time, so YouTube makes them public on the rhythm even with this PC off.
const clean = (error) => plainError(error?.message || error);
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const rhythmWords = (rhythm) => (rhythm.kind === 'interval' && rhythm.minutes % 60 === 0 ? `Every ${rhythm.minutes / 60} ${rhythm.minutes === 60 ? 'hour' : 'hours'}` : describeSchedule(rhythm));
const STATE_WORDS = { waiting: 'Waiting', uploaded: 'On YouTube, getting ready', scheduled: 'On YouTube, Private until its time', posted: 'Posted', failed: 'Failed', locked: 'Kept Private by YouTube' };
const SETUP = [
  'Make a project in Google Cloud Console (console.cloud.google.com).',
  'In APIs & Services, turn on YouTube Data API v3.',
  'Set up the OAuth consent screen as External and add your own Google account as a test user. Then press Publish app, or Google signs you out every 7 days (for your own channel you can skip the verification Google offers).',
  'Make an OAuth client ID of type Desktop app and download its JSON file.',
  'Press Sign in with YouTube below and choose that JSON file. Pick the channel you post to.',
];

function Rhythm({ queue, disabled, onSave }) {
  const [kind, setKind] = useState(queue.rhythm.kind);
  const [hours, setHours] = useState(String(queue.rhythm.kind === 'interval' ? queue.rhythm.minutes / 60 : 12));
  const [time, setTime] = useState(queue.rhythm.time || '18:00');
  const [days, setDays] = useState(queue.rhythm.days || [1, 3, 5]);
  const [firstAt, setFirstAt] = useState(queue.firstAt || '');
  const rhythm = kind === 'interval' ? { kind, minutes: Math.round(Number(hours) * 60) } : kind === 'weekly' ? { kind, time, days } : { kind, time };
  return <div className="youtube-rhythm">
    <label>Post <select value={kind} disabled={disabled} onChange={(e) => setKind(e.target.value)}>
      <option value="interval">every few hours</option><option value="daily">every day</option><option value="weekly">on chosen days</option></select></label>
    {kind === 'interval' && <label>every <input type="number" min="1" step="1" value={hours} disabled={disabled} onChange={(e) => setHours(e.target.value)} style={{ width: 64 }} /> hours</label>}
    {kind !== 'interval' && <label>at <input type="time" value={time} disabled={disabled} onChange={(e) => setTime(e.target.value)} /></label>}
    {kind === 'weekly' && <span>{DAY_NAMES.map((name, day) => <label key={name}><input type="checkbox" checked={days.includes(day)} disabled={disabled}
      onChange={() => setDays(days.includes(day) ? days.filter((d) => d !== day) : [...days, day])} />{name}</label>)}</span>}
    {kind === 'interval' && <label>first post <input type="datetime-local" value={firstAt} disabled={disabled} onChange={(e) => setFirstAt(e.target.value)} /></label>}
    <button disabled={disabled} onClick={() => onSave(rhythm, firstAt)}>Save rhythm</button>
  </div>;
}

export default function YouTubePage({ desktop, youtube, setYoutube, encryptionAvailable }) {
  const [view, setView] = useState(null); // { channel, queue, report }
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState(''); // '' lets the page open on its first tab: the post queue once signed in, else Details
  const signedIn = !!youtube?.channel;
  useEffect(() => {
    if (!signedIn) { setView(null); return undefined; }
    desktop.youtubeQueue().then(setView).catch((error) => setMessage(clean(error)));
    return desktop.onYoutubeQueue?.((next) => setView(next));
  }, [desktop, signedIn]);
  async function act(label, action, done = '') {
    setBusy(label); setMessage('');
    try { const result = await action(); if (done) setMessage(done); return result; }
    catch (error) { setMessage(clean(error)); return null; }
    finally { setBusy(''); }
  }
  const change = (label, action, done) => act(label, async () => { const next = await desktop.youtubeQueueChange(action); if (next) setView(next); }, done);
  const queue = view?.queue;
  const items = queue?.items || [];
  const waiting = items.filter((item) => item.state === 'waiting').length;
  const signIn = <button type="button" className={signedIn ? '' : 'primary'} disabled={!!busy || !encryptionAvailable} onClick={() => act('sign-in', async () => {
    setMessage('Finish sign-in in your browser.');
    const next = await desktop.youtubeConnect(); if (next) { setYoutube(next); setTab(''); }
  })}>{youtube?.connected ? 'Sign in again' : 'Sign in with YouTube'}</button>;
  const postQueue = queue && <section className="youtube-queue">
    <Rhythm key={JSON.stringify(queue.rhythm) + queue.firstAt} queue={queue} disabled={!!busy || queue.started} onSave={(rhythm, firstAt) => change('rhythm', { type: 'rhythm', rhythm, firstAt }, 'Rhythm saved.')} />
    <p className="hint">{rhythmWords(queue.rhythm)}. Today's YouTube units used: {queue.quota?.used || 0} of 10,000 (an upload counts 1,600, a thumbnail 50).</p>
    <div className="movie-actions">
      <button type="button" disabled={!!busy || queue.started} onClick={() => act('add', async () => { const next = await desktop.youtubeQueueAdd(); if (next) setView(next); })}>Add Shorts…</button>
      {!queue.started
        ? <button type="button" className="primary" disabled={!!busy || !waiting} onClick={() => change('start', { type: 'start' }, 'Posting started. Shorts due in the next 2 days are being sent now.')}>Start posting</button>
        : <button type="button" disabled={!!busy} onClick={() => change('pause', { type: 'pause' }, 'Paused.')}>{busy === 'pause' ? 'Pausing after the current upload…' : 'Pause'}</button>}
      {queue.started && <button type="button" disabled={!!busy} onClick={() => change('run', { type: 'run' }, 'Checking now.')}>Check now</button>}
    </div>
    {!items.length && <p className="hint">Add a Short by choosing its post.json (Motion Short saves it next to the video, with the thumbnail).</p>}
    {items.length > 0 && <ol className="youtube-items">{items.map((item, i) => <li key={item.id} className={`youtube-item ${item.state}`}>
      <div><strong>{item.title}</strong><div className="hint">{STATE_WORDS[item.state]}{item.publishAt ? ` · public ${when(item.publishAt)}` : ''}{item.note ? ` · ${item.note}` : ''}</div>
        {item.url && <button type="button" className="link" onClick={() => desktop.youtubeOpen(item.url)}>{item.url}</button>}</div>
      <span className="movie-actions">
        {item.state === 'waiting' && <><button type="button" title="Earlier" aria-label={`Post ${item.title} earlier`} disabled={!!busy || i === 0} onClick={() => change('move', { type: 'move', id: item.id, delta: -1 })}>↑</button>
          <button type="button" title="Later" aria-label={`Post ${item.title} later`} disabled={!!busy || i === items.length - 1} onClick={() => change('move', { type: 'move', id: item.id, delta: 1 })}>↓</button></>}
        <button type="button" title={item.videoId ? 'Take off this list (it stays on YouTube)' : 'Remove'} disabled={!!busy} onClick={() => change('remove', { type: 'remove', id: item.id })}>Remove</button>
      </span></li>)}</ol>}
    {view.report?.length > 0 && <div className="youtube-report"><h4>Report</h4>{view.report.map((line) => <p key={line}>{line}</p>)}</div>}
    {queue.log?.length > 0 && <details className="youtube-log"><summary>Post log</summary><ul>{[...queue.log].reverse().map((entry) => <li key={entry.at + entry.text}>
      <span className="hint">{when(entry.at)}</span> {entry.text} {entry.url && <button type="button" className="link" onClick={() => desktop.youtubeOpen(entry.url)}>open ↗</button>}</li>)}</ul></details>}
  </section>;
  const details = <>
    <h5>What you get</h5><p>Your finished Shorts posted on a rhythm, such as every 12 hours. Each one goes to YouTube as Private with its publish time, so YouTube makes it public at that time, even when this PC is off. Nothing is sent until you press Start posting.</p>
    <h5>What it costs</h5><p>Free. It uses your own Google Cloud project, and YouTube allows about 6 uploads a day on its free amount.</p>
  </>;
  const setup = <>
    {youtube?.connected && <p>{youtube.channel ? <><strong>{youtube.channel.title || 'Your channel'}</strong> · {youtube.email}</> : <span className="error-text">{youtube.problem || 'Could not read your channel.'}</span>}</p>}
    <div className="youtube-setup"><p>Once, in your own Google account (free):</p><ol>{SETUP.map((step) => <li key={step}>{step}</li>)}</ol>
      <p className="hint">Videos from a new project can stay locked Private until YouTube audits it. If that happens, the post queue tells you which ones to switch by hand, and you can ask for the audit: <button type="button" className="link" onClick={() => desktop.youtubeGuide('audit')}>YouTube API audit form ↗</button> · <button type="button" className="link" onClick={() => desktop.youtubeGuide()}>Google's guide ↗</button></p></div>
    <div className="movie-actions">{signIn}
      {youtube?.connected && <button type="button" disabled={!!busy} onClick={() => act('sign-out', async () => { setYoutube({ ...(await desktop.youtubeDisconnect()), channel: null }); }, 'Signed out of YouTube. The post queue is kept for next time.')}>Sign out</button>}</div>
  </>;
  return <StoreShell art={<JobArt job="post" />} title="YouTube" by="Account · posts Shorts · your own channel" tab={tab || (postQueue ? 'queue' : 'details')} onTab={setTab}
    does="Post your finished Shorts on a rhythm, from your own channel."
    actions={<><span className={`plugin-status ${signedIn ? 'ready' : 'off'}`}>{signedIn ? 'Connected' : 'Not connected'}</span>{!signedIn && signIn}</>}
    notes={<>{message && <p className="movie-message" role="status">{message}</p>}
      {youtube?.connected && !signedIn && <p className="movie-message" role="alert">{youtube.problem || 'Could not read your channel.'} Press Sign in again.</p>}
      {!encryptionAvailable && <p className="hint">Encrypted storage is unavailable on this PC, so the sign-in can't be kept safely.</p>}</>}
    tabs={[['queue', 'Post queue', postQueue], ['details', 'Details', details], ['setup', 'Set up', setup]]}
    facts={[['Kind', 'Account'], ['Makes', 'Posts Shorts'], ['Channel', signedIn ? (youtube.channel.title || 'Your channel') : 'Not signed in'], ['Waiting to post', queue ? String(waiting) : ''],
      ['Units used today', queue ? `${queue.quota?.used || 0} of 10,000` : ''], ['Kept', 'Your sign-in, encrypted on this PC']]} />;
}
