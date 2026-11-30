// Everything that makes the route a lived-in place: road towns with shops, a harbour on the lake, a city the flight
// passes through, an airfield, plants, people, and the things that move (traffic, turbines, boats, balloons, birds, clouds).
// All procedural. Buildings of a district are one merged mesh with a facade shader; everything repeated is instanced
// and bucketed along the route so only what is near is drawn.
import * as THREE from 'three/webgpu';
import { attribute, uv, float, vec2, vec3, floor, fract, sin, cos, dot, step, mix, smoothstep, length, abs, max, cameraPosition, positionWorld, positionLocal, time, instanceIndex, instancedBufferAttribute, uniform, normalize } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightAt, pathX, pathYaw, WATER, depthAt, wCanyon } from './route';
import { CITY, AIRFIELD, TOWNS, HARBOUR, reserved } from './places';
import type { Collider } from './land';

/* eslint-disable @typescript-eslint/no-explicit-any */
function rng(seed: number) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = THREE.Object3D.DEFAULT_UP;
/** a point beside the road: lat metres to the left (+) or right (-) of the centre line at z */
const at = (z: number, lat: number) => { const yaw = pathYaw(z); return { x: pathX(z) + lat * Math.cos(yaw), z: z - lat * Math.sin(yaw), yaw }; };
const T = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V(sx, sy, sz));
const _col = new THREE.Color(), _col2 = new THREE.Color();
/** a primitive made ready to merge: no index, no uv, a colour per vertex (hex2 gives a bottom-to-top gradient) */
function prep(g: THREE.BufferGeometry, hex: number, m?: THREE.Matrix4, hex2?: number) {
  const o = g.index ? g.toNonIndexed() : g; o.deleteAttribute('uv'); if (m) o.applyMatrix4(m);
  const p = o.attributes.position, col = new Float32Array(p.count * 3); o.computeBoundingBox(); const b = o.boundingBox!;
  _col.setHex(hex); if (hex2 !== undefined) _col2.setHex(hex2);
  for (let i = 0; i < p.count; i++) { const k = hex2 === undefined ? 0 : (p.getY(i) - b.min.y) / Math.max(1e-3, b.max.y - b.min.y); col.set([_col.r + (_col2.r - _col.r) * k, _col.g + (_col2.g - _col.g) * k, _col.b + (_col2.b - _col.b) * k], i * 3); }
  o.setAttribute('color', new THREE.BufferAttribute(col, 3)); return o;
}
const join = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs)!;
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (r0: number, r1: number, h: number, seg = 8) => new THREE.CylinderGeometry(r0, r1, h, seg);
/** a square bar from a to b */
function bar(a: THREE.Vector3, b: THREE.Vector3, w: number) {
  const d = b.clone().sub(a), len = d.length(), g = box(w, len, w).translate(0, len / 2, 0);
  return g.applyMatrix4(new THREE.Matrix4().compose(a, new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()), V(1, 1, 1)));
}

// ---------------------------------------------------------------- buildings: merged boxes + one facade shader
/** style 0: shop street (shopfront at the pavement, windows above). 1: tower (curtain wall). 2: plain wall. */
class Boxes {
  p: number[] = []; n: number[] = []; u: number[] = []; a: number[] = []; c: number[] = []; i: number[] = [];
  /** y is the ground line; sink buries the base so sloping ground never shows a gap */
  add(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, hex: number, style: number, seed: number, sink = 0) {
    const cs = Math.cos(yaw), sn = Math.sin(yaw), hw = w / 2, hd = d / 2, y0 = -sink; _col.setHex(hex);
    const quad = (pts: number[][], nx: number, ny: number, nz: number, uw: number, roof: number) => {
      const base = this.p.length / 3, uvs = [[0, y0], [uw, y0], [uw, h], [0, h]];
      pts.forEach(([lx, ly, lz], k) => { this.p.push(x + lx * cs + lz * sn, y + ly, z - lx * sn + lz * cs); this.n.push(nx * cs + nz * sn, ny, -nx * sn + nz * cs); this.u.push(uvs[k][0], uvs[k][1]); this.a.push(Math.floor(seed * 997) % 997, style, roof); this.c.push(_col.r, _col.g, _col.b); });
      this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    quad([[-hw, y0, hd], [hw, y0, hd], [hw, h, hd], [-hw, h, hd]], 0, 0, 1, w, 0);
    quad([[hw, y0, -hd], [-hw, y0, -hd], [-hw, h, -hd], [hw, h, -hd]], 0, 0, -1, w, 0);
    quad([[hw, y0, hd], [hw, y0, -hd], [hw, h, -hd], [hw, h, hd]], 1, 0, 0, d, 0);
    quad([[-hw, y0, -hd], [-hw, y0, hd], [-hw, h, hd], [-hw, h, -hd]], -1, 0, 0, d, 0);
    quad([[-hw, h, hd], [hw, h, hd], [hw, h, -hd], [-hw, h, -hd]], 0, 1, 0, w, 1);
  }
  mesh(mat: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('aux', new THREE.Float32BufferAttribute(this.a, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i);
    const m = new THREE.Mesh(g, mat); m.frustumCulled = false; return m;
  }
}
const h21 = (p: any) => { const q: any = fract(p.mul(vec2(0.1031, 0.1030))), d = dot(q, q.yx.add(33.33)); return fract(q.x.add(d).mul(q.y.add(d)).mul(3.7)); };
/** Walls, glass and lit windows from the face coordinates in metres. Far away the grid melts to its average so it does not shimmer. */
function facadeMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const a = attribute('aux', 'vec3') as any, seed = floor(a.x.add(0.5)), style = a.y, roof = a.z, wallC = attribute('color', 'vec3') as any, f = uv() as any;
  const tower = step(float(0.5), style).mul(step(style, float(1.5))), plain = step(float(1.5), style), shop = float(1).sub(tower).sub(plain);
  const cellSize = mix(vec2(3.3, 3.4), vec2(2.4, 3.7), tower), cell: any = floor(f.div(cellSize)), g: any = fract(f.div(cellSize));
  const inX = (lo: any, hi: any) => step(lo, g.x).mul(step(g.x, hi)), inY = (lo: any, hi: any) => step(lo, g.y).mul(step(g.y, hi));
  const ground = step(f.y, float(3.4)).mul(step(float(0), f.y)).mul(shop); // the shopfront floor
  const winShop = mix(inX(float(0.2), float(0.8)).mul(inY(float(0.3), float(0.82))), inX(float(0.05), float(0.95)).mul(inY(float(0.1), float(0.8))), ground);
  const winTower = inX(float(0.05), float(0.95)).mul(inY(float(0.14), float(0.9)));
  const above = step(float(0), f.y);
  const win = mix(winShop, winTower, tower).mul(float(1).sub(plain)).mul(float(1).sub(roof)).mul(above);
  const r1 = h21(cell.add(seed.mul(3.0)).add(0.5)), r2 = h21(cell.add(seed.mul(7.0)).add(vec2(41.5, 17.5)));
  const litAt = mix(mix(float(0.55), float(0.15), ground), float(0.66), tower), lit = step(litAt, r1);
  const far = smoothstep(float(420), float(1500), length(cameraPosition.sub(positionWorld)));
  const winF = mix(win, mix(float(0.36), float(0.72), tower).mul(float(1).sub(plain)).mul(float(1).sub(roof)), far), litF = mix(lit, float(1).sub(litAt), far);
  const glass = mix(vec3(0.03, 0.045, 0.06), vec3(0.07, 0.055, 0.04), step(float(0.5), fract(seed.mul(0.371))));
  const floorLine = float(1).sub(tower.mul(step(g.y, float(0.06))).mul(0.35)); // spandrel shadow line on towers
  m.colorNode = mix(mix(wallC.mul(floorLine), glass, winF), vec3(0.16, 0.155, 0.15), roof);
  m.roughnessNode = mix(float(0.86), float(0.1), winF); m.metalnessNode = winF.mul(mix(float(0.1), float(0.75), tower));
  const warm = mix(vec3(1.0, 0.66, 0.36), vec3(0.72, 0.84, 1.0), step(float(0.86), r2));
  m.emissiveNode = warm.mul(winF).mul(litF).mul(r2.mul(0.6).add(0.45)).mul(mix(float(1.0), float(0.62), ground));
  return m;
}

// ---------------------------------------------------------------- repeated things
function frond(L: number) {
  const g = new THREE.PlaneGeometry(L, 0.9, 4, 2).rotateX(-Math.PI / 2).translate(L / 2, 0, 0), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const t = p.getX(i) / L, z = p.getZ(i) * Math.sqrt(Math.max(0.02, Math.sin(Math.PI * Math.min(1, t * 0.96 + 0.04)))); p.setXYZ(i, p.getX(i) * (1 - 0.12 * t * t), L * (0.42 * t - 0.72 * t * t) - Math.abs(z) * 0.55, z); }
  g.computeVertexNormals(); return g;
}
function palmGeo() {
  const gs: THREE.BufferGeometry[] = [], N = 4, bend = (t: number) => t * t * 1.3;
  for (let i = 0; i < N; i++) gs.push(prep(new THREE.CylinderGeometry(0.2 - i * 0.02, 0.22 - i * 0.02, 2.1, 6, 1, true), 0x6e5238, T(bend((i + 0.5) / N), 1.02 + i * 2.0, 0, 0, 0, -0.08 * i)));
  const top = [bend(1), N * 2.0 + 0.1];
  for (let k = 0; k < 10; k++) gs.push(prep(frond(3.1 + (k % 3) * 0.4), 0x2f5a24, T(top[0], top[1], 0, 0, k * Math.PI * 2 / 10 + 0.2, 0.25 - (k % 4) * 0.16), 0x5d8a34));
  gs.push(prep(new THREE.IcosahedronGeometry(0.34, 1), 0x4a3a24, T(top[0], top[1] - 0.15, 0)));
  return join(gs);
}
function cactusGeo() {
  const c = 0x3f6b3f, c2 = 0x5b8a52;
  return join([prep(cyl(0.27, 0.33, 3.7, 7), c, T(0, 1.85, 0), c2), prep(new THREE.SphereGeometry(0.27, 7, 4), c2, T(0, 3.7, 0)),
    prep(cyl(0.16, 0.16, 0.8, 7), c, T(0.62, 1.7, 0, 0, 0, Math.PI / 2)), prep(cyl(0.15, 0.17, 1.4, 6), c, T(1.02, 2.4, 0), c2), prep(new THREE.SphereGeometry(0.15, 6, 3), c2, T(1.02, 3.1, 0)),
    prep(cyl(0.14, 0.14, 0.6, 7), c, T(-0.52, 1.25, 0, 0, 0, Math.PI / 2)), prep(cyl(0.13, 0.15, 0.9, 6), c, T(-0.82, 1.7, 0), c2), prep(new THREE.SphereGeometry(0.13, 6, 3), c2, T(-0.82, 2.15, 0))]);
}
const shrubGeo = (hex: number, hex2: number) => join([prep(new THREE.IcosahedronGeometry(0.62, 1), hex, T(0, 0.3, 0, 0, 0, 0, 1, 0.7, 1), hex2), prep(new THREE.IcosahedronGeometry(0.46, 0), hex, T(0.55, 0.22, 0.2, 0, 1, 0, 1, 0.7, 1), hex2), prep(new THREE.IcosahedronGeometry(0.4, 0), hex, T(-0.4, 0.2, -0.4, 0, 2, 0, 1, 0.7, 1), hex2)]);
const treeGeo = () => join([prep(cyl(0.13, 0.22, 2.8, 7), 0x4a3828, T(0, 1.4, 0)), prep(cyl(0.07, 0.11, 1.6, 6), 0x4a3828, T(0.5, 2.9, 0, 0, 0, -0.7)), prep(cyl(0.07, 0.11, 1.6, 6), 0x4a3828, T(-0.45, 2.9, 0.2, 0, 0, 0.7)),
  prep(new THREE.IcosahedronGeometry(1, 2), 0x3f5526, T(0, 3.9, 0, 0, 0, 0, 2.6, 0.6, 2.6), 0x6c8238), prep(new THREE.IcosahedronGeometry(1, 2), 0x3f5526, T(1.6, 3.5, 0.5, 0, 0, 0, 1.6, 0.45, 1.6), 0x6c8238), prep(new THREE.IcosahedronGeometry(1, 2), 0x3f5526, T(-1.5, 3.55, -0.4, 0, 0, 0, 1.7, 0.45, 1.5), 0x6c8238)]);
