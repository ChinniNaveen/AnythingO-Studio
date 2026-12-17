// Clean-room procedural 3D assembly parts, geometry/material cache, and InstancedMesh batching
// for AnythingO Studio 3D Viewport (zero idle rAF, strict GPU disposal, <= 20k tris per assembly).

export const PART_SHAPES = Object.freeze([
  'box',
  'cylinder',
  'cone',
  'sphere',
  'capsule',
  'torus',
]);

export const MAX_ASSEMBLY_PARTS = 256;
export const MAX_ASSEMBLY_TRIANGLES = 20000;
export const INSTANCING_THRESHOLD = 3;

const HEX_COLOR = /^#[a-f\d]{6}$/i;

/** Deterministic triangle counts matching the shared primitive geometries below. */
export const SHAPE_TRIANGLES = Object.freeze({
  box: 12,
  cylinder: 64,   // 16 radial segments: 32 side + 32 caps
  cone: 32,       // 16 radial segments: 16 side + 16 cap
  sphere: 224,    // 12 width x 10 height segments
  capsule: 192,   // 6 cap x 10 radial segments
  torus: 360,     // 10 tubular x 18 radial segments
});

const isVec3 = (value, bound = 500) => Array.isArray(value) && value.length === 3 &&
  value.every((n) => Number.isFinite(n) && Math.abs(n) <= bound);

const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * Validate and normalize a single `kind: 'assembly'` part.
 * Preserves legacy `{ at, size, color }` and `{ at, size, color, glow: true }` outputs verbatim
 * by omitting optional fields when unset or equal to their default values.
 */
export function normalizeAssemblyPart(part) {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return null;
  if (!isVec3(part.at, 500)) return null;
  if (!isVec3(part.size, 500) || part.size.some((n) => n <= 0)) return null;
  if (typeof part.color !== 'string' || !HEX_COLOR.test(part.color)) return null;

  const out = {
    at: part.at,
    size: part.size,
    color: part.color,
  };

  if (part.shape !== undefined && part.shape !== null && part.shape !== '' && part.shape !== 'box') {
    if (!PART_SHAPES.includes(part.shape)) return null;
    out.shape = part.shape;
  }

  if (part.rotation !== undefined && part.rotation !== null) {
    if (!isVec3(part.rotation, 360)) return null;
    if (part.rotation.some((n) => Math.abs(n) > 1e-6)) {
      out.rotation = part.rotation.map((n) => round3(n));
    }
  }

  if (part.roughness !== undefined && part.roughness !== null) {
    const r = Number(part.roughness);
    if (!Number.isFinite(r) || r < 0 || r > 1) return null;
    out.roughness = round3(r);
  }

  if (part.metalness !== undefined && part.metalness !== null) {
    const m = Number(part.metalness);
    if (!Number.isFinite(m) || m < 0 || m > 1) return null;
    out.metalness = round3(m);
  }

  if (part.opacity !== undefined && part.opacity !== null) {
    const o = Number(part.opacity);
    if (!Number.isFinite(o) || o < 0.05 || o > 1) return null;
    if (o < 0.999) out.opacity = round3(o);
  }

  if (part.glow === true) out.glow = true;
  if (part.vegetation === true) out.vegetation = true;

  return out;
}

/** Estimate total triangles for a list of assembly parts. */
export function estimateAssemblyTriangles(parts) {
  if (!Array.isArray(parts)) return 0;
  let total = 0;
  for (const part of parts) {
    const shape = PART_SHAPES.includes(part?.shape) ? part.shape : 'box';
    total += SHAPE_TRIANGLES[shape] || SHAPE_TRIANGLES.box;
  }
  return total;
}

/**
 * Validate and normalize an entire assembly `parts[]` array.
 * Enforces 1..256 parts and the 20,000-triangle budget guard.
 * Returns normalized array or null if invalid.
 */
export function validateAssemblyParts(parts) {
  if (!Array.isArray(parts) || !parts.length || parts.length > MAX_ASSEMBLY_PARTS) return null;
  const normalized = [];
  let triangles = 0;
  for (const raw of parts) {
    const clean = normalizeAssemblyPart(raw);
    if (!clean) return null;
    triangles += SHAPE_TRIANGLES[clean.shape || 'box'] || SHAPE_TRIANGLES.box;
    if (triangles > MAX_ASSEMBLY_TRIANGLES) return null;
    normalized.push(clean);
  }
  return normalized;
}

