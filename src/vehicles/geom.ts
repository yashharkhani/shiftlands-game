// Geometry toolkit for code-built vehicles. No model files: every surface is generated from
// dimensions, section profiles and cut lines, so each panel is a real separate rigid part.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * new RoundedBoxGeometry(...), from a small memo: the addon spends most of its time on UVs that prim() throws away, and
 * the vehicles ask for the same few boxes again on every build. Returns a fresh copy (callers own and dispose it).
 */
const RBOX = new Map<string, THREE.BufferGeometry>();
export function rbox(w = 1, h = 1, d = 1, seg = 2, r = 0.1): THREE.BufferGeometry {
  const k = `${w}|${h}|${d}|${seg}|${r}`; let g = RBOX.get(k);
  if (!g) { // kept as a plain BufferGeometry: cloning the addon class would build a default box first
    g = new THREE.BufferGeometry().copy(new RoundedBoxGeometry(w, h, d, seg, r)); RBOX.set(k, g);
    if (RBOX.size > 256) RBOX.delete(RBOX.keys().next().value!);
  }
  return g.clone();
}

export type Fn1 = (x: number) => number;
export type V3 = [number, number, number];

/** Monotone cubic through keys [x, y] (no overshoot), clamped outside the range. */
export function spline(keys: [number, number][]): Fn1 {
  const n = keys.length, xs = keys.map(k => k[0]), ys = keys.map(k => k[1]);
  const d: number[] = [], m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

/** Centripetal Catmull-Rom point between p1 and p2 (2D). */
function crom(p0: number[], p1: number[], p2: number[], p3: number[], t: number): [number, number] {
  const tj = (a: number[], b: number[]) => Math.max(1e-4, Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5));
  const t0 = 0, t1 = t0 + tj(p0, p1), t2 = t1 + tj(p1, p2), t3 = t2 + tj(p2, p3), tt = t1 + (t2 - t1) * t;
  const L = (a: number[], b: number[], ta: number, tb: number) => [(tb - tt) / (tb - ta) * a[0] + (tt - ta) / (tb - ta) * b[0], (tb - tt) / (tb - ta) * a[1] + (tt - ta) / (tb - ta) * b[1]];
  const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
  const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
  const C = L(B1, B2, t1, t2);
  return [C[0], C[1]];
}

/** Sample a half section through control points (bottom centre -> top centre), SEG samples per span. */
export function sampleSection(ctrl: [number, number][], SEG: number): [number, number][] {
  const n = ctrl.length, out: [number, number][] = [];
  const get = (i: number): number[] => i < 0 ? [-ctrl[-i][0], ctrl[-i][1]] : i >= n ? [-ctrl[2 * n - 2 - i][0], ctrl[2 * n - 2 - i][1]] : ctrl[i];
  for (let k = 0; k < n - 1; k++) for (let s = 0; s < SEG; s++) out.push(crom(get(k - 1), get(k), get(k + 1), get(k + 2), s / SEG));
  out.push([ctrl[n - 1][0], ctrl[n - 1][1]]);
  out[0][0] = 0; out[out.length - 1][0] = 0;
  return out;
}

class Tris {
  p: number[] = []; n: number[] = [];
  tri(a: number[], na: number[], b: number[], nb: number[], c: number[], nc: number[]) {
    const p = this.p, n = this.n; // plain pushes: the spread form was the single hottest line of a vehicle build
    p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); n.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
  }
  flat(a: number[], b: number[], c: number[], away?: number[]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    if (away && nx * (a[0] - away[0]) + ny * (a[1] - away[1]) + nz * (a[2] - away[2]) < 0) { const N = [-nx, -ny, -nz]; this.tri(a, N, c, N, b, N); }
    else { const N = [nx, ny, nz]; this.tri(a, N, b, N, c, N); }
  }
  geo(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    return g;
  }
}

export interface Rect { i0: number; i1: number; j0: number; j1: number }
export interface PanelOpts {
  rects: Rect[]; not?: Rect[]; side?: 'L' | 'both';
  gap?: number; thick?: number; offset?: number; back?: boolean; keep?: (i: number, j: number) => boolean;
}

