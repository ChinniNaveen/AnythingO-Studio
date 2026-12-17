// Image & Video's Make a video (#281) with a stand-in desktop. ?falkey: a fal key is in AI models and keys. ?light for the
// light theme. window.videoCalls lists what was sent online; window.opened counts AI models and keys openings.
import { createRoot } from 'react-dom/client';
import VideoMaker from '../../src/VideoMaker.jsx';
import '../../src/styles.css';

const q = location.search;
window.videoCalls = []; window.comfyJobs = []; window.opened = 0;
window.addEventListener('flows-open-plugins', () => { window.opened += 1; });
let events = null;
const desktop = {
  pluginStatus: async () => ({ providers: q.includes('falkey') ? [{ id: 'fal', installed: true, enabled: true, hasKey: true }] : [] }),
  // ComfyUI: every node and model is there; a job sent to /prompt is kept in window.comfyJobs and finishes at once.
  executeHttp: async (_id, req) => {
    const url = String(req?.url || '');
    if (url.endsWith('/object_info')) return new Proxy({}, { get: () => ({ input: { required: {} } }) });
    if (url.endsWith('/prompt')) { window.comfyJobs.push(JSON.parse(req.body).prompt); return { prompt_id: `p${window.comfyJobs.length}` }; }
    // Each job's own clip, and its last frame when the graph saves one (a joined video).
    const done = /\/history\/p(\d+)$/.exec(url);
    if (done) {
      const n = Number(done[1]); const job = window.comfyJobs[n - 1];
      const outputs = { save: { videos: [{ filename: n === 1 ? 'h3.mp4' : `clip-${n}.mp4`, subfolder: 'Flows/video', type: 'output' }] } };
      if (job?.lastSave) outputs.last = { images: [{ filename: `last-frame-${n}.png`, subfolder: 'Flows/video', type: 'output' }] };
      return { [`p${n}`]: { outputs } };
    }
    return {};
  },
  pictureEditUpload: async () => ({ filename: 'x.png', type: 'input' }),
  comfyProgress: async () => '',
  onPageVideoEvent: (callback) => { events = callback; return () => { events = null; }; },
  pageVideoOnline: async (job) => { window.videoCalls.push(job); events?.({ words: 'being made on fal' }); await new Promise((r) => setTimeout(r, 300)); return { file: 'Videos/AnythingO Studio/online-clip-1.mp4', url: 'data:video/mp4;base64,' }; },
  pageVideoStop: async () => true,
  pageVideoJoin: async (urls) => { window.joined = urls; if (q.includes('joinfails')) throw new Error('Error invoking remote method \'page-video-join\': Error: The clips are saved in C:\\Users\\me\\Videos\\AnythingO Studio, but joining them failed.'); return { file: 'Videos/AnythingO Studio/joined-1.mp4', url: 'data:video/mp4;base64,' }; },
};
const picture = { filename: 'street.png', subfolder: 'Flows', type: 'output' };
// ?shot: frames sent from a film shot, which keep their own way (Wan 2.2 between the frames on this PC).
const shot = q.includes('shot') ? { id: '1.1', number: '1.1', prompt: '', frames: ['a.png', 'b.png'] } : null;
createRoot(document.getElementById('root')).render(<div className={`app film-ui ${q.includes('light') ? 'light' : 'dark'}`} style={{ display: 'block', height: 'auto', minHeight: '100vh', padding: 16 }}>
  <div style={{ maxWidth: 760 }}><VideoMaker desktop={desktop} picture={picture} locked={false} shot={shot} /></div></div>);
