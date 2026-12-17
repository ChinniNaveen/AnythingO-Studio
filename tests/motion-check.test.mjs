import test from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_ROUNDS, captionLanguages, captionRule, checkMessages, checkShort, fitHeadline, flashCheck, parseCheckReply, postFromReply, postJson } from '../src/motion-check.mjs';
import { motionMessages, pageProblems, writerCostText, writerRequest, writeMotionShort } from '../src/motion-short.mjs';
import { brightnessArguments, captureScript, logoDataUrl, parseBrightness, thumbnailPage, withLogo } from '../electron/motion-render.mjs';

const GOOD = '<!doctype html><html><head></head><body><canvas width="1080" height="1920"></canvas><script>window.DUR=30;window.seek=(t)=>{};</script></body></html>';
const FIXED = GOOD.replace('window.DUR=30', 'window.DUR=30;/*fixed*/');

// 30 fps brightness lists
const steady = (seconds, value = 60) => Array(seconds * 30).fill(value);
const strobe = (perSecond, seconds = 2) => Array.from({ length: seconds * 30 }, (_, i) => (Math.floor(i * perSecond * 2 / 30) % 2 ? 200 : 30));

test('flash detector: steady, slow fades and one lightning strike are safe; more than 3 flashes in a second fail', () => {
  assert.equal(flashCheck(steady(5)).ok, true);
  assert.equal(flashCheck(Array.from({ length: 150 }, (_, i) => 20 + i)).ok, true, 'a slow fade up is one change, not a flash');
  const lightning = [...steady(2, 40), 230, 230, 40, ...steady(2, 40)];
  assert.equal(flashCheck(lightning).worst, 1);
  assert.equal(flashCheck(lightning).ok, true);
  assert.equal(flashCheck(strobe(3)).ok, true, '3 a second is the limit');
  const fast = flashCheck([...steady(1), ...strobe(5)]);
  assert.equal(fast.ok, false);
  assert.ok(fast.worst >= 4);
  assert.ok(fast.at >= 0.9 && fast.at <= 1.2, `found at ${fast.at}`);
  assert.equal(flashCheck([...steady(1), ...strobe(5).map((v) => 100 + (v > 100 ? 10 : 0))]).ok, true, 'small flicker is not a flash');
  assert.equal(flashCheck([]).ok, true);
});

test('the brightness of every frame is read from ffmpeg', () => {
  assert.deepEqual(parseBrightness('frame:0 pts:0 pts_time:0\nlavfi.signalstats.YAVG=16.5\nframe:1\nlavfi.signalstats.YAVG=200\n'), [16.5, 200]);
  assert.ok(brightnessArguments('a.mp4').join(' ').includes('signalstats'));
});

const tools = (over = {}) => {
  const log = { asks: [], renders: [], measures: 0 };
  return { log, measure: async () => { log.measures += 1; return { lumas: steady(30), fps: 30, sheet: 'SHEET' }; },
    ask: async (messages) => { log.asks.push(messages); return '```check\n{"score": 5, "worst": ["at 3 s: caption cut off", "b", "c", "d"]}\n```\n```html\n' + FIXED + '\n```'; },
    render: async (html) => { log.renders.push(html); return { output: `v${log.renders.length}.mp4` }; }, problems: pageProblems, ...over };
};

test(`the look check stops after ${CHECK_ROUNDS} rounds of fixes, and checks the last fix for flashing`, async () => {
  const t = tools();
  const result = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, rules: 'RULES', ...t });
  assert.equal(t.log.asks.length, 2);
  assert.equal(t.log.renders.length, 2);
  assert.equal(t.log.measures, 3);
  assert.equal(result.video, 'v2.mp4');
  assert.equal(result.html, FIXED);
  assert.equal(result.score, 5);
  assert.deepEqual(result.worst, ['at 3 s: caption cut off', 'b', 'c'], 'the worst 3');
  assert.equal(result.rounds.filter((r) => r.fixed).length, 2);
  const [system, user] = t.log.asks[0];
  assert.match(system.content, /^RULES/);
  assert.match(system.content, /worst 3/);
  assert.deepEqual(user.images, [{ mime: 'image/jpeg', data: 'SHEET' }]);
  assert.ok(user.content.includes(GOOD));
});