/** A lofted half-shell (x >= 0) on a station grid; panels are cut out of it as rigid sub-patches. */
export class Loft {
  P: Float32Array; N: Float32Array; alive: Uint8Array;
  constructor(public ni: number, public nj: number, public zs: number[], f: (i: number, j: number) => V3) {
    this.P = new Float32Array(ni * nj * 3); this.N = new Float32Array(ni * nj * 3); this.alive = new Uint8Array((ni - 1) * (nj - 1)).fill(1);
    for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) this.P.set(f(i, j), (i * nj + j) * 3);
    this.computeNormals();
  }
  clone(): Loft { const l = Object.create(Loft.prototype) as Loft; l.ni = this.ni; l.nj = this.nj; l.zs = this.zs; l.P = this.P.slice(); l.N = this.N.slice(); l.alive = this.alive.slice(); return l; }
  pos(i: number, j: number): number[] { const o = (i * this.nj + j) * 3; return [this.P[o], this.P[o + 1], this.P[o + 2]]; }
  nor(i: number, j: number): number[] { const o = (i * this.nj + j) * 3; return [this.N[o], this.N[o + 1], this.N[o + 2]]; }
  computeNormals() {
    const { ni, nj } = this;
    for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) {
      const a = this.pos(Math.max(0, i - 1), j), b = this.pos(Math.min(ni - 1, i + 1), j), c = this.pos(i, Math.max(0, j - 1)), d = this.pos(i, Math.min(nj - 1, j + 1));
      const ix = b[0] - a[0], iy = b[1] - a[1], iz = b[2] - a[2], jx = d[0] - c[0], jy = d[1] - c[1], jz = d[2] - c[2];
      let nx = jy * iz - jz * iy, ny = jz * ix - jx * iz, nz = jx * iy - jy * ix;
      if (j === 0 || j === nj - 1) nx = 0;
      const l = Math.hypot(nx, ny, nz) || 1; this.N.set([nx / l, ny / l, nz / l], (i * nj + j) * 3);
    }
  }
  iAt(z: number): number { let b = 0, bd = 1e9; for (let i = 0; i < this.ni; i++) { const d = Math.abs(this.zs[i] - z); if (d < bd) { bd = d; b = i; } } return b; }
  /** Surface point + normal at station nearest z where the side (j in [ja, jb]) crosses height y. */
  sideAt(z: number, y: number, ja: number, jb: number): { p: THREE.Vector3; n: THREE.Vector3 } {
    const i = this.iAt(z);
    for (let j = ja; j < jb; j++) {
      const a = this.pos(i, j), b = this.pos(i, j + 1);
      if ((a[1] - y) * (b[1] - y) <= 0 && a[1] !== b[1]) {
        const t = (y - a[1]) / (b[1] - a[1]), na = this.nor(i, j), nb = this.nor(i, j + 1);
        return { p: new THREE.Vector3(a[0] + (b[0] - a[0]) * t, y, z), n: new THREE.Vector3(na[0] + (nb[0] - na[0]) * t, na[1] + (nb[1] - na[1]) * t, na[2] + (nb[2] - na[2]) * t).normalize() };
      }
    }
    const a = this.pos(i, jb), n = this.nor(i, jb); return { p: new THREE.Vector3(a[0], a[1], z), n: new THREE.Vector3(n[0], n[1], n[2]) };
  }
  at(i: number, j: number) { const a = this.pos(i, j), n = this.nor(i, j); return { p: new THREE.Vector3(a[0], a[1], a[2]), n: new THREE.Vector3(n[0], n[1], n[2]) }; }
  /**
   * Circular cut in the z-y plane (wheel arch). mode 'hole': vertices inside snap out to the rim and fully
   * inside cells die. mode 'plug': the complement (the piece that exactly fills the hole).
   */
  cut(zc: number, yc: number, R: number, ja: number, jb: number, mode: 'hole' | 'plug') {
    const { ni, nj } = this; const inside = new Uint8Array(ni * nj);
    for (let i = 0; i < ni; i++) for (let j = ja; j <= jb; j++) { const o = (i * nj + j) * 3; if (Math.hypot(this.P[o + 2] - zc, this.P[o + 1] - yc) < R) inside[i * nj + j] = 1; }
    for (let i = 0; i < ni - 1; i++) for (let j = 0; j < nj - 1; j++) {
      const c = inside[i * nj + j] + inside[(i + 1) * nj + j] + inside[i * nj + j + 1] + inside[(i + 1) * nj + j + 1];
      const inRange = j >= ja && j < jb;
      if (mode === 'hole') { if (inRange && c === 4) this.alive[i * (nj - 1) + j] = 0; }
      else if (!inRange || c === 0) this.alive[i * (nj - 1) + j] = 0;
    }
    for (let i = 0; i < ni; i++) for (let j = ja; j <= jb; j++) {
      const isIn = inside[i * nj + j] === 1; if ((mode === 'hole') !== isIn) continue;
      const o = (i * nj + j) * 3; let dz = this.P[o + 2] - zc, dy = this.P[o + 1] - yc; const l = Math.hypot(dz, dy);
      if (mode === 'plug' && l > R * 1.6) continue;
      if (dy < 0) { this.P[o + 2] = zc + (dz >= 0 ? 1 : -1) * Math.sqrt(Math.max(0, R * R - dy * dy)); continue; } // below the axle the arch edge drops straight down
      if (l < 1e-5) { dz = 0; dy = 1; } else { dz /= l; dy /= l; }
      this.P[o + 2] = zc + dz * R; this.P[o + 1] = yc + dy * R;
    }
  }
  kill(pred: (i: number, j: number, c: number[]) => boolean) {
    for (let i = 0; i < this.ni - 1; i++) for (let j = 0; j < this.nj - 1; j++) {
      const a = this.pos(i, j), b = this.pos(i + 1, j + 1);
      if (pred(i, j, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])) this.alive[i * (this.nj - 1) + j] = 0;
    }
  }
  /** Cut a rigid panel out of the shell: gap-inset edges, inward rim for thickness, optional back face. */
  panel(o: PanelOpts): THREE.BufferGeometry {
    const { ni, nj } = this, gap = o.gap ?? 0.0035, thick = o.thick ?? 0.014, off = o.offset ?? 0, both = o.side === 'both';
    const inR = (r: Rect, i: number, j: number) => i >= r.i0 && i < r.i1 && j >= r.j0 && j < r.j1;
    const inSet = (i: number, j: number) => i >= 0 && j >= 0 && i < ni - 1 && j < nj - 1 && this.alive[i * (nj - 1) + j] === 1
      && o.rects.some(r => inR(r, i, j)) && !(o.not ?? []).some(r => inR(r, i, j)) && (!o.keep || o.keep(i, j));
    const cellC = (i: number, j: number) => { const a = this.pos(i, j), b = this.pos(i + 1, j), c = this.pos(i + 1, j + 1), d = this.pos(i, j + 1); return [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4, (a[2] + b[2] + c[2] + d[2]) / 4]; };
    const cache = new Map<number, number[]>();
    const vert = (i: number, j: number): number[] => {
      const key = i * nj + j; const hit = cache.get(key); if (hit) return hit;
      const p = this.pos(i, j), n = this.nor(i, j);
      const adj = [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]; let cnt = 0; const c = [0, 0, 0];
      for (const [a, b] of adj) if (inSet(a, b)) { const cc = cellC(a, b); c[0] += cc[0]; c[1] += cc[1]; c[2] += cc[2]; cnt++; }
      const onCentre = both && (j === 0 || j === nj - 1);
      const full = onCentre ? (cnt === 2) : cnt === 4;
      if (!full && cnt > 0 && gap > 0) {
        let dx = c[0] / cnt - p[0], dy = c[1] / cnt - p[1], dz = c[2] / cnt - p[2];
        if (onCentre) dx = 0;
        const l = Math.hypot(dx, dy, dz) || 1, g = Math.min(gap, l * 0.6);
        p[0] += dx / l * g; p[1] += dy / l * g; p[2] += dz / l * g;
      }
      p[0] += n[0] * off; p[1] += n[1] * off; p[2] += n[2] * off;
      const v = [p[0], p[1], p[2], n[0], n[1], n[2]]; cache.set(key, v); return v;
    };
    const T = new Tris();
    const P = (v: number[]) => [v[0], v[1], v[2]], Nn = (v: number[]) => [v[3], v[4], v[5]];
    const inner = (v: number[]) => [v[0] - v[3] * thick, v[1] - v[4] * thick, v[2] - v[5] * thick];
    for (let i = 0; i < ni - 1; i++) for (let j = 0; j < nj - 1; j++) {
      if (!inSet(i, j)) continue;
      const a = vert(i, j), b = vert(i + 1, j), c = vert(i + 1, j + 1), d = vert(i, j + 1);
      T.tri(P(a), Nn(a), P(d), Nn(d), P(b), Nn(b)); T.tri(P(d), Nn(d), P(c), Nn(c), P(b), Nn(b));
      if (o.back) { const neg = (v: number[]) => [-v[3], -v[4], -v[5]]; T.tri(inner(a), neg(a), inner(b), neg(b), inner(d), neg(d)); T.tri(inner(d), neg(d), inner(b), neg(b), inner(c), neg(c)); }
      if (thick > 0) {
        const cc = cellC(i, j);
        const edges: [number[], number[], number, number][] = [[a, b, i, j - 1], [b, c, i + 1, j], [c, d, i, j + 1], [d, a, i - 1, j]];
        for (const [p, q, ei, ej] of edges) {
          if (inSet(ei, ej)) continue;
          if (both && (ej < 0 || ej >= nj - 1)) continue;
          T.flat(P(p), P(q), inner(q), cc); T.flat(P(p), inner(q), inner(p), cc);
        }
      }
    }
    const g = T.geo();
    if (!both) return g;
    return mergeGeometries([g, mirrorX(g)])!;
  }
}

