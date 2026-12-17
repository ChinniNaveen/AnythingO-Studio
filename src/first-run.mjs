// #219 part 1 (release gate): the first-run screen. What this computer can do, job by job, in plain words, and what the
// free tools would need. Pure, so the screen and the tests decide the same way. Nothing here downloads or installs:
// each tool links to its maker's own page (the addresses come from the signed plugin list), and models go through the
// store's Install, which shows the size and the licence first. Studio ships no models and no tools.
import { JOB_GPU, MAC_PICTURE_GB } from './pc-check.mjs';
import { MODEL_PACKS, sizeText } from './model-catalog.mjs';

/** The free tools Studio can use, by what they do. Their download pages are in the plugin list's `tools`. */
export const FREE_TOOLS = Object.freeze({
  comfyui: { name: 'ComfyUI Desktop', does: 'runs the picture, video, talking and music models on this computer', licence: 'GPL-3.0' },
  ollama: { name: 'Ollama', does: 'runs a writing model on this computer', licence: '' },
  blender: { name: 'Blender', does: 'draws the 3D preview of a scene', licence: '' },
});

// Each job, the card check key it follows (JOB_GPU), the tool it needs here and the model packs it uses.
const JOBS = [
  { key: 'pictures', job: 'Pictures', gpu: 'picture', tool: 'comfyui', packs: ['qwen-image', 'qwen-edit'] },
  { key: 'video', job: 'Video', gpu: 'video', tool: 'comfyui', packs: ['wan22'], rented: true },
  { key: 'talking', job: 'Talking shots (lip sync)', gpu: 'talk', tool: 'comfyui', packs: ['infinitetalk'], rented: true },
  { key: 'voices', job: 'Voices', gpu: 'picture', tool: '', packs: [] },
  { key: 'music', job: 'Music', gpu: 'picture', tool: 'comfyui', packs: [] },
  { key: 'writing', job: 'Writing the story and shots', tool: 'ollama', packs: [], ramGb: 16 },
  { key: '3d', job: '3D scene preview', tool: 'blender', packs: [], any: true },
];

const GB = 2 ** 30;

/**
 * Where each job is made on this computer. computer: { platform, gpu (pickGpu), ramGb, freeBytes, have: { comfyui, ollama,
 * blender, packs: { id: true } } }. Returns { headline, jobs: [{ key, job, where: 'here'|'online', rented, why, tool }],
 * tools: [{ id, name, does, licence, have }], packs: [{ id, name, bytes, size, licence }], setupBytes, setupSize, fits }.
 */
export function computerPlan(computer = {}) {
  const gpu = computer.gpu || null;
  const vendor = gpu?.vendor || (gpu ? 'nvidia' : '');
  const ramGb = Number(computer.ramGb) || 0;
  const card = gpu?.totalGb || 0;
  const have = computer.have || {};
  const placed = JOBS.map((j) => {
    const out = { key: j.key, job: j.job, tool: j.tool, ...(j.rented ? { rented: true } : {}) };
    if (j.any) return { ...out, where: 'here', why: 'Any computer can draw it.' };
    if (j.ramGb) {
      return ramGb >= j.ramGb ? { ...out, where: 'here', why: `A small writing model runs in ${ramGb} GB of memory. An online writer is often better.` }
        : { ...out, where: 'online', why: `This computer has ${ramGb} GB of memory; a writing model needs about ${j.ramGb} GB. Use an online writer.` };
    }
    if (vendor === 'builtin') return { ...out, where: 'online', why: 'This computer has built-in graphics only, which can\'t run these models.' };
    if (vendor === 'apple') {
      if (j.gpu === 'video' || j.gpu === 'talk') return { ...out, where: 'online', why: 'Too slow on a Mac: a 2 second clip took about 80 minutes.' };
      return ramGb >= MAC_PICTURE_GB ? { ...out, where: 'here', why: `Possible on this Mac with ${ramGb} GB, but slow and not tested.` }
        : { ...out, where: 'online', why: `This Mac has ${ramGb} GB of memory; it needs at least ${MAC_PICTURE_GB} GB.` };
    }
    if (!gpu) return { ...out, where: 'online', why: 'No graphics card could be read, so Studio suggests online. If this computer has one, the free tools may still work: try one first.' };
    const need = JOB_GPU[j.gpu];
    if (card < need.floor) return { ...out, where: 'online', why: `This card has ${card} GB of graphics memory; it needs at least ${need.floor} GB.` };
    if (vendor !== 'nvidia') return { ...out, where: 'here', why: 'May work on this card, but Studio is only tested on NVIDIA cards.' };
    if (card < need.tested) return { ...out, where: 'here', why: `Works on a ${card} GB card, but slowly (tested on ${need.tested} GB).` };
    return { ...out, where: 'here', why: `This card has ${card} GB of graphics memory, enough for it.` };
  });
  const local = placed.filter((j) => j.where === 'here');
  const toolIds = [...new Set(local.map((j) => j.tool).filter(Boolean))];
  const tools = toolIds.map((id) => ({ id, ...FREE_TOOLS[id], have: !!have[id] }));
  const packIds = [...new Set(local.flatMap((j) => JOBS.find((x) => x.key === j.key).packs))];
  const packs = MODEL_PACKS.filter((p) => packIds.includes(p.id) && !have.packs?.[p.id]).map((p) => {
    const bytes = p.files.reduce((sum, f) => sum + (Number(f.bytes) || 0), 0);
    return { id: p.id, name: p.name, bytes, size: sizeText(bytes), licence: p.licence };
  });
  const setupBytes = packs.reduce((sum, p) => sum + p.bytes, 0);
  const free = computer.freeBytes == null ? null : Number(computer.freeBytes);
  return { headline: headline(placed), jobs: placed, tools, packs, setupBytes, setupSize: setupBytes ? sizeText(setupBytes) : '',
    freeSize: free == null ? '' : sizeText(free), fits: free == null ? null : free >= setupBytes + 20 * GB };
}

const list = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const lower = (job) => ({ Pictures: 'pictures', Video: 'video', 'Talking shots (lip sync)': 'talking shots', Voices: 'voices', Music: 'music', 'Writing the story and shots': 'writing', '3D scene preview': '3D previews' }[job] || job.toLowerCase());

/** One sentence: "This computer can make pictures and voices here. Video and talking shots will be made online." */
export function headline(jobs) {
  const here = jobs.filter((j) => j.where === 'here' && j.key !== '3d').map((j) => lower(j.job));
  const online = jobs.filter((j) => j.where === 'online').map((j) => lower(j.job));
  const first = here.length ? `This computer can make ${list(here)} here.` : 'This computer can\'t run the picture and video models itself.';
  const rest = online.length ? ` ${list(online).replace(/^./, (c) => c.toUpperCase())} will be made online, with your own key.` : ' Everything can be made here, for free.';
  return first + rest;
}

/** The maker's own download page for a tool, from the signed plugin list, or '' when the list has none. */
export const toolPage = (catalog, id) => {
  const url = catalog?.tools?.[id]?.download || '';
  try { return new URL(url).protocol === 'https:' ? url : ''; } catch { return ''; }
};
