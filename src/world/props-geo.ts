// Geometry for the wild and roadside props (props.ts streams them). Every kind is one small merged geometry with vertex
// colours, drawn by one InstancedMesh: trees of several species per biome, shrubs, rocks, cactus, desert trees, palms,
// roadside posts, signs, utility poles and their wires, rails and fences, and the grass and flowers scattered near the camera.
// All shapes are original and built here from primitives; nothing is loaded.
import * as THREE from 'three/webgpu';

export const TREE = 0, CONIFER = 1, BUSH = 2, ROCK = 3, CACTUS = 4, PALM = 5, BIRCH = 6, FIR = 7, SCRUB = 8, JOSHUA = 9,
  POST = 10, SIGN = 11, POLE = 12, WIRE = 13, RAIL = 14, TUFT = 15, FLOWER = 16, HEDGE = 17, FERN = 18, LOG = 19, NTYPES = 20;
/** kinds stretched from one post to the next (their instance matrix carries the span, see props.ts) */
export const isSpan = (t: number) => t === WIRE || t === RAIL || t === HEDGE;
/** the length a span geometry is built for: its posts are modelled this thick along the span at that length */
export const RAIL_STEP = 8;

type Part = [THREE.BufferGeometry, number, number?];
const _c = new THREE.Color(), _n = new THREE.Vector3();
/** Parts keep their own smooth normals (cylinders, cones; blobs get spherical ones); foliage normals lean up so a low sun
 * does not light one side white; each part is darker at its base and lighter on top (cheap ambient occlusion). */
export function merged(parts: Part[], ao = true) {
  const gs = parts.map(([g, hex, lean = 0]) => {
    if (!g.attributes.normal) g.computeVertexNormals();
    const o = g.index ? g.toNonIndexed() : g; if (o.attributes.uv) o.deleteAttribute('uv');
    const p = o.attributes.position, nr = o.attributes.normal, n = p.count, c = new Float32Array(n * 3);
    let y0 = Infinity, y1 = -Infinity; for (let i = 0; i < n; i++) { y0 = Math.min(y0, p.getY(i)); y1 = Math.max(y1, p.getY(i)); }
    _c.setHex(hex);
    for (let i = 0; i < n; i++) {
      const t = (p.getY(i) - y0) / Math.max(1e-3, y1 - y0), k = !ao ? 1 : lean > 0 ? 0.62 + 0.5 * t : 0.85 + 0.2 * t;
      c.set([_c.r * k, _c.g * k, _c.b * k], i * 3);
      if (lean > 0) { _n.set(nr.getX(i), nr.getY(i) + lean, nr.getZ(i)).normalize(); nr.setXYZ(i, _n.x, _n.y, _n.z); }
    }
    o.setAttribute('color', new THREE.BufferAttribute(c, 3)); return o;
  });
  const n = gs.reduce((s, g) => s + g.attributes.position.count, 0), pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let k = 0; for (const g of gs) { pos.set(g.attributes.position.array as Float32Array, k); nrm.set(g.attributes.normal.array as Float32Array, k); col.set(g.attributes.color.array as Float32Array, k); k += g.attributes.position.array.length; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}
export const T4 = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const cyl = (r0: number, r1: number, h: number, seg: number, m: THREE.Matrix4, open = true) => new THREE.CylinderGeometry(r0, r1, h, seg, 1, open).applyMatrix4(m);
const box = (w: number, h: number, d: number, m: THREE.Matrix4) => { const g = new THREE.BoxGeometry(w, h, d); g.deleteAttribute('uv'); return g.applyMatrix4(m); };
/** a lumpy ball (20 triangles) with spherical normals */
function blob(m: THREE.Matrix4, seed: number, rough = 0.16) {
  const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position, nr = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + rough * Math.sin(x * 5.1 + seed) * Math.sin(z * 4.3 + y * 2.9 + seed * 1.7);
    nr.setXYZ(i, x, y, z); p.setXYZ(i, x * k, y * k, z * k);
  }
  return g.applyMatrix4(m);
}
/** a conifer tier: an open cone whose rim alternates long and short, the long tips drooping: branches, not a lampshade */
function star(r: number, h: number, y: number, seg: number, rot: number, droop = 0.22) {
  const g = new THREE.ConeGeometry(r, h, seg, 1, true), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) continue;
    const x = p.getX(i), z = p.getZ(i), k = Math.round(((Math.atan2(z, x) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2 / seg));
    const f = k % 2 ? 0.6 : 1;
    p.setXYZ(i, x * f, p.getY(i) - (k % 2 ? -droop * 0.5 : droop) * h, z * f);
  }
  g.computeVertexNormals();
  return g.rotateY(rot).translate(0, y, 0);
}
/** a copy of g with reversed winding and flipped normals appended: seen from both sides with a front-face material */
function twoSided(g: THREE.BufferGeometry) {
  const o = g.index ? g.toNonIndexed() : g; if (!o.attributes.normal) o.computeVertexNormals();
  const p = o.attributes.position.array as Float32Array, nr = o.attributes.normal.array as Float32Array, n = p.length / 3;
  const P = new Float32Array(n * 6), N = new Float32Array(n * 6); P.set(p); N.set(nr);
  for (let t = 0; t < n; t += 3) for (let v = 0; v < 3; v++) { const s = t + (v === 1 ? 2 : v === 2 ? 1 : 0), d = n + t + v; P[d * 3] = p[s * 3]; P[d * 3 + 1] = p[s * 3 + 1]; P[d * 3 + 2] = p[s * 3 + 2]; N[d * 3] = -nr[s * 3]; N[d * 3 + 1] = -nr[s * 3 + 1]; N[d * 3 + 2] = -nr[s * 3 + 2]; }
  const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.BufferAttribute(P, 3)); r.setAttribute('normal', new THREE.BufferAttribute(N, 3)); return r;
}
function rockGeo() {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 1 + Math.sin(x * 3.1 + 1) * Math.sin(z * 2.7) * 0.22 + Math.sin(y * 4.3 + x * 2) * 0.1; p.setXYZ(i, x * n, Math.max(-0.35, y * 0.7 * n), z * n * 0.9); }
  const o = g.toNonIndexed(); o.computeVertexNormals(); return o;
}

