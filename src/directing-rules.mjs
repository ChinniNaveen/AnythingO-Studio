// Zero-VRAM film directing rules catalog and deterministic storyboard / Cut timeline advisory checks.
// Pure ES module with zero external or Node built-in dependencies.

export const DIRECTING_RULES = Object.freeze([
  Object.freeze({
    ruleId: 1,
    id: '01',
    category: 'Camera',
    title: 'Put an operator behind it',
    principle: 'A perfectly smooth move reads as a machine. A person holding the camera sways, lags and catches up.',
    mistake: 'Rails-smooth constant-speed gimbal glides.',
    fix: 'Describe the operator, subtle lag and small physical corrections when following a person.',
  }),
  Object.freeze({
    ruleId: 2,
    id: '02',
    category: 'Camera',
    title: "Don't cross the line",
    principle: 'Draw a 180-degree axis between subjects and keep every angle on one side so eyelines and screen direction stay continuous.',
    mistake: 'Each generation picks its own side, flipping screen direction or eyelines between cuts.',
    fix: 'State consistent screen placement and facing/look directions across consecutive shots in a scene.',
  }),
  Object.freeze({
    ruleId: 3,
    id: '03',
    category: 'Camera',
    title: 'Dirty the frame',
    principle: 'Shoot past an out-of-focus shoulder, glass or doorframe in the foreground to place the camera inside the room.',
    mistake: 'Clean, empty frames with nothing between lens and subject.',
    fix: 'Name one soft foreground object for close-ups and dialogue coverage.',
  }),
  Object.freeze({
    ruleId: 4,
    id: '04',
    category: 'Camera',
    title: 'Give the move a reason',
    principle: 'The camera moves because action or a reveal motivates it. If nothing happens, hold still.',
    mistake: 'Unmotivated drifting push-ins and orbits on a static or quiet subject.',
    fix: 'Tie camera start/end to character action or a story reveal; use static framing on quiet moments.',
  }),
  Object.freeze({
    ruleId: 5,
    id: '05',
    category: 'Frame',
    title: 'Pull focus to tell it',
    principle: 'Focus is a story pointer; rack between foreground and background beats instead of keeping everything flatly sharp.',
    mistake: 'Deep flat focus where nothing is chosen.',
    fix: 'Write a rack focus as a from-to story beat when two subjects sit at different depths.',
  }),
  Object.freeze({
    ruleId: 6,
    id: '06',
    category: 'Frame',
    title: 'Make them small',
    principle: 'Scale is emotion; alternate shot sizes and use wide negative space instead of repeating mid-shots.',
    mistake: 'Three or more consecutive safe medium shots with no scale contrast.',
    fix: 'Vary shot sizes (extreme wide, wide, medium, close-up) and name frame scale explicitly.',
  }),
  Object.freeze({
    ruleId: 7,
    id: '07',
    category: 'Frame',
    title: 'Only one thing moves',
    principle: 'Eyes lock onto motion; keep the rest of the frame quiet so the key beat never competes with clutter.',
    mistake: 'Camera, curtains, hair and background all moving at once.',
    fix: 'Name the single moving beat and hold background clutter still on reveals and inserts.',
  }),
  Object.freeze({
    ruleId: 8,
    id: '08',
    category: 'Frame',
    title: 'Land the cut where the eye already is',
    principle: 'After a cut, viewers look at the same screen region; align subject landing zones across fast edits.',
    mistake: 'Composing each shot in isolation so the eye has to hunt after every cut.',
    fix: 'State matching screen thirds or eye-line anchors across fast action cuts.',
  }),
  Object.freeze({
    ruleId: 9,
    id: '09',
    category: 'Light',
    title: 'Name the lamp',
    principle: 'Motivated light comes from a real source in the scene with something blocking it and bounce fill.',
    mistake: 'Flat, even, sourceless glow that makes skin look plastic.',
    fix: 'Name the practical lamp, window or sun key, a shadow blocker, and soft fill.',
  }),
  Object.freeze({
    ruleId: 10,
    id: '10',
    category: 'Light',
    title: 'Let the light change',
    principle: 'Visible light shifts from a fridge door, passing car or phone screen prove the light has a physical source.',
    mistake: 'Static unchanging light intensity from start to end.',
    fix: 'Prompt dynamic light changes tied to an in-frame physical cause.',
  }),
  Object.freeze({
    ruleId: 11,
    id: '11',
    category: 'Light',
    title: 'Leave half of it dark',
    principle: 'Shadow falloff gives faces depth and tension; you do not need to light every cheek evenly.',
    mistake: 'Flat commercial illumination across the whole face.',
    fix: 'Specify which side of the face or room falls into shadow.',
  }),
  Object.freeze({
    ruleId: 12,
    id: '12',
    category: 'Light',
    title: 'Keep the sun where it was',
    principle: 'Light direction is continuity; if key light enters from camera-left in shot 1, shadows keep falling right in shot 2.',
    mistake: 'Adjacent shots in the same scene flip key light and shadow directions.',
    fix: 'Repeat the exact sun or practical key side in every shot of the scene.',
  }),
  Object.freeze({
    ruleId: 13,
    id: '13',
    category: 'Performance',
    title: 'Let them blink',
    principle: 'Natural blink cadence (15-20/min) keeps close-ups alive instead of lifeless wide-open stares.',
    mistake: 'Unblinking eyes for multi-second close-ups.',
    fix: 'Place intentional blink beats right after or between emotional lines.',
  }),
  Object.freeze({
    ruleId: 14,
    id: '14',
    category: 'Performance',
    title: 'Breathe before the line',
    principle: 'An audible or visible inhale bridges thought into speech.',
    mistake: 'Dialogue starts cold on frame one with no preparation.',
    fix: 'Prompt a physical inhale or shoulder settle before key lines.',
  }),
  Object.freeze({
    ruleId: 15,
    id: '15',
    category: 'Performance',
    title: 'Give them a task',
    principle: 'Concrete physical chores anchor hands and sell naturalistic acting during dialogue.',
    mistake: 'Idle floating hands gesturing at nothing.',
    fix: 'Sequence concrete object steps while speaking or waiting.',
  }),
  Object.freeze({
    ruleId: 16,
    id: '16',
    category: 'Performance',
    title: 'Give each one their own walk',
    principle: 'Distinct pace and weight distinguish characters immediately.',
    mistake: 'Generic identical walk cycles shared by every character.',
    fix: 'Give each walking character two or three gait words.',
  }),
  Object.freeze({
    ruleId: 17,
    id: '17',
    category: 'Edit',
    title: 'Start one second early',
    principle: 'Real footage catches characters already mid-life rather than striking a static opening pose.',
    mistake: 'Clips open cleanly on a posed mark.',
    fix: 'Open clips with a beat of ordinary motion before the main turn.',
  }),
  Object.freeze({
    ruleId: 18,
    id: '18',
    category: 'Edit',
    title: 'Hold after the line',
    principle: 'Holding 1-2s on the listener after a key line gives silence room to land.',
    mistake: 'Cutting immediately on the last syllable.',
    fix: 'Prompt a 1-2s silent listener reaction after crucial dialogue.',
  }),
  Object.freeze({
    ruleId: 19,
    id: '19',
    category: 'Edit',
    title: 'Let the sound arrive first',
    principle: 'Use J-cuts (0.3s-1.0s incoming audio lead) and L-cuts (outgoing audio carry-over) so separate clips play as one film.',
    mistake: 'Picture and audio hard-cut on the exact same frame across consecutive cuts.',
    fix: 'Pre-lap incoming sound or carry dialogue across edit boundaries.',
  }),
  Object.freeze({
    ruleId: 20,
    id: '20',
    category: 'Edit',
    title: 'No bare cuts',
    principle: 'Motivate transitions with cut-on-action movement, scale contrast, matched shapes or foreground wipes.',
    mistake: 'Unmotivated plain cuts between identically framed static clips.',
    fix: 'Contrast shot sizes, cut mid-action, or use foreground wipes and shape matches.',
  }),
  Object.freeze({
    ruleId: 21,
    id: '21',
    category: 'World',
    title: 'Add one flaw',
    principle: 'One lived-in smudge, lint fleck or water ring separates real sets from sterile renders.',
    mistake: 'Spotless catalogue surfaces everywhere.',
    fix: 'Name one subtle surface imperfection in close-ups.',
  }),
  Object.freeze({
    ruleId: 22,
    id: '22',
    category: 'World',
    title: 'Clothes have a history',
    principle: 'Wardrobe wear—creased elbows, loosened collars, scuffed shoes—adds believable character history.',
    mistake: 'Costumes that look fresh off a rack.',
    fix: 'Include one specific sign of wardrobe wear.',
  }),
  Object.freeze({
    ruleId: 23,
    id: '23',
    category: 'World',
    title: 'Extras have somewhere to go',
    principle: 'Staggered purposeful background paths prevent frozen or looping crowds.',
    mistake: 'Background extras standing frozen or walking in sync.',
    fix: 'Give background groups staggered paths and clear errands.',
  }),
  Object.freeze({
    ruleId: 24,
    id: '24',
    category: 'World',
    title: 'Keep the room where it was',
    principle: 'Every angle in a scene obeys one consistent room floor plan (doors, windows, furniture sides).',
    mistake: 'Reinventing wall and furniture placement on every new angle.',
    fix: 'Restate key room landmarks consistently across angles in the scene.',
  }),
]);