/** Deterministic material cache key for a normalized or raw part. */
export function materialKeyForPart(part) {
  const color = typeof part?.color === 'string' ? part.color.toLowerCase() : '#8aa1b5';
  const roughness = Number.isFinite(part?.roughness) ? round3(part.roughness) : 0.85;
  const metalness = Number.isFinite(part?.metalness) ? round3(part.metalness) : 0;
  const opacity = Number.isFinite(part?.opacity) && part.opacity < 0.999 ? round3(part.opacity) : 1;
  const glow = part?.glow === true ? 1 : 0;
  const veg = part?.vegetation === true ? 1 : 0;
  return `${color}|r:${roughness}|m:${metalness}|o:${opacity}|g:${glow}|v:${veg}`;
}

/** Rotate a 3D point by XYZ Euler angles in degrees (matching Three.js default 'XYZ' order). */
function rotatePointDeg(x, y, z, rxDeg, ryDeg, rzDeg) {
  const deg = Math.PI / 180;
  let px = x; let py = y; let pz = z;
  if (rxDeg) {
    const c = Math.cos(rxDeg * deg); const s = Math.sin(rxDeg * deg);
    const ny = py * c - pz * s;
    const nz = py * s + pz * c;
    py = ny; pz = nz;
  }
  if (ryDeg) {
    const c = Math.cos(ryDeg * deg); const s = Math.sin(ryDeg * deg);
    const nx = px * c + pz * s;
    const nz = -px * s + pz * c;
    px = nx; pz = nz;
  }
  if (rzDeg) {
    const c = Math.cos(rzDeg * deg); const s = Math.sin(rzDeg * deg);
    const nx = px * c - py * s;
    const ny = px * s + py * c;
    px = nx; py = ny;
  }
  return [px, py, pz];
}

