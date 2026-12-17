// Studio Cut (#91, #92): the timeline a person and an agent edit together, saved as <name>.cut.json. Pure: no Electron,
// no ffmpeg, no files. Every command returns { cut, inverse, done }: the new cut (the old one is never changed), the
// command that undoes it, and the command as it was done (with any new ids filled in, so redo makes the same ids).
// The COMMANDS table below is the one definition both the checks here and the agent's tool schemas come from.
// Times are seconds. Sizes and positions in a style are fractions of the frame (0.5 = the middle).
//
// This file is also copied into the agent plugin folder (package.json extraResources), so it must import nothing.

export const CUT_VERSION = 1;
export const LANE_KINDS = ['video', 'overlay', 'title', 'caption', 'sound'];
// #166: a film mix keeps its sound apart. Every cut has five sound lanes (kind 'sound'). The first keeps the old id
// 'sound' (shown as Score), so a cut made before opens and exports the same; the others are added to it, empty.
export const SOUND_LANES = ['sound', 'songs', 'dialogue', 'effects', 'ambience'];
// #244: the overlay lane holds pictures (a logo, a sticker) drawn above the video and below the titles. It comes last
// in the file, so the lanes of a cut made before keep their places; the Editor shows it under the video lane.
export const LANE_IDS = ['video', 'title', 'caption', ...SOUND_LANES, 'overlay'];
/** The sound lanes that dip under talking: music and room tone, not the talking itself or the effects. */
export const DUCKED_LANES = new Set(['sound', 'songs', 'ambience']);
const laneKind = (id) => (SOUND_LANES.includes(id) ? 'sound' : id);
// #270: multi-track. A cut can have more lanes of each kind (a second video track drawn over the first, more sound
// tracks). Studio's own lanes keep their ids; a sound lane's role says what it holds, so the dip and the talking follow
// the role, not the id. Upper video lanes (later in the file) are drawn over the ones before them.
export const SOUND_ROLES = ['music', 'songs', 'voice', 'effects', 'ambience'];
const FIXED_ROLE = { sound: 'music', songs: 'songs', dialogue: 'voice', effects: 'effects', ambience: 'ambience' };
/** What a sound lane holds: music, songs, voice, effects or ambience. '' for other lanes. */
export const laneRole = (lane) => (lane?.kind === 'sound' ? (SOUND_ROLES.includes(lane.role) ? lane.role : FIXED_ROLE[lane.id] || 'music') : '');
const DUCKED_ROLES = new Set(['music', 'songs', 'ambience']);
/** True for a lane that dips under talking (music, songs, room tone). */
export const laneDucks = (lane) => DUCKED_ROLES.has(laneRole(lane));
export const ROLE_NAMES = { music: 'Music', songs: 'Songs', voice: 'Voice', effects: 'Effects', ambience: 'Ambience' };
const KIND_NAMES = { video: 'Video', overlay: 'On top', title: 'Titles', caption: 'Captions', sound: 'Audio' };
/** What the Editor calls Studio's own lanes. */
export const OWN_LANE_NAMES = { video: 'Video', overlay: 'On top', title: 'Titles', caption: 'Captions', sound: 'Score', songs: 'Songs', dialogue: 'Dialogue', effects: 'Effects', ambience: 'Ambience' };
/** Studio's own lanes: they are always in the file (an empty one is hidden in the Editor) and are never removed. */
export const isOwnLane = (lane) => LANE_IDS.includes(lane?.id);
/** The lane Studio keeps for each sound role. */
export const ROLE_LANE = { music: 'sound', songs: 'songs', voice: 'dialogue', effects: 'effects', ambience: 'ambience' };
const SOUND_FILE = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
/** A sound file by its name (no picture in it). */
export const isSoundFile = (file) => SOUND_FILE.test(String(file || ''));
const NAME_ROLES = [['voice', 'voice|voices|line|lines|dialogue|dialog|vo|narration|narrator|speech'], ['effects', 'sfx|fx|foley|effect|effects|whoosh'], ['ambience', 'amb|ambience|ambiance|room|roomtone|atmos'], ['music', 'music|score|bgm|theme']];
/**
 * What a sound file is (#270), from words in its name, then its folder's (05-voice), then its length: voice, effects,
 * ambience or music (songs only by choice). A short sound with no telling words (5 s or less) is an effect; anything else is music.
 */
export function soundRole(file, seconds) {
  const parts = String(file || '').toLowerCase().split(/[\\/]/);
  const has = (text, words) => new RegExp(`(^|[^a-z])(${words})([^a-z]|$)`).test(text);
  for (const text of [parts.at(-1).replace(/\.[a-z0-9]+$/, ''), parts.at(-2) || '']) for (const [role, words] of NAME_ROLES) if (has(text, words)) return role;
  return Number(seconds) > 0 && Number(seconds) <= 5 ? 'effects' : 'music';
}
/**
 * What the Editor calls a lane (#270): its own name, Studio's name for its own lanes, or the kind (or sound role) and a
 * number for added ones, such as Video 2 or Voice 2.
 */
export function laneName(cut, lane) {
  if (!lane) return '';
  if (lane.name) return lane.name;
  // The first video lane is Video 1 once there are more, so Video 1, Video 2 read as a pair.
  if (isOwnLane(lane)) return lane.id === 'video' && (cut?.lanes || []).filter((l) => l.kind === 'video').length > 1 ? 'Video 1' : OWN_LANE_NAMES[lane.id];
  const role = laneRole(lane);
  const alike = (cut?.lanes || []).filter((l) => l.kind === lane.kind && laneRole(l) === role);
  return `${role ? ROLE_NAMES[role] : KIND_NAMES[lane.kind] || lane.id} ${Math.max(1, alike.indexOf(lane) + 1)}`;
}
const LANE_ID = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$', description: 'A lane id from cut_read: video, title, caption, overlay, sound (the score), songs, dialogue, effects, ambience, or one added with addLane (such as video-2 or audio-6). Or a track number as the Editor shows it: V1 is the first video track (the bottom one), V2 the next; A1, A2 the sound tracks in use, in order.' };
const MEDIA_LANES = new Set(['video', 'sound']);
const TEXT_LANES = new Set(['title', 'caption']);
const ID_PREFIX = { video: 'v', overlay: 'o', title: 't', caption: 'c', sound: 's' };
const EPSILON = 0.001;
const MAX_UNDO = 100;

export const STYLE_DEFAULTS = {
  title: { font: 'Arial', size: 0.06, colour: '#FFFFFF', outline: 0.004, outlineColour: '#000000', box: false, boxColour: '#00000080', boxPadding: 0.4, boxRadius: 0.3, x: 0.5, y: 0.4 },
  caption: { font: 'Arial', size: 0.04, colour: '#FFFFFF', outline: 0.003, outlineColour: '#000000', box: true, boxColour: '#00000099', boxPadding: 0.4, boxRadius: 0.3, x: 0.5, y: 0.8 },
};

/**
 * #299: the fonts that come with Studio (src/fonts, SIL Open Font License), so a Short looks the same on any PC and
 * nothing needs installing. Fonts the PC has can still be named.
 */
export const STUDIO_FONTS = Object.freeze(['Inter SemiBold', 'Inter ExtraBold', 'Poppins SemiBold', 'Poppins ExtraBold', 'Bebas Neue', 'Anton',
  'Archivo Black', 'Bangers', 'Lilita One', 'Permanent Marker', 'Special Elite', 'Cinzel', 'Playfair Display', 'Orbitron', 'JetBrains Mono Medium']);
/**
 * #299: the Shorts house styles (Knowledge youtube/studio-text-graphics-standard.md, the "hammer and feather" level).
 * Sizes are fractions of the frame height, so 0.031 is about 60 px on 1080x1920. A style naming `house` gets these
 * values first; anything else it names is changed on top. `group` is the heading the editor lists it under.
 */
export const HOUSE_STYLES = Object.freeze({
  caption: { group: 'Captions', name: 'Caption', words: 'Inter SemiBold, off-white, soft dark halo, near the top', style: { font: 'Inter SemiBold', size: 0.031, colour: '#F5F3EE', outline: 0, box: false, halo: 0.012, haloColour: '#000000B3', x: 0.5, y: 0.2 } },
  hook: { group: 'Titles and hooks', name: 'Hook title', words: 'Inter ExtraBold, big, for the first frame', style: { font: 'Inter ExtraBold', size: 0.055, colour: '#FFFFFF', outline: 0, box: false, halo: 0.008, haloColour: '#00000099', x: 0.5, y: 0.3 } },
  hud: { group: 'Screen and data', name: 'HUD readout', words: 'JetBrains Mono, like a mission screen', style: { font: 'JetBrains Mono Medium', size: 0.022, colour: '#E6F7FF', outline: 0, box: false, halo: 0.006, haloColour: '#000000B3', x: 0.5, y: 0.75 } },
  tag: { group: 'Screen and data', name: 'Source tag', words: 'small, top left, on a dark box', style: { font: 'JetBrains Mono Medium', size: 0.016, colour: '#FFFFFF', outline: 0, box: true, boxColour: '#00000066', boxPadding: 0.5, boxRadius: 0.2, halo: 0, x: 0.2, y: 0.06 } },
  countdown: { group: 'Screen and data', name: 'Countdown', words: 'JetBrains Mono, big numbers', style: { font: 'JetBrains Mono Medium', size: 0.05, colour: '#FFFFFF', outline: 0, box: false, halo: 0.01, haloColour: '#000000B3', x: 0.5, y: 0.5 } },
  // Naveen, 19 Nov: "bring multiple texts which are good to use in youtube and great for stories and shots like us".
  // All sit above the bottom quarter of the frame, where the Shorts buttons and title cover the picture.
  bold: { group: 'Captions', name: 'Bold caption', words: 'Poppins ExtraBold, white with a black outline, for bright pictures', style: { font: 'Poppins ExtraBold', size: 0.042, colour: '#FFFFFF', outline: 0.004, outlineColour: '#000000', box: false, halo: 0, x: 0.5, y: 0.62 } },
  pill: { group: 'Captions', name: 'Caption pill', words: 'Poppins SemiBold on a rounded dark box, documentary look', style: { font: 'Poppins SemiBold', size: 0.03, colour: '#FFFFFF', outline: 0, box: true, boxColour: '#000000A6', boxPadding: 0.5, boxRadius: 0.5, halo: 0, x: 0.5, y: 0.7 } },
  punch: { group: 'Titles and hooks', name: 'Punch word', words: 'Bebas Neue, very big and tall, one or two words', style: { font: 'Bebas Neue', size: 0.09, colour: '#FFFFFF', outline: 0, box: false, halo: 0.01, haloColour: '#000000B3', x: 0.5, y: 0.32 } },
  poster: { group: 'Titles and hooks', name: 'Poster yellow', words: 'Anton in yellow with a black outline, the classic YouTube shout', style: { font: 'Anton', size: 0.07, colour: '#FFD23F', outline: 0.004, outlineColour: '#000000', box: false, halo: 0, x: 0.5, y: 0.35 } },
  chapter: { group: 'Titles and hooks', name: 'Chapter title', words: 'Archivo Black, for "Part 2" or a new place', style: { font: 'Archivo Black', size: 0.045, colour: '#FFFFFF', outline: 0, box: false, halo: 0.01, haloColour: '#000000B3', x: 0.5, y: 0.15 } },
  film: { group: 'Story', name: 'Film title', words: 'Cinzel in warm ivory, for an epic or old-world story', style: { font: 'Cinzel', size: 0.05, colour: '#F3E9D2', outline: 0, box: false, halo: 0.012, haloColour: '#000000B3', x: 0.5, y: 0.45 } },
  story: { group: 'Story', name: 'Story title', words: 'Playfair Display, elegant, for drama and love stories', style: { font: 'Playfair Display', size: 0.05, colour: '#FFFFFF', outline: 0, box: false, halo: 0.012, haloColour: '#000000B3', x: 0.5, y: 0.4 } },
  note: { group: 'Story', name: 'Story note', words: 'Permanent Marker on a paper card, like a hand-written note', style: { font: 'Permanent Marker', size: 0.036, colour: '#1B1B1B', outline: 0, box: true, boxColour: '#F4ECD8', boxPadding: 0.6, boxRadius: 0.1, halo: 0, x: 0.5, y: 0.3 } },
  typewriter: { group: 'Captions', name: 'Typewriter', words: 'Special Elite on a dark box, for dates, places and mystery', style: { font: 'Special Elite', size: 0.03, colour: '#F5F3EE', outline: 0, box: true, boxColour: '#00000099', boxPadding: 0.5, boxRadius: 0.15, halo: 0, x: 0.5, y: 0.7 } },
  comic: { group: 'Fun', name: 'Comic pop', words: 'Bangers in yellow with a black outline, for fun and action', style: { font: 'Bangers', size: 0.07, colour: '#FFE14D', outline: 0.005, outlineColour: '#000000', box: false, halo: 0, x: 0.5, y: 0.35 } },
  kids: { group: 'Fun', name: 'Kids and fun', words: 'Lilita One, round and friendly, white with a purple outline', style: { font: 'Lilita One', size: 0.055, colour: '#FFFFFF', outline: 0.004, outlineColour: '#2B1B5A', box: false, halo: 0, x: 0.5, y: 0.35 } },
  scifi: { group: 'Screen and data', name: 'Sci-fi title', words: 'Orbitron in cyan with a soft glow, for space and science', style: { font: 'Orbitron', size: 0.045, colour: '#8FF3FF', outline: 0, box: false, halo: 0.012, haloColour: '#00E5FF66', x: 0.5, y: 0.3 } },
});
/** The editor's headings for the house styles, in order. */
export const HOUSE_GROUPS = Object.freeze(['Captions', 'Titles and hooks', 'Story', 'Fun', 'Screen and data']);

