import test from 'node:test';
import assert from 'node:assert/strict';
import { MUSIC_CHOICES, VOICE_CHOICES, musicRequest, parseMusic, parseNarration, parseVoice, placeLines, replicateResult, soundCostText, voiceRequest } from '../src/motion-sound.mjs';
import { addSound, mixArguments, pcmWav, voiceBytes } from '../electron/motion-sound.mjs';
import { motionMessages, parseMotionReply, writeMotionShort } from '../src/motion-short.mjs';
import { executeWorkflow, validateExecution } from '../src/workflow.mjs';

test('any voice model: company:model:voice, with the model allowed to hold a colon', () => {
  assert.equal(parseVoice(''), null);
  assert.deepEqual(parseVoice('openai:gpt-4o-mini-tts:onyx'), { provider: 'openai', model: 'gpt-4o-mini-tts', voice: 'onyx' });
  assert.deepEqual(parseVoice('sarvam:bulbul:v3:shubh'), { provider: 'sarvam', model: 'bulbul:v3', voice: 'shubh' });
  assert.throws(() => parseVoice('openai:'), /company:model:voice/);
  assert.throws(() => parseVoice('nobody:a:b'), /company:model:voice/);
  for (const choice of VOICE_CHOICES.filter((c) => c.value)) assert.doesNotThrow(() => parseVoice(choice.value), choice.value);
  assert.equal(parseMusic(''), null);
  assert.deepEqual(parseMusic('replicate:meta/musicgen'), { provider: 'replicate', model: 'meta/musicgen' });
  assert.throws(() => parseMusic('replicate:YOUR_REPLICATE_MODEL'), /model name/);
  assert.throws(() => parseMusic('replicate:musicgen'), /owner\/model/);
  assert.ok(MUSIC_CHOICES.some((c) => c.value === 'ace-step:local'));
});

test('each voice company gets its own request, and its answer becomes an audio file', () => {
  const openai = voiceRequest('openai:gpt-4o-mini-tts:onyx', 'A star fell.');
  assert.equal(openai.url, 'https://api.openai.com/v1/audio/speech');
  assert.equal(openai.reply, 'bytes');
  assert.deepEqual(JSON.parse(openai.body).voice, 'onyx');
  assert.equal(JSON.parse(openai.body).response_format, 'wav');
  const eleven = voiceRequest('elevenlabs:eleven_multilingual_v2:abc123', 'Hi');
  assert.match(eleven.url, /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/abc123\?/);
  assert.equal(JSON.parse(eleven.body).model_id, 'eleven_multilingual_v2');
  const gemini = voiceRequest('gemini:gemini-2.5-flash-preview-tts:Charon', 'Hi');
  assert.deepEqual(JSON.parse(gemini.body).generationConfig.responseModalities, ['AUDIO']);
  const sarvam = voiceRequest('sarvam:bulbul:v3:shubh', 'Hi');
  assert.equal(JSON.parse(sarvam.body).model, 'bulbul:v3');
  assert.equal(voiceRequest('chatterbox:local:default', 'Hi').local, 'chatterbox');
  for (const r of [openai, eleven, gemini, sarvam]) assert.ok(Number(r.estimateUsd) > 0, r.provider);
  // answers
  assert.deepEqual([...voiceBytes(openai, new Uint8Array([1, 2]))], [1, 2]);
  assert.equal(voiceBytes(sarvam, { audios: [Buffer.from('RIFFxx').toString('base64')] }).toString('ascii', 0, 4), 'RIFF');
  const wav = voiceBytes(gemini, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: Buffer.alloc(8).toString('base64') } }] } }] });
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.length, 44 + 8);
  assert.throws(() => voiceBytes(gemini, {}), /empty/);
  assert.equal(pcmWav(Buffer.alloc(4), 16000, 2).readUInt16LE(22), 2);
});

