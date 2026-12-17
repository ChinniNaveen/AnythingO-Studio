// Film pipeline driver for AnythingOFlow's "Film scene" workflow. Works for any project folder with project.json.
//
//   node film.mjs new <folder> [--name <film name>]          create the standard project layout
//   node film.mjs plan   --project <project.json> --scene <n>  shot cards → shot plans (JSON on the last line)
//   node film.mjs still  --project ... --scene <n> --plan <json>   start (and end) still + automatic check 1
//   node film.mjs pick   --project ... --scene <n> --plan <json> --take <n>   choose a still by hand
//   node film.mjs motion --project ... --scene <n> --plan <json>   motion prompt from the local LLM
//   node film.mjs render --project ... --scene <n> --plan <json>   video takes + automatic check 2
//   node film.mjs state  --project ... --scene <n> --plan <json>   scene state + last frame for the next shot
//   node film.mjs join   --project ... --scene <n> [--flash-before <n>]   scene rough cut
//
// Progress goes to stdout line by line; each command's result is the last line. Every decision (prompts, seeds,
// scores, reasons, chosen still and take) is written to <video>\scene-NN\shot-log.json.
import { readFile, writeFile, mkdir, readdir, copyFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOLDERS, DEFAULT_PROJECT, EMPTY_BIBLE, SHOT_CARD_TEMPLATE, resolveProject, scenePaths } from '../src/film-project.mjs';
import { videoLookLine } from '../src/art-bible.mjs';
import { parseShotCard, planShot, updateSceneState } from '../src/shot-card.mjs';
import { stillChecks, scoreStill, scoreTake, pickBest, stillSchema, readStillAnswer, FRAME_SCHEMA, stillQuestion, frameQuestion } from '../src/gates.mjs';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const PIPELINE = join(APP, 'pipeline');
const say = (text) => console.log(text);

const [command, ...rest] = process.argv.slice(2);
const opt = {};
const positional = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[++i];
  else positional.push(rest[i]);
}

const readJson = async (file, fallback) => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; } };
const writeJson = async (file, value) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(value, null, 2)); };

