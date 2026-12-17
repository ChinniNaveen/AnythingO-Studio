// Deterministic Three.js render helpers for 3D Studio (works without Blender installed).
// Produces the same shot stills, per-shot MP4s, previs.mp4, renders.json, and shot-handoff.json
// shapes as electron/blender_scene.py so Local H3 (Canny) and Online Reference Video work identically.
import path from 'node:path';
import { describeWeatherPrompt } from '../src/studio-weather.mjs';
import { describeCrowdsPrompt } from '../src/studio-crowds.mjs';

export const THREE_RENDER_PRESETS = Object.freeze({
  hd: Object.freeze({ id: 'hd', width: 1280, height: 720, label: '1280×720 (HD)' }),
  h3: Object.freeze({ id: 'h3', width: 1152, height: 640, label: '1152×640 (H3 Native)' }),
  draft: Object.freeze({ id: 'draft', width: 960, height: 540, label: '960×540 (Fast)' }),
});

export function threeRenderPreset(quality = 'hd') {
  return THREE_RENDER_PRESETS[quality] || THREE_RENDER_PRESETS.hd;
}

/** Compute deterministic 1-based Blender-compatible frame ranges and [begin, mid, end] still offsets for each shot. */
export function threeRenderTimeline(plan) {
  const fps = plan?.fps === 24 ? 24 : 12;
  const rawShots = Array.isArray(plan?.shots) ? plan.shots : [];
  let cursor = 1;
  const shots = rawShots.map((shot, index) => {
    const duration = Math.max(0.1, Number(shot?.duration) || 1);
    const frameCount = Math.max(2, Math.round(duration * fps));
    const start = cursor;
    const end = start + frameCount - 1;
    cursor = end + 1;
    const mid = Math.floor((frameCount - 1) / 2);
    const last = frameCount - 1;
    return {
      index,
      id: shot?.id || `shot-${index + 1}`,
      title: shot?.title || `Shot ${index + 1}`,
      duration,
      start,
      end,
      frameCount,
      stills: [0, mid, last],
    };
  });
  return { fps, totalFrames: Math.max(0, cursor - 1), shots };
}

/** FFmpeg arguments to encode deterministic shot PNG frames (`f00001.png`...) into an H.264 MP4. */
export function threeShotEncodeArgs({ framesDir, fps = 12, output }) {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-framerate',
    String(fps),
    '-i',
    path.join(framesDir, 'f%05d.png'),
    '-vf',
    'scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '18',
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    '-fflags',
    '+bitexact',
    '-movflags',
    '+faststart',
    output,
  ];
}

/** FFmpeg arguments to concatenate already-encoded per-shot MP4 clips into `previs.mp4`. */
export function threeConcatArgs({ listFile, output }) {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listFile,
    '-c',
    'copy',
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    '-fflags',
    '+bitexact',
    '-movflags',
    '+faststart',
    output,
  ];
}

/** Decode and size-check a `data:image/png;base64,...` frame sent from the 3D Studio renderer. */
export function pngBufferFromDataUrl(dataUrl) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || '').trim());
  if (!match) throw new Error('Invalid PNG frame data.');
  const buffer = Buffer.from(match[1], 'base64');
  if (!buffer.length || buffer.length > 12 * 1024 * 1024) throw new Error('Rendered frame size is out of bounds.');
  return buffer;
}

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Accepts either binary PNG Uint8Array/Buffer or legacy dataUrl for zero-copy IPC upgrade compatibility. */
export function pngBufferFromFrame(bytes, dataUrl) {
  if (bytes && (Buffer.isBuffer(bytes) || ArrayBuffer.isView(bytes) || bytes instanceof ArrayBuffer)) {
    const buf = Buffer.isBuffer(bytes)
      ? bytes
      : ArrayBuffer.isView(bytes)
        ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : Buffer.from(bytes);
    if (buf.byteLength < 8 || buf.byteLength > 16 * 1024 * 1024 || !buf.subarray(0, 8).equals(PNG_HEADER)) {
      throw new Error('Invalid binary PNG frame data.');
    }
    return buf;
  }
  return pngBufferFromDataUrl(dataUrl);
}

/** Build `shot-handoff.json` and `renders.json` matching Blender output schema for downstream consumers. */
export function buildThreeHandoff({ plan, shotsOutput, fps, width, height, includeDepth = false }) {
  const weatherCue = describeWeatherPrompt(plan?.weather);
  const crowdsCue = describeCrowdsPrompt(plan?.crowds);
  const handoffShots = (plan?.shots || []).map((shot, index) => {
    const out = shotsOutput[index] || {};
    const frames = Array.isArray(out.frames) ? out.frames : [];
    const shotTag = String(index + 1).padStart(2, '0');
    const draft = (shot?.prompt || '').trim() || [
      plan?.location,
      plan?.style,
      weatherCue ? `Weather: ${weatherCue}` : '',
      crowdsCue ? `Crowds: ${crowdsCue}` : '',
      shot?.action,
      `Framing: ${shot?.camera || 'wide'}`,
      `Camera movement: ${shot?.movement || 'static'}`,
      `Stand-in movement: ${shot?.characterMovement || 'still'}`,
    ].filter(Boolean).join('\n');
    return {
      title: shot?.title || `Shot ${index + 1}`,
      startFrame: out.start,
      endFrame: out.end,
      firstFrame: frames[0] || '',
      lastFrame: frames[frames.length - 1] || '',
      cameraPath: Array.isArray(out.cameraSamples) ? out.cameraSamples : [],
      draftPrompt: draft,
      motionReference: `shot-${shotTag}-motion.mp4`,
      ...(includeDepth ? { depthVideo: `shot-${shotTag}-depth.mp4` } : {}),
    };
  });

  const handoff = {
    version: 1,
    engine: 'three',
    fps,
    coordinates: 'Three.js world, Y up',
    resolution: [width, height],
    scene: plan?.title || 'Untitled scene',
    ...(plan?.renderStyle ? { renderStyle: plan.renderStyle } : {}),
    ...(plan?.weather ? { weather: plan.weather, ...(weatherCue ? { weatherCue } : {}) } : {}),
    ...(Array.isArray(plan?.crowds) && plan.crowds.length ? { crowds: plan.crowds, ...(crowdsCue ? { crowdsCue } : {}) } : {}),
    motionReference: 'previs.mp4',
    ...(includeDepth ? { depthReference: 'previs-depth.mp4' } : {}),
    shots: handoffShots,
    characterMotion: (plan?.characters || [])
      .filter((person) => person?.animation)
      .map((person) => ({ name: person.name, clip: person.animation })),
    assetCredits: (plan?.props || [])
      .filter((prop) => prop?.credit)
      .map((prop) => prop.credit),
  };

  const renders = {
    engine: 'three',
    ...(plan?.renderStyle ? { renderStyle: plan.renderStyle } : {}),
    shots: shotsOutput,
  };

  return { handoff, renders };
}
