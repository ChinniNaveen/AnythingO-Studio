// Sound > Music with "Write the notes (music-skill)" chosen (issue #97, part 1 #98): the mood buttons first, the mood's
// musical settings in one line (each can be changed), one "Describe the music" box, and the one-button music-skill setup.
// Make (part 2, #99): any writer model (cloud or Ollama) composes song.json in up to 3 rounds, each checked by music-skill
// on this PC (validate + round); the best valid song is rendered. Play a song.json… renders one written elsewhere.
import { brainItemsFor } from './brain-recall.mjs';
import { brainUsedWords, messagesWithBrain } from './project-brain.mjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fileUrl } from './MediaPreview.jsx';
import LineIcon from './LineIcon.jsx';
import Picklist from './Picklist.jsx';
import { LONGEST, MUSIC_KEYS } from './music-options.mjs';
import { RAGAS, ragaLine, ragasFor } from './ragas.mjs';
import { cuePlan, parseCueSheet } from './cue-score.mjs';
import { ARTICULATIONS, DYNAMICS, MOODS, NOTES_DEFAULT_SECONDS, NOTES_ROUNDS, NOTES_SHORTEST, moodSettings, notesBrief, notesCostText, settingsLine, STYLES, writeNotes } from './music-notes.mjs';
import { MOTION_WRITERS, writerRequest, writerText } from './motion-short.mjs';
import { flattenMessages } from './agent.mjs';
import MusicInstruments from './MusicInstruments.jsx';
import { plainError } from './plain-error.mjs';

const OTHER = 'other';
const roundLine = (r) => (r.valid ? `Round ${r.round}: draft played, ${r.questions} review question${r.questions === 1 ? '' : 's'}`
  : `Round ${r.round}: refused, ${String(r.errors).replace(/\s+/g, ' ').slice(0, 160)}`);

const clean = (e) => plainError(e?.message || e);
const gb = (bytes) => `${(Number(bytes) / 1e9).toFixed(1)} GB`;

/** The setup card: what it installs, its size, one button, progress. Also shown under Plugins > Tools on this PC. */
export function MusicNotesSetup({ desktop, status, onStatus, busy, setBusy }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false); // this card's own job, so a render's progress shows only once
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => desktop.onSoundMake?.((update) => { if (alive.current && update?.text && working) setMessage(update.text); }), [desktop, working]);
  const setup = async () => {
    setBusy(true); setWorking(true); setError(''); setMessage('Starting…');
    try { const next = await desktop.musicSkillSetup(); if (alive.current) { onStatus(next); setMessage(`Ready. Note-writing music uses ${gb(next.usedBytes)} on this PC.`); } }
    catch (e) { if (alive.current) { setError(clean(e)); setMessage(''); } }
    finally { if (alive.current) { setBusy(false); setWorking(false); } }
  };
  if (!status) return <p className="hint">Checking note-writing music…</p>;
  return <div className="notes-setup">
    {status.ready ? <p className="hint"><LineIcon name="check" size={13} /> Note-writing music is set up ({gb(status.usedBytes)} used in <span title={status.folder}>Studio's tools folder</span>).</p>
      : <>
        <p><b>Set up note-writing music</b> once: music-skill (free, MIT) and recorded orchestra, harp and piano sounds. About {gb(status.downloadBytes)} to download and {gb(status.diskBytes)} on disk. Needs Python 3.10 to 3.13. Every file is checked before it is used.</p>
        <div className="music-actions"><button className="primary" disabled={busy} onClick={setup}><LineIcon name="cloud" size={14} />{busy ? 'Setting up…' : 'Set up'}</button>
          {working && desktop.soundStop && <button onClick={() => desktop.soundStop()}>Stop</button>}</div>
      </>}
    {message && <p className="movie-message music-status" role="status">{working && <span className="music-spinner" aria-hidden="true" />}{message}</p>}
    {error && <p className="movie-message" role="alert">{error}</p>}
  </div>;
}

