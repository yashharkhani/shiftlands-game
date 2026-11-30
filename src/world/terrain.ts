// The country: one height function written twice with the same maths, once for the CPU (physics, placement, the map)
// and once in TSL for the GPU (the ground grids, the water). Roads, towns and airstrips are part of it.
//
// Large scale: three slow fields. C (continent: sea below 0), M (moisture: desert .. forest), A (mountains). They give
// smooth biome weights (coast, grassland, forest, desert, alpine) and each biome adds its own relief.
// Roads: a warped grid of lines GRID metres apart. N-S line i runs at x = X_i(z), E-W line j at z = Z_j(x); each line has
// its own offset and wiggle from a hash. A stretch between two junctions (a cell edge) can be missing (hash, sea, mountains).
// Near a road the ground is levelled to the road's grade (a smoothed copy of the relief, evaluated on the centre line, so
// it is level across), with cut and fill shoulders; over water the grade is lifted into a causeway.
// Towns sit on some junctions (hash + land checks) and widen the levelled band into a small plateau. Some towns own the
// block to their north-east and put a straight airstrip across its diagonal.
// Every discrete choice is fed exact integers (line and cell indices), so the CPU and GPU agree.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fn, float, uint, sin, cos, sqrt, abs, floor, max, min, smoothstep, select, If, vec4 } from 'three/tsl';

export const WATER = 0;
export const GRID = 720;
export const ROAD_HALF = 4.2;
export const FLAT = 6.5;
export const LA1 = 60, LK1 = (2 * Math.PI) / 2900, LA2 = 22, LK2 = (2 * Math.PI) / 1100, LOFF = 160;
export const TOWN_R0 = 100, TOWN_R1 = 175, TOWN_WIDEN = 55;
export const RUN_HW = 28, RUN_PAVE = 15;
export const EDGE_GONE = 0.17, TOWN_P = 0.2, AIR_P = 0.4;
const CAUSE = 1.8, SH_MAX = 90, FADE = 12;
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- hashes (identical on CPU and GPU)
export function pcg(v: number): number {
  const s = (Math.imul(v, 747796405) + 2891336453) >>> 0;
  const w = Math.imul(((s >>> ((s >>> 28) + 4)) ^ s) >>> 0, 277803737) >>> 0;
  return ((w >>> 22) ^ w) >>> 0;
}
/** hash of two integers and a salt */
export const h2 = (i: number, j: number, salt: number) => pcg((pcg(((i | 0) ^ salt) >>> 0) + ((j | 0) >>> 0)) >>> 0);
/** 24 bits of a hash as a float in [0,1): exact in float32 */
export const u24 = (h: number) => (h >>> 8) / 16777216;

export const pcgG: any = Fn(([v]: any[]) => {
  const s = v.mul(uint(747796405)).add(uint(2891336453)).toVar();
  const w = s.shiftRight(s.shiftRight(uint(28)).add(uint(4))).bitXor(s).mul(uint(277803737)).toVar();
  return w.shiftRight(uint(22)).bitXor(w);
}).setLayout({ name: 'wPcg', type: 'uint', inputs: [{ name: 'v', type: 'uint' }] });
export const toU = (f: any) => f.toInt().toUint();
export const h2G = (i: any, j: any, salt: number) => pcgG(pcgG(toU(i).bitXor(uint(salt >>> 0))).add(toU(j)));
export const u24G = (h: any) => h.shiftRight(uint(8)).toFloat().mul(1 / 16777216);

export interface Weights { c: number; g: number; f: number; d: number; a: number; C: number; M: number; A: number }
/** everything sample() works out about a point; one shared object, overwritten by each call */
export interface Sample {
  h: number; hn: number; w: Weights;
  /** distance to the nearest E-W / N-S line, and whether that stretch exists (0/1) */
  dEW: number; dNS: number; eEW: number; eNS: number;
  iN: number; jN: number; segX: number; segZ: number; XN: number; ZN: number; sEW: number; sNS: number;
  /** town factor 0..1 (1 in the middle of a town), the junction of that town */
  town: number; ti: number; tj: number;
  /** airstrip blend weight; on its paving; its block */
  air: number; onRunway: boolean; ai: number; aj: number;
  /** road blend weight */
  road: number;
}
export interface Junction { x: number; z: number }
export interface Strip { ok: boolean; x: number; z: number; dx: number; dz: number; hl: number; level: number }

export type Terrain3 = ReturnType<typeof makeTerrain>;