test('music: ElevenLabs, any Replicate model, or ACE-Step on this PC', () => {
  const eleven = musicRequest('elevenlabs:music_v1', 'slow piano, 70 bpm', 30);
  assert.equal(JSON.parse(eleven.body).music_length_ms, 30000);
  const rep = musicRequest('replicate:meta/musicgen', 'slow piano', 30);
  assert.equal(rep.url, 'https://api.replicate.com/v1/models/meta/musicgen/predictions');
  assert.equal(JSON.parse(rep.body).input.duration, 30);
  assert.deepEqual(musicRequest('ace-step:local', '', 30), { local: 'ace-step', style: 'cinematic instrumental, no vocals', seconds: 30 });
  assert.deepEqual(replicateResult({ status: 'processing', urls: { get: 'https://api.replicate.com/v1/predictions/1' } }), { poll: 'https://api.replicate.com/v1/predictions/1' });
  assert.deepEqual(replicateResult({ status: 'succeeded', output: 'https://replicate.delivery/a.wav' }), { url: 'https://replicate.delivery/a.wav' });
  assert.deepEqual(replicateResult({ status: 'succeeded', output: ['https://replicate.delivery/b.mp3'] }), { url: 'https://replicate.delivery/b.mp3' });
  assert.throws(() => replicateResult({ status: 'failed', error: 'bad input' }), /bad input/);
});

test('the cost of the voice and music shows before the run', () => {
  assert.match(soundCostText('openai:gpt-4o-mini-tts:onyx', '', 30), /Voice: about \$0\.01/);
  assert.match(soundCostText('chatterbox:local:default', 'ace-step:local', 30), /Voice: free.*Music: free/);
  assert.match(soundCostText('sarvam:bulbul:v3:shubh', 'elevenlabs:music_v1', 30), /₹\d.*Music: one 30 s track on your elevenlabs plan/);
  assert.equal(soundCostText('', '', 30), '');
});

test('spoken lines are read from the writer, and placed so they never talk over each other', () => {
  assert.deepEqual(parseNarration('2.5 | Then it fell.\n0.4 | A star.\nnot a line\n[5] "It came back."\n7.0s: And again.'),
    [{ t: 0.4, text: 'A star.' }, { t: 2.5, text: 'Then it fell.' }, { t: 5, text: 'It came back.' }, { t: 7, text: 'And again.' }]);
  const { placed, note } = placeLines([{ t: 0.5, text: 'a' }, { t: 1, text: 'b' }, { t: 5, text: 'c' }], [2, 1, 1], 30);
  assert.deepEqual(placed.map((p) => p.start), [0.5, 2.65, 5]);
  assert.equal(note, '');
  assert.match(placeLines([{ t: 28, text: 'late' }], [4], 30).note, /1 spoken line runs past the end/);
});

test('the mix keeps the picture, places each line, ducks the music under the voice and is levelled for YouTube', () => {
  const args = mixArguments({ video: 'v.mp4', pageSound: true, voices: [{ file: 'a.wav', start: 0.5 }, { file: 'b.mp3', start: 2 }], music: 'm.mp3', duration: 30, output: 'out.mp4' });
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /adelay=500\|500/);
  assert.match(graph, /adelay=2000\|2000/);
  assert.match(graph, /sidechaincompress/);
  assert.match(graph, /loudnorm=I=-14/);
  assert.match(graph, /afade=t=out:st=28:d=2/);
  assert.equal(args[args.indexOf('-c:v') + 1], 'copy');
  assert.equal(args[args.indexOf('-t') + 1], '30');
  assert.equal(args[args.indexOf('-stream_loop') + 1], '-1'); // a short track loops
  const silentPage = mixArguments({ video: 'v.mp4', pageSound: false, voices: [{ file: 'a.wav', start: 0 }], duration: 20, output: 'o.mp4' });
  const g2 = silentPage[silentPage.indexOf('-filter_complex') + 1];
  assert.doesNotMatch(g2, /\[0:a\]/);
  assert.doesNotMatch(g2, /sidechaincompress/);
});

const fakeTools = (over = {}) => {
  const log = { sent: [], files: [], ffmpeg: [], renamed: [], progress: [] };
  return { log, tools: {
    send: async (request) => { log.sent.push(request); return request.reply === 'bytes' ? new Uint8Array([1]) : { audios: ['UklGRg=='] }; },
    fetchFile: async () => new Uint8Array([2]), seconds: async () => 1.5,
    ffmpeg: async (args) => { log.ffmpeg.push(args); }, writeFile: async (file) => { log.files.push(file.replace(/\\/g, '/')); },
    rename: async (from, to) => { log.renamed.push([from, to].map((f) => f.replace(/\\/g, '/'))); }, makeDir: async () => {},
    chatterbox: async (texts, dir) => texts.map((_t, i) => `${dir}/line-0${i + 1}.wav`), aceStep: async () => {},
    onProgress: (text) => log.progress.push(text), wait: async () => {}, ...over } };
};
const LINES = [{ t: 0.5, text: 'A star fell.' }, { t: 1, text: 'Into the sea.' }];