// JSON Schema pieces, used by the table.
const seconds = (description) => ({ type: 'number', minimum: 0, description });
const colour = (description) => ({ type: 'string', pattern: '^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$', description });
const fraction = (description) => ({ type: 'number', minimum: 0, maximum: 1, description });
const STYLE = {
  type: 'object', additionalProperties: false, description: 'Only the parts to change. Sizes and positions are fractions of the frame.',
  properties: {
    house: { type: 'string', enum: Object.keys(HOUSE_STYLES), description: `A house style: ${Object.entries(HOUSE_STYLES).map(([id, h]) => `${id} (${h.name})`).join(', ')}. Its look is given first; other parts named here change it.` },
    font: { type: 'string', description: `A font that comes with Studio (${STUDIO_FONTS.join(', ')}) or one installed on this PC, such as Arial, Segoe UI or Impact.` },
    size: { type: 'number', minimum: 0.01, maximum: 0.3, description: 'Text height as a fraction of the frame height.' },
    colour: colour('Text colour, #RRGGBB or #RRGGBBAA.'),
    outline: { type: 'number', minimum: 0, maximum: 0.05, description: 'Outline width as a fraction of the frame height. 0 for none.' },
    outlineColour: colour('Outline colour.'),
    halo: { type: 'number', minimum: 0, maximum: 0.05, description: 'A soft glow round the letters (not a box), as a fraction of the frame height. 0 for none.' },
    haloColour: colour('Halo colour, usually dark and see-through such as #000000B3.'),
    letterSpacing: { type: 'number', minimum: -0.05, maximum: 0.5, description: 'Extra space between letters, as a share of the text height. 0 for the font\'s own; 0.1 is airy, a little below 0 is tight. Not used on a counting number.' },
    lineSpacing: { type: 'number', minimum: 0.8, maximum: 3, description: 'Distance from one line to the next, as a multiple of the text height. 1.3 if left out.' },
    shadow: { type: 'number', minimum: 0, maximum: 0.05, description: 'A drop shadow down and to the right of the letters, its offset as a fraction of the frame height. 0 for none.' },
    shadowColour: colour('Drop shadow colour, usually dark and see-through such as #000000A6.'),
    box: { type: 'boolean', description: 'A box behind the text.' },
    boxColour: colour('Box colour, usually with transparency such as #00000099.'),
    boxPadding: { type: 'number', minimum: 0, maximum: 2, description: 'Space between the words and the box edge, as a share of the text height. 0.4 if left out.' },
    boxRadius: { type: 'number', minimum: 0, maximum: 1, description: 'How round the box corners are, as a share of the text height. 0 is square, 0.3 if left out.' },
    x: fraction('Centre of the text across the frame (0 left, 1 right).'),
    y: fraction('Centre of the text down the frame (0 top, 1 bottom).'),
  },
};
// #244: how a title or caption comes in and goes out, and a counting number.
const TEXT_MOTION = {
  type: 'object', additionalProperties: false, required: ['kind'],
  description: 'fade: the words fade up (or down). pop: they spring up from smaller, with a quick fade. none: no motion.',
  properties: { kind: { type: 'string', enum: ['fade', 'pop', 'none'] }, length: { type: 'number', minimum: 0.05, maximum: 5, description: 'Seconds. 0.3 if left out.' } },
};
export const COUNTER_FORMATS = ['seconds', 'tenths', 'mmss'];
const HIGHLIGHT = {
  type: 'object', additionalProperties: false, required: ['colour'],
  description: 'The word being said shows in this colour (#244), one word after another. times: when each word starts, in seconds from the item\'s start, one per word; left out, the words are spread evenly over the item.',
  properties: { colour: colour('The colour of the word being said.'), times: { type: 'array', maxItems: 500, items: { type: 'number', minimum: 0 } } },
};
const PLACE = {
  type: 'object', additionalProperties: false,
  description: 'Where a picture on the overlay lane sits (#244). Fractions of the frame; left-out parts keep their value.',
  properties: { x: fraction('Centre of the picture across the frame (0 left, 1 right). 0.85 if left out.'), y: fraction('Centre down the frame (0 top, 1 bottom). 0.15 if left out.'),
    width: { type: 'number', minimum: 0.02, maximum: 1, description: 'Its width as a share of the frame width; its height follows its shape. 0.2 if left out.' }, opacity: fraction('How solid it is: 1 solid, 0.5 half see-through. 1 if left out.') },
};
export const PLACE_DEFAULTS = { x: 0.85, y: 0.15, width: 0.2, opacity: 1 };
const COUNTER = {
  type: 'object', additionalProperties: false, required: ['from', 'to'],
  description: 'A number that counts over the item: from at its start, to at its end (from 10 to 0 counts down, 0 to 10 counts up). Put {n} in the words to show text around it, such as "Starts in {n}"; with no {n} the number shows alone.',
  properties: { from: { type: 'number', minimum: 0, maximum: 360000 }, to: { type: 'number', minimum: 0, maximum: 360000 }, format: { type: 'string', enum: COUNTER_FORMATS, description: 'seconds (10), tenths (9.5) or mmss (01:30). seconds if left out.' } },
};
const TRANSITION = {
  type: 'object', additionalProperties: false, required: ['kind'],
  description: 'How this item comes in. dissolve blends from the item before it on the same lane, which must still be playing for the whole length. fade comes up from the background.',
  properties: { kind: { type: 'string', enum: ['dissolve', 'fade'] }, length: { type: 'number', minimum: 0.04, maximum: 5, description: 'Seconds. 1 if left out.' } },
};
const FIT_POINT = {
  x: { type: 'number', minimum: 0, maximum: 1, description: 'Which part of the picture is in the middle across: 0 its left edge, 1 its right. 0.5 if left out.' },
  y: { type: 'number', minimum: 0, maximum: 1, description: 'Which part is in the middle up and down: 0 its top, 1 its bottom. 0.5 if left out.' },
  zoom: { type: 'number', minimum: 1, maximum: 4, description: 'How close: 1 just fills the frame, 2 is twice as close. 1 if left out.' },
};
const FIT = {
  type: 'object', additionalProperties: false, required: ['mode'],
  description: 'How a video clip or picture sits in the frame (#242). bars: all of it shows, with bars where its shape differs (as before). fill: it fills the frame, cut off at the sides or top and bottom. custom: fills it at a chosen place and zoom, and with end it moves there over the clip, eased (a Ken Burns push-in).',
  properties: { mode: { type: 'string', enum: ['bars', 'fill', 'custom'] }, ...FIT_POINT, end: { type: 'object', additionalProperties: false, description: 'custom only: where it is at the clip\'s end. Left-out parts stay as at the start.', properties: FIT_POINT } },
};
// Stage 1 (0.6.288): Per-clip colour grading & .cube 3D LUTs. Kept zero-import here so agent-plugin/server/cut-model.mjs works standalone.
export const GRADE_DEFAULTS = Object.freeze({
  exposure: 0, contrast: 1, saturation: 1, temperature: 0, tint: 0, highlights: 0, shadows: 0, lut: '', lutStrength: 1,
});
export const GRADE_PRESETS = Object.freeze({
  neutral: { name: 'Neutral', words: 'Untouched original picture', grade: {} },
  'warm-cinema': { name: 'Warm cinema', words: 'Golden midtones, gentle contrast, rich colour', grade: { exposure: 0.05, contrast: 1.12, saturation: 1.08, temperature: 0.24, tint: -0.04, highlights: 0.06, shadows: -0.08 } },
  'cool-noir': { name: 'Cool noir', words: 'Crisp blue shadows, moody contrast, muted colour', grade: { exposure: -0.12, contrast: 1.24, saturation: 0.72, temperature: -0.28, tint: 0.04, highlights: -0.06, shadows: -0.2 } },
  'golden-hour': { name: 'Golden hour', words: 'Warm amber sunlight with glowing highlights', grade: { exposure: 0.14, contrast: 1.08, saturation: 1.18, temperature: 0.4, tint: 0.06, highlights: 0.16, shadows: 0.06 } },
  'soft-film': { name: 'Soft film', words: 'Lifted shadows, gentle roll-off, pastel warmth', grade: { exposure: 0.06, contrast: 0.9, saturation: 0.92, temperature: 0.12, tint: 0.03, highlights: -0.1, shadows: 0.16 } },
  'crisp-doc': { name: 'Crisp doc', words: 'Clean daylight balance with subtle clarity', grade: { exposure: 0.04, contrast: 1.1, saturation: 1.04, temperature: -0.05, tint: 0, highlights: 0.04, shadows: 0.04 } },
  'bleach-bypass': { name: 'Bleach bypass', words: 'High-contrast desaturated silver-print drama', grade: { exposure: -0.06, contrast: 1.32, saturation: 0.48, temperature: -0.08, tint: 0.02, highlights: 0.12, shadows: -0.22 } },
  'vintage-fade': { name: 'Vintage fade', words: 'Lifted matte blacks, warm faded retro colour', grade: { exposure: 0.08, contrast: 0.84, saturation: 0.78, temperature: 0.22, tint: 0.1, highlights: -0.12, shadows: 0.24 } },
});
export const GRADE_PRESET_IDS = Object.freeze(Object.keys(GRADE_PRESETS));
const GRADE = {
  type: 'object', additionalProperties: false,
  description: 'Per-clip colour grade (exposure, contrast, saturation, warmth, tint, highlights, shadows, built-in look preset, and optional .cube 3D LUT). Only non-neutral values are stored.',
  properties: {
    preset: { type: 'string', enum: GRADE_PRESET_IDS, description: `A built-in look preset: ${GRADE_PRESET_IDS.join(', ')}. Its slider values are applied first; any slider given alongside changes them.` },
    exposure: { type: 'number', minimum: -2, maximum: 2, description: 'Exposure offset in stops (-2 darker to +2 brighter). 0 if neutral.' },
    contrast: { type: 'number', minimum: 0.5, maximum: 1.8, description: 'Contrast multiplier (0.5 flat to 1.8 punchy). 1 if neutral.' },
    saturation: { type: 'number', minimum: 0, maximum: 2, description: 'Colour saturation (0 black-and-white, 1 natural, 2 vivid). 1 if neutral.' },
    temperature: { type: 'number', minimum: -1, maximum: 1, description: 'Warmth (-1 cool blue to +1 warm amber). 0 if neutral.' },
    tint: { type: 'number', minimum: -1, maximum: 1, description: 'Green/magenta tint (-1 green to +1 magenta). 0 if neutral.' },
    highlights: { type: 'number', minimum: -1, maximum: 1, description: 'Bright areas lift or recover (-1 to +1). 0 if neutral.' },
    shadows: { type: 'number', minimum: -1, maximum: 1, description: 'Dark areas deepen or lift (-1 to +1). 0 if neutral.' },
    lut: { type: 'string', description: 'Optional .cube 3D LUT file path (full path, or relative to the open film folder). "" removes the LUT.' },
    lutStrength: { type: 'number', minimum: 0, maximum: 1, description: 'LUT blend strength (0 off to 1 full). 1 if left out.' },
  },
};
// Stage 2 (0.6.289): Smooth keyframed speed ramps on video clips. Kept zero-import here so agent-plugin/server/cut-model.mjs works standalone.
export const SPEED_RAMP_EASES = Object.freeze(['smooth', 'linear']);
export const SPEED_RAMP_PRESETS = Object.freeze({
  'ease-slow-mid': {
    name: 'Slow-Mo Mid',
    words: 'Normal speed easing smoothly into slow motion in the middle, then back to normal',
    points: [
      { at: 0, speed: 1, ease: 'smooth' },
      { at: 0.3, speed: 0.35, ease: 'smooth' },
      { at: 0.7, speed: 0.35, ease: 'smooth' },
      { at: 1, speed: 1, ease: 'smooth' },
    ],
  },
  'ramp-in': {
    name: 'Ramp In',
    words: 'Starts in slow motion and ramps smoothly up to normal speed',
    points: [
      { at: 0, speed: 0.35, ease: 'smooth' },
      { at: 0.45, speed: 1, ease: 'smooth' },
      { at: 1, speed: 1, ease: 'smooth' },
    ],
  },
  'ramp-out': {
    name: 'Ramp Out',
    words: 'Plays at normal speed and eases smoothly down into slow motion at the end',
    points: [
      { at: 0, speed: 1, ease: 'smooth' },
      { at: 0.55, speed: 1, ease: 'smooth' },
      { at: 1, speed: 0.35, ease: 'smooth' },
    ],
  },
  'whip-mid': {
    name: 'Whip Mid',
    words: 'Fast speed burst through the middle for energetic transitions',
    points: [
      { at: 0, speed: 1, ease: 'smooth' },
      { at: 0.35, speed: 2.5, ease: 'smooth' },
      { at: 0.65, speed: 2.5, ease: 'smooth' },
      { at: 1, speed: 1, ease: 'smooth' },
    ],
  },
  'hero-beat': {
    name: 'Hero Beat',
    words: 'Fast entry into a dramatic slow-motion hero moment, then a brisk exit',
    points: [
      { at: 0, speed: 1.8, ease: 'smooth' },
      { at: 0.25, speed: 0.35, ease: 'smooth' },
      { at: 0.75, speed: 0.35, ease: 'smooth' },
      { at: 1, speed: 1.8, ease: 'smooth' },
    ],
  },
});
export const SPEED_RAMP_PRESET_IDS = Object.freeze(Object.keys(SPEED_RAMP_PRESETS));
const SPEED_RAMP_POINT = {
  type: 'object', additionalProperties: false, required: ['at', 'speed'],
  properties: {
    at: { type: 'number', minimum: 0, maximum: 1, description: 'Normalized output clip position from 0 (start) to 1 (end).' },
    speed: { type: 'number', minimum: 0.25, maximum: 4, description: 'Playback speed multiplier at this keyframe (0.25x to 4x).' },
    ease: { type: 'string', enum: SPEED_RAMP_EASES, description: 'Curve into the next keyframe: smooth (cubic ease) or linear. smooth if left out.' },
  },
};
const SPEED_RAMP = {
  type: 'object', additionalProperties: false,
  description: 'Smooth keyframed speed ramp on a video clip (Stage 2, 0.6.289). Give preset or 2 to 8 points from at 0 to at 1. Omitted when constant speed.',
  properties: {
    preset: { type: 'string', enum: SPEED_RAMP_PRESET_IDS, description: `Built-in speed ramp preset: ${SPEED_RAMP_PRESET_IDS.join(', ')}.` },
    points: { type: 'array', minItems: 2, maxItems: 8, items: SPEED_RAMP_POINT, description: '2 to 8 speed keyframes spanning at 0 to at 1.' },
    muteAudio: { type: 'boolean', description: 'Mute clip audio while speed-ramped (true if left out; false keeps piecewise retimed audio).' },
  },
};
const CLIP = {
  type: 'object', additionalProperties: false, required: ['path'],
  properties: {
    fit: FIT,
    grade: GRADE,
    speedRamp: SPEED_RAMP,
    path: { type: 'string', description: 'A video, picture or sound file inside the open film folder or an allowed folder: a full path, or one relative to the open film folder (media/x.mp4).' },
    in: seconds('Where in the clip to start. 0 if left out.'),
    length: { type: 'number', exclusiveMinimum: 0, description: 'Seconds on the timeline. The rest of the clip if left out (3 s for a picture).' },
    speed: { type: 'number', minimum: 0.25, maximum: 4, description: '1 is normal speed.' },
    volume: { type: 'number', minimum: 0, maximum: 4, description: '1 is as recorded, 0 is silent.' },
    fadeIn: { type: 'number', minimum: 0, maximum: 30, description: 'Seconds its sound takes to come up from silence. 0 if left out.' },
    fadeOut: { type: 'number', minimum: 0, maximum: 30, description: 'Seconds its sound takes to go down to silence at its end. 0 if left out.' },
    duck: { type: 'boolean', description: 'false: this sound never dips under talking, such as the drums of a cue split into stems (#166).' },
  },
};

