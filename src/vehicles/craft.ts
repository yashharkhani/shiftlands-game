// Shared pieces for the code-built vehicles of the fleet (car, jet, boat, bike).
import * as THREE from 'three/webgpu';
import { Loft, sampleSection, prim, T, type Rect } from './geom';
import type { Mats } from './vehicle';
import type { Piece } from './assemble';
import type { Sim } from './sim';

export type Form = 'car' | 'jet' | 'boat' | 'bike';
export interface Anim { sim: Sim; t: number; throttle: number; w: number }
export interface Craft {
  form: Form; root: THREE.Group; body: THREE.Group; pieces: Piece[];
  /** points effects attach to: exhaust or propeller positions, wing tips, driven wheels */
  nozzles: THREE.Object3D[]; tips: THREE.Object3D[]; rear: THREE.Object3D[];
  animate(a: Anim): void; stats: { parts: number; tris: number };
  /** the material set it was built with (its own livery materials, the rest shared); set by buildCraft */
  mats?: Mats;
  /** free-form tag given to buildCraft (the garage puts the variant id here) */
  tag?: string;
}
/** shape options for one form's builder; unknown keys are ignored, missing keys mean stock */
export type Shape = Record<string, number>;

export const R = (i0: number, i1: number, j0: number, j1: number): Rect => ({ i0, i1, j0, j1 });
export const mesh = (g: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, name = '', shadow = true) => {
  const o = new THREE.Mesh(g, mat); o.castShadow = shadow; o.receiveShadow = true; o.name = name; parent.add(o); return o;
};
export const node = (parent: THREE.Object3D, x = 0, y = 0, z = 0, name = '') => { const o = new THREE.Group(); o.position.set(x, y, z); o.name = name; parent.add(o); return o; };
export const range = (a: number, b: number, step: number) => { const o: number[] = [], n = Math.round((b - a) / step); for (let k = 0; k <= n; k++) o.push(a + (b - a) * k / n); return o; };

/**
 * Half shell from section control points (bottom centre -> top centre) at each station.
 * cap: round the ends off by shrinking the end section towards the height yc over the given length.
 */
export function shellOf(zs: number[], ctrl: (z: number) => [number, number][], seg = 4, cap?: { a?: number; b?: number; yc: (z: number) => number }): Loft {
  const st = zs.map(z => ({ z, zs: z, sc: 1 }));
  const ends = (zEnd: number, len: number, dir: number) => { const o = []; for (let k = 1; k <= 5; k++) { const t = k / 5 * Math.PI / 2; o.push({ z: zEnd + dir * len * Math.sin(t), zs: zEnd, sc: Math.max(0.03, Math.cos(t)) }); } return o; };
  if (cap?.a) st.unshift(...ends(zs[0], cap.a, -1).reverse());
  if (cap?.b) st.push(...ends(zs[zs.length - 1], cap.b, 1));
  const secs = st.map(s => { const pts = sampleSection(ctrl(s.zs), seg), yc = cap ? cap.yc(s.zs) : 0; return pts.map(([x, y]) => [x * s.sc, yc + (y - yc) * s.sc] as [number, number]); });
  return new Loft(st.length, secs[0].length, st.map(s => s.z), (i, j) => [secs[i][j][0], secs[i][j][1], st[i].z]);
}

/** Tube along a list of points (smooth curve). */
export function tube(pts: number[][], r: number, seg = 40, radial = 8, closed = false): THREE.BufferGeometry {
  return prim(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])), closed, 'centripetal'), seg, r, radial, closed));
}
/** Straight bar between two points. */
export function bar(a: number[], b: number[], r: number, radial = 10): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return prim(new THREE.CylinderGeometry(r, r, L, radial), new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
}
/** Box between two points with a rectangular section (w across x, h across the other axis). */
export function beam(a: number[], b: number[], w: number, h: number): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize());
  return prim(new THREE.BoxGeometry(w, h, L), new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
}

/** Jet nozzle with 14 petals; returns the node and a reference point for the exhaust plume. */
export function buildNozzle(m: Mats, parent: THREE.Object3D, open = 0.2) {
  const nz = node(parent, 0, 0, 0, 'nozzle');
  mesh(prim(new THREE.LatheGeometry([[0.118, 0.3], [0.15, 0.26], [0.158, 0.0], [0.15, -0.12], [0.138, -0.12], [0.14, 0.0], [0.12, 0.24]].map(([r, x]) => new THREE.Vector2(r, x)), 32), T(0, 0, 0, Math.PI / 2, 0, 0)), m.titan, nz);
  mesh(prim(new THREE.ConeGeometry(0.07, 0.2, 16), T(0, 0, 0.1, -Math.PI / 2)), m.steel, nz, '', false);
  mesh(prim(new THREE.CircleGeometry(0.135, 24), T(0, 0, 0.06, 0, Math.PI, 0)), m.burner, nz, '', false);
  const petals: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 14; k++) petals.push(prim(new THREE.BoxGeometry(0.062, 0.006, 0.17), T(0, 0, -0.115).multiply(T(0, 0, 0, 0, 0, k / 14 * Math.PI * 2)).multiply(T(0, 0.144, 0, -0.24 + open)).multiply(T(0, 0, -0.085))));
  mesh(prim(new THREE.BufferGeometry().copy(mergeAll(petals))), m.titan, nz);
  const ref = node(nz, 0, 0, -0.27);
  return { nz, ref };
}
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const mergeAll = (g: THREE.BufferGeometry[]) => mergeGeometries(g)!;

export function countTris(root: THREE.Object3D) { let t = 0; root.traverse(o => { const me = o as THREE.Mesh; if (me.isMesh) t += me.geometry.attributes.position.count / 3; }); return Math.round(t); }
