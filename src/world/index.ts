// The infinite procedural world: createWorld(scene, opts) -> World (see src/core/contract.ts).
//   terrain.ts    the height function (CPU + TSL), roads, towns, airstrips
//   ground.ts     the camera-following grids, the ground shader (crops, the far forest canopy), water, sky, sun, fog
//   cover.ts      where wild trees stand (CPU + TSL): props place them, the ground raises the far canopy from the same fields
//   fields.ts     farmland (CPU + TSL): fields, crops, which field edges have hedges
//   places.ts     named places from hashes: towns, docks, airstrips, peaks, landmarks
//   structures.ts town and landmark meshes, built into a few reusable slots over several frames
//   props.ts      trees, bushes, rocks, hedges, ferns, logs, roadside things in fixed instanced pools, streamed per chunk
//   town-lots.ts  back lots, outskirts houses, fuel stations, harbour and airfield extras (written into the site meshes)
//   light-shade.ts sun shadows and contact darkening for sites, rasterised once into a small texture (no shadow map)
//   light-glow.ts  halos round lamps and runway lights, one draw
import * as THREE from 'three/webgpu';
import type { World, WorldOptions, Biome, RoadHit, Place, PlaceKind, Collider } from '../core/contract';
import { makeTerrain, WATER, GRID, ROAD_HALF } from './terrain';
import { createGround, sunDirection } from './ground';
import { createShade } from './light-shade';
import { createGlowLayer } from './light-glow';
import { makePlaces } from './places';
import { createStructures } from './structures';
import { createProps } from './props';
import { makeFields } from './fields';

/** generation budget per frame (ms): normally small; more when the near ground is still missing things; never above 3 */
const BUDGET = { props: 0.25, places: 0.15, sites: 0.25, catchUp: 1.5 };

