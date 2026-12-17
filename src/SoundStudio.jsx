import './film-board.css';
// The Sound page's Music and Voice tabs (Naveen, 11 Nov 2026): make music or a spoken voice on its own, with no film
// open, the way Image & Video makes pictures. Any model: ACE-Step or Chatterbox on this PC, or an online model with its
// key in Plugins (the same choices as Motion Short). Everything made is listed beside the form, newest first.
import { useCallback, useEffect, useRef, useState } from 'react';
import { fileUrl } from './MediaPreview.jsx';
import LineIcon from './LineIcon.jsx';
import Picklist from './Picklist.jsx';
import { comfyGate, ensureComfy } from './comfy-start.mjs';
import { COMFY_URL } from './picture-edit.mjs';
import { MUSIC_CHOICES, VOICE_CHOICES, parseMusic, parseVoice, soundCostText } from './motion-sound.mjs';
import { LONGEST, MUSIC_KEYS, SHORTEST } from './music-options.mjs';
import { NOTES_CHOICE, NOTES_LABEL, isNotes } from './music-notes.mjs';
import MusicNotes from './MusicNotes.jsx';
import NarrateScript from './NarrateScript.jsx';
import SongMaker from './SongMaker.jsx';
import { VERDICTS, shareWords } from './song-maker.mjs';
import { plainError } from './plain-error.mjs';
import BrainCueBar, { useBrainToggle } from './BrainCueBar.jsx';
import { brainItemsFor } from './brain-recall.mjs';
import { brainPromptLine } from './project-brain.mjs';

