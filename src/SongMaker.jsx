// Sound > Music > Song (the Like the Rain recipe, Naveen 16 Nov 2026): story and feeling first, then the lyric with its
// lyric-craft checks live beside it, then two takes sung by ACE-Step on this PC and finished for FL Studio. The rules are
// in src/song-maker.mjs; the steps run in electron/song-maker.mjs.
import { useEffect, useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import Picklist from './Picklist.jsx';
import { ensureComfy } from './comfy-start.mjs';
import { COMFY_URL } from './picture-edit.mjs';
import { MUSIC_KEYS } from './music-options.mjs';
import { RAGAS, ragasFor } from './ragas.mjs';
import { DEFAULT_SONG_STYLE, SONG_LANGUAGES, SONG_LENGTH, SONG_LONGEST, SONG_SEEDS, SONG_SHORTEST, lyricChecks } from './song-maker.mjs';
import { plainError } from './plain-error.mjs';
import BrainCueBar, { useBrainToggle } from './BrainCueBar.jsx';
import { brainItemsFor } from './brain-recall.mjs';
import { brainPromptLine } from './project-brain.mjs';

const clean = (e) => plainError(e?.message || e);
const DEFAULT_TAKE_SEEDS = [...SONG_SEEDS, 17, 63];
const seedList = (text) => String(text).split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 0);

