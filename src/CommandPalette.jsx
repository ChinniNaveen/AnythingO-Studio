import './command-palette.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { fuzzyFilterCommands, trapFocusInContainer } from './keymap.mjs';

export default function CommandPalette({ open, commands, recentIds = [], onExecute, onClose }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const returnFocusRef = useRef(null);

  const filtered = useMemo(
    () => fuzzyFilterCommands(commands || [], query, recentIds),
    [commands, query, recentIds],
  );

  useEffect(() => {
    if (!open) return undefined;
    returnFocusRef.current = document.activeElement;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(frame);
      const prev = returnFocusRef.current;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        try { prev.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex((idx) => (filtered.length ? Math.min(idx, filtered.length - 1) : 0));
  }, [filtered.length]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector('[data-active="true"]');
    activeEl?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeIndex, query]);

  if (!open) return null;

  const runSelected = (cmd) => {
    if (!cmd) return;
    onClose?.();
    onExecute?.(cmd);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Tab') {
      trapFocusInContainer(dialogRef.current, e);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose?.();
      return;
    }
    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key.toLowerCase() === 'n')) {
      e.preventDefault();
      if (filtered.length) setActiveIndex((i) => (i + 1) % filtered.length);
      return;
    }
    if (e.key === 'ArrowUp' || (e.ctrlKey && e.key.toLowerCase() === 'p')) {
      e.preventDefault();
      if (filtered.length) setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[activeIndex]) runSelected(filtered[activeIndex]);
    }
  };

  const activeItem = filtered[activeIndex] || null;

  return (
    <div
      className="ao-cmd-backdrop"
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
    >
      <div
        ref={dialogRef}
        className="ao-cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={onKeyDown}
      >
        <div className="ao-cmd-head">
          <LineIcon name="search" size={16} />
          <input
            ref={inputRef}
            type="text"
            className="ao-cmd-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="ao-cmd-listbox"
            aria-activedescendant={activeItem ? `ao-cmd-opt-${activeItem.id}` : undefined}
            aria-label="Search workspaces, actions, and steps"
            placeholder="Jump to workspace, action, theme, or step… (type > for commands)"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveIndex(0); }}
          />
          <kbd className="ao-cmd-kbd">Esc</kbd>
        </div>

        <div ref={listRef} id="ao-cmd-listbox" className="ao-cmd-list" role="listbox" aria-label="Matching commands">
          {filtered.length === 0 ? (
            <div className="ao-cmd-empty">No commands match “{query}”.</div>
          ) : (
            filtered.slice(0, 40).map((cmd, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={cmd.id}
                  id={`ao-cmd-opt-${cmd.id}`}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-active={isActive ? 'true' : undefined}
                  className={`ao-cmd-item${isActive ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => runSelected(cmd)}
                >
                  <span className="ao-cmd-item-icon" aria-hidden="true">
                    <LineIcon name={cmd.icon || 'play'} size={14} />
                  </span>
                  <span className="ao-cmd-item-text">
                    <span className="ao-cmd-item-label">{cmd.label}</span>
                    {cmd.subtitle && <span className="ao-cmd-item-sub">{cmd.subtitle}</span>}
                  </span>
                  {cmd.category && <span className="ao-cmd-item-cat">{cmd.category}</span>}
                  {cmd.shortcut && <kbd className="ao-cmd-kbd">{cmd.shortcut}</kbd>}
                </button>
              );
            })
          )}
        </div>

        <div className="ao-cmd-foot">
          <span className="ao-cmd-foot-hints">
            <span><kbd className="ao-cmd-kbd">↑↓</kbd> Navigate</span>
            <span><kbd className="ao-cmd-kbd">Enter</kbd> Run</span>
            <span><kbd className="ao-cmd-kbd">Ctrl+1–7</kbd> Workspaces</span>
          </span>
          <span>{filtered.length} {filtered.length === 1 ? 'item' : 'items'}</span>
        </div>
      </div>
    </div>
  );
}
