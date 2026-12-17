// Clean-room Deterministic 3D Weather, Surface Wetness & Vegetation Wind for AnythingO Studio (MIT).
// Pure ESM (zero DOM / zero Three.js dependency): closed-form analytic evaluation `sampleWeatherAt(weather, t)`
// guarantees byte-identical results whether scrubbed forward, backward, or jumped directly to any timestamp `t`,
// preserving zero idle rAF and deterministic Three.js / Blender exports.
// Inspired by MIT-licensed analytic weather evaluation patterns from HBAI-Ltd/Toonflow-app (trumanMap).

export const WEATHER_KINDS = Object.freeze(['none', 'rain', 'snow', 'fog', 'dust']);

export const WEATHER_VOLUME = Object.freeze({
  width: 24,
  height: 14,
  depth: 24,
  maxParticles: 420,
});

/** Six 1-click visual weather presets rendered as swatch chips in 3D Studio Scene settings. */
export const WEATHER_PRESETS = Object.freeze([
  Object.freeze({
    id: 'clear',
    label: 'Clear',
    subtitle: 'Dry air & calm wind',
    swatch: 'linear-gradient(155deg, #4b82bd 0%, #8bc0e8 60%, #e8dcc0 100%)',
    weather: Object.freeze({ kind: 'none', intensity: 0, wind: 0, windAngle: 35, wetness: 0 }),
  }),
  Object.freeze({
    id: 'rain',
    label: 'Rain',
    subtitle: 'Steady rain & wet ground',
    swatch: 'linear-gradient(155deg, #1b2838 0%, #3d5673 55%, #7ea0bf 100%)',
    weather: Object.freeze({ kind: 'rain', intensity: 0.65, wind: 0.35, windAngle: 35, wetness: 0.75 }),
  }),
  Object.freeze({
    id: 'storm',
    label: 'Storm',
    subtitle: 'Heavy driving rain & gusts',
    swatch: 'linear-gradient(155deg, #0b111c 0%, #24344d 56%, #597294 100%)',
    weather: Object.freeze({ kind: 'rain', intensity: 1.0, wind: 0.85, windAngle: 55, wetness: 1.0 }),
  }),
  Object.freeze({
    id: 'snow',
    label: 'Snow',
    subtitle: 'Drifting flakes & cool mist',
    swatch: 'linear-gradient(155deg, #5a6d85 0%, #a8bdd4 56%, #eef5fc 100%)',
    weather: Object.freeze({ kind: 'snow', intensity: 0.65, wind: 0.25, windAngle: 20, wetness: 0.2 }),
  }),
  Object.freeze({
    id: 'fog',
    label: 'Mist / Fog',
    subtitle: 'Dense low haze & damp stone',
    swatch: 'linear-gradient(155deg, #4d5866 0%, #8694a3 58%, #cbd4de 100%)',
    weather: Object.freeze({ kind: 'fog', intensity: 0.72, wind: 0.15, windAngle: 0, wetness: 0.35 }),
  }),
  Object.freeze({
    id: 'dust',
    label: 'Dust Wind',
    subtitle: 'Warm haze & brisk wind',
    swatch: 'linear-gradient(155deg, #59432d 0%, #a87f52 58%, #dfb98a 100%)',
    weather: Object.freeze({ kind: 'dust', intensity: 0.6, wind: 0.65, windAngle: 110, wetness: 0 }),
  }),
]);

const clamp = (v, lo, hi, fallback) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : fallback);
const round3 = (n) => Math.round(n * 1000) / 1000;
const posMod = (a, m) => ((a % m) + m) % m;

/**
 * Normalize optional `plan.weather`.
 * Returns `null` when weather is clear/inactive (`kind === 'none'` and `wetness === 0` and `wind === 0`)
 * so legacy `.scene` plans omit `plan.weather` cleanly.
 */
export function normalizeWeather(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const kind = WEATHER_KINDS.includes(input.kind) ? input.kind : 'none';
  const intensity = kind === 'none' ? 0 : round3(clamp(input.intensity, 0, 1, 0.6));
  const wind = round3(clamp(input.wind, 0, 1, 0));
  const rawAngle = Number(input.windAngle);
  const windAngle = Number.isFinite(rawAngle) ? round3(((rawAngle % 360) + 360) % 360) : 35;
  const wetness = round3(clamp(input.wetness, 0, 1, kind === 'rain' ? 0.65 : 0));

  if (kind === 'none' && wetness <= 1e-4 && wind <= 1e-4) return null;
  return { kind, intensity, wind, windAngle, wetness };
}

