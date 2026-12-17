// Walk speed matched to the path: a walk clip plays as far through its cycle as the actor has walked,
// so one loop of the clip covers exactly one stride and the feet don't slide.
export const STRIDE_LIMITS = { min: 0.2, max: 6 };

/** Metres one loop of the clip covers: the character's own setting, else what the clip's root travels, else none. */
export function strideOf(setting, measured) {
  const pick = Number(setting) > 0 ? Number(setting) : Number(measured);
  return pick >= STRIDE_LIMITS.min && pick <= STRIDE_LIMITS.max ? pick : 0;
}

/** Seconds into the clip. With a stride, the clip follows distance walked (standing still holds the pose); without, the clock. */
export function clipTime({ seconds, distance, stride, duration }) {
  if (!(duration > 0)) return 0;
  const time = stride > 0 ? (distance / stride) * duration : seconds;
  return ((time % duration) + duration) % duration;
}
