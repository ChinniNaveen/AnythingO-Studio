// Where models go (#228): one folder for AnythingO Studio and ComfyUI, picked once. Studio tells ComfyUI about it through
// a small file of its own, so ComfyUI's own files are never changed and the models already in ComfyUI keep working.
import { useEffect, useRef, useState } from 'react';
import { sizeText } from './model-catalog.mjs';
import { plainError } from './plain-error.mjs';

const clean = (error) => plainError(error?.message || error);
const freeText = (bytes) => (Number.isFinite(bytes) && bytes !== null ? `${sizeText(bytes)} free` : 'free space unknown');

/** What the running ComfyUI does with the chosen folder, in plain words, and the button that fixes it if there is one. */
function ComfyLine({ status, onRestart, busy }) {
  const { comfy, comfyTool, configFile } = status;
  if (comfy === 'using') return <p className="models-folder-state ok">✓ ComfyUI saves new models here.</p>;
  if (comfy === 'unknown') return <p className="models-folder-state">ComfyUI uses this folder the next time AnythingO Studio starts it.</p>;
  if (comfyTool?.started) return <div className="models-folder-state warn"><p>ComfyUI is still running with its old list. Restart it so new models are saved here.</p>
    <button type="button" disabled={busy} title="Let any job that is running finish first" onClick={onRestart}>Restart ComfyUI</button><small className="hint">Let any job that is running finish first.</small></div>;
  return <div className="models-folder-state warn"><p>ComfyUI was started outside AnythingO Studio, so it does not know this folder yet. Close it, then press Start on its page in Plugins.</p>
    <details><summary>Or start it yourself with this folder</summary><p className="hint">Add this to the end of how you start ComfyUI:</p><code>--extra-model-paths-config "{configFile}"</code></details></div>;
}

/**
 * The page. desktop: the bridge (modelsFolderStatus, modelsFolderChoose, modelsFolderPick, studioStop, studioStart).
 * note: why the page was opened, such as Install waiting for a folder. onChosen(status): after a folder is saved.
 */