test('a Short the writer scores well is left alone; one round is enough', async () => {
  const t = tools({ ask: async () => '```check\n{"score": 9, "worst": ["small"]}\n```' });
  const result = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, ...t });
  assert.equal(t.log.renders.length, 0);
  assert.equal(result.score, 9);
  assert.equal(result.flash.ok, true);
});

test('measured flashing always goes back to the writer, even when it liked what it saw', async () => {
  let measures = 0;
  const flashing = async () => { measures += 1; return { lumas: measures === 1 ? [...steady(1), ...strobe(6)] : steady(30), fps: 30, sheet: 'S' }; };
  const asked = [];
  const result = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, ...tools({ measure: flashing,
    ask: async (m) => { asked.push(m[1].content); return '```check\n{"score": 9}\n```\n```html\n' + FIXED + '\n```'; } }) });
  assert.match(asked[0], /Measured problem \(must be fixed\): The picture flashes/);
  assert.equal(result.html, FIXED);
  assert.equal(result.flash.ok, true);
});

test('a writer that cannot see pictures is only asked when the Short flashes', async () => {
  const t = tools();
  const result = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, canSee: false, ...t });
  assert.equal(t.log.asks.length, 0);
  assert.match(result.note, /only flashing/);
  const r = tools({ measure: async () => ({ lumas: strobe(6), fps: 30, sheet: 'S' }) });
  const flashing = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, canSee: false, ...r });
  assert.equal(r.log.asks[0][1].images, undefined, 'no picture sent');
  assert.equal(flashing.flash.ok, false, 'still flashing after the rounds: reported, not hidden');
});

test('a fix that breaks the page keeps the version before it; a PC problem stops the run', async () => {
  const t = tools({ render: async () => { throw new Error('The page took longer than 30 s.'); } });
  const result = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, isPageError: () => true, ...t });
  assert.equal(result.html, GOOD);
  assert.equal(result.video, 'v0.mp4');
  assert.match(result.rounds[0].why, /version before it was kept/);
  await assert.rejects(checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, ...tools({ render: async () => { throw new Error('ffmpeg was not found.'); } }) }), /ffmpeg/);
  const wrong = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, rounds: 1, ...tools({ ask: async () => '```check\n{"score":3}\n```\n```html\n<p>no canvas</p>\n```' }) });
  assert.match(wrong.rounds[0].why, /not used/);
});

test('a look check that fails is noted and the Short kept; Stop still stops', async () => {
  const result = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, ...tools({ ask: async () => { throw new Error('model does not take images'); } }) });
  assert.match(result.note, /could not be done/);
  assert.equal(result.video, 'v0.mp4');
  await assert.rejects(checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, stopped: () => true, ...tools({ ask: async () => { throw new Error('Stopped.'); } }) }), /Stopped/);
  const off = tools();
  await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, rounds: 0, ...off });
  assert.equal(off.log.asks.length, 0, 'rounds 0: flashing only');
  assert.equal(off.log.measures, 1);
});

test('a model that refuses the picture is asked again in words, so flashing still gets fixed', async () => {
  let measures = 0; const asked = [];
  const result = await checkShort({ html: GOOD, video: 'v0.mp4', seconds: 30, ...tools({
    measure: async () => { measures += 1; return { lumas: measures === 1 ? strobe(6) : steady(30), fps: 30, sheet: 'S' }; },
    ask: async (m) => { asked.push(m[1].images ? 'picture' : 'words'); if (m[1].images) throw new Error('this model does not take images');
      return '```check\n{"score": 7}\n```\n```html\n' + FIXED + '\n```'; } }) });
  assert.deepEqual(asked, ['picture', 'words']);
  assert.equal(result.html, FIXED);
  assert.equal(result.flash.ok, true);
  assert.match(result.note, /asked in words/);
  assert.match(withLogo('<html><header>x</header><canvas></canvas></html>', ''), /^<script>window\.LOGO=null;<\/script><html><header>/, 'never inside <header>');
});