/** Compute tight local AABB `{ min: [x,y,z], max: [x,y,z] }` for an assembly's parts (rotation-aware). */
export function computeAssemblyBounds(parts) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  if (!Array.isArray(parts)) return null;
  for (const part of parts) {
    if (!isVec3(part?.at, 500) || !isVec3(part?.size, 500)) continue;
    const [cx, cy, cz] = part.at;
    const [hx, hy, hz] = [part.size[0] / 2, part.size[1] / 2, part.size[2] / 2];
    const [rx, ry, rz] = Array.isArray(part.rotation) ? part.rotation : [0, 0, 0];
    if (!rx && !ry && !rz) {
      min[0] = Math.min(min[0], cx - hx); max[0] = Math.max(max[0], cx + hx);
      min[1] = Math.min(min[1], cy - hy); max[1] = Math.max(max[1], cy + hy);
      min[2] = Math.min(min[2], cz - hz); max[2] = Math.max(max[2], cz + hz);
    } else {
      for (const sx of [-hx, hx]) {
        for (const sy of [-hy, hy]) {
          for (const sz of [-hz, hz]) {
            const [dx, dy, dz] = rotatePointDeg(sx, sy, sz, rx, ry, rz);
            min[0] = Math.min(min[0], cx + dx); max[0] = Math.max(max[0], cx + dx);
            min[1] = Math.min(min[1], cy + dy); max[1] = Math.max(max[1], cy + dy);
            min[2] = Math.min(min[2], cz + dz); max[2] = Math.max(max[2], cz + dz);
          }
        }
      }
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

/**
 * Per-viewport-session Three.js shared geometry & material cache.
 * Scoped to one WebGL context so teardown never poisons subsequent mounts.
 * Supports optional shared `windUniforms` for deterministic `vegetation: true` vertex sway
 * and lossless surface wetness scaling (`applyWetness`).
 */
export function createProceduralPartsCache(THREE, { windUniforms = null } = {}) {
  const geometries = new Map();
  const materials = new Map();
  let lastWetnessKey = '';

  const buildUnitGeometry = (shape) => {
    switch (shape) {
      case 'cylinder':
        return new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
      case 'cone':
        return new THREE.ConeGeometry(0.5, 1, 16);
      case 'sphere':
        return new THREE.SphereGeometry(0.5, 12, 10);
      case 'capsule': {
        // CapsuleGeometry(radius, length) has total height = length + 2*radius = 1.0, diameter = 0.64 -> scale X/Z to 1.0
        const geo = new THREE.CapsuleGeometry(0.32, 0.36, 6, 10);
        geo.scale(1 / 0.64, 1, 1 / 0.64);
        return geo;
      }
      case 'torus':
        return new THREE.TorusGeometry(0.36, 0.14, 10, 18);
      case 'box':
      default:
        return new THREE.BoxGeometry(1, 1, 1);
    }
  };

  const getGeometry = (rawShape) => {
    const shape = PART_SHAPES.includes(rawShape) ? rawShape : 'box';
    if (!geometries.has(shape)) {
      geometries.set(shape, buildUnitGeometry(shape));
    }
    return geometries.get(shape);
  };

  const getMaterial = (part) => {
    const key = materialKeyForPart(part);
    if (!materials.has(key)) {
      const color = typeof part?.color === 'string' && HEX_COLOR.test(part.color) ? part.color : '#8aa1b5';
      const roughness = Number.isFinite(part?.roughness) ? part.roughness : 0.85;
      const metalness = Number.isFinite(part?.metalness) ? part.metalness : 0;
      const opacity = Number.isFinite(part?.opacity) && part.opacity < 0.999 ? part.opacity : 1;
      const glow = part?.glow === true;
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        ...(opacity < 1 ? { transparent: true, opacity, depthWrite: opacity > 0.7 } : {}),
        ...(glow ? { emissive: color, emissiveIntensity: 0.55 } : {}),
      });
      mat.userData._baseRoughness = roughness;
      mat.userData._baseColor = mat.color.clone();
      mat.userData._glow = glow;
      if (part?.vegetation === true) {
        mat.userData.vegetation = true;
        if (windUniforms) {
          mat.customProgramCacheKey = () => 'studio-veg-wind-v1';
          mat.onBeforeCompile = (shader) => {
            shader.uniforms.uWindTime = windUniforms.uWindTime;
            shader.uniforms.uWindX = windUniforms.uWindX;
            shader.uniforms.uWindZ = windUniforms.uWindZ;
            shader.vertexShader =
              'uniform float uWindTime;\nuniform float uWindX;\nuniform float uWindZ;\n' +
              shader.vertexShader.replace(
                '#include <project_vertex>',
                `vec4 wPos = vec4( transformed, 1.0 );
                #ifdef USE_INSTANCING
                  wPos = instanceMatrix * wPos;
                #endif
                wPos = modelMatrix * wPos;
                float vegH = max( 0.0, wPos.y );
                float vegSway = min( 1.0, (vegH * vegH) * 0.08 );
                float vegPhase = uWindTime * 2.2 + wPos.x * 0.45 + wPos.z * 0.45;
                float vegWave = sin( vegPhase ) * 0.65 + sin( vegPhase * 1.9 + 1.3 ) * 0.35;
                wPos.x += uWindX * vegSway * (0.45 + 0.55 * vegWave);
                wPos.z += uWindZ * vegSway * (0.45 + 0.55 * vegWave);
                vec4 mvPosition = viewMatrix * wPos;
                gl_Position = projectionMatrix * mvPosition;`,
              );
          };
        }
      }
      materials.set(key, mat);
    }
    return materials.get(key);
  };

  /** Losslessly apply surface wetness (roughness sheen + subtle albedo darkening) across cached materials. */
  const applyWetness = (wetness = 0, enabled = true) => {
    const w = enabled && Number.isFinite(wetness) ? Math.max(0, Math.min(1, wetness)) : 0;
    const key = String(Math.round(w * 1000));
    if (key === lastWetnessKey) return;
    lastWetnessKey = key;
    const roughScale = Math.max(0.12, 1 - w * 0.55);
    const albedoScale = Math.max(0.65, 1 - w * 0.18);
    for (const mat of materials.values()) {
      if (mat.userData._glow) continue;
      const baseR = mat.userData._baseRoughness ?? 0.85;
      const baseC = mat.userData._baseColor;
      mat.roughness = Math.max(0.08, Math.min(1, baseR * roughScale));
      if (baseC && mat.color) {
        mat.color.copy(baseC).multiplyScalar(albedoScale);
      }
    }
  };

  const dispose = () => {
    for (const geo of geometries.values()) geo.dispose?.();
    geometries.clear();
    for (const mat of materials.values()) mat.dispose?.();
    materials.clear();
    lastWetnessKey = '';
  };

  return {
    getGeometry,
    getMaterial,
    applyWetness,
    dispose,
    get geometryCount() { return geometries.size; },
    get materialCount() { return materials.size; },
  };
}

/**
 * Populate a Three.js parent group with meshes for an assembly prop's `parts[]`.
 * Automatically batches >= 3 parts sharing `(shape, materialKey)` into one `THREE.InstancedMesh`.
 */
