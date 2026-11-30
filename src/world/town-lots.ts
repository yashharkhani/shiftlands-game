// What surrounds the high street: back yards and lots behind the shops (fences, sheds, garages, parking, gardens, bins),
// houses with pitched roofs and gardens along the roads out of town (so a town thins out into the country instead of
// stopping dead), a fuel station at some town edges, and more for docks (warehouse, harbour office, pallets, fenders,
// quay light masts) and airstrips (apron and markings, terminal, fuel truck, fence line, a second windsock).
// Everything is written through the site writer of structures.ts (one merged mesh per site), from its own random streams.
import * as THREE from 'three/webgpu';
import { tpl, M4, box, cyl, type Tpl } from './town-kit';
import { WATER, ROAD_HALF, RUN_PAVE, RUN_HW, type Terrain3, type Strip } from './terrain';

/** the writer (see structures.ts); positions are world metres, yaw as there (local +z = (sin yaw, cos yaw)) */
export interface Kit {
  T: Terrain3;
  boxAt(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, hex: number, style: number, seed: number, sink?: number): void;
  gableAt(x: number, y: number, z: number, w: number, d: number, yaw: number, rise: number, roofHex: number, wallHex: number): void;
  put(t: Tpl, x: number, y: number, z: number, yaw: number, s?: number, tint?: number, sx?: number, sy?: number, sz?: number): void;
  solid(x: number, z: number, r: number, top: number): void;
  cast(x: number, z: number, hw: number, hd: number, yaw: number, bottom: number, top: number, aoR?: number, aoK?: number): void;
  glow(x: number, y: number, z: number, size: number, hex: number, k?: number, reach?: number): void;
  /** detail mode: small things drawn only when the site is near */
  detail(on: boolean): void;
  /** the ground height under what is written next (NaN: each part's own base) */
  ground(y: number): void;
  /** true if a circle of radius r here is free of every collider written so far */
  free(x: number, z: number, r: number): boolean;
  tree: Tpl; car: Tpl; lamp: Tpl; sock: Tpl;
}
export interface LotStyle { walls: number[]; roofs: number[]; house: number[]; fence: number; gable: number }

export function lotTemplates() {
  const bins = tpl([[box(0.62, 1.0, 0.7, M4(0, 0.5, 0)), 0x2f5a3a], [box(0.62, 1.0, 0.7, M4(0.7, 0.5, 0.05)), 0x4a4e56], [box(0.62, 1.0, 0.7, M4(1.4, 0.5, -0.03)), 0x2f6f8f], [box(2.1, 0.06, 0.76, M4(0.7, 1.03, 0)), 0x23262b]], 0.3);
  const utility = tpl([[box(0.9, 1.3, 0.5, M4(0, 0.65, 0)), 0x8a8f86], [box(0.95, 0.06, 0.55, M4(0, 1.32, 0)), 0x5a5e64]], 0.3);
  const pump = tpl([[box(1.0, 0.25, 4.4, M4(0, 0.12, 0)), 0xb8b4ac], [box(0.6, 1.7, 0.8, M4(0, 1.1, -1.1)), 0xe8e2d4], [box(0.6, 1.7, 0.8, M4(0, 1.1, 1.1)), 0xe8e2d4], [box(0.62, 0.35, 0.82, M4(0, 1.8, -1.1)), 0xffffff], [box(0.62, 0.35, 0.82, M4(0, 1.8, 1.1)), 0xffffff]], 0.3);
  const pallets = tpl([[box(1.2, 0.15, 1.0, M4(0, 0.07, 0)), 0x9c7a4c], [box(1.2, 0.15, 1.0, M4(0, 0.22, 0)), 0x8a6a40], [box(1.1, 0.9, 0.95, M4(0, 0.75, 0)), 0xd8d0c0], [box(1.2, 0.15, 1.0, M4(1.35, 0.07, 0.1, 0, 0.1, 0)), 0x9c7a4c], [box(1.2, 0.15, 1.0, M4(1.35, 0.22, 0.1, 0, 0.1, 0)), 0x9c7a4c], [box(1.2, 0.15, 1.0, M4(1.35, 0.37, 0.1, 0, 0.1, 0)), 0x8a6a40]], 0.5);
  const fender = tpl([[cyl(0.24, 0.24, 1.3, 6, M4(0, 0.65, 0)), 0x1c1d20]]);
  const coil = tpl([[cyl(0.36, 0.36, 0.14, 8, M4(0, 0.07, 0)), 0xc8b48a], [cyl(0.15, 0.15, 0.15, 6, M4(0, 0.08, 0)), 0x5a4a32]]);
  /** a quay light mast: tall pole, cross arm, two heads (glow) */
  const mast = tpl([[cyl(0.1, 0.16, 9, 6, M4(0, 4.5, 0)), 0x5a5e64], [box(2.6, 0.12, 0.12, M4(0, 8.9, 0)), 0x5a5e64], [box(0.6, 0.12, 0.35, M4(1.2, 8.8, 0)), 0xffd9a0, 3], [box(0.6, 0.12, 0.35, M4(-1.2, 8.8, 0)), 0xffd9a0, 3]], 1.0);
  /** a small fuel bowser: cab, tank, wheels (an original simple design), nose to +z */
  const truck = tpl([[box(2.2, 1.9, 1.9, M4(0, 1.45, 2.6)), 0xe8e2d4], [box(2.0, 0.7, 1.0, M4(0, 1.9, 3.0)), 0x1c2228], [box(2.2, 0.35, 7.0, M4(0, 0.75, 0)), 0x2a2c30],
    [cyl(1.05, 1.05, 4.6, 10, M4(0, 1.95, -1.2, Math.PI / 2, 0, 0)), 0xd9a441], ...[[1.05, 2.6], [-1.05, 2.6], [1.05, -2.2], [-1.05, -2.2]].map(([x, z]) => [cyl(0.45, 0.45, 0.3, 8, M4(x, 0.45, z, 0, 0, Math.PI / 2)), 0x111214] as [THREE.BufferGeometry, number])], 0.5);
  return { bins, utility, pump, pallets, fender, coil, mast, truck };
}
type LT = ReturnType<typeof lotTemplates>;