test('the check reply is read with or without a score', () => {
  assert.deepEqual(parseCheckReply('```check\n{"score": 12, "worst": ["a"]}\n```'), { score: 10, worst: ['a'], html: '' });
  assert.equal(parseCheckReply('looks fine').score, null);
  assert.equal(checkMessages({ rules: 'R', html: GOOD, seconds: 30, flash: { ok: true }, sheet: null })[1].images, undefined);
});

test('post.json: title, description with hashtags, tags, thumbnail lines and the best moment', () => {
  const reply = '```markdown\n# Dadi\'s Star\nLogline: a star blinks twice.\nPOST: {"title": "She waved goodbye from the sky", "description": "A Diwali story.", "hashtags": ["#Shorts", "Diwali", "#story"], "tags": ["diwali", "grandmother"], "thumbnail": ["SHE WAVED", "FROM THE SKY"], "thumbAt": 21.5}\n```\n```html\n' + GOOD + '\n```';
  const post = postFromReply(reply, "# Dadi's Star", 30);
  assert.deepEqual(post, { title: 'She waved goodbye from the sky', description: 'A Diwali story.', hashtags: ['#Shorts', '#Diwali', '#story'], tags: ['diwali', 'grandmother'],
    thumbnail: ['SHE WAVED', 'FROM THE SKY'], thumbAt: 21.5 });
  const json = postJson({ post, flash: { ok: true, worst: 1, at: 3 }, check: { score: 8, worst: [], rounds: [{ fixed: true }] }, captions: 'English + Hindi' });
  assert.equal(json.description, 'A Diwali story.\n\n#Shorts #Diwali #story');
  assert.equal(json.madeForKids, false);
  assert.equal(json.safeToPost, true);
  assert.deepEqual(json.check, { score: 8, worst: [], rounds: 1, fixed: 1 });
  for (const key of ['title', 'description', 'hashtags', 'tags', 'captions']) assert.ok(key in json, key);
  const bare = postFromReply('no post line', '# Starfall\nLogline: a whale of stars', 30);
  assert.equal(bare.title, 'Starfall');
  assert.deepEqual(bare.thumbnail, ['Starfall']);
  assert.equal(bare.thumbAt, 18);
  assert.equal(postFromReply('POST: {"title": "' + 'x'.repeat(200) + '", "thumbAt": 99}', '', 30).title.length, 100);
  assert.equal(postFromReply('POST: {"thumbAt": 99}', '', 30).thumbAt, 18, 'a moment past the end is not used');
});

test('the headline lines shrink to fit the width', () => {
  const lines = fitHeadline(['SHORT', 'A MUCH LONGER SECOND LINE'], 1080, (text, size) => text.length * size * 0.6);
  assert.equal(lines[0].size, 150);
  assert.ok(lines[1].size < 150 && lines[1].text.length * lines[1].size * 0.6 <= 1080 * 0.9);
});

test('captions in more than one language, with a font that has the script', () => {
  assert.deepEqual(captionLanguages(''), ['English']);
  assert.deepEqual(captionLanguages('English + Hindi'), ['English', 'Hindi']);
  assert.equal(captionRule(''), '');
  assert.match(captionRule('English + Hindi'), /English and Hindi.*Hindi under it.*Nirmala UI/);
  assert.match(captionRule('Tamil'), /in Tamil.*Nirmala UI/);
  assert.doesNotMatch(captionRule('English + French'), /Nirmala/);
  const [system] = motionMessages({ idea: 'x', seconds: 30, format: 'vertical', captions: 'English + Hindi' });
  assert.match(system.content, /English and Hindi/);
  assert.match(system.content, /POST: then one line of JSON/);
});