/** Identify which quick preset swatch matches the active `plan.weather` (or `'custom'`). */
export function activeWeatherPresetId(weather) {
  const norm = normalizeWeather(weather);
  if (!norm) return 'clear';
  for (const preset of WEATHER_PRESETS) {
    const pw = preset.weather;
    if (
      pw.kind === norm.kind &&
      Math.abs(pw.intensity - norm.intensity) <= 0.08 &&
      Math.abs(pw.wind - norm.wind) <= 0.1 &&
      Math.abs(pw.wetness - norm.wetness) <= 0.1
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

/**
 * Closed-form analytic weather evaluator at exact timestamp `t` (seconds).
 * Zero stateful accumulation: `sampleWeatherAt(w, 3.75)` is identical regardless of prior history.
 */
export function sampleWeatherAt(rawWeather, timeSeconds = 0) {
  const t = Number.isFinite(Number(timeSeconds)) ? Number(timeSeconds) : 0;
  const w = normalizeWeather(rawWeather);
  if (!w) {
    return {
      active: false,
      kind: 'none',
      time: t,
      intensity: 0,
      wind: 0,
      windAngle: 35,
      windDir: [Math.cos((35 * Math.PI) / 180), Math.sin((35 * Math.PI) / 180)],
      gust: 0,
      windTravel: 0,
      swayX: 0,
      swayZ: 0,
      wetness: 0,
      roughnessScale: 1,
      albedoScale: 1,
      particleCount: 0,
      fallSpeed: 0,
      driftSpeed: 0,
      tiltRad: 0,
    };
  }

  const rad = (w.windAngle * Math.PI) / 180;
  const wx = Math.cos(rad);
  const wz = Math.sin(rad);

  // Smooth multi-harmonic gust envelope (analytic derivative of windTravel below)
  const g1 = 0.28 * Math.sin(0.65 * t + 0.4);
  const g2 = 0.16 * Math.sin(1.73 * t + 1.9);
  const gustFactor = Math.max(0.25, 0.72 + g1 + g2);
  const gust = round3(w.wind * gustFactor);

  // Exact closed-form integral of gustFactor over [0, t] (zero dt integration drift!)
  const integral =
    0.72 * t +
    (0.28 / 0.65) * (Math.cos(0.4) - Math.cos(0.65 * t + 0.4)) +
    (0.16 / 1.73) * (Math.cos(1.9) - Math.cos(1.73 * t + 1.9));
  const windTravel = round3(w.wind * integral);

  // Vegetation wind sway vector in metres at top of canopy (used by vertex shader uniforms)
  const swayAmp = w.wind * (0.14 + 0.28 * gustFactor);
  const swayX = round3(wx * swayAmp);
  const swayZ = round3(wz * swayAmp);

  // Surface wetness response
  const roughnessScale = round3(Math.max(0.12, 1 - w.wetness * 0.55));
  const albedoScale = round3(Math.max(0.65, 1 - w.wetness * 0.18));

  // Particle layer parameters (rain, snow, dust; fog has 0 geometric streaks)
  let particleCount = 0;
  let fallSpeed = 0;
  let driftSpeed = 0;
  let tiltRad = 0;
  if (w.kind === 'rain' && w.intensity > 0.01) {
    particleCount = Math.max(40, Math.min(WEATHER_VOLUME.maxParticles, Math.round(90 + w.intensity * 330)));
    fallSpeed = 13.5 + w.intensity * 5.5;
    driftSpeed = w.wind * 6.5;
    tiltRad = Math.atan2(driftSpeed, fallSpeed);
  } else if (w.kind === 'snow' && w.intensity > 0.01) {
    particleCount = Math.max(40, Math.min(WEATHER_VOLUME.maxParticles, Math.round(80 + w.intensity * 260)));
    fallSpeed = 1.5 + w.intensity * 0.9;
    driftSpeed = w.wind * 2.8;
    tiltRad = 0;
  } else if (w.kind === 'dust' && w.intensity > 0.01) {
    particleCount = Math.max(30, Math.min(WEATHER_VOLUME.maxParticles, Math.round(60 + w.intensity * 200)));
    fallSpeed = 0.25 + w.intensity * 0.25;
    driftSpeed = 2.0 + w.wind * 7.5;
    tiltRad = 0;
  }

  return {
    active: true,
    kind: w.kind,
    time: t,
    intensity: w.intensity,
    wind: w.wind,
    windAngle: w.windAngle,
    windDir: [round3(wx), round3(wz)],
    gust,
    windTravel,
    swayX,
    swayZ,
    wetness: w.wetness,
    roughnessScale,
    albedoScale,
    particleCount,
    fallSpeed: round3(fallSpeed),
    driftSpeed: round3(driftSpeed),
    tiltRad: round3(tiltRad),
  };
}

/** Generate deterministic particle seed table `[ux, uy, uz, speedJitter, phase]` (0..1). */
export function createWeatherSeeds(count = WEATHER_VOLUME.maxParticles, seed = 20261127) {
  let a = (Number(seed) >>> 0) || 1;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    rows.push([
      rng(),
      rng(),
      rng(),
      0.82 + rng() * 0.36,
      rng() * Math.PI * 2,
    ]);
  }
  return rows;
}

/**
 * Pure closed-form transform for one precipitation/dust particle wrapped inside a box centered on `center`.
 * Zero frame-to-frame state; identical at any timestamp `t`.
 */
export function evaluateWeatherParticle(seedRow, sample, center = [0, 0, 0]) {
  const [ux, uy, uz, speedJitter, phase] = seedRow;
  const { width, height, depth } = WEATHER_VOLUME;
  const t = sample.time;
  const [wx, wz] = sample.windDir;
  const cx = Number.isFinite(center[0]) ? center[0] : 0;
  const cz = Number.isFinite(center[2]) ? center[2] : 0;

  const driftDist = sample.driftSpeed * speedJitter * (t + sample.windTravel * 0.35);
  let dx = ux * width + wx * driftDist;
  let dz = uz * depth + wz * driftDist;
  if (sample.kind === 'snow') {
    dx += Math.sin(t * 1.45 + phase) * 0.55;
    dz += Math.cos(t * 1.15 + phase * 1.3) * 0.55;
  } else if (sample.kind === 'dust') {
    dx += Math.sin(t * 0.9 + phase) * 0.8;
    dz += Math.cos(t * 0.7 + phase) * 0.8;
  }

  const x = cx - width / 2 + posMod(dx, width);
  const z = cz - depth / 2 + posMod(dz, depth);
  const y = posMod(uy * height - sample.fallSpeed * speedJitter * t, height);

  if (sample.kind === 'rain') {
    const len = 0.42 + sample.intensity * 0.34;
    return {
      x: round3(x),
      y: round3(y),
      z: round3(z),
      rx: round3(wz * sample.tiltRad),
      ry: 0,
      rz: round3(-wx * sample.tiltRad),
      sx: 0.018,
      sy: round3(len),
      sz: 0.018,
    };
  }
  if (sample.kind === 'snow') {
    const size = 0.065 + (speedJitter - 0.82) * 0.08;
    return {
      x: round3(x),
      y: round3(y),
      z: round3(z),
      rx: 0,
      ry: round3(phase + t * 0.8),
      rz: 0,
      sx: round3(size),
      sy: round3(size),
      sz: round3(size),
    };
  }
  // Dust mote
  const size = 0.05 + (speedJitter - 0.82) * 0.09;
  return {
    x: round3(x),
    y: round3(0.2 + y * 0.55),
    z: round3(z),
    rx: 0,
    ry: round3(phase),
    rz: 0,
    sx: round3(size * 1.5),
    sy: round3(size * 0.7),
    sz: round3(size * 1.5),
  };
}

/** Combine lighting fog preset with active weather visibility tightening. */
export function computeWeatherFog(baseFog, rawWeather, skyColor = '#223346') {
  const w = normalizeWeather(rawWeather);
  if (!w || w.kind === 'none' || w.intensity <= 0.01) return baseFog || null;

  const weatherColor =
    w.kind === 'fog' ? '#95a3b3' :
    w.kind === 'snow' ? '#a6b8cc' :
    w.kind === 'dust' ? '#8c7258' :
    (baseFog?.color || skyColor);

  const targetNear =
    w.kind === 'fog' ? Math.max(3, 16 - w.intensity * 11) :
    w.kind === 'dust' ? Math.max(5, 20 - w.intensity * 11) :
    w.kind === 'snow' ? Math.max(6, 22 - w.intensity * 10) :
    Math.max(8, 24 - w.intensity * 10);

  const targetFar =
    w.kind === 'fog' ? Math.max(16, 48 - w.intensity * 28) :
    w.kind === 'dust' ? Math.max(20, 56 - w.intensity * 26) :
    w.kind === 'snow' ? Math.max(22, 62 - w.intensity * 26) :
    Math.max(26, 72 - w.intensity * 28);

  if (!baseFog) {
    return { color: weatherColor, near: round3(targetNear), far: round3(targetFar) };
  }
  return {
    color: w.kind === 'rain' ? baseFog.color : weatherColor,
    near: round3(Math.min(baseFog.near, targetNear)),
    far: round3(Math.min(baseFog.far, targetFar)),
  };
}

/** Concise weather descriptor string for `shot-handoff.json` and `camera-brief.mjs` prompts. */
export function describeWeatherPrompt(rawWeather) {
  const w = normalizeWeather(rawWeather);
  if (!w) return '';
  const parts = [];
  if (w.kind === 'rain') {
    if (w.intensity >= 0.85) parts.push('heavy storm rain');
    else if (w.intensity >= 0.45) parts.push('steady rain');
    else parts.push('light drizzle');
  } else if (w.kind === 'snow') {
    parts.push(w.intensity >= 0.7 ? 'heavy snowfall' : 'soft falling snow');
  } else if (w.kind === 'fog') {
    parts.push(w.intensity >= 0.65 ? 'dense atmospheric mist' : 'light morning mist');
  } else if (w.kind === 'dust') {
    parts.push(w.intensity >= 0.65 ? 'swirling dust storm haze' : 'drifting dust haze');
  }

  if (w.wetness >= 0.7) parts.push('wet reflective ground');
  else if (w.wetness >= 0.25) parts.push('damp surfaces');

  if (w.wind >= 0.7) parts.push('strong gusty wind');
  else if (w.wind >= 0.3) parts.push('gusty wind');
  else if (w.wind >= 0.12) parts.push('gentle breeze');

  return parts.join(', ');
}
