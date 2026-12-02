// The city: an endless metropolis at dusk. createWorld(scene, opts) -> World (see src/core/contract.ts).
//   layout.ts    the plan, CPU + TSL: land, hills, the coast, avenues, highways, streets, cell types, density
//   blocks.ts    what stands on each block (buildings, plant, signs, lamps, trees, traffic lights, parked cars), colliders
//   places.ts    districts, docks, airports, hill tops, landmarks; the spawn
//   ground.ts    the ground grids and their road paint, lamp light pools, water, the dusk sky, sun, fog
//   facade.ts    the one box material every building and sign is drawn with
//   props-geo.ts street trees and parked cars
//   stream.ts    which blocks are drawn round the vehicle, in four instanced pools
//   crowd.ts     people on the pavements (crowd-geo.ts: the figure and its pose on the GPU)
// The wild world (src/world) is still there: ?world=wild.
import * as THREE from 'three/webgpu';
import type { World, WorldOptions, Biome, Place, PlaceKind, Collider } from '../core/contract';
import { makeCity, WATER, HW, G, RUN_HW, RUN_HL, Cell } from './layout';
import { makeBlocks, LF, FLF } from './blocks';
import { makeCityPlaces } from './places';
import { createCityGround } from './ground';
import { createStream } from './stream';
import { createGlowLayer } from '../world/light-glow';
import { createMood } from './mood';
import { createCrowd } from './crowd';
import { createPolice } from './police';
import { createTraffic } from './traffic';
import { createRouter } from './route';
import { createRivals } from './rivals';
import { createRain } from './rain';

const BUDGET = { stream: 0.4, backlog: 1.5, catchUp: 2.0 };