// ---------------------------------------------------------------- trees and plants (heights at scale 1)
/** broadleaf, about 8 m: a trunk and three canopy masses (70 triangles) */
function broadleaf() {
  return merged([[cyl(0.16, 0.3, 4.6, 5, T4(0, 2.3, 0)), 0x4a3828],
    [blob(T4(-0.2, 5.9, -0.1, 0, 0, 0, 2.6, 2.0, 2.5), 1.3, 0.2), 0x3f5e26, 0.55], [blob(T4(1.45, 5.1, 0.6, 0.5, 0.3, 0, 1.75, 1.45, 1.75), 4.1, 0.22), 0x4b6a30, 0.55],
    [blob(T4(-1.2, 5.0, 0.9, 0.2, 1.2, 0, 1.6, 1.3, 1.6), 2.7, 0.22), 0x466528, 0.55]]);
}
/** conifer, about 11 m: five drooping star tiers (48 triangles) */
function conifer() {
  const p: Part[] = [[cyl(0.12, 0.24, 2.6, 4, T4(0, 1.3, 0)), 0x3e2e22]];
  for (let k = 0; k < 5; k++) { const t = k / 4; p.push([star(2.7 - t * 1.9, 3.4 - t * 0.9, 3.3 + k * 1.75, 8, k * 0.7), [0x274020, 0x2b4623, 0x2f4c26, 0x355229, 0x3b582c][k], 0.35]); }
  return merged(p);
}
/** fir, about 14 m, slender and dark teal-green (50 triangles) */
function fir() {
  const p: Part[] = [[cyl(0.11, 0.2, 3, 4, T4(0, 1.5, 0)), 0x3a2a20]];
  for (let k = 0; k < 6; k++) { const t = k / 5; p.push([star(1.9 - t * 1.45, 3.1 - t * 0.8, 3.6 + k * 1.75, 7, k * 1.1, 0.3), [0x1d3a2e, 0x203f31, 0x234333, 0x264836, 0x2a4d39, 0x2f533c][k], 0.35]); }
  return merged(p);
}
/** birch, about 9 m: a pale slender trunk and light yellow-green masses (70 triangles) */
function birch() {
  return merged([[cyl(0.08, 0.15, 7.6, 5, T4(0, 3.8, 0)), 0xd9d3c3], [blob(T4(0.15, 7.1, 0, 0, 0, 0, 1.35, 2.1, 1.35), 3.3, 0.25), 0x7f9a3a, 0.5],
    [blob(T4(-0.6, 5.5, 0.45, 0, 0.8, 0, 1.15, 1.5, 1.1), 1.9, 0.25), 0x8aa244, 0.5], [blob(T4(0.6, 4.9, -0.45, 0, 2, 0, 1.0, 1.3, 1.0), 5.2, 0.25), 0x768f34, 0.5]]);
}
function bush() {
  return merged([[blob(T4(0, 0.48, 0, 0, 0, 0, 0.85, 0.6, 0.85), 2.2, 0.22), 0x4c5a2c, 0.5], [blob(T4(0.65, 0.34, 0.3, 0, 1, 0, 0.62, 0.45, 0.62), 5.3, 0.22), 0x5a6a34, 0.5],
    [blob(T4(-0.55, 0.3, -0.35, 0, 2, 0, 0.55, 0.4, 0.55), 3.9, 0.22), 0x52622f, 0.5]]);
}
/** desert scrub: low, wide, dry olive and rust (60 triangles) */
function scrub() {
  return merged([[blob(T4(0, 0.38, 0, 0, 0, 0, 0.95, 0.45, 0.95), 1.1, 0.42), 0x7d7c4e, 0.6], [blob(T4(0.7, 0.28, 0.35, 0, 1, 0, 0.6, 0.35, 0.6), 4.4, 0.45), 0x8e7a4c, 0.6],
    [blob(T4(-0.6, 0.25, -0.4, 0, 2, 0, 0.55, 0.3, 0.6), 2.6, 0.45), 0x6f7046, 0.6]]);
}
/** saguaro-like cactus with capped, upturned arms */
function cactus() {
  const g = 0x3f6b3f, l = 0x4f7a48;
  return merged([[cyl(0.27, 0.34, 4.0, 7, T4(0, 2.0, 0)), g], [new THREE.SphereGeometry(0.27, 7, 2, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 4.0, 0), l],
    [cyl(0.15, 0.17, 0.9, 6, T4(0.6, 1.8, 0, 0, 0, Math.PI / 2)), g], [cyl(0.15, 0.17, 1.5, 6, T4(1.05, 2.5, 0)), l], [new THREE.SphereGeometry(0.15, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2).translate(1.05, 3.25, 0), l],
    [cyl(0.13, 0.15, 0.65, 6, T4(-0.5, 2.4, 0, 0, 0, Math.PI / 2)), g], [cyl(0.13, 0.14, 1.0, 6, T4(-0.82, 2.85, 0)), l], [new THREE.SphereGeometry(0.13, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2).translate(-0.82, 3.35, 0), l]]);
}
/** a forked desert tree with spiky leaf tufts at the tips (an original yucca-like shape, about 5 m) */
function joshua() {
  const t = 0x6b5a44, f = 0x6f7d3a;
  return merged([[cyl(0.18, 0.28, 2.6, 5, T4(0, 1.3, 0)), t], [cyl(0.1, 0.15, 2.0, 4, T4(0.55, 3.1, 0, 0, 0, -0.55)), t], [cyl(0.1, 0.14, 1.8, 4, T4(-0.45, 3.0, 0.3, 0.3, 0, 0.5)), t],
    [cyl(0.08, 0.12, 1.4, 4, T4(0.1, 3.2, -0.45, -0.55, 0, 0)), t],
    [blob(T4(1.1, 4.1, 0, 0, 0, 0, 0.6, 0.75, 0.6), 1.7, 0.55), f, 0.4], [blob(T4(-0.95, 3.9, 0.6, 0, 1, 0, 0.55, 0.7, 0.55), 3.1, 0.55), f, 0.4], [blob(T4(0.1, 3.95, -0.95, 0, 2, 0, 0.5, 0.65, 0.5), 4.7, 0.55), f, 0.4]]);
}
/** a palm with a curved trunk and drooping two-sided fronds */
function palm() {
  const parts: Part[] = [];
  let x = 0, y = 0, a = 0;
  for (let k = 0; k < 3; k++) { const h = 2.7, r0 = 0.24 - k * 0.035; a -= 0.07 + k * 0.05; parts.push([cyl(r0 - 0.035, r0, h + 0.15, 6, T4(x - Math.sin(a) * h / 2, y + Math.cos(a) * h / 2, 0, 0, 0, a)), [0x6e5238, 0x765a3e, 0x7e6244][k]]); x -= Math.sin(a) * h; y += Math.cos(a) * h; }
  for (let k = 0; k < 8; k++) {
    const f = new THREE.PlaneGeometry(4.4, 0.95, 3, 1).translate(2.2, 0, 0).rotateX(-Math.PI / 2), p = f.attributes.position;
    for (let i = 0; i < p.count; i++) { const u = p.getX(i); p.setY(i, -0.14 * u * u + Math.abs(p.getZ(i)) * 0.35); p.setZ(i, p.getZ(i) * (1 - u / 5.2)); }
    f.computeVertexNormals();
    parts.push([twoSided(f).applyMatrix4(T4(x, y - 0.1, 0, 0, (k / 8) * Math.PI * 2 + (k % 2) * 0.3, 0.22 - (k % 3) * 0.12)), k % 2 ? 0x4a7a2e : 0x56842f, 0.8]);
  }
  return merged(parts);
}

