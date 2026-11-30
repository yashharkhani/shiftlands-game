// Named places, all from hashes of cell indices: the same seed gives the same places anywhere, for ever.
//   town      on some road junctions (decided by the height function itself: terrain.ts isTown)
//   dock      a town with deep water close by gets a pier
//   airstrip  some towns own a straight strip across the block to their north-east (terrain.ts strip)
//   peak      the summit found by climbing from the best of a few samples in each 2 km mountain cell
//   landmark  one in some 2.9 km cells: a lighthouse on a coast, a wind farm, a radio mast on a hill, a rock arch
// Results are cached per cell (the cache is cleared when it grows large; it is only a cache).
import type { Place, PlaceKind } from '../core/contract';
import { GRID, WATER, ROAD_HALF, TOWN_P, h2, u24, pcg, type Terrain3, type Strip, type Junction } from './terrain';

export type LandmarkType = 'lighthouse' | 'windfarm' | 'mast' | 'arch';
export interface TownInfo {
  i: number; j: number; x: number; z: number; yaw: number; name: string; level: number;
  /** arms that exist: east, west, north, south */
  arms: [boolean, boolean, boolean, boolean];
  dock: { x: number; z: number; yaw: number; len: number } | null;
  strip: Strip | null;
  places: Place[];
}
export interface LandmarkInfo { type: LandmarkType; x: number; z: number; yaw: number; y: number; place: Place; ci: number; cj: number }

const SYL_A = ['Al', 'Ar', 'Bel', 'Bren', 'Cal', 'Cor', 'Dal', 'Dor', 'El', 'Fen', 'Gal', 'Hal', 'Il', 'Kel', 'Lan', 'Lor', 'Mar', 'Mor', 'Nel', 'Or', 'Pel', 'Quel', 'Ral', 'Sel', 'Tal', 'Tor', 'Ul', 'Val', 'Ves', 'Wyn', 'Yar', 'Zan'];
const SYL_B = ['', '', '', 'a', 'e', 'i', 'o', 'u', 'an', 'en', 'in', 'or', 'ar', 'el', 'is', 'ad'];
const SYL_C = ['brook', 'by', 'dell', 'dun', 'fall', 'ford', 'gard', 'holm', 'hurst', 'lin', 'mere', 'more', 'mouth', 'ness', 'rith', 'stad', 'thorn', 'vale', 'vik', 'wick', 'wold', 'moor', 'crag', 'rest', 'wen', 'haven', 'stow', 'garth', 'mire', 'cote', 'well', 'side'];
/** a place name from a hash: syllables, so it reads as a name */
export function nameOf(h: number) {
  const a = SYL_A[h & 31], b = SYL_B[(h >>> 5) & 15], c = SYL_C[(h >>> 9) & 31];
  return a + (a.endsWith(b.charAt(0)) ? '' : b) + c;
}

export const PEAK_CELL = 2048, LM_CELL = 2880;