/** Mirror a non-indexed geometry across x = 0 (winding fixed). */
export function mirrorX(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const m = g.clone(); const p = m.attributes.position.array as Float32Array, n = m.attributes.normal.array as Float32Array;
  for (let t = 0; t < p.length; t += 9) {
    for (const arr of [p, n]) {
      arr[t] = -arr[t]; arr[t + 3] = -arr[t + 3]; arr[t + 6] = -arr[t + 6];
      for (let k = 0; k < 3; k++) { const tmp = arr[t + 3 + k]; arr[t + 3 + k] = arr[t + 6 + k]; arr[t + 6 + k] = tmp; }
    }
  }
  return m;
}

export interface WingSpec { span: number; c0: number; c1: number; sweep: number; tc?: number; tc1?: number; zLE?: number; dihedral?: number; camber?: number; sections?: number }
/** Airfoil-section wing. Root at x = 0, span along +x, leading edge towards +z, thickness along y. */
export function wingGeo(w: WingSpec): THREE.BufferGeometry {
  const NS = 22, K = w.sections ?? 6, tc0 = w.tc ?? 0.09, tc1 = w.tc1 ?? tc0, zLE = w.zLE ?? 0, cam = w.camber ?? 0.012;
  const prof: [number, number][] = [];
  const yt = (x: number) => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  for (let k = 0; k <= NS; k++) { const x = 0.5 * (1 - Math.cos(Math.PI * k / NS)); prof.push([x, yt(x) + cam * 4 * x * (1 - x)]); }
  for (let k = NS - 1; k >= 1; k--) { const x = 0.5 * (1 - Math.cos(Math.PI * k / NS)); prof.push([x, -yt(x) + cam * 4 * x * (1 - x)]); }
  const M = prof.length, pos: number[] = [], idx: number[] = [];
  for (let s = 0; s <= K; s++) {
    const t = s / K, c = w.c0 + (w.c1 - w.c0) * t, tc = tc0 + (tc1 - tc0) * t, x = w.span * t, le = zLE - w.sweep * t, y0 = Math.tan(w.dihedral ?? 0) * x;
    for (const [u, v] of prof) pos.push(x, y0 + v * tc * c, le - u * c);
  }
  for (let s = 0; s < K; s++) for (let k = 0; k < M; k++) {
    const a = s * M + k, b = s * M + (k + 1) % M, c = (s + 1) * M + (k + 1) % M, d = (s + 1) * M + k;
    idx.push(a, d, b, d, c, b);
  }
  for (const s of [0, K]) { // end caps (fan)
    const base = pos.length / 3; let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < M; k++) { cx += pos[(s * M + k) * 3]; cy += pos[(s * M + k) * 3 + 1]; cz += pos[(s * M + k) * 3 + 2]; }
    pos.push(cx / M, cy / M, cz / M);
    for (let k = 0; k < M; k++) { const a = s * M + k, b = s * M + (k + 1) % M; if (s === 0) idx.push(base, a, b); else idx.push(base, b, a); }
  }
  let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g = g.toNonIndexed(); creaseNormals(g, 0.9); return g;
}

