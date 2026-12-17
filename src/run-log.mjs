// The run log: honest numbers for every film run. Start and end, time per shot, the models that made the files, how many
// shots passed first try, how many were made again, and what it cost ("free on this PC" when nothing was paid). These
// numbers go on the website and in every post, so they come only from what the run recorded, never from an estimate.
import { profileOf } from './model-profiles.mjs';

/** A licence we can't call commercial-safe. Showcase material must not use these. */
export const notForShowcase = (licence = '') => !licence || /personal|non-?commercial|research|not checked|depends/i.test(licence);

const between = (a, b) => { const s = (Date.parse(b) - Date.parse(a)) / 1000; return Number.isFinite(s) && s >= 0 ? Math.round(s) : null; };

/**
 * report: what a film run recorded (see runOvernight, or a plain run with steps). generations: rows from
 * flows-generations.jsonl. Only rows made between the start and the end count. Returns the log as plain data.
 */
export function buildRunLog(report, generations = [], { film = '', kind = 'overnight', pc = '' } = {}) {
  const startedAt = report?.startedAt || '';
  const finishedAt = report?.finishedAt || '';
  const from = Date.parse(startedAt);
  const to = finishedAt ? Date.parse(finishedAt) : Infinity;
  const rows = (generations || []).filter((r) => { const at = Date.parse(r.at); return Number.isFinite(at) && (!Number.isFinite(from) || at >= from) && at <= to; });
  const steps = report?.steps || [];
  const byShot = new Map();
  for (const s of steps) {
    if (s.shot === 'pictures' || s.shot === 'finish') continue;
    const one = byShot.get(s.shot) || { shot: String(s.shot), seconds: 0, steps: [], retried: false, remade: 0 };
    one.seconds += s.seconds || 0;
    one.steps.push({ step: s.step, seconds: s.seconds || 0, try: s.try || 1, ok: s.ok !== false });
    if ((s.try || 1) > 1 && !/re-make/.test(s.step)) one.retried = true;
    byShot.set(s.shot, one);
  }
  for (const r of report?.remade || []) { const one = byShot.get(String(r.shot)); if (one) one.remade = r.times; }
  const failedShots = new Set((report?.failed || []).map((f) => String(f.shot)).filter((s) => s !== 'pictures' && s !== 'finish'));
  const gapShots = new Set((report?.gaps || []).map((g) => String(g.shot)));
  const result = (s) => (failedShots.has(s.shot) ? 'failed' : gapShots.has(s.shot) ? 'capability gap' : s.remade || s.retried ? 're-made' : 'first try');
  const shots = [...byShot.values()].map((s) => ({ ...s, result: result(s) }));
  const models = new Map();
  for (const r of rows) {
    const name = r.model || 'Unknown model';
    const m = models.get(name) || { name, files: 0, usd: 0, licence: profileOf(r.profile)?.licence || '', paidBy: r.paid_by || '' };
    m.files += 1;
    m.usd += Number(r.usd) || 0;
    models.set(name, m);
  }
  const usd = [...models.values()].reduce((sum, m) => sum + m.usd, 0);
  const picturesSeconds = steps.filter((s) => s.shot === 'pictures').reduce((sum, s) => sum + (s.seconds || 0), 0);
  const finish = steps.filter((s) => s.shot === 'finish').map((s) => ({ step: s.step, seconds: s.seconds || 0, ok: s.ok !== false }));
  return {
    film, kind, pc, startedAt, finishedAt,
    // Time paused with the Pause button is not working time, so it is left out of the total.
    seconds: Math.max(0, between(startedAt, finishedAt) - (report?.pausedSeconds || 0)), pausedSeconds: report?.pausedSeconds || 0,
    restarts: report?.restarts || 0, comfyRestarts: report?.comfyRestarts || 0, stopped: !!report?.stopped,
    picturesSeconds,
    finish,
    film: report?.finished?.film || null,
    shots,
    counts: {
      shots: shots.length,
      firstTry: shots.filter((s) => s.result === 'first try').length,
      remade: shots.filter((s) => s.result === 're-made').length,
      gaps: shots.filter((s) => s.result === 'capability gap').length,
      failed: shots.filter((s) => s.result === 'failed').length,
    },
    models: [...models.values()].map((m) => ({ ...m, showcaseOk: !notForShowcase(m.licence) })),
    usd,
    cost: usd > 0 ? `$${usd.toFixed(2)}` : 'free on this PC',
  };
}

