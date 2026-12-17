// #211: the card check for every computer. NVIDIA is read as before (#209); these cover what was not seen at all: AMD and
// Intel cards on Windows and Linux, built-in graphics, and Apple chips, and what each means for the local jobs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appleChip, fitJobs, JOB_GPU, linuxCards, MAC_PICTURE_GB, parseGpu, parseWinCards, pcLine, pickGpu } from '../src/pc-check.mjs';
import { autoPick, jobStates } from '../src/model-profiles.mjs';

const GB = 1024 ** 3;
const GPU_JOBS = ['picture', 'edit', 'video', 'talk'];
const OTHER_JOBS = ['writer', 'design', 'speak', 'finish'];
const jobs = () => [...GPU_JOBS, ...OTHER_JOBS].map((key) => ({ key, job: key, model: key, state: 'ready', detail: '' }));
const by = (list) => Object.fromEntries(list.map((j) => [j.key, j]));
const win = (cards) => JSON.stringify(cards);

test('Windows: cards are read from the registry list with their full memory, whatever the maker', () => {
  const amd = parseWinCards(win([{ name: 'AMD Radeon RX 7800 XT', bytes: String(16 * GB) }, { name: 'AMD Radeon(TM) Graphics', bytes: String(512 * 1024 * 1024) }]));
  assert.deepEqual(amd[0], { name: 'AMD Radeon RX 7800 XT', totalGb: 16, vendor: 'amd' });
  assert.equal(amd[1].vendor, 'amd'); assert.equal(amd[1].totalGb, 1);
  assert.deepEqual(parseWinCards(win({ name: 'Intel(R) Arc(TM) A770 Graphics', bytes: String(16 * GB) })), [{ name: 'Intel(R) Arc(TM) A770 Graphics', totalGb: 16, vendor: 'intel' }]);
  // Windows PowerShell 5.1 can wrap a list as { value: [...], Count }.
  assert.equal(parseWinCards(JSON.stringify({ value: [{ name: 'NVIDIA GeForce RTX 4070', bytes: String(12 * GB) }], Count: 1 }))[0].vendor, 'nvidia');
  // Remote-desktop and basic display drivers are not cards.
  assert.deepEqual(parseWinCards(win([{ name: 'Microsoft Basic Display Adapter', bytes: '' }, { name: 'Parsec Virtual Display Adapter', bytes: '0' }, { name: 'Microsoft Remote Display Adapter', bytes: '' }])), []);
  for (const bad of ['', 'garbage', 'null', '[]', '{}']) assert.deepEqual(parseWinCards(bad), [], bad);
});

test('Linux: cards are read from the vendor number and the card\'s own memory', () => {
  assert.deepEqual(linuxCards([{ vendor: '0x1002', vramBytes: String(12 * GB) }]), [{ name: 'AMD Radeon graphics', totalGb: 12, vendor: 'amd', generic: true }]);
  assert.deepEqual(linuxCards([{ vendor: '0x8086\n', vramBytes: '' }]), [{ name: 'Intel graphics', totalGb: 0, vendor: 'intel', generic: true }]);
  assert.equal(linuxCards([{ vendor: '0x10de', vramBytes: '' }])[0].vendor, 'nvidia');
  assert.deepEqual(linuxCards([{ vendor: '0x1234', vramBytes: '1' }, null]), []);
  assert.deepEqual(linuxCards(undefined), []);
});

test('Mac: an Apple chip is the card, and its memory is the computer\'s memory', () => {
  assert.deepEqual(appleChip('Apple M3 Pro\n', 36 * GB), { name: 'Apple M3 Pro', totalGb: 36, vendor: 'apple', shared: true });
  assert.equal(appleChip('Apple M1', 16 * GB).totalGb, 16);
  assert.equal(appleChip('Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz', 16 * GB), null);
  assert.equal(appleChip('', 16 * GB), null);
  for (const bad of [0, NaN, undefined]) assert.equal(appleChip('Apple M2', bad), null);
});

