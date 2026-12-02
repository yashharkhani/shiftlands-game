// Fewer draw calls for things built from many small meshes.
// A vehicle is some hundreds of separate meshes so that it can come apart; while it is whole that is hundreds of draw
// calls for nothing (twice, with the shadow pass). Here every mesh that does not move on its own is merged, per material,
// into the nearest part that does move (the body, a wheel). The merged copy is shown while the vehicle is whole and the
// real pieces while it is being rebuilt.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const HIDDEN = 7; // a layer no camera looks at: hiding by layer leaves `visible` to the rebuild code
const plain = (o: THREE.Object3D): o is THREE.Mesh => (o as THREE.Mesh).isMesh === true && !(o as any).isInstancedMesh && !(o as any).isSkinnedMesh && !(o as any).isBatchedMesh && !Array.isArray((o as THREE.Mesh).material);

/** Merge the plain meshes under root, per material, into their nearest anchor (root, or the closest ancestor in `moving`). */
function merge(root: THREE.Object3D, moving: Set<THREE.Object3D>) {
  root.updateMatrixWorld(true);
  const groups = new Map<string, { anchor: THREE.Object3D; mat: THREE.Material; parts: THREE.Mesh[] }>(), originals: THREE.Mesh[] = [], proxies: THREE.Mesh[] = [];
  root.traverse(o => {
    if (!plain(o) || moving.has(o) || o.userData.whole === false) return;
    let a: THREE.Object3D = o.parent!; while (a !== root && !moving.has(a)) a = a.parent!;
    const key = a.uuid + '|' + (o.material as THREE.Material).uuid + '|' + (o.castShadow ? 1 : 0) + (o.receiveShadow ? 1 : 0) + '|' + o.renderOrder;
    (groups.get(key) ?? groups.set(key, { anchor: a, mat: o.material as THREE.Material, parts: [] }).get(key)!).parts.push(o);
  });
  const inv = new THREE.Matrix4(), rel = new THREE.Matrix4();
  for (const { anchor, mat, parts } of groups.values()) {
    if (parts.length < 2) continue;
    const names = Object.keys(parts[0].geometry.attributes).filter(n => parts.every(p => p.geometry.attributes[n] && p.geometry.attributes[n].itemSize === parts[0].geometry.attributes[n].itemSize) && !n.startsWith('morph'));
    if (!names.includes('position')) continue;
    inv.copy(anchor.matrixWorld).invert();
    const gs = parts.map(p => {
      const src = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone(), g = new THREE.BufferGeometry();
      for (const n of names) g.setAttribute(n, src.attributes[n].clone());
      if (!names.includes('normal')) g.computeVertexNormals();
      rel.multiplyMatrices(inv, p.matrixWorld); g.applyMatrix4(rel);
      if (rel.determinant() < 0) for (const n of Object.keys(g.attributes)) { const at = g.attributes[n], k = at.itemSize, arr = at.array as Float32Array; for (let i = 0; i + 3 * k <= arr.length; i += 3 * k) for (let j = 0; j < k; j++) { const t = arr[i + k + j]; arr[i + k + j] = arr[i + 2 * k + j]; arr[i + 2 * k + j] = t; } } // mirrored part: turn the triangles back round
      return g;
    });
    const mg = mergeGeometries(gs); if (!mg) continue;
    const m = new THREE.Mesh(mg, mat); m.castShadow = parts[0].castShadow; m.receiveShadow = parts[0].receiveShadow; m.renderOrder = parts[0].renderOrder; m.name = 'whole'; m.userData.whole = false;
    anchor.add(m); proxies.push(m); originals.push(...parts);
  }
  return { originals, proxies };
}

/** Which nodes under root does `pose` move? Poses it twice with different inputs and compares. */
export function movingParts(root: THREE.Object3D, poseA: () => void, poseB: () => void) {
  const snap = () => { const m = new Map<THREE.Object3D, number[]>(); root.traverse(o => m.set(o, [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray()])); return m; };
  poseA(); const a = snap(); poseB(); const b = snap(); poseA();
  const out = new Set<THREE.Object3D>();
  for (const [o, v] of a) { const w = b.get(o)!; if (v.some((x, i) => Math.abs(x - w[i]) > 1e-6)) out.add(o); }
  return out;
}

/** A switch between the merged copy (on) and the real pieces (off). */
export function makeWhole(root: THREE.Object3D, moving: Set<THREE.Object3D>) {
  const { originals, proxies } = merge(root, moving); let on: boolean | null = null;
  return {
    calls: { pieces: originals.length, merged: proxies.length },
    set(v: boolean) { if (v === on) return; on = v; for (const o of originals) o.layers.set(v ? HIDDEN : 0); for (const p of proxies) p.layers.set(v ? 0 : HIDDEN); },
    /** take the merged copy away: the pieces show again (before merging the vehicle anew) */
    dispose() { for (const p of proxies) { p.removeFromParent(); p.geometry.dispose(); } for (const o of originals) o.layers.set(0); proxies.length = 0; originals.length = 0; },
  };
}

/** Merge for good: for things that never come apart (the stop markers). */
export function flatten(root: THREE.Object3D) {
  const { originals } = merge(root, new Set());
  for (const o of originals) { o.parent?.remove(o); o.geometry.dispose(); }
}
