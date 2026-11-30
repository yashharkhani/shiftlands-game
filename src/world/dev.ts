// world-test.html: the world on its own, with a free camera. Test hooks for scripts/shot.mjs in window.__m.
//   set({ x, z, alt, yaw, pitch, step, warm, markers, map })   x/z/alt/yaw/pitch place the camera alt metres above the surface
//   info() draw calls, triangles and what is live; travel({ speed, frames, alt, yaw }) times straight-line travel
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, instanceIndex, storage } from 'three/tsl';
import { createWorld } from '../core/world-pick';
import { makeTerrain } from './terrain';
import { dbg } from './ground';

const q = new URLSearchParams(location.search);
// other agents' files can break the dev server's overlay into this page; keep it out of the screenshots
new MutationObserver(() => document.querySelectorAll('vite-error-overlay').forEach(e => e.remove())).observe(document.documentElement, { childList: true, subtree: true });
const low = q.has('low');
const ts = q.has('ts'); // GPU timestamp queries (WebGPU): gpuTime() reads them
const renderer = new THREE.WebGPURenderer({ antialias: !low, forceWebGL: q.has('webgl'), trackTimestamp: ts } as any);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = +(q.get('exp') ?? 0.4);
renderer.shadowMap.enabled = true;
if (!q.has('lowp')) renderer.highPrecision = true;
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.35, 60000);
const t0 = performance.now();
const world = createWorld(scene, { seed: +(q.get('seed') ?? 1234), low });
const tCreate = performance.now() - t0;
world.bakeEnv(renderer, scene);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

// ---- free camera
const cam = { x: +(q.get('x') ?? 0), z: +(q.get('z') ?? 0), alt: +(q.get('alt') ?? 30), yaw: +(q.get('yaw') ?? 0), pitch: +(q.get('pitch') ?? -0.15) };
if (!q.has('x')) { const s = world.spawn(); cam.x = s.x; cam.z = s.z; cam.yaw = s.yaw; }
const surface = (x: number, z: number) => Math.max(world.heightAt(x, z), world.WATER);
const focus = new THREE.Vector3();
function place() {
  const y = surface(cam.x, cam.z) + cam.alt;
  camera.position.set(cam.x, y, cam.z);
  const cp = Math.cos(cam.pitch);
  camera.lookAt(cam.x + Math.sin(cam.yaw) * cp, y + Math.sin(cam.pitch), cam.z + Math.cos(cam.yaw) * cp);
  focus.set(cam.x, y, cam.z);
}
place();
const keys = new Set<string>();
addEventListener('keydown', e => keys.add(e.code)); addEventListener('keyup', e => keys.delete(e.code));
let drag = false, lx = 0, ly = 0;
addEventListener('pointerdown', e => { drag = true; lx = e.clientX; ly = e.clientY; });
addEventListener('pointerup', () => { drag = false; });
addEventListener('pointermove', e => { if (!drag) return; cam.yaw -= (e.clientX - lx) * 0.004; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch - (e.clientY - ly) * 0.004)); lx = e.clientX; ly = e.clientY; });

// ---- markers: small poles stood on the CPU height, to check it against what is drawn
const markers = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.25, 6, 6).translate(0, 3, 0), new THREE.MeshBasicMaterial({ color: 0xff2040, fog: false }), 400);
markers.count = 0; markers.frustumCulled = false; scene.add(markers);
function putMarkers(n: number, r: number) {
  const m = new THREE.Matrix4(); let k = 0;
  for (let i = 0; i < n; i++) { const a = i * 2.39996, d = r * Math.sqrt((i + 0.5) / n), x = cam.x + Math.cos(a) * d, z = cam.z + Math.sin(a) * d; m.makeTranslation(x, world.heightAt(x, z), z); markers.setMatrixAt(k++, m); }
  markers.count = k; markers.instanceMatrix.needsUpdate = true;
}

// ---- a map painted with mapColor
function paintMap(size: number, mpp: number) {
  const cv = document.getElementById('map') as HTMLCanvasElement; cv.width = cv.height = size; cv.style.display = 'block';
  const ctx = cv.getContext('2d')!, img = ctx.createImageData(size, size), t = performance.now();
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const c = world.mapColor(cam.x + (i - size / 2) * mpp, cam.z + (j - size / 2) * mpp), o = (j * size + i) * 4;
    img.data[o] = c >> 16; img.data[o + 1] = (c >> 8) & 255; img.data[o + 2] = c & 255; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { ms: performance.now() - t, calls: size * size };
}