export default function ModelsFolder({ desktop, note = '', onChosen, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const [status, setStatus] = useState(null);
  const [picked, setPicked] = useState('');
  const [own, setOwn] = useState(''); // a folder chosen with Choose another folder
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null); // a move under way: { step, files, file, doneBytes, totalBytes }
  const [asking, setAsking] = useState(false); // "Delete the old copy?" is open
  const top = useRef(null); // after a save the news is at the top of the page, so the page goes back up to it
  useEffect(() => {
    desktop.modelsFolderStatus().then((next) => {
      setStatus(next);
      const current = next.chosen?.folder || '';
      if (current && !next.places.some((p) => p.folder === current)) setOwn(current);
      setPicked(current || next.places.find((p) => p.suggested)?.folder || '');
    }).catch((error) => setProblem(clean(error)));
  }, [desktop]);
  useEffect(() => desktop.onModelsFolder?.((update) => setProgress(update)), [desktop]);
  const act = async (action, { up = true } = {}) => { setBusy(true); setMessage(''); setProblem(''); try { await action(); } catch (error) { setProblem(clean(error)); } finally { setBusy(false); if (up) top.current?.scrollIntoView({ block: 'nearest' }); } };
  const save = () => act(async () => {
    const next = await desktop.modelsFolderChoose(picked);
    setStatus(next);
    setMessage(`New models will be saved in ${next.chosen.folder}.`);
    onChosen?.(next);
  });
  const move = () => act(async () => {
    setProgress({ step: 'copy', files: status.chosen.files, file: 0, doneBytes: 0, totalBytes: status.chosen.bytes });
    try {
      const { result, status: next } = await desktop.modelsFolderMove(picked);
      setStatus(next);
      setMessage(`Moved ${result.files} ${result.files === 1 ? 'file' : 'files'} (${sizeText(result.bytes)}) to ${result.to}. New models are saved there too.`);
      onChosen?.(next);
    } finally { setProgress(null); }
  });
  const deleteOld = () => act(async () => {
    const from = old.from;
    const { result, status: next } = await desktop.modelsFolderDeleteOld();
    setStatus(next); setAsking(false);
    const stays = result.kept ? ` ${result.kept === 1 ? 'One file that was not moved stays' : `${result.kept} files that were not moved stay`} in ${from}.` : '';
    if (result.busy) setProblem(`${sizeText(result.bytes)} freed, but ${result.busy === 1 ? 'one file is' : `${result.busy} files are`} still open in ComfyUI. Restart ComfyUI, then press Delete the old copy again.${stays}`);
    else setMessage(`The old copy was deleted. ${sizeText(result.bytes)} freed.${stays}`);
  });
  const pick = () => act(async () => { const folder = await desktop.modelsFolderPick(); if (folder) { setOwn(folder); setPicked(folder); } }, { up: false });
  const restart = () => act(async () => {
    const id = status.comfyTool.id;
    await desktop.studioStop(id);
    // Start does nothing while the old ComfyUI still answers, so wait for it to close first (up to 30 seconds).
    let closed = false;
    for (let i = 0; i < 30 && !closed; i += 1) { const now = (await desktop.studioStatus()).tools.find((t) => t.id === id); closed = !now?.running; if (!closed) await wait(1000); }
    if (!closed) throw new Error('ComfyUI did not close. Close its window yourself, then press Start on its page in Plugins.');
    await desktop.studioStart(id);
    setMessage('ComfyUI is starting again with the new folder. It can take a minute.');
    setStatus(await desktop.modelsFolderStatus());
  });
  if (!status) return <section className="models-folder" aria-labelledby="models-folder-title"><h2 id="models-folder-title">Where models go</h2>{problem ? <p className="movie-message" role="alert">{problem}</p> : <p className="hint">Looking at the drives on this computer…</p>}</section>;
  const current = status.chosen?.folder || '';
  const old = status.chosen?.oldCopy || null; // after a move: kept with the choice until the person says delete
  const filled = current && status.chosen.files > 0; // changing a folder that holds models moves them
  const pct = progress?.totalBytes ? Math.round((progress.doneBytes / progress.totalBytes) * 100) : 0;
  const options = [...status.places, ...(own && !status.places.some((p) => p.folder === own) ? [{ folder: own, own: true, freeBytes: own === current ? status.chosen.freeBytes : null }] : [])];
  return <section className="models-folder" aria-labelledby="models-folder-title">
    <h2 id="models-folder-title" ref={top}>Where models go</h2>
    <p className="plugin-desc">One folder for every model, used by AnythingO Studio and ComfyUI, so nothing is downloaded twice. Models are big, so pick a fast drive with plenty of room.</p>
    {note && <p className="movie-message" role="status">{note}</p>}
    {message && <p className="movie-message" role="status">{message}</p>}
    {problem && <p className="movie-message" role="alert">{problem}</p>}
    {current ? <div className="models-folder-now"><strong>{current}</strong><small>{filled ? `${status.chosen.files} ${status.chosen.files === 1 ? 'file' : 'files'} · ${sizeText(status.chosen.bytes)} · ` : 'Empty · '}{freeText(status.chosen.freeBytes)}</small><ComfyLine status={status} busy={busy} onRestart={restart} /></div>
      : <p className="models-folder-now hint">No folder chosen yet. Until you choose one, models go into ComfyUI's own folders.</p>}
    {old && <div className="models-folder-old" role="group" aria-label="The old copy">
      {!asking ? <><p>The old copy in {old.from} is still there ({sizeText(old.bytes)}).</p><button type="button" disabled={busy} onClick={() => setAsking(true)}>Delete the old copy</button></>
        : <><p>Delete {sizeText(old.bytes)} from {old.from}? Only the files that are now in {current} are deleted. Anything else in that folder stays.</p>
          <div className="movie-actions"><button type="button" className="pack-remove-yes" disabled={busy} onClick={deleteOld}>Yes, delete the old copy</button><button type="button" autoFocus disabled={busy} onClick={() => setAsking(false)}>Keep it</button></div></>}
    </div>}
    {progress && <div className="models-folder-move" role="status">
      <p>{progress.step === 'check' ? 'Checking every file…' : `Copying file ${Math.max(progress.file, 1)} of ${progress.files} · ${sizeText(progress.doneBytes)} of ${sizeText(progress.totalBytes)}`}</p>
      <progress max="100" value={pct} aria-label="Moving the models">{pct}%</progress>
      <button type="button" onClick={() => desktop.modelsFolderMoveStop()}>Stop</button>
    </div>}
    <fieldset className="models-folder-places" disabled={busy}>
      <legend>{current ? 'Change the folder' : 'Choose a folder'}</legend>
      {options.map((p) => <label key={p.folder} className="models-folder-place">
        <input type="radio" name="models-folder" value={p.folder} checked={picked === p.folder} onChange={() => setPicked(p.folder)} />
        <span><strong>{p.folder}</strong><small>{freeText(p.freeBytes)}{p.own ? ' · your own folder' : ''}</small>
          <span className="models-folder-tags">
            {p.suggested && <em className="ok">Recommended</em>}
            {p.folder === current && <em>In use</em>}
            {p.slow && <em className="warn">USB drive: models load slowly from it</em>}
            {!p.slow && p.disk === 'hdd' && <em>Hard disk: slower than an SSD</em>}
            {!p.own && p.freeBytes < 30e9 && <em className="warn">Less than 30 GB free</em>}
          </span></span>
      </label>)}
      <button type="button" className="link" onClick={pick}>Choose another folder…</button>
    </fieldset>
    {filled ? <p className="hint">Changing the folder moves the {sizeText(status.chosen.bytes)} of models in it: they are copied, every file is checked, and then they are used from the new folder. The old copy is deleted only if you say so. Models in ComfyUI's own folders stay where they are.</p>
      : <p className="hint">Models already in ComfyUI's folders stay where they are and keep working. Nothing is moved, copied or deleted.</p>}
    <div className="movie-actions"><button type="button" className="primary" disabled={busy || !picked || picked === current} onClick={filled ? move : save}>{progress ? 'Moving…' : busy ? 'Saving…' : filled ? `Move ${sizeText(status.chosen.bytes)} of models here` : 'Use this folder'}</button></div>
  </section>;
}
