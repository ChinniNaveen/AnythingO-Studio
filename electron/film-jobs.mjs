// Which model each film job uses, and whether it's on this PC. Picture and video jobs are read from the very graphs Flows
// sends, and checked against ComfyUI's own lists, so this can't drift from what a run needs.
import { firstFrameGraph, nextFrameGraph, clipGraph } from './film-scene.mjs';
import { talkGraph } from './film-voice.mjs';
import { bestLocalWriter } from '../src/film-plan.mjs';
import { fitJobs } from '../src/pc-check.mjs';

const MODEL_FILE = /\.(safetensors|gguf|pth|pt|ckpt|bin|onnx)$/i;
const same = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();

/** ComfyUI lists a choice as [[...]] or, in newer nodes, ['COMBO', { options: [...] }]. */
function choices(node, input) {
  const spec = node?.input?.required?.[input] || node?.input?.optional?.[input];
  if (!Array.isArray(spec)) return null;
  if (Array.isArray(spec[0])) return spec[0];
  return Array.isArray(spec[1]?.options) ? spec[1].options : null;
}

/** What a graph needs that ComfyUI doesn't have: { nodes: [names], files: [names] }. */
export function graphGaps(graph, info) {
  const nodes = new Set(); const files = new Set();
  for (const step of Object.values(graph)) {
    const node = info[step.class_type];
    if (!node) { nodes.add(step.class_type); continue; }
    for (const [input, value] of Object.entries(step.inputs || {})) {
      if (typeof value !== 'string' || !MODEL_FILE.test(value)) continue;
      const list = choices(node, input);
      if (list && !list.some((choice) => same(choice, value))) files.add(value);
    }
  }
  return { nodes: [...nodes], files: [...files] };
}

const gapText = ({ nodes, files }) => [files.length ? `Missing: ${files.join(', ')}` : '', nodes.length ? `Missing add-on for ComfyUI: ${nodes.join(', ')}` : ''].filter(Boolean).join('. ');

/** Every job a film needs, in the order a film uses them. tools: { template, fetcher, base, ollama, writer, exists, voxPython, voxModel, indexDir, ffmpeg }; writer is the local model chosen in Studio. */
export async function checkFilmJobs(tools) {
  const { gpu = null, template, fetcher = fetch, base = 'http://127.0.0.1:8188', ollama = 'http://127.0.0.1:11434', writer: chosen = '', exists, voxPython, voxModel, indexDir, ffmpeg } = tools;
  const getJson = async (url) => { const res = await fetcher(url, { signal: AbortSignal.timeout(20000) }); if (!res.ok) throw new Error(String(res.status)); return res.json(); };
  const some = { prompt: 'x', seed: 1, prefix: 'check', image: 'x.png', audio: 'x.wav', frames: 81 };
  let info = null;
  try { info = await getJson(`${base}/object_info`); } catch { /* not running */ }
  const fromGraph = (key, job, model, graph) => {
    if (!info) return { key, job, model, state: 'unknown', detail: 'Press Check, which starts the picture and video program.' };
    const detail = gapText(graphGaps(graph, info));
    return { key, job, model, state: detail ? 'missing' : 'ready', detail };
  };
  const fromFiles = async (key, job, model, wanted, whenMissing) => {
    const found = await Promise.all(wanted.map((file) => (file ? exists(file) : false)));
    return { key, job, model, state: found.every(Boolean) ? 'ready' : 'missing', detail: found.every(Boolean) ? '' : whenMissing };
  };
  let writer;
  try {
    const best = bestLocalWriter(await getJson(`${ollama}/api/tags`), chosen);
    writer = best ? { state: 'ready', model: best.replace(/^ollama:/, ''), detail: '' } : { state: 'missing', model: 'A writing model', detail: 'Ollama is running but has no writing model.' };
  } catch { writer = { state: 'missing', model: 'A writing model', detail: 'Ollama, which runs the writing model on this PC, is not running or not installed.' }; }
  return { comfy: !!info, gpu, jobs: fitJobs([
    { key: 'writer', job: 'Writing the script and shots', ...writer },
    fromGraph('picture', 'Characters, places and first frames', 'Qwen-Image 2.1', firstFrameGraph({ ...some, images: [], steps: 8 })),
    fromGraph('edit', 'Later frames', 'Qwen-Image Edit 2511', nextFrameGraph({ ...some, images: ['x.png'] })),
    fromGraph('video', 'Videos between frames', 'Wan 2.2 with RIFE', clipGraph({ ...some, first: 'x.png', last: 'y.png', seconds: 5, template })),
    await fromFiles('design', 'Creating each voice', 'VoxCPM2', [voxPython, voxModel], 'VoxCPM2 or its Python was not found.'),
    await fromFiles('speak', 'Speaking the lines', 'IndexTTS2', [indexDir], 'IndexTTS2 was not found.'),
    fromGraph('talk', 'Lip sync', 'InfiniteTalk', talkGraph({ ...some })),
    await fromFiles('finish', 'Finishing talking clips', 'ffmpeg', [ffmpeg], 'ffmpeg was not found.'),
  ], gpu) };
}