export function buildAssemblyInto(THREE, parentGroup, parts, cache, {
  instancingThreshold = INSTANCING_THRESHOLD,
  maxPointLights = 2,
  allowPointLights = true,
} = {}) {
  const safeParts = Array.isArray(parts) ? parts : [];
  const localBounds = computeAssemblyBounds(safeParts);
  const buckets = new Map();
  let triangles = 0;
  let lightsAdded = 0;

  for (const part of safeParts) {
    if (!isVec3(part?.at, 500) || !isVec3(part?.size, 500)) continue;
    const shape = PART_SHAPES.includes(part.shape) ? part.shape : 'box';
    triangles += SHAPE_TRIANGLES[shape] || SHAPE_TRIANGLES.box;
    const mKey = materialKeyForPart(part);
    const bKey = `${shape}|${mKey}`;
    if (!buckets.has(bKey)) buckets.set(bKey, { shape, sample: part, items: [] });
    buckets.get(bKey).items.push(part);

    if (allowPointLights && lightsAdded < maxPointLights && part.glow === true && part.size[0] < 0.45 && part.at[1] > 2.2) {
      const lamp = new THREE.PointLight(0xffaa5d, 17, 7);
      lamp.position.set(part.at[0], part.at[1] - 0.2, part.at[2]);
      parentGroup.add(lamp);
      lightsAdded += 1;
    }
  }

  const deg = Math.PI / 180;
  const pos = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const mat4 = new THREE.Matrix4();

  let drawCalls = 0;
  let instancedBatches = 0;

  for (const bucket of buckets.values()) {
    const geo = cache.getGeometry(bucket.shape);
    const mat = cache.getMaterial(bucket.sample);
    const glow = bucket.sample.glow === true;
    const isVeg = bucket.sample.vegetation === true;

    if (bucket.items.length >= instancingThreshold) {
      const im = new THREE.InstancedMesh(geo, mat, bucket.items.length);
      for (let i = 0; i < bucket.items.length; i += 1) {
        const item = bucket.items[i];
        pos.set(item.at[0], item.at[1], item.at[2]);
        const [rx, ry, rz] = Array.isArray(item.rotation) ? item.rotation : [0, 0, 0];
        euler.set(rx * deg, ry * deg, rz * deg, 'XYZ');
        quat.setFromEuler(euler);
        scl.set(item.size[0], item.size[1], item.size[2]);
        mat4.compose(pos, quat, scl);
        im.setMatrixAt(i, mat4);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingBox?.();
      im.computeBoundingSphere?.();
      if (!glow) {
        im.castShadow = true;
        im.receiveShadow = true;
      }
      im.userData.instancedPartCount = bucket.items.length;
      if (isVeg) im.userData.vegetation = true;
      parentGroup.add(im);
      drawCalls += 1;
      instancedBatches += 1;
    } else {
      for (const item of bucket.items) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(item.at[0], item.at[1], item.at[2]);
        const [rx, ry, rz] = Array.isArray(item.rotation) ? item.rotation : [0, 0, 0];
        if (rx || ry || rz) mesh.rotation.set(rx * deg, ry * deg, rz * deg);
        mesh.scale.set(item.size[0], item.size[1], item.size[2]);
        if (!glow) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
        if (isVeg) mesh.userData.vegetation = true;
        parentGroup.add(mesh);
        drawCalls += 1;
      }
    }
  }

  return { localBounds, drawCalls, instancedBatches, triangles, lightsAdded };
}

/**
 * Pure planner identifying groups of >= `instancingThreshold` identical static assembly props
 * eligible for cross-prop `InstancedMesh` batching (zero-DOM, Node-testable).
 */
export function planCrossPropBatches(props, { instancingThreshold = INSTANCING_THRESHOLD } = {}) {
  const bySignature = new Map();
  const list = Array.isArray(props) ? props : [];
  for (let index = 0; index < list.length; index += 1) {
    const prop = list[index];
    if (!prop || prop.kind !== 'assembly' || !Array.isArray(prop.parts) || !prop.parts.length) continue;
    if (prop.physics || prop.cloth) continue;
    const sig = JSON.stringify(prop.parts);
    if (!bySignature.has(sig)) bySignature.set(sig, []);
    bySignature.get(sig).push(index);
  }
  const batchedIndices = new Set();
  const groups = [];
  for (const [signature, indices] of bySignature.entries()) {
    if (indices.length >= instancingThreshold) {
      groups.push({ signature, propIndices: indices, parts: list[indices[0]].parts });
      for (const idx of indices) batchedIndices.add(idx);
    }
  }
  return { groups, batchedIndices };
}

/**
 * Build a scene-level `InstancedMesh` layer for identical repeated static assembly props.
 * Each batched prop keeps its own `root` in `propsGroup` hidden unless currently selected,
 * so clicking any batched instance selects the prop and hands it straight to TransformControls.
 */