/** Smooth normals with a crease angle, for non-indexed geometry (so hard edges stay hard). */
export function creaseNormals(g: THREE.BufferGeometry, creaseAngle = 0.6): THREE.BufferGeometry {
  const p = g.attributes.position.array as Float32Array, n = new Float32Array(p.length), cos = Math.cos(creaseAngle);
  const fn: number[][] = [], map = new Map<number, number[]>(), keys = new Float64Array(p.length / 3);
  // the same 0.5 mm grid as before, packed into one exact integer (17 bits an axis: +-32 m) instead of a string
  const key = (i: number) => ((Math.round(p[i * 3] * 2e3) + 65536) * 131072 + (Math.round(p[i * 3 + 1] * 2e3) + 65536)) * 131072 + (Math.round(p[i * 3 + 2] * 2e3) + 65536);
  for (let t = 0; t < p.length / 9; t++) {
    const a = t * 9, ux = p[a + 3] - p[a], uy = p[a + 4] - p[a + 1], uz = p[a + 5] - p[a + 2], vx = p[a + 6] - p[a], vy = p[a + 7] - p[a + 1], vz = p[a + 8] - p[a + 2];
    const N = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; fn.push(N); // area-weighted
    for (let k = 0; k < 3; k++) { const kk = key(t * 3 + k); keys[t * 3 + k] = kk; const l = map.get(kk); if (l) l.push(t); else map.set(kk, [t]); }
  }
  const len = fn.map(A => Math.hypot(A[0], A[1], A[2]) || 1);
  for (let t = 0; t < fn.length; t++) {
    const A = fn[t], la = len[t];
    for (let k = 0; k < 3; k++) {
      let x = 0, y = 0, z = 0;
      for (const o of map.get(keys[t * 3 + k])!) { const B = fn[o]; if ((A[0] * B[0] + A[1] * B[1] + A[2] * B[2]) / (la * len[o]) >= cos) { x += B[0]; y += B[1]; z += B[2]; } }
      const l = Math.hypot(x, y, z) || 1, i = (t * 3 + k) * 3; n[i] = x / l; n[i + 1] = y / l; n[i + 2] = z / l;
    }
  }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); return g;
}

/** Normalise any primitive to non-indexed position+normal so everything merges. */
export function prim(g: THREE.BufferGeometry, m?: THREE.Matrix4): THREE.BufferGeometry {
  let o = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(o.attributes)) if (k !== 'position' && k !== 'normal') o.deleteAttribute(k);
  if (!o.attributes.normal) o.computeVertexNormals();
  if (m) o.applyMatrix4(m);
  return o;
}
export const T = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
export const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map(g => prim(g)))!;

/** Lathe around the X axis from a [radius, x] profile. */
export function latheX(profile: [number, number][], seg = 48, crease = 0.7): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(Math.max(r, 1e-4), x)), seg);
  const o = prim(g, T(0, 0, 0, 0, 0, -Math.PI / 2)); return creaseNormals(o, crease);
}
/** Extrude a 2D outline (in the x-z plane, y up) to a plate of given thickness. */
export function plate(outline: [number, number][], thick: number, bevel = 0.004): THREE.BufferGeometry {
  const s = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 8 });
  return prim(g, T(0, thick / 2, 0, Math.PI / 2, 0, 0)); // shape (x, y=z) -> x, z ; extrude -> -y.. centred
}