test('voice and music are made, the lines placed, and the sound mixed under the same picture', async () => {
  const { log, tools } = fakeTools();
  const result = await addSound({ video: 'D:/S/short.mp4', dir: 'D:/S/short', duration: 30, voice: 'openai:gpt-4o-mini-tts:onyx', lines: LINES, music: 'elevenlabs:music_v1', musicPrompt: 'soft piano', tools });
  assert.deepEqual(result, { output: 'D:/S/short.mp4', voice: true, music: true, note: '' });
  assert.equal(log.sent.filter((r) => r.provider === 'openai').length, 2);
  assert.ok(log.files.includes('D:/S/short/voice/line-01.wav'));
  assert.ok(log.files.includes('D:/S/short/music.mp3'));
  assert.deepEqual(log.renamed[0], ['D:/S/short.mp4', 'D:/S/short/picture-and-code-sound.mp4']);
  const graph = log.ffmpeg[0][log.ffmpeg[0].indexOf('-filter_complex') + 1];
  assert.match(graph, /adelay=2150\|2150/); // second line waits for the first (0.5 + 1.5 + 0.15)
  assert.ok(log.progress.includes('Speaking line 2 of 2'));
});

test('Chatterbox speaks every line on this PC; ACE-Step makes the music; Replicate is waited for', async () => {
  const { log, tools } = fakeTools({ aceStep: async (cue, file) => { log.ace = [cue, file]; } });
  await addSound({ video: 'v.mp4', dir: 'd', duration: 30, voice: 'chatterbox:local:default', lines: LINES, music: 'ace-step:local', musicPrompt: 'drums', tools });
  assert.equal(log.sent.length, 0);
  assert.equal(log.ace[0].style, 'drums');
  assert.equal(log.ace[0].seconds, 30);
  let polls = 0;
  const rep = fakeTools({ send: async (r) => (r.method === 'GET' ? (++polls < 2 ? { status: 'processing', urls: { get: 'https://api.replicate.com/p/1' } } : { status: 'succeeded', output: 'https://replicate.delivery/x.wav' })
    : { status: 'starting', urls: { get: 'https://api.replicate.com/p/1' } }) });
  const result = await addSound({ video: 'v.mp4', dir: 'd', duration: 30, music: 'replicate:meta/musicgen', musicPrompt: 'x', tools: rep.tools });
  assert.equal(result.music, true);
  assert.equal(polls, 2);
  assert.ok(rep.log.files.some((f) => f.endsWith('music.wav')));
});

test('a voice or music that fails keeps the Short as it was, with the reason', async () => {
  const { log, tools } = fakeTools({ send: async () => { throw new Error('Add a key for ElevenLabs in Plugins.'); } });
  const result = await addSound({ video: 'v.mp4', dir: 'd', duration: 30, voice: 'elevenlabs:eleven_multilingual_v2:abc', lines: LINES, tools });
  assert.equal(result.voice, false);
  assert.match(result.note, /voice could not be made \(Add a key for ElevenLabs in Plugins\.\)/);
  assert.equal(log.ffmpeg.length, 0);
  const mixFails = fakeTools({ ffmpeg: async () => { throw new Error('bad filter'); } });
  const kept = await addSound({ video: 'v.mp4', dir: 'd', duration: 30, voice: 'openai:gpt-4o-mini-tts:onyx', lines: LINES, tools: mixFails.tools });
  assert.equal(kept.voice, false);
  assert.match(kept.note, /could not be mixed in \(bad filter\)/);
  assert.deepEqual(mixFails.log.renamed.at(-1), ['d/picture-and-code-sound.mp4', 'v.mp4']); // put back
});

test('Stop during the voice stops the run instead of making a Short without a voice', async () => {
  let stop = false;
  const { tools } = fakeTools({ send: async () => { stop = true; return new Uint8Array([1]); }, stopped: () => stop });
  await assert.rejects(addSound({ video: 'v.mp4', dir: 'd', duration: 30, voice: 'openai:gpt-4o-mini-tts:onyx', lines: LINES, tools }), /Stopped/);
});