test('which card counts: NVIDIA first, then the Apple chip, then the biggest real card; small or non-Arc Intel is built-in', () => {
  const nvidia = parseGpu('NVIDIA GeForce RTX 4070, 12282, 1024');
  assert.deepEqual(pickGpu({ nvidia, cards: parseWinCards(win([{ name: 'Intel(R) UHD Graphics 770', bytes: String(1 * GB) }])) }), { ...nvidia, vendor: 'nvidia' });
  assert.equal(pickGpu({ apple: appleChip('Apple M2', 24 * GB) }).vendor, 'apple');
  const two = pickGpu({ cards: parseWinCards(win([{ name: 'AMD Radeon(TM) Graphics', bytes: String(2 * GB) }, { name: 'AMD Radeon RX 7600', bytes: String(8 * GB) }])) });
  assert.deepEqual(two, { name: 'AMD Radeon RX 7600', totalGb: 8, vendor: 'amd' });
  assert.equal(pickGpu({ cards: parseWinCards(win([{ name: 'Intel(R) Arc(TM) B580 Graphics', bytes: String(12 * GB) }])) }).vendor, 'intel');
  // Built-in graphics: Intel that is not Arc whatever it reports, and any card with under 4 GB of its own.
  assert.deepEqual(pickGpu({ cards: parseWinCards(win([{ name: 'Intel(R) Iris(R) Xe Graphics', bytes: String(8 * GB) }])) }), { name: 'Intel(R) Iris(R) Xe Graphics', totalGb: 0, vendor: 'builtin' });
  assert.equal(pickGpu({ cards: parseWinCards(win([{ name: 'AMD Radeon(TM) Graphics', bytes: String(512 * 1024 * 1024) }])) }).vendor, 'builtin');
  assert.equal(pickGpu({ cards: linuxCards([{ vendor: '0x8086', vramBytes: String(2 * GB) }]) }).vendor, 'builtin');
  // Linux gives no model name, so an Intel card with real memory of its own is kept as an Intel card (an Arc).
  assert.deepEqual(pickGpu({ cards: linuxCards([{ vendor: '0x8086', vramBytes: String(16 * GB) }]) }), { name: 'Intel graphics', totalGb: 16, vendor: 'intel' });
  // A card whose memory could not be read is not called built-in: null, nothing hidden. (An NVIDIA card on Linux when
  // nvidia-smi is not found; a Windows driver without the registry value; Intel on Linux, whose driver has no such file.)
  assert.equal(pickGpu({ cards: linuxCards([{ vendor: '0x10de', vramBytes: '' }]) }), null);
  assert.equal(pickGpu({ cards: linuxCards([{ vendor: '0x8086', vramBytes: '' }]) }), null);
  assert.equal(pickGpu({ cards: parseWinCards(win([{ name: 'NVIDIA GeForce RTX 4070', bytes: '' }])) }), null);
  assert.equal(pickGpu({ cards: parseWinCards(win([{ name: 'AMD Radeon RX 7800 XT', bytes: '0 0 0 0 4 0 0 0' }])) }), null);
  assert.equal(pickGpu({ cards: parseWinCards(win([{ name: 'Intel(R) UHD Graphics 770', bytes: String(GB) }, { name: 'NVIDIA GeForce RTX 4070', bytes: '' }])) }), null);
  for (const gpu of [null, pickGpu({ cards: linuxCards([{ vendor: '0x10de', vramBytes: '' }]) })]) assert.deepEqual(fitJobs(jobs(), gpu), jobs());
  // Nothing readable at all: null, so nothing is hidden (the #209 rule).
  for (const nothing of [{}, { cards: [] }, { nvidia: null, cards: [], apple: null }, undefined]) assert.equal(pickGpu(nothing), null);
});

test('AMD and Intel cards: kept and marked not tested; below the floor they won\'t fit, like any card', () => {
  for (const [vendor, word] of [['amd', 'AMD'], ['intel', 'Intel']]) {
    const got = by(fitJobs(jobs(), { name: 'Card', totalGb: 16, vendor }));
    for (const key of GPU_JOBS) { assert.equal(got[key].state, 'ready', key); assert.match(got[key].fit, new RegExp(`Not tested on ${word} cards`)); }
    for (const key of OTHER_JOBS) assert.deepEqual(got[key], by(jobs())[key]);
    const small = by(fitJobs(jobs(), { name: 'Card', totalGb: 4, vendor }));
    for (const key of GPU_JOBS) { assert.equal(small[key].state, 'wontfit'); assert.match(small[key].detail, new RegExp(`at least ${JOB_GPU[key].floor} GB`)); }
  }
});