test('the logo: the writer is told to bring it into the scene at the end, and the page gets it as window.LOGO', () => {
  const [system] = motionMessages({ idea: 'x', seconds: 30, format: 'vertical', logo: true });
  assert.match(system.content, /window\.LOGO/);
  assert.match(system.content, /last 3 s/);
  assert.match(system.content, /an end card/);
  assert.doesNotMatch(motionMessages({ idea: 'x', seconds: 30, format: 'vertical' })[0].content, /window\.LOGO/);
  const url = logoDataUrl(Buffer.from([1, 2, 3]), 'C:/me/logo.PNG');
  assert.equal(url, 'data:image/png;base64,AQID');
  assert.throws(() => logoDataUrl(Buffer.from([1]), 'logo.gif'), /PNG, JPG or WebP/);
  assert.throws(() => logoDataUrl(Buffer.alloc(9 * 1024 * 1024), 'logo.png'), /under 8 MB/);
  const page = withLogo(GOOD, url);
  assert.ok(page.indexOf('window.LOGO=i') < page.indexOf('window.DUR=30'), 'before the page code');
  assert.match(page, /FLOWS_READY/);
  assert.match(withLogo('<canvas></canvas>', ''), /^<script>window\.LOGO=null;<\/script>/);
  assert.match(captureScript(1), /await window\.FLOWS_READY/);
});

test('the thumbnail page is Flows\' own: frame, darkened top third, 2 lines, nothing from the network', () => {
  const page = thumbnailPage({ frame: 'data:image/png;base64,AAAA', lines: ['SHE WAVED', 'आसमान से', 'third'], width: 1080, height: 1920 });
  assert.match(page, /SHE WAVED/);
  assert.ok(page.includes('आसमान से'));
  assert.doesNotMatch(page, /third/);
  assert.match(page, /createLinearGradient/);
  assert.match(page, /Nirmala UI/);
  assert.deepEqual(pageProblems(page), []);
  assert.doesNotMatch(thumbnailPage({ frame: 'x', lines: ['</script><script>alert(1)'], width: 10, height: 10 }), /<\/script><script>alert/);
});

test('the contact sheet reaches every writer that can see: Claude, OpenRouter, OpenAI, Gemini, Ollama; Sarvam gets words only', () => {
  const messages = checkMessages({ rules: 'R', html: GOOD, seconds: 30, flash: { ok: true }, sheet: 'SHEET' });
  const body = (writer) => JSON.parse(writerRequest(writer, messages).body);
  assert.deepEqual(body('claude:claude-opus-5-5').messages[0].content[0], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'SHEET' } });
  assert.equal(body('openrouter:moonshotai/kimi-k3.1-pro').messages[1].content[1].image_url.url, 'data:image/jpeg;base64,SHEET');
  assert.equal(body('openai:gpt-5.5').messages[1].content[1].type, 'image_url');
  assert.deepEqual(body('gemini:gemini-2.5-pro').contents[0].parts[1], { inline_data: { mime_type: 'image/jpeg', data: 'SHEET' } });
  assert.deepEqual(body('ollama:qwen3-vl:8b').messages[1].images, ['SHEET']);
  assert.equal(typeof body('sarvam:sarvam-105b-conversations').messages[1].content, 'string');
  assert.equal(body('sarvam:sarvam-105b-conversations').messages[1].images, undefined);
});

test('the cost before the run includes the look check', () => {
  assert.match(writerCostText('claude:claude-opus-5-5', 30, 2), /look check adds up to \$\d+\.\d\d \(2 rounds\)/);
  assert.doesNotMatch(writerCostText('claude:claude-opus-5-5', 30, 0), /look check/);
  assert.match(writerCostText('ollama:qwen3:14b', 30, 2), /Free/);
});

test('the post line is taken out of STORY.md and given back as post', async () => {
  const made = await writeMotionShort({ idea: 'x', seconds: 30, format: 'vertical', tryPage: async () => ({ output: 'a.mp4' }),
    ask: async () => '```markdown\n# Star\nPOST: {"title": "T", "thumbnail": ["A", "B"]}\n```\n```html\n' + GOOD + '\n```' });
  assert.equal(made.story, '# Star');
  assert.equal(made.post.title, 'T');
  assert.deepEqual(made.post.thumbnail, ['A', 'B']);
});

// ---- in a workflow ----
import { executeWorkflow } from '../src/workflow.mjs';

