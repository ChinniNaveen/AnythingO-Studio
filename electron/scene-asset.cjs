const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { uploadPicture } = require('./picture-edit.cjs');

const origin = 'http://127.0.0.1:8188';
let busy = false;

async function generateSceneAsset(file, graph, outputRoot) {
  if (busy) throw new Error('An image-to-3D job is already running.');
  if (!graph || typeof graph !== 'object' || Array.isArray(graph) || Object.keys(graph).length > 500) {
    throw new Error('Choose a ComfyUI workflow saved in API format.');
  }
  const nodes = Object.entries(graph);
  const loaders = nodes.filter(([, node]) => node?.class_type === 'LoadImage');
  const outputs = nodes.filter(([, node]) => ['SaveGLB', 'Save3DAdvanced'].includes(node?.class_type));
  if (loaders.length !== 1 || outputs.length !== 1 || !loaders[0][1].inputs || !outputs[0][1].inputs) {
    throw new Error('The API workflow needs one Load Image and one Save GLB or Save 3D (Advanced) node.');
  }
  busy = true;
  try {
    const uploaded = await uploadPicture(file, origin);
    loaders[0][1].inputs.image = [uploaded.subfolder, uploaded.filename].filter(Boolean).join('/');
    const assetId = randomUUID();
    outputs[0][1].inputs.filename_prefix = '3d/flows-' + assetId;
    const response = await fetch(origin + '/prompt', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: graph }), signal: AbortSignal.timeout(30000),
    });
    const queued = await response.json();
    if (!response.ok || typeof queued.prompt_id !== 'string') {
      throw new Error('ComfyUI rejected the workflow. Check its required models and nodes.');
    }
    const deadline = Date.now() + 30 * 60 * 1000;
    while (Date.now() < deadline) {
      await delay(2000);
      const history = await fetch(origin + '/history/' + encodeURIComponent(queued.prompt_id), {
        signal: AbortSignal.timeout(30000),
      });
      if (!history.ok) throw new Error('Could not read the ComfyUI job status.');
      const job = (await history.json())[queued.prompt_id];
      if (!job) continue;
      if (job.status?.status_str === 'error') throw new Error('The 3D job failed. Check the error in ComfyUI.');
      const output = job.outputs?.[outputs[0][0]] || {};
      const result = Object.values(output).flat().find(item =>
        item?.type === 'output' && typeof item.filename === 'string' && /\.glb$/i.test(item.filename));
      if (!result) throw new Error('The workflow finished without a saved GLB.');
      const params = new URLSearchParams({ filename: result.filename, subfolder: result.subfolder || '', type: 'output' });
      const download = await fetch(origin + '/view?' + params, { signal: AbortSignal.timeout(120000) });
      if (!download.ok) throw new Error('ComfyUI could not return the GLB.');
      const bytes = Buffer.from(await download.arrayBuffer());
      if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(8) !== bytes.length) {
        throw new Error('ComfyUI returned an invalid GLB.');
      }
      const directory = path.join(outputRoot, 'generated-3d');
      await fs.mkdir(directory, { recursive: true });
      const name = path.basename(file, path.extname(file)).slice(0, 64) + '.glb';
      const target = path.join(directory, assetId + '-' + name);
      await fs.writeFile(target, bytes, { flag: 'wx' });
      return { name, path: target };
    }
    throw new Error('The Studio wait timed out. Check the job in ComfyUI.');
  } finally {
    busy = false;
  }
}

module.exports = { generateSceneAsset };