export const DIRECTING_PLAN_RULES_TEXT = [
  '180-degree line (Rule 02): keep every angle on one side of the axis; keep screen placement and eyelines consistent across shots in a scene.',
  'Motivated camera (Rule 04): move the camera only when action or a reveal motivates it (hold static on quiet beats; prefer human operator feel over sterile rails).',
  'Shot-size contrast (Rule 06): alternate shot sizes (wide, medium, close-up) rather than repeating 3+ matching sizes in a row.',
  'Motivated light & continuity (Rules 09, 12): name a real key/practical light source (never flat even glow) and keep sun/key light direction consistent across the scene.',
  'Cut & sound craft (Rules 17-20): start 1s early mid-life, hold 1-2s on listener reactions after key lines, bridge cuts on action/scale contrast, and note J-cut/L-cut audio bridges (0.3s-1.0s) in "sound" (not "videoPrompt").',
].join(' ');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const isEditOnlyShot = (shot) => Boolean(shot?.editOnly)
  || /^NO RENDER/.test(String(shot?.note || ''))
  || shot?.mark === 'CUT';

const shotLabelOf = (shot, index) => String(shot?.number ?? shot?.id ?? `Shot ${index + 1}`).trim();

function joinText(...bits) {
  return bits
    .map((b) => (Array.isArray(b) ? b.map((x) => (typeof x === 'string' ? x : (x?.line || x?.text || ''))).join(' ') : String(b || '')))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSubjectTokens(rawCharacters) {
  const s = String(rawCharacters || '').trim();
  if (!s || /^(none|nobody|no one)\b/i.test(s)) return [];
  const offScreenRe = /\(\s*[^)]*\b(voice|v\.?\s?o\.?|off[- ]?screen|off[- ]?camera|heard|unseen|not seen)\b[^)]*\)/i;
  return s
    .split(/\s*(?:,|;|&|\+|\band\b)\s*/i)
    .filter((entry) => entry && !offScreenRe.test(entry))
    .map((entry) => entry.replace(/\([^)]*\)/g, '').trim().toLowerCase())
    .filter(Boolean);
}

