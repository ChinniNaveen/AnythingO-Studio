import './template-gallery.css';
import { useEffect } from 'react';

// First-run screen: asks what the user wants to make and explains Flows in three steps.
const CHOICES = [
  { key: 'film-scene', icon: '🎬', title: 'Make a film scene', text: 'Turn shot cards into checked pictures, video clips and a rough cut.' },
  { key: 'speech', icon: '🎙️', title: 'Make voice-overs', text: 'Type your lines and hear them spoken, with a voice on this PC or online.' },
  { key: 'starter', icon: '💡', title: 'Try a small example', text: 'A three-step flow that runs offline. Good for learning.' },
];

export default function Welcome({ onPick, onTemplates, onBlank, onClose }) {
  useEffect(() => {
    const close = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);
  return <div className="gallery-backdrop" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
    <div className="gallery welcome">
      <div className="gallery-head">
        <div><span className="help-kicker">WELCOME TO ANYTHINGO STUDIO</span><h2 id="welcome-title">What do you want to make?</h2></div>
        <button aria-label="Close welcome" onClick={onClose}>✕</button>
      </div>
      <div className="welcome-choices">
        {CHOICES.map((choice) => <button key={choice.key} className="template-card welcome-choice" onClick={() => onPick(choice.key)}>
          <span className="template-icon" aria-hidden="true">{choice.icon}</span>
          <strong>{choice.title}</strong>
          <small>{choice.text}</small>
        </button>)}
      </div>
      <div className="welcome-links">
        <button className="link-btn" onClick={onTemplates}>See all templates</button>
        <button className="link-btn" onClick={onBlank}>Start with an empty canvas</button>
      </div>
      <ol className="welcome-steps">
        <li><strong>Pick a template</strong><span>or drag steps from the left and connect their dots.</span></li>
        <li><strong>Press ▶ Run</strong><span>AnythingO Studio does each step in order.</span></li>
        <li><strong>Check and approve</strong><span>it stops when it needs your choice or approval.</span></li>
      </ol>
      <p className="hint">Mistake? Press Ctrl+Z to undo. Open this screen again from File → Welcome.</p>
    </div>
  </div>;
}
