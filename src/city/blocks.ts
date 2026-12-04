// What stands on each block, worked out from hashes when it is first needed and cached (the same answer every time):
// buildings as boxes (towers in tiers, mid-rise perimeter blocks with courtyards, houses with pitched roofs, warehouses,
// container rows), rooftop plant and signs, and along the kerbs lamps, street trees, traffic lights and parked cars.
// Everything is a list of instances for the shared pools (stream.ts) plus colliders (boxes and circles).
// Items come in three levels: 1 far (big and tall things, seen to the fog), 2 mid (every building), 3 near (plant, signs,
// furniture, cars, lamp light).
import { G, HW, SW, LAMP_SP, RAMP, Cell, Zone, RUN_HW, RUN_HL, WATER, newAxis, sigOff, type City, type Roads } from './layout';
import { pcg, u24 } from '../world/terrain';
import { CAR_TYPES } from './car-shapes';

/** facade kinds (the box material branches on these) */
export const K = { GLASS: 0, OFFICE: 1, BRICK: 2, CONCRETE: 3, HOUSE: 4, WAREHOUSE: 5, ROOF: 6, SIGN: 7, POLE: 8, LAMP: 9, CONTAINER: 10, PLAIN: 11, TRAFFIC: 12, PODIUM: 13, STADIUM: 14, CRANE: 15, PIER: 16, BEACON: 17, AWNING: 18, PILLAR: 19, DECK: 20, SHELTER: 21, RAMP: 22 } as const;
/** floats per box: x, y (base), z, yaw, sx, sy, sz, roof height, kind, tint (0xRRGGBB), seed, lit share */
export const BF = 12;
/** floats per tree: x, y, z, yaw, scale, height scale, tint, kind (0 broadleaf, 1 conifer, 2 palm) */
export const TF = 8;
/** floats per car: x, y, z, yaw, tint, kind, _, _ */
export const CF = 8;
/** floats per collider: x, z, hx (< 0: a circle of radius hz), hz, top, _ */
export const LF = 6;
/** floors to drive on above the ground (the viaduct's deck and ramps): x0, z0, x1, z1 (a rectangle), along z (1) or x (0),
 *  from a0 to a1 along it, its height there ya to yb (straight between) */
export const FLF = 9;

const PAL = {
  glass: [0x5f86a8, 0x4f7f7a, 0x8a7a64, 0x6b7380, 0x3d5b78, 0x88a0b0, 0x5a6a5a],
  office: [0xb8b2a6, 0x8c8a86, 0xd0c8b8, 0x6f6a64, 0xa59a8a, 0x7d8890],
  brick: [0x8a4a36, 0x9c5a3e, 0x7a3e30, 0xa8765a, 0x6e4a3a, 0xb08a6a, 0x5e5550],
  concrete: [0xb5aea2, 0x9d978d, 0xc9c0ae, 0x8b8d8f, 0xa89f90, 0xc4b8a0],
  house: [0xd8c8a8, 0xc9b49a, 0xa8b8b0, 0xd0a890, 0xb8c0c8, 0xe0d8c8, 0x9fb08a, 0xc8a0a0, 0x8fa0b8],
  ware: [0x8a9096, 0x6f7f8c, 0x7a8a6e, 0x9a8a7a, 0x5f6f7f, 0xa0a4a8, 0x8c6e5a],
  sign: [0xff3a6a, 0x3ad0ff, 0xffb02e, 0x9aff4a, 0xd04aff, 0xfff2d8, 0xff6a2e],
  awning: [0x8a1c1c, 0x1c4a6e, 0x2e6a3a, 0xc8a040, 0x5a2a6a, 0xd0d0c8, 0x202428],
  car: [0xd8d8d8, 0x1a1a1e, 0x8a8f96, 0xb02020, 0x1e3a70, 0xf2f2f0, 0x3a3f46, 0x6a1e1e, 0x2a5a3a, 0xc8a050, 0x204060, 0x909498],
  tree: [0x3f6a2a, 0x4a7a30, 0x35602a, 0x5a7a2a, 0x2f5a30, 0x6a7a30],
};
export interface BlockData {
  key: number; ci: number; cj: number; cx: number; cz: number; zone: number; top: number;
  /** boxes and houses by level (index 0 far, 1 mid, 2 near), with counts */
  box: Float32Array[]; nBox: number[]; house: Float32Array[]; nHouse: number[]; tree: Float32Array[]; nTree: number[]; palm: Float32Array[]; nPalm: number[];
  car: Float32Array; nCar: number;
  /** lights: the first nGlowFar are seen from afar (beacons, floodlights), the rest are near (lamps) */
  glow: { f: Float32Array; n: number }; nGlowFar: number;
  /** solids (LF each): x, z, half sizes (hx < 0: a circle of radius hz), top, and a bottom (0: from the ground) */
  col: Float32Array; nCol: number;
  floor: Float32Array; nFloor: number;
}
export interface Feature { type: 'pier' | 'mast'; x: number; z: number; yaw: number; len: number }
export interface BlockOpts {
  /** extras the places module wants in a cell (piers, masts on hill tops) and ground kept clear of buildings */
  features(ci: number, cj: number): Feature[];
  clearAt(x: number, z: number): boolean;
}
export type Landmark = { type: 'tower' | 'stadium' | 'wheel'; x: number; z: number; yaw: number; h: number } | null;

/** the landmark a cell holds, if any: plaza cells a tower, stadium cells a stadium, some park cells a big wheel */
export function landmarkIn(L: City, ci: number, cj: number): Landmark {
  const t = L.cellType(ci, cj), cx = (ci + 0.5) * G, cz = (cj + 0.5) * G;
  if (t !== Cell.PLAZA && t !== Cell.STADIUM && t !== Cell.PARK) return null;
  if (L.fC(cx, cz) < 0.02) return null;
  const h = pcg(L.blockHash(ci, 7, cj, 7));
  if (t === Cell.PARK) { if (u24(h) > 0.5) return null; const x = cx + (u24(pcg(h)) - 0.5) * 300, z = cz + (u24(pcg(h ^ 9)) - 0.5) * 300; return { type: 'wheel', x, z, yaw: u24(pcg(h ^ 3)) * Math.PI, h: L.height(x, z) }; }
  if (t === Cell.STADIUM) return { type: 'stadium', x: cx, z: cz, yaw: u24(h) < 0.5 ? 0 : Math.PI / 2, h: L.height(cx, cz) };
  // the tower stands in the middle block of the plaza cell
  const nI = L.nOf(ci, L.salts.SX), nJ = L.nOf(cj, L.salts.SZ), bx = ci * G + ((nI >> 1) + 0.5) * (G / nI), bz = cj * G + ((nJ >> 1) + 0.5) * (G / nJ);
  return { type: 'tower', x: bx, z: bz, yaw: 0, h: L.height(bx, bz) };
}

class Buf {
  f: Float32Array; n = 0;
  constructor(public w: number, cap = 256) { this.f = new Float32Array(cap * w); }
  grow() { const g = new Float32Array(this.f.length * 2); g.set(this.f); this.f = g; }
  room() { if ((this.n + 1) * this.w > this.f.length) this.grow(); return this.n++ * this.w; }
  take() { return this.f.slice(0, this.n * this.w); }
}

