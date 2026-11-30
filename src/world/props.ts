// Wild and roadside props. Placed per 96 m chunk from hashes (so they are always the same), instanced in fixed-capacity
// pools, nothing allocated while streaming. Chunks live in a toroidal window round the focus: near ones go to the full
// meshes, far ones put their trees and hedges into three cheap stand-in pools, the rest are recycled. Past the stand-ins
// the ground's canopy takes over (ground.ts), raised from the same chances (cover.ts).
//   wild:      several tree species per biome (broadleaf, birch, conifer, fir, palm, cactus, a forked desert tree), shrubs,
//              desert scrub, rocks and outcrops, fallen logs in forests; forests come in groves with clearings, open
//              grassland in copses; farmland (fields.ts) has no copses: hedges along its field edges, with trees in them
//   roadside:  reflector posts and km markers, signs, utility poles with sagging wires, guard rails on causeways and
//              embankments, fences on grassland, and through woods the forest edge: a wall of trees 12-16 m out, a broken
//              second row, bushes in front (near chunks only)
//   scatter:   grass tufts, flowers, pebbles, small scrub and ferns in 32 m chunks round the camera only, dropped when it flies high
// Shapes are in props-geo.ts.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import type { Collider } from '../core/contract';
import { WATER, ROAD_HALF, GRID, FLAT, pcg, type Terrain3 } from './terrain';
import {
  TREE, CONIFER, BUSH, ROCK, CACTUS, PALM, BIRCH, FIR, SCRUB, JOSHUA, POST, SIGN, POLE, WIRE, RAIL, TUFT, FLOWER, HEDGE, FERN, LOG, NTYPES,
  RAIL_STEP, isSpan, propGeometries, farTreeGeo, farConiferGeo, farHedgeGeo,
} from './props-geo';
import { grove, mixOf, treeKinds, treeRanges } from './cover';
import { FW, HS, HEDGE_STEP, type Fields } from './fields';
import { texture, positionWorld, vec2, vec3 } from 'three/tsl';
import { groundNoiseTexture } from './ground-tex';
export { TREE, CONIFER, BUSH, ROCK, CACTUS, PALM, NTYPES } from './props-geo';

const CS = 96, SUB = 10, KN = 64, KR = 120, K = KN + KR, F = 10; // chunk size, candidates per side, max wild / roadside items per chunk, floats per item
const SC = 32, SSUB = 8, KS = 56; // scatter: chunk size, candidates per side, max items
// item layout: x, y, z (x and z relative to the chunk corner), yaw, scale, kind, tint, has a far stand-in, height stretch (spans: length), spans: rise
const FAR_SHAPE: Record<number, [number, number, number]> = { [TREE]: [1, 1, 0x34491f], [BIRCH]: [0.55, 1.15, 0x55682a], [PALM]: [0.8, 1.4, 0x3a5424], [CONIFER]: [1, 1, 0x223a1e], [FIR]: [0.72, 1.32, 0x1c3528] };

class Pool {
  im: THREE.InstancedMesh; mat: Float32Array; col: Float32Array; cap: number; count = 0;
  owner: Int32Array; item: Int16Array; lo = 1e9; hi = -1;
  constructor(geo: THREE.BufferGeometry, m: THREE.Material, cap: number, group: THREE.Group, name: string) {
    this.cap = cap; this.im = new THREE.InstancedMesh(geo, m, cap); this.im.count = 0; this.im.frustumCulled = false; this.im.castShadow = false; this.im.receiveShadow = false; this.im.name = name; this.im.visible = false;
    this.im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); this.im.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mat = this.im.instanceMatrix.array as Float32Array; this.col = this.im.instanceColor.array as Float32Array;
    this.owner = new Int32Array(cap); this.item = new Int16Array(cap); group.add(this.im);
  }
  mark(i: number) { if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i; }
  flush() {
    this.im.count = this.count; this.im.visible = this.count > 0;
    if (this.hi < this.lo) return;
    const a = this.im.instanceMatrix, c = this.im.instanceColor!;
    a.clearUpdateRanges(); a.addUpdateRange(this.lo * 16, (this.hi - this.lo + 1) * 16); a.needsUpdate = true;
    c.clearUpdateRanges(); c.addUpdateRange(this.lo * 3, (this.hi - this.lo + 1) * 3); c.needsUpdate = true;
    this.lo = 1e9; this.hi = -1;
  }
}

interface Rec {
  id: number; size: number; cx: number; cz: number; used: boolean; gen: boolean; genB: boolean; ga: number; gb: number; gr: number; farStop: number; nFar: number;
  wok: boolean; hd: boolean; wc: Float32Array; state: number; want: number; n: number; data: Float32Array; slot: Int32Array; pool: Int8Array; d: number;
}
const mkRec = (id: number, size: number, k: number): Rec => ({ id, size, cx: 0, cz: 0, used: false, gen: false, genB: false, ga: 0, gb: 0, gr: 0, farStop: 1e9, nFar: 0, wok: false, hd: false, wc: new Float32Array(20), state: 0, want: 0, n: 0, data: new Float32Array(k * F), slot: new Int32Array(k).fill(-1), pool: new Int8Array(k).fill(-1), d: 0 });