function hasDisjointNamedSubjects(shotA, shotB) {
  const a = splitSubjectTokens(shotA?.characters);
  const b = splitSubjectTokens(shotB?.characters);
  if (!a.length || !b.length) return false;
  const setA = new Set(a);
  for (const name of b) {
    if (setA.has(name)) return false;
  }
  return true;
}

const LIGHTING_CLAUSE_RE = /\b(?:key(?:\s+light)?|sun(?:light)?|moon(?:light)?|lamp|window(?:\s+light)?|fill(?:\s+light)?|rim(?:\s+light)?|back\s*light|light(?:ing)?|shadows?\s+fall(?:s|ing)?)\b[^.;,!?]*/gi;
const AXIS_RESET_CUE_RE = /\b(cross(?:es|ed|ing)?\s+(?:the\s+)?(?:180[- ]?degree\s+)?line|cross(?:es|ed|ing)?\s+(?:the\s+)?frame|re-?establish(?:es|ed|ing)?|neutral\s+(?:angle|shot|cut)|overhead|top[- ]?down|bird'?s[- ]?eye|cutaway|insert\s+shot|turns?\s+around|turned\s+around|walks?\s+across)\b/i;

function extractScreenDirection(shot) {
  const raw = joinText(
    shot?.camera,
    shot?.cameraMove,
    shot?.prompt,
    shot?.shotPrompt,
    shot?.stillPrompt,
    shot?.videoPrompt,
    shot?.action,
    shot?.firstFrame,
    shot?.lastFrame,
    shot?.note,
  );
  if (!raw) return { lookDir: '', screenDir: '', hasResetCue: false };

  const hasResetCue = AXIS_RESET_CUE_RE.test(raw);
  // Strip explicit lighting clauses so "sun from camera-left" / "shadows fall to the right" never trigger 180-deg checks.
  const text = raw.replace(LIGHTING_CLAUSE_RE, ' ');

  const lookDirs = new Set();
  const lookRe = /\b(?:facing|looking(?:\s+(?:to(?:ward)?s?|toward))?|glancing(?:\s+(?:to(?:ward)?s?)?)?)\s+(?:to\s+)?(?:the\s+)?(?:frame[- ]?|screen[- ]?|camera[- ]?)?(left|right)\b/gi;
  for (const m of text.matchAll(lookRe)) lookDirs.add(m[1].toLowerCase());

  const profileRe = /\b(left|right)[- ]+profile\b|\bprofile\s+(?:to\s+(?:the\s+)?|facing\s+|looking\s+)?(left|right)\b/gi;
  for (const m of text.matchAll(profileRe)) lookDirs.add((m[1] || m[2]).toLowerCase());

  // Strip already-matched look phrases before scanning standalone screen-left / screen-right placement.
  const withoutLook = text.replace(lookRe, ' ').replace(profileRe, ' ');
  const screenDirs = new Set();
  const screenRe = /\b(?:screen|frame)[- ]+(left|right)\b/gi;
  for (const m of withoutLook.matchAll(screenRe)) screenDirs.add(m[1].toLowerCase());

  const resolve = (set) => (set.size === 1 ? [...set][0] : set.size > 1 ? 'mixed' : '');
  return {
    lookDir: resolve(lookDirs),
    screenDir: resolve(screenDirs),
    hasResetCue,
  };
}

const LIGHT_CHANGE_CUE_RE = /\b(opens?\s+(?:the\s+)?(?:fridge|door|curtains?|blinds?|shutter)|closes?\s+(?:the\s+)?(?:fridge|door|curtains?|blinds?)|turns?\s+(?:on|off)|switches?\s+(?:on|off)|headlights?|passing\s+car|lightning|flash(?:es)?|candle\s+(?:lit|blown)|lamp\s+(?:on|off))\b/i;

function extractLightDirection(shot, sceneLight = '') {
  const shotLightText = String(shot?.lighting || '').trim();
  const promptText = joinText(shot?.prompt, shot?.shotPrompt, shot?.stillPrompt, shot?.videoPrompt, shot?.firstFrame, shot?.note);
  const fullText = joinText(shotLightText, promptText, shotLightText ? '' : sceneLight);
  if (!fullText) return { dir: '', explicit: false, hasChangeCue: false };

  const hasChangeCue = LIGHT_CHANGE_CUE_RE.test(joinText(fullText, shot?.action));

  const primaryDirs = new Set();
  const keyFirstRe = /\b(?:key(?:\s+light)?|sun(?:light)?|moon(?:light)?|main\s+light|window(?:\s+light)?|lamp|lit|side[- ]?lit|light(?:ing)?)\b[^.;]{0,36}?\b(?:from\s+(?:the\s+)?|on\s+(?:the\s+)?|at\s+(?:the\s+)?)(?:camera[- ]?|frame[- ]?|screen[- ]?)?(left|right)\b/gi;
  for (const m of fullText.matchAll(keyFirstRe)) primaryDirs.add(m[1].toLowerCase());

  const sideFirstRe = /\b(?:camera[- ]?|frame[- ]?|screen[- ]?)(left|right)\s+(?:key(?:\s+light)?|sun(?:light)?|moon(?:light)?|lamp|window(?:\s+light)?|light(?:ing)?)\b/gi;
  for (const m of fullText.matchAll(sideFirstRe)) primaryDirs.add(m[1].toLowerCase());

  // Shadow direction implies light comes from the opposite side ("shadows fall right" => light from left).
  const shadowRe = /\bshadows?\s+(?:fall|cast|stretch|reach|point)(?:s|ing|ed)?\s+(?:to(?:ward)?s?\s+(?:the\s+)?)?(?:frame[- ]?|screen[- ]?)?(left|right)\b/gi;
  for (const m of fullText.matchAll(shadowRe)) {
    primaryDirs.add(m[1].toLowerCase() === 'left' ? 'right' : 'left');
  }

  // Direct shot.lighting shorthand like "left" or "from left" (ignoring fill/bounce clauses)
  if (!primaryDirs.size && shotLightText) {
    const cleanedShotLight = shotLightText.replace(/\b(?:fill|bounce|rim)\b[^.;,]*/gi, ' ');
    for (const m of cleanedShotLight.matchAll(/\b(left|right)\b/gi)) {
      primaryDirs.add(m[1].toLowerCase());
    }
  }

  const dir = primaryDirs.size === 1 ? [...primaryDirs][0] : '';
  return {
    dir,
    hasChangeCue,
  };
}

const FLAT_LIGHT_RE = /\b(flat\s+light(?:ing)?|unmotivated\s+light(?:ing)?|even\s+light(?:ing)?|sourceless\s+light(?:ing)?|uniform\s+light(?:ing)?|even\s+(?:studio\s+)?glow|generic\s+light(?:ing)?)\b/i;
const INTERIOR_NIGHT_RE = /\b(interior|indoors?|inside\s+(?:the\s+|a\s+)?(?:room|kitchen|hall|corridor|house|office|cafe|bar|bedroom|apartment|car|train|cabin)|night|midnight|dark\s+(?:room|kitchen|hallway|interior))\b/i;
const PRACTICAL_LIGHT_SOURCE_RE = /\b(lamp|bulb|pendant|lantern|candle|sconce|chandelier|window|skylight|doorway|fridge|refrigerator|screen|monitor|tv|phone|neon|headlights?|street\s*lights?|streetlight|torch|flashlight|fireplace|hearth|ember|sun(?:light)?|moon(?:light)?|daylight|fluorescent|tube\s*light|desk\s+light|overhead\s+light|fixture|practical|key\s+light|bounce|spill|cast\s+by|glow\s+from)\b/i;

function checkMotivatedLight(shot, sceneMeta = {}) {
  const lighting = String(shot?.lighting || '').trim();
  const sceneLight = String(sceneMeta?.setting?.light || sceneMeta?.light || '').trim();
  const promptText = joinText(lighting, shot?.prompt, shot?.shotPrompt, shot?.stillPrompt, shot?.videoPrompt, shot?.firstFrame, shot?.note);
  const allText = joinText(promptText, shot?.location, shot?.setting, sceneMeta?.look, sceneMeta?.setting?.time, sceneLight);

  if (FLAT_LIGHT_RE.test(promptText)) {
    return {
      severity: 'warn',
      message: 'Flat or sourceless lighting described; name a motivated practical/key light source, shadow blocker, and fill (Rule 09).',
    };
  }

  const isInside = /^\s*in/i.test(String(shot?.setting || ''));
  const isInteriorOrNight = isInside || INTERIOR_NIGHT_RE.test(allText);
  if (!isInteriorOrNight) return null;

  const hasPromptOrLightField = Boolean(lighting || shot?.prompt || shot?.shotPrompt || shot?.stillPrompt || shot?.videoPrompt || isInside);
  if (!hasPromptOrLightField) return null;

  const lightSourcesText = joinText(lighting, sceneLight, shot?.prompt, shot?.shotPrompt, shot?.stillPrompt, shot?.videoPrompt, shot?.firstFrame);
  if (!PRACTICAL_LIGHT_SOURCE_RE.test(lightSourcesText)) {
    return {
      severity: 'note',
      message: 'Interior/night shot names no practical or motivated light source; name a lamp, window, screen, or key fixture (Rule 09).',
    };
  }
  return null;
}

function normalizeShotSize(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/\b(extreme\s+wide|ews|very\s+wide|establishing\s+wide|5%\s+of\s+(?:the\s+)?frame)\b/i.test(s)) return 'extreme-wide';
  if (/\b(extreme\s+close[- ]?up|ecu|macro|detail\s+shot|insert)\b/i.test(s)) return 'extreme-close';
  if (/\b(medium\s+wide|mws|cowboy|three[- ]quarter(?:\s+shot)?|3\/4\s+shot)\b/i.test(s)) return 'medium-wide';
  if (/\b(medium\s+close[- ]?up|medium\s+close|mcu)\b/i.test(s)) return 'medium-close';
  if (/\b(wide(?:\s+shot)?|ws|full\s+shot|full\s+body|long\s+shot|ls)\b/i.test(s)) return 'wide';
  if (/\b(medium(?:\s+shot)?|mid[- ]?shot|\bmid\b|\bms\b|waist[- ]up)\b/i.test(s)) return 'medium';
  if (/\b(close[- ]?up|tight(?:\s+shot)?|\bclose\b|\bcu\b|head\s+and\s+shoulders)\b/i.test(s)) return 'close';
  return '';
}