test('the Motion step checks, fixes, saves the fixed page, then makes the thumbnail and post.json; the logo goes to the renderer', async () => {
  const renders = []; const saved = []; const finished = []; let asks = 0;
  const node = { id: 'make', type: 'step', position: { x: 0, y: 0 }, data: { title: 'Make', stepType: 'video', description: '', details: [], files: [],
    execution: { action: 'motion', text: 'a whale of stars', motionWriter: 'claude:claude-opus-5-5', motionSeconds: 30, motionFormat: 'vertical', motionFolder: 'D:/Shorts',
      motionLogo: 'D:/me/logo.png', motionCaptions: 'English + Hindi', motionCheck: 1 } } };
  const result = await executeWorkflow({ nodes: [node], edges: [],
    request: async (call) => { asks += 1; const body = JSON.parse(call.body);
      if (asks === 1) { assert.match(body.system, /English and Hindi/); assert.match(body.system, /window\.LOGO/);
        return { content: [{ type: 'text', text: '```markdown\n# Whale\nPOST: {"title": "A whale made of stars", "thumbnail": ["A WHALE", "OF STARS"], "thumbAt": 20}\n```\n```html\n' + GOOD + '\n```' }] }; }
      assert.equal(body.messages[0].content[0].type, 'image');
      return { content: [{ type: 'text', text: '```check\n{"score": 6, "worst": ["logo too small"]}\n```\n```html\n' + FIXED + '\n```' }] }; },
    renderMotion: async (job) => { renders.push(job); return { output: 'D:/Shorts/a-whale-of-stars.mp4', sound: true, note: '', frames: 900 }; },
    checkMotion: async () => ({ lumas: steady(30), fps: 30, sheet: 'SHEET' }),
    saveMotion: async (files) => { saved.push(files); },
    finishMotion: async (job) => { finished.push(job); return { thumbnail: 'D:/Shorts/a-whale-of-stars/thumbnail.jpg', post: 'D:/Shorts/a-whale-of-stars/post.json' }; } });
  assert.equal(result.status, 'done', result.message);
  assert.equal(asks, 2);
  assert.equal(renders.length, 2);
  assert.equal(renders[0].logo, 'D:/me/logo.png');
  assert.equal(saved[0].html, FIXED);
  assert.deepEqual(finished[0].lines, ['A WHALE', 'OF STARS']);
  assert.equal(finished[0].at, 20);
  assert.equal(finished[0].post.title, 'A whale made of stars');
  assert.equal(finished[0].post.safeToPost, true);
  assert.equal(finished[0].post.captions, 'English + Hindi');
  const out = result.outputs.make;
  assert.equal(out.thumbnail, 'D:/Shorts/a-whale-of-stars/thumbnail.jpg');
  assert.equal(out.safeToPost, true);
  assert.equal(out.score, 6);
});

test('a Short that still flashes is kept but marked not safe to post', async () => {
  const node = { id: 'make', type: 'step', position: { x: 0, y: 0 }, data: { title: 'Make', stepType: 'video', description: '', details: [], files: [],
    execution: { action: 'motion', text: 'storm', motionWriter: 'sarvam:sarvam-105b-conversations', motionSeconds: 30, motionFormat: 'vertical', motionFolder: 'D:/Shorts', motionCheck: 0 } } };
  const finished = []; const outcomes = [];
  const result = await executeWorkflow({ nodes: [node], edges: [], onStep: (_id, update) => { if (update.outcome) outcomes.push(update.outcome); },
    request: async () => ({ choices: [{ message: { content: '```markdown\n# Storm\n```\n```html\n' + GOOD + '\n```' } }] }),
    renderMotion: async () => ({ output: 'D:/Shorts/storm.mp4', sound: true, note: '' }),
    checkMotion: async () => ({ lumas: strobe(6, 3), fps: 30, sheet: null }),
    finishMotion: async (job) => { finished.push(job); return { thumbnail: 't.jpg', post: 'p.json' }; } });
  assert.equal(result.status, 'done', result.message);
  assert.equal(result.outputs.make.safeToPost, false);
  assert.equal(finished[0].post.safeToPost, false);
  assert.match(outcomes.join(' '), /NOT SAFE TO POST: The picture flashes/);
});