/** "1 h 5 min", "12 min", "40 s" */
export function durationText(total) {
  if (total == null) return 'still running';
  if (total < 60) return `${total} s`;
  const h = Math.floor(total / 3600);
  const m = Math.round((total % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

/** The honest-numbers line for the website and posts: "12 shots, 9 first try, 3 re-made automatically, 6 h 40 min, free on this PC". */
export function honestNumbers(log) {
  const c = log.counts;
  const parts = [`${c.shots} ${c.shots === 1 ? 'shot' : 'shots'}`, `${c.firstTry} first try`];
  if (c.remade) parts.push(`${c.remade} re-made automatically`);
  if (c.gaps) parts.push(`${c.gaps} beyond the model`);
  if (c.failed) parts.push(`${c.failed} failed`);
  parts.push(durationText(log.seconds));
  if (log.pc) parts.push(`on ${log.pc}`);
  parts.push(log.cost);
  return parts.join(', ');
}

const stepText = (x) => `${x.step}${x.try > 1 ? ` try ${x.try}` : ''} ${durationText(x.seconds)}${x.ok ? '' : ' (failed)'}`;

/** The run log as a page to keep beside the film and copy anywhere. */
export function runLogMarkdown(log) {
  const lines = [`# Run log: ${log.film || 'film'}`, '', `**${honestNumbers(log)}**`, '',
    `- Started: ${log.startedAt || 'unknown'}`, `- Finished: ${log.finishedAt || 'not finished'}`, `- Run: ${log.kind}${log.stopped ? ' (stopped before the end)' : ''}`];
  if (log.restarts) lines.push(`- Carried on after ${log.restarts} PC ${log.restarts === 1 ? 'restart' : 'restarts'}`);
  if (log.pausedSeconds) lines.push(`- Paused for ${durationText(log.pausedSeconds)} (not counted in the total)`);
  if (log.comfyRestarts) lines.push(`- ComfyUI brought back ${log.comfyRestarts} ${log.comfyRestarts === 1 ? 'time' : 'times'}`);
  if (log.picturesSeconds) lines.push(`- Character and place pictures: ${durationText(log.picturesSeconds)}`);
  for (const f of log.finish || []) lines.push(`- Finish, ${f.step}: ${durationText(f.seconds)}${f.ok ? '' : ' (failed)'}`);
  if (log.film) lines.push(`- Finished film: ${Math.round(log.film.seconds)} s from ${log.film.clips} clips`);
  lines.push('', '## Shots', '', '| Shot | Time | Result | Steps |', '| --- | --- | --- | --- |');
  for (const s of log.shots) lines.push(`| ${s.shot} | ${durationText(s.seconds)} | ${s.result}${s.remade ? ` (${s.remade}x)` : ''} | ${s.steps.map(stepText).join('; ')} |`);
  lines.push('', '## Models used', '');
  if (!log.models.length) lines.push('No files were recorded in this run.');
  else {
    lines.push('| Model | Files | Cost | Licence | OK for showcase |', '| --- | --- | --- | --- | --- |');
    for (const m of log.models) lines.push(`| ${m.name} | ${m.files} | ${m.usd ? `$${m.usd.toFixed(2)}` : 'free on this PC'} | ${m.licence || 'not recorded'} | ${m.showcaseOk ? 'yes' : '**no**'} |`);
  }
  return `${lines.join('\n')}\n`;
}
