// Streaming: which blocks round the focus are drawn, and how much of each. Each block within reach has a record with a
// state: 1 far (big and tall things), 2 mid (every building), 3 near (plant, signs, kerb furniture, parked cars, lamp
// light). Distance is measured from the vehicle with its height above the ground counted in, so in the air the detail
// rings shrink by themselves. Instances live in a few fixed pools (one draw each), packed: adding writes at the end,
// removing moves the last instance into the hole. Positions are kept relative to an anchor that jumps every 4 km, so
// float32 stays precise far from the origin.
import * as THREE from 'three/webgpu';
import { BF, TF, CF, type Blocks, type BlockData } from './blocks';
import { boxGeometry, createFacadeMaterial } from './facade';
import { treeGeometry, palmGeometry, treeMaterial, carGeometry, carMaterial } from './props-geo';
import type { GlowLayer, Glows } from '../world/light-glow';
import type { City } from './layout';

class Pool {
  geo: THREE.InstancedBufferGeometry; arr: Float32Array[]; attr: THREE.InstancedBufferAttribute[]; mesh: THREE.Mesh;
  n = 0; lo = Infinity; hi = -1; dummy = false;
  rec: Int32Array; item: Int32Array;
  constructor(public idx: number, geo: THREE.InstancedBufferGeometry, mat: THREE.Material, names: string[], public cap: number, name: string, public w: number) {
    this.geo = geo; this.arr = []; this.attr = [];
    for (const nm of names) { const a = new Float32Array(cap * 4), at = new THREE.InstancedBufferAttribute(a, 4); at.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(nm, at); this.arr.push(a); this.attr.push(at); }
    geo.instanceCount = 0;
    this.rec = new Int32Array(cap); this.item = new Int32Array(cap);
    this.mesh = new THREE.Mesh(geo, mat); this.mesh.frustumCulled = false; this.mesh.name = name;
    // drawn before the ground: what they hide of it is then skipped by the depth test (the ground's shader is the dearer)
    this.mesh.renderOrder = -15; this.mesh.castShadow = true; this.mesh.receiveShadow = true;
  }
  mark(i: number) { if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i; }
  /** copy one instance (w floats from src at o), x and z made relative to the anchor; returns its slot or -1 when full */
  add(rec: number, item: number, src: Float32Array, o: number, ax: number, az: number) {
    if (this.dummy) { this.dummy = false; this.n = 0; }
    if (this.n >= this.cap) return -1;
    const i = this.n++;
    for (let a = 0; a < this.arr.length; a++) { const d = this.arr[a], b = i * 4, s = o + a * 4; d[b] = src[s]; d[b + 1] = src[s + 1]; d[b + 2] = src[s + 2]; d[b + 3] = src[s + 3]; }
    this.arr[0][i * 4] -= ax; this.arr[0][i * 4 + 2] -= az;
    this.rec[i] = rec; this.item[i] = item; this.mark(i);
    return i;
  }
  /** remove slot i: the last instance moves into it. Returns true when something moved (then rec[i], item[i] say what). */
  remove(i: number) {
    const last = --this.n;
    if (i === last) return false;
    for (const d of this.arr) d.copyWithin(i * 4, last * 4, last * 4 + 4);
    this.rec[i] = this.rec[last]; this.item[i] = this.item[last]; this.mark(i);
    return true;
  }
  shift(dx: number, dz: number) { const d = this.arr[0]; for (let i = 0; i < this.n; i++) { d[i * 4] -= dx; d[i * 4 + 2] -= dz; } if (this.n) { this.mark(0); this.mark(this.n - 1); } }
  flush() {
    this.geo.instanceCount = this.n;
    if (this.hi < this.lo) return;
    for (const at of this.attr) { at.clearUpdateRanges(); at.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4); at.needsUpdate = true; }
    this.lo = Infinity; this.hi = -1;
  }
  /** warm-up: draw one instance out of sight so the pipeline is built */
  warm(on: boolean) {
    if (on && this.n === 0) { this.dummy = true; for (const d of this.arr) d.fill(0, 0, 4); this.arr[0][1] = -1e4; this.n = 1; this.mark(0); }
    else if (!on && this.dummy) { this.dummy = false; this.n = 0; }
  }
}