export function createCrossPropInstanceLayer(THREE, rawProps, propsGroup, cache, {
  instancingThreshold = INSTANCING_THRESHOLD,
} = {}) {
  const layerGroup = new THREE.Group();
  layerGroup.name = 'cross-prop-instances';
  const { groups, batchedIndices } = planCrossPropBatches(rawProps, { instancingThreshold });

  const entries = [];
  const deg = Math.PI / 180;
  const pos = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const propMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  for (const grp of groups) {
    const partBuckets = new Map();
    for (const part of grp.parts) {
      if (!isVec3(part?.at, 500) || !isVec3(part?.size, 500)) continue;
      const shape = PART_SHAPES.includes(part.shape) ? part.shape : 'box';
      const mKey = materialKeyForPart(part);
      const bKey = `${shape}|${mKey}`;
      if (!partBuckets.has(bKey)) partBuckets.set(bKey, { shape, sample: part, localMatrices: [] });

      pos.set(part.at[0], part.at[1], part.at[2]);
      const [rx, ry, rz] = Array.isArray(part.rotation) ? part.rotation : [0, 0, 0];
      euler.set(rx * deg, ry * deg, rz * deg, 'XYZ');
      quat.setFromEuler(euler);
      scl.set(part.size[0], part.size[1], part.size[2]);
      partBuckets.get(bKey).localMatrices.push(new THREE.Matrix4().compose(pos, quat, scl));
    }

    for (const bucket of partBuckets.values()) {
      const geo = cache.getGeometry(bucket.shape);
      const mat = cache.getMaterial(bucket.sample);
      const glow = bucket.sample.glow === true;
      const isVeg = bucket.sample.vegetation === true;
      const totalInstances = grp.propIndices.length * bucket.localMatrices.length;
      const im = new THREE.InstancedMesh(geo, mat, totalInstances);
      const instancePropIndices = new Array(totalInstances);
      let cursor = 0;
      for (const propIndex of grp.propIndices) {
        for (let k = 0; k < bucket.localMatrices.length; k += 1) {
          instancePropIndices[cursor] = propIndex;
          im.setMatrixAt(cursor, zeroMat);
          cursor += 1;
        }
      }
      im.instanceMatrix.needsUpdate = true;
      if (!glow) {
        im.castShadow = true;
        im.receiveShadow = true;
      }
      im.frustumCulled = false;
      im.userData.instancePropIndices = instancePropIndices;
      if (isVeg) im.userData.vegetation = true;
      layerGroup.add(im);
      entries.push({
        mesh: im,
        propIndices: grp.propIndices,
        localMatrices: bucket.localMatrices,
      });
    }
  }

  for (const propIndex of batchedIndices) {
    const root = propsGroup?.children?.[propIndex];
    if (root) root.userData.crossBatched = true;
  }

  const sync = (props, selectedIndex) => {
    if (!entries.length) return;
    for (const propIndex of batchedIndices) {
      const root = propsGroup?.children?.[propIndex];
      const prop = props?.[propIndex];
      if (!root || !prop) continue;
      // Show the individual root meshes ONLY when selected (for TransformControls); otherwise rendered via InstancedMesh.
      const showIndividual = !prop.hidden && propIndex === selectedIndex;
      for (const child of root.children) {
        if (!child.isLight) child.visible = showIndividual;
      }
    }

    for (const entry of entries) {
      let cursor = 0;
      for (const propIndex of entry.propIndices) {
        const prop = props?.[propIndex];
        const hideInstance = !prop || prop.hidden || propIndex === selectedIndex;
        if (hideInstance) {
          for (let k = 0; k < entry.localMatrices.length; k += 1) {
            entry.mesh.setMatrixAt(cursor, zeroMat);
            cursor += 1;
          }
          continue;
        }
        pos.set(prop.x || 0, prop.elevation ?? 0, -(prop.y || 0));
        const [rx, ry, rz] = prop.rotation ?? [0, 0, 0];
        euler.set(rx * deg, ry * deg, rz * deg, 'XYZ');
        quat.setFromEuler(euler);
        const [sx, sy, sz] = prop.scale ?? [1, 1, 1];
        scl.set(sx, sy, sz);
        propMat.compose(pos, quat, scl);
        for (let k = 0; k < entry.localMatrices.length; k += 1) {
          worldMat.multiplyMatrices(propMat, entry.localMatrices[k]);
          entry.mesh.setMatrixAt(cursor, worldMat);
          cursor += 1;
        }
      }
      entry.mesh.instanceMatrix.needsUpdate = true;
      entry.mesh.computeBoundingSphere?.();
    }
  };

  return {
    group: layerGroup,
    batchedIndices,
    batchCount: entries.length,
    sync,
  };
}
