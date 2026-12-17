// #225: model add-ons. What may be in one (only model files, from an allowed site), and what Studio says about each
// add-on for each kind of computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADDONS, ADDON_JOBS, RECOMMEND_WORDS, addonsFor, checkAddon, checkFiles, recommend, storeFilter, storeItems, checkAddonList, downloadHopOk, mergeAddons, pictureOk, PICTURE_BASE } from '../src/model-addons.mjs';
import { createRequire } from 'node:module';
import { MODEL_PACKS } from '../src/model-catalog.mjs';
import { JOB_GPU, MAC_PICTURE_GB, fitJobs, pickGpu } from '../src/pc-check.mjs';

const byId = (id) => ADDONS.find((a) => a.id === id);
const nvidia = (totalGb, name = `NVIDIA GeForce RTX (${totalGb} GB)`) => pickGpu({ nvidia: { name, totalGb } });
const pc = (gpu, more = {}) => ({ platform: 'win32', gpu, ramGb: 32, freeBytes: 500e9, ...more });
const mac = (totalGb) => ({ platform: 'darwin', gpu: pickGpu({ apple: { name: 'Apple M3 Max', totalGb, vendor: 'apple' } }), ramGb: totalGb, freeBytes: 500e9 });

test("the models Studio uses today are the same list as before: same ids, addresses, folders, names and sizes", () => {
  const before = JSON.parse(readFileSync(new URL('./fixtures/model-packs-0.6.192.json', import.meta.url), 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(MODEL_PACKS)), before);
  assert.deepEqual(MODEL_PACKS.map((p) => p.id), ['qwen-image', 'qwen-edit', 'wan22', 'infinitetalk', 'wan-vace']);
});

test('every built-in add-on passes its own safety check and says what it needs', () => {
  assert.equal(new Set(ADDONS.map((a) => a.id)).size, ADDONS.length);
  for (const addon of ADDONS) {
    assert.deepEqual(checkAddon(addon), [], addon.id);
    assert.ok(Object.hasOwn(ADDON_JOBS, addon.job), addon.id);
    assert.ok(addon.does && addon.sample && addon.licence && addon.page, addon.id);
  }
});

test('there are lighter add-ons for small cards and one for a Mac, none called tested, none offered for download yet', () => {
  const lighter = ADDONS.filter((a) => a.lighterOf && a.needs.systems.includes('win32'));
  assert.ok(lighter.length >= 2);
  for (const addon of lighter) {
    const full = byId(addon.lighterOf);
    assert.ok(addon.files[0].bytes < full.files[0].bytes, `${addon.id} is smaller than ${full.id}`);
  }
  const forMac = ADDONS.filter((a) => a.needs.mac);
  assert.ok(forMac.length >= 1);
  assert.ok(forMac.some((a) => a.job === 'pictures'), 'a Mac has an add-on for pictures');
  assert.ok(forMac.some((a) => a.job === 'edit'), 'and one for changing a picture');
  for (const addon of forMac) for (const f of addon.files) assert.doesNotMatch(f.file, /fp8|int8/i, `${addon.id}: ${f.file} would not load on a Mac`);
  for (const addon of [...lighter, ...forMac]) {
    assert.equal(addon.tested, null, `${addon.id} has not been run by us`);
    assert.equal(addon.ready, false);
    assert.ok(!MODEL_PACKS.some((p) => p.id === addon.id));
  }
});

test('nothing is Recommended unless we ran it on that kind of card with at least that much memory', () => {
  const computers = [pc(nvidia(24)), pc(nvidia(12)), pc(nvidia(8)), pc(nvidia(4)), pc(pickGpu({ cards: [{ name: 'AMD Radeon RX 7900 XT', totalGb: 20, vendor: 'amd' }] })), mac(16), mac(64), pc(null), { platform: 'linux', gpu: nvidia(12), ramGb: 64, freeBytes: 1e12 }];
  for (const addon of ADDONS) for (const computer of computers) {
    const fit = recommend(addon, computer);
    assert.ok(Object.keys(RECOMMEND_WORDS).includes(fit.state) && fit.label === RECOMMEND_WORDS[fit.state] && fit.why.length > 10, `${addon.id}: exactly one of the four, with a reason`);
    if (fit.state === 'recommended' || fit.state === 'slower') {
      assert.ok(addon.tested, `${addon.id} is ${fit.state} but was never run by us`);
      assert.equal(computer.gpu.vendor, addon.tested.vendor);
      assert.ok(computer.gpu.totalGb >= addon.tested.gpuGb);
    }
  }
});

