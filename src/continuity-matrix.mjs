// Multi-scene Continuity Matrix & Automated Continuity Issue Analyzer (Track 4C).
// Pure ESM module: cascades character bible wardrobe, legacy `scene.setting.outfits`, and optional
// `scene.continuity` overrides forward across scenes, resolves safe per-scene variant sheet paths,
// and detects missing variant sheets, SSIM frame-0 drift, tone-shift jumps, and prop carry-over mismatches.
import { outfitFor } from './character-look.mjs';

export const CONTINUITY_THRESHOLDS = Object.freeze({
  ssimWarn: 0.85,
  ssimCritical: 0.78,
  toneWarn: 18,
  toneCritical: 30,
});

const PROP_STATE_PAIRS = Object.freeze([
  ['lit', ['lit', 'glowing', 'burning', 'flame', 'flaming', 'bright', 'on'], ['dark', 'unlit', 'extinguished', 'out', 'off', 'dim']],
  ['open', ['open', 'opened', 'ajar', 'unlocked'], ['closed', 'shut', 'locked', 'sealed']],
  ['intact', ['intact', 'whole', 'unbroken', 'fixed'], ['broken', 'shattered', 'cracked', 'smashed', 'torn']],
  ['dry', ['dry'], ['wet', 'soaked', 'drenched', 'rain-soaked']],
  ['clean', ['clean', 'spotless'], ['dirty', 'muddy', 'bloody', 'stained', 'sooty']],
]);

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function slugifyToken(value, fallback) {
  const token = String(value ?? '')
    .toLowerCase()
    .replace(/\.\./g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return token || fallback;
}

/**
 * Resolve a safe relative variant character sheet path inside a film folder (e.g. `02-cast/ana-scene-3.png`).
 */
export function resolveVariantSheetPath(characterName, sceneId, { folder = '02-cast', ext = 'png' } = {}) {
  const safeFolder = String(folder || '02-cast')
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/') || '02-cast';
  const charSlug = slugifyToken(characterName, 'character');
  const sceneSlug = slugifyToken(sceneId, '1');
  const safeExt = slugifyToken(ext, 'png');
  return `${safeFolder}/${charSlug}-scene-${sceneSlug}.${safeExt}`;
}

function findCaseInsensitive(mapObj, key) {
  if (!mapObj || typeof mapObj !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(mapObj, key)) return mapObj[key];
  const lower = clean(key).toLowerCase();
  for (const [k, v] of Object.entries(mapObj)) {
    if (clean(k).toLowerCase() === lower) return v;
  }
  return undefined;
}

/**
 * Build the Scene x Cast + Props continuity matrix by cascading bible defaults, legacy `scene.setting.outfits`,
 * and optional structured `scene.continuity` overrides forward in scene order.
 */
export function buildContinuityMatrix(film = {}) {
  const safeFilm = film && typeof film === 'object' ? film : {};
  const cast = Array.isArray(safeFilm.cast) ? safeFilm.cast.filter((c) => c && typeof c === 'object' && clean(c.name)) : [];
  const objects = Array.isArray(safeFilm.objects) ? safeFilm.objects.filter((o) => o && typeof o === 'object' && clean(o.name)) : [];
  const rawScenes = Array.isArray(safeFilm.scenes) ? safeFilm.scenes : [];

  const bibleByName = new Map();
  const runningCast = new Map();
  for (const member of cast) {
    const name = clean(member.name);
    const bibleOutfit = clean(member.wardrobe || '');
    const bibleSheet = clean(member.image || member.sheet || '');
    const initial = {
      name,
      outfit: bibleOutfit,
      physicalState: '',
      carriedProps: '',
      activeSheet: bibleSheet,
      expectedVariantSheet: '',
      needsVariantSheet: false,
      source: 'bible',
      inheritedFrom: '',
      lastOverrideScene: '',
    };
    bibleByName.set(name, { outfit: bibleOutfit, sheet: bibleSheet });
    runningCast.set(name, initial);
  }

  const runningProps = new Map();
  for (const obj of objects) {
    const name = clean(obj.name);
    runningProps.set(name, {
      name,
      state: clean(obj.look || obj.state || ''),
      source: 'bible',
      inheritedFrom: '',
      lastOverrideScene: '',
    });
  }

  const scenes = [];
  const byScene = {};

  for (let i = 0; i < rawScenes.length; i += 1) {
    const scene = rawScenes[i] && typeof rawScenes[i] === 'object' ? rawScenes[i] : {};
    const sceneId = clean(scene.scene ?? scene.id ?? String(i + 1));
    const sceneTitle = clean(scene.title || `Scene ${sceneId}`);
    const sceneSetting = scene.setting && typeof scene.setting === 'object' && !Array.isArray(scene.setting) ? scene.setting : {};
    const outfitsText = String(sceneSetting.outfits || '');
    const castOverrides = scene.continuity?.cast && typeof scene.continuity.cast === 'object' && !Array.isArray(scene.continuity.cast) ? scene.continuity.cast : null;
    const propOverrides = scene.continuity?.props && typeof scene.continuity.props === 'object' && !Array.isArray(scene.continuity.props) ? scene.continuity.props : null;

    const castCells = {};
    for (const member of cast) {
      const name = clean(member.name);
      const bible = bibleByName.get(name);
      const prev = runningCast.get(name);
      const legacyOutfit = outfitFor(name, outfitsText);
      const struct = findCaseInsensitive(castOverrides, name);
      const hasStruct = Boolean(
        struct && typeof struct === 'object' && (
          clean(struct.outfit) ||
          clean(struct.physicalState) ||
          clean(struct.carriedProps) ||
          clean(struct.variantSheet)
        ),
      );
      const hasOverride = Boolean(legacyOutfit || hasStruct);

      let cell;
      if (hasOverride) {
        const outfit = clean(struct?.outfit || legacyOutfit || prev.outfit);
        const physicalState = struct && struct.physicalState !== undefined ? clean(struct.physicalState) : prev.physicalState;
        const carriedProps = struct && struct.carriedProps !== undefined ? clean(struct.carriedProps) : prev.carriedProps;
        const explicitSheet = clean(struct?.variantSheet || '');
        const outfitDiffersFromBible = Boolean(outfit && outfit.toLowerCase() !== bible.outfit.toLowerCase());
        const expectedVariantSheet = outfitDiffersFromBible ? resolveVariantSheetPath(name, sceneId) : '';
        const activeSheet = explicitSheet || prev.activeSheet || bible.sheet;
        const needsVariantSheet = Boolean(outfitDiffersFromBible && !explicitSheet);

        cell = {
          name,
          sceneId,
          outfit,
          physicalState,
          carriedProps,
          activeSheet,
          expectedVariantSheet,
          needsVariantSheet,
          source: 'override',
          inheritedFrom: '',
          lastOverrideScene: sceneId,
        };
      } else if (prev.source === 'override' || prev.source === 'inherited') {
        const fromScene = prev.lastOverrideScene || prev.inheritedFrom;
        cell = {
          name,
          sceneId,
          outfit: prev.outfit,
          physicalState: prev.physicalState,
          carriedProps: prev.carriedProps,
          activeSheet: prev.activeSheet,
          expectedVariantSheet: prev.expectedVariantSheet,
          needsVariantSheet: prev.needsVariantSheet,
          source: 'inherited',
          inheritedFrom: fromScene,
          lastOverrideScene: fromScene,
        };
      } else {
        cell = {
          name,
          sceneId,
          outfit: bible.outfit,
          physicalState: '',
          carriedProps: '',
          activeSheet: bible.sheet,
          expectedVariantSheet: '',
          needsVariantSheet: false,
          source: 'bible',
          inheritedFrom: '',
          lastOverrideScene: '',
        };
      }

      runningCast.set(name, cell);
      castCells[name] = cell;
    }

    const propCells = {};
    const propNames = new Set(runningProps.keys());
    if (propOverrides) {
      for (const key of Object.keys(propOverrides)) {
        const k = clean(key);
        if (k) propNames.add(k);
      }
    }
    for (const propName of propNames) {
      const prevProp = runningProps.get(propName) || {
        name: propName,
        state: '',
        source: 'bible',
        inheritedFrom: '',
        lastOverrideScene: '',
      };
      const overrideVal = findCaseInsensitive(propOverrides, propName);
      const overrideState = typeof overrideVal === 'string' ? clean(overrideVal) : clean(overrideVal?.state);

      let pCell;
      if (overrideState) {
        pCell = {
          name: propName,
          sceneId,
          state: overrideState,
          source: 'override',
          inheritedFrom: '',
          lastOverrideScene: sceneId,
        };
      } else if (prevProp.source === 'override' || prevProp.source === 'inherited') {
        const fromScene = prevProp.lastOverrideScene || prevProp.inheritedFrom;
        pCell = {
          name: propName,
          sceneId,
          state: prevProp.state,
          source: 'inherited',
          inheritedFrom: fromScene,
          lastOverrideScene: fromScene,
        };
      } else {
        pCell = {
          name: propName,
          sceneId,
          state: prevProp.state,
          source: 'bible',
          inheritedFrom: '',
          lastOverrideScene: '',
        };
      }
      runningProps.set(propName, pCell);
      propCells[propName] = pCell;
    }

    const row = {
      sceneId,
      title: sceneTitle,
      setting: sceneSetting,
      cast: castCells,
      props: propCells,
    };
    scenes.push(row);
    byScene[sceneId] = row;
  }

  return {
    filmName: clean(safeFilm.name),
    cast: cast.map((c) => clean(c.name)),
    objects: Array.from(runningProps.keys()),
    scenes,
    byScene,
  };
}

/** Look up a single character's effective state for `sceneId` in a built continuity matrix. */
export function effectiveCharacterForScene(matrix, sceneId, characterName) {
  if (!matrix || !matrix.byScene) return null;
  const row = matrix.byScene[clean(sceneId)];
  if (!row || !row.cast) return null;
  return findCaseInsensitive(row.cast, characterName) || null;
}

function polarityOf(text, propName) {
  const lower = clean(text).toLowerCase();
  if (!lower) return null;
  const propLower = clean(propName).toLowerCase();
  if (propLower && !lower.includes(propLower)) return null;

  for (const [axis, positiveWords, negativeWords] of PROP_STATE_PAIRS) {
    const pos = positiveWords.find((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower));
    const neg = negativeWords.find((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower));
    if (pos && !neg) return { axis, side: 'positive', word: pos };
    if (neg && !pos) return { axis, side: 'negative', word: neg };
  }
  return null;
}

function toneMagnitude(raw) {
  if (raw === null || raw === undefined) return NaN;
  if (Array.isArray(raw)) {
    const vals = raw.map((n) => Math.abs(Number(n) || 0));
    return vals.length ? Math.max(...vals) : NaN;
  }
  if (typeof raw === 'object' && Array.isArray(raw.shift)) {
    return toneMagnitude(raw.shift);
  }
  return Math.abs(Number(raw));
}

function ssimScoreOf(raw) {
  if (raw === null || raw === undefined) return NaN;
  if (typeof raw === 'object') return Number(raw.all);
  return Number(raw);
}

/**
 * Audit a film for continuity issues:
 * - Missing scene variant character sheets when an outfit override differs from the character bible
 * - Frame-0 SSIM drift (`ssimByShot`)
 * - Colour/tone-shift jumps (`toneShiftsByShot`)
 * - Within-scene prop state carry-over contradictions (`propsEnd` -> next shot `propsStart`)
 */
const toSheetList = (raw) => {
  if (!raw) return null;
  if (Array.isArray(raw) || raw instanceof Set) return [...raw];
  if (typeof raw === 'string') return raw.trim() ? [raw] : [];
  if (typeof raw === 'object') return Object.entries(raw).filter(([, ok]) => !!ok).map(([k]) => k);
  return [];
};

export function analyzeContinuityIssues(film = {}, options = {}) {
  const safeFilm = film && typeof film === 'object' ? film : {};
  const knownOptionKeys = new Set(['ssimByShot', 'toneShiftsByShot', 'matrix', 'existingSheets']);
  const opts = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
  const hasKnownOptionKey = Object.keys(opts).some((k) => knownOptionKeys.has(k));
  const rawSsim = hasKnownOptionKey ? opts.ssimByShot : opts;
  const ssimByShot = rawSsim && typeof rawSsim === 'object' && !Array.isArray(rawSsim) ? rawSsim : {};
  const toneShiftsByShot = hasKnownOptionKey && opts.toneShiftsByShot && typeof opts.toneShiftsByShot === 'object' && !Array.isArray(opts.toneShiftsByShot)
    ? opts.toneShiftsByShot
    : {};
  const providedMatrix = hasKnownOptionKey ? (opts.matrix || null) : null;
  const existingSheets = hasKnownOptionKey ? (opts.existingSheets || null) : null;

  const matrix = providedMatrix || buildContinuityMatrix(safeFilm);
  const sheetList = toSheetList(existingSheets);
  const availableSheets = sheetList ? new Set(sheetList.map((s) => clean(s).toLowerCase()).filter(Boolean)) : null;
  const shots = (Array.isArray(safeFilm.shots) ? safeFilm.shots : []).filter((s) => s && typeof s === 'object' && clean(s.mark).toUpperCase() !== 'CUT');

  const issues = [];
  const remakeActions = [];

  // 1. Missing variant character sheets on scene outfit overrides
  for (const sceneRow of Array.isArray(matrix?.scenes) ? matrix.scenes : []) {
    for (const cell of Object.values(sceneRow?.cast && typeof sceneRow.cast === 'object' ? sceneRow.cast : {})) {
      if (!cell || cell.source !== 'override' || !cell.expectedVariantSheet) continue;
      const hasExplicitVariant = !cell.needsVariantSheet && Boolean(cell.activeSheet);
      const sheetPresent = availableSheets
        ? (
            availableSheets.has(cell.expectedVariantSheet.toLowerCase()) ||
            (hasExplicitVariant && availableSheets.has(cell.activeSheet.toLowerCase()))
          )
        : hasExplicitVariant;
      if (!sheetPresent) {
        issues.push({
          kind: 'missing-variant-sheet',
          severity: 'warning',
          sceneId: sceneRow.sceneId,
          character: cell.name,
          expectedSheet: cell.expectedVariantSheet,
          message: `Scene ${sceneRow.sceneId}: ${cell.name} wears "${cell.outfit}" with no scene variant sheet (${cell.expectedVariantSheet}).`,
        });
        remakeActions.push({
          action: 'make-variant-sheet',
          sceneId: sceneRow.sceneId,
          character: cell.name,
          targetPath: cell.expectedVariantSheet,
          reason: `Create a variant sheet for ${cell.name}'s Scene ${sceneRow.sceneId} outfit.`,
        });
      }
    }
  }

  // 2. Frame-0 SSIM drift & 3. Tone-shift jumps
  for (const shot of shots) {
    const shotId = clean(shot.id || shot.number);
    const shotNumber = clean(shot.number);
    const sceneId = clean(shot.scene);

    const ssimRaw = ssimByShot[shotId] ?? (shotNumber ? ssimByShot[shotNumber] : undefined);
    const score = ssimScoreOf(ssimRaw);
    if (Number.isFinite(score)) {
      if (score < CONTINUITY_THRESHOLDS.ssimCritical) {
        issues.push({
          kind: 'drift-critical',
          severity: 'critical',
          shotId,
          shotNumber,
          sceneId,
          score,
          message: `Shot ${shotNumber || shotId} drifted severely from frame 0 (SSIM ${score.toFixed(2)}).`,
        });
        remakeActions.push({
          shotId,
          shotNumber,
          sceneId,
          action: 'remake',
          reason: `Remake shot ${shotNumber || shotId} because frame 0 drifted (SSIM ${score.toFixed(2)}).`,
        });
      } else if (score < CONTINUITY_THRESHOLDS.ssimWarn) {
        issues.push({
          kind: 'drift-warning',
          severity: 'warning',
          shotId,
          shotNumber,
          sceneId,
          score,
          message: `Shot ${shotNumber || shotId} shifted slightly from frame 0 (SSIM ${score.toFixed(2)}).`,
        });
      }
    }

    const toneRaw = toneShiftsByShot[shotId] ?? (shotNumber ? toneShiftsByShot[shotNumber] : undefined);
    const delta = toneMagnitude(toneRaw);
    if (Number.isFinite(delta)) {
      if (delta >= CONTINUITY_THRESHOLDS.toneCritical) {
        issues.push({
          kind: 'tone-critical',
          severity: 'critical',
          shotId,
          shotNumber,
          sceneId,
          delta,
          message: `Shot ${shotNumber || shotId} jumped in lighting/colour tone (shift ${Math.round(delta)}).`,
        });
        remakeActions.push({
          shotId,
          shotNumber,
          sceneId,
          action: 'tone-lock',
          reason: `Apply colour-lock to shot ${shotNumber || shotId} (tone jump ${Math.round(delta)}).`,
        });
      } else if (delta >= CONTINUITY_THRESHOLDS.toneWarn) {
        issues.push({
          kind: 'tone-warning',
          severity: 'warning',
          shotId,
          shotNumber,
          sceneId,
          delta,
          message: `Shot ${shotNumber || shotId} has a noticeable lighting/colour shift (${Math.round(delta)}).`,
        });
      }
    }
  }

  // 4. Prop carry-over mismatches between consecutive shots in the same scene
  const trackedProps = Array.isArray(matrix?.objects) && matrix.objects.length ? matrix.objects : [''];
  const prevByScene = new Map();
  for (const shot of shots) {
    const sceneId = clean(shot.scene);
    const prev = prevByScene.get(sceneId);
    if (prev) {
      const prevEndText = clean(prev.propsEnd);
      const currStartText = clean(shot.propsStart);
      if (prevEndText && currStartText) {
        for (const propName of trackedProps) {
          const endPol = polarityOf(prevEndText, propName);
          const startPol = polarityOf(currStartText, propName);
          if (endPol && startPol && endPol.axis === startPol.axis && endPol.side !== startPol.side) {
            const label = propName || 'Prop';
            const shotId = clean(shot.id || shot.number);
            const prevId = clean(prev.id || prev.number);
            issues.push({
              kind: 'prop-mismatch',
              severity: 'warning',
              sceneId,
              shotId,
              shotNumber: clean(shot.number),
              prevShotId: prevId,
              prevShotNumber: clean(prev.number),
              prop: label,
              expected: endPol.word,
              actual: startPol.word,
              message: `${label} ended shot ${clean(prev.number) || prevId} as "${endPol.word}" but starts shot ${clean(shot.number) || shotId} as "${startPol.word}".`,
            });
          }
        }
      }
    }
    prevByScene.set(sceneId, shot);
  }

  const critical = issues.filter((i) => i.severity === 'critical').length;
  const warning = issues.filter((i) => i.severity === 'warning').length;

  return {
    matrix,
    issues,
    remakeActions,
    summary: {
      total: issues.length,
      critical,
      warning,
    },
  };
}