// ---- loop
let warm = +(q.get('warm') ?? 6), ready = false, last = performance.now(), fps = 60, upd = 0;
const hud = document.getElementById('hud')!;
let hudT = 0;
const loop = (now: number) => {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
  const sp = (keys.has('ShiftLeft') ? 400 : 60) * dt, fx = Math.sin(cam.yaw), fz = Math.cos(cam.yaw);
  if (keys.has('KeyW')) { cam.x += fx * sp; cam.z += fz * sp; } if (keys.has('KeyS')) { cam.x -= fx * sp; cam.z -= fz * sp; }
  if (keys.has('KeyA')) { cam.x += fz * sp; cam.z -= fx * sp; } if (keys.has('KeyD')) { cam.x -= fz * sp; cam.z += fx * sp; }
  if (keys.has('KeyE')) cam.alt += sp; if (keys.has('KeyQ')) cam.alt = Math.max(1.5, cam.alt - sp);
  place();
  const a = performance.now(); world.update(focus, dt, warm > 0); upd += (performance.now() - a - upd) * 0.1;
  if (warm > 0) { warm--; if (warm === 0) { const dev = (renderer as any).backend?.device; (dev ? dev.queue.onSubmittedWorkDone() : Promise.resolve()).then(() => requestAnimationFrame(() => requestAnimationFrame(() => { ready = true; }))); } }
  renderer.render(scene, camera); lastInfo = { calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles };
  if (ts) { // GPU ms per frame: a resolve covers every frame since the one before it
    gpu.frames++;
    if (!gpu.busy) { gpu.busy = true; const n = gpu.frames; gpu.frames = 0; (renderer as any).resolveTimestampsAsync('render').then((v: number) => { gpu.busy = false; if (v && v > 0 && n > 0 && gpu.on) { gpu.sum += v; gpu.n += n; gpu.all.push(v / n); } }, () => { gpu.busy = false; }); }
  }
  if (now - hudT > 250) {
    hudT = now; const i = renderer.info.render;
    hud.textContent = `${fps.toFixed(0)} fps  update ${upd.toFixed(2)} ms  calls ${i.drawCalls}  tris ${i.triangles}\n${cam.x.toFixed(0)}, ${cam.z.toFixed(0)}  alt ${cam.alt.toFixed(0)}  h ${world.heightAt(cam.x, cam.z).toFixed(1)}  ${world.biomeAt(cam.x, cam.z)}${world.onRoad(cam.x, cam.z) ? '  road' : ''}`;
  }
};
renderer.setAnimationLoop(loop);

let lastInfo = { calls: 0, tris: 0 };
const gpu = { frames: 0, busy: false, on: false, all: [] as number[], sum: 0, n: 0 };
/** GPU ms per frame, frame by frame: render one, wait for its timestamps, repeat (the animation loop is paused meanwhile) */
async function gpuBench(o: { frames?: number; hide?: string } = {}) {
  if (!ts) return null;
  renderer.setAnimationLoop(null);
  const saved = world.group.children.map(c => c.visible);
  if (o.hide) { const r = new RegExp(o.hide); world.group.children.forEach(c => { if (r.test(c.name || c.type)) c.visible = false; }); }
  const v: number[] = [];
  for (let f = 0; f < (o.frames ?? 40) + 3; f++) {
    (renderer.info as any).frame++; renderer.render(scene, camera);
    const t = await (renderer as any).resolveTimestampsAsync('render');
    if (f >= 3 && t > 0) v.push(t);
  }
  world.group.children.forEach((c, i) => { c.visible = saved[i]; });
  renderer.setAnimationLoop(loop); last = performance.now();
  v.sort((a, b) => a - b);
  return { n: v.length, min: +v[0].toFixed(2), p25: +v[Math.floor(v.length / 4)].toFixed(2), median: +v[v.length >> 1].toFixed(2), calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles };
}
/** GPU time per frame (ms) over a window, from timestamp queries; optional parts hidden meanwhile */
async function gpuTime(o: { ms?: number; hide?: string } = {}) {
  const saved = world.group.children.map(c => c.visible);
  if (o.hide) { const r = new RegExp(o.hide); world.group.children.forEach(c => { if (r.test(c.name || c.type)) c.visible = false; }); }
  await new Promise(r => setTimeout(r, 400));
  gpu.all.length = 0; gpu.sum = 0; gpu.n = 0; gpu.on = true;
  await new Promise(r => setTimeout(r, o.ms ?? 3000));
  gpu.on = false;
  world.group.children.forEach((c, i) => { c.visible = saved[i]; });
  const v = [...gpu.all].sort((a, b) => a - b), mean = v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
  return { frames: gpu.n, ms: +(gpu.sum / Math.max(1, gpu.n)).toFixed(2), resolves: v.length, p10: +(v[Math.floor(v.length * 0.1)] ?? 0).toFixed(2), mean: +mean.toFixed(2), median: +(v[v.length >> 1] ?? 0).toFixed(2), min: +(v[0] ?? 0).toFixed(2), calls: lastInfo.calls, tris: lastInfo.tris };
}
function info() {
  const i = lastInfo, mem = renderer.info.memory;
  let inst = 0, meshes = 0; world.group.traverse(o => { if ((o as any).isInstancedMesh && o.visible) inst += (o as THREE.InstancedMesh).count; if ((o as any).isMesh && o.visible) meshes++; });
  const parts: Record<string, number> = {};
  world.group.traverse(o => { const m = o as THREE.Mesh; if (!m.isMesh || !m.visible) return; const g = m.geometry, n = (g.index ? Math.min(g.index.count, g.drawRange.count) : g.attributes.position.count) / 3; parts[m.name || m.type] = Math.round(n * ((m as any).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1)); });
  return { parts, calls: i.calls, tris: i.tris, geometries: mem.geometries, textures: mem.textures, instances: inst, meshes, create: +tCreate.toFixed(1), x: Math.round(cam.x), z: Math.round(cam.z) };
}

