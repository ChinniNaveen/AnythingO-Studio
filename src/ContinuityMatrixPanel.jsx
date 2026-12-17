// Multi-Scene Continuity Matrix & Automated Audit Panel (Track 4C).
// Powered by ./continuity-matrix.mjs; displays Scene x Cast/Props/Light/Wardrobe with inherited vs override indicators,
// inline override editor (outfit, props, lighting, toneLock), automated findings banner, and 1-click remake actions.
import { useEffect, useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';
import {
  buildContinuityMatrix,
  analyzeContinuityIssues,
  resolveVariantSheetPath,
} from './continuity-matrix.mjs';

const INPUT_STYLE = {
  backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
  color: 'var(--st-text, var(--ink, #f0f2f6))',
  border: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))',
  borderRadius: 8,
  padding: '6px 10px',
  fontSize: 13,
  width: '100%',
};

function mergeFilmOverrides(film, localOverrides) {
  if (!film || !Object.keys(localOverrides).length) return film || {};
  const scenes = (Array.isArray(film.scenes) ? film.scenes : []).map((scene, idx) => {
    const sceneId = String(scene?.scene ?? scene?.id ?? idx + 1);
    const patch = localOverrides[sceneId];
    if (!patch) return scene;
    return {
      ...scene,
      setting: {
        ...(scene.setting || {}),
        ...(patch.lighting !== undefined ? { light: patch.lighting } : {}),
        ...(patch.toneLock !== undefined ? { toneLock: patch.toneLock } : {}),
      },
      continuity: {
        ...(scene.continuity || {}),
        cast: {
          ...(scene.continuity?.cast || {}),
          ...(patch.cast || {}),
        },
        props: {
          ...(scene.continuity?.props || {}),
          ...(patch.props || {}),
        },
      },
    };
  });
  return { ...film, scenes };
}

function sourceBadgeStyle(source) {
  if (source === 'override') {
    return {
      backgroundColor: 'var(--st-gold-wash, rgb(230 184 76 / 0.16))',
      border: '1px solid var(--st-gold, var(--accent, #e6b84c))',
      color: 'var(--st-text, var(--ink, #f0f2f6))',
    };
  }
  if (source === 'inherited') {
    return {
      backgroundColor: 'transparent',
      border: '1px dashed var(--st-line-strong, var(--line, rgb(255 255 255 / 0.22)))',
      color: 'var(--st-dim, var(--muted, #929aa8))',
    };
  }
  return {
    backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
    border: '1px solid var(--st-line, var(--line, rgb(255 255 255 / 0.1)))',
    color: 'var(--st-dim, var(--muted, #929aa8))',
  };
}

