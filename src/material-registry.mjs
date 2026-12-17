// Versioned Three.js PBR Material Registry lookup with explicit low-confidence refusal
// (clean-room pattern inspired by Apache-2.0 img2threejs material-reference.json).
// Pure ESM module: zero Node/Electron dependencies.
import registryData from './materials/material-reference.json' with { type: 'json' };

export const MATERIAL_REGISTRY_VERSION = registryData.schemaVersion;

const MATERIALS = Object.freeze(
  (Array.isArray(registryData.materials) ? registryData.materials : []).map((m) => Object.freeze({
    ...m,
    aliases: Object.freeze([...(m.aliases || [])]),
  })),
);

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Lists all registered PBR material presets (optionally filtered by category).
 */
export function listMaterialPresets(category = '') {
  const cat = norm(category);
  if (!cat) return MATERIALS;
  return MATERIALS.filter((m) => norm(m.category) === cat);
}

/**
 * Looks up a material preset by exact ID, alias, or token overlap and returns `{ material, confidence, matchKind }`.
 */
export function lookupMaterial(query) {
  const q = norm(query);
  if (!q) return { material: null, confidence: 0, matchKind: 'none' };

  for (const m of MATERIALS) {
    if (norm(m.id) === q || norm(m.label) === q) {
      return { material: m, confidence: 1.0, matchKind: 'exact' };
    }
  }

  for (const m of MATERIALS) {
    if (m.aliases.some((a) => norm(a) === q)) {
      return { material: m, confidence: 0.92, matchKind: 'alias' };
    }
  }

  const qTokens = new Set(q.split(' ').filter(Boolean));
  let best = null;
  let bestScore = 0;

  for (const m of MATERIALS) {
    const candidates = [m.id, m.label, ...m.aliases];
    for (const cand of candidates) {
      const cTokens = new Set(norm(cand).split(' ').filter(Boolean));
      if (!cTokens.size) continue;
      let inter = 0;
      for (const tok of qTokens) {
        if (cTokens.has(tok)) inter += 1;
      }
      const score = inter / Math.max(qTokens.size, cTokens.size);
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
  }

  if (best && bestScore > 0) {
    return { material: best, confidence: Math.round(bestScore * 100) / 100, matchKind: 'fuzzy' };
  }
  return { material: null, confidence: 0, matchKind: 'none' };
}

/**
 * Resolves physically based Three.js parameters from the versioned registry.
 * Enforces explicit low-confidence refusal instead of hallucinating PBR values from RGB alone.
 */
export function resolveMaterialPbr(query, { minConfidence = 0.6 } = {}) {
  const hit = lookupMaterial(query);
  if (!hit.material || hit.confidence < minConfidence) {
    return {
      ok: false,
      refused: true,
      confidence: hit.confidence,
      reason: `Low-confidence PBR lookup for "${String(query ?? '').trim()}" (confidence ${hit.confidence} < ${minConfidence}); refusing to hallucinate PBR physics.`,
      material: null,
      pbr: null,
    };
  }

  const m = hit.material;
  return {
    ok: true,
    refused: false,
    confidence: hit.confidence,
    matchKind: hit.matchKind,
    material: m,
    pbr: {
      roughness: m.roughness,
      metalness: m.metalness,
      ior: m.ior,
      clearcoat: m.clearcoat,
      transmission: m.transmission,
      opacity: m.opacity,
      baseColor: m.baseColor,
    },
  };
}

/**
 * Safely merges a verified registry PBR material onto a Studio 3D assembly part without mutating input.
 */
export function applyMaterialToPart(part, query, { overrideColor = false, minConfidence = 0.6 } = {}) {
  if (!part || typeof part !== 'object') {
    throw new Error('applyMaterialToPart requires a part object.');
  }
  const resolved = resolveMaterialPbr(query, { minConfidence });
  if (!resolved.ok) return { ok: false, refused: true, reason: resolved.reason, part };

  const next = {
    ...part,
    roughness: resolved.pbr.roughness,
    metalness: resolved.pbr.metalness,
    ...(resolved.pbr.opacity < 0.999 ? { opacity: resolved.pbr.opacity } : {}),
    ...(overrideColor && resolved.pbr.baseColor ? { color: resolved.pbr.baseColor } : {}),
  };
  return { ok: true, refused: false, materialId: resolved.material.id, part: next };
}
