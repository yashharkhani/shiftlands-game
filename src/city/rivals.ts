// Rivals: three cars racing the player round a race mission's gates, by road (the GPS's way from gate to gate, route.ts).
// Each follows that way on the right of its centre line, at its own pace, slowing for corners (how far the way turns in
// the next stretch), keeping off the traffic ahead (it slows behind a car and swings out past it), a little faster when
// well behind the player and a little slower when well ahead (so a race stays a race). They can be knocked about
// (movers for the crash module). Built from the parked cars' bodies, in racing colours.
import * as THREE from 'three/webgpu';
import { carGeometry, carMaterial } from './props-geo';
import { CAR_TYPES } from './car-shapes';
import type { PlayerState, Mover, Rivals } from '../core/contract';

const TAU = Math.PI * 2;
const wrap = (a: number) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const PAINT = [0xd8231f, 0x1e5fd8, 0x1a9a4a];
const KIND = [0, 1, 0]; // saloon, hatchback, saloon
const VTOP = 34, LANE = 2.6;

interface Rival { on: boolean; x: number; y: number; z: number; yaw: number; speed: number; d: number; i: number; skill: number; out: number; kx: number; kz: number; ks: number; stun: number; done: boolean; doneT: number; ox: number; oz: number; px: number; pz: number }
export interface RivalsOpts {
  route(x0: number, z0: number, yaw: number, x1: number, z1: number): number[] | null;
  height(x: number, z: number): number;
  /** the traffic, to keep off */
  traffic?: () => readonly Mover[];
}
export function createRivals(group: THREE.Group, o: RivalsOpts): Rivals {
  const N = 3, rivals: Rival[] = Array.from({ length: N }, () => ({ on: false, x: 0, y: 0, z: 0, yaw: 0, speed: 0, d: 0, i: 0, skill: 1, out: 0, kx: 0, kz: 0, ks: 0, stun: 0, done: false, doneT: 0, ox: 0, oz: 0, px: 0, pz: 0 }));
  const geo = carGeometry(true), cP = new Float32Array(N * 4), cM = new Float32Array(N * 4);
  const cPa = new THREE.InstancedBufferAttribute(cP, 4), cMa = new THREE.InstancedBufferAttribute(cM, 4);
  cPa.setUsage(THREE.DynamicDrawUsage); cMa.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('cP', cPa); geo.setAttribute('cM', cMa); geo.instanceCount = 0;
  const mesh = new THREE.Mesh(geo, carMaterial({ hi: true })); mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = 'rivals';
  group.add(mesh);
  let ax = 0, az = 0;
  // the way: points x, z, ... and the distance along it at each
  let pts: number[] = [], cum: number[] = [], total = 0, pD = 0, pI = 0;
  const state = { on: false, total: N + 1, place: 1, finished: 0, units: [] as Array<{ x: number; z: number }> };
  /** the point `d` along the way (and the direction there) */
  function at(d: number, out: number[]) {
    d = clamp(d, 0, total);
    let k = 0; while (k + 2 < cum.length && cum[k + 1] < d) k++;
    const l = cum[k + 1] - cum[k] || 1, f = (d - cum[k]) / l, x0 = pts[k * 2], z0 = pts[k * 2 + 1], x1 = pts[k * 2 + 2], z1 = pts[k * 2 + 3];
    out[0] = x0 + (x1 - x0) * f; out[1] = z0 + (z1 - z0) * f; out[2] = (x1 - x0) / l; out[3] = (z1 - z0) / l; return k;
  }
  /** how far along the way a point is: the nearest point on the segments near `hint` */
  function along(x: number, z: number, hint: number, wide = false): { d: number; i: number } {
    let best = 0, bd = Infinity, bi = hint;
    for (let k = wide ? 0 : Math.max(0, hint - 6); k < (wide ? cum.length - 1 : Math.min(cum.length - 1, hint + 12)); k++) {
      const x0 = pts[k * 2], z0 = pts[k * 2 + 1], dx = pts[k * 2 + 2] - x0, dz = pts[k * 2 + 3] - z0, l2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - x0) * dx + (z - z0) * dz) / l2, 0, 1), d = (x0 + dx * t - x) ** 2 + (z0 + dz * t - z) ** 2;
      if (d < bd) { bd = d; best = cum[k] + t * Math.sqrt(l2); bi = k; }
    }
    if (!wide && bd > 25 * 25) return along(x, z, hint, true); // (far from where it was: anywhere along the way)
    return { d: best, i: bi };
  }
  const A = [0, 0, 0, 0], B = [0, 0, 0, 0];
  const me = { on: false, x: 0, z: 0, vx: 0, vz: 0 };
  const movers: Mover[] = rivals.map(r => ({ x: 0, z: 0, yaw: 0, hx: 0.95, hz: 2.35, vx: 0, vz: 0, m: 1.3, on: false,
    hit(dvx: number, dvz: number, spin: number) { r.kx += dvx; r.kz += dvz; r.ks += spin; r.stun = Math.max(r.stun, Math.min(2.5, 0.5 + Math.hypot(dvx, dvz) * 0.25)); } }));

  const api: Rivals = {
    movers, state,
    start(gates, x, z, yaw) {
      // the way: from the start to each gate in turn, by road
      pts = [x, z]; let fx = x, fz = z, fy = yaw;
      for (const g of gates) {
        const r = o.route(fx, fz, fy, g.x, g.z);
        const seg = r ?? [fx, fz, g.x, g.z];
        for (let k = 2; k < seg.length; k += 2) if (Math.hypot(seg[k] - pts[pts.length - 2], seg[k + 1] - pts[pts.length - 1]) > 0.5) pts.push(seg[k], seg[k + 1]);
        fy = Math.atan2(g.x - fx, g.z - fz); fx = g.x; fz = g.z;
      }
      cum = [0]; for (let k = 2; k < pts.length; k += 2) cum.push(cum[cum.length - 1] + Math.hypot(pts[k] - pts[k - 2], pts[k + 1] - pts[k - 1]));
      total = cum[cum.length - 1]; pD = 0; pI = 0;
      // on the grid: side by side with the player (one row behind); each starts at its place on the way, eased onto it
      const sx = Math.sin(yaw), sz = Math.cos(yaw), rx = -sz, rz = sx; // (rx, rz): to the right
      const grid = [[3.4, 0], [-3.4, 0], [3.4, -6.5]];
      rivals.forEach((r, i) => {
        const gx = x + rx * grid[i][0] + sx * grid[i][1], gz = z + rz * grid[i][0] + sz * grid[i][1];
        Object.assign(r, { on: true, x: gx, z: gz, yaw, speed: 0, d: Math.max(0, along(gx, gz, 0).d), i: 0, skill: 0.93 + i * 0.035 + Math.random() * 0.03, out: 0, kx: 0, kz: 0, ks: 0, stun: 0, done: false, doneT: 0, px: 0, pz: 0 });
        at(r.d, A); const off = LANE; r.ox = gx - (A[0] - A[3] * off); r.oz = gz - (A[1] + A[2] * off);
        r.y = o.height(r.x, r.z);
      });
      state.on = true; state.finished = 0; state.place = 1;
    },
    stop() { for (const r of rivals) r.on = false; state.on = false; state.units.length = 0; geo.instanceCount = 0; for (const m of movers) m.on = false; },
    update(dt, p) {
      if (!state.on) return;
      if (dt > 0) {
        const pa = along(p.x, p.z, pI); pD = pa.d; pI = pa.i;
        const traffic = o.traffic?.() ?? [];
        // (the player is in the way like any other car: slowed behind, passed)
        me.on = !p.busy && p.form !== 'jet' && p.alt < 3; me.x = p.x; me.z = p.z; me.vx = Math.sin(p.yaw) * p.speed; me.vz = Math.cos(p.yaw) * p.speed;
        for (const r of rivals) {
          if (!r.on) continue;
          if (!r.done && r.d >= total - 6) { r.done = true; r.doneT = 0; state.finished++; }
          // how hard to go: the way's turn over the next stretch sets the corner speed; a rubber band to the player
          at(r.d, A); at(r.d + 12 + r.speed * 0.8, B);
          const turn = Math.abs(Math.atan2(A[2] * B[3] - A[3] * B[2], A[2] * B[2] + A[3] * B[3]));
          const gap = r.d - pD, band = gap > 120 ? 0.82 : gap > 60 ? 0.92 : gap < -90 ? 1.14 : gap < -40 ? 1.06 : 1;
          let want = r.done ? 0 : Math.min(VTOP * r.skill * band, 12 + (VTOP - 12) * Math.max(0, 1 - turn / 1.4));
          if (r.stun > 0) { r.stun -= dt; want = 0; }
          // what is ahead in its lane (traffic, the player, the other rivals): slow behind it, swing out past it
          const fx = A[2], fz = A[3]; let blocked = false;
          for (const m of [...traffic, ...movers, me]) {
            if (!m.on || m === movers[rivals.indexOf(r)]) continue;
            const dx = m.x - r.x, dz = m.z - r.z, al = dx * fx + dz * fz; if (al <= 0 || al > 30) continue;
            const lt = dx * -fz + dz * fx; // (how far to its right: once swung out, what it passes is off to the side)
            if (Math.abs(lt) > 2.1) continue;
            blocked = true; const gp = al - 4.8, vo = Math.max(0, m.vx * fx + m.vz * fz);
            want = Math.min(want, gp < 1.5 ? vo * 0.4 : vo + gp * 0.9);
          }
          r.out = clamp(r.out + (blocked ? 1.1 : -0.45) * dt, 0, 1);
          r.speed += clamp(want - r.speed, -12 * dt, 7 * dt); if (r.speed < 0) r.speed = 0;
          // along the way: its place on it moves on by its speed; it is drawn on the way smoothed over the corners (the
          // middle of points 6 m either side), on the right of it, swung out to pass, with a knock's push on top
          r.d = Math.min(total, r.d + r.speed * dt);
          at(r.d - 6, A); const ax0 = A[0], az0 = A[1]; at(r.d + 6, A); const ax1 = A[0], az1 = A[1]; at(r.d, A);
          const cx = (ax0 + A[0] + ax1) / 3, cz = (az0 + A[1] + az1) / 3, hx = ax1 - ax0, hz = az1 - az0, hl = Math.hypot(hx, hz) || 1, ux = hx / hl, uz = hz / hl;
          const off = LANE - r.out * 3.1, tx = cx - uz * off, tz = cz + ux * off;
          const kd = Math.exp(-2.4 * dt); r.kx *= kd; r.kz *= kd; r.ks *= Math.exp(-3 * dt);
          r.ox *= Math.exp(-1.6 * dt); r.oz *= Math.exp(-1.6 * dt); // (from the grid onto the way, eased)
          r.px += r.kx * dt; r.pz += r.kz * dt; r.px *= Math.exp(-1.2 * dt); r.pz *= Math.exp(-1.2 * dt);
          const nx = tx + r.ox + r.px, nz = tz + r.oz + r.pz;
          if (Math.hypot(nx - r.x, nz - r.z) > 0.02) r.yaw = wrap(r.yaw + clamp(wrap(Math.atan2(nx - r.x, nz - r.z) - r.yaw), -6 * dt, 6 * dt) + r.ks * dt);
          r.x = nx; r.z = nz; r.y = o.height(r.x, r.z);
        }
        // the player's place: one more for every rival further along (or over the line already)
        state.place = 1 + rivals.filter(r => r.on && (r.done || r.d > pD)).length;
      }
      // ---- to the GPU, the movers, the maps
      if (Math.abs(p.x - ax) > 2048 || Math.abs(p.z - az) > 2048) { ax = Math.round(p.x / 1024) * 1024; az = Math.round(p.z / 1024) * 1024; mesh.position.set(ax, 0, az); }
      let n = 0; state.units.length = 0;
      rivals.forEach((r, i) => {
        const m = movers[i]; m.on = r.on; if (!r.on) return;
        m.x = r.x; m.z = r.z; m.yaw = r.yaw; m.vx = Math.sin(r.yaw) * r.speed + r.kx; m.vz = Math.cos(r.yaw) * r.speed + r.kz; m.hx = CAR_TYPES[KIND[i]].W / 2; m.hz = CAR_TYPES[KIND[i]].L / 2;
        const k = n++; cP[k * 4] = r.x - ax; cP[k * 4 + 1] = r.y; cP[k * 4 + 2] = r.z - az; cP[k * 4 + 3] = r.yaw;
        cM[k * 4] = PAINT[i]; cM[k * 4 + 1] = KIND[i]; cM[k * 4 + 2] = 0; cM[k * 4 + 3] = 0;
        state.units.push({ x: r.x, z: r.z });
      });
      geo.instanceCount = n;
      for (const a of [cPa, cMa]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, n) * 4); a.needsUpdate = true; }
    },
  };
  Object.defineProperty(api, 'list', { value: rivals, enumerable: false }); // (tests)
  return api;
}
