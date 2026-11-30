// Shared helpers for the town builders: templates (small merged parts, each with a colour and a style) and geometry shorthands.
import * as THREE from 'three/webgpu';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------- templates: small merged parts, each with a colour and a style
export interface Tpl { pos: Float32Array; nrm: Float32Array; col: Float32Array; sty: Float32Array; ao: Float32Array; idx: Uint32Array; n: number; ni: number; rad: number }
export const _c = new THREE.Color();
/** parts, each with a colour and a style, merged into one indexed template (boxes keep their flat faces; round parts are smooth,
 *  which also keeps the vertex count low). `ao` > 0: the parts darken towards the template's foot over that many metres (baked contact shade) */
export function tpl(parts: [THREE.BufferGeometry, number, number?][], ao = 0, flat = false): Tpl {
  const gs = parts.map(([g, hex, sty]) => {
    let o = g;
    if (flat) o = g.index ? g.toNonIndexed() : g;
    else if (!g.index) { o = g.clone(); o.deleteAttribute('normal'); if (o.attributes.uv) o.deleteAttribute('uv'); o = mergeVertices(o, 1e-4); }
    o.computeVertexNormals(); return { o, hex, sty: sty ?? 2 };
  });
  const n = gs.reduce((s, x) => s + x.o.attributes.position.count, 0), ni = gs.reduce((s, x) => s + (x.o.index ? x.o.index.count : x.o.attributes.position.count), 0);
  const t: Tpl = { pos: new Float32Array(n * 3), nrm: new Float32Array(n * 3), col: new Float32Array(n * 3), sty: new Float32Array(n), ao: new Float32Array(n).fill(1), idx: new Uint32Array(ni), n, ni, rad: 0 };
  let k = 0, m = 0;
  for (const { o, hex, sty } of gs) {
    const p = o.attributes.position, q = o.attributes.normal, base = k; _c.setHex(hex);
    for (let i = 0; i < p.count; i++, k++) { t.rad = Math.max(t.rad, Math.hypot(p.getX(i), p.getZ(i))); t.pos.set([p.getX(i), p.getY(i), p.getZ(i)], k * 3); t.nrm.set([q.getX(i), q.getY(i), q.getZ(i)], k * 3); t.col.set([_c.r, _c.g, _c.b], k * 3); t.sty[k] = sty; }
    if (o.index) for (let i = 0; i < o.index.count; i++) t.idx[m++] = base + o.index.getX(i); else for (let i = 0; i < p.count; i++) t.idx[m++] = base + i;
  }
  if (ao > 0) { let y0 = 1e9; for (let k2 = 0; k2 < n; k2++) y0 = Math.min(y0, t.pos[k2 * 3 + 1]); for (let k2 = 0; k2 < n; k2++) { const u = Math.min(1, Math.max(0, (t.pos[k2 * 3 + 1] - y0) / ao)); t.ao[k2] = 0.55 + 0.45 * u * (2 - u); } }
  return t;
}
export const M4 = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
export const box = (w: number, h: number, d: number, m?: THREE.Matrix4) => { const g = new THREE.BoxGeometry(w, h, d); if (m) g.applyMatrix4(m); return g; };
export const cyl = (r0: number, r1: number, h: number, seg: number, m?: THREE.Matrix4) => { const g = new THREE.CylinderGeometry(r0, r1, h, seg, 1, false); if (m) g.applyMatrix4(m); return g; };
export const ico = (r: number, d: number, m?: THREE.Matrix4) => { const g = new THREE.IcosahedronGeometry(r, d); if (m) g.applyMatrix4(m); return g; };
export function bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number) {
  const a = new THREE.Vector3(ax, ay, az), d = new THREE.Vector3(bx - ax, by - ay, bz - az), len = d.length();
  return box(w, len, w).translate(0, len / 2, 0).applyMatrix4(new THREE.Matrix4().compose(a, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1)));
}

