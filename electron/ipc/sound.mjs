// AnythingO Studio Main-Process IPC Domain: sound
export function registerSoundIpc(ctx) {
  const {
    app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell, safeStorage, session,
    path, fs, spawn, crypto, __dirname, requireElectron, loadModule,
    createQuitCleanup, createGpuClearer, measureSameness, comfyGpu,
    requests, httpModule, sceneModule, safeFs, isUnc, safeShellOpen,
    sceneSettings, sceneJobs, threeRenderJobs, studioPaths,
    authorizedMediaRoots, registerAuthorizedMediaRoot, getAllowedMediaRoots,
    normalizeLocalPath, isWorkspacePathInside, clearOutOfScopeWorkspaceState,
    projectPlace, inProject, filmSelection, flowArg,
    state, fn,
  } = ctx;
  const require = requireElectron;

// Build order item 4: the MiniMax H3 licence is agreed once on this computer, not on every film. Kept with the model
// licences (#226), with the words shown, so a changed licence is asked again.
const h3LicenceWords = async () => (await import('../../src/shot-model.mjs')).SHEET_LICENCE;
const h3UserAgreed = async () => (await import('../model-licence.mjs')).accepted(studioPaths().in('modelLicences'), 'minimax-h3-use', await h3LicenceWords());
fn.h3UserAgreed = h3UserAgreed;
ipcMain.handle('h3-licence', async () => ({ agreed: await h3UserAgreed() }));
ipcMain.handle('h3-licence-agree', async () => { await (await import('../model-licence.mjs')).accept(studioPaths().in('modelLicences'), 'minimax-h3-use', await h3LicenceWords()); return { agreed: true }; });
const selectedSoundFilm = expected => {
  const root = filmSelection.root;
  if (!root || root !== expected) throw new Error('The open film changed. Return to Sound and try again.');
  return root;
};
const soundInspect = async (file, expectedKind) => {
  const media = await requireElectron('./movie-editor.cjs').inspectMedia(file, expectedKind);
  return { seconds: media.durationMs / 1000, audio: media.hasAudio, video: media.hasVideo };
};
fn.soundInspect = soundInspect;
ipcMain.handle('film-sound-read', async (_event, expected) => {
  const root = selectedSoundFilm(expected);
  return (await import('../film-sound.mjs')).soundView(root);
});
ipcMain.handle('film-sound-import', async (event, expected, revision) => {
  const root = selectedSoundFilm(expected);
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: 'Choose audio for this film', properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'm4a'] }],
  });
  if (result.canceled) return null;
  selectedSoundFilm(expected);
  return (await import('../film-sound.mjs')).importSound(root, revision, result.filePaths[0], soundInspect);
});
ipcMain.handle('film-sound-import-path', async (_event, expected, revision, filePath) => {
  const root = selectedSoundFilm(expected);
  if (typeof filePath !== 'string' || !filePath.trim() || isUnc(filePath)) throw new Error('Choose an audio file on this computer.');
  const resolved = path.resolve(filePath);
  if (!/\.(wav|mp3|m4a|ogg|flac)$/i.test(resolved)) throw new Error('Drop a WAV, MP3, M4A, OGG or FLAC audio file.');
  if (!fs.existsSync(resolved)) throw new Error('That audio file could not be found.');
  const real = await fs.promises.realpath(resolved).catch(() => '');
  if (!real || isUnc(real)) throw new Error('Choose an audio file on this computer.');
  selectedSoundFilm(expected);
  return (await import('../film-sound.mjs')).importSound(root, revision, real, soundInspect);
});
ipcMain.handle('film-sound-change', async (_event, expected, revision, command) => {
  const root = selectedSoundFilm(expected);
  return (await import('../film-sound.mjs')).changeSoundPlan(root, revision, command, {
    trashFn: (x) => shell.trashItem(x),
    allowPermanentFallback: false,
  });
});
// Issue #78: speak a storyboard line as a take, on this PC, in its character's voice. It waits its turn in the local
// film line (the graphics card does one job at a time), then the take is added to the film's project sounds.
ipcMain.handle('film-sound-speak', async (event, expected, request = {}) => {
  const root = selectedSoundFilm(expected);
  const shotId = String(request.shotId || '');
  const index = Number(request.index);
  const performance = request.performance && typeof request.performance === 'object' ? request.performance : {};
  return fn.inFilmLine('local', state.sceneStops, async (controller) => {
    const { DESIGN_SCRIPT, SPEAK_SCRIPT, speakLineTake, writeVoxcpmWordTimings } = await import('../film-voice.mjs');
    const fsp = require('node:fs/promises');
    const { execFile } = require('node:child_process');
    const exec = (file, args, options = {}) => new Promise((resolve, reject) => {
      const child = execFile(file, args, { windowsHide: true, maxBuffer: 1 << 26, ...options }, (error, stdout, stderr) => (error ? reject(new Error(String(stderr || error.message).trim().split('\n').slice(-3).join(' ').slice(0, 400))) : resolve(stdout)));
      controller.signal.addEventListener('abort', () => child.kill(), { once: true });
    });
    const scratch = async (name, text) => { const file = studioPaths().in('filmTools', name); await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, text); return file; };
    const clearGpu = () => comfyGpu.clear(4000);
    const take = await speakLineTake(root, { shotId, index, performance }, {
      ready: () => { fn.needTool('voxcpm-python'); fn.needTool('voxcpm-model'); fn.needTool('indextts'); },
      design: async (design, line, out) => { await clearGpu(); const probePath = `${out}.probe.json`; await exec(fn.needTool('voxcpm-python'), ['-I', await scratch('design.py', DESIGN_SCRIPT), fn.needTool('voxcpm-model'), design, line, out, probePath]); await writeVoxcpmWordTimings({ wavPath: out, probePath, text: line }).catch(() => null); },
      speak: async (reference, text, feeling, out, strength) => { await clearGpu(); await exec('uv', ['run', 'python', await scratch('speak.py', SPEAK_SCRIPT), reference, text, feeling, out, String(strength)], { cwd: fn.needTool('indextts'), env: { ...process.env, PYTHONPATH: fn.needTool('indextts') } }); },
      emit: (update) => { if (!event.sender.isDestroyed()) event.sender.send('film-sound-speak-event', update); },
    });
    if (controller.signal.aborted) return { stopped: true };
    selectedSoundFilm(expected);
    const sound = await import('../film-sound.mjs');
    // The take only adds a source, so it uses the plan as it is now, even if a cue was saved while it was spoken.
    const view = await sound.importSound(root, (await sound.readSoundPlan(root)).revision, take.file, soundInspect, take.name);
    return { view, assetId: view.assets.at(-1).id };
  });
});
ipcMain.handle('film-sound-waveform', async (_event, expected, assetId) => {
  const root = selectedSoundFilm(expected);
  const { soundView, waveformPeaks } = await import('../film-sound.mjs');
  const asset = (await soundView(root)).assets.find(item => item.id === assetId);
  if (!asset?.file) throw new Error('The selected sound source is missing.');
  const ffmpegPath = await fn.filmFfmpeg();
  const { execFile } = require('node:child_process');
  const pcm = await new Promise((resolve, reject) => execFile(ffmpegPath,
    ['-v', 'error', '-i', asset.file, '-map', '0:a:0', '-ac', '1', '-ar', '2000', '-f', 's16le', 'pipe:1'],
    { encoding: 'buffer', windowsHide: true, maxBuffer: 24 * 1024 * 1024, timeout: 20000 }, (error, bytes) => {
      if (error) reject(new Error('Could not make the waveform. The source can still be auditioned.'));
      else resolve(bytes);
    }));
  return waveformPeaks(pcm);
});
const soundJobs = new Map();
fn.soundJobs = soundJobs;
ipcMain.handle('film-sound-review', async (event, expected, jobId, revision) => {
  const root = selectedSoundFilm(expected);
  if (typeof jobId !== 'string' || !/^[a-f0-9-]{36}$/i.test(jobId)) throw new Error('Invalid sound review job.');
  const sender = event.sender;
  if (soundJobs.has(sender)) throw new Error('A sound review is already running.');
  const controller = new AbortController();
  soundJobs.set(sender, { jobId, controller });
  const stop = () => controller.abort();
  sender.once('destroyed', stop);
  try {
    const [{ exportFilm }, { readMusic }] = await Promise.all([import('../film-export.mjs'), import('../film-music.mjs')]);
    return await exportFilm(root, { preview: true, subtitles: false, music: (await readMusic(root)).chosen, revision }, await fn.filmExportTools(controller.signal));
  } finally {
    sender.removeListener('destroyed', stop);
    soundJobs.delete(sender);
  }
});
ipcMain.handle('film-sound-stop', (event, id) => {
  const job = soundJobs.get(event.sender);
  if (job?.jobId === id) job.controller.abort();
});
ipcMain.handle('film-sound-assembly', async (_event, expected, revision) => {
  const root = selectedSoundFilm(expected);
  const { exportSoundAssembly } = await import('../film-export.mjs');
  const movie = await exportSoundAssembly(root, { info: soundInspect }, revision);
  // The shots and sound cues become a new Studio Cut (#94), opened in the Editor tab. Its name never repeats.
  const tools = await fn.cutTools();
  const { cuts } = await tools.person('cut_list', {});
  const base = `${movie.name || 'film'}-sound`.replace(/[^\w -]+/g, ' ').trim().replace(/\s+/g, '-').slice(0, 50) || 'film-sound';
  let name = base;
  for (let n = 2; cuts.some((c) => c.cut.toLowerCase() === name.toLowerCase()); n += 1) name = `${base}-${n}`;
  return tools.person('cut_from_movie', { movie, name });
});
// Music tab: ACE-Step 1.5 Turbo in ComfyUI. Making music waits in sceneQueue like every other GPU job; Stop uses film-scene-stop.
const musicTools = async ({ cachedOnly = false, missed = null } = {}) => {
  const { execFile } = require('node:child_process');
  const ffmpegPath = cachedOnly ? '' : await fn.filmFfmpeg();
  return {
    ffmpeg: (args) => new Promise((resolve, reject) => execFile(ffmpegPath, args, { windowsHide: true, maxBuffer: 1 << 26 }, (error, _o, stderr) => (error ? reject(new Error(`The music could not be saved: ${String(stderr).trim().split('\n').pop().slice(0, 300)}`)) : resolve()))),
    info: async (file) => {
      // Clip lengths are remembered by file, size and date, so opening Music again doesn't run ffmpeg on every clip.
      const stat = await fs.promises.stat(file).catch(() => null);
      const id = stat ? `${file}|${stat.size}|${Math.round(stat.mtimeMs)}` : '';
      const lengths = await mediaLengths();
      if (id && lengths[id] !== undefined) return { seconds: lengths[id] };
      if (cachedOnly) { if (id && !musicUnreadable.has(id)) missed?.push(file); return { seconds: 0 }; } // measured after the page shows
      const seconds = await new Promise((resolve) => execFile(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, _o, stderr) => { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(stderr)); resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0); }));
      if (id && seconds) { lengths[id] = seconds; saveMediaLengths(); } else if (id) musicUnreadable.add(id); // not tried again this session
      return { seconds };
    },
  };
};
state.mediaLengthCache = null;
state.mediaLengthTimer = null;
const mediaLengthFile = () => studioPaths().in('mediaLengths');
const mediaLengths = async () => { if (!state.mediaLengthCache) { try { state.mediaLengthCache = JSON.parse(await fs.promises.readFile(mediaLengthFile(), 'utf8')); } catch { state.mediaLengthCache = {}; } } return state.mediaLengthCache; };
const saveMediaLengths = () => { clearTimeout(state.mediaLengthTimer); state.mediaLengthTimer = setTimeout(() => { if (!state.mediaLengthCache) return; const keys = Object.keys(state.mediaLengthCache); for (const k of keys.slice(0, Math.max(0, keys.length - 5000))) delete state.mediaLengthCache[k]; const payload = JSON.stringify(state.mediaLengthCache); safeFs().then(({ atomicWrite }) => atomicWrite(mediaLengthFile(), payload)).catch(() => {}); }, 1000); };
// The tab opens at once with the lengths already known; a clip not measured yet counts as its shot's length until
// ffmpeg has read it, a few at a time in the background, and then the tab refreshes. New clips from a night's run were
// what made it slow sometimes.
let musicMeasuring = null;
const musicUnreadable = new Set();
ipcMain.handle('film-music-plan', async (event) => {
  if (!filmSelection.root) return null;
  const { musicPlan } = await import('../film-music.mjs');
  const missed = [];
  const plan = await musicPlan(filmSelection.root, await musicTools({ cachedOnly: true, missed }));
  if (missed.length && !musicMeasuring) {
    musicMeasuring = (async () => {
      const tools = await musicTools();
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(4, missed.length) }, async () => { while (next < missed.length) await tools.info(missed[next++]).catch(() => null); }));
    })().catch(() => {}).finally(() => { musicMeasuring = null; if (!event.sender.isDestroyed()) event.sender.send('film-music-event', { refresh: true }); });
  }
  return { ...plan, measuring: missed.length };
});
ipcMain.handle('film-music-make', (event, input) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const asked = state.sceneStops;
  const root = filmSelection.root;
  const job = state.sceneQueue.then(async () => {
    if (asked !== state.sceneStops) return { stopped: true };
    const { makeCue } = await import('../film-music.mjs');
    state.sceneRun = new AbortController();
    const comfy = async (url, { method = 'GET', body } = {}) => { const res = await fetch('http://127.0.0.1:8188' + url, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60000) }); if (!res.ok) throw new Error(`ComfyUI answered ${res.status}. Check that it is running.`); const text = await res.text(); return text ? JSON.parse(text) : {}; };
    comfyGpu.markUsed();
    try {
      return await makeCue(root, input || {}, { ...await musicTools(), comfy, signal: state.sceneRun.signal, portable: true,
        download: async (url, file) => { const res = await fetch('http://127.0.0.1:8188' + url); if (!res.ok) throw new Error('The music file could not be copied from ComfyUI.'); await fs.promises.writeFile(file, Buffer.from(await res.arrayBuffer())); },
        emit: (update) => { if (!event.sender.isDestroyed()) event.sender.send('film-music-event', update); } });
    } finally { state.sceneRun = null; }
  });
  state.sceneQueue = fn.filmJob(job).catch(() => {});
  return job;
});
ipcMain.handle('film-music-join', async () => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { joinScenes } = await import('../film-music.mjs');
  return joinScenes(filmSelection.root, { ...await musicTools(), portable: true });
});
ipcMain.handle('film-music-choose', async (_event, file) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { chooseMusic } = await import('../film-music.mjs');
  return chooseMusic(filmSelection.root, file, { portable: true });
});
// #166 part C: the film's cue list, many pieces placed at a shot or a time on the Score or Songs lane.
ipcMain.handle('film-music-place', async (_event, input) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { placeCue } = await import('../film-music.mjs');
  return placeCue(filmSelection.root, input, { portable: true });
});
ipcMain.handle('film-music-unplace', async (_event, id) => {
  if (!filmSelection.root) throw new Error('Open a film folder first.');
  const { unplaceCue } = await import('../film-music.mjs');
  return unplaceCue(filmSelection.root, id, { portable: true });
});
// Voice and music for a made Short, from any voice or music model (keys and budget from Plugins). Only the sound is
// mixed again; the picture is copied. Voices on this PC (Chatterbox) and ACE-Step music wait for the graphics card line.
const CHATTERBOX_SCRIPT = `import sys, torch, torchaudio
from chatterbox.tts import ChatterboxTTS
out_dir, texts = sys.argv[1], sys.argv[2:]
model = ChatterboxTTS.from_pretrained(device="cuda" if torch.cuda.is_available() else "cpu")
for i, text in enumerate(texts):
    torch.manual_seed(11)
    wav = model.generate(text, exaggeration=0.5, cfg_weight=0.5)
    torchaudio.save(f"{out_dir}/line-{i + 1:02d}.wav", wav, model.sr)
    print("SAVED", i + 1, flush=True)
`;
// Sound > Voice > Narrate (issue #181): Maya 2 speaks every sentence of a job file (cloned from the narrator's clips, or
// a built-in Telugu reader), then Chatterbox VC turns each one back into the narrator's calm clip. Two programs because
// the two tools need different PyTorch versions, so each runs in its own Python.
const MAYA_NARRATE_SCRIPT = `import sys, json
import numpy as np, soundfile as sf
from maya3 import Maya3TTS
job = json.load(open(sys.argv[1], encoding="utf-8"))
tts = Maya3TTS.from_pretrained(job["model"], max_seats=1)
try:
    for v in job["voices"]:
        tts.register_voice(v["id"], ref_audio=v["ref"], ref_text=v["text"], lang=v["lang"], mode="icl_spk")
    for i, line in enumerate(job["lines"]):
        wav = np.asarray(tts.generate(line["text"], lang=line["lang"], voice=line["voice"], normalize=True, seed=job["seed"]), dtype="float32")
        sf.write(line["out"], wav, 24000, subtype="PCM_16")
        print("SAID", i + 1, flush=True)
finally:
    tts.close()
`;
const VC_NARRATE_SCRIPT = `import sys, json, soundfile as sf
from chatterbox.vc import ChatterboxVC
job = json.load(open(sys.argv[1], encoding="utf-8"))
vc = ChatterboxVC.from_local(job["ckpt"], "cuda")
vc.set_target_voice(job["target"])
for src, dst in job["pairs"]:
    sf.write(dst, vc.generate(src)[0].numpy(), vc.sr, subtype="PCM_16")
    print("VOICED", flush=True)
`;
// Song (Sound > Music): six stems by Demucs, then MIDI sketches by basic-pitch from the pitched stems, on the CPU.
// Both read only the file paths in their job; the scripts are fixed text, never written by a model.
const STEMS_SCRIPT = `import sys, json, subprocess, pathlib
job = json.load(open(sys.argv[1], encoding="utf-8"))
subprocess.run([sys.executable, "-m", "demucs", "-n", "htdemucs_6s", "--flac", "-d", "cpu", "-o", job["out"], job["song"]], check=True)
print("STEMS", flush=True)
`;
const MIDI_SCRIPT = `import sys, json, pathlib
import pretty_midi
from basic_pitch.inference import predict, Model
from basic_pitch import ICASSP_2022_MODEL_PATH
job = json.load(open(sys.argv[1], encoding="utf-8"))
model = Model(ICASSP_2022_MODEL_PATH)
out = pathlib.Path(job["out"]); out.mkdir(parents=True, exist_ok=True)
bpm = float(job["bpm"])
for src in job["files"]:
    _, pm, _ = predict(src, model, onset_threshold=0.5, frame_threshold=0.3, minimum_note_length=127.7, melodia_trick=True, midi_tempo=bpm)
    dst = out / (pathlib.Path(src).stem + ".mid")
    pm.write(str(dst))
    print("MIDI", dst, flush=True)
`;
// The voice and music makers Motion Short and the Sound page share: any online model through the Plugins key, or
// Chatterbox and ACE-Step on this PC, which wait for the graphics card line. job: { stop, child }.
const soundTools = async (job, prefix) => {
  const { execFile } = require('node:child_process');
  const sound = await import('../motion-sound.mjs');
  const ffmpegPath = await fn.filmFfmpeg();
  const run = (file, args, options = {}) => new Promise((resolve, reject) => { job.child = execFile(file, args, { windowsHide: true, maxBuffer: 1 << 26, ...options }, (error, stdout, stderr) => {
    job.child = null;
    if (job.stop) reject(new Error('Stopped.'));
    else if (error) reject(new Error(String(stderr || error.message).trim().split('\n').pop().slice(0, 300)));
    else resolve({ stdout: String(stdout), stderr: String(stderr) }); }); });
  const onGpu = (work) => { const queued = state.sceneQueue.then(work); state.sceneQueue = fn.filmJob(queued).catch(() => {}); return queued; };
  const send = async (request) => {
    const auth = fn.plugins().prepareRequest({ provider: request.provider, url: request.url, estimateUsd: Number(request.estimateUsd) || 0.000001 });
    const res = await fetch(request.url, { method: request.method, signal: AbortSignal.timeout(600000),
      headers: { ...(request.body ? { 'Content-Type': 'application/json' } : {}), ...request.headers, ...auth }, ...(request.body ? { body: request.body } : {}) });
    if (!res.ok) throw new Error(`${request.provider} answered ${res.status}: ${(await res.text()).replace(/\s+/g, ' ').slice(0, 200)}`);
    return request.reply === 'bytes' ? new Uint8Array(await res.arrayBuffer()) : res.json();
  };
  // One ACE-Step take through ComfyUI, copied next to file as file.raw.<ext>. Runs inside the graphics card line.
  const aceStepTake = async (cue, file, format) => {
    const comfy = async (url, { method = 'GET', body } = {}) => { const res = await fetch('http://127.0.0.1:8188' + url, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60000) }); if (!res.ok) throw new Error(`ComfyUI answered ${res.status}. Check that it is running.`); const text = await res.text(); return text ? JSON.parse(text) : {}; };
    const missing = sound.missingForMusic(await comfy('/object_info'));
    if (missing) throw new Error(missing);
    const queued = await comfy('/prompt', { method: 'POST', body: { prompt: sound.musicGraph(cue, `${prefix}-${Date.now()}`, format) } });
    comfyGpu.markUsed();
    if (!queued?.prompt_id) throw new Error('Music could not start in ComfyUI.');
    let found = null;
    for (const deadline = Date.now() + 20 * 60 * 1000; !found;) {
      if (job.stop) { await comfy('/interrupt', { method: 'POST', body: {} }).catch(() => {}); throw new Error('Stopped.'); }
      if (Date.now() > deadline) throw new Error('Music is taking much longer than expected. Check ComfyUI.');
      await new Promise((r) => setTimeout(r, 1500));
      const done = (await comfy(`/history/${queued.prompt_id}`))?.[queued.prompt_id];
      if (done?.status?.status_str === 'error') throw new Error('Music stopped in ComfyUI.');
      for (const output of Object.values(done?.outputs || {})) found ||= (output.audio || []).find((item) => /\.(mp3|flac|wav|opus|ogg)$/i.test(item.filename || ''));
      if (!found && done?.status?.completed) throw new Error('ComfyUI finished without a music file.');
    }
    const res = await fetch(`http://127.0.0.1:8188/view?${new URLSearchParams({ filename: found.filename, subfolder: found.subfolder || '', type: found.type || 'output' })}`);
    if (!res.ok) throw new Error('The music could not be copied from ComfyUI.');
    const raw = `${file}.raw${path.extname(found.filename)}`;
    await fs.promises.writeFile(raw, Buffer.from(await res.arrayBuffer()));
    return raw;
  };
  return {
    run, ffmpegPath, send,
    fetchFile: async (url) => { if (!/^https:\/\//i.test(String(url))) throw new Error('The music address is not https.'); const res = await fetch(url, { signal: AbortSignal.timeout(300000) }); if (!res.ok) throw new Error(`The music could not be downloaded (${res.status}).`); return new Uint8Array(await res.arrayBuffer()); },
    seconds: async (file) => { const { stderr } = await new Promise((resolve) => execFile(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true }, (_e, stdout, err) => resolve({ stdout, stderr: String(err) }))); const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr); if (!m) throw new Error('Could not read how long a sound is.'); return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]); },
    ffmpeg: (args) => run(ffmpegPath, args),
    writeFile: (file, data) => fs.promises.writeFile(file, data),
    rename: (from, to) => fs.promises.rename(from, to),
    makeDir: (dir) => fs.promises.mkdir(dir, { recursive: true }),
    chatterbox: (texts, dir) => onGpu(async () => {
      const python = fn.needTool('chatterbox-python');
      const script = path.join(dir, 'speak.py');
      await fs.promises.writeFile(script, CHATTERBOX_SCRIPT);
      await run(python, ['-I', script, dir, ...texts], { timeout: 20 * 60 * 1000 });
      return texts.map((_t, i) => path.join(dir, `line-${String(i + 1).padStart(2, '0')}.wav`));
    }),
    // Narration runs both steps inside one place in the graphics card line (gpu), so nothing else starts between them.
    gpu: onGpu,
    maya: async (job, dir) => {
      const python = fn.needTool('maya2-python');
      const script = path.join(dir, 'maya-narrate.py'); const file = path.join(dir, 'maya-job.json');
      await fs.promises.writeFile(script, MAYA_NARRATE_SCRIPT);
      await fs.promises.writeFile(file, JSON.stringify({ ...job, model: fn.needTool('maya2-model') }));
      await run(python, ['-I', script, file], { timeout: 60 * 60 * 1000 });
    },
    vc: async ({ target, pairs }, dir) => {
      const python = fn.needTool('chatterbox-python');
      const script = path.join(dir, 'vc-narrate.py'); const file = path.join(dir, 'vc-job.json');
      await fs.promises.writeFile(script, VC_NARRATE_SCRIPT);
      await fs.promises.writeFile(file, JSON.stringify({ ckpt: fn.needTool('chatterbox-model'), target, pairs }));
      await run(python, ['-I', script, file], { timeout: 30 * 60 * 1000, env: { ...process.env, HF_HUB_OFFLINE: '1' } });
    },
    aceStep: (cue, file) => onGpu(async () => {
      const raw = await aceStepTake(cue, file, 'mp3');
      await run(ffmpegPath, sound.finishArgs(raw, file, cue.seconds));
    }),
    // Song: the sung take kept untouched as FLAC; the finish step (trim, master, stems) runs after it, off the GPU line.
    aceStepRaw: (cue, file) => onGpu(async () => {
      const raw = await aceStepTake(cue, file, 'flac');
      await fs.promises.rename(raw, file);
    }),
    // Song: Demucs six stems (CPU). null when the stems Python is not on this PC, so the song is still mastered.
    stems: fn.findTool('stems-python').path ? async (song, dir) => {
      await fs.promises.mkdir(dir, { recursive: true });
      const script = path.join(dir, 'stems.py'); const file = path.join(dir, 'stems-job.json');
      await fs.promises.writeFile(script, STEMS_SCRIPT);
      await fs.promises.writeFile(file, JSON.stringify({ song, out: dir }));
      await run(fn.needTool('stems-python'), ['-I', script, file], { timeout: 30 * 60 * 1000 });
      const folder = path.join(dir, 'htdemucs_6s', path.basename(song).replace(/\.[^.]+$/, ''));
      const found = {};
      for (const name of ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']) { const stem = path.join(folder, `${name}.flac`); if (fs.existsSync(stem)) found[name] = stem; }
      return found.vocals ? found : null;
    } : null,
    midi: fn.findTool('stems-python').path ? async (files, dir, bpm) => {
      await fs.promises.mkdir(dir, { recursive: true });
      const script = path.join(dir, 'midi.py'); const file = path.join(dir, 'midi-job.json');
      await fs.promises.writeFile(script, MIDI_SCRIPT);
      await fs.promises.writeFile(file, JSON.stringify({ files, out: dir, bpm }));
      try { await run(fn.needTool('stems-python'), ['-I', script, file], { timeout: 30 * 60 * 1000 }); } catch { return []; }
      return files.map((f) => path.join(dir, `${path.basename(f).replace(/\.[^.]+$/, '')}.mid`)).filter((f) => fs.existsSync(f));
    } : null,
    pcm: (file, rate) => new Promise((resolve, reject) => {
      job.child = execFile(ffmpegPath, ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'], { windowsHide: true, encoding: 'buffer', maxBuffer: 1 << 28 }, (error, stdout) => {
        job.child = null;
        if (job.stop) reject(new Error('Stopped.')); else if (error) reject(new Error('A sound could not be read.'));
        else resolve(new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.length / 4)));
      });
    }),
  };
};
ipcMain.handle('motion-sound', async (event, { outDir, name, duration, pageSound = true, voice = '', lines = [], music = '', musicPrompt = '' } = {}) => {
  if (state.motionJob) throw new Error('A Motion Short is already being made. Wait for it or press Stop.');
  if (typeof outDir !== 'string' || !path.isAbsolute(outDir)) throw new Error('Choose a folder for the video first.');
  const job = { stop: false, child: null };
  state.motionJob = job;
  try {
    const motion = await import('../motion-render.mjs');
    const sound = await import('../motion-sound.mjs');
    const safeName = motion.motionName(name);
    const video = path.join(outDir, `${safeName}.mp4`);
    if (!fs.existsSync(video)) throw new Error('The Short has to be made before its voice and music.');
    const tools = await soundTools(job, `Flows/motion/${safeName}`);
    const progress = (text) => { if (!event.sender.isDestroyed()) event.sender.send('motion-render-progress', { name: safeName, stage: 'sound', text }); };
    return await sound.addSound({ video, dir: path.join(outDir, safeName), duration: Number(duration), pageSound: !!pageSound,
      voice: String(voice || ''), lines: Array.isArray(lines) ? lines.slice(0, 12).map((l) => ({ t: Number(l.t) || 0, text: String(l.text || '').slice(0, 300) })) : [],
      music: String(music || ''), musicPrompt: String(musicPrompt || '').slice(0, 600),
      tools: { ...tools, onProgress: progress, stopped: () => job.stop } });
  } finally { state.motionJob = null; }
});
// The Sound page's Music and Voice tabs: made with no film open, into a folder the person picks (their Music folder
// at first, remembered in sound-folder.json).
state.soundJob = null;
const soundFolderFile = () => studioPaths().in('soundFolder');
fn.soundFolderFile = soundFolderFile;
const soundFolder = async () => { try { const saved = JSON.parse(await fs.promises.readFile(soundFolderFile(), 'utf8')).folder; if (saved && path.isAbsolute(saved)) return saved; } catch {} return studioPaths().music('sound'); };
fn.soundFolder = soundFolder;
ipcMain.handle('sound-library', async () => (await import('../sound-studio.mjs')).readLibrary(await soundFolder()));
ipcMain.handle('sound-folder-choose', async (event) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Choose where to keep your sounds', defaultPath: await soundFolder(), properties: ['openDirectory', 'createDirectory'] });
  if (res.canceled || !res.filePaths[0]) return null;
  if (isUnc(res.filePaths[0])) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.');
  const { atomicWrite } = await safeFs();
  await atomicWrite(soundFolderFile(), JSON.stringify({ folder: res.filePaths[0] }), { backup: true });
  const { writeFolderOverrides } = requireElectron('./studio-folders.cjs');
  await writeFolderOverrides(studioPaths().in('defaultFolders'), { sound: res.filePaths[0] }).catch(() => {});
  studioPaths().reload();
  return (await import('../sound-studio.mjs')).readLibrary(res.filePaths[0]);
});
ipcMain.handle('sound-make', async (event, input) => {
  if (state.soundJob) throw new Error('A sound is already being made. Wait for it or press Stop.');
  const job = { stop: false, child: null };
  state.soundJob = job;
  try {
    const { makeSound } = await import('../sound-studio.mjs');
    const tools = await soundTools(job, 'Flows/sound/music');
    return await makeSound(await soundFolder(), input || {}, { ...tools,
      onProgress: (text) => { if (!event.sender.isDestroyed()) event.sender.send('sound-make-event', { text }); },
      wait: async (ms) => { if (job.stop) throw new Error('Stopped.'); await new Promise((r) => setTimeout(r, ms)); } });
  } finally { state.soundJob = null; }
});
// Sound > Music > Song (the Like the Rain recipe): takes sung by ACE-Step, then trimmed, mastered and packed for FL
// Studio. It shares the Sound page's one-job-at-a-time slot and Stop.
ipcMain.handle('song-ready', () => { state.toolRootsCache = null; const found = fn.findTool('stems-python'); return { stems: !!found.path, problem: found.problem || '' }; });
ipcMain.handle('song-make', async (event, input) => {
  if (state.soundJob) throw new Error('A sound is already being made. Wait for it or press Stop.');
  const job = { stop: false, child: null };
  state.soundJob = job;
  try {
    const { makeSong } = await import('../song-maker.mjs');
    const tools = await soundTools(job, 'Flows/sound/song');
    return await makeSong(await soundFolder(), input || {}, { ...tools, stopped: () => job.stop,
      onProgress: (text) => { if (!event.sender.isDestroyed()) event.sender.send('sound-make-event', { text }); } });
  } finally { state.soundJob = null; }
});
ipcMain.handle('sound-verdict', async (_event, input) => (await import('../sound-studio.mjs')).setVerdict(await soundFolder(), input || {}));
// Sound > Voice > Narrate a script (issue #181): narrators saved beside the sounds, and a script narrated in one of
// their voices. It shares the Sound page's one-job-at-a-time slot and Stop.
ipcMain.handle('narrators', async () => (await import('../narrate.mjs')).readNarrators(await soundFolder()));
ipcMain.handle('narrator-clip-choose', async (event) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Choose a clip of the voice', properties: ['openFile'],
    filters: [{ name: 'Sound', extensions: ['wav', 'mp3', 'flac', 'm4a', 'ogg', 'opus', 'aac'] }] });
  return res.canceled ? null : res.filePaths[0] || null;
});
ipcMain.handle('narrator-add', async (_event, input) => {
  const { addNarrator } = await import('../narrate.mjs');
  const tools = await soundTools({ stop: false, child: null }, 'Flows/sound/narrator');
  return addNarrator(await soundFolder(), input || {}, tools);
});
// Voices that fit the story: a narrator's tags (age, tones, what it suits, languages), changed on the Sound page.
ipcMain.handle('narrator-tag', async (_event, input = {}) => { const result = await (await import('../narrate.mjs')).tagNarrator(await soundFolder(), input.name, input.tags || {}); soundToWindows({ refresh: true }); return result; });
ipcMain.handle('narrate', async (event, input) => {
  if (state.soundJob) throw new Error('A sound is already being made. Wait for it or press Stop.');
  const job = { stop: false, child: null };
  state.soundJob = job;
  try {
    const { narrate } = await import('../narrate.mjs');
    const tools = await soundTools(job, 'Flows/sound/narration');
    return await narrate(await soundFolder(), input || {}, { ...tools, stopped: () => job.stop,
      onProgress: (text) => { if (!event.sender.isDestroyed()) event.sender.send('sound-make-event', { text }); } });
  } finally { state.soundJob = null; }
});
// Narration and music for agents (build order item 2): the Sound page's makers, folder, slot and Stop.
const SOUND_TOOL_NAMES = new Set(['sound_list', 'add_narrator', 'narrate', 'tag_narrator', 'suggest_narrators', 'make_voice', 'make_music', 'sound_status', 'sound_stop']);
fn.SOUND_TOOL_NAMES = SOUND_TOOL_NAMES;
let soundAgentOne = null;
const soundToWindows = (update) => { for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed() && win.webContents.session !== state.motionSessionReady) win.webContents.send('sound-make-event', update); };
fn.soundRefresh = () => soundToWindows({ refresh: true });
const soundAgent = async () => (soundAgentOne ||= (await import('../agent-sound.mjs')).createSoundAgent({
  folder: soundFolder,
  makers: {
    readLibrary: async (...a) => (await import('../sound-studio.mjs')).readLibrary(...a),
    makeSound: async (...a) => (await import('../sound-studio.mjs')).makeSound(...a),
    readNarrators: async (...a) => (await import('../narrate.mjs')).readNarrators(...a),
    addNarrator: async (...a) => (await import('../narrate.mjs')).addNarrator(...a),
    narrate: async (...a) => (await import('../narrate.mjs')).narrate(...a),
    tagNarrator: async (...a) => (await import('../narrate.mjs')).tagNarrator(...a),
  },
  // Voices that fit the story: the open film (its story, its narrator and each scene's), or null with no film open.
  film: async () => (filmSelection.root ? (await loadModule('./film-board.mjs')).readFilmBoard(filmSelection.root).catch(() => null) : null),
  tools: async (job, kind) => ({ ...(await soundTools(job, `Flows/sound/${kind}`)), wait: async (ms) => { if (job.stop) throw new Error('Stopped.'); await new Promise((r) => setTimeout(r, ms)); } }),
  // #256: what a maker on this PC needs is checked before "started": the Maya 2 and Chatterbox tools, or ComfyUI with
  // the ACE-Step nodes. Online makers need only the person's key, which the request itself checks.
  check: async (kind, choice = '') => {
    state.toolRootsCache = null;
    const need = kind === 'narration' ? ['maya2-python', 'maya2-model', 'chatterbox-python', 'chatterbox-model'] : kind === 'voice' && choice.startsWith('chatterbox:') ? ['chatterbox-python'] : [];
    for (const id of need) { const found = fn.findTool(id); if (!found.path) throw new Error(`Not started. ${found.problem}`); }
    if (kind === 'music' && choice.startsWith('ace-step:')) {
      let info;
      try { const res = await fetch('http://127.0.0.1:8188/object_info', { signal: AbortSignal.timeout(8000) }); if (!res.ok) throw new Error(String(res.status)); info = await res.json(); }
      catch { throw new Error('Not started. Music on this PC is made by ComfyUI, and it is not answering. Start ComfyUI in Studio (Settings, Tools), then try again.'); }
      const missing = (await import('../film-music.mjs')).missingForMusic(info);
      if (missing) throw new Error(`Not started. ${missing}`);
    }
  },
  claim: (job) => { if (state.soundJob) throw new Error('A sound is already being made in Studio. Wait for it (sound_status), or sound_stop it.'); state.soundJob = job; },
  release: (job) => { if (state.soundJob === job) state.soundJob = null; },
  refresh: () => soundToWindows({ refresh: true }),
  progress: (text) => soundToWindows({ text }),
}));
fn.soundAgent = soundAgent;
ipcMain.handle('sound-stop', () => { if (!state.soundJob) return false; state.soundJob.stop = true; state.soundJob.child?.kill(); return true; });
// Sound > Music "Write the notes" (issue #97 part 1, #98): music-skill set up in Studio's tools folder, and a song.json
// rendered on the CPU. Only music-skill's own scripts run, with fixed arguments (electron/music-skill.mjs).
const musicSkillBase = () => studioPaths().in('musicSkill');
const musicSkillTools = (job) => ({
  expression: path.join(fn.unpackedDir(), 'notes_expression.py'),
  exec: (file, args, { cwd, timeout } = {}) => new Promise((resolve) => {
    const { execFile } = require('node:child_process');
    job.child = execFile(file, args, { cwd, timeout, windowsHide: true, maxBuffer: 1 << 26 }, (error, stdout, stderr) => {
      job.child = null;
      if (job.stop) resolve({ code: -1, stdout: '', stderr: 'Stopped.' });
      else resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || (error && !stdout ? error.message : '')) });
    });
  }),
  download: async (url, file, onBytes) => {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !['codeload.github.com', 'github.com'].includes(target.hostname)) throw new Error('music-skill is only downloaded from GitHub.');
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10 * 60 * 1000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for music-skill. Try again later.`);
    const { Readable, Transform } = require('node:stream');
    const { pipeline } = require('node:stream/promises');
    let bytes = 0;
    await pipeline(Readable.fromWeb(res.body), new Transform({ transform(chunk, _e, next) { if (job.stop) return next(new Error('Stopped.')); bytes += chunk.length; onBytes(bytes); next(null, chunk); } }), fs.createWriteStream(file));
  },
});
ipcMain.handle('music-skill-status', async () => (await import('../music-skill.mjs')).skillStatus(musicSkillBase()));
ipcMain.handle('music-skill-setup', async (event) => {
  if (state.soundJob) throw new Error('A sound is already being made. Wait for it or press Stop.');
  const job = { stop: false, child: null };
  state.soundJob = job;
  try {
    const { setupSkill } = await import('../music-skill.mjs');
    return await setupSkill(musicSkillBase(), { ...musicSkillTools(job), onProgress: (update) => { if (!event.sender.isDestroyed()) event.sender.send('sound-make-event', update); } });
  } finally { state.soundJob = null; }
});
// Make (issue #97 part 2, #99): the screen asks the writer model (any model, through Plugins) and hands each song here.
// start makes the piece folder and gives the skill's texts; check runs validate + round; finish renders the chosen song.
// The piece path comes back from the screen, so it must be one of Studio's piece folders inside Notes.
const notesFolder = async () => path.join(await soundFolder(), 'Notes');
const notesPiece = async (piece) => {
  const { isPieceFolder } = await import('../music-skill.mjs');
  if (!isPieceFolder(await notesFolder(), piece) || !fs.existsSync(piece)) throw new Error('That is not one of Studio\'s music folders.');
  return piece;
};
state.notesJob = null;
// Part 3 (#100): each finished piece gets a line in the sound list, so it shows under Your music.
const notesToLibrary = async (made, song, brief) => {
  const [{ addLibraryItem }, { notesLibraryItem }] = await Promise.all([import('../sound-studio.mjs'), import('../../src/music-notes.mjs')]);
  return addLibraryItem(await soundFolder(), notesLibraryItem(made, song, brief));
};
ipcMain.handle('music-notes-start', async (_event, { describe = '', name = '', style = 'auto', compact = false } = {}) => {
  const music = await import('../music-skill.mjs');
  const tools = musicSkillTools({ stop: false, child: null });
  const piece = await music.startPiece(musicSkillBase(), await notesFolder(), String(name || describe).split(/\s+/).slice(0, 6).join(' ').slice(0, 60), tools);
  return { piece, refs: await music.notesReferences(musicSkillBase(), { describe: String(describe), style: String(style), compact: !!compact }) };
});
ipcMain.handle('music-notes-check', async (event, piece, round, song) => {
  if (state.soundJob || state.notesJob) throw new Error('A sound is already being made. Wait for it or press Stop.');
  const job = { stop: false, child: null };
  state.soundJob = state.notesJob = job;
  try { return await (await import('../music-skill.mjs')).checkRound(musicSkillBase(), await notesPiece(piece), round, song, musicSkillTools(job)); }
  finally { state.soundJob = state.notesJob = null; }
});
ipcMain.handle('music-notes-finish', async (event, piece, song, brief) => {
  if (state.soundJob || state.notesJob) throw new Error('A sound is already being made. Wait for it or press Stop.');
  const job = { stop: false, child: null };
  state.soundJob = state.notesJob = job;
  try {
    const kept = brief && typeof brief === 'object' ? { ...brief } : null;
    // The mix pass (src/mix-pass.mjs) seats and cleans every part before the final render, unless it was switched off.
    if (song && typeof song === 'object' && kept?.mix !== false) {
      const mixed = (await import('../../src/mix-pass.mjs')).mixPass(song);
      song = mixed.song;
      if (kept) kept.mixSeats = mixed.seats;
    }
    const made = await (await import('../music-skill.mjs')).finishPiece(musicSkillBase(), await notesPiece(piece), song, kept, { ...musicSkillTools(job),
      onProgress: (text) => { if (!event.sender.isDestroyed()) event.sender.send('sound-make-event', { text }); } });
    return { ...made, library: await notesToLibrary(made, song, kept) };
  } finally { state.soundJob = state.notesJob = null; }
});
// Part 4 (#102): the Instruments card. music-skill's own banks, banks from an earlier install, and the person's own
// Decent Sampler instruments turned into SF2 banks. Preset paths only come back from the screen if Studio found them.
let foundInstruments = new Set();
const instrumentTools = (event, job) => ({ ...musicSkillTools(job),
  script: path.join(fn.unpackedDir(), 'dspreset_to_sf2.py'),
  onProgress: (text) => { if (!event.sender.isDestroyed()) event.sender.send('sound-make-event', { text }); } });
const instrumentJob = async (work) => {
  if (state.soundJob || state.notesJob) throw new Error('A sound is already being made. Wait for it or press Stop.');
  const job = { stop: false, child: null };
  state.soundJob = state.notesJob = job;
  try { return await work(job); } finally { state.soundJob = state.notesJob = null; }
};
ipcMain.handle('music-instruments-list', async () => (await import('../music-instruments.mjs')).instrumentsList(musicSkillBase()));
ipcMain.handle('music-instruments-set', (event, names) => instrumentJob(async (job) => (await import('../music-instruments.mjs')).setBanks(musicSkillBase(), Array.isArray(names) ? names.map(String) : [], instrumentTools(event, job))));
ipcMain.handle('music-instruments-reuse', async (event) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Choose your earlier music-skill folder', properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths[0]) return null;
  return instrumentJob(async (job) => {
    const music = await import('../music-instruments.mjs');
    const tools = instrumentTools(event, job);
    const found = await music.reuseEarlier(musicSkillBase(), res.filePaths[0], tools);
    if (!found.length) return { found, list: await music.instrumentsList(musicSkillBase()) };
    const now = (await music.instrumentsList(musicSkillBase())).banks.filter((b) => b.installed).map((b) => b.name);
    return { found, list: await music.setBanks(musicSkillBase(), [...new Set([...now, ...found])], tools) };
  });
});
ipcMain.handle('music-instruments-find', async (event) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Choose the folder with your instruments', properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths[0]) return null;
  const found = await (await import('../music-instruments.mjs')).findInstruments(res.filePaths[0]);
  foundInstruments = new Set(found.decent.map((d) => d.preset));
  return { folder: res.filePaths[0], ...found };
});
ipcMain.handle('music-instruments-add', (event, picks) => instrumentJob(async (job) => {
  const music = await import('../music-instruments.mjs');
  const tools = instrumentTools(event, job);
  const added = []; const failed = [];
  for (const pick of (Array.isArray(picks) ? picks : []).slice(0, 100)) {
    if (job.stop) break;
    if (!foundInstruments.has(pick?.preset)) { failed.push(`${pick?.name || 'instrument'}: not found by Studio`); continue; }
    try { added.push(await music.addInstrument(musicSkillBase(), pick.preset, pick.name, tools)); } catch (e) { failed.push(String(e.message || e)); }
  }
  return { added, failed, list: await music.instrumentsList(musicSkillBase()) };
}));
ipcMain.handle('music-instruments-remove', (_event, name) => instrumentJob(async () => (await import('../music-instruments.mjs')).removeInstrument(
  musicSkillBase(),
  String(name || ''),
  { trashFn: (x) => shell.trashItem(x), allowPermanentFallback: false },
)));
// Renders a song.json the person chooses (for example one an AI agent wrote with music-skill) into a new folder.
ipcMain.handle('music-skill-render', async (event) => {
  if (state.soundJob) throw new Error('A sound is already being made. Wait for it or press Stop.');
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Choose a song.json to play', properties: ['openFile'], filters: [{ name: 'music-skill song', extensions: ['json'] }] });
  if (res.canceled || !res.filePaths[0]) return null;
  if ((await fs.promises.stat(res.filePaths[0])).size > 8 * 1024 * 1024) throw new Error('That song.json is larger than 8 MB.');
  let song;
  try { song = JSON.parse(await fs.promises.readFile(res.filePaths[0], 'utf8')); } catch { throw new Error('That file is not JSON.'); }
  const job = { stop: false, child: null };
  state.soundJob = job;
  try {
    const { renderSong } = await import('../music-skill.mjs');
    const made = await renderSong(musicSkillBase(), path.join(await soundFolder(), 'Notes'), song, { ...musicSkillTools(job),
      onProgress: (text) => { if (!event.sender.isDestroyed()) event.sender.send('sound-make-event', { text }); } });
    return { ...made, library: await notesToLibrary(made, song, null) };
  } finally { state.soundJob = null; }
});
ipcMain.handle('installed-voice-models', () => {
  // Voices found on this PC, named by the voice (any drive, or chosen in Plugins > On this PC). Issue #66.
  const exists = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
  const models = [];
  if (fn.findTool('indicf5').path) models.push('IndicF5 - Telugu');
  if (fn.findTool('indic-speak').path) models.push('Indic-Speak - Telugu');
  const cache = path.join(app.getPath('home'), '.cache', 'huggingface', 'hub', 'models--ResembleAI--chatterbox', 'snapshots');
  let chatterboxReady = false;
  try { chatterboxReady = fs.readdirSync(cache).some((revision) => ['t3_cfg.safetensors', 's3gen.safetensors', 've.safetensors'].every((name) => exists(path.join(cache, revision, name)))); } catch { /* The model has not been downloaded yet. */ }
  if (fn.findTool('chatterbox-python').path && chatterboxReady) models.push('Chatterbox - English');
  return models;
});
}
