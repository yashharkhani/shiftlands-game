// Dismantle-and-reassemble transition between two separately modelled vehicles.
// Every rigid piece of vehicle A is paired with a piece of vehicle B. A's piece leaves its place, flies an arc
// with one full turn, and B's piece arrives along the same arc with the same turn; around the middle of the arc
// the two swap by scale while they overlap. Same paint, same path, same spin: it reads as one part changing shape.
import * as THREE from 'three/webgpu';

export interface Piece { node: THREE.Object3D; cl: THREE.Vector3; c0: THREE.Vector3; r: number; kind: string }
export interface Pieced { root: THREE.Object3D; pieces: Piece[] }

/** Explicit nodes become pieces; every other mesh that is not inside one becomes a piece of its own. */
export function collectPieces(root: THREE.Object3D, explicit: THREE.Object3D[] = []): Piece[] {
  root.updateMatrixWorld(true);
  const set = new Set(explicit), out: Piece[] = [], inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), box = new THREE.Box3();
  const add = (node: THREE.Object3D) => {
    box.setFromObject(node); if (box.isEmpty()) return;
    const cw = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    const n = node.name.toLowerCase(), kind = /wheel/.test(n) ? 'wheel' : /glass|screen|canopy/.test(n) ? 'glass' : /nozzle|engine|outboard|exhaust/.test(n) ? 'engine' : 'body';
    out.push({ node, cl: node.worldToLocal(cw.clone()), c0: cw.applyMatrix4(inv), r, kind });
  };
  const walk = (o: THREE.Object3D) => { if (o !== root && (set.has(o) || (o as THREE.Mesh).isMesh)) { add(o); return; } for (const c of o.children) walk(c); };
  walk(root);
  return out;
}

function rng(seed: number) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

interface Flight { piece: Piece; other: Piece; off: THREE.Vector3; axis: THREE.Vector3; turns: number; d: number }
const SPAN = 0.68;
const _m = new THREE.Matrix4(), _h = new THREE.Matrix4(), _pr = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Vector3(), _ca = new THREE.Vector3(), _cb = new THREE.Vector3(), _t = new THREE.Matrix4();