export function makeTerrain(seed: number) {
  const s0 = pcg(((Math.floor(seed) >>> 0) ^ 0x2545f491) >>> 0);
  const P: number[] = []; for (let k = 0; k < 24; k++) P.push(u24(pcg((s0 + k * 40503) >>> 0)) * TAU);
  const salt = (k: number) => pcg(((s0 ^ Math.imul(k, 0x61c88647)) >>> 0));
  const SX = salt(1), SZ = salt(2), SEH = salt(3), SEV = salt(4), STN = salt(5), SAIR = salt(6);

  // ================================================================ CPU
  const { sin: Sn, cos: Cs, sqrt: Sq, abs: Ab } = Math;
  const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const smax = (a: number, b: number, k: number) => { const h = Math.max(k - Ab(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };

  const fC = (x: number, z: number) => {
    const cw = Sn(z * 1.7e-4 + P[0]) * 1.6;
    return Sn(x * 1.0e-4 + z * 4.0e-5 + cw + P[1]) * 0.5
      + Sn(z * 1.25e-4 - x * 4.6e-5 + P[2] + Sn(x * 1.8e-4 + P[3]) * 1.2) * 0.38
      + Sn((x + z) * 2.3e-4 + P[4]) * 0.28
      + Sn(x * 5.8e-4 - z * 4.3e-4 + P[5]) * 0.17
      + Sn(z * 1.15e-3 + x * 3.4e-4 + P[6]) * 0.09 + 0.2;
  };
  /** the three big terms of C: decides where the road grid exists */
  const fCa = (x: number, z: number) => {
    const cw = Sn(z * 1.7e-4 + P[0]) * 1.6;
    return Sn(x * 1.0e-4 + z * 4.0e-5 + cw + P[1]) * 0.5
      + Sn(z * 1.25e-4 - x * 4.6e-5 + P[2] + Sn(x * 1.8e-4 + P[3]) * 1.2) * 0.38
      + Sn((x + z) * 2.3e-4 + P[4]) * 0.28 + 0.2;
  };
  const fM = (x: number, z: number) => Sn(x * 1.4e-4 - z * 0.6e-4 + P[7] + Sn(z * 2.1e-4 + P[8]) * 0.9) * 0.6
    + Sn(z * 1.9e-4 + x * 1.1e-4 + P[9]) * 0.4 + Sn(x * 6.1e-4 + z * 3.3e-4 + P[10]) * 0.15;
  const fA = (x: number, z: number) => Sn(x * 1.6e-4 + z * 0.9e-4 + P[11] + Sn(z * 2.6e-4 + P[12]) * 0.8) * 0.55
    + Sn(z * 1.3e-4 - x * 1.0e-4 + P[13]) * 0.45 + Sn(x * 4.7e-4 - z * 5.3e-4 + P[14]) * 0.2;
  const fAa = (x: number, z: number) => Sn(x * 1.6e-4 + z * 0.9e-4 + P[11] + Sn(z * 2.6e-4 + P[12]) * 0.8) * 0.55
    + Sn(z * 1.3e-4 - x * 1.0e-4 + P[13]) * 0.45;
  const fL = (x: number, z: number) => Sn(x * 0.0021 + P[20] + Sn(z * 0.0016) * 0.8) * Sn(z * 0.0019 + P[21] + Sn(x * 0.0013) * 0.7);
  const lake = (x: number, z: number) => ss(0.74, 0.93, fL(x, z)) * 44;
  const base = (C: number) => C * 60 + Math.min(C, 0) * 30;

  function weights(x: number, z: number, W: Weights) {
    const C = fC(x, z), M = fM(x, z), A = fA(x, z);
    const coast = 1 - ss(0.04, 0.2, C), alpR = ss(0.5, 0.8, A) * ss(0.15, 0.35, C);
    const rest = (1 - coast) * (1 - alpR), des = rest * (1 - ss(-0.45, -0.15, M)), forr = rest * ss(0.15, 0.45, M);
    W.c = coast; W.a = alpR * (1 - coast); W.d = des; W.f = forr; W.g = rest - des - forr; W.C = C; W.M = M; W.A = A;
    return W;
  }
  // relief per biome
  const g1 = (u: number, v: number) => Sn(u * 0.0072 + P[15]) * Sn(v * 0.0061 + 1.7);
  const g2 = (x: number, z: number) => Sn(x * 0.0153 + Sn(z * 0.0111) * 0.8) * Sn(z * 0.0134 + 0.6);
  const g3 = (u: number, v: number) => Sn(u * 0.037 + v * 0.011) * 0.5 + Sn(v * 0.043 - u * 0.013 + 1.1) * 0.5;
  const f1 = (u: number, v: number) => Sn(u * 0.0049 + Sn(v * 0.0037 + P[16]) * 0.7) * Sn(v * 0.0058 + 2.3);
  const f2 = (x: number, z: number) => Sn(x * 0.0101 + 2.1) * Sn(z * 0.0117 + Sn(x * 0.0071) * 0.9);
  const f3 = (u: number, v: number) => Sn(u * 0.023 + 0.4) * Sn(v * 0.027 + 1.9);
  const r1 = (u: number, v: number) => { const s = Sn(u * 0.0023 + Sn(v * 0.0017 + P[19]) * 0.9); return 1 - Sq(s * s + 0.002); };
  const desert = (x: number, z: number, u: number, v: number) => {
    const s1 = Sn(u * 0.011 + Sn(v * 0.004 + P[17]) * 1.7), s2 = Sn((x * 0.3 - z * 0.95) * 0.023 + Sn(x * 0.006 + 2.0) * 1.3);
    const s3 = Sn(u * 0.031 + v * 0.012 + Sn(v * 0.017) * 1.1);
    const dunes = (1 - Sq(s1 * s1 + 0.004)) * 12 + (1 - Sq(s2 * s2 + 0.004)) * 5 + (1 - Sq(s3 * s3 + 0.004)) * 4.5 - 10.6;
    const mf = Sn(u * 0.0041 + Sn(v * 0.0029 + P[18]) * 1.3) * Sn(v * 0.0047 + 2.2), ma = ss(0.42, 0.5, mf);
    return 8 + dunes * (1 - ma) + ma * 38 + ss(0.72, 0.78, mf) * 22;
  };
  const alpine = (x: number, z: number, u: number, v: number) => {
    const s2 = Sn(v * 0.0041 + Sn(u * 0.0029 + 0.3) * 1.1), s3 = Sn(x * 0.0089 + z * 0.0047 + Sn(z * 0.0061) * 1.3);
    const m = r1(u, v) * 0.5 + (1 - Sq(s2 * s2 + 0.002)) * 0.32 + (1 - Sq(s3 * s3 + 0.002)) * 0.18;
    const s4 = Sn(x * 0.021 + z * 0.013 + Sn(z * 0.017) * 1.2);
    return 20 + m * 70 + m * m * 520 + (1 - Sq(s4 * s4 + 0.002)) * m * 48;
  };
  const W0: Weights = { c: 0, g: 0, f: 0, d: 0, a: 0, C: 0, M: 0, A: 0 }, W1: Weights = { ...W0 };
  /** the ground without roads; `keep`: W already holds the weights (at or very near this point) */
  function natural(x: number, z: number, W: Weights = W0, keep = false) {
    if (!keep) weights(x, z, W);
    const u = x * 0.8 + z * 0.6, v = z * 0.8 - x * 0.6;
    let h = base(W.C);
    if (W.c > 0) h += W.c * (Sn(u * 0.013 + 0.5) * Sn(v * 0.017 + 1.4) * 3.4 + Sn(x * 0.041 + Sn(z * 0.033) * 1.3) * 1.1 + 1.6);
    if (W.g > 0) h += W.g * (6 + g1(u, v) * 11 + g2(x, z) * 5 + g3(u, v) * 1.4);
    if (W.f > 0) h += W.f * (14 + f1(u, v) * 30 + f2(x, z) * 14 + f3(u, v) * 4);
    if (W.d > 0) h += W.d * desert(x, z, u, v);
    if (W.a > 0) h += W.a * alpine(x, z, u, v);
    const lw = W.g + W.f; if (lw > 0) h -= lw * lake(x, z);
    return h;
  }
  /** the grade a road takes at a point: a smoothed copy of the relief, with the biome weights given */
  function grade(x: number, z: number, W: Weights) {
    const u = x * 0.8 + z * 0.6, v = z * 0.8 - x * 0.6;
    let h = base(fC(x, z)) + W.c * 1.6 + W.d * 6;
    if (W.g > 0) h += W.g * (6 + g1(u, v) * 8.8 + g2(x, z) * 1.5);
    if (W.f > 0) h += W.f * (14 + f1(u, v) * 18 + f2(x, z) * 3.5);
    if (W.a > 0) h += W.a * (20 + r1(u, v) * 60);
    const lw = W.g + W.f; if (lw > 0) h -= lw * lake(x, z);
    return h;
  }

  // ---- the road lines
  let lb = 0, lp1 = 0, lp2 = 0; // scratch: parameters of the last line looked up
  const line = (i: number, s: number) => { const h = pcg(((i | 0) ^ s) >>> 0); lb = i * GRID + ((h & 1023) / 1023 - 0.5) * LOFF; lp1 = ((h >>> 10) & 2047) * (TAU / 2048); lp2 = (h >>> 21) * (TAU / 2048); };
  const pos = (b: number, p1: number, p2: number, t: number) => b + Sn(t * LK1 + p1) * LA1 + Sn(t * LK2 + p2) * LA2;
  const slope = (p1: number, p2: number, t: number) => Cs(t * LK1 + p1) * (LA1 * LK1) + Cs(t * LK2 + p2) * (LA2 * LK2);
  /** x of N-S line i at z, and its slope dx/dz */
  const lineX = (i: number, z: number) => { line(i, SX); return pos(lb, lp1, lp2, z); };
  const lineXd = (i: number, z: number) => { line(i, SX); return slope(lp1, lp2, z); };
  const lineZ = (j: number, x: number) => { line(j, SZ); return pos(lb, lp1, lp2, x); };
  const lineZd = (j: number, x: number) => { line(j, SZ); return slope(lp1, lp2, x); };
  const edge = (i: number, j: number, s: number, mx: number, mz: number) => u24(h2(i, j, s)) > EDGE_GONE && fCa(mx, mz) > -0.05 && fAa(mx, mz) < 0.42 ? 1 : 0;
  // Direct-mapped caches for the decisions made per edge, junction and block. Only a cache: same answers, fewer sines.
  const CM = 4095, ck = (i: number, j: number) => (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) & CM;
  const mkC = () => ({ i: new Int32Array(CM + 1), j: new Int32Array(CM + 1), v: new Int8Array(CM + 1).fill(-1) });
  const cEW = mkC(), cNS = mkC(), cTown = mkC(), cStrip = mkC(), stripData = new Float64Array((CM + 1) * 6);
  const hit = (c: { i: Int32Array; j: Int32Array; v: Int8Array }, k: number, i: number, j: number) => c.v[k] >= 0 && c.i[k] === i && c.j[k] === j;
  const keep = (c: { i: Int32Array; j: Int32Array; v: Int8Array }, k: number, i: number, j: number, v: number) => { c.i[k] = i; c.j[k] = j; c.v[k] = v; return v; };
  /** does the E-W stretch of line j between N-S lines i and i+1 exist */
  const edgeEW = (i: number, j: number) => { const k = ck(i, j); return hit(cEW, k, i, j) ? cEW.v[k] : keep(cEW, k, i, j, edge(i, j, SEH, (i + 0.5) * GRID, j * GRID)); };
  /** does the N-S stretch of line i between E-W lines j and j+1 exist */
  const edgeNS = (i: number, j: number) => { const k = ck(i, j); return hit(cNS, k, i, j) ? cNS.v[k] : keep(cNS, k, i, j, edge(i, j, SEV, i * GRID, (j + 0.5) * GRID)); };
  /** where lines i and j cross (one fixed-point step: what the GPU uses too) */
  const junction = (i: number, j: number, out: Junction) => {
    line(j, SZ); const bz = lb, pz1 = lp1, pz2 = lp2; line(i, SX); const bx = lb;
    out.x = pos(bx, lp1, lp2, bz); out.z = pos(bz, pz1, pz2, bx); return out;
  };
  const townHere = (jx: number, jz: number) => fC(jx, jz) > 0.15 && fA(jx, jz) < 0.45 && fL(jx, jz) < 0.55;
  const _j = { x: 0, z: 0 }, _k = { x: 0, z: 0 };
  /** is there a town at junction (i, j) */
  const isTown = (i: number, j: number) => {
    if (!(u24(h2(i, j, STN)) < TOWN_P)) return false;
    const k = ck(i, j); if (hit(cTown, k, i, j)) return cTown.v[k] > 0;
    junction(i, j, _j); return keep(cTown, k, i, j, townHere(_j.x, _j.z) ? 1 : 0) > 0;
  };
  /** the airstrip in block (i, j) (between lines i, i+1 and j, j+1), owned by the town at junction (i, j) */
  function strip(i: number, j: number, out: Strip) {
    const k = ck(i, j);
    if (cStrip.v[k] >= 0 && cStrip.i[k] === i && cStrip.j[k] === j) {
      out.ok = cStrip.v[k] > 0; const o = k * 6;
      if (out.ok) { out.x = stripData[o]; out.z = stripData[o + 1]; out.dx = stripData[o + 2]; out.dz = stripData[o + 3]; out.hl = stripData[o + 4]; out.level = stripData[o + 5]; }
      return out;
    }
    stripRaw(i, j, out);
    cStrip.i[k] = i; cStrip.j[k] = j; cStrip.v[k] = out.ok ? 1 : 0;
    if (out.ok) stripData.set([out.x, out.z, out.dx, out.dz, out.hl, out.level], k * 6);
    return out;
  }
  function stripRaw(i: number, j: number, out: Strip) {
    out.ok = false;
    if (!(u24(h2(i, j, SAIR)) < AIR_P) || !(u24(h2(i, j, STN)) < TOWN_P)) return out;
    if (!isTown(i, j)) return out;
    junction(i, j, _j); junction(i + 1, j + 1, _k);
    const dx = _k.x - _j.x, dz = _k.z - _j.z, len = Sq(dx * dx + dz * dz), hl = Math.min(len * 0.5 - 150, 380);
    if (!(hl > 200)) return out;
    out.ok = true; out.dx = dx / len; out.dz = dz / len; out.hl = hl; out.x = _j.x + dx * 0.5; out.z = _j.z + dz * 0.5;
    out.level = smax(grade(out.x, out.z, weights(out.x, out.z, W1)), 3, 2);
    return out;
  }

  const S: Sample = { h: 0, hn: 0, w: W0, dEW: 0, dNS: 0, eEW: 0, eNS: 0, iN: 0, jN: 0, segX: 0, segZ: 0, XN: 0, ZN: 0, sEW: 0, sNS: 0, town: 0, ti: 0, tj: 0, air: 0, onRunway: false, ai: 0, aj: 0, road: 0 };
  const ST: Strip = { ok: false, x: 0, z: 0, dx: 0, dz: 0, hl: 0, level: 0 };
  /** everything about a point. Returns the shared Sample. */
  function sample(x: number, z: number, full = true): Sample {
    const hn = natural(x, z, W0); S.hn = hn;
    const i0 = Math.floor(x / GRID), j0 = Math.floor(z / GRID);
    line(i0, SX); const xb0 = lb, xa0 = lp1, xc0 = lp2, X0 = pos(lb, lp1, lp2, z);
    line(i0 + 1, SX); const xb1 = lb, xa1 = lp1, xc1 = lp2, X1 = pos(lb, lp1, lp2, z);
    line(j0, SZ); const zb0 = lb, za0 = lp1, zc0 = lp2, Z0 = pos(lb, lp1, lp2, x);
    line(j0 + 1, SZ); const zb1 = lb, za1 = lp1, zc1 = lp2, Z1 = pos(lb, lp1, lp2, x);
    const nsF = Ab(x - X0) <= Ab(x - X1), ewF = Ab(z - Z0) <= Ab(z - Z1);
    const iN = nsF ? i0 : i0 + 1, XN = nsF ? X0 : X1, nb = nsF ? xb0 : xb1, na = nsF ? xa0 : xa1, nc = nsF ? xc0 : xc1;
    const jN = ewF ? j0 : j0 + 1, ZN = ewF ? Z0 : Z1, eb = ewF ? zb0 : zb1, ea = ewF ? za0 : za1, ec = ewF ? zc0 : zc1;
    const sNS = slope(na, nc, z), sEW = slope(ea, ec, x);
    const dNS = Ab(x - XN) / Sq(sNS * sNS + 1), dEW = Ab(z - ZN) / Sq(sEW * sEW + 1);
    const segX = x < X0 ? i0 - 1 : x >= X1 ? i0 + 1 : i0, segZ = z < Z0 ? j0 - 1 : z >= Z1 ? j0 + 1 : j0;
    const eEW = edgeEW(segX, jN), eNS = edgeNS(iN, segZ);
    S.dEW = dEW; S.dNS = dNS; S.eEW = eEW; S.eNS = eNS; S.iN = iN; S.jN = jN; S.segX = segX; S.segZ = segZ; S.XN = XN; S.ZN = ZN; S.sEW = sEW; S.sNS = sNS;
    // town at the nearest junction
    let T = 0;
    if (u24(h2(iN, jN, STN)) < TOWN_P) {
      if (isTown(iN, jN)) { const ddx = x - XN, ddz = z - ZN; T = 1 - ss(TOWN_R0, TOWN_R1, Sq(ddx * ddx + ddz * ddz)); }
    }
    S.town = T; S.ti = iN; S.tj = jN;
    // the roads
    const hw = FLAT + T * TOWN_WIDEN;
    // Where a road ends at a crossing road (a T), its levelled band must not stop dead at the crossing road's centre line
    // (where the stretch index flips): it fades out past that line instead, so the ground stays continuous. Painting still
    // uses eEW / eNS, so the road itself ends where it did.
    let fEW = eEW, fNS = eNS;
    if (full && eNS === 0) { const oZ = segZ === jN ? jN - 1 : jN; if (edgeNS(iN, oZ) > 0) fNS = 1 - ss(0, hw + FADE, dEW); }
    if (full && eEW === 0) { const oX = segX === iN ? iN - 1 : iN; if (edgeEW(oX, jN) > 0) fEW = 1 - ss(0, hw + FADE, dNS); }
    let wEW = 0, wNS = 0, rEW = 0, rNS = 0;
    if (full && fEW > 0 && dEW < hw + SH_MAX) { rEW = smax(grade(x, ZN, W0), CAUSE, 2); wEW = fEW * (1 - ss(hw, hw + Math.min(5 + 1.5 * Ab(hn - rEW), SH_MAX), dEW)); }
    if (full && fNS > 0 && dNS < hw + SH_MAX) { rNS = smax(grade(XN, z, W0), CAUSE, 2); wNS = fNS * (1 - ss(hw, hw + Math.min(5 + 1.5 * Ab(hn - rNS), SH_MAX), dNS)); }
    const ws = wEW + wNS, wr = Math.max(wEW, wNS);
    const R = (wEW * rEW + wNS * rNS) / Math.max(ws, 1e-6);
    let h = hn + (R - hn) * wr;
    S.road = wr;
    // an airstrip in this block
    S.air = 0; S.onRunway = false; S.ai = segX; S.aj = segZ;
    if (u24(h2(segX, segZ, SAIR)) < AIR_P && strip(segX, segZ, ST).ok) {
      const px = x - ST.x, pz = z - ST.z, along = px * ST.dx + pz * ST.dz, across = px * ST.dz - pz * ST.dx;
      const sh = full ? Math.min(5 + 1.5 * Ab(h - ST.level), SH_MAX) : 5;
      const wa = (1 - ss(RUN_HW, RUN_HW + sh, Ab(across))) * (1 - ss(ST.hl + 20, ST.hl + 20 + sh, Ab(along)));
      if (full) h = h + (ST.level - h) * wa;
      S.air = wa;
      S.onRunway = Ab(across) < RUN_PAVE && Ab(along) < ST.hl + 10;
    }
    S.h = h;
    return S;
  }
  const heightAt = (x: number, z: number) => sample(x, z).h;

  // ================================================================ GPU (TSL). Keep in step with the CPU code above.
  const ssG = (a: number | any, b: number | any, x: any) => smoothstep(typeof a === 'number' ? float(a) : a, typeof b === 'number' ? float(b) : b, x);
  const smaxG = (a: any, b: any, k: number) => { const h = max(float(k).sub(abs(a.sub(b))), 0).div(k); return max(a, b).add(h.mul(h).mul(k * 0.25)); };
  const gC = (x: any, z: any) => {
    const cw = sin(z.mul(1.7e-4).add(P[0])).mul(1.6);
    return sin(x.mul(1.0e-4).add(z.mul(4.0e-5)).add(cw).add(P[1])).mul(0.5)
      .add(sin(z.mul(1.25e-4).sub(x.mul(4.6e-5)).add(P[2]).add(sin(x.mul(1.8e-4).add(P[3])).mul(1.2))).mul(0.38))
      .add(sin(x.add(z).mul(2.3e-4).add(P[4])).mul(0.28))
      .add(sin(x.mul(5.8e-4).sub(z.mul(4.3e-4)).add(P[5])).mul(0.17))
      .add(sin(z.mul(1.15e-3).add(x.mul(3.4e-4)).add(P[6])).mul(0.09)).add(0.2);
  };
  const gCa = (x: any, z: any) => {
    const cw = sin(z.mul(1.7e-4).add(P[0])).mul(1.6);
    return sin(x.mul(1.0e-4).add(z.mul(4.0e-5)).add(cw).add(P[1])).mul(0.5)
      .add(sin(z.mul(1.25e-4).sub(x.mul(4.6e-5)).add(P[2]).add(sin(x.mul(1.8e-4).add(P[3])).mul(1.2))).mul(0.38))
      .add(sin(x.add(z).mul(2.3e-4).add(P[4])).mul(0.28)).add(0.2);
  };
  const gM = (x: any, z: any) => sin(x.mul(1.4e-4).sub(z.mul(0.6e-4)).add(P[7]).add(sin(z.mul(2.1e-4).add(P[8])).mul(0.9))).mul(0.6)
    .add(sin(z.mul(1.9e-4).add(x.mul(1.1e-4)).add(P[9])).mul(0.4)).add(sin(x.mul(6.1e-4).add(z.mul(3.3e-4)).add(P[10])).mul(0.15));
  const gA = (x: any, z: any) => sin(x.mul(1.6e-4).add(z.mul(0.9e-4)).add(P[11]).add(sin(z.mul(2.6e-4).add(P[12])).mul(0.8))).mul(0.55)
    .add(sin(z.mul(1.3e-4).sub(x.mul(1.0e-4)).add(P[13])).mul(0.45)).add(sin(x.mul(4.7e-4).sub(z.mul(5.3e-4)).add(P[14])).mul(0.2));
  const gAa = (x: any, z: any) => sin(x.mul(1.6e-4).add(z.mul(0.9e-4)).add(P[11]).add(sin(z.mul(2.6e-4).add(P[12])).mul(0.8))).mul(0.55)
    .add(sin(z.mul(1.3e-4).sub(x.mul(1.0e-4)).add(P[13])).mul(0.45));
  const gL = (x: any, z: any) => sin(x.mul(0.0021).add(P[20]).add(sin(z.mul(0.0016)).mul(0.8))).mul(sin(z.mul(0.0019).add(P[21]).add(sin(x.mul(0.0013)).mul(0.7))));
  const gLake = (x: any, z: any) => ssG(0.74, 0.93, gL(x, z)).mul(44);
  const gBase = (C: any) => C.mul(60).add(min(C, 0).mul(30));
  const gWeights = (x: any, z: any) => {
    const C = gC(x, z).toVar(), M = gM(x, z), A = gA(x, z);
    const coast = float(1).sub(ssG(0.04, 0.2, C)).toVar(), alpR = ssG(0.5, 0.8, A).mul(ssG(0.15, 0.35, C));
    const rest = float(1).sub(coast).mul(float(1).sub(alpR)), des = rest.mul(float(1).sub(ssG(-0.45, -0.15, M))).toVar(), forr = rest.mul(ssG(0.15, 0.45, M)).toVar();
    return { c: coast, a: alpR.mul(float(1).sub(coast)).toVar(), d: des, f: forr, g: rest.sub(des).sub(forr).toVar(), C };
  };
  const gg1 = (u: any, v: any) => sin(u.mul(0.0072).add(P[15])).mul(sin(v.mul(0.0061).add(1.7)));
  const gg2 = (x: any, z: any) => sin(x.mul(0.0153).add(sin(z.mul(0.0111)).mul(0.8))).mul(sin(z.mul(0.0134).add(0.6)));
  const gg3 = (u: any, v: any) => sin(u.mul(0.037).add(v.mul(0.011))).mul(0.5).add(sin(v.mul(0.043).sub(u.mul(0.013)).add(1.1)).mul(0.5));
  const gf1 = (u: any, v: any) => sin(u.mul(0.0049).add(sin(v.mul(0.0037).add(P[16])).mul(0.7))).mul(sin(v.mul(0.0058).add(2.3)));
  const gf2 = (x: any, z: any) => sin(x.mul(0.0101).add(2.1)).mul(sin(z.mul(0.0117).add(sin(x.mul(0.0071)).mul(0.9))));
  const gf3 = (u: any, v: any) => sin(u.mul(0.023).add(0.4)).mul(sin(v.mul(0.027).add(1.9)));
  const gr1 = (u: any, v: any) => { const s = sin(u.mul(0.0023).add(sin(v.mul(0.0017).add(P[19])).mul(0.9))); return float(1).sub(sqrt(s.mul(s).add(0.002))); };
  const gDesert = (x: any, z: any, u: any, v: any) => {
    const s1 = sin(u.mul(0.011).add(sin(v.mul(0.004).add(P[17])).mul(1.7))), s2 = sin(x.mul(0.3).sub(z.mul(0.95)).mul(0.023).add(sin(x.mul(0.006).add(2.0)).mul(1.3)));
    const s3 = sin(u.mul(0.031).add(v.mul(0.012)).add(sin(v.mul(0.017)).mul(1.1)));
    const dunes = float(1).sub(sqrt(s1.mul(s1).add(0.004))).mul(12).add(float(1).sub(sqrt(s2.mul(s2).add(0.004))).mul(5)).add(float(1).sub(sqrt(s3.mul(s3).add(0.004))).mul(4.5)).sub(10.6);
    const mf = sin(u.mul(0.0041).add(sin(v.mul(0.0029).add(P[18])).mul(1.3))).mul(sin(v.mul(0.0047).add(2.2))).toVar(), ma = ssG(0.42, 0.5, mf);
    return float(8).add(dunes.mul(float(1).sub(ma))).add(ma.mul(38)).add(ssG(0.72, 0.78, mf).mul(22));
  };
  const gAlpine = (x: any, z: any, u: any, v: any) => {
    const s2 = sin(v.mul(0.0041).add(sin(u.mul(0.0029).add(0.3)).mul(1.1))), s3 = sin(x.mul(0.0089).add(z.mul(0.0047)).add(sin(z.mul(0.0061)).mul(1.3)));
    const m = gr1(u, v).mul(0.5).add(float(1).sub(sqrt(s2.mul(s2).add(0.002))).mul(0.32)).add(float(1).sub(sqrt(s3.mul(s3).add(0.002))).mul(0.18)).toVar();
    const s4 = sin(x.mul(0.021).add(z.mul(0.013)).add(sin(z.mul(0.017)).mul(1.2)));
    return float(20).add(m.mul(70)).add(m.mul(m).mul(520)).add(float(1).sub(sqrt(s4.mul(s4).add(0.002))).mul(m).mul(48));
  };
  /** natural ground (must be called inside an Fn: it branches) */
  const gNatural = (x: any, z: any) => {
    const W = gWeights(x, z);
    const u = x.mul(0.8).add(z.mul(0.6)).toVar(), v = z.mul(0.8).sub(x.mul(0.6)).toVar();
    const h = gBase(W.C).toVar();
    If(W.c.greaterThan(0), () => { h.addAssign(W.c.mul(sin(u.mul(0.013).add(0.5)).mul(sin(v.mul(0.017).add(1.4))).mul(3.4).add(sin(x.mul(0.041).add(sin(z.mul(0.033)).mul(1.3))).mul(1.1)).add(1.6))); });
    If(W.g.greaterThan(0), () => { h.addAssign(W.g.mul(float(6).add(gg1(u, v).mul(11)).add(gg2(x, z).mul(5)).add(gg3(u, v).mul(1.4)))); });
    If(W.f.greaterThan(0), () => { h.addAssign(W.f.mul(float(14).add(gf1(u, v).mul(30)).add(gf2(x, z).mul(14)).add(gf3(u, v).mul(4)))); });
    If(W.d.greaterThan(0), () => { h.addAssign(W.d.mul(gDesert(x, z, u, v))); });
    If(W.a.greaterThan(0), () => { h.addAssign(W.a.mul(gAlpine(x, z, u, v))); });
    const lw = W.g.add(W.f);
    If(lw.greaterThan(0), () => { h.subAssign(lw.mul(gLake(x, z))); });
    return { h, W };
  };
  const gGrade = (x: any, z: any, W: any) => {
    const u = x.mul(0.8).add(z.mul(0.6)).toVar(), v = z.mul(0.8).sub(x.mul(0.6)).toVar();
    const h = gBase(gC(x, z)).add(W.c.mul(1.6)).add(W.d.mul(6)).toVar();
    If(W.g.greaterThan(0), () => { h.addAssign(W.g.mul(float(6).add(gg1(u, v).mul(8.8)).add(gg2(x, z).mul(1.5)))); });
    If(W.f.greaterThan(0), () => { h.addAssign(W.f.mul(float(14).add(gf1(u, v).mul(18)).add(gf2(x, z).mul(3.5)))); });
    If(W.a.greaterThan(0), () => { h.addAssign(W.a.mul(float(20).add(gr1(u, v).mul(60)))); });
    const lw = W.g.add(W.f);
    If(lw.greaterThan(0), () => { h.subAssign(lw.mul(gLake(x, z))); });
    return h;
  };
  const gLine = (i: any, s: number) => {
    const h = pcgG(toU(i).bitXor(uint(s >>> 0))).toVar();
    return { b: i.mul(GRID).add(h.bitAnd(uint(1023)).toFloat().div(1023).sub(0.5).mul(LOFF)).toVar(), p1: h.shiftRight(uint(10)).bitAnd(uint(2047)).toFloat().mul(TAU / 2048).toVar(), p2: h.shiftRight(uint(21)).toFloat().mul(TAU / 2048).toVar() };
  };
  const gPos = (L: any, t: any) => L.b.add(sin(t.mul(LK1).add(L.p1)).mul(LA1)).add(sin(t.mul(LK2).add(L.p2)).mul(LA2));
  const gSlope = (L: any, t: any) => cos(t.mul(LK1).add(L.p1)).mul(LA1 * LK1).add(cos(t.mul(LK2).add(L.p2)).mul(LA2 * LK2));
  const gEdge = (i: any, j: any, s: number, mx: any, mz: any) => select(u24G(h2G(i, j, s)).greaterThan(EDGE_GONE).and(gCa(mx, mz).greaterThan(-0.05)).and(gAa(mx, mz).lessThan(0.42)), float(1), float(0));
  const gTownHere = (jx: any, jz: any) => gC(jx, jz).greaterThan(0.15).and(gA(jx, jz).lessThan(0.45)).and(gL(jx, jz).lessThan(0.55));
  const pick = (c: any, a: any, b: any) => ({ b: select(c, a.b, b.b).toVar(), p1: select(c, a.p1, b.p1).toVar(), p2: select(c, a.p2, b.p2).toVar() });

  /** The whole ground at (x, z), in TSL. Must be built inside an Fn. With `info`, also returns what the ground shader paints from. */
  function gTerrain(x: any, z: any) {
    const N = gNatural(x, z), hn = N.h, W = N.W;
    const i0 = floor(x.div(GRID)).toVar(), j0 = floor(z.div(GRID)).toVar();
    const Lx0 = gLine(i0, SX), Lx1 = gLine(i0.add(1), SX), Lz0 = gLine(j0, SZ), Lz1 = gLine(j0.add(1), SZ);
    const X0 = gPos(Lx0, z).toVar(), X1 = gPos(Lx1, z).toVar(), Z0 = gPos(Lz0, x).toVar(), Z1 = gPos(Lz1, x).toVar();
    const nsF = abs(x.sub(X0)).lessThanEqual(abs(x.sub(X1))), ewF = abs(z.sub(Z0)).lessThanEqual(abs(z.sub(Z1)));
    const iN = select(nsF, i0, i0.add(1)).toVar(), XN = select(nsF, X0, X1).toVar(), LN = pick(nsF, Lx0, Lx1);
    const jN = select(ewF, j0, j0.add(1)).toVar(), ZN = select(ewF, Z0, Z1).toVar(), LE = pick(ewF, Lz0, Lz1);
    const sNS = gSlope(LN, z), sEW = gSlope(LE, x);
    const dNS = abs(x.sub(XN)).div(sqrt(sNS.mul(sNS).add(1))).toVar(), dEW = abs(z.sub(ZN)).div(sqrt(sEW.mul(sEW).add(1))).toVar();
    const segX = select(x.lessThan(X0), i0.sub(1), select(x.greaterThanEqual(X1), i0.add(1), i0)).toVar();
    const segZ = select(z.lessThan(Z0), j0.sub(1), select(z.greaterThanEqual(Z1), j0.add(1), j0)).toVar();
    const eEW = gEdge(segX, jN, SEH, segX.add(0.5).mul(GRID), jN.mul(GRID)).toVar(), eNS = gEdge(iN, segZ, SEV, iN.mul(GRID), segZ.add(0.5).mul(GRID)).toVar();
    // town at the nearest junction
    const T = float(0).toVar();
    If(u24G(h2G(iN, jN, STN)).lessThan(TOWN_P), () => {
      const jx = gPos(LN, LE.b), jz = gPos(LE, LN.b);
      If(gTownHere(jx, jz), () => { const ddx = x.sub(XN), ddz = z.sub(ZN); T.assign(float(1).sub(ssG(TOWN_R0, TOWN_R1, sqrt(ddx.mul(ddx).add(ddz.mul(ddz)))))); });
    });
    const hw = T.mul(TOWN_WIDEN).add(FLAT).toVar();
    // a road that ends at a crossing road fades out past its centre line (see sample())
    const fEW = eEW.toVar(), fNS = eNS.toVar();
    If(eNS.lessThan(0.5), () => {
      const oZ = select(segZ.equal(jN), jN.sub(1), jN);
      fNS.assign(gEdge(iN, oZ, SEV, iN.mul(GRID), oZ.add(0.5).mul(GRID)).mul(float(1).sub(ssG(0, hw.add(FADE), dEW))));
    });
    If(eEW.lessThan(0.5), () => {
      const oX = select(segX.equal(iN), iN.sub(1), iN);
      fEW.assign(gEdge(oX, jN, SEH, oX.add(0.5).mul(GRID), jN.mul(GRID)).mul(float(1).sub(ssG(0, hw.add(FADE), dNS))));
    });
    const wEW = float(0).toVar(), wNS = float(0).toVar(), rEW = float(0).toVar(), rNS = float(0).toVar();
    If(fEW.greaterThan(0).and(dEW.lessThan(hw.add(SH_MAX))), () => {
      rEW.assign(smaxG(gGrade(x, ZN, W), float(CAUSE), 2));
      wEW.assign(fEW.mul(float(1).sub(ssG(hw, hw.add(min(abs(hn.sub(rEW)).mul(1.5).add(5), SH_MAX)), dEW))));
    });
    If(fNS.greaterThan(0).and(dNS.lessThan(hw.add(SH_MAX))), () => {
      rNS.assign(smaxG(gGrade(XN, z, W), float(CAUSE), 2));
      wNS.assign(fNS.mul(float(1).sub(ssG(hw, hw.add(min(abs(hn.sub(rNS)).mul(1.5).add(5), SH_MAX)), dNS))));
    });
    const wr = max(wEW, wNS).toVar();
    const R = wEW.mul(rEW).add(wNS.mul(rNS)).div(max(wEW.add(wNS), 1e-6));
    const h = hn.add(R.sub(hn).mul(wr)).toVar();
    // an airstrip in this block
    const air = vec4(0, 0, 0, 0).toVar(), wa = float(0).toVar();
    If(u24G(h2G(segX, segZ, SAIR)).lessThan(AIR_P).and(u24G(h2G(segX, segZ, STN)).lessThan(TOWN_P)), () => {
      const Ba = gLine(segX, SX), Ca = gLine(segZ, SZ), Bb = gLine(segX.add(1), SX), Cb = gLine(segZ.add(1), SZ);
      const ax = gPos(Ba, Ca.b).toVar(), az = gPos(Ca, Ba.b).toVar();
      If(gTownHere(ax, az), () => {
        const dx = gPos(Bb, Cb.b).sub(ax), dz = gPos(Cb, Bb.b).sub(az), len = sqrt(dx.mul(dx).add(dz.mul(dz))).toVar(), hl = min(len.mul(0.5).sub(150), 380).toVar();
        If(hl.greaterThan(200), () => {
          const ux = dx.div(len).toVar(), uz = dz.div(len).toVar(), cx = ax.add(dx.mul(0.5)).toVar(), cz = az.add(dz.mul(0.5)).toVar();
          const level = smaxG(gGrade(cx, cz, gWeights(cx, cz)), float(3), 2).toVar();
          const px = x.sub(cx), pz = z.sub(cz), along = abs(px.mul(ux).add(pz.mul(uz))).toVar(), across = abs(px.mul(uz).sub(pz.mul(ux))).toVar();
          const sh = min(abs(h.sub(level)).mul(1.5).add(5), SH_MAX);
          wa.assign(float(1).sub(ssG(RUN_HW, sh.add(RUN_HW), across)).mul(float(1).sub(ssG(hl.add(20), hl.add(20).add(sh), along))));
          h.assign(h.add(level.sub(h).mul(wa)));
          air.assign(select(along.lessThan(hl.add(60)).and(across.lessThan(60)), vec4(cx, cz, ux.mul(hl), uz.mul(hl)), vec4(0, 0, 0, 0)));
        });
      });
    });
    return {
      h, hn, W, T, wr, wa, air,
      ew: vec4(LE.b, LE.p1, LE.p2, eEW.mul(select(dEW.lessThan(80), float(1), float(0)))),
      ns: vec4(LN.b, LN.p1, LN.p2, eNS.mul(select(dNS.lessThan(80), float(1), float(0)))),
    };
  }
  const heightNode: any = Fn(([p]: any[]) => gTerrain(p.x, p.y).h).setLayout({ name: 'wHeight', type: 'float', inputs: [{ name: 'p', type: 'vec2' }] });
  const naturalNode: any = Fn(([p]: any[]) => gNatural(p.x, p.y).h).setLayout({ name: 'wNatural', type: 'float', inputs: [{ name: 'p', type: 'vec2' }] });

  return {
    seed, P, salts: { SX, SZ, SEH, SEV, STN, SAIR },
    // CPU
    sample, heightAt, natural, weights, grade, lineX, lineXd, lineZ, lineZd, edgeEW, edgeNS, junction, isTown, strip, townHere, fC, fA, fL,
    // GPU
    gTerrain, gNatural, heightNode, naturalNode, gPos, gSlope,
  };
}
