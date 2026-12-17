// What a GLB holds, read from its JSON chunk without loading the whole model (3D Studio, issue #190):
// is it already rigged (a skin with joints), which clips it has, how many meshes.

/** @param {Uint8Array} bytes the start of a .glb file (the JSON chunk follows the 12-byte header) */
export function glbInfo(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('This is not a GLB file.');
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error('This GLB has no JSON chunk.');
  if (20 + length > bytes.byteLength) throw new Error('This GLB is cut short.');
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)));
  const skins = (json.skins || []).map((skin) => ({ name: skin.name || '', joints: (skin.joints || []).length }));
  return {
    rigged: skins.some((skin) => skin.joints > 0),
    joints: Math.max(0, ...skins.map((skin) => skin.joints)),
    boneNames: [...new Set((json.skins || []).flatMap((skin) => (skin.joints || []).map((i) => json.nodes?.[i]?.name || '')))].filter(Boolean),
    clips: (json.animations || []).map((clip, i) => clip.name || `Clip ${i + 1}`),
    meshes: (json.meshes || []).length,
  };
}

/** Plain words for the Rig check card, from blender_rig.py's report.json. */
export function rigCheckLines(report) {
  const lines = [];
  lines.push(report.points_with_no_bone === 0
    ? { ok: true, text: 'Every point has a bone.' }
    : { ok: false, text: `${report.points_with_no_bone} points have no bone: they would stay behind when the body moves.` });
  lines.push(!report.bones_with_no_points?.length
    ? { ok: true, text: 'Every bone moves part of the body.' }
    : { ok: false, text: `These bones move nothing: ${report.bones_with_no_points.join(', ')}.` });
  const stretch = Number(report.edges_over_2x_in_bend_pct) || 0;
  lines.push({ ok: stretch < 1, text: `Stretch in bends: ${stretch} % (good under 1 %).` });
  const drift = Number(report.foot_drift_when_hips_drop_pct_of_height) || 0;
  lines.push({ ok: drift < 0.5, text: drift < 0.5 ? 'Feet stay planted when the hips drop.' : `Feet slide ${drift} % of the height when the hips drop.` });
  return lines;
}

/** What to try when the rig check fails, in plain words. */
export function rigAdvice(report) {
  if (report.ok) return '';
  if ((Number(report.edges_over_2x_in_bend_pct) || 0) >= 1) return 'Parts stretch when the arms or legs bend. Usually the arms are against the body: pose them away (A-pose or T-pose) and try again.';
  if (report.points_with_no_bone > 0) return 'Some points got no bone. Close holes and remove loose bits in the model, then try again.';
  return 'Check the bend pictures. If the body looks right, you can still use it.';
}