export class Morph {
  fa: Flight[] = []; fb: Flight[] = [];
  constructor(public A: Pieced, public B: Pieced, seed = 7) {
    const a = A.pieces, b = B.pieces, f = new Array<number>(a.length).fill(-1), g = new Array<number>(b.length).fill(-1);
    const order = (ps: Piece[], idx: number[]) => idx.sort((i, j) => ps[j].c0.z - ps[i].c0.z || ps[j].c0.x - ps[i].c0.x);
    const la: number[] = [], lb: number[] = [];
    for (const kind of ['wheel', 'glass', 'engine', 'body']) {
      const ia = order(a, a.map((_, i) => i).filter(i => a[i].kind === kind)), ib = order(b, b.map((_, i) => i).filter(i => b[i].kind === kind));
      const n = Math.min(ia.length, ib.length);
      for (let k = 0; k < n; k++) { f[ia[k]] = ib[k]; g[ib[k]] = ia[k]; }
      la.push(...ia.slice(n)); lb.push(...ib.slice(n));
    }
    order(a, la); order(b, lb);
    const n = Math.min(la.length, lb.length);
    for (let k = 0; k < n; k++) { f[la[k]] = lb[k]; g[lb[k]] = la[k]; }
    // extras merge into (or split out of) the piece of the other vehicle at the same place along the length
    const az = order(a, a.map((_, i) => i)), bz = order(b, b.map((_, i) => i));
    la.slice(n).forEach(i => { f[i] = bz[Math.min(bz.length - 1, Math.floor(az.indexOf(i) / az.length * bz.length))]; });
    lb.slice(n).forEach(j => { g[j] = az[Math.min(az.length - 1, Math.floor(bz.indexOf(j) / bz.length * az.length))]; });
    const rank = new Map(az.map((i, k) => [i, k / Math.max(1, az.length - 1)]));
    const plan = (ia: number, ib: number, mine: Piece): Flight => {
      const R = rng(seed * 7919 + ia * 131 + ib * 17), pa = a[ia], pb = b[ib], big = Math.max(pa.r, pb.r);
      const mid = pa.c0.clone().add(pb.c0).multiplyScalar(0.5);
      const off = new THREE.Vector3(mid.x * 1.2 + (R() - 0.5) * 1.6, (mid.y - 0.55) * 1.1 + 0.25 + R() * 0.9, (R() - 0.5) * 1.4).normalize().multiplyScalar((0.9 + R() * 1.3) * (big > 1.0 ? 0.4 : 1));
      const axis = new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize();
      return { piece: mine, other: mine === pa ? pb : pa, off, axis, turns: big > 1.0 ? 0 : 1, d: (rank.get(ia) ?? 0) * 0.24 + R() * 0.08 };
    };
    a.forEach((p, i) => this.fa.push(plan(i, f[i], p)));
    b.forEach((p, j) => this.fb.push(plan(g[j], j, p)));
  }
  /** current centre of a piece in root space, following whatever its parents are doing this frame */
  private centre(rootInv: THREE.Matrix4, p: Piece, out: THREE.Vector3, h?: THREE.Matrix4) {
    const n = p.node, m = h ?? _t;
    m.compose(n.position, n.quaternion, n.scale); m.premultiply(_pr.multiplyMatrices(rootInv, n.parent!.matrixWorld));
    return out.copy(p.cl).applyMatrix4(m);
  }
  /** p = 0: A complete. p = 1: B complete. Both roots must have up-to-date world matrices and the same world transform. */
  apply(p: number) {
    const ia = new THREE.Matrix4().copy(this.A.root.matrixWorld).invert(), ib = new THREE.Matrix4().copy(this.B.root.matrixWorld).invert();
    const run = (fl: Flight, isA: boolean) => {
      const n = fl.piece.node, u = (p - fl.d) / SPAN;
      if (isA ? u <= 0 : u >= 1) { n.matrixAutoUpdate = true; n.visible = true; return; }
      const sc = isA ? 1 - smooth(0.42, 0.68, u) : smooth(0.32, 0.58, u);
      if (sc < 0.004) { n.visible = false; return; }
      n.visible = true; n.matrixAutoUpdate = false;
      const own = this.centre(isA ? ia : ib, fl.piece, _c, _h), oth = this.centre(isA ? ib : ia, fl.other, isA ? _cb : _ca);
      const from = isA ? _ca.copy(own) : oth, to = isA ? oth : _cb.copy(own), e = smoother(Math.min(1, Math.max(0, u)));
      // quadratic Bezier through a control point pushed outwards
      const k0 = (1 - e) * (1 - e), k1 = 2 * e * (1 - e), k2 = e * e;
      const x = from.x * k0 + ((from.x + to.x) / 2 + fl.off.x) * k1 + to.x * k2, y = from.y * k0 + ((from.y + to.y) / 2 + fl.off.y) * k1 + to.y * k2, z = from.z * k0 + ((from.z + to.z) / 2 + fl.off.z) * k1 + to.z * k2;
      _q.setFromAxisAngle(fl.axis, Math.PI * 2 * fl.turns * e);
      _m.compose(_c.set(x, y, z), _q, _s.setScalar(sc));
      const home = isA ? from : to; // copy of this piece's own centre (own itself was reused above)
      _m.multiply(_t.makeTranslation(-home.x, -home.y, -home.z)).multiply(_h);         // root space
      _inv.multiplyMatrices(isA ? ia : ib, n.parent!.matrixWorld).invert();
      n.matrix.multiplyMatrices(_inv, _m); n.matrixWorldNeedsUpdate = true;
    };
    for (const f of this.fa) run(f, true);
    for (const f of this.fb) run(f, false);
  }
  release() { for (const f of [...this.fa, ...this.fb]) { f.piece.node.matrixAutoUpdate = true; f.piece.node.visible = true; } }
}
