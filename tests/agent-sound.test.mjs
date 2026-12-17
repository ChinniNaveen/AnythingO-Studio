// Build order item 2 (Naveen, 19 Nov 2026): narration and music for agents, and any narrator from a voice sample.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { rm, unlink, writeFile } from 'node:fs/promises';
import { createSoundAgent, soundCost, spendCheck } from '../electron/agent-sound.mjs';
import { addNarrator, readNarrators, tagNarrator } from '../electron/narrate.mjs';
import { readLibrary, addLibraryItem } from '../electron/sound-studio.mjs';
import { SOUND_TOOLS, TOOLS, ASKS_FIRST } from '../integrations/agent-plugin/server/tools.mjs';

const settle = () => new Promise((r) => setTimeout(r, 20));
async function waitForJob(agent, job, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let status = await agent.run('sound_status', job ? { job } : {});
  while (status.state === 'running' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 15));
    status = await agent.run('sound_status', job ? { job } : {});
  }
  return status;
}

/** A sound agent over a real temp folder, with makers that write small files instead of using a graphics card. */
async function rig(over = {}) {
  const folder = await mkdtemp(path.join(tmpdir(), 'studio-sound-agent-'));
  let slot = null;
  const made = [];
  const env = {
    folder: async () => folder,
    makers: {
      readLibrary, readNarrators, addNarrator, tagNarrator,
      narrate: async (at, input, tools) => { made.push(['narrate', input]); tools.onProgress('Speaking 2 sentences…'); if (over.slow) await over.slow(tools); const file = path.join(at, 'narration-v001.mp3'); await writeFile(file, 'mp3'); const item = { id: 'v1', kind: 'voice', name: input.name || 'narration', file, seconds: 12.4, model: `narration:${input.narrator}:${input.lang}` }; await addLibraryItem(at, item); return { item }; },
      makeSound: async (at, input) => { made.push(['sound', input]); const file = path.join(at, `${input.kind}-v001.mp3`); await writeFile(file, 'mp3'); const item = { id: 'm1', kind: input.kind, name: input.name || input.kind, file, seconds: 30, model: input.choice }; await addLibraryItem(at, item); return { item }; },
    },
    tools: async (job) => ({ ffmpeg: async (args) => { await writeFile(args.at(-1), 'wav'); }, seconds: async () => over.sampleSeconds ?? 8, job }),
    claim: (job) => { if (slot) throw new Error('A sound is already being made in Studio.'); slot = job; },
    release: (job) => { if (slot === job) slot = null; },
    check: async (kind, choice) => { made.push(['check', kind, choice]); if (over.notSetUp === kind) throw new Error('Not started. Set the program that runs Maya 2 in Settings, Tools.'); },
    refresh: () => made.push(['refresh']),
    progress: (text) => made.push(['progress', text]),
    film: async () => over.film ?? null,
  };
  const agent = createSoundAgent(env);
  return { folder, agent, made, slot: () => slot, done: () => rm(folder, { recursive: true, force: true }) };
}

test('add_narrator saves any voice sample as a narrator, and narrate speaks a script in it as a job', async () => {
  const r = await rig();
  try {
    const sample = path.join(r.folder, 'S12 sample.wav'); await writeFile(sample, 'x');
    const saved = await r.agent.run('add_narrator', { name: 'S12', gender: 'man', sample, sample_words: 'The night was quiet when the lights went out.' });
    assert.deepEqual([saved.saved, saved.narrator], [true, 'S12']);
    assert.match(saved.note, /narrate with narrator "S12"/);
    const listed = await r.agent.run('sound_list');
    assert.deepEqual(listed.narrators, [{ name: 'S12', gender: 'man', voice: 'man', age: '', tones: [], suits: [], languages: [], clips: 'calm', reads_telugu_itself: false }]); // no tags given: none
    assert.ok(listed.voices.some((v) => v.voice === 'chatterbox:local:default'));
    assert.ok(listed.music_makers.some((m) => m.model === 'ace-step:local'));
    const started = await r.agent.run('narrate', { narrator: 's12', script: 'Hello there. This is a test.' }); // any case finds the name
    assert.equal(started.state, 'running');
    assert.match(started.note, /sound_status.*cut_edit/);
    const status = await waitForJob(r.agent, started.job);
    assert.equal(status.state, 'done', `narrate job did not finish cleanly: state=${status.state}, error=${status.error || ''}`);
    assert.equal(typeof status.file, 'string', `missing narrate output file: ${JSON.stringify(status)}`);
    assert.deepEqual([status.state, status.seconds, path.basename(status.file)], ['done', 12.4, 'narration-v001.mp3']);
    assert.equal(r.made.find(([k]) => k === 'narrate')[1].narrator, 'S12');
    assert.ok(r.made.some(([k, t]) => k === 'progress' && /Speaking 2 sentences/.test(t))); // the Sound page shows the step
    assert.ok(r.made.some(([k]) => k === 'refresh'));
    assert.equal(r.slot(), null); // the one sound slot is free again
    // It is on the Sound page's list too.
    assert.equal((await r.agent.run('sound_list')).made[0].file, status.file);
  } finally { await r.done(); }
});

