// The YouTube post queue (#64) against a fake YouTube. Times are checked in India time, so publishAt must come out in UTC.
process.env.TZ = 'Asia/Kolkata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUOTA, AUDIT_FORM, emptyQueue, itemFromPost, addToQueue, moveInQueue, removeFromQueue, slotTimes, startQueue, pauseQueue, runQueue, queueReport, pacificDay } from '../src/youtube-queue.mjs';

const NOW = new Date('2026-11-11T04:30:00Z'); // 10:00 in India
const post = (n, extra = {}) => ({ title: `Short ${n}`, description: `About ${n} #shorts`, tags: ['story'], madeForKids: false, safeToPost: true, ...extra });
const queueOf = (count, rhythm = { kind: 'interval', minutes: 720 }) => {
  let queue = { ...emptyQueue('UC1'), rhythm };
  for (let n = 1; n <= count; n++) queue = addToQueue(queue, itemFromPost(post(n), { video: `/shorts/${n}.mp4`, thumbnail: `/shorts/${n}/thumbnail.jpg` }, `id${n}`));
  return queue;
};
function fakeYouTube({ fail = 0, locked = false, processing = 'succeeded' } = {}) {
  const api = { uploads: [], thumbnails: [], checks: 0, failures: fail,
    async upload(item) {
      if (api.failures > 0) { api.failures -= 1; throw new Error('Network went away'); }
      api.uploads.push(item);
      const id = `v${api.uploads.length}`;
      return { id, status: { uploadStatus: 'uploaded', privacyStatus: 'private', ...(locked ? {} : { publishAt: item.publishAt }) } };
    },
    async processing() { api.checks += 1; return processing; },
    async thumbnail(id, file) { api.thumbnails.push([id, file]); },
  };
  return api;
}

test('every 12 hours is interval 720, and each slot goes to YouTube in UTC', () => {
  const slots = slotTimes({ kind: 'interval', minutes: 720 }, 3, NOW);
  assert.deepEqual(slots.map((d) => d.toISOString()), ['2026-11-11T16:30:00.000Z', '2026-11-12T04:30:00.000Z', '2026-11-12T16:30:00.000Z']);
  // 18:00 every day in India is 12:30 UTC.
  assert.deepEqual(slotTimes({ kind: 'daily', time: '18:00' }, 2, NOW).map((d) => d.toISOString()), ['2026-11-11T12:30:00.000Z', '2026-11-12T12:30:00.000Z']);
  // A chosen first post time, then the rhythm from there.
  assert.deepEqual(slotTimes({ kind: 'interval', minutes: 720 }, 2, NOW, '2026-11-11T19:00').map((d) => d.toISOString()), ['2026-11-11T13:30:00.000Z', '2026-11-12T01:30:00.000Z']);
  const started = startQueue(queueOf(2), NOW);
  assert.deepEqual(started.items.map((item) => item.publishAt), ['2026-11-11T16:30:00.000Z', '2026-11-12T04:30:00.000Z']);
  assert.throws(() => startQueue({ ...queueOf(1), rhythm: { kind: 'interval', minutes: 2 } }, NOW), /5 minutes or more/);
});

test('add from post.json, reorder and remove; a Short that is not safe to post is refused', () => {
  let queue = queueOf(3);
  assert.deepEqual(queue.items.map((item) => item.title), ['Short 1', 'Short 2', 'Short 3']);
  assert.equal(queue.items[0].madeForKids, false);
  queue = moveInQueue(queue, 'id3', -1);
  assert.deepEqual(queue.items.map((item) => item.id), ['id1', 'id3', 'id2']);
  queue = removeFromQueue(queue, 'id1');
  assert.deepEqual(queue.items.map((item) => item.id), ['id3', 'id2']);
  assert.throws(() => itemFromPost(post(9, { safeToPost: false }), { video: '/9.mp4' }, 'id9'), /not safe to post/i);
  assert.throws(() => itemFromPost(post(9), {}, 'id9'), /video/i);
  assert.equal(itemFromPost(post(9, { title: 'x'.repeat(150) }), { video: '/9.mp4' }, 'id9').title.length, 100);
});

test('nothing uploads until Start posting, and Pause stops it again', async () => {
  const api = fakeYouTube();
  let queue = await runQueue(queueOf(2), api, NOW);
  assert.equal(api.uploads.length, 0);
  queue = await runQueue(startQueue(queue, NOW), api, NOW);
  assert.equal(api.uploads.length, 2);
  assert.ok(api.uploads.every((item) => item.publishAt > NOW.toISOString()));
  queue = addToQueue(pauseQueue(queue), itemFromPost(post(3), { video: '/3.mp4' }, 'id3'));
  queue = await runQueue(queue, api, NOW);
  assert.equal(api.uploads.length, 2);
  assert.equal(queue.started, false);
});

test('a Short far in the future waits; a missed slot moves later instead of posting at once', async () => {
  const api = fakeYouTube();
  let queue = await runQueue(startQueue(queueOf(5, { kind: 'daily', time: '18:00' }), NOW), api, NOW);
  // Only Shorts due within the next 2 days are sent now.
  assert.equal(api.uploads.length, 2);
  // Studio was closed for 3 days: the next waiting Short gets a new time in the future.
  const later = new Date('2026-11-14T13:00:00Z');
  queue = await runQueue(queue, api, later);
  assert.ok(api.uploads.slice(2).every((item) => new Date(item.publishAt) > later));
  assert.ok(queue.log.some((entry) => /moved/i.test(entry.text)));
});