export function makeBlocks(L: City, opts: BlockOpts) {
  const { SX, SZ } = L.salts;
  // ---- scratch, reused by every generation
  const B = [new Buf(BF), new Buf(BF), new Buf(BF)], H = [new Buf(BF), new Buf(BF), new Buf(BF)], TR = [new Buf(TF), new Buf(TF), new Buf(TF)], PL = [new Buf(TF), new Buf(TF), new Buf(TF)];
  const CR = new Buf(CF), CL = new Buf(LF), FL = new Buf(FLF), GL: number[] = [];
  let seedS = 1;
  const rnd = () => { seedS = (seedS + 0x6D2B79F5) | 0; let t = Math.imul(seedS ^ (seedS >>> 15), 1 | seedS); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  let top = 0;
  let raised = 0; // 2 while placing boxes that stand on another (a tower on its podium, a crown): no shop floor (seed + 2)
  let seedAs = -1; // >= 0: the next box's seed is this instead of a random one (the viaduct deck: where its lamps stand)
  /** a box: centre of its base at (x, y, z). `rise` (plain boxes, not houses): it slopes along its length (its own z),
   *  that much higher at the far end than at the near one, half above and half below y (the viaduct, its ramps) */
  function box(lv: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, kind: number, tint: number, lit = 0, yaw = 0, roof = 0, rise = 0) {
    const b = (roof > 0 ? H : B)[lv - 1], o = b.room(), f = b.f;
    f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = yaw; f[o + 4] = sx; f[o + 5] = sy; f[o + 6] = sz; f[o + 7] = roof > 0 ? roof : rise;
    const sd = rnd(); f[o + 8] = kind; f[o + 9] = tint; f[o + 10] = (seedAs >= 0 ? seedAs : sd) + raised; f[o + 11] = lit;
    top = Math.max(top, y + sy + roof + Math.abs(rise) / 2);
  }
  function solidBox(x: number, z: number, hx: number, hz: number, topY: number) { const o = CL.room(), f = CL.f; f[o] = x; f[o + 1] = z; f[o + 2] = hx; f[o + 3] = hz; f[o + 4] = topY; f[o + 5] = 0; }
  function solidCircle(x: number, z: number, r: number, topY: number, bot = 0) { const o = CL.room(), f = CL.f; f[o] = x; f[o + 1] = z; f[o + 2] = -1; f[o + 3] = r; f[o + 4] = topY; f[o + 5] = bot; }
  /** a solid that starts above the ground (the viaduct's parapets, its ramps' walls): traffic underneath passes */
  function solidBoxB(x: number, z: number, hx: number, hz: number, bot: number, topY: number) { const o = CL.room(), f = CL.f; f[o] = x; f[o + 1] = z; f[o + 2] = hx; f[o + 3] = hz; f[o + 4] = topY; f[o + 5] = bot; }
  /** a floor: across c0..c1 of a road line (`ns`: the N-S line x = line), from a0 to a1 along it, at ya rising to yb */
  function floor(ns: boolean, line: number, c0: number, c1: number, a0: number, a1: number, ya: number, yb: number) {
    const o = FL.room(), f = FL.f;
    f[o] = ns ? line + c0 : a0; f[o + 1] = ns ? a0 : line + c0; f[o + 2] = ns ? line + c1 : a1; f[o + 3] = ns ? a1 : line + c1;
    f[o + 4] = ns ? 1 : 0; f[o + 5] = a0; f[o + 6] = a1; f[o + 7] = ya; f[o + 8] = yb;
  }
  let koX = 1e9, koZ = 1e9; // trees keep clear of this point (a landmark in a park)
  let kc: number[] | null = null; // ... and of this rectangle x0, z0, x1, z1 (a stunt jump's run-up)
  let shopZ = NaN; // the block being built has a respray shop on its west kerb, here along it: nothing stands in front of it
  function tree(lv: number, x: number, z: number, s: number, kind = 0) {
    if ((x - koX) ** 2 + (z - koZ) ** 2 < 55 * 55) return;
    if (kc && x > kc[0] && x < kc[2] && z > kc[1] && z < kc[3]) return;
    const y = L.height(x, z); if (y < WATER + 0.6) return;
    const b = (kind === 2 ? PL : TR)[lv - 1], o = b.room(), f = b.f;
    f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = rnd() * 6.283; f[o + 4] = s; f[o + 5] = 0.85 + rnd() * 0.35; f[o + 6] = pick(PAL.tree); f[o + 7] = kind;
    solidCircle(x, z, (kind === 2 ? 0.28 : 0.3) * s, y + (kind === 2 ? 9 : 6) * s);
  }
  // parked car types (car-shapes.ts order: saloon, hatchback, SUV, van, taxi), as running shares
  const CAR_MIX = [0.34, 0.63, 0.85, 0.96, 1];
  function car(x: number, z: number, yaw: number) {
    const y = L.height(x, z), o = CR.room(), f = CR.f, u = rnd(), k = CAR_MIX.findIndex(q => u < q), T = CAR_TYPES[k];
    f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = yaw; f[o + 4] = pick(PAL.car); f[o + 5] = k; f[o + 6] = 0; f[o + 7] = 0;
    const c = Math.abs(Math.cos(yaw)) > 0.5, hw = T.W / 2 + 0.03, hl = T.L / 2;
    solidBox(x, z, c ? hw : hl, c ? hl : hw, y + T.H);
  }
  const glow = (x: number, y: number, z: number, size: number, hex: number, k: number, reach: number) => { GL.push(x, y, z, size, hex, k, reach); };
  /** lowest ground under a footprint, or NaN when any of it is (near) water */
  function baseOf(x0: number, z0: number, x1: number, z1: number) {
    let m = Infinity;
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1], [(x0 + x1) / 2, (z0 + z1) / 2]]) { const h = L.height(x, z); if (h < WATER + 1.2) return NaN; m = Math.min(m, h); }
    return m - 0.4;
  }
  /** an axis-aligned building (a box, or with a pitched roof); returns its top, or 0 when there was no room */
  function building(lv: number, x0: number, z0: number, x1: number, z1: number, h: number, kind: number, tint: number, lit: number, roof = 0) {
    if (x1 - x0 < 3 || z1 - z0 < 3) return 0;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (opts.clearAt(cx, cz)) return 0;
    const y = baseOf(x0, z0, x1, z1); if (!(y === y)) return 0;
    // a pitched roof's ridge runs along the longer side: the geometry's ridge is along local x, so turn it a quarter for z
    const along = x1 - x0 >= z1 - z0;
    const sx = along ? x1 - x0 : z1 - z0, sz = along ? z1 - z0 : x1 - x0;
    box(lv, cx, y, cz, sx, h + 0.4, sz, kind, tint, lit, along ? 0 : Math.PI / 2, roof);
    solidBox(cx, cz, (x1 - x0) / 2, (z1 - z0) / 2, y + h + 0.4 + roof * 0.6);
    return y + h + 0.4;
  }
  const lvFor = (h: number, area: number) => (h >= 24 || area >= 1600 ? 1 : 2);

  // ---------------------------------------------------------------- zones
  function tower(x0: number, z0: number, x1: number, z1: number, D: number) {
    const w = x1 - x0, d = z1 - z0; if (w < 14 || d < 14) return;
    const y0 = baseOf(x0, z0, x1, z1); if (!(y0 === y0) || opts.clearAt((x0 + x1) / 2, (z0 + z1) / 2)) return;
    const glass = rnd() < 0.62, kind = glass ? K.GLASS : K.OFFICE, tint = glass ? pick(PAL.glass) : pick(PAL.office);
    let H = 34 + 230 * Math.pow(D, 1.7) * Math.pow(rnd(), 1.3); H = Math.max(28, Math.min(285, H));
    let bx0 = x0, bz0 = z0, bx1 = x1, bz1 = z1, y = y0;
    if (rnd() < 0.62 && w > 22 && d > 22) { // a podium of shops
      const ph = 7 + Math.floor(rnd() * 3) * 3.5;
      box(1, (x0 + x1) / 2, y0, (z0 + z1) / 2, w, ph + 0.4, d, K.PODIUM, pick(PAL.concrete), 0.85);
      solidBox((x0 + x1) / 2, (z0 + z1) / 2, w / 2, d / 2, y0 + ph + 0.4);
      y = y0 + ph + 0.4; const ins = 2 + rnd() * Math.min(9, Math.min(w, d) * 0.18); bx0 += ins; bz0 += ins; bx1 -= ins; bz1 -= ins;
      if (rnd() < 0.35) { const sw = Math.min(14, (bx1 - bx0) * 0.6); box(3, (x0 + x1) / 2, y, z1 - 2.5, sw, 3.2, 0.5, K.SIGN, pick(PAL.sign), 1); }
    }
    // a slender tower is narrower than its lot
    if (H > 120 && rnd() < 0.5) { const s = (1 - Math.min(0.7, 80 / (bx1 - bx0 + 1))) * 0.25 * (bx1 - bx0); bx0 += s; bx1 -= s; const t = 0.25 * (1 - Math.min(0.7, 80 / (bz1 - bz0 + 1))) * (bz1 - bz0); bz0 += t; bz1 -= t; }
    const tw = bx1 - bx0, td = bz1 - bz0, cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2, lit = 0.3 + rnd() * 0.3;
    raised = y > y0 + 1 ? 2 : 0; box(1, cx, y, cz, tw, H, td, kind, tint, lit); raised = 0;
    solidBox(cx, cz, tw / 2, td / 2, y + H);
    let topY = y + H, cw = tw, cd = td;
    if (H > 90 && rnd() < 0.6) { // a setback crown
      const k = 0.58 + rnd() * 0.22, ch = H * (0.07 + rnd() * 0.08); cw = tw * k; cd = td * k;
      { const pl = rnd() >= 0.6; raised = 2; box(1, cx, topY, cz, cw, ch, cd, pl ? K.PLAIN : kind, pl ? pick(PAL.concrete) : tint, lit); raised = 0; } topY += ch;
    }
    if (H > 150 && rnd() < 0.4) { const sh = 14 + rnd() * 34; box(1, cx, topY, cz, 1.4, sh, 1.4, K.POLE, 0x8a8f96); topY += sh; }
    if (H > 105) glow(cx, topY + 0.8, cz, 3.2, 0xff2a1a, 1.6, 4200);
    const nr = 1 + Math.floor(rnd() * 3);
    for (let q = 0; q < nr && cw > 12; q++) { const ux = (rnd() - 0.5) * cw * 0.5, uz = (rnd() - 0.5) * cd * 0.5; box(3, cx + ux, topY, cz + uz, 3 + rnd() * 5, 2 + rnd() * 2.5, 3 + rnd() * 5, K.ROOF, 0x8a8c8e); }
    if (rnd() < 0.22 && H < 110) box(2, cx, topY, cz + cd * 0.25, Math.min(18, cw * 0.8), 6, 0.6, K.SIGN, pick(PAL.sign), 1);
  }
  /** a row of buildings along a block edge; `face` is the outward normal (to the street) */
  function row(x0: number, z0: number, x1: number, z1: number, alongX: boolean, face: number, zone: number, D: number) {
    const len = alongX ? x1 - x0 : z1 - z0; let a = 0;
    const res = zone === Zone.RES;
    while (len - a > 6) {
      let f = res ? 9 + rnd() * 8 : 12 + rnd() * 20; if (len - a - f < 8) f = len - a;
      const gap = res ? 1.5 + rnd() * 3.5 : rnd() < 0.15 ? 3 : 0;
      const s0 = a + (res ? gap * 0.5 : 0), s1 = a + f - (res ? gap * 0.5 : 0);
      let bx0 = alongX ? x0 + s0 : x0, bx1 = alongX ? x0 + s1 : x1, bz0 = alongX ? z0 : z0 + s0, bz1 = alongX ? z1 : z0 + s1;
      if (res) { // front gardens: set back from the pavement, and not as deep
        const sb = 3 + rnd() * 2, dep = 9 + rnd() * 5;
        if (alongX) { if (face > 0) { bz1 -= sb; bz0 = Math.max(bz0, bz1 - dep); } else { bz0 += sb; bz1 = Math.min(bz1, bz0 + dep); } }
        else { if (face > 0) { bx1 -= sb; bx0 = Math.max(bx0, bx1 - dep); } else { bx0 += sb; bx1 = Math.min(bx1, bx0 + dep); } }
        const apt = D > 0.24 && rnd() < 0.45;
        const h = apt ? 10 + rnd() * 9 : 4.5 + Math.floor(rnd() * 3) * 3;
        const t = building(apt ? 1 : 2, bx0, bz0, bx1, bz1, h, apt ? K.CONCRETE : K.HOUSE, apt ? pick(PAL.concrete) : pick(PAL.house), 0.35 + rnd() * 0.3, apt ? 0 : 2.2 + rnd() * 1.6);
        if (t && rnd() < 0.7) { const fx = alongX ? (bx0 + bx1) / 2 + (rnd() - 0.5) * 4 : face > 0 ? bx1 + 2 : bx0 - 2, fz = alongX ? (face > 0 ? bz1 + 2 : bz0 - 2) : (bz0 + bz1) / 2 + (rnd() - 0.5) * 4; tree(3, fx, fz, 0.7 + rnd() * 0.35); }
      } else {
        const h = Math.max(8, 9 + 48 * D * (0.45 + rnd() * 0.75) + (rnd() < 0.1 ? 15 : 0));
        const kind = rnd() < 0.5 ? K.BRICK : rnd() < 0.7 ? K.CONCRETE : K.OFFICE;
        const tint = kind === K.BRICK ? pick(PAL.brick) : kind === K.CONCRETE ? pick(PAL.concrete) : pick(PAL.office);
        const area = (bx1 - bx0) * (bz1 - bz0), lv = lvFor(h, area);
        const t = building(lv, bx0, bz0, bx1, bz1, h, kind, tint, 0.28 + rnd() * 0.25);
        if (t) {
          const cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2;
          if (rnd() < 0.6) box(3, cx + (rnd() - 0.5) * 4, t, cz + (rnd() - 0.5) * 4, 2.5 + rnd() * 3, 1.8 + rnd() * 1.5, 2.5 + rnd() * 3, K.ROOF, 0x8a8c8e);
          // an awning over the shop front (not every shop)
          if (rnd() < 0.42) {
            const by = t - h - 0.4 + 3.3, w = (alongX ? bx1 - bx0 : bz1 - bz0) * (0.6 + rnd() * 0.3), col = pick(PAL.awning);
            if (alongX) box(3, cx, by, face > 0 ? bz1 + 0.9 : bz0 - 0.9, w, 0.2, 1.8, K.AWNING, col);
            else box(3, face > 0 ? bx1 + 0.9 : bx0 - 0.9, by, cz, 1.8, 0.2, w, K.AWNING, col);
          }
          // a neon blade sign on the street face
          if (rnd() < 0.22 && h > 12) {
            const sh = Math.min(h - 6, 5 + rnd() * 6), sy = t - h + 4 + rnd() * Math.max(0.1, h - sh - 6);
            if (alongX) box(3, cx, sy, face > 0 ? bz1 + 0.9 : bz0 - 0.9, 0.35, sh, 1.6, K.SIGN, pick(PAL.sign), 1);
            else box(3, face > 0 ? bx1 + 0.9 : bx0 - 0.9, sy, cz, 1.6, sh, 0.35, K.SIGN, pick(PAL.sign), 1);
          }
        }
      }
      a += f;
    }
  }
  function perimeter(x0: number, z0: number, x1: number, z1: number, zone: number, D: number) {
    const W = x1 - x0, Dd = z1 - z0, dep = zone === Zone.RES ? Math.min(18, Math.min(W, Dd) * 0.42) : Math.max(12, Math.min(28, Math.min(W, Dd) * 0.32));
    if (W < 2 * dep + 6 || Dd < 2 * dep + 6) { row(x0, z0, x1, z1, W >= Dd, 1, zone, D); return; }
    row(x0, z1 - dep, x1, z1, true, 1, zone, D);            // north
    row(x0, z0, x1, z0 + dep, true, -1, zone, D);           // south
    row(x1 - dep, z0 + dep, x1, z1 - dep, false, 1, zone, D); // east
    row(x0, z0 + dep, x0 + dep, z1 - dep, false, -1, zone, D); // west
    // the courtyard: a few trees
    const n = zone === Zone.RES ? 4 : 2;
    for (let q = 0; q < n; q++) tree(zone === Zone.RES ? 3 : 3, x0 + dep + 4 + rnd() * Math.max(1, W - 2 * dep - 8), z0 + dep + 4 + rnd() * Math.max(1, Dd - 2 * dep - 8), 0.8 + rnd() * 0.5);
  }
  function industrial(x0: number, z0: number, x1: number, z1: number, port: boolean) {
    const W = x1 - x0, D = z1 - z0;
    if (!port || rnd() < 0.4) { // a warehouse or two
      const split = W > 70 && rnd() < 0.6, xm = x0 + W * (0.4 + rnd() * 0.2);
      for (const [a, b] of split ? [[x0, xm - 4], [xm + 4, x1]] : [[x0, x0 + W * (0.6 + rnd() * 0.3)]]) {
        const zz1 = z0 + D * (0.55 + rnd() * 0.4), h = 7 + rnd() * 7;
        const t = building(lvFor(h, (b - a) * (zz1 - z0)), a, z0, b, zz1, h, K.WAREHOUSE, pick(PAL.ware), 0.06);
        if (t) for (let q = 0; q < 2; q++) box(3, a + (b - a) * (0.25 + 0.5 * rnd()), t, z0 + (zz1 - z0) * (0.25 + 0.5 * rnd()), 3 + rnd() * 3, 1.5 + rnd(), 3 + rnd() * 3, K.ROOF, 0x8a8c8e);
      }
    }
    // container rows in what is left (one box per row: the material draws each container and its colour)
    const zs = z0 + (port ? 6 : D * 0.65), rows = Math.floor((z1 - zs - 4) / 6);
    for (let r = 0; r < rows; r++) {
      const zc = zs + 3 + r * 6, len = Math.floor((W - 10) / 12.2) * 12.2; if (len < 12) continue;
      const tiers = 1 + Math.floor(rnd() * 3), xc = x0 + 5 + len / 2;
      const y = baseOf(xc - len / 2, zc - 1.3, xc + len / 2, zc + 1.3); if (!(y === y) || opts.clearAt(xc, zc)) continue;
      box(r % 2 === 0 ? 1 : 2, xc, y, zc, len, tiers * 2.6, 2.44, K.CONTAINER, 0, 0);
      solidBox(xc, zc, len / 2, 1.22, y + tiers * 2.6);
    }
  }
  function crane(x: number, z: number, yaw: number) {
    const y = L.height(x, z); if (y < WATER + 1) return;
    const c = Math.cos(yaw), s = Math.sin(yaw), col = 0xd0582a;
    for (const side of [-1, 1]) {
      const ox = c * side * 9, oz = -s * side * 9;
      box(1, x + ox + s * 6, y, z + oz + c * 6, 1.6, 34, 1.6, K.CRANE, col); box(1, x + ox - s * 6, y, z + oz - c * 6, 1.6, 34, 1.6, K.CRANE, col);
      solidCircle(x + ox + s * 6, z + oz + c * 6, 1, y + 34); solidCircle(x + ox - s * 6, z + oz - c * 6, 1, y + 34);
    }
    box(1, x + s * 10, y + 34, z + c * 10, 20, 3, 46, K.CRANE, col, 0, yaw); // the beam and boom, out over the water
    glow(x + s * 32, y + 38, z + c * 32, 2.4, 0xff2a1a, 1.4, 2500);
  }
  function park(x0: number, z0: number, x1: number, z1: number, far: boolean) {
    const sp = x1 - x0 > 300 ? 19 : 15; // a whole park cell: a little sparser (it is generated in one go)
    for (let x = x0 + sp / 2; x < x1; x += sp) for (let z = z0 + sp / 2; z < z1; z += sp) {
      const jx = x + (rnd() - 0.5) * sp * 0.8, jz = z + (rnd() - 0.5) * sp * 0.8;
      // paths and lawns: skip some by a slow pattern
      const p = Math.sin(jx * 0.045) * Math.sin(jz * 0.05) + Math.sin((jx + jz) * 0.02);
      if (p > 0.55 || rnd() < 0.18) continue;
      tree(far && rnd() < 0.35 ? 1 : 2, jx, jz, 0.85 + rnd() * 0.6, rnd() < 0.18 ? 1 : 0);
    }
  }

  /** a stunt ramp: a slab 15 m long and 7 wide rising 3.6 m to its lip, on posts, with yellow chevrons at the lip; a floor
   *  to drive up it (FL) and solids under its high part (so nothing drives under it) */
  function stuntRamp(j: { x: number; z: number; dx: number; dz: number }) {
    const LEN = 15, W = 7, RISE = 3.6, ns = j.dx === 0, yaw = Math.atan2(j.dx, j.dz);
    const sx = j.x - j.dx * LEN, sz = j.z - j.dz * LEN, yA = L.height(sx, sz), yB = L.height(j.x, j.z) + RISE;
    const mx = (sx + j.x) / 2, mz = (sz + j.z) / 2;
    box(2, mx, (yA + yB) / 2 - 0.7, mz, W, 0.7, LEN, K.RAMP, 0x8c8a86, 0, yaw, 0, yB - yA);
    for (const f of [0.45, 0.7, 0.95]) { const px = sx + j.dx * LEN * f, pz = sz + j.dz * LEN * f, g = L.height(px, pz), top = yA + (yB - yA) * f - 0.7; if (top - g > 0.3) for (const sd of [-1, 1]) box(2, px + (ns ? sd * 2.8 : 0), g, pz + (ns ? 0 : sd * 2.8), 0.5, top - g, 0.5, K.PILLAR, 0xb0aca4, 0.5); }
    for (const sd of [-1, 1]) box(3, j.x + (ns ? sd * 3.7 : -j.dx * 0.4), yB - 0.2, j.z + (ns ? -j.dz * 0.4 : sd * 3.7), ns ? 0.25 : 0.8, 1.1, ns ? 0.8 : 0.25, K.SIGN, 0xffc21a, 1);
    const line = ns ? j.x : j.z, aS = ns ? sz : sx, aL = ns ? j.z : j.x;
    floor(ns, line, -W / 2, W / 2, Math.min(aS, aL), Math.max(aS, aL), aS < aL ? yA : yB, aS < aL ? yB : yA);
    for (let k = 0; k < 5; k++) { // under it: solid where it is too low to pass and too high to drive up onto from the side
      const f0 = k / 5, f1 = (k + 1) / 5, y0 = yA + (yB - yA) * f0, g = L.height(sx + j.dx * LEN * f0, sz + j.dz * LEN * f0);
      if (y0 - g < 0.9) continue;
      const cx = sx + j.dx * LEN * (f0 + f1) / 2, cz = sz + j.dz * LEN * (f0 + f1) / 2, hl = LEN / 10;
      solidBox(cx, cz, ns ? W / 2 : hl, ns ? hl : W / 2, y0 - 0.3 - (yB - yA) / LEN * 2.6);
    }
  }

  // ---------------------------------------------------------------- the viaduct and its ramps
  const RQ: Roads = { x: newAxis(), z: newAxis(), cx: 0, cz: 0, ex: 0, ez: 0, cell: Cell.NORMAL };
  interface Ramp { s: number; aL: number; aT: number; aE: number; ac: number; lo: number; hi: number; gAt(a: number): number }
  /** the ramp up to the viaduct beside a highway stretch (its start `t0`) on side `s`, or null (layout.ts rampOf) */
  const rampOf = (ns: boolean, line: number, t0: number, s: number): Ramp | null => L.rampOf(ns, line, t0, s);
  /** how far up a ramp is, 0..1, a share t of the way along its climb: steady, eased in at the foot and out at the top */
  const ease = (t: number) => { const e = 0.2, k = 1 / (2 * e * (1 - e)); return t < e ? t * t * k : t > 1 - e ? 1 - (1 - t) * (1 - t) * k : (t - e / 2) / (1 - e); };
  /** the parts of [a, b] outside the gaps */
  function outside(a: number, b: number, gaps: number[][]) {
    let parts = [[a, b]];
    for (const [g0, g1] of gaps) parts = parts.flatMap(([p, q]) => (g1 <= p || g0 >= q ? [[p, q]] : [[p, Math.max(p, g0)], [Math.min(q, g1), q]]).filter(([u, v]) => v - u > 0.3));
    return parts;
  }
  /** One stretch of the viaduct over a highway line, crossing t0 to crossing t1. The deck rises and falls with the hills
   *  in straight pieces between heights from L.deckTop (the same at a crossing for the stretches either side: they meet),
   *  on pillars in the median, with parapets and lamps; the ramps' parts in this stretch; and what the vehicles drive on:
   *  floors (FL) for the deck and the ramps, solids that start above the ground (CL bottoms) for the parapets and walls,
   *  so the road underneath is not touched. */
  function viaduct(ns: boolean, line: number, t0: number, t1: number) {
    const at = (across: number, along: number) => (ns ? [line + across, along] : [along, line + across]);
    const yaw = ns ? 0 : Math.PI / 2, len = t1 - t0, np = Math.max(1, Math.round(len / 55)), KA: number[] = [], KY: number[] = [];
    for (let k = 0; k <= np; k++) { const a = k === np ? t1 : t0 + len * k / np; KA.push(a); KY.push(L.deckTop(ns, line, a)); }
    const deck = (a: number) => { const u = Math.min(np - 1e-9, Math.max(0, (a - t0) / len * np)), k = Math.floor(u); return KY[k] + (KY[k + 1] - KY[k]) * (u - k); };
    const ramps = [rampOf(ns, line, t0, 1), rampOf(ns, line, t0, -1)].filter((r): r is Ramp => !!r && r.hi > t0 && r.lo < t1);
    // where a ramp is open to the deck: from 21 m before the top of its climb (it is within about 0.6 m of the deck there,
    // a kerb's step) to its end, so whatever comes off the deck has room to get across onto it
    const opening = (r: Ramp) => { const a = r.aT - r.s * 21; return [Math.min(a, r.aE), Math.max(a, r.aE)]; };
    // the deck, its floor, its parapets (open where a ramp joins it)
    for (let k = 0; k < np; k++) {
      const p0 = KA[k], p1 = KA[k + 1], yA = KY[k], yB = KY[k + 1], m = (p0 + p1) / 2, [mx, mz] = at(0, m);
      seedAs = ((((Math.ceil(p0 / 48) * 48 + 24 - m) % 48) + 48) % 48) / 48; // where the deck lamps stand (facade.ts paints their light)
      box(1, mx, (yA + yB) / 2 - 1.5, mz, 21, 1.5, p1 - p0, K.DECK, 0x8c8a86, 0, yaw, 0, yB - yA); seedAs = -1;
      floor(ns, line, -10.5, 10.5, p0, p1, yA, yB);
      for (const sd of [-1, 1]) for (const [q0, q1] of outside(p0, p1, ramps.filter(r => r.s === sd).map(opening))) {
        const qa = deck(q0), qb = deck(q1), [px, pz] = at(sd * 10.3, (q0 + q1) / 2), hl = (q1 - q0) / 2;
        box(2, px, (qa + qb) / 2, pz, 0.4, 1.0, q1 - q0, K.PLAIN, 0xa09c96, 0, yaw, 0, qb - qa);
        solidBoxB(px, pz, ns ? 0.2 : hl, ns ? hl : 0.2, Math.min(qa, qb) + 0.25, Math.max(qa, qb) + 1.0);
      }
    }
    for (let a = Math.ceil((t0 + 18) / 32) * 32; a < t1 - 12; a += 32) {
      const [px2, pz2] = at(0, a), g = L.height(px2, pz2); if (g < WATER + 0.5) continue;
      const yb = deck(a) - 1.5;
      box(1, px2, g, pz2, ns ? 1.4 : 2.2, yb - g, ns ? 2.2 : 1.4, K.PILLAR, 0xb0aca4, rnd());
      solidBox(px2, pz2, ns ? 0.7 : 1.1, ns ? 1.1 : 0.7, yb);
    }
    for (let a = Math.ceil(t0 / 48) * 48 + 24; a < t1; a += 48) for (const sd of [-1, 1]) {
      if (ramps.some(r => r.s === sd && a > opening(r)[0] - 2 && a < opening(r)[1] + 2)) continue;
      const [px2, pz2] = at(sd * 9.8, a), y = deck(a);
      box(3, px2, y, pz2, 0.2, 6, 0.2, K.POLE, 0x3a3d42); glow(px2, y + 5.9, pz2, 3, 0xffc070, 1.2, 1500);
    }
    // the ramps: a slab in pieces of about 8 m, solid underneath where it is low and on pillars where it is high, walls
    // along both edges (the inner one stops where it comes level with the deck; there the outer one angles in to meet
    // the deck's parapet, so whatever drives straight on is led onto the deck)
    const W = RAMP.OUT - RAMP.IN, TAPER = RAMP.FLAT - 10; // (the angled end starts 10 m after the inner wall opens)
    for (const r of ramps) {
      const yAt = (a: number) => { const t = Math.min(1, Math.max(0, (a - r.aL) / (r.aT - r.aL))), g = r.gAt(a); return g + (deck(a) - g) * ease(t); };
      const lo = Math.max(r.lo, t0), hi = Math.min(r.hi, t1), n = Math.max(1, Math.ceil((hi - lo) / 8)), [o0, o1] = opening(r);
      const tz = r.aE - r.s * TAPER; // where the outer wall starts to angle in
      for (let k = 0; k < n; k++) {
        const q0 = lo + (hi - lo) * k / n, q1 = lo + (hi - lo) * (k + 1) / n, ya = yAt(q0), yb = yAt(q1), m = (q0 + q1) / 2, [mx, mz] = at(r.ac, m), hl = (q1 - q0) / 2;
        box(2, mx, (ya + yb) / 2 - 0.8, mz, W, 0.8, q1 - q0 + 0.04, K.RAMP, 0x8c8a86, 0, yaw, 0, yb - ya);
        floor(ns, line, r.s > 0 ? 10.5 : -RAMP.OUT - 0.05, r.s > 0 ? RAMP.OUT + 0.05 : -10.5, q0, q1, ya, yb);
        // (the walls cut exactly where the opening and the angled end begin, not at the pieces' ends)
        // (none at the foot: open there, to be driven onto at an angle; the inner one, on the highway's side, where the
        // traffic swerves in from, starts higher up, once the slab is 2 m off the ground)
        const low = (u: number, h: number) => yAt(u) - r.gAt(u) < h;
        for (const [w, gap, h] of [[RAMP.OUT - 0.12, [Math.min(tz, r.aE), Math.max(tz, r.aE)], 1.0], [RAMP.IN + 0.12, [o0, o1], 2.0]] as const) {
          for (const [u0, u1] of outside(q0, q1, [gap as unknown as number[]])) {
            if (low(u0, h) || low(u1, h)) continue;
            const ua = yAt(u0), ub = yAt(u1), [wx, wz] = at(r.s * w, (u0 + u1) / 2), wl = (u1 - u0) / 2;
            box(3, wx, (ua + ub) / 2, wz, 0.24, 0.9, u1 - u0 + 0.04, K.PLAIN, 0xa09c96, 0, yaw, 0, ub - ua);
            solidBoxB(wx, wz, ns ? 0.12 : wl, ns ? wl : 0.12, Math.min(ua, ub) + 0.25, Math.max(ua, ub) + 0.9);
          }
        }
        // underneath: solid down to the ground while it is too low to drive under (its top below the slab by what a car
        // on the slope reaches over it: its nose, half a car length up the slope, is higher than its middle)
        const g = Math.max(r.gAt(q0), r.gAt(q1)), y0m = Math.min(ya, yb), cut = y0m - 0.25 - 2.6 * Math.abs(yb - ya) / (q1 - q0);
        if (cut > g + 0.5 && y0m - 0.8 - g < 2.4) solidBox(mx, mz, ns ? W / 2 : hl, ns ? hl : W / 2, cut);
      }
      // the angled end of the outer wall, from the ramp's outer edge to the deck's parapet (a row of posts to bump along)
      if (tz > t0 - 1e-6 && tz < t1 + 1e-6) {
        const c0 = r.s * (RAMP.OUT - 0.12), c1 = r.s * 10.4, [ax, az] = at(c0, tz), [bx, bz] = at(c1, r.aE);
        const ya = deck(tz), yb = deck(Math.max(t0, Math.min(t1, r.aE))), wl = Math.hypot(bx - ax, bz - az);
        box(3, (ax + bx) / 2, (ya + yb) / 2, (az + bz) / 2, 0.24, 0.9, wl, K.PLAIN, 0xa09c96, 0, Math.atan2(bx - ax, bz - az), 0, yb - ya);
        for (let u = 0; u <= wl; u += 0.6) { const f = u / wl; solidCircle(ax + (bx - ax) * f, az + (bz - az) * f, 0.3, Math.max(ya, yb) + 0.9, Math.min(ya, yb) + 0.25); }
      }
      for (let a = Math.ceil(lo / 14) * 14 + 7; a < hi; a += 14) {
        const [px, pz] = at(r.ac, a), g = L.height(px, pz), y = yAt(a) - 0.8; if (y - g < 2.4 || g < WATER + 0.5) continue;
        { const Q = L.roads(px, pz, RQ), B = ns ? Q.z : Q.x; if ((ns ? Q.ez : Q.ex) && Math.abs(B.d) < HW[ns ? Q.cz : Q.cx] + SW[ns ? Q.cz : Q.cx] + 1) continue; } // (a side street's mouth)
        box(1, px, g, pz, 1.1, y - g, 1.1, K.PILLAR, 0xb0aca4, rnd()); solidBox(px, pz, 0.55, 0.55, y);
      }
    }
  }

  // ---------------------------------------------------------------- kerbs: lamps, trees, traffic lights, parked cars
  const RS: Roads = { x: newAxis(), z: newAxis(), cx: 0, cz: 0, ex: 0, ez: 0, cell: Cell.NORMAL };
  /** one side of a block: the road line at `line` (x = line for a N-S road), the block from `t0` to `t1` along it,
   *  `dir` = +1 if the block lies on the + side of the line. `c0`/`c1`: classes of the cross roads at the two ends. */
  let palmy = false; // this block's avenues are lined with palms
  function kerb(ns: boolean, line: number, t0: number, t1: number, dir: number, cls: number, c0: number, c1: number, zone: number) {
    const mid = (t0 + t1) / 2, R = L.roads(ns ? line + 0.01 : mid, ns ? mid : line + 0.01, RS);
    if (!(ns ? R.ex : R.ez)) return;
    const hw = HW[cls], at = (across: number, along: number) => (ns ? [line + dir * across, along] : [along, line + dir * across]);
    const a0 = t0 + HW[c0] + SW[c0], a1 = t1 - HW[c1] - SW[c1];
    // lamps every LAMP_SP (the ground paints their light pools at the same places); none where a viaduct ramp climbs
    // past (their arms would reach into it)
    const rp = cls === 2 ? rampOf(ns, line, t0, dir) : null;
    for (let n = Math.ceil((a0 + 6 - LAMP_SP / 2) / LAMP_SP); ; n++) {
      const a = n * LAMP_SP + LAMP_SP / 2; if (a > a1 - 6) break;
      if (rp && a > rp.lo - 4 && a < rp.hi + 4) continue;
      if (ns && dir > 0 && Math.abs(a - shopZ) < 10) continue; // (the respray shop's entrance)
      const [px, pz] = at(hw + 0.8, a), [hx, hz] = at(hw - 1.4, a), y = L.height(px, pz);
      if (y < WATER + 0.5) continue;
      box(3, px, y, pz, 0.22, 8, 0.22, K.POLE, 0x3a3d42);
      const [mx, mz] = at(hw - 0.3, a);
      box(3, mx, y + 7.75, mz, ns ? 2.4 : 0.16, 0.16, ns ? 0.16 : 2.4, K.POLE, 0x3a3d42);
      box(3, hx, y + 7.55, hz, ns ? 1.0 : 0.45, 0.22, ns ? 0.45 : 1.0, K.LAMP, 0xffd9a0, 1);
      glow(hx, y + 7.4, hz, 1.5, 0xffb866, 0.55, 650);
      solidCircle(px, pz, 0.2, y + 8);
    }
    // street trees on avenues, highways and leafy streets
    if (cls > 0 || zone === Zone.RES) {
      for (let n = Math.ceil((a0 + 5) / 16); ; n++) {
        const a = n * 16 + 8; if (a > a1 - 5) break;
        if (Math.abs(((a - LAMP_SP / 2) % LAMP_SP + LAMP_SP) % LAMP_SP) < 5 || rnd() < 0.15) continue;
        if (ns && dir > 0 && Math.abs(a - shopZ) < 10) continue;
        if (rp && a > rp.lo - 6 && a < rp.hi + 6) continue;
        const [px, pz] = at(hw + SW[cls] * 0.6, a);
        if (palmy && cls > 0) tree(3, px, pz, 0.85 + rnd() * 0.35, 2); else tree(3, px, pz, 0.75 + rnd() * 0.3);
      }
    }
    // parked cars in the kerb lane (not on highways)
    if (cls < 2) {
      for (let a = a0 + 9; a < a1 - 9; a += 6.3) {
        if (rnd() < 0.66) continue;
        if (ns && dir > 0 && Math.abs(a - shopZ) < 12) continue;
        const [px, pz] = at(hw - 1.25, a + (rnd() - 0.5) * 0.6), yaw = (ns ? 0 : Math.PI / 2) + (dir > 0 ? Math.PI : 0) + (rnd() - 0.5) * 0.06;
        car(px, pz, yaw);
      }
    }
    // on the pavement: benches and bins downtown, a bus shelter on avenues
    if (cls < 2 && (zone === Zone.CORE || zone === Zone.MID)) {
      for (let n = Math.ceil((a0 + 10 - 24) / 64); ; n++) {
        const a = n * 64 + 24; if (a > a1 - 10) break;
        const [bx, bz] = at(hw + SW[cls] - 0.55, a), y = L.height(bx, bz); if (y < WATER + 0.5) continue;
        box(3, bx, y, bz, ns ? 0.5 : 1.8, 0.48, ns ? 1.8 : 0.5, K.POLE, 0x4a3a2c);
        const [cx2, cz2] = at(hw + SW[cls] - 0.5, a + 2.6); box(3, cx2, y, cz2, 0.55, 0.95, 0.55, K.POLE, 0x2c3a30);
      }
    }
    if (cls === 1 && a1 - a0 > 80 && rnd() < 0.7) {
      const a = (a0 + a1) / 2 + 9, [sx, sz] = at(hw + SW[cls] - 1.0, a), y = L.height(sx, sz);
      if (y > WATER + 0.5) {
        const [wx, wz] = at(hw + SW[cls] - 0.15, a);
        box(3, wx, y, wz, ns ? 0.08 : 4, 2.4, ns ? 4 : 0.08, K.SHELTER, 0x9ab0b8);
        box(3, sx, y + 2.5, sz, ns ? 1.9 : 4.4, 0.14, ns ? 4.4 : 1.9, K.PLAIN, 0x6a6e72);
        box(3, sx, y + 0.45, sz, ns ? 0.45 : 2.2, 0.08, ns ? 2.2 : 0.45, K.POLE, 0x6a6e72);
        glow(sx, y + 2.35, sz, 1.6, 0xe0f0ff, 0.9, 300);
        solidBox(sx, sz, ns ? 0.95 : 2.2, ns ? 2.2 : 0.95, y + 2.6);
      }
    }
    // the elevated highway: a viaduct over every highway line on pillars in its median (the block on its + side builds
    // the stretch alongside it, from crossing to crossing, so the stretches meet over the junctions)
    if (cls === 2 && dir > 0) {
      const ym = Math.max(L.height(ns ? line : t0, ns ? t0 : line), L.height(ns ? line : t1, ns ? t1 : line), L.height(ns ? line : mid, ns ? mid : line));
      if (ym > WATER + 1) viaduct(ns, line, t0, t1);
    }
    // traffic lights where two big roads cross
    for (const [end, cc] of [[t0, c0], [t1, c1]] as const) {
      if (cls === 0 || cc === 0) continue;
      const a = end === t0 ? t0 + HW[c0] + 1 : t1 - HW[c1] - 1;
      // (none on the corner where a ramp up to the viaduct starts, this road's or the crossing highway's: it would stand
      // in the ramp's mouth)
      if (rp && a > rp.lo - 12 && a < rp.hi + 12) continue;
      if (cc === 2) { const u = line + dir * (hw + 1), rc = L.rampOf(!ns, end, u, Math.sign(a - end)); if (rc && u > rc.lo - 12 && u < rc.hi + 12) continue; }
      const [px, pz] = at(hw + 1, a), y = L.height(px, pz); if (y < WATER + 0.5) continue;
      box(3, px, y, pz, 0.26, 6, 0.26, K.POLE, 0x2a2c30);
      // (it shows the junction's cycle to the traffic on this road: facade.ts reads which road and the offset from `lit`)
      box(3, px, y + 4.2, pz, 0.55, 1.5, 0.55, K.TRAFFIC, 0, 10 + (ns ? 1 : 0) + 0.98 * sigOff(ns ? line : end, ns ? end : line));
      solidCircle(px, pz, 0.25, y + 6);
    }
  }

  // ---------------------------------------------------------------- landmarks (places.ts names them from landmarkOf too)
  const landmarkOf = (ci: number, cj: number) => landmarkIn(L, ci, cj);
  function buildLandmark(m: NonNullable<Landmark>) {
    const { x, z, h: y } = m;
    if (m.type === 'tower') {
      const H = 200 + u24(pcg(Math.floor(x) ^ Math.floor(z))) * 90;
      box(1, x, y, z, 18, 12, 18, K.PODIUM, 0xc9c0ae, 0.9); box(1, x, y + 12, z, 8, H, 8, K.PLAIN, 0xd8d2c4);
      box(1, x, y + H * 0.78, z, 28, 13, 28, K.GLASS, 0x6a8aa8, 0.7); box(1, x, y + H * 0.78 + 13, z, 22, 5, 22, K.PLAIN, 0xd8d2c4);
      box(1, x, y + H * 0.92, z, 13, 7, 13, K.GLASS, 0x6a8aa8, 0.8); box(1, x, y + H * 0.92 + 7, z, 1.6, 48, 1.6, K.POLE, 0xb0b4b8);
      glow(x, y + H * 0.92 + 56, z, 4, 0xff2a1a, 2, 6000); glow(x, y + H * 0.78 + 6, z, 9, 0x9fd0ff, 0.8, 4000);
      solidBox(x, z, 9, 9, y + H * 0.92 + 55); return;
    }
    if (m.type === 'stadium') {
      const A = 150, Bz = 112, N = 22;
      for (let k = 0; k < N; k++) {
        const t = (k + 0.5) / N * Math.PI * 2, px = x + Math.cos(t) * A, pz = z + Math.sin(t) * Bz;
        const tx = -Math.sin(t) * A, tz = Math.cos(t) * Bz, len = Math.hypot(tx, tz) * Math.PI * 2 / N + 2;
        box(1, px, y, pz, len, 30, 26, K.STADIUM, 0xc4c0b8, 0.7, Math.atan2(tx, tz) - Math.PI / 2);
        solidCircle(px, pz, 13, y + 30);
      }
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const px = x + sx * (A + 22), pz = z + sz * (Bz + 18);
        box(1, px, y, pz, 1.4, 48, 1.4, K.POLE, 0x8a8f96); box(1, px, y + 48, pz, 7, 3.5, 1.5, K.LAMP, 0xffffff, 1, Math.atan2(-sx, -sz));
        glow(px, y + 50, pz, 10, 0xfff0d8, 1.6, 5000); solidCircle(px, pz, 0.8, y + 50);
      }
      return;
    }
    // the wheel: a ring of lit gondolas round a hub on two legs (it does not turn)
    const R = 38, N = 32, c = Math.cos(m.yaw), s = Math.sin(m.yaw), hub = y + R + 6;
    for (let k = 0; k < N; k++) {
      const t = (k / N) * Math.PI * 2, u = Math.cos(t) * R, v = Math.sin(t) * R;
      box(1, x + c * u, hub + v - 0.9, z - s * u, 1.8, 1.8, 1.8, K.LAMP, k % 2 ? 0xffc0e0 : 0xa0e0ff, 1);
    }
    box(1, x, hub - 2, z, 4, 4, 4, K.PLAIN, 0xd8dce0);
    for (const side of [-1, 1]) { const px = x + s * side * 4, pz = z + c * side * 4; box(1, px, y, pz, 1.6, R + 6, 1.6, K.POLE, 0xd8dce0); solidCircle(px, pz, 1.4, hub); }
    glow(x, hub, z, 34, 0xff70c0, 0.45, 5000);
  }
  function airport(ci: number, cj: number, left: boolean) {
    const zc = (cj + 0.5) * G, xc = (ci + (left ? 1 : 0)) * G, y = L.height(xc, zc);
    // runway edge lights on this half
    const xs = left ? -RUN_HL : 0, xe = left ? 0 : RUN_HL;
    for (let a = xs; a <= xe; a += 60) for (const side of [-1, 1]) glow(xc + a, L.height(xc + a, zc + side * (RUN_HW + 2)) + 0.6, zc + side * (RUN_HW + 2), 2.2, Math.abs(a) > RUN_HL - 70 ? 0xff4030 : 0xfff2c0, 1.3, 2600);
    if (left) { // terminal north of the runway
      const tx = xc - 260, tz = zc + 150;
      building(1, tx - 110, tz, tx + 110, tz + 46, 16, K.GLASS, 0x6f8fa8, 0.65);
      building(1, tx - 60, tz - 22, tx + 60, tz, 7, K.PODIUM, 0xc9c0ae, 0.8);
    } else { // hangars and the control tower
      for (let q = 0; q < 3; q++) building(1, xc + 120 + q * 70, zc + 120, xc + 175 + q * 70, zc + 165, 15, K.WAREHOUSE, pick(PAL.ware), 0.08);
      const px = xc + 60, pz = zc + 140, py = L.height(px, pz);
      box(1, px, py, pz, 6, 34, 6, K.PLAIN, 0xd0ccc4); box(1, px, py + 34, pz, 12, 5, 12, K.GLASS, 0x6f9fb8, 0.9); box(1, px, py + 39, pz, 13, 1, 13, K.PLAIN, 0x8a8c8e);
      glow(px, py + 42, pz, 3, 0xff2a1a, 1.6, 4000); solidBox(px, pz, 3, 3, py + 40);
    }
    void y;
  }

  // ---------------------------------------------------------------- one block
  /** the block (bi, bj) of cell (ci, cj) as its cell divides it (see blocksOf) */
  function generate(key: number, ci: number, cj: number, bi: number, bj: number, x0: number, z0: number, x1: number, z1: number, cw: number, ce: number, cs: number, cn: number): BlockData {
    for (const b of B) b.n = 0; for (const b of H) b.n = 0; for (const b of TR) b.n = 0; for (const b of PL) b.n = 0; CR.n = 0; CL.n = 0; FL.n = 0; GL.length = 0; top = 0;
    const cell = L.cellType(ci, cj), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    seedS = L.blockHash(ci * 8 + bi, 0, cj * 8 + bj, 0) | 0;
    // the buildable rectangle: inside the pavements
    const ix0 = x0 + HW[cw] + SW[cw], ix1 = x1 - HW[ce] - SW[ce], iz1 = z1 - HW[cn] - SW[cn];
    // a respray shop in the cell's south-west block (layout.ts shopAt): the buildings start beyond it
    const shop = bi === 0 && bj === 0 ? L.shopAt(ci, cj) : null; shopZ = shop ? shop.z : NaN;
    const iz0 = shop ? Math.max(z0 + HW[cs] + SW[cs], shop.z + 10) : z0 + HW[cs] + SW[cs];
    let zone: number = Zone.MID;
    let farGlows = 0;
    if (cell === Cell.AIR_L || cell === Cell.AIR_R) { zone = Zone.PARK; airport(ci, cj, cell === Cell.AIR_L); farGlows = GL.length; }
    else {
      const lm0 = landmarkOf(ci, cj);
      const lmIn = !!lm0 && lm0.x >= x0 && lm0.x < x1 && lm0.z >= z0 && lm0.z < z1;
      koX = koZ = 1e9; kc = null;
      if (lmIn) { buildLandmark(lm0!); koX = lm0!.x; koZ = lm0!.z; }
      // a stunt jump in a park (not one with a landmark): a ramp, its run-up from the park's edge and its landing clear of trees
      const jp = !lm0 ? L.jumpAt(ci, cj) : null;
      if (jp) {
        koX = jp.x + jp.dx * 40; koZ = jp.z + jp.dz * 40;
        const a0 = -320, a1 = 95, w = 9; // (along the launch, from the lip)
        kc = [Math.min(jp.x + jp.dx * a0, jp.x + jp.dx * a1) - (jp.dx ? 0 : w), Math.min(jp.z + jp.dz * a0, jp.z + jp.dz * a1) - (jp.dz ? 0 : w), Math.max(jp.x + jp.dx * a0, jp.x + jp.dx * a1) + (jp.dx ? 0 : w), Math.max(jp.z + jp.dz * a0, jp.z + jp.dz * a1) + (jp.dz ? 0 : w)];
        stuntRamp(jp);
      }
      const lmHere = lmIn && lm0!.type !== 'wheel'; // a wheel stands in a park that still has its trees
      farGlows = GL.length;
      // the park choice uses the hash the ground paints lawns from (same street block indices in ordinary cells)
      const C = L.fC(cx, cz), A = L.fA(cx, cz, C), D = L.density(cx, cz), I = L.fI(cx, cz), r = L.modeOf(cell) === 0 ? u24(L.blockHash(ci, bi, cj, bj)) : u24(pcg(seedS >>> 0));
      if (cell === Cell.PARK || cell === Cell.STADIUM) zone = Zone.PARK;
      else if (lmHere) zone = Zone.PARK;
      else if (r < 0.04 + 0.2 * A) zone = Zone.PARK;
      else if (I > 0.5 && D < 0.62) zone = C < 0.07 ? Zone.PORT : Zone.IND;
      else zone = D > 0.6 ? Zone.CORE : D > 0.32 ? Zone.MID : Zone.RES;
      if (!lmHere && ix1 - ix0 > 10 && iz1 - iz0 > 10) {
        if (zone === Zone.CORE) {
          const W = ix1 - ix0, Dd = iz1 - iz0, sx = W > 72 ? 2 : 1, sz = Dd > 72 ? 2 : 1, gx = W * (0.4 + rnd() * 0.2), gz = Dd * (0.4 + rnd() * 0.2), al = 4 + rnd() * 4;
          for (let a = 0; a < sx; a++) for (let b = 0; b < sz; b++) {
            const lx0 = sx === 1 ? ix0 : a === 0 ? ix0 : ix0 + gx + al / 2, lx1 = sx === 1 ? ix1 : a === 0 ? ix0 + gx - al / 2 : ix1;
            const lz0 = sz === 1 ? iz0 : b === 0 ? iz0 : iz0 + gz + al / 2, lz1 = sz === 1 ? iz1 : b === 0 ? iz0 + gz - al / 2 : iz1;
            if (rnd() < 0.25 && sx * sz > 1) perimeter(lx0, lz0, lx1, lz1, Zone.MID, D); else tower(lx0, lz0, lx1, lz1, D);
          }
        } else if (zone === Zone.MID || zone === Zone.RES) perimeter(ix0, iz0, ix1, iz1, zone, D);
        else if (zone === Zone.IND || zone === Zone.PORT) {
          industrial(ix0, iz0, ix1, iz1, zone === Zone.PORT);
          if (zone === Zone.PORT && rnd() < 0.5) { // a crane at the water's edge, if the block meets it
            for (const [px, pz, yaw] of [[cx, iz0 - 2, Math.PI], [cx, iz1 + 2, 0], [ix0 - 2, cz, -Math.PI / 2], [ix1 + 2, cz, Math.PI / 2]] as const) {
              if (L.height(px + Math.sin(yaw) * 40, pz + Math.cos(yaw) * 40) < WATER - 1) { crane(px - Math.sin(yaw) * 12, pz - Math.cos(yaw) * 12, yaw); break; }
            }
          }
        } else park(ix0, iz0, ix1, iz1, cell === Cell.PARK);
      }
      // extras from the places module (piers, masts) in this block
      for (const f of opts.features(ci, cj)) {
        if (f.x < x0 || f.x >= x1 || f.z < z0 || f.z >= z1) continue;
        if (f.type === 'pier') {
          const c = Math.sin(f.yaw), s = Math.cos(f.yaw), mx = f.x + c * f.len / 2, mz = f.z + s * f.len / 2;
          box(1, mx, 0.2, mz, 7, 1.1, f.len, K.PIER, 0x8a7a66, 0, f.yaw);
          for (let q = 0; q <= f.len; q += 14) for (const sd of [-1, 1]) { const px = f.x + c * q + s * sd * 3.2, pz = f.z + s * q - c * sd * 3.2; box(3, px, 1.3, pz, 0.15, 3.2, 0.15, K.POLE, 0x3a3d42); glow(px, 4.4, pz, 2.2, 0xffc070, 1.1, 900); }
          for (let q = 6; q < f.len; q += 12) solidCircle(f.x + c * q, f.z + s * q, 3.6, 1.3);
        } else {
          const y = L.height(f.x, f.z);
          box(1, f.x, y, f.z, 1.6, 64, 1.6, K.POLE, 0xc8ccd0); box(1, f.x, y, f.z, 7, 4, 7, K.PLAIN, 0xb0aca4);
          glow(f.x, y + 65, f.z, 3.5, 0xff2a1a, 1.8, 5000); solidCircle(f.x, f.z, 3.5, y + 64);
        }
      }
      farGlows = GL.length;
      // the respray shop: a garage with its door open to the forecourt, a lit sign over it
      if (shop) {
        const y = L.height(shop.x, shop.z), gx = shop.x + 9.5;
        box(2, gx, y, shop.z, 12, 5.6, 13, K.WAREHOUSE, 0x5f6f7f);
        box(3, shop.x + 3.44, y, shop.z, 0.14, 4.3, 7.6, K.PLAIN, 0x101113);
        box(3, shop.x + 3.36, y + 4.5, shop.z, 0.24, 0.95, 7.2, K.SIGN, 0xff3a8a, 1);
        glow(shop.x + 3.1, y + 4.9, shop.z, 3.2, 0xff3a8a, 1.1, 1200);
        solidBox(gx, shop.z, 6, 6.5, y + 5.6);
      }
      // the kerbs on all four sides (only roads that exist get furniture)
      palmy = L.fC(cx, cz) < 0.16 || u24(L.blockHash(ci, 3, cj, 3)) < 0.22;
      kerb(true, x0, z0, z1, 1, cw, cs, cn, zone); kerb(true, x1, z0, z1, -1, ce, cs, cn, zone);
      kerb(false, z0, x0, x1, 1, cs, cw, ce, zone); kerb(false, z1, x0, x1, -1, cn, cw, ce, zone);
    }
    // everything goes into one buffer (one allocation per block: fewer garbage collections while streaming), as views
    const nG = GL.length / 7, bufs = [...B, ...H, ...TR, ...PL, CR, CL, FL];
    let total = nG * 8; for (const b of bufs) total += b.n * b.w;
    const all = new Float32Array(total); let o = 0;
    const put = (b: Buf) => { const v = all.subarray(o, o + b.n * b.w); v.set(b.f.subarray(0, b.n * b.w)); o += b.n * b.w; return v; };
    const boxV = B.map(put), houseV = H.map(put), treeV = TR.map(put), palmV = PL.map(put), carV = put(CR), colV = put(CL), floorV = put(FL);
    // lights: far ones first (beacons), near after, in the glow layer's layout (x, y, z, size, r, g, b, reach)
    const gf = all.subarray(o, o + nG * 8);
    for (let q = 0; q < nG; q++) {
      const s = q * 7, d = q * 8, hex = GL[s + 4], k = GL[s + 5];
      gf[d] = GL[s]; gf[d + 1] = GL[s + 1]; gf[d + 2] = GL[s + 2]; gf[d + 3] = GL[s + 3];
      gf[d + 4] = ((hex >> 16) & 255) / 255 * k; gf[d + 5] = ((hex >> 8) & 255) / 255 * k; gf[d + 6] = (hex & 255) / 255 * k; gf[d + 7] = GL[s + 6];
    }
    return {
      key, ci, cj, cx, cz, zone, top,
      box: boxV, nBox: B.map(b => b.n), house: houseV, nHouse: H.map(b => b.n), tree: treeV, nTree: TR.map(b => b.n), palm: palmV, nPalm: PL.map(b => b.n),
      car: carV, nCar: CR.n, glow: { f: gf, n: nG }, nGlowFar: farGlows / 7, col: colV, nCol: CL.n, floor: floorV, nFloor: FL.n,
    };
  }

  // ---------------------------------------------------------------- the blocks of a cell, and a cache
  /** the line indices that bound blocks in a strip of n blocks, by street mode */
  const cuts = (n: number, mode: number) => (mode === 0 ? Array.from({ length: n + 1 }, (_, k) => k) : mode === 1 ? [0, n >> 1, n] : [0, n]);
  const CUTS: number[][][] = []; for (let n = 0; n <= 6; n++) CUTS.push([cuts(n, 0), cuts(n, 1), cuts(n, 2)]);
  const clsAve = (a: number, ph: number) => (L.isHwy(a, ph) ? 2 : 1);
  /** the blocks of a cell, 13 numbers each (key, ci, cj, bi, bj, x0, z0, x1, z1, cw, ce, cs, cn), cached */
  const cellCache = new Map<number, Float64Array>();
  function cellBlocks(ci: number, cj: number): Float64Array {
    const ck = ci * 1048576 + cj; let c = cellCache.get(ck); if (c) return c;
    const mode = L.modeOf(L.cellType(ci, cj)), nI = L.nOf(ci, SX), nJ = L.nOf(cj, SZ), xs = CUTS[nI][mode], zs = CUTS[nJ][mode];
    c = new Float64Array((xs.length - 1) * (zs.length - 1) * 13); let o = 0;
    for (let a = 0; a + 1 < xs.length; a++) for (let b = 0; b + 1 < zs.length; b++) {
      c[o] = keyOf(ci, cj, a, b); c[o + 1] = ci; c[o + 2] = cj; c[o + 3] = a; c[o + 4] = b;
      c[o + 5] = ci * G + xs[a] * (G / nI); c[o + 6] = cj * G + zs[b] * (G / nJ); c[o + 7] = ci * G + xs[a + 1] * (G / nI); c[o + 8] = cj * G + zs[b + 1] * (G / nJ);
      c[o + 9] = xs[a] === 0 ? clsAve(ci, L.PHX) : 0; c[o + 10] = xs[a + 1] === nI ? clsAve(ci + 1, L.PHX) : 0;
      c[o + 11] = zs[b] === 0 ? clsAve(cj, L.PHZ) : 0; c[o + 12] = zs[b + 1] === nJ ? clsAve(cj + 1, L.PHZ) : 0;
      o += 13;
    }
    if (cellCache.size > 6000) cellCache.clear();
    cellCache.set(ck, c);
    return c;
  }
  /** call fn for each block of a cell: its key and rectangle (road centre lines) and the classes of its four sides */
  function blocksOf(ci: number, cj: number, fn: (key: number, ci: number, cj: number, bi: number, bj: number, x0: number, z0: number, x1: number, z1: number, cw: number, ce: number, cs: number, cn: number) => void) {
    const c = cellBlocks(ci, cj);
    for (let o = 0; o < c.length; o += 13) fn(c[o], c[o + 1], c[o + 2], c[o + 3], c[o + 4], c[o + 5], c[o + 6], c[o + 7], c[o + 8], c[o + 9], c[o + 10], c[o + 11], c[o + 12]);
  }
  const keyOf = (ci: number, cj: number, a: number, b: number) => ((ci + 32768) * 65536 + (cj + 32768)) * 64 + a * 8 + b;
  const cache = new Map<number, BlockData>();
  let made = 0;
  function get(key: number, ci: number, cj: number, bi: number, bj: number, x0: number, z0: number, x1: number, z1: number, cw: number, ce: number, cs: number, cn: number) {
    let d = cache.get(key);
    if (d) { cache.delete(key); cache.set(key, d); return d; } // most recent last
    d = generate(key, ci, cj, bi, bj, x0, z0, x1, z1, cw, ce, cs, cn); made++;
    cache.set(key, d);
    if (cache.size > 2600) { const it = cache.keys(); for (let q = 0; q < 200; q++) cache.delete(it.next().value!); }
    return d;
  }
  /** every block overlapping a square round (x, z) */
  function each(x: number, z: number, r: number, fn: (d: BlockData) => void) {
    for (let ci = Math.floor((x - r) / G); ci <= Math.floor((x + r) / G); ci++) for (let cj = Math.floor((z - r) / G); cj <= Math.floor((z + r) / G); cj++)
      blocksOf(ci, cj, (key, a, b, bi, bj, x0, z0, x1, z1, cw, ce, cs, cn) => {
        if (x1 < x - r || x0 > x + r || z1 < z - r || z0 > z + r) return;
        fn(get(key, a, b, bi, bj, x0, z0, x1, z1, cw, ce, cs, cn));
      });
  }
  return { blocksOf, cellBlocks, get, each, landmarkOf, keyOf, stats: () => ({ cached: cache.size, made }) };
}
export type Blocks = ReturnType<typeof makeBlocks>;