function extractShotSize(shot) {
  const explicit = normalizeShotSize(shot?.scale) || normalizeShotSize(shot?.size);
  if (explicit) return explicit;
  const fromCamera = normalizeShotSize(shot?.camera);
  if (fromCamera) return fromCamera;
  return normalizeShotSize(joinText(shot?.prompt, shot?.shotPrompt, shot?.stillPrompt));
}

const EXPLICIT_DRIFT_RE = /\b(random\s+(?:pan|tilt|zoom|orbit|track|dolly|drift|camera)|unmotivated\s+(?:pan|tilt|zoom|orbit|track|dolly|drift|push[- ]?in|pull[- ]?out|camera|move(?:ment)?)|aimless(?:ly)?\s+(?:drift(?:s|ing)?|pan(?:s|ning)?|orbit(?:s|ing)?|mov(?:e|es|ing))|constant\s+(?:gimbal|rail)\s+glide|glide(?:s|ing)?\s+for\s+no\s+reason|drifting\s+(?:push[- ]?in|orbit|pan)\s+(?:on|over)\s+(?:a\s+)?still)\b/i;
const ACTIVE_CAMERA_MOVE_RE = /\b(orbit(?:s|ing)?|360|sweep(?:s|ing)?|pan(?:s|ning)?|tilt(?:s|ing)?|dolly|dollies|track(?:s|ing)?|crane|push(?:es|ing)?[- ]+in|pull(?:s|ing)?[- ]+(?:out|back)|zoom(?:s|ing)?|drift(?:s|ing)?|circle(?:s|ing)?|truck(?:s|ing)?)\b/i;
const STATIC_CAMERA_RE = /^\s*(?:static|still|locked|fixed|none)\b|\bno\s+zoom,?\s*no\s+pan\b|\bholds?\s+still\b/i;
const ACTION_OR_REVEAL_RE = /\b(walk(?:s|ing)?|run(?:s|ning)?|stand(?:s|ing)?\s+up|rise(?:s|ing)?|sit(?:s|ting)?\s+down|enter(?:s|ing)?|exit(?:s|ing)?|leav(?:e|es|ing)|turn(?:s|ing)?|reach(?:es|ing)?|pick(?:s|ing)?|open(?:s|ing)?|clos(?:e|es|ing)|step(?:s|ping)?|follow(?:s|ing)?|reveal(?:s|ing)?|uncover(?:s|ing)?|cross(?:es|ing)?|lift(?:s|ing)?|drop(?:s|ping)?|lean(?:s|ing)?|move(?:s|ing)?|approach(?:es|ing)?|chase(?:s|ing)?|until|when\b|because)\b/i;
const QUIET_MOMENT_RE = /\b(static|quiet|still|idle|wait(?:s|ing)?|just\s+talking|sits?\s+(?:still|quietly)|stands?\s+(?:still|quietly)|nothing\s+(?:moves|happens)|no\s+movement)\b/i;