export function makePlaces(T: Terrain3, seed: number) {
  const SN = pcg(((Math.floor(seed) >>> 0) ^ 0x7f4a7c15) >>> 0), SPK = pcg(SN ^ 0x1b873593), SLM = pcg(SN ^ 0x2c1b3c6d);
  const towns = new Map<number, TownInfo | null>(), peaks = new Map<number, Place | null>(), marks = new Map<number, LandmarkInfo | null>();
  const key = (i: number, j: number) => i * 4194304 + j; // exact for |i|, |j| < 2^21
  const trim = (m: Map<number, unknown>) => { if (m.size > 6000) m.clear(); };
  const J: Junction = { x: 0, z: 0 };
  const ST: Strip = { ok: false, x: 0, z: 0, dx: 0, dz: 0, hl: 0, level: 0 };

  /** first water along a ray from (x, z): distance to the shore, or -1 */
  function shoreAlong(x: number, z: number, dx: number, dz: number, r0: number, r1: number, step: number) {
    for (let r = r0; r <= r1; r += step) {
      if (T.natural(x + dx * r, z + dz * r) < WATER - 2.5) {
        let a = r - step, b = r; // refine where the ground crosses the water line
        for (let k = 0; k < 7; k++) { const m = (a + b) / 2; if (T.natural(x + dx * m, z + dz * m) < WATER) b = m; else a = m; }
        return a;
      }
    }
    return -1;
  }

  /** Working out a town is a generator: its dock search (sixteen rays to the shore) can cost a millisecond or two, so the
   * streaming steps it a few rays per frame (work()); town() runs it to the end when an answer is needed now. */
  function* townGen(i: number, j: number): Generator<void, TownInfo | null, void> {
    const k = key(i, j);
    let info: TownInfo | null = null;
    if (u24(h2(i, j, T.salts.STN)) < TOWN_P && T.isTown(i, j)) {
      T.junction(i, j, J);
      const jx = J.x, jz = J.z, hn = h2(i, j, SN), name = nameOf(hn);
      const yaw = Math.atan2(1, T.lineZd(j, jx));
      const arms: [boolean, boolean, boolean, boolean] = [T.edgeEW(i, j) > 0, T.edgeEW(i - 1, j) > 0, T.edgeNS(i, j) > 0, T.edgeNS(i, j - 1) > 0];
      const level = T.heightAt(jx, jz);
      info = { i, j, x: jx, z: jz, yaw, name, level, arms, dock: null, strip: null, places: [] };
      info.places.push({ id: `town:${i}:${j}`, kind: 'town', name, x: jx, z: jz, r: 160, yaw });
      // a dock: the nearest deep water within 600 m, on a line that leaves the town between its roads
      let best = 1e9, bx = 0, bz = 0, ba = 0;
      yield;
      for (let a = 0; a < 16; a++) {
        if (a & 1) yield;
        const ang = (a + 0.5) / 16 * Math.PI * 2, dx = Math.sin(ang), dz = Math.cos(ang);
        const r = shoreAlong(jx, jz, dx, dz, 90, 600, 30);
        if (r < 0 || r >= best) continue;
        const sx = jx + dx * r, sz = jz + dz * r, s = T.sample(sx, sz);
        if ((s.eEW > 0 && s.dEW < 22) || (s.eNS > 0 && s.dNS < 22) || s.air > 0) continue;
        if (T.heightAt(sx + dx * 45, sz + dz * 45) > WATER - 2) continue; // the pier's far end must stand in water
        best = r; bx = sx; bz = sz; ba = ang;
      }
      yield;
      if (best < 1e9) {
        info.dock = { x: bx, z: bz, yaw: ba, len: 55 };
        info.places.push({ id: `dock:${i}:${j}`, kind: 'dock', name: `${name} Quay`, x: bx + Math.sin(ba) * 25, z: bz + Math.cos(ba) * 25, r: 60, yaw: ba });
      }
      if (T.strip(i, j, ST).ok) {
        info.strip = { ...ST };
        info.places.push({ id: `air:${i}:${j}`, kind: 'airstrip', name: `${name} Airfield`, x: ST.x, z: ST.z, r: ST.hl + 40, yaw: Math.atan2(ST.dx, ST.dz) });
      }
    }
    trim(towns); towns.set(k, info);
    return info;
  }
  function town(i: number, j: number): TownInfo | null {
    const c = towns.get(key(i, j));
    return c !== undefined ? c : finishGen(key(i, j), () => townGen(i, j)) as TownInfo | null;
  }

  function peak(ci: number, cj: number): Place | null {
    const k = key(ci, cj); const c = peaks.get(k);
    if (c !== undefined) return c;
    trim(peaks);
    let p: Place | null = null;
    const x0 = ci * PEAK_CELL, z0 = cj * PEAK_CELL, W = { c: 0, g: 0, f: 0, d: 0, a: 0, C: 0, M: 0, A: 0 };
    let alp = 0;
    for (const [u, v] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75], [0.5, 0.5]]) alp = Math.max(alp, T.weights(x0 + u * PEAK_CELL, z0 + v * PEAK_CELL, W).a);
    if (alp > 0.2) {
      let bx = 0, bz = 0, bh = -1e9;
      for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
        const x = x0 + (a + 0.5) * PEAK_CELL / 4, z = z0 + (b + 0.5) * PEAK_CELL / 4, h = T.natural(x, z);
        if (h > bh) { bh = h; bx = x; bz = z; }
      }
      let st = 60; // climb
      for (let n = 0; n < 40 && st > 2; n++) {
        let moved = false;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
          const h = T.natural(bx + dx * st, bz + dz * st);
          if (h > bh) { bh = h; bx += dx * st; bz += dz * st; moved = true; break; }
        }
        if (!moved) st *= 0.5;
      }
      if (bh > 220 && Math.floor(bx / PEAK_CELL) === ci && Math.floor(bz / PEAK_CELL) === cj) {
        const hn = h2(ci, cj, SPK), n = nameOf(hn), f = (hn >>> 14) & 3;
        p = { id: `peak:${ci}:${cj}`, kind: 'peak', name: f === 0 ? `Mount ${n}` : f === 1 ? `${n} Peak` : f === 2 ? `${n} Horn` : `${n} Fell`, x: bx, z: bz, r: 300, yaw: 0 };
      }
    }
    peaks.set(k, p);
    return p;
  }

  /** a landmark site is good if it is dry, off the roads, out of towns and airstrips */
  const clear = (x: number, z: number, room: number) => {
    const s = T.sample(x, z);
    return s.h > WATER + 1.5 && !(s.eEW > 0 && s.dEW < room) && !(s.eNS > 0 && s.dNS < room) && s.town === 0 && s.air === 0;
  };
  function* markGen(ci: number, cj: number): Generator<void, LandmarkInfo | null, void> {
    const k = key(ci, cj);
    let info: LandmarkInfo | null = null;
    const hm = h2(ci, cj, SLM);
    if (u24(hm) < 0.55) {
      const x = (ci + 0.2 + u24(pcg(hm ^ 0x51)) * 0.6) * LM_CELL, z = (cj + 0.2 + u24(pcg(hm ^ 0xa3)) * 0.6) * LM_CELL;
      const W = T.weights(x, z, { c: 0, g: 0, f: 0, d: 0, a: 0, C: 0, M: 0, A: 0 }), r = u24(pcg(hm ^ 0x77));
      let type: LandmarkType | null = null, px = x, pz = z, yaw = u24(pcg(hm ^ 0x3d)) * Math.PI * 2;
      // a lighthouse where there is a shore close by
      if (W.c > 0.3 || W.C < 0.25) {
        for (let a = 0; a < 12 && !type; a++) {
          yield;
          const ang = a / 12 * Math.PI * 2 + r, dx = Math.sin(ang), dz = Math.cos(ang), d = shoreAlong(x, z, dx, dz, 0, 700, 25);
          if (d < 0) continue;
          const lx = x + dx * (d - 14), lz = z + dz * (d - 14);
          if (clear(lx, lz, 40)) { type = 'lighthouse'; px = lx; pz = lz; yaw = ang; }
        }
      }
      if (!type) {
        const dom = W.d > 0.5 ? 'd' : W.a > 0.4 ? 'a' : W.f > 0.5 ? 'f' : 'g';
        type = dom === 'd' ? (r < 0.5 ? 'arch' : 'windfarm') : dom === 'a' ? (r < 0.55 ? 'mast' : 'arch') : dom === 'f' ? (r < 0.7 ? 'mast' : 'windfarm') : (r < 0.6 ? 'windfarm' : 'mast');
        if (type === 'mast') { // climb to a local top
          let bh = T.natural(px, pz), st = 50;
          for (let n = 0; n < 24 && st > 4; n++) {
            if (n % 6 === 5) yield;
            let moved = false;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const h = T.natural(px + dx * st, pz + dz * st); if (h > bh) { bh = h; px += dx * st; pz += dz * st; moved = true; break; } }
            if (!moved) st *= 0.5;
          }
        }
        yield;
        if (type === 'windfarm') {
          const dx = Math.sin(yaw), dz = Math.cos(yaw);
          for (let t = -2.5; t <= 2.5; t++) if (!clear(px + dx * t * 130, pz + dz * t * 130, 30)) { type = null; break; }
        } else if (!clear(px, pz, type === 'arch' ? 70 : 30)) type = null;
      }
      if (type) {
        const n = nameOf(pcg(hm ^ 0x99)), y = T.heightAt(px, pz);
        const label = type === 'lighthouse' ? `${n} Light` : type === 'windfarm' ? `${n} Wind Farm` : type === 'mast' ? `${n} Mast` : `${n} Arch`;
        info = { type, x: px, z: pz, yaw, y, ci, cj, place: { id: `mark:${ci}:${cj}`, kind: 'landmark', name: label, x: px, z: pz, r: type === 'windfarm' ? 380 : 90, yaw } };
      }
    }
    trim(marks); marks.set(k, info);
    return info;
  }
  function landmark(ci: number, cj: number): LandmarkInfo | null {
    const c = marks.get(key(ci, cj));
    return c !== undefined ? c : finishGen(LMK + key(ci, cj), () => markGen(ci, cj)) as LandmarkInfo | null;
  }

  const out: { p: Place; d: number }[] = [];
  function placesNear(x: number, z: number, radius: number, kind?: PlaceKind): Place[] {
    out.length = 0;
    const r2 = radius * radius, add = (p: Place | null | undefined) => { if (!p || (kind && p.kind !== kind)) return; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d <= r2) out.push({ p, d }); };
    if (!kind || kind === 'town' || kind === 'dock' || kind === 'airstrip') {
      const pad = 700;
      for (let i = Math.floor((x - radius - pad) / GRID); i <= Math.ceil((x + radius + pad) / GRID); i++)
        for (let j = Math.floor((z - radius - pad) / GRID); j <= Math.ceil((z + radius + pad) / GRID); j++) {
          if (!(u24(h2(i, j, T.salts.STN)) < TOWN_P)) continue;
          const t = town(i, j); if (t) for (const p of t.places) add(p);
        }
    }
    if (!kind || kind === 'peak') {
      for (let i = Math.floor((x - radius) / PEAK_CELL); i <= Math.floor((x + radius) / PEAK_CELL); i++)
        for (let j = Math.floor((z - radius) / PEAK_CELL); j <= Math.floor((z + radius) / PEAK_CELL); j++) add(peak(i, j));
    }
    if (!kind || kind === 'landmark') {
      for (let i = Math.floor((x - radius) / LM_CELL); i <= Math.floor((x + radius) / LM_CELL); i++)
        for (let j = Math.floor((z - radius) / LM_CELL); j <= Math.floor((z + radius) / LM_CELL); j++) add(landmark(i, j)?.place);
    }
    out.sort((a, b) => a.d - b.d);
    return out.map(o => o.p);
  }

  // Working out a town (its dock) or a landmark costs up to half a millisecond, so streaming asks for them ahead of time
  // and they are worked out a few per frame (work()); sitesNear() only uses what is already known unless told to finish.
  const todo: number[] = [], queued = new Set<number>(), LMK = 2 ** 49;
  const ask = (k: number) => { if (!queued.has(k)) { queued.add(k); todo.push(k); } };
  /** the town or landmark being worked out a step at a time, keyed as in todo */
  let curK = -1, curG: Generator<void, TownInfo | LandmarkInfo | null, void> | null = null;
  const isLm = (k: number) => k >= LMK - 2 ** 45; // town keys are below 2^44 in size, so landmark keys (LMK + key) never fall under this
  const genFor = (k: number) => { const lm = isLm(k), kk = lm ? k - LMK : k, i = Math.round(kk / 4194304), j = kk - i * 4194304; return lm ? markGen(i, j) : townGen(i, j); };
  const known = (k: number) => (isLm(k) ? marks.has(k - LMK) : towns.has(k));
  /** an answer needed now: finish the one in progress if it is this one, else work it out from the start */
  function finishGen(k: number, make: () => Generator<void, TownInfo | LandmarkInfo | null, void>) {
    let g = curK === k && curG ? curG : make(); if (g === curG) { curG = null; curK = -1; }
    for (;;) { const r = g.next(); if (r.done) return r.value; }
  }
  function work(budget: number) {
    const t0 = performance.now();
    while (performance.now() - t0 < budget) {
      if (!curG) {
        if (!todo.length) break;
        const k = todo.shift()!; queued.delete(k);
        if (known(k)) continue;
        curK = k; curG = genFor(k);
      }
      if (curG.next().done) { curG = null; curK = -1; }
    }
    return performance.now() - t0;
  }
  /** Get every place within `radius` worked out without a long frame: unknown towns and landmarks are queued and worked a step at a
   *  time for up to `budget` ms, unknown peaks are worked out while time remains. True once placesNear() over this area is cheap. */
  function prepare(x: number, z: number, radius: number, budget: number): boolean {
    const t0 = performance.now(); let all = true;
    const pad = 700;
    for (let i = Math.floor((x - radius - pad) / GRID); i <= Math.ceil((x + radius + pad) / GRID); i++)
      for (let j = Math.floor((z - radius - pad) / GRID); j <= Math.ceil((z + radius + pad) / GRID); j++) {
        if (!(u24(h2(i, j, T.salts.STN)) < TOWN_P)) continue;
        if (!towns.has(key(i, j))) { all = false; ask(key(i, j)); }
      }
    for (let i = Math.floor((x - radius) / LM_CELL); i <= Math.floor((x + radius) / LM_CELL); i++)
      for (let j = Math.floor((z - radius) / LM_CELL); j <= Math.floor((z + radius) / LM_CELL); j++)
        if (!marks.has(key(i, j))) { all = false; ask(LMK + key(i, j)); }
    for (let i = Math.floor((x - radius) / PEAK_CELL); i <= Math.floor((x + radius) / PEAK_CELL); i++)
      for (let j = Math.floor((z - radius) / PEAK_CELL); j <= Math.floor((z + radius) / PEAK_CELL); j++)
        if (!peaks.has(key(i, j))) { if (performance.now() - t0 < budget) peak(i, j); else all = false; }
    if (!all) work(Math.max(0.05, budget - (performance.now() - t0)));
    return all;
  }
  /** towns and landmarks whose structures should exist within `range` of a point (nearest first); unknown ones are queued (or worked out now with `now`) */
  function sitesNear(x: number, z: number, range: number, list: { key: string; d: number; town: TownInfo | null; mark: LandmarkInfo | null }[], now = false) {
    list.length = 0;
    const ahead = range + 600;
    for (let i = Math.floor((x - ahead) / GRID) - 1; i <= Math.ceil((x + ahead) / GRID) + 1; i++)
      for (let j = Math.floor((z - ahead) / GRID) - 1; j <= Math.ceil((z + ahead) / GRID) + 1; j++) {
        if (!(u24(h2(i, j, T.salts.STN)) < TOWN_P)) continue;
        let t = towns.get(key(i, j));
        if (t === undefined) {
          if (Math.hypot(i * GRID - x, j * GRID - z) > ahead) continue;
          if (!now) { ask(key(i, j)); continue; }
          t = town(i, j);
        }
        if (!t) continue;
        const d = Math.hypot(t.x - x, t.z - z); if (d < range) list.push({ key: t.places[0].id, d, town: t, mark: null });
      }
    for (let i = Math.floor((x - ahead) / LM_CELL); i <= Math.floor((x + ahead) / LM_CELL); i++)
      for (let j = Math.floor((z - ahead) / LM_CELL); j <= Math.floor((z + ahead) / LM_CELL); j++) {
        if (!(u24(h2(i, j, SLM)) < 0.55)) continue;
        let m = marks.get(key(i, j));
        if (m === undefined) { if (!now) { ask(LMK + key(i, j)); continue; } m = landmark(i, j); }
        if (!m) continue;
        const d = Math.hypot(m.x - x, m.z - z); if (d < range) list.push({ key: m.place.id, d, town: null, mark: m });
      }
    list.sort((a, b) => a.d - b.d);
    return list;
  }

  /** a point on a road in the town nearest the origin */
  function spawn() {
    for (let r = 0; r < 60; r++) {
      let best: TownInfo | null = null, bd = 1e18;
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const t = town(i, j); if (!t) continue;
        const d = t.x * t.x + t.z * t.z; if (d < bd) { bd = d; best = t; }
      }
      if (best) {
        const t = best, along = 38;
        if (t.arms[0] || t.arms[1]) { const s = t.arms[0] ? 1 : -1, x = t.x + s * along, z = T.lineZ(t.j, x), yaw = Math.atan2(1, T.lineZd(t.j, x)) + (s < 0 ? Math.PI : 0); return { x, z, yaw }; }
        const s = t.arms[2] ? 1 : -1, z = t.z + s * along, x = T.lineX(t.i, z), yaw = Math.atan2(T.lineXd(t.i, z), 1) + (s < 0 ? Math.PI : 0);
        return { x, z, yaw };
      }
    }
    return { x: 0, z: 0, yaw: 0 };
  }
  void ROAD_HALF;
  return { town, peak, landmark, placesNear, prepare, sitesNear, spawn, work, pending: () => todo.length + (curG ? 1 : 0) };
}
export type Places = ReturnType<typeof makePlaces>;
