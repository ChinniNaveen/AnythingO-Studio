// Write the notes, part 4 (#102): which instruments the writer may use. music-skill's own banks (tick to add or take
// out), banks from an earlier music-skill folder, and the person's own Decent Sampler instruments, which Studio turns
// into sound banks on this PC. Kontakt and plugin instruments are listed as "play these in FL Studio with the MIDI".
import { useEffect, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';

const clean = (e) => plainError(e?.message || e);
const size = (mb) => (!mb ? '' : mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`);

export default function MusicInstruments({ desktop, busy, setBusy }) {
  const [list, setList] = useState(null);
  const [ticked, setTicked] = useState(null);
  const [found, setFound] = useState(null);
  const [picks, setPicks] = useState([]);
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => { desktop.musicInstrumentsList?.().then((l) => alive.current && setList(l)).catch((e) => setError(clean(e))); }, [desktop]);
  useEffect(() => desktop.onSoundMake?.((update) => { if (alive.current && working && update?.text) setMessage(update.text); }), [desktop, working]);
  if (!desktop.musicInstrumentsList || !list) return null;

  const installed = list.banks.filter((b) => b.installed).map((b) => b.name);
  const chosen = ticked || installed;
  const changed = ticked && (ticked.length !== installed.length || ticked.some((n) => !installed.includes(n)));
  const extraMb = list.banks.filter((b) => chosen.includes(b.name) && !b.installed).reduce((t, b) => t + (b.mb || 0), 0);
  const run = async (work, done) => {
    setBusy(true); setWorking(true); setError(''); setMessage('Starting…');
    try { const result = await work(); if (alive.current) done(result); }
    catch (e) { if (alive.current) { setError(clean(e)); setMessage(''); } }
    finally { if (alive.current) { setBusy(false); setWorking(false); } }
  };
  const apply = () => run(() => desktop.musicInstrumentsSet(chosen), (next) => { setList(next); setTicked(null); setMessage('Instruments updated. The writer can use the ticked ones.'); });
  const reuse = () => run(() => desktop.musicInstrumentsReuse(), (r) => { if (!r) { setMessage(''); return; } setList(r.list); setTicked(null); setMessage(r.found.length ? `Reused ${r.found.join(', ')} from your earlier folder (nothing downloaded for those).` : 'No music-skill banks with the right checksums were found in that folder.'); });
  const find = async () => {
    setError(''); setMessage('');
    try { const r = await desktop.musicInstrumentsFind(); if (alive.current && r) { setFound(r); setPicks([]); setMessage(r.decent.length ? '' : 'No Decent Sampler instruments in that folder.'); } }
    catch (e) { setError(clean(e)); }
  };
  const add = () => run(() => desktop.musicInstrumentsAdd(found.decent.filter((d) => picks.includes(d.preset))), (r) => {
    setList(r.list); setPicks([]);
    setMessage([r.added.length ? `Added ${r.added.map((a) => a.display).join(', ')}.` : '', r.failed.length ? `Could not add: ${r.failed.join('; ')}` : ''].filter(Boolean).join(' '));
  });
  const remove = (name) => run(() => desktop.musicInstrumentsRemove(name), (next) => { setList(next); setMessage(''); });
  const shown = found ? found.decent.filter((d) => d.name.toLowerCase().includes(filter.trim().toLowerCase())) : [];

  return <details className="music-sound notes-instruments">
    <summary><LineIcon name="arrow" size={13} />Instruments <small>{[`${installed.length} music-skill bank${installed.length === 1 ? '' : 's'}`, list.mine.length ? `${list.mine.length} of yours` : ''].filter(Boolean).join(' · ')}</small></summary>
    <p className="hint">The writer composes only for the instruments ticked here. Taking one out frees its space.</p>
    <div className="notes-banks">{list.banks.map((b) => <label key={b.name} className="notes-bank" title={b.about}>
      <input type="checkbox" disabled={busy} checked={chosen.includes(b.name)} onChange={(e) => setTicked(e.target.checked ? [...chosen, b.name] : chosen.filter((n) => n !== b.name))} />
      <span><b>{b.name}</b> {b.about}{b.mb ? <small> · {size(b.mb)}</small> : null}</span></label>)}</div>
    <div className="music-actions">
      {changed && <button className="primary" disabled={busy || !chosen.length} onClick={apply}>Apply{extraMb ? ` (about ${size(extraMb)} more)` : ''}</button>}
      <button disabled={busy} onClick={reuse} title="Copies banks an earlier music-skill install already made, each checked against music-skill's checksums">Use banks from an earlier music-skill folder…</button>
    </div>
    <h4>Your own instruments</h4>
    {list.mine.length > 0 && <ul className="notes-mine">{list.mine.map((m) => <li key={m.name}><span><b>{m.display}</b> <small>keys {m.low}–{m.high}</small></span>
      <button disabled={busy} onClick={() => remove(m.name)}>Remove</button></li>)}</ul>}
    <p className="hint">Decent Sampler instruments (.dspreset) become sound banks on this PC; your folder is only read. Kontakt and plugin (VST3, CLAP) instruments can't be played here: drag the MIDI files into your DAW (such as Logic, Ableton, Reaper, or FL Studio) and play them there.</p>
    <div className="music-actions"><button disabled={busy} onClick={find}>Add my instruments…</button></div>
    {found && <div className="notes-found">
      <small className="hint" title={found.folder}>{found.decent.length} Decent Sampler instrument{found.decent.length === 1 ? '' : 's'} in {found.folder}</small>
      {found.decent.length > 8 && <input value={filter} placeholder="Search, e.g. violin" onChange={(e) => setFilter(e.target.value)} />}
      <div className="notes-banks">{shown.map((d) => <label key={d.preset} className="notes-bank" title={d.preset}>
        <input type="checkbox" disabled={busy} checked={picks.includes(d.preset)} onChange={(e) => setPicks(e.target.checked ? [...picks, d.preset] : picks.filter((p) => p !== d.preset))} />
        <span>{d.name}</span></label>)}</div>
      {found.other.length > 0 && <small className="hint">Play in your DAW with the MIDI: {found.other.slice(0, 12).map((o) => `${o.name} (${o.kind})`).join(', ')}{found.other.length > 12 ? ` and ${found.other.length - 12} more` : ''}</small>}
      <div className="music-actions"><button className="primary" disabled={busy || !picks.length} onClick={add}>Add {picks.length || ''} instrument{picks.length === 1 ? '' : 's'}</button></div>
    </div>}
    {working && message && <p className="movie-message music-status" role="status"><span className="music-spinner" aria-hidden="true" />{message}{desktop.soundStop && <button onClick={() => desktop.soundStop()}>Stop</button>}</p>}
    {!working && message && <p className="hint" role="status">{message}</p>}
    {error && <p className="movie-message" role="alert">{error}</p>}
  </details>;
}
