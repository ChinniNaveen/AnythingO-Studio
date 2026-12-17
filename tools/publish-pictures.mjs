// Uploads store pictures (model and plugin card pictures) to our pictures folder, where Studio reads them (#226).
// Run on the PC that has the Supabase secret key:
//   node tools/publish-pictures.mjs tools/store-pictures/wan.webp [more files]
//   add --dry-run to check and upload nothing; add --replace to replace a picture that is already online.
// The key is SUPABASE_SECRET_KEY, from the environment or ~/.flows-keys/supabase.env, as for publish-plugin-list.mjs.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PICTURE_BASE, pictureOk } from '../src/model-addons.mjs';

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
export const MAX_BYTES = 500 * 1024; // a card picture is small; anything bigger is a mistake

/** What to do with each file: its name in the folder and type, or why it is refused. online: names already there. */
export function plan(files, { online = new Set(), replace = false, sizeOf = () => 0 } = {}) {
  return files.map((file) => {
    const name = basename(file);
    const url = `${PICTURE_BASE}${name}`;
    if (!pictureOk({ url, kind: 'logo' })) return { file, name, refused: 'Its name must be lower-case letters, numbers and dashes, ending .png, .jpg or .webp.' };
    if (sizeOf(file) > MAX_BYTES) return { file, name, refused: `It is bigger than ${MAX_BYTES / 1024} KB.` };
    if (online.has(name) && !replace) return { file, name, refused: 'A picture with this name is already online. Add --replace to replace it.' };
    return { file, name, url, type: TYPES[name.split('.').pop()], replaces: online.has(name) };
  });
}

function secretKey() {
  if (process.env.SUPABASE_SECRET_KEY) return process.env.SUPABASE_SECRET_KEY.trim();
  const file = join(homedir(), '.flows-keys', 'supabase.env');
  const line = existsSync(file) && readFileSync(file, 'utf8').split(/\r?\n/).find((l) => /^SUPABASE_SECRET_KEY=/.test(l));
  if (!line) throw new Error(`Put SUPABASE_SECRET_KEY=... in ${file} (Supabase > Project Settings > API Keys > Secret keys).`);
  return line.slice(line.indexOf('=') + 1).trim();
}

async function main(args) {
  const dryRun = args.includes('--dry-run');
  const replace = args.includes('--replace');
  const files = args.filter((a) => !a.startsWith('--'));
  if (!files.length) throw new Error('Name the picture files to upload.');
  for (const file of files) if (!existsSync(file)) throw new Error(`${file} is not there.`);
  const online = new Set();
  for (const file of files) {
    const res = await fetch(`${PICTURE_BASE}${basename(file)}`, { method: 'HEAD' });
    if (res.ok) online.add(basename(file));
  }
  const steps = plan(files, { online, replace, sizeOf: (f) => readFileSync(f).length });
  const refused = steps.filter((s) => s.refused);
  for (const s of refused) console.log(`Not uploaded: ${s.name}. ${s.refused}`);
  if (refused.length) throw new Error('Nothing was uploaded.');
  const key = dryRun ? '' : secretKey();
  const base = new URL(PICTURE_BASE).origin;
  for (const s of steps) {
    if (dryRun) { console.log(`Would upload ${s.name}${s.replaces ? ' (replacing the one online)' : ''}`); continue; }
    const res = await fetch(`${base}/storage/v1/object/flows/pictures/${s.name}`, { method: 'POST', body: readFileSync(s.file),
      headers: { apikey: key, ...(/^eyJ/.test(key) ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': s.type, 'x-upsert': s.replaces ? 'true' : 'false', 'cache-control': 'max-age=3600' } });
    if (!res.ok) throw new Error(`Supabase refused ${s.name}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    const check = await fetch(s.url, { method: 'HEAD' });
    console.log(`${check.ok ? 'Uploaded' : 'Uploaded, but not readable yet:'} ${s.url}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
