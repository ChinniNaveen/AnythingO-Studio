// Signs the list of local models that Studio reads from online (#227). Run on the PC that holds the signing key:
//   node tools/sign-model-list.mjs <model-addons.json>
// It checks every add-on the way Studio will (allowed site, model files only, a SHA-256 for each file), refuses to sign
// when any add-on would be refused, and writes model-addons.json and model-addons.json.sig into model-list-publish/.
// Upload both to the "flows" bucket, beside the plugin list. Pictures go in the bucket's pictures/ folder.
// The private key is ~/.flows-keys/plugin-catalog-private.pem (the same key as the plugin list). Never commit it.
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkAddonList } from '../src/model-addons.mjs';

/** The text to publish and its signature. Throws, naming each add-on, when one would be refused. */
export function signedModelList(text, privateKey) {
  const { addons, refused } = checkAddonList(JSON.parse(text));
  if (refused.length) throw new Error(`Not signed. Fix these first:\n${refused.map((r) => `- ${r.id}: ${r.why}`).join('\n')}`);
  return { text, signature: crypto.sign(null, Buffer.from(text), privateKey).toString('base64'), count: addons.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const source = process.argv[2];
  const keyFile = join(homedir(), '.flows-keys', 'plugin-catalog-private.pem');
  if (!source || !existsSync(source)) { console.error('Give the list to sign: node tools/sign-model-list.mjs <model-addons.json>'); process.exit(1); }
  if (!existsSync(keyFile)) { console.error(`The signing key is not at ${keyFile}. It is the same key as the plugin list.`); process.exit(1); }
  try {
    const { text, signature, count } = signedModelList(readFileSync(source, 'utf8'), crypto.createPrivateKey(readFileSync(keyFile)));
    const out = join(process.cwd(), 'model-list-publish');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'model-addons.json'), text);
    writeFileSync(join(out, 'model-addons.json.sig'), signature);
    console.log(`Signed ${count} models into ${out}. Upload both files to the flows bucket.`);
  } catch (error) { console.error(error.message); process.exit(1); }
}
