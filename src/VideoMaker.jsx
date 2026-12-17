import './picture-editor.css';
import { useEffect, useRef, useState } from 'react';
import { brainItemsFor } from './brain-recall.mjs';
import { brainPromptLine, brainUsedWords } from './project-brain.mjs';
import template from './video-graph.json';
import { COMFY_URL, comfyName, loadImageName, randomSeed, viewUrl } from './picture-edit.mjs';
import { ensureComfy } from './comfy-start.mjs';
import { shapeSizes } from './film-shape.mjs';
import { H3_MODES, H3_MODE_IDS, PAGE_H3_KEY, PAGE_VIDEO_KEY, cleanH3Mode, isExactH3Mode, isPiH3Mode, pageVideoPick, pageVideoRows, sheetFrames, sheetGraph, sheetPrompt, sheetSize } from './shot-model.mjs';
import { buildFl2vaGraph, buildPiH3HdGraph, fl2vaFrames, fl2vaSize, pih3Size } from './fl2va-graph.mjs';
import { PageVideoChooser } from './ShotChooser.jsx';
import { plainError } from './plain-error.mjs';
import { clipWords, lengthChoices, planClips } from './video-length.mjs';
import { normalizeProjectScope } from './scene-project-scope.mjs';

// The last video is remembered per project, so a new or other project never opens on a video made somewhere else.
const lastVideoKey = (projectHome) => { const scope = normalizeProjectScope(projectHome); return scope ? `flows-last-video:${scope}` : 'flows-last-video'; };
const readLastVideo = (projectHome) => { try { return localStorage.getItem(lastVideoKey(projectHome)) || ''; } catch { return ''; } };

