import { useEffect, useState } from 'react';
import { NEW_TAB_NAME } from './workflow-tabs.mjs';
import { plainError } from './plain-error.mjs';

// The short form a new workflow tab opens with: its name, what it is for, and where it will be saved.
export default function NewFlowDetails({ initialName, initialPurpose, initialFolder, desktop, onStart, onSkip }) {
  const [name, setName] = useState(initialName && initialName !== NEW_TAB_NAME ? initialName : '');
  const [purpose, setPurpose] = useState(initialPurpose || '');
  const [folder, setFolder] = useState(initialFolder || '');
  const [problem, setProblem] = useState('');
  const [working, setWorking] = useState(false);
  useEffect(() => { if (!folder && initialFolder) setFolder(initialFolder); }, [initialFolder]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async (event) => {
    event.preventDefault();
    let place = folder.trim();
    if (place && desktop?.ensureFolder) {
      setWorking(true);
      try { place = await desktop.ensureFolder(place); }
      catch (error) { setProblem(`Could not use that folder: ${plainError(error.message || error)}`); setWorking(false); return; }
      setWorking(false);
    }
    onStart({ name: name.trim() || NEW_TAB_NAME, purpose: purpose.trim(), folder: place });
  };
  const choose = async () => {
    const picked = await desktop.pickFolder('Where should this workflow be saved?', folder);
    if (picked) { setFolder(picked); setProblem(''); }
  };

  return <div className="new-flow-backdrop" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onSkip(); } }}>
    <form className="new-flow-details" onSubmit={start} aria-label="New workflow details">
      <h2>New workflow</h2>
      <p className="new-flow-lead">Name it so you can find it again. You can change these later with Details.</p>
      <label>Name
        <input autoFocus value={name} placeholder="For example: Scene 5 pictures" onChange={(e) => setName(e.target.value)} />
      </label>
      <label>What it is for <small>(optional)</small>
        <textarea rows={3} value={purpose} placeholder="For example: makes the four stills for scene 5" onChange={(e) => setPurpose(e.target.value)} />
      </label>
      {desktop && <label>Save in this folder
        <span className="new-flow-folder">
          <input value={folder} placeholder="D:\My flows" onChange={(e) => { setFolder(e.target.value); setProblem(''); }} />
          <button type="button" onClick={choose}>Choose…</button>
        </span>
        <small className="new-flow-note">The first Save opens here, with the name filled in.</small>
      </label>}
      {problem && <p className="new-flow-problem" role="alert">{problem}</p>}
      <div className="new-flow-actions">
        <button type="button" onClick={onSkip}>Skip</button>
        <button type="submit" className="primary" disabled={working}>Start</button>
      </div>
    </form>
  </div>;
}