test('a narrator sample that is too short, a missing narrator and an empty script are refused in words', async () => {
  const r = await rig({ sampleSeconds: 2 });
  try {
    const sample = path.join(r.folder, 'short.wav'); await writeFile(sample, 'x');
    await assert.rejects(r.agent.run('add_narrator', { name: 'Tiny', gender: 'woman', sample, sample_words: 'Hi.' }), /2 s long\. Use 5 to 15 seconds/);
    await assert.rejects(r.agent.run('add_narrator', { name: 'NoWords', gender: 'woman', sample }), /exact words/);
    await assert.rejects(r.agent.run('add_narrator', { name: 'Gone', gender: 'man', sample: path.join(r.folder, 'nope.wav'), sample_words: 'x' }), /was not found/);
    await assert.rejects(r.agent.run('narrate', { narrator: 'Nobody', script: 'Hi.' }), /No narrator is saved yet\. add_narrator/);
    await assert.rejects(r.agent.run('make_music', { prompt: '' }), /Describe the music/);
    await assert.rejects(r.agent.run('make_music', { prompt: 'drums', seconds: 900 }), /seconds is 10 to 240/);
    await assert.rejects(r.agent.run('make_voice', { text: '  ' }), /words to speak/);
    await assert.rejects(r.agent.run('make_voice', { text: 'hi', voice: 'nonsense' }), /company:model:voice/);
    await assert.rejects(r.agent.run('sound_status', {}), /No narration or music has been started/);
  } finally { await r.done(); }
});

test('a maker on this PC that is not set up is refused before anything starts (no silent failure)', async () => {
  const r = await rig({ notSetUp: 'narration' });
  try {
    const sample = path.join(r.folder, 'v.wav'); await writeFile(sample, 'x');
    await r.agent.run('add_narrator', { name: 'Calm', gender: 'woman', sample, sample_words: 'Words.' });
    await assert.rejects(r.agent.run('narrate', { narrator: 'Calm', script: 'One.' }), /Not started\. Set the program that runs Maya 2/);
    assert.equal(r.made.filter(([k]) => k === 'narrate').length, 0);
    assert.equal(r.slot(), null);
    const musicJob = await r.agent.run('make_music', { prompt: 'strings' });
    const musicStatus = await waitForJob(r.agent, musicJob.job);
    assert.equal(musicStatus.state, 'done', `make_music failed: state=${musicStatus.state}, error=${musicStatus.error || ''}`);
    assert.deepEqual(r.made.find(([k, kind]) => k === 'check' && kind === 'music'), ['check', 'music', 'ace-step:local']);
  } finally { await r.done(); }
});

test('free makers on this PC need no money; online ones need allow_spend_usd that covers the likely cost', async () => {
  assert.deepEqual(soundCost('music', 'ace-step:local', 'x', 30), { usd: 0, where: 'this PC', provider: 'ace-step' });
  assert.equal(soundCost('music', 'elevenlabs:music_v1', 'x', 30).usd, 1);
  assert.doesNotThrow(() => spendCheck({ usd: 0 }, undefined));
  assert.throws(() => spendCheck({ usd: 1, provider: 'elevenlabs' }, 0.5), /about \$1\.00.*Ask the person, then pass allow_spend_usd/);
  const r = await rig();
  try {
    await assert.rejects(r.agent.run('make_music', { prompt: 'warm strings', model: 'elevenlabs:music_v1' }), /Not started\. This is made online by elevenlabs/);
    assert.equal(r.made.filter(([k]) => k === 'sound').length, 0);
    const free = await r.agent.run('make_music', { prompt: 'warm strings, slow build', seconds: 45 });
    const freeStatus = await waitForJob(r.agent, free.job);
    assert.equal(freeStatus.state, 'done', `free make_music failed: state=${freeStatus.state}, error=${freeStatus.error || ''}`);
    assert.deepEqual(r.made.find(([k]) => k === 'sound')[1], { kind: 'music', choice: 'ace-step:local', prompt: 'warm strings, slow build', seconds: 45, bpm: undefined, key: undefined, lyrics: undefined, seed: undefined, name: undefined });
    const paid = await r.agent.run('make_voice', { text: 'Hello', voice: 'openai:gpt-4o-mini-tts:onyx', allow_spend_usd: 0.05 });
    const paidStatus = await waitForJob(r.agent, paid.job);
    assert.equal(paidStatus.state, 'done', `paid make_voice failed: state=${paidStatus.state}, error=${paidStatus.error || ''}`);
  } finally { await r.done(); }
});