/** body takes the instance colour (clothes); legs are darker; head and hands are a second mesh */
const personBody = () => join([prep(box(0.15, 0.86, 0.17), 0x40434c, T(0.095, 0.43, 0)), prep(box(0.15, 0.86, 0.17), 0x40434c, T(-0.095, 0.43, 0)), prep(cyl(0.2, 0.16, 0.62, 8), 0xffffff, T(0, 1.16, 0, 0, 0, 0, 1, 1, 0.62)),
  prep(box(0.09, 0.6, 0.09), 0xe8e8e8, T(0.25, 1.15, 0, 0, 0, 0.1)), prep(box(0.09, 0.6, 0.09), 0xe8e8e8, T(-0.25, 1.15, 0, 0, 0, -0.1))]);
const personSkin = () => join([prep(new THREE.SphereGeometry(0.115, 8, 6), 0xffffff, T(0, 1.62, 0, 0, 0, 0, 1, 1.12, 1)), prep(cyl(0.05, 0.06, 0.1, 6), 0xffffff, T(0, 1.5, 0)), prep(box(0.08, 0.1, 0.08), 0xffffff, T(0.285, 0.84, 0)), prep(box(0.08, 0.1, 0.08), 0xffffff, T(-0.285, 0.84, 0))]);
function carBody() {
  const body = new THREE.BoxGeometry(1.78, 0.46, 4.3, 1, 1, 4), bp = body.attributes.position;
  for (let i = 0; i < bp.count; i++) { const z = bp.getZ(i), y = bp.getY(i), e = Math.max(0, Math.abs(z) - 1.1) / 1.05; if (y > 0) bp.setY(i, y - e * e * (z > 0 ? 0.13 : 0.06)); bp.setX(i, bp.getX(i) * (1 - e * e * 0.1)); }
  body.computeVertexNormals();
  const cab = new THREE.BoxGeometry(1.56, 0.48, 2.5), cp = cab.attributes.position;
  for (let i = 0; i < cp.count; i++) if (cp.getY(i) > 0) { cp.setX(i, cp.getX(i) * 0.8); cp.setZ(i, cp.getZ(i) * 0.56 - 0.08); }
  cab.computeVertexNormals();
  const gs = [prep(body, 0xffffff, T(0, 0.54, 0)), prep(cab, 0x12151a, T(0, 1.0, -0.2)), prep(box(1.2, 0.035, 1.36), 0xffffff, T(0, 1.25, -0.28)), prep(box(1.8, 0.1, 4.2), 0x0e0f11, T(0, 0.3, 0))];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) gs.push(prep(cyl(0.33, 0.33, 0.24, 14), 0x0c0c0d, T(sx * 0.82, 0.33, sz * 1.34, 0, 0, Math.PI / 2)), prep(cyl(0.2, 0.2, 0.25, 10), 0x8a8d90, T(sx * 0.825, 0.33, sz * 1.34, 0, 0, Math.PI / 2)));
  return join(gs);
}
const carHead = () => join([prep(box(0.34, 0.13, 0.06), 0xffffff, T(0.6, 0.6, 2.13)), prep(box(0.34, 0.13, 0.06), 0xffffff, T(-0.6, 0.6, 2.13))]);
const carTail = () => join([prep(box(0.4, 0.1, 0.06), 0xffffff, T(0.58, 0.66, -2.14)), prep(box(0.4, 0.1, 0.06), 0xffffff, T(-0.58, 0.66, -2.14))]);
const lampPole = () => join([prep(cyl(0.06, 0.09, 6.2, 8), 0x2a2c30, T(0, 3.1, 0)), prep(box(1.5, 0.08, 0.08), 0x2a2c30, T(0.7, 6.16, 0))]);
const lampHead = () => prep(box(0.55, 0.07, 0.24), 0xffffff, T(1.3, 6.09, 0));
function rotorGeo() {
  const gs = [prep(new THREE.SphereGeometry(1.5, 10, 8), 0xe9e4d8)];
  for (let k = 0; k < 3; k++) { const b = box(2.1, 31, 0.36).translate(0, 16.5, 0), p = b.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - 0.72 * p.getY(i) / 32)); gs.push(prep(b, 0xe9e4d8, T(0, 0, 0, 0, 0, k * Math.PI * 2 / 3))); }
  return join(gs);
}
const turbineGeo = () => join([prep(cyl(1.0, 1.9, 72, 14), 0xe9e4d8, T(0, 36, 0), 0xf4f0e6), prep(box(2.4, 2.6, 6.4), 0xe9e4d8, T(0, 72.6, 0.6))]);
function pylonGeo() {
  const gs: THREE.BufferGeometry[] = [], c = 0x7f8388;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) gs.push(prep(bar(V(sx * 3, 0, sz * 3), V(sx * 0.5, 25, sz * 0.5), 0.22), c));
  for (const y of [7, 14, 20]) { const r = 3 - y * 0.1; for (const s of [-1, 1]) { gs.push(prep(bar(V(-r, y, s * r), V(r, y, s * r), 0.14), c)); gs.push(prep(bar(V(s * r, y, -r), V(s * r, y, r), 0.14), c)); gs.push(prep(bar(V(-r, y - 6.5, s * r), V(r, y, s * r), 0.12), c)); } }
  gs.push(prep(box(12, 0.3, 0.3), c, T(0, 21.5, 0)), prep(box(8, 0.3, 0.3), c, T(0, 25.2, 0)));
  return join(gs);
}
function balloonGeo() {
  const pts: THREE.Vector2[] = []; for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(new THREE.Vector2(9.4 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.6)), 0.85) + 1.1 * (1 - t), t * 21)); }
  const env = new THREE.LatheGeometry(pts, 16).toNonIndexed(); env.deleteAttribute('uv'); const p = env.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) { const a = Math.atan2(p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2), p.getX(i) + p.getX(i + 1) + p.getX(i + 2)), k = Math.floor((a / (Math.PI * 2) + 1) * 8) % 2 ? 1 : 0.42; col.fill(k, i * 3, i * 3 + 9); }
  env.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return join([env, prep(box(1.7, 1.3, 1.7), 0x6b4a2a, T(0, -4.2, 0)), ...[-1, 1].flatMap(sx => [-1, 1].map(sz => prep(bar(V(sx * 0.8, -3.6, sz * 0.8), V(sx * 1.3, 0.4, sz * 1.3), 0.05), 0x3a2a1a)))]);
}
function hullGeo(L: number) {
  const g = new THREE.BoxGeometry(2.1, 1.0, L, 2, 2, 6), p = g.attributes.position, h = L / 2;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i), y = p.getY(i), t = Math.max(0, (z - h * 0.2) / (h * 0.8)); p.setX(i, p.getX(i) * (1 - Math.pow(t, 1.6) * 0.94) * (y < 0 ? 0.62 : 1)); if (y < 0) p.setY(i, y + t * t * 0.45); }
  g.computeVertexNormals(); return g;
}
const motorBoat = () => join([prep(hullGeo(6), 0xf2efe8, T(0, 0.25, 0), 0xffffff), prep(box(1.5, 0.75, 1.9), 0xf2efe8, T(0, 1.05, -0.5)), prep(box(1.52, 0.3, 1.5), 0x14202a, T(0, 1.18, -0.42)), prep(box(2.14, 0.1, 6.02), 0xff6a2a, T(0, 0.55, -0.02, 0, 0, 0, 1, 1, 0.74))]);
function sailBoat() {
  const tri = (a: number[], b: number[], c: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...b], 3)); g.computeVertexNormals(); return prep(g, 0xf6efe0); };
  return join([prep(hullGeo(7.5), 0xf2efe8, T(0, 0.25, 0), 0xffffff), prep(cyl(0.06, 0.08, 9.4, 6), 0xd8d2c4, T(0, 5.4, 0.4)), prep(cyl(0.04, 0.04, 3.6, 5), 0xd8d2c4, T(0, 1.75, -1.4, Math.PI / 2)),
    tri([0.03, 1.9, 0.3], [0.03, 9.9, 0.3], [0.03, 1.9, -3.2]), tri([0.03, 1.5, 0.6], [0.03, 8.6, 0.5], [0.03, 1.5, 3.4])]);
}
const lightPlane = () => join([prep(cyl(0.6, 0.34, 7, 10), 0xf2efe8, T(0, 1.5, -0.4, Math.PI / 2)), prep(new THREE.SphereGeometry(0.6, 10, 8), 0xff6a2a, T(0, 1.5, 3.1, 0, 0, 0, 1, 1, 1.5)), prep(box(10.4, 0.14, 1.5), 0xf2efe8, T(0, 2.1, 1.2)),
  prep(box(3.6, 0.1, 0.95), 0xf2efe8, T(0, 1.75, -3.5)), prep(box(0.1, 1.5, 1.1), 0xff6a2a, T(0, 2.4, -3.5)), prep(box(1.0, 0.5, 1.2), 0x14202a, T(0, 2.05, 1.5)),
  prep(cyl(0.05, 0.05, 1.1, 5), 0x2a2c30, T(0.9, 0.6, 1.3)), prep(cyl(0.05, 0.05, 1.1, 5), 0x2a2c30, T(-0.9, 0.6, 1.3)), prep(cyl(0.24, 0.24, 0.16, 10), 0x0c0c0d, T(0.9, 0.24, 1.3, 0, 0, Math.PI / 2)), prep(cyl(0.24, 0.24, 0.16, 10), 0x0c0c0d, T(-0.9, 0.24, 1.3, 0, 0, Math.PI / 2))]);
