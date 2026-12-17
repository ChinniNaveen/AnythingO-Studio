// Which model made each file and who paid, kept beside the film so it stays with the takes. A line is added for each file
// and old lines never change. If the log can't be written, the file still counts: losing a note must never lose a take.
import { appendFile, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { profileOf } from '../src/model-profiles.mjs';

export const GENERATION_LOG = 'flows-generations.jsonl';

/** online: { image, video } from the run. account: the signed-in person's email, if any. */
export function generationRecord({ file, phase, shot = '', scene = '', online, account = '', at, commercial = false, via = '' }) {
  const name = basename(String(file));
  const isVideo = /\.(mp4|mov|webm)$/i.test(name);
  // #278: via says how this file was really made ('online' or 'local'), so one shot made online in a film made on this PC
  // (or the reverse) is logged with its own maker and who paid.
  const onlineHere = via ? via === 'online' : isVideo ? !!(online?.makesVideo ?? online?.video) : !!online?.image;
  const fal = onlineHere && (online?.provider === 'fal' || (isVideo && !!online?.lastVideo)); // #278: a shot's own fal clip in an account film
  const id = fal ? (isVideo ? online.lastVideo || online.picks.video : online.picks.image) : onlineHere ? (isVideo ? 'flows-online-video' : 'flows-online-image') : phase === 'talk' ? 'local-infinitetalk' : isVideo ? 'local-wan' : /-first/.test(name) ? (commercial ? 'local-qwen-2512' : 'local-qwen') : 'local-qwen-edit';
  const profile = profileOf(id);
  return { at, file: String(file), shot: String(shot), scene: String(scene), step: phase, model: profile.name, profile: id, paid_by: fal ? 'Your fal key' : onlineHere ? `AnythingO Studio account${account ? ` (${account})` : ''}` : 'This PC, free', usd: onlineHere ? profile.price.usd : 0, real_usd: onlineHere ? profile.price.realUsd ?? null : 0, price_checked: profile.price.checked };
}

export async function addGeneration(root, record) {
  try { await appendFile(join(root, GENERATION_LOG), `${JSON.stringify(record)}\n`); } catch { /* See above. */ }
}

/** Newest first. A broken line is skipped. { rows, totals: [{ paid_by, count, usd }] } */
export async function readGenerations(root) {
  let text = '';
  try { text = await readFile(join(root, GENERATION_LOG), 'utf8'); } catch { /* Nothing made yet. */ }
  const rows = text.split(/\r?\n/).filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }).reverse();
  const totals = new Map();
  for (const row of rows) { const sum = totals.get(row.paid_by) || { paid_by: row.paid_by, count: 0, usd: 0 }; sum.count += 1; sum.usd += Number(row.usd) || 0; totals.set(row.paid_by, sum); }
  return { rows, totals: [...totals.values()] };
}