/** Runs a program, echoing its output lines as progress. Resolves with all stdout. */
function run(program, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env: { ...process.env, ...env }, windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${basename(program)} ${basename(args[1] ?? '')} failed (${code}): ${err.trim().split(/\r?\n/).slice(-4).join(' ')}`))));
  });
}

async function loadProject() {
  if (!opt.project) throw new Error('Give --project <project.json>.');
  const strict = async (file) => {
    try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { throw new Error(`Cannot read ${file}: ${error.message}`); }
  };
  const project = resolveProject(await strict(opt.project), opt.project);
  const bible = existsSync(project.paths.bible) ? await strict(project.paths.bible) : EMPTY_BIBLE;
  const boardFile = join(project.root, 'flows-board.json');
  if (existsSync(boardFile)) { const board = await strict(boardFile); bible.sceneLooks = Object.fromEntries(Object.entries(board.scenes || {}).filter(([, value]) => value.look).map(([scene, value]) => [scene.toUpperCase(), value.look])); }
  return { project, bible, env: { FILM_COMFY_DIR: project.comfy_dir, FILM_COMFY_URL: project.comfy_url, FILM_STILLS: project.paths.stills } };
}

async function ollama(project, model, prompt, { images = [], schema, keepAlive = 0 } = {}) {
  const body = { model, prompt, stream: false, keep_alive: keepAlive, options: { temperature: 0.2 } };
  if (images.length) body.images = images;
  if (schema) body.format = schema;
  const response = await fetch(`${project.ollama_url}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Ollama ${model}: HTTP ${response.status} ${await response.text()}`);
  const text = (await response.json()).response ?? '';
  return schema ? JSON.parse(text) : text.trim();
}

const unloadOllama = (project, model) => ollama(project, model, '', { keepAlive: 0 }).catch(() => {});
async function freeComfy(project) {
  try { await fetch(`${project.comfy_url}/free`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }) }); } catch { /* not running */ }
}

async function logFor(paths) { return readJson(paths.log, { shots: {} }); }
async function saveLog(paths, log) { log.updated = new Date().toISOString(); await writeJson(paths.log, log); }
function entry(log, plan) {
  log.shots[plan.id] ??= { shot: plan.number, title: plan.title };
  log.shots[plan.id].plan = { stillPrompt: plan.stillPrompt, endPrompt: plan.endPrompt, refs: plan.refLabels, avoid: plan.avoid,
    videoOptions: plan.videoOptions, unresolved: plan.unresolved };
  return log.shots[plan.id];
}

/** Makes still variants for one attempt and scores them with the vision model. */
async function stillRound({ project, env }, plan, { id, refs, prompt, seeds, dir, checks, endState }) {
  await run(project.comfy_python, ['-I', join(PIPELINE, 'shot_still.py'), 'make', id, refs, prompt, project.root, dir, ...seeds], env);
  await freeComfy(project);
  const results = [];
  for (const seed of seeds) {
    const file = (await readdir(dir)).find((f) => f.startsWith(`${id.slice(6)}_flux2_seed${seed}_`) && f.endsWith('.png'));
    if (!file) continue;
    const path = join(dir, file);
    const small = join(dir, 'check', `${basename(file, '.png')}.jpg`);
    await mkdir(dirname(small), { recursive: true });
    await run(project.comfy_python, ['-I', join(PIPELINE, 'frames.py'), 'still', path, small], env);
    const allChecks = endState ? [...checks, `The picture shows: ${endState}`] : checks;
    const avoid = plan.avoid.split(', ').filter(Boolean);
    let answer;
    try {
      const raw = await ollama(project, project.vision_model, stillQuestion({ checks: allChecks, avoid, location: plan.location }),
        { images: [(await readFile(small)).toString('base64')], schema: stillSchema(allChecks, avoid), keepAlive: '2m' });
      answer = { ...readStillAnswer(raw, allChecks, avoid), raw };
    } catch (error) { answer = { error: error.message }; }
    const scored = scoreStill(answer, { checks: allChecks, cast: plan.cast, avoid });
    say(`check 1 ${id} seed ${seed}: ${scored.score}/100${scored.reasons.length ? ` (${scored.reasons.join('; ')})` : ''}`);
    results.push({ file: path, seed, ...scored, answer });
  }
  await unloadOllama(project, project.vision_model);
  return results;
}

async function makeStill(ctx, plan, paths, { id, refs, prompt, takes, endState }, record) {
  const { project } = ctx;
  const checks = stillChecks(plan, plan.cast);
  const retries = Number(project.stills.retries) || 0;
  let all = [];
  for (let attempt = 0; attempt <= retries; attempt++) {
    const seeds = Array.from({ length: takes }, (_, i) => String(101 * (i + 1) + 1000 * attempt));
    const results = await stillRound(ctx, plan, { id, refs, prompt, seeds, dir: paths.variants, checks, endState });
    record.attempts.push(results.map(({ answer, ...r }) => ({ ...r, answer })));
    all = all.concat(results);
    const { pass } = pickBest(results, project.gates.min_score);
    if (pass || project.review.stills === 'ask') break;
    if (attempt < retries) say(`check 1 ${id}: no still passed, trying new seeds`);
  }
  const { best, pass } = pickBest(all, project.gates.min_score);
  if (!best) throw new Error(`No still was made for ${id}.`);
  record.chosen = best.file;
  record.score = best.score;
  record.flagged = !pass;
  record.reason = pass ? `best of ${all.length} (score ${best.score})` : `no still reached ${project.gates.min_score}; best was ${best.score}: ${best.reasons.join('; ')}`;
  return best.file;
}

async function makeEndStill(ctx, plan, paths, shot, target) {
  if (!plan.endPrompt) return;
  shot.end = { attempts: [] };
  const end = await makeStill(ctx, plan, paths, { id: `${plan.id}-end`, refs: target, prompt: plan.endPrompt, takes: 2, endState: plan.endState }, shot.end);
  await copyFile(end, join(ctx.project.paths.stills, `${plan.id}-end.png`));
}

async function cmdNew() {
  const folder = positional[0];
  if (!folder) throw new Error('Give a folder for the new film project.');
  for (const sub of FOLDERS) await mkdir(join(folder, sub), { recursive: true });
  const projectFile = join(folder, 'project.json');
  if (!existsSync(projectFile)) await writeJson(projectFile, { ...DEFAULT_PROJECT, name: opt.name ?? basename(folder) });
  const bibleFile = join(folder, DEFAULT_PROJECT.paths.bible);
  if (!existsSync(bibleFile)) await writeJson(bibleFile, EMPTY_BIBLE);
  const template = join(folder, DEFAULT_PROJECT.paths.shots, '_shot-card-template.md');
  if (!existsSync(template)) await writeFile(template, SHOT_CARD_TEMPLATE);
  say(projectFile);
}

async function cmdPlan() {
  const { project, bible } = await loadProject();
  const paths = scenePaths(project, opt.scene);
  if (!existsSync(paths.cards)) throw new Error(`No shot cards for this scene: ${paths.cards}`);
  const cards = (await readdir(paths.cards)).filter((f) => f.endsWith('.md') && !f.startsWith('_'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const plans = [];
  for (const file of cards) {
    const plan = planShot(parseShotCard(await readFile(join(paths.cards, file), 'utf8')), bible,
      { videoOptions: project.video.options, stillsDir: project.paths.stills, cardsDir: paths.cards, takes: project.video.takes });
    const { audio, ...forFlow } = plan;
    await writeJson(join(paths.video, `${plan.id}_audio.json`), { shot: plan.number, title: plan.title, card: file, ...audio });
    // Notes go to stderr: stdout is only the JSON list the workflow loops over.
    console.error(`${plan.id}: ${plan.refLabels || 'no references'}${plan.unresolved.length ? ` | NOT FOUND: ${plan.unresolved.join('; ')}` : ''}`);
    plans.push(forFlow);
  }
  if (JSON.stringify(plans).length > 19000) throw new Error('Too many shots for one run (the plan list is over 19 000 characters); split the scene folder.');
  say(JSON.stringify(plans));
}

async function cmdStill() {
  const ctx = await loadProject();
  const { project } = ctx;
  const plan = JSON.parse(opt.plan);
  const paths = scenePaths(project, plan.scene);
  const log = await logFor(paths);
  const shot = entry(log, plan);
  const target = join(project.paths.stills, `${plan.id}.png`);
  if (shot.still?.chosen && existsSync(target) && !opt.redo) {
    if (plan.endPrompt && !existsSync(join(project.paths.stills, `${plan.id}-end.png`))) {
      await makeEndStill(ctx, plan, paths, shot, target);
      await saveLog(paths, log);
    }
    say(`${plan.id}: still already chosen`); say(target); return;
  }
  shot.still = { attempts: [] };
  if (plan.continuesFrom) {
    const state = await readJson(plan.statePath, {});
    const last = state.shots?.[plan.continuesFrom]?.lastFrame;
    if (!last || !existsSync(last)) throw new Error(`${plan.id} continues from ${plan.continuesFrom}, but that shot has no last frame yet.`);
    await copyFile(last, target);
    Object.assign(shot.still, { chosen: last, reason: `last frame of ${plan.continuesFrom}`, flagged: false });
  } else {
    const takes = Number(project.stills.takes) || 2;
    const chosen = await makeStill(ctx, plan, paths, { id: plan.id, refs: plan.refs, prompt: plan.stillPrompt, takes }, shot.still);
    if (project.review.stills === 'ask') {
      await saveLog(paths, log);
      say(`ASK ${join(paths.variants, `${plan.id}_variants.jpg`)}`);
      return;
    }
    await copyFile(chosen, target);
  }
  await makeEndStill(ctx, plan, paths, shot, target);
  await saveLog(paths, log);
  say(`${plan.id}: ${shot.still.reason}${shot.still.flagged ? ' — FLAGGED for review' : ''}`);
  say(target);
}

async function cmdPick() {
  const ctx = await loadProject();
  const { project } = ctx;
  const plan = JSON.parse(opt.plan);
  const paths = scenePaths(project, plan.scene);
  const log = await logFor(paths);
  const shot = entry(log, plan);
  const variants = (shot.still?.attempts ?? []).flat();
  const chosen = variants[Number(opt.take) - 1];
  if (!chosen) throw new Error(`Choose a still between 1 and ${variants.length}.`);
  const target = join(project.paths.stills, `${plan.id}.png`);
  await copyFile(chosen.file, target);
  Object.assign(shot.still, { chosen: chosen.file, reason: `picked by hand (${opt.take})`, flagged: false });
  await saveLog(paths, log);
  await makeEndStill(ctx, plan, paths, shot, target);
  await saveLog(paths, log);
  say(target);
}

async function cmdMotion() {
  const { project } = await loadProject();
  const plan = JSON.parse(opt.plan);
  const paths = scenePaths(project, plan.scene);
  const log = await logFor(paths);
  const shot = entry(log, plan);
  if (shot.motion?.prompt && !opt.redo) { say(shot.motion.prompt); return; }
  const instruction = `You write prompts for the Wan 2.2 image-to-video model. The first frame already shows the scene.
Rewrite this shot action as ONE or TWO sentences (at most 50 words) of strong, clearly visible motion over ${plan.seconds} seconds.
Keep every action and every person exactly as given; add nothing; no dialogue, no names of camera shots.
${plan.cameraMove ? `Camera: ${plan.cameraMove}.` : 'The camera does not move.'}
Action: ${plan.motionText}
Answer with the sentences only.`;
  const text = await ollama(project, project.llm_model, instruction);
  const prompt = `${text} ${plan.cameraMove ? '' : 'Static camera. '}No text, no subtitles.`.replace(/\s+/g, ' ').trim();
  shot.motion = { instruction, prompt, model: project.llm_model };
  await saveLog(paths, log);
  say(prompt);
}

async function cmdRender() {
  const ctx = await loadProject();
  const { project, env } = ctx;
  const plan = JSON.parse(opt.plan);
  const paths = scenePaths(project, plan.scene);
  const log = await logFor(paths);
  const shot = entry(log, plan);
  const final = join(paths.video, `${plan.id}.mp4`);
  if (shot.clip?.chosen && existsSync(final) && !opt.redo) { say(`${plan.id}: take already chosen`); say(final); return; }
  if (!shot.motion?.prompt) throw new Error(`Run the motion step for ${plan.id} first.`);
  const still = join(project.paths.stills, `${plan.id}.png`);
  const takesDir = join(paths.video, 'takes');
  const look = videoLookLine(ctx.bible);
  shot.clip = { takes: [] };
  const retries = Number(project.video.retries) || 0;
  const count = plan.takes || Number(project.video.takes) || 1;
  for (let round = 0; round <= retries; round++) {
    const seeds = Array.from({ length: round ? 1 : count }, (_, i) => 20261026 + 7919 * (shot.clip.takes.length + i));
    for (const seed of seeds) {
      const takeId = `${plan.id}-t${shot.clip.takes.length + 1}`;
      const prompts = join(takesDir, `${takeId}_prompt.txt`);
      await mkdir(takesDir, { recursive: true });
      await writeFile(prompts, `${takeId} | ${plan.videoOptions} | seed=${seed} | img=${still} | ${look} ${shot.motion.prompt}\n`);
      await unloadOllama(project, project.vision_model);
      const t0 = Date.now();
      await run(project.python, ['-I', join(PIPELINE, 'run_film.py'), prompts, takesDir], env);
      const clip = (await readdir(takesDir)).filter((f) => f.startsWith(`${takeId}_1080p32_`) && f.endsWith('.mp4')).sort().at(-1);
      if (!clip) { shot.clip.takes.push({ id: takeId, seed, error: 'render failed' }); continue; }
      const clipPath = join(takesDir, clip);
      await freeComfy(project);
      await run(project.comfy_python, ['-I', join(PIPELINE, 'frames.py'), 'clip', clipPath, join(takesDir, 'check'), takeId], env);
      const frames = [];
      for (const label of ['start', 'mid', 'end']) {
        try {
          frames.push(await ollama(project, project.vision_model, frameQuestion({ endState: label === 'end' && plan.endPrompt ? plan.endState : '' }),
            { images: [(await readFile(join(takesDir, 'check', `${takeId}-${label}.jpg`))).toString('base64')], schema: FRAME_SCHEMA, keepAlive: '2m' }));
        } catch (error) { frames.push({ error: error.message }); }
      }
      await unloadOllama(project, project.vision_model);
      const scored = scoreTake(frames, { cast: plan.cast, hasEnd: !!plan.endPrompt });
      say(`check 2 ${takeId}: ${scored.score}/100${scored.reasons.length ? ` (${scored.reasons.join('; ')})` : ''}`);
      shot.clip.takes.push({ id: takeId, seed, clip: clipPath, lastFrame: join(takesDir, 'check', `${takeId}-last.png`),
        seconds: Math.round((Date.now() - t0) / 1000), ...scored, frames });
      await saveLog(paths, log);
    }
    if (pickBest(shot.clip.takes.filter((t) => t.clip), project.gates.min_score).pass) break;
    if (round < retries) say(`check 2 ${plan.id}: no take passed, rendering one more`);
  }
  const { best, pass } = pickBest(shot.clip.takes.filter((t) => t.clip), project.gates.min_score);
  if (!best) throw new Error(`No take rendered for ${plan.id}.`);
  await copyFile(best.clip, final);
  Object.assign(shot.clip, { chosen: best.id, file: final, lastFrame: best.lastFrame, score: best.score, flagged: !pass,
    reason: pass ? `best of ${shot.clip.takes.length} takes (score ${best.score})` : `no take reached ${project.gates.min_score}; best ${best.score}: ${best.reasons.join('; ')}` });
  await saveLog(paths, log);
  say(`${plan.id}: ${shot.clip.reason}${shot.clip.flagged ? ' — FLAGGED for review' : ''}`);
  say(final);
}

async function cmdState() {
  const { project } = await loadProject();
  const plan = JSON.parse(opt.plan);
  const paths = scenePaths(project, plan.scene);
  const log = await logFor(paths);
  const shot = log.shots[plan.id];
  const clip = shot?.clip?.file ?? '';
  let lastFrame = shot?.clip?.lastFrame ?? '';
  if (lastFrame && existsSync(lastFrame)) {
    const keep = join(project.paths.stills, `${plan.id}-last.png`);
    await copyFile(lastFrame, keep);
    lastFrame = keep;
  }
  const state = updateSceneState(await readJson(plan.statePath, {}), plan, { clip, still: join(project.paths.stills, `${plan.id}.png`) });
  state.shots[plan.id].lastFrame = lastFrame;
  await writeJson(plan.statePath, state);
  say(`${plan.id}: scene state updated (${plan.statePath})`);
  say(clip);
}

async function cmdJoin() {
  const { project, env } = await loadProject();
  const paths = scenePaths(project, opt.scene);
  const log = await logFor(paths);
  const order = (await readJson(join(paths.cards, `${paths.tag}.state.json`), {})).order ?? Object.keys(log.shots);
  const clips = order.map((id) => log.shots[id]?.clip?.file).filter((f) => f && existsSync(f));
  if (!clips.length) throw new Error('No chosen clips to join yet.');
  const soundtrack = opt.audio?.trim() || '';
  const ffmpeg = project.audio?.ffmpeg || process.env.FILM_FFMPEG_PATH || 'ffmpeg';
  const audioArgs = soundtrack ? ['--audio', soundtrack, '--ffmpeg', ffmpeg] : [];
  await run(project.comfy_python, ['-I', join(PIPELINE, 'join_clips.py'), paths.rough, String(opt['flash-before'] ?? 0), ...audioArgs, ...clips], env);
  log.rough = { file: paths.rough, clips, ...(soundtrack ? { soundtrack } : {}), made: new Date().toISOString() };
  await saveLog(paths, log);
  say(paths.rough);
}

async function cmdOne() {
  const { project, env } = await loadProject();
  const scene = opt.scene || '';
  const prompt = (opt.prompt || '').replace(/\s+/g, ' ').trim();
  const outDir = opt.out;
  if (!/^scene-[a-zA-Z0-9-]+$/.test(scene) || !prompt || !outDir) throw new Error('Give a valid --scene, --prompt and --out folder.');
  await mkdir(outDir, { recursive: true });
  const prompts = join(outDir, `${scene}_motion-prompt.txt`);
  await writeFile(prompts, `${scene} | ${opt.options || 'mode=hero'} | ${prompt}\n`);
  await run(project.python, ['-I', join(PIPELINE, 'run_film.py'), prompts, outDir], env);
  const candidates = (await readdir(outDir)).filter((file) => file.startsWith(`${scene}_1080p32_`) && file.endsWith('.mp4'));
  const ranked = await Promise.all(candidates.map(async (file) => ({ file, modified: (await stat(join(outDir, file))).mtimeMs })));
  ranked.sort((a, b) => b.modified - a.modified);
  if (!ranked.length) throw new Error(`No finished video was produced for ${scene}.`);
  say(join(outDir, ranked[0].file));
}

const commands = { new: cmdNew, plan: cmdPlan, still: cmdStill, pick: cmdPick, motion: cmdMotion, render: cmdRender, state: cmdState, join: cmdJoin, one: cmdOne };
if (!commands[command]) { console.error(`Commands: ${Object.keys(commands).join(', ')}`); process.exit(2); }
try { await commands[command](); } catch (error) { console.error(error.message); process.exit(1); }
