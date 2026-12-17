import React from 'react';
import { crashDetails, panelCrashCopy } from './panel-boundary.mjs';

/**
 * Isolates a runtime or file-load crash to one workspace or drawer so the rest of AnythingO Studio keeps running.
 * Respects `visible={false}` for tabs that stay mounted in the background, and offers Reload Studio when a lazy
 * workspace file failed to load (React.lazy caches rejected imports until a reload) or when Try again fails again.
 */
export default class PanelBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, attempt: 0 };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`${this.props.name || 'Studio panel'} crashed:`, error, info?.componentStack);
  }

  retry = () => {
    this.setState((prev) => ({ error: null, attempt: prev.attempt + 1 }));
  };

  reload = () => {
    if (this.props.onReload) this.props.onReload();
    else window.location.reload();
  };

  close = () => {
    this.setState((prev) => ({ error: null, attempt: prev.attempt + 1 }));
    this.props.onClose?.();
  };

  render() {
    const { error, attempt } = this.state;
    const { name, visible = true, variant = 'page', onClose, children } = this.props;
    if (!error) return <React.Fragment key={attempt}>{children}</React.Fragment>;
    if (visible === false) return null;

    const copy = panelCrashCopy(name, error);
    const card = (
      <div className="app-crashed panel-crashed-card">
        <h2>{copy.heading}</h2>
        <p>{copy.body}</p>
        <div className="panel-crashed-actions">
          {copy.needsReload
            ? <button type="button" className="primary" onClick={this.reload}>Reload Studio</button>
            : <>
                <button type="button" className="primary" onClick={this.retry}>Try again</button>
                {attempt > 0 && <button type="button" onClick={this.reload}>Reload Studio</button>}
              </>}
          {onClose && <button type="button" onClick={this.close}>{variant === 'drawer' ? 'Close' : 'Back'}</button>}
        </div>
        <details>
          <summary>Details for a bug report</summary>
          <pre>{crashDetails(error)}</pre>
        </details>
      </div>
    );

    if (variant === 'drawer') {
      return <aside className="chat-panel open panel-crashed-drawer" role="alert">{card}</aside>;
    }
    return <div className="panel-crashed-page" role="alert">{card}</div>;
  }
}