/** The whole "Write the notes" form inside Sound > Music. */
export default function MusicNotes({ desktop, busy, setBusy, onLibrary = () => {} }) {
  const [status, setStatus] = useState(null);
  const [mood, setMood] = useState('');
  const [moodWords, setMoodWords] = useState('');
  const [settings, setSettings] = useState(null);
  const [describe, setDescribe] = useState('');
  const [seconds, setSeconds] = useState(NOTES_DEFAULT_SECONDS);
  const [style, setStyle] = useState('auto');
  // Release B: the raga comes from the feeling (the first one that suits the mood), and notes are blended by default.
  const [raga, setRaga] = useState('');
  const [blend, setBlend] = useState(true);
  const [mixOn, setMixOn] = useState(true);
  // Score to picture (item 3): a cue sheet in exact seconds.
  const [cues, setCues] = useState('');
  const [underVoice, setUnderVoice] = useState(false);
  const [made, setMade] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [writer, setWriter] = useState(MOTION_WRITERS[0].value);
  const [customWriter, setCustomWriter] = useState('');
  const [rounds, setRounds] = useState([]);
  const stop = useRef({ stopped: false, request: '' });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const refresh = useCallback(async () => { try { const next = await desktop.musicSkillStatus(); if (alive.current) setStatus(next); } catch (e) { setError(clean(e)); } }, [desktop]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => desktop.onSoundMake?.((update) => { if (alive.current && update?.text && playing) setMessage(update.text); }), [desktop, playing]);

  const pickMood = (id) => { setMood(id); setSettings(moodSettings(id)); setRaga(ragasFor(id)[0]?.id || ''); };
  const change = (patch) => setSettings({ ...settings, ...patch });
  const writerValue = writer === OTHER || /:YOUR_/.test(writer) ? customWriter.trim() : writer;
  const canMake = status?.ready && mood && describe.trim() && (mood !== 'other' || moodWords.trim()) && /^[a-z-]+:\S/.test(writerValue) && !/:YOUR_/.test(writerValue);
  let cueInfo = 'off';
  if (cues.trim()) { try { const plan = cuePlan(parseCueSheet(cues), { length: Number(seconds), bpm: settings?.bpm || 80 }); cueInfo = `${plan.cues.length} cue${plan.cues.length === 1 ? '' : 's'}, ${plan.bars} bars`; } catch (e) { cueInfo = clean(e); } }
  // One writer turn: any model with its key in Plugins, Ollama on this PC, or the ChatGPT account. Only text comes back.
  const ask = async (messages) => {
    if (stop.current.stopped) throw new Error('Stopped.');
    if (writerValue.startsWith('chatgpt:')) return writerText(writerValue, await desktop.chatgptGenerate(crypto.randomUUID(), { model: writerValue.slice('chatgpt:'.length), input: flattenMessages(messages) }));
    const call = writerRequest(writerValue, messages);
    if (!call) throw new Error('Choose who writes the notes.');
    stop.current.request = crypto.randomUUID();
    try { return writerText(writerValue, await desktop.executeHttp(stop.current.request, { ...call, timeout: Math.min(call.timeout || 600, 600), token: '' })); }
    finally { stop.current.request = ''; }
  };
  const make = async () => {
    let brief;
    try { brief = notesBrief({ mood, moodWords, describe, seconds, settings, style, raga, blend, cues, underVoice, mix: mixOn }); } catch (e) { setError(clean(e)); return; }
    stop.current = { stopped: false, request: '' };
    setBusy(true); setPlaying(true); setError(''); setMade(null); setRounds([]); setMessage('Getting the piece folder ready…');
    try {
      const { piece, refs } = await desktop.musicNotesStart({ describe: brief.describe, style: brief.style, compact: writerValue.startsWith('ollama:') });
      // The Studio brain (#115): its music rules, verdicts and decisions go to the writer with every round.
      const remembered = await brainItemsFor(desktop, 'music', `${brief.describe || ''} ${brief.style || ''}`);
      if (remembered.length) setMessage(`${brainUsedWords(remembered).words}. Getting the piece folder ready…`);
      const result = await writeNotes({ brief, refs, ask: (messages) => ask(messagesWithBrain(messages, remembered)), check: (song, round) => desktop.musicNotesCheck(piece, round, song),
        onRound: (list) => alive.current && setRounds(list), onProgress: (text) => alive.current && setMessage(text), stopped: () => stop.current.stopped });
      setMessage(`Round ${result.round} is the best. Playing the final version…`);
      const done = await desktop.musicNotesFinish(piece, result.song, { ...brief, writer: writerValue, rounds: result.history, stop: result.stop, round: result.round });
      if (done?.library) onLibrary(done.library);
      if (alive.current) setMade({ ...done, writer: writerValue, round: result.round, stop: result.stop });
    } catch (e) { if (alive.current) setError(clean(e)); }
    finally { if (alive.current) { setBusy(false); setPlaying(false); setMessage(''); } }
  };
  const stopAll = () => { stop.current.stopped = true; if (stop.current.request) desktop.cancelHttp?.(stop.current.request).catch(() => {}); desktop.soundStop?.(); };
  const playSong = async () => {
    setBusy(true); setPlaying(true); setError(''); setMessage(''); setMade(null);
    try { const result = await desktop.musicSkillRender(); if (result?.library) onLibrary(result.library); if (alive.current) { setMade(result); if (!result) setMessage(''); } }
    catch (e) { if (alive.current) { setError(clean(e)); setMessage(''); } }
    finally { if (alive.current) { setBusy(false); setPlaying(false); } }
  };

  return <>
    <div className="music-field"><span>Mood</span>
      <div className="board-chips notes-moods" role="group" aria-label="Mood">
        {MOODS.map((m) => <button key={m.id} type="button" className={mood === m.id ? 'active' : ''} aria-pressed={mood === m.id} disabled={busy} onClick={() => pickMood(m.id)}>{m.label}</button>)}
      </div></div>
    {mood === 'other' && <label className="music-field"><span>The mood in your own words</span>
      <input maxLength={80} value={moodWords} disabled={busy} placeholder="e.g. wistful, a little hopeful" onChange={(e) => setMoodWords(e.target.value)} /></label>}
    {mood && <>
      <label className="music-field"><span>Raga (from the feeling)</span><Picklist value={raga || 'none'} disabled={busy} onChange={(e) => setRaga(e.target.value === 'none' ? '' : e.target.value)}>
        <option value="none">No raga</option>
        {ragasFor(mood === 'other' ? moodWords : mood).map((r) => <option key={r.id} value={r.id}>{r.name} · suits this feeling</option>)}
        {Object.values(RAGAS).filter((r) => !ragasFor(mood === 'other' ? moodWords : mood).some((s) => s.id === r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </Picklist></label>
      {raga && settings && <p className="hint">{ragaLine(raga, settings.key)}</p>}
      <label className="narrate-check notes-blend"><input type="checkbox" checked={blend} disabled={busy} onChange={(e) => setBlend(e.target.checked)} /> Blended notes: legato lines and one shared hall, never choppy</label>
      <label className="narrate-check notes-blend" title="Each part seated on a stage, low rumble and mud cut, a little air on top, the lows in mono, the bass given grit for phones, and the whole piece levelled to -14 LUFS with peaks under -1 dB."><input type="checkbox" checked={mixOn} disabled={busy} onChange={(e) => setMixOn(e.target.checked)} /> Mix pass: stage seating, clean lows, air on top, phone bass, -14 LUFS</label>
    </>}
    {settings && <details className="music-sound notes-settings"><summary><LineIcon name="arrow" size={13} />Musical settings <small>{settingsLine(settings)}</small></summary>
      <div className="music-two"><label className="music-field"><span>Key</span><Picklist value={settings.key} disabled={busy} onChange={(e) => change({ key: e.target.value })}>{MUSIC_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}</Picklist></label>
        <label className="music-field"><span>Tempo (BPM)</span><input type="number" min={40} max={200} value={settings.bpm} disabled={busy} onChange={(e) => change({ bpm: e.target.value })} /></label></div>
      <div className="music-two"><label className="music-field"><span>Notes</span><Picklist value={settings.articulation} disabled={busy} onChange={(e) => change({ articulation: e.target.value })}>{ARTICULATIONS.map((a) => <option key={a} value={a}>{a}</option>)}</Picklist></label>
        <label className="music-field"><span>Loudness</span><Picklist value={settings.dynamics} disabled={busy} onChange={(e) => change({ dynamics: e.target.value })}>{DYNAMICS.map((d) => <option key={d} value={d}>{d}</option>)}</Picklist></label></div>
      <p className="hint">{MOODS.find((m) => m.id === mood)?.source === 'moods.md' ? 'From the measured mood cues in music-skill (minor or major, tempo, note length, loudness).' : 'A starting point; change anything.'}</p>
    </details>}
    <label className="music-field"><span>Describe the music</span>
      <textarea rows={3} maxLength={600} value={describe} disabled={busy} placeholder="e.g. a girl waits at the station in the rain, violin and piano, builds to hope at the end" onChange={(e) => setDescribe(e.target.value)} /></label>
    <div className="music-two"><label className="music-field"><span>Style</span><Picklist value={style} disabled={busy} onChange={(e) => setStyle(e.target.value)}>{STYLES.map((st) => <option key={st.id} value={st.id}>{st.label}</option>)}</Picklist></label>
      <label className="music-field music-secs"><span>Length (seconds)</span><input type="number" min={NOTES_SHORTEST} max={LONGEST} value={seconds} disabled={busy} onChange={(e) => setSeconds(e.target.value)} /></label></div>
    <details className="music-sound notes-cues"><summary><LineIcon name="arrow" size={13} />Score to picture <small>{cueInfo}</small></summary>
      <p className="hint">One event a line with its exact second, from the video or the narration: each part of the music then ends exactly on the next event. Set Length to the video's length.</p>
      <label className="music-field"><span>Cue sheet</span><textarea rows={5} maxLength={3000} value={cues} disabled={busy} placeholder={'0:00 title, quiet start\n0:06.5 the turn: strings enter\n0:22 reveal: music drops to one note\n0:43 logo and Subscribe: fullest, held chord'} onChange={(e) => setCues(e.target.value)} /></label>
      <label className="narrate-check"><input type="checkbox" checked={underVoice} disabled={busy} onChange={(e) => setUnderVoice(e.target.checked)} /> A voice speaks over it (held notes under the words, melody in the pauses)</label>
    </details>
    <MusicNotesSetup desktop={desktop} status={status} onStatus={setStatus} busy={busy} setBusy={setBusy} />
    {status?.ready && <>
      <MusicInstruments desktop={desktop} busy={busy} setBusy={setBusy} />
      <label className="music-field"><span>Who writes the notes</span>
        <Picklist value={MOTION_WRITERS.some((w) => w.value === writer) ? writer : OTHER} disabled={busy} onChange={(e) => setWriter(e.target.value)}>
          {MOTION_WRITERS.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
          <option value={OTHER}>Another model…</option>
        </Picklist></label>
      {(writer === OTHER || /:YOUR_/.test(writer)) && <label className="music-field"><span>Model (company:model)</span>
        <input value={customWriter} disabled={busy} placeholder={/:YOUR_/.test(writer) ? `${writer.split(':')[0]}:model-name` : 'e.g. openrouter:moonshotai/kimi-k3.1-pro or ollama:qwen3.5:9b'} onChange={(e) => setCustomWriter(e.target.value)} /></label>}
      <p className="hint">{notesCostText(writerValue, seconds)} The writer composes, music-skill checks and plays a draft, and the review goes back to the writer: at most {NOTES_ROUNDS} rounds. You get an MP3, a WAV, and one MIDI and one WAV stem per instrument for FL Studio.</p>
      <div className="music-actions"><button className="primary" disabled={busy || !canMake} onClick={make}><LineIcon name="play" size={14} />{playing ? 'Making…' : 'Make music'}</button>
        <button disabled={busy} onClick={playSong} title="For a song.json written with music-skill elsewhere, for example by Claude Code or Codex">Play a song.json…</button>
        {playing && <button onClick={stopAll}>Stop</button>}</div>
    </>}
    {(rounds.length > 0 || (message && playing)) && <div className="movie-message music-status notes-rounds" role="status">
      {playing && writerValue && <small>Writer: {writerValue}</small>}
      {rounds.map((r) => <div key={r.round} className={r.valid ? 'ok' : 'bad'}>{roundLine(r)}</div>)}
      {message && playing && <div><span className="music-spinner" aria-hidden="true" />{message}</div>}
    </div>}
    {error && <p className="movie-message" role="alert">{error}</p>}
    {made && <div className="music-cue notes-made">
      <div className="music-cue-top"><span className="music-cue-title"><b>{made.folder.split(/[\\/]/).pop()}</b><small>{[`${made.parts.length} part${made.parts.length === 1 ? '' : 's'}`, made.failed.length ? `failed checks: ${made.failed.join(', ')}` : 'no failed checks', made.writer ? `written by ${made.writer}, round ${made.round}${made.stop === 'success' ? '' : made.stop === 'no progress' ? ' (stopped: no more progress)' : ` (stopped after ${NOTES_ROUNDS} rounds)`}` : ''].filter(Boolean).join(' · ')}</small></span></div>
      <audio src={fileUrl(made.preview)} controls preload="none" />
      <small className="hint">MIDI: {made.parts.map((p) => `${p}.mid`).join(', ')} · stems: {made.parts.map((p) => `${p}.wav`).join(', ')}</small>
      {desktop.showFolder && <div className="music-actions"><button onClick={() => desktop.showFolder(made.folder)}>Open the folder</button></div>}
    </div>}
  </>;
}
