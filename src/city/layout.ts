// The city plan. One set of rules written twice with the same maths: once for the CPU (physics, placement, the map, the
// missions) and once in TSL for the GPU (the ground grids and the road paint). Nothing is stored: every answer comes from
// hashes of integer indices and a few slow sine fields, so the city is the same for ever, anywhere.
//
// Land: a slow continent field C (sea where it is below 0) with a steep embankment at the shore, and rolling hill districts
// (field A) inland. Slopes stay under ~12%, so the streets simply follow the ground (no levelling needed).
// Roads, all straight and axis-aligned:
//   avenues   every G = 600 m both ways; every 4th avenue line is a wide highway (with a causeway over shallow water)
//   streets   each 600 m strip between two avenues has 4, 5 or 6 equal blocks (150, 120 or 100 m), so block sizes vary
// A stretch of road between two junctions (a segment) can be missing: under water, inside a park, a stadium or an airport
// cell, or (in "big" cells) every interior street but the middle one.
// Cells (the 600 m squares between avenues) have a type: normal, big blocks, park, stadium, plaza (a tower), or an airport
// (two cells side by side along x, the avenue between them removed, a runway along x).
// Every discrete choice compares integer hash bits with integer thresholds, so the CPU and GPU agree exactly.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { float, uint, sin, abs, floor, min, max, smoothstep, select, If, exp, round } from 'three/tsl';
import { pcg, h2, u24, pcgG, toU, h2G } from '../world/terrain';

export const WATER = 0;
export const G = 600;
/** paved half-width (kerb to centre) and the pavement beyond it, by class: street, avenue, highway */
export const HW = [6, 10, 14], SW = [3.5, 4.5, 4];
export const LAMP_SP = 32;
/** The viaduct's ramps (blocks.ts builds them, the ground leaves out the lamp light where they stand). After every
 *  avenue crossing a highway (its pavement and GAP more), one ramp on each side of the highway climbs the outer lane and
 *  the pavement to the deck: on the + side going +, on the - side going -. It climbs over CLIMB metres and runs level
 *  with the deck for FLAT more, open to it; across, it lies from IN to OUT metres from the line (two cars wide, so it
 *  can be taken at speed; nobody walks that pavement beside it). */
export const RAMP = { GAP: 3, CLIMB: 210, FLAT: 46, IN: 10.6, OUT: 17.4 } as const;
/** The signals where two big roads (avenues, highways) cross: one cycle of T seconds, offset per junction: green along
 *  the N-S road for G seconds, amber for A, then green along the E-W road, amber. The poles (facade.ts) and the traffic
 *  (traffic.ts) read the same clock (TSL's time), so a car stops at the red a player sees. */
export const SIG = { T: 30, G: 12.5, A: 2.5 } as const;
/** a junction's place in the cycle, 0..1 (from its centre) */
export const sigOff = (jx: number, jz: number) => { const s = Math.sin(jx * 0.01234 + jz * 0.03711) * 43758.5453; return s - Math.floor(s); };
/** the signal for traffic on a N-S road (`ns`) or an E-W one at a junction with this offset, at time t: 0 green, 1 amber, 2 red */
export function sigState(ns: boolean, off: number, t: number) {
  let c = (t / SIG.T + off) % 1; if (c < 0) c += 1; c *= SIG.T;
  return ns ? (c < SIG.G ? 0 : c < SIG.G + SIG.A ? 1 : 2) : (c < SIG.G + SIG.A ? 2 : c < 2 * SIG.G + SIG.A ? 0 : 1);
}
/** runway: half width of the paving, half length */
export const RUN_HW = 22, RUN_HL = 470;
/** C above this is dry land at the street ends */
export const LANDC = 0.004;
export const enum Cell { NORMAL = 0, BIG = 1, PARK = 2, STADIUM = 3, PLAZA = 4, AIR_L = 5, AIR_R = 6 }
export const enum Zone { CORE = 0, MID = 1, RES = 2, IND = 3, PORT = 4, PARK = 5 }
const T4 = 5033164, T5 = 12582912;                     // street counts: 30% four blocks, 45% five, 25% six
const AIR_T = 1006632;                                  // 6% of even cells try to be the west half of an airport
const PARK_T = 838861, BIG_T = 2852127, STAD_T = 3103785, PLAZA_T = 3523215; // 5% park, 12% big, 1.5% stadium, 2.5% plaza
export const MC = 3200;                                 // one downtown core per metro cell
const TAU = Math.PI * 2;

