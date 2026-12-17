import './film-board.css';
import { filmSession } from './film-session.mjs';
import { useCallback, useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import FilmBoard from './FilmBoard.jsx';
import FilmSound from './FilmSound.jsx';
import SoundStudio from './SoundStudio.jsx';
import FilmTabs from './FilmTabs.jsx';
import { plainError } from './plain-error.mjs';

export default function MovieEditor({ visible, desktop, autoSave, onClose, onStateChange, onHelp, onOpen3D, storyboardReturn, soundMode, onOpenStoryboard, filmProject = '', projectFilm, projectFolder = '', onFilmChange, pendingAgentCommandsRef }) {
  const followProject = projectFilm !== undefined; // inside a project, Films shows only the project's film
  const [message, setMessage] = useState('');
  const [draftRevision, setDraftRevision] = useState(0);
  useEffect(() => { const changed = () => setDraftRevision(n => n + 1); filmSession.listeners.add(changed); return () => filmSession.listeners.delete(changed); }, []);
  useEffect(() => { if (autoSave) filmSession.recover(); }, [autoSave]);
  const [tab, setTab] = useState('board');
  // Sound is one page with three parts, like Image & Video: music and voices need no film, Film sound uses the open film.
  const [soundSection, setSoundSection] = useState('music');
  const view = soundMode ? 'music' : tab;
  const go = (id) => setTab(id);

  const [board, setBoard] = useState(null);
  useEffect(() => { if (storyboardReturn) setTab('board'); }, [storyboardReturn]);
  const saveAll = useCallback(async () => { if (filmSession.dirty()) filmSession.save(); return true; }, []);
  useEffect(() => { onStateChange({ dirty: filmSession.dirty(), running: filmSession.running(), save: saveAll }); }, [saveAll, onStateChange, draftRevision]);
  return <div style={visible ? undefined : { display: 'none' }} className="movie-page film-dark" role="dialog" aria-labelledby="movie-title">
    <div className="help-header"><div className="page-title"><button className="page-back" onClick={onClose}><LineIcon name="back" /> Back</button><h1 id="movie-title">{soundMode ? 'Sound' : 'Films'}</h1></div>
      {!soundMode && <FilmTabs active={tab} onPick={go} />}
      {soundMode && <div className="movie-tabs" role="tablist" aria-label="Sound tools">
        {[['music', 'Music'], ['voice', 'Voice'], ['film', 'Film sound']].map(([id, label]) => <button key={id} role="tab" aria-selected={soundSection === id} className={soundSection === id ? 'active' : ''} onClick={() => setSoundSection(id)}>{label}</button>)}
      </div>}</div>
    {filmSession.error && <p className="movie-message" role="alert">{filmSession.error}</p>}
    {filmSession.dirty() && <p className="hint">Film draft changes{autoSave ? " · recovery enabled" : " · not saved"} <button onClick={() => { try { filmSession.save(); } catch (error) { setMessage(plainError(error)); } }}>Save draft on this device</button></p>}
    <div style={{ display: view === 'music' ? 'none' : 'contents' }}><FilmBoard desktop={desktop} visible={visible && view !== 'music'} pendingAgentCommandsRef={pendingAgentCommandsRef} view={view} onGo={go} onOpen3D={onOpen3D} onBoardChange={setBoard} storyboardReturn={storyboardReturn} linkedProject={followProject ? projectFilm : filmProject} followProject={followProject} projectFolder={projectFolder} onFilmChange={onFilmChange} /></div>
    {visible && soundMode && soundSection !== 'film' && <SoundStudio key={soundSection} desktop={desktop} kind={soundSection} />}
    {visible && view === 'music' && (!soundMode || soundSection === 'film') && <FilmSound key={board?.root || 'opening-film'} desktop={desktop} board={board} onGo={soundMode ? onOpenStoryboard : go} />}
    {message && <p className="movie-message" role="status">{message}</p>}
  </div>;
}