export default function SongMaker({ desktop, busy, setBusy, onLibrary, onMessage, onError }) {
  const [title, setTitle] = useState('');
  const [story, setStory] = useState('');
  const [emotion, setEmotion] = useState('');
  const [peak, setPeak] = useState('');
  const [style, setStyle] = useState(DEFAULT_SONG_STYLE);
  const [language, setLanguage] = useState('en');
  const [bpm, setBpm] = useState(98);
  const [key, setKey] = useState('D minor');
  const [seconds, setSeconds] = useState(SONG_LENGTH);
  const [lyrics, setLyrics] = useState('');
  const [seeds, setSeeds] = useState(SONG_SEEDS.join(', '));
  const [raga, setRaga] = useState('');
  const [useBrain, setUseBrain] = useBrainToggle('music');
  const suited = ragasFor(emotion);
  const [ready, setReady] = useState(null);
  useEffect(() => { let live = true; desktop.songReady?.().then((r) => live && setReady(r)).catch(() => {}); return () => { live = false; }; }, [desktop]);

  const checks = useMemo(() => lyricChecks(lyrics, { title, language }), [lyrics, title, language]);
  const takes = seedList(seeds).slice(0, 4);
  const canMake = !busy && title.trim() && lyrics.trim().split(/\s+/).length >= 20 && takes.length > 0 && Number(seconds) >= SONG_SHORTEST && Number(seconds) <= SONG_LONGEST;

  const make = async () => {
    if (!canMake) return;
    setBusy(true); onError(''); onMessage('Getting ComfyUI ready…');
    try {
      const issue = await ensureComfy(desktop, [{ data: { execution: { url: COMFY_URL + '/prompt' } } }], { onWait: (text) => onMessage(text) });
      if (issue) throw new Error(issue);
      let finalStyle = style;
      if (useBrain) {
        const remembered = await brainItemsFor(desktop, 'music', `${title} ${story} ${style}`);
        const line = brainPromptLine(remembered, 'Style');
        if (line) finalStyle = `${style.trim()} ${line}`.trim();
      }
      const result = await desktop.songMake({ title, story, emotion, peak, style: finalStyle, language, bpm: Number(bpm), key, seconds: Number(seconds), lyrics, seeds: takes, raga });
      if (result?.library) onLibrary(result.library);
    } catch (e) { onError(clean(e)); onMessage(''); }
    finally { setBusy(false); }
  };

  const passed = checks.checks.filter((c) => !c.ask && c.ok).length;
  const counted = checks.checks.filter((c) => !c.ask).length;
  const minutes = Math.max(1, Math.round(takes.length * (ready?.stems === false ? 1 : 2.5)));
  const setTakeCount = (count) => {
    const n = Math.max(1, Math.min(4, Number(count) || 2));
    setSeeds(DEFAULT_TAKE_SEEDS.slice(0, n).join(', '));
  };
  return <div className="song-maker">
    <p className="song-intro">How it works: story and feeling first, a lyric that passes the checks, then one or more takes mastered and ready for video or a music program.</p>
    <section className="song-step" aria-labelledby="song-step-1">
      <h3 id="song-step-1"><span className="song-step-n" aria-hidden="true">1</span>The story</h3>
      <div className="music-two">
        <label className="music-field"><span>Title (2 to 4 words)</span><input maxLength={60} value={title} disabled={busy} placeholder="e.g. Walking Home Slow" onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="music-field"><span>Sung in</span><Picklist value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value)}>{SONG_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</Picklist></label>
      </div>
      <label className="music-field"><span>Story: who sings to whom, where, what happened, how it ends</span>
        <textarea rows={2} maxLength={600} value={story} disabled={busy} placeholder="e.g. She waits by a rainy window for him to come back from the city; he knocks at the end." onChange={(e) => setStory(e.target.value)} /></label>
      <div className="music-two">
        <label className="music-field"><span>The one feeling</span><input maxLength={120} value={emotion} disabled={busy} placeholder="e.g. bittersweet longing turning to hope" onChange={(e) => setEmotion(e.target.value)} /></label>
        <label className="music-field"><span>Where it peaks</span><input maxLength={60} value={peak} disabled={busy} placeholder="e.g. the last chorus" onChange={(e) => setPeak(e.target.value)} /></label>
      </div>
    </section>
    <section className="song-step" aria-labelledby="song-step-2">
      <h3 id="song-step-2"><span className="song-step-n" aria-hidden="true">2</span>The lyric{lyrics.trim() && <small className={`song-score${checks.passed ? ' ok' : ''}`}>{passed} of {counted} checks pass</small>}</h3>
      <label className="music-field"><span>Lyrics, with [verse], [chorus], [post-chorus] and [bridge] tags</span>
        <textarea className="song-lyrics" rows={12} maxLength={4000} value={lyrics} disabled={busy} placeholder={'[verse]\n…\n[pre-chorus]\n…\n[chorus]\n…\n[post-chorus]\n…\n[bridge]\n…'} onChange={(e) => setLyrics(e.target.value)} /></label>
      {lyrics.trim() ? <div className="song-checks-box">
        <ul className="song-checks" aria-label="Lyric checks">
          {checks.checks.map((c) => <li key={c.id} className={c.ask ? 'ask' : c.ok ? 'ok' : 'no'}><span className="song-mark" aria-hidden="true">{c.ask ? '!' : c.ok ? '✓' : '•'}</span><span>{c.text}</span></li>)}
        </ul>
        <p className="hint">{checks.passed ? 'Everything a program can check passes. The images, the turn and how it sings are for your ear.' : 'Fix what is marked, or make it anyway: these are guides, not locks.'}</p>
      </div> : <p className="hint">Checks appear here as you write: the chorus, the title, a post-chorus hook, a bridge, clichés and line length.</p>}
    </section>
    <section className="song-step" aria-labelledby="song-step-3">
      <h3 id="song-step-3"><span className="song-step-n" aria-hidden="true">3</span>Sound and takes</h3>
      <label className="music-field"><span>Sound (style words for the singer and the band)</span><textarea rows={2} maxLength={500} value={style} disabled={busy} onChange={(e) => setStyle(e.target.value)} /></label>
      <div className="music-three">
        <label className="music-field"><span>Speed (BPM)</span><input type="number" min={40} max={200} value={bpm} disabled={busy} onChange={(e) => setBpm(e.target.value)} /></label>
        <label className="music-field"><span>Key</span><Picklist value={key} disabled={busy} onChange={(e) => setKey(e.target.value)}>{MUSIC_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}</Picklist></label>
        <label className="music-field"><span>Length (seconds)</span><input type="number" min={SONG_SHORTEST} max={SONG_LONGEST} value={seconds} disabled={busy} onChange={(e) => setSeconds(e.target.value)} /></label>
      </div>
      <div className="music-two">
        <label className="music-field"><span>Raga colour (optional, from the feeling)</span><Picklist value={raga || 'none'} disabled={busy} onChange={(e) => setRaga(e.target.value === 'none' ? '' : e.target.value)}>
          <option value="none">No raga</option>
          {suited.map((r) => <option key={r.id} value={r.id}>{r.name} · suits this feeling</option>)}
          {Object.values(RAGAS).filter((r) => !suited.some((s) => s.id === r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Picklist></label>
        <label className="music-field"><span>How many takes</span><Picklist value={String(Math.max(1, Math.min(4, takes.length || 2)))} disabled={busy} onChange={(e) => setTakeCount(e.target.value)}>
          <option value="1">1 take (fastest)</option>
          <option value="2">2 takes (recommended)</option>
          <option value="3">3 takes</option>
          <option value="4">4 takes</option>
        </Picklist></label>
      </div>
      <details className="song-advanced">
        <summary>Advanced · custom take numbers (seeds)</summary>
        <label className="music-field"><span>Take variation numbers (up to 4)</span><input value={seeds} disabled={busy} onChange={(e) => setSeeds(e.target.value)} /></label>
        <p className="hint">Each number produces a different musical arrangement. Up to 4 takes.</p>
      </details>
      <BrainCueBar desktop={desktop} area="music" about={`${title} ${story} ${style}`} enabled={useBrain} onToggle={setUseBrain} />
    </section>
    {ready && !ready.stems && <p className="song-no-stems" role="note">Without local stem-splitting tools on this PC the songs are still mastered, but the intro is not trimmed and there are no separate stems or MIDI. {ready.problem}</p>}
    <div className="song-make">
      <button className="primary" disabled={!canMake} onClick={make}><LineIcon name="play" size={14} />{busy ? 'Making…' : `Make ${takes.length || ''} take${takes.length === 1 ? '' : 's'}`}</button>
      <small>About {minutes} min on this PC · 48 kHz WAV, FLAC, stems and MIDI for your music program</small>
    </div>
  </div>;
}