export function createProps(group: THREE.Group, T: Terrain3, opts: { low: boolean; fields: Fields }) {
  const FL = opts.fields;
  const low = opts.low;
  const { near: RN, far: RF } = treeRanges(low), RS = low ? 40 : 62, DENS = low ? 0.75 : 1;
  const R = Math.ceil(RF / CS) + 1, NW = 2 * R + 1;
  const R2 = Math.ceil(RS / SC) + 1, NW2 = 2 * R2 + 1;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  const nearChunks = Math.ceil(Math.PI * ((RN + CS) / CS) ** 2) + 8, farChunks = Math.ceil(Math.PI * ((RF + CS) / CS) ** 2) + 8, scChunks = Math.ceil(Math.PI * ((RS + SC) / SC) ** 2) + 4;
  //                TREE CON BUSH ROCK CAC PALM BIRCH FIR SCRUB JOSH POST SIGN POLE WIRE RAIL TUFT FLOWER
  const perNear = [44, 36, 28, 12, 8, 10, 22, 32, 14, 6, 5, 1, 3, 3, 16, 0, 0, 14, 0, 4];
  const perScat = [0, 0, 2, 6, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 48, 12, 0, 12, 0];
  const cap = perNear.map((c, t) => Math.max(1, c * nearChunks + perScat[t] * scChunks));
  const geos = propGeometries();
  // hedges get their own material: leaf clumps (about 0.25 m) from the ground's noise texture in world space, one tap
  const hedgeMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  { const NT = groundNoiseTexture(), w = positionWorld, t = texture(NT, vec2(w.x.add(w.z.mul(0.37)), w.y.add(w.z.mul(0.21))).mul(0.35));
    hedgeMat.colorNode = vec3(1, 1, 1).mul(t.b.mul(0.62).add(0.62)).mul(t.r.mul(0.3).add(0.85)); }
  const pools = geos.map((g, t) => new Pool(g, t === HEDGE ? hedgeMat : mat, cap[t], group, 'props' + t));
  const far = new Pool(farTreeGeo(), mat, 16 * farChunks, group, 'farTrees'), farC = new Pool(farConiferGeo(), mat, 14 * farChunks, group, 'farConifers');
  const farH = new Pool(farHedgeGeo(), hedgeMat, 12 * farChunks, group, 'farHedges');
  const all = [...pools, far, farC, farH];
  // the camera's height, picked up when the pools draw (props never see the camera otherwise): scatter is dropped from high up
  let camY = -1e9;
  const seeCam = (_r: any, _s: any, cam: THREE.Camera) => { camY = cam.position.y; };
  for (const p of all) p.im.onBeforeRender = seeCam as any;

  const recs: Rec[] = [];
  for (let i = 0; i < NW * NW; i++) recs.push(mkRec(i, CS, K));
  const S0 = recs.length;
  for (let i = 0; i < NW2 * NW2; i++) recs.push(mkRec(S0 + i, SC, KS));
  const recOf = (cx: number, cz: number) => recs[(((cx % NW) + NW) % NW) * NW + (((cz % NW) + NW) % NW)];
  const srecOf = (cx: number, cz: number) => recs[S0 + (((cx % NW2) + NW2) % NW2) * NW2 + (((cz % NW2) + NW2) % NW2)];
  const SALT = pcg((T.seed >>> 0) ^ 0x68e31da4), SALT2 = pcg(SALT ^ 0x2545f491), SALTR = pcg(SALT ^ 0x51ed270b), SALTH = pcg(SALT ^ 0x6a09e667);
  const hh = (a: number, b: number, s: number) => pcg((pcg(((a | 0) ^ s) >>> 0) + ((b | 0) >>> 0)) >>> 0);
  const fr = (h: number) => (h >>> 8) / 16777216;
  let ax = 0, az = 0; // anchor: pool meshes sit here, instance matrices are relative to it (precision far from the origin)

  // slow fields (groves and clearings, a forest's species mix) and the chances are in cover.ts: the ground's far canopy uses them too
  const KW = [0, 0, 0, 0];

  // ---- writing one item into a record
  function push(r: Rec, x: number, y: number, z: number, rot: number, sc: number, type: number, tint: number, farOne: boolean, sy = 1, dy = 0) {
    const o = r.n * F, d = r.data;
    d[o] = x - r.cx * r.size; d[o + 1] = y; d[o + 2] = z - r.cz * r.size; d[o + 3] = rot; d[o + 4] = sc; d[o + 5] = type; d[o + 6] = tint; d[o + 7] = farOne ? 1 : 0; d[o + 8] = sy; d[o + 9] = dy;
    r.n++;
  }

  // ---- placing one chunk's wild things
  const W = { c: 0, g: 0, f: 0, d: 0, a: 0, C: 0, M: 0, A: 0 };
  const TREE_T = [0xffffff, 0xffffff, 0xffffff, 0xe8ecc8, 0xe8ecc8, 0xd0dca8, 0xd0dca8, 0xb8cc98, 0xf4e0a0, 0xf8d890, 0xe0e4b0, 0xc8d4a0, 0xffe8b0, 0xd8e0b8, 0xffffff, 0xf0d898];
  const CON_T = [0xffffff, 0xd8e0c8, 0xb8c8b0, 0xe8e0c0], BIRCH_T = [0xffffff, 0xf4ecb4, 0xffe090, 0xe8f0c0], BUSH_T = [0xffffff, 0xe8e0a0, 0xc0d090, 0xf0d8a0];
  /** the biome weights at the chunk's four corners (they change over kilometres: in between, bilinear is plenty) */
  function cornerWeights(r: Rec) {
    for (let q = 0; q < 4; q++) { T.weights((r.cx + (q & 1)) * r.size, (r.cz + (q >> 1)) * r.size, W); r.wc.set([W.c, W.g, W.f, W.d, W.a], q * 5); }
    r.wok = true;
  }
  function blend(r: Rec, x: number, z: number) {
    const wc = r.wc, u = x / r.size - r.cx, v = z / r.size - r.cz, k0 = (1 - u) * (1 - v), k1 = u * (1 - v), k2 = (1 - u) * v, k3 = u * v;
    W.c = wc[0] * k0 + wc[5] * k1 + wc[10] * k2 + wc[15] * k3; W.g = wc[1] * k0 + wc[6] * k1 + wc[11] * k2 + wc[16] * k3;
    W.f = wc[2] * k0 + wc[7] * k1 + wc[12] * k2 + wc[17] * k3; W.d = wc[3] * k0 + wc[8] * k1 + wc[13] * k2 + wc[18] * k3; W.a = wc[4] * k0 + wc[9] * k1 + wc[14] * k2 + wc[19] * k3;
  }
  const clearOfRoads = (s: any, m: number) => !((s.road > 0.001 && (s.road > 0.7 || Math.abs(s.h - s.hn) > 0.8)) || s.town > 0 || s.air > 0 || (s.eEW > 0 && s.dEW < m) || (s.eNS > 0 && s.dNS < m));
  /** Place a chunk's candidates until the deadline; true when this phase of the chunk is complete. Resumable: a dense chunk
   * costs a few milliseconds, so it is spread over frames. Phase 0 (every chunk in range) places only the trees that also
   * have a far stand-in; phase 1 (only once the chunk is near) places the rest, then the roadside things. */
  function generate(r: Rec, deadline: number, phase: number) {
    if (!r.wok) cornerWeights(r);
    let g = phase === 0 ? r.ga : r.gb;
    if (phase === 0 && g === 0) { r.n = 0; r.nFar = 0; r.farStop = 1e9; r.hd = false; }
    const NN = SUB * SUB, cell = CS / SUB, gx0 = r.cx * SUB, gz0 = r.cz * SUB;
    for (; g < NN; g++) {
      if (r.n >= KN) { g = NN; break; }
      if ((g & 3) === 0 && performance.now() > deadline) { if (phase === 0) r.ga = g; else r.gb = g; return false; }
      const gg = (g * 37) % NN, a = (gg / SUB) | 0, b = gg - a * SUB; // a scrambled order: if the chunk fills up, the gaps are spread out
      const gx = gx0 + a, gz = gz0 + b, h = pcg((pcg(((gx | 0) ^ SALT) >>> 0) + ((gz | 0) >>> 0)) >>> 0);
      if (phase === 0 && !(((h >>> 12) & 15) < 9 && g < r.farStop)) continue; // far pass: only candidates that can have a stand-in
      const u1 = (h & 255) / 256, u2 = ((h >>> 8) & 255) / 256, pick = ((h >>> 16) & 1023) / 1024, u3 = (h >>> 26) / 64;
      const x = (gx + 0.1 + u1 * 0.8) * cell, z = (gz + 0.1 + u2 * 0.8) * cell;
      blend(r, x, z);
      // chance of each kind by biome
      const gr = grove(x, z), g4 = gr * gr * gr * gr;
      // (the same chances as treeChance in cover.ts: the far canopy is raised from them). Farmland has no wild copses, and
      // few bushes or rocks in its fields: its trees stand in the hedgerows (hedges() below)
      const fmv = W.g > 0.5 ? FL.farm(x, z, W.g) : 0;
      const pFor = W.f * (0.5 + 0.45 * gr) * DENS, pAlp = W.a * (0.22 + 0.22 * gr) * DENS, pGr = W.g * (0.012 + 0.34 * g4) * (1 - fmv) * DENS, pCo = W.c * 0.012;
      const pPalm = W.c * 0.065 + W.d * 0.003, pBush = W.g * 0.1 * (1 - 0.85 * fmv) + W.f * 0.05 + W.c * 0.06 + W.a * 0.03, pScrub = W.d * 0.09 + W.c * 0.02;
      const pRock = W.a * 0.1 + W.d * 0.035 + W.g * 0.01 * (1 - fmv) + W.c * 0.02 + W.f * 0.012, pCac = W.d * 0.045, pJosh = W.d * (0.008 + 0.03 * gr), pLog = W.f * 0.028;
      let type = -1, acc = pFor + pAlp + pGr + pCo;
      if (pick < acc) {
        // which tree: a forest's mix drifts between broadleaf-and-birch and conifer-and-fir stands
        const h2 = pcg(h ^ SALT2), q = fr(h2), [wB, wBi, wC, wF] = treeKinds(W, mixOf(x, z), KW);
        const tot = wB + wBi + wC + wF, k = q * tot;
        type = k < wB ? TREE : k < wB + wBi ? BIRCH : k < wB + wBi + wC ? CONIFER : FIR;
      }
      else if (pick < (acc += pBush)) type = BUSH; else if (pick < (acc += pRock)) type = ROCK; else if (pick < (acc += pCac)) type = CACTUS;
      else if (pick < (acc += pPalm)) type = PALM; else if (pick < (acc += pScrub)) type = SCRUB; else if (pick < (acc += pJosh)) type = JOSHUA;
      else if (pick < (acc += pLog)) type = LOG;
      if (type < 0) continue;
      const tall = type === TREE || type === CONIFER || type === PALM || type === BIRCH || type === FIR;
      let farOne = tall && ((h >>> 12) & 15) < 9 && g < r.farStop; // over half the trees have a far stand-in (at most 12 a chunk)
      if (phase === 0 && farOne && r.nFar >= 12) { r.farStop = g; farOne = false; }
      if (farOne !== (phase === 0)) continue;
      const s = T.sample(x, z), y = s.h;
      if (!clearOfRoads(s, tall ? 11 : 9)) continue;
      if (y < WATER + (type === PALM ? 0.8 : 1.4)) continue;
      if (tall && y > 250 + u3 * 30) continue;
      const hx = T.natural(x + 2, z, s.w, true) - s.hn, hz = T.natural(x, z + 2, s.w, true) - s.hn, sl = Math.sqrt(hx * hx + hz * hz) / 2;
      if (sl > (type === ROCK ? 0.9 : type === LOG ? 0.3 : 0.55)) continue;
      const hb = h >>> 3, rot = ((h >>> 4) & 1023) / 1024 * Math.PI * 2;
      let sc = 0.75 + u3 * 0.6, tint = 0xffffff, sy = 1;
      if (type === TREE) { sc = 0.75 + u3 * 0.65; tint = TREE_T[hb & 15]; sy = 0.85 + ((hb >>> 4) & 7) / 7 * 0.35; }
      else if (type === CONIFER) { sc = 0.7 + u3 * 0.7; tint = CON_T[hb & 3]; sy = 0.9 + ((hb >>> 4) & 7) / 7 * 0.25; }
      else if (type === FIR) { sc = 0.7 + u3 * 0.6; tint = CON_T[hb & 3]; sy = 0.85 + ((hb >>> 4) & 7) / 7 * 0.35; }
      else if (type === BIRCH) { sc = 0.75 + u3 * 0.5; tint = BIRCH_T[hb & 3]; sy = 0.9 + ((hb >>> 4) & 7) / 7 * 0.25; }
      else if (type === BUSH) { sc = 0.7 + u3 * 1.1; tint = W.d > 0.4 ? 0xd8b880 : BUSH_T[hb & 3]; }
      else if (type === SCRUB) { sc = 0.6 + u3 * 1.0; tint = BUSH_T[hb & 3]; sy = 0.8 + ((hb >>> 4) & 7) / 7 * 0.5; }
      else if (type === ROCK) { sc = (0.6 + u3 * u3 * 3.2) * (1 + W.a * 1.5); tint = W.d > 0.4 ? 0xe0a080 : W.a > 0.4 ? 0xc0bcb8 : 0xb8b0a0; sy = 0.7 + ((hb >>> 4) & 7) / 7 * 0.5; }
      else if (type === CACTUS) sc = 0.8 + u3 * 0.7;
      else if (type === JOSHUA) { sc = 0.75 + u3 * 0.7; sy = 0.85 + ((hb >>> 4) & 7) / 7 * 0.4; }
      else if (type === LOG) { sc = 0.75 + u3 * 0.55; tint = BUSH_T[hb & 3]; }
      else sc = 0.85 + u3 * 0.5;
      push(r, x, y - (type === ROCK ? sc * 0.25 * sy : 0.1), z, rot, sc, type, tint, farOne, sy);
      if (farOne) r.nFar++;
      // a big rock brings a couple of smaller ones: an outcrop
      if (type === ROCK && sc > 2.2 && phase === 1) {
        for (let e = 0; e < 2 && r.n < KN; e++) {
          const a2 = rot + 2.2 + e * 2.1, dd = sc * (1.1 + e * 0.35), ex = x + Math.cos(a2) * dd, ez = z + Math.sin(a2) * dd, s2 = sc * (0.45 - e * 0.12);
          const sm = T.sample(ex, ez); if (!clearOfRoads(sm, 12) || sm.h < WATER + 1) continue;
          push(r, ex, sm.h - s2 * 0.2, ez, rot + e * 1.7, s2, ROCK, tint, false, 0.6 + e * 0.3);
        }
      }
    }
    if (phase === 0) { r.ga = g; if (!r.hd) { hedges(r); r.hd = true; } return true; }
    r.gb = g;
    return roadside(r, deadline);
  }

  // ---- farmland hedges (fields.ts): spans along the field edges that have a hedge, and now and then a tree standing in
  // one. Placed in the far pass: a hedge has a cheap far stand-in and its trees have stand-ins, so hedgerows read as lines
  // of trees and hedges far off. A span belongs to the chunk holding its start; gaps (gates) by hash.
  const HP = { x: 0, z: 0 }, HQ = { x: 0, z: 0 }, HEDGE_T = [0xffffff, 0xe8ecc0, 0xd0dca8, 0xf4f0c8];
  /** ground height where a hedge may stand (farmland, clear of roads, towns, airstrips and water), or NaN */
  function hedgeAt(x: number, z: number) {
    const s = T.sample(x, z);
    if (s.town > 0.02 || s.air > 0.01 || s.h < WATER + 2.2 || (s.eEW > 0 && s.dEW < FLAT + 9) || (s.eNS > 0 && s.dNS < FLAT + 9) || FL.farm(x, z, s.w.g) < 0.5) return NaN;
    return s.h;
  }
  // the far end of the last span tried (layout point and height): when the next span starts there, its sample is reused
  let lastU = NaN, lastV = NaN, lastY = NaN;
  function span(r: Rec, u0: number, v0: number, u1: number, v1: number) {
    const x0 = r.cx * CS, z0 = r.cz * CS;
    FL.toWorld(u0, v0, HP); if (HP.x < x0 || HP.x >= x0 + CS || HP.z < z0 || HP.z >= z0 + CS || r.n >= KN) return;
    const hs = hh(Math.round(u0 * 4), Math.round(v0 * 4), SALTH); if (fr(hs) < 0.06) return; // a gate
    const y0 = u0 === lastU && v0 === lastV ? lastY : hedgeAt(HP.x, HP.z); if (Number.isNaN(y0)) return;
    FL.toWorld(u1, v1, HQ); const y1 = hedgeAt(HQ.x, HQ.z); lastU = u1; lastV = v1; lastY = y1; if (Number.isNaN(y1)) return;
    const dx = HQ.x - HP.x, dz = HQ.z - HP.z;
    push(r, HP.x, y0 - 0.05, HP.z, Math.atan2(dx, dz), 1, HEDGE, HEDGE_T[(hs >>> 3) & 3], true, Math.hypot(dx, dz), y1 - y0);
    // a tree in the hedge: mostly broadleaf, some birch, now and then a conifer
    const ht = pcg(hs ^ SALT2);
    if (fr(ht) < 0.24 && r.n < KN) {
      const t = 0.25 + fr(pcg(ht)) * 0.5, tx = HP.x + dx * t, tz = HP.z + dz * t, k = (ht >>> 4) & 15, u3 = ((ht >>> 10) & 63) / 64;
      const type = k < 10 ? TREE : k < 13 ? BIRCH : CONIFER, ty = T.heightAt(tx, tz);
      const sc = type === TREE ? 0.85 + u3 * 0.55 : 0.8 + u3 * 0.45, tint = type === TREE ? TREE_T[k] : type === BIRCH ? BIRCH_T[k & 3] : CON_T[k & 3];
      push(r, tx, ty - 0.1, tz, u3 * 6.283, sc, type, tint, true, 0.9 + ((ht >>> 18) & 7) / 7 * 0.3);
    }
  }
  function hedges(r: Rec) {
    const x0 = r.cx * CS, z0 = r.cz * CS;
    // nothing to do without farmland at the corners or the middle of the chunk (the farmed share changes over kilometres)
    let any = false;
    for (let q = 0; q < 5 && !any; q++) { const px = x0 + (q === 4 ? CS / 2 : (q & 1) * CS), pz = z0 + (q === 4 ? CS / 2 : (q >> 1) * CS); T.weights(px, pz, W); any = FL.farm(px, pz, W.g) > 0.3; }
    if (!any) return;
    const uLo = x0 - 40, uHi = x0 + CS + 40, vLo = z0 - 40, vHi = z0 + CS + 40;
    // column edges, in 16 m spans
    for (let k = Math.floor(uLo / FW) - 1; k <= Math.ceil(uHi / FW) + 1; k++) {
      const u = FL.edgeU(k); if (u < uLo || u > uHi) continue;
      for (let v = Math.floor(vLo / HEDGE_STEP) * HEDGE_STEP; v < vHi; v += HEDGE_STEP) if (FL.hedgeU(k, Math.floor(v / HS))) span(r, u, v, u, v + HEDGE_STEP);
    }
    // cross edges in each column that reaches the chunk, in spans of about 16 m across the column
    for (let cu = FL.colAt(uLo); FL.edgeU(cu) < uHi; cu++) {
      const ua = FL.edgeU(cu), ub = FL.edgeU(cu + 1), len = FL.colLen(cu), off = FL.colOff(cu), m = Math.max(1, Math.round((ub - ua) / HEDGE_STEP)), du = (ub - ua) / m;
      for (let n = Math.ceil((vLo + off) / len); n * len - off < vHi; n++) {
        if (!FL.hedgeV(cu, n)) continue;
        const v = n * len - off;
        for (let i = 0; i < m; i++) span(r, ua + i * du, v, ua + (i + 1) * du, v);
      }
    }
  }

  // ---- roadside things, along the road lines that cross the chunk
  const P = { x: 0, z: 0, ux: 0, uz: 0 };
  /** the point `off` metres to one side of line i at parameter t (z for a N-S line, x for an E-W one) */
  function linePt(ns: boolean, i: number, t: number, side: number, off: number) {
    const c = ns ? T.lineX(i, t) : T.lineZ(i, t), d = ns ? T.lineXd(i, t) : T.lineZd(i, t), l = Math.sqrt(1 + d * d);
    if (ns) { P.ux = d / l; P.uz = 1 / l; P.x = c + side * off * P.uz; P.z = t - side * off * P.ux; }
    else { P.ux = 1 / l; P.uz = d / l; P.x = t - side * off * P.uz; P.z = c + side * off * P.ux; }
    return P;
  }
  /** is the road there (this line's stretch exists, no crossing road, town or airstrip close); the sample stays in S */
  let S: any = null;
  function roadOk(ns: boolean, i: number, x: number, z: number, cross: number) {
    const s = S = T.sample(x, z);
    if ((ns ? s.iN !== i || s.eNS <= 0 : s.jN !== i || s.eEW <= 0) || s.town > 0.01 || s.air > 0.02) return false;
    return (ns ? s.dEW : s.dNS) > cross;
  }
  const SIGN_T = [0x2f7a4a, 0x2f5f8f, 0xb8752a, 0xe8e2d4, 0x2f7a4a];
  /** a tree of the local stand's species mix at (x, y, z), sized and tinted as the wild ones are (near only) */
  function edgeTree(r: Rec, x: number, y: number, z: number, h: number, w: typeof W) {
    const [wB, wBi, wC, wF] = treeKinds(w, mixOf(x, z), KW), q = fr(pcg(h ^ 0x51)) * (wB + wBi + wC + wF), hb = h >>> 3, u3 = ((h >>> 20) & 63) / 64;
    const type = q < wB ? TREE : q < wB + wBi ? BIRCH : q < wB + wBi + wC ? CONIFER : FIR;
    let sc = 0.8 + u3 * 0.55, tint = TREE_T[hb & 15], sy = 0.85 + ((hb >>> 4) & 7) / 7 * 0.35;
    if (type === CONIFER || type === FIR) { tint = CON_T[hb & 3]; sy = 0.9 + ((hb >>> 4) & 7) / 7 * 0.3; } else if (type === BIRCH) { sc = 0.8 + u3 * 0.45; tint = BIRCH_T[hb & 3]; }
    push(r, x, y - 0.1, z, ((h >>> 4) & 1023) / 1024 * 6.283, sc, type, tint, false, sy);
  }
  /** roadside work is split in steps (line x kind) so a chunk can stop between them; true when the chunk is done */
  function roadside(r: Rec, deadline: number) {
    const x0 = r.cx * CS, z0 = r.cz * CS;
    const i0 = Math.ceil((x0 - 200) / GRID), i1 = Math.floor((x0 + CS + 200) / GRID), j0 = Math.ceil((z0 - 200) / GRID), j1 = Math.floor((z0 + CS + 200) / GRID);
    const nI = i1 - i0 + 1, nJ = j1 - j0 + 1, steps = (nI + nJ) * 6;
    let woods = 0; for (let q = 0; q < 4; q++) woods = Math.max(woods, r.wc[q * 5 + 2] + r.wc[q * 5 + 4] * 0.7); // forest + alpine at the corners
    for (; r.gr < steps; r.gr++) {
      if (performance.now() > deadline) return false;
      const li = (r.gr / 6) | 0, kind = r.gr - li * 6, ns = li < nI, line = ns ? i0 + li : j0 + li - nI;
      const lo = (ns ? z0 : x0) - 16, hi = (ns ? z0 : x0) + CS + 16;
      const inside = (x: number, z: number) => x >= x0 && x < x0 + CS && z >= z0 && z < z0 + CS;
      // quick reject: the line is nowhere near this chunk
      const mid = ns ? T.lineX(line, z0 + CS / 2) : T.lineZ(line, x0 + CS / 2), cmin = ns ? x0 : z0;
      if (mid < cmin - 40 || mid > cmin + CS + 40) continue;
      const salt = ns ? SALTR : SALTR ^ 0x7f4a7c15;
      if (kind === 0) { // reflector posts every 50 m, a km marker every 1000 m
        for (let t = Math.ceil(lo / 50) * 50; t < hi; t += 50) for (const side of [-1, 1]) {
          if (r.n >= K) return true;
          const p = linePt(ns, line, t, side, ROAD_HALF + 1.7); if (!inside(p.x, p.z) || !roadOk(ns, line, p.x, p.z, 22)) continue;
          const km = side > 0 && t % 1000 === 0, rot = Math.atan2(p.ux, p.uz);
          push(r, p.x, S.h - 0.05, p.z, rot, 1, POST, 0xffffff, false, km ? 1.05 : 1, 0);
          if (km) r.data[(r.n - 1) * F + 4] = 1, r.data[(r.n - 1) * F + 9] = 2.6; // a km marker: the post widened (dy carries the width here)
        }
      } else if (kind === 1) { // a sign now and then, facing the traffic that reaches it
        for (let t = Math.ceil((lo - 137) / 400) * 400 + 137; t < hi; t += 400) {
          const hs = hh(line, Math.round(t / 400), salt ^ 0x3c6ef372); if (fr(hs) > 0.3 || r.n >= K) continue;
          const side = hs & 1 ? 1 : -1, p = linePt(ns, line, t, side, ROAD_HALF + 3.8); if (!inside(p.x, p.z) || !roadOk(ns, line, p.x, p.z, 40)) continue;
          if (S.h - S.hn > 2 || S.hn < WATER + 0.5) continue;
          push(r, p.x, S.h - 0.1, p.z, side > 0 ? Math.atan2(-p.ux, -p.uz) : Math.atan2(p.ux, p.uz), 0.9 + fr(pcg(hs)) * 0.3, SIGN, SIGN_T[(hs >>> 3) % 5], false);
        }
      } else if (kind === 2) { // utility poles with wires, along some stretches
        const STEP = 45;
        for (let t = Math.ceil(lo / STEP) * STEP; t < hi; t += STEP) {
          const hs = hh(line, Math.floor(t / GRID), salt ^ 0x1b873593); if (fr(hs) > 0.38) continue;
          if (r.n + 2 > K) return true;
          const side = hs & 1 ? 1 : -1, off = ROAD_HALF + 9 + (hs >>> 4 & 3);
          const p = linePt(ns, line, t, side, off); if (!inside(p.x, p.z) || !roadOk(ns, line, p.x, p.z, off + 12) || S.hn < WATER + 0.6 || Math.abs(S.h - S.hn) > 3) continue;
          const px = p.x, pz = p.z, py = S.h, rot = Math.atan2(p.ux, p.uz);
          push(r, px, py - 0.3, pz, rot, 1, POLE, 0xffffff, false);
          const q = linePt(ns, line, t + STEP, side, off);
          if (!roadOk(ns, line, q.x, q.z, off + 12) || S.hn < WATER + 0.6 || Math.abs(S.h - S.hn) > 3 || fr(hh(line, Math.floor((t + STEP) / GRID), salt ^ 0x1b873593)) > 0.38) continue;
          const dx = q.x - px, dz = q.z - pz;
          push(r, px, py - 0.3, pz, Math.atan2(dx, dz), 1, WIRE, 0xffffff, false, Math.hypot(dx, dz), S.h - py);
        }
      } else if (kind === 3 || kind === 4) { // 3: guard rails where the road runs on a causeway or a high bank; 4: fences on grassland
        const fence = kind === 4;
        let off = ROAD_HALF + 1.15;
        for (const side of [-1, 1]) {
          let py = 0, px = 0, pz = 0, ok = false, prevT = -1e9, prevOff = off;
          for (let t = Math.floor(lo / RAIL_STEP) * RAIL_STEP; t < hi + RAIL_STEP; t += RAIL_STEP) {
            if (fence) { const hf = hh(line, Math.floor(t / 300), salt ^ 0x85ebca6b ^ (side * 977)); if (fr(hf) > 0.42) { ok = false; continue; } off = ROAD_HALF + 12 + (hf >>> 5 & 7); if (off !== prevOff) ok = false; prevOff = off; }
            const p = linePt(ns, line, t, side, off);
            const good = roadOk(ns, line, p.x, p.z, off + (fence ? 10 : 3)) && (fence ? S.w.g > 0.45 && Math.abs(S.h - S.hn) < 1.2 && S.hn > WATER + 0.8 : S.hn < WATER + 0.6 || S.h - S.hn > 3.4);
            const x = p.x, z = p.z, y = S.h;
            if (good && ok && t - prevT === RAIL_STEP && inside(px, pz)) {
              if (r.n >= K) return true;
              const dx = x - px, dz = z - pz;
              push(r, px, py - 0.05, pz, Math.atan2(dx, dz), 1, RAIL, fence ? 0xb08060 : 0xffffff, false, Math.hypot(dx, dz), y - py);
            }
            ok = good; px = x; pz = z; py = y; prevT = t;
          }
        }
      } else if (kind === 5 && woods > 0.4) { // 5: where a road runs through woods, the forest stands as a wall: a row of trees 12-16 m out
        // every 6 m or so, a broken second row behind it, and undergrowth (bushes) in front, nearer the road
        for (let t = Math.ceil(lo / 6) * 6; t < hi; t += 6) for (const side of [-1, 1]) {
          const hs = hh(line * 2 + (side > 0 ? 1 : 0), Math.round(t / 6), salt ^ 0x2f8a1c33), off = 12 + fr(hs) * 4;
          const p = linePt(ns, line, t + (fr(pcg(hs)) - 0.5) * 3, side, off);
          if (!inside(p.x, p.z) || !roadOk(ns, line, p.x, p.z, 16)) continue;
          const wood = S.w.f + S.w.a * 0.7, x = p.x, z = p.z, y = S.h;
          if (wood < 0.45 || y < WATER + 1.5 || y > 250 || Math.abs(S.h - S.hn) > 1.5 || fr(pcg(hs ^ 0x9e37)) > 0.3 + wood * 0.65) continue; // gaps where the wood thins
          if (r.n + 3 > K) return true;
          edgeTree(r, x, y, z, hs, S.w);
          if (fr(pcg(hs ^ 0x77)) < 0.55) { // a bush in front, between this tree and the next
            const b = linePt(ns, line, t + 3, side, 9.6 + fr(pcg(hs ^ 0x78)) * 2);
            if (inside(b.x, b.z) && roadOk(ns, line, b.x, b.z, 14) && Math.abs(S.h - S.hn) < 1.5) push(r, b.x, S.h - 0.1, b.z, fr(pcg(hs ^ 0x79)) * 6.283, 0.75 + fr(pcg(hs ^ 0x7a)) * 0.9, BUSH, BUSH_T[(hs >>> 5) & 3], false);
          }
          if (fr(pcg(hs ^ 0x99)) < 0.6) { // the second row
            const b = linePt(ns, line, t + 3, side, off + 6 + fr(pcg(hs ^ 0x9a)) * 3);
            if (inside(b.x, b.z) && roadOk(ns, line, b.x, b.z, 20) && S.w.f + S.w.a * 0.7 > 0.45 && Math.abs(S.h - S.hn) < 2 && S.h > WATER + 1.5) edgeTree(r, b.x, S.h, b.z, pcg(hs ^ 0x9b), S.w);
          }
        }
      }
    }
    return true;
  }

  // ---- scatter: grass, flowers, pebbles, little scrub, close to the camera
  function scatter(r: Rec, deadline: number) {
    if (!r.wok) { T.weights((r.cx + 0.5) * SC, (r.cz + 0.5) * SC, W); r.wc.set([W.c, W.g, W.f, W.d, W.a], 0); r.wok = true; }
    const wc = r.wc, Wc = wc[0], Wg = wc[1], Wf = wc[2], Wd = wc[3], Wa = wc[4];
    const pT = (Wg * 0.7 + Wf * 0.15 + Wc * 0.32 + Wa * 0.3 + Wd * 0.1) * DENS, pFl = (Wg * 0.12 + Wa * 0.06 + Wf * 0.03) * DENS, pSt = Wd * 0.1 + Wa * 0.1 + 0.02, pSc = Wd * 0.05, pFe = (Wf * 0.3 + Wa * 0.06) * DENS;
    const cell = SC / SSUB, gx0 = r.cx * SSUB, gz0 = r.cz * SSUB, NN = SSUB * SSUB;
    let g = r.ga; if (g === 0) r.n = 0;
    for (; g < NN && r.n < KS; g++) {
      if ((g & 7) === 0 && performance.now() > deadline) { r.ga = g; return false; }
      const gg = (g * 29) & 63, a = gg >> 3, b = gg & 7, gx = gx0 + a, gz = gz0 + b, h = pcg((pcg(((gx | 0) ^ SALT2) >>> 0) + ((gz | 0) >>> 0)) >>> 0);
      const u1 = (h & 255) / 256, u2 = ((h >>> 8) & 255) / 256, pick = ((h >>> 16) & 1023) / 1024, u3 = (h >>> 26) / 64;
      const x = (gx + u1) * cell, z = (gz + u2) * cell;
      const meadow = grove(z * 1.7, x * 1.7);
      let type = -1, acc = pT;
      if (pick < acc) type = TUFT; else if (pick < (acc += pFl * (0.3 + meadow * 1.4))) type = FLOWER; else if (pick < (acc += pSt)) type = ROCK; else if (pick < (acc += pSc)) type = SCRUB; else if (pick < (acc += pFe)) type = FERN;
      if (type < 0) continue;
      const s = T.sample(x, z);
      if ((s.eEW > 0 && s.dEW < ROAD_HALF + 0.8) || (s.eNS > 0 && s.dNS < ROAD_HALF + 0.8) || s.onRunway || s.town > 0.3 || s.air > 0.5 || s.h < WATER + 0.5) continue;
      if (s.air > 0 && type !== TUFT) continue;
      if (type === FERN && ((s.eEW > 0 && s.dEW < ROAD_HALF + 3) || (s.eNS > 0 && s.dNS < ROAD_HALF + 3) || s.town > 0)) continue; // ferns keep off the verge
      const rot = u3 * 6.283 + u1;
      if (type === TUFT) {
        const dry = Wd > 0.45 || (Wc > 0.5 && s.h < 3);
        push(r, x, s.h - 0.04, z, rot, 0.8 + u3 * 0.6, TUFT, dry ? (h & 1 ? 0xf0c890 : 0xe0b880) : (h & 2 ? 0xffffff : h & 1 ? 0xe8f0b0 : 0xd0e0a0), false, 0.8 + u2 * 0.6);
      } else if (type === FLOWER) push(r, x, s.h - 0.03, z, rot, 0.9 + u3 * 0.6, FLOWER, 0xffffff, false);
      else if (type === ROCK) push(r, x, s.h - 0.06, z, rot, 0.12 + u3 * u3 * 0.4, ROCK, Wd > 0.4 ? 0xe0a080 : 0xb8b0a0, false, 0.6);
      else if (type === FERN) push(r, x, s.h - 0.05, z, rot, 0.8 + u3 * 0.6, FERN, BUSH_T[h & 3], false, 0.85 + u2 * 0.4);
      else push(r, x, s.h - 0.05, z, rot, 0.35 + u3 * 0.35, SCRUB, 0xf0d8a0, false);
    }
    r.ga = g;
    return true;
  }

  // ---- pool membership
  function addItem(r: Rec, k: number, p: Pool, pi: number) {
    if (p.count >= p.cap) return;
    const o = k * F, d = r.data, t = d[o + 5], i = p.count++, x = r.cx * r.size + d[o] - ax, y = d[o + 1], z = r.cz * r.size + d[o + 2] - az, rot = d[o + 3], m = p.mat, b = i * 16;
    let s = d[o + 4], sy = d[o + 8], tint = d[o + 6];
    const c = Math.cos(rot), sn = Math.sin(rot);
    if (isSpan(t)) { // a span: local z runs from this post to the next (length in sy, rise in dy)
      m[b] = c; m[b + 1] = 0; m[b + 2] = -sn; m[b + 3] = 0; m[b + 4] = 0; m[b + 5] = 1; m[b + 6] = 0; m[b + 7] = 0;
      m[b + 8] = sn * sy; m[b + 9] = d[o + 9]; m[b + 10] = c * sy; m[b + 11] = 0;
    } else {
      let sx = s;
      if (p === far || p === farC) { const fs = FAR_SHAPE[t]; s *= 1.05; sx = s * fs[0]; sy *= fs[1]; const ft = fs[2]; tint = ((((ft >> 16) & 255) * ((tint >> 16) & 255) / 255) << 16) | ((((ft >> 8) & 255) * ((tint >> 8) & 255) / 255) << 8) | (((ft & 255) * (tint & 255) / 255) | 0); }
      else if (t === POST && d[o + 9] > 0) sx = d[o + 9];
      const sz = t === POST ? s : sx;
      m[b] = c * sx; m[b + 1] = 0; m[b + 2] = -sn * sx; m[b + 3] = 0; m[b + 4] = 0; m[b + 5] = s * sy; m[b + 6] = 0; m[b + 7] = 0;
      m[b + 8] = sn * sz; m[b + 9] = 0; m[b + 10] = c * sz; m[b + 11] = 0;
    }
    m[b + 12] = x; m[b + 13] = y; m[b + 14] = z; m[b + 15] = 1;
    p.col[i * 3] = ((tint >> 16) & 255) / 255; p.col[i * 3 + 1] = ((tint >> 8) & 255) / 255; p.col[i * 3 + 2] = (tint & 255) / 255;
    p.owner[i] = r.id; p.item[i] = k; r.slot[k] = i; r.pool[k] = pi; p.mark(i);
  }
  const poolAt = (pi: number) => (pi === NTYPES ? far : pi === NTYPES + 1 ? farC : pi === NTYPES + 2 ? farH : pools[pi]);
  function removeItem(r: Rec, k: number) {
    const pi = r.pool[k]; if (pi < 0) return;
    const p = poolAt(pi), i = r.slot[k], last = --p.count;
    if (i !== last) {
      p.mat.copyWithin(i * 16, last * 16, last * 16 + 16); p.col.copyWithin(i * 3, last * 3, last * 3 + 3);
      const ow = recs[p.owner[last]], ok = p.item[last]; p.owner[i] = p.owner[last]; p.item[i] = ok; ow.slot[ok] = i; p.mark(i);
    }
    r.slot[k] = -1; r.pool[k] = -1;
  }
  function apply(r: Rec, state: number) {
    for (let k = 0; k < r.n; k++) removeItem(r, k);
    r.state = state;
    if (state === 0) return;
    for (let k = 0; k < r.n; k++) {
      const t = r.data[k * F + 5];
      if (state === 2) addItem(r, k, pools[t], t);
      else if (r.data[k * F + 7] === 0) continue; else if (t === CONIFER || t === FIR) addItem(r, k, farC, NTYPES + 1); else if (t === HEDGE) addItem(r, k, farH, NTYPES + 2); else addItem(r, k, far, NTYPES);
    }
  }
  function reset(r: Rec, cx: number, cz: number) {
    if (r.used) apply(r, 0);
    r.used = true; r.cx = cx; r.cz = cz; r.gen = false; r.genB = false; r.ga = 0; r.gb = 0; r.gr = 0; r.wok = false; r.hd = false; r.state = 0; r.n = 0; r.nFar = 0; r.farStop = 1e9;
  }

  const queue: Rec[] = [], squeue: Rec[] = [];
  let fcx = 1e9, fcz = 1e9, scx = 1e9, scz = 1e9, high = false, aloft = false, tick = 0, alt = 0;
  function plan(fx: number, fz: number) {
    queue.length = 0;
    for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
      const cx = fcx + dx, cz = fcz + dz, r = recOf(cx, cz);
      const ccx = (cx + 0.5) * CS - fx, ccz = (cz + 0.5) * CS - fz, d = Math.sqrt(ccx * ccx + ccz * ccz);
      if (!r.used || r.cx !== cx || r.cz !== cz) reset(r, cx, cz);
      r.d = d; r.want = d < (aloft ? 0 : RN) ? 2 : d < RF ? 1 : 0; // flying high, the stand-ins serve near chunks too
      if (r.want !== r.state || (!r.gen && r.want > 0) || (r.want === 2 && !r.genB)) queue.push(r);
    }
    queue.sort((a, b) => a.d - b.d);
  }
  function splan(fx: number, fz: number) {
    squeue.length = 0;
    for (let dx = -R2; dx <= R2; dx++) for (let dz = -R2; dz <= R2; dz++) {
      const cx = scx + dx, cz = scz + dz, r = srecOf(cx, cz);
      const ccx = (cx + 0.5) * SC - fx, ccz = (cz + 0.5) * SC - fz, d = Math.sqrt(ccx * ccx + ccz * ccz);
      if (!r.used || r.cx !== cx || r.cz !== cz) reset(r, cx, cz);
      r.d = d; r.want = !high && d < RS ? 2 : 0;
      if (r.want !== r.state || (!r.gen && r.want > 0)) squeue.push(r);
    }
    squeue.sort((a, b) => a.d - b.d);
  }
  let qi = 0, sqi = 0;
  return {
    pools, far, farC, farH,
    /** stream round the focus within the time budget (ms); returns ms spent */
    update(fx: number, fz: number, budget: number, every: boolean) {
      const t0 = performance.now(), end = every ? Infinity : t0 + budget;
      // re-anchor the pools when the focus has gone a long way: shift every live instance
      if (Math.abs(fx - ax) > 4096 || Math.abs(fz - az) > 4096) {
        const nx = Math.round(fx / 4096) * 4096, nz = Math.round(fz / 4096) * 4096, dx = nx - ax, dz = nz - az;
        for (const p of all) { for (let i = 0; i < p.count; i++) { p.mat[i * 16 + 12] -= dx; p.mat[i * 16 + 14] -= dz; } if (p.count) p.mark(0), p.mark(p.count - 1); p.im.position.set(nx, 0, nz); }
        ax = nx; az = nz;
      }
      const cx = Math.floor(fx / CS), cz = Math.floor(fz / CS);
      if ((++tick & 7) === 0 || every) alt = camY - T.heightAt(fx, fz); // the camera's height over the ground, a few times a second
      const up = aloft ? alt > 120 : alt > 170;
      if (cx !== fcx || cz !== fcz || up !== aloft || every) { fcx = cx; fcz = cz; aloft = up; plan(fx, fz); qi = 0; }
      while (qi < queue.length) {
        const r = queue[qi];
        if (r.want > 0 && !r.gen) { if (!generate(r, end, 0)) break; r.gen = true; }
        if (r.want === 2 && !r.genB) { if (!generate(r, end, 1)) break; r.genB = true; }
        if (r.state !== r.want) apply(r, r.want);
        qi++;
        if (!every && performance.now() - t0 > budget) break;
      }
      // scatter: after the main work, from what is left of the budget (or a sliver, so it never starves)
      const hi = alt > 70;
      const sx = Math.floor(fx / SC), sz = Math.floor(fz / SC);
      if (sx !== scx || sz !== scz || hi !== high || every) { scx = sx; scz = sz; high = hi; splan(fx, fz); sqi = 0; }
      const send = every ? Infinity : Math.max(t0 + budget, performance.now() + 0.06);
      while (sqi < squeue.length) {
        const r = squeue[sqi];
        if (r.want > 0 && !r.gen) { if (!scatter(r, send)) break; r.gen = true; }
        if (r.state !== r.want) apply(r, r.want);
        sqi++;
        if (performance.now() > send) break;
      }
      for (const p of all) p.flush();
      return performance.now() - t0;
    },
    pending() { return queue.length - qi; },
    /** a near chunk is still waiting, or the far ones have piled up */
    urgent() { return qi < queue.length && (queue[qi].want === 2 || queue.length - qi > 40); },
    /** trees, cactus, poles and big rocks near a point, as colliders */
    solids(x: number, z: number, rad: number, out: Collider[], n: number) {
      for (let cx = Math.floor((x - rad) / CS); cx <= Math.floor((x + rad) / CS); cx++) for (let cz = Math.floor((z - rad) / CS); cz <= Math.floor((z + rad) / CS); cz++) {
        const r = recOf(cx, cz); if (!r.used || !r.gen || r.cx !== cx || r.cz !== cz) continue;
        for (let k = 0; k < r.n; k++) {
          const o = k * F, t = r.data[o + 5], s = r.data[o + 4];
          let cr = 0, top = 0;
          if (t === ROCK) { if (s < 1.1) continue; cr = s * 0.95; top = s * 0.9 * r.data[o + 8]; }
          else if (t === TREE) { cr = 0.3 * s; top = 7.5 * s; } else if (t === CONIFER) { cr = 0.3 * s; top = 11 * s; } else if (t === FIR) { cr = 0.26 * s; top = 14 * s; }
          else if (t === BIRCH) { cr = 0.18 * s; top = 9 * s; } else if (t === PALM) { cr = 0.3 * s; top = 8.5 * s; } else if (t === CACTUS) { cr = 0.35; top = 4.2 * s; }
          else if (t === JOSHUA) { cr = 0.3 * s; top = 4.5 * s; } else if (t === POLE) { cr = 0.2; top = 9.4; } else continue;
          const px = cx * CS + r.data[o], pz = cz * CS + r.data[o + 2];
          const d = rad + cr; if ((px - x) ** 2 + (pz - z) ** 2 > d * d || n >= out.length) continue;
          const c = out[n++]; c.x = px; c.z = pz; c.r = cr; c.top = r.data[o + 1] + top;
        }
      }
      return n;
    },
    /** during warm-up: make sure every pool draws at least one instance so its pipeline is built */
    warmDummies(on: boolean) { for (const p of all) if (p.count === 0) { p.im.count = on ? 1 : 0; p.im.visible = on; } },
  };
}
export type Props = ReturnType<typeof createProps>;