/** The commands an agent (and the Edit tab) can use. One entry each: what it does, its arguments, which are required. */
export const COMMANDS = {
  addSequence: {
    description: 'Put clips one after another on a lane (video if left out), starting at start or at the end of the lane. A transition between them makes each clip overlap the one before by its length.',
    properties: { lane: { ...LANE_ID, description: 'A video or sound lane id. Left out: the video lane, or for sound-only files the sound lane for what they are (voice, music, effects), a new one when it is busy (#270).' }, role: { type: 'string', enum: SOUND_ROLES, description: 'With no lane, for sound files: what they are, so they go on that kind of sound lane.' }, clips: { type: 'array', minItems: 1, maxItems: 200, items: CLIP }, start: seconds('Timeline time for the first clip.'), transition: TRANSITION, follows: { type: 'string', description: 'A video clip id. Every sound in it is tied to that clip and moves when the clip moves (#166).' } },
    required: ['clips'],
  },
  addItem: {
    description: 'Add one item. A clip (path) goes on the video or sound lane; a picture (path) or a see-through video (WebM with alpha, ProRes 4444, QuickTime Animation; with in) on the overlay lane, drawn above the video with place, fadeIn and fadeOut; a title or caption (text) on the title or caption lane.',
    properties: { lane: { ...LANE_ID, description: 'video, title, caption, overlay (a picture or see-through video on top), a sound lane (sound is the score, songs, dialogue, effects, ambience) or one added with addLane. Left out, Studio picks it from the file (#270): a clip goes on the first video lane free at that time (a new one above when all are busy), a see-through picture on top, a sound file on the lane for what it is (voice, music, effects, ambience, from its name and length, or role), text on the title lane. The reply says where it went.' }, role: { type: 'string', enum: SOUND_ROLES, description: 'With no lane, for a sound file: what it is, so it goes on that kind of sound lane.' }, start: seconds('Timeline time it starts.'), ...CLIP.properties, path: { type: 'string', description: 'For a clip, or a picture on the overlay lane.' },
      length: { type: 'number', exclusiveMinimum: 0, description: 'Seconds on the timeline. Needed for text; the rest of the clip if left out.' },
      text: { type: 'string', minLength: 1, maxLength: 500, description: 'For a title or caption. Left out with a counter, the number shows alone.' }, style: STYLE, transitionIn: TRANSITION,
      textIn: TEXT_MOTION, textOut: TEXT_MOTION, counter: COUNTER, highlight: HIGHLIGHT, place: PLACE,
      id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$', description: 'Your own id for it. Made up if left out.' }, follows: { type: 'string', description: 'A video clip id. The sound is tied to that clip and moves when it moves (#166).' } },
    required: ['start'],
  },
  trim: {
    description: 'Change where an item starts on the timeline, its length, or (for a clip) where in the clip it starts.',
    properties: { id: { type: 'string' }, start: seconds('New timeline start.'), length: { type: 'number', exclusiveMinimum: 0, description: 'New length in seconds.' }, in: seconds('New start point inside the clip.') },
    required: ['id'],
  },
  split: { description: 'Cut an item in two at a timeline time inside it. The second part gets a new id.', properties: { id: { type: 'string' }, at: seconds('Timeline time of the cut.'), newId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$', description: 'Your own id for the second part. Made up if left out.' } }, required: ['id', 'at'] },
  move: { description: 'Move an item to a new start time, and optionally to another lane of the same kind of content. Sounds tied to a video clip move with it by the same amount, unless alone is true.', properties: { id: { type: 'string' }, start: seconds('New timeline start.'), lane: LANE_ID, alone: { type: 'boolean', description: 'Move only this clip, not the sounds tied to it.' } }, required: ['id', 'start'] },
  tie: { description: 'Tie a sound to a video clip so it moves when the clip moves (to: the clip id), or untie it (to: "").', properties: { id: { type: 'string' }, to: { type: 'string' } }, required: ['id', 'to'] },
  remove: { description: 'Take an item off the timeline. Its file is not touched.', properties: { id: { type: 'string' } }, required: ['id'] },
  setText: { description: 'Change the words of a title or caption.', properties: { id: { type: 'string' }, text: { type: 'string', minLength: 1, maxLength: 500 } }, required: ['id', 'text'] },
  setStyle: { description: 'Change how a title or caption looks. Only the given parts change.', properties: { id: { type: 'string' }, style: STYLE }, required: ['id', 'style'] },
  setPlace: { description: 'Move, size, fade or see-through a picture on the overlay lane (#244): x, y, width, opacity, and fadeIn and fadeOut in seconds. Only the given parts change.', properties: { id: { type: 'string' }, ...PLACE.properties, fadeIn: CLIP.properties.fadeIn, fadeOut: CLIP.properties.fadeOut }, required: ['id'] },
  setTextMotion: { description: 'How a title or caption comes in (textIn) and goes out (textOut): fade or pop, over length seconds, or none.', properties: { id: { type: 'string' }, textIn: TEXT_MOTION, textOut: TEXT_MOTION }, required: ['id'] },
  setCounter: { description: 'Make a title or caption a counter or timer (from, to, format), or a plain one again (off: true).', properties: { id: { type: 'string' }, ...COUNTER.properties, off: { type: 'boolean' } }, required: ['id'] },
  setHighlight: { description: 'Colour the word being said in a title or caption (colour, and times: each word\'s start in seconds from the item\'s start, or left out to spread them evenly), or stop (off: true).', properties: { id: { type: 'string' }, ...HIGHLIGHT.properties, off: { type: 'boolean' } }, required: ['id'] },
  setLaneStyle: { description: 'The look new titles or captions on a lane take (#244). Only the given parts change; clear: true forgets it, so a new item looks like the one before it on the lane. apply: true also restyles every item on the lane.', properties: { lane: LANE_ID, style: STYLE, clear: { type: 'boolean' }, apply: { type: 'boolean' } }, required: ['lane'] },
  setFit: { description: 'How video clips and pictures sit in the frame: bars, fill (crop to fill), or custom (x, y, zoom, and end for a slow push-in). all: true sets every clip and picture on the video lane, such as Fill all for a tall Short.', properties: { id: { type: 'string' }, all: { type: 'boolean' }, ...FIT.properties }, required: ['mode'] },
  setGrade: { description: 'Colour-grade one video clip (id) or every clip on unlocked video lanes (all: true). Give preset and/or sliders (exposure, contrast, saturation, temperature, tint, highlights, shadows) and an optional .cube LUT (lut, lutStrength). Only given fields change unless preset or replace: true is given. clear: true resets to neutral.', properties: { id: { type: 'string' }, all: { type: 'boolean' }, clear: { type: 'boolean' }, replace: { type: 'boolean' }, ...GRADE.properties }, required: [] },
  copyGrade: { description: 'Copy the colour grade (preset, sliders and .cube LUT) from one video clip (fromId) to one or more target video clips (toIds) in one undoable step. Copying from an ungraded clip resets target clips to neutral.', properties: { fromId: { type: 'string', description: 'Source video clip id.' }, toIds: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string' }, description: 'Target video clip ids.' } }, required: ['fromId', 'toIds'] },
  setSpeed: { description: 'Set constant playback speed (0.25x to 4x) on a video clip or sound item, optionally changing its timeline length or preserving its source span (fitSource).', properties: { id: { type: 'string' }, speed: CLIP.properties.speed, length: { type: 'number', exclusiveMinimum: 0, description: 'Optional new timeline length in seconds.' }, fitSource: { type: 'boolean', description: 'Adjust timeline length to keep the same source span at the new speed (ignored if length is given).' } }, required: ['id', 'speed'] },
  setSpeedRamp: { description: 'Apply or clear a smooth keyframed speed ramp on a video clip (Stage 2, 0.6.289). Give preset or 2 to 8 points from at 0 to at 1 (speeds 0.25x to 4x), optional muteAudio (true by default), optional fitSource (adjusts clip length to keep the same source span), or clear: true to return to normal constant speed.', properties: { id: { type: 'string' }, preset: SPEED_RAMP.properties.preset, points: SPEED_RAMP.properties.points, muteAudio: SPEED_RAMP.properties.muteAudio, fitSource: { type: 'boolean', description: 'Adjust clip timeline length to consume the same source duration under the new ramp.' }, clear: { type: 'boolean', description: 'Remove the speed ramp and return to constant speed.' } }, required: ['id'] },
  setTransition: { description: 'Set how a video item comes in (dissolve or fade), or none.', properties: { id: { type: 'string' }, kind: { type: 'string', enum: ['dissolve', 'fade', 'none'] }, length: { type: 'number', minimum: 0.04, maximum: 5 } }, required: ['id', 'kind'] },
  setSize: { description: 'Change the frame size, such as 1080 x 1920 for a tall Short or 1920 x 1080 for a wide film. Clips are fitted into the new frame; titles and captions keep their place.', properties: { width: { type: 'integer', minimum: 16, maximum: 7680 }, height: { type: 'integer', minimum: 16, maximum: 7680 } }, required: ['width', 'height'] },
  setSound: { description: 'Change how loud a video clip or sound is (volume 0 to 4, 1 as recorded), how long its sound fades in and out (seconds), and whether it dips under talking (duck). Only the given parts change.', properties: { id: { type: 'string' }, volume: CLIP.properties.volume, fadeIn: CLIP.properties.fadeIn, fadeOut: CLIP.properties.fadeOut, duck: CLIP.properties.duck }, required: ['id'] },
  swapSound: { description: 'Swap a sound for another version of it, such as a remix of the same cue: the new file takes its place, keeping its start, volume, fades, tie and dip, and its length up to the new file\'s length.', properties: { id: { type: 'string' }, path: { type: 'string', description: 'The other version\'s sound file.' } }, required: ['id', 'path'] },
  setLane: { description: 'A lane\'s settings. For video and sound lanes, the mix: muted (silent in Play and the export; its pictures still show), solo (only solo lanes are heard while any lane is solo) and level (0 to 2, 1 as is: every item on the lane is that much louder or quieter). For every lane (#270): name (what the Editor calls it, "" for the usual name), locked (its items can\'t be changed until it is unlocked), for picture lanes hidden (its pictures are not drawn; its sound still plays), and for a sound lane added with addLane its role (voice dips the music under it; music, songs and ambience dip under talking). Only the given parts change.', properties: { lane: LANE_ID, name: { type: 'string', maxLength: 40 }, role: { type: 'string', enum: SOUND_ROLES }, locked: { type: 'boolean' }, hidden: { type: 'boolean' }, muted: { type: 'boolean' }, solo: { type: 'boolean' }, level: { type: 'number', minimum: 0, maximum: 2 }, dip: { type: 'number', minimum: 0, maximum: 30, description: 'For the score, songs and ambience lanes: decibels this lane dips by under talking, instead of the mix\'s duckAmount (ambience dips 60% as much unless set). 0 never dips it.' } }, required: ['lane'] },
  setMix: { description: 'The sound mix of the whole cut. duck: the sound lane (music) dips by duckAmount decibels wherever a video clip plays its own sound (talking). loudness: the export is levelled to about -14 LUFS, as online posts expect (on unless turned off).', properties: { duck: { type: 'boolean' }, duckAmount: { type: 'number', minimum: 3, maximum: 30, description: 'Decibels the music dips by. 10 if left out.' }, loudness: { type: 'boolean' } } , required: [] },
  addLane: { description: 'Add a lane (#270): another video track drawn over the ones before it, another lane of pictures on top, titles or captions, or a sound lane with a role (music, songs, voice, effects, ambience). Usually not needed: addItem with no lane makes one when every lane of its kind is busy at that time.', properties: { kind: { type: 'string', enum: LANE_KINDS }, role: { type: 'string', enum: SOUND_ROLES, description: 'For a sound lane: what it holds. music if left out.' }, name: { type: 'string', maxLength: 40, description: 'What the Editor calls it.' }, id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$', description: 'Your own id for it. Made up if left out (video-2, audio-6).' }, keep: { type: 'boolean', description: 'true: the Editor shows it even while empty (a lane added by hand).' }, at: { type: 'integer', minimum: 0, description: 'Its place in the list of lanes. Left out: after the last lane of its kind.' } }, required: ['kind'] },
  removeLane: { description: 'Take an empty lane added with addLane off the cut (#270). Studio\'s own lanes stay; the Editor hides them while empty.', properties: { lane: LANE_ID }, required: ['lane'] },
  addFramePin: {
    description: 'Pin a circle-on-frame visual review note ({ time, bbox, note }) onto the cut at a specific second, optionally linked to a shot or timeline item.',
    properties: {
      id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$', description: 'Optional pin id. Generated automatically if omitted.' },
      time: seconds('Timeline time in seconds for this frame pin.'),
      bbox: {
        type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'],
        description: 'Frame region { x, y, w, h } normalized 0..1 (or pixel coordinates when fw and fh are supplied).',
        properties: {
          x: { type: 'number', minimum: 0 },
          y: { type: 'number', minimum: 0 },
          w: { type: 'number', exclusiveMinimum: 0 },
          h: { type: 'number', exclusiveMinimum: 0 },
          fw: { type: 'number', exclusiveMinimum: 0, description: 'Optional frame width in pixels to normalize x, w.' },
          fh: { type: 'number', exclusiveMinimum: 0, description: 'Optional frame height in pixels to normalize y, h.' },
        },
      },
      note: { type: 'string', minLength: 1, maxLength: 500, description: 'Visual review note describing what to change inside the circled region.' },
      shot: { type: 'string', maxLength: 40, description: 'Optional linked shot number (e.g. "2.1").' },
      itemId: { type: 'string', maxLength: 40, description: 'Optional linked timeline item id.' },
      resolved: { type: 'boolean', description: 'Whether the pin is already resolved (false if omitted).' },
    },
    required: ['time', 'bbox', 'note'],
  },
  resolveFramePin: {
    description: 'Mark a frame review pin resolved or reopen it.',
    properties: {
      id: { type: 'string', description: 'Pin id from cut_read.' },
      resolved: { type: 'boolean', description: 'true to mark resolved (default), false to reopen.' },
    },
    required: ['id'],
  },
  removeFramePin: {
    description: 'Remove a frame review pin from the cut.',
    properties: { id: { type: 'string', description: 'Pin id from cut_read.' } },
    required: ['id'],
  },
  batch: { description: 'Several commands done as one step: all or nothing, and one undo takes them all back.', properties: { commands: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'object', description: 'A command object, such as { "command": "addItem", ... }.' } } }, required: ['commands'] },
};

/** One JSON Schema per command, from the table. The agent tools list these, so they can't drift from the checks. */
export function commandSchemas() {
  return Object.entries(COMMANDS).map(([name, def]) => ({
    type: 'object', title: name, description: def.description, additionalProperties: false,
    properties: { command: { const: name }, ...def.properties }, required: ['command', ...def.required],
  }));
}

/** A frame size checked: even numbers between 16 and 7680. */
function frameSize(width, height) {
  const w = Math.round(Number(width)); const h = Math.round(Number(height));
  if (!(w >= 16 && w <= 7680 && h >= 16 && h <= 7680) || w % 2 || h % 2) throw new Error('The frame size must be even numbers between 16 and 7680, such as 1080 x 1920.');
  return { w, h };
}

export function newCut({ width = 1920, height = 1080, fps = 30, background = '#000000' } = {}) {
  const { w, h } = frameSize(width, height); const rate = Number(fps);
  if (!(rate >= 1 && rate <= 120)) throw new Error('Frames per second must be between 1 and 120.');
  if (!/^#[0-9A-Fa-f]{6}$/.test(background)) throw new Error('The background must be a colour like #000000.');
  return { version: CUT_VERSION, size: { w, h }, fps: rate, background, nextId: 1, lanes: LANE_IDS.map((id) => ({ id, kind: laneKind(id), items: [] })), history: { undo: [], redo: [] } };
}

const round4 = (n) => Math.round(n * 1e4) / 1e4;
function checkPinBbox(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('bbox must be { x, y, w, h }.');
  for (const key of Object.keys(raw)) if (!['x', 'y', 'w', 'h', 'fw', 'fh'].includes(key)) fail(`bbox has no "${key}".`);
  const fw = raw.fw === undefined ? 1 : number(raw.fw, 'bbox.fw', { min: 0, above: true });
  const fh = raw.fh === undefined ? 1 : number(raw.fh, 'bbox.fh', { min: 0, above: true });
  let x = number(raw.x, 'bbox.x', { min: 0 }) / fw;
  let y = number(raw.y, 'bbox.y', { min: 0 }) / fh;
  let w = number(raw.w, 'bbox.w', { min: 0, above: true }) / fw;
  let h = number(raw.h, 'bbox.h', { min: 0, above: true }) / fh;
  if (raw.fw === undefined && (x > 1 || w > 1)) fail('Normalized bbox.x and bbox.w must be at most 1 (or pass fw, fh).');
  if (raw.fh === undefined && (y > 1 || h > 1)) fail('Normalized bbox.y and bbox.h must be at most 1 (or pass fw, fh).');
  x = Math.max(0, Math.min(0.995, x));
  y = Math.max(0, Math.min(0.995, y));
  w = Math.max(0.005, Math.min(1 - x, w));
  h = Math.max(0.005, Math.min(1 - y, h));
  return { x: round4(x), y: round4(y), w: round4(w), h: round4(h) };
}

/** A cut read from a file, checked. Throws a plain sentence when it isn't one. */
export function readCut(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.lanes) || !data.size) throw new Error('This is not a Studio Cut file.');
  if (data.version > CUT_VERSION) throw new Error(`This cut was made by a newer Studio (format ${data.version}). Update Studio to open it.`);
  const cut = structuredClone(data);
  for (const id of LANE_IDS) if (!cut.lanes.some((lane) => lane.id === id)) cut.lanes.push({ id, kind: laneKind(id), items: [] });
  cut.history ||= { undo: [], redo: [] };
  cut.nextId ||= 1 + Math.max(0, ...cut.lanes.flatMap((lane) => lane.items.map((item) => Number(String(item.id).replace(/\D/g, '')) || 0)));
  if (Array.isArray(cut.framePins)) {
    cut.framePins = cut.framePins
      .filter((p) => p && typeof p === 'object' && p.id && Number.isFinite(Number(p.time)) && p.bbox && typeof p.note === 'string' && p.note.trim())
      .slice(0, 200)
      .map((p) => ({
        id: String(p.id),
        time: round(Math.max(0, Number(p.time))),
        bbox: {
          x: round4(Math.max(0, Math.min(0.995, Number(p.bbox.x) || 0))),
          y: round4(Math.max(0, Math.min(0.995, Number(p.bbox.y) || 0))),
          w: round4(Math.max(0.005, Math.min(1, Number(p.bbox.w) || 0.05))),
          h: round4(Math.max(0.005, Math.min(1, Number(p.bbox.h) || 0.05))),
        },
        note: String(p.note).trim().slice(0, 500),
        ...(p.shot ? { shot: String(p.shot).slice(0, 40) } : {}),
        ...(p.itemId ? { itemId: String(p.itemId).slice(0, 40) } : {}),
        ...(p.resolved ? { resolved: true } : {}),
      }))
      .sort((a, b) => a.time - b.time);
    if (!cut.nextPinId) {
      cut.nextPinId = 1 + Math.max(0, ...cut.framePins.map((p) => Number(String(p.id).replace(/\D/g, '')) || 0));
    }
  }
  return cut;
}

const end = (item) => item.start + item.length;
const round = (n) => Math.round(n * 1e6) / 1e6;
const fail = (text) => { throw new Error(text); };
function number(value, what, { min = 0, max = Infinity, above = false } = {}) {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) fail(`${what} must be a number.`);
  if (above ? n <= min : n < min) fail(`${what} must be ${above ? 'more than' : 'at least'} ${min}${what.includes('time') || what.includes('length') ? ' seconds' : ''}.`);
  if (n > max) fail(`${what} must be at most ${max}.`);
  return round(n);
}
const known = (args, def, name) => { for (const key of Object.keys(args)) if (key !== 'command' && !(key in def.properties)) fail(`${name} has no "${key}". It takes: ${Object.keys(def.properties).join(', ')}.`); };

function find(cut, id) {
  for (const lane of cut.lanes) { const index = lane.items.findIndex((item) => item.id === id); if (index >= 0) return { lane, index, item: lane.items[index] }; }
  return fail(`There is no item "${id}" in this cut. cut_read lists the ids.`);
}
/**
 * Tracks the Editor shows (#270): Video and Score always, any other lane once something is on it or it was added to stay.
 * Track numbers count these, so the V1, A2 on screen are the ones an agent names.
 */
export const laneInUse = (lane) => !!(lane && (lane.items?.length || lane.keep || lane.id === 'video' || lane.id === 'sound'));
const trackKind = (letter) => (String(letter).toUpperCase() === 'V' ? 'video' : 'sound');
/**
 * A track's number as the Editor shows it (V1, A2), or '' for titles, captions and pictures on top, or a track not in use.
 * V1 is the first video track (the bottom one), V2 the next; A1, A2... the sound tracks in the cut's order.
 */
export function trackTag(cut, lane) {
  if (!laneInUse(lane) || (lane.kind !== 'video' && lane.kind !== 'sound')) return '';
  const index = (cut?.lanes || []).filter((l) => l.kind === lane.kind && laneInUse(l)).indexOf(lane);
  return index < 0 ? '' : `${lane.kind === 'video' ? 'V' : 'A'}${index + 1}`;
}
/**
 * A lane by its id, or by its track number as editors name them (#270): the number on screen (trackTag). A number past the
 * tracks on screen goes on through the lanes of that kind not in use, in order, so an agent can still reach an empty lane
 * (V2 just added), and no number ever lands on a track that has another number on screen.
 */
const findLane = (cut, id) => {
  const text = String(id ?? '');
  const own = cut.lanes.find((lane) => lane.id === text);
  if (own) return own;
  const m = /^([VA])(\d{1,3})$/i.exec(text);
  if (!m) return undefined;
  const alike = cut.lanes.filter((lane) => lane.kind === trackKind(m[1]));
  const n = Number(m[2]) - 1;
  const shown = alike.filter(laneInUse);
  return n < shown.length ? shown[n] : alike.filter((lane) => !laneInUse(lane))[n - shown.length];
};
const laneOf = (cut, id) => findLane(cut, id) || fail(`There is no lane "${id}". The lanes are ${cut.lanes.map((l) => l.id).join(', ')}.`);
const free = (lane, from, to) => !lane.items.some((item) => item.start < to - EPSILON && end(item) > from + EPSILON);
const place = (lane, item) => { lane.items.push(item); lane.items.sort((a, b) => a.start - b.start || String(a.id).localeCompare(String(b.id))); };

function checkStyle(style = {}) {
  const out = {};
  if (style.house !== undefined) {
    const house = HOUSE_STYLES[style.house] || fail(`There is no house style "${style.house}". They are ${Object.keys(HOUSE_STYLES).join(', ')}.`);
    Object.assign(out, house.style, { house: String(style.house) });
  }
  for (const [key, value] of Object.entries(style)) {
    if (key === 'house') continue;
    const rule = STYLE.properties[key] || fail(`A style has no "${key}". It takes: ${Object.keys(STYLE.properties).join(', ')}.`);
    if (rule.type === 'boolean') { if (typeof value !== 'boolean') fail(`style.${key} must be true or false.`); out[key] = value; }
    else if (rule.type === 'string' && rule.pattern) { if (!new RegExp(rule.pattern).test(String(value))) fail(`style.${key} must be a colour like #FFFFFF or #00000099.`); out[key] = String(value).toUpperCase(); }
    else if (rule.type === 'string') { const text = String(value || '').trim(); if (!text || text.length > 80 || /[\\/:*?"<>|]/.test(text)) fail('style.font must be a font name, such as Arial.'); out[key] = text; }
    else out[key] = number(value, `style.${key}`, { min: rule.minimum, max: rule.maximum });
  }
  return out;
}
function checkMotion(value, what) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || !TEXT_MOTION.properties.kind.enum.includes(value.kind)) fail(`${what} is { "kind": "fade", "pop" or "none", "length": seconds }.`);
  for (const key of Object.keys(value)) if (!(key in TEXT_MOTION.properties)) fail(`${what} has no "${key}". It takes kind and length.`);
  if (value.kind === 'none') return null;
  return { kind: value.kind, length: value.length === undefined ? 0.3 : number(value.length, `The ${what} length`, { min: 0.05, max: 5 }) };
}
function checkCounter(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object') fail('A counter is { "from": 10, "to": 0, "format": "seconds", "tenths" or "mmss" }.');
  for (const key of Object.keys(value)) if (!(key in COUNTER.properties)) fail(`A counter has no "${key}". It takes from, to and format.`);
  const format = value.format === undefined ? 'seconds' : String(value.format);
  if (!COUNTER_FORMATS.includes(format)) fail('A counter\'s format is seconds, tenths or mmss.');
  const from = number(value.from, 'The counter\'s from', { max: 360000 }); const to = number(value.to, 'The counter\'s to', { max: 360000 });
  if (from === to) fail('A counter needs from and to to differ, such as from 10 to 0.');
  return { from, to, format };
}
/** The command that puts an item's highlight back exactly as it is now (off first, so times left out stay out). */
const highlightBack = (item) => (item.highlight ? { command: 'batch', commands: [{ command: 'setHighlight', id: item.id, off: true }, { command: 'setHighlight', id: item.id, ...structuredClone(item.highlight) }] } : { command: 'setHighlight', id: item.id, off: true });
/** The words a highlight steps through: the item's words, split at spaces and line breaks. */
export const highlightWords = (text) => String(text).split(/\s+/).filter(Boolean);
function checkHighlight(value, item) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object') fail('A highlight is { "colour": "#FFD400", "times": [0, 0.4, ...] }.');
  for (const key of Object.keys(value)) if (!(key in HIGHLIGHT.properties)) fail(`A highlight has no "${key}". It takes colour and times.`);
  if (item.counter) fail('A counter has no words to highlight.');
  const [colourOf] = Object.values(checkStyle({ colour: value.colour }));
  const out = { colour: colourOf };
  if (value.times !== undefined) {
    const words = highlightWords(item.text).length;
    if (!Array.isArray(value.times) || value.times.length !== words) fail(`highlight.times needs one start time for each of the ${words} words.`);
    out.times = value.times.map((t, i) => number(t, `highlight.times[${i}]`, { max: item.length }));
    if (out.times.some((t, i) => i && t < out.times[i - 1])) fail('highlight.times must go up: each word starts at or after the one before.');
  }
  return out;
}
/** A text item's motions, checked against its length: in and out together fit inside it. */
function checkMotionFits(item) {
  const total = (item.textIn?.length || 0) + (item.textOut?.length || 0);
  if (total > item.length + EPSILON) fail(`${item.id || 'The item'} is ${item.length} s long, so its coming in and going out can take at most ${item.length} s together.`);
}
function checkTransition(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || !['dissolve', 'fade'].includes(value.kind)) fail('A transition is { "kind": "dissolve" or "fade", "length": seconds }.');
  return { kind: value.kind, length: value.length === undefined ? 1 : number(value.length, 'The transition length', { min: 0.04, max: 5 }) };
}
function checkFade(value, key, item) {
  const n = number(value, key === 'fadeIn' ? 'The fade in' : 'The fade out', { max: 30 });
  if (n > item.length + EPSILON) fail(`${item.id || 'The item'} is ${item.length} s long, so its ${key === 'fadeIn' ? 'fade in' : 'fade out'} can be at most ${item.length} s.`);
  return n;
}
/** A fit checked (#242). bars is the default and is not stored, so a cut made before reads the same. */
function checkFit(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || !FIT.properties.mode.enum.includes(value.mode)) fail('A fit is { "mode": "bars", "fill" or "custom" }, with x, y, zoom and end for custom.');
  for (const key of Object.keys(value)) if (!(key in FIT.properties)) fail(`A fit has no "${key}". It takes: ${Object.keys(FIT.properties).join(', ')}.`);
  if (value.mode === 'bars') return undefined;
  if (value.mode === 'fill') { if (['x', 'y', 'zoom', 'end'].some((key) => value[key] !== undefined)) fail('fill always shows the middle. Use mode custom to choose x, y or zoom.'); return { mode: 'fill' }; }
  const point = (from, base, where) => {
    for (const key of Object.keys(from)) if (!(key in FIT_POINT)) fail(`${where} has no "${key}". It takes x, y and zoom.`);
    return { x: from.x === undefined ? base.x : number(from.x, `${where}.x`, { max: 1 }), y: from.y === undefined ? base.y : number(from.y, `${where}.y`, { max: 1 }), zoom: from.zoom === undefined ? base.zoom : number(from.zoom, `${where}.zoom`, { min: 1, max: 4 }) };
  };
  const start = point({ x: value.x, y: value.y, zoom: value.zoom }, { x: 0.5, y: 0.5, zoom: 1 }, 'fit');
  if (value.end !== undefined && (typeof value.end !== 'object' || value.end === null)) fail('fit.end is { x, y, zoom }.');
  const out = { mode: 'custom', ...start };
  if (value.end) { const endAt = point(value.end, start, 'fit.end'); if (endAt.x !== start.x || endAt.y !== start.y || endAt.zoom !== start.zoom) out.end = endAt; }
  return out;
}
const GRADE_SLIDER_KEYS = ['exposure', 'contrast', 'saturation', 'temperature', 'tint', 'highlights', 'shadows'];
/** A colour grade checked (Stage 1, 0.6.288). Neutral values are stripped; returns undefined when completely neutral. */
function checkGrade(value, base) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) fail('A colour grade is an object with preset, exposure, contrast, saturation, temperature, tint, highlights, shadows, lut or lutStrength.');
  for (const key of Object.keys(value)) if (!(key in GRADE.properties)) fail(`A colour grade has no "${key}". It takes: ${Object.keys(GRADE.properties).join(', ')}.`);
  const merged = { ...GRADE_DEFAULTS, ...(base && typeof base === 'object' ? base : {}) };
  let activePreset = typeof merged.preset === 'string' && GRADE_PRESETS[merged.preset] ? merged.preset : '';
  if (value.preset !== undefined) {
    const pid = String(value.preset);
    if (!GRADE_PRESETS[pid]) fail(`There is no colour look preset "${pid}". They are: ${GRADE_PRESET_IDS.join(', ')}.`);
    for (const key of GRADE_SLIDER_KEYS) merged[key] = GRADE_DEFAULTS[key];
    Object.assign(merged, GRADE_PRESETS[pid].grade);
    activePreset = pid === 'neutral' ? '' : pid;
  }
  for (const key of GRADE_SLIDER_KEYS) {
    if (value[key] === undefined) continue;
    const rule = GRADE.properties[key];
    merged[key] = number(value[key], `grade.${key}`, { min: rule.minimum, max: rule.maximum });
  }
  if (value.lut !== undefined) {
    if (typeof value.lut !== 'string') fail('grade.lut must be a file path to a .cube LUT, or "" to remove it.');
    const lut = value.lut.trim();
    if (lut && (/[\r\n\0]/.test(lut) || !/\.cube$/i.test(lut))) fail('A LUT must be a .cube file.');
    merged.lut = lut;
    if (!lut) merged.lutStrength = GRADE_DEFAULTS.lutStrength;
  }
  if (value.lutStrength !== undefined) {
    merged.lutStrength = number(value.lutStrength, 'grade.lutStrength', { min: 0, max: 1 });
  }
  const out = {};
  for (const key of GRADE_SLIDER_KEYS) {
    if (Math.abs(merged[key] - GRADE_DEFAULTS[key]) > 1e-6) out[key] = merged[key];
  }
  if (merged.lut) {
    out.lut = merged.lut;
    if (Math.abs(merged.lutStrength - GRADE_DEFAULTS.lutStrength) > 1e-6) out.lutStrength = merged.lutStrength;
  }
  if (activePreset && GRADE_PRESETS[activePreset]) {
    const presetVals = { ...GRADE_DEFAULTS, ...GRADE_PRESETS[activePreset].grade };
    if (GRADE_SLIDER_KEYS.every((k) => Math.abs((out[k] ?? GRADE_DEFAULTS[k]) - presetVals[k]) <= 1e-6)) {
      out.preset = activePreset;
    }
  }
  return Object.keys(out).length ? out : undefined;
}
/** The setGrade command that puts a video item's colour grade back exactly as it is now. */
const gradeBack = (item) => (item.grade ? { command: 'setGrade', id: item.id, replace: true, ...structuredClone(item.grade) } : { command: 'setGrade', id: item.id, clear: true });

