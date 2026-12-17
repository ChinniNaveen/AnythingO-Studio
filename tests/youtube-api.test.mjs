import test from 'node:test';
import assert from 'node:assert/strict';
import { createYouTubeApi, videoResource } from '../electron/youtube-api.mjs';

const item = { video: '/s/1.mp4', thumbnail: '/s/1/thumbnail.jpg', title: 'Short 1', description: 'About it #shorts', tags: ['story'], publishAt: '2026-11-11T16:30:00.000Z' };
function fake() {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url: String(url), ...options });
    if (String(url).includes('uploadType=resumable')) return new Response('', { status: 200, headers: { location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc' } });
    if (String(url).includes('upload_id=abc')) return Response.json({ id: 'v1', status: { uploadStatus: 'uploaded', privacyStatus: 'private', publishAt: item.publishAt } });
    if (String(url).includes('thumbnails/set')) return Response.json({});
    if (String(url).includes('/videos?part=status,processingDetails')) return Response.json({ items: [{ status: { uploadStatus: 'processed' }, processingDetails: { processingStatus: 'succeeded' } }] });
    if (String(url).includes('/channels?')) return Response.json({ items: [{ id: 'UC1', snippet: { title: 'My Channel' } }] });
    return new Response('', { status: 404 });
  };
  const api = createYouTubeApi({ fetcher, headers: async () => ({ Authorization: 'Bearer t', 'x-goog-user-project': 'p' }), readFile: async (file) => Buffer.from(`bytes of ${file}`) });
  return { api, calls };
}

test('videos.insert is resumable, Private with publishAt in UTC, not made for kids', async () => {
  const { api, calls } = fake();
  const video = await api.upload(item);
  assert.equal(video.id, 'v1');
  const [start, put] = calls;
  assert.match(start.url, /^https:\/\/www\.googleapis\.com\/upload\/youtube\/v3\/videos\?uploadType=resumable&part=snippet,status$/);
  assert.equal(start.method, 'POST');
  assert.equal(start.headers['x-upload-content-type'], 'video/mp4');
  assert.equal(start.headers.Authorization, 'Bearer t');
  assert.equal(start.headers['x-goog-user-project'], undefined);
  const body = JSON.parse(start.body);
  assert.deepEqual(body.status, { privacyStatus: 'private', publishAt: '2026-11-11T16:30:00.000Z', selfDeclaredMadeForKids: false, embeddable: true });
  assert.deepEqual([body.snippet.title, body.snippet.description, body.snippet.tags], ['Short 1', 'About it #shorts', ['story']]);
  assert.equal(put.method, 'PUT');
  assert.equal(put.body.toString(), 'bytes of /s/1.mp4');
  assert.throws(() => videoResource({ ...item, publishAt: null }), /publish time/);
});

test('thumbnail, processing and channel calls', async () => {
  const { api, calls } = fake();
  assert.equal(await api.processing('v1'), 'succeeded');
  await api.thumbnail('v1', item.thumbnail);
  assert.match(calls[1].url, /\/upload\/youtube\/v3\/thumbnails\/set\?videoId=v1&uploadType=media$/);
  assert.equal(calls[1].headers['content-type'], 'image/jpeg');
  assert.deepEqual(await api.channel(), { id: 'UC1', title: 'My Channel' });
});

test('a used-up quota is said in plain words', async () => {
  const api = createYouTubeApi({ headers: async () => ({ Authorization: 'Bearer t' }), readFile: async () => Buffer.from('x'),
    fetcher: async () => Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 }) });
  await assert.rejects(api.upload(item), /daily limit/);
});

test('quota, an expired sign-in and a cut-off upload are marked so the queue stops or never sends twice', async () => {
  const quota = createYouTubeApi({ headers: async () => ({ Authorization: 'Bearer t' }), readFile: async () => Buffer.from('x'),
    fetcher: async () => Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 }) });
  await assert.rejects(quota.upload(item), (error) => error.stop === true);
  const signedOut = createYouTubeApi({ headers: async () => { throw new Error('YouTube session expired. Reconnect in Plugins.'); }, readFile: async () => Buffer.from('x') });
  await assert.rejects(signedOut.processing('v1'), (error) => error.stop === true && /expired/.test(error.message));
  const cut = createYouTubeApi({ headers: async () => ({ Authorization: 'Bearer t' }), readFile: async () => Buffer.from('x'),
    fetcher: async (url) => { if (String(url).includes('resumable')) return new Response('', { headers: { location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=1' } }); throw new Error('socket hang up'); } });
  await assert.rejects(cut.upload(item), (error) => error.maybeSent === true && /YouTube Studio/.test(error.message));
});