test('a 12 GB NVIDIA PC: the models we run are Recommended, the ones we have not run are Not tested', () => {
  const computer = pc(nvidia(12, 'NVIDIA GeForce RTX 4070'));
  for (const id of ['qwen-image', 'qwen-edit', 'wan22', 'infinitetalk']) assert.equal(recommend(byId(id), computer).state, 'recommended', id);
  assert.match(recommend(byId('wan22'), computer).why, /We ran it on a 12 GB NVIDIA card/);
  for (const id of ['wan-vace', 'wan22-q4', 'wan22-q3', 'qwen-edit-q3']) assert.equal(recommend(byId(id), computer).state, 'untested', id);
  assert.equal(recommend(byId('qwen-edit-mac'), computer).state, 'wontfit');
  assert.match(recommend(byId('qwen-edit-mac'), computer).why, /made for a Mac, not Windows/);
});

test('an 8 GB card: kept and told, not Recommended', () => {
  const fit = recommend(byId('wan22'), pc(nvidia(8)));
  assert.equal(fit.state, 'untested');
  assert.match(fit.why, /Not tested on an 8 GB card \(we ran it on 12 GB\): it may be very slow or stop part way/);
  assert.equal(recommend(byId('wan22-q3'), pc(nvidia(8))).state, 'untested');
});

test('a 4 GB card and built-in graphics: Won\'t fit, with the numbers', () => {
  const small = recommend(byId('wan22'), pc(nvidia(4)));
  assert.equal(small.state, 'wontfit');
  assert.match(small.why, /at least 6 GB of graphics memory and this card has 4 GB/);
  const builtin = recommend(byId('qwen-image'), pc(pickGpu({ cards: [{ name: 'Intel(R) UHD Graphics 770', totalGb: 1, vendor: 'intel' }] })));
  assert.equal(builtin.state, 'wontfit');
  assert.match(builtin.why, /built-in graphics only \(Intel\(R\) UHD Graphics 770\).*Use an online model/);
});

test('an AMD card: Not tested, saying what we ran it on', () => {
  const fit = recommend(byId('qwen-edit'), pc(pickGpu({ cards: [{ name: 'AMD Radeon RX 7800 XT', totalGb: 16, vendor: 'amd' }] })));
  assert.equal(fit.state, 'untested');
  assert.match(fit.why, /Not tested on AMD cards \(we ran it on a 12 GB NVIDIA card\)/);
});