export function createWorld(scene: THREE.Scene, opts: WorldOptions): World {
  const group = new THREE.Group(); group.name = 'world'; scene.add(group);
  const low = !!opts.low;
  const T = makeTerrain(opts.seed);
  const shade = createShade(sunDirection());
  const fields = makeFields(opts.seed);
  const ground = createGround(group, scene, T, { low, shade, fields });
  const places = makePlaces(T, opts.seed);
  const glows = createGlowLayer(group);
  const sites = createStructures(group, T, { low, shade, glows });
  const props = createProps(group, T, { low, fields });

  const W = { c: 0, g: 0, f: 0, d: 0, a: 0, C: 0, M: 0, A: 0 };
  const biomeAt = (x: number, z: number): Biome => {
    T.weights(x, z, W);
    let best: Biome = 'grassland', v = W.g;
    if (W.f > v) { v = W.f; best = 'forest'; } if (W.d > v) { v = W.d; best = 'desert'; } if (W.a > v) { v = W.a; best = 'alpine'; } if (W.c > v) best = 'coast';
    return best;
  };

  // ---- the nearest point on a road that exists, and the heading along it
  function foot(isNS: boolean, i: number, x: number, z: number, out: { d: number; x: number; z: number; yaw: number; ok: boolean }) {
    // Newton on the squared distance from (x, z) to the line, parametrised by z (N-S) or x (E-W)
    let t = isNS ? z : x;
    const along = isNS ? z : x, across = isNS ? x : z, f = isNS ? T.lineX : T.lineZ, fd = isNS ? T.lineXd : T.lineZd;
    for (let n = 0; n < 5; n++) {
      const X = f(i, t), Xp = fd(i, t), Xpp = (fd(i, t + 0.5) - fd(i, t - 0.5));
      const g = (X - across) * Xp + (t - along), gp = Xp * Xp + (X - across) * Xpp + 1;
      t -= g / gp;
    }
    const X = f(i, t), px = isNS ? X : t, pz = isNS ? t : X;
    // which stretch of the line holds the foot, and does it exist
    const j0 = Math.floor(t / GRID), g2 = isNS ? T.lineZ : T.lineX;
    const a = g2(j0, X), b = g2(j0 + 1, X), seg = t < a ? j0 - 1 : t >= b ? j0 + 1 : j0;
    out.ok = (isNS ? T.edgeNS(i, seg) : T.edgeEW(seg, i)) > 0;
    out.d = Math.hypot(px - x, pz - z); out.x = px; out.z = pz;
    out.yaw = isNS ? Math.atan2(fd(i, t), 1) : Math.atan2(1, fd(i, t));
    return out;
  }
  const F = { d: 0, x: 0, z: 0, yaw: 0, ok: false };
  function nearestRoad(x: number, z: number): RoadHit {
    let best: RoadHit = { dist: Infinity, x, z, yaw: 0 };
    const i0 = Math.floor(x / GRID), j0 = Math.floor(z / GRID);
    for (let k = 1; k <= 40; k++) {
      for (let i = i0 - k; i <= i0 + k + 1; i++) {
        if (k > 1 && i > i0 - k && i < i0 + k + 1) continue;
        if (foot(true, i, x, z, F).ok && F.d < best.dist) best = { dist: F.d, x: F.x, z: F.z, yaw: F.yaw };
      }
      for (let j = j0 - k; j <= j0 + k + 1; j++) {
        if (k > 1 && j > j0 - k && j < j0 + k + 1) continue;
        if (foot(false, j, x, z, F).ok && F.d < best.dist) best = { dist: F.d, x: F.x, z: F.z, yaw: F.yaw };
      }
      if (best.dist < (k - 0.5) * GRID - 200) break; // nothing further out can be nearer
    }
    if (best.dist === Infinity) best.dist = 1e9;
    return best;
  }

  // ---- flat map colours; nothing allocated
  const mix3 = (a: number, b: number, k: number) => {
    const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * k), g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * k), bl = (a & 255) + (((b & 255) - (a & 255)) * k);
    return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
  };
  function mapColor(x: number, z: number, pad = 0) {
    const s = T.sample(x, z, false), h = s.h, w = s.w; // natural height: a causeway shows as road over water
    if (h < WATER) return mix3(0x93b4bd, 0x3a5d70, Math.min(1, -h / 28));
    const alp = h > 290 ? 0xeeeeea : h > 150 ? 0x9a948a : 0x8c9a62, coast = h < 2 ? 0xdccfa5 : 0xa8b27a;
    const r = 0x9b * w.g + 0x5f * w.f + 0xd8 * w.d + ((alp >> 16) & 255) * w.a + ((coast >> 16) & 255) * w.c;
    const g = 0xa6 * w.g + 0x7c * w.f + 0xb9 * w.d + ((alp >> 8) & 255) * w.a + ((coast >> 8) & 255) * w.c;
    const b = 0x64 * w.g + 0x47 * w.f + 0x8a * w.d + (alp & 255) * w.a + (coast & 255) * w.c;
    const shade = 0.92 + Math.min(h, 300) / 300 * 0.12;
    let c = (Math.min(255, Math.round(r * shade)) << 16) | (Math.min(255, Math.round(g * shade)) << 8) | Math.min(255, Math.round(b * shade));
    if (s.town > 0.25) c = mix3(c, 0x77716a, 0.65);
    if (s.air > 0.6) c = mix3(c, 0x8f9a70, 0.5);
    if (s.onRunway || (s.eEW > 0 && s.dEW < ROAD_HALF + 1.5 + pad) || (s.eNS > 0 && s.dNS < ROAD_HALF + 1.5 + pad)) c = 0xf1ede2;
    return c;
  }

  // ---- solids: reused objects (the array is overwritten by the next call)
  const solidPool: Collider[] = Array.from({ length: 256 }, () => ({ x: 0, z: 0, r: 0, top: 0 })), solidOut: Collider[] = [];
  function solidsNear(x: number, z: number, r: number): Collider[] {
    let n = sites.solids(x, z, r, solidPool, 0);
    n = props.solids(x, z, r, solidPool, n);
    solidOut.length = n; for (let i = 0; i < n; i++) solidOut[i] = solidPool[i];
    return solidOut;
  }

  let time = 0, warmed = false;
  /** where update() spends its time (ms, summed since the last reset); for the test page */
  const stats = { skip: 0, frames: 0, props: 0, places: 0, sites: 0, all: 0, maxProps: 0, maxPlaces: 0, maxSites: 0 };
  const world: World = {
    seed: opts.seed, group, sun: ground.sun, sunDir: ground.sunDir, WATER,
    heightAt: T.heightAt,
    depthAt: (x, z) => WATER - T.heightAt(x, z),
    onRoad: (x, z) => { const s = T.sample(x, z); return (s.eEW > 0 && s.dEW < ROAD_HALF) || (s.eNS > 0 && s.dNS < ROAD_HALF) || s.onRunway; },
    biomeAt, nearestRoad, solidsNear, mapColor,
    placesNear: (x: number, z: number, radius: number, kind?: PlaceKind): Place[] => places.placesNear(x, z, radius, kind),
    prepare: (x: number, z: number, radius: number, budget: number) => places.prepare(x, z, radius, budget),
    update(focus, dt, warm = false) {
      time += dt;
      ground.update(focus);
      // generation: props first (what is near the wheels), then towns and landmarks
      const behind = props.urgent();
      const pb = warm ? 1e9 : behind ? BUDGET.catchUp : BUDGET.props;
      const t0 = performance.now();
      if (stats.skip) return;
      const used = props.update(focus.x, focus.z, pb, warm);
      const pw = warm ? 0 : places.work(Math.max(0.05, Math.min(BUDGET.places, 2.6 - used)));
      const sb = warm ? 1e9 : Math.max(0.08, Math.min(BUDGET.sites, 2.7 - used - pw));
      const su = sites.update(focus.x, focus.z, places.sitesNear, sb, warm);
      sites.animate(time);
      // sun shadows: rasterise what changed, a little a frame (nothing at all once every tile is done)
      const hb = warm ? 1e9 : shade.busy() ? Math.max(0.05, Math.min(0.15, 2.9 - used - pw - su)) : 0;
      shade.update(focus.x, focus.z, hb);
      const st = stats; st.frames++; st.props += used; st.places += pw; st.sites += su; st.all += performance.now() - t0;
      st.maxProps = Math.max(st.maxProps, used); st.maxPlaces = Math.max(st.maxPlaces, pw); st.maxSites = Math.max(st.maxSites, su);
      // warm-up: every pool and the facade shader draw at least once
      if (warm) { props.warmDummies(true); sites.warmDummy(focus.x, focus.y, focus.z); if (sites.rotors.count === 0) sites.rotors.count = 1; }
      glows.warm(warm);
      if (warm !== warmed) { warmed = warm; for (const s of sites.slots) s.mesh.frustumCulled = !warm; }
    },
    bakeEnv: (r, sc) => ground.bakeEnv(r, sc),
    spawn: () => places.spawn(),
  };
  Object.defineProperty(world, 'stats', { value: stats, enumerable: false });
  Object.defineProperty(world, 'dev', { value: { ground, T, sites, shade, props, glows, fields }, enumerable: false });
  return world;
}
