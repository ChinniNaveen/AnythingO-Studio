// #170 and #50 (part 1): the memory check before a video run, and the graphics card line. Pure: the main process reads the
// numbers (electron/main.cjs `pc-check`), this decides what to say. It only ever names programs; it never closes one.
// Numbers from 14 Nov 2026: during Wan 2.2 runs RAM sat at 31.5-31.8 of 32 GB with ComfyUI alone at 20.2 GB, and the page
// file on C: grew to 37 GB while C: fell to 1.8 GB free (KB ai-video/speeding-up-local-video-renders.md).

export const RAM_MIN_GB = 14; // free RAM a Wan 2.2 video run needs before it starts without crawling on the page file
export const PAGE_DRIVE_MIN_GB = 15; // free space on the page file's drive, so the page file can still grow
const GB = 1024 ** 3;
const gb = (bytes) => Math.round((Number(bytes) / GB) * 10) / 10;
const one = (n) => n.toFixed(1);

/** The programs a run needs: ComfyUI (a Python whose command names ComfyUI or runs a main.py, as Studio starts a git install
 * from any folder), Ollama, and Studio itself. Never on the close list. */
const needed = (p, own) => own.has(Number(p.pid)) || /comfy/i.test(`${p.name} ${p.command || ''}`) || /[\\/"\s]main\.py\b/i.test(p.command || '') || /^ollama/i.test(p.name) || /^anythingo|^electron$/i.test(p.name);

/**
 * { totalBytes, freeBytes, processes: [{ pid, name, command?, bytes }], ownPids, pageFile: { drive, usedMb } | null,
 *   pageDriveFreeBytes, minFreeGb } -> { ok, ask, freeGb, totalGb, close: [{ name, count, gb }], freeableGb, warnings, line }
 * Same-named programs are counted together (ten Claude windows are one line), biggest first, top 5.
 */
export function memoryCheck({ totalBytes, freeBytes, processes = [], ownPids = [], pageFile = null, pageDriveFreeBytes = null, minFreeGb = RAM_MIN_GB } = {}) {
  const freeGb = gb(freeBytes); const totalGb = Math.round(Number(totalBytes) / GB);
  const own = new Set(ownPids.map(Number));
  const groups = new Map();
  for (const p of processes) {
    if (!p?.name || !(Number(p.bytes) > 0) || needed(p, own)) continue;
    const g = groups.get(p.name) || { name: p.name, count: 0, bytes: 0 };
    g.count += 1; g.bytes += Number(p.bytes); groups.set(p.name, g);
  }
  const close = [...groups.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 5).map(({ name, count, bytes }) => ({ name, count, gb: gb(bytes) }));
  const freeableGb = Math.round(close.reduce((sum, p) => sum + p.gb, 0) * 10) / 10;
  const ok = freeGb >= Number(minFreeGb);
  const warnings = [];
  if (pageFile?.drive && pageDriveFreeBytes !== null && pageDriveFreeBytes !== undefined && gb(pageDriveFreeBytes) < PAGE_DRIVE_MIN_GB) {
    warnings.push(`${pageFile.drive} has ${one(gb(pageDriveFreeBytes))} GB free and holds the page file${pageFile.usedMb ? ` (${one(pageFile.usedMb / 1024)} GB in use)` : ''}. When memory runs out Windows grows it there, so free at least ${PAGE_DRIVE_MIN_GB} GB on ${pageFile.drive} first.`);
  }
  const names = close.map((p) => `${p.name}${p.count > 1 ? ` (${p.count})` : ''} ${one(p.gb)} GB`).join(', ');
  const line = ok ? `OK: ${one(freeGb)} GB free of ${totalGb} GB.`
    : `Only ${one(freeGb)} GB of ${totalGb} GB is free, and a video run wants ${minFreeGb} GB.${close.length ? ` Close these to free about ${one(freeableGb)} GB: ${names}.` : ''} Studio never closes anything itself.`;
  return { ok, ask: !ok, freeGb, totalGb, close, freeableGb, warnings, line };
}

/** `nvidia-smi --query-gpu=name,memory.total,memory.used --format=csv,noheader,nounits` (MiB). With several cards, the
 * one with the most memory (ComfyUI is pointed at one card; the biggest is the one worth naming). null when unreadable. */
export function parseGpu(text) {
  const cards = String(text || '').split(/\r?\n/).map((line) => line.match(/^(.+?),\s*(\d+)\s*,\s*(\d+)\s*$/)).filter(Boolean)
    .map((m) => ({ name: m[1].trim(), totalGb: Math.round(Number(m[2]) / 1024), usedGb: Math.round(Number(m[3]) / 1024) }))
    .filter((card) => card.name && card.totalGb > 0);
  return cards.sort((a, b) => b.totalGb - a.totalGb)[0] || null;
}

// #211: every other kind of computer. NVIDIA is still read first (nvidia-smi, above); these read what it cannot see.
const VENDOR_WORD = { amd: 'AMD', intel: 'Intel', nvidia: 'NVIDIA' };
const vendorOf = (name) => (/nvidia|geforce|quadro|\brtx\b/i.test(name) ? 'nvidia' : /\bamd\b|radeon|\bati\b/i.test(name) ? 'amd' : /intel|\barc\b/i.test(name) ? 'intel' : '');
/** Display drivers that are not a graphics card: Windows' basic driver, remote desktop and virtual screens. */
const NOT_A_CARD = /basic display|basic render|remote display|virtual|parsec|citrix|vmware|hyper-v|displaylink|indirect display|mirror/i;

/**
 * Windows: the display adapters as JSON `[{ name, bytes }]` (one object, a list, or PowerShell 5.1's `{ value: [...] }`),
 * read from the registry's `HardwareInformation.qwMemorySize` because `Win32_VideoController.AdapterRAM` is 32-bit and
 * stops at 4 GB. -> [{ name, totalGb, vendor }], cards of a known maker only.
 */
export function parseWinCards(text) {
  let read; try { read = JSON.parse(String(text || '')); } catch { return []; }
  return [].concat(read?.value ?? read ?? []).filter((c) => c && typeof c.name === 'string' && c.name.trim() && !NOT_A_CARD.test(c.name))
    .map((c) => ({ name: c.name.trim(), totalGb: Math.round((Number(c.bytes) || 0) / GB), vendor: vendorOf(c.name) })).filter((c) => c.vendor);
}

const LINUX_VENDOR = { '0x10de': ['nvidia', 'NVIDIA graphics'], '0x1002': ['amd', 'AMD Radeon graphics'], '0x8086': ['intel', 'Intel graphics'] };
/** Linux: each `/sys/class/drm/card*` as { vendor: its `device/vendor`, vramBytes: its `device/mem_info_vram_total` (amdgpu
 * and newer Intel drivers have it; '' when not) }. -> [{ name, totalGb, vendor, generic: true }]: the name is the maker only, so it cannot tell an Arc from built-in Intel. */
export function linuxCards(list) {
  return [].concat(list || []).filter(Boolean).map((c) => ({ known: LINUX_VENDOR[String(c.vendor || '').trim().toLowerCase()], bytes: Number(String(c.vramBytes || '').trim()) || 0 }))
    .filter((c) => c.known).map((c) => ({ name: c.known[1], totalGb: Math.round(c.bytes / GB), vendor: c.known[0], generic: true }));
}

/** Mac: `sysctl -n machdep.cpu.brand_string` ("Apple M3 Pro") and the computer's memory, which the graphics share. null on
 * an Intel Mac, which ComfyUI does not support. */
export function appleChip(brand, totalBytes) {
  const name = String(brand || '').trim();
  if (!/^Apple\b/.test(name) || !(Number(totalBytes) > 0)) return null;
  return { name, totalGb: Math.round(Number(totalBytes) / GB), vendor: 'apple', shared: true };
}

/** Under this much of its own memory a card is built-in graphics (it borrows the computer's RAM), not one that runs models. */
export const CARD_MIN_GB = 4;
const isArc = (card) => /\barc\b/i.test(card.name);
/** Known to be built-in graphics: a memory reading under CARD_MIN_GB, or an Intel named as something other than Arc. A
 * card whose memory could not be read (0) is NOT known to be built-in. */
const builtIn = (card) => (card.totalGb > 0 && card.totalGb < CARD_MIN_GB) || (card.vendor === 'intel' && !card.generic && !isArc(card));
/**
 * The one card the checks use. { nvidia: parseGpu's card, cards: parseWinCards or linuxCards, apple: appleChip }
 * NVIDIA first (its numbers are measured by its own tool), then an Apple chip, then the biggest real card: 4 GB or more of
 * its own, and for Intel an Arc (on Linux the name is not known, so the memory decides). Every card found is known to be
 * built-in: { vendor: 'builtin', totalGb: 0 }. Anything else (nothing found, or a card whose memory could not be read):
 * null, and nothing is hidden (the #209 rule).
 */
export function pickGpu({ nvidia = null, cards = [], apple = null } = {}) {
  if (nvidia?.totalGb) return { ...nvidia, vendor: 'nvidia' };
  if (apple?.totalGb) return apple;
  const real = cards.filter((c) => c.totalGb >= CARD_MIN_GB && !builtIn(c)).sort((a, b) => b.totalGb - a.totalGb)[0];
  if (real) return { name: real.name, totalGb: real.totalGb, vendor: real.vendor };
  return cards.length && cards.every(builtIn) ? { name: cards[0].name, totalGb: 0, vendor: 'builtin' } : null;
}

/** The line in Models for each job. */
export const pcLine = ({ gpu, totalBytes }) => {
  const ram = `${Math.round(Number(totalBytes) / GB)} GB of RAM`;
  if (gpu?.vendor === 'apple') return `This Mac: ${gpu.name} with ${gpu.totalGb} GB of memory, shared with graphics. Pictures can be made here; video is made online or on a rented GPU.`;
  if (gpu?.vendor === 'builtin') return `This PC: ${ram}. Built-in graphics only (${gpu.name}), so pictures and video are made with the online models.`;
  if (!gpu) return `This PC: ${ram}. No graphics card could be read, so no model is hidden. If the models on this PC don't start, use the online models.`;
  const untested = VENDOR_WORD[gpu.vendor] && gpu.vendor !== 'nvidia' ? ` Studio is not tested on ${VENDOR_WORD[gpu.vendor]} cards yet.` : '';
  return `This PC: ${gpu.name} with ${gpu.totalGb} GB of graphics memory, and ${ram}.${untested}`;
};

/**
 * #50: what each local graphics job has been run on, and the floor below which it is hidden. `tested`: run on Naveen's
 * RTX 4070 (12 GB), Nov 2026. `floor`: an estimate, NOT measured: below it ComfyUI's offloading can't keep the working
 * layers of these 14-20B models on the card. Between floor and tested the job is kept and the person is told.
 */
export const JOB_GPU = {
  picture: { tested: 12, floor: 6 },
  edit: { tested: 12, floor: 6 },
  video: { tested: 12, floor: 6 },
  talk: { tested: 12, floor: 6 },
};

/** #211: a Mac's memory is shared, so the picture jobs go by the computer's memory. An estimate, NOT measured: the Qwen
 * files alone are about 22 GB, and the only published run we have is on an M1 Max with 64 GB. */
export const MAC_PICTURE_GB = 24;
const MAC_SLOW = 'Video models are too slow on a Mac: one 2 second Wan 2.2 clip took about 80 minutes on an M1 Max. Make it with an online model or a rented GPU.';
const MAC_FIT = 'Not tested on a Mac: expect minutes for each picture, and it needs GGUF or FP16 model files (FP8 files don\'t run on a Mac).';

/**
 * The job check with the card applied: 'wontfit' below the floor (Auto skips it), a `fit` note when smaller than tested.
 * #211: by kind of card too (gpu.vendor from pickGpu; none means NVIDIA). AMD and Intel cards follow the same floor and
 * are told "not tested"; a Mac keeps pictures (by its memory) and sends video and talking shots elsewhere; built-in
 * graphics run none of them. `word` replaces the "Won't fit this PC" label where that would be wrong.
 */
export function fitJobs(jobs = [], gpu = null) {
  const vendor = gpu?.vendor || 'nvidia';
  if (vendor === 'builtin') return jobs.map((job) => (JOB_GPU[job.key] ? { ...job, state: 'wontfit', detail: `Won't fit this PC: it has built-in graphics only (${gpu.name}), which can't run this model. Use an online model.` } : job));
  if (!gpu?.totalGb) return jobs;
  return jobs.map((job) => {
    const need = JOB_GPU[job.key];
    if (!need) return job;
    if (vendor === 'apple') {
      if (job.key === 'video' || job.key === 'talk') return { ...job, state: 'wontfit', word: 'Too slow on this Mac', detail: MAC_SLOW };
      if (gpu.totalGb < MAC_PICTURE_GB) return { ...job, state: 'wontfit', word: "Won't fit this Mac", detail: `Won't fit this Mac: it needs at least ${MAC_PICTURE_GB} GB of memory and this Mac has ${gpu.totalGb} GB.` };
      return { ...job, fit: MAC_FIT };
    }
    if (gpu.totalGb < need.floor) return { ...job, state: 'wontfit', detail: `Won't fit this PC: it needs at least ${need.floor} GB of graphics memory and this card has ${gpu.totalGb} GB.` };
    if (vendor !== 'nvidia') return { ...job, fit: `Not tested on ${VENDOR_WORD[vendor] || 'this kind of'} cards (we run it on NVIDIA): it may not start.` };
    if (gpu.totalGb < need.tested) return { ...job, fit: `Not tested on ${/^(8|11|18)/.test(String(gpu.totalGb)) ? 'an' : 'a'} ${gpu.totalGb} GB card (we run it on ${need.tested} GB): it may be very slow or stop part way.` };
    return job;
  });
}