export default function VideoMaker({ desktop, projectHome = '', projectSession = 0, picture, locked, shot = null, onShotDone }) {
  const [prompt, setPrompt] = useState('');
  const [seconds, setSeconds] = useState(3);
  useEffect(() => { if (shot) { setPrompt(shot.prompt || ''); setSeconds(5); } }, [shot]);
  const [resolution, setResolution] = useState('720');
  // #125: Wide 16:9 or Tall 9:16. A shot from a tall film starts tall.
  const [shape, setShape] = useState('wide');
  useEffect(() => { if (shot?.shape) setShape(shot.shape === 'tall' ? 'tall' : 'wide'); }, [shot]);
  const [camera, setCamera] = useState('Static camera, locked composition.');
  // #281: how the video is made, picked here like on a film's shot card; the last pick is kept as this page's default.
  const [saved, setSaved] = useState(() => { try { return localStorage.getItem(PAGE_VIDEO_KEY) || 'wan'; } catch { return 'wan'; } });
  const [falKey, setFalKey] = useState(false);
  useEffect(() => {
    const read = () => desktop?.pluginStatus?.().then((st) => setFalKey((st?.providers || []).some((x) => x.id === 'fal' && x.hasKey && x.installed !== false && x.enabled !== false))).catch(() => {});
    read(); window.addEventListener('focus', read); return () => window.removeEventListener('focus', read);
  }, [desktop]);
  // #281 part 2b: MiniMax H3 from the picture, after its licence (kept for this computer; the page has no film to keep it in).
  const [h3Agreed, setH3Agreed] = useState(() => { try { return /^agreed /.test(localStorage.getItem(PAGE_H3_KEY) || ''); } catch { return false; } });
  const [h3Mode, setH3Mode] = useState(() => {
    try {
      const savedMode = localStorage.getItem('flows-h3-mode');
      if (savedMode) return cleanH3Mode(savedMode);
      return localStorage.getItem('flows-h3-exact-start') === 'on' ? 'fl2va' : 'ref2va';
    } catch {
      return 'ref2va';
    }
  });
  const h3ExactStart = isExactH3Mode(h3Mode);
  const h3PiMode = isPiH3Mode(h3Mode);
  const [frameDrift, setFrameDrift] = useState(null);
  const pickH3Mode = (nextMode) => {
    const clean = cleanH3Mode(nextMode);
    setH3Mode(clean);
    try {
      localStorage.setItem('flows-h3-mode', clean);
      localStorage.setItem('flows-h3-exact-start', isExactH3Mode(clean) ? 'on' : 'off');
    } catch { /* ignore */ }
  };
  const toggleH3Exact = (checked) => pickH3Mode(checked ? (h3PiMode ? h3Mode : 'fl2va') : 'ref2va');
  const maker = shot ? 'wan' : pageVideoPick(saved, { falKey, h3Agreed });
  const online = maker === 'fal-wan3';
  const h3 = maker === 'h3-picture';
  const agreeH3 = () => { setH3Agreed(true); desktop.h3LicenceAgree?.().catch(() => {}); try { localStorage.setItem(PAGE_H3_KEY, `agreed ${new Date().toISOString().slice(0, 10)}`); } catch { /* agreed for this visit only */ } choose('h3-picture'); };
  // Build order item 4: agreed once on this computer (on a film or here) holds here too.
  useEffect(() => { let live = true; desktop.h3Licence?.().then((r) => { if (live && r?.agreed) setH3Agreed(true); }).catch(() => {}); return () => { live = false; }; }, [desktop]);
  const choose = (id) => { setSaved(id); try { localStorage.setItem(PAGE_VIDEO_KEY, id); } catch { /* kept for this visit only */ } };
  const keys = () => window.dispatchEvent(new Event('flows-open-plugins'));
  const [busy, setBusy] = useState(false);
  // Each way offers the lengths it makes in one go; longer ones join clips only where the clips can meet exactly (Wan).
  const lengths = lengthChoices(maker, { shot: !!shot });
  const cantJoin = lengths.find((l) => !l.ready);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState(() => readLastVideo(projectHome));
  const projectHomeRef = useRef(projectHome);
  projectHomeRef.current = projectHome;
  const player = useRef(null);
  const cleared = useRef(false);
  const prevProjectSessionRef = useRef(projectSession);
  const sessionRef = useRef(projectSession);
  sessionRef.current = projectSession;
  useEffect(() => {
    if (prevProjectSessionRef.current === projectSession) return;
    prevProjectSessionRef.current = projectSession;
    cleared.current = true;
    setPrompt('');
    setResult(readLastVideo(projectHome));
    setFrameDrift(null);
    setMessage('');
    setPercent(null);
  }, [projectSession]);
  const [percent, setPercent] = useState(null);
  useEffect(() => {
    if (result) {
      try { localStorage.setItem(lastVideoKey(projectHomeRef.current), result); } catch {}
      player.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [result]);
  useEffect(() => {
    // A desktop bridge without HTTP (an older or partial preload) must not break the whole page: just skip the last clip.
    if (!desktop?.executeHttp) return;
    // ComfyUI's newest video may belong to any project, so it is only offered when no project is open.
    if (normalizeProjectScope(projectHomeRef.current)) return;
    try { if (localStorage.getItem('flows-video-cleared') === 'yes') return; } catch {}
    desktop.executeHttp('recent-video', { url: COMFY_URL + '/history?max_items=20', method: 'GET', timeout: 10 }).then((history) => {
      const jobs = Object.values(history || {}).reverse();
      for (const job of jobs) for (const output of Object.values(job.outputs || {})) {
        const file = [...(output.images || []), ...(output.videos || []), ...(output.gifs || [])].find((item) => /\.(mp4|webm)$/i.test(item.filename || '') && (item.subfolder || '').replaceAll('\\', '/').startsWith('Flows/video'));
        if (file && alive.current && !cleared.current) {
          setResult(COMFY_URL + '/view?' + new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || '', type: file.type || 'output' }));
          return;
        }
      }
    }).catch(() => {});
  }, [desktop]);
  const alive = useRef(true);
  const stopControllerRef = useRef(null);
  const activeHttpIdRef = useRef('');
  const activePromptIdRef = useRef('');
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopControllerRef.current?.abort();
    };
  }, []);
  const waitMs = (ms, signal) => new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); resolve(); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const stopGenerate = () => {
    stopControllerRef.current?.abort();
    if (activeHttpIdRef.current) desktop?.cancelHttp?.(activeHttpIdRef.current);
    const promptId = activePromptIdRef.current;
    if (online && !shot) {
      desktop?.pageVideoStop?.();
    } else if (desktop?.pageVideoStop) {
      desktop.pageVideoStop({ local: true, promptId });
    } else if (promptId && desktop?.executeHttp) {
      desktop.executeHttp('video-stop-' + crypto.randomUUID(), {
        url: COMFY_URL + '/interrupt',
        method: 'POST',
        timeout: 5,
        body: JSON.stringify({ prompt_id: promptId }),
      }).catch(() => {});
    }
    if (alive.current) setMessage('Stopping video generation…');
  };
  // A shot's frames are uploaded, and each pair next to each other becomes one clip: 16 fps from Wan, then RIFE to 32 fps and lanczos to 1080p.
  // A joined video (longer than one take): the clip also saves its last frame, which starts the next clip, and a clip after
  // the first leaves out its own first frame, which is the last frame of the clip before (no frame twice at a join).
  const clipGraph = (first, last, text, lengthSeconds, { saveLast = false, dropFirst = false } = {}) => {
    const graph = structuredClone(template);
    graph['1'].inputs.image = first;
    graph['3'].inputs.text = text;
    const long = resolution === '720' ? 1280 : 832; const short = resolution === '720' ? 720 : 480;
    graph['12'].inputs.width = shape === 'tall' ? short : long;
    graph['12'].inputs.height = shape === 'tall' ? long : short;
    // Wan requires 4n+1 frames. Encode at this rate to keep the chosen duration exact.
    graph['12'].inputs.length = lengthSeconds * 16 + 1;
    graph['16'].inputs.fps = graph['12'].inputs.length / lengthSeconds;
    graph['13'].inputs.noise_seed = Math.floor(Math.random() * 2147483647);
    graph['17'].inputs.filename_prefix = 'Flows/video/clip-' + Date.now();
    const frames = graph['12'].inputs.length;
    if (saveLast) {
      graph.lastFrame = { class_type: 'ImageFromBatch', inputs: { image: ['15', 0], batch_index: frames - 1, length: 1 } };
      graph.lastSave = { class_type: 'SaveImage', inputs: { images: ['lastFrame', 0], filename_prefix: 'Flows/video/last-frame-' + Date.now() } };
    }
    if (dropFirst) {
      graph.trim = { class_type: 'ImageFromBatch', inputs: { image: ['15', 0], batch_index: 1, length: frames - 1 } };
      graph['16'].inputs.images = ['trim', 0];
    }
    if (last) {
      graph.last = { class_type: 'LoadImage', inputs: { image: last } };
      graph['12'].class_type = 'WanFirstLastFrameToVideo';
      graph['12'].inputs.end_image = ['last', 0];
      graph.rife = { class_type: 'RIFE VFI', inputs: { frames: ['15', 0], ckpt_name: 'rife49.pth', clear_cache_after_n_frames: 10, multiplier: 2, fast_mode: true, ensemble: true, scale_factor: 1, dtype: 'float32', torch_compile: false, batch_size: 1 } };
      graph.scale = { class_type: 'ImageScale', inputs: { image: ['rife', 0], upscale_method: 'lanczos', width: shapeSizes(shape).final.width, height: shapeSizes(shape).final.height, crop: 'center' } };
      graph['16'].inputs.images = ['scale', 0];
      graph['16'].inputs.fps = 32;
    }
    return graph;
  };
  const request = (url, method = 'GET', body) => {
    const id = 'video-' + crypto.randomUUID();
    activeHttpIdRef.current = id;
    return desktop.executeHttp(id, {
      url: COMFY_URL + url, method, timeout: 60, ...(body ? { body: JSON.stringify(body) } : {}),
    }).finally(() => { if (activeHttpIdRef.current === id) activeHttpIdRef.current = ''; });
  };
  const renderClip = async (graph, label, model = 'Wan 2.2', keep = null) => {
    const signal = stopControllerRef.current?.signal;
    if (signal?.aborted) return '';
    const info = await request('/object_info');
    if (signal?.aborted) return '';
    for (const node of Object.values(graph)) {
      const spec = info[node.class_type];
      if (!spec) throw new Error(`Video setup is incomplete. ComfyUI needs the ${model} nodes: update ComfyUI, or make it another way.`);
      for (const [key, value] of Object.entries(node.inputs)) {
        const choices = spec.input?.required?.[key]?.[0];
        if (['unet_name', 'clip_name', 'vae_name', 'lora_name', 'adapter_name'].includes(key) && typeof value === 'string' && Array.isArray(choices) && !choices.includes(value)) {
          const normalized = value.replaceAll('\\', '/');
          const matched = choices.find((c) => typeof c === 'string' && c.replaceAll('\\', '/') === normalized);
          if (matched) {
            node.inputs[key] = matched;
          } else {
            throw new Error(`A required ${model} model is missing. Download it in AI models and keys, or make it online.`);
          }
        }
      }
    }
    const queued = await request('/prompt', 'POST', { prompt: graph });
    if (!queued?.prompt_id) throw new Error('Video generation could not start. Check the ComfyUI queue and try again.');
    activePromptIdRef.current = queued.prompt_id;
    setMessage(`${label}Video queued. Waiting for the GPU…`);
    const deadline = Date.now() + 2 * 60 * 60 * 1000;
    let attempt = 0;
    try {
      while (alive.current && !signal?.aborted) {
        if (Date.now() > deadline) throw new Error('Video is taking longer than expected. Check its queue in ComfyUI.');
        await waitMs(attempt === 0 ? 250 : attempt === 1 ? 600 : 1500, signal);
        attempt += 1;
        if (!alive.current || signal?.aborted) return '';
        const progress = await desktop.comfyProgress(queued.prompt_id).catch(() => '');
        if (progress && alive.current && !signal?.aborted) {
          setMessage(label + progress);
          const match = /\((\d+)%\)/.exec(progress);
          setPercent(match ? Number(match[1]) : null);
        }
        const history = await request('/history/' + queued.prompt_id);
        if (!alive.current || signal?.aborted) return '';
        const job = history?.[queued.prompt_id];
        if (job?.status?.status_str === 'error') throw new Error('Video generation stopped. Check GPU memory and try a shorter clip or 480p.');
        for (const output of Object.values(job?.outputs || {})) {
          const file = [...(output.images || []), ...(output.gifs || []), ...(output.videos || [])].find((item) => /\.(mp4|webm)$/i.test(item.filename || ''));
          if (file && keep) {
            const frame = Object.values(job.outputs).flatMap((o) => o.images || []).find((item) => /\.png$/i.test(item.filename || ''));
            if (!frame) throw new Error('Video clip made, but its last frame was not saved, so the next clip cannot start from it. Check ComfyUI and try again.');
            keep.frame = loadImageName(frame);
          }
          if (file) return COMFY_URL + '/view?' + new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || '', type: file.type || 'output' });
        }
        if (job?.status?.completed) throw new Error('Generation finished without a video file. Check the video saving tools in ComfyUI.');
      }
      return '';
    } finally {
      if (activePromptIdRef.current === queued.prompt_id) activePromptIdRef.current = '';
    }
  };
  const generate = async () => {
    if (busy || (!shot && !picture) || !prompt.trim()) return;
    // A video that finishes after another project opened is saved in its own project but not shown or remembered here.
    const jobSession = sessionRef.current;
    const showResult = (url) => { if (sessionRef.current === jobSession) setResult(url); };
    const controller = new AbortController();
    stopControllerRef.current = controller;
    activePromptIdRef.current = '';
    setBusy(true); setPercent(null); setMessage('Preparing video generation…');
    try {
      if (online && !shot) {
        if (!desktop?.pageVideoOnline) throw new Error('Video online needs the desktop app.');
        const stopEvents = desktop.onPageVideoEvent?.((update) => alive.current && update?.words && setMessage(`Wan 3.0 on fal: ${update.words}…`));
        try {
          const made = await desktop.pageVideoOnline({ picture, prompt: [prompt.trim(), camera].join(' ') });
          if (made?.url && alive.current) { showResult(made.url); setPercent(100); setMessage(`Video ready, made online with Wan 3.0 on fal. Saved in ${made.file}`); }
        } finally { stopEvents?.(); }
        return;
      }
      const issue = await ensureComfy(desktop, [{ data: { execution: { url: COMFY_URL + '/prompt' } } }],
        { onWait: (text) => alive.current && setMessage(text), signal: controller.signal });
      if (controller.signal.aborted) { if (alive.current) setMessage('Video generation stopped.'); return; }
      if (issue) throw new Error(issue);
      if (shot) {
        const names = [];
        for (const file of shot.frames) {
          if (controller.signal.aborted) { if (alive.current) setMessage('Video generation stopped.'); return; }
          names.push(loadImageName(await desktop.pictureEditUpload(file, COMFY_URL)));
        }
        const pieces = prompt.split(/\s*\/\/\s*/).filter(Boolean);
        const urls = [];
        for (let i = 0; i < names.length - 1 && alive.current && !controller.signal.aborted; i += 1) {
          const opening = prompt.split(/\b\d+-\d+s:/)[0]; // the look and camera apply to every clip, not only the first
          const words = (pieces.length === names.length - 1 ? (i ? opening : '') + pieces[i] : prompt.replaceAll('//', ' ')).trim();
          urls.push(await renderClip(clipGraph(names[i], names[i + 1], `${words} ${camera}`, seconds), `Clip ${i + 1} of ${names.length - 1}: `));
        }
        if (controller.signal.aborted) { if (alive.current) setMessage('Video generation stopped.'); return; }
        if (!alive.current || urls.some((u) => !u)) return;
        const file = await desktop.filmBoardKeepClips(urls, shot.id);
        await desktop.filmBoardUpdateDetails({ shotVideo: { id: shot.id, file } });
        window.dispatchEvent(new Event('flows-frame-chosen'));
        showResult(urls.at(-1)); setPercent(100);
        setMessage(`Video ready and set on shot ${shot.number}: ${file}`);
        return;
      }
      // The Studio brain (#115): its rules and facts for video, said once at the end of the prompt.
      const remembered = await brainItemsFor(desktop, 'video', prompt);
      if (controller.signal.aborted) { if (alive.current) setMessage('Video generation stopped.'); return; }
      if (remembered.length) setMessage(brainUsedWords(remembered).words);
      if (h3) { // one take with sound: pi-H3 1.5 Native HD (+ optional 1080p 35mm texture), FL2VA exact frame 0, or Ref2VA
        setFrameDrift(null);
        const words = [prompt.trim(), camera, brainPromptLine(remembered)].filter(Boolean).join(' ');
        const picName = await comfyName(desktop, picture);
        const graph = h3PiMode
          ? buildPiH3HdGraph({
              firstFrame: picName,
              prompt: words,
              ...pih3Size(shape),
              length: fl2vaFrames(5),
              seed: randomSeed(),
              prefix: `Flows/video/h3-pih3-${Date.now()}`,
            })
          : h3ExactStart
            ? buildFl2vaGraph({
                firstFrame: picName,
                prompt: words,
                ...fl2vaSize(shape),
                length: fl2vaFrames(5),
                seed: randomSeed(),
                prefix: `Flows/video/h3-fl2va-${Date.now()}`,
              })
            : sheetGraph({
                pictures: [picName],
                prompt: sheetPrompt({ prompt: words, roles: ['your picture: the place, light, colours and everything in it'] }),
                ...sheetSize(shape),
                length: sheetFrames(5),
                seed: randomSeed(),
                prefix: `Flows/video/h3-${Date.now()}`,
              });
        const made = await renderClip(graph, '', 'MiniMax H3');
        if (controller.signal.aborted) { if (alive.current) setMessage('Video generation stopped.'); return; }
        if (made && alive.current) {
          let finalUrl = made;
          let savedPath = '';
          if (h3Mode === 'pih3-hd-35mm' && desktop?.pageVideoFinishCinema) {
            setMessage('Finishing to 1080p with 35mm cinema texture…');
            const finished = await desktop.pageVideoFinishCinema(made, shape).catch(() => null);
            if (controller.signal.aborted) { if (alive.current) setMessage('Video generation stopped.'); return; }
            if (finished?.url) {
              finalUrl = finished.url;
              savedPath = finished.file || '';
            }
          }
          showResult(finalUrl);
          setPercent(100);
          const refInput = picture?.file || (picture?.filename ? viewUrl(picture) : '');
          if (desktop?.checkFrameZeroDrift && refInput) {
            const checked = await desktop.checkFrameZeroDrift(made, refInput).catch(() => null);
            if (alive.current && checked?.drift && checked.drift.level !== 'unknown') setFrameDrift(checked.drift);
          }
          setMessage(
            h3Mode === 'pih3-hd-35mm'
              ? `Video ready with MiniMax H3 (pi-H3 1.5 HD + 1080p 35mm cinema texture). ${savedPath ? `Saved in ${savedPath}` : 'Saved in the ComfyUI output folder under Flows/video.'}`
              : h3Mode === 'pih3-hd'
                ? 'Video ready with MiniMax H3 (pi-H3 1.5 Native HD 1280×736 sharp eyes). Saved in the ComfyUI output folder under Flows/video.'
                : h3ExactStart
                  ? 'Video ready, started directly on your picture with MiniMax H3. Saved in the ComfyUI output folder under Flows/video.'
                  : 'Video ready, made with MiniMax H3. Reference-guided mode. Saved in the ComfyUI output folder under Flows/video.',
          );
        }
        return;
      }
      const plan = planClips(seconds, 'wan');
      if (plan.length > 1) { // a longer video: each clip starts on the real last frame of the one before, then they are joined
        if (!desktop?.pageVideoJoin) throw new Error('Video clips can be joined only in the desktop app.');
        const urls = []; let start = await comfyName(desktop, picture);
        for (let i = 0; i < plan.length && alive.current && !controller.signal.aborted; i += 1) {
          const keep = {};
          const words = [clipWords(prompt, i, plan.length, plan[i]), camera, brainPromptLine(remembered)].filter(Boolean).join(' ');
          urls.push(await renderClip(clipGraph(start, null, words, plan[i], { saveLast: i < plan.length - 1, dropFirst: i > 0 }), `Clip ${i + 1} of ${plan.length}: `, 'Wan 2.2', i < plan.length - 1 ? keep : null));
          start = keep.frame;
        }
        if (controller.signal.aborted) { if (alive.current) setMessage('Video generation stopped.'); return; }
        if (!alive.current || urls.some((u) => !u)) return;
        setMessage(`Joining ${plan.length} clips…`);
        const made = await desktop.pageVideoJoin(urls);
        if (made?.url && alive.current) { showResult(made.url); try { localStorage.removeItem('flows-video-cleared'); } catch {} setPercent(100); setMessage(`Video ready: ${seconds} seconds from ${plan.length} clips, each starting on the last frame of the one before. Saved in ${made.file}`); }
        return;
      }
      const url = await renderClip(clipGraph(await comfyName(desktop, picture), null, [prompt.trim(), camera, brainPromptLine(remembered)].filter(Boolean).join(' '), seconds), '');
      if (controller.signal.aborted) { if (alive.current) setMessage('Video generation stopped.'); return; }
      if (url && alive.current) {
        showResult(url);
        try { localStorage.removeItem('flows-video-cleared'); } catch {}
        setPercent(100);
        setMessage('Video ready. Saved in the ComfyUI output folder under Flows/video.');
      }
    } catch (error) {
      if (controller.signal.aborted) {
        if (alive.current) setMessage('Video generation stopped.');
      } else {
        const words = plainError(error, 'Could not generate this video. Check that ComfyUI is available and try again.');
        if (alive.current) setMessage(words);
      }
    } finally {
      if (stopControllerRef.current === controller) stopControllerRef.current = null;
      activePromptIdRef.current = '';
      if (alive.current) setBusy(false);
    }
  };
  // Pressing the shot's run button starts the render straight away, once its details have filled the form.
  const started = useRef(null);
  useEffect(() => {
    if (shot && started.current !== shot && prompt === shot.prompt && prompt.trim()) { started.current = shot; generate(); }
  }, [shot, prompt]); // eslint-disable-line react-hooks/exhaustive-deps
  return <section className="video-maker">
    <div className="video-maker-options" style={{ justifyContent: 'space-between', marginTop: 0 }}>
      <h2>Make a video</h2>
      <button disabled={busy} onClick={() => {
        cleared.current = true;
        setPrompt(''); setSeconds(3); setResolution('720'); setCamera('Static camera, locked composition.');
        setResult(''); setMessage(''); setPercent(null);
        try { localStorage.removeItem(lastVideoKey(projectHome)); localStorage.setItem('flows-video-cleared', 'yes'); } catch {}
      }}>Clear</button>
    </div>
    {!shot && <PageVideoChooser rows={pageVideoRows(maker, { falKey, h3Agreed })} falKey={falKey} onPick={choose} onKeys={keys} onH3On={agreeH3} disabled={busy} />}
    {!shot && h3 && h3Agreed && (
      <div className="h3-mode-controls">
        <label className="h3-exact-toggle">
          <input type="checkbox" checked={h3ExactStart} disabled={busy} onChange={(e) => toggleH3Exact(e.target.checked)} />
          <span>
            <strong>Start exactly on my picture</strong>
            <small>
              {h3ExactStart
                ? 'Pins frame 0 directly to your picture with sound (MiniMax H3 exact first frame).'
                : 'Reference-guided mode: follows your picture\'s look and mood with sound, though frame 0 may shift slightly.'}
            </small>
          </span>
        </label>
        <label className="h3-mode-picker">
          <span>MiniMax H3 engine</span>
          <select
            className="h3-mode-select"
            aria-label="MiniMax H3 engine"
            value={h3Mode}
            disabled={busy}
            onChange={(e) => pickH3Mode(e.target.value)}
          >
            {H3_MODE_IDS.map((id) => <option key={id} value={id}>{H3_MODES[id].label}</option>)}
          </select>
          <small>{H3_MODES[h3Mode].words}</small>
        </label>
      </div>
    )}
    <p>{shot ? `One clip for each pair of frames, ${shot.frames.length - 1} in all, joined into one video. Use // in the text to give each clip its own words.` : 'Animate the picture selected above. Describe what moves and what happens.'}</p>
    <label>Movement and action<textarea value={prompt} onChange={(event) => setPrompt(event.target.value)}
      placeholder="Rain falls, flames flicker and smoke rises. The characters turn toward the door." disabled={busy} /></label>
    <div className="video-maker-options">
      <label>{shot ? 'Each clip' : 'Duration'}<select value={online || h3 ? lengths[0].seconds : seconds} disabled={busy || online || h3} onChange={(event) => setSeconds(Number(event.target.value))}>
        {lengths.filter((l) => l.ready).map((l) => <option key={l.seconds} value={l.seconds}>{l.label}</option>)}</select></label>
      <label>Resolution<select value={online ? '720' : resolution} disabled={busy || online || h3} onChange={(event) => setResolution(event.target.value)}>
        <option value="480">480p</option><option value="720">720p HD</option></select></label>
      <label>Shape<select value={shape} disabled={busy || online} onChange={(event) => setShape(event.target.value)}>
        <option value="wide">Wide 16:9</option><option value="tall">Tall 9:16</option></select></label>
      <label>Camera<select value={camera} disabled={busy} onChange={(event) => setCamera(event.target.value)}>
        <option>Static camera, locked composition.</option><option>Slow camera push forward.</option><option>Slow camera pan to the right.</option></select></label>
      <button className="primary" disabled={busy || (!shot && (locked || !picture)) || !prompt.trim() || (online && !falKey)} onClick={generate}>{busy ? 'Generating video…' : 'Generate video'}</button>
      {busy && (online && !shot
        ? <button type="button" onClick={stopGenerate}>Stop waiting (fal may still finish and charge)</button>
        : <button type="button" onClick={stopGenerate}>Stop</button>)}
    </div>
    {!shot && cantJoin && <p className="hint">{cantJoin.reason}</p>}
    {!shot && !online && !h3 && planClips(seconds, 'wan').length > 1 && <p className="hint">Each clip starts on the last frame of the one before, so they meet without a jump. Times written like 0-4s go to the clip they fall in. Faces and light can drift a little over a long video.</p>}
    <p className="hint">{h3 ? (h3Mode === 'pih3-hd-35mm' ? 'MiniMax H3 pi-H3 1.5 HD + 35mm Cinema renders 5.2 seconds at native 1280 × 736 (or 736 × 1280 tall) for sharp eyes, then finishes to 1080p with 35mm film texture and sound.' : h3PiMode ? 'MiniMax H3 pi-H3 1.5 HD renders 5.2 seconds at native 1280 × 736 (or 736 × 1280 tall) with sharp eyes and sound: say what we hear too.' : 'MiniMax H3 clips are about 4.5 seconds (1024 × 576, or 576 × 1024 tall), with sound: say what we hear too. Camera directions guide the model.') : online ? 'Online clips are 5 seconds at 720p, shaped like your picture. Camera directions guide the model.' : 'Longer clips and 720p take more time and graphics memory. Camera directions guide the model.'}</p>
    {busy && <div role="status">
      <strong>{percent === null ? 'Preparing or saving video…' : `Current stage: ${percent}% completed`}</strong>
      <progress aria-label="Current video generation stage" max="100" value={percent ?? undefined} />
      <p className="hint">Progress is reported for each generation stage. Saving begins after the final stage.</p>
    </div>}
    {message && <p role="status">{message}</p>}
    {frameDrift?.suggestRemake && (
      <p className="drift-badge" role="status">
        <strong>Frame-0 drift warning:</strong> {frameDrift.message}
      </p>
    )}
    {result && <>
      <video ref={player} src={result} controls preload="metadata" style={{ flexShrink: 0, minHeight: 240, width: '100%', maxHeight: 480 }} />
      {desktop && <div className="video-maker-output-actions">
        {desktop.showComfyOutput && <button type="button" onClick={async () => { const res = await desktop.showComfyOutput(result); if (res?.error) setMessage(res.error); }}>Show in folder</button>}
        {projectHome && desktop.saveMediaToProject && <button type="button" onClick={async () => { try { const saved = await desktop.saveMediaToProject(result, 'video', `${(prompt || 'video').slice(0, 40)}.mp4`); if (saved?.file) setMessage(`Saved to project: ${saved.name}`); } catch (e) { setMessage(plainError(e?.message || e)); } }}>Save to project</button>}
      </div>}
    </>}
  </section>;
}
