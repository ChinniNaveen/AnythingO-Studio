// The few YouTube Data API v3 calls the post queue needs (#64). `headers()` gives the YouTube sign-in's Authorization
// header (electron/google-account.cjs with YOUTUBE). Only the Authorization header is sent: the YouTube channel can
// belong to a different Google account than the Cloud project, and quota goes to the OAuth client's project anyway.
import fs from 'node:fs';

const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';
const MAX_VIDEO = 256 * 1024 * 1024;
const MAX_THUMBNAIL = 2 * 1024 * 1024;

async function failure(response, what) {
  let reason = '';
  try { const body = await response.json(); reason = body?.error?.errors?.[0]?.reason || body?.error?.message || ''; } catch {}
  // `stop`: trying again (or the next Short) can't help until tomorrow or a new sign-in, so the queue stops this pass.
  if (reason === 'quotaExceeded' || reason === 'uploadLimitExceeded' || reason === 'dailyLimitExceeded') return Object.assign(new Error(`${what}: YouTube's daily limit is used up.`), { stop: true });
  if (response.status === 401) return Object.assign(new Error(`${what}: the YouTube sign-in expired. Sign in again in Plugins.`), { stop: true });
  return new Error(`${what} failed (HTTP ${response.status}${reason ? `, ${reason}` : ''}).`);
}

/** The body videos.insert gets: always Private with a publish time, never Public at once, not made for kids. */
export function videoResource(item) {
  if (!item.publishAt) throw new Error('A Short needs a publish time before it is sent.');
  return {
    snippet: { title: item.title, description: item.description || '', tags: item.tags || [], categoryId: '24' },
    status: { privacyStatus: 'private', publishAt: new Date(item.publishAt).toISOString(), selfDeclaredMadeForKids: false, embeddable: true },
  };
}

export function createYouTubeApi({ headers, fetcher = fetch, readFile = (file) => fs.promises.readFile(file) }) {
  const auth = async () => {
    try { return { Authorization: (await headers()).Authorization }; }
    catch (error) { throw Object.assign(new Error(`${error.message} (YouTube sign-in)`), { stop: true }); }
  };
  async function read(file, limit, what) {
    const data = await readFile(file);
    if (data.length > limit) throw new Error(`${what} is too large for YouTube (${Math.round(data.length / 1048576)} MB).`);
    return data;
  }
  return {
    /** The signed-in channel: { id, title }. */
    async channel() {
      const response = await fetcher(`${API}/channels?part=snippet&mine=true`, { headers: await auth(), signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw await failure(response, 'Reading your channel');
      const one = (await response.json()).items?.[0];
      if (!one) throw new Error('This Google account has no YouTube channel yet. Make one on youtube.com first.');
      return { id: one.id, title: one.snippet?.title || '' };
    },
    /** Resumable videos.insert: start a session with the details, then send the file. Returns the video resource. */
    async upload(item) {
      const data = await read(item.video, MAX_VIDEO, 'The video');
      const start = await fetcher(`${UPLOAD}/videos?uploadType=resumable&part=snippet,status`, {
        method: 'POST', body: JSON.stringify(videoResource(item)), signal: AbortSignal.timeout(60000),
        headers: { ...await auth(), 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'video/mp4', 'x-upload-content-length': String(data.length) },
      });
      if (!start.ok) throw await failure(start, 'Starting the upload');
      const session = start.headers.get('location');
      if (!session?.startsWith('https://www.googleapis.com/')) throw new Error('YouTube did not give an upload address.');
      // Once the file is on its way, YouTube may have the video even if the answer never comes: never send it twice.
      let sent;
      try { sent = await fetcher(session, { method: 'PUT', body: data, headers: { ...await auth(), 'content-type': 'video/mp4' }, signal: AbortSignal.timeout(30 * 60000) }); }
      catch (error) { throw Object.assign(new Error(`The upload was cut off (${error.message}). It may be on YouTube anyway: check YouTube Studio before adding it again.`), { maybeSent: true }); }
      if (!sent.ok) throw Object.assign(await failure(sent, 'Uploading the video'), { maybeSent: sent.status >= 500 });
      return sent.json();
    },
    /** processingDetails.processingStatus: processing, succeeded, failed or terminated. */
    async processing(id) {
      const response = await fetcher(`${API}/videos?part=status,processingDetails&id=${encodeURIComponent(id)}`, { headers: await auth(), signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw await failure(response, 'Checking the video');
      const video = (await response.json()).items?.[0];
      if (!video) return 'terminated';
      if (video.status?.uploadStatus === 'rejected') return 'rejected';
      return video.processingDetails?.processingStatus || 'processing';
    },
    async thumbnail(id, file) {
      const data = await read(file, MAX_THUMBNAIL, 'The thumbnail');
      const response = await fetcher(`${UPLOAD}/thumbnails/set?videoId=${encodeURIComponent(id)}&uploadType=media`, {
        method: 'POST', body: data, headers: { ...await auth(), 'content-type': /\.png$/i.test(file) ? 'image/png' : 'image/jpeg' }, signal: AbortSignal.timeout(120000) });
      if (!response.ok) throw await failure(response, 'Setting the thumbnail');
    },
  };
}
