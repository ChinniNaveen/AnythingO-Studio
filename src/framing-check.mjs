// Framing check and lens feel for 3D Studio shots (issue #192).
// Idea from the knowledge base 3d-sets/skills/blender-film-shot: look at the start, middle and end
// of every shot before a video model sees it, and pick lenses by feel, not by number.

const DEFAULT_FPS = 12;
const SENSOR_HEIGHT_MM = 24; // Blender's default sensor height; blender_scene.py converts fov with it

/** First, middle and last frame of a shot, counted like the shot clock and the Blender build. */
export function framingFrames(duration, fps = DEFAULT_FPS) {
  const rate = Number(fps) > 0 ? Number(fps) : DEFAULT_FPS;
  const seconds = Number(duration) > 0 ? Number(duration) : 1;
  const end = Math.max(1, Math.floor(seconds * rate + 0.5) - 1);
  return [['Start', 0], ['Middle', Math.floor(end / 2)], ['End', end]]
    .map(([label, frame]) => ({ label, frame, progress: frame / end, seconds: frame / rate }));
}

/** Lens by feel (full-frame focal length). Tele is 135 mm: 150 mm would be under Studio's 10° field of view. */
export const LENS_FEELS = [
  { id: 'establishing', name: 'Establishing', mm: 24, use: 'the whole place, scale' },
  { id: 'wide', name: 'Wide', mm: 28, use: 'people in their space' },
  { id: 'story', name: 'Story', mm: 40, use: 'natural, most shots' },
  { id: 'hero', name: 'Hero', mm: 85, use: 'a person, background soft' },
  { id: 'close', name: 'Close-up', mm: 100, use: 'face or hands' },
  { id: 'tele', name: 'Tele', mm: 135, use: 'far away, flat space' },
];

const degrees = (radians) => radians * 180 / Math.PI;
export const fovForMm = (mm) => degrees(2 * Math.atan(SENSOR_HEIGHT_MM / (2 * mm)));
export const mmForFov = (fov) => SENSOR_HEIGHT_MM / (2 * Math.tan(fov * Math.PI / 360));

/** The feel a camera's vertical field of view matches (within 2.5 % of the focal length), else null (Custom). */
export function lensFeelFor(fov) {
  const mm = mmForFov(Number(fov));
  return LENS_FEELS.find(feel => Math.abs(mm - feel.mm) / feel.mm <= 0.025) ?? null;
}
