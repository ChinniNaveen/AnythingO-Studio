import { useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { fileUrl } from './MediaPreview.jsx';
import MediaZoom from './MediaZoom.jsx';
import { plainError } from './plain-error.mjs';

const ANGLE_PRESETS = [
  'Wide / Establishing',
  'Reverse Angle',
  'Close Detail',
  'Exterior',
  'Interior',
];
const MAX_ANGLES = 12;

const FIELD_STYLE = {
  backgroundColor: 'var(--fd-bg, var(--st-bg, #0b0c10))',
  color: 'var(--fd-text, var(--st-text, #f0f2f6))',
  border: '1px solid var(--fd-line, var(--st-line-strong, rgb(255 255 255 / 0.16)))',
  borderRadius: 8,
  padding: '6px 9px',
  fontSize: 13,
  minWidth: 0,
};

const SELECT_STYLE = {
  ...FIELD_STYLE,
  padding: '6px 32px 6px 9px',
};

async function pickLocationAngleImage(desktop) {
  if (desktop?.filmBoardPickMedia) return desktop.filmBoardPickMedia('image');
  if (desktop?.pickMediaFile) return desktop.pickMediaFile('image');
  return null;
}

/**
 * Multi-angle location plates editor for a single location.
 * Keeps up to 12 reference angles (Wide / Establishing, Reverse Angle, Close Detail, Exterior, Interior, or custom).
 */
export default function LocationAnglesEditor({
  location,
  desktop,
  busy = false,
  onUpdateAngle,
  onGenerateAngle,
}) {
  const [preset, setPreset] = useState(ANGLE_PRESETS[0]);
  const [customLabel, setCustomLabel] = useState('');
  const [draftLabels, setDraftLabels] = useState({});
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const next = {};
    for (const angle of Array.isArray(location?.angles) ? location.angles : []) {
      if (angle?.id) next[angle.id] = String(angle.label || '');
    }
    setDraftLabels(next);
  }, [location?.key, location?.angles]);

  if (!location) return null;

  const angles = Array.isArray(location.angles) ? location.angles : [];
  const atLimit = angles.length >= MAX_ANGLES;
  const isBusy = busy || working;
  const canPick = !!(desktop?.filmBoardPickMedia || desktop?.pickMediaFile);

  const runUpdate = async (payload) => {
    if (!onUpdateAngle) return;
    setWorking(true);
    setError('');
    try {
      await onUpdateAngle(payload);
    } catch (err) {
      setError(plainError(err?.message || err, 'Could not update the location angle.'));
    } finally {
      setWorking(false);
    }
  };

  const commitRename = async (angle) => {
    const raw = Object.hasOwn(draftLabels, angle.id) ? draftLabels[angle.id] : angle.label;
    const trimmed = String(raw || '').trim().slice(0, 80);
    if (!trimmed) {
      setDraftLabels((prev) => ({ ...prev, [angle.id]: String(angle.label || '') }));
      return;
    }
    if (trimmed === String(angle.label || '').trim()) return;
    await runUpdate({ action: 'rename', key: location.key, angleId: angle.id, label: trimmed });
  };

  const handlePickImage = async (angle) => {
    setError('');
    try {
      const file = await pickLocationAngleImage(desktop);
      if (!file) return;
      await runUpdate({ action: 'setImage', key: location.key, angleId: angle.id, image: file });
    } catch (err) {
      setError(plainError(err?.message || err, 'Could not choose that picture.'));
    }
  };

  const newAngleLabel = (preset === '__custom__' ? customLabel : customLabel || preset).trim().slice(0, 80);

  const handleAdd = async () => {
    if (!newAngleLabel || atLimit || isBusy) return;
    await runUpdate({ action: 'add', key: location.key, label: newAngleLabel, image: '' });
    setCustomLabel('');
    const usedLabels = new Set([...angles.map((a) => a.label.toLowerCase()), newAngleLabel.toLowerCase()]);
    const nextPreset = ANGLE_PRESETS.find((p) => !usedLabels.has(p.toLowerCase()));
    if (nextPreset) setPreset(nextPreset);
  };

  return (
    <section
      className="location-angles-editor"
      aria-label={`Reference angles for ${location.name || 'location'}`}
      style={{
        display: 'grid',
        gap: 10,
        marginTop: 12,
        padding: 12,
        borderRadius: 10,
        border: '1px solid var(--fd-line, var(--st-line, rgb(255 255 255 / 0.12)))',
        backgroundColor: 'var(--fd-raised, var(--st-raised, #1c2430))',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <strong style={{ fontSize: 13 }}>Reference angles</strong>
        <small style={{ color: 'var(--fd-dim, var(--st-dim, #929aa8))' }}>
          {angles.length} / {MAX_ANGLES}
        </small>
      </div>

      {angles.length === 0 ? (
        <p className="hint" style={{ margin: 0, fontSize: 12.5 }}>
          Add extra camera angles so close-ups, reverse shots and details stay consistent in this place.
        </p>
      ) : (
        <ul
          className="location-angles-list"
          style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}
        >
          {angles.map((angle) => {
            const labelValue = Object.hasOwn(draftLabels, angle.id) ? draftLabels[angle.id] : String(angle.label || '');
            const previewUrl = angle.image ? fileUrl(angle.image) : '';
            return (
              <li
                key={angle.id}
                className="location-angle-row"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '76px minmax(0, 1fr)',
                  gap: 10,
                  alignItems: 'center',
                  padding: 8,
                  borderRadius: 8,
                  border: '1px solid var(--fd-line, var(--st-line, rgb(255 255 255 / 0.1)))',
                  backgroundColor: 'var(--fd-panel, var(--st-panel, #13151c))',
                }}
              >
                <div
                  className="location-angle-thumb-box"
                  style={{
                    width: 76,
                    height: 54,
                    borderRadius: 6,
                    overflow: 'hidden',
                    display: 'grid',
                    placeItems: 'center',
                    border: '1px solid var(--fd-line, var(--st-line, rgb(255 255 255 / 0.1)))',
                    backgroundColor: 'var(--fd-bg, var(--st-bg, #0b0c10))',
                    color: 'var(--fd-dim, var(--st-dim, #929aa8))',
                  }}
                >
                  {previewUrl ? (
                    <MediaZoom
                      src={previewUrl}
                      label={angle.label || 'Angle picture'}
                      className="media-zoom-thumb"
                    >
                      <img
                        src={previewUrl}
                        alt={angle.label || 'Location angle'}
                        loading="lazy"
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                    </MediaZoom>
                  ) : (
                    <span title="No picture yet" aria-label="No picture yet" style={{ display: 'inline-flex' }}>
                      <LineIcon name="picture" size={18} />
                    </span>
                  )}
                </div>

                <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
                  <input
                    type="text"
                    maxLength={80}
                    aria-label={`Angle label for ${angle.label || angle.id}`}
                    value={labelValue}
                    disabled={isBusy}
                    onChange={(e) => setDraftLabels((prev) => ({ ...prev, [angle.id]: e.target.value }))}
                    onBlur={() => commitRename(angle)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename(angle);
                      }
                    }}
                    style={{ ...FIELD_STYLE, width: '100%' }}
                  />

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <button
                      type="button"
                      disabled={isBusy || !canPick}
                      onClick={() => handlePickImage(angle)}
                      style={{ fontSize: 12, padding: '4px 8px' }}
                    >
                      <LineIcon name="picture" size={13} /> Pick image
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || !onGenerateAngle}
                      onClick={() => onGenerateAngle?.(angle, location)}
                      style={{ fontSize: 12, padding: '4px 8px' }}
                    >
                      <LineIcon name="sparkle" size={13} /> Generate
                    </button>
                    {angle.image && onUpdateAngle && (
                      <button
                        type="button"
                        disabled={isBusy}
                        title="Clear picture from this angle (keeps file on disk)"
                        onClick={() => runUpdate({ action: 'setImage', key: location.key, angleId: angle.id, image: '' })}
                        style={{ fontSize: 12, padding: '4px 8px' }}
                      >
                        <LineIcon name="close" size={13} /> Clear
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      title="Remove this angle (keeps picture file on disk)"
                      onClick={() => runUpdate({ action: 'remove', key: location.key, angleId: angle.id })}
                      style={{ fontSize: 12, padding: '4px 8px', marginLeft: 'auto' }}
                    >
                      <LineIcon name="trash" size={13} /> Remove
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div
        className="location-angles-add"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}
      >
        <select
          aria-label="Angle preset"
          value={preset}
          disabled={isBusy || atLimit}
          onChange={(e) => {
            const val = e.target.value;
            setPreset(val);
            if (val !== '__custom__') setCustomLabel('');
          }}
          style={SELECT_STYLE}
        >
          {ANGLE_PRESETS.map((label) => (
            <option key={label} value={label}>{label}</option>
          ))}
          <option value="__custom__">Custom</option>
        </select>

        <input
          type="text"
          maxLength={80}
          aria-label="Custom angle label"
          value={customLabel}
          disabled={isBusy || atLimit}
          placeholder={preset === '__custom__' ? 'Custom angle name' : `Optional custom name (${preset})`}
          onChange={(e) => {
            const val = e.target.value;
            setCustomLabel(val);
            if (val.trim() && preset !== '__custom__') setPreset('__custom__');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          style={{ ...FIELD_STYLE, flex: '1 1 150px' }}
        />

        <button
          type="button"
          disabled={isBusy || atLimit || !newAngleLabel}
          onClick={handleAdd}
          style={{ fontSize: 12.5, padding: '6px 10px' }}
        >
          <LineIcon name="plus" size={14} /> Add angle
        </button>
      </div>

      {atLimit && (
        <small className="hint" style={{ color: 'var(--fd-dim, var(--st-dim, #929aa8))' }}>
          Maximum of {MAX_ANGLES} angles per location reached.
        </small>
      )}
      {error && (
        <p className="movie-message" role="alert" style={{ margin: 0, fontSize: 12.5 }}>
          {error}
        </p>
      )}
    </section>
  );
}
