// The mix pass (Naveen 15 Nov 2026: "we need to use mixing and mastering techniques"; item 4 of the music and voice
// proposal). The PC's mix_pass.py for First Rain, made general: every part of a written song.json is seated on a stage
// and cleaned by what it is, before the final render. From KB ai-music/mixing-and-mastering-for-powerful-music.md:
// 1. stage seating (depth_m), one shared reverb; 2. clean lows (a high-pass on parts that don't need them) and less mud
// near 300 Hz; 3. air and presence for phone speakers; 4. mono safety (narrower piano and harp, lows mono below 120 Hz);
// 5. phone bass (light saturation); 6. the master: bus glue, -14 LUFS, peaks under -1 dB (music-skill's limiter).
// It never changes a note, and it keeps the writer's pan and level. It only reads and writes the song's JSON.

// family: depth on the stage (m), high-pass (Hz), EQ [[Hz, dB]], stereo width, extras.
export const SEATS = {
  lead: { depth_m: 0.5, highpass: 150, eq: [[3000, 1.5], [10000, 2.5]], width: 0.4 },
  violins: { depth_m: 1.5, highpass: 160, eq: [[6000, 2], [11000, 3]], width: 0.7 },
  violas: { depth_m: 2.5, highpass: 120, eq: [[7000, 1]], width: 0.7 },
  cellos: { depth_m: 2.5, highpass: 55, eq: [[300, -2]], width: 0.7 },
  bass: { depth_m: 3.5, highpass: 30, eq: [[60, 2]], width: 0.6, saturate: 0.2 },
  horns: { depth_m: 7, highpass: 80, eq: [[400, -1]], width: 0.7, facing: 'back' },
  brass: { depth_m: 6, highpass: 80, eq: [[400, -1]], width: 0.7 },
  guitar: { depth_m: 2, highpass: 90, eq: [[300, -1.5], [5000, 1.5]], width: 0.7 },
  piano: { depth_m: 3, highpass: 60, eq: [[300, -2], [10000, 3]], width: 0.6 },
  harp: { depth_m: 3.5, highpass: 80, eq: [[10000, 3]], width: 0.6 },
  bells: { depth_m: 5, highpass: 300, eq: [[10000, 3]], width: 0.6 },
  pad: { depth_m: 3, highpass: 120, eq: [[300, -2]], width: 0.8 },
  choir: { depth_m: 9, highpass: 110, eq: [[300, -2.5], [5000, 1.5]], width: 0.9 },
  timpani: { depth_m: 9, highpass: 35, eq: [], width: 0.7 },
  cymbals: { depth_m: 9, highpass: 200, eq: [[11000, 3]], width: 0.8 },
  drums: { depth_m: 4, highpass: 30, eq: [[11000, 1.5]], width: 0.8 },
  other: { depth_m: 3, highpass: 80, eq: [[300, -1.5]], width: 0.8 },
};

const WORDS = [
  [/bassoon/, 'lead'], [/timpani/, 'timpani'], [/cymbal|crash|ride/, 'cymbals'],
  [/drum|kick|snare|hat|perc|tabla|thavil|parai|mridang|dhol|clap|shaker|tom\b/, 'drums'],
  [/choir|vocal_?ah|aah|ooh/, 'choir'], [/pad|drone|tanpura|swell/, 'pad'],
  [/celesta|glock|bell|marimba|vibra|music_?box|chime/, 'bells'], [/harp/, 'harp'],
  [/piano|keys|rhodes|epiano/, 'piano'], [/contra|double_?bass|basses|bass|808|sub/, 'bass'],
  [/cello/, 'cellos'], [/viola/, 'violas'], [/violin|strings?_hi|first_?strings/, 'violins'], [/horn/, 'horns'],
  [/trumpet|trombone|tuba|brass/, 'brass'], [/guitar|sitar|veena/, 'guitar'],
  [/flute|bansuri|clarinet|oboe|shehnai|nadaswaram|whistle|lead|melody|voice|vocal|sax/, 'lead'],
  [/string/, 'violins'],
];
/** General MIDI programs -> family, for parts whose name says nothing. */
function byProgram(program) {
  const p = Number(program);
  if (!Number.isInteger(p)) return '';
  if (p <= 7) return 'piano';
  if (p === 46) return 'harp';
  if (p === 47) return 'timpani';
  if (p >= 8 && p <= 15) return 'bells';
  if (p >= 24 && p <= 31) return 'guitar';
  if ((p >= 32 && p <= 39) || p === 43) return 'bass';
  if (p === 40 || p === 44 || p === 45 || (p >= 48 && p <= 51)) return 'violins';
  if (p === 41) return 'violas';
  if (p === 42) return 'cellos';
  if (p >= 52 && p <= 54) return 'choir';
  if (p === 60) return 'horns';
  if (p >= 56 && p <= 63) return 'brass';
  if ((p >= 64 && p <= 79) || (p >= 80 && p <= 87)) return 'lead';
  if (p >= 88 && p <= 95) return 'pad';
  if (p >= 104 && p <= 111) return 'guitar';
  if (p >= 112 && p <= 119) return 'drums';
  return '';
}

/** What a part is, from its id and name, then its role, then its General MIDI program. */
export function partFamily(track = {}) {
  const words = `${track.id || ''} ${track.name || ''}`.toLowerCase();
  const found = WORDS.find(([re]) => re.test(words));
  if (found) return found[1];
  const role = String(track.role || '').toLowerCase();
  if (role === 'drums') return 'drums';
  if (role === 'bass') return 'bass';
  if (role === 'melody' || role === 'countermelody') return 'lead';
  if (Number(track.bank) === 128) return 'drums';
  return byProgram(track.program) || (role === 'texture' ? 'pad' : 'other');
}

/**
 * The song with the mix pass applied, as a new object, and what was done: { song, seats: [{ id, family }] }. A part
 * keeps its pan, level and anything the writer set for stage depth, high-pass or EQ; a part made with Surge XT or an
 * additive or noise synth is cleaned but not seated (its sound already carries its own space).
 */
export function mixPass(song) {
  const out = JSON.parse(JSON.stringify(song || {}));
  const seats = [];
  for (const track of Array.isArray(out.tracks) ? out.tracks : []) {
    const family = partFamily(track);
    const seat = SEATS[family];
    const mix = (track.mix = track.mix && typeof track.mix === 'object' ? track.mix : {});
    const acoustic = !track.engine || track.engine === 'soundfont';
    if (acoustic && mix.depth_m === undefined) mix.depth_m = seat.depth_m;
    if (mix.highpass === undefined) mix.highpass = seat.highpass;
    if (mix.eq === undefined && seat.eq.length) mix.eq = seat.eq;
    if (mix.width === undefined) mix.width = seat.width;
    if (seat.saturate && mix.saturate === undefined) mix.saturate = seat.saturate;
    if (seat.facing && acoustic && mix.facing === undefined) mix.facing = seat.facing;
    if (acoustic) { delete mix.space; if (mix.reverb_db === undefined) mix.reverb_db = -14; }
    seats.push({ id: String(track.id || ''), family });
  }
  const top = (out.mix = out.mix && typeof out.mix === 'object' ? out.mix : {});
  Object.assign(top, { chain: 'bus', rules: 2, target_lufs: -14, mono_below_hz: 120 });
  if (!top.dynamics) top.dynamics = 'glue';
  if (top.c80_db === undefined) top.c80_db = 6;
  return { song: out, seats };
}
