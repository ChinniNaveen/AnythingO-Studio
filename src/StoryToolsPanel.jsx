// Story Tools Panel for Films -> Story (Tracks 2A & 2D).
// Collapsible panel providing reference video pacing breakdown trigger, long-script indexing & episode grouping,
// deterministic dialogue cliché scanning, and a copyable AI dialogue review prompt.
import { useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';
import {
  formatStoryIndexOutline,
  indexLongScript,
  naturalDialogueReviewMessages,
  scanDialogueCliches,
} from './story-indexer.mjs';

const CARD_STYLE = {
  padding: 12,
  borderRadius: 10,
  border: '1px solid var(--st-line, var(--fd-line, rgb(255 255 255 / 0.12)))',
  backgroundColor: 'var(--st-bg, var(--fd-bg, #0b0c10))',
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};

const SELECT_STYLE = {
  backgroundColor: 'var(--st-raised, var(--panel, #1a1d26))',
  color: 'var(--st-text, var(--fd-text, #f0f2f6))',
  border: '1px solid var(--st-line-strong, var(--fd-line, rgb(255 255 255 / 0.16)))',
  borderRadius: 8,
  padding: '5px 24px 5px 8px',
  fontSize: 12.5,
};

const LANGUAGE_OPTIONS = ['English', 'Hindi', 'Spanish', 'French', 'Japanese', 'Korean', 'Mandarin', 'German'];

export default function StoryToolsPanel({
  desktop,
  scriptText = '',
  onInsertBrief,
  onOpenBreakdown,
}) {
  const [indexResult, setIndexResult] = useState(null);
  const [dialogueFindings, setDialogueFindings] = useState(null);
  const [language, setLanguage] = useState('English');
  const [targetEpisodeMinutes, setTargetEpisodeMinutes] = useState(2);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const outlineText = useMemo(
    () => (indexResult ? formatStoryIndexOutline(indexResult) : ''),
    [indexResult],
  );

  const reviewPromptText = useMemo(() => {
    const messages = naturalDialogueReviewMessages(scriptText, { language });
    return messages.map((m) => `[${m.role.toUpperCase()}]\n${m.content}`).join('\n\n');
  }, [scriptText, language]);

  const hasScript = Boolean(String(scriptText || '').trim());
  const canOpenBreakdown = Boolean(onOpenBreakdown || desktop?.videoBreakdownPick || desktop?.videoBreakdownRun);

  const handleIndexScript = () => {
    setError('');
    setStatus('');
    if (!hasScript) {
      setIndexResult(null);
      setError('Load or type a script first to index its sections.');
      return;
    }
    const next = indexLongScript(scriptText, { targetEpisodeMinutes });
    setIndexResult(next);
    setStatus(`Indexed ${next.totalSections} section${next.totalSections === 1 ? '' : 's'} (~${next.totalEstimatedMinutes} min).`);
  };

  const handleScanDialogue = () => {
    setError('');
    setStatus('');
    if (!hasScript) {
      setDialogueFindings(null);
      setError('Load or type a script first to check dialogue.');
      return;
    }
    const next = scanDialogueCliches(scriptText);
    setDialogueFindings(next);
    setStatus(
      next.length
        ? `Spotted ${next.length} dialogue line${next.length === 1 ? '' : 's'} to tighten.`
        : 'No common dialogue clichés spotted.',
    );
  };

  const copyText = async (text, okMessage) => {
    setError('');
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('Clipboard access is not available here.');
      }
      await navigator.clipboard.writeText(text);
      setStatus(okMessage);
    } catch (err) {
      setError(plainError(err, 'Could not copy to clipboard.'));
    }
  };

  const handleInsertOutline = async () => {
    if (!outlineText) return;
    setError('');
    try {
      await onInsertBrief?.(outlineText);
      setStatus('Inserted script outline into Story.');
    } catch (err) {
      setError(plainError(err, 'Could not insert script outline.'));
    }
  };

  return (
    <details className="story-step story-look story-tools-panel">
      <summary>
        <span className="story-num">
          <LineIcon name="sparkle" size={14} />
        </span>
        <span className="story-step-title">
          <b>Story &amp; pacing tools</b>
          <small>
            Break down a reference video for pacing, index long scripts into episode groups, and scan dialogue for clichés.
          </small>
        </span>
        <LineIcon name="arrow" size={16} />
      </summary>

      <div
        className="story-tools-body"
        style={{
          padding: '14px 24px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          color: 'var(--st-text, var(--fd-text, #f0f2f6))',
        }}
      >
        <div className="movie-actions story-tools-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="rp-btn story-tools-breakdown-btn"
            disabled={!canOpenBreakdown}
            onClick={() => onOpenBreakdown?.()}
          >
            <LineIcon name="video" size={14} /> Reference video breakdown
          </button>

          <button
            type="button"
            className="rp-btn story-tools-index-btn"
            onClick={handleIndexScript}
          >
            <LineIcon name="story" size={14} /> Index long script
          </button>

          <button
            type="button"
            className="rp-btn story-tools-dialogue-btn"
            onClick={handleScanDialogue}
          >
            <LineIcon name="chat" size={14} /> Check natural dialogue
          </button>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, marginLeft: 'auto' }}>
            <span style={{ color: 'var(--st-dim, var(--fd-dim, #929aa8))' }}>Episode target</span>
            <select
              aria-label="Target episode length in minutes"
              value={targetEpisodeMinutes}
              onChange={(event) => setTargetEpisodeMinutes(Number(event.target.value) || 2)}
              style={SELECT_STYLE}
            >
              <option value={1}>1 min</option>
              <option value={2}>2 min</option>
              <option value={3}>3 min</option>
              <option value={5}>5 min</option>
            </select>
          </label>
        </div>

        {error && <div className="rp-error" role="alert" style={{ margin: 0 }}>{error}</div>}
        {status && <div className="rp-status" role="status" style={{ margin: 0 }}><span>{status}</span></div>}

        {indexResult && (
          <section className="story-tools-index-results" aria-label="Script index" style={CARD_STYLE}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <strong>
                  {indexResult.totalSections} section{indexResult.totalSections === 1 ? '' : 's'} · {indexResult.totalWords} words · ~{indexResult.totalEstimatedMinutes} min
                </strong>
                <div style={{ fontSize: 12, color: 'var(--st-dim, var(--fd-dim, #929aa8))' }}>
                  Compact index and payoff-first episode groupings
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="rp-btn"
                  onClick={() => copyText(outlineText, 'Copied script outline to clipboard.')}
                >
                  Copy outline
                </button>
                <button
                  type="button"
                  className="rp-btn primary"
                  disabled={!onInsertBrief}
                  onClick={handleInsertOutline}
                >
                  Insert outline
                </button>
              </div>
            </div>

            {indexResult.sections.length > 0 && (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {indexResult.sections.map((section) => (
                  <li
                    key={section.index}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--st-line, var(--fd-line, rgb(255 255 255 / 0.1)))',
                      backgroundColor: 'var(--st-panel, var(--fd-panel, #13151c))',
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <strong>{section.index}. {section.heading}</strong>
                      <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--fd-dim, #929aa8))' }}>
                        Lines {section.startLine}–{section.endLine} · {section.wordCount} words · ~{section.estimatedMinutes} min
                      </span>
                    </div>
                    {section.topCharacters.length > 0 && (
                      <div style={{ fontSize: 11.5, color: 'var(--st-gold, var(--accent, #e6b84c))', marginTop: 3 }}>
                        Characters: {section.topCharacters.join(', ')}
                      </div>
                    )}
                    {section.excerpt && (
                      <div style={{ fontSize: 12, color: 'var(--st-dim, var(--fd-dim, #929aa8))', marginTop: 3 }}>
                        {section.excerpt}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {indexResult.episodeGroupings.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                <strong style={{ fontSize: 12.5 }}>Payoff-first episode groupings</strong>
                {indexResult.episodeGroupings.map((ep) => (
                  <div
                    key={ep.episode}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--st-line, var(--fd-line, rgb(255 255 255 / 0.1)))',
                      backgroundColor: 'var(--st-raised, var(--fd-raised, #1a1d26))',
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <strong>{ep.label}: {ep.headings.join(' + ')}</strong>
                      <span style={{ fontSize: 11.5, color: 'var(--st-dim, var(--fd-dim, #929aa8))' }}>
                        ~{ep.estimatedMinutes} min ({ep.wordCount} words)
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--st-dim, var(--fd-dim, #929aa8))', marginTop: 2 }}>
                      {ep.payoffHook}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {dialogueFindings !== null && (
          <section className="story-tools-dialogue-results" aria-label="Natural dialogue check" style={CARD_STYLE}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <strong>Natural dialogue check</strong>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <span style={{ color: 'var(--st-dim, var(--fd-dim, #929aa8))' }}>Language</span>
                  <select
                    aria-label="Dialogue review language"
                    value={language}
                    onChange={(event) => setLanguage(event.target.value)}
                    style={SELECT_STYLE}
                  >
                    {LANGUAGE_OPTIONS.map((lang) => (
                      <option key={lang} value={lang}>{lang}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="rp-btn"
                  disabled={!hasScript}
                  onClick={() => copyText(reviewPromptText, 'Copied AI dialogue review prompt.')}
                >
                  Copy AI review prompt
                </button>
              </div>
            </div>

            {dialogueFindings.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--st-dim, var(--fd-dim, #929aa8))' }}>
                No common dialogue clichés spotted.
              </p>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {dialogueFindings.map((finding, idx) => (
                  <li
                    key={`${finding.kind}-${finding.line}-${idx}`}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--st-line, var(--fd-line, rgb(255 255 255 / 0.1)))',
                      backgroundColor: 'var(--st-panel, var(--fd-panel, #13151c))',
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="rp-kind-badge">{finding.kind}</span>
                      <strong>Line {finding.line}: &ldquo;{finding.match}&rdquo;</strong>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--st-dim, var(--fd-dim, #929aa8))', marginTop: 3 }}>
                      {finding.hint}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </details>
  );
}
