// The Music tab in Films: music for the whole film, one scene, or from a description, made on this PC with ACE-Step 1.5 Turbo in ComfyUI.
// One form with a 'Music for' pick list (0.6.68), and the pieces made for that choice beside it.
// The chosen file is what Finish the film starts with, and it drops under speech there.
// #166 part C: the film's cue list. Any piece can be placed at a shot or a time on the Score or Songs lane, and Make a
// cut from the film (Editor) puts every one there.
import { useCallback, useEffect, useRef, useState } from 'react';
import { fileUrl } from './MediaPreview.jsx';
import LineIcon from './LineIcon.jsx';
import Picklist from './Picklist.jsx';
import { ensureComfy } from './comfy-start.mjs';
import { COMFY_URL } from './picture-edit.mjs';
import { DEFAULT_STYLE, LONGEST, MUSIC_KEYS, SHORTEST } from './music-options.mjs';
import { plainError } from './plain-error.mjs';
import BrainCueBar, { useBrainToggle } from './BrainCueBar.jsx';
import { brainItemsFor } from './brain-recall.mjs';
import { brainPromptLine } from './project-brain.mjs';
import {
  CUE_LEAD_SECONDS,
  OUTRO_HOLD_SECONDS,
  PAD_STYLES,
  TOUCH_INSTRUMENTS,
  TOUCH_INSTRUMENT_IDS,
  UNDER_NARRATION_PRESETS,
  UNDER_NARRATION_PRESET_IDS,
  buildCuesFromPreset,
  parseCueFlags,
} from './under-narration-score.mjs';
import './multilang-codeshorts.css';