test('a Mac: FP8 and INT8 models are refused, video is too slow, the Mac add-on needs enough memory', () => {
  assert.match(recommend(byId('qwen-image'), { ...mac(36), platform: 'darwin' }).why, /made for Windows and Linux, not a Mac/);
  const macEdit = byId('qwen-edit-mac');
  assert.equal(recommend(macEdit, mac(16)).state, 'wontfit');
  assert.match(recommend(macEdit, mac(16)).why, /at least 36 GB of memory and this Mac has 16 GB/);
  assert.equal(recommend(macEdit, mac(36)).state, 'untested');
  assert.match(recommend(macEdit, mac(36)).why, /not run it on a Mac yet/);
  const macVideo = { ...macEdit, id: 'x-video', job: 'video' };
  assert.match(recommend(macVideo, mac(64)).why, /Too slow on a Mac/);
  const fp8OnMac = { ...byId('qwen-edit'), needs: { ...byId('qwen-edit').needs, systems: ['darwin', 'win32'] } };
  assert.match(recommend(fp8OnMac, mac(64)).why, /a Mac can't load \(FP8 or INT8\)/);
});

test('no card could be read: Not tested here, never Won\'t fit', () => {
  for (const addon of ADDONS.filter((a) => a.needs.systems.includes('win32'))) assert.equal(recommend(addon, pc(null)).state, 'untested', addon.id);
});

test('less RAM than the run wants: Will run, slower, and it says why', () => {
  const fit = recommend(byId('wan22'), pc(nvidia(12), { ramGb: 16 }));
  assert.equal(fit.state, 'slower');
  assert.match(fit.why, /wants 32 GB of RAM and this computer has 16 GB/);
  assert.equal(recommend(byId('qwen-edit'), pc(nvidia(12), { ramGb: 16 })).state, 'recommended');
});

test('a full drive is said beside the recommendation, with the sizes', () => {
  assert.equal(recommend(byId('wan22'), pc(nvidia(12))).disk, '');
  assert.equal(recommend(byId('wan22'), pc(nvidia(12), { freeBytes: 12.9e9 })).disk, 'It needs 32 GB on the drive and 12 GB is free.');
  assert.equal(recommend(byId('wan22'), pc(nvidia(12), { freeBytes: null })).disk, '', 'unknown free space says nothing');
});

test('the list for one computer is grouped by job, best first', () => {
  const list = addonsFor(pc(nvidia(12)));
  assert.equal(list.length, ADDONS.length);
  const video = list.filter((a) => a.job === 'video').map((a) => [a.id, a.fit.state]);
  assert.deepEqual(video[0], ['wan22', 'recommended']);
  assert.ok(video.slice(1).every(([, state]) => state !== 'recommended'));
  const jobs = list.map((a) => a.job);
  assert.deepEqual(jobs, [...jobs].sort((a, b) => Object.keys(ADDON_JOBS).indexOf(a) - Object.keys(ADDON_JOBS).indexOf(b)));
});

// ---- an add-on that could harm is refused ----
const good = () => structuredClone(byId('qwen-edit'));
const withFile = (change) => { const a = good(); a.files[0] = { ...a.files[0], ...change }; return a; };
const refused = (addon, pattern) => { const wrong = checkAddon(addon); assert.ok(wrong.some((line) => pattern.test(line)), `expected ${pattern}, got ${JSON.stringify(wrong)}`); };

test('an address that is not https, not on an allowed site, or carries a sign-in is refused', () => {
  for (const url of [
    'http://huggingface.co/a/b/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf',
    'https://evil.example/a/b/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf',
    'https://huggingface.co.evil.example/a/b/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf',
    'https://user:pw@huggingface.co/a/b/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf',
    'https://huggingface.co:8443/a/b/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf',
    'file:///C:/Windows/system32/qwen-image-edit-2511-Q4_K_M.gguf',
    'not an address', '', undefined,
  ]) refused(withFile({ url }), /address must be https on an allowed site/);
  refused(withFile({ url: 'https://huggingface.co/a/b/blob/main/qwen-image-edit-2511-Q4_K_M.gguf' }), /must point at a file in a model's own page/);
});

test('a file that is not a model file is refused: no programs, no pickled models', () => {
  for (const name of ['setup.exe', 'run.bat', 'install.ps1', 'node.py', 'model.ckpt', 'model.pt', 'model.pth', 'pytorch_model.bin', 'lib.dll', 'model.safetensors.exe', 'archive.zip'])
    refused(withFile({ file: name, url: `https://huggingface.co/a/b/resolve/main/${name}` }), /only model files are allowed/);
});

test('a file name that is a path, or a folder outside ComfyUI\'s model folders, is refused', () => {
  for (const name of ['../../evil.safetensors', '..\\evil.safetensors', 'sub/evil.safetensors', 'C:\\evil.safetensors', '.hidden.safetensors', ' padded.safetensors', ''])
    refused(withFile({ file: name }), /plain name, not a path/);
  for (const folder of ['custom_nodes', '../custom_nodes', 'unet/../../x', 'C:\\Windows', '', undefined, 'input', 'user'])
    refused(withFile({ folder }), /one of ComfyUI's model folders/);
  refused(withFile({ file: 'other.gguf' }), /must be the file its address points at/);
});

test('an add-on with missing or wrong details is refused', () => {
  refused({ ...good(), id: '../x' }, /Its id must be/);
  refused({ ...good(), job: 'programs' }, /Its job must be one of/);
  refused({ ...good(), licence: '' }, /must say its licence/);
  refused({ ...good(), page: 'https://evil.example/x' }, /Its page must be/);
  refused({ ...good(), files: [] }, /has no files/);
  refused({ ...good(), needs: { systems: ['dos'], cards: ['nvidia'], gpuFloorGb: 6, ramGb: 16 } }, /which systems/);
  refused({ ...good(), needs: undefined }, /what it needs/);
  refused({ ...good(), tested: { card: 'a friend said so' } }, /tested on must name the card/);
  refused(withFile({ bytes: 0 }), /must say its size/);
  refused(withFile({ bytes: '12842830432' }), /must say its size/);
  for (const junk of [null, undefined, 'x', 42, []]) assert.ok(checkAddon(junk).length > 3);
});

test('another site is allowed only when it is named', () => {
  const a = withFile({ url: 'https://models.anythingo.in/x/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf' });
  refused(a, /allowed site/);
  assert.ok(!checkAddon(a, { hosts: ['huggingface.co', 'models.anythingo.in'] }).some((line) => /allowed site/.test(line)));
});

test('addresses elsewhere on the allowed site are refused: only a file in a model repository', () => {
  for (const url of ['https://huggingface.co/login/resolve/qwen-image-edit-2511-Q4_K_M.gguf', 'https://huggingface.co/spaces/x/y/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf',
    'https://huggingface.co/datasets/x/y/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf', 'https://huggingface.co/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf', 'https://huggingface.co/a/b/tree/resolve/qwen-image-edit-2511-Q4_K_M.gguf'])
    refused(withFile({ url }), /must point at a file in a model's own page/);
});

test('names Windows cannot write, names that are too long or disguised, and values of the wrong kind are refused', () => {
  for (const name of ['CON.safetensors', 'NUL.gguf', 'COM1.json', 'aux.txt', 'lpt9.onnx', 'model.safetensors.', 'a.safetensors:evil.exe', `${'x'.repeat(130)}.gguf`, 'gnp.exe\u202esrosnetefas.gguf'])
    refused(withFile({ file: name, url: `https://huggingface.co/a/b/resolve/main/${encodeURIComponent(name)}` }), /plain name, not a path/);
  refused(withFile({ file: ['a.gguf'] }), /plain name, not a path/);
  refused(withFile({ url: ['https://huggingface.co/a/b/resolve/main/qwen-image-edit-2511-Q4_K_M.gguf'] }), /address must be https/);
  refused(withFile({ folder: ['unet'] }), /one of ComfyUI's model folders/);
  for (const id of ['con', 'nul', 'aux', 'com1']) refused({ ...good(), id }, /Its id must be/);
  refused({ ...good(), id: ['qwen-edit'] }, /Its id must be/);
  refused({ ...good(), files: 'x' }, /has no files/);
});

test('the installer runs the same check on the files before it downloads anything', async () => {
  const { installPack } = await import('../electron/model-install.mjs');
  let fetched = 0;
  const packs = [{ id: 'x', name: 'X', files: [{ url: 'https://evil.example/a/b/resolve/main/setup.exe', folder: 'unet', file: 'setup.exe', bytes: 10 }] }];
  await assert.rejects(installPack('x', { folders: { unet: ['/nowhere'] }, packs, fileCheck: checkFiles, fetcher: async () => { fetched += 1; throw new Error('must not download'); }, freeBytes: async () => 1e12 }), /won't download this model.*allowed site/);
  assert.equal(fetched, 0);
  assert.deepEqual(checkFiles(ADDONS[0].files), []);
});

test('the recommendation agrees with the fit rule for the same card (#209, #211)', () => {
  const jobKey = { pictures: 'picture', edit: 'edit', video: 'video', talking: 'talk' };
  for (const addon of ADDONS.filter((a) => a.ready)) {
    const key = jobKey[addon.job];
    assert.ok(JOB_GPU[key], addon.id);
    assert.equal(addon.needs.gpuFloorGb, JOB_GPU[key].floor, `${addon.id} uses the same floor as the ${key} job`);
    for (const gbs of [4, 6, 8, 12, 24]) {
      const gpu = nvidia(gbs);
      const fits = fitJobs([{ key, state: 'ready' }], gpu)[0].state !== 'wontfit';
      assert.equal(recommend(addon, pc(gpu)).state !== 'wontfit', fits, `${addon.id} on ${gbs} GB`);
    }
  }
});

test('a card with no maker named is read as NVIDIA, as the fit rule does; RAM is rounded like the PC line', () => {
  assert.equal(recommend(byId('wan22'), pc({ name: 'RTX 4070', totalGb: 12 })).state, 'recommended');
  assert.equal(recommend(byId('wan22'), pc(nvidia(12), { ramGb: 31.9 })).state, 'recommended');
});

test('a Mac add-on with no memory figure of its own uses the Mac floor from the card check', () => {
  const addon = { ...byId('qwen-edit-mac'), needs: { ...byId('qwen-edit-mac').needs, macGb: undefined } };
  assert.match(recommend(addon, mac(16)).why, new RegExp(`at least ${MAC_PICTURE_GB} GB of memory`));
  assert.equal(recommend(addon, mac(MAC_PICTURE_GB)).state, 'untested');
});

test('odd input never throws and is never Recommended', () => {
  for (const [addon, computer] of [[null, {}], [byId('wan22'), null], [byId('wan22'), undefined], [{}, pc(nvidia(12))],
    [byId('wan22'), { platform: 'beos', gpu: nvidia(12) }], [byId('wan22'), pc({ name: 'x', totalGb: 0, vendor: 'nvidia' })], [byId('wan22'), pc({ name: 'x', totalGb: 12, vendor: 'matrox' })]]) {
    const fit = recommend(addon, computer);
    assert.ok(['untested', 'wontfit'].includes(fit.state), JSON.stringify(fit));
  }
  assert.doesNotThrow(() => recommend({ ...byId('wan22'), files: 'x' }, pc(nvidia(12))));
  const claimed = { ...byId('wan22'), tested: { vendor: 'nvidia', card: 'someone said so' } };
  assert.equal(recommend(claimed, pc(nvidia(6))).state, 'untested', 'a test with no memory figure does not count');
});

test('what is still to download is what the drive has to hold', () => {
  assert.equal(recommend(byId('wan22-q3'), pc(nvidia(12), { freeBytes: 20e9, missingBytes: 13.1e9 })).disk, '');
  assert.match(recommend(byId('wan22-q3'), pc(nvidia(12), { freeBytes: 20e9 })).disk, /It needs 23 GB on the drive and 20 GB is free/);
});

// #226: what the store screen shows for one computer.
const status = (id, more) => { const pack = MODEL_PACKS.find((p) => p.id === id); const bytes = pack.files.reduce((sum, f) => sum + f.bytes, 0); return { ...pack, known: true, installed: false, missingBytes: bytes, partBytes: 0, removeBytes: 0, canRemove: false, recorded: false, ...more }; };

test('the store lists every add-on once, grouped by job, best for this computer first', () => {
  const items = storeItems([], pc(nvidia(12)));
  assert.deepEqual(items.map((i) => i.id).sort(), ADDONS.map((a) => a.id).sort());
  const jobs = Object.keys(ADDON_JOBS);
  const order = ['recommended', 'slower', 'untested', 'wontfit'];
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1], b = items[i];
    assert.ok(jobs.indexOf(a.job) <= jobs.indexOf(b.job), `${a.id} before ${b.id}: jobs stay together`);
    if (a.job === b.job) assert.ok(order.indexOf(a.fit.state) <= order.indexOf(b.fit.state), `${a.id} before ${b.id}: best first`);
  }
  for (const item of items) assert.equal(item.bytes, item.files.reduce((sum, f) => sum + f.bytes, 0));
});

test('a model that is not ready is Coming soon: never installed, nothing to remove, even if the installer names it', () => {
  const fake = { id: 'wan22-q4', known: true, installed: true, missingBytes: 0, canRemove: true, removeBytes: 5, files: [] };
  const item = storeItems([fake], pc(nvidia(12))).find((i) => i.id === 'wan22-q4');
  assert.equal(item.coming, true);
  assert.equal(item.known, false);
  assert.equal(item.installed, false);
  assert.equal(item.canRemove, false);
  assert.ok(item.files.length > 0, 'its own file list is shown, not the made-up one');
  for (const one of storeItems([], pc(nvidia(12), { freeBytes: 1e9 })).filter((i) => i.coming)) assert.equal(one.fit.disk, '', `${one.id}: nothing to download, so no disk line`);
});

test('what is on the computer comes from the installer, and the disk line counts only what is left to download', () => {
  const partBytes = 3.2e9;
  const wan = status('wan22', { installed: true, missingBytes: 0, canRemove: true, removeBytes: 24e9, recorded: true });
  const qwen = status('qwen-image', { partBytes });
  const items = storeItems([wan, qwen], pc(nvidia(12), { freeBytes: 15e9 }));
  const got = (id) => items.find((i) => i.id === id);
  assert.equal(got('wan22').installed, true);
  assert.equal(got('wan22').removeBytes, 24e9);
  assert.equal(got('wan22').fit.disk, '', 'an installed model has nothing more to fit on the drive');
  assert.equal(got('qwen-image').partBytes, partBytes);
  const left = Math.ceil((qwen.missingBytes - partBytes) / 1e9);
  assert.match(got('qwen-image').fit.disk, new RegExp(`It needs ${left} GB on the drive and 15 GB is free`));
  assert.equal(got('infinitetalk').known, false, 'a model the installer said nothing about is not checked yet');
});

test('the store never throws on a missing or broken status', () => {
  for (const bad of [undefined, null, 'x', [null], [{ id: 'wan22' }]]) assert.equal(storeItems(bad, {}).length, ADDONS.length);
  assert.equal(storeItems(undefined, undefined).length, ADDONS.length);
});

test('the filters: everything, what fits this computer, what is installed', () => {
  const items = storeItems([status('wan22', { installed: true, missingBytes: 0 })], pc(nvidia(8)));
  assert.equal(storeFilter(items, 'all').length, items.length);
  const fits = storeFilter(items, 'fits');
  assert.ok(fits.length > 0 && fits.length < items.length);
  assert.ok(fits.every((i) => i.fit.state !== 'wontfit'));
  assert.deepEqual(storeFilter(items, 'installed').map((i) => i.id), ['wan22']);
  assert.equal(storeFilter(items, 'something else').length, items.length);
});

test('every add-on says when its files were last checked', () => {
  for (const addon of ADDONS) assert.match(addon.checked, /^2026-\d\d-\d\d$/, addon.id);
});

// #227: add-ons from our list online.
const SHA = 'ab'.repeat(32);
const online = (id = 'wan22-5b', more = {}) => ({ id, name: 'Wan 2.2 small', job: 'video', does: 'Short videos', makes: ['video'], licence: 'Apache 2.0', page: 'https://huggingface.co/QuantStack/Wan2.2-TI2V-5B-GGUF',
  needs: { systems: ['win32', 'linux'], cards: ['nvidia'], gpuFloorGb: 6, ramGb: 16 }, tested: null,
  files: [{ file: 'Wan2.2-TI2V-5B-Q4_K_M.gguf', folder: 'unet', bytes: 3433116000, sha256: SHA, url: 'https://huggingface.co/QuantStack/Wan2.2-TI2V-5B-GGUF/resolve/main/Wan2.2-TI2V-5B-Q4_K_M.gguf' }], ...more });
const listOf = (...addons) => ({ format: 1, version: 3, addons });

test('a good add-on from the list online is taken, marked online and not ready', () => {
  const got = checkAddonList(listOf(online('wan22-5b', { ready: true, checked: '2026-11-17' })));
  assert.equal(got.version, 3);
  assert.deepEqual(got.refused, []);
  assert.equal(got.addons.length, 1);
  assert.equal(got.addons[0].online, true);
  assert.equal(got.addons[0].ready, false, 'a list cannot make a model downloadable by saying ready');
  const shown = storeItems([], pc(nvidia(12)), mergeAddons(ADDONS, got.addons));
  assert.equal(shown.length, ADDONS.length + 1);
  assert.equal(shown.find((i) => i.id === 'wan22-5b').coming, true);
});

test('an add-on from online is refused, with the reason, and the rest of the list is kept', () => {
  const noSha = online('no-sha'); delete noSha.files[0].sha256;
  const cases = [
    [noSha, /SHA-256/],
    [online('bad-sha', { files: [{ ...online().files[0], sha256: 'XYZ' }] }), /SHA-256/],
    [online('wan22'), /comes with AnythingO Studio/],
    [online('other-site', { files: [{ ...online().files[0], url: 'https://example.com/a/b/resolve/main/Wan2.2-TI2V-5B-Q4_K_M.gguf' }] }), /allowed site/],
    [online('a-program', { files: [{ ...online().files[0], file: 'run.exe', url: 'https://huggingface.co/a/b/resolve/main/run.exe' }] }), /only model files/],
    [online('a-pickle', { files: [{ ...online().files[0], file: 'm.ckpt', url: 'https://huggingface.co/a/b/resolve/main/m.ckpt' }] }), /only model files/],
    [online('odd-folder', { files: [{ ...online().files[0], folder: 'custom_nodes' }] }), /model folders/],
    [online('node-elsewhere', { nodes: [{ name: 'Some node', page: 'https://example.com/node' }] }), /node/],
    [online('node-install', { nodes: [{ name: 'x', page: 'https://github.com/a/b', install: 'pip install x' }, ...Array(10).fill({ name: 'y', page: 'https://github.com/a/b' })] }), /node/],
    [online('does-object', { does: { a: 1 } }), /what it does/],
    [online('does-missing', { does: undefined }), /what it does/],
    [online('testing-object', { testing: {} }), /testing note/],
    [online('node-download', { nodes: [{ name: 'x', page: 'https://github.com/a/b/releases/download/v1/x.exe' }] }), /node/],
    [online('picture-elsewhere', { picture: { url: 'https://example.com/p.png', kind: 'sample' } }), /picture/],
    [online('picture-claim', { picture: { url: `${PICTURE_BASE}p.png`, kind: 'real' } }), /picture/],
  ];
  for (const [addon, why] of cases) {
    const got = checkAddonList(listOf(addon, online('good-one')));
    assert.deepEqual(got.addons.map((a) => a.id), ['good-one'], addon.id);
    assert.equal(got.refused.length, 1, addon.id);
    assert.match(got.refused[0].why, why, addon.id);
  }
  const twice = checkAddonList(listOf(online('same'), online('same')));
  assert.equal(twice.addons.length, 1);
  assert.match(twice.refused[0].why, /used twice/);
});

test('a list in the wrong form is refused whole', () => {
  for (const bad of [null, 'x', [], {}, { format: 2, version: 1, addons: [] }, { format: 1, version: 0, addons: [] }, { format: 1, version: 1.5, addons: [] }, { format: 1, version: 1, addons: {} }, { format: 1, version: 1, addons: Array(201).fill(online()) }]) {
    assert.throws(() => checkAddonList(bad), /wrong form/);
  }
});

test('mergeAddons keeps the models that come with Studio and adds only checked online ones', () => {
  assert.equal(mergeAddons(ADDONS, undefined).length, ADDONS.length);
  assert.equal(mergeAddons(ADDONS, [null, { id: 'x' }, { id: 'wan22', online: true }]).length, ADDONS.length, 'unchecked or clashing entries are left out');
  assert.equal(mergeAddons(ADDONS, [{ id: 'new-one', online: true }]).length, ADDONS.length + 1);
});

test('a node an add-on needs is only a name and a github page', () => {
  assert.deepEqual(checkAddon(online('with-node', { nodes: [{ name: 'ComfyUI-GGUF', page: 'https://github.com/city96/ComfyUI-GGUF' }] }), { needSha: true }), []);
});

test('a download may be sent on only to the site\'s own file servers, over https', () => {
  for (const good of ['https://huggingface.co/a/b/resolve/main/f.gguf', 'https://cdn-lfs.hf.co/repos/ab/cd/x', 'https://cdn-lfs-us-1.hf.co/x', 'https://cas-bridge.xethub.hf.co/x', 'https://cdn-lfs.huggingface.co/x']) assert.equal(downloadHopOk(good), true, good);
  for (const bad of ['http://huggingface.co/x', 'https://huggingface.co.evil.example/x', 'https://evilhf.co/x', 'https://hf.co.example/x', 'https://user:pw@huggingface.co/x', 'https://huggingface.co:8443/x', 'https://example.com/x', 'file:///c:/x', '', null, 'not an address']) assert.equal(downloadHopOk(bad), false, String(bad));
});

test('store pictures come only from our own pictures folder, and the two copies of the rule agree', () => {
  const cjs = createRequire(import.meta.url)('../electron/plugin-catalog.cjs');
  assert.equal(cjs.PICTURE_BASE, PICTURE_BASE);
  const cases = [{ url: `${PICTURE_BASE}wan22.webp`, kind: 'sample' }, { url: `${PICTURE_BASE}wan22.png`, kind: 'illustration' }, { url: `${PICTURE_BASE}wan.webp`, kind: 'logo' }, { url: `${PICTURE_BASE}wan22.svg`, kind: 'sample' }, { url: `${PICTURE_BASE}a/b.png`, kind: 'sample' },
    { url: `${PICTURE_BASE}..%2Fb.png`, kind: 'sample' }, { url: `${PICTURE_BASE}b.png?x=1`, kind: 'sample' }, { url: `${PICTURE_BASE}b.png`, kind: 'photo' }, { url: PICTURE_BASE.replace('https', 'http') + 'b.png', kind: 'sample' },
    { url: 'https://example.com/b.png', kind: 'sample' }, { url: 5, kind: 'sample' }, null, 'x', []];
  assert.deepEqual(cases.map((c) => pictureOk(c)), [true, true, true, false, false, false, false, false, false, false, false, false, false, false]);
  for (const c of cases) assert.equal(cjs.pictureOk(c), pictureOk(c), JSON.stringify(c));
});

test('only the fields Studio knows come through from a list online, each as the right kind of value', () => {
  const sneaky = online('sneaky', { ready: true, online: false, coming: false, installed: true, known: true, fit: { state: 'recommended' }, lighterOf: { a: 1 }, extra: '<script>', makes: ['video', 5, {}],
    nodes: [{ name: 'ComfyUI-GGUF', page: 'https://github.com/city96/ComfyUI-GGUF', install: 'pip install x' }], files: [{ ...online().files[0], run: 'x' }] });
  const [got] = checkAddonList(listOf(sneaky)).addons;
  assert.deepEqual(Object.keys(got).sort(), ['checked', 'does', 'files', 'id', 'job', 'licence', 'makes', 'name', 'needs', 'nodes', 'online', 'page', 'ready', 'tested'].sort());
  assert.equal(got.ready, false);
  assert.equal(got.online, true);
  assert.deepEqual(got.makes, ['video']);
  assert.deepEqual(got.nodes, [{ name: 'ComfyUI-GGUF', page: 'https://github.com/city96/ComfyUI-GGUF' }]);
  assert.deepEqual(Object.keys(got.files[0]).sort(), ['bytes', 'file', 'folder', 'sha256', 'url']);
  for (const item of storeItems([], pc(nvidia(12)), mergeAddons(ADDONS, [got]))) { assert.equal(typeof item.does, 'string'); assert.equal(typeof item.name, 'string'); }
});
