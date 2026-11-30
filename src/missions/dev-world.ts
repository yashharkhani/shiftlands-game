// A small fake World that satisfies the contract, for testing missions on their own.
// Rolling ground, lakes every 6 km, a road grid every 400 m, and places from a hash (towns, docks on lake shores, airstrips, peaks, landmarks).
import * as THREE from 'three/webgpu';
import type { Biome, Collider, Place, PlaceKind, RoadHit, World } from '../core/contract';

function h32(a: number, b: number, c = 0): number {
  let h = Math.imul(a | 0, 0x9E3779B1) ^ Math.imul(b | 0, 0x85EBCA6B) ^ Math.imul(c | 0, 0xC2B2AE35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15; return h >>> 0;
}
const u = (a: number, b: number, c = 0) => h32(a, b, c) / 4294967296;
const SYL = ['va', 'ren', 'os', 'kol', 'tel', 'lin', 'mar', 'dun', 'ash', 'bro', 'fen', 'gal', 'hol', 'ir', 'jor', 'kes', 'lum', 'nor', 'pel', 'quin', 'rav', 'sol', 'tur', 'wyn'];
function nameOf(a: number, b: number): string { const n = 2 + (h32(a, b, 9) % 2); let s = ''; for (let i = 0; i < n; i++) s += SYL[h32(a, b, 20 + i) % SYL.length]; return s[0].toUpperCase() + s.slice(1); }

const GRID = 400, LAKE = 6000, LAKE_R = 1100, CELL = 800;

export function createDevWorld(scene: THREE.Scene, seed = 1234, drawn = false): World {
  const WATER = 0;
  const lakeCenter = (i: number, j: number) => ({ x: (i + 0.5) * LAKE + (u(seed, i, j * 3 + 1) - 0.5) * 2000, z: (j + 0.5) * LAKE + (u(seed, j, i * 3 + 2) - 0.5) * 2000 });
  function heightAt(x: number, z: number): number {
    let h = 14 + 10 * Math.sin(x * 0.0021 + 1.3) * Math.cos(z * 0.0017) + 6 * Math.sin(x * 0.011 + z * 0.007) + 3 * Math.sin(z * 0.023 - x * 0.013) + 40 * Math.max(0, Math.sin(x * 0.00055 + 2) * Math.sin(z * 0.0006 + 1) - 0.4);
    const i0 = Math.floor(x / LAKE), j0 = Math.floor(z / LAKE);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) {
      const c = lakeCenter(i, j), d = Math.hypot(x - c.x, z - c.z);
      if (d < LAKE_R * 1.6) { const t = Math.max(0, 1 - d / (LAKE_R * 1.6)); h -= (h + 18) * Math.pow(t, 0.55) * Math.min(1, t * 2.2); }
    }
    return h;
  }
  const places = new Map<string, Place>(); const cellCache = new Map<string, Place[]>();
  function cellPlaces(i: number, j: number): Place[] {
    const key = i + ',' + j; let r = cellCache.get(key); if (r) return r; r = [];
    const roll = u(seed, i, j * 7 + 100);
    if (roll < 0.7) {
      const x = (i + 0.2 + 0.6 * u(seed, i, j * 5 + 1)) * CELL, z = (j + 0.2 + 0.6 * u(seed, j, i * 5 + 2)) * CELL;
      let kind: PlaceKind = 'town'; const k = u(seed, i * 3 + 1, j * 3 + 2);
      if (k > 0.9) kind = 'airstrip'; else if (k > 0.8) kind = 'peak'; else if (k > 0.7) kind = 'landmark';
      if (heightAt(x, z) > 1.5) {
        const p: Place = { id: `${kind}-${i}_${j}`, kind, name: nameOf(i, j), x, z, r: kind === 'town' ? 140 : kind === 'airstrip' ? 90 : kind === 'peak' ? 80 : 60, yaw: (h32(i, j, 4) % 4) * Math.PI / 2 };
        if (kind === 'town') { const nx = Math.round(x / GRID) * GRID, nz = Math.round(z / GRID) * GRID; p.x = nx + 40; p.z = nz + 40; }
        r.push(p);
      }
    }
    cellCache.set(key, r); if (cellCache.size > 4000) cellCache.clear(); return r;
  }
  const lakeDocks = (i: number, j: number): Place[] => {
    const c = lakeCenter(i, j), out: Place[] = [];
    for (let k = 0; k < 2; k++) {
      const a = u(seed, i * 11 + k, j * 13 + 5) * 6.283, d = LAKE_R * 1.05;
      let x = c.x + Math.sin(a) * d, z = c.z + Math.cos(a) * d; // walk in until just on the shore
      for (let s = 0; s < 40 && heightAt(x, z) < 0.5; s++) { x -= Math.sin(a) * 15; z -= Math.cos(a) * 15; }
      for (let s = 0; s < 40 && heightAt(x, z) > 0.3; s++) { x += Math.sin(a) * 10; z += Math.cos(a) * 10; }
      out.push({ id: `dock-${i}_${j}_${k}`, kind: 'dock', name: nameOf(i * 5 + k, j * 7), x, z, r: 40, yaw: a + Math.PI });
    }
    return out;
  };
  function placesNear(x: number, z: number, radius: number, kind?: PlaceKind): Place[] {
    const out: Place[] = [], r2 = radius * radius;
    const i0 = Math.floor((x - radius) / CELL), i1 = Math.floor((x + radius) / CELL), j0 = Math.floor((z - radius) / CELL), j1 = Math.floor((z + radius) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const p of cellPlaces(i, j)) if ((!kind || p.kind === kind) && (p.x - x) ** 2 + (p.z - z) ** 2 <= r2) out.push(p);
    if (!kind || kind === 'dock') {
      const a0 = Math.floor((x - radius) / LAKE) - 1, a1 = Math.floor((x + radius) / LAKE) + 1, b0 = Math.floor((z - radius) / LAKE) - 1, b1 = Math.floor((z + radius) / LAKE) + 1;
      for (let i = a0; i <= a1; i++) for (let j = b0; j <= b1; j++) {
        const k = `d${i},${j}`; let ds = cellCache.get(k); if (!ds) { ds = lakeDocks(i, j); cellCache.set(k, ds); }
        for (const p of ds) if ((p.x - x) ** 2 + (p.z - z) ** 2 <= r2) out.push(p);
      }
    }
    out.sort((a, b) => (a.x - x) ** 2 + (a.z - z) ** 2 - ((b.x - x) ** 2 + (b.z - z) ** 2));
    for (const p of out) places.set(p.id, p);
    return out;
  }
  function nearestRoad(x: number, z: number): RoadHit {
    const gx = Math.round(x / GRID) * GRID, gz = Math.round(z / GRID) * GRID, dx = Math.abs(x - gx), dz = Math.abs(z - gz);
    return dx <= dz ? { dist: dx, x: gx, z, yaw: 0 } : { dist: dz, x, z: gz, yaw: Math.PI / 2 };
  }
  const sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize(), sun = new THREE.DirectionalLight(0xffffff, 2), group = new THREE.Group();
  scene.add(group);
  // optional ground so the test page has something to look at
  let base: Float32Array | null = null;
  let mesh: THREE.Mesh | null = null, fx = 1e9, fz = 1e9;
  if (drawn) {
    const N = 120, S = 60, geo = new THREE.PlaneGeometry(N * S, N * S, N, N).rotateX(-Math.PI / 2);
    base = Float32Array.from(geo.attributes.position.array as ArrayLike<number>);
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
    mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true })); mesh.frustumCulled = false; group.add(mesh);
    const wm = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2b6f93, transparent: true, opacity: 0.8 })); wm.position.y = WATER; wm.name = 'water'; group.add(wm);
  }
  const world: World = {
    seed, group, sun, sunDir, WATER,
    heightAt, depthAt: (x, z) => WATER - heightAt(x, z),
    onRoad: (x, z) => nearestRoad(x, z).dist < 6,
    biomeAt: (): Biome => 'grassland',
    nearestRoad, placesNear, prepare: () => true,
    solidsNear: (): Collider[] => [],
    mapColor: (x, z) => (heightAt(x, z) < WATER ? 0x2b6f93 : nearestRoad(x, z).dist < 6 ? 0x555555 : 0x5d8a46),
    update(focus) {
      if (!mesh || Math.hypot(focus.x - fx, focus.z - fz) < 200) return;
      fx = focus.x; fz = focus.z; const pos = mesh.geometry.attributes.position, col = mesh.geometry.attributes.color;
      const cx = Math.round(fx / 60) * 60, cz = Math.round(fz / 60) * 60;
      for (let i = 0; i < pos.count; i++) {
        const x = cx + base![i * 3], z = cz + base![i * 3 + 2];
        const h = heightAt(x, z); pos.setXYZ(i, x, Math.max(h, -3), z);
        const road = nearestRoad(x, z).dist < 7;
        const t = Math.min(1, Math.max(0, h / 60)); const r = road ? 0.25 : 0.3 + 0.3 * t, g = road ? 0.25 : 0.5 + 0.1 * t, b = road ? 0.27 : 0.25 + 0.3 * t;
        col.setXYZ(i, h < WATER ? 0.1 : r, h < WATER ? 0.25 : g, h < WATER ? 0.35 : b);
      }
      pos.needsUpdate = true; col.needsUpdate = true;
    },
    bakeEnv() {},
    spawn: () => ({ x: 40, z: 0, yaw: 0 }),
  };
  return world;
}