const SHED = [0x8a6a4a, 0x6e6a64, 0x9fb3a8, 0xc9c2b4, 0x7a5a3e, 0x5a6a50], HEDGE = 0x35522a, LAWN = 0x4f6a2c, ASPH = 0x2b2b2d, CONC = 0xa9a59c, PAINT = [0xe8e2d4, 0x8a8f94, 0x1c1f24, 0xb5371f, 0x2f6f8f, 0xd9a441, 0x4a5a44];
const LAMP = 0xffb766;

export function makeLots(K: Kit, LT: LT) {
  const { T } = K;
  const pick = <X,>(R: () => number, a: X[]) => a[Math.floor(R() * a.length)];
  /** far enough from every road (by m beyond the paving), dry, not on an airfield */
  function clear(x: number, z: number, m: number) {
    const s = T.sample(x, z);
    if (s.h < WATER + 0.6 || s.air > 0) return false;
    if (s.eEW > 0 && s.dEW < ROAD_HALF + m) return false;
    if (s.eNS > 0 && s.dNS < ROAD_HALF + m) return false;
    return true;
  }
  /** the corners and centre of a w x d rectangle (local x along ex, local z along f) are clear and within `slope` of y */
  function area(cx: number, cz: number, ex: number, ez: number, fx: number, fz: number, w: number, d: number, m: number, y: number, slope: number) {
    for (const [a, b] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
      const x = cx + ex * a * w + fx * b * d, z = cz + ez * a * w + fz * b * d;
      if (!clear(x, z, m) || Math.abs(T.heightAt(x, z) - y) > slope) return false;
    }
    return true;
  }

  /** behind a shop: (cx, cz) its centre, w along the street, dep deep, f = (fx, fz) towards the street */
  function backLot(R: () => number, cx: number, cz: number, w: number, dep: number, fx: number, fz: number, gy: number, core: boolean, P: LotStyle) {
    const ex = fz, ez = -fx, yaw = Math.atan2(fx, fz);
    let yd = 6 + R() * 8;
    const kind = R(), r1 = R(), r2 = R(), r3 = R(), r4 = R(), tint = pick(R, SHED), car = pick(R, PAINT);
    let lx = cx - fx * (dep / 2 + yd / 2), lz = cz - fz * (dep / 2 + yd / 2);
    if (!area(lx, lz, ex, ez, fx, fz, w, yd, 3, gy, 1.2) || !K.free(lx - fx * yd * 0.3, lz - fz * yd * 0.3, 1.5)) {
      yd = 5; lx = cx - fx * (dep / 2 + 2.5); lz = cz - fz * (dep / 2 + 2.5);
      if (!area(lx, lz, ex, ez, fx, fz, w, yd, 3, gy, 1.2)) return;
    }
    const L = (a: number, b: number) => [lx + ex * a + fx * b, lz + ez * a + fz * b];
    K.ground(gy);
    // all of a back lot is detail: far away it would only cost triangles (the town is rebuilt with it on approach)
    K.detail(true);
    if (kind < 0.22 && core && w > 9 && yd > 8) { // a small car park: asphalt, painted bays, a few cars
      K.boxAt(lx, gy + 0.03, lz, w - 0.4, 0.08, yd - 0.4, yaw, ASPH, 2, 0, 0.35);
      const nb = Math.floor((w - 1) / 2.6);
      for (let k = 0; k <= nb; k++) { const [x, z] = L(-nb * 1.3 + k * 2.6, -yd / 2 + 2.6); K.boxAt(x, gy + 0.11, z, 0.1, 0.012, 4.6, yaw, 0xd8d4c8, 2, 0, 0); }
      for (let k = 0; k < nb; k++) if ((k * 7 + Math.floor(r1 * 10)) % 3 !== 0) { const [x, z] = L(-nb * 1.3 + 1.3 + k * 2.6, -yd / 2 + 2.6); K.put(K.car, x, gy + 0.11, z, yaw + (r2 < 0.5 ? 0 : Math.PI), 1, PAINT[(k + Math.floor(r3 * 7)) % PAINT.length]); K.cast(x, z, 0.9, 2.15, yaw, 0, 1.45, 1.0, 0.8); K.solid(x - Math.sin(yaw) * 1.2, z - Math.cos(yaw) * 1.2, 0.92, gy + 1.5); K.solid(x + Math.sin(yaw) * 1.2, z + Math.cos(yaw) * 1.2, 0.92, gy + 1.5); }
    } else if (kind < 0.62) { // a fenced yard: fence or wall, a shed or garage, bins, maybe a tree
      const fh = P.fence === 0xe8e2d4 || r4 < 0.4 ? 1.7 : 1.3, fc = r4 < 0.4 ? pick(R, P.walls) : P.fence;
      { const [x, z] = L(0, -yd / 2); K.boxAt(x, gy, z, w, fh, 0.18, yaw, fc, 2, 0, 0.4); K.cast(x, z, w / 2, 0.09, yaw, 0, fh, 0.5, 0.3); }
      for (const sd of [-1, 1]) { const [x, z] = L(sd * (w / 2 - 0.09), 0); K.boxAt(x, gy, z, 0.18, fh, yd, yaw, fc, 2, 0, 0.4); K.cast(x, z, 0.09, yd / 2, yaw, 0, fh, 0.5, 0.3); }
      { const [x, z] = L(w / 2 - 1.6, -dep * 0 + yd / 2 - 0.6); K.put(LT.bins, x, gy, z, yaw + Math.PI, 1); }
      if (r2 < 0.5) { const [x, z] = L(-w / 2 + 0.7, yd / 2 - 1.2); K.put(LT.utility, x, gy, z, yaw + Math.PI / 2); }
      if (r1 < 0.55) { // a shed with a pent or gabled roof
        const sw = 2.6 + r3 * 1.4, sdp = 2.2 + r2, [x, z] = L(-w / 2 + sw / 2 + 0.6, -yd / 2 + sdp / 2 + 0.5);
        K.boxAt(x, gy, z, sw, 2.3, sdp, yaw, tint, 2, r3, 0.3); K.gableAt(x, gy + 2.3, z, sw, sdp, yaw, 0.7, pick(R, P.roofs), tint);
        K.cast(x, z, sw / 2, sdp / 2, yaw, 0, 2.7, 1.0, 0.45); K.solid(x, z, Math.max(sw, sdp) * 0.5, gy + 2.7);
      } else if (w > 7) { // a garage with its door to the back lane
        const [x, z] = L(r3 < 0.5 ? -w / 2 + 2 : w / 2 - 2, -yd / 2 + 3.4);
        K.boxAt(x, gy, z, 3.4, 2.7, 5.8, yaw, tint, 2, r3, 0.3); K.boxAt(x, gy + 2.7, z, 3.6, 0.2, 6.0, yaw, 0x4a4e56, 2, 0, 0);
        const [dx, dz] = L(r3 < 0.5 ? -w / 2 + 2 : w / 2 - 2, -yd / 2 + 0.38); K.boxAt(dx, gy, dz, 2.6, 2.2, 0.06, yaw, 0xd8d4cc, 2, 0, 0);
        K.cast(x, z, 1.7, 2.9, yaw, 0, 2.9, 1.0, 0.45); K.solid(x, z, 2.4, gy + 2.9);
      }
      if (r4 > 0.55 && yd > 7) { const [x, z] = L(w / 2 - 2.2, -yd / 2 + 2.4), ts = 0.65 + r1 * 0.3; K.put(K.tree, x, gy, z, r2 * 6, ts); K.cast(x, z, 1.9 * ts, 1.9 * ts, 0, 2 * ts, 5.2 * ts, 0.8, 0.4); K.solid(x, z, 0.5, gy + 4); }
    } else if (kind < 0.9) { // a garden: lawn, hedge round it, a tree
      K.boxAt(lx, gy + 0.02, lz, w - 0.6, 0.06, yd - 0.6, yaw, LAWN, 2, 0, 0.3);
      { const [x, z] = L(0, -yd / 2 + 0.45); K.boxAt(x, gy, z, w, 1.25, 0.9, yaw, HEDGE, 2, 0, 0.3); K.cast(x, z, w / 2, 0.45, yaw, 0, 1.25, 0.6, 0.35); }
      if (yd > 6.5) { const [x, z] = L((r1 - 0.5) * (w - 4), -yd / 2 + 3), ts = 0.7 + r2 * 0.4; K.put(K.tree, x, gy, z, r3 * 6, ts); K.cast(x, z, 1.9 * ts, 1.9 * ts, 0, 2 * ts, 5.2 * ts, 0.8, 0.4); K.solid(x, z, 0.5, gy + 4); }
    }
    K.detail(false); K.ground(NaN);
  }

  /** a house set back from the road out of town: (px, pz) the road point, (nx, nz) the side normal, (dx, dz) along the road */
  function house(R: () => number, px: number, pz: number, nx: number, nz: number, dx: number, dz: number, P: LotStyle) {
    const w = 7 + R() * 3.5, d = 7 + R() * 2.5, floors = R() < 0.55 ? 2 : 1, set = 7 + R() * 7, off = 9.6 + set + d / 2;
    const cx = px + nx * off, cz = pz + nz * off, fx = -nx, fz = -nz, ex = fz, ez = -fx, yaw = Math.atan2(fx, fz);
    const wall = pick(R, P.house), roof = pick(R, P.roofs), rise = 2 + R() * 1.3, seed = R(), r1 = R(), r2 = R(), r3 = R(), car = pick(R, PAINT);
    const gy = T.heightAt(cx, cz);
    if (!area(cx, cz, ex, ez, fx, fz, w + 6, d + 4, 3, gy, 1.6) || !K.free(cx, cz, Math.max(w, d) * 0.7)) return false;
    const h = floors * 3.0 + 0.4;
    K.ground(gy);
    K.boxAt(cx, gy, cz, w, h, d, yaw, wall, 4, seed, 1.8);
    K.gableAt(cx, gy + h, cz, w, d, yaw, rise, roof, wall);
    K.cast(cx, cz, w / 2, d / 2, yaw, 0, h + rise * 0.5, 2.0, 0.55);
    K.solid(cx - dx * w / 4, cz - dz * w / 4, Math.min(w / 2, d) * 0.6 + 0.4, gy + h); K.solid(cx + dx * w / 4, cz + dz * w / 4, Math.min(w / 2, d) * 0.6 + 0.4, gy + h);
    // the front garden: a low fence or a hedge along the front, a path, a drive with a car on some
    const gx = cx + fx * (d / 2 + set / 2), gz = cz + fz * (d / 2 + set / 2), fl = w + 5;
    K.detail(true);
    K.boxAt(gx, gy + 0.02, gz, fl, 0.05, set - 0.5, yaw, LAWN, 2, 0, 0.3);
    const ffx = cx + fx * (d / 2 + set - 0.3), ffz = cz + fz * (d / 2 + set - 0.3);
    if (r1 < 0.5) { K.boxAt(ffx + ex * 1.2, gy, ffz + ez * 1.2, fl - 2.4, 0.9, 0.08, yaw, P.fence, 2, 0, 0.3); K.cast(ffx, ffz, fl / 2, 0.05, yaw, 0, 0.9, 0.3, 0.2); }
    else { K.boxAt(ffx + ex * 1.2, gy, ffz + ez * 1.2, fl - 2.4, 1.1, 0.8, yaw, HEDGE, 2, 0, 0.3); K.cast(ffx, ffz, fl / 2, 0.4, yaw, 0, 1.1, 0.5, 0.3); }
    const dvx = cx + ex * (w / 2 + 1.6) + fx * (set / 2), dvz = cz + ez * (w / 2 + 1.6) + fz * (set / 2);
    K.boxAt(dvx, gy + 0.03, dvz, 3, 0.07, set + d, yaw, CONC, 2, 0, 0.3);
    if (r2 < 0.45) { K.put(K.car, dvx, gy + 0.1, dvz + 0, yaw + (r3 < 0.5 ? 0 : Math.PI), 1, car); K.cast(dvx, dvz, 0.9, 2.15, yaw, 0, 1.45, 1.0, 0.8); K.solid(dvx - Math.sin(yaw) * 1.2, dvz - Math.cos(yaw) * 1.2, 0.92, gy + 1.5); K.solid(dvx + Math.sin(yaw) * 1.2, dvz + Math.cos(yaw) * 1.2, 0.92, gy + 1.5); }
    K.detail(false);
    K.detail(true);
    { const [x, z] = [cx + ex * w * 0.28 - fx * d * 0.15, cz + ez * w * 0.28 - fz * d * 0.15]; K.boxAt(x, gy + h, z, 0.7, rise + 1.0, 0.7, yaw, 0x7a5a48, 2, 0, 0); }
    if (r3 > 0.35) { const tx = cx - ex * (w / 2 + 2.5) - fx * (d * 0.2), tz = cz - ez * (w / 2 + 2.5) - fz * (d * 0.2), ts = 0.85 + r1 * 0.4; K.put(K.tree, tx, T.heightAt(tx, tz), tz, r2 * 6, ts); K.cast(tx, tz, 1.9 * ts, 1.9 * ts, 0, 2 * ts, 5.2 * ts, 0.8, 0.4); K.solid(tx, tz, 0.5, gy + 4); }
    K.detail(false); K.ground(NaN);
    return true;
  }

  /** a fuel station beside the road: forecourt, canopy on posts with lights under it, pumps, a kiosk, a sign (no brand) */
  function fuel(R: () => number, at: (s: number) => { x: number; z: number; dx: number; dz: number }, s0: number, side: number) {
    const p = at(s0 + 15), nx = p.dz * side, nz = -p.dx * side, fx = -nx, fz = -nz, ex = fz, ez = -fx, yaw = Math.atan2(fx, fz);
    const O = (along: number, off: number) => [p.x + p.dx * along + nx * off, p.z + p.dz * along + nz * off];
    const [fcx, fcz] = O(0, ROAD_HALF + 11), gy = T.heightAt(fcx, fcz);
    if (!area(fcx, fcz, ex, ez, fx, fz, 34, 22, -ROAD_HALF + 4, gy, 1.2)) return false;
    // the forecourt must not reach any other road
    for (const [a, b] of [[-17, 25], [17, 25], [0, 33]]) { const [x, z] = O(a, b); const sm = T.sample(x, z); const own = Math.abs(p.dx) > Math.abs(p.dz) ? 'EW' : 'NS'; if ((own === 'EW' ? sm.eNS > 0 && sm.dNS < 12 : sm.eEW > 0 && sm.dEW < 12) || sm.h < WATER + 0.6) return false; }
    const accent = pick(R, [0x2f6f8f, 0xb5371f, 0x3d6a4a, 0xd9a441]);
    K.ground(gy);
    K.boxAt(fcx, gy + 0.02, fcz, 34, 0.1, 22, yaw, CONC, 2, 0, 0.5);
    const [ccx, ccz] = O(0, ROAD_HALF + 9.5);
    K.boxAt(ccx, gy + 4.9, ccz, 18, 0.7, 9, yaw, 0xeeeae2, 2, 0, 0); K.boxAt(ccx, gy + 5.0, ccz, 18.2, 0.42, 9.2, yaw, accent, 2, 0, 0);
    for (const a of [-5, 0, 5]) { const [x, z] = O(a, ROAD_HALF + 9.5); K.boxAt(x, gy + 4.83, z, 2.2, 0.08, 1.2, yaw, 0x8a7e6c, 3, 0, 0); K.glow(x, gy + 4.6, z, 2.6, 0xfff0d8, 0.55, 700); }
    for (const a of [-6.5, 6.5]) for (const b of [-2.5, 2.5]) { const [x, z] = O(a, ROAD_HALF + 9.5 + b); K.boxAt(x, gy, z, 0.35, 4.9, 0.35, yaw, 0xd8d4cc, 2, 0, 0.3); K.solid(x, z, 0.35, gy + 5); }
    K.cast(ccx, ccz, 9, 4.5, yaw, 4.9, 5.6, 0, 0);
    const [kx, kz] = O(4, ROAD_HALF + 19);
    K.boxAt(kx, gy, kz, 11, 3.6, 6, yaw, 0xe8e2d4, 0, R(), 0.5); K.boxAt(kx, gy + 3.45, kz, 11.4, 0.55, 6.4, yaw, accent, 2, 0, 0);
    K.cast(kx, kz, 5.5, 3, yaw, 0, 4, 1.8, 0.5); K.solid(kx - p.dx * 2.7, kz - p.dz * 2.7, 3.3, gy + 4); K.solid(kx + p.dx * 2.7, kz + p.dz * 2.7, 3.3, gy + 4);
    const [sx, sz] = O(-15, ROAD_HALF + 3.4);
    K.boxAt(sx, gy, sz, 0.3, 5.5, 0.3, yaw, 0x5a5e64, 2, 0, 0.3); K.boxAt(sx, gy + 5.2, sz, 2.4, 2.6, 0.35, yaw, accent, 2, 0, 0); K.boxAt(sx, gy + 6.9, sz, 2.2, 0.5, 0.4, yaw, 0xa89a82, 3, 0, 0); K.solid(sx, sz, 0.4, gy + 8);
    K.glow(sx, gy + 7, sz, 2.2, 0xfff0d8, 0.35, 900);
    K.detail(true);
    for (const a of [-3.2, 3.2]) { const [x, z] = O(a, ROAD_HALF + 9.5); K.put(LT.pump, x, gy + 0.08, z, yaw + Math.PI / 2, 1, accent); }
    { const [x, z] = O(-9, ROAD_HALF + 20); K.put(LT.bins, x, gy + 0.08, z, yaw); }
    K.detail(false);
    K.ground(NaN);
    return true;
  }

  /** around a town's arms: back lots are written per building by structures.ts; this is the edge of town */
  function* outskirts(R: () => number, armAt: (s: number) => { x: number; z: number; dx: number; dz: number }, len: number, P: LotStyle, station: number): Generator<void, void, void> {
    for (const side of [-1, 1]) {
      let s = len + 14 + R() * 10;
      if (station === side) s += 40;
      const end = len + 110 + R() * 90;
      while (s < end) {
        const p = armAt(s), nx = p.dz * side, nz = -p.dx * side;
        const fall = (s - len) / (end - len);
        if (R() < 0.9 - fall * 0.55) house(R, p.x, p.z, nx, nz, p.dx, p.dz, P);
        s += 19 + R() * 14 + fall * 22;
        yield;
      }
    }
  }

  /** extra harbour pieces round a pier (dock as in places.ts) */
  function* dockExtras(R: () => number, d: { x: number; z: number; yaw: number; len: number }, wallHex: number): Generator<void, void, void> {
    const dx = Math.sin(d.yaw), dz = Math.cos(d.yaw), ax = dz, az = -dx, L = d.len;
    const U = (u: number, v: number) => [d.x + dx * u + ax * v, d.z + dz * u + az * v];
    // a warehouse inland, door to the water
    for (const v of [13, -16, 20]) {
      const [x, z] = U(-24, v), y = T.heightAt(x, z);
      if (!area(x, z, ax, az, dx, dz, 21, 13, 3, y, 2.2) || !K.free(x, z, 7)) continue;
      K.ground(y);
      K.boxAt(x, y, z, 20, 7, 12, d.yaw, pick(R, [0xa8a49c, 0x8f9a9c, 0xb5583e, 0xc9c2b4]), 2, R(), 1.5);
      K.gableAt(x, y + 7, z, 20, 12, d.yaw, 1.8, 0x5a5e64, 0xa8a49c);
      const [ddx, ddz] = U(-24 + 6.03, v); K.boxAt(ddx, y, ddz, 6.5, 5.2, 0.12, d.yaw, 0x3a3d42, 2, 0, 0.3);
      K.cast(x, z, 10, 6, d.yaw, 0, 7.9, 2.5, 0.6); K.solid(x - ax * 5, z - az * 5, 6.5, y + 8.5); K.solid(x + ax * 5, z + az * 5, 6.5, y + 8.5);
      K.detail(true);
      for (let k = 0; k < 3; k++) { const [px, pz] = U(-16.5 - k * 0.2, v - 6 + k * 3.2); K.put(LT.pallets, px, T.heightAt(px, pz), pz, d.yaw + R() * 0.4); }
      K.detail(false);
      K.ground(NaN);
      break;
    }
    yield; K.detail(false);
    // the harbour office: two floors, lit windows, by the root of the pier
    for (const v of [-11, 11]) {
      const [x, z] = U(-6, v), y = T.heightAt(x, z);
      if (!area(x, z, ax, az, dx, dz, 7, 6, 3, y, 1.4) || !K.free(x, z, 4)) continue;
      K.ground(y);
      K.boxAt(x, y, z, 6.5, 6.4, 5.5, d.yaw, wallHex, 4, R(), 1.2); K.boxAt(x, y + 6.25, z, 6.9, 0.5, 5.9, d.yaw, 0x5a5e64, 2, 0, 0);
      K.cast(x, z, 3.25, 2.75, d.yaw, 0, 6.8, 1.6, 0.55); K.solid(x, z, 4, y + 7);
      K.ground(NaN);
      break;
    }
    yield;
    K.detail(true);
    // fenders down both sides of the pier, rope coils by the bollards, light masts on the quay
    for (let u = 3; u <= L; u += 6) for (const sd of [-1.78, 1.78]) { const [x, z] = U(u, sd); K.put(LT.fender, x, WATER - 0.3, z, 0); }
    for (let u = 8; u <= L; u += 14) { const [x, z] = U(u, 1.0); K.put(LT.coil, x, WATER + 1.15, z, R() * 3); }
    for (const [u, v] of [[-4, 7], [-16, -9], [-18, 9]]) {
      const [x, z] = U(u, v), y = T.heightAt(x, z);
      if (y < WATER + 0.4 || !K.free(x, z, 0.8)) continue;
      { const sm = T.sample(x, z); if ((sm.eEW > 0 && sm.dEW < ROAD_HALF + 2) || (sm.eNS > 0 && sm.dNS < ROAD_HALF + 2)) continue; } // never on a road
      K.put(LT.mast, x, y, z, d.yaw + Math.PI / 2); K.solid(x, z, 0.3, y + 9);
      for (const s of [-1.2, 1.2]) K.glow(x + dx * s, y + 8.55, z + dz * s, 2.2, LAMP, 0.6, 1100);
    }
    K.detail(false);
    // the pier's own lamps (structures.ts puts them at u = 10, 30, 50, on the -v side)
    for (let u = 10; u <= L; u += 20) { const yawL = d.yaw; const [x, z] = U(u, -1.4); K.glow(x + Math.cos(yawL) * 1.25, WATER + 1.15 + 5.85, z - Math.sin(yawL) * 1.25, 1.7, LAMP, 0.6, 900); }
  }

  /** extra airfield pieces: apron and markings, a terminal, a fuel truck, a second windsock, a fence line, light halos */
  function* stripExtras(R: () => number, st: Strip): Generator<void, void, void> {
    const yaw = Math.atan2(st.dx, st.dz), ax = st.dz, az = -st.dx, y = st.level;
    const U = (u: number, v: number) => [st.x + st.dx * u + ax * v, st.z + st.dz * u + az * v];
    // halos on the runway edge, threshold and approach lights (positions as in structures.ts)
    for (let u = -st.hl; u <= st.hl + 0.1; u += 30) for (const s of [-1, 1]) { const [x, z] = U(u, s * (RUN_PAVE + 0.6)); K.glow(x, y + 0.35, z, 1.1, 0xfff0d0, 0.5, 1500); }
    for (const e of [-1, 1]) {
      for (let v = -12; v <= 12; v += 6) { const [x, z] = U(e * (st.hl + 4), v); K.glow(x, y + 0.35, z, 1.2, 0x60ff90, 0.45, 1500); }
      for (let v = -12; v <= 12; v += 8) { const [x, z] = U(e * (st.hl + 6), v); K.glow(x, y + 0.35, z, 1.2, 0xff4030, 0.45, 1500); }
    }
    yield; K.detail(false);
    // the apron in front of the hangars (structures.ts: hangars at v = RUN_HW + 11, u = -0.3 hl and 34 m on)
    const u0 = -st.hl * 0.3 - 26, u1 = -st.hl * 0.3 + 52, um = (u0 + u1) / 2, vm = (RUN_PAVE + 1.5 + RUN_HW - 0.5) / 2, vw = RUN_HW - 0.5 - RUN_PAVE - 1.5;
    { const [x, z] = U(um, vm); K.boxAt(x, y + 0.02, z, vw, 0.08, u1 - u0, yaw, 0x8f8d86, 2, 0, 0.4); }
    K.detail(true);
    { const [x, z] = U(um, vm + 1); K.boxAt(x, y + 0.105, z, 0.25, 0.01, u1 - u0 - 4, yaw, 0xd9a441, 2, 0, 0); }
    for (const uc of [-st.hl * 0.3, -st.hl * 0.3 + 34]) { const [x, z] = U(uc, vm + vw / 4 + 1); K.boxAt(x, y + 0.105, z, vw / 2 - 1, 0.01, 0.25, yaw, 0xd9a441, 2, 0, 0); }
    for (let k = 0; k < 3; k++) { const [x, z] = U(u0 + 6 + k * 9, vm - 2); K.boxAt(x, y + 0.105, z, 3.2, 0.01, 0.22, yaw, 0xe8e2d4, 2, 0, 0); }
    K.detail(false);
    yield; K.detail(false);
    // a small terminal by the tower (tower at v = RUN_HW + 8, u = 0.15 hl)
    { const [x, z] = U(st.hl * 0.15 - 13, RUN_HW + 9), gy = T.heightAt(x, z);
      if (K.free(x, z, 6) && clear(x, z, 3)) { K.ground(gy); K.boxAt(x, gy, z, 7, 4, 13, yaw, 0xe8e2d4, 0, R(), 1); K.boxAt(x, gy + 3.85, z, 7.5, 0.5, 13.5, yaw, 0x4a4e56, 2, 0, 0); K.cast(x, z, 3.5, 6.5, yaw, 0, 4.3, 1.8, 0.5); K.solid(x - st.dx * 3.2, z - st.dz * 3.2, 4, gy + 4.4); K.solid(x + st.dx * 3.2, z + st.dz * 3.2, 4, gy + 4.4); K.ground(NaN); } }
    // a second windsock at the far end
    { const [x, z] = U(st.hl * 0.6, -(RUN_PAVE + 9)); K.put(K.sock, x, y, z, yaw + 0.7); }
    K.detail(true);
    // a fuel truck by the tanks (tanks at tower + d * 14..19.5, v + 6)
    { const [x, z] = U(st.hl * 0.15 + 26, RUN_HW + 12); K.put(LT.truck, x, y, z, yaw + 0.3); K.cast(x, z, 1.1, 3.5, yaw + 0.3, 0, 3.0, 1.0, 0.7); K.solid(x, z, 2.5, y + 3); }
    // a fence line along both sides, posts every 15 m and two rails, broken where a road crosses
    for (const sd of [-1, 1]) {
      const v = sd * (RUN_HW + (sd > 0 ? 34 : 24));
      for (let u = -st.hl - 10, n = 0; u < st.hl + 10; u += 15) {
        if (++n % 6 === 0) { yield; K.detail(true); } // (another site may have run meanwhile)
        const [x, z] = U(u + 7.5, v), gy = T.heightAt(x, z);
        if (!clear(x, z, 4) || Math.abs(gy - y) > 3) continue;
        const [px, pz] = U(u, v);
        K.boxAt(px, T.heightAt(px, pz), pz, 0.12, 1.9, 0.12, yaw, 0x8a8f94, 2, 0, 0.3);
        K.boxAt(x, gy + 0.9, z, 0.05, 0.05, 15, yaw, 0x9aa0a4, 2, 0, 0); K.boxAt(x, gy + 1.75, z, 0.05, 0.05, 15, yaw, 0x9aa0a4, 2, 0, 0);
      }
      yield; K.detail(true);
    }
    K.detail(false);
  }

  return { backLot, outskirts, fuel, dockExtras, stripExtras, clear };
}
