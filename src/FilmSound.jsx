import { useEffect, useRef, useState } from 'react';
import FilmMusic from './FilmMusic.jsx';
import LineIcon from './LineIcon.jsx';
import { fileUrl } from './MediaPreview.jsx';
import { plainError } from './plain-error.mjs';

const SECTIONS = [
  ['dialogue', 'Dialogue & Voices', 'people'], ['ambience', 'Ambience', 'music'],
  ['effects', 'Effects', 'bolt'], ['music', 'Music', 'music'], ['mix', 'Mix & Review', 'play'],
];
const clean = error => plainError(error.message || error);
const ms = value => Math.round(Number(value) * 1000);
const seconds = value => value / 1000;
const emptyCue = (track, scope, target) => ({ assetId: '', name: '', track, scope, target, offsetMs: 0, inMs: 0, outMs: 0, volume: 1 });

export default function FilmSound({ desktop, board, onGo }) {
  const [section, setSection] = useState('dialogue');
  const [filter, setFilter] = useState('');
  const [plan, setPlan] = useState(null);
  const [draft, setDraft] = useState(null);
  const [waveforms, setWaveforms] = useState({});
  const [review, setReview] = useState(null);
  const [handoff, setHandoff] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [audioDrop, setAudioDrop] = useState(false);
  const job = useRef(null);
  const root = board?.root;
  const load = () => desktop.filmSoundRead(root).then(setPlan).catch(issue => setError(clean(issue)));
  useEffect(() => {
    if (!root || !desktop?.filmSoundRead) return;
    let current = true;
    desktop.filmSoundRead(root).then(result => { if (current) setPlan(result); }).catch(issue => { if (current) setError(clean(issue)); });
    return () => { current = false; };
  }, [desktop, root]);
  useEffect(() => () => { if (job.current) desktop?.filmSoundStop?.(job.current); }, [desktop]);
  const task = async (label, action) => {
    if (busy) return;
    setBusy(label); setError('');
    try { await action(); }
    catch (issue) { setError(clean(issue)); }
    finally { setBusy(''); }
  };
  const changed = (next) => { setPlan(next); setReview(null); };
  const change = (command) => desktop.filmSoundChange(root, plan.revision, command);
  const browse = () => setDraft(emptyCue(section, filter ? 'scene' : 'film', filter));
  const importFile = () => task('Importing audio…', async () => {
    const next = await desktop.filmSoundImport(root, plan.revision);
    if (!next) return;
    changed(next);
    const asset = (next.assets || []).at(-1);
    if (asset) setDraft({ ...emptyCue(section, filter ? 'scene' : 'film', filter), assetId: asset.id, name: asset.name, outMs: asset.durationMs });
  });
  const importDroppedAudio = (filePath) => task('Importing dropped audio…', async () => {
    if (!desktop?.filmSoundImportPath || !plan) return;
    const next = await desktop.filmSoundImportPath(root, plan.revision, filePath);
    if (!next) return;
    changed(next);
    const asset = (next.assets || []).at(-1);
    if (asset) setDraft({ ...emptyCue(section, filter ? 'scene' : 'film', filter), assetId: asset.id, name: asset.name, outMs: asset.durationMs });
  });
  // Issue #78: speak a storyboard line on this PC in its character's voice; the take becomes this cue's source.
  const speak = (shotId, index, base) => task('Speaking the line on this PC…', async () => {
    const stop = desktop.onFilmSoundSpeak?.(update => { if (update?.text) setBusy(update.text); });
    try {
      const result = await desktop.filmSoundSpeak(root, { shotId, index, performance: base.performance || {} });
      if (!result?.view) return;
      changed(result.view);
      const asset = (result.view.assets || []).find(item => item.id === result.assetId);
      if (asset) setDraft({ ...base, track: 'dialogue', scope: 'shot', target: shotId, lineIndex: index, reviewLine: true,
        assetId: asset.id, name: base.id ? base.name : asset.name, inMs: 0, outMs: asset.durationMs });
    } finally { stop?.(); }
  });
  const render = () => task('Rendering the picture and sound review…', async () => {
    const id = crypto.randomUUID();
    job.current = id;
    setReview(null);
    try { setReview(await desktop.filmSoundReview(root, id, plan.revision)); }
    finally { job.current = null; }
  });
  if (!root) return <main className="movie-content"><section className="movie-card">
    <h2>Sound</h2><p>Open a film in Storyboard to work on its sound.</p><button onClick={() => onGo('board')}>Go to Storyboard</button>
  </section></main>;
  if (!desktop?.filmSoundRead) return desktop?.filmMusicPlan ? <FilmMusic desktop={desktop} onGo={onGo} /> :
    <main className="movie-content"><p>Open the desktop app to work on film sound.</p></main>;

  const assets = Array.isArray(plan?.assets) ? plan.assets : [];
  const allCues = Array.isArray(plan?.cues) ? plan.cues : [];
  const visibleShots = (board?.shots || []).filter(shot => !filter || shot.scene === filter);
  const cues = allCues.filter(cue => cue.track === section && (!filter || cue.scope === 'film' ||
    (cue.scope === 'scene' ? cue.target === filter : visibleShots.some(shot => shot.id === cue.target))));
  const selectedAsset = assets.find(asset => asset.id === draft?.assetId);
  const targets = draft?.scope === 'shot' ? board.shots.map(shot => [shot.id, shot.number + ' · ' + shot.title]) :
    board.scenes.map(scene => [scene.scene, 'Scene ' + scene.scene + ' · ' + scene.title]);
  const dialogueShot = draft?.track === 'dialogue' && draft.scope === 'shot' ? board.shots.find(shot => shot.id === draft.target) : null;
  const selectedLine = dialogueShot?.lines?.[draft?.lineIndex];
  const needsReview = (cue) => {
    if (!cue.line) return false;
    const current = board.shots.find(shot => shot.id === cue.line.shotId)?.lines?.[cue.line.index];
    return !current || current.speaker !== cue.line.speaker || current.line !== cue.line.text;
  };
  const set = patch => setDraft(current => ({ ...current, ...patch }));
  return <div className="film-sound-page">
    <div className="sound-toolbar">
      <nav aria-label="Sound sections">{SECTIONS.map(([id, label, icon]) =>
        <button key={id} type="button" aria-pressed={id === section} disabled={!!busy}
          onClick={() => { setSection(id); setDraft(null); setError(''); }}><LineIcon name={icon} />{label}</button>
      )}</nav>
      <label>Show cues for <select value={filter} onChange={event => { setFilter(event.target.value); setDraft(null); }}>
        <option value="">Entire film</option>
        {board.scenes.map(scene => <option key={scene.scene} value={scene.scene}>Scene {scene.scene} · {scene.title}</option>)}
      </select></label>
    </div>
    <main className="movie-content sound-content">
      {error && <p className="movie-message" role="alert">{error} <button disabled={!!busy} onClick={() => { setError(''); setDraft(null); load(); }}>Reload sound plan</button></p>}
      {busy && <div className="movie-message" role="status">{busy}{job.current && <button onClick={() => desktop.filmSoundStop(job.current)}>Cancel review</button>}</div>}
      {!plan && !error && <p role="status">Opening the sound plan…</p>}
      {section === 'mix' && plan && <section className="movie-card">
        <h2>Mix & Review</h2>
        <p>Render the entire film using the selected picture takes and saved cues. The same cue timing is used by Finish the film. Review again after changing picture takes.</p>
        <label><input type="checkbox" checked={plan.pictureSound} disabled={!!busy} onChange={event => {
          const enabled = event.target.checked;
          task('Saving mix setting…', async () => changed(await change({ op: 'picture-sound', enabled })));
        }} /> Keep audio embedded in picture takes</label>
        <div className="movie-actions"><button className="primary" disabled={!!busy} onClick={render}>Render review</button>
          <button disabled={!!busy} onClick={() => task('Making a cut…', async () => setHandoff(await desktop.filmSoundAssembly(root, plan.revision)))}>Edit in Studio Cut</button>
        </div>
        <p className="hint">The cut puts each imported cue on the sound lane at its own time. Music chosen in the generator is mixed into the review. To include it as editable audio, import it into the Music track.</p>
        {review && <div className="sound-review">
          <video src={fileUrl(review.file)} controls preload="metadata" onError={() => setError('The review video could not be played. Render it again or open its folder.')} />
          <small>{review.clips} shots · {review.cueCount} cues · {review.seconds.toFixed(2)} s</small>
          <button onClick={() => desktop.showFolder?.(review.file.replace(/[\\/][^\\/]+$/, ''))}>Show review folder</button>
          {SECTIONS.slice(0, 4).map(([track, label]) => <div className="sound-lane" key={track}>
            <strong>{label}</strong><div className="sound-lane-time" aria-label={label + ' cue positions'}>
              {(review.placements || []).filter(cue => cue.track === track).map(cue =>
                <span key={cue.id} title={cue.name + ' · ' + seconds(cue.startMs) + ' s'} style={{
                  left: (cue.startMs / (review.seconds * 1000) * 100) + '%',
                  width: ((cue.outMs - cue.inMs) / (review.seconds * 1000) * 100) + '%',
                }}>{cue.name}</span>)}
            </div>
          </div>)}
        </div>}
        {handoff && <p role="status">Cut {handoff.cut} made with the shots and sound cues. <button onClick={() => window.dispatchEvent(new CustomEvent('flows-open-cut', { detail: handoff.cut }))}>Open it in the Editor</button></p>}
      </section>}
      {section !== 'mix' && plan && <section
        className={`movie-card${audioDrop ? ' drop-over' : ''}`}
        onDragOver={(e) => {
          if (!desktop?.filmSoundImportPath || !e.dataTransfer?.types?.includes('Files')) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'copy';
          setAudioDrop(true);
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setAudioDrop(false); }}
        onDrop={(e) => {
          setAudioDrop(false);
          if (!desktop?.filmSoundImportPath) return;
          const files = Array.from(e.dataTransfer?.files || []);
          const audio = files.find((f) => /\.(wav|mp3|m4a|ogg|flac)$/i.test(f.name || ''));
          if (!audio) return;
          e.preventDefault();
          e.stopPropagation();
          const filePath = desktop.pathForFile?.(audio) || '';
          if (filePath) importDroppedAudio(filePath);
        }}
      >
        <h2>{SECTIONS.find(([id]) => id === section)[1]}</h2>
        {section === 'dialogue' && <details><summary>Read storyboard dialogue</summary>
          {visibleShots.flatMap(shot => (shot.lines || []).map((line, index) =>
            <p key={shot.id + ':' + index}><strong>{shot.number} · {line.speaker}</strong> {line.line}{' '}
              <button disabled={!!busy || !assets.length} onClick={() => {
                const linked = allCues.find(cue => cue.line?.shotId === shot.id && cue.line.index === index);
                setDraft(linked ? { ...linked, lineIndex: index } :
                  { ...emptyCue('dialogue', 'shot', shot.id), lineIndex: index });
              }}>Choose take</button>
              {desktop.filmSoundSpeak && <button disabled={!!busy} onClick={() => {
                const linked = allCues.find(cue => cue.line?.shotId === shot.id && cue.line.index === index);
                speak(shot.id, index, linked ? { ...linked } : emptyCue('dialogue', 'shot', shot.id));
              }}>Speak this line</button>}
            </p>))}
        </details>}
        <div className="movie-actions"><button disabled={!!busy} onClick={importFile}>Choose audio file</button>
          <button disabled={!!busy || !assets.length} onClick={browse}>Browse project sounds</button>
        </div>
        {draft && <form className="sound-cue-form" onSubmit={event => {
          event.preventDefault();
          task('Saving cue…', async () => {
            const cue = { ...draft, ...(selectedLine ? { lineSpeaker: selectedLine.speaker, lineText: selectedLine.line } : {}) };
            changed(await change({ op: draft.id ? 'edit' : 'add', id: draft.id, cue }));
            setDraft(null);
          });
        }}>
          <label>Sound source <select value={draft.assetId} required onChange={event => {
            const asset = assets.find(item => item.id === event.target.value);
            if (asset) set({ assetId: asset.id, name: draft.id ? draft.name : asset.name, inMs: 0, outMs: asset.durationMs });
          }}>
            <option value="">Choose a source</option>
            {assets.map(asset => <option key={asset.id} value={asset.id} disabled={asset.missing}>{asset.name}{asset.missing ? ' (missing)' : ''}</option>)}
          </select></label>
          {selectedAsset?.file && desktop.filmSoundWaveform && <div className="sound-waveform">
            {waveforms[selectedAsset.id] ? <svg viewBox="0 0 96 32" preserveAspectRatio="none" role="img" aria-label="Source waveform">
              {waveforms[selectedAsset.id].map((peak, index) => {
                const height = Math.max(.5, peak * 32);
                return <rect key={index} x={index * 96 / waveforms[selectedAsset.id].length} y={(32 - height) / 2}
                  width={72 / waveforms[selectedAsset.id].length} height={height} fill="currentColor" />;
              })}
            </svg> : <button type="button" disabled={!!busy} onClick={() => task('Reading waveform…', async () => {
              const peaks = await desktop.filmSoundWaveform(root, selectedAsset.id);
              setWaveforms(current => ({ ...current, [selectedAsset.id]: peaks }));
            })}>Show source waveform</button>}
          </div>}
          <label>Cue name <input required maxLength={80} value={draft.name} onChange={event => set({ name: event.target.value })} /></label>
          <label>Place relative to <select value={draft.scope} onChange={event => {
            const scope = event.target.value;
            set({ scope, lineIndex: null, reviewLine: false, target: scope === 'scene' ? filter || board.scenes[0]?.scene || '' : scope === 'shot' ? visibleShots[0]?.id || '' : '' });
          }}><option value="film">Entire film</option><option value="scene">Scene start</option><option value="shot">Shot start</option></select></label>
          {draft.scope !== 'film' && <label>{draft.scope === 'scene' ? 'Scene' : 'Shot'} <select required value={draft.target} onChange={event => set({ target: event.target.value, lineIndex: null, reviewLine: false })}>
            <option value="">Choose an anchor</option>{targets.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select></label>}
          {dialogueShot && <label>Storyboard line <select value={draft.lineIndex ?? ''} onChange={event => set({
            lineIndex: event.target.value === '' ? null : Number(event.target.value), reviewLine: false,
          })}>
            <option value="">No line linked</option>
            {(dialogueShot.lines || []).map((line, index) => <option key={index} value={index}>{line.speaker} · {line.line}</option>)}
          </select></label>}
          {selectedLine && <details className="sound-performance">
            <summary>Performance direction</summary>
            <p className="hint">Steers Speak this line, and notes for reviewing an imported take. The script line is kept separately.</p>
            <div className="sound-cue-form">
              {[['emotion', 'Emotion', ['Neutral', 'Happy', 'Sad', 'Afraid', 'Angry', 'Urgent']],
                ['delivery', 'Delivery', ['Conversational', 'Whispering', 'Shouting']],
                ['intensity', 'Intensity', ['Low', 'Medium', 'High']],
                ['pace', 'Pace', ['Slow', 'Natural', 'Fast']]].map(([key, label, options]) =>
                <label key={key}>{label}<select value={draft.performance?.[key] || ''} onChange={event => set({ performance: { ...draft.performance, [key]: event.target.value } })}>
                  <option value="">Unspecified</option>{options.map(option => <option key={option}>{option}</option>)}
                </select></label>)}
              <label className="sound-performance">Performance notes<textarea rows={2} maxLength={1000} value={draft.performance?.notes || ''}
                onChange={event => set({ performance: { ...draft.performance, notes: event.target.value } })} /></label>
            </div>
          </details>}
          {selectedLine && desktop.filmSoundSpeak && <p className="hint">
            <button type="button" disabled={!!busy} onClick={() => speak(draft.target, draft.lineIndex, draft)}>Speak this line</button>{' '}
            Makes a new take on this PC in {selectedLine.speaker}'s voice, using the performance direction. Earlier takes stay in project sounds.
          </p>}
          {draft.line && needsReview(draft) && selectedLine && <label className="sound-review-check">
            <input type="checkbox" checked={!!draft.reviewLine} onChange={event => set({ reviewLine: event.target.checked })} />
            I listened to the selected take and it matches the updated line
          </label>}
          {[['offsetMs', 'Start offset (s)'], ['inMs', 'Trim from (s)'], ['outMs', 'Trim to (s)']].map(([field, label]) =>
            <label key={field}>{label}<input required type="number" min="0" max={field === 'offsetMs' ? 86400 : seconds(selectedAsset?.durationMs || 0)}
              step=".001" value={seconds(draft[field])} onChange={event => set({ [field]: ms(event.target.value) })} /></label>)}
          <label>Volume (%) <input type="number" required min="0" max="100" value={Math.round(draft.volume * 100)} onChange={event => set({ volume: Number(event.target.value) / 100 })} /></label>
          <div className="movie-actions"><button className="primary" disabled={!!busy || !selectedAsset || selectedAsset.missing}>Save cue</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
        </form>}
        {!cues.length && <p className="hint">No cues in this view yet.</p>}
        <ul className="sound-cues">{cues.map(cue => {
          const asset = assets.find(item => item.id === cue.assetId);
          const title = cue.scope === 'film' ? 'Entire film' : cue.scope === 'scene' ? 'Scene ' + cue.target :
            'Shot ' + (board.shots.find(shot => shot.id === cue.target)?.number || '(missing)');
          return <li key={cue.id}><div><strong>{cue.name}</strong><small>{title} · +{seconds(cue.offsetMs)} s · {seconds(cue.outMs - cue.inMs)} s</small>{cue.line && <small>{cue.line.speaker} · {needsReview(cue) ? 'Dialogue changed · Review this take' : cue.line.text}</small>}</div>
            {asset?.file ? <audio src={fileUrl(asset.file)} controls preload="none" aria-label={'Audition source for ' + cue.name}
              onError={() => setError('The audio source for ' + cue.name + ' could not be played.')} /> : <span role="status">Source missing</span>}
            <button disabled={!!busy} onClick={() => setDraft({ ...cue, lineIndex: cue.line?.index })}>Edit cue</button>
            <button disabled={!!busy} onClick={() => task('Removing cue…', async () => {
              changed(await change({ op: 'remove', id: cue.id }));
              if (draft?.id === cue.id) setDraft(null);
            })}>Remove cue</button>
          </li>;
        })}</ul>
      </section>}
    </main>
    {section === 'music' && desktop.filmMusicPlan && <FilmMusic desktop={desktop} onGo={onGo} />}
  </div>;
}