export default function ContinuityMatrixPanel({
  film,
  ssimByShot,
  toneShiftsByShot,
  existingSheets,
  onUpdateSceneContinuity,
  onGenerateVariantSheet,
  onSendToRemakeList,
  onSelectShot,
}) {
  const [localOverrides, setLocalOverrides] = useState({});
  const [editing, setEditing] = useState(null); // { sceneId, characterName, outfit, physicalState, props, lighting, toneLock }
  const [checkedOnce, setCheckedOnce] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    setLocalOverrides({});
    setEditing(null);
  }, [film?.name]);

  const effectiveFilm = useMemo(
    () => mergeFilmOverrides(film, localOverrides),
    [film, localOverrides],
  );

  const matrix = useMemo(
    () => buildContinuityMatrix(effectiveFilm),
    [effectiveFilm],
  );

  const analysis = useMemo(
    () => analyzeContinuityIssues(effectiveFilm, {
      ssimByShot: ssimByShot || {},
      toneShiftsByShot: toneShiftsByShot || {},
      matrix,
      existingSheets: existingSheets || null,
    }),
    [effectiveFilm, ssimByShot, toneShiftsByShot, matrix, existingSheets],
  );

  const openEditor = (sceneRow, characterName) => {
    const cell = sceneRow.cast[characterName];
    setError('');
    setStatus('');
    setEditing({
      sceneId: sceneRow.sceneId,
      sceneTitle: sceneRow.title,
      characterName,
      outfit: cell?.outfit || '',
      physicalState: cell?.physicalState || '',
      props: cell?.carriedProps || '',
      lighting: String(sceneRow.setting?.light || ''),
      toneLock: Boolean(sceneRow.setting?.toneLock),
    });
  };

  const handleSaveOverride = async () => {
    if (!editing) return;
    setError('');
    setStatus('');
    setBusyKey('save');
    const castPatch = {
      outfit: editing.outfit.trim(),
      physicalState: editing.physicalState.trim(),
      carriedProps: editing.props.trim(),
    };
    const scenePatch = {
      lighting: editing.lighting.trim(),
      toneLock: Boolean(editing.toneLock),
    };
    try {
      if (onUpdateSceneContinuity) {
        await onUpdateSceneContinuity({
          sceneId: editing.sceneId,
          characterName: editing.characterName,
          patch: castPatch,
          scenePatch,
        });
      }
      setLocalOverrides((prev) => {
        const cur = prev[editing.sceneId] || {};
        return {
          ...prev,
          [editing.sceneId]: {
            ...cur,
            lighting: scenePatch.lighting,
            toneLock: scenePatch.toneLock,
            cast: {
              ...(cur.cast || {}),
              [editing.characterName]: castPatch,
            },
          },
        };
      });
      setStatus(`Saved continuity override for ${editing.characterName} in Scene ${editing.sceneId}.`);
      setEditing(null);
    } catch (err) {
      setError(plainError(err) || 'Could not save continuity changes.');
    } finally {
      setBusyKey('');
    }
  };

  const handleGenerateVariant = async (sceneId, characterName, outfit) => {
    setError('');
    setStatus('');
    const targetPath = resolveVariantSheetPath(characterName, sceneId);
    const key = `variant:${sceneId}:${characterName}`;
    setBusyKey(key);
    try {
      if (onGenerateVariantSheet) {
        await onGenerateVariantSheet({ sceneId, characterName, outfit, targetPath });
      }
      setStatus(`Queued variant character sheet for ${characterName} (${targetPath}).`);
    } catch (err) {
      setError(plainError(err) || 'Could not start variant character sheet generation.');
    } finally {
      setBusyKey('');
    }
  };

  const handleSendRemakes = async () => {
    if (!analysis.remakeActions.length) return;
    setError('');
    setStatus('');
    setBusyKey('remake');
    try {
      if (onSendToRemakeList) {
        await onSendToRemakeList(analysis.remakeActions);
      }
      setStatus(`Sent ${analysis.remakeActions.length} item${analysis.remakeActions.length === 1 ? '' : 's'} to the re-make list.`);
    } catch (err) {
      setError(plainError(err) || 'Could not send items to the re-make list.');
    } finally {
      setBusyKey('');
    }
  };

  const runCheck = () => {
    setCheckedOnce(true);
    setError('');
    if (analysis.summary.total === 0) {
      setStatus('Continuity check passed: no wardrobe sheet, prop, lighting, or drift issues found.');
    } else {
      setStatus(
        `Continuity check found ${analysis.summary.total} item${analysis.summary.total === 1 ? '' : 's'} (${analysis.summary.critical} critical, ${analysis.summary.warning} warnings).`,
      );
    }
  };

  return (
    <section
      className="w4-continuity"
      aria-label="Continuity matrix"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: 16,
        borderRadius: 14,
        backgroundColor: 'var(--st-panel, var(--panel, #13151c))',
        color: 'var(--st-text, var(--ink, #f0f2f6))',
        border: '1px solid var(--st-line, var(--line, rgb(255 255 255 / 0.1)))',
      }}
    >
      {/* Header toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16 }}>Continuity matrix</h3>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
            Track wardrobe, props, and lighting across scenes. Overrides carry forward automatically until changed again.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="rp-btn primary" onClick={runCheck}>
            <LineIcon name="check" size={14} /> Run continuity check
          </button>
          <button
            type="button"
            className="rp-btn"
            disabled={!analysis.remakeActions.length || busyKey === 'remake'}
            onClick={handleSendRemakes}
          >
            Send to re-make list ({analysis.remakeActions.length})
          </button>
        </div>
      </div>

      {error && <div className="rp-error" role="alert" style={{ margin: 0 }}>{error}</div>}
      {status && <div className="rp-status" role="status" style={{ margin: 0 }}><span>{status}</span></div>}

      {/* Findings banner */}
      {(checkedOnce || analysis.issues.length > 0) && analysis.issues.length > 0 && (
        <div
          role="region"
          aria-label="Continuity findings"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: 12,
            borderRadius: 10,
            border: '1px solid rgb(245 158 11 / 0.42)',
            backgroundColor: 'rgb(245 158 11 / 0.09)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5 }}>
              <LineIcon name="alert" size={14} /> {analysis.summary.total} continuity finding{analysis.summary.total === 1 ? '' : 's'}
              {analysis.summary.critical > 0 ? ` (${analysis.summary.critical} critical)` : ''}
            </strong>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {analysis.issues.map((issue, idx) => {
              const isCrit = issue.severity === 'critical';
              return (
                <div
                  key={`${issue.kind}-${issue.sceneId || ''}-${issue.shotId || issue.character || idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                    padding: '7px 10px',
                    borderRadius: 8,
                    backgroundColor: 'var(--st-panel, var(--panel, #13151c))',
                    border: `1px solid ${isCrit ? 'rgb(239 68 68 / 0.48)' : 'var(--st-line, var(--line, rgb(255 255 255 / 0.1)))'}`,
                    fontSize: 12.5,
                  }}
                >
                  <span>
                    <strong className={`w4-continuity-sev ${isCrit ? 'is-critical' : 'is-warn'}`}>
                      {isCrit ? 'Critical' : 'Check'}
                    </strong>
                    {issue.message}
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {issue.kind === 'missing-variant-sheet' && (
                      <button
                        type="button"
                        className="rp-btn"
                        disabled={busyKey === `variant:${issue.sceneId}:${issue.character}`}
                        onClick={() => handleGenerateVariant(
                          issue.sceneId,
                          issue.character,
                          matrix.byScene[issue.sceneId]?.cast?.[issue.character]?.outfit || '',
                        )}
                      >
                        Generate variant sheet
                      </button>
                    )}
                    {issue.shotId && onSelectShot && (
                      <button type="button" className="rp-btn" onClick={() => onSelectShot(issue.shotId)}>
                        Open shot
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Scene x Cast / Props / Light / Wardrobe Grid */}
      {matrix.scenes.length === 0 ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--st-dim, var(--muted, #929aa8))', fontSize: 13 }}>
          No scenes in this film yet. Add scenes and cast members to track continuity across the story.
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--st-line-strong, var(--line, rgb(255 255 255 / 0.16)))', textAlign: 'left' }}>
                <th style={{ padding: '8px 10px', minWidth: 140 }}>Scene</th>
                <th style={{ padding: '8px 10px', minWidth: 140 }}>Light &amp; tone</th>
                {matrix.cast.map((name) => (
                  <th key={name} style={{ padding: '8px 10px', minWidth: 180 }}>{name}</th>
                ))}
                <th style={{ padding: '8px 10px', minWidth: 160 }}>Props</th>
              </tr>
            </thead>
            <tbody>
              {matrix.scenes.map((row) => (
                <tr
                  key={row.sceneId}
                  style={{ borderBottom: '1px solid var(--st-line, var(--line, rgb(255 255 255 / 0.08)))', verticalAlign: 'top' }}
                >
                  <td style={{ padding: '10px' }}>
                    <strong>Scene {row.sceneId}</strong>
                    <div style={{ color: 'var(--st-dim, var(--muted, #929aa8))', marginTop: 2 }}>{row.title}</div>
                  </td>
                  <td style={{ padding: '10px' }}>
                    <div>{row.setting?.light || 'Default light'}</div>
                    {row.setting?.time && (
                      <div style={{ color: 'var(--st-dim, var(--muted, #929aa8))', marginTop: 2 }}>
                        {row.setting.time}{row.setting?.weather ? ` · ${row.setting.weather}` : ''}
                      </div>
                    )}
                    {row.setting?.toneLock && (
                      <span
                        style={{
                          display: 'inline-block',
                          marginTop: 4,
                          padding: '1px 7px',
                          borderRadius: 999,
                          fontSize: 11,
                          backgroundColor: 'var(--st-gold-wash, rgb(230 184 76 / 0.14))',
                        }}
                      >
                        <LineIcon name="lock" size={11} /> Tone locked
                      </span>
                    )}
                  </td>

                  {matrix.cast.map((name) => {
                    const cell = row.cast[name];
                    const isEdited = editing?.sceneId === row.sceneId && editing?.characterName === name;
                    return (
                      <td key={name} style={{ padding: '10px' }}>
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
                            padding: 8,
                            borderRadius: 8,
                            border: `1px solid ${isEdited ? 'var(--st-gold, var(--accent, #e6b84c))' : 'var(--st-line, var(--line, rgb(255 255 255 / 0.08)))'}`,
                            backgroundColor: 'var(--st-bg, var(--bg, #0b0c10))',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <span
                              style={{
                                ...sourceBadgeStyle(cell?.source),
                                padding: '1px 7px',
                                borderRadius: 999,
                                fontSize: 10.5,
                                fontWeight: 600,
                              }}
                            >
                              {cell?.source === 'override'
                                ? 'Override'
                                : cell?.source === 'inherited'
                                  ? `Inherited (Sc ${cell.inheritedFrom})`
                                  : 'Bible'}
                            </span>
                            <button
                              type="button"
                              className="rp-btn"
                              style={{ padding: '2px 7px', fontSize: 11 }}
                              onClick={() => openEditor(row, name)}
                            >
                              Edit
                            </button>
                          </div>

                          <div style={{ lineHeight: 1.35 }}>{cell?.outfit || 'Usual wardrobe'}</div>
                          {cell?.physicalState && (
                            <div style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                              State: {cell.physicalState}
                            </div>
                          )}
                          {cell?.carriedProps && (
                            <div style={{ fontSize: 11.5, color: 'var(--st-dim, var(--muted, #929aa8))' }}>
                              Props: {cell.carriedProps}
                            </div>
                          )}
                          {cell?.source === 'override' && cell?.needsVariantSheet && (
                            <button
                              type="button"
                              className="rp-btn"
                              style={{ padding: '3px 8px', fontSize: 11, alignSelf: 'flex-start' }}
                              disabled={busyKey === `variant:${row.sceneId}:${name}`}
                              onClick={() => handleGenerateVariant(row.sceneId, name, cell.outfit)}
                            >
                              Generate variant sheet
                            </button>
                          )}
                        </div>
                      </td>
                    );
                  })}

                  <td style={{ padding: '10px' }}>
                    {Object.keys(row.props).length === 0 ? (
                      <span style={{ color: 'var(--st-dim, var(--muted, #929aa8))' }}>—</span>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {Object.values(row.props).map((prop) => (
                          <div key={prop.name}>
                            <strong>{prop.name}</strong>
                            {prop.state && (
                              <span style={{ color: 'var(--st-dim, var(--muted, #929aa8))' }}> — {prop.state}</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Inline override editor */}
      {editing && (
        <div
          aria-label="Edit scene continuity override"
          style={{
            padding: 14,
            borderRadius: 12,
            border: '1px solid var(--st-gold, var(--accent, #e6b84c))',
            backgroundColor: 'var(--st-bg, var(--bg, #0b0c10))',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong>Edit Scene {editing.sceneId} ({editing.sceneTitle}) — {editing.characterName}</strong>
            <button type="button" className="rp-close" aria-label="Close override editor" onClick={() => setEditing(null)}>
              <LineIcon name="close" size={14} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>Outfit override</span>
              <input
                type="text"
                value={editing.outfit}
                onChange={(e) => setEditing((prev) => ({ ...prev, outfit: e.target.value }))}
                style={INPUT_STYLE}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>Props carried</span>
              <input
                type="text"
                value={editing.props}
                onChange={(e) => setEditing((prev) => ({ ...prev, props: e.target.value }))}
                style={INPUT_STYLE}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>Physical state (rain, dirt, injury)</span>
              <input
                type="text"
                value={editing.physicalState}
                onChange={(e) => setEditing((prev) => ({ ...prev, physicalState: e.target.value }))}
                style={INPUT_STYLE}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>Scene lighting</span>
              <input
                type="text"
                value={editing.lighting}
                onChange={(e) => setEditing((prev) => ({ ...prev, lighting: e.target.value }))}
                style={INPUT_STYLE}
              />
            </label>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={editing.toneLock}
                onChange={(e) => setEditing((prev) => ({ ...prev, toneLock: e.target.checked }))}
              />
              <span>Lock colour and tone to this scene&apos;s lighting</span>
            </label>

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="rp-btn" onClick={() => setEditing(null)}>Cancel</button>
              <button type="button" className="rp-btn primary" disabled={busyKey === 'save'} onClick={handleSaveOverride}>
                {busyKey === 'save' ? 'Saving…' : 'Save override'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