function checkMotivatedCamera(shot) {
  const moveText = joinText(shot?.cameraMove, shot?.camera);
  const promptText = joinText(shot?.prompt, shot?.shotPrompt, shot?.videoPrompt, shot?.stillPrompt, shot?.note);
  const combined = joinText(moveText, promptText, shot?.action);

  if (EXPLICIT_DRIFT_RE.test(combined)) {
    return {
      severity: 'warn',
      message: 'Unmotivated camera drift/sweep phrased in shot; hold camera static on quiet moments or tie every move to physical action/reveal (Rule 04).',
    };
  }

  const moveCandidate = shot?.cameraMove ? String(shot.cameraMove) : promptText;
  if (!moveCandidate || STATIC_CAMERA_RE.test(moveCandidate)) return null;
  if (!ACTIVE_CAMERA_MOVE_RE.test(moveCandidate)) return null;

  const actionText = joinText(shot?.action, shot?.videoPrompt, shot?.prompt, shot?.shotPrompt);
  const hasDialogue = (Array.isArray(shot?.lines) && shot.lines.length > 0) || Boolean(shot?.dialogue || shot?.line);
  const quietOrNoAction = QUIET_MOMENT_RE.test(actionText) || (!ACTION_OR_REVEAL_RE.test(actionText) && (hasDialogue || actionText.length > 0));
  if (quietOrNoAction && !ACTION_OR_REVEAL_RE.test(moveCandidate)) {
    return {
      severity: 'note',
      message: 'Moving camera appears on a quiet or static moment without action/reveal motivation; hold still or tie the move to an action (Rule 04).',
    };
  }
  return null;
}

function buildSceneMetaMap(board = {}) {
  const map = new Map();
  for (const list of [board?.sceneDetails, board?.scenes]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const key = String(entry.scene ?? entry.number ?? '').trim();
      if (!key) continue;
      const prev = map.get(key) || {};
      map.set(key, {
        ...prev,
        ...entry,
        setting: { ...(prev.setting || {}), ...(entry.setting || {}) },
      });
    }
  }
  return map;
}

/**
 * Inspect storyboard scenes/shots for deterministic directing craft advisories.
 * Emits `{ code, rule, severity: 'note'|'warn', scene, shot, message }`.
 */