const clean = (e) => plainError(e?.message || e);
const length = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`);
const fit = (s) => Math.min(LONGEST, Math.max(SHORTEST, Math.round(s)));
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const LANE_WORDS = { sound: 'Score', songs: 'Songs' };

// Cues at a time sort by that time; cues at a shot after them, by shot number.
const placeOrder = (cue) => (cue.shot !== undefined ? 1e6 + (parseFloat(cue.shot) || 0) : Number(cue.time) || 0);

export default function FilmMusic({ desktop, onGo }) {
  const [plan, setPlan] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [style, setStyle] = useState(DEFAULT_STYLE);
  const [bpm, setBpm] = useState(80);
  const [key, setKey] = useState('E minor');
  const [moods, setMoods] = useState({});
  const [target, setTarget] = useState('film');
  const [freeName, setFreeName] = useState('');
  const [freeSeconds, setFreeSeconds] = useState(60);
  const [showAll, setShowAll] = useState(false);
  const [useBrain, setUseBrain] = useBrainToggle('music');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const alive = useRef(true);
  const placeBox = useRef(null); // the 'Put in the film's cues' choice: a native modal <dialog>
  const [placing, setPlacing] = useState(null); // { cue, lane, where: 'shot' | 'time', shot, time }
  // Phase 3 (0.6.293): Under-Narration Score preset picker & per-sentence cue table
  const [scorePreset, setScorePreset] = useState('science-wonder');
  const [scoreSpec, setScoreSpec] = useState(() => buildCuesFromPreset('science-wonder', 8));
  const [scoreTimingsPath, setScoreTimingsPath] = useState('');
  const [scoreBusy, setScoreBusy] = useState('');
  const [scoreResult, setScoreResult] = useState(null);
  const [scoreError, setScoreError] = useState('');
  const selectScorePreset = (presetId) => {
    setScorePreset(presetId);
    const count = Math.max(4, scoreSpec?.cues?.length || 8);
    setScoreSpec(buildCuesFromPreset(presetId, count));
    setScoreError('');
  };
  const updateScoreCue = (idx, patch) => {
    setScoreSpec((prev) => ({
      ...prev,
      cues: (prev?.cues || []).map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }));
  };
  const addScoreCue = () => {
    setScoreSpec((prev) => {
      const cues = prev?.cues || [];
      const last = cues.at(-1) || { chord: 'D', intensity: 0.4, flags: '' };
      return {
        ...prev,
        cues: [...cues, { line: cues.length + 1, label: `line ${cues.length + 1}`, chord: last.chord, intensity: last.intensity, flags: '' }],
      };
    });
  };
  const removeScoreCue = (idx) => {
    setScoreSpec((prev) => {
      const next = (prev?.cues || []).filter((_, i) => i !== idx).map((c, i) => ({ ...c, line: i + 1 }));
      return { ...prev, cues: next };
    });
  };
  const buildUnderNarration = async (dryRun = false) => {
    if (scoreBusy || !desktop?.musicUnderNarrationBuild) return;
    setScoreBusy(dryRun ? 'validate' : 'render');
    setScoreError('');
    try {
      const res = await desktop.musicUnderNarrationBuild({
        preset: scorePreset,
        title: scoreSpec.title || `${UNDER_NARRATION_PRESETS[scorePreset]?.label || 'Under-Narration'} Score`,
        bpm: Number(scoreSpec.bpm) || 62,
        touch: scoreSpec.touch || 'celesta',
        touch2: scoreSpec.touch2 || '',
        pad: scoreSpec.pad || 'strings',
        logoChord: scoreSpec.logoChord || 'Dadd9',
        seed: Number(scoreSpec.seed) || 2726,
        brief: scoreSpec.brief || '',
        cues: (scoreSpec.cues || []).map((c, i) => ({
          line: i + 1,
          label: String(c.label || `line ${i + 1}`),
          chord: String(c.chord || 'Dm').trim(),
          intensity: Math.max(0, Math.min(1, Number.isFinite(Number(c.intensity)) ? Number(c.intensity) : 0.35)),
          flags: String(c.flags || '').trim(),
        })),
        ...(scoreTimingsPath.trim() ? { timingsPath: scoreTimingsPath.trim() } : {}),
        dryRun,
      });
      if (!alive.current) return;
      setScoreResult(res || null);
      setMessage(dryRun ? `Validated under-narration score (${res?.cueCount ?? scoreSpec.cues.length} cues).` : `Built under-narration score and promoted music/master.wav.`);
      if (!dryRun) await refresh();
    } catch (e) {
      if (alive.current) setScoreError(clean(e));
    } finally {
      if (alive.current) setScoreBusy('');
    }
  };
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const refresh = useCallback(async () => {
    try { const next = await desktop.filmMusicPlan(); if (!alive.current) return; setPlan(next); if (next?.style) setStyle(next.style); } catch (e) { setError(clean(e)); }
    finally { if (alive.current) setLoaded(true); }
  }, [desktop]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => desktop.onFilmMusic?.((update) => { if (!alive.current) return; if (update?.refresh) refresh(); if (update?.text) setMessage(update.text); }), [desktop, refresh]);

  const make = async (target, seconds, mood = '', name = '') => {
    if (busy) return;
    setBusy(target); setError(''); setMessage('Getting ComfyUI ready…'); setShowAll(false);
    try {
      const issue = await ensureComfy(desktop, [{ data: { execution: { url: COMFY_URL + '/prompt' } } }], { onWait: (text) => alive.current && setMessage(text) });
      if (issue) throw new Error(issue);
      let words = [style.trim() || DEFAULT_STYLE, mood.trim()].filter(Boolean).join(', ');
      if (useBrain) {
        const remembered = await brainItemsFor(desktop, 'music', words);
        const line = brainPromptLine(remembered, 'Style');
        if (line) words = `${words}. ${line}`;
      }
      const result = await desktop.filmMusicMake({ target, seconds: fit(seconds), style: words, bpm: Number(bpm), key, name });
      if (result?.stopped) setMessage('Stopped.');
      await refresh();
    } catch (e) { setError(clean(e)); setMessage(''); }
    finally { if (alive.current) setBusy(''); }
  };
  const join = async () => {
    setBusy('join'); setError(''); setMessage('Joining the scene music…');
    try {
      const done = await desktop.filmMusicJoin();
      setMessage(`Joined into one ${length(done.seconds)} track, and set for Finish the film.${done.silent.length ? ` No music yet in scene ${done.silent.join(', ')}, so those parts are quiet.` : ''}`);
      await refresh();
    } catch (e) { setError(clean(e)); setMessage(''); }
    finally { setBusy(''); }
  };
  const choose = async (file) => { try { await desktop.filmMusicChoose(file); await refresh(); } catch (e) { setError(clean(e)); } };
  // A scene's cue starts at the first shot of that scene; anything else at the start of the film.
  const askPlace = (cue) => {
    const first = plan.shots.find((sh) => sh.scene === String(cue.target));
    setPlacing({ cue, lane: /song/i.test(cue.title || '') ? 'songs' : 'sound', where: first ? 'shot' : 'time', shot: first?.number || plan.shots[0]?.number || '', time: 0 });
    placeBox.current?.showModal();
  };
  const placeIt = async () => {
    if (!placing) return;
    try {
      await desktop.filmMusicPlace({ file: placing.cue.file, lane: placing.lane, ...(placing.where === 'shot' ? { shot: placing.shot } : { time: Number(placing.time) || 0 }) });
      setMessage(`${placing.cue.title || 'The music'} is in the film's cues.`); await refresh();
    } catch (e) { setError(clean(e)); }
  };
  const unplace = async (id) => { try { await desktop.filmMusicUnplace(id); await refresh(); } catch (e) { setError(clean(e)); } };

  if (!loaded) return <main className="movie-content film-music music-v2"><div className="music-loading"><span className="music-spinner" aria-hidden="true" />Reading the film's scenes and clip lengths…</div></main>;
  if (!plan) return <main className="movie-content"><section className="movie-card"><h2>Music</h2><p>Open a film in Storyboard first, then come back here to make its music.</p><button className="primary" onClick={() => onGo?.('board')}>Go to Storyboard</button></section></main>;

  const cuesFor = (t) => plan.cues.filter((c) => c.target === t && !c.missing).reverse();
  const chosen = plan.cues.find((c) => c.file === plan.chosen);
  const sceneCues = plan.scenes.some((s) => cuesFor(s.scene).length);
  const scene = plan.scenes.find((s) => s.scene === target);
  const free = target === 'custom';
  const seconds = free ? Number(freeSeconds) || 0 : scene ? scene.seconds : plan.seconds;
  const tooLong = !free && seconds > LONGEST;
  const forLabel = free ? 'From a description' : scene ? `Scene ${scene.scene}${scene.title ? `: ${scene.title}` : ''}` : 'Whole film';
  const list = showAll ? plan.cues.filter((c) => !c.missing).reverse() : target === 'film' ? [...cuesFor('film'), ...cuesFor('score')] : cuesFor(target);
  const makeNow = () => (free ? make('custom', seconds, moods.custom || '', freeName.trim() || (moods.custom || '').split(/[,.]/)[0].trim().slice(0, 60)) : make(target, seconds, moods[target] || ''));
  const Cue = ({ cue }) => <div className={`music-cue${cue.file === plan.chosen ? ' chosen' : ''}`}>
    <div className="music-cue-top"><span className="music-cue-title"><b>{cue.title || 'Music'}</b><small>{length(cue.seconds)}{cue.style ? ` · ${cue.style}` : ''}</small></span>
      <span className="music-cue-buttons">{desktop.filmMusicPlace && plan.shots && <button disabled={!!busy} onClick={() => askPlace(cue)} title="Place it at a shot or a time on the Score or Songs lane. A film can have many cues.">Add to cues</button>}
        {cue.file === plan.chosen ? <span className="music-chosen"><LineIcon name="check" size={13} />In the film</span> : <button disabled={!!busy} onClick={() => choose(cue.file)}>Use in the film</button>}</span></div>
    <audio src={fileUrl(cue.file)} controls preload="none" /></div>;

  return <main className="movie-content film-music music-v2">
    <section className="music-hero">
      <div><span className="story-kicker">Music</span><h2>Make music for your film</h2><p>Made on this PC with ACE-Step 1.5 Turbo. Free. A minute of music takes about 10 to 15 seconds once ComfyUI is running.</p></div>
      <div className="music-in-film"><small>In the finished film</small>{chosen ? <><b title={chosen.file}>{chosen.title}</b><button disabled={!!busy} onClick={() => choose('')}>No music</button></> : <b className="none">No music yet</b>}</div>
    </section>
    {error && <p className="movie-message" role="alert">{error}</p>}
    {message && <p className="movie-message music-status" role="status">{busy && <span className="music-spinner" aria-hidden="true" />}{message}{busy && desktop.filmSceneStop && <button onClick={() => desktop.filmSceneStop()}>Stop</button>}</p>}

    <div className="music-layout">
      <section className="music-card music-make">
        <label className="music-field"><span>Music for</span>
          <Picklist value={target} disabled={!!busy} onChange={(e) => { setTarget(e.target.value); setShowAll(false); }}>
            <option value="film">Whole film ({length(plan.seconds)})</option>
            {plan.scenes.map((sc) => <option key={sc.scene} value={sc.scene}>Scene {sc.scene}{sc.title ? `: ${sc.title}` : ''} ({length(sc.seconds)})</option>)}
            <option value="custom">From a description</option>
          </Picklist></label>
        {free && <div className="music-two"><label className="music-field"><span>Name</span><input maxLength={80} value={freeName} disabled={!!busy} placeholder="e.g. Rain theme" onChange={(e) => setFreeName(e.target.value)} /></label>
          <label className="music-field music-secs"><span>Length (seconds)</span><input type="number" min={SHORTEST} max={LONGEST} value={freeSeconds} disabled={!!busy} onChange={(e) => setFreeSeconds(e.target.value)} /></label></div>}
        <label className="music-field"><span>{free ? 'Describe the music' : 'Mood (optional)'}</span>
          <textarea rows={free ? 3 : 2} maxLength={free ? 600 : 200} value={moods[target] || ''} disabled={!!busy} placeholder={free ? 'e.g. soft piano and rain, slow, lonely, then hopeful at the end' : 'e.g. tense, building, hopeful…'} onChange={(e) => setMoods({ ...moods, [target]: e.target.value })} /></label>
        <p className="hint music-length">{free ? `Between ${SHORTEST} s and ${LONGEST / 60} min.` : scene ? `${length(scene.seconds)}${scene.fromClips < scene.shots ? ', from planned shots where there is no clip yet' : ', from the chosen clips'}.${scene.seconds > LONGEST ? ` Music stops at ${LONGEST / 60} min.` : ''}` : tooLong ? `This film is longer than ${LONGEST / 60} minutes, so make music for each scene and join it.` : `${length(plan.seconds)}, made to the film's length with a short fade.`}</p>
        <details className="music-sound"><summary><LineIcon name="arrow" size={13} />Sound for all music <small>{style.length > 46 ? `${style.slice(0, 46)}…` : style} · {bpm} BPM · {key}</small></summary>
          <label className="music-field"><span>Style and instruments</span><textarea rows={2} maxLength={600} value={style} disabled={!!busy} onChange={(e) => setStyle(e.target.value)} placeholder={DEFAULT_STYLE} /></label>
          <p className="hint">Keep "instrumental, no vocals" in the words so the music stays under the dialogue.</p>
          <div className="music-two"><label className="music-field"><span>Speed (BPM)</span><input type="number" min={40} max={200} value={bpm} disabled={!!busy} onChange={(e) => setBpm(e.target.value)} /></label>
            <label className="music-field"><span>Key</span><Picklist value={key} disabled={!!busy} onChange={(e) => setKey(e.target.value)}>{MUSIC_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}</Picklist></label></div>
        </details>
        <div className="music-actions"><button className="primary" disabled={!!busy || tooLong || (free && !(moods.custom || '').trim()) || seconds < SHORTEST} onClick={makeNow}><LineIcon name="play" size={14} />{busy && busy === (free ? 'custom' : target) ? 'Making…' : 'Make music'}</button>
          {!free && plan.scenes.length > 1 && <button disabled={!!busy || !sceneCues} title="Uses the newest piece of each scene. Scenes without music stay quiet." onClick={join}>{busy === 'join' ? 'Joining…' : 'Join scene music into one track'}</button>}</div>
        <BrainCueBar desktop={desktop} area="music" about={`${style} ${moods[target] || ''}`} enabled={useBrain} onToggle={setUseBrain} />
      </section>

      <section className="music-card music-list">
        <div className="music-list-head"><b>{showAll ? 'All music' : forLabel}</b><button className="link" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show only this choice' : `All music (${plan.cues.filter((c) => !c.missing).length})`}</button></div>
        {list.length ? <div className="music-cues">{list.map((cue) => <Cue key={cue.id} cue={cue} />)}</div> : <div className="music-empty"><LineIcon name="music" size={22} /><b>No music here yet</b><small>Press Make music to make the first piece.</small></div>}
        <div className="music-foot"><button onClick={() => onGo?.('progress')}>Go to Finish the film</button>{plan.cues.length > 0 && desktop.filmBoardOpen && <button onClick={() => desktop.filmBoardOpen(plan.cues.at(-1).file.replace(/[\\/][^\\/]+$/, ''))}>Open the music folder</button>}</div>
      </section>
    </div>
    {desktop.filmMusicPlace && plan.placed && <section className="music-card music-placed" aria-labelledby="music-placed-title">
      <div className="music-list-head"><b id="music-placed-title">The film's cues ({plan.placed.length})</b></div>
      <p className="hint">A film can have many pieces: a main theme, scene cues, songs, end credits. <b>Make a cut from the film</b> in the Editor puts each one on its lane. A cue at a shot starts with that shot and moves with it.</p>
      {plan.placed.length ? <ol className="music-placed-list">{[...plan.placed].sort((a, b) => placeOrder(a) - placeOrder(b)).map((cue) => <li key={cue.id}>
        <span className={`music-lane ${cue.lane}`}>{LANE_WORDS[cue.lane] || cue.lane}</span>
        <span className="music-cue-title"><b>{cue.title}</b><small>{cue.shot !== undefined ? `at shot ${cue.shot}` : `at ${clock(cue.time || 0)}`}{cue.missing ? ' · the file is gone' : ''}{cue.noShot ? ' · that shot is no longer in the film' : ''}</small></span>
        <button onClick={() => unplace(cue.id)} aria-label={`Take ${cue.title} out of the cues`}>Remove</button></li>)}</ol>
        : <div className="music-empty"><b>No cues yet</b><small>Press Add to cues on any piece above. With none, the cut gets only the piece In the film.</small></div>}
    </section>}
    <dialog ref={placeBox} className="music-place" aria-labelledby="music-place-title" closedby="any" onClose={(e) => { const go = e.currentTarget.returnValue === 'place'; e.currentTarget.returnValue = ''; if (go) placeIt(); }}>
      {placing && <form method="dialog">
        <h2 id="music-place-title">Add "{placing.cue.title || 'Music'}" to the film's cues</h2>
        <fieldset><legend>Lane</legend>
          {Object.entries(LANE_WORDS).map(([id, words]) => <label key={id}><input type="radio" name="lane" checked={placing.lane === id} onChange={() => setPlacing({ ...placing, lane: id })} />{words}{id === 'songs' ? ' (a song with singing)' : ' (music under the film)'}</label>)}</fieldset>
        <fieldset><legend>Starts</legend>
          <label><input type="radio" name="where" checked={placing.where === 'shot'} disabled={!plan.shots.length} onChange={() => setPlacing({ ...placing, where: 'shot' })} />With shot
            <select aria-label="Shot" value={placing.shot} disabled={placing.where !== 'shot'} onChange={(e) => setPlacing({ ...placing, shot: e.target.value })}>{plan.shots.map((sh) => <option key={sh.number} value={sh.number}>{sh.number}{sh.title ? `: ${sh.title.slice(0, 40)}` : ''}</option>)}</select></label>
          <label><input type="radio" name="where" checked={placing.where === 'time'} onChange={() => setPlacing({ ...placing, where: 'time' })} />At
            <input type="number" min="0" step="0.5" aria-label="Seconds from the start" value={placing.time} disabled={placing.where !== 'time'} onChange={(e) => setPlacing({ ...placing, time: e.target.value })} /> seconds</label>
        </fieldset>
        <div className="music-place-buttons"><button value="cancel" autoFocus>Cancel</button><button className="primary" value="place">Add to cues</button></div>
      </form>}
    </dialog>
    <section className="music-card mlcs-score-card" aria-labelledby="under-narration-score-title">
      <div className="music-list-head">
        <div>
          <b id="under-narration-score-title">Under-Narration Score Preset (CPU / music-skill)</b>
          <p className="hint">
            Per-sentence cue sheet aligned {CUE_LEAD_SECONDS}s before each line, melodic touches in pauses only, auto-octave MIDI guard (vibes &lt;= MIDI 89), +{OUTRO_HOLD_SECONDS}s outro hold, and auto-promoted music/master.wav.
          </p>
        </div>
        {scoreResult?.report?.metrics && (
          <div className="mlcs-qa-strip">
            <span className={`mlcs-badge ${scoreResult.report.ok ? 'ok' : 'bad'}`}>
              <LineIcon name={scoreResult.report.ok ? 'check' : 'alert'} size={12} />
              {scoreResult.report.metrics.integratedLufs != null ? `${Number(scoreResult.report.metrics.integratedLufs).toFixed(1)} LUFS` : 'QA Checked'}
            </span>
            {scoreResult.report.metrics.truePeakDbtp != null && (
              <span className={`mlcs-badge ${Number(scoreResult.report.metrics.truePeakDbtp) <= -1.0 ? 'ok' : 'bad'}`}>
                TP {Number(scoreResult.report.metrics.truePeakDbtp).toFixed(1)} dBTP
              </span>
            )}
          </div>
        )}
      </div>

      {scoreError && <p className="movie-message" role="alert">{scoreError}</p>}

      <div className="mlcs-preset-row" role="radiogroup" aria-label="Under-narration score presets">
        {UNDER_NARRATION_PRESET_IDS.map((id) => {
          const p = UNDER_NARRATION_PRESETS[id];
          const active = scorePreset === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`mlcs-preset-chip${active ? ' active' : ''}`}
              onClick={() => selectScorePreset(id)}
            >
              <strong>{p.label}</strong>
              <small>{p.bpm} BPM · {p.touch}{p.touch2 ? ` + ${p.touch2}` : ''} · {p.pad}</small>
            </button>
          );
        })}
      </div>

      <div className="mlcs-details-grid">
        <label className="music-field">
          <span>BPM</span>
          <input type="number" min={40} max={200} value={scoreSpec.bpm || 62} onChange={(e) => setScoreSpec({ ...scoreSpec, bpm: Number(e.target.value) || 62 })} />
        </label>
        <label className="music-field">
          <span>Primary pause touch</span>
          <select value={scoreSpec.touch || 'celesta'} onChange={(e) => setScoreSpec({ ...scoreSpec, touch: e.target.value })}>
            {TOUCH_INSTRUMENT_IDS.map((id) => <option key={id} value={id}>{TOUCH_INSTRUMENTS[id].label}</option>)}
          </select>
        </label>
        <label className="music-field">
          <span>Secondary pause touch</span>
          <select value={scoreSpec.touch2 || ''} onChange={(e) => setScoreSpec({ ...scoreSpec, touch2: e.target.value })}>
            <option value="">None</option>
            {TOUCH_INSTRUMENT_IDS.map((id) => <option key={id} value={id}>{TOUCH_INSTRUMENTS[id].label}</option>)}
          </select>
        </label>
        <label className="music-field">
          <span>Held pad</span>
          <select value={scoreSpec.pad || 'strings'} onChange={(e) => setScoreSpec({ ...scoreSpec, pad: e.target.value })}>
            {PAD_STYLES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label className="music-field">
          <span>Logo build chord</span>
          <input value={scoreSpec.logoChord || 'Dadd9'} onChange={(e) => setScoreSpec({ ...scoreSpec, logoChord: e.target.value })} placeholder="e.g. Dadd9" />
        </label>
        <label className="music-field">
          <span>Narration timings.json (optional)</span>
          <div className="mlcs-field-row">
            <input value={scoreTimingsPath} onChange={(e) => setScoreTimingsPath(e.target.value)} placeholder="Defaults to <project>/voice/timings.json" />
            {desktop?.pickFiles && (
              <button
                type="button"
                onClick={async () => {
                  const res = await desktop.pickFiles('all').catch(() => []);
                  if (res?.[0]?.path) setScoreTimingsPath(res[0].path);
                }}
              >
                <LineIcon name="folder" size={13} />
              </button>
            )}
          </div>
        </label>
      </div>

      <div className="mlcs-table-wrap">
        <table className="mlcs-table">
          <thead>
            <tr>
              <th>Line</th>
              <th>Beat</th>
              <th>Chord</th>
              <th>Intensity</th>
              <th>Flags (pulse, hush, swell, choir…)</th>
              <th aria-label="Remove cue" />
            </tr>
          </thead>
          <tbody>
            {(scoreSpec.cues || []).map((cue, idx) => {
              const parsed = parseCueFlags(cue.flags);
              return (
                <tr key={idx}>
                  <td className="mlcs-mono">{idx + 1}</td>
                  <td>
                    <input value={cue.label || ''} onChange={(e) => updateScoreCue(idx, { label: e.target.value })} aria-label={`Cue ${idx + 1} beat label`} />
                  </td>
                  <td>
                    <input value={cue.chord || ''} onChange={(e) => updateScoreCue(idx, { chord: e.target.value })} aria-label={`Cue ${idx + 1} chord`} style={{ width: 82 }} />
                  </td>
                  <td>
                    <span className="mlcs-intensity-bar" aria-hidden="true">
                      <span className="mlcs-intensity-fill" style={{ width: `${Math.round(Math.max(0, Math.min(1, Number(cue.intensity) || 0)) * 100)}%` }} />
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={cue.intensity ?? 0.35}
                      onChange={(e) => updateScoreCue(idx, { intensity: Number(e.target.value) })}
                      aria-label={`Cue ${idx + 1} intensity`}
                      style={{ width: 64 }}
                    />
                  </td>
                  <td>
                    <input value={cue.flags || ''} onChange={(e) => updateScoreCue(idx, { flags: e.target.value })} aria-label={`Cue ${idx + 1} flags`} placeholder="e.g. pulse=low hush swell" />
                    {parsed.tokens.length > 0 && (
                      <div className="mlcs-flag-list" style={{ marginTop: 4 }}>
                        {parsed.tokens.map((tok) => <span key={tok} className="mlcs-flag-pill">{tok}</span>)}
                      </div>
                    )}
                  </td>
                  <td>
                    <button type="button" onClick={() => removeScoreCue(idx)} disabled={(scoreSpec.cues || []).length <= 1} aria-label={`Remove cue ${idx + 1}`}>
                      <LineIcon name="trash" size={13} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="music-actions">
        <button type="button" onClick={addScoreCue}>
          <LineIcon name="plus" size={13} /> Add cue
        </button>
        {desktop?.musicUnderNarrationBuild && (
          <>
            <button type="button" disabled={!!scoreBusy} onClick={() => buildUnderNarration(true)}>
              <LineIcon name="check" size={14} /> {scoreBusy === 'validate' ? 'Validating…' : 'Validate spec'}
            </button>
            <button type="button" className="primary" disabled={!!scoreBusy} onClick={() => buildUnderNarration(false)}>
              <LineIcon name="music" size={14} /> {scoreBusy === 'render' ? 'Rendering score…' : 'Build Under-Narration Score'}
            </button>
          </>
        )}
      </div>

      {scoreResult?.masterPath && (
        <div className="music-cue">
          <div className="music-cue-top">
            <span className="music-cue-title">
              <b>Promoted score: music/master.wav</b>
              <small>
                {scoreResult.durationSeconds ? `${Number(scoreResult.durationSeconds).toFixed(1)}s` : ''}
                {scoreResult.rangeAdjustments?.length ? ` · ${scoreResult.rangeAdjustments.length} MIDI note(s) auto-octaved` : ''}
              </small>
            </span>
            <span className="music-cue-buttons">
              <button type="button" disabled={!!busy} onClick={() => choose(scoreResult.masterPath)}>Use in the film</button>
            </span>
          </div>
          <audio src={fileUrl(scoreResult.previewPath || scoreResult.masterPath)} controls preload="none" />
        </div>
      )}
    </section>
    <p className="hint music-licence">ACE-Step 1.5 is MIT licensed, and its makers say the music can be used commercially.</p>
  </main>;
}