// ---------------------------------------------------------------- roadside
/** a white reflector post with a black band and an orange reflector (1.1 m); km markers are the same post, widened */
function post() {
  return merged([[box(0.12, 1.0, 0.1, T4(0, 0.5, 0)), 0xeeeae2], [box(0.126, 0.2, 0.106, T4(0, 0.82, 0)), 0x1c1d20], [box(0.07, 0.11, 0.02, T4(0, 0.82, 0.058)), 0xff7a1a], [box(0.07, 0.11, 0.02, T4(0, 0.82, -0.058)), 0xe8e8e8]], false);
}
/** a road sign on two legs; the panel is white, the instance colour paints it */
function sign() {
  return merged([[box(0.08, 2.9, 0.08, T4(-0.7, 1.45, 0)), 0x9a9a98], [box(0.08, 2.9, 0.08, T4(0.7, 1.45, 0)), 0x9a9a98], [box(2.1, 1.15, 0.07, T4(0, 2.45, 0)), 0xffffff],
    [box(1.5, 0.13, 0.02, T4(-0.1, 2.68, 0.045)), 0xf4f1ea], [box(1.1, 0.13, 0.02, T4(-0.3, 2.4, 0.045)), 0xf4f1ea], [box(0.4, 0.3, 0.02, T4(0.65, 2.25, 0.045)), 0xf4f1ea]], false);
}
/** a wooden utility pole, 9.4 m, with a cross-arm and three insulators */
function pole() {
  const p: Part[] = [[cyl(0.11, 0.16, 9.4, 6, T4(0, 4.7, 0)), 0x5a4632], [box(2.3, 0.13, 0.13, T4(0, 8.75, 0)), 0x4e3d2c], [box(0.08, 0.9, 0.08, T4(0.55, 8.4, 0, 0, 0, 0.9)), 0x4e3d2c]];
  for (const x of [-0.95, 0, 0.95]) p.push([cyl(0.05, 0.06, 0.24, 5, T4(x, 8.93, 0), false), 0x9aa8ae]);
  return merged(p);
}
/** three sagging wires from z = 0 to z = 1 (the instance stretches them to the next pole) */
function wires() {
  const S = 6, r = 0.03, pos: number[] = [];
  for (const x0 of [-0.95, 0, 0.95]) for (let k = 0; k < S; k++) {
    const t0 = k / S, t1 = (k + 1) / S, y0 = 9.03 - 0.9 * 4 * t0 * (1 - t0), y1 = 9.03 - 0.9 * 4 * t1 * (1 - t1);
    const ring = (t: number, y: number) => [[x0 - r, y - r * 0.6, t], [x0 + r, y - r * 0.6, t], [x0, y + r, t]];
    const a = ring(t0, y0), b = ring(t1, y1);
    for (let e = 0; e < 3; e++) { const e1 = (e + 1) % 3; pos.push(...a[e], ...b[e1], ...b[e], ...a[e], ...a[e1], ...b[e1]); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  const n = g.attributes.normal; for (let i = 0; i < n.count; i++) { _n.set(n.getX(i), n.getY(i) + 0.8, n.getZ(i)).normalize(); n.setXYZ(i, _n.x, _n.y, _n.z); }
  return merged([[g, 0x2a2826]], false);
}
/** one span of rail from z = 0 to z = 1: a post at the start, a deep top beam and a thin lower rail. Grey on causeways
 * and embankments (a guard rail), brown on grassland (a fence). The post is modelled for a span of RAIL_STEP metres. */
function rail() {
  const pz = 0.13 / RAIL_STEP;
  return merged([[box(0.13, 1.0, pz, T4(0, 0.42, pz / 2)), 0x8c8c88], [box(0.07, 0.3, 1.0, T4(0.05, 0.74, 0.5)), 0xc4c6c4], [box(0.05, 0.1, 1.0, T4(0.04, 0.34, 0.5)), 0xb4b6b4]], false);
}

// ---------------------------------------------------------------- farmland hedges
/** A hedge span from z = 0 to z = 1 (the instance stretches it to the next point, about 16 m): an arch of foliage about
 * 1.75 m tall and 1.6 m wide, lumpy along its length, sunk a little into the ground, with soft normals round its core and
 * darker towards the ground. `rings` = 1 and a three-point arch give the far stand-in (4 triangles, no end caps). */
function hedgeSpan(rings: number, prof: number[][], caps: boolean, hex: number) {
  const W = 0.8, H = 1.75, pos: number[] = [], nrm: number[] = [], col: number[] = [];
  _c.setHex(hex);
  const P = (s: number, p: number) => {
    const t = s / rings, l = 1 + (rings > 1 ? Math.sin(Math.PI * t) * (0.14 * Math.sin(s * 2.1 + 0.7) + 0.08 * Math.sin(s * 4.3 + 1.9)) : 0);
    const [px, py] = prof[p], x = px * W * (1 + (l - 1) * 0.6), y = py > 0 ? py * H * l : -0.25;
    return [x, y, t];
  };
  const put = (q: number[]) => {
    pos.push(q[0], q[1], q[2]);
    _n.set(q[0], (q[1] - H * 0.3) * 0.8 + 0.35, 0).normalize(); nrm.push(_n.x, _n.y, _n.z);
    const k = 0.6 + 0.6 * Math.max(0, q[1]) / H; col.push(_c.r * k, _c.g * k, _c.b * k);
  };
  for (let s = 0; s < rings; s++) for (let p = 0; p < prof.length - 1; p++) {
    const A = P(s, p), B = P(s, p + 1), C = P(s + 1, p + 1), D = P(s + 1, p);
    put(A); put(C); put(B); put(A); put(D); put(C);
  }
  if (caps) for (const [s, flip] of [[0, false], [rings, true]] as [number, boolean][]) {
    const c = [0, -0.25, s / rings];
    for (let p = 0; p < prof.length - 1; p++) { const a = P(s, p), b = P(s, p + 1); put(c); if (flip) { put(b); put(a); } else { put(a); put(b); } }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}
const HEDGE_HEX = 0x4c7426;
/** near hedge: seven lumps along the span, a five-point arch, end caps (62 triangles) */
const hedge = () => hedgeSpan(7, [[-1, 0], [-0.78, 0.78], [0, 1], [0.78, 0.78], [1, 0]], true, HEDGE_HEX);
/** far hedge: a three-point arch, one segment (4 triangles) */
export const farHedgeGeo = () => hedgeSpan(1, [[-1, 0], [0, 1], [1, 0]], false, HEDGE_HEX);

// ---------------------------------------------------------------- ground scatter, near the camera only
/** a clump of grass: two tufts of five thin blades leaning out, seen from both sides (20 triangles) */
function tuft() {
  const pos: number[] = [];
  for (let c = 0; c < 2; c++) {
    const cx = c * 0.36, cz = c * 0.12, hc = c === 0 ? 1 : 0.75;
    for (let k = 0; k < 5; k++) {
      const a = k * 2.4 + c * 0.9, ca = Math.cos(a), sa = Math.sin(a), h = (0.3 + ((k * 37 + c * 11) % 7) / 7 * 0.22) * hc, lean = 0.1 + (k % 3) * 0.06, w = 0.045, r0 = 0.04;
      const bx = cx + ca * r0, bz = cz + sa * r0, tx = cx + ca * (r0 + lean), tz = cz + sa * (r0 + lean);
      pos.push(bx - sa * w, 0, bz + ca * w, bx + sa * w, 0, bz - ca * w, tx, h, tz);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return merged([[twoSided(g), 0x8a9a48, 2.2]]);
}
/** a few flower heads of mixed warm colours on short stems, with a couple of leaves */
function flowers() {
  const parts: Part[] = [], heads = [0xf2c43a, 0xf4efe2, 0xe8692a, 0x9a6ac8, 0xf2c43a];
  for (let k = 0; k < 5; k++) {
    const a = k * 2.1, r = 0.12 + (k % 2) * 0.1, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.32 + (k % 3) * 0.1;
    parts.push([new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([x - 0.015, 0, z, x + 0.015, 0, z, x, h, z, x + 0.015, 0, z, x - 0.015, 0, z, x, h, z], 3)), 0x55702c, 2]);
    parts.push([new THREE.OctahedronGeometry(0.055, 0).scale(1, 0.6, 1).translate(x, h, z), heads[k], 1.2]);
  }
  for (let k = 0; k < 2; k++) { const a = k * 3.3 + 0.5, ca = Math.cos(a), sa = Math.sin(a); parts.push([twoSided(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-sa * 0.05, 0, ca * 0.05, sa * 0.05, 0, -ca * 0.05, ca * 0.25, 0.22, sa * 0.25], 3))), 0x5f7a30, 2]); }
  return merged(parts, false);
}

/** a fern: six arching fronds from one crown, each a tapering two-sided strip that rises and droops (48 triangles) */
function fern() {
  const parts: Part[] = [];
  for (let k = 0; k < 6; k++) {
    const a = k * 1.047 + (k % 2) * 0.35, L = 0.75 + (k % 3) * 0.14, pos: number[] = [];
    const pt = (t: number, side: number) => { const r = t * L, w = 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.15)) * side, y = 0.62 * Math.sin(t * 2.3) * (1 - t * 0.35); return [Math.cos(a) * r - Math.sin(a) * w, y, Math.sin(a) * r + Math.cos(a) * w]; };
    for (let s = 0; s < 2; s++) {
      const t0 = s / 2, t1 = (s + 1) / 2, a0 = pt(t0, -1), b0 = pt(t0, 1), a1 = pt(t1, -1), b1 = pt(t1, 1);
      pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    parts.push([twoSided(g), k % 2 ? 0x4f7a2c : 0x5d8a34, 1.6]);
  }
  return merged(parts);
}
/** a fallen log about 5 m long: a six-sided trunk with moss along its top, a torn end and a broken branch (36 triangles) */
function log() {
  const trunk = cyl(0.3, 0.34, 5, 6, T4(0, 0.26, 0, Math.PI / 2, 0, 0), false); // lying along z, a little sunk
  const n0 = trunk.index ? trunk.index.count : trunk.attributes.position.count; // the trunk's vertices come first in the merge
  const m = merged([[trunk, 0xffffff], [cyl(0.07, 0.11, 1.3, 4, T4(0.55, 0.6, 0.8, 0.5, 0, -0.9)), 0x4a3a2a]], false);
  // bark brown, with moss on whatever faces up
  const nr = m.attributes.normal, mc = m.attributes.color, bark = new THREE.Color(0x4a3a2a), moss = new THREE.Color(0x667a30);
  for (let i = 0; i < n0; i++) { const up = Math.max(0, nr.getY(i)), k = 0.8 + 0.25 * up; _c.copy(bark).lerp(moss, up * up); mc.setXYZ(i, _c.r * k, _c.g * k, _c.b * k); }
  return m;
}

