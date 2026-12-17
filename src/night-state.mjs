// Is a night running, and what Stop does with it. Pure logic for FilmBoard's agent commands (#139, B12 and B17):
// flows-overnight.json can say "active" for a night that no longer runs (Studio closed, or it got stuck), and such a
// night must neither block a new one nor survive Stop.

/** Studio is busy only with work that really runs in this window; a night marked active but not running isn't. */
export const studioBusy = ({ film = '', pictures = '', nightRunning = false, shots = 0 } = {}) => !!(film || pictures || nightRunning || shots);

/** What Stop does: 'stop' a running night after its step, 'end' a night only marked active, or 'none'. */
export const stopAction = ({ nightRunning = false, active = false } = {}) => (nightRunning ? 'stop' : active ? 'end' : 'none');

/** start_overnight with a night left active: carry it on from its report. null when there is nothing to carry on. */
export const carryOnFrom = (overnight, now = () => new Date().toISOString()) => {
  if (!overnight?.active) return null;
  const report = overnight.report || {};
  return { ...report, startedAt: report.startedAt || now() };
};