test('with a voice, the writer is asked for timed lines and captions that match; with music, effects only and a music line', async () => {
  const [system] = motionMessages({ idea: 'x', seconds: 30, format: 'vertical', voice: true, music: true });
  for (const rule of ['```voice', 'start seconds | words', '2.5 words a second', '```music', 'NO music', 'exactly 4 fenced blocks']) assert.ok(system.content.includes(rule), rule);
  const plain = motionMessages({ idea: 'x', seconds: 30, format: 'vertical' })[0].content;
  assert.ok(plain.includes('exactly 2 fenced blocks') && !plain.includes('```voice'));
  const reply = '```markdown\ns\n```\n```html\n<html></html>\n```\n```voice\n0.5 | A star.\n```\n```music\nslow piano, 70 bpm\nextra\n```';
  assert.deepEqual(parseMotionReply(reply).music, 'slow piano, 70 bpm');
  const GOOD = '<canvas></canvas><script>window.DUR=30;window.seek=()=>{}</script>';
  const replies = ['```html\n' + GOOD + '\n```', '```html\n' + GOOD + '\n```\n```voice\n0.5 | A star.\n```'];
  const asked = [];
  const made = await writeMotionShort({ idea: 'x', seconds: 30, format: 'vertical', voice: true,
    ask: async (m) => { asked.push(m.at(-1).content); return replies[asked.length - 1]; }, tryPage: async () => ({ output: 'o.mp4' }) });
  assert.equal(made.tries, 2);
  assert.match(asked[1], /no ```voice block/);
  assert.deepEqual(made.lines, [{ t: 0.5, text: 'A star.' }]);
});

const node = (execution = {}) => ({ id: 'make', type: 'step', position: { x: 0, y: 0 },
  data: { title: 'Make', stepType: 'video', description: '', details: [], files: [],
    execution: { action: 'motion', text: 'a whale of stars', motionWriter: 'claude:claude-opus-5-5', motionSeconds: 30, motionFormat: 'vertical', motionFolder: 'D:/Shorts', ...execution } } });

test('the Motion step checks the voice and music choices', () => {
  assert.doesNotThrow(() => validateExecution([node({ motionVoice: 'sarvam:bulbul:v3:anushka', motionMusic: 'replicate:meta/musicgen' })], []));
  assert.throws(() => validateExecution([node({ motionVoice: 'openai:' })], []), /company:model:voice/);
  assert.throws(() => validateExecution([node({ motionMusic: 'replicate:YOUR_REPLICATE_MODEL' })], []), /model name/);
});

test('the Motion step sends the spoken lines and music line on, and says what was added', async () => {
  const page = '<canvas></canvas><script>window.DUR=30;window.seek=()=>{}</script>';
  const jobs = [];
  const result = await executeWorkflow({ nodes: [node({ motionVoice: 'openai:gpt-4o-mini-tts:onyx', motionMusic: 'elevenlabs:music_v1' })], edges: [],
    request: async () => ({ content: [{ type: 'text', text: '```markdown\nStory\n```\n```html\n' + page + '\n```\n```voice\n0.5 | A star fell.\n```\n```music\nslow strings\n```' }] }),
    renderMotion: async () => ({ output: 'D:/Shorts/a-whale-of-stars.mp4', sound: true, frames: 900, note: '' }), saveMotion: async () => {},
    soundMotion: async (job, _signal, onProgress) => { jobs.push(job); onProgress('Mixing'); return { output: job.outDir, voice: true, music: true, note: '' }; } });
  assert.equal(result.status, 'done', result.message);
  assert.deepEqual(jobs[0].lines, [{ t: 0.5, text: 'A star fell.' }]);
  assert.equal(jobs[0].musicPrompt, 'slow strings');
  assert.equal(jobs[0].duration, 30);
  assert.equal(jobs[0].pageSound, true);
  assert.equal(result.outputs.make.voice, true);
  assert.equal(result.outputs.make.music, true);
  const web = await executeWorkflow({ nodes: [node({ motionVoice: 'openai:gpt-4o-mini-tts:onyx' })], edges: [], request: async () => ({}), renderMotion: async () => ({}) });
  assert.match(web.message, /desktop app/);
});
