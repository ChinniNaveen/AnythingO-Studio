// Multi-Language Audio Track Builder drawer/modal for Studio Cut (0.6.293, Phase 1).
// Works for both Shorts and Long Films: 1:1 line alignment against English timings,
// non-overlap rule (start = max(start, prev_end + 0.25s)), max atempo <= 1.15,
// two-pass -14 LUFS / TP <= -1.0 dBTP mix, and Wav2Vec2 + CTC alignment verification.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { fileUrl } from './media-locator.mjs';
import { plainError } from './plain-error.mjs';
import {
  MULTILANG_DEFAULTS,
  SUPPORTED_LANGUAGES,
  syncMultilangLines,
} from './multilang-sync.mjs';
import './multilang-codeshorts.css';

const DEFAULT_LANGS = [
  { code: 'te', label: SUPPORTED_LANGUAGES.te?.name || 'Telugu' },
  { code: 'hi', label: SUPPORTED_LANGUAGES.hi?.name || 'Hindi' },
];

const EXTRA_LANG_LABELS = {
  ta: 'Tamil',
  kn: 'Kannada',
  ml: 'Malayalam',
  mr: 'Marathi',
  bn: 'Bengali',
  gu: 'Gujarati',
  pa: 'Punjabi',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  ja: 'Japanese',
  ko: 'Korean',
  pt: 'Portuguese',
  ar: 'Arabic',
};

function fmtSec(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '0.00s';
  return `${v.toFixed(2)}s`;
}

function extractEnglishLinesFromCut(cut) {
  if (!cut?.lanes) return [];
  const captions = cut.lanes
    .filter((l) => l.kind === 'caption')
    .flatMap((l) => l.items || [])
    .filter((i) => typeof i.text === 'string' && i.text.trim())
    .sort((a, b) => (Number(a.start) || 0) - (Number(b.start) || 0));
  if (captions.length) {
    return captions.map((item, idx) => ({
      line: `s${String(idx + 1).padStart(2, '0')}`,
      start: Number(item.start) || 0,
      end: Math.max((Number(item.start) || 0) + (Number(item.length) || 0.5), (Number(item.start) || 0) + 0.1),
      text: item.text.trim(),
    }));
  }
  const dialogue = cut.lanes
    .filter((l) => l.kind === 'sound' && (l.id === 'dialogue' || l.role === 'dialogue'))
    .flatMap((l) => l.items || [])
    .sort((a, b) => (Number(a.start) || 0) - (Number(b.start) || 0));
  return dialogue.map((item, idx) => ({
    line: `s${String(idx + 1).padStart(2, '0')}`,
    start: Number(item.start) || 0,
    end: Math.max((Number(item.start) || 0) + (Number(item.length) || 0.5), (Number(item.start) || 0) + 0.1),
    text: String(item.label || item.path || `Line ${idx + 1}`).split(/[\\/]/).pop(),
  }));
}

