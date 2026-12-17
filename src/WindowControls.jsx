import { useEffect, useState } from 'react';

// Minimise, maximise and close, drawn by Studio so they match the app (Windows and Linux; macOS keeps its own).
// They sit fixed at the top right, above every page, so the window can always be closed.
export default function WindowControls({ desktop }) {
  const [state, setState] = useState({ maximized: false, platform: '' });
  useEffect(() => {
    if (!desktop?.windowControl) return undefined;
    desktop.windowControl('state').then((s) => s && setState(s)).catch(() => {});
    return desktop.onWindowState?.((s) => setState((old) => ({ ...old, ...s })));
  }, [desktop]);
  if (!desktop?.windowControl || state.platform === 'darwin' || state.fullScreen) return null;
  const act = (action) => desktop.windowControl(action).then((s) => s && setState(s)).catch(() => {});
  return <div className="window-controls" role="group" aria-label="Window"><div className="wc-capsule">
    <button type="button" className="wc-min" aria-label="Minimise" title="Minimise" onClick={() => act('minimize')}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6h7" /></svg></button>
    <button type="button" className="wc-max" aria-label={state.maximized ? 'Restore' : 'Maximise'} title={state.maximized ? 'Restore' : 'Maximise'} onClick={() => act('maximize')}>
      {state.maximized
        ? <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="4" width="6" height="6" rx="1.4" /><path d="M4.5 4V3.4A1.4 1.4 0 0 1 5.9 2h2.7A1.4 1.4 0 0 1 10 3.4v2.7A1.4 1.4 0 0 1 8.6 7.5H8" /></svg>
        : <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="1.6" /></svg>}</button>
    <button type="button" className="wc-close" aria-label="Close" title="Close" onClick={() => act('close')}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" /></svg></button>
  </div></div>;
}
