// #226 (release gate): no model downloads before the person accepts its licence; the yes is kept with the words shown.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accepted, licenceGate } from '../electron/model-licence.mjs';
import { installPack } from '../electron/model-install.mjs';

const temp = () => mkdtemp(join(tmpdir(), 'licence-'));
const pack = { id: 'p', name: 'Model P', licence: 'Apache 2.0', files: [{ url: 'https://example.com/p.gguf', folder: 'unet', file: 'have.gguf', bytes: 1 }] };

test('no yes, no download: the gate says what to do in plain words', async () => {
  const file = join(await temp(), 'model-licences.json');
  await assert.rejects(licenceGate(file, pack, {}), /Read the licence of Model P and press I accept/);
  await assert.rejects(licenceGate(file, pack, { accept: true, licence: 'another text' }), /press I accept/);
  await assert.rejects(licenceGate(file, pack, { accept: 'yes', licence: 'Apache 2.0' }), /press I accept/);
  assert.equal(await accepted(file, 'p', 'Apache 2.0'), false);
});

test('the yes is kept with the date and the words; a changed licence is asked again; a broken file asks again', async () => {
  const file = join(await temp(), 'model-licences.json');
  assert.equal(await licenceGate(file, pack, { accept: true, licence: 'Apache 2.0' }), 'accepted');
  const kept = JSON.parse(await readFile(file, 'utf8')).p;
  assert.equal(kept.licence, 'Apache 2.0');
  assert.match(kept.at, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(await licenceGate(file, pack), 'kept');
  await assert.rejects(licenceGate(file, { ...pack, licence: 'Personal use only' }), /press I accept/);
  await writeFile(file, 'not json');
  assert.equal(await accepted(file, 'p', 'Apache 2.0'), false);
});

test('Install refuses before anything is fetched without the yes, and goes on with it', async () => {
  const dir = await temp();
  await writeFile(join(dir, 'have.gguf'), 'x');
  const licenceFile = join(dir, 'model-licences.json');
  let fetched = 0;
  const fetcher = async () => { fetched += 1; throw new Error('must not fetch'); };
  const tools = { folders: { unet: [dir] }, packs: [pack], fetcher, freeBytes: async () => 1e12, licenceFile };
  await assert.rejects(installPack('p', tools), /press I accept/);
  assert.equal(fetched, 0);
  await installPack('p', { ...tools, licenceAnswer: { accept: true, licence: 'Apache 2.0' } });
  assert.equal(await accepted(licenceFile, 'p', 'Apache 2.0'), true);
  assert.equal(fetched, 0, 'the file was already here, so nothing was fetched');
});

test('the store keeps which licences were accepted, from the status the main process gives', async () => {
  const { storeItems } = await import('../src/model-addons.mjs');
  const items = storeItems([{ id: 'wan22', known: true, installed: false, missingBytes: 1, licenceAccepted: true }, { id: 'qwen-edit', known: true, installed: false, missingBytes: 1 }], {});
  assert.equal(items.find((i) => i.id === 'wan22').licenceAccepted, true);
  assert.equal(items.find((i) => i.id === 'qwen-edit').licenceAccepted, false);
});