// ---- Stage 2 (0.6.289): Closed-form smooth keyframed speed ramp calculus (zero imports). ----
const RAMP_MIN_SPEED = 0.25;
const RAMP_MAX_SPEED = 4;

/** Checks and normalizes a speedRamp object. Returns undefined when all keyframes equal 1x (constant neutral). */
function checkSpeedRamp(value, base) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) fail('A speed ramp is { preset } or { points: [{ at: 0, speed: 1 }, ..., { at: 1, speed: 1 }] }.');
  for (const key of Object.keys(value)) if (!(key in SPEED_RAMP.properties)) fail(`A speed ramp has no "${key}". It takes: ${Object.keys(SPEED_RAMP.properties).join(', ')}.`);
  let preset = '';
  let rawPoints = value.points;
  if (value.preset !== undefined) {
    const pid = String(value.preset);
    const def = SPEED_RAMP_PRESETS[pid] || fail(`There is no speed ramp preset "${pid}". They are: ${SPEED_RAMP_PRESET_IDS.join(', ')}.`);
    preset = pid;
    if (rawPoints === undefined) rawPoints = def.points;
  } else if (rawPoints === undefined && base?.points) {
    rawPoints = base.points;
    preset = base.preset || '';
  }
  if (!Array.isArray(rawPoints) || rawPoints.length < 2 || rawPoints.length > 8) fail('A speed ramp needs 2 to 8 points from at 0 to at 1.');
  const pts = rawPoints.map((pt, idx) => {
    if (!pt || typeof pt !== 'object' || Array.isArray(pt)) fail(`Speed ramp point ${idx + 1} must be { at, speed }.`);
    for (const key of Object.keys(pt)) if (!(key in SPEED_RAMP_POINT.properties)) fail(`Speed ramp point ${idx + 1} has no "${key}". It takes at, speed and ease.`);
    const at = number(pt.at, `speedRamp.points[${idx}].at`, { min: 0, max: 1 });
    const speed = number(pt.speed, `speedRamp.points[${idx}].speed`, { min: RAMP_MIN_SPEED, max: RAMP_MAX_SPEED });
    const ease = pt.ease === undefined ? 'smooth' : String(pt.ease);
    if (!SPEED_RAMP_EASES.includes(ease)) fail(`Speed ramp ease must be smooth or linear.`);
    return { at, speed, ease };
  });
  for (let i = 1; i < pts.length; i += 1) {
    if (pts[i].at <= pts[i - 1].at + 1e-4) fail('Speed ramp points must have strictly increasing at positions from 0 to 1.');
  }
  if (Math.abs(pts[0].at) > 1e-4 || Math.abs(pts[pts.length - 1].at - 1) > 1e-4) {
    fail('Speed ramp points must start at at: 0 and end at at: 1.');
  }
  pts[0].at = 0;
  pts[pts.length - 1].at = 1;
  if (pts.every((p) => Math.abs(p.speed - 1) <= 1e-4)) return undefined;

  let muteAudio = base?.muteAudio !== undefined ? !!base.muteAudio : true;
  if (value.muteAudio !== undefined) {
    if (typeof value.muteAudio !== 'boolean') fail('muteAudio must be true or false.');
    muteAudio = value.muteAudio;
  }
  const out = { points: pts, ...(muteAudio === false ? { muteAudio: false } : { muteAudio: true }) };
  if (preset && SPEED_RAMP_PRESETS[preset]) {
    const ref = SPEED_RAMP_PRESETS[preset].points;
    if (ref.length === pts.length && ref.every((r, i) => Math.abs(r.at - pts[i].at) <= 1e-4 && Math.abs(r.speed - pts[i].speed) <= 1e-4 && (r.ease || 'smooth') === pts[i].ease)) {
      out.preset = preset;
    }
  }
  return out;
}

/** Average speed multiplier over the entire ramp (exact closed-form integral for both linear and smoothstep segments). */
export function rampAverageSpeed(ramp) {
  const pts = ramp?.points;
  if (!Array.isArray(pts) || pts.length < 2) return 1;
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    sum += (pts[i + 1].at - pts[i].at) * 0.5 * (pts[i].speed + pts[i + 1].speed);
  }
  return sum > 0 ? sum : 1;
}

/** Effective average speed of a timeline item: ramp average speed when speedRamp is set, else constant speed. */
export const effectiveSpeed = (item) => (item?.speedRamp?.points?.length >= 2 ? rampAverageSpeed(item.speedRamp) : (Number(item?.speed) || 1));

/** Instantaneous speed multiplier at normalized output progress u in [0, 1]. */
export function rampSpeedAt(ramp, u) {
  const pts = ramp?.points;
  if (!Array.isArray(pts) || pts.length < 2) return 1;
  const q = Math.max(0, Math.min(1, Number(u) || 0));
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]; const b = pts[i + 1];
    if (q <= b.at || i === pts.length - 2) {
      const span = Math.max(1e-9, b.at - a.at);
      const p = Math.max(0, Math.min(1, (q - a.at) / span));
      const f = a.ease === 'linear' ? p : p * p * (3 - 2 * p);
      return a.speed + (b.speed - a.speed) * f;
    }
  }
  return pts[pts.length - 1].speed;
}

/**
 * Exact closed-form source seconds elapsed at output time `outTime` inside a clip of output duration `outLength`.
 * Strictly monotonically increasing because speed >= 0.25 everywhere.
 */
export function rampSourceOffset(ramp, outTime, outLength) {
  const L = Math.max(0, Number(outLength) || 0);
  if (!(L > 0)) return 0;
  const t = Math.max(0, Math.min(L, Number(outTime) || 0));
  const pts = ramp?.points;
  if (!Array.isArray(pts) || pts.length < 2) return t;
  const u = t / L;
  let integral = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]; const b = pts[i + 1];
    const du = b.at - a.at;
    if (u >= b.at) {
      integral += du * 0.5 * (a.speed + b.speed);
    } else if (u > a.at) {
      const p = (u - a.at) / Math.max(1e-9, du);
      const dv = b.speed - a.speed;
      const seg = a.ease === 'linear'
        ? (a.speed * p + 0.5 * dv * p * p)
        : (a.speed * p + dv * (p * p * p - 0.5 * p * p * p * p));
      integral += du * seg;
      break;
    } else {
      break;
    }
  }
  return integral * L;
}

/** Splits a speedRamp cleanly at normalized position uSplit in (0, 1) into { first, second } with continuous speed at the seam. */
export function splitSpeedRamp(ramp, uSplit) {
  if (!ramp?.points || ramp.points.length < 2) return { first: undefined, second: undefined };
  const u = Math.max(1e-4, Math.min(1 - 1e-4, Number(uSplit) || 0.5));
  const midSpeed = round(rampSpeedAt(ramp, u));
  const segEase = (ramp.points.find((p, i) => i < ramp.points.length - 1 && u >= p.at && u <= ramp.points[i + 1].at)?.ease) || 'smooth';
  const leftPts = [
    ...ramp.points.filter((p) => p.at < u - 1e-4).map((p) => ({ at: round(p.at / u), speed: p.speed, ease: p.ease })),
    { at: 1, speed: midSpeed, ease: segEase },
  ];
  const rightPts = [
    { at: 0, speed: midSpeed, ease: segEase },
    ...ramp.points.filter((p) => p.at > u + 1e-4).map((p) => ({ at: round((p.at - u) / (1 - u)), speed: p.speed, ease: p.ease })),
  ];
  // Cap at 8 points if needed while keeping endpoints exact
  const trimPts = (list) => (list.length <= 8 ? list : [list[0], ...list.slice(1, 7), list[list.length - 1]]);
  const make = (points) => {
    const cleaned = trimPts(points);
    cleaned[0].at = 0;
    cleaned[cleaned.length - 1].at = 1;
    if (cleaned.every((p) => Math.abs(p.speed - 1) <= 1e-4)) return undefined;
    return { points: cleaned, muteAudio: ramp.muteAudio !== false };
  };
  return { first: make(leftPts), second: make(rightPts) };
}
const rampBack = (item) => (item.speedRamp
  ? { command: 'setSpeedRamp', id: item.id, points: structuredClone(item.speedRamp.points), muteAudio: item.speedRamp.muteAudio !== false, ...(item.speedRamp.preset ? { preset: item.speedRamp.preset } : {}) }
  : { command: 'setSpeedRamp', id: item.id, clear: true });
/** Smooth start and end: the Ken Burns move eases in and out. p from 0 to 1. */
export const easeFit = (p) => { const q = Math.max(0, Math.min(1, p)); return q * q * (3 - 2 * q); };
/** Where a fit is at p (0 at the item's start, 1 at its end): { mode, x, y, zoom }. */
export function fitAt(fit, p = 0) {
  if (!fit || fit.mode === 'bars') return { mode: 'bars', x: 0.5, y: 0.5, zoom: 1 };
  if (fit.mode === 'fill' || !fit.end) return { mode: fit.mode, x: fit.x ?? 0.5, y: fit.y ?? 0.5, zoom: fit.zoom ?? 1 };
  const e = easeFit(p); const mix = (a, b) => a + ((b ?? a) - a) * e;
  const [x, y, zoom] = [fit.x ?? 0.5, fit.y ?? 0.5, fit.zoom ?? 1];
  return { mode: 'custom', x: mix(x, fit.end.x), y: mix(y, fit.end.y), zoom: mix(zoom, fit.end.zoom) };
}
/**
 * The layout of every video clip and picture (#242): where a source of size src lands in the frame at p, as
 * { x, y, w, h } in frame pixels (it can run past the frame; the frame cuts it off). The Play screen uses this, and
 * fitFilter below writes the same sums for ffmpeg (cut_frame and the export), so all three agree.
 *   bars: the whole source, as big as fits, in the middle. fill/custom: scaled to cover the frame, times zoom, with the
 *   point (x, y) of the source in the middle, moved only as far as keeps the frame covered.
 */
export function fitRect(fit, src, frame, p = 0) {
  const at = fitAt(fit, p);
  const even = (n) => Math.max(2, Math.ceil(n / 2) * 2);
  if (at.mode === 'bars') {
    const s = Math.min(frame.w / src.w, frame.h / src.h);
    const w = even(src.w * s); const h = even(src.h * s);
    return { x: Math.trunc((frame.w - w) / 2), y: Math.trunc((frame.h - h) / 2), w, h };
  }
  const s = Math.max(frame.w / src.w, frame.h / src.h) * at.zoom;
  const w = even(src.w * s); const h = even(src.h * s);
  const clamp = (v, hi) => Math.max(0, Math.min(hi, v));
  return { x: 0 - Math.trunc(clamp(w * at.x - frame.w / 2, w - frame.w)), y: 0 - Math.trunc(clamp(h * at.y - frame.h / 2, h - frame.h)), w, h };
}
const ffn = (n) => String(Math.round(n * 1e6) / 1e6);
/**
 * The same layout as ffmpeg filters, ending at exactly the frame size. at: seconds into the item for one frame (the
 * values are worked out here); left out, the export's every frame works them out from t (seconds into the item).
 * background: the bars' colour as ffmpeg writes it. label and fps: a moving fit adds a plate to the graph, named label.
 */
export function fitFilter(fit, frame, { length = 1, at, background = 'black', label = 'fit', fps = 30 } = {}) {
  const { w: W, h: H } = frame;
  // A see-through pad (background ...@0, an upper video lane, #270) needs a format with alpha before it.
  const clear = /@0(\.0*)?$/.test(background) ? 'format=yuva420p,' : '';
  if (fitAt(fit).mode === 'bars') return `scale=${W}:${H}:force_original_aspect_ratio=decrease,${clear}pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${background},setsar=1`;
  const moving = fit.mode === 'custom' && fit.end && at === undefined;
  let x; let y; let zoom;
  if (moving) {
    // ffmpeg's own sums of easeFit and fitAt, on t. Each value is written out in full, because the scale and crop
    // filters each work theirs out.
    const e = `(clip(t/${ffn(length)},0,1)*clip(t/${ffn(length)},0,1)*(3-2*clip(t/${ffn(length)},0,1)))`;
    const mix = (a, b) => `(${ffn(a)}+${ffn(b - a)}*${e})`;
    const [from, to] = [fitAt(fit, 0), fitAt(fit, 1)];
    [x, y, zoom] = [mix(from.x, to.x), mix(from.y, to.y), mix(from.zoom, to.zoom)];
  } else {
    const now = fitAt(fit, at === undefined ? 0 : at / length);
    [x, y, zoom] = [ffn(now.x), ffn(now.y), ffn(now.zoom)];
  }
  // Inside '...' the commas belong to the sums, not to the filter list.
  const s = `max(${W}/iw,${H}/ih)*${zoom}`;
  const size = `scale=w='max(2,ceil(iw*${s}/2)*2)':h='max(2,ceil(ih*${s}/2)*2)'`;
  if (!moving) return `${size},crop=${W}:${H}:x='trunc(clip(iw*${x}-${W / 2},0,iw-${W}))':y='trunc(clip(ih*${y}-${H / 2},0,ih-${H}))',setsar=1`;
  // The size changes every frame. crop keeps the size it first saw, so the moving picture is laid on a frame-sized
  // plate instead: overlay reads each frame's own size (overlay_w, overlay_h).
  const left = `-trunc(clip(overlay_w*${x}-${W / 2},0,overlay_w-${W}))`; const top = `-trunc(clip(overlay_h*${y}-${H / 2},0,overlay_h-${H}))`;
  return `${size}:eval=frame,setsar=1[${label}s];color=c=${background}:s=${W}x${H}:r=${fps},format=yuva420p[${label}b];[${label}b][${label}s]overlay=x='${left}':y='${top}':eval=frame:shortest=1,setsar=1`;
}

