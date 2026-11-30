// Farmland: open grassland becomes a patchwork of fields with hedges along some of their edges. One layout, written for
// the CPU (props.ts: no wild copses inside farmland, hedges and hedge trees on the edges) and in TSL for the GPU (the
// ground shader paints the crops and the hedge lines). The same maths twice: keep them in step.
//   columns  strips 27 to 117 m wide (edges about FW apart, each moved by hash) running roughly north-south, gently warped
//   fields   each column is cut into fields of its own length and phase, so the cross edges stagger like a patchwork
//   crops    pasture, meadow, wheat, stubble, ploughed, young rows, rapeseed, lavender, from the field's hash
//   hedges   a column edge has a hedge along a stretch (HS metres) by hash; a cross edge has one by hash
// Every discrete choice is fed exact integers (column, field and stretch indices), so the CPU and GPU agree.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { float, sin, floor, uint, min, select, smoothstep, vec2 } from 'three/tsl';
import { pcg, h2, u24, pcgG, toU, h2G, u24G } from './terrain';

/** column spacing; length of a column-edge stretch that has a hedge or not; hedge span (props.ts; HS is a multiple of it) */
export const FW = 72, HS = 128, HEDGE_STEP = 16;
export const PASTURE = 0, MEADOW = 1, WHEAT = 2, STUBBLE = 3, PLOUGH = 4, YOUNG = 5, RAPE = 6, LAVENDER = 7;
/** crop shares, cumulative, in the order above */
export const CROP_CUM = [0.27, 0.37, 0.55, 0.69, 0.79, 0.89, 0.95, 1];
/** chance that a column edge stretch / a cross edge has a hedge */
export const HEDGE_U = 0.6, HEDGE_V = 0.45;

export interface FieldAt {
  /** layout coordinates (u across the columns, v along them, phase included) */
  u: number; v: number; cu: number; cv: number; len: number;
  /** distance to the nearest column edge and cross edge */
  du: number; dv: number;
  crop: number; hash: number;
  /** the nearest edge of each kind has a hedge */
  hu: boolean; hv: boolean;
}

const TAU = Math.PI * 2;
export type Fields = ReturnType<typeof makeFields>;

