import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import './studio-theme.css';
import './wave4-flagship.css';
import './character-filter.css';
import App from './App.jsx';

// After a yes/no pop-up, Windows can leave text boxes unable to take typing; ask the window to take focus back.
if (window.desktop?.refocus) {
  const ask = window.confirm.bind(window);
  window.confirm = (message) => { const answer = ask(message); setTimeout(() => window.desktop.refocus(), 0); return answer; };
}

// A page that crashes shows what went wrong and a way back, instead of a blank window (found 7 Nov 2026: a short
// overnight report blanked Films).
class Crashed extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('Studio page crashed:', error, info?.componentStack); }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <div className="app-crashed" role="alert">
      <h1>Something on this page broke</h1>
      <p>Your saved files are safe on disk. Changes you had not saved may be lost, so copy any work you can still see, then reload.</p>
      <button className="primary" onClick={() => window.location.reload()}>Reload Studio</button>
      {/* #279: the program's own words stay folded away, for a bug report only. */}
      <details><summary>Details for a bug report</summary><pre>{String(error?.stack || error?.message || error).split('\n').slice(0, 6).join('\n')}</pre></details>
    </div>;
  }
}

createRoot(document.getElementById('root')).render(<Crashed><App /></Crashed>);