interface Rec {
  id: number; key: number; used: boolean; seen: number; d: number; want: number; state: number;
  a: [number, number, number, number, number, number, number, number, number, number, number, number, number];
  data: BlockData | null;
  /** slots per pool (boxes, houses, trees, cars), items of all levels in one array */
  s: Int32Array[]; view: { f: Float32Array; n: number };
}

export function createStream(group: THREE.Group, L: City, blocks: Blocks, glows: GlowLayer, o: { low: boolean; lights: { value: number } }) {
  const RN = o.low ? 300 : 420, RM = o.low ? 650 : 980, RF = o.low ? 1450 : 2300;
  const facade = createFacadeMaterial({ low: o.low, lights: o.lights });
  const pools = [
    new Pool(0, boxGeometry(false), facade, ['iP', 'iS', 'iM'], o.low ? 16000 : 32000, 'buildings', BF),
    new Pool(1, boxGeometry(true), facade, ['iP', 'iS', 'iM'], o.low ? 5000 : 10000, 'houses', BF),
    new Pool(2, treeGeometry(), treeMaterial(), ['tP', 'tS'], o.low ? 5000 : 10000, 'trees', TF),
    new Pool(3, carGeometry(), carMaterial({ lod: 'far' }), ['cP', 'cM'], o.low ? 1500 : 3000, 'cars', CF),
    new Pool(4, palmGeometry(), treeMaterial(true), ['tP', 'tS'], o.low ? 2000 : 4000, 'palms', TF),
  ];
  for (const p of pools) group.add(p.mesh);
  let ax = 0, az = 0;
  // the parked cars near the focus, in the detailed body (wheel arches, round wheels); the pool's own plain body leaves
  // them out (the two take turns by distance in their shaders, so nothing is drawn twice or missed)
  const NEAR = o.low ? 45 : 70, NCAP = 192, cars = pools[3], farMat = cars.mesh.material as THREE.Material, nearMat = carMaterial({ hi: true, lod: 'near' });
  const nGeo = carGeometry(true), nP = new Float32Array(NCAP * 4), nM = new Float32Array(NCAP * 4);
  const nPa = new THREE.InstancedBufferAttribute(nP, 4), nMa = new THREE.InstancedBufferAttribute(nM, 4);
  nPa.setUsage(THREE.DynamicDrawUsage); nMa.setUsage(THREE.DynamicDrawUsage); nGeo.setAttribute('cP', nPa); nGeo.setAttribute('cM', nMa); nGeo.instanceCount = 0;
  const nearMesh = new THREE.Mesh(nGeo, nearMat); nearMesh.frustumCulled = false; nearMesh.name = 'cars near'; nearMesh.renderOrder = -15; nearMesh.castShadow = nearMesh.receiveShadow = true;
  group.add(nearMesh);
  farMat.userData.lodR.value = nearMat.userData.lodR.value = NEAR;
  let nearWarm = false;
  function nearCars(fx: number, fz: number) {
    const P = cars.arr[0], M = cars.arr[1], lx = fx - ax, lz = fz - az, r2 = (NEAR + 6) ** 2; let k = 0;
    for (let i = 0; i < cars.n && k < NCAP; i++) { const dx = P[i * 4] - lx, dz = P[i * 4 + 2] - lz; if (dx * dx + dz * dz < r2) { nP.set(P.subarray(i * 4, i * 4 + 4), k * 4); nM.set(M.subarray(i * 4, i * 4 + 4), k * 4); k++; } }
    if (!k && nearWarm) { nP.fill(0, 0, 4); nP[1] = -1e4; nM.fill(0, 0, 4); k = 1; } // warm-up: one out of sight, so the pipeline is built
    nGeo.instanceCount = k;
    for (const at of [nPa, nMa]) { at.clearUpdateRanges(); at.addUpdateRange(0, Math.max(4, k * 4)); at.needsUpdate = true; }
    farMat.userData.lodC.value.set(lx, 0, lz); nearMat.userData.lodC.value.set(lx, 0, lz);
    nearMesh.position.copy(cars.mesh.position);
  }

  const recs: Rec[] = [], free: Rec[] = [], byKey = new Map<number, Rec>();
  function newRec(key: number): Rec {
    const r = free.pop() ?? { id: recs.length, key: 0, used: false, seen: 0, d: 0, want: 0, state: 0, a: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], data: null, s: [new Int32Array(0), new Int32Array(0), new Int32Array(0), new Int32Array(0), new Int32Array(0)], view: { f: new Float32Array(0), n: 0 } };
    if (r.id === recs.length) recs.push(r);
    r.key = key; r.used = true; r.state = 0; r.want = 0; r.data = null; byKey.set(key, r);
    return r;
  }
  const need = (a: Int32Array, n: number) => (a.length >= n ? a : new Int32Array(Math.max(n, a.length * 2)));
  function attach(r: Rec, d: BlockData) {
    r.data = d;
    r.s[0] = need(r.s[0], d.nBox[0] + d.nBox[1] + d.nBox[2]); r.s[1] = need(r.s[1], d.nHouse[0] + d.nHouse[1] + d.nHouse[2]);
    r.s[2] = need(r.s[2], d.nTree[0] + d.nTree[1] + d.nTree[2]); r.s[3] = need(r.s[3], d.nCar); r.s[4] = need(r.s[4], d.nPalm[0] + d.nPalm[1] + d.nPalm[2]);
    r.view.f = d.glow.f; r.view.n = 0;
  }
  /** the items of one level: pool, source array, count, offset of the level in the record's slot array */
  function levelItems(d: BlockData, lv: number, fn: (p: Pool, src: Float32Array, n: number, off: number) => void) {
    const k = lv - 1;
    fn(pools[0], d.box[k], d.nBox[k], k === 0 ? 0 : k === 1 ? d.nBox[0] : d.nBox[0] + d.nBox[1]);
    fn(pools[1], d.house[k], d.nHouse[k], k === 0 ? 0 : k === 1 ? d.nHouse[0] : d.nHouse[0] + d.nHouse[1]);
    fn(pools[2], d.tree[k], d.nTree[k], k === 0 ? 0 : k === 1 ? d.nTree[0] : d.nTree[0] + d.nTree[1]);
    fn(pools[4], d.palm[k], d.nPalm[k], k === 0 ? 0 : k === 1 ? d.nPalm[0] : d.nPalm[0] + d.nPalm[1]);
    if (lv === 3) fn(pools[3], d.car, d.nCar, 0);
  }
  function apply(r: Rec, t: number) {
    const d = r.data!, s = r.state;
    if (t > s) for (let lv = s + 1; lv <= t; lv++) levelItems(d, lv, (p, src, n, off) => { const sl = r.s[p.idx]; for (let k = 0; k < n; k++) sl[off + k] = p.add(r.id, off + k, src, k * p.w, ax, az); });
    else for (let lv = s; lv > t; lv--) levelItems(d, lv, (p, _src, n, off) => {
      const sl = r.s[p.idx];
      for (let k = 0; k < n; k++) { const i = sl[off + k]; if (i < 0) continue; if (p.remove(i)) recs[p.rec[i]].s[p.idx][p.item[i]] = i; sl[off + k] = -1; }
    });
    r.state = t;
    const gn = t >= 3 ? d.glow.n : t >= 1 ? d.nGlowFar : 0;
    if (gn !== r.view.n) { r.view.n = gn; glows.put(r.id, gn > 0 ? (r.view as unknown as Glows) : null); }
  }
  function release(r: Rec) { if (r.data && r.state > 0) apply(r, 0); else if (r.view.n) { r.view.n = 0; glows.put(r.id, null); } r.used = false; r.data = null; byKey.delete(r.key); free.push(r); }

  // ---- planning
  /** the longest plan and block generation so far (ms), for the test page */
  const stats = { plan: 0, gen: 0 };
  let seen = 0, px = 1e9, pz = 1e9, pAlt = -1, tick = 0, alt = 0;
  const queue: Rec[] = []; let qi = 0;
  function plan(fx: number, fz: number) {
    seen++;
    const reach = RF + 10;
    for (let ci = Math.floor((fx - reach) / 600); ci <= Math.floor((fx + reach) / 600); ci++) for (let cj = Math.floor((fz - reach) / 600); cj <= Math.floor((fz + reach) / 600); cj++) {
      const c = blocks.cellBlocks(ci, cj);
      for (let o = 0; o < c.length; o += 13) {
        const x0 = c[o + 5], z0 = c[o + 6], x1 = c[o + 7], z1 = c[o + 8];
        const dx = Math.max(x0 - fx, 0, fx - x1), dz = Math.max(z0 - fz, 0, fz - z1), d = Math.sqrt(dx * dx + dz * dz + alt * alt * 0.8);
        const want = d < RN ? 3 : d < RM ? 2 : d < RF ? 1 : 0;
        let r = byKey.get(c[o]);
        if (!r) { if (!want) continue; r = newRec(c[o]); const A = r.a; for (let q = 0; q < 12; q++) A[q] = c[o + 1 + q]; }
        r.d = d; r.want = want; r.seen = seen;
      }
    }
    queue.length = 0;
    for (const r of recs) { if (!r.used) continue; if (r.seen !== seen) r.want = 0; if (r.want !== r.state || (r.want > 0 && !r.data)) queue.push(r); }
    // first what goes away (frees room), then nearest first
    queue.sort((p, q) => (p.want < p.state ? -1e9 : p.d) - (q.want < q.state ? -1e9 : q.d));
    qi = 0; px = fx; pz = fz; pAlt = alt;
  }

  return {
    pools, ranges: { RN, RM, RF }, stats,
    /** stream round the focus within the budget (ms); returns ms spent */
    update(fx: number, fz: number, fy: number, budget: number, every: boolean) {
      const t0 = performance.now();
      if (Math.abs(fx - ax) > 4096 || Math.abs(fz - az) > 4096) {
        const nx = Math.round(fx / 4096) * 4096, nz = Math.round(fz / 4096) * 4096;
        for (const p of pools) { p.shift(nx - ax, nz - az); p.mesh.position.set(nx, 0, nz); }
        ax = nx; az = nz;
      }
      if ((++tick & 7) === 0 || every) alt = Math.max(0, fy - L.height(fx, fz));
      if (every || Math.hypot(fx - px, fz - pz) > 40 || Math.abs(alt - pAlt) > 25) { const tp = performance.now(); plan(fx, fz); stats.plan = Math.max(stats.plan, performance.now() - tp); }
      while (qi < queue.length) {
        const r = queue[qi];
        if (r.used) {
          if (r.want === 0) release(r);
          else {
            if (!r.data) { const A = r.a, tg = performance.now(); attach(r, blocks.get(r.key, A[0], A[1], A[2], A[3], A[4], A[5], A[6], A[7], A[8], A[9], A[10], A[11])); stats.gen = Math.max(stats.gen, performance.now() - tg); }
            if (r.state !== r.want) apply(r, r.want);
          }
        }
        qi++;
        if (!every && performance.now() - t0 > budget) break;
      }
      for (const p of pools) p.flush();
      nearCars(fx, fz);
      glows.commit();
      return performance.now() - t0;
    },
    /** the near ring still has work queued */
    urgent() { return qi < queue.length && queue[qi].want === 3; },
    pending() { return queue.length - qi; },
    warm(on: boolean) { for (const p of pools) { p.warm(on); p.flush(); } nearWarm = on; },
    live() { let n = 0; for (const r of recs) if (r.used && r.state > 0) n++; return n; },
  };
}
export type Stream = ReturnType<typeof createStream>;