/** straight-line travel: per frame one world.update and one render; times both */
async function travel(o: { speed: number; frames: number; alt?: number; yaw?: number; raf?: boolean }) {
  const yaw = o.yaw ?? cam.yaw, alt = o.alt ?? cam.alt, dt = 1 / 60, ups: number[] = [], rends: number[] = [], gaps: number[] = [];
  let prev = performance.now();
  const start = info(), ws = (world as any).stats; for (const k in ws) if (k !== 'skip') ws[k] = 0;
  renderer.setAnimationLoop(null);
  for (let f = 0; f < o.frames; f++) {
    cam.x += Math.sin(yaw) * o.speed * dt; cam.z += Math.cos(yaw) * o.speed * dt; cam.yaw = yaw; cam.alt = alt; place();
    const a = performance.now(); world.update(focus, dt, false); const b = performance.now(); renderer.render(scene, camera); const c = performance.now(); lastInfo = { calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles };
    ups.push(b - a); rends.push(c - b);
    if (o.raf !== false) await new Promise(r => requestAnimationFrame(r));
    const now = performance.now(); gaps.push(now - prev); prev = now;
  }
  const end = info();
  renderer.setAnimationLoop(loop); last = performance.now();
  const st = (v: number[]) => { const s = [...v].sort((p, q2) => p - q2); return { mean: +(v.reduce((p, q2) => p + q2, 0) / v.length).toFixed(3), p99: +s[Math.floor(s.length * 0.99)].toFixed(2), max: +s[s.length - 1].toFixed(2) }; };
  const parts = { props: +(ws.props / ws.frames).toFixed(3), places: +(ws.places / ws.frames).toFixed(3), sites: +(ws.sites / ws.frames).toFixed(3), maxProps: +ws.maxProps.toFixed(2), maxPlaces: +ws.maxPlaces.toFixed(2), maxSites: +ws.maxSites.toFixed(2) };
  return { parts, km: +(o.speed * o.frames / 60 / 1000).toFixed(2), update: st(ups), render: st(rends), frame: st(gaps), over30: rends.map((r, i) => r + ups[i]).filter(v => v > 30).length, start, end };
}

/** search outward from (x, z) for a point where the biome is the given one (and, for 'coast', near the water) */
function find(kind: string, x0 = cam.x, z0 = cam.z, step = 600, max = 120000) {
  for (let r = 0; r <= max; r += step) {
    const n = Math.max(1, Math.round((Math.PI * 2 * r) / step));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, x = x0 + Math.cos(a) * r, z = z0 + Math.sin(a) * r;
      if (world.biomeAt(x, z) !== kind) continue;
      const h = world.heightAt(x, z);
      if (kind === 'coast' && !(h > 0.5 && h < 4)) continue;
      if (kind === 'alpine' && h < 250) continue;
      if (kind !== 'coast' && h < 3) continue;
      return { x: Math.round(x), z: Math.round(z), h: +h.toFixed(1) };
    }
  }
  return null;
}

