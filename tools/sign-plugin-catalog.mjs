// Signs the plugin list for the backend. Run this after changing src/plugin-catalog.json, then upload the two files it makes.
// The private key stays on this PC, outside the repo, and must never be committed or shared.
//   node tools/sign-plugin-catalog.mjs
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const { checkCatalog } = createRequire(import.meta.url)('../electron/plugin-catalog.cjs');
const keyDir = join(homedir(), '.flows-keys');
const keyFile = join(keyDir, 'plugin-catalog-private.pem');
if (!existsSync(keyFile)) {
  mkdirSync(keyDir, { recursive: true });
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  console.log(`New signing key made at ${keyFile}. Back it up somewhere safe: without it, the list can't be updated.`);
}
const privateKey = crypto.createPrivateKey(readFileSync(keyFile));
const text = readFileSync(new URL('../src/plugin-catalog.json', import.meta.url), 'utf8');
checkCatalog(JSON.parse(text));
const out = join(process.cwd(), 'plugin-catalog-publish');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'plugin-catalog.json'), text);
writeFileSync(join(out, 'plugin-catalog.json.sig'), crypto.sign(null, Buffer.from(text), privateKey).toString('base64'));
console.log(`Signed version ${JSON.parse(text).version} into ${out}`);
console.log('Public key for electron/plugin-catalog.cjs:');
console.log(crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }));