export function createWorld(scene: THREE.Scene, opts: WorldOptions): World {
  const group = new THREE.Group(); group.name = 'world'; scene.add(group);
  const low = !!opts.low;
  const L = makeCity(opts.seed);
  const places = makeCityPlaces(L);
  const blocks = makeBlocks(L, { features: places.features, clearAt: places.clearAt });
  const mood = createMood();
  const ground = createCityGround(group, scene, L, { low, rf: low ? 1450 : 2300, mood });
  const glows = createGlowLayer(group, low ? 1600 : 2400);
  glows.strength.value = 1;
  const stream = createStream(group, L, blocks, glows, { low, lights: mood.U.lights });

  const R = { x: L.roads(0, 0).x, z: L.roads(0, 0).z, cx: 0, cz: 0, ex: 0, ez: 0, cell: Cell.NORMAL };
  const runway = (x: number, z: number) => {
    if (R.cell !== Cell.AIR_L && R.cell !== Cell.AIR_R) return false;
    const xr = R.cell === Cell.AIR_L ? (R.x.i + 1) * G : R.x.i * G, zr = (R.z.i + 0.5) * G;
    return Math.abs(z - zr) < RUN_HW && Math.abs(x - xr) < RUN_HL;
  };
  const onRoad = (x: number, z: number) => {
    L.roads(x, z, R);
    return (R.ex > 0 && Math.abs(R.x.d) < HW[R.cx]) || (R.ez > 0 && Math.abs(R.z.d) < HW[R.cz]) || runway(x, z);
  };
  const biomeAt = (x: number, z: number): Biome => { const C = L.fC(x, z); return C < 0.05 ? 'coast' : L.fA(x, z, C) > 0.45 ? 'forest' : 'grassland'; };

  // ---- the map: water by depth, roads by class, blocks by how built-up they are; nothing allocated
  const mix3 = (a: number, b: number, k: number) => {
    const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * k), g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * k), bl = (a & 255) + (((b & 255) - (a & 255)) * k);
    return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
  };
  function mapColor(x: number, z: number, pad = 0) {
    const h = L.height(x, z);
    if (h < WATER) return mix3(0x2f5f78, 0x173448, Math.min(1, -h / 14));
    L.roads(x, z, R);
    if (R.ex > 0 && Math.abs(R.x.d) < HW[R.cx] + pad) return R.cx === 2 ? 0xf0b85a : R.cx === 1 ? 0xf2efe6 : 0xd9d6cf;
    if (R.ez > 0 && Math.abs(R.z.d) < HW[R.cz] + pad) return R.cz === 2 ? 0xf0b85a : R.cz === 1 ? 0xf2efe6 : 0xd9d6cf;
    if (R.cell === Cell.AIR_L || R.cell === Cell.AIR_R) return runway(x, z) ? 0x5a5c60 : 0x7d9460;
    if (R.cell === Cell.PARK) return 0x5f8a4a;
    if (R.cell === Cell.STADIUM) return 0x8a8a90;
    const D = L.density(x, z), I = L.fI(x, z);
    let c = mix3(0x9aa486, 0x6b6870, Math.min(1, Math.max(0, (D - 0.15) / 0.6)));
    if (I > 0.5 && D < 0.62) c = mix3(c, 0x8a7f70, 0.5);
    return c;
  }

  // ---- solids: from the block generator (deterministic, streamed or not); reused objects
  const pool: Collider[] = Array.from({ length: 512 }, () => ({ x: 0, z: 0, r: 0, top: 0, hx: 0, hz: 0, bot: 0 })), outS: Collider[] = [];
  function solidsNear(x: number, z: number, r: number): Collider[] {
    let n = 0;
    blocks.each(x, z, r, d => {
      const f = d.col;
      for (let k = 0; k < d.nCol && n < pool.length; k++) {
        const o = k * LF, cx = f[o], cz = f[o + 1], hx = f[o + 2], hz = f[o + 3];
        const box = hx >= 0, rr = box ? Math.hypot(hx, hz) : hz;
        if ((cx - x) ** 2 + (cz - z) ** 2 > (r + rr) ** 2) continue;
        const c = pool[n++]; c.x = cx; c.z = cz; c.r = rr; c.top = f[o + 4]; c.bot = f[o + 5] || undefined;
        if (box) { c.hx = hx; c.hz = hz; } else { c.hx = undefined; c.hz = undefined; }
      }
    });
    outS.length = n; for (let i = 0; i < n; i++) outS[i] = pool[i];
    return outS;
  }
  function topAt(x: number, z: number, r: number) {
    let t = Math.max(L.height(x, z), WATER);
    blocks.each(x, z, r, d => {
      if (d.top <= t) return;
      const f = d.col;
      for (let k = 0; k < d.nCol; k++) {
        const o = k * LF, top = f[o + 4]; if (top <= t) continue;
        const hx = f[o + 2], ex = hx >= 0 ? Math.max(0, Math.abs(f[o] - x) - hx) : 0, ez = hx >= 0 ? Math.max(0, Math.abs(f[o + 1] - z) - f[o + 3]) : 0;
        const dd = hx >= 0 ? Math.hypot(ex, ez) : Math.max(0, Math.hypot(f[o] - x, f[o + 1] - z) - f[o + 3]);
        if (dd <= r) t = top;
      }
    });
    return t;
  }

  /** the viaduct's deck and ramps: the highest floor at (x, z) no more than STEP above y (what stands at y drives up onto
   *  it; what is well below passes underneath). The + side block of a highway holds the floors of both its sides */
  const STEP = 1.2;
  function floorAt(x: number, z: number, y: number) {
    let best = -Infinity;
    blocks.each(x, z, 16, d => {
      const f = d.floor;
      for (let k = 0; k < d.nFloor; k++) {
        const o = k * FLF;
        if (x < f[o] || x > f[o + 2] || z < f[o + 1] || z > f[o + 3]) continue;
        const a = f[o + 4] > 0.5 ? z : x, t = (a - f[o + 5]) / (f[o + 6] - f[o + 5]), h = f[o + 7] + (f[o + 8] - f[o + 7]) * t;
        if (h <= y + STEP && h > best) best = h;
      }
    });
    return best;
  }
  // people: something solid at a point below a height (what a person knocked flying bounces off)
  const solidAt = (x: number, z: number, y: number) => {
    let hit = false;
    blocks.each(x, z, 1, d => {
      if (hit || d.top < y) return;
      const f = d.col;
      for (let k = 0; k < d.nCol && !hit; k++) {
        const o = k * LF, hx = f[o + 2];
        if (f[o + 4] < y || (f[o + 5] && y < f[o + 5])) continue;
        hit = hx >= 0 ? Math.abs(f[o] - x) < hx && Math.abs(f[o + 1] - z) < f[o + 3] : (f[o] - x) ** 2 + (f[o + 1] - z) ** 2 < f[o + 3] ** 2;
      }
    });
    return hit;
  };
  // (?nocrowd: without people, to measure what they cost)
  const crowd = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nocrowd') ? undefined : createCrowd(group, L, { low, solid: solidAt });
  const police = createPolice(group, L, { low, solid: solidAt, topAt: (x, z, r) => topAt(x, z, r), lights: () => mood.cur.lights });
  const router = createRouter(L);
  const rain = createRain(group, low);
  // eslint-disable-next-line prefer-const
  let traffic: ReturnType<typeof createTraffic> | undefined;
  const rivals = createRivals(group, { route: router.route, height: L.height, traffic: () => traffic?.movers ?? [] });
  // (?notraffic: without the cars on the streets, to measure what they cost)
  traffic = typeof location !== 'undefined' && new URLSearchParams(location.search).has('notraffic') ? undefined
    : createTraffic(group, L, { low, police, lights: () => mood.cur.lights, people: crowd ? () => (crowd as unknown as { people: never[] }).people : undefined, extra: rivals.movers });

  let time = 0, warmed = false;
  const stats = { skip: 0, frames: 0, props: 0, places: 0, sites: 0, all: 0, maxProps: 0, maxPlaces: 0, maxSites: 0 };
  const world: World = {
    seed: opts.seed, group, sun: ground.sun, sunDir: ground.sunDir, WATER,
    heightAt: L.height,
    depthAt: (x, z) => WATER - L.height(x, z),
    onRoad, biomeAt, mapColor, solidsNear, topAt, floorAt,
    nearestRoad: (x, z) => L.nearestRoad(x, z),
    placesNear: (x: number, z: number, radius: number, kind?: PlaceKind): Place[] => places.placesNear(x, z, radius, kind),
    prepare: (x, z, radius, budget) => places.prepare(x, z, radius, budget),
    areaName: (x, z) => places.areaName(x, z),
    update(focus, dt, warm = false) {
      time += dt;
      ground.update(focus, dt);
      glows.strength.value = 0.15 + 0.85 * mood.cur.lights;
      rain.set(mood.weather.rain);
      if (stats.skip) return;
      const t0 = performance.now();
      // more time while the near ring waits, or after a long jump (fast travel) has queued a lot
      const b = warm ? 1e9 : stream.urgent() ? BUDGET.catchUp : stream.pending() > 150 ? BUDGET.backlog : BUDGET.stream;
      const used = stream.update(focus.x, focus.z, focus.y, b, warm);
      if (warm !== warmed) { warmed = warm; stream.warm(warm); }
      glows.warm(warm);
      const st = stats; st.frames++; st.props += used; st.all += performance.now() - t0; st.maxProps = Math.max(st.maxProps, used);
    },
    bakeEnv: (r, sc) => ground.bakeEnv(r, sc),
    spawn: () => places.spawn(),
    crowd, police, traffic, rivals, route: router.route,
    get weather() { return mood.weather; },
    jumpsNear(x: number, z: number, r: number) {
      const out: Array<{ x: number; z: number; dx: number; dz: number; id: string }> = [];
      for (let ci = Math.floor((x - r) / G); ci <= Math.floor((x + r) / G); ci++) for (let cj = Math.floor((z - r) / G); cj <= Math.floor((z + r) / G); cj++) {
        const j = L.jumpAt(ci, cj); if (j && !blocks.landmarkOf(ci, cj) && Math.hypot(j.x - x, j.z - z) < r) out.push({ ...j, id: `${ci},${cj}` });
      }
      return out;
    },
    tokensNear(x: number, z: number, r: number) {
      const out: Array<{ x: number; z: number; id: string }> = [];
      for (let ci = Math.floor((x - r) / G); ci <= Math.floor((x + r) / G); ci++) for (let cj = Math.floor((z - r) / G); cj <= Math.floor((z + r) / G); cj++) {
        const t = L.tokenAt(ci, cj); if (t && Math.hypot(t.x - x, t.z - z) < r) out.push({ ...t, id: `${ci},${cj}` });
      }
      return out;
    },
    shopsNear(x: number, z: number, r: number) {
      const out: Array<{ x: number; z: number }> = [];
      for (let ci = Math.floor((x - r) / G); ci <= Math.floor((x + r) / G); ci++) for (let cj = Math.floor((z - r) / G); cj <= Math.floor((z + r) / G); cj++) { const s = L.shopAt(ci, cj); if (s && Math.hypot(s.x - x, s.z - z) < r) out.push(s); }
      return out;
    },
  };
  void time;
  Object.defineProperty(world, 'stats', { value: stats, enumerable: false });
  Object.defineProperty(world, 'dev', { value: { L, blocks, places, ground, stream, glows, mood }, enumerable: false });
  return world;
}
