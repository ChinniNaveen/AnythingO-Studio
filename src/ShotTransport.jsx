import { useEffect, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';

// Match the sampling rate of the current Blender preview renderer.
const DEFAULT_FPS = 12;

/** Format seconds cleanly as MM:SS.cc without raw floating-point noise. */
export function formatTimecode(seconds) {
  const totalCs = Math.round(Math.max(0, Number(seconds) || 0) * 100);
  const mins = Math.floor(totalCs / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function useShotClock(shots, active, fps = DEFAULT_FPS) {
  let frameCount = 0;
  const ranges = shots.map(({ id, index, duration }) => {
    const count = Math.max(2, Math.round((Number(duration) || 1) * fps));
    const range = { id, index, start: frameCount, count };
    frameCount += count;
    return range;
  });
  const rangeKey = JSON.stringify([fps, ranges.map(({ id, count }) => [id, count])]);
  const duration = frameCount / fps;
  const lastFrame = frameCount - 1;
  const [position, setPosition] = useState({ rangeKey, frame: 0 });
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [rate, setRate] = useState(1);
  const frame = position.rangeKey === rangeKey ? Math.min(position.frame, lastFrame) : 0;
  const shotOffset = ranges.findIndex(range => frame < range.start + range.count);
  const shot = ranges[shotOffset];
  const shotFrame = frame - shot.start;
  const currentFrame = useRef(frame);
  currentFrame.current = frame;

  useEffect(() => { setPlaying(false); }, [rangeKey, active]);
  useEffect(() => {
    if (!playing || !active) return;
    const startFrame = currentFrame.current;
    const started = performance.now();
    let request;
    const tick = (now) => {
      const next = startFrame + Math.floor(Math.max(0, now - started) * fps * rate / 1000);
      const frame = loop ? next % frameCount : Math.min(next, lastFrame);
      setPosition(previous => previous.frame === frame && previous.rangeKey === rangeKey
        ? previous : { rangeKey, frame });
      if (!loop && next >= frameCount) setPlaying(false);
      else request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [playing, active, loop, rate, frameCount, lastFrame, rangeKey, fps]);

  const seek = (frame) => {
    setPlaying(false);
    setPosition({ rangeKey, frame: Math.min(lastFrame, Math.max(0, frame)) });
  };
  const toggle = () => {
    if (playing) setPlaying(false);
    else if (active) {
      if (frame === lastFrame) setPosition({ rangeKey, frame: 0 });
      setPlaying(true);
    }
  };
  const seekShot = (index) => {
    const target = ranges.find(range => range.index === index);
    if (target) seek(target.start);
    return !!target;
  };
  const shotSeconds = shotFrame / fps;
  const shotDuration = shot.count / fps;
  const timelineSeconds = frame / fps;
  return {
    fps, frame, frameCount, lastFrame, progress: shotFrame / (shot.count - 1),
    seconds: shotSeconds, shotSeconds, shotDuration, timelineSeconds,
    duration, totalSeconds: duration, playing, shotIndex: shot.index,
    previousShot: ranges[shotOffset - 1]?.index, nextShot: ranges[shotOffset + 1]?.index,
    loop, setLoop, rate, setRate, speed: rate, setSpeed: setRate, seek, seekShot, toggle,
  };
}

export function ShotTransport({ clock, disabled, range, onRange, shotCount }) {
  const { fps, frame, lastFrame, duration, playing, loop, setLoop, rate, setRate, seek, toggle } = clock;
  const isHalfSpeed = Math.abs(rate - 0.5) < 0.01;
  return <div className="ss-transport" role="group" aria-label="Shot playback" tabIndex={0}
    onKeyDown={(event) => {
      if (disabled || event.target !== event.currentTarget) return;
      const actions = { ' ': toggle, Home: () => seek(0),
        ArrowLeft: () => seek(frame - 1), ArrowRight: () => seek(frame + 1) };
      if (Object.hasOwn(actions, event.key)) {
        event.preventDefault();
        actions[event.key]();
      }
    }}>
    <div className="ss-transport-buttons">
      <select className="ss-transport-range" aria-label="Playback range" disabled={disabled} value={range} onChange={e => onRange(e.target.value)}>
        <option value="current">Current shot</option>
        <option value="selected">Selected shots</option>
        <option value="all">All shots</option>
      </select>
      <div className="ss-transport-steppers" role="group" aria-label="Playback controls">
        <button type="button" className="ss-icon" disabled={disabled || clock.previousShot == null} onClick={() => clock.seekShot(clock.previousShot)} aria-label="Previous shot" title="Previous shot"><LineIcon name="toStart" size={13} /></button>
        <button type="button" className="ss-icon" disabled={disabled} onClick={() => seek(0)} aria-label={range === 'current' ? 'Go to start' : 'Stop and return to start'} title="Stop and return to start"><LineIcon name="back" size={13} /></button>
        <button type="button" className="ss-icon" disabled={disabled || frame === 0} onClick={() => seek(frame - 1)} aria-label="Previous frame" title="Previous frame"><LineIcon name="frameBack" size={14} /></button>
        <button type="button" className="primary ss-transport-play" disabled={disabled} onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'}>
          <LineIcon name={playing ? 'pause' : 'play'} size={13} />
          <span>{playing ? 'Pause' : 'Play'}</span>
        </button>
        <button type="button" className="ss-icon" disabled={disabled || frame === lastFrame} onClick={() => seek(frame + 1)} aria-label="Next frame" title="Next frame"><LineIcon name="frameOn" size={14} /></button>
        <button type="button" className="ss-icon" disabled={disabled || clock.nextShot == null} onClick={() => clock.seekShot(clock.nextShot)} aria-label="Next shot" title="Next shot"><LineIcon name="toEnd" size={13} /></button>
        <button type="button" className="ss-icon ss-transport-loop" disabled={disabled} onClick={() => setLoop(!loop)} aria-pressed={loop} aria-label="Loop" title="Loop playback"><LineIcon name="loop" size={13} /></button>
      </div>
      <select className="ss-transport-speed" aria-label="Playback speed" disabled={disabled} value={rate} onChange={e => setRate(Number(e.target.value))}>
        {[0.25, 0.5, 1, 1.5, 2].map(value => <option key={value} value={value}>{value}×</option>)}
      </select>
      <button
        type="button"
        className="ss-transport-slowmo"
        disabled={disabled}
        aria-pressed={isHalfSpeed}
        title={isHalfSpeed ? 'Return to 1× speed' : '0.5× slow-motion inspection'}
        onClick={() => setRate(isHalfSpeed ? 1 : 0.5)}
      >
        0.5×
      </button>
    </div>
    <input className="ss-transport-scrubber" aria-label="Shot frame" type="range" min={0} max={lastFrame} step={1} disabled={disabled}
      value={frame} onChange={e => seek(Number(e.target.value))} />
    <small className="ss-transport-shot-count">Shot {clock.shotIndex + 1} of {shotCount}</small>
    <output className="ss-transport-meta" aria-live="off">
      {formatTimecode(frame / fps)} / {formatTimecode(duration)} · Frame {frame}/{lastFrame} · {fps} fps
    </output>
  </div>;
}
