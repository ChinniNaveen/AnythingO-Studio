// #226 (release gate): no model downloads until the person has read its licence and pressed "I accept". The yes is kept
// on this computer with the date and the licence words shown, so a changed licence is asked again.
import { readFile } from 'node:fs/promises';
import { atomicWrite, withFileQueue } from './safe-fs.mjs';

const read = async (file) => { try { const got = JSON.parse(await readFile(file, 'utf8')); return got && typeof got === 'object' && !Array.isArray(got) ? got : {}; } catch { return {}; } };

/** Whether the person accepted this licence text for this model. */
export async function accepted(file, id, licence) {
  const got = (await read(file))[String(id)];
  return !!got && got.licence === String(licence || '');
}

/** Keep the person's yes: { id: { licence, at } }. */
export async function accept(file, id, licence, now = new Date()) {
  return withFileQueue(file, async () => {
    const all = await read(file);
    all[String(id)] = { licence: String(licence || ''), at: now.toISOString().slice(0, 10) };
    await atomicWrite(file, JSON.stringify(all, null, 2));
    return all[String(id)];
  });
}

/**
 * The gate for one Install. answer: { accept: true } only when the person pressed "I accept" on this licence. Throws in
 * plain words when there is no yes, so an agent or an old screen can never download a model past its licence.
 */
export async function licenceGate(file, pack, answer = {}) {
  if (!pack) throw new Error('This model is not in the list.');
  if (await accepted(file, pack.id, pack.licence)) return 'kept';
  if (answer?.accept !== true || answer?.licence !== pack.licence) throw new Error(`Read the licence of ${pack.name} and press I accept before it downloads.`);
  await accept(file, pack.id, pack.licence);
  return 'accepted';
}