test('the daily quota is counted and posting stops before it runs out', async () => {
  const api = fakeYouTube();
  let queue = startQueue(queueOf(8, { kind: 'interval', minutes: 60 }), NOW);
  queue = await runQueue(queue, api, NOW);
  const fit = Math.floor(QUOTA.day / (QUOTA.upload + QUOTA.thumbnail + QUOTA.check));
  assert.equal(api.uploads.length, fit);
  assert.equal(queue.quota.day, pacificDay(NOW));
  assert.ok(queue.quota.used <= QUOTA.day);
  assert.ok(queue.log.some((entry) => /daily YouTube limit/i.test(entry.text)));
  // Later the same day: thumbnails go on, still nothing new uploads.
  queue = await runQueue(queue, api, new Date(NOW.getTime() + 10 * 60000));
  assert.equal(api.thumbnails.length, fit);
  assert.equal(api.uploads.length, fit);
  assert.ok(queue.quota.used <= QUOTA.day);
  // After midnight Pacific time the rest go.
  queue = await runQueue(queue, api, new Date('2026-11-12T09:00:00Z'));
  assert.equal(api.uploads.length, 8);
});

test('upload sends Private with a time; the thumbnail goes on once YouTube has processed the video', async () => {
  const api = fakeYouTube({ processing: 'processing' });
  let queue = await runQueue(startQueue(queueOf(1), NOW), api, NOW);
  assert.equal(queue.items[0].state, 'uploaded');
  assert.equal(queue.items[0].url, 'https://youtube.com/shorts/v1');
  queue = await runQueue(queue, api, NOW);
  assert.equal(api.thumbnails.length, 0);
  api.processing = async () => 'succeeded';
  queue = await runQueue(queue, api, NOW);
  assert.deepEqual(api.thumbnails, [['v1', '/shorts/1/thumbnail.jpg']]);
  assert.equal(queue.items[0].state, 'scheduled');
  queue = await runQueue(queue, api, new Date('2026-11-12T00:00:00Z'));
  assert.equal(queue.items[0].state, 'posted');
  assert.ok(queue.log.some((entry) => entry.url === 'https://youtube.com/shorts/v1'));
});

test('a failed upload is tried once more, then shows in the report', async () => {
  const once = fakeYouTube({ fail: 1 });
  let queue = await runQueue(startQueue(queueOf(1), NOW), once, NOW);
  assert.equal(queue.items[0].state, 'uploaded');
  assert.equal(once.uploads.length, 1);
  const always = fakeYouTube({ fail: 99 });
  queue = await runQueue(startQueue(queueOf(1), NOW), always, NOW);
  assert.equal(always.failures, 97);
  assert.equal(queue.items[0].state, 'failed');
  queue = await runQueue(queue, always, NOW);
  assert.equal(always.failures, 97); // not tried again on its own
  assert.match(queueReport(queue, NOW).join('\n'), /Short 1.*failed.*Network went away/s);
});

test('if YouTube keeps a video locked Private, the report says so with the audit form', async () => {
  const api = fakeYouTube({ locked: true });
  const queue = await runQueue(startQueue(queueOf(2), NOW), api, NOW);
  assert.deepEqual(queue.items.map((item) => item.state), ['locked', 'locked']);
  const report = queueReport(queue, NOW).join('\n');
  assert.ok(report.includes(AUDIT_FORM));
  assert.match(report, /Private/);
  assert.match(report, /Short 1[\s\S]*Short 2/);
  assert.ok(report.includes('https://youtube.com/shorts/v1'));
});

test('a used-up quota or a lost sign-in on YouTube\'s side stops the pass without failing any Short', async () => {
  const api = fakeYouTube();
  let calls = 0;
  api.upload = async () => { calls += 1; throw Object.assign(new Error('Starting the upload: YouTube\'s daily limit is used up.'), { stop: true }); };
  let queue = await runQueue(startQueue(queueOf(3), NOW), api, NOW);
  assert.equal(calls, 1);
  assert.deepEqual(queue.items.map((item) => [item.state, item.tries]), [['waiting', 0], ['waiting', 0], ['waiting', 0]]);
  assert.ok(queue.log.some((entry) => /Stopped for now/.test(entry.text)));
  queue = await runQueue(queue, fakeYouTube(), new Date(NOW.getTime() + 600000));
  assert.equal(queue.items[0].state, 'uploaded');
});

test('retries never take the count past the daily quota, and a cut-off upload is never sent twice', async () => {
  const api = fakeYouTube({ fail: 99 });
  let queue = startQueue(queueOf(8, { kind: 'interval', minutes: 60 }), NOW);
  queue = await runQueue(queue, api, NOW);
  assert.ok(queue.quota.used <= QUOTA.day, `used ${queue.quota.used}`);
  const cut = fakeYouTube();
  let tries = 0;
  cut.upload = async () => { tries += 1; throw Object.assign(new Error('The upload was cut off.'), { maybeSent: true }); };
  queue = await runQueue(startQueue(queueOf(1), NOW), cut, NOW);
  assert.equal(tries, 1);
  assert.equal(queue.items[0].state, 'failed');
});