export function auditBoardDirecting(board = {}, options = {}) {
  const rawShots = Array.isArray(board?.shots) ? board.shots : [];
  const sceneFilter = options?.scene !== undefined && options?.scene !== null && options?.scene !== ''
    ? String(options.scene)
    : null;

  const shots = rawShots.filter((shot) => {
    if (!shot || typeof shot !== 'object') return false;
    if (isEditOnlyShot(shot)) return false;
    if (sceneFilter !== null && String(shot.scene ?? '') !== sceneFilter) return false;
    return true;
  });

  if (!shots.length) return [];

  const sceneMetaMap = buildSceneMetaMap(board);
  const scenes = new Map();
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    const sceneKey = String(shot.scene ?? '');
    if (!scenes.has(sceneKey)) scenes.set(sceneKey, []);
    scenes.get(sceneKey).push({ shot, label: shotLabelOf(shot, i) });
  }

  const notes = [];

  for (const [sceneKey, entries] of scenes.entries()) {
    const sceneMeta = sceneMetaMap.get(sceneKey) || {};
    const sceneLight = String(sceneMeta?.setting?.light || sceneMeta?.light || '').trim();

    let prevDir = null;
    let prevShot = null;
    let lastLight = null;
    let lastLocation = '';
    let sizeRun = [];

    const flushSizeRun = () => {
      if (sizeRun.length >= 3) {
        const sizeName = sizeRun[0].size;
        const firstLabel = sizeRun[0].label;
        const lastLabel = sizeRun[sizeRun.length - 1].label;
        notes.push({
          code: 'shot-size-contrast',
          rule: 'Rule 06: Make them small',
          severity: 'warn',
          scene: sceneKey,
          shot: lastLabel,
          message: `${sizeRun.length} consecutive shots (#${firstLabel}–#${lastLabel}) share the same "${sizeName}" shot size; vary scale (wide/medium/close) for contrast.`,
        });
      }
      sizeRun = [];
    };

    for (let i = 0; i < entries.length; i += 1) {
      const { shot, label } = entries[i];

      // 1. 180-degree line check across consecutive shots in the same scene
      const dir = extractScreenDirection(shot);
      if (prevDir && !dir.hasResetCue && !prevDir.hasResetCue) {
        const oppositeLook = (prevDir.lookDir === 'left' && dir.lookDir === 'right')
          || (prevDir.lookDir === 'right' && dir.lookDir === 'left');
        const oppositeScreen = (prevDir.screenDir === 'left' && dir.screenDir === 'right')
          || (prevDir.screenDir === 'right' && dir.screenDir === 'left');
        const shotReverseOk = hasDisjointNamedSubjects(prevShot, shot);

        if ((oppositeLook || oppositeScreen) && !shotReverseOk) {
          const fromSide = oppositeLook ? prevDir.lookDir : prevDir.screenDir;
          const toSide = oppositeLook ? dir.lookDir : dir.screenDir;
          notes.push({
            code: '180-degree-line',
            rule: "Rule 02: Don't cross the line",
            severity: 'warn',
            scene: sceneKey,
            shot: label,
            message: `Potential 180-degree axis flip from #${entries[i - 1].label} (${fromSide}) to #${label} (${toSide}) without a re-establishing or crossing cue.`,
          });
        }
      }
      prevDir = dir;
      prevShot = shot;

      // 2. Light-direction continuity within same scene/location
      const locKey = String(shot?.location || '').trim().toLowerCase();
      if (locKey && lastLocation && locKey !== lastLocation) {
        lastLight = null;
      }
      const lightInfo = extractLightDirection(shot, sceneLight);
      if (lightInfo.hasChangeCue) {
        lastLight = lightInfo.dir ? { dir: lightInfo.dir, label } : null;
      } else if (lightInfo.dir) {
        if (lastLight && lastLight.dir !== lightInfo.dir) {
          notes.push({
            code: 'light-direction-flip',
            rule: 'Rule 12: Keep the sun where it was',
            severity: 'warn',
            scene: sceneKey,
            shot: label,
            message: `Key light flips from ${lastLight.dir} (#${lastLight.label}) to ${lightInfo.dir} (#${label}) in the same scene/location.`,
          });
        }
        lastLight = { dir: lightInfo.dir, label };
      }
      if (locKey) lastLocation = locKey;

      // 3. Motivated light source / anti-flat-light check
      const lightNote = checkMotivatedLight(shot, sceneMeta);
      if (lightNote) {
        notes.push({
          code: 'motivated-light',
          rule: 'Rule 09: Name the lamp',
          severity: lightNote.severity,
          scene: sceneKey,
          shot: label,
          message: lightNote.message,
        });
      }

      // 4. Shot-size contrast (3+ consecutive shots with identical shot size)
      const shotSize = extractShotSize(shot);
      if (shotSize) {
        if (sizeRun.length && sizeRun[0].size === shotSize) {
          sizeRun.push({ size: shotSize, label });
        } else {
          flushSizeRun();
          sizeRun = [{ size: shotSize, label }];
        }
      } else {
        flushSizeRun();
      }

      // 5. Unmotivated camera drift / unmotivated move check
      const camNote = checkMotivatedCamera(shot);
      if (camNote) {
        notes.push({
          code: 'motivated-camera',
          rule: 'Rule 04: Give the move a reason',
          severity: camNote.severity,
          scene: sceneKey,
          shot: label,
          message: camNote.message,
        });
      }
    }

    flushSizeRun();
  }

  return notes;
}

const LANE_DEFAULT_ROLE = {
  sound: 'music',
  songs: 'songs',
  dialogue: 'voice',
  effects: 'effects',
  ambience: 'ambience',
};

function normCutKey(p) {
  return String(p || '').trim().replace(/\\/g, '/').toLowerCase();
}

function buildShotLookup(board) {
  const byPath = new Map();
  const byLabel = new Map();
  for (const shot of (Array.isArray(board?.shots) ? board.shots : [])) {
    if (!shot || typeof shot !== 'object') continue;
    for (const candidate of [shot.picked, shot.start, ...(Array.isArray(shot.takes) ? shot.takes.map((t) => t?.file) : [])]) {
      if (candidate) byPath.set(normCutKey(candidate), shot);
    }
    if (shot.title) byLabel.set(String(shot.title).trim().toLowerCase(), shot);
    if (shot.id) byLabel.set(String(shot.id).trim().toLowerCase(), shot);
    if (shot.number) byLabel.set(String(shot.number).trim().toLowerCase(), shot);
  }
  return { byPath, byLabel };
}