const buoyGeo = () => join([prep(cyl(0.55, 0.75, 1.0, 12), 0xffffff, T(0, 0.3, 0)), prep(new THREE.ConeGeometry(0.42, 1.9, 10), 0xffffff, T(0, 1.75, 0))]);

interface Item { x: number; y: number; z: number; ry?: number; s?: number; sy?: number; color?: number }
export interface Scenery { /** all = show everything once, so every pipeline is built before it is needed */
  update(t: number, dt: number, focus: THREE.Vector3, sunDir: THREE.Vector3, all?: boolean): void; colliders: Collider[]; traffic: { x: number; z: number; on: boolean }[] }

export function buildScenery(scene: THREE.Scene): Scenery {
  const root = new THREE.Group(); root.name = 'scenery'; scene.add(root);
  const R = rng(2026), colliders: Collider[] = [];
  const chunks: { o: THREE.Object3D; z0: number; z1: number; ahead: number }[] = [];
  const reg = (o: THREE.Object3D, z0: number, z1: number, ahead = 2600) => { root.add(o); chunks.push({ o, z0, z1, ahead }); return o; };

  // ---- materials
  const facade = facadeMaterial();
  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05 });
  const pave = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3 });
  const veg = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  { const h = max(float(0), (positionLocal as any).y), ph = (instanceIndex as any).toFloat().mul(1.73), amt = h.mul(h).mul(0.0042); // the wind: tall things sway, low ones barely
    veg.positionNode = (positionLocal as any).add(vec3(sin(time.mul(1.1).add(ph)).mul(amt), 0, cos(time.mul(0.83).add(ph.mul(1.3))).mul(amt.mul(0.7)))); }
  const glow = (hex: number, k: number) => new THREE.MeshStandardMaterial({ color: 0x100804, emissive: hex, emissiveIntensity: k });
  const warmGlow = glow(0xffb060, 4.2), whiteGlow = glow(0xfff2dc, 5), redGlow = glow(0xff2a14, 4), greenGlow = glow(0x30ff7a, 3.2);
  const blink = new THREE.MeshStandardNodeMaterial({ color: 0x100404 }); blink.emissiveNode = vec3(1, 0.1, 0.05).mul(step(float(0.55), fract(time.mul(0.55).add((instanceIndex as any).toFloat().mul(0.37))))).mul(7);

  /** instanced, cut into buckets along the route so far-off ones are not drawn */
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = V(), P = V(), C = new THREE.Color();
  function inst(geo: THREE.BufferGeometry, mat: THREE.Material, items: Item[], ahead = 1500, size = 800) {
    const by = new Map<number, Item[]>(); for (const it of items) { const k = Math.floor(it.z / size); (by.get(k) ?? by.set(k, []).get(k)!).push(it); }
    for (const [k, list] of by) {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((it, i) => { Q.setFromAxisAngle(UP, it.ry ?? 0); const s = it.s ?? 1; M.compose(P.set(it.x, it.y, it.z), Q, S.set(s, it.sy ?? s, s)); im.setMatrixAt(i, M); if (it.color !== undefined) im.setColorAt(i, C.setHex(it.color)); });
      im.frustumCulled = false; reg(im, k * size, (k + 1) * size, ahead);
    }
  }
  /** instanced and re-posed every frame */
  const live = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number) => { const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); root.add(im); return im; };
  const ground = (x: number, z: number) => heightAt(x, z);

  // ---- collections filled by the districts below
  const palms: Item[] = [], cacti: Item[] = [], shrubs: Item[] = [], dry: Item[] = [], trees: Item[] = [], lamps: Item[] = [], parked: Item[] = [], crowd: Item[] = [], misc: { g: THREE.BufferGeometry; z: number }[] = [], paving: { g: THREE.BufferGeometry; z: number }[] = [];
  const CLOTHES = [0xe8e2d4, 0xff6a2a, 0x2f6f8f, 0x8a3b2e, 0x3d4a3a, 0xd9a441, 0x5a4a7a, 0x1e2a3a, 0xc9c2b4, 0x7a8f6a], PAINT = [0xe8e2d4, 0x8a8f94, 0x1c1f24, 0xb5371f, 0x2f6f8f, 0xd9a441, 0xf4f0e6, 0x4a5a44];
  const SKIN = [0xf1c9a5, 0xd9a47a, 0xb9805a, 0x8d5a3b, 0x6a4028];
  const pick = <X,>(a: X[]) => a[Math.floor(R() * a.length)];
  const person = (x: number, z: number, y = ground(x, z)) => crowd.push({ x, y, z, ry: R() * 6.28, s: 0.94 + R() * 0.14, color: pick(CLOTHES) });

  // ---- signs: one atlas of shop names, lit
  const WORDS = ['CAFE', 'DINER', 'GARAGE', 'MARKET', 'BOOKS', 'TOOLS', 'FUEL', 'MOTEL', 'BAKERY', 'TEA', 'REPAIRS', 'CHEMIST', 'HOTEL', 'BAR', 'RADIO', 'MAPS'];
  const signMat = (() => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const x = c.getContext('2d')!;
    const sty: [string, string][] = [['#16181c', '#ff8a4a'], ['#f2ead8', '#1a1c20'], ['#7a1f14', '#ffe9c8'], ['#123a44', '#bff3ea'], ['#1a1c20', '#ffd27a'], ['#e9dfc8', '#8a2a1a']];
    WORDS.forEach((w, i) => { const cx = (i % 4) * 256, cy = Math.floor(i / 4) * 128, [bg, fg] = sty[i % sty.length]; x.fillStyle = bg; x.fillRect(cx, cy, 256, 128); x.strokeStyle = fg; x.lineWidth = 4; x.strokeRect(cx + 9, cy + 9, 238, 110);
      x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; let f = 78; x.font = `700 ${f}px system-ui, "Segoe UI", sans-serif`; while (x.measureText(w).width > 206) { f -= 4; x.font = `700 ${f}px system-ui, "Segoe UI", sans-serif`; } x.fillText(w, cx + 128, cy + 68); });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.6 });
  })();
  const signs: { g: THREE.BufferGeometry; z: number }[] = [];
  const sign = (x: number, y: number, z: number, w: number, yaw: number) => {
    const i = Math.floor(R() * WORDS.length), g = new THREE.PlaneGeometry(w, w / 2), u = g.attributes.uv, u0 = (i % 4) / 4, v0 = 1 - (Math.floor(i / 4) + 1) / 4;
    for (let k = 0; k < u.count; k++) u.setXY(k, u0 + u.getX(k) / 4, v0 + u.getY(k) / 4);
    signs.push({ g: g.applyMatrix4(T(x, y, z, 0, yaw)), z });
  };
  /** a paved strip beside the road, laid on the ground */
  function apron(z0: number, z1: number, la: number, lb: number, hex: number) {
    const nz = Math.max(2, Math.round((z1 - z0) / 7)), nl = Math.max(1, Math.round(Math.abs(lb - la) / 5)), pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= nz; i++) for (let j = 0; j <= nl; j++) { const p = at(z0 + (z1 - z0) * i / nz, la + (lb - la) * j / nl); pos.push(p.x, ground(p.x, p.z) + 0.07, p.z); }
    for (let i = 0; i < nz; i++) for (let j = 0; j < nl; j++) { const a = i * (nl + 1) + j, b = a + nl + 1; if (lb > la) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    paving.push({ g: prep(g, hex), z: z0 });
  }
  const WALLS = [0xd9cdb8, 0xc9a98a, 0xb86e4c, 0xe6dcc8, 0xa9b3ae, 0xcbb38f, 0x9c5a44, 0xd4c4a8], AWN = [0xff6a2a, 0x2f6f8f, 0xe8e2d4, 0x7a1f14, 0x3d6a4a];

  /** a row of shops and houses along one side of the road, fronts to the road */
  function shopRow(bx: Boxes, z0: number, z1: number, side: number, lat0: number, facing = side, onShelf?: (z: number) => number) {
    let z = z0 + R() * 4;
    while (z < z1 - 6) {
      const w = 7 + R() * 9, d = 7 + R() * 5, floors = 1 + Math.floor(R() * R() * 3.4), h = floors * 3.4 + 0.5, zc = z + w / 2;
      if (R() < 0.12) { const p = at(zc, side * ((onShelf?.(zc) ?? lat0) + 4)); trees.push({ x: p.x, y: ground(p.x, p.z), z: p.z, ry: R() * 6, s: 0.9 + R() * 0.5 }); z += w + 2; continue; } // an empty lot with a tree
      const lat = (onShelf?.(zc) ?? lat0) + d / 2, p = at(zc, side * lat), yaw = p.yaw - facing * Math.PI / 2, y = ground(p.x, p.z), seed = R();
      bx.add(p.x, y, p.z, w, h, d, yaw, pick(WALLS), 0, seed, 3);
      if (R() < 0.35) bx.add(p.x, y + h, p.z, w * 0.5, 1.3, d * 0.5, yaw, 0x8a8f94, 2, seed, 0); // roof plant
      const fx = Math.sin(yaw), fz = Math.cos(yaw); // which way the front looks
      bx.add(p.x + fx * (d / 2 + 0.75), y + 2.95, p.z + fz * (d / 2 + 0.75), w * 0.92, 0.14, 1.5, yaw, pick(AWN), 2, seed, 0);
      sign(p.x + fx * (d / 2 + 0.09), y + 3.4 + 0.72, p.z + fz * (d / 2 + 0.09), Math.min(w * 0.6, 4.4), yaw);
      colliders.push({ x: p.x, z: p.z, r: Math.min(w, d) * 0.56, top: y + h });
      if (R() < 0.7) { const q = at(zc + (R() - 0.5) * w * 0.6, side * (lat - d / 2 - 1.2 - R() * 1.4)); person(q.x, q.z); }
      z += w + (R() < 0.25 ? 3 + R() * 4 : 0.4);
    }
  }
  /** a road town: paving, shops both sides, lights, palms, parked cars, people */
  function town(z0: number, z1: number) {
    const bx = new Boxes();
    for (const s of [-1, 1]) {
      apron(z0, z1, s * 4.6, s * 13.5, 0x4a4743); shopRow(bx, z0, z1, s, 13.5);
      for (let z = z0 + 6; z < z1; z += 26) { const p = at(z, s * 12.4); lamps.push({ x: p.x, y: ground(p.x, p.z), z: p.z, ry: p.yaw + (s > 0 ? Math.PI : 0) }); }
      for (let z = z0 + 14; z < z1; z += 13 + R() * 9) { const p = at(z, s * 11.6); palms.push({ x: p.x, y: ground(p.x, p.z), z: p.z, ry: R() * 6.28, s: 0.8 + R() * 0.45 }); }
      for (let z = z0 + 8; z < z1 - 8; z += 6.2 + (R() < 0.5 ? 0 : 6 + R() * 14)) { const p = at(z, s * 7.2); parked.push({ x: p.x, y: ground(p.x, p.z) + 0.07, z: p.z, ry: p.yaw + (s > 0 ? Math.PI : 0), color: pick(PAINT) }); }
      for (let i = 0; i < (z1 - z0) / 16; i++) { const p = at(z0 + R() * (z1 - z0), s * (9.4 + R() * 3)); person(p.x, p.z); }
    }
    const m = bx.mesh(facade); m.castShadow = false; reg(m, z0, z1);
  }
  TOWNS.forEach(t => town(t.z0, t.z1));
  { // a fuel stop at the edge of the first town and a water tower by the second
    const p = at(-205, -24), y = ground(p.x, p.z), bx = new Boxes();
    bx.add(p.x, y + 4.6, p.z, 15, 0.5, 9, p.yaw, 0xe8e2d4, 2, 0.3); bx.add(p.x, y + 4.4, p.z, 15.1, 0.22, 9.1, p.yaw, 0xff6a2a, 2, 0.3);
    for (const sx of [-5.5, 5.5]) for (const sz of [-3, 3]) { const q = at(-205 + sz, -24 + sx); bx.add(q.x, y, q.z, 0.4, 4.6, 0.4, p.yaw, 0x8a8f94, 2, 0.3, 2); }
    for (const sz of [-2.4, 2.4]) { const q = at(-205 + sz, -24); bx.add(q.x, y, q.z, 0.7, 1.5, 1.1, p.yaw, 0xb5371f, 2, 0.3, 1); }
    reg(bx.mesh(facade), -260, -150);
    const w = at(1700, 44), wy = ground(w.x, w.z), gs = [prep(cyl(4.2, 4.2, 5, 18), 0xd9cdb8, T(w.x, wy + 19, w.z), 0xe8e2d4), prep(new THREE.ConeGeometry(4.5, 1.8, 18), 0x8a3b2e, T(w.x, wy + 22.4, w.z))];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) gs.push(prep(bar(V(w.x + sx * 4.4, wy - 1, w.z + sz * 4.4), V(w.x + sx * 2.8, wy + 16.6, w.z + sz * 2.8), 0.3), 0x6a6e73));
    misc.push({ g: join(gs), z: 1700 }); colliders.push({ x: w.x, z: w.z, r: 5, top: wy + 24 });
    for (let i = 0; i < 46; i++) { const a = R() * 6.28, r = 22 + R() * 70, q = at(1730 + Math.sin(a) * r, (R() < 0.5 ? -1 : 1) * (52 + Math.abs(Math.cos(a)) * r)); palms.push({ x: q.x, y: ground(q.x, q.z), z: q.z, ry: R() * 6.28, s: 0.8 + R() * 0.6 }); }
  }

  // ---- the dunes: a wind farm, a power line, traffic comes later
  const turbines: { x: number; y: number; z: number; ry: number; ph: number; sp: number }[] = [];
  for (let i = 0; i < 13; i++) { const z = 480 + i * 78 + R() * 30, p = at(z, (i % 2 ? 1 : -1) * (170 + R() * 380)); turbines.push({ x: p.x, y: ground(p.x, p.z), z: p.z, ry: 0.5 + R() * 0.25, ph: R() * 6, sp: 0.8 + R() * 0.5 }); colliders.push({ x: p.x, z: p.z, r: 2.4, top: ground(p.x, p.z) + 74 }); }
  inst(turbineGeo(), solid, turbines.map(t => ({ x: t.x, y: t.y - 1, z: t.z, ry: t.ry })), 4500);
  const rotors = live(rotorGeo(), solid, turbines.length);
  { const py: Item[] = [], wire = box(1, 1, 1).translate(0, 0.5, 0), spans: THREE.Matrix4[] = []; let prev: THREE.Vector3[] | null = null;
    for (let z = -820; z < 2700; z += 115) { if (TOWNS.some(t => z > t.z0 - 40 && z < t.z1 + 40)) { prev = null; continue; }
      const p = at(z, -36), y = ground(p.x, p.z), c = Math.cos(p.yaw), s = Math.sin(p.yaw); py.push({ x: p.x, y: y - 0.5, z: p.z, ry: p.yaw });
      const tips = [[-5.8, 21.2], [5.8, 21.2], [-3.8, 24.9], [3.8, 24.9]].map(([lx, ly]) => V(p.x + lx * c, y + ly, p.z - lx * s));
      if (prev) tips.forEach((b, k) => { const a = prev![k], d = b.clone().sub(a), len = d.length(); spans.push(new THREE.Matrix4().compose(a, new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()), V(0.05, len, 0.05))); });
      prev = tips; }
    inst(pylonGeo(), solid, py, 2600);
    const wires = new THREE.InstancedMesh(wire, new THREE.MeshBasicMaterial({ color: 0x1a1a1c }), spans.length); spans.forEach((m, i) => wires.setMatrixAt(i, m)); wires.frustumCulled = false; reg(wires, -900, 2700); }

  // ---- the canyon: market stalls where it widens, footbridges overhead
  { const bx = new Boxes(), inner = (z: number, sg: number) => 13 + 7 * (0.5 + 0.5 * Math.sin(z * 0.023 + sg * 1.7));
    for (const zc of [3560, 4040, 4540, 5010]) for (const side of [-1, 1]) {
      let best = zc, w = 0; for (let z = zc - 130; z < zc + 130; z += 6) if (inner(z, side) > w) { w = inner(z, side); best = z; }
      if (w < 18.5) continue;
      for (let k = -2; k <= 2; k++) { const z = best + k * 5.2, lat = Math.min(inner(z, side) - 2.4, 14.5), p = at(z, side * lat), yaw = p.yaw - side * Math.PI / 2, y = ground(p.x, p.z), seed = R(), fx = Math.sin(yaw), fz = Math.cos(yaw);
        bx.add(p.x, y, p.z, 4.4, 3.3, 3.2, yaw, pick(WALLS), 0, seed, 2); bx.add(p.x + fx * 2.3, y + 2.75, p.z + fz * 2.3, 4.3, 0.12, 1.5, yaw, pick(AWN), 2, seed);
        if (k % 2 === 0) sign(p.x + fx * 1.69, y + 3.9, p.z + fz * 1.69, 3, yaw);
        colliders.push({ x: p.x, z: p.z, r: 1.9, top: y + 4 }); const q = at(z + R() * 3 - 1.5, side * (lat - 3.4 - R())); person(q.x, q.z); }
      for (const dz of [-16, 16]) { const p = at(best + dz, side * 8.2); lamps.push({ x: p.x, y: ground(p.x, p.z), z: p.z, ry: p.yaw + (side > 0 ? Math.PI : 0), s: 0.8 }); }
    }
    reg(bx.mesh(facade), 3300, 5300);
    for (const z of [3420, 3900, 4320, 4780, 5180]) { const yaw = pathYaw(z), x = pathX(z), y = ground(x, z) + 27, half = Math.max(inner(z, 1), inner(z, -1)) + 17, L = half * 2, c = 0x3a3d42;
      const gs = [prep(box(L, 0.3, 2.6), 0x5a4a3a), prep(box(L, 0.08, 0.08), c, T(0, 1.15, 1.25)), prep(box(L, 0.08, 0.08), c, T(0, 1.15, -1.25)), prep(box(L, 1.3, 0.16), c, T(0, -0.8, 1.2)), prep(box(L, 1.3, 0.16), c, T(0, -0.8, -1.2))];
      for (let u = -half; u <= half; u += 3.2) for (const s of [-1.25, 1.25]) gs.push(prep(box(0.07, 1.15, 0.07), c, T(u, 0.6, s)));
      misc.push({ g: join(gs).applyMatrix4(T(x, y, z, 0, yaw)), z });
      for (let k = 0; k < 3; k++) { const q = at(z + (R() - 0.5), (R() - 0.5) * half); crowd.push({ x: q.x, y: y + 0.15, z: q.z, ry: R() * 6, color: pick(CLOTHES) }); } }
  }

  // ---- the harbour: a waterfront street on the shelf above the beach, piers, moored boats, a lighthouse
  const shelf = (z: number) => { for (let l = 90; l < 760; l += 3) { const p = at(z, l); if (heightAt(p.x, p.z) > 3.7) return l + 5; } return 400; };
  const waterline = (z: number) => { for (let l = 60; l < 760; l += 2) { const p = at(z, l); if (heightAt(p.x, p.z) > WATER - 0.6) return l; } return 380; };
  const moored: { x: number; z: number; ry: number; ph: number }[] = [];
  let beam: THREE.Group | null = null;
  { const bx = new Boxes(), { z0, z1 } = HARBOUR;
    shopRow(bx, z0, z1, 1, 0, 1, z => shelf(z) + 7);
    reg(bx.mesh(facade), z0, z1, 3200);
    for (let z = z0; z < z1; z += 24) { const p = at(z, shelf(z) + 3); lamps.push({ x: p.x, y: ground(p.x, p.z), z: p.z, ry: p.yaw }); }
    for (let z = z0 + 9; z < z1; z += 11 + R() * 10) { const p = at(z, shelf(z) + 1 + R() * 3); palms.push({ x: p.x, y: ground(p.x, p.z), z: p.z, ry: R() * 6.28, s: 0.85 + R() * 0.5 }); }
    for (let i = 0; i < 46; i++) { const z = z0 + R() * (z1 - z0), p = at(z, shelf(z) + 1 + R() * 5); person(p.x, p.z); }
    for (let z = z0 + 40; z < z1; z += 92) { // piers out over the water
      const l0 = waterline(z) + 6, len = 62, a = at(z, l0), b = at(z, l0 - len), yaw = a.yaw, gs = [prep(box(len + 8, 0.25, 3.2), 0x7a6248, T((a.x + b.x) / 2, 0.95, (a.z + b.z) / 2, 0, yaw))];
      for (let u = 0; u <= len; u += 7) for (const s of [-1.4, 1.4]) { const q = at(z + s, l0 - u); gs.push(prep(cyl(0.16, 0.16, 5.5, 6), 0x4a3828, T(q.x, -1.6, q.z))); }
      misc.push({ g: join(gs), z });
      for (let u = 14; u < len; u += 12) for (const s of [-1, 1]) if (R() < 0.75) { const q = at(z + s * 4.6, l0 - u); if (depthAt(q.x, q.z) > 1) moored.push({ x: q.x, z: q.z, ry: yaw + Math.PI / 2 * (R() < 0.5 ? 1 : -1) + (R() - 0.5) * 0.2, ph: R() * 6 }); }
      for (let k = 0; k < 4; k++) { const q = at(z + (R() - 0.5) * 2, l0 - R() * len); crowd.push({ x: q.x, y: 1.08, z: q.z, ry: R() * 6, color: pick(CLOTHES) }); }
      for (const u of [0, len]) { const q = at(z + 1.2, l0 - u); lamps.push({ x: q.x, y: 1.0, z: q.z, ry: yaw, s: 0.62 }); }
    }
    // the lighthouse stands on its own rock at the head of the lake
    const lz = 8420, lp = at(lz, -128), ly = 4.5, gl = [prep(new THREE.IcosahedronGeometry(1, 2), 0x6e3f26, T(lp.x, -2, lp.z, 0, 0, 0, 13, 7, 13), 0x8a5234), prep(cyl(2.3, 3.6, 9, 18), 0xf2efe8, T(lp.x, ly + 4.5, lp.z)), prep(cyl(2.0, 2.3, 9, 18), 0xb5371f, T(lp.x, ly + 13.5, lp.z)), prep(cyl(1.75, 2.0, 8, 18), 0xf2efe8, T(lp.x, ly + 22, lp.z)),
      prep(cyl(3.1, 3.1, 0.35, 18), 0x2a2c30, T(lp.x, ly + 26.2, lp.z)), prep(new THREE.ConeGeometry(2.1, 2, 14), 0x2a2c30, T(lp.x, ly + 30.4, lp.z))];
    misc.push({ g: join(gl), z: lz }); colliders.push({ x: lp.x, z: lp.z, r: 12, top: ly + 31 });
    const lantern = new THREE.Mesh(cyl(1.5, 1.5, 2.8, 12), whiteGlow); lantern.position.set(lp.x, ly + 27.9, lp.z); reg(lantern, lz - 200, lz + 200, 4200);
    beam = new THREE.Group(); beam.position.set(lp.x, ly + 27.9, lp.z);
    const bm = new THREE.MeshBasicMaterial({ color: 0xfff0cc, transparent: true, opacity: 0.11, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    for (const s of [0, Math.PI]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(11, 0.5, 210, 18, 1, true).rotateX(Math.PI / 2).translate(0, 0, 105), bm); c.rotation.y = s; beam.add(c); }
    reg(beam, lz - 200, lz + 200, 4200);
  }
  const mooredMesh = live(motorBoat(), solid, moored.length);
  const buoyItems: Item[] = [], redL: Item[] = [], greenL: Item[] = [];
  for (let z = 6020; z < 8900; z += 170) for (const s of [-1, 1]) { const p = at(z, s * 44); if (depthAt(p.x, p.z) < 2) continue; buoyItems.push({ x: p.x, y: WATER, z: p.z, color: s > 0 ? 0xb5371f : 0x2f8f5a }); (s > 0 ? redL : greenL).push({ x: p.x, y: WATER + 2.85, z: p.z }); }
  inst(buoyGeo(), solid, buoyItems, 1800); inst(new THREE.SphereGeometry(0.22, 8, 6), redGlow, redL, 2600); inst(new THREE.SphereGeometry(0.22, 8, 6), greenGlow, greenL, 2600);
  const sails: { z0: number; lat: number; range: number; sp: number; ph: number }[] = [];
  for (let i = 0; i < 8; i++) { const z0 = 6300 + i * 300 + R() * 120, lat = (i % 2 ? 1 : -1) * (75 + R() * 60); if (depthAt(at(z0, lat).x, at(z0, lat).z) > 3) sails.push({ z0, lat, range: 90 + R() * 70, sp: 3 + R() * 2.5, ph: R() * 6 }); }
  const sailMesh = live(sailBoat(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }), sails.length);

  // ---- the city: blocks on a grid either side of the boulevard the flight follows; tallest in the middle
  const beacons: Item[] = [];
  { const bx = new Boxes(), { z0, z1, half, pitch, street } = CITY, lot = pitch - street, TW = [0x23272d, 0x3a3f46, 0x5a5348, 0x1c2430, 0x6b6257, 0x2c333b, 0x4a4640], mid = (z0 + z1) / 2;
    for (let iz = Math.ceil(z0 / pitch); (iz + 1) * pitch <= z1; iz++) for (let ix = Math.floor(-half / pitch) - 1; ix <= Math.ceil(half / pitch); ix++) {
      const cx = ix * pitch + street + lot / 2, cz = iz * pitch + street + lot / 2, lat = Math.abs(cx - pathX(cz));
      if (lat < 64 || lat > half) continue;
      const core = Math.exp(-Math.pow((cz - mid) / 620, 2)) * Math.exp(-Math.pow(lat / 420, 2)), y = ground(cx, cz), seed = R();
      if (R() < 0.07 + (1 - core) * 0.1) { for (let k = 0; k < 5; k++) trees.push({ x: cx + (R() - 0.5) * lot * 0.7, y, z: cz + (R() - 0.5) * lot * 0.7, ry: R() * 6, s: 1.2 + R() * 0.8 }); continue; } // a park
      if (core < 0.16 && R() < 0.75) { // low blocks at the edge: four buildings round a yard
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const w = lot * 0.42, h = 9 + R() * 22; bx.add(cx + sx * lot * 0.26, y, cz + sz * lot * 0.26, w, h, w, 0, pick(WALLS), 0, R(), 3); }
        colliders.push({ x: cx, z: cz, r: lot * 0.5, top: y + 26 }); continue;
      }
      const h = 34 + core * (150 + R() * 150) + R() * 30, w = lot * (0.55 + R() * 0.32), d = lot * (0.55 + R() * 0.32), hex = pick(TW);
      if (R() < 0.45 && h > 70) { const h1 = h * (0.45 + R() * 0.2); bx.add(cx, y, cz, w, h1, d, 0, hex, 1, seed, 3); bx.add(cx, y + h1, cz, w * 0.72, h - h1, d * 0.72, 0, hex, 1, seed + 0.31); if (R() < 0.5) bx.add(cx, y + h, cz, w * 0.4, h * 0.14, d * 0.4, 0, hex, 1, seed + 0.67); }
      else { bx.add(cx, y, cz, w, h, d, 0, hex, 1, seed, 3); bx.add(cx, y + h, cz, w * 0.5, 3, d * 0.5, 0, 0x4a4d52, 2, seed); }
      colliders.push({ x: cx, z: cz, r: Math.max(w, d) * 0.56, top: y + h });
      if (h > 120) { beacons.push({ x: cx, y: y + h * (R() < 0.3 ? 1.14 : 1) + 4.6, z: cz }); misc.push({ g: prep(cyl(0.12, 0.2, 9, 5), 0x2a2c30, T(cx, y + h + 2, cz)), z: cz }); }
    }
    reg(bx.mesh(facade), z0, z1, 7500);
    inst(new THREE.SphereGeometry(0.75, 8, 6), blink, beacons, 7500, 20000);
    for (const s of [-1, 1]) { apron(z0, z1, s * 4.6, s * 22, 0x3a3836); for (let z = z0 + 10; z < z1; z += 30) { const p = at(z, s * 6.6); lamps.push({ x: p.x, y: ground(p.x, p.z), z: p.z, ry: p.yaw + (s > 0 ? Math.PI : 0) }); if (R() < 0.8) { const q = at(z + 15, s * 17); trees.push({ x: q.x, y: ground(q.x, q.z), z: q.z, ry: R() * 6, s: 1.1 + R() * 0.5 }); } }
      for (let i = 0; i < 70; i++) { const p = at(z0 + R() * (z1 - z0), s * (9 + R() * 11)); person(p.x, p.z); }
      for (let z = z0 + 20; z < z1; z += 9 + R() * 30) { const p = at(z, s * 12.2); parked.push({ x: p.x, y: ground(p.x, p.z) + 0.07, z: p.z, ry: p.yaw + (s > 0 ? Math.PI : 0), color: pick(PAINT) }); } }
  }

  // ---- the airfield beside the last mile: hangars, a tower with a turning radar, parked aircraft, runway lights
  let radar: THREE.Mesh | null = null;
  { const bx = new Boxes(), { z0, z1 } = AIRFIELD, planes: Item[] = [], edge: Item[] = [];
    apron(z0, z1, -4.6, -230, 0x3c3b3a);
    for (let k = 0; k < 4; k++) { const p = at(z0 + 70 + k * 96, -190), y = ground(p.x, p.z), yaw = p.yaw + Math.PI / 2;
      bx.add(p.x, y, p.z, 44, 13, 34, yaw, 0xc9c2b4, 2, 0.2 + k * 0.1, 3); bx.add(p.x + Math.sin(yaw) * 17.1, y, p.z + Math.cos(yaw) * 17.1, 34, 10.5, 0.3, yaw, 0x2a2c30, 2, 0.5, 2); bx.add(p.x, y + 13, p.z, 44.6, 0.5, 34.6, yaw, 0xff6a2a, 2, 0.5);
      colliders.push({ x: p.x, z: p.z, r: 21, top: y + 14 });
      const q = at(z0 + 70 + k * 96 + 6, -112 - (k % 2) * 16); planes.push({ x: q.x, y: ground(q.x, q.z) + 0.08, z: q.z, ry: q.yaw + 2.2 + k * 0.4 });
      for (let j = 0; j < 3; j++) { const r = at(z0 + 60 + k * 96 + R() * 30, -90 - R() * 60); person(r.x, r.z); } }
    const t = at(z0 + 250, -62), ty = ground(t.x, t.z);
    misc.push({ g: join([prep(cyl(2.3, 3.0, 24, 14), 0xc9c2b4, T(t.x, ty + 12, t.z), 0xe8e2d4), prep(cyl(4.6, 4.6, 0.4, 14), 0x2a2c30, T(t.x, ty + 24.2, t.z)), prep(cyl(4.9, 4.9, 0.4, 14), 0x2a2c30, T(t.x, ty + 28, t.z)), prep(cyl(0.2, 0.2, 2.6, 6), 0x2a2c30, T(t.x, ty + 29.4, t.z))]), z: z0 });
    bx.add(t.x, ty + 24.4, t.z, 7, 3.5, 7, t.yaw, 0x23272d, 1, 0.77);
    colliders.push({ x: t.x, z: t.z, r: 4, top: ty + 31 });
    radar = new THREE.Mesh(join([prep(box(6, 2.2, 0.25), 0xe8e2d4, T(0, 0.6, 0.5, -0.2)), prep(box(0.3, 1.2, 0.3), 0x2a2c30, T(0, -0.6, 0))]), solid); radar.position.set(t.x, ty + 31.6, t.z); reg(radar, z0, z1);
    reg(bx.mesh(facade), z0, z1, 4000);
    inst(lightPlane(), solid, planes, 2200);
    for (let z = z0 - 300; z < z1 + 40; z += 30) for (const s of [-1, 1]) { const p = at(z, s * 5.4); edge.push({ x: p.x, y: ground(p.x, p.z) + 0.22, z: p.z }); }
    inst(new THREE.SphereGeometry(0.16, 6, 5), whiteGlow, edge, 3000);
  }

  // ---- wild plants: cactus and brush on the dunes and plains, brush on the canyon floor, trees on the lake shelf
  for (let i = 0; i < 1500; i++) {
    const z = -900 + R() * 16100, canyon = wCanyon(z) > 0.5, lat = canyon ? 6.5 + R() * 9 : 9 + Math.pow(R(), 1.7) * 620, p = at(z, (R() < 0.5 ? -1 : 1) * lat);
    if (reserved(z, lat) || depthAt(p.x, p.z) > -0.8) continue;
    const y = heightAt(p.x, p.z); if (Math.abs(heightAt(p.x + 2, p.z) - y) > 1.4 || Math.abs(heightAt(p.x, p.z + 2) - y) > 1.4) continue; // not on a cliff face
    const k = R(), it = { x: p.x, y: y - 0.05, z: p.z, ry: R() * 6.28, s: 0.7 + R() * 0.9 };
    if (k < 0.2 && !canyon) cacti.push({ ...it, s: 0.8 + R() * 0.8 }); else if (k < 0.62) shrubs.push({ ...it, s: 0.7 + R() * 1.3 }); else dry.push({ ...it, s: 0.6 + R() * 1.1 });
  }
  for (let i = 0; i < 150; i++) { const z = 5950 + R() * 2950, s = R() < 0.5 ? -1 : 1, l = shelfSide(z, s) + R() * 34, p = at(z, s * l), y = heightAt(p.x, p.z); if (y < 2.5 || y > 6.5 || (s > 0 && z > HARBOUR.z0 - 20 && z < HARBOUR.z1 + 20)) continue; (R() < 0.5 ? trees : palms).push({ x: p.x, y, z: p.z, ry: R() * 6.28, s: 0.9 + R() * 0.7 }); }
  function shelfSide(z: number, s: number) { for (let l = 90; l < 760; l += 4) { const p = at(z, s * l); if (heightAt(p.x, p.z) > 3.4) return l + 3; } return 400; }

  inst(palmGeo(), veg, palms, 2200); inst(cactusGeo(), veg, cacti, 1300); inst(shrubGeo(0x4c5a2c, 0x7c8a48), veg, shrubs, 1200); inst(shrubGeo(0x6e5f3a, 0xa8935c), veg, dry, 1200); inst(treeGeo(), veg, trees, 2200);
  inst(lampPole(), solid, lamps, 1300); inst(lampHead(), warmGlow, lamps, 2600);
  inst(carBody(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 }), parked, 1300);
  inst(personBody(), solid, crowd, 900); inst(personSkin(), solid, crowd.map(c => ({ ...c, color: pick(SKIN) })), 900);
  const merged = (list: { g: THREE.BufferGeometry; z: number }[], mat: THREE.Material, size = 2600, shadow = false) => { const by = new Map<number, THREE.BufferGeometry[]>(); for (const it of list) { const k = Math.floor(it.z / size); (by.get(k) ?? by.set(k, []).get(k)!).push(it.g); } for (const [k, gs] of by) { const m = new THREE.Mesh(join(gs), mat); m.frustumCulled = false; m.receiveShadow = shadow; reg(m, k * size, (k + 1) * size, 3200); } };
  merged(misc, solid); merged(paving, pave, 2600, true); merged(signs, signMat);

  // ---- things that move
  // people who walk: up and down a stretch of pavement
  const walkers: { z0: number; lat: number; range: number; sp: number; ph: number; y?: number }[] = [];
  const walkOn = (z0: number, z1: number, lat: () => number, n: number) => { for (let i = 0; i < n; i++) walkers.push({ z0: z0 + 20 + R() * (z1 - z0 - 40), lat: lat(), range: 9 + R() * 16, sp: 1.1 + R() * 0.6, ph: R() * 6 }); };
  TOWNS.forEach(t => walkOn(t.z0, t.z1, () => (R() < 0.5 ? -1 : 1) * (9.6 + R() * 2.4), Math.round((t.z1 - t.z0) / 34)));
  walkOn(CITY.z0, CITY.z1, () => (R() < 0.5 ? -1 : 1) * (9 + R() * 10), 34);
  const walkBody = live(personBody(), solid, walkers.length), walkSkin = live(personSkin(), solid, walkers.length);
  walkers.forEach((_, i) => { walkBody.setColorAt(i, C.setHex(pick(CLOTHES))); walkSkin.setColorAt(i, C.setHex(pick(SKIN))); });
  // oncoming traffic: keeps to its own side, re-enters ahead once it has gone by
  const NT = 12, SPAN = 2100, trafficMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 });
  const tBody = live(carBody(), trafficMat, NT), tHead = live(carHead(), whiteGlow, NT), tTail = live(carTail(), redGlow, NT);
  const traffic = Array.from({ length: NT }, (_, i) => { tBody.setColorAt(i, C.setHex(pick(PAINT))); return { x: 0, z: 0, on: false, base: i * SPAN / NT + R() * 90, v: 22 + R() * 9 }; });
  const drivable = (z: number) => z < 5480 || z > 9420;
  // balloons over the butte country
  const balloons = Array.from({ length: 13 }, (_, i) => { const z = 9560 + i * 135 + R() * 60, p = at(z, (i % 2 ? 1 : -1) * (190 + R() * 520)); return { x: p.x, z: p.z, y: heightAt(p.x, p.z) + 70 + R() * 190, ph: R() * 6, s: 1.3 + R() * 0.9 }; });
  const balloonMesh = live(balloonGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, emissive: 0xffc890, emissiveIntensity: 0.16 }), balloons.length);
  balloons.forEach((_, i) => balloonMesh.setColorAt(i, C.setHex(pick([0xff6a2a, 0xe8e2d4, 0x2f6f8f, 0xd9a441, 0xb5371f, 0x4a8a6a]))));
  // birds: a few flocks turning over the canyon, the lake and the city
  const flocks = [[4100, 0, 70, 9], [5300, 30, 55, 7], [6900, 220, 40, 10], [8200, -80, 46, 8], [12300, 0, 300, 9], [600, -120, 50, 6]].map(([z, lat, alt, n]) => { const p = at(z, lat); return { x: p.x, z: p.z, y: heightAt(p.x, p.z) + alt, n }; });
  const birdGeo = new THREE.BufferGeometry(); birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.5, 0, 0, -0.35, -1.7, 0, -0.2, 0, 0, 0.5, 1.7, 0, -0.2, 0, 0, -0.35], 3)); birdGeo.computeVertexNormals();
  const birdMat = new THREE.MeshBasicNodeMaterial({ color: 0x17120e, side: THREE.DoubleSide });
  birdMat.positionNode = (positionLocal as any).add(vec3(0, abs((positionLocal as any).x).mul(sin(time.mul(7.5).add((instanceIndex as any).toFloat().mul(2.1)))).mul(0.42), 0));
  const birdN = flocks.reduce((a, f) => a + f.n, 0), birds = live(birdGeo, birdMat, birdN);
  // clouds: soft lit blobs, high and far, drifting; warm on the side towards the sun
  const uSun = uniform(V(0, 0.1, 1));
  { const N = 168, pos = new Float32Array(N * 4); let k = 0;
    for (let c = 0; c < 21; c++) { const z = -2500 + R() * 20000, x = (R() < 0.5 ? -1 : 1) * (900 + R() * 5200), y = 520 + R() * 1100, w = 500 + R() * 900;
      for (let j = 0; j < 8; j++) { pos.set([x + (R() - 0.5) * w * 1.6, y + (R() - 0.5) * w * 0.16 + (j < 4 ? w * 0.1 : 0), z + (R() - 0.5) * w * 1.1, w * (0.32 + R() * 0.42)], k * 4); k++; } }
    const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    const ip = instancedBufferAttribute(new THREE.InstancedBufferAttribute(pos, 4), 'vec4') as any, wp = ip.xyz.add(vec3(time.mul(1.6), 0, time.mul(0.5)));
    mat.positionNode = wp; mat.scaleNode = ip.w;
    const d = length((uv() as any).sub(0.5)).mul(2), q2 = (uv() as any).mul(6.2832), puff = sin(q2.x.mul(2).add(ip.w.mul(0.031))).mul(sin(q2.y.mul(3).add(ip.w.mul(0.017)))).mul(0.5).add(0.5);
    const toSun = dot(normalize(wp.sub(cameraPosition)), normalize(uSun)).mul(0.5).add(0.5), up = (uv() as any).y;
    mat.colorNode = mix(vec3(0.5, 0.4, 0.44), vec3(1.5, 0.84, 0.54), toSun.mul(toSun).mul(0.75).add(up.mul(0.25)));
    mat.opacityNode = float(1).sub(smoothstep(float(0.25), float(1), d.add(puff.mul(0.45)).sub(0.2))).mul(0.42);
    const sp = new THREE.Sprite(mat); sp.name = 'clouds'; sp.count = N; sp.frustumCulled = false; sp.renderOrder = -1; root.add(sp); }

  const E = new THREE.Euler(0, 0, 0, 'YXZ'), ONE = V(1, 1, 1), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  const pose = (im: THREE.InstancedMesh, i: number, x: number, y: number, z: number, ry: number, rx = 0, rz = 0, s = 1) => { Q.setFromEuler(E.set(rx, ry, rz)); M.compose(P.set(x, y, z), Q, S.set(s, s, s)); im.setMatrixAt(i, M); };
  return {
    colliders, traffic,
    update(t, _dt, f, sunDir, all = false) {
      for (const c of chunks) c.o.visible = all || (f.z > c.z0 - c.ahead && f.z < c.z1 + 500);
      (uSun.value as THREE.Vector3).copy(sunDir);
      turbines.forEach((tb, i) => { Q.setFromEuler(E.set(0, tb.ry, t * tb.sp + tb.ph)); M.compose(P.set(tb.x + Math.sin(tb.ry) * 4.2, tb.y + 71.6, tb.z + Math.cos(tb.ry) * 4.2), Q, ONE); rotors.setMatrixAt(i, M); }); rotors.instanceMatrix.needsUpdate = true;
      moored.forEach((b, i) => pose(mooredMesh, i, b.x, WATER + 0.12 + Math.sin(t * 1.3 + b.ph) * 0.07, b.z, b.ry, Math.sin(t * 1.1 + b.ph) * 0.03, Math.sin(t * 0.9 + b.ph * 2) * 0.05)); mooredMesh.instanceMatrix.needsUpdate = true;
      sails.forEach((b, i) => { const a = t * b.sp / b.range + b.ph, p = at(b.z0 + Math.sin(a) * b.range, b.lat), dir = Math.cos(a) >= 0 ? 0 : Math.PI; pose(sailMesh, i, p.x, WATER + 0.15 + Math.sin(t * 1.2 + b.ph) * 0.06, p.z, p.yaw + dir, 0, 0.12 + Math.sin(t * 0.8 + b.ph) * 0.04); }); sailMesh.instanceMatrix.needsUpdate = true;
      walkers.forEach((w, i) => { const a = t * w.sp / w.range + w.ph, p = at(w.z0 + Math.sin(a) * w.range, w.lat), y = heightAt(p.x, p.z) + 0.07 + Math.abs(Math.sin(t * w.sp * 3.4 + w.ph)) * 0.035, ry = p.yaw + (Math.cos(a) >= 0 ? 0 : Math.PI); pose(walkBody, i, p.x, y, p.z, ry); walkSkin.setMatrixAt(i, M); }); walkBody.instanceMatrix.needsUpdate = walkSkin.instanceMatrix.needsUpdate = true;
      traffic.forEach((c, i) => { const rel = ((c.base - t * c.v - f.z + 400) % SPAN + SPAN) % SPAN - 400, z = f.z + rel; c.on = drivable(z) && z > -850 && z < 15150;
        if (!c.on) { tBody.setMatrixAt(i, ZERO); tHead.setMatrixAt(i, ZERO); tTail.setMatrixAt(i, ZERO); return; }
        const p = at(z, -2.3), y = heightAt(p.x, p.z), pitch = Math.atan2(heightAt(p.x, p.z + 2) - heightAt(p.x, p.z - 2), 4); c.x = p.x; c.z = p.z;
        pose(tBody, i, p.x, y + 0.05, p.z, p.yaw + Math.PI, pitch); tHead.setMatrixAt(i, M); tTail.setMatrixAt(i, M); });
      tBody.instanceMatrix.needsUpdate = tHead.instanceMatrix.needsUpdate = tTail.instanceMatrix.needsUpdate = true;
      balloons.forEach((b, i) => pose(balloonMesh, i, b.x + Math.sin(t * 0.05 + b.ph) * 30, b.y + Math.sin(t * 0.21 + b.ph) * 7, b.z + Math.cos(t * 0.04 + b.ph) * 30, t * 0.03 + b.ph, 0, 0, b.s)); balloonMesh.instanceMatrix.needsUpdate = true;
      let bi = 0; for (const fl of flocks) for (let j = 0; j < fl.n; j++) { const r = 22 + (j % 4) * 9, a = t * (0.32 + (j % 3) * 0.05) + j * 0.9; pose(birds, bi++, fl.x + Math.cos(a) * r, fl.y + Math.sin(a * 0.7 + j) * 5 + j * 1.2, fl.z + Math.sin(a) * r, -a, 0, -0.35); } birds.instanceMatrix.needsUpdate = true;
      if (beam) beam.rotation.y = t * 0.55; if (radar) radar.rotation.y = t * 1.1;
    },
  };
}
