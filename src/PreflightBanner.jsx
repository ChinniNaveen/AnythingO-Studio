import { useMemo, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { filmPlanSummary } from './plan-check.mjs';

const BANNER_BASE_STYLE = {
  display: 'grid',
  gap: 8,
  marginBottom: 10,
  padding: '10px 14px',
  borderRadius: 12,
  backgroundColor: 'var(--fd-panel, var(--st-panel, #13151c))',
  color: 'var(--fd-text, var(--st-text, #f0f2f6))',
};

const COUNT_PILL_STYLE = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '2px 8px',
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 600,
};

/**
 * Calm soft-gate storyboard pre-flight banner.
 * Separates deterministic blockers from non-blocking craft notes and links directly to each shot drawer.
 */
export default function PreflightBanner({ board, onOpenShot }) {
  const [userExpanded, setUserExpanded] = useState(null);
  const summary = useMemo(() => filmPlanSummary(board || {}), [board]);

  if (!board?.shots?.length) return null;

  const hasIssues = summary.errorCount > 0 || summary.warningCount > 0;
  const expanded = userExpanded !== null ? userExpanded : summary.errorCount > 0;

  const borderColor = summary.errorCount > 0
    ? 'color-mix(in srgb, var(--fd-gold, var(--st-gold, #e6b84c)) 62%, rgb(240 120 90 / 45%))'
    : summary.warningCount > 0
      ? 'color-mix(in srgb, var(--fd-gold, var(--st-gold, #e6b84c)) 45%, var(--fd-line, var(--st-line, rgb(255 255 255 / 0.14))))'
      : 'color-mix(in srgb, var(--fd-green, #3ec282) 38%, var(--fd-line, var(--st-line, rgb(255 255 255 / 0.14))))';

  const items = [...summary.errors, ...summary.warnings];

  return (
    <section
      className={`preflight-banner${summary.errorCount > 0 ? ' has-errors' : summary.warningCount > 0 ? ' has-warnings' : ' is-ready'}`}
      aria-label="Storyboard pre-flight check"
      style={{ ...BANNER_BASE_STYLE, border: `1px solid ${borderColor}` }}
    >
      <div
        className="preflight-strip"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: summary.errorCount > 0
                ? 'var(--fd-gold, var(--st-gold, #e6b84c))'
                : summary.warningCount > 0
                  ? 'var(--fd-gold, var(--st-gold, #e6b84c))'
                  : 'var(--fd-green, #3ec282)',
            }}
          >
            <LineIcon name={summary.errorCount > 0 ? 'alert' : summary.warningCount > 0 ? 'info' : 'check'} size={15} />
          </span>

          {!hasIssues ? (
            <span className="preflight-status-text" style={{ fontSize: 13 }}>
              Ready to render · No storyboard blockers or craft notes.
            </span>
          ) : (
            <>
              <strong style={{ fontSize: 13 }}>
                {summary.readyToRender ? 'Ready to render' : 'Needs attention before rendering'}
              </strong>
              {summary.errorCount > 0 && (
                <span
                  className="preflight-badge is-error"
                  style={COUNT_PILL_STYLE}
                >
                  {summary.errorCount} {summary.errorCount === 1 ? 'blocker' : 'blockers'}
                </span>
              )}
              {summary.warningCount > 0 && (
                <span
                  className="preflight-badge is-warn"
                  style={COUNT_PILL_STYLE}
                >
                  {summary.warningCount} {summary.warningCount === 1 ? 'craft note' : 'craft notes'}
                </span>
              )}
            </>
          )}
        </div>

        {hasIssues && (
          <button
            type="button"
            className="preflight-toggle"
            aria-expanded={expanded}
            onClick={() => setUserExpanded(!expanded)}
            style={{ fontSize: 12.5, padding: '4px 10px' }}
          >
            {expanded ? 'Hide details' : 'Details'}
          </button>
        )}
      </div>

      {hasIssues && expanded && (
        <ul
          className="preflight-list"
          style={{
            margin: 0,
            padding: '8px 0 0',
            borderTop: '1px solid var(--fd-line, var(--st-line, rgb(255 255 255 / 0.1)))',
            listStyle: 'none',
            display: 'grid',
            gap: 6,
            maxHeight: 220,
            overflow: 'auto',
            fontSize: 13,
          }}
        >
          {items.map((item, idx) => (
            <li
              key={`${item.id}-${item.kind}-${idx}`}
              className={`preflight-item is-${item.severity}`}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'baseline',
                gap: 6,
                color: 'var(--fd-dim, var(--st-dim, #929aa8))',
              }}
            >
              <button
                type="button"
                className="link-button preflight-shot-link"
                onClick={() => onOpenShot?.(item.id)}
                style={{ fontWeight: 600, color: 'var(--fd-text, var(--st-text, #f0f2f6))' }}
              >
                Shot {item.number || item.id}{item.title ? ` · ${item.title}` : ''}
              </button>
              <span
                style={{
                  fontSize: 11,
                  padding: '1px 7px',
                  borderRadius: 999,
                  border: '1px solid var(--fd-line, var(--st-line-strong, rgb(255 255 255 / 0.16)))',
                  color: item.severity === 'error'
                    ? 'var(--fd-gold, var(--st-gold, #e6b84c))'
                    : 'var(--fd-dim, var(--st-dim, #929aa8))',
                }}
              >
                {item.severity === 'error' ? 'Blocker' : item.fixed ? 'Handled automatically' : 'Craft note'}
              </span>
              <span>{item.why}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
