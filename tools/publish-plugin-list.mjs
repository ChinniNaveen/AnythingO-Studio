// Publishes the plugin list (and, if given, a new installer) to Supabase Storage, so every copy of AnythingO Studio
// gets company changes and app upgrades without a new install. Run on the PC that holds the signing key:
//   node tools/publish-plugin-list.mjs                       list only (plugin changes)
//   node tools/publish-plugin-list.mjs --installer <setup.exe>   also offer this installer as the app upgrade
//   add --dry-run to sign into plugin-catalog-publish/ and upload nothing
// The signing key is ~/.flows-keys/plugin-catalog-private.pem. The Supabase secret key is SUPABASE_SECRET_KEY, from the
// environment or ~/.flows-keys/supabase.env (one line: SUPABASE_SECRET_KEY=sb_secret_...). Neither is ever committed.
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { CATALOG_URL, PUBLIC_KEY, checkCatalog, verified } = require('../electron/plugin-catalog.cjs');

export const BUCKET = 'flows';
export const PIECE_BYTES = 45 * 1024 * 1024; // under the free Supabase plan's 50 MB file limit

/** The list to publish: the repo's list, numbered past what is online, keeping the online upgrade offer unless a new one is given. */
export function publishedList(repo, online, app) {
  const list = structuredClone(repo);
  list.version = Math.max(repo.version, (Number(online?.version) || 0) + 1);
  const offer = app || online?.app;
  if (offer) list.app = offer; else delete list.app;
  return checkCatalog(list);
}

/** Byte ranges of the pieces an installer is cut into. */
export function pieces(bytes, size = PIECE_BYTES) {
  const out = [];
  for (let start = 0; start < bytes; start += size) out.push([start, Math.min(bytes, start + size)]);
  return out;
}

/** The first section of CHANGELOG.md, as upgrade notes. */
export function latestNotes(changelog) {
  const sections = String(changelog).split(/\n(?=## )/).filter((s) => s.startsWith('## '));
  return (sections[0] || '').split('\n').slice(1).join('\n').trim().slice(0, 2000);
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
  const installer = args.includes('--installer') ? args[args.indexOf('--installer') + 1] : '';
  const keyFile = join(homedir(), '.flows-keys', 'plugin-catalog-private.pem');
  if (!existsSync(keyFile)) throw new Error(`The signing key is not on this PC (${keyFile}). Publish from the PC that has it.`);
  const privateKey = crypto.createPrivateKey(readFileSync(keyFile));
  if (!verified('check', crypto.sign(null, Buffer.from('check'), privateKey).toString('base64'), PUBLIC_KEY)) throw new Error('This signing key is not the one AnythingO Studio trusts, so nothing was published.');

  const base = new URL(CATALOG_URL).origin;
  const objectUrl = (name) => `${base}/storage/v1/object/${BUCKET}/${name}`;
  const publicUrl = (name) => `${base}/storage/v1/object/public/${BUCKET}/${name}`;
  const key = dryRun ? '' : secretKey();
  const upload = async (name, body, type, cache = 60) => {
    if (dryRun) return;
    const res = await fetch(objectUrl(name), { method: 'POST', body, headers: { apikey: key, ...(/^eyJ/.test(key) ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': type, 'x-upsert': 'true', 'cache-control': `max-age=${cache}` } });
    if (!res.ok) throw new Error(`Supabase refused ${name}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  };

  const online = await fetch(CATALOG_URL).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const repo = JSON.parse(readFileSync(new URL('../src/plugin-catalog.json', import.meta.url), 'utf8'));
  let app;
  if (installer) {
    const data = readFileSync(installer);
    const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
    const parts = [];
    for (const [i, [start, end]] of pieces(data.length).entries()) {
      const name = `app/${version}/${basename(installer).replace(/[^\w.-]/g, '-')}.part${String(i).padStart(2, '0')}`;
      console.log(`Uploading ${name} (${Math.round((end - start) / 1048576)} MB)`);
      await upload(name, data.subarray(start, end), 'application/octet-stream', 31536000);
      parts.push(publicUrl(name));
    }
    app = { version, parts, sha256: crypto.createHash('sha256').update(data).digest('hex'), bytes: data.length,
      notes: latestNotes(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')) };
  }
  const list = publishedList(repo, online, app);
  const text = `${JSON.stringify(list, null, 2)}\n`;
  const signature = crypto.sign(null, Buffer.from(text), privateKey).toString('base64');
  if (!verified(text, signature, PUBLIC_KEY)) throw new Error('The signature did not check out, so nothing was published.');
  const out = join(process.cwd(), 'plugin-catalog-publish');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'plugin-catalog.json'), text);
  writeFileSync(join(out, 'plugin-catalog.json.sig'), signature);
  await upload('plugin-catalog.json.sig', signature, 'text/plain');
  await upload('plugin-catalog.json', text, 'application/json');
  console.log(`${dryRun ? 'Signed (not uploaded)' : 'Published'} plugin list version ${list.version}${list.app ? `, offering app ${list.app.version}` : ''}.`);
  if (!dryRun) console.log(`Online at ${CATALOG_URL}. Copies of AnythingO Studio pick it up the next time they open.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
}