export interface Axis {
  /** strip index, blocks in the strip, block size, offset in the strip */ i: number; n: number; sp: number; u: number;
  /** index of the nearest line in the strip (0 and n are avenues), where it is, signed distance to it */ k: number; line: number; d: number;
  /** an avenue; its avenue line index; the block (0..n-1) the point is in */ ave: boolean; a: number; b: number;
}
export const newAxis = (): Axis => ({ i: 0, n: 5, sp: 120, u: 0, k: 0, line: 0, d: 0, ave: false, a: 0, b: 0 });
export interface Roads { x: Axis; z: Axis; cx: number; cz: number; ex: number; ez: number; cell: Cell }

export type City = ReturnType<typeof makeCity>;

export function makeCity(seed: number) {
  const s0 = pcg(((Math.floor(seed) >>> 0) ^ 0x51ed270b) >>> 0);
  const P: number[] = []; for (let k = 0; k < 24; k++) P.push(u24(pcg((s0 + k * 40503) >>> 0)) * TAU);
  const salt = (k: number) => pcg((s0 ^ Math.imul(k, 0x61c88647)) >>> 0);
  const SX = salt(1), SZ = salt(2), SCELL = salt(3), SBLK = salt(4), SMET = salt(5), SLOT = salt(6), SNAME = salt(7);
  const PHX = salt(8) & 3, PHZ = salt(9) & 3;

  // ================================================================ CPU
  const Sn = Math.sin;
  const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  /** continent: sea below 0 */
  const fC = (x: number, z: number) => Sn(x * 1.0e-4 + z * 4.0e-5 + Sn(z * 1.7e-4 + P[0]) * 1.6 + P[1]) * 0.5
    + Sn(z * 1.25e-4 - x * 4.6e-5 + P[2] + Sn(x * 1.8e-4 + P[3]) * 1.2) * 0.38
    + Sn((x + z) * 2.3e-4 + P[4]) * 0.28 + Sn(x * 7.1e-4 - z * 5.3e-4 + P[5]) * 0.1 + Sn(z * 1.4e-3 + x * 0.5e-3 + P[6]) * 0.045 + 0.24;
  /** how hilly, 0..1 (flat by the water) */
  const fA = (x: number, z: number, C: number) => ss(0.2, 0.75, Sn(x * 1.3e-4 + P[7] + Sn(z * 1.1e-4 + P[8]) * 0.9) * 0.6 + Sn(z * 1.7e-4 - x * 0.8e-4 + P[9]) * 0.4) * ss(0.04, 0.14, C);
  const hills = (x: number, z: number) => Sn(x * 0.0024 + P[10] + Sn(z * 0.0017) * 0.8) * Sn(z * 0.0021 + P[11] + Sn(x * 0.0013) * 0.7) * 30 + Sn(x * 0.0011 - z * 0.0009 + P[12]) * 18 + 48;
  /** industry: warehouses, yards, the port by the water */
  const fI = (x: number, z: number) => ss(0.4, 0.72, Sn(x * 4.1e-4 + P[15] + Sn(z * 3.3e-4) * 1.1) * 0.5 + Sn(z * 5.2e-4 - x * 2e-4 + P[16]) * 0.5);

  const nOf = (i: number, s: number) => { const hb = h2(i, 0, s) >>> 8; return 4 + (hb >= T4 ? 1 : 0) + (hb >= T5 ? 1 : 0); };
  const isHwy = (a: number, ph: number) => ((a + ph) & 3) === 0;
  function axis(v: number, s: number, o: Axis) {
    const i = Math.floor(v / G), n = nOf(i, s), sp = G / n, u = v - i * G, k = Math.round(u / sp);
    o.i = i; o.n = n; o.sp = sp; o.u = u; o.k = k; o.line = i * G + k * sp; o.d = v - o.line;
    o.ave = k === 0 || k === n; o.a = i + (k === n ? 1 : 0); o.b = Math.min(n - 1, Math.floor(u / sp));
    return o;
  }
  const clsOf = (o: Axis, ph: number) => (o.ave ? (isHwy(o.a, ph) ? 2 : 1) : 0);

  // cells: a direct-mapped cache (only a cache: same answers, fewer sines)
  const CM = 4095, ck = (i: number, j: number) => (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) & CM;
  const cI = new Int32Array(CM + 1), cJ = new Int32Array(CM + 1), cV = new Int8Array(CM + 1).fill(-1);
  const flatLand = (x: number, z: number) => { const C = fC(x, z); return C > 0.03 && fA(x, z, C) < 0.05; };
  /** is cell (ci, cj) the west half of an airport */
  const airLeft = (ci: number, cj: number) => {
    if ((ci & 1) !== 0 || (h2(ci, cj, SCELL) >>> 8) >= AIR_T || isHwy(ci + 1, PHX)) return false;
    const zc = (cj + 0.5) * G;
    return flatLand((ci + 0.5) * G, zc) && flatLand((ci + 1) * G, zc) && flatLand((ci + 1.5) * G, zc);
  };
  function cellRaw(ci: number, cj: number): Cell {
    if (airLeft(ci, cj)) return Cell.AIR_L;
    if (airLeft(ci - 1, cj)) return Cell.AIR_R;
    const r = pcg(h2(ci, cj, SCELL)) >>> 8;
    return r < PARK_T ? Cell.PARK : r < BIG_T ? Cell.BIG : r < STAD_T ? Cell.STADIUM : r < PLAZA_T ? Cell.PLAZA : Cell.NORMAL;
  }
  const cellType = (ci: number, cj: number): Cell => {
    const k = ck(ci, cj); if (cV[k] >= 0 && cI[k] === ci && cJ[k] === cj) return cV[k] as Cell;
    const v = cellRaw(ci, cj); cI[k] = ci; cJ[k] = cj; cV[k] = v; return v;
  };
  /** which interior streets a cell keeps: 0 all, 1 the middle one each way, 2 none */
  const modeOf = (c: Cell) => (c === Cell.NORMAL || c === Cell.PLAZA ? 0 : c === Cell.BIG ? 1 : 2);

  /** does the segment of line `A` (an axis result) that contains the point exist; `B` is the other axis at the point.
   *  `ns`: A is the x axis (a N-S line). */
  function exists(A: Axis, B: Axis, ns: boolean, cls: number) {
    if (A.ave) { if (ns && airLeft(A.a - 1, B.i)) return 0; }
    else {
      const md = modeOf(ns ? cellType(A.i, B.i) : cellType(B.i, A.i));
      if (md === 2 || (md === 1 && A.k !== (A.n >> 1))) return 0;
    }
    const t0 = B.i * G + B.b * B.sp, t1 = t0 + B.sp;
    const c0 = ns ? fC(A.line, t0) : fC(t0, A.line), c1 = ns ? fC(A.line, t1) : fC(t1, A.line);
    if (c0 > LANDC && c1 > LANDC) return 1;
    if (cls === 2 && c0 > -0.06 && c1 > -0.06) return 1; // a causeway: a highway whose ends are both near the shore
    return 0;
  }
  const R: Roads = { x: newAxis(), z: newAxis(), cx: 0, cz: 0, ex: 0, ez: 0, cell: Cell.NORMAL };
  /** the roads at a point (the shared result is overwritten by the next call) */
  function roads(x: number, z: number, o: Roads = R): Roads {
    axis(x, SX, o.x); axis(z, SZ, o.z);
    o.cx = clsOf(o.x, PHX); o.cz = clsOf(o.z, PHZ);
    o.ex = Math.abs(o.x.d) < 60 ? exists(o.x, o.z, true, o.cx) : 0;
    o.ez = Math.abs(o.z.d) < 60 ? exists(o.z, o.x, false, o.cz) : 0;
    o.cell = cellType(o.x.i, o.z.i);
    return o;
  }

  const RH = { x: newAxis(), z: newAxis() };
  /** the ground. Roads follow it; only highways over shallow water are lifted onto a causeway. */
  function height(x: number, z: number) {
    const C = fC(x, z), A = fA(x, z, C);
    const land = 2.5 + ss(0, 0.3, C) * 4 + (A > 0 ? A * hills(x, z) : 0), sea = -3 - ss(0, 0.06, -C) * 15;
    let h = sea + (land - sea) * ss(-0.004, 0.003, C);
    if (h < 2 && C > -0.1) {
      for (const ns of [true, false]) {
        const A1 = axis(ns ? x : z, ns ? SX : SZ, ns ? RH.x : RH.z);
        if (!A1.ave || !isHwy(A1.a, ns ? PHX : PHZ) || Math.abs(A1.d) > HW[2] + 16) continue;
        const B = axis(ns ? z : x, ns ? SZ : SX, ns ? RH.z : RH.x), t0 = B.i * G + B.b * B.sp, t1 = t0 + B.sp;
        if (!((ns ? fC(A1.line, t0) : fC(t0, A1.line)) > -0.06 && (ns ? fC(A1.line, t1) : fC(t1, A1.line)) > -0.06)) continue;
        h = h + (Math.max(h, 2) - h) * (1 - ss(HW[2] + 2, HW[2] + 16, Math.abs(A1.d)));
      }
    }
    return h;
  }

  /** the viaduct's deck top at `a` along a highway line (`ns`: the N-S line x = line): 12 m over the highest ground
   *  within 75 m along the line, so it rises and falls with the hills. blocks.ts builds it straight between these heights
   *  (the same at a crossing for the stretches on both sides of it, so they meet) and the vehicles drive on the same */
  function deckTop(ns: boolean, line: number, a: number) {
    let m = -1e9; for (let s = -75; s <= 75; s += 25) m = Math.max(m, ns ? height(line, a + s) : height(a + s, line));
    return m + 12;
  }

  /** The viaduct's ramp beside the highway line `line` (`ns`: the N-S line x = line) on side `s` (+1 / -1) in the cell
   *  that holds `a` along it, or null (none where the ground along it is near the water). It starts after the avenue
   *  crossing at the cell's edge (the one before it for the + side, after it for the - side) and climbs away from it:
   *  from aL to aT, level to aE; lo..hi is its extent along, ac the middle of it across (from the line). */
  function rampOf(ns: boolean, line: number, a: number, s: number) {
    const A = (Math.floor(a / G + 1e-6) + (s > 0 ? 0 : 1)) * G, cA = isHwy(Math.round(A / G), ns ? PHZ : PHX) ? 2 : 1;
    const aL = A + s * (HW[cA] + SW[cA] + RAMP.GAP), aT = aL + s * RAMP.CLIMB, aE = aT + s * RAMP.FLAT, ac = s * (RAMP.IN + RAMP.OUT) / 2;
    const gAt = (u: number) => height(ns ? line + ac : u, ns ? u : line + ac), hl = (u: number) => height(ns ? line : u, ns ? u : line);
    for (let k = 0; k <= 10; k++) { const u = aL + (aE - aL) * k / 10; if (gAt(u) < WATER + 1.5 || hl(u) < WATER + 1.2) return null; }
    return { s, aL, aT, aE, ac, lo: Math.min(aL, aE), hi: Math.max(aL, aE), gAt };
  }

  /** A respray shop in a cell, or null: about a third of the ordinary and big cells have one, in their south-west block
   *  facing the avenue on the cell's west side (not a highway: its viaduct ramps climb the outer lane there). (x, z) is
   *  the middle of its forecourt, between the pavement and the garage door; the garage stands east of it. */
  const SSHOP = salt(10);
  function shopAt(ci: number, cj: number) {
    if (u24(h2(ci, cj, SSHOP)) >= 0.33) return null;
    const t = cellType(ci, cj); if (t !== Cell.NORMAL && t !== Cell.BIG) return null;
    if (isHwy(ci, PHX) || airLeft(ci - 1, cj)) return null;
    const cs = isHwy(cj, PHZ) ? 2 : 1, x0 = ci * G, z0 = cj * G;
    const x = x0 + HW[1] + SW[1] + 3.5, z = z0 + HW[cs] + SW[cs] + 14;
    if (fC(x, z) < LANDC + 0.01 || fC(x0, z) < LANDC + 0.01 || height(x, z) < WATER + 1) return null;
    return { x, z };
  }

  /** A stunt jump in a park cell, or null (most parks have one; blocks.ts builds it and keeps the trees off its run and
   *  its landing; a park with a landmark has none, city/index.ts checks). (x, z): the ramp's lip, 40 m before the cell's
   *  middle; (dx, dz): the way it launches, along x or z. */
  const SJUMP = salt(11);
  function jumpAt(ci: number, cj: number) {
    if (cellType(ci, cj) !== Cell.PARK) return null;
    const h = h2(ci, cj, SJUMP); if (u24(h) >= 0.85) return null;
    const along = (h & 1) === 0, sg = (h & 2) ? 1 : -1, dx = along ? 0 : sg, dz = along ? sg : 0, cx = (ci + 0.5) * G, cz = (cj + 0.5) * G;
    const x = cx - dx * 40, z = cz - dz * 40;
    for (const k of [-1.2, 0, 1, 2]) if (height(cx + dx * 40 * k, cz + dz * 40 * k) < WATER + 1.5) return null;
    return { x, z, dx, dz };
  }
  /** A token to collect in a cell (about half of them), on a pavement corner at a junction inside it, or null */
  const STOK = salt(12);
  function tokenAt(ci: number, cj: number) {
    const h = h2(ci, cj, STOK); if (u24(h) >= 0.5) return null;
    const t = cellType(ci, cj); if (t === Cell.AIR_L || t === Cell.AIR_R) return null;
    const md = modeOf(t), nI = nOf(ci, SX), nJ = nOf(cj, SZ), hb = pcg(h), hc = pcg(hb);
    // an interior street where the cell keeps them, else the avenue on its south-west corner
    const k = md === 0 ? 1 + (hb % (nI - 1)) : md === 1 ? nI >> 1 : 0, m = md === 0 ? 1 + (hc % (nJ - 1)) : md === 1 ? nJ >> 1 : 0;
    const lx = ci * G + k * (G / nI), lz = cj * G + m * (G / nJ);
    const cx = k === 0 ? (isHwy(ci, PHX) ? 2 : 1) : 0, cz = m === 0 ? (isHwy(cj, PHZ) ? 2 : 1) : 0;
    const sx = (hc & 4) ? 1 : -1, sz = (hc & 8) ? 1 : -1, x = lx + sx * (HW[cx] + 2.2), z = lz + sz * (HW[cz] + 2.2);
    if (fC(x, z) < LANDC + 0.005 || height(x, z) < WATER + 0.8) return null;
    return { x, z };
  }

  /** how built-up, 0..1: downtown cores (one per metro cell) over a low base */
  function density(x: number, z: number) {
    const mi = Math.floor(x / MC), mj = Math.floor(z / MC);
    let D = 0.16 + 0.08 * Sn(x * 7e-4 + P[13]) * Sn(z * 6e-4 + P[14]);
    for (let a = mi - 1; a <= mi + 1; a++) for (let b = mj - 1; b <= mj + 1; b++) {
      const h = h2(a, b, SMET), hb = pcg(h), hc = pcg(hb), hd = pcg(hc);
      const cx = (a + 0.2 + 0.6 * u24(h)) * MC, cz = (b + 0.2 + 0.6 * u24(hb)) * MC, s = 0.55 + 0.45 * u24(hc), sg = 700 + 450 * u24(hd);
      const dx = x - cx, dz = z - cz; D = Math.max(D, s * Math.exp(-(dx * dx + dz * dz) / (sg * sg)));
    }
    return D;
  }
  /** the downtown core of a metro cell */
  function core(a: number, b: number) {
    const h = h2(a, b, SMET), hb = pcg(h), hc = pcg(hb);
    return { x: (a + 0.2 + 0.6 * u24(h)) * MC, z: (b + 0.2 + 0.6 * u24(hb)) * MC, s: 0.55 + 0.45 * u24(hc) };
  }

  // ---- the nearest point on a road that exists
  const cand: Array<{ d: number; line: number; si: number; k: number }> = Array.from({ length: 64 }, () => ({ d: 0, line: 0, si: 0, k: 0 }));
  const QA = newAxis(), QB = newAxis();
  /** nearest existing line along one direction: ns = N-S lines (vary in x). Returns distance and fills out */
  function nearestOn(ns: boolean, x: number, z: number, span: number, out: { d: number; x: number; z: number; yaw: number }) {
    const v = ns ? x : z, w = ns ? z : x, s = ns ? SX : SZ, ph = ns ? PHX : PHZ, i0 = Math.floor(v / G);
    let n = 0;
    for (let si = i0 - span; si <= i0 + span + 1; si++) {
      const nn = nOf(si, s), sp = G / nn;
      for (let k = 0; k < nn && n < cand.length; k++) { const line = si * G + k * sp, c = cand[n++]; c.d = Math.abs(v - line); c.line = line; c.si = si; c.k = k; }
    }
    // insertion sort by distance (n is small)
    for (let a = 1; a < n; a++) { const t = cand[a]; let b = a - 1; while (b >= 0 && cand[b].d > t.d) { cand[b + 1] = cand[b]; b--; } cand[b + 1] = t; }
    axis(w, ns ? SZ : SX, QB);
    for (let q = 0; q < n; q++) {
      const c = cand[q]; if (c.d >= out.d) break;
      axis(c.line + 1e-3, s, QA); QA.d = 0; // the line itself
      const cls = clsOf(QA, ph);
      if (exists(QA, QB, ns, cls)) {
        // a highway has the viaduct's pillars in its median: the nearest point is in the lanes on the query's side
        const off = cls === 2 ? (v >= c.line ? 5.2 : -5.2) : 0, ln = c.line + off;
        out.d = Math.abs(v - ln); out.x = ns ? ln : x; out.z = ns ? z : ln; out.yaw = ns ? 0 : Math.PI / 2; return true;
      }
    }
    return false;
  }
  const NR = { d: Infinity, x: 0, z: 0, yaw: 0 };
  function nearestRoad(x: number, z: number) {
    NR.d = Infinity; NR.x = x; NR.z = z; NR.yaw = 0;
    for (const span of [1, 3, 7]) {
      nearestOn(true, x, z, span, NR); nearestOn(false, x, z, span, NR);
      if (NR.d < span * G) break;
    }
    return { dist: NR.d === Infinity ? 1e9 : NR.d, x: NR.x, z: NR.z, yaw: NR.yaw };
  }

  /** per-block hash (strip block and row block make the id) */
  const blockHash = (i: number, b: number, j: number, m: number) => h2(i * 8 + b, j * 8 + m, SBLK);

  // ================================================================ GPU (TSL). Keep in step with the CPU code above.
  const ssG = (a: number, b: number, x: any) => smoothstep(float(a), float(b), x);
  const gC = (x: any, z: any) => sin(x.mul(1.0e-4).add(z.mul(4.0e-5)).add(sin(z.mul(1.7e-4).add(P[0])).mul(1.6)).add(P[1])).mul(0.5)
    .add(sin(z.mul(1.25e-4).sub(x.mul(4.6e-5)).add(P[2]).add(sin(x.mul(1.8e-4).add(P[3])).mul(1.2))).mul(0.38))
    .add(sin(x.add(z).mul(2.3e-4).add(P[4])).mul(0.28)).add(sin(x.mul(7.1e-4).sub(z.mul(5.3e-4)).add(P[5])).mul(0.1))
    .add(sin(z.mul(1.4e-3).add(x.mul(0.5e-3)).add(P[6])).mul(0.045)).add(0.24);
  const gA = (x: any, z: any, C: any) => ssG(0.2, 0.75, sin(x.mul(1.3e-4).add(P[7]).add(sin(z.mul(1.1e-4).add(P[8])).mul(0.9))).mul(0.6)
    .add(sin(z.mul(1.7e-4).sub(x.mul(0.8e-4)).add(P[9])).mul(0.4))).mul(ssG(0.04, 0.14, C));
  const gHills = (x: any, z: any) => sin(x.mul(0.0024).add(P[10]).add(sin(z.mul(0.0017)).mul(0.8))).mul(sin(z.mul(0.0021).add(P[11]).add(sin(x.mul(0.0013)).mul(0.7)))).mul(30)
    .add(sin(x.mul(0.0011).sub(z.mul(0.0009)).add(P[12])).mul(18)).add(48);
  const gI = (x: any, z: any) => ssG(0.4, 0.72, sin(x.mul(4.1e-4).add(P[15]).add(sin(z.mul(3.3e-4)).mul(1.1))).mul(0.5).add(sin(z.mul(5.2e-4).sub(x.mul(2e-4)).add(P[16])).mul(0.5)));
  const b01 = (c: any) => select(c, float(1), float(0));
  const gN = (i: any, s: number) => { const hb = h2G(i, float(0), s).shiftRight(uint(8)); return float(4).add(b01(hb.greaterThanEqual(uint(T4)))).add(b01(hb.greaterThanEqual(uint(T5)))); };
  const gHwy = (a: any, ph: number) => toU(a.add(ph)).bitAnd(uint(3)).equal(uint(0));
  /** the axis result in TSL (see axis()) */
  function gAxis(v: any, s: number) {
    const i = floor(v.div(G)).toVar(), n = gN(i, s).toVar(), sp = float(G).div(n).toVar(), u = v.sub(i.mul(G)).toVar(), k = round(u.div(sp)).toVar();
    const line = i.mul(G).add(k.mul(sp)).toVar(), d = v.sub(line).toVar();
    const last = k.greaterThan(n.sub(0.5)), ave = b01(k.lessThan(0.5).or(last)).toVar(), a = i.add(b01(last)).toVar();
    const b = min(floor(u.div(sp)), n.sub(1)).toVar();
    return { i, n, sp, u, k, line, d, ave, a, b };
  }
  const gCls = (A: any, ph: number) => A.ave.mul(float(1).add(b01(gHwy(A.a, ph))));
  /** blockHash() of the street block a point is in, as 0..1 (meaningful in cells that keep all their streets) */
  const gBlock = (AX: any, AZ: any) => h2G(AX.i.mul(8).add(AX.b), AZ.i.mul(8).add(AZ.b), SBLK).shiftRight(uint(8)).toFloat().mul(1 / 16777216);
  /** the ground height in TSL (inside an Fn); also C and A */
  function gHeight(x: any, z: any) {
    const C = gC(x, z).toVar(), A = gA(x, z, C).toVar();
    const land = float(2.5).add(ssG(0, 0.3, C).mul(4)).add(A.mul(gHills(x, z)));
    const sea = float(-3).sub(ssG(0, 0.06, C.negate()).mul(15));
    const h = sea.add(land.sub(sea).mul(ssG(-0.004, 0.003, C))).toVar();
    If(h.lessThan(2).and(C.greaterThan(-0.1)), () => {
      for (const ns of [true, false]) {
        const A1 = gAxis(ns ? x : z, ns ? SX : SZ);
        If(A1.ave.greaterThan(0.5).and(gHwy(A1.a, ns ? PHX : PHZ)).and(abs(A1.d).lessThan(HW[2] + 16)), () => {
          const B = gAxis(ns ? z : x, ns ? SZ : SX), t0 = B.i.mul(G).add(B.b.mul(B.sp)), t1 = t0.add(B.sp);
          If((ns ? gC(A1.line, t0) : gC(t0, A1.line)).greaterThan(-0.06).and((ns ? gC(A1.line, t1) : gC(t1, A1.line)).greaterThan(-0.06)), () => {
            h.assign(h.add(max(h, 2).sub(h).mul(float(1).sub(ssG(HW[2] + 2, HW[2] + 16, abs(A1.d))))));
          });
        });
      }
    });
    return { h, C, A };
  }
  /** density in TSL (per vertex: 9 cores) */
  function gDensity(x: any, z: any) {
    const mi = floor(x.div(MC)), mj = floor(z.div(MC));
    let D: any = float(0.16).add(sin(x.mul(7e-4).add(P[13])).mul(sin(z.mul(6e-4).add(P[14]))).mul(0.08));
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const A = mi.add(a), B = mj.add(b), h = h2G(A, B, SMET).toVar(), hb = pcgG(h).toVar(), hc = pcgG(hb).toVar(), hd = pcgG(hc);
      const u = (q: any) => q.shiftRight(uint(8)).toFloat().mul(1 / 16777216);
      const cx = A.add(0.2).add(u(h).mul(0.6)).mul(MC), cz = B.add(0.2).add(u(hb).mul(0.6)).mul(MC), s = u(hc).mul(0.45).add(0.55), sg = u(hd).mul(450).add(700);
      const dx = x.sub(cx), dz = z.sub(cz);
      D = max(D, s.mul(exp(dx.mul(dx).add(dz.mul(dz)).div(sg.mul(sg)).negate())));
    }
    return D;
  }

  return {
    seed, P, salts: { SX, SZ, SCELL, SBLK, SMET, SLOT, SNAME }, PHX, PHZ,
    // CPU
    fC, fA, fI, hills, nOf, isHwy, axis, clsOf, cellType, modeOf, airLeft, exists, roads, height, deckTop, rampOf, shopAt, jumpAt, tokenAt, density, core, nearestRoad, blockHash,
    // GPU
    gC, gA, gI, gAxis, gCls, gHeight, gDensity, gHwy, gBlock,
  };
}