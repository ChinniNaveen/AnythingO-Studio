import LineIcon from './LineIcon.jsx';

// Sound is its own workspace in the top bar, like Image & Video (Naveen, 11 Nov 2026), not a Films tab.
export const FILM_TABS = [['story', 'story', 'Story'], ['characters', 'people', 'Characters'], ['locations', 'folder', 'Locations'], ['board', 'layout', 'Storyboard'], ['audit', 'eye', 'Audit & Preview'], ['progress', 'chart', 'Progress'], ['continuity', 'check', 'Continuity']];

export default function FilmTabs({ active, onPick }) {
  const activeIdx = Math.max(0, FILM_TABS.findIndex(([id]) => id === active));
  const handleKeyDown = (e) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (activeIdx + 1) % FILM_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (activeIdx - 1 + FILM_TABS.length) % FILM_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = FILM_TABS.length - 1;
    if (nextIdx < 0 || nextIdx === activeIdx) return;
    e.preventDefault();
    onPick(FILM_TABS[nextIdx][0]);
    const tabs = e.currentTarget.querySelectorAll('[role="tab"]');
    tabs[nextIdx]?.focus();
  };
  return <div className="movie-tabs" role="tablist" aria-label="Film sections" onKeyDown={handleKeyDown}>{FILM_TABS.map(([id, icon, label]) => <button key={id} type="button" role="tab" aria-selected={active === id} tabIndex={active === id ? 0 : -1} className={active === id ? 'active' : ''} onClick={() => onPick(id)}><LineIcon name={icon} /> {label}</button>)}</div>;
}