test('Mac: video and talking shots are too slow and go online; pictures stay, with what to expect', () => {
  const big = by(fitJobs(jobs(), appleChip('Apple M3 Max', 64 * GB)));
  for (const key of ['video', 'talk']) {
    assert.equal(big[key].state, 'wontfit', key);
    assert.equal(big[key].word, 'Too slow on this Mac');
    assert.match(big[key].detail, /about 80 minutes on an M1 Max/);
    assert.match(big[key].detail, /online model or a rented GPU/);
  }
  for (const key of ['picture', 'edit']) {
    assert.equal(big[key].state, 'ready', key);
    assert.match(big[key].fit, /Not tested on a Mac/);
    assert.match(big[key].fit, /GGUF or FP16/);
  }
  for (const key of OTHER_JOBS) assert.deepEqual(big[key], by(jobs())[key]);
  // At the picture floor it stays; below it, it won't fit and says the numbers in Mac words.
  assert.equal(by(fitJobs(jobs(), appleChip('Apple M2', MAC_PICTURE_GB * GB))).picture.state, 'ready');
  const small = by(fitJobs(jobs(), appleChip('Apple M1', 16 * GB)));
  for (const key of ['picture', 'edit']) {
    assert.equal(small[key].state, 'wontfit');
    assert.match(small[key].detail, new RegExp(`Won't fit this Mac: it needs at least ${MAC_PICTURE_GB} GB of memory and this Mac has 16 GB`));
  }
});

test('built-in graphics only: every graphics job won\'t fit, with the reason, and Auto goes online', () => {
  const gpu = pickGpu({ cards: parseWinCards(win([{ name: 'Intel(R) UHD Graphics 620', bytes: String(1 * GB) }])) });
  const got = fitJobs(jobs(), gpu);
  for (const key of GPU_JOBS) {
    assert.equal(by(got)[key].state, 'wontfit', key);
    assert.match(by(got)[key].detail, /built-in graphics only \(Intel\(R\) UHD Graphics 620\)/);
  }
  for (const key of OTHER_JOBS) assert.deepEqual(by(got)[key], by(jobs())[key]);
  const pick = autoPick('video', { jobs: jobStates({ jobs: got }), account: true, allowPaid: true });
  assert.equal(pick.paid, true); assert.match(pick.id, /^flows-online/);
});

test('the PC line says what was found, for every kind of computer', () => {
  assert.equal(pcLine({ gpu: { name: 'AMD Radeon RX 7800 XT', totalGb: 16, vendor: 'amd' }, totalBytes: 32 * GB }),
    'This PC: AMD Radeon RX 7800 XT with 16 GB of graphics memory, and 32 GB of RAM. Studio is not tested on AMD cards yet.');
  assert.match(pcLine({ gpu: { name: 'Intel(R) Arc(TM) A770 Graphics', totalGb: 16, vendor: 'intel' }, totalBytes: 32 * GB }), /not tested on Intel cards yet/);
  assert.equal(pcLine({ gpu: appleChip('Apple M3 Pro', 36 * GB), totalBytes: 36 * GB }),
    'This Mac: Apple M3 Pro with 36 GB of memory, shared with graphics. Pictures can be made here; video is made online or on a rented GPU.');
  assert.equal(pcLine({ gpu: { name: 'Intel(R) UHD Graphics 620', totalGb: 0, vendor: 'builtin' }, totalBytes: 8 * GB }),
    'This PC: 8 GB of RAM. Built-in graphics only (Intel(R) UHD Graphics 620), so pictures and video are made with the online models.');
  assert.equal(pcLine({ gpu: null, totalBytes: 16 * GB }), "This PC: 16 GB of RAM. No graphics card could be read, so no model is hidden. If the models on this PC don't start, use the online models.");
  // Unchanged from #209: an NVIDIA card.
  assert.equal(pcLine({ gpu: { name: 'NVIDIA GeForce RTX 4070', totalGb: 12, vendor: 'nvidia' }, totalBytes: 32 * GB }), 'This PC: NVIDIA GeForce RTX 4070 with 12 GB of graphics memory, and 32 GB of RAM.');
});