function resolveCutItemMeta(item, index, lookup) {
  const pathKey = normCutKey(item?.path);
  const label = String(item?.label || item?.title || '').trim()
    || (pathKey ? pathKey.split('/').pop().replace(/\.[^.]+$/, '') : '')
    || String(item?.id || `Beat ${index + 1}`);
  const matched = (pathKey && lookup.byPath.get(pathKey))
    || (item?.shotId && lookup.byLabel.get(String(item.shotId).trim().toLowerCase()))
    || lookup.byLabel.get(label.toLowerCase())
    || null;
  const start = Number(item?.start) || 0;
  const duration = Number(item?.length) || 0;
  const shotRef = String(matched?.number ?? matched?.id ?? item?.shotId ?? item?.id ?? label);
  const sceneRef = String(matched?.scene ?? item?.scene ?? '');
  const framing = normalizeShotSize(item?.scale)
    || normalizeShotSize(item?.size)
    || normalizeShotSize(item?.camera)
    || normalizeShotSize(matched?.scale)
    || normalizeShotSize(matched?.size)
    || normalizeShotSize(matched?.camera);
  return {
    item,
    index: index + 1,
    id: String(item?.id || `v${index + 1}`),
    label,
    shotRef,
    sceneRef,
    start,
    duration,
    end: start + duration,
    framing,
    zoom: Number(item?.fit?.zoom) || 1,
    hasTransitionCue: Boolean(item?.transition?.kind)
      || /\b(cut\s+on\s+action|match\s+cut|wipe)\b/i.test(joinText(item?.note, matched?.note, matched?.action)),
  };
}

/**
 * Inspect a Studio Cut timeline for directing craft notes:
 * - `j-l-cut`: detects hard cut audio locks across consecutive cuts AND recognizes existing J/L sound bridges.
 * - `cut-scale-contrast`: flags adjacent clips sharing identical framing/duration cadence without scale or action transitions.
 */
