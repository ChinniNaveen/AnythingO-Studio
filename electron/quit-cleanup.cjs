// Unified quit teardown, gated ComfyUI VRAM clearer, and deadlock-free FFmpeg SSIM helper.
const { killProcessTree } = require('./studio.cjs');

const safe = (fn) => { try { fn(); } catch { /* never let one teardown step block the rest */ } };

/**
 * Builds one unified `will-quit` handler that tears down every active background job, child process,
 * hidden render window, watcher, export, download, and power-save blocker without leaking VRAM or zombie processes.
 */
function createQuitCleanup(getState, { killChild = (child) => killProcessTree(child, { sync: true }) } = {}) {
  return function cleanupOnQuit() {
    const s = getState() || {};
    safe(() => s.studioTool?.stop?.());
    safe(() => s.comfyWatch?.stop?.());
    safe(() => s.listener?.stop?.());
    safe(() => s.agentBridgeOne?.stop?.());

    safe(() => s.chatJob?.stop?.());
    safe(() => {
      if (s.chatAsks) {
        s.chatAsks.forEach((done) => safe(() => done(false)));
        s.chatAsks.clear();
      }
    });

    const killedChildren = new Set();
    const stopChildJob = (job) => {
      if (!job) return;
      safe(() => { job.stop = true; });
      safe(() => job.close?.());
      if (job.child && !killedChildren.has(job.child)) {
        killedChildren.add(job.child);
        safe(() => killChild(job.child));
      }
    };
    stopChildJob(s.soundJob);
    if (s.notesJob && s.notesJob !== s.soundJob) stopChildJob(s.notesJob);
    stopChildJob(s.motionJob);

    safe(() => {
      if (s.motionWindows) {
        for (const close of [...s.motionWindows]) safe(() => close());
        s.motionWindows.clear();
      }
    });

    safe(() => {
      if (s.cutToolsOne?.stopAll) {
        s.cutToolsOne.stopAll();
      } else if (s.cutToolsOne?.jobs) {
        for (const job of s.cutToolsOne.jobs.values()) {
          if (job?.state === 'running') safe(() => job.stop?.abort?.());
        }
      }
    });

    safe(() => s.stillsWatch?.stop?.());
    safe(() => s.clearStillsWatch?.());

    if (s.overnightBlock !== null && s.overnightBlock !== undefined) {
      safe(() => s.stopPowerSaveBlocker?.(s.overnightBlock));
    }

    safe(() => s.sourceRun?.abort?.());
    safe(() => s.modelInstall?.stop?.abort?.());
    safe(() => s.sceneRun?.abort?.());
    safe(() => { if (s.onlineRuns) for (const run of s.onlineRuns) safe(() => run.abort?.()); });
    safe(() => { if (s.pageVideoRuns) for (const run of s.pageVideoRuns) safe(() => run.abort?.()); });
    safe(() => { if (s.onlineReferenceRuns) for (const run of s.onlineReferenceRuns) safe(() => run.abort?.()); });
    safe(() => { if (s.soundJobs) for (const job of s.soundJobs.values()) safe(() => job.controller?.abort?.()); });
    safe(() => {
      if (s.sceneJobs) {
        for (const job of s.sceneJobs.values()) {
          safe(() => { job.cancelled = true; });
          if (job?.child && !killedChildren.has(job.child)) {
            killedChildren.add(job.child);
            safe(() => killChild(job.child));
          }
        }
      }
    });
    safe(() => s.studio3dExporter?.abortAll?.());
    safe(() => { if (s.requests) for (const controller of s.requests.values()) safe(() => controller.abort?.()); });
    safe(() => { if (s.mediaLengthTimer) clearTimeout(s.mediaLengthTimer); });
  };
}

/**
 * Tracks whether ComfyUI actually ran on the GPU so voice/vision steps free VRAM once after
 * ComfyUI ran instead of burning 4 s of dead sleep before every single voice line.
 */
function createGpuClearer({
  url = 'http://127.0.0.1:8188/free',
  fetchFn = fetch,
  sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  defaultWaitMs = 4000,
  initialUsed = true,
} = {}) {
  let used = !!initialUsed;
  return {
    markUsed() { used = true; },
    isUsed() { return used; },
    async clear(waitMs = defaultWaitMs) {
      if (!used) return false;
      used = false;
      let ok = false;
      try {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unload_models: true, free_memory: true }),
          signal: AbortSignal.timeout(5000),
        });
        ok = !!res?.ok;
      } catch {
        ok = false;
      }
      if (ok && waitMs > 0) await sleepFn(waitMs);
      return true;
    },
  };
}

/**
 * Measures SSIM similarity between two frames using FFmpeg.
 * Awaits `filmFfmpeg()` BEFORE constructing `new Promise` so a missing-ffmpeg rejection
 * propagates cleanly instead of permanently deadlocking `sceneQueue`.
 */
async function measureSameness({ filmFfmpeg, execFile }, a, b) {
  const ffmpeg = await filmFfmpeg();
  const text = await new Promise((resolve) => {
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; resolve(String(value || '')); } };
    const child = execFile(
      ffmpeg,
      ['-hide_banner', '-i', a, '-i', b, '-lavfi', '[0]scale=64:36,format=gray,boxblur=2[a];[1]scale=64:36,format=gray,boxblur=2[b];[a][b]ssim', '-f', 'null', '-'],
      { windowsHide: true },
      (_error, _stdout, stderr) => finish(stderr),
    );
    child?.once?.('error', () => finish(''));
  });
  const m = /All:([\d.]+)/.exec(text);
  return m ? Number(m[1]) : 0;
}

module.exports = { createQuitCleanup, createGpuClearer, measureSameness };
