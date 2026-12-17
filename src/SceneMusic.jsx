// 3D Studio Music card (#275 part 1a, the first step of the scene breakdown): the scene's music, its waveform over the
// whole scene with the shot edges, the beat cues and the playhead, Find beats, cues to the millisecond, and the music
// playing in time with the scene clock. The data and its rules are in src/scene-music.mjs; the plan changes go through
// setSceneMusic and setSceneCues, the same as the agents' set_music and set_cues.
import { useEffect, useMemo, useRef, useState } from 'react';
import { setSceneCues, setSceneMusic } from '../electron/scene-commands.mjs';
import { frameForSceneTime, musicTimeAt, shotStarts } from './scene-music.mjs';
import { snapShotsToCues } from './narration-timings.mjs';
import { fileUrl } from './MediaPreview.jsx';

const baseName = (file) => String(file || '').split(/[\\/]/).pop();
const sec = (t) => `${Math.round(t * 1000) / 1000} s`;

export default function SceneMusic({ plan, setPlan, desktop, clock, range, readOnly, onPickShot, onError }) {
  const music = plan.music || null;
  const [wave, setWave] = useState(null); // { file, peaks, seconds }
  const [note, setNote] = useState('');
  const [finding, setFinding] = useState(false);
  const audio = useRef(null);
  const { starts, total } = useMemo(() => shotStarts(plan.shots), [plan.shots]);
  const offset = Number(music?.offset) || 0;
  const cues = music?.cues || [];
  const now = musicTimeAt(plan, clock.shotIndex, clock.seconds);
  // Always from the newest plan, so a change that lands after a wait (Find beats) never undoes edits made meanwhile.
  const latest = useRef(plan); latest.current = plan;
  const change = (fn) => { try { const next = fn(latest.current); latest.current = next; setPlan(next); setNote(''); } catch (error) { onError?.(error.message); } };

  useEffect(() => {
    if (!music?.file || !desktop?.cutRun || wave?.file === music.file) return undefined;
    let live = true;
    desktop.cutRun('cut_wave', { path: music.file }).then((got) => { if (live) setWave({ file: music.file, ...got }); }).catch(() => { if (live) setWave({ file: music.file, peaks: [], seconds: 0 }); });
    return () => { live = false; };
  }, [music?.file, desktop]); // eslint-disable-line react-hooks/exhaustive-deps

  // The music follows the scene clock: it plays while the scene plays, from the music time under the playhead, and is
  // put back when it drifts more than 0.1 s (a frame step, a seek, a slower speed).
  useEffect(() => {
    const el = audio.current; if (!el) return;
    el.playbackRate = clock.rate || 1;
    const t = now.music;
    if (!clock.playing || t < 0 || (el.duration && t > el.duration)) { if (!el.paused) el.pause(); if (!clock.playing && t >= 0) { try { el.currentTime = t; } catch { /* not loaded yet */ } } return; }
    if (Math.abs(el.currentTime - t) > 0.1) { try { el.currentTime = t; } catch { /* not loaded yet */ } }
    if (el.paused) el.play().catch(() => {});
  }, [clock.playing, clock.rate, now.music]);

  const pick = async () => {
    try {
      const [file] = await desktop.pickFiles('sound');
      if (file) { change((p) => setSceneMusic(p, { file: file.path })); setWave(null); }
    } catch (error) { onError?.(error.message); }
  };
  const findBeats = async () => {
    setFinding(true); setNote('');
    try {
      const got = await desktop.cutRun('cut_beats', { path: music.file });
      const found = (got.onsets || []).map((o) => ({ time: o.time, auto: true }));
      let kept = 0;
      change((p) => { const hand = (p.music?.cues || []).filter((c) => !c.auto); const room = Math.max(0, 400 - hand.length); kept = Math.min(room, found.length); return setSceneCues(p, [...hand, ...found.slice(0, room)]); });
      setNote(`Found ${kept} cue${kept === 1 ? '' : 's'}${got.bpm ? `, about ${got.bpm} BPM` : ''}${kept < found.length ? ` (the first ${kept} of ${found.length}: a scene holds 400 cues)` : ''}. Your own cues are kept. Remove the ones you don't want, or move them.`);
    } catch (error) { onError?.(`Could not find the beats: ${error.message}`); }
    setFinding(false);
  };
  const addCue = () => change((p) => setSceneCues(p, [...(p.music?.cues || []), { time: Math.max(0, now.music) }]));
  const editCue = (i, patch) => change((p) => setSceneCues(p, (p.music?.cues || []).map((c, k) => (k === i ? { ...c, ...patch, auto: undefined } : c))));
  const cutShotAtPlayhead = () => {
    const idx = Math.max(0, Math.min((plan.shots?.length || 1) - 1, Number(clock.shotIndex) || 0));
    const current = plan.shots?.[idx];
    if (!current) return;
    const totalDur = Number(current.duration) || 0;
    const splitAt = Math.round((Number(clock.seconds) || 0) * 100) / 100;
    if (splitAt < 0.5 || totalDur - splitAt < 0.5) {
      setNote('Move the playhead at least 0.5 s inside the shot before cutting it.');
      return;
    }
    const restDur = Math.round((totalDur - splitAt) * 100) / 100;
    const baseTitle = String(current.title || `Shot ${idx + 1}`).replace(/\s*\(part \d+\)\s*$/i, '');
    const part1 = { ...current, duration: splitAt, title: `${baseTitle} (part 1)` };
    const part2 = {
      ...structuredClone(current),
      id: `shot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      duration: restDur,
      title: `${baseTitle} (part 2)`,
    };
    change((p) => {
      const nextShots = [...(p.shots || [])];
      nextShots.splice(idx, 1, part1, part2);
      return { ...p, shots: nextShots };
    });
    setNote(`Cut shot ${idx + 1} at ${sec(splitAt)} into two shots (${sec(splitAt)} + ${sec(restDur)}).`);
  };
  const snapShotsToBeats = () => {
    if (!cues.length || !plan.shots?.length) return;
    const res = snapShotsToCues(plan.shots, cues, { offset, maxDeltaSec: 0.35, minDuration: 0.5, maxDuration: 30 });
    if (!res.snappedCount) {
      setNote('No shot boundary was within 0.35 s of a beat cue.');
      return;
    }
    change((p) => ({ ...p, shots: res.shots }));
    setNote(`Snapped ${res.snappedCount} shot cut${res.snappedCount === 1 ? '' : 's'} to the nearest beat cues.`);
  };
  const seekScene = (sceneTime) => {
    const { index, frame } = frameForSceneTime(plan, range, clock.fps, Math.max(0, Math.min(total, sceneTime)));
    if (frame >= 0) clock.seek(frame); else onPickShot?.(index);
  };

  if (!music) return <div className="ss-music">
    <p className="hint">Add the scene's song or score. Studio shows it under the shots, finds its beats, and plays it with the scene, so camera moves and blocking can land on the music.</p>
    <button type="button" className="primary" disabled={readOnly || !desktop?.pickFiles} onClick={pick}>Choose music</button>
  </div>;

  const span = Math.max(total, 0.001);
  const left = (sceneTime) => `${Math.max(0, Math.min(100, (sceneTime / span) * 100))}%`;
  const bars = wave?.peaks?.length ? sceneBars(wave, offset, total, 160) : [];
  return <div className="ss-music">
    <div className="ss-row ss-music-file"><b title={music.file}>{baseName(music.file)}</b>
      <button type="button" disabled={readOnly} onClick={pick}>Change</button>
      <button type="button" disabled={readOnly} onClick={() => change((p) => setSceneMusic(p, { file: '' }))}>Remove music</button></div>
    <label>The scene starts this far into the music (s)
      <input key={`offset:${offset}`} type="number" step="0.001" min="-3600" max="3600" defaultValue={offset} disabled={readOnly}
        onBlur={(e) => { const v = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(v) && v !== offset) change((p) => setSceneMusic(p, { offset: v })); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
    <div className="ss-music-wave" role="slider" tabIndex={0} aria-label="Music over the scene" aria-valuemin={0} aria-valuemax={Math.round(total * 1000) / 1000}
      aria-valuenow={now.scene} aria-valuetext={`Scene ${sec(now.scene)}, music ${sec(now.music)}`}
      onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); seekScene(((e.clientX - r.left) / r.width) * span); }}
      onKeyDown={(e) => { const by = { ArrowLeft: -0.1, ArrowRight: 0.1 }[e.key]; if (by) { e.preventDefault(); seekScene(now.scene + by * (e.shiftKey ? 10 : 1)); } }}>
      <svg viewBox={`0 0 ${bars.length || 1} 40`} preserveAspectRatio="none" aria-hidden="true">{bars.map((h, i) => <rect key={i} x={i + 0.15} width={0.7} y={20 - h * 19} height={Math.max(0.6, h * 38)} />)}</svg>
      {starts.slice(1).map((s, i) => <span key={`s${i}`} className="ss-music-shot" style={{ left: left(s) }} title={`Shot ${i + 2} starts at ${sec(s)}`} />)}
      {cues.map((c) => <span key={`c${c.time}`} className={`ss-music-cue${c.auto ? ' auto' : ''}`} style={{ left: left(c.time - offset) }} title={`${c.label ? `${c.label}: ` : ''}${sec(c.time)} in the music`} />)}
      <span className="ss-music-head" style={{ left: left(now.scene) }} />
    </div>
    <small>Music {sec(now.music)} · scene {sec(now.scene)}{wave && !wave.peaks?.length ? ' · the wave could not be read, the music still plays' : ''}</small>
    <div className="ss-row">
      <button type="button" disabled={readOnly || finding || !desktop?.cutRun} onClick={findBeats}>{finding ? 'Finding the beats…' : 'Find beats'}</button>
      <button type="button" disabled={readOnly || cues.length >= 400} onClick={addCue}>Add cue at playhead</button>
      <button type="button" disabled={readOnly || !plan.shots?.length} onClick={cutShotAtPlayhead} title="Split the current shot at the playhead time">Cut shot at playhead</button>
      {cues.length > 0 && <button type="button" disabled={readOnly || !plan.shots?.length} onClick={snapShotsToBeats} title="Align shot cut boundaries to nearby beat cues">Snap shot ends to beats</button>}
      {cues.length > 0 && <button type="button" disabled={readOnly} onClick={() => change((p) => setSceneCues(p, []))}>Clear cues</button>}
    </div>
    {note && <p className="hint" role="status">{note}</p>}
    {cues.length > 0 && <ol className="ss-music-cues" aria-label="Beat cues">
      {cues.map((c, i) => <li key={`${c.time}:${i}:${c.label || ''}:${c.auto ? 1 : 0}`}>
        <input type="number" step="0.001" min="0" max="3600" aria-label={`Cue ${i + 1} time (s, in the music)`} defaultValue={c.time} disabled={readOnly}
          onBlur={(e) => { const t = Number(e.target.value); if (Number.isFinite(t) && t !== c.time) editCue(i, { time: t }); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <input type="text" maxLength={60} placeholder={c.auto ? 'beat' : 'label'} aria-label={`Cue ${i + 1} label`} defaultValue={c.label || ''} disabled={readOnly}
          onBlur={(e) => { if (e.target.value.trim() !== (c.label || '')) editCue(i, { label: e.target.value }); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <button type="button" aria-label={`Go to cue ${i + 1}`} title="Move the playhead to this cue" onClick={() => seekScene(c.time - offset)}>Go</button>
        <button type="button" className="ss-music-x" aria-label={`Remove cue ${i + 1}`} title="Remove this cue" disabled={readOnly} onClick={() => change((p) => setSceneCues(p, (p.music?.cues || []).filter((_, k) => k !== i)))}>×</button>
      </li>)}
    </ol>}
    <audio ref={audio} src={fileUrl(music.file)} preload="auto" />
  </div>;
}

/** The wave's loudest point in each of `count` slices of the scene (0 to 1), from the music under the scene. */
export function sceneBars(wave, offset, total, count) {
  const per = wave.peaks.length / Math.max(0.001, wave.seconds);
  const top = Math.max(0.05, ...wave.peaks.slice(0, 20000));
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const from = Math.floor((offset + (i / count) * total) * per); const to = Math.ceil((offset + ((i + 1) / count) * total) * per);
    let peak = 0; for (let k = Math.max(0, from); k < Math.min(wave.peaks.length, to); k += 1) peak = Math.max(peak, wave.peaks[k]);
    out.push(peak / top);
  }
  return out;
}