test('one sound at a time, shared with the Sound page, and sound_stop stops it with nothing kept', async () => {
  let release;
  const r = await rig({ slow: (tools) => new Promise((resolve, reject) => { release = () => (tools.stopped() ? reject(new Error('Stopped.')) : resolve()); }) });
  try {
    const sample = path.join(r.folder, 'v.wav'); await writeFile(sample, 'x');
    await r.agent.run('add_narrator', { name: 'Calm', gender: 'woman', sample, sample_words: 'Words.' });
    const first = await r.agent.run('narrate', { narrator: 'Calm', script: 'One. Two.' });
    await assert.rejects(r.agent.run('make_music', { prompt: 'drums' }), /already being made/);
    assert.equal((await r.agent.run('sound_status')).state, 'running');
    const stopping = r.agent.run('sound_stop', {});
    const releaseDeadline = Date.now() + 2000;
    while (!release && Date.now() < releaseDeadline) await new Promise((done) => setTimeout(done, 10));
    assert.equal(typeof release, 'function', 'slow sound job never reached worker callback');
    release();
    const stopped = await stopping;
    assert.deepEqual([stopped.stopped, stopped.state, stopped.job], [true, 'stopped', first.job]);
    assert.equal(r.slot(), null);
    assert.deepEqual(await r.agent.run('sound_stop', {}), { stopped: false, note: 'Nothing is being made.' });
    // A narrator whose sample is gone is refused before anything starts.
    const { narrators } = await readNarrators(r.folder); await unlink(narrators[0].calm);
    await assert.rejects(r.agent.run('narrate', { narrator: 'Calm', script: 'One.' }), /voice sample is gone.*add_narrator/);
  } finally { await r.done(); }
});

test('the plugin lists the sound tools; the ones that use the graphics card or money ask first in Studio\'s chat', () => {
  const names = TOOLS.map((t) => t.name);
  for (const tool of SOUND_TOOLS) { assert.ok(names.includes(tool.name)); assert.equal(tool.inputSchema.type, 'object'); }
  for (const name of ['narrate', 'make_voice', 'make_music']) assert.ok(ASKS_FIRST.has(name));
  for (const name of ['sound_list', 'add_narrator', 'sound_status', 'sound_stop']) assert.ok(!ASKS_FIRST.has(name));
  assert.deepEqual(createSoundAgentNames(), SOUND_TOOLS.map((t) => t.name));
});

test('voices fit the story: suggest_narrators picks from the tags with why, tag_narrator changes them, narrate uses the film\'s or the scene\'s', async () => {
  const film = { title: 'The Lantern', description: 'A mystery: a lantern vanishes from the village.', makers: { narrator: 'Low' }, scenes: [{ scene: '1', title: 'Night', description: 'The lantern is gone.' }, { scene: '2', title: 'Letter', description: 'Her mother reads a letter.', narrator: 'Bright' }] };
  const r = await rig({ film });
  try {
    const sample = path.join(r.folder, 'v.wav'); await writeFile(sample, 'x');
    await r.agent.run('add_narrator', { name: 'Low', gender: 'man', sample, sample_words: 'Words.', age: 'adult', tones: ['deep', 'mysterious'], suits: ['mystery'] });
    await r.agent.run('add_narrator', { name: 'Bright', gender: 'woman', sample, sample_words: 'Words.' });
    const listed = await r.agent.run('sound_list');
    assert.deepEqual(listed.narrators[0].suits, ['mystery']);
    assert.equal(listed.narrators[0].voice, 'man, adult, deep and mysterious, for mystery');
    assert.ok(listed.tags.suits.includes('kids'));
    // No story given: the open film's.
    const fit = await r.agent.run('suggest_narrators', {});
    assert.equal(fit.voices[0].name, 'Low');
    assert.match(fit.voices[0].why, /suits mystery/);
    assert.deepEqual(fit.story_needs.kinds, ['mystery', 'drama']); // "her mother" in scene 2
    assert.equal(fit.film_narrator, 'Low');
    assert.match(fit.note, /hear them before choosing/);
    const tagged = await r.agent.run('tag_narrator', { name: 'bright', age: 'young', tones: ['bright', 'playful'], suits: ['kids'] });
    assert.deepEqual(tagged.narrator.suits, ['kids']);
    assert.equal((await r.agent.run('suggest_narrators', { story: 'A funny story for kids.' })).voices[0].name, 'Bright');
    await assert.rejects(r.agent.run('tag_narrator', { name: 'Bright' }), /at least one of/);
    // narrate with no narrator: the scene's own, else the film's.
    const s2 = await r.agent.run('narrate', { script: 'Dear child.', scene: '2' });
    const s2Status = await waitForJob(r.agent, s2.job);
    assert.equal(s2Status.state, 'done', `scene 2 narrate failed: state=${s2Status.state}, error=${s2Status.error || ''}`);
    const s1 = await r.agent.run('narrate', { script: 'The lantern was gone.', scene: '1' });
    const s1Status = await waitForJob(r.agent, s1.job);
    assert.equal(s1Status.state, 'done', `scene 1 narrate failed: state=${s1Status.state}, error=${s1Status.error || ''}`);
    assert.deepEqual(r.made.filter(([k]) => k === 'narrate').map(([, i]) => i.narrator), ['Bright', 'Low']);
  } finally { await r.done(); }
  const none = await rig();
  try { await assert.rejects(none.agent.run('narrate', { script: 'Hi.' }), /Say which narrator reads it/); } finally { await none.done(); }
});

function createSoundAgentNames() { return createSoundAgent({ folder: async () => '', makers: {}, tools: async () => ({}), claim() {}, release() {} }).names; }
