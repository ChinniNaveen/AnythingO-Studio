import { normalizeStage } from '../electron/scene-plan.mjs';
import { useId, useRef, useState } from 'react';
import { actorAt, unpackActorKey } from './actor-path.mjs';
import { cameraAt } from './camera-motion.mjs';
import { fovForMm, mmForFov } from './framing-check.mjs';

const width = 640;
const height = 360;
const faces = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]];
const packActorKeys = (unpacked) => {
  const hasElevation = unpacked.some(([, , y]) => y !== 0);
  return unpacked.map(([t, x, y, z]) => hasElevation ? [t, x, y, z] : [t, x, z]);
};

export default function SceneStage({ plan, mode, selected, disabled, onSelect, onPlace, onPathChange, shot, shotIndex = 0, progress = 0, seconds = 0 }) {
  const radarId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [angle, setAngle] = useState(Math.PI / 5);
  const drag = useRef(null);
  // Base view: zoom and pan (null = fit to what is on the stage), the actor being blocked, and what is under the pointer.
  const [view, setView] = useState(null);
  const [actor, setActor] = useState(null);
  const [hover, setHover] = useState(null);
  const [cursor, setCursor] = useState(null);
  const offset = (progress) => ({
    x: shot?.characterMovement === 'left' ? -progress : shot?.characterMovement === 'right' ? progress : 0,
    y: shot?.characterMovement === 'forward' ? -progress : 0,
  });
  const movement = offset(progress);
  // Issue #81: an actor with a timed path stands where the path says (stage Y is editor -Z).
  const pathEntryOf = (index) => shot?.actorPaths?.find(item => item.actor === index);
  const pathOf = (index) => pathEntryOf(index)?.keys;
  const actorSpot = (index) => {
    const entry = pathEntryOf(index);
    if (entry?.keys) { const at = actorAt(entry.keys, seconds, { fallAt: entry.fallAt }); return { x: at.x, y: -at.z }; }
    return { x: (index - (plan.characters.length - 1) / 2) * 1.35 + movement.x, y: movement.y };
  };
  const headingOf = (index) => { const entry = pathEntryOf(index); return entry?.keys ? actorAt(entry.keys, seconds, { fallAt: entry.fallAt }).heading : 0; };
  const base = mode === 'base';
  const props = plan.props || [];
  const stage = normalizeStage(plan.stage);
  const halfX = stage.width / 2, halfY = stage.depth / 2;
  const floor = [[-halfX, -halfY], [halfX, -halfY], [halfX, halfY], [-halfX, halfY]];
  const fitAll = Math.min((width - 46) / stage.width, (height - 46) / stage.depth);
  const spots = [...props.filter(prop => !prop.hidden).map(prop => [prop.x, prop.y]), ...plan.characters.map((_, index) => actorSpot(index)).map(({ x, y }) => [x, y]),
    ...(shot?.actorPaths || []).flatMap(path => path.keys.map(key => { const [, x, , z] = unpackActorKey(key); return [x, -z]; }))].filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const fitted = (() => {
    if (!spots.length) return { zoom: 1, cx: 0, cy: 0 };
    const xs = spots.map(([x]) => x), ys = spots.map(([, y]) => y);
    const spanX = Math.max(4, Math.max(...xs) - Math.min(...xs) + 3), spanY = Math.max(4, Math.max(...ys) - Math.min(...ys) + 3);
    const zoom = Math.max(1, Math.min(8, Math.min((width - 46) / spanX, (height - 46) / spanY) / fitAll));
    return { zoom, cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2 };
  })();
  const camera = view || fitted;
  const pixelsPerMetre = fitAll * (base ? camera.zoom : 1);
  const xLines = Math.floor(halfX / stage.spacing);
  const yLines = Math.floor(halfY / stage.spacing);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const depth = (x, y) => x * s + y * c;
  const project = ([x, y, z = 0]) => base
    ? [width / 2 + (x - camera.cx) * pixelsPerMetre, height / 2 - (y - camera.cy) * pixelsPerMetre]
    : [width / 2 + (x * c - y * s) * 30, height / 2 - depth(x, y) * 15 - z * 32];
  const line = (a, b, key, major) => {
    const [x1, y1] = project(a);
    const [x2, y2] = project(b);
    return <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={major ? '#9fb0c3' : '#8090a2'} strokeOpacity={major ? .5 : base ? .16 : .35} strokeWidth={major ? 1.2 : 1} />;
  };
  const objects = [
    ...(plan.setting === 'interior' ? [{ name: 'Set wall', x: 0, y: 4, w: 12, d: .2, h: 3.5 },
      { name: 'Side wall', x: -6, y: 0, w: .2, d: 8, h: 3.5 }] : []),
    ...plan.characters.map((person, index) => ({ name: person.name || 'Character', ...actorSpot(index), actor: index, w: .55, d: .35, h: 1.72, color: actor === index ? '#ffd370' : '#54b0c5' })),
    ...props.map((prop, index) => ({ name: prop.name, kind: prop.kind, x: prop.x, y: prop.y, index, hidden: prop.hidden, locked: prop.locked,
      sx: prop.scale?.[0] ?? 1, sz: prop.scale?.[2] ?? 1, turn: prop.rotation?.[1] ?? 0, w: prop.kind === 'wall' ? 2.5 : 1,
      d: prop.kind === 'wall' ? .2 : 1, h: prop.kind === 'wall' ? 2.5 : 1, color: prop.kind === 'glb' ? '#9c86cb' : '#8399ac' })),
  ];
  const points = (items) => items.map((item) => project(item).join(',')).join(' ');
  const toStage = (event) => {
    const svg = event.currentTarget.ownerSVGElement || event.currentTarget;
    const transform = svg.getScreenCTM();
    if (!transform) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
    return { x: camera.cx + (point.x - width / 2) / pixelsPerMetre, y: camera.cy + (height / 2 - point.y) / pixelsPerMetre, px: point.x, py: point.y };
  };
  const inside = ({ x, y }) => Math.abs(x) <= halfX && Math.abs(y) <= halfY;
  const movable = index => base && !disabled && props[index] && !props[index].locked && !props[index].hidden;
  const keysOf = index => pathOf(index) || [];
  const snapStep = stage.snap || 0;
  const round = value => { const v = snapStep ? Math.round(value / snapStep) * snapStep : value; return Math.round(v * 100) / 100; };
  const time = Math.round(Math.min(shot?.duration ?? 0, seconds) * 100) / 100;
  const setKeys = (index, keys) => onPathChange?.(index, keys);
  const place = (event) => {
    const dragged = drag.current?.moved;
    drag.current = null; // the click that ends a drag or pan places nothing
    if (!base || disabled || dragged) return;
    const at = toStage(event);
    if (!at || !inside(at)) return;
    // Blocking an actor: a click on the floor puts their keyframe for the playhead time there.
    if (actor !== null && onPathChange && plan.characters[actor]) {
      const current = keysOf(actor).map(unpackActorKey);
      const sameTime = current.find(([t]) => t === time);
      const previous = current.filter(([t]) => t < time).at(-1);
      const inheritedY = sameTime ? sameTime[2] : (previous ? previous[2] : 0);
      const rest = current.filter(([t]) => t !== time);
      if (rest.length < 12) {
        const next = [...rest, [time, round(at.x), inheritedY, round(-at.y)]].sort((a, b) => a[0] - b[0]);
        setKeys(actor, packActorKeys(next));
      }
      return;
    }
    if (movable(selected)) onPlace(selected, at);
  };
  const startDrag = (event, target) => {
    if (!base || disabled) return;
    event.stopPropagation();
    // Freeze the view while dragging (an auto-fit view would shift under the pointer) and keep where it was grabbed.
    if (!view) setView(camera);
    const at = toStage(event);
    const origin = target.prop !== undefined ? [props[target.prop].x, props[target.prop].y]
      : target.key !== undefined ? (() => { const [, kx, , kz] = unpackActorKey(keysOf(target.actorIndex)[target.key]); return [kx, -kz]; })() : null;
    drag.current = { ...target, moved: false, grab: at && origin ? [origin[0] - at.x, origin[1] - at.y] : [0, 0] };
    (event.currentTarget.setPointerCapture ? event.currentTarget : event.currentTarget.ownerSVGElement)?.setPointerCapture?.(event.pointerId);
  };
  const keyNudge = (event) => {
    if (!base || !movable(selected)) return;
    const step = (event.shiftKey ? 1 : stage.snap || .1);
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
    if (!move) return;
    event.preventDefault();
    onPlace(selected, { x: props[selected].x + move[0], y: props[selected].y + move[1] });
  };
  const zoomBy = (factor, at) => setView(current => {
    const from = current || fitted;
    const zoom = Math.max(1, Math.min(12, from.zoom * factor));
    if (!at) return { ...from, zoom };
    // Keep the point under the pointer where it is.
    const k = 1 - from.zoom / zoom;
    return { zoom, cx: from.cx + (at.x - from.cx) * k, cy: from.cy + (at.y - from.cy) * k };
  });
  const showLabel = (item) => item.actor !== undefined || item.index === selected || hover === (item.actor !== undefined ? 'a' + item.actor : 'p' + item.index) || pixelsPerMetre >= 42;
  const actorSpots3D = (plan.characters || []).map((_, index) => {
    const entry = pathEntryOf(index);
    if (entry?.keys) {
      const at = actorAt(entry.keys, seconds, { fallAt: entry.fallAt });
      return [at.x, at.y || 0, at.z];
    }
    const spot = actorSpot(index);
    return [spot.x, 0, -spot.y];
  });
  const assignedCamera = (plan.cameras || []).find((c) => c.id === shot?.cameraId);
  const camPose = shot?.camera && typeof shot.camera === 'object' && Array.isArray(shot.camera.position)
    ? {
        position: shot.camera.position,
        target: Array.isArray(shot.camera.target) ? shot.camera.target : [0, 1, 0],
        fov: Number.isFinite(shot.camera.fov)
          ? shot.camera.fov
          : Number.isFinite(shot.camera.lens)
            ? fovForMm(shot.camera.lens)
            : 50,
      }
    : cameraAt(assignedCamera, shot, seconds, actorSpots3D, shotIndex);
  const camStage = [camPose.position[0], -camPose.position[2]];
  const tgtStage = [camPose.target[0], -camPose.target[2]];
  const camDx = tgtStage[0] - camStage[0];
  const camDy = tgtStage[1] - camStage[1];
  const camDist = Math.hypot(camDx, camDy);
  const camFx = camDist > 1e-4 ? camDx / camDist : 0;
  const camFy = camDist > 1e-4 ? camDy / camDist : 1;
  const camRx = camFy;
  const camRy = -camFx;
  const clampedFov = Math.max(10, Math.min(120, Number(camPose.fov) || 50));
  const lensMm = Math.round(
    shot?.camera && typeof shot.camera === 'object' && Number.isFinite(shot.camera.lens)
      ? shot.camera.lens
      : mmForFov(clampedFov)
  );
  const hHalfTan = Math.min(2.2, Math.max(0.08, Math.tan((clampedFov * Math.PI) / 360) * (16 / 9)));
  const coneLen = Math.max(3.5, Math.min(Math.max(stage.width, stage.depth) * 0.75, camDist > 0.4 ? camDist * 1.25 : 7));
  const coneLeft = [camStage[0] + camFx * coneLen - camRx * coneLen * hHalfTan, camStage[1] + camFy * coneLen - camRy * coneLen * hHalfTan, 0.04];
  const coneRight = [camStage[0] + camFx * coneLen + camRx * coneLen * hHalfTan, camStage[1] + camFy * coneLen + camRy * coneLen * hHalfTan, 0.04];
  const camOrigin = [camStage[0], camStage[1], 0.04];
  const camTargetPt = [tgtStage[0], tgtStage[1], 0.04];
  const camLabel = assignedCamera?.name || (typeof shot?.camera === 'string' ? shot.camera.toUpperCase() : 'CAM');
  const [camPx, camPy] = project(camOrigin);
  const [camFwdPx, camFwdPy] = project([camStage[0] + camFx, camStage[1] + camFy, 0.04]);
  const [coneEndPx, coneEndPy] = project([camStage[0] + camFx * coneLen, camStage[1] + camFy * coneLen, 0.04]);
  const [tgtPx, tgtPy] = project(camTargetPt);
  const camRotDeg = (Math.atan2(camFwdPy - camPy, camFwdPx - camPx) * 180) / Math.PI;
  const camOnCanvas = camPx >= 10 && camPx <= width - 10 && camPy >= 10 && camPy <= height - 10;

  return <div className="ss-blockout">
    <div className="ss-viewport ss-live-stage">
      <svg viewBox={`0 0 ${width} ${height}`} aria-label={base ? 'Top-down placement grid' : 'Orbitable scene blockout'}
        onClick={place} tabIndex={base ? 0 : undefined} onKeyDown={keyNudge}
        onWheel={(event) => { if (base) zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15, toStage(event)); }}
        onPointerDown={(event) => {
          if (base) { drag.current = { pan: true, start: toStage(event), from: camera, moved: false }; return; }
          drag.current = { x: event.clientX, angle };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={(event) => {
          const current = drag.current;
          if (base) { const at = toStage(event); if (at) setCursor({ x: round(at.x), z: round(-at.y) }); }
          if (!current) return;
          if (!base) { setAngle(current.angle + (event.clientX - current.x) / 110); return; }
          const at = toStage(event);
          if (!at) return;
          if (current.pan) {
            const dx = (at.px - current.start.px) / pixelsPerMetre, dy = (at.py - current.start.py) / pixelsPerMetre;
            if (Math.hypot(dx, dy) * pixelsPerMetre > 3) { current.moved = true; setView({ ...current.from, cx: current.from.cx - dx, cy: current.from.cy + dy }); }
            return;
          }
          const to = { x: at.x + (current.grab?.[0] || 0), y: at.y + (current.grab?.[1] || 0) };
          if (!inside(to)) return;
          current.moved = true;
          if (current.prop !== undefined) onPlace(current.prop, to);
          if (current.key !== undefined) {
            const next = keysOf(current.actorIndex).map(unpackActorKey)
              .map((key, n) => n === current.key ? [key[0], round(to.x), key[2], round(-to.y)] : key);
            setKeys(current.actorIndex, packActorKeys(next));
          }
        }} onPointerUp={() => { if (!base) drag.current = null; else if (drag.current) drag.current = { moved: drag.current.moved, ended: true }; }}
        onPointerCancel={() => { drag.current = null; }} onPointerLeave={() => setCursor(null)}
        onLostPointerCapture={() => { if (!base) drag.current = null; }}>
        <defs>
          <linearGradient id={`fov-${radarId}`} x1={camPx} y1={camPy} x2={coneEndPx} y2={coneEndPy} gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.34" />
            <stop offset="65%" stopColor="#38bdf8" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        <polygon points={points(floor)} fill={base ? '#1f2b38' : '#293746'} stroke={base ? '#5b6e82' : 'none'} strokeWidth="1.5" />
        {stage.grid && Array.from({ length: xLines * 2 + 1 }, (_, i) => {
          const x = (i - xLines) * stage.spacing;
          return line([x, -halfY], [x, halfY], `x${i}`, base && Math.abs(x) % 5 < 1e-6);
        })}
        {stage.grid && Array.from({ length: yLines * 2 + 1 }, (_, i) => {
          const y = (i - yLines) * stage.spacing;
          return line([-halfX, y], [halfX, y], `y${i}`, base && Math.abs(y) % 5 < 1e-6);
        })}
        <g className="ss-stage-camera-radar" pointerEvents="none" aria-hidden="true">
          <polygon className="ss-radar-fov-cone" points={points([camOrigin, coneLeft, coneRight])}
            fill={`url(#fov-${radarId})`} stroke="#38bdf8" strokeOpacity="0.52" strokeWidth="1.2" />
          <line x1={camPx} y1={camPy} x2={tgtPx} y2={tgtPy}
            stroke="#fbbf24" strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="4 4" />
          <circle cx={tgtPx} cy={tgtPy} r="3.5" fill="none" stroke="#fbbf24" strokeOpacity="0.82" strokeWidth="1.4" />
          <g transform={`translate(${camPx} ${camPy}) rotate(${camRotDeg})`}>
            <rect x="-7" y="-5" width="11" height="10" rx="2" fill="#0f1720" stroke="#fbbf24" strokeWidth="1.8" />
            <polygon points="4,-3 10,-5.5 10,5.5 4,3" fill="#fbbf24" stroke="#0f1720" strokeWidth="1" />
            <circle cx="-1.5" cy="0" r="2" fill="#38bdf8" />
          </g>
          {camOnCanvas && <text x={camPx} y={camPy - 11} textAnchor="middle" fontSize="10.5" fontWeight="600"
            fill="#fde68a" paintOrder="stroke" stroke="#0f1720" strokeWidth="3">{camLabel} · {lensMm}mm</text>}
        </g>
        {!base && <text x="10" y="18" fill="#f1f5f9" fontSize="12">{stage.width} × {stage.depth} m · {stage.spacing} m grid</text>}
        {base && (() => { const bar = [1, 2, 5, 10].find(m => m * pixelsPerMetre >= 60) || 10; return <g pointerEvents="none" aria-hidden="true">
          <rect x="8" y="8" width="194" height="22" rx="6" fill="#0f1720" fillOpacity=".82" stroke="#38bdf8" strokeOpacity=".35" />
          <circle cx="19" cy="19" r="3.5" fill="#38bdf8" />
          <text x="27" y="23" fill="#e2e8f0" fontSize="11" fontWeight="600">2D Stage Radar · {lensMm}mm</text>
          <rect x="10" y={height - 30} width={bar * pixelsPerMetre + 64} height="22" rx="6" fill="#0f1720" fillOpacity=".8" />
          <line x1="18" y1={height - 19} x2={18 + bar * pixelsPerMetre} y2={height - 19} stroke="#f1f5f9" strokeWidth="2" />
          <line x1="18" y1={height - 23} x2="18" y2={height - 15} stroke="#f1f5f9" strokeWidth="2" />
          <line x1={18 + bar * pixelsPerMetre} y1={height - 23} x2={18 + bar * pixelsPerMetre} y2={height - 15} stroke="#f1f5f9" strokeWidth="2" />
          <text x={26 + bar * pixelsPerMetre} y={height - 15} fill="#f1f5f9" fontSize="11">{bar} m</text>
          {cursor && <><rect x={width - 150} y={height - 30} width="142" height="22" rx="6" fill="#0f1720" fillOpacity=".8" />
            <text x={width - 79} y={height - 15} textAnchor="middle" fill="#ffd370" fontSize="11">X {cursor.x.toFixed(2)} m · Z {cursor.z.toFixed(2)} m</text></>}
          <rect x={width - 150} y="8" width="142" height="22" rx="6" fill="#0f1720" fillOpacity=".8" />
          <text x={width - 79} y="23" textAnchor="middle" fill="#cbd5e1" fontSize="11">{stage.width} × {stage.depth} m · {Math.round(camera.zoom * 10) / 10}×</text>
        </g>; })()}
        {objects.filter(object => !object.hidden).sort((a, b) => depth(b.x, b.y) - depth(a.x, a.y)).map((item, i) => {
          const { x, y, w, d, h, name, index, color } = item;
          const hoverKey = item.actor !== undefined ? 'a' + item.actor : 'p' + index;
          const footprint = [[x-w/2,y-d/2], [x+w/2,y-d/2], [x+w/2,y+d/2], [x-w/2,y+d/2]];
          const vertices = [...footprint, ...footprint.map(([x, y]) => [x, y, h])];
          const selectedProp = index !== undefined && index === selected;
          const [labelX, labelY] = project([x, y, base ? 0 : h]);
          const blockingOverProp = base && actor !== null && index !== undefined;
          return <g key={i} pointerEvents={blockingOverProp ? 'none' : undefined} onPointerEnter={() => setHover(hoverKey)} onPointerLeave={() => setHover(current => current === hoverKey ? null : current)}
            style={base && (index !== undefined || item.actor !== undefined) ? { cursor: index !== undefined && movable(index) ? 'move' : 'pointer' } : undefined}
            onPointerDown={base && index !== undefined && !blockingOverProp ? (event) => { onSelect(index); setActor(null); if (movable(index)) startDrag(event, { prop: index }); } : undefined}
            onClick={base && (index !== undefined || item.actor !== undefined) && !blockingOverProp ? (event) => {
              event.stopPropagation();
              drag.current = null;
              if (item.actor !== undefined) { setActor(current => current === item.actor ? null : item.actor); onSelect(null); }
            } : undefined}>
            <title>{name}</title>
            {base ? <BaseMark item={item} project={project} ppm={pixelsPerMetre} selected={selectedProp} hover={hover === hoverKey}
              heading={item.actor !== undefined ? headingOf(item.actor) : 0} blocking={actor === item.actor && item.actor !== undefined} /> :
            faces.map((face, n) =>
              <polygon key={n} points={points(face.map((v) => vertices[v]))} fill={color || '#596c7c'}
                fillOpacity={n === 4 ? 1 : .8} stroke={selectedProp ? '#ffd370' : '#27313e'} strokeWidth={selectedProp ? 2 : 1} />)}
            {(!base || showLabel(item)) && <text x={labelX} y={labelY + (base ? Math.max(14, (item.actor !== undefined ? .3 : d * item.sz / 2) * pixelsPerMetre + 13) : -6)} textAnchor="middle"
              fontSize="11" fontWeight={selectedProp || item.actor !== undefined ? 600 : 400} fill="#f1f5f9" pointerEvents="none"
              paintOrder="stroke" stroke="#16202b" strokeWidth="3">{name}</text>}
          </g>;
        })}
        {plan.characters.map((person, index) => {
          const path = pathOf(index);
          if (path) {
            const unpacked = path.map(unpackActorKey);
            const dots = unpacked.map(([, x, , z]) => project([x, -z, .05]));
            return <g key={`path-${index}`} aria-label={`${person.name || 'Character'} path`}>
              <polyline points={dots.map(dot => dot.join(',')).join(' ')} fill="none" stroke="#ffd370" strokeWidth="3" strokeDasharray="5 4" pointerEvents="none" />
              {dots.map(([cx, cy], n) => <circle key={n} cx={cx} cy={cy} r={base && onPathChange ? 6 : 4} fill="#ffd370"
                stroke={actor === index ? '#1f2937' : 'none'} style={base && onPathChange ? { cursor: 'grab' } : undefined}
                aria-label={`${person.name || 'Character'} keyframe ${n + 1} at ${unpacked[n][0]} s`}
                onPointerDown={base && onPathChange ? event => { setActor(index); startDrag(event, { actorIndex: index, key: n }); } : undefined}
                onClick={base && onPathChange ? event => { event.stopPropagation(); drag.current = null; } : undefined}
                onDoubleClick={base && onPathChange ? event => { event.stopPropagation(); setKeys(index, packActorKeys(unpacked.filter((_, i) => i !== n))); } : undefined}>
                <title>{unpacked[n][0]} s{unpacked[n][2] ? ` · Y ${unpacked[n][2]} m` : ''} · double-click to remove</title></circle>)}
            </g>;
          }
          const x = (index - (plan.characters.length - 1) / 2) * 1.35;
          const end = offset(1);
          const a = project([x, 0, .05]);
          const b = project([x + end.x, end.y, .05]);
          return <g key={`path-${index}`} pointerEvents="none"><line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#ffd370" strokeWidth="3" strokeDasharray="5 4" /><circle cx={b[0]} cy={b[1]} r="4" fill="#ffd370" /></g>;
        })}
      </svg>
    </div>
    {/* A fixed slot, so selecting something never resizes the plan under the pointer. */}
    {base && <div className="ss-base-exact-slot">
    {props[selected] && actor === null && <div className="ss-row ss-base-exact" aria-label="Exact position">
      <b>{props[selected].name || 'Prop'}</b>
      <NumberField label="X (m)" value={props[selected].x} disabled={!movable(selected)} onCommit={x => onPlace(selected, { x, y: props[selected].y })} />
      <NumberField label="Z (m)" value={-props[selected].y} disabled={!movable(selected)} onCommit={z => onPlace(selected, { x: props[selected].x, y: -z })} />
      <small>Snaps to {snapStep || 'no'} {snapStep ? 'm' : 'snap'} · same X and Z as the 3D view.</small>
    </div>}
    {actor !== null && plan.characters[actor] && keysOf(actor).length > 0 && <div className="ss-base-exact" aria-label="Exact keyframes">
      {keysOf(actor).map(unpackActorKey).map(([t, x, y, z], n, all) => <div className="ss-row" key={`${t}:${n}`}>
        <b>{t} s</b>
        <NumberField label="X (m)" value={x} onCommit={value => setKeys(actor, packActorKeys(all.map((key, i) => i === n ? [key[0], round(value), key[2], key[3]] : key)))} />
        <NumberField label="Y (m)" value={y} onCommit={value => setKeys(actor, packActorKeys(all.map((key, i) => i === n ? [key[0], key[1], round(value), key[3]] : key)))} />
        <NumberField label="Z (m)" value={z} onCommit={value => setKeys(actor, packActorKeys(all.map((key, i) => i === n ? [key[0], key[1], key[2], round(value)] : key)))} />
        {n > 0 && <small>{(Math.hypot(x - all[n - 1][1], z - all[n - 1][3]) / Math.max(.01, t - all[n - 1][0])).toFixed(2)} m/s</small>}
      </div>)}
    </div>}
    </div>}
    <div className="ss-row ss-stage-tools">
      {base ? <><label>Prop to place <select value={props[selected] ? selected : ''} onChange={(event) => { setActor(null); onSelect(event.target.value === '' ? null : Number(event.target.value)); }}>
        <option value="">Select a prop</option>
        {props.map((prop, index) => <option value={index} key={index}>{prop.name}</option>)}
      </select></label>
      {onPathChange && plan.characters.length > 0 && <label>Block actor <select value={actor ?? ''} onChange={(event) => { setActor(event.target.value === '' ? null : Number(event.target.value)); onSelect(null); }}>
        <option value="">None</option>
        {plan.characters.map((person, index) => <option value={index} key={index}>{person.name || `Character ${index + 1}`}</option>)}
      </select></label>}
      <button type="button" onClick={() => zoomBy(1.4)}>Zoom in</button>
      <button type="button" onClick={() => zoomBy(1 / 1.4)}>Zoom out</button>
      <button type="button" onClick={() => setView(null)}>Fit</button>
      {actor !== null && plan.characters[actor] && (
        <small className="ss-stage-blocking-hint">{`Click the floor to put ${plan.characters[actor].name || 'this actor'} there at ${time} s. Drag a keyframe to move it, double-click to remove.`}</small>
      )}</> :
        <><button type="button" onClick={() => setAngle(angle - Math.PI / 8)}>Orbit left</button>
          <button type="button" onClick={() => setAngle(angle + Math.PI / 8)}>Orbit right</button></>}
    </div>
  </div>;
}

const KIND_COLOURS = { box: ['#8aa0b4', '#5f7488'], wall: ['#c2b8a3', '#8a7f6a'], glb: ['#a78bfa', '#6d55c4'] };

/** One prop or actor in the top-down Base view, drawn at its real footprint and turn. */
function BaseMark({ item, project, ppm, selected, hover, heading, blocking }) {
  const [px, py] = project([item.x, item.y]);
  if (item.actor !== undefined) {
    const r = Math.max(7, .3 * ppm);
    const dx = Math.sin(heading) * r * 1.6, dy = -Math.cos(heading) * r * 1.6;
    return <g>
      {(blocking || hover) && <circle cx={px} cy={py} r={r + 5} fill="none" stroke="#ffd370" strokeWidth="2" strokeDasharray={blocking ? '0' : '3 3'} />}
      <line x1={px} y1={py} x2={px + dx} y2={py + dy} stroke={blocking ? '#ffd370' : '#7dd3e6'} strokeWidth="3" strokeLinecap="round" />
      <circle cx={px} cy={py} r={r} fill={blocking ? '#ffd370' : '#3aa6c0'} stroke="#e6f6fa" strokeWidth="2" />
      <text x={px} y={py + 4} textAnchor="middle" fontSize={Math.min(13, r)} fontWeight="700" fill="#0f1720" pointerEvents="none">{(item.name || '?')[0].toUpperCase()}</text>
    </g>;
  }
  const [fill, edge] = KIND_COLOURS[item.kind] || KIND_COLOURS.box;
  const w = Math.max(6, item.w * item.sx * ppm), d = Math.max(item.kind === 'wall' ? 3 : 6, item.d * item.sz * ppm);
  return <g transform={`rotate(${-item.turn} ${px} ${py})`}>
    {(selected || hover) && <rect x={px - w / 2 - 4} y={py - d / 2 - 4} width={w + 8} height={d + 8} rx="5" fill="none"
      stroke="#ffd370" strokeWidth={selected ? 2.5 : 1.5} strokeDasharray={selected ? '0' : '3 3'} />}
    <rect x={px - w / 2} y={py - d / 2} width={w} height={d} rx={item.kind === 'wall' ? 1 : 3} fill={fill} fillOpacity={item.locked ? .55 : .95} stroke={edge} strokeWidth="1.5" />
    {item.kind === 'glb' && <path d={`M${px - 5} ${py} L${px} ${py - 5} L${px + 5} ${py} L${px} ${py + 5} Z`} fill="#ede9fe" pointerEvents="none" />}
    {item.locked && <text x={px} y={py + 4} textAnchor="middle" fontSize="10" fill="#0f1720" pointerEvents="none">🔒</text>}
  </g>;
}

/** A metre value typed exactly; it applies on Enter or when the field loses focus. */
function NumberField({ label, value, disabled, onCommit }) {
  const [text, setText] = useState(null);
  const shown = text ?? (Number.isFinite(value) ? String(Math.round(value * 100) / 100) : '');
  const commit = () => { const n = Number(text); if (text !== null && text.trim() !== '' && Number.isFinite(n)) onCommit(n); setText(null); };
  return <label>{label}<input type="number" step="0.05" value={shown} disabled={disabled}
    onChange={event => setText(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') commit(); }} /></label>;
}
