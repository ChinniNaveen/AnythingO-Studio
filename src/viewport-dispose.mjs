// Thorough Three.js GPU memory & WebGL context teardown helpers for 3D Studio.
export const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'alphaMap',
  'lightMap',
  'displacementMap',
  'envMap',
  'specularMap',
];

export function disposeMaterial(material, disposedMaterials = new Set(), disposedTextures = new Set()) {
  if (!material || disposedMaterials.has(material)) return;
  disposedMaterials.add(material);
  for (const slot of TEXTURE_SLOTS) {
    const tex = material[slot];
    if (tex && typeof tex.dispose === 'function' && !disposedTextures.has(tex)) {
      disposedTextures.add(tex);
      tex.dispose();
    }
  }
  for (const key of Object.keys(material)) {
    const value = material[key];
    if (value?.isTexture && typeof value.dispose === 'function' && !disposedTextures.has(value)) {
      disposedTextures.add(value);
      value.dispose();
    }
  }
  material.dispose?.();
}

export function disposeObject3D(root, {
  disposedGeometries = new Set(),
  disposedMaterials = new Set(),
  disposedTextures = new Set(),
} = {}) {
  if (!root || typeof root.traverse !== 'function') return;
  root.traverse((obj) => {
    if (obj.geometry && !disposedGeometries.has(obj.geometry)) {
      disposedGeometries.add(obj.geometry);
      obj.geometry.dispose?.();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) disposeMaterial(mat, disposedMaterials, disposedTextures);
    }
  });
}

export function disposeRenderer(renderer) {
  if (!renderer) return;
  try { renderer.dispose?.(); } catch {}
  try { renderer.forceContextLoss?.(); } catch {}
  try { renderer.domElement?.remove?.(); } catch {}
}