export function makeFields(seed: number) {
  const s0 = pcg(((Math.floor(seed) >>> 0) ^ 0x1f123bb5) >>> 0);
  const SC = pcg(s0 ^ 0x3c6ef372), SF = pcg(s0 ^ 0x5bd1e995), SHU = pcg(s0 ^ 0x27d4eb2f), SHV = pcg(s0 ^ 0x165667b1), SE = pcg(s0 ^ 0x7feb352d);
  const p1 = u24(pcg(s0 + 1)) * TAU, p2 = u24(pcg(s0 + 2)) * TAU, p3 = u24(pcg(s0 + 3)) * TAU, p4 = u24(pcg(s0 + 4)) * TAU;
  const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  // ================================================================ CPU
  /** how much of the land here is farmed (0..1) from the grassland weight and a slow field: not all open country is fields */
  const farm = (x: number, z: number, wg: number) => ss(0.55, 0.8, wg) * ss(0.36, 0.5, 0.5 + 0.5 * Math.sin(x * 0.00093 + p3 + Math.sin(z * 0.0007) * 1.3) * Math.sin(z * 0.00111 + p4));
  const fu = (x: number, z: number) => x + 16 * Math.sin(z * 0.0043 + p1) + 9 * Math.sin(z * 0.011 + p2);
  const fv = (x: number, z: number) => z + 14 * Math.sin(x * 0.0039 + p2) + 8 * Math.sin(x * 0.0097 + p1);
  // Hashes are shared where they can be (the GPU works these out for every farmland pixel): an edge's hash places the edge
  // and seeds its hedges; a column's hash gives its field length (high bits), its phase (low bits) and seeds its cross hedges.
  const edgeH = (k: number) => pcg(((k | 0) ^ SE) >>> 0);
  /** u of column edge k (between columns k-1 and k): k * FW moved by up to 0.31 FW, so columns are 27 to 117 m wide */
  const edgeU = (k: number) => k * FW + (u24(edgeH(k)) - 0.5) * FW * 0.62;
  /** the column holding layout coordinate u */
  const colAt = (u: number) => { const c0 = Math.floor(u / FW); return u < edgeU(c0) ? c0 - 1 : u >= edgeU(c0 + 1) ? c0 + 1 : c0; };
  const colH = (cu: number) => pcg(((cu | 0) ^ SC) >>> 0);
  /** column cu: its fields' length, and the phase they are cut at */
  const colLen = (cu: number) => 60 + 110 * u24(colH(cu));
  const colOff = (cu: number) => { const hc = colH(cu); return ((hc & 255) / 256) * (60 + 110 * u24(hc)); };
  /** does column edge b (at u = b * FW) have a hedge along stretch k (v from k * HS) */
  const hedgeU = (b: number, k: number) => u24(pcg((((edgeH(b) + (k | 0)) >>> 0) ^ SHU) >>> 0)) < HEDGE_U;
  /** does the cross edge at the start of field cv in column cu have a hedge */
  const hedgeV = (cu: number, cv: number) => u24(pcg((((colH(cu) + Math.imul(cv | 0, 0x9e3779b1)) >>> 0) ^ SHV) >>> 0)) < HEDGE_V;
  const F: FieldAt = { u: 0, v: 0, cu: 0, cv: 0, len: 0, du: 0, dv: 0, crop: 0, hash: 0, hu: false, hv: false };
  /** the field at (x, z); one shared object, overwritten by each call */
  function at(x: number, z: number): FieldAt {
    const u = fu(x, z), v = fv(x, z), cu = colAt(u), len = colLen(cu), vv = v + colOff(cu), cv = Math.floor(vv / len);
    const hf = h2(cu, cv, SF), r = u24(hf);
    let crop = 0; while (crop < 7 && r >= CROP_CUM[crop]) crop++;
    const a = u - edgeU(cu), b = edgeU(cu + 1) - u, e = vv - cv * len, f = (cv + 1) * len - vv;
    F.u = u; F.v = vv; F.cu = cu; F.cv = cv; F.len = len; F.du = Math.min(a, b); F.dv = Math.min(e, f); F.crop = crop; F.hash = hf;
    F.hu = hedgeU(a < b ? cu : cu + 1, Math.floor(v / HS)); F.hv = hedgeV(cu, e < f ? cv : cv + 1);
    return F;
  }
  /** world position of layout point (u, v) (v without the column phase): two fixed-point steps undo the warp */
  function toWorld(u: number, v: number, out: { x: number; z: number }) {
    let x = u, z = v;
    for (let n = 0; n < 3; n++) { x = u - (fu(x, z) - x); z = v - (fv(x, z) - z); }
    out.x = x; out.z = z; return out;
  }

  // ================================================================ GPU
  /** the slow farmed-share field alone (0..1, kilometres across): cheap to work out per vertex and interpolate */
  const gFarmSlow = (x: any, z: any) => smoothstep(float(0.36), float(0.5), sin(x.mul(0.00093).add(p3).add(sin(z.mul(0.0007)).mul(1.3))).mul(sin(z.mul(0.00111).add(p4))).mul(0.5).add(0.5));
  const gFarm = (x: any, z: any, wg: any, slow?: any) => smoothstep(float(0.55), float(0.8), wg).mul(slow ?? gFarmSlow(x, z));
  /** the layout warp at (x, z): (u - x, v - z). Smooth over hundreds of metres, so a vertex can work it out for its pixels */
  const gWarp = (x: any, z: any) => vec2(sin(z.mul(0.0043).add(p1)).mul(16).add(sin(z.mul(0.011).add(p2)).mul(9)), sin(x.mul(0.0039).add(p2)).mul(14).add(sin(x.mul(0.0097).add(p1)).mul(8)));
  /** the field at (x, z) in TSL (call inside a shader): layout coordinates, edge distances, crop index (float 0..7), hash, hedges
   * (0/1). `warp`: gWarp(x, z), when it was worked out already (interpolated from the vertices) */
  const gAt = (x: any, z: any, warp?: any) => {
    const w = warp ?? gWarp(x, z);
    const u = x.add(w.x).toVar(), v = z.add(w.y).toVar();
    // the edges either side of u: c0 and c0 + 1, and the one beyond on whichever side u fell outside them (8 hashes in all)
    const eH = (k: any) => pcgG(toU(k).bitXor(uint(SE))), eU = (k: any, h: any) => k.mul(FW).add(u24G(h).sub(0.5).mul(FW * 0.62));
    const c0 = floor(u.div(FW)).toVar(), h0 = eH(c0).toVar(), h1 = eH(c0.add(1)).toVar(), e0 = eU(c0, h0).toVar(), e1 = eU(c0.add(1), h1).toVar();
    const lo = u.lessThan(e0).toVar(), hi = u.greaterThanEqual(e1).toVar();
    const kx = select(lo, c0.sub(1), c0.add(2)).toVar(), hx = eH(kx).toVar(), ex = eU(kx, hx).toVar();
    const cu = select(lo, c0.sub(1), select(hi, c0.add(1), c0)).toVar();
    const L = select(lo, ex, select(hi, e1, e0)), R = select(lo, e0, select(hi, ex, e1));
    const hL = select(lo, hx, select(hi, h1, h0)), hR = select(lo, h0, select(hi, hx, h1));
    const hc = pcgG(toU(cu).bitXor(uint(SC))).toVar();
    const len = u24G(hc).mul(110).add(60).toVar(), vv = v.add(hc.bitAnd(uint(255)).toFloat().mul(1 / 256).mul(len)).toVar(), cv = floor(vv.div(len)).toVar();
    const hf = h2G(cu, cv, SF).toVar(), r = u24G(hf);
    let crop: any = float(0); for (let k = 0; k < 7; k++) crop = crop.add(select(r.greaterThanEqual(CROP_CUM[k]), float(1), float(0)));
    const a = u.sub(L).toVar(), b = R.sub(u).toVar(), e = vv.sub(cv.mul(len)).toVar(), f = cv.add(1).mul(len).sub(vv).toVar();
    const hu = select(u24G(pcgG((select(a.lessThan(b), hL, hR) as any).add(toU(floor(v.div(HS)))).bitXor(uint(SHU)))).lessThan(HEDGE_U), float(1), float(0));
    const hv = select(u24G(pcgG(hc.add(toU(select(e.lessThan(f), cv, cv.add(1))).mul(uint(0x9e3779b1))).bitXor(uint(SHV)))).lessThan(HEDGE_V), float(1), float(0));
    return { u, v: vv, du: min(a, b), dv: min(e, f), crop: crop.toVar(), r2: hf.bitAnd(uint(255)).toFloat().mul(1 / 256), hu, hv };
  };

  return { farm, at, hedgeU, hedgeV, edgeU, colAt, colLen, colOff, fu, fv, toWorld, gFarm, gFarmSlow, gWarp, gAt };
}
