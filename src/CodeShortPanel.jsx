// Narrated Code-Drawn Short Runner modal/panel (0.6.293, Phase 2).
// External HTML/Canvas/Three.js scene folders are bound, synced to approved timings.json,
// gated behind Voice Audition + 12-frame keyframes.jpg & thumb.jpg human approval,
// then rendered at 1080x1920 @ 30fps with two-pass -14 LUFS mix and Whisper QA.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { fileUrl } from './media-locator.mjs';
import { plainError } from './plain-error.mjs';
import {
  CODE_SHORT_QA_THRESHOLDS,
  OUTRO_HOLD_SECONDS,
  canRenderCodeShort,
  createApprovalState,
} from './code-short.mjs';
import './multilang-codeshorts.css';

export default function CodeShortPanel({
  open = false,
  onClose,
  desktop,
  film = null,
  projectHome = '',
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const [sceneDir, setSceneDir] = useState('');
  const [workDir, setWorkDir] = useState('');
  const [timingsPath, setTimingsPath] = useState('');
  const [voiceSamplePath, setVoiceSamplePath] = useState('');
  const [musicPath, setMusicPath] = useState('');
  const [renderMode, setRenderMode] = useState('2d');
  const [voiceApproved, setVoiceApproved] = useState(false);
  const [keyframesApproved, setKeyframesApproved] = useState(false);
  const [zoomKeyframes, setZoomKeyframes] = useState(false);
  const [cacheBust, setCacheBust] = useState(() => Date.now());
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [previewResult, setPreviewResult] = useState(null);
  const [renderResult, setRenderResult] = useState(null);
  const [verifyResult, setVerifyResult] = useState(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open && typeof el.showModal === 'function') el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!workDir && (film?.root || projectHome)) setWorkDir(film?.root || projectHome);
    if (!musicPath && film?.music) setMusicPath(film.music);
  }, [open, film?.root, film?.music, projectHome, workDir, musicPath]);

  const approvalState = useMemo(() => createApprovalState({
    ...(previewResult?.approvals || {}),
    voiceApproved,
    keyframesApproved,
  }), [previewResult?.approvals, voiceApproved, keyframesApproved]);

  const gateCheck = useMemo(() => canRenderCodeShort(approvalState), [approvalState]);
  const canRender = Boolean(sceneDir.trim() && gateCheck.allowed);

  const missingGates = [];
  if (!sceneDir.trim()) missingGates.push('scene folder');
  if (!voiceApproved) missingGates.push('Voice Audition gate');
  if (!keyframesApproved) missingGates.push('12-frame Keyframes gate');

  const toMediaUrl = (p, bust = false) => {
    if (!p) return '';
    const base = typeof desktop?.mediaFileUrl === 'function' ? desktop.mediaFileUrl(p) : fileUrl(p);
    if (!base || !bust || /^(data:|blob:)/i.test(base)) return base;
    return `${base}${base.includes('?') ? '&' : '?'}v=${cacheBust}`;
  };

  const browseFolder = async (title, setter, resetGates = false) => {
    if (!desktop?.pickFolder) return;
    try {
      const picked = await desktop.pickFolder(title, sceneDir || workDir || film?.root || projectHome || undefined);
      if (picked) {
        setter(picked);
        if (resetGates) {
          setKeyframesApproved(false);
          setPreviewResult(null);
        }
      }
    } catch (e) {
      setError(plainError(e?.message || e));
    }
  };

  const browseFile = async (kind, setter, onPicked = null) => {
    if (!desktop?.pickFiles) return;
    try {
      const res = await desktop.pickFiles(kind);
      const first = Array.isArray(res) ? res[0]?.path : '';
      if (first) {
        setter(first);
        onPicked?.(first);
      }
    } catch (e) {
      setError(plainError(e?.message || e));
    }
  };

  const runPreview = async () => {
    if (busy) return;
    setError('');
    setStatus('');
    if (!sceneDir.trim()) {
      setError('Bind an external scene folder containing index.html first.');
      return;
    }
    if (!desktop?.codeShortPreview) {
      setError('Open the AnythingO Studio desktop app to render Code-Drawn Short previews.');
      return;
    }
    setBusy('preview');
    setStatus('Syncing timings.js / lines.js and rendering 12-frame keyframes.jpg + thumb.jpg…');
    try {
      const res = await desktop.codeShortPreview({
        sceneDir: sceneDir.trim(),
        renderMode,
        outputDir: workDir.trim() || undefined,
        workDir: workDir.trim() || undefined,
        timingsFile: timingsPath.trim() || undefined,
        narrationWav: voiceSamplePath.trim() || undefined,
        outroHoldSec: OUTRO_HOLD_SECONDS,
        includeInlineImages: false,
      });
      setPreviewResult(res || null);
      setKeyframesApproved(false);
      setCacheBust(Date.now());
      setStatus(`12-frame keyframes.jpg and thumb.jpg rendered${res?.cleanedTempCount ? ` (${res.cleanedTempCount} temp PNGs auto-cleaned)` : ''}. Inspect both before approving full render.`);
    } catch (e) {
      setError(plainError(e?.message || e));
      setStatus('');
    } finally {
      setBusy('');
    }
  };

  const runFullRender = async () => {
    if (busy || !canRender) return;
    setError('');
    setStatus('');
    if (!desktop?.codeShortRender) {
      setError('Open the AnythingO Studio desktop app to render Code-Drawn Shorts.');
      return;
    }
    setBusy('render');
    setStatus('Rendering 1080x1920 @ 30fps via headless Chromium CDP and mixing two-pass -14 LUFS…');
    try {
      const res = await desktop.codeShortRender({
        sceneDir: sceneDir.trim(),
        renderMode,
        outputDir: workDir.trim() || undefined,
        workDir: workDir.trim() || undefined,
        timingsFile: timingsPath.trim() || undefined,
        narrationWav: voiceSamplePath.trim() || undefined,
        musicMasterWav: musicPath.trim() || undefined,
        approvals: approvalState,
      });
      setRenderResult(res || null);
      if (res?.qa) setVerifyResult(res.qa);
      setStatus(res?.shortFile ? `Rendered and mixed ${res.shortFile.split(/[\\/]/).pop()}.` : 'Full render and mix complete.');
    } catch (e) {
      setError(plainError(e?.message || e));
      setStatus('');
    } finally {
      setBusy('');
    }
  };

  const runVerify = async () => {
    if (busy) return;
    setError('');
    setStatus('');
    if (!desktop?.codeShortVerify) {
      setError('Open the AnythingO Studio desktop app to run Code-Drawn Short QA.');
      return;
    }
    const targetMp4 = renderResult?.shortFile || '';
    if (!targetMp4) {
      setError('Render short.mp4 first before running automated QA.');
      return;
    }
    setBusy('verify');
    setStatus('Running two-pass ebur128 LUFS/TP and Whisper word-match QA…');
    try {
      const res = await desktop.codeShortVerify({
        shortFile: targetMp4,
        timingsFile: timingsPath.trim() || undefined,
      });
      setVerifyResult(res || null);
      setStatus(res?.ok === false ? 'QA checks reported warnings or failures.' : 'Code-Drawn Short QA passed.');
    } catch (e) {
      setError(plainError(e?.message || e));
      setStatus('');
    } finally {
      setBusy('');
    }
  };

  const keyframesFile = previewResult?.keyframesFile || renderResult?.keyframesFile || '';
  const thumbFile = previewResult?.thumbFile || renderResult?.thumbFile || '';
  const auditionAudio = previewResult?.voiceSampleFile || voiceSamplePath;
  const outputMp4 = renderResult?.shortFile || '';
  const postMd = renderResult?.postFile || '';
  const runtimeSec = previewResult?.runtime?.totalSeconds ?? renderResult?.mix?.lengthSec ?? null;

  const whisperMatch = verifyResult?.metrics?.whisperMatchPct ?? null;
  const lufs = verifyResult?.metrics?.lufs ?? renderResult?.mix?.lufs ?? null;
  const truePeak = verifyResult?.metrics?.truePeakDb ?? renderResult?.mix?.truePeakDb ?? null;
  const qaPass = verifyResult ? verifyResult.ok !== false : null;

  const handleClose = () => {
    onClose?.();
  };

  return (
    <dialog
      ref={dialogRef}
      className="mlcs-dialog mlcs-codeshort-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onCancel={(e) => { e.preventDefault(); handleClose(); }}
      onClose={handleClose}
    >
      <div className="mlcs-inner">
        <div className="mlcs-head">
          <div className="mlcs-title-group">
            <div className="mlcs-title-row">
              <LineIcon name="code" size={18} />
              <h2 id={titleId}>Code-Drawn Short Runner</h2>
              <span className={`mlcs-badge ${voiceApproved ? 'ok' : 'warn'}`}>
                <LineIcon name={voiceApproved ? 'check' : 'lock'} size={12} />
                Gate 1: Voice
              </span>
              <span className={`mlcs-badge ${keyframesApproved ? 'ok' : 'warn'}`}>
                <LineIcon name={keyframesApproved ? 'check' : 'lock'} size={12} />
                Gate 2: 12-Frame Sheet
              </span>
              {runtimeSec !== null && (
                <span className="mlcs-badge">
                  <LineIcon name="clock" size={12} />
                  {Number(runtimeSec).toFixed(2)}s (incl. +{OUTRO_HOLD_SECONDS}s outro)
                </span>
              )}
            </div>
            <p className="mlcs-subtitle">
              Bind an external HTML/Canvas/Three.js scene folder, approve voice and 12-frame preview gates, then run 1080x1920 30fps render, two-pass -14 LUFS mix, and Whisper QA.
            </p>
          </div>
          <div className="mlcs-head-actions">
            <button type="button" onClick={handleClose} aria-label="Close Code-Drawn Short Runner">
              <LineIcon name="close" size={15} /> Close
            </button>
          </div>
        </div>

        <div className="mlcs-body">
          {error && (
            <div className="mlcs-banner error" role="alert">
              <span><LineIcon name="alert" size={14} /> {error}</span>
            </div>
          )}
          {status && (
            <div className="mlcs-banner status" role="status">
              <span>{status}</span>
            </div>
          )}

          <section className="mlcs-card" aria-label="Scene folder binding">
            <div className="mlcs-card-head">
              <span className="mlcs-card-title">
                <LineIcon name="folder" size={15} />
                External Scene Folder &amp; Timing Sync
              </span>
              <div className="mlcs-head-actions">
                <label className="mlcs-field-row" style={{ fontSize: 12 }}>
                  <span>Mode</span>
                  <select value={renderMode} onChange={(e) => setRenderMode(e.target.value)} aria-label="Render mode">
                    <option value="2d">2D Canvas</option>
                    <option value="3d">3D Three.js</option>
                  </select>
                </label>
                <span className="mlcs-badge">External code authoring · zero built-in IDE</span>
              </div>
            </div>
            <div className="mlcs-grid-two">
              <label className="mlcs-field">
                <span>Scene folder (contains index.html + kit)</span>
                <div className="mlcs-field-row">
                  <input
                    value={sceneDir}
                    onChange={(e) => { setSceneDir(e.target.value); setKeyframesApproved(false); }}
                    placeholder="Select external scene folder…"
                  />
                  <button type="button" onClick={() => browseFolder('Choose code-drawn scene folder', setSceneDir, true)}>
                    <LineIcon name="folder" size={13} /> Browse
                  </button>
                </div>
              </label>
              <label className="mlcs-field">
                <span>Project work / output folder</span>
                <div className="mlcs-field-row">
                  <input
                    value={workDir}
                    onChange={(e) => setWorkDir(e.target.value)}
                    placeholder="Configured project drive folder…"
                  />
                  <button type="button" onClick={() => browseFolder('Choose project work/output folder', setWorkDir)}>
                    <LineIcon name="folder" size={13} /> Browse
                  </button>
                </div>
              </label>
              <label className="mlcs-field">
                <span>Approved narration timings.json</span>
                <div className="mlcs-field-row">
                  <input
                    value={timingsPath}
                    onChange={(e) => setTimingsPath(e.target.value)}
                    placeholder="timings.json for lines.js + timings.js sync"
                  />
                  <button type="button" onClick={() => browseFile('all', setTimingsPath)}>
                    <LineIcon name="story" size={13} /> Pick
                  </button>
                </div>
              </label>
              <label className="mlcs-field">
                <span>Score music master.wav</span>
                <div className="mlcs-field-row">
                  <input
                    value={musicPath}
                    onChange={(e) => setMusicPath(e.target.value)}
                    placeholder="Optional music/master.wav"
                  />
                  <button type="button" onClick={() => browseFile('sound', setMusicPath)}>
                    <LineIcon name="music" size={13} /> Pick
                  </button>
                </div>
              </label>
            </div>
          </section>

          <section className="mlcs-card" aria-label="Voice audition gate">
            <div className="mlcs-card-head">
              <span className="mlcs-card-title">
                <LineIcon name="speaker" size={15} />
                Step A — Voice Audition Gate
              </span>
              <span className={`mlcs-badge ${voiceApproved ? 'ok' : 'warn'}`}>
                <LineIcon name={voiceApproved ? 'check' : 'lock'} size={12} />
                {voiceApproved ? 'Voice approved' : 'Awaiting human audition'}
              </span>
            </div>
            <label className="mlcs-field">
              <span>English narration WAV / voice-sample-en.mp3</span>
              <div className="mlcs-field-row">
                <input
                  value={voiceSamplePath}
                  onChange={(e) => { setVoiceSamplePath(e.target.value); setVoiceApproved(false); }}
                  placeholder="Pick narration.wav or voice-sample-en.mp3 to audition…"
                />
                <button type="button" onClick={() => browseFile('sound', setVoiceSamplePath, () => setVoiceApproved(false))}>
                  <LineIcon name="speaker" size={13} /> Pick audio
                </button>
              </div>
            </label>
            {auditionAudio ? (
              <audio className="mlcs-audio-player" src={toMediaUrl(auditionAudio)} controls preload="metadata" />
            ) : (
              <p className="mlcs-subtitle">Pick the generated voice sample to audition it directly inside Studio before approving.</p>
            )}
            <label className="mlcs-gate-check">
              <input
                type="checkbox"
                checked={voiceApproved}
                onChange={(e) => setVoiceApproved(e.target.checked)}
              />
              <span>I auditioned the English voice sample and approve pronunciation, pacing, and pauses for full mix.</span>
            </label>
          </section>

          <section className="mlcs-card" aria-label="Keyframes preview gate">
            <div className="mlcs-card-head">
              <span className="mlcs-card-title">
                <LineIcon name="picture" size={15} />
                Step B — 12-Frame Keyframes &amp; Thumbnail Gate
              </span>
              <div className="mlcs-head-actions">
                <span className={`mlcs-badge ${keyframesApproved ? 'ok' : 'warn'}`}>
                  <LineIcon name={keyframesApproved ? 'check' : 'lock'} size={12} />
                  {keyframesApproved ? 'Keyframes approved' : 'Awaiting visual inspection'}
                </span>
                <button type="button" disabled={!!busy || !sceneDir.trim()} onClick={runPreview}>
                  <LineIcon name="eye" size={14} />
                  {busy === 'preview' ? 'Rendering preview…' : 'Render 12-Frame Preview'}
                </button>
              </div>
            </div>

            {keyframesFile || thumbFile ? (
              <div className="mlcs-preview-grid">
                <div className={`mlcs-img-frame${zoomKeyframes ? ' zoomed' : ''}`}>
                  <div className="mlcs-card-head">
                    <span className="mlcs-mono">keyframes.jpg (12 frames, temp PNGs cleaned)</span>
                    <button type="button" onClick={() => setZoomKeyframes((z) => !z)}>
                      <LineIcon name={zoomKeyframes ? 'shrink' : 'expand'} size={12} /> {zoomKeyframes ? 'Fit' : 'Zoom'}
                    </button>
                  </div>
                  {keyframesFile && (
                    <img
                      src={toMediaUrl(keyframesFile, true)}
                      alt="12-frame code-drawn Short keyframes contact sheet"
                      onClick={() => setZoomKeyframes((z) => !z)}
                    />
                  )}
                </div>
                <div className="mlcs-img-frame">
                  <span className="mlcs-mono">thumb.jpg</span>
                  {thumbFile ? (
                    <img src={toMediaUrl(thumbFile, true)} alt="Code-drawn Short thumbnail preview" />
                  ) : (
                    <span className="mlcs-subtitle">No thumbnail file returned yet.</span>
                  )}
                </div>
              </div>
            ) : (
              <div className="mlcs-empty">
                <LineIcon name="picture" size={22} />
                <strong>No 12-frame preview sheet rendered yet</strong>
                <span>Click Render 12-Frame Preview to capture keyframes.jpg and thumb.jpg (temp PNGs auto-delete after stitching).</span>
              </div>
            )}

            <label className="mlcs-gate-check">
              <input
                type="checkbox"
                checked={keyframesApproved}
                onChange={(e) => setKeyframesApproved(e.target.checked)}
              />
              <span>I inspected the 12-frame keyframes.jpg contact sheet and thumb.jpg and approve full 1080x1920 30fps render.</span>
            </label>
          </section>

          <section className="mlcs-card" aria-label="Automated QA and output">
            <div className="mlcs-card-head">
              <span className="mlcs-card-title">
                <LineIcon name="check" size={15} />
                Automated QA (Whisper + Two-Pass LUFS)
              </span>
              <div className="mlcs-qa-strip">
                <span className={`mlcs-badge ${whisperMatch !== null ? (Number(whisperMatch) >= CODE_SHORT_QA_THRESHOLDS.minWhisperMatchPct ? 'ok' : 'bad') : ''}`}>
                  Whisper: {whisperMatch !== null ? `${Number(whisperMatch).toFixed(1)}%` : 'Not checked'}
                </span>
                <span className={`mlcs-badge ${lufs !== null ? (Math.abs(Number(lufs) - CODE_SHORT_QA_THRESHOLDS.targetLufs) <= CODE_SHORT_QA_THRESHOLDS.lufsTolerance ? 'ok' : 'bad') : ''}`}>
                  Loudness: {lufs !== null ? `${Number(lufs).toFixed(1)} LUFS` : `Target ${CODE_SHORT_QA_THRESHOLDS.targetLufs} LUFS`}
                </span>
                <span className={`mlcs-badge ${truePeak !== null ? (Number(truePeak) <= CODE_SHORT_QA_THRESHOLDS.maxTruePeakDb ? 'ok' : 'bad') : ''}`}>
                  True Peak: {truePeak !== null ? `${Number(truePeak).toFixed(1)} dBTP` : `<= ${CODE_SHORT_QA_THRESHOLDS.maxTruePeakDb.toFixed(1)} dBTP`}
                </span>
                {qaPass !== null && (
                  <span className={`mlcs-badge ${qaPass ? 'ok' : 'bad'}`}>
                    <LineIcon name={qaPass ? 'check' : 'alert'} size={12} />
                    {qaPass ? 'QA PASS' : 'QA FAIL'}
                  </span>
                )}
              </div>
            </div>

            {(outputMp4 || postMd) && (
              <div className="mlcs-artifacts">
                {outputMp4 && (
                  <span className="mlcs-artifact-chip" title={outputMp4}>
                    <LineIcon name="film" size={12} /> {outputMp4.split(/[\\/]/).pop()}
                  </span>
                )}
                {postMd && (
                  <span className="mlcs-artifact-chip" title={postMd}>
                    <LineIcon name="story" size={12} /> POST.md
                  </span>
                )}
                {outputMp4 && desktop?.openFile && (
                  <button type="button" onClick={() => desktop.openFile(outputMp4)}>
                    <LineIcon name="external" size={13} /> Open MP4
                  </button>
                )}
                {(workDir || sceneDir) && desktop?.showFolder && (
                  <button type="button" onClick={() => desktop.showFolder(workDir || sceneDir)}>
                    <LineIcon name="folder" size={13} /> Show folder
                  </button>
                )}
              </div>
            )}
          </section>
        </div>

        <div className="mlcs-foot">
          <span className="mlcs-subtitle">
            {canRender
              ? 'All approval gates passed. Ready for Full Render & Mix.'
              : `Full Render locked — complete: ${missingGates.join(', ')}.`}
          </span>
          <div className="mlcs-foot-actions">
            <button type="button" disabled={!!busy || !outputMp4} onClick={runVerify}>
              <LineIcon name="check" size={14} /> {busy === 'verify' ? 'Verifying…' : 'Verify QA'}
            </button>
            <button
              type="button"
              className="primary"
              disabled={!canRender || !!busy}
              onClick={runFullRender}
              title={canRender ? 'Render 1080x1920 30fps video and run two-pass -14 LUFS mix' : `Locked until approved: ${missingGates.join(', ')}`}
            >
              <LineIcon name={canRender ? 'film' : 'lock'} size={14} />
              {busy === 'render' ? 'Rendering & Mixing…' : 'Full Render & Mix'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