// ---- #244: counters and text motion. Play works them out here; cut_frame draws these same numbers; the export writes
// the same sums for ffmpeg (counterExpansion, textMotionExpr), so the three agree. ----

const TINY = 1e-6; // so a sum that lands a hair either side of a whole number reads the same in JS and in ffmpeg
/** The counter's number at p (0 at the item's start, 1 at its end), rounded the way it shows: down when counting down shows the next whole, so 10 shows for the whole first second. */
export function counterNumber(counter, p) {
  const q = Math.max(0, Math.min(1, p));
  const v = counter.from + (counter.to - counter.from) * q;
  const down = counter.to < counter.from;
  const steps = counter.format === 'tenths' ? 10 : 1;
  return (down ? Math.ceil(v * steps - TINY) : Math.floor(v * steps + TINY)) / steps;
}
/** The number as it shows: 10, 9.5 or 01:30. */
export function counterFormat(counter, n) {
  if (counter.format === 'tenths') return (Math.round(n * 10) / 10).toFixed(1);
  if (counter.format === 'mmss') { const s = Math.round(n); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
  return String(Math.round(n));
}
/** The words of a text item at timeline time t: {n} (or the whole text, with no {n}) is the counter's number. */
export function textAt(item, t) {
  if (!item.counter) return item.text;
  const shown = counterFormat(item.counter, counterNumber(item.counter, (t - item.start) / item.length));
  return item.text.includes('{n}') ? item.text.replaceAll('{n}', shown) : shown;
}
/**
 * The ffmpeg drawtext words (expansion=normal) for one line that holds {n}: the counter's number worked out from t on
 * every frame. Other text is escaped so a % or \ in the words shows as itself.
 */
export function counterExpansion(item, line) {
  const { from, to, format } = item.counter; const down = to < from; const steps = format === 'tenths' ? 10 : 1;
  const p = `clip((t-${ffn(item.start)})/${ffn(item.length)},0,1)`;
  const v = `(${ffn(from * steps)}+${ffn((to - from) * steps)}*${p})`;
  const n = down ? `ceil(${v}-${TINY})` : `floor(${v}+${TINY})`; // in whole steps (tenths: number times 10)
  const number = format === 'tenths' ? `%{eif:floor(${n}/10):d}.%{eif:mod(${n},10):d}` : format === 'mmss' ? `%{eif:floor(${n}/60):d:2}:%{eif:mod(${n},60):d:2}` : `%{eif:${n}:d}`;
  const escape = (text) => text.replaceAll('\\', '\\\\').replaceAll('%', '\\%');
  const body = item.text.includes('{n}') ? line : '{n}';
  return body.split('{n}').map(escape).join(number);
}
/**
 * When each word of a highlight is lit (#244): [{ from, to }] in timeline seconds, one per word, from its times or
 * spread evenly. The export draws these windows; Play and cut_frame use highlightAt.
 */
export function highlightWindows(item) {
  const words = highlightWords(item.text); const n = words.length;
  if (!item.highlight || !n) return [];
  const starts = item.highlight.times || words.map((_, i) => (item.length * i) / n);
  return starts.map((t, i) => ({ from: round(item.start + t), to: round(item.start + (i + 1 < n ? starts[i + 1] : item.length)) }));
}
/** The word lit at timeline time t (its place among the words), or -1. */
export function highlightAt(item, t) {
  return highlightWindows(item).findIndex((w) => t >= w.from - EPSILON && t < w.to - EPSILON);
}
/** Springs past 1 a little and settles: the pop's size. p from 0 to 1. */
const backOut = (p) => { const q = p - 1; return 1 + 2.70158 * q * q * q + 1.70158 * q * q; };
const motionPart = (motion, p) => {
  const q = Math.max(0, Math.min(1, p));
  if (motion.kind === 'fade') return { alpha: q, scale: 1 };
  return { alpha: Math.min(1, q * 2.5), scale: 0.5 + 0.5 * backOut(q) };
};
/** How a text item looks at timeline time t (#244): { alpha 0 to 1, scale } from its textIn and textOut. */
export function textMotionAt(item, t) {
  let alpha = 1; let scale = 1;
  if (item.textIn) { const m = motionPart(item.textIn, (t - item.start) / item.textIn.length); alpha *= m.alpha; scale *= m.scale; }
  if (item.textOut) { const m = motionPart(item.textOut, (item.start + item.length - t) / item.textOut.length); alpha *= m.alpha; scale *= m.scale; }
  return { alpha, scale };
}
/** The same as textMotionAt as ffmpeg sums on t, or null parts where nothing moves. */
export function textMotionExpr(item) {
  const part = (motion, p) => {
    const q = `clip(${p},0,1)`;
    if (motion.kind === 'fade') return { alpha: q, scale: null };
    const b = `(1+2.70158*(${q}-1)*(${q}-1)*(${q}-1)+1.70158*(${q}-1)*(${q}-1))`;
    return { alpha: `min(1,${q}*2.5)`, scale: `(0.5+0.5*${b})` };
  };
  const parts = [];
  if (item.textIn) parts.push(part(item.textIn, `(t-${ffn(item.start)})/${ffn(item.textIn.length)}`));
  if (item.textOut) parts.push(part(item.textOut, `(${ffn(item.start + item.length)}-t)/${ffn(item.textOut.length)}`));
  const join = (key) => { const list = parts.map((x) => x[key]).filter(Boolean); return list.length ? list.join('*') : null; };
  return { alpha: join('alpha'), scale: join('scale') };
}

const label = (item) => (item.text ? `"${item.text.slice(0, 30)}"` : String(item.path || '').split(/[\\/]/).pop());

/** A media item's own length check: the part used must lie inside the clip. */
function checkMedia(item) {
  if (item.sourceLength === null) return; // a picture lasts as long as it is asked to
  const avg = effectiveSpeed(item);
  const used = item.in + item.length * avg;
  if (used > item.sourceLength + EPSILON) fail(`${label(item)} is only ${round(item.sourceLength)} s long, so starting at ${item.in} s at speed ${round(avg)} it can last at most ${round(Math.max(0, (item.sourceLength - item.in) / avg))} s.`);
}

/** Checks that hold for the whole cut after each command: dissolves need something to dissolve from. */
export function checkCut(cut) {
  for (const lane of cut.lanes) {
    for (const item of lane.items) {
      if (item.transitionIn?.kind !== 'dissolve') continue;
      if (item.transitionIn.length >= item.length) fail(`${item.id}'s dissolve (${item.transitionIn.length} s) must be shorter than the item (${item.length} s).`);
      const before = lane.items.filter((other) => other !== item && other.start < item.start - EPSILON);
      if (!before.some((other) => end(other) >= item.start + item.transitionIn.length - EPSILON)) {
        fail(`${item.id} dissolves from the clip before it, so that clip must still be playing until ${round(item.start + item.transitionIn.length)} s. Start ${item.id} earlier, make the dissolve shorter, or use fade.`);
      }
    }
  }
}

function makeItem(cut, args, context) {
  const lane = laneOf(cut, args.lane);
  const start = number(args.start, 'The start time');
  if (lane.kind === 'overlay') return { lane, item: makeOverlay(cut, lane, args, start, context) };
  if (args.place !== undefined) fail('Only pictures on the overlay lane have a place. Titles and captions use style.x and style.y.');
  if (MEDIA_LANES.has(lane.kind)) {
    if (args.text !== undefined || args.style !== undefined || args.counter !== undefined || args.highlight !== undefined || args.textIn !== undefined || args.textOut !== undefined) fail(`The ${lane.id} lane takes clips, not text. Put titles on the title lane and captions on the caption lane.`);
    const path = String(args.path || '') || fail(`A clip on the ${lane.id} lane needs a path.`);
    const media = context.media?.[path] || fail(`Studio could not read ${path.split(/[\\/]/).pop()}.`);
    if (lane.kind === 'sound' && !media.audio) fail(`${path.split(/[\\/]/).pop()} has no sound to put on the sound lane.`);
    if (lane.kind === 'video' && (!media.video || (isSoundFile(path) && media.audio))) fail(`${path.split(/[\\/]/).pop()} has no picture to put on the video lane.`);
    const sourceLength = media.still ? null : number(media.seconds, 'The clip length', { min: 0, above: true });
    const speed = args.speed === undefined ? 1 : number(args.speed, 'The speed', { min: 0.25, max: 4 });
    const at = args.in === undefined ? 0 : number(args.in, 'The in time');
    if (sourceLength !== null && at >= sourceLength) fail(`${path.split(/[\\/]/).pop()} is only ${round(sourceLength)} s long, so it can't start at ${at} s.`);
    const length = args.length === undefined ? (sourceLength === null ? 3 : round((sourceLength - at) / speed)) : number(args.length, 'The length', { min: 0, above: true });
    const item = { id: args.id || `${ID_PREFIX[lane.kind]}${cut.nextId}`, start, length, path, in: at, speed, volume: args.volume === undefined ? 1 : number(args.volume, 'The volume', { min: 0, max: 4 }), sourceLength, audio: !!media.audio };
    if (args.transitionIn) { if (lane.kind !== 'video') fail('Only video items have transitions.'); item.transitionIn = checkTransition(args.transitionIn); }
    if (args.fit !== undefined) { if (lane.kind !== 'video') fail('Only video clips and pictures have a fit.'); const fit = checkFit(args.fit); if (fit) item.fit = fit; }
    if (args.grade !== undefined) { if (lane.kind !== 'video') fail('Only video clips and pictures have a colour grade.'); const grade = checkGrade(args.grade); if (grade) item.grade = grade; }
    if (args.speedRamp !== undefined) {
      if (lane.kind !== 'video') fail('Only video clips have a speed ramp.');
      if (sourceLength === null) fail('Still pictures have no motion to speed-ramp.');
      const ramp = checkSpeedRamp(args.speedRamp);
      if (ramp) { item.speedRamp = ramp; item.speed = 1; }
    }
    for (const key of ['fadeIn', 'fadeOut']) if (args[key] !== undefined && Number(args[key]) > 0) item[key] = checkFade(args[key], key, item);
    if (args.follows !== undefined && args.follows !== '') item.follows = tieTarget(cut, lane, args.follows);
    if (args.duck !== undefined) { if (typeof args.duck !== 'boolean') fail('duck must be true or false.'); if (!args.duck) item.duck = false; }
    checkMedia(item);
    return { lane, item };
  }
  if (args.path !== undefined) fail(`The ${lane.id} lane takes text, not clips.`);
  if (args.follows !== undefined) fail('Only sounds can be tied to a clip.');
  const counter = checkCounter(args.counter);
  const text = String(args.text ?? (counter ? '{n}' : '')).trim();
  if (!text) fail(`A ${lane.kind} needs text.`);
  if (text.length > 500) fail('Text can be at most 500 characters.');
  if (args.transitionIn) fail('Titles and captions come in with textIn (fade or pop), not a transition.');
  const length = number(args.length, 'The length', { min: 0, above: true });
  // #244: a new item takes its lane's style, or else the look of the item before it on the lane, then its own changes.
  // With none before it (it goes first), it looks like the one right after it (#299: a run of captions keeps one look).
  const before = lane.items.filter((other) => other.start <= start + EPSILON).at(-1) || lane.items.find((other) => other.start > start + EPSILON);
  const base = lane.style ? { ...STYLE_DEFAULTS[lane.kind], ...lane.style } : before?.style || STYLE_DEFAULTS[lane.kind];
  const item = { id: args.id || `${ID_PREFIX[lane.kind]}${cut.nextId}`, start, length, text, style: { ...STYLE_DEFAULTS[lane.kind], ...base, ...checkStyle(args.style) } };
  if (counter) item.counter = counter;
  const highlight = checkHighlight(args.highlight, item); if (highlight) item.highlight = highlight;
  for (const key of ['textIn', 'textOut']) { const motion = checkMotion(args[key], key); if (motion) item[key] = motion; }
  checkMotionFits(item);
  return { lane, item };
}

function checkPlace(place = {}, base = PLACE_DEFAULTS) {
  if (typeof place !== 'object' || place === null) fail('place is { x, y, width, opacity }.');
  const out = { ...base };
  for (const [key, value] of Object.entries(place)) {
    const rule = PLACE.properties[key] || fail(`place has no "${key}". It takes x, y, width and opacity.`);
    out[key] = number(value, `place.${key}`, { min: rule.minimum, max: rule.maximum });
  }
  return out;
}
/**
 * A picture on the overlay lane (#244): a still drawn above the video, at a place, fading in and out. Since #301 also a
 * see-through video (WebM VP9 with alpha, ProRes 4444, QuickTime Animation, PNG in MOV), such as a drawn animation page:
 * it plays from `in`, at speed 1, for its length.
 */
function makeOverlay(cut, lane, args, start, context) {
  for (const key of ['text', 'style', 'counter', 'highlight', 'textIn', 'textOut', 'transitionIn', 'fit', 'grade', 'speedRamp', 'follows', 'speed', 'volume', 'duck']) if (args[key] !== undefined) fail(`A picture or video on the On top lane has no ${key}. It takes path, in (for a video), length, place, fadeIn and fadeOut.`);
  const path = String(args.path || '') || fail('A picture on the overlay lane needs a path.');
  const media = context.media?.[path] || fail(`Studio could not read ${path.split(/[\\/]/).pop()}.`);
  const name = path.split(/[\\/]/).pop();
  if (!media.still && !media.alpha) fail(`${name} is not a picture or a see-through video, so on top it would cover the whole picture. The On top lane takes pictures and see-through videos (WebM with alpha, ProRes 4444, QuickTime Animation). Put a normal clip on a video lane.`);
  const sourceLength = media.still ? null : number(media.seconds, 'The video length', { min: 0, above: true });
  const at = args.in === undefined || media.still ? 0 : number(args.in, 'Where it starts in the video', { min: 0 });
  if (sourceLength !== null && at >= sourceLength) fail(`${name} is only ${round(sourceLength)} s long, so it can't start at ${at} s.`);
  const length = args.length === undefined ? (sourceLength === null ? 3 : round(sourceLength - at)) : number(args.length, 'The length', { min: 0, above: true });
  const item = { id: args.id || `${ID_PREFIX.overlay}${cut.nextId}`, start, length, path, in: at, speed: 1, sourceLength, audio: false, place: checkPlace(media.still ? args.place : { x: 0.5, y: 0.5, width: 1, ...(args.place || {}) }) }; // a video fills the frame unless placed
  if (media.codec === 'vp9' || media.codec === 'vp8') item.codec = media.codec; // its see-through part is read only by the libvpx decoder
  checkMedia(item);
  for (const key of ['fadeIn', 'fadeOut']) if (args[key] !== undefined && Number(args[key]) > 0) item[key] = checkFade(args[key], key, item);
  return item;
}

/** The video clip a sound on `lane` is tied to (#166). */
function tieTarget(cut, lane, id) {
  if (lane.kind !== 'sound') fail('Only sounds can be tied to a clip.');
  const target = cut.lanes.filter((l) => l.kind === 'video').flatMap((l) => l.items).find((item) => item.id === String(id));
  return target ? target.id : fail(`There is no video clip "${id}" to tie it to.`);
}
/** The sounds tied to a video clip. */
const followers = (cut, id) => cut.lanes.filter((l) => l.kind === 'sound').flatMap((l) => l.items.filter((item) => item.follows === id));

/**
 * #270: the lane for an addItem or addSequence that names none, from what is added. Text goes on the first title lane;
 * a picture with a place, or a see-through picture (media alpha), on the first lane on top; sound files on the first
 * lane of their role (role, or soundRole from the name and length); anything with a picture on the first video lane
 * free for its whole time (with no start: the first video lane, where it goes on the end). Locked lanes are skipped.
 * Returns { lane, why } or { add: an addLane command, why } when no lane fits.
 */
function autoLane(cut, args, context) {
  const sequence = Array.isArray(args.clips);
  const lanes = (kind, role = '') => cut.lanes.filter((l) => l.kind === kind && !(l.locked && !context.unlocked) && laneRole(l) === role);
  const pick = (kind, role = '', from, to) => {
    const all = lanes(kind, role);
    const lane = from === undefined ? all[0] : all.find((l) => free(l, from, to));
    if (lane) return { lane, why: all.length > 1 && lane !== all[0] ? `${laneName(cut, all[0])} is busy then` : '' };
    const add = { command: 'addLane', kind, ...(role ? { role } : {}) };
    return { add, why: all.length ? `every ${role ? ROLE_NAMES[role] : KIND_NAMES[kind]} track is busy then${cut.lanes.some((l) => l.kind === kind && laneRole(l) === role && l.locked) ? ' or locked' : ''}` : '' };
  };
  if (args.role !== undefined && !SOUND_ROLES.includes(args.role)) fail(`role is one of ${SOUND_ROLES.join(', ')}.`);
  if (!sequence && (args.text !== undefined || args.counter !== undefined)) return pick('title');
  const clips = sequence ? args.clips : [args];
  const media = clips.map((clip, i) => {
    const file = String(clip?.path || '');
    if (!file) fail(sequence ? `Clip ${i + 1} needs a path.` : 'addItem needs a path (a clip, a sound or a picture) or text.');
    return context.media?.[file] || fail(`Studio could not read ${file.split(/[\\/]/).pop()}.`);
  });
  // A sound file is sound only even when it has cover art, which ffmpeg lists as a video stream (#270).
  const soundOnly = media.every((m, i) => m.audio && ((!m.video && !m.still) || isSoundFile(clips[i].path)));
  if (args.role !== undefined && !soundOnly) fail('role is for sound files. Leave it out for clips with a picture.');
  if (soundOnly) return pick('sound', args.role || soundRole(clips[0].path, media[0].seconds));
  // #301: a see-through VP9 WebM too (what Studio draws). ProRes 4444 and QuickTime Animation are often solid even with an
  // alpha channel, so they go on top only when the lane is named.
  if (!sequence && (args.place !== undefined || (media[0].alpha && (media[0].still || media[0].codec === 'vp9' || media[0].codec === 'vp8')))) return pick('overlay');
  if (args.start === undefined) return pick('video');
  const from = Math.max(0, Number(args.start) || 0);
  const length = clips.reduce((sum, clip, i) => {
    if (clip.length !== undefined) return sum + Math.max(0, Number(clip.length) || 0);
    if (media[i].still) return sum + 3;
    return sum + Math.max(0, (Number(media[i].seconds) - (Number(clip.in) || 0)) / (Number(clip.speed) || 1));
  }, 0);
  return pick('video', '', from, from + Math.max(length, EPSILON * 2));
}
/** addItem or addSequence with no lane: on the lane autoLane picks, made first when none fits, and said in context.placed. */
function autoAdd(cut, args, context, run) {
  const { role, ...rest } = args;
  const choice = autoLane(cut, args, context);
  const made = choice.add ? RUN.addLane(cut, choice.add, context) : null;
  const lane = made ? laneOf(cut, made.done.id) : choice.lane;
  const result = run({ ...rest, lane: lane.id });
  const what = Array.isArray(args.clips) ? `${args.clips.length} clip${args.clips.length === 1 ? '' : 's'}` : label({ text: args.text, path: args.path }) || 'It';
  if (Array.isArray(context.placed)) context.placed.push(`${what} went on ${made ? 'a new track, ' : ''}${laneName(cut, lane)}${choice.why ? ` (${choice.why})` : ''}.`);
  if (!made) return result;
  const done = result.done.command ? result.done : { command: args.command || 'addItem', ...result.done };
  return { inverse: { command: 'batch', commands: [result.inverse, made.inverse] }, done: { command: 'batch', commands: [{ command: 'addLane', ...made.done }, done] } };
}

const RUN = {
  addItem(cut, args, context) {
    if (args.lane === undefined) return autoAdd(cut, args, context, (next) => RUN.addItem(cut, next, context));
    if (args.role !== undefined) fail('role is for addItem with no lane: Studio then picks the sound lane for it.');
    if (args.id && cut.lanes.some((lane) => lane.items.some((item) => item.id === args.id))) fail(`There is already an item "${args.id}".`);
    const { lane, item } = makeItem(cut, args, context);
    place(lane, item);
    if (!args.id) cut.nextId += 1;
    return { inverse: { command: 'remove', id: item.id }, done: { ...args, id: item.id } };
  },
  addSequence(cut, args, context) {
    if (!Array.isArray(args.clips) || !args.clips.length) fail('addSequence needs at least one clip in clips.');
    if (args.lane === undefined) return autoAdd(cut, args, context, (next) => RUN.addSequence(cut, next, context));
    if (args.role !== undefined) fail('role is for addSequence with no lane: Studio then picks the sound lane for it.');
    const lane = laneOf(cut, args.lane);
    if (!MEDIA_LANES.has(lane.kind)) fail('addSequence puts clips on the video or sound lane.');
    const transition = checkTransition(args.transition);
    if (transition && lane.kind !== 'video') fail('Only video items have transitions.');
    let at = args.start === undefined ? Math.max(0, ...lane.items.map(end)) : number(args.start, 'The start time');
    const steps = [];
    args.clips.forEach((clip, index) => {
      if (!clip || typeof clip !== 'object') fail(`Clip ${index + 1} must be an object with a path.`);
      for (const key of Object.keys(clip)) if (!(key in CLIP.properties)) fail(`Clip ${index + 1} has no "${key}". A clip takes: ${Object.keys(CLIP.properties).join(', ')}.`);
      const overlap = transition?.kind === 'dissolve' && (index > 0 || lane.items.some((item) => end(item) >= at - EPSILON && item.start < at)) ? transition.length : 0;
      const start = round(Math.max(0, at - overlap));
      const step = { command: 'addItem', lane: lane.id, start, ...clip, ...(args.follows ? { follows: args.follows } : {}), ...(transition && (index > 0 || transition.kind === 'fade' || overlap) ? { transitionIn: transition } : {}) };
      const result = RUN.addItem(cut, step, context);
      steps.push(result);
      at = end(find(cut, result.done.id).item);
    });
    return { inverse: { command: 'batch', commands: steps.map((s) => s.inverse).reverse() }, done: { command: 'batch', commands: steps.map((s) => ({ command: 'addItem', ...s.done })) } };
  },
  trim(cut, args) {
    const { lane, item } = find(cut, String(args.id));
    const before = { command: 'trim', id: item.id, start: item.start, length: item.length, ...(item.path ? { in: item.in } : {}) };
    const oldStart = item.start; const lit = item.highlight?.times ? highlightBack(item) : null;
    if (args.start === undefined && args.length === undefined && args.in === undefined) fail('trim needs start, length or in.');
    if (args.in !== undefined && !item.path) fail(`${item.id} is text, so it has no in time.`);
    if (args.start !== undefined) item.start = number(args.start, 'The start time');
    if (args.length !== undefined) item.length = number(args.length, 'The length', { min: 0, above: true });
    if (args.in !== undefined) item.in = number(args.in, 'The in time');
    if (item.path) checkMedia(item); else checkMotionFits(item);
    // A lit word keeps its moment on the timeline: trimming the front moves the times back, and none runs past the end.
    if (lit) item.highlight = { ...item.highlight, times: item.highlight.times.map((t) => round(Math.min(item.length, Math.max(0, t - (item.start - oldStart))))) };
    lane.items.sort((a, b) => a.start - b.start);
    return { inverse: lit ? { command: 'batch', commands: [before, lit] } : before, done: args };
  },
  split(cut, args) {
    const { lane, item } = find(cut, String(args.id));
    const at = number(args.at, 'The split time');
    if (at <= item.start + EPSILON || at >= end(item) - EPSILON) fail(`${item.id} runs from ${item.start} to ${round(end(item))} s, so the split time must be inside that.`);
    const first = round(at - item.start);
    const second = { ...structuredClone(item), id: args.newId || `${ID_PREFIX[lane.kind]}${cut.nextId}`, start: at, length: round(item.length - first) };
    delete second.transitionIn; delete second.fadeIn;
    // A push-in is shared at the split: the first part ends where the move was at that moment and the second starts
    // there, so nothing jumps. Each part then eases on its own.
    const oldFit = item.fit ? structuredClone(item.fit) : null;
    if (item.fit?.end) {
      const mid = fitAt(item.fit, (at - item.start) / item.length);
      const point = { x: round(mid.x), y: round(mid.y), zoom: round(mid.zoom) };
      second.fit = { mode: 'custom', ...point, end: { ...item.fit.end } };
      item.fit = { mode: 'custom', x: item.fit.x, y: item.fit.y, zoom: item.fit.zoom, end: point };
    }
    const oldRamp = item.speedRamp ? rampBack(item) : null;
    if (item.path) {
      if (item.speedRamp) {
        const uSplit = first / item.length;
        second.in = round(item.in + rampSourceOffset(item.speedRamp, first, item.length));
        const parts = splitSpeedRamp(item.speedRamp, uSplit);
        if (parts.first) item.speedRamp = parts.first; else delete item.speedRamp;
        if (parts.second) second.speedRamp = parts.second; else delete second.speedRamp;
      } else {
        second.in = round(item.in + first * item.speed);
      }
    }
    // #244: a title comes in on the first part and goes out on the second, and a counter carries on across the split.
    const oldMotion = item.style ? { command: 'setTextMotion', id: item.id, textIn: item.textIn || { kind: 'none' }, textOut: item.textOut || { kind: 'none' } } : null;
    const oldCounter = item.counter ? { command: 'setCounter', id: item.id, ...item.counter } : null;
    if (item.style) {
      delete second.textIn; delete item.textOut;
      if (item.textIn?.length > first) item.textIn = { ...item.textIn, length: first };
      if (second.textOut?.length > second.length) second.textOut = { ...second.textOut, length: second.length };
    }
    // The lit word goes on at the same time after a split: each part gets the times of the whole, cut to its own span.
    const oldHighlight = item.highlight ? highlightBack(item) : null;
    if (item.highlight) {
      const starts = highlightWindows(item).map((w) => round(w.from - item.start));
      item.highlight = { ...item.highlight, times: starts.map((t) => Math.min(t, first)) };
      second.highlight = { ...second.highlight, times: starts.map((t) => round(Math.max(0, t - first))) };
    }
    if (item.counter) {
      const mid = round(item.counter.from + (item.counter.to - item.counter.from) * (first / item.length));
      item.counter = { ...item.counter, to: mid }; second.counter = { ...second.counter, from: mid }; // kept even if a part no longer moves, so "{n}" never shows
    }
    if (!args.newId) cut.nextId += 1;
    const oldLength = item.length; const oldFadeIn = item.fadeIn; const oldFadeOut = item.fadeOut;
    item.length = first;
    // The fade in stays with the first part and the fade out goes with the second, so the cut sounds the same.
    delete item.fadeOut;
    if (item.fadeIn > first) item.fadeIn = first;
    if (second.fadeOut > second.length) second.fadeOut = second.length;
    place(lane, second);
    const back = [{ command: 'remove', id: second.id }];
    if (oldRamp) back.push(oldRamp);
    back.push({ command: 'trim', id: item.id, length: oldLength });
    if (lane.kind === 'overlay') back.push({ command: 'setPlace', id: item.id, fadeIn: oldFadeIn || 0, fadeOut: oldFadeOut || 0 });
    else if (item.path) back.push({ command: 'setSound', id: item.id, fadeIn: oldFadeIn || 0, fadeOut: oldFadeOut || 0 });
    if (oldFit?.end) back.push({ command: 'setFit', id: item.id, ...oldFit });
    if (oldMotion) back.push(oldMotion);
    if (oldCounter) back.push(oldCounter);
    if (oldHighlight) back.push(oldHighlight);
    return { inverse: { command: 'batch', commands: back }, done: { ...args, newId: second.id } };
  },
  move(cut, args, context) {
    const { lane, index, item } = find(cut, String(args.id));
    const before = { command: 'move', id: item.id, start: item.start, lane: lane.id };
    const target = args.lane === undefined ? lane : laneOf(cut, args.lane);
    if ((target.kind === 'overlay') !== (lane.kind === 'overlay')) fail(`${item.id} ${lane.kind === 'overlay' ? 'is a picture on the overlay lane, so it stays on it' : `can't go on the overlay lane. Add the picture there with addItem`}.`);
    if (MEDIA_LANES.has(target.kind) !== MEDIA_LANES.has(lane.kind)) fail(`${item.id} is ${item.path ? 'a clip' : 'text'}, so it can't go on the ${target.id} lane.`);
    if (target.kind === 'sound' && !item.audio) fail(`${item.id} has no sound to put on the sound lane.`);
    if (target.kind === 'video' && lane.kind === 'sound' && /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i.test(String(item.path))) fail(`${item.id} is a sound file, so it has no picture to put on the video lane.`);
    if (args.alone !== undefined && typeof args.alone !== 'boolean') fail('alone must be true or false.');
    const from = item.start;
    item.start = number(args.start, 'The start time');
    if (target !== lane) { lane.items.splice(index, 1); if (target.kind !== 'video') delete item.transitionIn; if (target.kind !== 'sound') delete item.follows; place(target, item); }
    else lane.items.sort((a, b) => a.start - b.start);
    // #166: sounds tied to a video clip (its spoken lines, a cue placed at its shot) move with it, never before 0.
    const tied = lane.kind === 'video' && !args.alone ? followers(cut, item.id).filter((sound) => context.unlocked || !cut.lanes.find((l) => l.items.includes(sound))?.locked) : [];
    if (!tied.length) return { inverse: before, done: args };
    const back = tied.map((sound) => ({ command: 'move', id: sound.id, start: sound.start }));
    for (const sound of tied) sound.start = round(Math.max(0, sound.start + item.start - from));
    for (const l of cut.lanes) l.items.sort((a, b) => a.start - b.start);
    return { inverse: { command: 'batch', commands: [{ ...before, alone: true }, ...back] }, done: args };
  },
  remove(cut, args) {
    const { lane, index, item } = find(cut, String(args.id));
    lane.items.splice(index, 1);
    return { inverse: { command: 'restore', lane: lane.id, item: structuredClone(item) }, done: args };
  },
  restore(cut, args) {
    const lane = laneOf(cut, args.lane);
    if (cut.lanes.some((l) => l.items.some((item) => item.id === args.item?.id))) fail(`There is already an item "${args.item?.id}".`);
    place(lane, structuredClone(args.item));
    return { inverse: { command: 'remove', id: args.item.id }, done: args };
  },
  swapSound(cut, args, context) {
    const { lane, index, item } = find(cut, String(args.id));
    if (lane.kind !== 'sound') fail(`${item.id} is not a sound. Use Take of shot for video clips.`);
    const path = String(args.path || '');
    const media = context.media?.[path] || fail(`Studio could not read ${path.split(/[\\/]/).pop()}.`);
    if (!media.audio) fail(`${path.split(/[\\/]/).pop()} has no sound.`);
    const old = structuredClone(item);
    const sourceLength = number(media.seconds, 'The sound length', { min: 0, above: true });
    const at = item.in < sourceLength - EPSILON ? item.in : 0;
    Object.assign(item, { path, sourceLength, audio: true, in: at, length: round(Math.min(item.length, (sourceLength - at) / item.speed)) });
    for (const key of ['fadeIn', 'fadeOut']) if (item[key] > item.length) item[key] = item.length;
    lane.items[index] = item;
    return { inverse: { command: 'batch', commands: [{ command: 'remove', id: item.id }, { command: 'restore', lane: lane.id, item: old }] }, done: args };
  },
  tie(cut, args) {
    const { lane, item } = find(cut, String(args.id));
    const before = { command: 'tie', id: item.id, to: item.follows || '' };
    if (args.to === '') { if (lane.kind !== 'sound') fail('Only sounds can be tied to a clip.'); delete item.follows; }
    else item.follows = tieTarget(cut, lane, args.to);
    return { inverse: before, done: args };
  },
  setText(cut, args) {
    const { item } = find(cut, String(args.id));
    if (!item.style) fail(`${item.id} is a clip, so it has no text.`);
    const text = String(args.text ?? '').trim();
    if (!text || text.length > 500) fail('Text must be 1 to 500 characters.');
    const before = { command: 'setText', id: item.id, text: item.text };
    item.text = text;
    // Times belong to the old words: with a different number of words they are spread evenly again.
    if (item.highlight?.times && item.highlight.times.length !== highlightWords(text).length) {
      const back = highlightBack(item); delete item.highlight.times;
      return { inverse: { command: 'batch', commands: [before, back] }, done: args };
    }
    return { inverse: before, done: args };
  },
  setStyle(cut, args) {
    const { item } = find(cut, String(args.id));
    if (!item.style) fail(`${item.id} is a clip, so it has no text style.`);
    if (!args.style || typeof args.style !== 'object') fail('setStyle needs a style object.');
    const change = checkStyle(args.style);
    const before = { command: 'setStyle', id: item.id, style: Object.fromEntries(Object.keys(change).map((key) => [key, item.style[key]])) };
    item.style = { ...item.style, ...change };
    return { inverse: before, done: args };
  },
  setPlace(cut, args) {
    const { lane, item } = find(cut, String(args.id));
    if (lane.kind !== 'overlay') fail(`${item.id} is not a picture on the overlay lane. ${item.style ? 'Move text with setStyle x and y.' : 'Clips sit in the frame with setFit.'}`);
    const keys = ['x', 'y', 'width', 'opacity', 'fadeIn', 'fadeOut'];
    if (!keys.some((key) => args[key] !== undefined)) fail('setPlace needs x, y, width, opacity, fadeIn or fadeOut.');
    const before = { command: 'setPlace', id: item.id, ...item.place, fadeIn: item.fadeIn || 0, fadeOut: item.fadeOut || 0 };
    item.place = checkPlace(Object.fromEntries(['x', 'y', 'width', 'opacity'].filter((key) => args[key] !== undefined).map((key) => [key, args[key]])), item.place);
    for (const key of ['fadeIn', 'fadeOut']) { if (args[key] === undefined) continue; const n = checkFade(args[key], key, item); if (n > 0) item[key] = n; else delete item[key]; }
    return { inverse: before, done: args };
  },
  setTextMotion(cut, args) {
    const { item } = find(cut, String(args.id));
    if (!item.style) fail(`${item.id} is a clip. Clips come in with setTransition.`);
    if (args.textIn === undefined && args.textOut === undefined) fail('setTextMotion needs textIn or textOut.');
    const before = { command: 'setTextMotion', id: item.id, textIn: item.textIn || { kind: 'none' }, textOut: item.textOut || { kind: 'none' } };
    for (const key of ['textIn', 'textOut']) {
      if (args[key] === undefined) continue;
      const motion = checkMotion(args[key], key);
      if (motion) item[key] = motion; else delete item[key];
    }
    checkMotionFits(item);
    return { inverse: before, done: args };
  },
  setCounter(cut, args) {
    const { item } = find(cut, String(args.id));
    if (!item.style) fail(`${item.id} is a clip, so it can't count.`);
    const before = item.counter ? { command: 'setCounter', id: item.id, ...item.counter } : { command: 'setCounter', id: item.id, off: true };
    if (args.off !== undefined && typeof args.off !== 'boolean') fail('off must be true or false.');
    if (!args.off && item.highlight) fail(`${item.id} highlights its words, so it can't count. Turn the highlight off first.`);
    if (args.off) {
      if (['from', 'to', 'format'].some((key) => args[key] !== undefined)) fail('setCounter takes off, or from and to, not both.');
      // A counter with no words of its own keeps its first number as plain words, so "{n}" never shows.
      if (item.counter && item.text.includes('{n}')) { const old = item.text; item.text = textAt(item, item.start); delete item.counter; return { inverse: { command: 'batch', commands: [{ command: 'setText', id: item.id, text: old }, before] }, done: args }; }
      delete item.counter;
    }
    else item.counter = checkCounter({ from: args.from ?? item.counter?.from, to: args.to ?? item.counter?.to, format: args.format ?? item.counter?.format ?? 'seconds' });
    return { inverse: before, done: args };
  },
  setHighlight(cut, args) {
    const { item } = find(cut, String(args.id));
    if (!item.style) fail(`${item.id} is a clip, so it has no words to highlight.`);
    const before = highlightBack(item);
    if (args.off !== undefined && typeof args.off !== 'boolean') fail('off must be true or false.');
    if (args.off) { if (args.colour !== undefined || args.times !== undefined) fail('setHighlight takes off, or colour and times, not both.'); delete item.highlight; }
    else item.highlight = checkHighlight({ colour: args.colour ?? item.highlight?.colour, ...(args.times !== undefined ? { times: args.times } : item.highlight?.times ? { times: item.highlight.times } : {}) }, item);
    return { inverse: before, done: args };
  },
  setLaneStyle(cut, args) {
    const lane = laneOf(cut, String(args.lane));
    if (!TEXT_LANES.has(lane.kind)) fail('Only the title and caption lanes have a style.');
    for (const key of ['clear', 'apply']) if (args[key] !== undefined && typeof args[key] !== 'boolean') fail(`${key} must be true or false.`);
    if (args.clear && args.style) fail('setLaneStyle takes clear or style, not both.');
    if (!args.clear && !args.style && !args.apply) fail('setLaneStyle needs style, clear or apply.');
    if (args.style !== undefined && (typeof args.style !== 'object' || args.style === null)) fail('setLaneStyle\'s style is an object such as { "font": "Impact" }.');
    const back = [{ command: 'setLaneStyle', lane: lane.id, clear: true }, ...(lane.style ? [{ command: 'setLaneStyle', lane: lane.id, style: { ...lane.style } }] : [])];
    const restyled = [];
    if (args.clear) delete lane.style;
    else if (args.style) lane.style = { ...(lane.style || {}), ...checkStyle(args.style) };
    if (args.apply) {
      if (!lane.style) fail(`The ${lane.id} lane has no style to apply yet. Give it a style first.`);
      for (const item of lane.items) { restyled.push({ command: 'setStyle', id: item.id, style: { ...item.style } }); item.style = { ...item.style, ...lane.style }; }
    }
    // Undo: each item's old look, then the lane's old style (forget it, then set it again if it had one).
    const all = [...restyled, ...back];
    return { inverse: all.length === 1 ? all[0] : { command: 'batch', commands: all }, done: args };
  },
  setFit(cut, args, context) {
    const fit = checkFit({ mode: args.mode, ...Object.fromEntries(['x', 'y', 'zoom', 'end'].filter((key) => args[key] !== undefined).map((key) => [key, args[key]])) });
    const video = cut.lanes.filter((l) => l.kind === 'video' && (context.unlocked || !l.locked)).flatMap((l) => l.items);
    if (args.all !== undefined && typeof args.all !== 'boolean') fail('all must be true or false.');
    const items = args.all ? video : (() => { const { lane, item } = find(cut, String(args.id ?? '')); if (lane.kind !== 'video') fail('Only video clips and pictures have a fit.'); return [item]; })();
    if (args.all && args.id !== undefined) fail('setFit takes id or all, not both.');
    if (!items.length) fail('There are no clips on the video lane yet.');
    const back = items.map((item) => ({ command: 'setFit', id: item.id, ...(item.fit || { mode: 'bars' }) }));
    for (const item of items) { if (fit) item.fit = structuredClone(fit); else delete item.fit; }
    return { inverse: back.length === 1 ? back[0] : { command: 'batch', commands: back }, done: args };
  },
  setGrade(cut, args, context) {
    for (const flag of ['all', 'clear', 'replace']) if (args[flag] !== undefined && typeof args[flag] !== 'boolean') fail(`${flag} must be true or false.`);
    if (args.all && args.id !== undefined) fail('setGrade takes id or all, not both.');
    if (!args.all && args.id === undefined) fail('setGrade needs id or all: true.');
    const patch = Object.fromEntries(Object.keys(GRADE.properties).filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
    if (args.clear && Object.keys(patch).length) fail('setGrade takes clear or grade settings, not both.');
    if (!args.clear && !args.replace && !Object.keys(patch).length) fail('setGrade needs preset, a colour slider, lut, lutStrength or clear: true.');
    const video = cut.lanes.filter((l) => l.kind === 'video' && (context.unlocked || !l.locked)).flatMap((l) => l.items);
    const items = args.all ? video : (() => { const { lane, item } = find(cut, String(args.id ?? '')); if (lane.kind !== 'video') fail('Only video clips and pictures have a colour grade.'); return [item]; })();
    if (!items.length) fail('There are no clips on the video lane yet.');
    const back = items.map(gradeBack);
    for (const item of items) {
      if (args.clear) { delete item.grade; continue; }
      const next = checkGrade(patch, args.replace ? undefined : item.grade);
      if (next) item.grade = next; else delete item.grade;
    }
    return { inverse: back.length === 1 ? back[0] : { command: 'batch', commands: back }, done: args };
  },
  copyGrade(cut, args, context) {
    const src = find(cut, String(args.fromId));
    if (src.lane.kind !== 'video') fail('Only video clips and pictures have a colour grade to copy.');
    if (!Array.isArray(args.toIds) || !args.toIds.length) fail('copyGrade needs at least one target clip id in toIds.');
    const targets = [];
    const seen = new Set();
    for (const rawId of args.toIds) {
      const tid = String(rawId);
      if (seen.has(tid)) continue;
      seen.add(tid);
      const found = find(cut, tid);
      if (found.lane.kind !== 'video') fail(`${found.item.id} is not a video clip, so it cannot receive a colour grade.`);
      if (!context.unlocked && found.lane.locked) fail(`The ${laneName(cut, found.lane)} lane is locked. Unlock it first (setLane with locked: false).`);
      targets.push(found.item);
    }
    const back = targets.map(gradeBack);
    const cloned = src.item.grade ? structuredClone(src.item.grade) : null;
    for (const item of targets) {
      if (cloned) item.grade = structuredClone(cloned);
      else delete item.grade;
    }
    return { inverse: back.length === 1 ? back[0] : { command: 'batch', commands: back }, done: args };
  },
  setSpeed(cut, args) {
    const { lane, item } = find(cut, String(args.id));
    if (!item.path || !MEDIA_LANES.has(lane.kind)) fail(`${item.id} is not a video clip or sound item, so its speed cannot be set.`);
    if (item.speedRamp) fail('Clear the speed ramp before setting constant speed (setSpeedRamp with clear: true).');
    if (args.fitSource !== undefined && typeof args.fitSource !== 'boolean') fail('fitSource must be true or false.');
    const oldSpeed = item.speed ?? 1;
    const oldLength = item.length;
    const oldFadeIn = item.fadeIn || 0;
    const oldFadeOut = item.fadeOut || 0;
    const nextSpeed = number(args.speed, 'The speed', { min: 0.25, max: 4 });
    let nextLength = oldLength;
    if (args.length !== undefined) {
      nextLength = number(args.length, 'The length', { min: 0, above: true });
    } else if (args.fitSource) {
      const span = oldLength * oldSpeed;
      if (item.sourceLength === null) {
        nextLength = round(Math.max(0.04, span / nextSpeed));
      } else {
        const maxLen = Math.max(0.04, (item.sourceLength - item.in) / nextSpeed);
        nextLength = round(Math.max(0.04, Math.min(maxLen, span / nextSpeed)));
      }
    }
    item.speed = nextSpeed;
    item.length = nextLength;
    for (const key of ['fadeIn', 'fadeOut']) if (item[key] > item.length) item[key] = item.length;
    checkMedia(item);
    const back = [{ command: 'setSpeed', id: item.id, speed: oldSpeed, length: oldLength }];
    if (oldFadeIn > item.length || oldFadeOut > item.length) {
      back.push({ command: 'setSound', id: item.id, fadeIn: oldFadeIn, fadeOut: oldFadeOut });
    }
    return { inverse: back.length === 1 ? back[0] : { command: 'batch', commands: back }, done: args };
  },
  setSpeedRamp(cut, args) {
    const { lane, item } = find(cut, String(args.id));
    if (lane.kind !== 'video') fail('Only video clips have a speed ramp.');
    if (item.sourceLength === null) fail('Still pictures have no motion to speed-ramp.');
    for (const flag of ['clear', 'fitSource']) if (args[flag] !== undefined && typeof args[flag] !== 'boolean') fail(`${flag} must be true or false.`);
    const hasSpec = args.preset !== undefined || args.points !== undefined || args.muteAudio !== undefined;
    if (args.clear && hasSpec) fail('setSpeedRamp takes clear or speed ramp settings, not both.');
    if (!args.clear && !hasSpec) fail('setSpeedRamp needs preset, points, muteAudio or clear: true.');
    if (!args.clear && args.preset === undefined && args.points === undefined && !item.speedRamp) {
      fail('Apply a speed ramp preset or points before changing muteAudio.');
    }
    const oldLength = item.length;
    const oldFadeIn = item.fadeIn || 0;
    const oldFadeOut = item.fadeOut || 0;
    const oldRamp = rampBack(item);
    const oldUsed = item.length * effectiveSpeed(item);

    if (args.clear) {
      delete item.speedRamp;
      if (args.fitSource) {
        const avail = Math.max(0.04, (item.sourceLength - item.in) / (item.speed || 1));
        item.length = round(Math.max(0.04, Math.min(avail, oldUsed / (item.speed || 1))));
      }
    } else {
      const patch = {};
      if (args.preset !== undefined) patch.preset = args.preset;
      if (args.points !== undefined) patch.points = args.points;
      if (args.muteAudio !== undefined) patch.muteAudio = args.muteAudio;
      const next = checkSpeedRamp(patch, item.speedRamp);
      if (next) {
        item.speedRamp = next;
        item.speed = 1;
        const avg = rampAverageSpeed(next);
        const maxLen = Math.max(0.04, (item.sourceLength - item.in) / avg);
        if (args.fitSource) {
          item.length = round(Math.max(0.04, Math.min(maxLen, oldUsed / avg)));
        } else if (item.length > maxLen + EPSILON) {
          item.length = round(maxLen);
        }
      } else {
        delete item.speedRamp;
      }
    }
    for (const key of ['fadeIn', 'fadeOut']) if (item[key] > item.length) item[key] = item.length;
    checkMedia(item);

    // Order undo steps so intermediate states never exceed sourceLength:
    // if length grew, trim back down first before restoring oldRamp; if length shrank, restore oldRamp before growing length.
    const back = [];
    if (Math.abs(item.length - oldLength) > 1e-6) {
      const trimBack = { command: 'trim', id: item.id, length: oldLength };
      if (oldLength < item.length) back.push(trimBack, oldRamp);
      else back.push(oldRamp, trimBack);
      if (oldFadeIn > item.length || oldFadeOut > item.length) {
        back.push({ command: 'setSound', id: item.id, fadeIn: oldFadeIn, fadeOut: oldFadeOut });
      }
    } else {
      back.push(oldRamp);
    }
    return { inverse: back.length === 1 ? back[0] : { command: 'batch', commands: back }, done: args };
  },
  setTransition(cut, args) {
    const { lane, item } = find(cut, String(args.id));
    if (lane.kind !== 'video') fail('Only video items have transitions.');
    const before = { command: 'setTransition', id: item.id, ...(item.transitionIn ? item.transitionIn : { kind: 'none' }) };
    if (args.kind === 'none') delete item.transitionIn;
    else item.transitionIn = checkTransition({ kind: args.kind, length: args.length });
    return { inverse: before, done: args };
  },
  setSound(cut, args) {
    const { lane: where, item } = find(cut, String(args.id));
    if (!item.path) fail(`${item.id} is text, so it has no sound.`);
    if (where.kind === 'overlay') fail(`${item.id} is a picture on the overlay lane, so it has no sound. Fade it with setPlace fadeIn and fadeOut.`);
    if (args.volume === undefined && args.fadeIn === undefined && args.fadeOut === undefined && args.duck === undefined) fail('setSound needs volume, fadeIn or fadeOut, or duck.');
    const before = { command: 'setSound', id: item.id, volume: item.volume ?? 1, fadeIn: item.fadeIn || 0, fadeOut: item.fadeOut || 0, duck: item.duck !== false };
    if (args.duck !== undefined) { if (typeof args.duck !== 'boolean') fail('duck must be true or false.'); if (args.duck) delete item.duck; else item.duck = false; }
    if (args.volume !== undefined) item.volume = number(args.volume, 'The volume', { max: 4 });
    for (const key of ['fadeIn', 'fadeOut']) {
      if (args[key] === undefined) continue;
      const n = checkFade(args[key], key, item);
      if (n > 0) item[key] = n; else delete item[key];
    }
    return { inverse: before, done: args };
  },
  setLane(cut, args) {
    const lane = laneOf(cut, String(args.lane));
    const mixing = ['muted', 'solo', 'level', 'dip'].some((key) => args[key] !== undefined);
    if (!mixing && ['name', 'locked', 'hidden', 'role'].every((key) => args[key] === undefined)) fail('setLane needs muted, solo, level or dip, or name, locked, hidden or role.');
    if (args.role !== undefined) {
      if (lane.kind !== 'sound') fail('Only sound lanes have a role.');
      if (isOwnLane(lane)) fail(`The ${laneName(cut, lane)} lane is Studio's own, so what it holds is fixed. Add a lane with the role you want, or move the sounds to that lane.`);
      if (!SOUND_ROLES.includes(args.role)) fail(`role is one of ${SOUND_ROLES.join(', ')}.`);
    }
    if (mixing && !MEDIA_LANES.has(lane.kind)) fail('Only the video and sound lanes have sound to mute.');
    if (args.hidden !== undefined && lane.kind === 'sound') fail('A sound lane has no pictures to hide. Mute it instead.');
    // The undo puts back the mix as before (#154), and the name, lock and hiding only when they were given (#270).
    const before = { command: 'setLane', lane: lane.id,
      ...(MEDIA_LANES.has(lane.kind) ? { muted: !!lane.muted, solo: !!lane.solo, level: lane.level ?? 1, ...(laneDucks(lane) ? { dip: lane.dip ?? -1 } : {}) } : {}),
      ...(args.name !== undefined ? { name: lane.name || '' } : {}), ...(args.locked !== undefined ? { locked: !!lane.locked } : {}), ...(args.hidden !== undefined ? { hidden: !!lane.hidden } : {}), ...(args.role !== undefined ? { role: laneRole(lane) } : {}) };
    // A new role first, so a dip given with it is checked against what the lane now holds.
    if (args.role !== undefined) { lane.role = args.role; if (!laneDucks(lane)) delete lane.dip; }
    for (const key of ['muted', 'solo', 'locked', 'hidden']) {
      if (args[key] === undefined) continue;
      if (typeof args[key] !== 'boolean') fail(`${key} must be true or false.`);
      if (args[key]) lane[key] = true; else delete lane[key];
    }
    if (args.name !== undefined) {
      const name = String(args.name).replace(/\s+/g, ' ').trim();
      if (name.length > 40) fail('A lane name can be at most 40 characters.');
      if (name) lane.name = name; else delete lane.name;
    }
    if (args.level !== undefined) { const level = number(args.level, 'The lane level', { max: 2 }); if (level === 1) delete lane.level; else lane.level = level; }
    if (args.dip !== undefined) {
      if (!laneDucks(lane)) fail('Only the score, songs and ambience lanes (and music, songs and ambience lanes added to them) dip under talking.');
      // -1 (only from undo) means "not set": back to the mix's amount.
      if (Number(args.dip) === -1) delete lane.dip; else lane.dip = number(args.dip, 'The dip', { max: 30 });
    }
    return { inverse: before, done: args };
  },
  // #270: more lanes. A new lane goes after the last lane of its kind, so a new video lane is drawn over the others.
  addLane(cut, args) {
    if (!LANE_KINDS.includes(args.kind)) fail(`kind is one of ${LANE_KINDS.join(', ')}.`);
    if (args.role !== undefined && args.kind !== 'sound') fail('Only sound lanes have a role.');
    if (args.role !== undefined && !SOUND_ROLES.includes(args.role)) fail(`role is one of ${SOUND_ROLES.join(', ')}.`);
    if (args.keep !== undefined && typeof args.keep !== 'boolean') fail('keep must be true or false.');
    const prefix = args.kind === 'sound' ? 'audio' : args.kind;
    let id = args.id === undefined ? '' : String(args.id);
    if (id && !/^[A-Za-z0-9_-]{1,40}$/.test(id)) fail('A lane id is 1 to 40 letters, numbers, - or _.');
    if (id && cut.lanes.some((l) => l.id === id)) fail(`There is already a lane "${id}".`);
    if (/^[VA]\d{1,3}$/i.test(id)) fail(`${id} is a track number (V1, A2), so it can't be a lane's own id. Use another id, or leave it out.`);
    for (let n = 2; !id; n += 1) if (!cut.lanes.some((l) => l.id === `${prefix}-${n}`)) id = `${prefix}-${n}`;
    const name = args.name === undefined ? '' : String(args.name).replace(/\s+/g, ' ').trim();
    if (name.length > 40) fail('A lane name can be at most 40 characters.');
    const last = cut.lanes.findLastIndex((l) => l.kind === args.kind);
    const at = args.at === undefined ? (last < 0 ? cut.lanes.length : last + 1) : Math.min(cut.lanes.length, Math.max(0, Math.trunc(number(args.at, 'at'))));
    cut.lanes.splice(at, 0, { id, kind: args.kind, ...(args.kind === 'sound' ? { role: args.role || 'music' } : {}), ...(name ? { name } : {}), ...(args.keep ? { keep: true } : {}), items: [] });
    return { inverse: { command: 'removeLane', lane: id }, done: { ...args, id, at } };
  },
  removeLane(cut, args) {
    const lane = laneOf(cut, String(args.lane));
    if (isOwnLane(lane)) fail(`The ${laneName(cut, lane)} lane is one of Studio's own and stays. The Editor hides it while it is empty.`);
    if (lane.items.length) fail(`The ${laneName(cut, lane)} lane still has ${lane.items.length} item${lane.items.length === 1 ? '' : 's'} on it. Move or remove ${lane.items.length === 1 ? 'it' : 'them'} first.`);
    const at = cut.lanes.indexOf(lane);
    cut.lanes.splice(at, 1);
    return { inverse: { command: 'restoreLane', lane: structuredClone(lane), at }, done: args };
  },
  restoreLane(cut, args) {
    if (cut.lanes.some((l) => l.id === args.lane?.id)) fail(`There is already a lane "${args.lane?.id}".`);
    cut.lanes.splice(Math.min(cut.lanes.length, Math.max(0, args.at ?? cut.lanes.length)), 0, structuredClone(args.lane));
    return { inverse: { command: 'removeLane', lane: args.lane.id }, done: args };
  },
  setMix(cut, args) {
    if (args.duck === undefined && args.duckAmount === undefined && args.loudness === undefined) fail('setMix needs duck, duckAmount or loudness.');
    const old = mixOf(cut);
    const before = { command: 'setMix', duck: old.duck, duckAmount: old.duckAmount, loudness: old.loudness };
    const next = { ...old };
    for (const key of ['duck', 'loudness']) if (args[key] !== undefined) { if (typeof args[key] !== 'boolean') fail(`${key} must be true or false.`); next[key] = args[key]; }
    if (args.duckAmount !== undefined) next.duckAmount = number(args.duckAmount, 'The dip', { min: 3, max: 30 });
    cut.mix = next;
    return { inverse: before, done: args };
  },
  setSize(cut, args) {
    const before = { command: 'setSize', width: cut.size.w, height: cut.size.h };
    cut.size = frameSize(args.width, args.height);
    return { inverse: before, done: args };
  },
  addFramePin(cut, args) {
    cut.framePins ||= [];
    if (cut.framePins.length >= 200) fail('A cut can hold at most 200 frame review pins.');
    const time = number(args.time, 'The pin time');
    const bbox = checkPinBbox(args.bbox);
    const note = String(args.note ?? '').trim();
    if (!note) fail('addFramePin needs a note.');
    if (note.length > 500) fail('A frame pin note can be at most 500 characters.');
    let id = args.id === undefined ? '' : String(args.id).trim();
    if (id && !/^[A-Za-z0-9_-]{1,40}$/.test(id)) fail('A pin id is 1 to 40 letters, numbers, - or _.');
    if (id && cut.framePins.some((p) => p.id === id)) fail(`There is already a frame pin "${id}".`);
    if (!id) {
      let n = Math.max(1, Number(cut.nextPinId) || 1);
      while (cut.framePins.some((p) => p.id === `pin${n}`)) n += 1;
      id = `pin${n}`;
      cut.nextPinId = n + 1;
    }
    const pin = {
      id,
      time,
      bbox,
      note,
      ...(args.shot ? { shot: String(args.shot).trim().slice(0, 40) } : {}),
      ...(args.itemId ? { itemId: String(args.itemId).trim().slice(0, 40) } : {}),
      ...(args.resolved ? { resolved: true } : {}),
    };
    cut.framePins.push(pin);
    cut.framePins.sort((a, b) => a.time - b.time);
    return {
      inverse: { command: 'removeFramePin', id },
      done: { ...args, id, time, bbox, note },
    };
  },
  resolveFramePin(cut, args) {
    const list = Array.isArray(cut.framePins) ? cut.framePins : [];
    const pin = list.find((p) => p.id === String(args.id));
    if (!pin) fail(`There is no frame pin "${args.id}" in this cut.`);
    const resolved = args.resolved === undefined ? true : Boolean(args.resolved);
    const prev = Boolean(pin.resolved);
    if (resolved) pin.resolved = true;
    else delete pin.resolved;
    return {
      inverse: { command: 'resolveFramePin', id: pin.id, resolved: prev },
      done: { ...args, id: pin.id, resolved },
    };
  },
  removeFramePin(cut, args) {
    const list = Array.isArray(cut.framePins) ? cut.framePins : [];
    const index = list.findIndex((p) => p.id === String(args.id));
    if (index < 0) fail(`There is no frame pin "${args.id}" in this cut.`);
    const [removed] = list.splice(index, 1);
    if (!list.length) delete cut.framePins;
    return {
      inverse: {
        command: 'addFramePin',
        id: removed.id,
        time: removed.time,
        bbox: removed.bbox,
        note: removed.note,
        ...(removed.shot ? { shot: removed.shot } : {}),
        ...(removed.itemId ? { itemId: removed.itemId } : {}),
        ...(removed.resolved ? { resolved: true } : {}),
      },
      done: { ...args, id: removed.id },
    };
  },
  batch(cut, args, context) {
    if (!Array.isArray(args.commands) || !args.commands.length) fail('batch needs a list of commands.');
    const steps = args.commands.map((command, index) => {
      try { return step(cut, command, context); }
      catch (error) { throw new Error(`Command ${index + 1} (${command?.command || 'no name'}): ${error.message}`); }
    });
    return { inverse: { command: 'batch', commands: steps.map((s) => s.inverse).reverse() }, done: { command: 'batch', commands: steps.map((s) => s.done) } };
  },
};

/**
 * #270: a locked lane's items can't be changed, and nothing new goes on it, until it is unlocked (setLane locked:
 * false). Undo and redo pass context.unlocked, so a step done before the lock can still be taken back.
 */
function checkLocks(cut, name, command) {
  const stop = (lane) => { if (lane?.locked) fail(`The ${laneName(cut, lane)} lane is locked. Unlock it first (setLane with locked: false).`); };
  if (name !== 'addItem' && command.id !== undefined) stop(cut.lanes.find((l) => l.items.some((item) => item.id === String(command.id))));
  if (name === 'copyGrade' && Array.isArray(command.toIds)) {
    for (const tid of command.toIds) stop(cut.lanes.find((l) => l.items.some((item) => item.id === String(tid))));
  }
  if (['addItem', 'addSequence', 'move', 'setLaneStyle', 'removeLane', 'restore'].includes(name) && command.lane !== undefined) stop(findLane(cut, command.lane));
}

function step(cut, command, context) {
  if (!command || typeof command !== 'object') fail('A command is an object like { "command": "addItem", ... }.');
  const name = command.command;
  if (!Object.hasOwn(RUN, name)) fail(`There is no command "${name}". The commands are ${Object.keys(COMMANDS).join(', ')}.`);
  if (COMMANDS[name]) {
    known(command, COMMANDS[name], name);
    for (const key of COMMANDS[name].required) if (command[key] === undefined) fail(`${name} needs ${key}.`);
  }
  // A track number (V2, A1) is done as the lane's own id, so undo and redo find the same lane (#270).
  if (typeof command.lane === 'string' && !cut.lanes.some((l) => l.id === command.lane)) { const lane = findLane(cut, command.lane); if (lane) command = { ...command, lane: lane.id }; }
  if (!context.unlocked) checkLocks(cut, name, command);
  const { inverse, done } = RUN[name](cut, command, context);
  return { inverse, done: { command: name, ...done } };
}

/**
 * Does one command (or a batch) on a copy of the cut. context.media: { [path]: { seconds, audio, video, still } } for
 * every clip path the command adds. Throws a plain sentence and leaves the cut as it was when anything is wrong.
 */
export function applyCommand(cut, command, context = {}) {
  const next = structuredClone(cut);
  const { inverse, done } = step(next, command, context);
  checkCut(next);
  return { cut: next, inverse, done };
}

/** A command done by a person or agent: applied, and put on the undo list (which clears redo). */
export function edit(cut, command, context = {}) {
  const result = applyCommand(cut, command, context);
  const history = cut.history || { undo: [], redo: [] };
  // The clips' details go with the step, so redo can add them again without reading the files.
  const media = Object.fromEntries(collectPaths(result.done).filter((p) => context.media?.[p]).map((p) => [p, context.media[p]]));
  result.cut.history = { undo: [...history.undo, { do: result.done, undo: result.inverse, ...(Object.keys(media).length ? { media } : {}) }].slice(-MAX_UNDO), redo: [] };
  return result;
}

export function undo(cut) {
  const history = cut.history || { undo: [], redo: [] };
  const last = history.undo.at(-1) || fail('There is nothing to undo.');
  const { cut: next } = applyCommand(cut, last.undo, { unlocked: true });
  next.history = { undo: history.undo.slice(0, -1), redo: [...history.redo, last] };
  return { cut: next, undone: last.do };
}

export function redo(cut) {
  const history = cut.history || { undo: [], redo: [] };
  const last = history.redo.at(-1) || fail('There is nothing to redo.');
  const { cut: next } = applyCommand(cut, last.do, { media: last.media || {}, unlocked: true });
  next.history = { undo: [...history.undo, last], redo: history.redo.slice(0, -1) };
  return { cut: next, redone: last.do };
}

/** Every clip path a command would add. */
export function collectPaths(command) {
  if (!command || typeof command !== 'object') return [];
  if (command.command === 'batch') return [...new Set((command.commands || []).flatMap(collectPaths))];
  if (command.command === 'addSequence') return [...new Set((command.clips || []).map((clip) => clip?.path).filter(Boolean))];
  if ((command.command === 'addItem' || command.command === 'swapSound') && command.path) return [command.path];
  return [];
}

/** How long the cut runs: the end of its last item. */
export const cutLength = (cut) => round(Math.max(0, ...cut.lanes.flatMap((lane) => lane.items.map(end))));

/** The short form an agent reads: lanes, items in time order, total length. */
export function cutSummary(cut) {
  return {
    size: `${cut.size.w}x${cut.size.h}`, fps: cut.fps, background: cut.background, total: cutLength(cut),
    undo_steps: cut.history?.undo?.length || 0, redo_steps: cut.history?.redo?.length || 0,
    mix: mixOf(cut),
    ...(Array.isArray(cut.framePins) && cut.framePins.length ? { framePins: cut.framePins.map((p) => ({ ...p })) } : {}),
    lanes: cut.lanes.map((lane) => ({ lane: lane.id, ...(trackTag(cut, lane) ? { track: trackTag(cut, lane) } : {}), ...(isOwnLane(lane) ? {} : { kind: lane.kind, ...(lane.role ? { role: lane.role } : {}) }), ...(isOwnLane(lane) && !lane.name ? {} : { name: laneName(cut, lane) }), ...(lane.locked ? { locked: true } : {}), ...(lane.hidden ? { hidden: true } : {}), ...(lane.style ? { style: lane.style } : {}), ...(lane.muted ? { muted: true } : {}), ...(lane.solo ? { solo: true } : {}), ...(lane.level !== undefined && lane.level !== 1 ? { level: lane.level } : {}), ...(lane.dip !== undefined ? { dip: lane.dip } : {}), items: lane.items.map((item) => ({
      id: item.id, start: item.start, end: round(end(item)), length: item.length,
      ...(item.path ? { file: item.path, in: item.in, speed: item.speed, volume: item.volume, ...(item.fadeIn ? { fade_in: item.fadeIn } : {}), ...(item.fadeOut ? { fade_out: item.fadeOut } : {}), ...(item.follows ? { tied_to: item.follows } : {}), ...(item.duck === false ? { dips: false } : {}) } : { text: item.text }),
      ...(item.transitionIn ? { transition_in: `${item.transitionIn.kind} ${item.transitionIn.length} s` } : {}),
      ...(item.fit ? { fit: item.fit } : {}), ...(item.grade ? { grade: item.grade } : {}), ...(item.speedRamp ? { speedRamp: item.speedRamp } : {}), ...(item.place ? { place: item.place } : {}),
      ...(item.counter ? { counter: item.counter } : {}), ...(item.highlight ? { highlight: item.highlight } : {}), ...(item.textIn ? { text_in: `${item.textIn.kind} ${item.textIn.length} s` } : {}), ...(item.textOut ? { text_out: `${item.textOut.kind} ${item.textOut.length} s` } : {}),
    })) })),
  };
}

/**
 * #245: what one edit changed, for cut_edit's short reply (the whole cut was 20 to 70 KB each time). Items as cutSummary
 * shows them: added, changed (with their lane) and the ids removed; and the size, mix or lane settings only if they changed.
 */
export function cutChanges(before, after) {
  const a = cutSummary(before); const b = cutSummary(after);
  // cutSummary leaves out a title's style, so it is added here: a setStyle edit shows as a change (new items leave it
  // out, as cut_read does, to keep the reply short).
  const rows = (summary, cut) => new Map(summary.lanes.flatMap((lane, i) => lane.items.map((item, j) => { const style = cut.lanes[i]?.items[j]?.style; return [item.id, { lane: lane.lane, ...item, ...(style ? { style } : {}) }]; })));
  const was = rows(a, before); const now = rows(b, after);
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const out = { added: [], changed: [], removed: [] };
  for (const [id, row] of now) { if (!was.has(id)) { const { style, ...shown } = row; out.added.push(shown); } else if (!same(was.get(id), row)) out.changed.push(row); }
  for (const id of was.keys()) if (!now.has(id)) out.removed.push(id);
  for (const key of ['size', 'fps', 'background', 'mix']) if (!same(a[key], b[key])) out[key] = b[key];
  const settings = (lane) => { const { items, ...rest } = lane; return rest; };
  // Lanes by id (#270): a lane added in the middle does not make the ones after it look changed.
  const old = new Map(a.lanes.map((lane) => [lane.lane, settings(lane)]));
  const lanes = b.lanes.map(settings).filter((lane) => !same(lane, old.get(lane.lane) || { lane: lane.lane }));
  if (lanes.length) out.lanes = lanes;
  const gone = a.lanes.filter((lane) => !b.lanes.some((l) => l.lane === lane.lane)).map((lane) => lane.lane);
  if (gone.length) out.lanes_removed = gone;
  const pinsBefore = new Map((a.framePins || []).map((p) => [p.id, p]));
  const pinsAfter = new Map((b.framePins || []).map((p) => [p.id, p]));
  const pinsAdded = []; const pinsChanged = []; const pinsRemoved = [];
  for (const [id, p] of pinsAfter) { if (!pinsBefore.has(id)) pinsAdded.push(p); else if (!same(pinsBefore.get(id), p)) pinsChanged.push(p); }
  for (const id of pinsBefore.keys()) if (!pinsAfter.has(id)) pinsRemoved.push(id);
  if (pinsAdded.length) out.pins_added = pinsAdded;
  if (pinsChanged.length) out.pins_changed = pinsChanged;
  if (pinsRemoved.length) out.pins_removed = pinsRemoved;
  for (const key of ['added', 'changed', 'removed']) if (!out[key].length) delete out[key];
  return out;
}

/** What is on screen and heard at time t: the items running then, by lane. */
export function itemsAt(cut, t) {
  return cut.lanes.map((lane) => ({ lane, items: lane.items.filter((item) => item.start <= t + EPSILON && t < end(item) - EPSILON) }));
}

/**
 * The commands that rebuild a saved .movie.json assembly (the old Arrange clips list) as a cut: pictures and videos one
 * after another on the video lane, in list order, and each sound at its own start on the sound lane.
 */
export function movieCommands(movie) {
  const clips = Array.isArray(movie?.clips) ? movie.clips : [];
  const ms = (value) => Math.max(0, Number(value) || 0) / 1000;
  const volume = (clip) => Math.min(4, Math.max(0, Number(clip.volume ?? 1)));
  const sequence = clips.filter((clip) => clip.kind === 'video' || clip.kind === 'image').map((clip) => {
    const length = clip.kind === 'image' ? ms(clip.outMs) || 3 : ms(clip.outMs) - ms(clip.inMs);
    return { path: clip.path, ...(clip.kind === 'video' ? { in: ms(clip.inMs), volume: volume(clip) } : {}), ...(length > 0 ? { length: round(length) } : {}) };
  });
  const sounds = clips.filter((clip) => clip.kind === 'audio').map((clip) => {
    const length = ms(clip.outMs) - ms(clip.inMs);
    return { command: 'addItem', lane: 'sound', path: clip.path, start: ms(clip.startMs), in: ms(clip.inMs), volume: volume(clip), ...(length > 0 ? { length: round(length) } : {}) };
  });
  return [...(sequence.length ? [{ command: 'addSequence', lane: 'video', clips: sequence, start: 0 }] : []), ...sounds];
}

// ---- The sound mix (#154). Shared by Play (the editor) and the export, so both dip and fade at the same times. ----

export const MIX_DEFAULTS = { duck: false, duckAmount: 10, loudness: true };
/** The cut's mix settings, with the defaults filled in. */
export const mixOf = (cut) => ({ ...MIX_DEFAULTS, ...(cut?.mix || {}) });
/** Seconds the music takes to go down before talking starts and to come back after it ends. */
export const DUCK_RAMP = 0.3;

/** Whether an item's lane is muted. */
export const isMuted = (cut, item) => !!(cut?.lanes || []).find((lane) => lane.items.some((other) => other.id === item.id))?.muted;

/**
 * Whether a lane is heard (#166): not muted, and solo when any lane is solo. Pictures always show; this is the sound.
 * Play (soundLevel) and the export (cut-render.mjs) both use it.
 */
export function laneHeard(cut, lane) {
  if (!lane || lane.muted) return false;
  const soloing = (cut?.lanes || []).some((l) => l.solo && MEDIA_LANES.has(l.kind));
  return !soloing || !!lane.solo;
}
/** A lane's level (0 to 2), 1 when not set. */
export const laneLevel = (lane) => (lane?.level ?? 1);
/**
 * How many decibels a lane dips under talking (#166 part B): its own dip, else the mix's amount (ambience 60% of it,
 * so the room tone stays a little), and 0 for lanes that never dip (dialogue, effects, video).
 */
export function laneDip(cut, lane) {
  if (!lane || !laneDucks(lane)) return 0;
  if (lane.dip !== undefined) return lane.dip;
  const amount = mixOf(cut).duckAmount;
  return laneRole(lane) === 'ambience' ? Math.round(amount * 0.6 * 10) / 10 : amount;
}

/** How far one sound dips under talking: its lane's dip, or 0 when the sound is set not to dip (duck: false, #166). */
export const itemDip = (cut, lane, item) => (item?.duck === false ? 0 : laneDip(cut, lane));

/**
 * Where the music dips: the timeline ranges [{ from, to }] where someone talks: a video clip plays its own sound (has
 * sound, volume above 0, lane heard), or a sound on the dialogue lane plays (#166). Touching or overlapping ranges are
 * joined. Empty when duck is off.
 */
export function duckRanges(cut) {
  if (!mixOf(cut).duck) return [];
  const spans = (cut?.lanes || []).filter((lane) => (lane.kind === 'video' || laneRole(lane) === 'voice') && laneHeard(cut, lane)).flatMap((lane) => lane.items)
    .filter((item) => item.audio && (item.volume ?? 1) > 0 && !(item.speedRamp && item.speedRamp.muteAudio !== false)).map((item) => ({ from: item.start, to: round(end(item)) })).sort((a, b) => a.from - b.from);
  const out = [];
  for (const span of spans) {
    const last = out.at(-1);
    if (last && span.from <= last.to + DUCK_RAMP * 2) last.to = Math.max(last.to, span.to); else out.push({ ...span });
  }
  return out;
}

/** The music's level (0 to 1) at time t from the dips: 1 away from talking, the dip during it, ramps between. */
export function duckLevel(ranges, amountDb, t) {
  const low = 10 ** (-Math.abs(amountDb) / 20);
  let dip = 0;
  for (const { from, to } of ranges) dip = Math.max(dip, Math.max(0, Math.min(1, (t - (from - DUCK_RAMP)) / DUCK_RAMP, ((to + DUCK_RAMP) - t) / DUCK_RAMP)));
  return 1 - (1 - low) * dip;
}

/** An item's own fade at timeline time t (0 to 1): up over fadeIn from its start, down over fadeOut to its end. */
export function fadeLevel(item, t) {
  const into = t - item.start; const left = end(item) - t;
  let level = 1;
  if (item.fadeIn > 0) level = Math.min(level, Math.max(0, into / item.fadeIn));
  if (item.fadeOut > 0) level = Math.min(level, Math.max(0, left / item.fadeOut));
  return level;
}

/**
 * How loud an item plays at timeline time t: its volume (0 to 4) times its lane's level (#166) and its fades, times
 * the dip on the score, songs and ambience lanes, and 0 when its lane is not heard (muted, or another lane is solo). ranges: duckRanges(cut), passed in so Play works them out once per cut.
 */
export function soundLevel(cut, item, t, ranges = duckRanges(cut)) {
  if (item?.speedRamp && item.speedRamp.muteAudio !== false) return 0;
  const lane = (cut?.lanes || []).find((l) => l.items.some((other) => other.id === item.id));
  if (lane && !laneHeard(cut, lane)) return 0;
  const dip = itemDip(cut, lane, item);
  const duck = dip > 0 && ranges.length ? duckLevel(ranges, dip, t) : 1;
  return (item.volume ?? 1) * laneLevel(lane) * fadeLevel(item, t) * duck;
}
