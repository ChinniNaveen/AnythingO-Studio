import { useEffect, useState } from 'react';
import { safeProjectName } from './project-file.mjs';
import { plainError } from './plain-error.mjs';

// New project, or the first Save of a project that has no file yet: name, what it is for, and the folder it goes in.
// Studio makes <folder>\<name>\<name>.anythingo; the film, pictures and clips go in that same project folder.
export default function ProjectDetails({ mode = 'new', initialName = '', initialPurpose = '', initialFolder = '', inside = false, desktop, onDone, onCancel }) {
  const [name, setName] = useState(initialName);
  const [purpose, setPurpose] = useState(initialPurpose);
  const [folder, setFolder] = useState(initialFolder);
  const [problem, setProblem] = useState('');
  const [working, setWorking] = useState(false);
  useEffect(() => { if (!folder && initialFolder) setFolder(initialFolder); }, [initialFolder]); // eslint-disable-line react-hooks/exhaustive-deps
  const clean = safeProjectName(name);
  const base = folder.trim().replace(/[\\/]+$/, '');
  const where = !base ? '' : inside ? `${base}\\${clean}.anythingo` : `${base}\\${clean}\\${clean}.anythingo`;

  const submit = async (event) => {
    event.preventDefault();
    if (!name.trim()) { setProblem('Give the project a name.'); return; }
    if (desktop && !folder.trim()) { setProblem('Pick the folder the project goes in.'); return; }
    setWorking(true); setProblem('');
    try { await onDone({ name: name.trim(), purpose: purpose.trim(), folder: folder.trim() }); }
    catch (error) { setProblem(plainError(error.message || error)); }
    finally { setWorking(false); }
  };
  const choose = async () => {
    const picked = await desktop.pickFolder('Where should the project folder go?', folder);
    if (picked) { setFolder(picked); setProblem(''); }
  };

  return <div className="new-flow-backdrop project-details-backdrop" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel(); } }}>
    <form className="new-flow-details" onSubmit={submit} aria-label={mode === 'new' ? 'New project' : 'Save project'}>
      <h2>{mode === 'new' ? 'New project' : 'Save project'}</h2>
      <p className="new-flow-lead">{mode === 'new'
        ? 'A project keeps everything in one file: its workflows, its film, and later its 3D and edit. Steps, Films and Studio start empty.'
        : inside ? 'This film has no project file yet. It goes in the film folder, beside the film.' : 'This project has no file yet. Name it and pick where it goes.'}</p>
      <label>Project name
        <input autoFocus value={name} placeholder="For example: The Last Bus Home" onChange={(e) => { setName(e.target.value); setProblem(''); }} />
      </label>
      <label>What it is for <small>(optional)</small>
        <textarea rows={2} value={purpose} placeholder="For example: a 90 second showcase short" onChange={(e) => setPurpose(e.target.value)} />
      </label>
      {desktop && <label>{inside ? 'Save the project file in this film folder' : 'Put the project folder in'}
        <span className="new-flow-folder">
          <input value={folder} placeholder="D:\AnythingO Projects" onChange={(e) => { setFolder(e.target.value); setProblem(''); }} />
          <button type="button" onClick={choose}>Choose…</button>
        </span>
        {where && <small className="new-flow-note">Makes {where}</small>}
      </label>}
      {problem && <p className="new-flow-problem" role="alert">{problem}</p>}
      <div className="new-flow-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={working}>{mode === 'new' ? 'Create project' : 'Save'}</button>
      </div>
    </form>
  </div>;
}
