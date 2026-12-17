// Compact, non-intrusive Studio Brain context pill & prompt-injection toggle (Wave 3).
// Shared across SoundStudio, SongMaker, FilmMusic, PhotorealPanel, and SceneStudio so all 5 themes x Dark/Light match.
import { useCallback, useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { brainItemsFor } from './brain-recall.mjs';

const STORAGE_PREFIX = 'flows-use-brain-';

/** Persisted per-area toggle for whether Studio Brain notes are injected into prompts (on by default). */
export function useBrainToggle(area = 'all') {
  const key = `${STORAGE_PREFIX}${area}`;
  const [enabled, setEnabledState] = useState(() => {
    try {
      return localStorage.getItem(key) !== 'off';
    } catch {
      return true;
    }
  });
  const setEnabled = useCallback((next) => {
    const val = typeof next === 'function' ? next(enabled) : Boolean(next);
    setEnabledState(val);
    try {
      localStorage.setItem(key, val ? 'on' : 'off');
    } catch { /* ignore storage errors */ }
  }, [key, enabled]);
  return [enabled, setEnabled];
}

export default function BrainCueBar({ desktop, area = 'all', about = '', enabled = true, onToggle, className = '' }) {
  const [items, setItems] = useState([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!desktop?.brainRead) return undefined;
    let alive = true;
    const read = () => {
      brainItemsFor(desktop, area, about)
        .then((found) => {
          if (!alive) return;
          setItems(Array.isArray(found) ? found : []);
          setLoaded(true);
        })
        .catch(() => {
          if (!alive) return;
          setItems([]);
          setLoaded(true);
        });
    };
    read();
    const onChanged = () => read();
    window.addEventListener('flows-brain-changed', onChanged);
    return () => {
      alive = false;
      window.removeEventListener('flows-brain-changed', onChanged);
    };
  }, [desktop, area, about]);

  if (!desktop?.brainRead) return null;

  const count = items.length;
  return (
    <div className={`brain-cue-bar${className ? ` ${className}` : ''}${enabled ? '' : ' off'}`} data-brain-area={area}>
      <div className="brain-cue-row">
        <span className="brain-cue-title">
          <LineIcon name="brain" size={14} />
          <strong>Studio Brain</strong>
          <small className="brain-cue-count">
            {!loaded ? 'Checking…' : count > 0 ? `${count} active note${count === 1 ? '' : 's'}` : 'No notes yet'}
          </small>
        </span>
        {onToggle && (
          <label className="brain-cue-toggle">
            <input
              type="checkbox"
              checked={!!enabled}
              onChange={(e) => onToggle(e.target.checked)}
              aria-label="Use Studio Brain in prompts"
            />
            <span>Use in prompts</span>
          </label>
        )}
      </div>
      {count > 0 && (
        <details className="brain-cue-details">
          <summary>View {count} note{count === 1 ? '' : 's'} used here</summary>
          <ul className="brain-cue-list">
            {items.slice(0, 8).map((item) => (
              <li key={item.id || item.text}>{item.text}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