/** the near geometry of every kind, indexed by kind */
export function propGeometries(): THREE.BufferGeometry[] {
  return [broadleaf(), conifer(), bush(), merged([[rockGeo(), 0x8a8078]]), cactus(), palm(), birch(), fir(), scrub(), joshua(), post(), sign(), pole(), wires(), rail(), tuft(), flowers(), hedge(), fern(), log()];
}

/** far stand-ins: normals bent up so the low sun does not light one face white */
function soften(g: THREE.BufferGeometry) { const n = g.attributes.normal; for (let i = 0; i < n.count; i++) { const v = new THREE.Vector3(n.getX(i), n.getY(i) + 0.6, n.getZ(i)).normalize(); n.setXYZ(i, v.x, v.y, v.z); } return g; }
/** a tall five-sided spike (5 triangles), sized like the near conifer */
export function farConiferGeo() { return soften(merged([[new THREE.ConeGeometry(2.6, 10.2, 5, 1, true).translate(0, 6.2, 0), 0xffffff]], false)); }
/** a rounded crown where the near broadleaf's canopy is (12 triangles): a low apex, an uneven six-sided bulge and a point
 * drawn down to the foot of the trunk, so from afar it stands on the ground instead of floating. Normals are spherical
 * round the crown's centre, so it shades as one soft mass (the octahedron it replaced read as a diamond). */
export function farTreeGeo() {
  const R = [3.05, 2.6, 3.15, 2.7, 3.2, 2.55], Y = [5.6, 5.95, 5.4, 5.85, 5.5, 5.75], C = 5.3;
  const ring = R.map((r, k) => { const a = (k / 6) * Math.PI * 2 + 0.3; return [Math.cos(a) * r, Y[k], Math.sin(a) * r]; });
  const top = [0.15, 7.9, -0.1], foot = [0, 0.2, 0], pos: number[] = [], nrm: number[] = [], col: number[] = [];
  const put = (p: number[], shade: number, trunk = false) => {
    pos.push(...p);
    if (trunk) { nrm.push(0, -1, 0); col.push(0.5, 0.42, 0.34); return; } // the crown's underside darkens towards the trunk
    _n.set(p[0], (p[1] - C) * 1.1 + 0.9, p[2]).normalize(); nrm.push(_n.x, _n.y, _n.z); col.push(shade, shade, shade);
  };
  for (let k = 0; k < 6; k++) {
    const a = ring[k], b = ring[(k + 1) % 6];
    put(top, 1.1); put(b, 0.92); put(a, 0.92);
    put(foot, 0, true); put(a, 0.92); put(b, 0.92);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}