export function auditCutDirecting(cut = {}, options = {}) {
  const lanes = Array.isArray(cut?.lanes) ? cut.lanes : [];
  const rawVideos = lanes
    .filter((lane) => lane?.kind === 'video')
    .flatMap((lane) => (Array.isArray(lane.items) ? lane.items : []))
    .filter((item) => item && Number.isFinite(Number(item.start)) && Number(item.length) > 0)
    .slice()
    .sort((a, b) => Number(a.start) - Number(b.start) || String(a.id || '').localeCompare(String(b.id || '')));

  if (rawVideos.length < 2) return [];

  const lookup = buildShotLookup(options?.board);
  const videos = rawVideos.map((item, idx) => resolveCutItemMeta(item, idx, lookup));
  const totalSeconds = Math.max(
    Number(cut?.length) || 0,
    ...videos.map((v) => v.end),
  );

  // Collect cut-local audio clips (voice/dialogue, effects, ambience, or short music cues)
  const audioItems = [];
  for (const lane of lanes) {
    if (lane?.kind !== 'sound') continue;
    const role = lane.role || LANE_DEFAULT_ROLE[lane.id] || 'music';
    const items = (Array.isArray(lane.items) ? lane.items : [])
      .filter((it) => it && Number.isFinite(Number(it.start)) && Number(it.length) > 0);
    for (const it of items) {
      const start = Number(it.start) || 0;
      const length = Number(it.length) || 0;
      const isMusicBed = (role === 'music' || role === 'songs') && totalSeconds > 0 && length >= totalSeconds * 0.65;
      const isFullFilmBed = items.length === 1 && totalSeconds > 0 && length >= totalSeconds * 0.75 && !it.follows;
      if (isMusicBed || isFullFilmBed) continue;
      audioItems.push({
        id: String(it.id || ''),
        role,
        follows: String(it.follows || ''),
        start,
        length,
        end: start + length,
      });
    }
  }

  const notes = [];
  const EDGE_TOL = 0.08;
  const BRIDGE_MIN = 0.15;
  const BRIDGE_MAX = 2.5;

  const existingBridges = [];
  let hardRun = [];
  const hardCutCuts = [];

  const flushHardRun = () => {
    if (hardRun.length >= 2) {
      const first = hardRun[0];
      const last = hardRun[hardRun.length - 1];
      notes.push({
        code: 'j-l-cut',
        rule: 'Rule 19: Let the sound arrive first',
        severity: 'warn',
        scene: last.curr.sceneRef,
        shot: last.curr.shotRef,
        message: `Sound and picture cut flush on exact boundaries across ${hardRun.length} consecutive cuts (#${first.prev.index}–#${last.curr.index}); add a 0.3s–1.0s J-cut audio lead or L-cut carry-over.`,
      });
    } else if (hardRun.length === 1) {
      hardCutCuts.push(hardRun[0]);
    }
    hardRun = [];
  };

  for (let i = 1; i < videos.length; i += 1) {
    const prev = videos[i - 1];
    const curr = videos[i];
    if (Math.abs(curr.start - prev.end) > 0.25) {
      flushHardRun();
      continue;
    }

    const cutTime = curr.start;
    const bridgesAtCut = audioItems.filter((a) => {
      const lead = cutTime - a.start;
      const carry = a.end - cutTime;
      if (lead < BRIDGE_MIN || carry < BRIDGE_MIN) return false;
      if (lead > BRIDGE_MAX && carry > BRIDGE_MAX && a.follows !== prev.id && a.follows !== curr.id) return false;
      return a.start >= prev.start - 0.5 || a.end <= curr.end + 0.5 || a.follows === prev.id || a.follows === curr.id;
    });

    if (bridgesAtCut.length) {
      flushHardRun();
      const a = bridgesAtCut[0];
      const lead = round2(cutTime - a.start);
      const carry = round2(a.end - cutTime);
      const isJ = a.follows === curr.id || (a.follows !== prev.id && lead <= 1.5 && carry >= lead);
      existingBridges.push({
        kind: isJ ? 'J-cut' : 'L-cut',
        overlapSec: isJ ? lead : carry,
        prev,
        curr,
      });
      continue;
    }

    const prevFlushEnd = audioItems.some((a) => Math.abs(a.end - prev.end) <= EDGE_TOL && a.start < prev.end - EDGE_TOL);
    const currFlushStart = audioItems.some((a) => Math.abs(a.start - curr.start) <= EDGE_TOL && a.end > curr.start + EDGE_TOL);
    const hasHardLock = prevFlushEnd || currFlushStart;

    if (hasHardLock) {
      hardRun.push({ prev, curr, cutTime, bothFlush: prevFlushEnd && currFlushStart });
    } else {
      flushHardRun();
    }
  }
  flushHardRun();

  for (const bridge of existingBridges) {
    notes.push({
      code: 'j-l-cut',
      rule: 'Rule 19: Let the sound arrive first',
      severity: 'note',
      scene: bridge.curr.sceneRef,
      shot: bridge.curr.shotRef,
      message: `Good ${bridge.kind} sound bridge between #${bridge.prev.index} and #${bridge.curr.index} (${bridge.kind === 'J-cut' ? 'audio leads cut' : 'audio carries past cut'} by ${bridge.overlapSec}s).`,
    });
  }

  // If no J/L bridges exist anywhere and a single boundary has audio flush on both sides, surface a gentle note.
  if (!existingBridges.length) {
    for (const cutInfo of hardCutCuts) {
      if (!cutInfo.bothFlush) continue;
      notes.push({
        code: 'j-l-cut',
        rule: 'Rule 19: Let the sound arrive first',
        severity: 'note',
        scene: cutInfo.curr.sceneRef,
        shot: cutInfo.curr.shotRef,
        message: `Audio cuts flush with video between #${cutInfo.prev.index} and #${cutInfo.curr.index}; consider a 0.3s–1.0s J-cut lead or L-cut carry-over.`,
      });
    }
  }

  // Cut on action / scale contrast check across adjacent video clips
  const DUR_TOL = 0.35;
  let cadenceRun = [videos[0]];
  const reportedSameFramingPairs = new Set();

  for (let i = 1; i < videos.length; i += 1) {
    const prev = videos[i - 1];
    const curr = videos[i];
    const durDiff = Math.abs(curr.duration - prev.duration);
    const sameZoom = Math.abs(curr.zoom - prev.zoom) < 0.15;
    const sameExplicitFraming = Boolean(prev.framing && curr.framing && prev.framing === curr.framing);
    const noTransition = !curr.hasTransitionCue;

    if (sameExplicitFraming && durDiff <= DUR_TOL && sameZoom && noTransition) {
      const pairKey = `${prev.index}-${curr.index}`;
      reportedSameFramingPairs.add(pairKey);
      notes.push({
        code: 'cut-scale-contrast',
        rule: 'Rule 20: No bare cuts',
        severity: 'warn',
        scene: curr.sceneRef,
        shot: curr.shotRef,
        message: `Adjacent clips #${prev.index} and #${curr.index} share "${curr.framing}" framing and ~${round2(curr.duration)}s duration; vary shot size or cut on action.`,
      });
    }

    const tail = cadenceRun[cadenceRun.length - 1];
    const framingCompatible = !tail.framing || !curr.framing || tail.framing === curr.framing;
    if (Math.abs(curr.duration - cadenceRun[0].duration) <= DUR_TOL && curr.duration >= 2 && framingCompatible && sameZoom && noTransition) {
      cadenceRun.push(curr);
    } else {
      if (cadenceRun.length >= 3) {
        const first = cadenceRun[0];
        const last = cadenceRun[cadenceRun.length - 1];
        const alreadyReported = reportedSameFramingPairs.has(`${first.index}-${cadenceRun[1].index}`);
        if (!alreadyReported) {
          notes.push({
            code: 'cut-scale-contrast',
            rule: 'Rule 20: No bare cuts',
            severity: 'note',
            scene: last.sceneRef,
            shot: last.shotRef,
            message: `${cadenceRun.length} consecutive clips (#${first.index}–#${last.index}) share ~${round2(first.duration)}s cut cadence without scale contrast or action-cut transitions.`,
          });
        }
      }
      cadenceRun = [curr];
    }
  }
  if (cadenceRun.length >= 3) {
    const first = cadenceRun[0];
    const last = cadenceRun[cadenceRun.length - 1];
    const alreadyReported = reportedSameFramingPairs.has(`${first.index}-${cadenceRun[1].index}`);
    if (!alreadyReported) {
      notes.push({
        code: 'cut-scale-contrast',
        rule: 'Rule 20: No bare cuts',
        severity: 'note',
        scene: last.sceneRef,
        shot: last.shotRef,
        message: `${cadenceRun.length} consecutive clips (#${first.index}–#${last.index}) share ~${round2(first.duration)}s cut cadence without scale contrast or action-cut transitions.`,
      });
    }
  }

  return notes;
}
