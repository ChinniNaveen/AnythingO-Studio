import LineIcon from './LineIcon.jsx';
import CutEditor from './CutEditor.jsx';
import './cut-editor.css';
import './project-tools.css';

/** The Editor tab is Studio Cut, Studio's own editor (#91, #94). ComfyUI and other tools are in Plugins, under On this PC. */
export default function StudioPage({ visible, desktop, onClose, request, projectHome = '', projectSession = 0, projectRootSyncSeq = 0 }) {
  return <div style={visible ? undefined : { display: 'none' }} className="movie-page studio-page film-dark" role="dialog" aria-labelledby="studio-title">
    <div className="help-header"><div className="page-title"><button className="page-back" onClick={onClose}><LineIcon name="back" /> Back</button><h1 id="studio-title">Editor</h1></div>
      <span className="cut-kicker"><span className="help-kicker">PUT YOUR FILM TOGETHER</span><span>Video editor</span></span></div>
    {!desktop ? <main className="movie-content"><p className="help-info">Open the AnythingO Studio desktop app to use the video editor.</p></main>
      : <CutEditor desktop={desktop} visible={visible} request={request} projectHome={projectHome} projectSession={projectSession} projectRootSyncSeq={projectRootSyncSeq} />}
  </div>;
}