export default function LanguagesPanel({
  open = false,
  onClose,
  desktop,
  cut = null,
  cutFile = '',
  film = null,
  projectHome = '',
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const [languages, setLanguages] = useState(DEFAULT_LANGS);
  const [activeLang, setActiveLang] = useState('te');
  const [newLangCode, setNewLangCode] = useState('');
  const [enLines, setEnLines] = useState([]);
  const [translationsByLang, setTranslationsByLang] = useState({ te: [], hi: [] });
  const [timingsPath, setTimingsPath] = useState('');
  const [musicPath, setMusicPath] = useState('');
  const [videoPath, setVideoPath] = useState('');
  const [narrator, setNarrator] = useState('');
  const [outDir, setOutDir] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [buildResult, setBuildResult] = useState(null);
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
    const fromCut = extractEnglishLinesFromCut(cut);
    if (fromCut.length && !enLines.length) {
      setEnLines(fromCut);
      setTranslationsByLang((prev) => {
        const next = { ...prev };
        for (const lang of languages) {
          if (!Array.isArray(next[lang.code]) || next[lang.code].length !== fromCut.length) {
            next[lang.code] = Array.from({ length: fromCut.length }, (_, i) => prev[lang.code]?.[i] || '');
          }
        }
        return next;
      });
    }
    if (!musicPath && film?.music) setMusicPath(film.music);
    if (!outDir && (film?.root || projectHome)) setOutDir(film?.root || projectHome);
  }, [open, cut, film?.music, film?.root, projectHome, enLines.length, languages, musicPath, outDir]);

  const activeTranslations = useMemo(() => {
    const existing = translationsByLang[activeLang] || [];
    if (existing.length === enLines.length) return existing;
    return Array.from({ length: enLines.length }, (_, i) => existing[i] || '');
  }, [translationsByLang, activeLang, enLines.length]);

  // Live preview using the real src/multilang-sync.mjs engine
  const syncPreview = useMemo(() => {
    if (!enLines.length) return null;
    try {
      const english = {
        slug: film?.name || 'cut',
        lines: enLines.map((l, i) => ({
          line: l.line || `s${String(i + 1).padStart(2, '0')}`,
          start: Number(l.start) || 0,
          end: Math.max((Number(l.start) || 0) + 0.1, Number(l.end) || (Number(l.start) || 0) + 1),
          text: String(l.text || `Line ${i + 1}`),
        })),
      };
      const translated = enLines.map((l, i) => {
        const win = Math.max(0.2, (Number(l.end) || 0) - (Number(l.start) || 0));
        const txt = String(activeTranslations[i] || '').trim();
        const enLen = Math.max(1, String(l.text || '').trim().length);
        const estRawDur = txt ? Math.max(0.2, win * Math.min(1.3, (txt.length / enLen) * 0.95)) : win;
        return { text: txt || '…', duration: estRawDur };
      });
      return syncMultilangLines({ english, translated, lang: activeLang });
    } catch {
      return null;
    }
  }, [enLines, activeTranslations, activeLang, film?.name]);

  const filledCount = activeTranslations.filter((t) => String(t || '').trim().length > 0).length;
  const lineCountMatch = enLines.length > 0 && activeTranslations.length === enLines.length;
  const allFilled = lineCountMatch && filledCount === enLines.length;
  const shiftCount = syncPreview?.shiftedLines || 0;

  const activeBuildTrack = useMemo(() => {
    const tracks = buildResult?.tracks;
    if (!Array.isArray(tracks)) return null;
    return tracks.find((t) => t.lang === activeLang) || tracks[0] || null;
  }, [buildResult, activeLang]);

  const activeVerifyTrack = useMemo(() => {
    const tracks = verifyResult?.tracks;
    if (!Array.isArray(tracks)) return null;
    return tracks.find((t) => t.lang === activeLang) || tracks[0] || null;
  }, [verifyResult, activeLang]);

  const alignmentByLine = useMemo(() => {
    const map = new Map();
    const list = activeVerifyTrack?.report?.metrics?.alignmentDetails
      || activeBuildTrack?.verification?.metrics?.alignmentDetails
      || [];
    if (Array.isArray(list)) {
      list.forEach((row, idx) => {
        const key = row?.line ?? idx;
        map.set(key, row);
        map.set(idx, row);
      });
    }
    return map;
  }, [activeVerifyTrack, activeBuildTrack]);

  const setLineTranslation = (index, value) => {
    setTranslationsByLang((prev) => {
      const cur = Array.from({ length: enLines.length }, (_, i) => prev[activeLang]?.[i] || '');
      cur[index] = value;
      return { ...prev, [activeLang]: cur };
    });
  };

  const addEnglishLine = () => {
    const lastEnd = enLines.length ? Number(enLines[enLines.length - 1].end) || 0 : 0;
    const start = Math.round((lastEnd + (enLines.length ? MULTILANG_DEFAULTS.minGapSec : 0)) * 100) / 100;
    const end = Math.round((start + 2.5) * 100) / 100;
    const next = [...enLines, { line: `s${String(enLines.length + 1).padStart(2, '0')}`, start, end, text: '' }];
    setEnLines(next);
    setTranslationsByLang((prev) => {
      const updated = { ...prev };
      for (const lang of languages) {
        updated[lang.code] = [...(prev[lang.code] || []), ''];
      }
      return updated;
    });
  };

  const updateEnglishLine = (index, patch) => {
    setEnLines((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const removeEnglishLine = (index) => {
    setEnLines((prev) => prev.filter((_, i) => i !== index).map((r, i) => ({ ...r, line: `s${String(i + 1).padStart(2, '0')}` })));
    setTranslationsByLang((prev) => {
      const updated = {};
      for (const [code, list] of Object.entries(prev)) {
        updated[code] = (list || []).filter((_, i) => i !== index);
      }
      return updated;
    });
  };

  const addLanguage = () => {
    const code = String(newLangCode || '').trim().toLowerCase().replace(/[^a-z-]/g, '').slice(0, 8);
    if (!code) return;
    if (!languages.some((l) => l.code === code)) {
      const label = SUPPORTED_LANGUAGES[code]?.name || EXTRA_LANG_LABELS[code] || code.toUpperCase();
      setLanguages((prev) => [...prev, { code, label }]);
      setTranslationsByLang((prev) => ({
        ...prev,
        [code]: Array.from({ length: enLines.length }, () => ''),
      }));
    }
    setActiveLang(code);
    setNewLangCode('');
  };

  const pickFolder = async (title, setter) => {
    if (!desktop?.pickFolder) return;
    try {
      const picked = await desktop.pickFolder(title, outDir || film?.root || projectHome || undefined);
      if (picked) setter(picked);
    } catch (e) {
      setError(plainError(e?.message || e));
    }
  };

  const pickFile = async (kind, setter) => {
    if (!desktop?.pickFiles) return;
    try {
      const picked = await desktop.pickFiles(kind);
      const first = Array.isArray(picked) ? picked[0]?.path : '';
      if (first) setter(first);
    } catch (e) {
      setError(plainError(e?.message || e));
    }
  };

  const runBuild = async () => {
    if (busy) return;
    setError('');
    setStatus('');
    if (!lineCountMatch || !allFilled) {
      setError(`Provide a 1:1 translation for all ${enLines.length} English line${enLines.length === 1 ? '' : 's'} before building.`);
      return;
    }
    if (!desktop?.multilangBuild) {
      setError('Open the AnythingO Studio desktop app to build multi-language tracks.');
      return;
    }
    setBusy('build');
    setStatus(`Building ${activeLang.toUpperCase()} narration track with two-pass -14 LUFS mix…`);
    try {
      const payload = {
        projectDir: outDir.trim() || film?.root || projectHome || undefined,
        slug: film?.name || (cutFile ? cutFile.split(/[\\/]/).pop().replace(/\.cut\.json$/i, '') : 'project'),
        englishTimingsPath: timingsPath.trim() || undefined,
        ...(timingsPath.trim() ? {} : {
          englishTimings: {
            slug: film?.name || 'cut',
            lines: enLines.map((l, i) => ({
              line: l.line || `s${String(i + 1).padStart(2, '0')}`,
              start: Number(l.start) || 0,
              end: Math.max((Number(l.start) || 0) + 0.1, Number(l.end) || (Number(l.start) || 0) + 1),
              text: l.text,
            })),
          },
        }),
        videoPath: videoPath.trim() || undefined,
        musicPath: musicPath.trim() || undefined,
        ...(narrator.trim() ? { narrator: { name: narrator.trim() } } : {}),
        languages: [{
          lang: activeLang,
          lines: activeTranslations.map((t) => String(t || '').trim()),
        }],
      };
      const res = await desktop.multilangBuild(payload);
      setBuildResult(res || null);
      setStatus(res?.ok === false
        ? `Built ${activeLang.toUpperCase()} track with verification warnings.`
        : `Built ${activeLang.toUpperCase()} multi-language audio track.`);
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
    if (!desktop?.multilangVerify) {
      setError('Open the AnythingO Studio desktop app to verify multi-language tracks.');
      return;
    }
    setBusy('verify');
    setStatus(`Verifying ${activeLang.toUpperCase()} alignment, non-overlap, and duration parity…`);
    try {
      const payload = {
        projectDir: outDir.trim() || buildResult?.projectDir || film?.root || projectHome || undefined,
        languagesDir: buildResult?.languagesDir || undefined,
        videoPath: videoPath.trim() || undefined,
        langs: [activeLang],
      };
      const res = await desktop.multilangVerify(payload);
      setVerifyResult(res || null);
      setStatus(res?.ok === false ? 'Verification found issues to review.' : `Verified ${activeLang.toUpperCase()} track.`);
    } catch (e) {
      setError(plainError(e?.message || e));
      setStatus('');
    } finally {
      setBusy('');
    }
  };

  const toMediaUrl = (p) => {
    if (!p) return '';
    if (typeof desktop?.mediaFileUrl === 'function') return desktop.mediaFileUrl(p);
    return fileUrl(p);
  };

  const previewVideo = activeBuildTrack?.files?.previewMp4 || activeVerifyTrack?.files?.previewMp4 || '';
  const previewAudio = activeBuildTrack?.files?.wav || activeBuildTrack?.files?.mp3 || activeVerifyTrack?.files?.wav || activeVerifyTrack?.files?.mp3 || '';
  const exportDir = buildResult?.languagesDir || verifyResult?.languagesDir || outDir;
  const exportFiles = useMemo(() => {
    const out = [];
    const filesObj = activeBuildTrack?.files || activeVerifyTrack?.files || null;
    if (filesObj && typeof filesObj === 'object') {
      for (const [k, v] of Object.entries(filesObj)) {
        if (typeof v === 'string' && v) out.push({ label: k, file: v });
      }
    }
    if (buildResult?.languagesMd) out.push({ label: 'languagesMd', file: buildResult.languagesMd });
    return out;
  }, [activeBuildTrack, activeVerifyTrack, buildResult?.languagesMd]);

  const lufs = activeVerifyTrack?.report?.metrics?.lufs ?? activeBuildTrack?.mix?.lufs ?? null;
  const truePeak = activeVerifyTrack?.report?.metrics?.truePeak ?? activeBuildTrack?.mix?.truePeak ?? null;
  const qaOk = activeVerifyTrack ? activeVerifyTrack.ok : (activeBuildTrack ? activeBuildTrack.ok : null);
  const qaIssues = activeVerifyTrack?.report?.issues || activeBuildTrack?.verification?.issues || [];

  const handleClose = () => {
    onClose?.();
  };

  return (
    <dialog
      ref={dialogRef}
      className="mlcs-dialog mlcs-languages-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onCancel={(e) => { e.preventDefault(); handleClose(); }}
      onClose={handleClose}
    >
      <div className="mlcs-inner">
        <div className="mlcs-head">
          <div className="mlcs-title-group">
            <div className="mlcs-title-row">
              <LineIcon name="globe" size={18} />
              <h2 id={titleId}>Multi-Language Audio Tracks</h2>
              <span className={`mlcs-badge ${allFilled ? 'ok' : enLines.length ? 'warn' : ''}`}>
                <LineIcon name={allFilled ? 'check' : 'clock'} size={12} />
                {filledCount} / {enLines.length} lines aligned
              </span>
              <span
                className={`mlcs-badge ${shiftCount > 0 ? 'warn' : 'ok'}`}
                title={`Non-overlap rule: start = max(start, prev_end + ${MULTILANG_DEFAULTS.minGapSec}s), max atempo ${MULTILANG_DEFAULTS.maxAtempo}x`}
              >
                <LineIcon name="layers" size={12} />
                Non-overlap {MULTILANG_DEFAULTS.minGapSec}s · max {MULTILANG_DEFAULTS.maxAtempo}x
              </span>
              {qaOk !== null && (
                <span className={`mlcs-badge ${qaOk ? 'ok' : 'bad'}`}>
                  <LineIcon name={qaOk ? 'check' : 'alert'} size={12} />
                  {qaOk ? 'Alignment QA pass' : 'Alignment QA needs review'}
                </span>
              )}
            </div>
            <p className="mlcs-subtitle">
              Sync 1:1 translated narration against English timings with Maya 2 + Chatterbox VC + Wav2Vec2 alignment and two-pass -14 LUFS ducked mix.
            </p>
          </div>
          <div className="mlcs-head-actions">
            <button type="button" onClick={handleClose} aria-label="Close Languages panel">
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
          {qaIssues.length > 0 && (
            <div className="mlcs-banner error" role="alert">
              <span><LineIcon name="alert" size={14} /> {qaIssues.join(' ')}</span>
            </div>
          )}

          <section className="mlcs-card" aria-label="Target languages">
            <div className="mlcs-lang-bar">
              <div className="mlcs-lang-tabs" role="tablist" aria-label="Languages">
                {languages.map((lang) => (
                  <button
                    key={lang.code}
                    type="button"
                    role="tab"
                    aria-selected={activeLang === lang.code}
                    className={`mlcs-lang-tab${activeLang === lang.code ? ' active' : ''}`}
                    onClick={() => setActiveLang(lang.code)}
                  >
                    <LineIcon name="globe" size={13} />
                    <span>{lang.label}</span>
                    <small className="mlcs-mono">({lang.code})</small>
                  </button>
                ))}
              </div>
              <div className="mlcs-lang-add">
                <input
                  type="text"
                  value={newLangCode}
                  onChange={(e) => setNewLangCode(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLanguage(); } }}
                  placeholder="Code (ta, es)"
                  aria-label="Add language code"
                />
                <button type="button" onClick={addLanguage} disabled={!newLangCode.trim()}>
                  <LineIcon name="plus" size={13} /> Add language
                </button>
              </div>
            </div>
          </section>

          <section className="mlcs-card" aria-label="Line-by-line translation table">
            <div className="mlcs-card-head">
              <span className="mlcs-card-title">
                <LineIcon name="story" size={15} />
                Line-by-Line Sync ({activeLang.toUpperCase()} aligned to English)
              </span>
              <div className="mlcs-head-actions">
                <button type="button" onClick={addEnglishLine}>
                  <LineIcon name="plus" size={13} /> Add line
                </button>
              </div>
            </div>

            {enLines.length === 0 ? (
              <div className="mlcs-empty">
                <LineIcon name="story" size={22} />
                <strong>No English narration lines loaded yet</strong>
                <span>Add caption items to the active cut, select a timings.json file below, or click Add line to enter lines manually.</span>
              </div>
            ) : (
              <div className="mlcs-table-wrap">
                <table className="mlcs-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>EN Window</th>
                      <th>English Line</th>
                      <th>{languages.find((l) => l.code === activeLang)?.label || activeLang.toUpperCase()} Translation (1:1)</th>
                      <th>Sync &amp; QA</th>
                      <th aria-label="Row actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {enLines.map((line, i) => {
                      const synced = syncPreview?.lines?.[i];
                      const windowDur = Math.max(0.1, (Number(line.end) || 0) - (Number(line.start) || 0));
                      const qaRow = alignmentByLine.get(line.line) || alignmentByLine.get(i);
                      const wordMatch = qaRow?.word_match ?? qaRow?.wordMatch ?? null;
                      const ctcMatch = qaRow?.ctc_match ?? qaRow?.ctcMatch ?? null;
                      const rowWeak = qaRow ? qaRow.pass === false : false;
                      return (
                        <tr key={i}>
                          <td className="mlcs-mono">{i + 1}</td>
                          <td className="mlcs-mono">
                            <div>{fmtSec(line.start)} – {fmtSec(line.end)}</div>
                            <small>{fmtSec(windowDur)}</small>
                          </td>
                          <td>
                            <textarea
                              rows={2}
                              value={line.text}
                              onChange={(e) => updateEnglishLine(i, { text: e.target.value })}
                              aria-label={`English line ${i + 1}`}
                              placeholder="English source line"
                            />
                          </td>
                          <td>
                            <textarea
                              rows={2}
                              value={activeTranslations[i] || ''}
                              onChange={(e) => setLineTranslation(i, e.target.value)}
                              aria-label={`${activeLang.toUpperCase()} translation for line ${i + 1}`}
                              placeholder={`Enter ${activeLang.toUpperCase()} line ${i + 1}…`}
                            />
                          </td>
                          <td>
                            <div className="mlcs-qa-strip">
                              <span
                                className={`mlcs-badge ${synced?.shifted ? 'warn' : 'ok'}`}
                                title="Scheduled start with 0.25s non-overlap guard"
                              >
                                @{fmtSec(synced?.start ?? line.start)}
                              </span>
                              <span className="mlcs-badge" title="Speed multiplier (clamped <= 1.15x)">
                                {Number(synced?.atempo || 1).toFixed(2)}x
                              </span>
                              {wordMatch !== null && (
                                <span className={`mlcs-badge ${rowWeak ? 'warn' : 'ok'}`}>
                                  W {Math.round(wordMatch)}%{ctcMatch !== null ? ` · CTC ${Math.round(ctcMatch)}%` : ''}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <button
                              type="button"
                              onClick={() => removeEnglishLine(i)}
                              aria-label={`Remove line ${i + 1}`}
                              title="Remove line"
                            >
                              <LineIcon name="trash" size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <details className="mlcs-details">
            <summary>
              <LineIcon name="sliders" size={14} />
              Paths, Narrator &amp; Mix Settings (optional overrides)
            </summary>
            <div className="mlcs-details-grid">
              <label className="mlcs-field">
                <span>English timings.json (optional)</span>
                <div className="mlcs-field-row">
                  <input value={timingsPath} onChange={(e) => setTimingsPath(e.target.value)} placeholder="Auto from cut or pick timings.json" />
                  <button type="button" onClick={() => pickFile('all', setTimingsPath)}><LineIcon name="folder" size={13} /></button>
                </div>
              </label>
              <label className="mlcs-field">
                <span>Shared music master.wav</span>
                <div className="mlcs-field-row">
                  <input value={musicPath} onChange={(e) => setMusicPath(e.target.value)} placeholder="Music bed (-7 dB ducked)" />
                  <button type="button" onClick={() => pickFile('sound', setMusicPath)}><LineIcon name="music" size={13} /></button>
                </div>
              </label>
              <label className="mlcs-field">
                <span>Base video MP4 (for preview-{activeLang}.mp4)</span>
                <div className="mlcs-field-row">
                  <input value={videoPath} onChange={(e) => setVideoPath(e.target.value)} placeholder="Optional video for duration parity & preview" />
                  <button type="button" onClick={() => pickFile('all', setVideoPath)}><LineIcon name="video" size={13} /></button>
                </div>
              </label>
              <label className="mlcs-field">
                <span>Narrator voice profile (e.g. F3 / S12)</span>
                <input value={narrator} onChange={(e) => setNarrator(e.target.value)} placeholder="Locked project narrator" />
              </label>
              <label className="mlcs-field">
                <span>Output project folder</span>
                <div className="mlcs-field-row">
                  <input value={outDir} onChange={(e) => setOutDir(e.target.value)} placeholder="Project output folder" />
                  <button type="button" onClick={() => pickFolder('Choose multi-language output folder', setOutDir)}><LineIcon name="folder" size={13} /></button>
                </div>
              </label>
            </div>
          </details>

          {(previewVideo || previewAudio || exportFiles.length > 0 || lufs !== null) && (
            <section className="mlcs-card" aria-label="Preview and export summary">
              <div className="mlcs-card-head">
                <span className="mlcs-card-title">
                  <LineIcon name="speaker" size={15} />
                  Preview &amp; Export Summary ({activeLang.toUpperCase()})
                </span>
                <div className="mlcs-qa-strip">
                  {lufs !== null && (
                    <span className={`mlcs-badge ${Math.abs(Number(lufs) - MULTILANG_DEFAULTS.targetLufs) <= MULTILANG_DEFAULTS.lufsTolerance ? 'ok' : 'bad'}`}>
                      {Number(lufs).toFixed(1)} LUFS
                    </span>
                  )}
                  {truePeak !== null && (
                    <span className={`mlcs-badge ${Number(truePeak) <= MULTILANG_DEFAULTS.maxTruePeakDb ? 'ok' : 'bad'}`}>
                      TP {Number(truePeak).toFixed(1)} dBTP
                    </span>
                  )}
                  {exportDir && desktop?.showFolder && (
                    <button type="button" onClick={() => desktop.showFolder(exportDir)}>
                      <LineIcon name="folder" size={13} /> Show folder
                    </button>
                  )}
                </div>
              </div>

              {previewVideo && (
                <div>
                  <video className="mlcs-video-player" src={toMediaUrl(previewVideo)} controls preload="metadata" />
                  {desktop?.openFile && (
                    <div className="mlcs-head-actions" style={{ marginTop: 6 }}>
                      <button type="button" onClick={() => desktop.openFile(previewVideo)}>
                        <LineIcon name="external" size={13} /> Open preview video
                      </button>
                    </div>
                  )}
                </div>
              )}
              {!previewVideo && previewAudio && (
                <audio className="mlcs-audio-player" src={toMediaUrl(previewAudio)} controls preload="metadata" />
              )}

              {exportFiles.length > 0 && (
                <div className="mlcs-artifacts">
                  {exportFiles.map((item, idx) => (
                    <span key={`${item.file}-${idx}`} className="mlcs-artifact-chip" title={item.file}>
                      <LineIcon name="check" size={11} />
                      {item.label}: {item.file.split(/[\\/]/).pop()}
                    </span>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        <div className="mlcs-foot">
          <span className="mlcs-subtitle">
            Exports: languages/{activeLang}.wav, .mp3, .srt, {activeLang}-timing.json, preview-{activeLang}.mp4, LANGUAGES.md, POST-{activeLang}.md
          </span>
          <div className="mlcs-foot-actions">
            <button type="button" disabled={!!busy} onClick={runVerify}>
              <LineIcon name="check" size={14} /> {busy === 'verify' ? 'Verifying…' : 'Verify'}
            </button>
            <button
              type="button"
              className="primary"
              disabled={!!busy || !allFilled}
              onClick={runBuild}
              title={allFilled ? 'Build multi-language track and two-pass ducked mix' : 'Fill all 1:1 translated lines first'}
            >
              <LineIcon name="play" size={14} /> {busy === 'build' ? 'Building…' : `Build ${activeLang.toUpperCase()} Track`}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