/** CPU heightAt against the TSL height function run on the GPU (a compute pass), at n points round each centre */
async function gpuCheck(centres: number[][], n = 4000, spread = 3000) {
  const T = makeTerrain(world.seed), N = centres.length * n, pts = new Float32Array(N * 2);
  let k = 0; const rnd = (() => { let a = 7; return () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; }; })();
  for (const [cx, cz] of centres) for (let i = 0; i < n; i++) {
    let x = cx + (rnd() - 0.5) * spread, z = cz + (rnd() - 0.5) * spread;
    if (i % 3 === 0) { const s = T.sample(x, z); x = s.XN + (rnd() - 0.5) * 24; } // a third of them on or beside a N-S road
    pts[k++] = x; pts[k++] = z;
  }
  const inA = new THREE.StorageBufferAttribute(pts, 2), outA = new THREE.StorageBufferAttribute(new Float32Array(N), 1);
  const inN = storage(inA, 'vec2', N), outN = storage(outA, 'float', N);
  const comp = (Fn(() => { outN.element(instanceIndex).assign(T.heightNode(inN.element(instanceIndex))); }) as any)().compute(N);
  await (renderer as any).computeAsync(comp);
  const gpu = new Float32Array(await (renderer as any).getArrayBufferAsync(outA));
  return centres.map(([cx, cz], c) => {
    let max = 0, sum = 0, over5 = 0, over20 = 0, road = 0, town = 0, air = 0, worst = [0, 0];
    for (let i = c * n; i < (c + 1) * n; i++) {
      const s = T.sample(pts[i * 2], pts[i * 2 + 1]), d = Math.abs(s.h - gpu[i]);
      if (s.road > 0.5) road++; if (s.town > 0.1) town++; if (s.air > 0.1) air++;
      sum += d; if (d > 0.05) over5++; if (d > 0.2) over20++; if (d > max) { max = d; worst = [pts[i * 2], pts[i * 2 + 1]]; }
    }
    return { centre: [cx, cz], n, max: +max.toFixed(4), mean: +(sum / n).toFixed(5), over5cm: over5, over20cm: over20, onRoad: road, inTown: town, onStrip: air, worst };
  });
}

/** a road crossing water: walk E-W lines near (x0, z0) looking for an existing stretch over deep natural ground */
function findCauseway(x0 = 0, z0 = 0, rows = 40) {
  const T = makeTerrain(world.seed), G = 720;
  for (let r = 0; r < rows; r++) for (const sg of [1, -1]) {
    const j = Math.floor(z0 / G) + sg * r;
    for (let x = x0 - 30000; x < x0 + 30000; x += 25) {
      const z = T.lineZ(j, x), s = T.sample(x, z);
      if (s.eEW > 0 && s.hn < -4 && s.h > 0) return { x: Math.round(x), z: Math.round(z), yaw: Math.atan2(1, T.lineZd(j, x)), hn: +s.hn.toFixed(1), h: +s.h.toFixed(2) };
    }
  }
  return null;
}

(window as any).__m = {
  world, renderer, scene, camera, cam, info, travel, gpuTime, gpuBench, putMarkers, paintMap, find, gpuCheck, findCauseway,
  get ready() { return ready; },
  set(o: any) {
    for (const k of ['x', 'z', 'alt', 'yaw', 'pitch'] as const) if (o[k] !== undefined) cam[k] = o[k];
    if (o.look) { // [x, z, distance, altitude, bearing, aim height]: stand back from a point and look at it
      const [px, pz, d, alt, ang, up = 10] = o.look; cam.x = px - Math.sin(ang) * d; cam.z = pz - Math.cos(ang) * d; cam.alt = alt; cam.yaw = ang;
      const cy = surface(cam.x, cam.z) + alt, ty = surface(px, pz) + up; cam.pitch = Math.atan2(ty - cy, d);
    }
    place();
    if (o.markers) putMarkers(o.markers, o.markerR ?? 80); else if (o.markers === 0) markers.count = 0;
    if (o.warm) { world.update(focus, 1 / 60, true); }
    if (o.step) for (let i = 0; i < o.step; i++) world.update(focus, 1 / 60, false);
    if (o.dbg !== undefined) { const g = (world as any).dev.ground; (g.dbg ?? dbg).value = o.dbg; }
    if (o.vtx !== undefined) (world as any).dev.ground.dev?.setFed(!o.vtx);
    if (o.map) paintMap(o.map, o.mpp ?? 20);
  },
};
