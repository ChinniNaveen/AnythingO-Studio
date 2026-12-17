import { useMemo } from 'react';
import { PUPPET_DEFAULTS, PUPPET_POSES } from './actor-puppet.mjs';
import { POSE_SHORT_LABELS, computePuppetSkeleton2D } from './puppet-pose-svg.mjs';

const HEX = /^#[0-9a-f]{6}$/i;
const hexOr = (value, fallback) => (typeof value === 'string' && HEX.test(value.trim()) ? value.trim() : fallback);

/** Pure React forward-kinematics silhouette SVG for a single blocking puppet pose. */
export function PuppetPoseSvg({ poseId, puppet = null, className = 'ss-pose-svg' }) {
  const skel = useMemo(() => computePuppetSkeleton2D(poseId), [poseId]);
  const shirt = hexOr(puppet?.shirt, '#3b6ea5');
  const pants = hexOr(puppet?.pants, PUPPET_DEFAULTS.pants);
  const skin = hexOr(puppet?.skin, PUPPET_DEFAULTS.skin);
  const hair = hexOr(puppet?.hair, PUPPET_DEFAULTS.hair);

  const strokeFor = (part) => {
    if (part === 'shirt' || part === 'shirtFar') return shirt;
    if (part === 'pants' || part === 'pantsFar') return pants;
    return skin;
  };

  const showGround = skel.badge !== 'ledge' && skel.poseId !== 'fall';
  const ledgeY = Math.max(3, Math.min(skel.joints.leftHand.y, skel.joints.rightHand.y) - 1.5);
  const seatY = Math.min(58, skel.joints.hips.y + 3);

  return (
    <svg className={className} viewBox={skel.viewBox} aria-hidden="true">
      {showGround && <ellipse cx="28" cy={skel.groundY} rx="15" ry="2.6" fill="currentColor" fillOpacity="0.18" />}
      {skel.badge === 'ledge' && (
        <line x1="8" y1={ledgeY} x2="48" y2={ledgeY} stroke="currentColor" strokeOpacity="0.65" strokeWidth="2.4" strokeLinecap="round" />
      )}
      {skel.badge === 'seat' && (
        <path
          d={`M${skel.joints.hips.x - 10},${seatY} H${skel.joints.hips.x + 8} M${skel.joints.hips.x - 8},${seatY} V${skel.groundY}`}
          stroke="currentColor"
          strokeOpacity="0.45"
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
      )}
      {skel.badge === 'prop' && (
        <rect
          x={Math.min(44, skel.joints.rightHand.x + 1)}
          y={Math.max(4, skel.joints.rightHand.y - 4)}
          width="8"
          height="8"
          rx="1.6"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.72"
          strokeWidth="1.5"
        />
      )}
      {skel.badge === 'speed' && (
        <path d="M5,22 H13 M3,30 H12 M6,38 H13" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1.5" strokeLinecap="round" />
      )}
      {skel.badge === 'turn' && (
        <>
          <path d="M18,12 C12,12 10,18 15,20" stroke="currentColor" strokeOpacity="0.65" strokeWidth="1.5" strokeLinecap="round" fill="none" />
          <path d="M15,10 L18,12 L15,14" stroke="currentColor" strokeOpacity="0.65" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      )}
      {skel.badge === 'auto' && (
        <path d="M46,8 L47.2,11.2 L50.4,12.4 L47.2,13.6 L46,16.8 L44.8,13.6 L41.6,12.4 L44.8,11.2 Z" fill="currentColor" fillOpacity="0.72" />
      )}
      {skel.segments.map((seg) => (
        <line
          key={seg.id}
          x1={seg.x1}
          y1={seg.y1}
          x2={seg.x2}
          y2={seg.y2}
          stroke={strokeFor(seg.part)}
          strokeOpacity={seg.part.endsWith('Far') ? 0.62 : 1}
          strokeWidth={seg.width}
          strokeLinecap="round"
        />
      ))}
      <circle cx={skel.head.cx} cy={skel.head.cy} r={skel.head.r} fill={skin} />
      <path
        d={`M${skel.head.cx - skel.head.r * 0.95},${skel.head.cy - skel.head.r * 0.15} A${skel.head.r},${skel.head.r} 0 0 1 ${skel.head.cx + skel.head.r * 0.95},${skel.head.cy - skel.head.r * 0.15} Z`}
        fill={hair}
      />
      <circle cx={skel.nose.x} cy={skel.nose.y} r="1.15" fill={hair} fillOpacity="0.75" />
    </svg>
  );
}

/**
 * Visual 12-pose silhouette picker synced bidirectionally with a compact native <select>
 * so users pick action poses visually while keyboard users and accessibility/test selectors keep working.
 */
export default function StudioPosePicker({
  label = 'Default pose',
  value = 'auto',
  onChange,
  allowDefault = false,
  defaultLabel = 'Auto',
  puppet = null,
  disabled = false,
  className = '',
}) {
  const selectValue = allowDefault ? (value || '') : (value || 'auto');

  return (
    <div className={`ss-pose-picker${className ? ` ${className}` : ''}`}>
      <label className="ss-pose-select-row">
        <span>{label}</span>
        <select
          value={selectValue}
          disabled={disabled}
          onChange={(e) => onChange?.(allowDefault ? (e.target.value || undefined) : e.target.value)}
        >
          {allowDefault && <option value="">Character default ({defaultLabel})</option>}
          {PUPPET_POSES.map(([id, text]) => (
            <option key={id} value={id}>{text}</option>
          ))}
        </select>
      </label>

      {allowDefault && (
        <button
          type="button"
          className={`ss-pose-default-chip${!value ? ' active' : ''}`}
          aria-pressed={!value}
          disabled={disabled}
          onClick={() => onChange?.(undefined)}
        >
          Use character default ({defaultLabel})
        </button>
      )}

      <div className="ss-pose-grid" role="radiogroup" aria-label="Visual action poses">
        {PUPPET_POSES.map(([id, fullLabel]) => {
          const checked = selectValue === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={checked}
              title={fullLabel}
              disabled={disabled}
              className={`ss-pose-card${checked ? ' active' : ''}`}
              onClick={() => onChange?.(id)}
            >
              <PuppetPoseSvg poseId={id} puppet={puppet} />
              <span>{POSE_SHORT_LABELS[id] || fullLabel}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