const clean = (e) => plainError(e?.message || e);
const length = (s) => (!s ? '' : s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`);
const OTHER = 'other';
// Motion Short's "no voice" and "made in code" choices mean nothing here.
// "Write the notes" (issue #97): a writer model writes every note and music-skill plays them on the CPU. Second, after ACE-Step.
const MUSIC_MODELS = MUSIC_CHOICES.filter((c) => c.value).flatMap((c, i) => (i === 0 ? [c, { value: NOTES_CHOICE, label: NOTES_LABEL }] : [c]));
const VOICE_MODELS = VOICE_CHOICES.filter((c) => c.value);
const valid = (parse, value) => { try { return !!parse(value); } catch { return false; } };

export default function SoundStudio({ desktop, kind = 'music' }) {
  const voice = kind === 'voice';
  const models = voice ? VOICE_MODELS : MUSIC_MODELS;
  const [library, setLibrary] = useState(null);
  const [pick, setPick] = useState(models[voice ? models.length - 1 : 0].value); // this PC first: free
  const [custom, setCustom] = useState('');
  const [words, setWords] = useState('');
  const [name, setName] = useState('');
  const [seconds, setSeconds] = useState(30);
  const [bpm, setBpm] = useState(90);
  const [key, setKey] = useState('C major');
  const [lyrics, setLyrics] = useState('');
  const [busy, setBusy] = useState(false);
  // Voice has two ways in (issue #181): speak one line with any voice model, or narrate a script with a saved narrator.
  const [mode, setMode] = useState('line');
  const script = voice && mode === 'script';
  // Music has two ways in with ACE-Step on this PC: music from a description, or a whole sung Song (the Like the Rain recipe).
  const [musicMode, setMusicMode] = useState('music');
  const [useBrain, setUseBrain] = useBrainToggle(voice ? 'all' : 'music');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const refresh = useCallback(async () => { try { const next = await desktop.soundLibrary(); if (alive.current) setLibrary(next); } catch (e) { setError(clean(e)); } }, [desktop]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => desktop.onSoundMake?.((update) => { if (alive.current && update?.text) setMessage(update.text); if (alive.current && update?.refresh) refresh(); }), [desktop, refresh]);

  const choice = pick === OTHER ? custom.trim() : pick;
  const notes = !voice && isNotes(choice);
  const parse = voice ? parseVoice : parseMusic;
  const local = voice ? /^chatterbox:/.test(choice) : /^ace-step:/.test(choice);
  const song = !voice && local && musicMode === 'song' && !!desktop.songMake;
  const ready = valid(parse, choice) && words.trim() && (voice || (Number(seconds) >= SHORTEST && Number(seconds) <= LONGEST));
  const cost = valid(parse, choice) ? soundCostText(voice ? choice : '', voice ? '' : choice, voice ? Math.max(5, words.length / 14) : seconds) : '';

  const make = async () => {
    if (busy || !ready) return;
    setBusy(true); setError(''); setMessage('');
    try {
      if (!voice && local) {
        setMessage('Getting ComfyUI ready…');
        // Bug hunt 25 Nov 2026: with ComfyUI neither running nor set up, this said only "fetch failed".
        const gate = await comfyGate(desktop);
        if (!gate.ok) throw new Error(gate.problem);
        const issue = await ensureComfy(desktop, [{ data: { execution: { url: COMFY_URL + '/prompt' } } }], { onWait: (text) => alive.current && setMessage(text) });
        if (issue) throw new Error(issue);
      }
      let finalPrompt = words;
      if (!voice && useBrain) {
        const remembered = await brainItemsFor(desktop, 'music', words);
        const line = brainPromptLine(remembered, 'Style');
        if (line) finalPrompt = `${words.trim()} ${line}`.trim();
      }
      const result = await desktop.soundMake(voice ? { kind, choice, text: words, name }
        : { kind, choice, prompt: finalPrompt, name, seconds: Number(seconds), bpm: Number(bpm), key, lyrics });
      if (alive.current && result?.library) setLibrary(result.library);
    } catch (e) { if (alive.current) { setError(clean(e)); setMessage(''); } }
    finally { if (alive.current) setBusy(false); }
  };
  const judge = async (item, verdict) => { try { const next = await desktop.soundVerdict({ id: item.id, verdict: item.verdict === verdict ? '' : verdict }); if (alive.current && next) setLibrary(next); } catch (e) { setError(clean(e)); } };
  const chooseFolder = async () => { try { const next = await desktop.soundFolderChoose(); if (next) setLibrary(next); } catch (e) { setError(clean(e)); } };

  if (!desktop?.soundMake) return <main className="movie-content"><section className="movie-card"><h2>{voice ? 'Voice' : 'Music'}</h2><p>Open the desktop app to make {voice ? 'voices' : 'music'}.</p></section></main>;
  const items = (library?.items || []).filter((item) => item.kind === kind && !item.missing).reverse();
  return <main className="movie-content film-music music-v2 sound-studio">
    <section className="music-hero">
      <div><span className="story-kicker">{voice ? 'Voice' : 'Music'}</span><h2>{voice ? 'Type words and hear them spoken' : 'Make music from a description'}</h2>
        <p>{voice ? 'For a voiceover, a narration or a quick test of a line. Make it free on this PC, or use an online voice with its key in Plugins. Narrate a script keeps one saved voice for a whole story, in English or Telugu.'
          : 'For a song idea, a backing track or a mood. Make it free on this PC, write it as notes you can change in a music program (Write the notes), or use an online music model with its key in Plugins. No film needed.'}</p></div>
    </section>
    {error && <p className="movie-message" role="alert">{error}</p>}
    {message && !notes && <p className="movie-message music-status" role="status">{busy && <span className="music-spinner" aria-hidden="true" />}{message}{busy && desktop.soundStop && <button onClick={() => desktop.soundStop()}>Stop</button>}</p>}
    <div className={`music-layout${song ? ' song-wide' : ''}`}>
      <section className="music-card music-make">
        {voice && desktop.narrate && <div className="narrate-modes" role="group" aria-label="What to make">
          {[['line', 'Speak a line'], ['script', 'Narrate a script']].map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id}
            className={mode === id ? 'active' : ''} disabled={busy} onClick={() => { setMode(id); setMessage(''); setError(''); }}>{label}</button>)}
        </div>}
        {script ? <NarrateScript desktop={desktop} busy={busy} setBusy={setBusy} onLibrary={setLibrary} onMessage={setMessage} onError={setError} /> : <>
        <label className="music-field"><span>{voice ? 'Voice model' : 'Music model'}</span>
          <Picklist value={pick} disabled={busy} onChange={(e) => { setPick(e.target.value); setMessage(''); setError(''); }}>
            {models.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            <option value={OTHER}>Another model…</option>
          </Picklist></label>
        {pick === OTHER && <label className="music-field"><span>{voice ? 'Voice (company:model:voice)' : 'Music model (company:model)'}</span>
          <input value={custom} disabled={busy} placeholder={voice ? 'e.g. elevenlabs:eleven_multilingual_v2:your-voice-id' : 'e.g. replicate:owner/model'} onChange={(e) => setCustom(e.target.value)} /></label>}
        {!voice && local && desktop.songMake && <div className="narrate-modes" role="group" aria-label="What to make">
          {[['music', 'Music from a description'], ['song', 'Song with lyrics']].map(([id, label]) => <button key={id} type="button" aria-pressed={musicMode === id}
            className={musicMode === id ? 'active' : ''} disabled={busy} onClick={() => { setMusicMode(id); setMessage(''); setError(''); }}>{label}</button>)}
        </div>}
        {song ? <SongMaker desktop={desktop} busy={busy} setBusy={setBusy} onLibrary={setLibrary} onMessage={setMessage} onError={setError} /> : notes ? <MusicNotes desktop={desktop} busy={busy} setBusy={setBusy} onLibrary={setLibrary} /> : <>
        <label className="music-field"><span>{voice ? 'Words to speak' : 'Describe the music'}</span>
          <textarea rows={voice ? 4 : 3} maxLength={voice ? 3000 : 600} value={words} disabled={busy}
            placeholder={voice ? 'e.g. Every light in the city went out, except one.' : 'e.g. warm acoustic guitar and soft violin, slow, hopeful, instrumental'} onChange={(e) => setWords(e.target.value)} /></label>
        <div className="music-two"><label className="music-field"><span>Name (optional)</span><input maxLength={80} value={name} disabled={busy} placeholder={voice ? 'e.g. Opening line' : 'e.g. Rain theme'} onChange={(e) => setName(e.target.value)} /></label>
          {!voice && <label className="music-field music-secs"><span>Length (seconds)</span><input type="number" min={SHORTEST} max={LONGEST} value={seconds} disabled={busy} onChange={(e) => setSeconds(e.target.value)} /></label>}</div>
        {!voice && local && <details className="music-sound"><summary><LineIcon name="arrow" size={13} />Speed, key and lyrics <small>{bpm} BPM · {key}{lyrics.trim() ? ' · with lyrics' : ' · instrumental'}</small></summary>
          <div className="music-two"><label className="music-field"><span>Speed (BPM)</span><input type="number" min={40} max={200} value={bpm} disabled={busy} onChange={(e) => setBpm(e.target.value)} /></label>
            <label className="music-field"><span>Key</span><Picklist value={key} disabled={busy} onChange={(e) => setKey(e.target.value)}>{MUSIC_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}</Picklist></label></div>
          <label className="music-field"><span>Lyrics (empty for instrumental)</span><textarea rows={4} maxLength={4000} value={lyrics} disabled={busy} placeholder={'[verse]\n…\n[chorus]\n…'} onChange={(e) => setLyrics(e.target.value)} /></label>
        </details>}
        <p className="hint music-length">{voice ? '' : `Between ${SHORTEST} s and ${LONGEST / 60} min. `}{cost}</p>
        {!voice && <BrainCueBar desktop={desktop} area="music" about={words} enabled={useBrain} onToggle={setUseBrain} />}
        <div className="music-actions"><button className="primary" disabled={busy || !ready} onClick={make}><LineIcon name="play" size={14} />{busy ? 'Making…' : voice ? 'Speak it' : 'Make music'}</button></div>
        </>}
        </>}
      </section>
      <section className="music-card music-list">
        <div className="music-list-head"><b>{voice ? 'Your voices' : 'Your music'}</b></div>
        {items.length ? <div className="music-cues">{items.map((item) => <div key={item.id} className={`music-cue${item.song ? ' song-take' : ''}${item.verdict ? ` judged-${item.verdict}` : ''}`}>
          <div className="music-cue-top">{item.song && <span className="song-take-badge" aria-hidden="true">{item.song.take}</span>}<span className="music-cue-title"><b>{item.song ? item.song.title : item.name}</b><small>{(item.song ? [`Take ${item.song.take}`, `seed ${item.seed}`, length(item.seconds), item.song.language && item.song.language !== 'en' ? item.song.language.toUpperCase() : ''] : [item.mood, length(item.seconds), item.model]).filter(Boolean).join(' · ')}</small></span>
            {item.folder && desktop.showFolder && <button className="music-cue-open" onClick={() => desktop.showFolder(item.folder)}>Open the folder</button>}</div>
          <audio src={fileUrl(item.file)} controls preload="none" />
          {item.song?.share > 0 && <div className="song-meter" title="How much of the song the lead vocal sits in front of the mix. The highlighted band marks a clear vocal balance (55 to 75%).">
            <div className="song-meter-bar" aria-hidden="true"><span className="song-meter-band" /><span className="song-meter-mark" style={{ left: `${Math.min(100, Math.round(item.song.share * 100))}%` }} /></div>
            <small>{shareWords(item.song.share)}</small></div>}
          {item.song && <div className="song-chips">{[item.song.voiceAt > 0 ? `Voice from ${item.song.voiceAt} s` : '', item.song.lufs !== null && item.song.lufs !== undefined ? `${item.song.lufs} LUFS` : '', `${item.bpm} BPM · ${item.key}`,
            item.parts?.length ? `${item.parts.filter((p) => /\.wav$/i.test(p)).length} stems · ${item.parts.filter((p) => /\.mid$/i.test(p)).length} MIDI` : 'No stems'].filter(Boolean).map((chip) => <span key={chip}>{chip}</span>)}</div>}
          {!item.song && item.parts?.length > 0 && <small className="hint">Notes and separate parts ready to open in your music program: {item.parts.join(', ')}. See the guide file in the folder for import steps.</small>}
          {desktop.soundVerdict && <div className="sound-verdict" role="group" aria-label={`Your verdict on ${item.name}`}>
            {VERDICTS.map((v) => <button key={v.id} type="button" aria-pressed={item.verdict === v.id} className={item.verdict === v.id ? 'active' : ''} onClick={() => judge(item, v.id)}>{v.label}</button>)}
          </div>}</div>)}</div>
          : <div className="music-empty"><LineIcon name={voice ? 'people' : 'music'} size={22} /><b>Nothing here yet</b><small>{voice ? 'Press Speak it to make the first one.' : 'Press Make music to make the first piece.'}</small></div>}
        <div className="music-foot"><small className="hint" title={library?.folder}>Saved in {library?.folder || '…'}</small>
          <button disabled={busy} onClick={chooseFolder}>Change folder</button>
          {library?.folder && desktop.showFolder && <button onClick={() => desktop.showFolder(library.folder)}>Open the folder</button>}</div>
      </section>
    </div>
  </main>;
}
