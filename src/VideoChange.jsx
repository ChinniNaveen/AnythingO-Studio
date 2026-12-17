import { useState } from 'react';
import { fileUrl } from './media-locator.mjs';
import { COMFY_URL } from './picture-edit.mjs';
import { ensureComfy } from './comfy-start.mjs';
import LineIcon from './LineIcon.jsx';
import MediaZoom from './MediaZoom.jsx';
import { plainError } from './plain-error.mjs';

const message = (e) => plainError(e?.message || e);

/** Pick a video, change its first and last frames, check them, then make the clip again between them. */
export default function VideoChange({ desktop }) {
  const [job, setJob] = useState(null); // { video, folder, first, last, seconds, tooLong }
  const [change, setChange] = useState('');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [made, setMade] = useState('');
  const comfy = async () => {
    const issue = await ensureComfy(desktop, [{ data: { execution: { url: `${COMFY_URL}/prompt` } } }], { onWait: setBusy });
    if (issue) throw new Error(issue);
  };
  const work = (label, task) => async () => { setError(''); setBusy(label); try { await task(); } catch (e) { setError(message(e)); } finally { setBusy(''); } };
  const pick = work('Reading the video…', async () => {
    const video = await desktop.filmBoardPickMedia('video');
    if (!video) return;
    setJob(await desktop.videoChangeFrames(video)); setMade(''); setChange('');
  });
  const changeBoth = work('Changing the frames, about 5 minutes each…', async () => {
    await comfy();
    setBusy('Changing the first frame, about 5 minutes…');
    const first = await desktop.videoChangeFrame(job.first, change);
    setJob((now) => ({ ...now, first }));
    setBusy('Changing the last frame, about 2 minutes…');
    const last = await desktop.videoChangeFrame(job.last, change);
    setJob((now) => ({ ...now, last }));
  });
  const make = work('Making the new video, about 10 minutes…', async () => {
    await comfy();
    setBusy('Making the new video, about 10 minutes…');
    setMade(await desktop.videoChangeMake({ video: job.video, folder: job.folder, first: job.first, last: job.last, prompt, seconds: job.seconds }));
  });
  const frame = (file, label) => <figure key={label}><MediaZoom src={fileUrl(file)} label={label} className="media-zoom-thumb"><img src={fileUrl(file)} alt={label} /></MediaZoom><figcaption>{label}</figcaption></figure>;
  return <section className="video-change">
    <div className="video-maker-options" style={{ justifyContent: 'space-between', marginTop: 0 }}>
      <h2>Change a video</h2>
      <button disabled={!!busy} onClick={pick}><LineIcon name="folder" /> {job ? 'Choose another video' : 'Choose a video'}</button>
    </div>
    <p>Change how a video looks. Your video stays as it is, and the new one is saved in a folder beside it. The movement comes out new, not the same as the old video.</p>
    {job && <>
      <div className="video-change-frames">{frame(job.first, 'First frame')}{frame(job.last, 'Last frame')}</div>
      {job.tooLong && <p className="hint">This video is longer than the 5 seconds a new one can be, so what happens in its middle won't be kept.</p>}
      <label>What to change<textarea value={change} disabled={!!busy} placeholder="Her shirt is red. It is night, with street lamps on." onChange={(e) => setChange(e.target.value)} /></label>
      <div className="movie-actions"><button disabled={!!busy || !change.trim()} onClick={changeBoth}>Change both frames</button></div>
      <label>What happens in the video<textarea value={prompt} disabled={!!busy} placeholder="She lifts the boat and looks at it. The camera stays still." onChange={(e) => setPrompt(e.target.value)} /></label>
      <div className="movie-actions"><button className="primary" disabled={!!busy || !prompt.trim()} onClick={make}><LineIcon name="play" /> Make the new video</button>{busy && <button onClick={() => desktop.filmSceneStop()}>Stop</button>}</div>
      <p className="hint">Check the frames first, as the video takes much longer. It will be {job.seconds} seconds.</p>
    </>}
    {busy && <p role="status">{busy}</p>}
    {error && <p className="movie-message" role="alert">{error}</p>}
    {made && <><p role="status">New video saved: {made}</p><video key={made} src={fileUrl(made)} controls preload="metadata" style={{ width: '100%', maxHeight: 480 }} /></>}
  </section>;
}
