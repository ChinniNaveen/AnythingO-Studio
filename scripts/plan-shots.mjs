// Shot-card helpers for the "scene from shot cards" workflow.
//   node plan-shots.mjs plan --bible <bible.json> --video <options> --stills <dir> --out <dir> [--max-refs 2] <card.md | folder> ...
//       --max-refs: reference pictures per still (4 for FLUX; 2 for Qwen-Image Edit on a 12 GB card, where 3 took 5x longer).
//       Prints one plan per shot as JSON (card arguments may hold several paths, one per line) and writes
//       <out>\<shot id>_audio.json with the dialogue, voice and sound notes for the sound edit.
//   node plan-shots.mjs state --plan <plan json> --clip <render output> --still <still path>
//       Records the approved shot in <cards folder>\scene-NN.state.json.
import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseShotCard, planShot, updateSceneState } from '../src/shot-card.mjs';

const [command, ...args] = process.argv.slice(2);
const opt = {};
const inputs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i];
  else inputs.push(...args[i].split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
}

if (command === 'state') {
  const plan = JSON.parse(opt.plan);
  if (!plan.statePath) throw new Error('This shot has no scene state file.');
  let state = {};
  try { state = JSON.parse(await readFile(plan.statePath, 'utf8')); } catch { /* first shot of the scene */ }
  const clip = (opt.clip ?? '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s.toLowerCase().endsWith('.mp4')).at(-1) ?? '';
  await writeFile(plan.statePath, JSON.stringify(updateSceneState(state, plan, { clip, still: opt.still ?? '' }), null, 2));
  console.log(clip || plan.id);
  process.exit(0);
}
if (command !== 'plan' || !inputs.length) {
  console.error('Usage: plan-shots.mjs plan --bible <bible.json> ... <card.md | folder>  |  plan-shots.mjs state --plan <json> --clip <text>');
  process.exit(2);
}

const files = [];
for (const input of inputs) {
  if ((await stat(input)).isDirectory()) {
    for (const name of (await readdir(input)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      if (name.endsWith('.md') && !name.startsWith('_')) files.push(join(input, name));
    }
  } else files.push(input);
}
const bible = opt.bible ? JSON.parse(await readFile(opt.bible, 'utf8')) : {};
if (opt.bible) { const notesFile = join(dirname(dirname(opt.bible)), 'flows-board.json'); try { const notes = JSON.parse(await readFile(notesFile, 'utf8')); bible.sceneLooks = Object.fromEntries(Object.entries(notes.scenes || {}).filter(([, value]) => value.look).map(([scene, value]) => [scene.toUpperCase(), value.look])); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
const plans = [];
for (const file of files) {
  const plan = planShot(parseShotCard(await readFile(file, 'utf8')), bible,
    { videoOptions: opt.video ?? 'mode=hero', stillsDir: opt.stills ?? '', cardsDir: dirname(file), ...(Number(opt['max-refs']) > 0 ? { maxRefs: Number(opt['max-refs']) } : {}) });
  // The audio notes go to the sidecar file; stdout stays small (the app keeps the last 20 000 characters).
  const { audio, ...forFlow } = plan;
  plans.push(forFlow);
  if (opt.out) {
    await mkdir(opt.out, { recursive: true });
    await writeFile(join(opt.out, `${plan.id}_audio.json`), JSON.stringify({ shot: plan.number, title: plan.title, card: file, ...audio }, null, 2));
  }
  console.error(`${plan.id}: ${plan.refLabels || 'no references'}${plan.unresolved.length ? ` | NOT FOUND: ${plan.unresolved.join('; ')}` : ''}` +
    `${plan.endPrompt ? ' | end still' : ''}${plan.continuesFrom ? ` | continues from ${plan.continuesFrom}` : ''}`);
}
console.log(JSON.stringify(plans));
