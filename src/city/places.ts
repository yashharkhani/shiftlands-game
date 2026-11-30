// Named places in the city, all from hashes (the same seed gives the same places, anywhere, for ever):
//   town      a district, centred on some avenue junctions; named from the zone it is in (Downtown, Square, Heights, Yards)
//   dock      a district near the water gets a pier where the nearest shore is
//   airstrip  each airport (layout.ts: two cells with a runway along x)
//   peak      the top of a hill district (one per 2 km cell at most), kept clear of buildings, with a mast
//   landmark  the observation towers, stadiums and big wheels that blocks.ts builds (landmarkIn)
// Everything is cheap (the coast is found by marching the continent field), cached per junction or cell.
import type { Place, PlaceKind } from '../core/contract';
import { G, RUN_HL, WATER, Cell, type City } from './layout';
import { landmarkIn, type Feature } from './blocks';
import { nameOf } from '../world/places';
import { h2, u24, pcg } from '../world/terrain';

const PEAK = 2048;
interface District { place: Place; dock: Place | null; pier: Feature | null }

export function makeCityPlaces(L: City) {
  const { SNAME } = L.salts;
  const key = (i: number, j: number) => i * 4194304 + j;
  const dist = new Map<number, District | null>(), peaks = new Map<number, Place | null>(), feats = new Map<number, Feature[]>();
  const trim = (m: Map<number, unknown>) => { if (m.size > 8000) m.clear(); };
  const SUFFIX = [['Downtown', 'Center', 'Plaza', 'Towers'], ['Square', 'Market', 'Row', 'Quarter'], ['Heights', 'Gardens', 'Park', 'Village'], ['Yards', 'Works', 'Terminal', 'Docks']];

  /** the district at avenue junction (ai, aj), or null */
  function district(ai: number, aj: number): District | null {
    const k = key(ai, aj), c = dist.get(k); if (c !== undefined) return c;
    let d: District | null = null;
    const h = h2(ai, aj, SNAME), x = ai * G, z = aj * G;
    // not every junction; on dry land; not on the avenue an airport removed
    if (u24(h) < 0.3 && L.fC(x, z) > 0.02 && !L.airLeft(ai - 1, aj) && !L.airLeft(ai - 1, aj - 1)) {
      const D = L.density(x, z), I = L.fI(x, z), zi = I > 0.5 && D < 0.62 ? 3 : D > 0.6 ? 0 : D > 0.32 ? 1 : 2;
      const base = nameOf(pcg(h)), name = `${base} ${SUFFIX[zi][(h >>> 3) & 3]}`;
      const place: Place = { id: `town:${ai}:${aj}`, kind: 'town', name, x, z, r: 170, yaw: 0 };
      d = { place, dock: null, pier: null };
      // a dock where deep water is close: march sixteen rays on the continent field (cheap) to the first sea
      if (L.fC(x, z) < 0.14) {
        let best = 1e9, bx = 0, bz = 0, ba = 0;
        for (let a = 0; a < 16; a++) {
          const ang = (a + 0.5) / 16 * Math.PI * 2, dx = Math.sin(ang), dz = Math.cos(ang);
          for (let r = 60; r <= 560 && r < best; r += 20) {
            if (L.fC(x + dx * r, z + dz * r) < -0.004) {
              let lo = r - 20, hi = r; for (let q = 0; q < 6; q++) { const m = (lo + hi) / 2; if (L.height(x + dx * m, z + dz * m) < WATER) hi = m; else lo = m; }
              if (L.height(x + dx * (lo + 40), z + dz * (lo + 40)) < WATER - 2) { best = lo; bx = x + dx * lo; bz = z + dz * lo; ba = ang; }
              break;
            }
          }
        }
        if (best < 1e9) {
          d.pier = { type: 'pier', x: bx - Math.sin(ba) * 6, z: bz - Math.cos(ba) * 6, yaw: ba, len: 44 };
          d.dock = { id: `dock:${ai}:${aj}`, kind: 'dock', name: `${base} Pier`, x: bx + Math.sin(ba) * 30, z: bz + Math.cos(ba) * 30, r: 60, yaw: ba };
        }
      }
    }
    trim(dist); dist.set(k, d);
    return d;
  }
  /** the airport whose west half is cell (ci, cj) */
  function airport(ci: number, cj: number): Place | null {
    if (!L.airLeft(ci, cj)) return null;
    const n = nameOf(h2(ci, cj, SNAME ^ 0x55));
    return { id: `air:${ci}:${cj}`, kind: 'airstrip', name: `${n} Airport`, x: (ci + 1) * G, z: (cj + 0.5) * G, r: RUN_HL + 40, yaw: Math.PI / 2 };
  }
  function peak(pi: number, pj: number): Place | null {
    const k = key(pi, pj), c = peaks.get(k); if (c !== undefined) return c;
    let p: Place | null = null;
    let bx = 0, bz = 0, bh = -1e9, amax = 0;
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const x = (pi + (a + 0.5) / 4) * PEAK, z = (pj + (b + 0.5) / 4) * PEAK, C = L.fC(x, z), A = L.fA(x, z, C);
      amax = Math.max(amax, A); if (A < 0.3) continue;
      const h = L.height(x, z); if (h > bh) { bh = h; bx = x; bz = z; }
    }
    if (amax > 0.45 && bh > 0) {
      let st = 60;
      for (let n = 0; n < 40 && st > 3; n++) {
        let moved = false;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) { const h = L.height(bx + dx * st, bz + dz * st); if (h > bh) { bh = h; bx += dx * st; bz += dz * st; moved = true; break; } }
        if (!moved) st *= 0.5;
      }
      if (bh > 45 && Math.floor(bx / PEAK) === pi && Math.floor(bz / PEAK) === pj) {
        const hn = h2(pi, pj, SNAME ^ 0x77), n = nameOf(hn), f = (hn >>> 14) & 3;
        p = { id: `peak:${pi}:${pj}`, kind: 'peak', name: f === 0 ? `Mount ${n}` : f === 1 ? `${n} Ridge` : f === 2 ? `${n} Peak` : `${n} Crag`, x: bx, z: bz, r: 260, yaw: 0 };
      }
    }
    trim(peaks); peaks.set(k, p);
    return p;
  }
  function landmark(ci: number, cj: number): Place | null {
    const m = landmarkIn(L, ci, cj); if (!m) return null;
    const n = nameOf(h2(ci, cj, SNAME ^ 0x99));
    const label = m.type === 'tower' ? `${n} Tower` : m.type === 'stadium' ? `${n} Stadium` : `${n} Wheel`;
    return { id: `mark:${ci}:${cj}`, kind: 'landmark', name: label, x: m.x, z: m.z, r: m.type === 'stadium' ? 200 : 70, yaw: m.yaw };
  }

  const out: Array<{ p: Place; d: number }> = [];
  function placesNear(x: number, z: number, radius: number, kind?: PlaceKind): Place[] {
    out.length = 0;
    const r2 = radius * radius, add = (p: Place | null | undefined) => { if (!p || (kind && p.kind !== kind)) return; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d <= r2) out.push({ p, d }); };
    const i0 = Math.floor((x - radius - 600) / G), i1 = Math.ceil((x + radius + 600) / G), j0 = Math.floor((z - radius - 600) / G), j1 = Math.ceil((z + radius + 600) / G);
    if (!kind || kind === 'town' || kind === 'dock') for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      if (!(u24(h2(i, j, SNAME)) < 0.3)) continue;
      const d = district(i, j); if (d) { add(d.place); add(d.dock); }
    }
    if (!kind || kind === 'airstrip' || kind === 'landmark') for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      if (!kind || kind === 'airstrip') add(airport(i, j));
      if (!kind || kind === 'landmark') { const t = L.cellType(i, j); if (t === Cell.PLAZA || t === Cell.STADIUM || t === Cell.PARK) add(landmark(i, j)); }
    }
    if (!kind || kind === 'peak') for (let i = Math.floor((x - radius) / PEAK); i <= Math.floor((x + radius) / PEAK); i++) for (let j = Math.floor((z - radius) / PEAK); j <= Math.floor((z + radius) / PEAK); j++) add(peak(i, j));
    out.sort((a, b) => a.d - b.d);
    return out.map(q => q.p);
  }
  /** work places out a little at a time (only the hill tops cost anything); true once placesNear over the area is cheap */
  function prepare(x: number, z: number, radius: number, budget: number) {
    const t0 = performance.now(); let all = true;
    for (let i = Math.floor((x - radius) / PEAK); i <= Math.floor((x + radius) / PEAK); i++) for (let j = Math.floor((z - radius) / PEAK); j <= Math.floor((z + radius) / PEAK); j++) {
      if (peaks.has(key(i, j))) continue;
      if (performance.now() - t0 < budget) peak(i, j); else all = false;
    }
    if (!all) return false;
    for (let i = Math.floor((x - radius - 600) / G); i <= Math.ceil((x + radius + 600) / G); i++) for (let j = Math.floor((z - radius - 600) / G); j <= Math.ceil((z + radius + 600) / G); j++) {
      if (!(u24(h2(i, j, SNAME)) < 0.3) || dist.has(key(i, j))) continue;
      if (performance.now() - t0 < budget) district(i, j); else return false;
    }
    return true;
  }
  /** piers and masts standing in a cell (blocks.ts builds them) */
  function features(ci: number, cj: number): Feature[] {
    const k = key(ci, cj), c = feats.get(k); if (c) return c;
    const f: Feature[] = [];
    for (let i = ci - 1; i <= ci + 2; i++) for (let j = cj - 1; j <= cj + 2; j++) {
      if (!(u24(h2(i, j, SNAME)) < 0.3)) continue;
      const d = district(i, j); if (d?.pier && Math.floor(d.pier.x / G) === ci && Math.floor(d.pier.z / G) === cj) f.push(d.pier);
    }
    for (let i = Math.floor((ci * G) / PEAK); i <= Math.floor(((ci + 1) * G) / PEAK); i++) for (let j = Math.floor((cj * G) / PEAK); j <= Math.floor(((cj + 1) * G) / PEAK); j++) {
      const p = peak(i, j); if (p && Math.floor((p.x + 25) / G) === ci && Math.floor(p.z / G) === cj) f.push({ type: 'mast', x: p.x + 25, z: p.z, yaw: 0, len: 0 });
    }
    trim(feats); feats.set(k, f);
    return f;
  }
  /** no buildings here: round hill tops */
  function clearAt(x: number, z: number) {
    const pi = Math.floor(x / PEAK), pj = Math.floor(z / PEAK);
    for (let i = pi - 1; i <= pi + 1; i++) for (let j = pj - 1; j <= pj + 1; j++) { const p = peaks.get(key(i, j)) ?? (peaks.has(key(i, j)) ? null : peak(i, j)); if (p && (p.x - x) ** 2 + (p.z - z) ** 2 < 140 * 140) return true; }
    return false;
  }
  /** a start on an avenue in the busiest district near the origin */
  function spawn() {
    for (let r = 0; r < 40; r++) {
      let best: District | null = null, bs = -1e9;
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const d = district(i, j); if (!d) continue;
        const s = L.density(d.place.x, d.place.z) - Math.hypot(d.place.x, d.place.z) / 20000;
        if (s > bs) { bs = s; best = d; }
      }
      if (best && (bs > 0.35 || r > 8)) {
        const x = best.place.x, z = best.place.z;
        for (const [dx, dz, yaw] of [[-3, 46, 0], [3, -46, Math.PI], [46, 3, Math.PI / 2], [-46, -3, -Math.PI / 2]] as const) {
          const R = L.roads(x + dx, z + dz);
          if ((Math.abs(dx) < 10 ? R.ex : R.ez) && L.height(x + dx, z + dz) > WATER + 1) return { x: x + dx, z: z + dz, yaw };
        }
      }
    }
    return { x: 0, z: 0, yaw: 0 };
  }
  /** the name of the district a point is in (nearest within 900 m), for the HUD */
  function areaName(x: number, z: number) {
    let best = '', bd = 900 * 900;
    const ai = Math.round(x / G), aj = Math.round(z / G);
    for (let i = ai - 2; i <= ai + 2; i++) for (let j = aj - 2; j <= aj + 2; j++) {
      if (!(u24(h2(i, j, SNAME)) < 0.3)) continue;
      const d = district(i, j); if (!d) continue;
      const q = (d.place.x - x) ** 2 + (d.place.z - z) ** 2; if (q < bd) { bd = q; best = d.place.name; }
    }
    return best;
  }
  return { placesNear, prepare, features, clearAt, spawn, areaName, district, peak };
}
export type CityPlaces = ReturnType<typeof makeCityPlaces>;
