// Builds the country the route runs through (see route.ts for its shape): sky and a sun that sinks as the journey goes on,
// the terrain, the road, the water, rock, and a marker at every stop. All procedural, zero downloads.
import * as THREE from 'three/webgpu';
import { float, vec2, vec3, sin, cos, smoothstep, mix, normalize, dot, length, abs, max, positionLocal, positionWorld, cameraPosition, uniform, transformNormalToView, mx_noise_float, normalLocal, normalWorld, time, fract, floor, step, exp, min } from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightAt, depthAt, pathX, pathYaw, hNode, WATER, Z, wCanyon, wLake, sstep, STRETCHES, stretchAt } from './route';
import { OWNER } from './content';
import { CHAPTERS, STOPS } from './layout';
import { CITY, reserved } from './places';
import { flatten } from './whole';

function rng(seed: number) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/** Light along the route: late afternoon on the dunes, high sun in the canyon, sunset on the water, last light in the air. */
const MOOD: { z: number; elev: number; sun: number; si: number; fog: number; hemi: number }[] = [
  { z: 2400, elev: 7.5, sun: 0xffb070, si: 5.2, fog: 0xc98f62, hemi: 0.7 },
  { z: 3300, elev: 15, sun: 0xffc48c, si: 5.6, fog: 0xc48a64, hemi: 0.85 },
  { z: 5300, elev: 12, sun: 0xffb87c, si: 5.4, fog: 0xc88c62, hemi: 0.8 },
  { z: 6300, elev: 5, sun: 0xffa060, si: 5.0, fog: 0xd08a5c, hemi: 0.7 },
  { z: 8900, elev: 3.6, sun: 0xff9254, si: 4.8, fog: 0xcc8060, hemi: 0.66 },
  { z: 10200, elev: 2.4, sun: 0xff8048, si: 4.4, fog: 0xb8706a, hemi: 0.62 },
  { z: 14000, elev: 1.5, sun: 0xff7040, si: 4.0, fog: 0xa86670, hemi: 0.6 },
];
const SUN_AZ = THREE.MathUtils.degToRad(28);

export interface Collider { x: number; z: number; r: number; top: number }
export interface Marker { z: number; x: number; y: number; ring: boolean; group: THREE.Group; glow: THREE.MeshStandardMaterial }
export interface Land {
  group: THREE.Group; sun: THREE.DirectionalLight; sunDir: THREE.Vector3; markers: Marker[]; colliders: Collider[];
  update(focus: THREE.Vector3, all?: boolean): void; bakeEnv(r: THREE.WebGPURenderer, scene: THREE.Scene): void; visit(i: number): void;
}

/** layered rock: bands that follow height, wander a little, and carry thin dark seams */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function strataAt(): any {
  // one noise lookup feeds the wander of the bands, the seams and the stains; everything else is sines
  const w = positionWorld.xz, wob = sin(w.x.mul(0.013).add(sin(w.y.mul(0.011)).mul(1.3))).mul(sin(w.y.mul(0.017).add(0.5))), yb = positionWorld.y.mul(0.5).add(wob.mul(3.2));
  const far = smoothstep(float(70), float(380), length(cameraPosition.sub(positionWorld))); // thin lines shimmer at a distance, so they fade out
  const band = sin(yb).mul(0.5).add(0.5), fine = mix(sin(yb.mul(4.3).add(1.0)).mul(0.5).add(0.5), float(0.5), far.mul(0.7)), seam = smoothstep(float(0.86), float(1.0), sin(yb.mul(9.1).add(sin(w.x.mul(0.11).add(w.y.mul(0.07))).mul(1.4))).mul(0.5).add(0.5)).mul(float(1).sub(far));
  const streak = sin(w.x.mul(0.61).add(w.y.mul(0.47)).add(wob.mul(9))).mul(sin(w.x.mul(0.23).sub(w.y.mul(0.31)))).mul(0.5).add(0.5); // stains running down the face
  return mix(vec3(0.36, 0.16, 0.085), vec3(0.66, 0.34, 0.17), band).mul(mix(float(0.8), float(1.08), fine)).mul(mix(float(1), float(0.62), seam)).mul(mix(float(0.82), float(1.06), streak));
}

export function buildLand(scene: THREE.Scene, opts: { near?: number; seg?: number; fine?: boolean } = {}): Land {
  const group = new THREE.Group(); scene.add(group);
  const NEAR = opts.near ?? 720, SEG = opts.seg ?? 240, CELL = NEAR / SEG;

  // ---- sky + sun
  const sunDir = new THREE.Vector3();
  const aim = (elev: number) => sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), SUN_AZ);
  aim(MOOD[0].elev);
  const mkSky = () => { const s = new SkyMesh(); s.scale.setScalar(30000); s.turbidity.value = 9; s.rayleigh.value = 3.0; s.mieCoefficient.value = 0.0028; s.mieDirectionalG.value = 0.8; s.sunPosition.value.copy(sunDir); return s; };
  const sky = mkSky(); (sky.material as any).fog = false; group.add(sky);
  const sun = new THREE.DirectionalLight(MOOD[0].sun, MOOD[0].si); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 120 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  group.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0x8fa6d8, 0x7a4a2c, 0.7); group.add(hemi);
  const fog = new THREE.FogExp2(MOOD[0].fog, 0.00016); scene.fog = fog;
  const cA = new THREE.Color(), cB = new THREE.Color();

  // ---- ground: sand where it is flat, banded rock where it is steep, dark and damp at the waterline
  const uOff = uniform(new THREE.Vector2()), uRip = uniform(1); // ripples flatten as the sun gets low, or they turn to stripes
  const ground = (displaced: boolean, city: boolean, plain: boolean) => {
    // far ground never gets close enough to show a highlight, so it can use the cheaper matte lighting
    const m = plain ? new THREE.MeshLambertNodeMaterial() : new THREE.MeshStandardNodeMaterial({ roughness: 0.93, metalness: 0 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let nW: any = normalLocal;
    if (displaced) {
      const wp = positionLocal.xz.add(uOff), e = 1.2;
      m.positionNode = vec3(positionLocal.x, hNode(wp), positionLocal.z);
      const h0 = hNode(wp).toVar(), hx = hNode(wp.add(vec2(e, 0))).sub(h0), hz = hNode(wp.add(vec2(0, e))).sub(h0);
      m.positionNode = vec3(positionLocal.x, h0, positionLocal.z);
      nW = normalize(vec3(hx.div(-e), 1, hz.div(-e))).toVertexStage();
      if (opts.fine) { // per-pixel slope: the cliffs keep their ledges between grid points
        const wf = positionWorld.xz, ef = 0.7, fx = hNode(wf.add(vec2(ef, 0))).sub(hNode(wf.sub(vec2(ef, 0)))), fz = hNode(wf.add(vec2(0, ef))).sub(hNode(wf.sub(vec2(0, ef))));
        nW = normalize(vec3(fx.div(-2 * ef), 1, fz.div(-2 * ef)));
      }
    } else {
      const c = positionWorld.xz.sub(uOff); // the fine grid covers this square: leave it out of the coarse sheet
      m.maskNode = max(abs(c.x), abs(c.y)).greaterThan(NEAR / 2 - 8);
    }
    const w = positionWorld.xz, dist = length(cameraPosition.sub(positionWorld));
    const fade = float(1).sub(smoothstep(float(6), float(70), dist));
    const rock = float(1).sub(smoothstep(float(0.6), float(0.84), nW.y));
    const wd = vec2(0.82, 0.57), wn = vec2(-0.57, 0.82);
    const ph = dot(w, wd).mul(15).add(sin(dot(w, wn).mul(0.9)).mul(2.2)).add(sin(w.x.mul(0.071).add(sin(w.y.mul(0.043)).mul(1.9))).mul(sin(w.y.mul(0.057).add(1.3))).mul(2.6));
    // the city: paved blocks and asphalt streets on a grid
    const cm = !city ? float(0) : smoothstep(float(CITY.z0 - 60), float(CITY.z0 + 20), w.y).mul(float(1).sub(smoothstep(float(CITY.z1 - 20), float(CITY.z1 + 60), w.y))).mul(float(1).sub(smoothstep(float(CITY.half + 40), float(CITY.half + 110), abs(w.x))));
    const gm = fract(w.div(CITY.pitch)).mul(CITY.pitch), stX = step(gm.x, float(CITY.street)), stZ = step(gm.y, float(CITY.street)), street = max(stX, stZ);
    const rip = cos(ph).mul(0.075).mul(fade).mul(float(1).sub(rock)).mul(uRip).mul(float(1).sub(cm));
    const grain = sin(w.x.mul(7.3).add(w.y.mul(3.1))).mul(sin(w.y.mul(6.7).sub(w.x.mul(2.3)))).mul(0.05).mul(fade);
    const n = normalize(nW.add(vec3(wd.x, 0, wd.y).mul(rip)).add(vec3(grain, 0, grain.negate())));
    m.normalNode = transformNormalToView(n);
    const tone = sin(w.x.mul(0.0047).add(sin(w.y.mul(0.0031)).mul(1.7))).mul(sin(w.y.mul(0.0053).add(0.7))).mul(0.5).add(0.5);
    const crest = sin(ph).mul(0.5).add(0.5).mul(fade).mul(0.035);
    const sand = mix(vec3(0.62, 0.33, 0.15), vec3(0.78, 0.47, 0.24), tone).add(crest);
    const strata = strataAt();
    const wet = smoothstep(float(WATER - 0.1), float(WATER + 0.55), positionWorld.y);
    const wild = mix(sand, strata, rock).mul(mix(float(0.84), float(1.0), nW.y)).mul(mix(float(0.55), float(1), wet));
    const kerb = step(float(CITY.street), gm.x).mul(step(gm.x, float(CITY.street + 2.2))).max(step(float(CITY.street), gm.y).mul(step(gm.y, float(CITY.street + 2.2)))).mul(float(1).sub(street));
    if (!city) m.colorNode = wild; else {
      m.colorNode = mix(wild, mix(mix(vec3(0.2, 0.19, 0.175), vec3(0.3, 0.29, 0.27), kerb), vec3(0.05, 0.05, 0.055), street), cm);
      // street lamps as pools of light on the ground, and cars as points of light running along the streets
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pool = (across: any, along: any) => { const dx = min(abs(across.sub(1.2)), abs(across.sub(CITY.street - 1.2))), dz = fract(along.div(30)).sub(0.5).mul(30); return exp(dx.mul(dx).add(dz.mul(dz)).mul(-0.1)); };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const car = (across: any, along: any, lane: number, dir: number, id: any) => { const tz = fract(along.div(75).add(time.mul(0.2 * dir)).add(fract(sin(id.mul(91.7)).mul(437.5)))).sub(0.5).mul(75), dx = across.sub(lane); return exp(dx.mul(dx).mul(-1.6).add(tz.mul(tz).mul(-0.45))); };
      const ix = floor(w.x.div(CITY.pitch)), iz = floor(w.y.div(CITY.pitch));
      const lampL = pool(gm.x, w.y).mul(stX).add(pool(gm.y, w.x).mul(stZ));
      const head = car(gm.x, w.y, 4.6, 1, ix).mul(stX).add(car(gm.y, w.x, 4.6, 1, iz).mul(stZ)), tail = car(gm.x, w.y, 9.4, -1, ix.add(0.5)).mul(stX).add(car(gm.y, w.x, 9.4, -1, iz.add(0.5)).mul(stZ));
      m.emissiveNode = vec3(1, 0.58, 0.26).mul(lampL).mul(0.5).add(vec3(1, 0.95, 0.85).mul(head).mul(2.4)).add(vec3(1, 0.07, 0.03).mul(tail).mul(1.7)).mul(cm);
    }
    if (!plain) (m as THREE.MeshStandardNodeMaterial).roughnessNode = mix(float(0.55), float(0.93), wet);
    return m;
  };
  const nearMat = [ground(true, false, false), ground(true, true, false)], farMat = [ground(false, false, true), ground(false, true, true)];
  const near = new THREE.Mesh(new THREE.PlaneGeometry(NEAR, NEAR, SEG, SEG).rotateX(-Math.PI / 2), nearMat[0]); near.frustumCulled = false; near.receiveShadow = true; near.name = 'near'; group.add(near);
  let far!: THREE.Mesh;
  { // far sheet: follows the road, fine across it near the centre line and coarse towards the mountains
    const half = [0, 5, 10, 15, 20, 26, 33, 41, 50, 60, 72, 86, 104, 126, 154, 190, 225, 260, 296, 335, 372, 420, 470, 530, 600, 680, 770, 900, 1100, 1350, 1700, 2250, 3000, 3900, 5000];
    const off = [...half.slice(1).reverse().map(v => -v), ...half], Z0 = -3200, Z1 = 17600, DZ = 32, rows = Math.round((Z1 - Z0) / DZ) + 1, cols = off.length;
    const pos = new Float32Array(rows * cols * 3), idx: number[] = [];
    for (let r = 0; r < rows; r++) {
      const z = Z0 + r * DZ, px = pathX(z);
      for (let c = 0; c < cols; c++) {
        const x = px + off[c], ad = Math.abs(off[c]), sg = Math.sign(off[c]);
        const mtn = sstep(2400, 4600, ad) * (250 + 190 * Math.sin(z * 0.0013 + sg) * Math.sin(z * 0.0031 + sg * 2) + 80 * Math.sin(z * 0.007 + x * 0.002)) + (sstep(-1700, -2900, z) + sstep(16200, 17400, z)) * 320 * sstep(60, 500, ad);
        pos.set([x, heightAt(x, z) + mtn - 1.5, z], (r * cols + c) * 3);
        if (r < rows - 1 && c < cols - 1) { const a = r * cols + c, b = a + cols; idx.push(a, b, a + 1, a + 1, b, b + 1); }
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    far = new THREE.Mesh(g, farMat[0]); far.frustumCulled = false; far.name = 'far'; group.add(far);
  }

  // ---- road ribbon
  {
    const STEP = 5, HW = 4.6, n = Math.round((Z.max - Z.min) / STEP), pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const z = Z.min + i * STEP, x = pathX(z), dx = (pathX(z + 1) - pathX(z - 1)) / 2, l = Math.hypot(dx, 1), nx = 1 / l, nz = -dx / l;
      for (const t of [-1, 0, 1]) { const px = x + nx * HW * t, pz = z + nz * HW * t; pos.push(px, heightAt(px, pz) + 0.05, pz); uv.push(t * 0.5 + 0.5, z / 16); }
      if (i < n) { const a = i * 3; idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const c = document.createElement('canvas'); c.width = 512; c.height = 1024; const x = c.getContext('2d')!; const rnd = rng(7);
    x.fillStyle = '#3a3836'; x.fillRect(0, 0, 512, 1024);
    for (let i = 0; i < 26000; i++) { const v = 40 + rnd() * 50; x.fillStyle = `rgba(${v},${v - 2},${v - 5},${0.25 + rnd() * 0.4})`; x.fillRect(rnd() * 512, rnd() * 1024, 1 + rnd() * 2, 1 + rnd() * 2); }
    for (const lane of [150, 362]) { const gr = x.createLinearGradient(lane - 60, 0, lane + 60, 0); gr.addColorStop(0, 'rgba(20,18,16,0)'); gr.addColorStop(0.5, 'rgba(20,18,16,0.28)'); gr.addColorStop(1, 'rgba(20,18,16,0)'); x.fillStyle = gr; x.fillRect(lane - 60, 0, 120, 1024); }
    const sandEdge = (x0: number, x1: number) => { const gr = x.createLinearGradient(x0, 0, x1, 0); gr.addColorStop(0, 'rgba(190,140,92,0.95)'); gr.addColorStop(1, 'rgba(190,140,92,0)'); x.fillStyle = gr; x.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), 1024); };
    sandEdge(0, 46); sandEdge(512, 466);
    x.fillStyle = 'rgba(236,228,210,0.9)'; x.fillRect(40, 0, 7, 1024); x.fillRect(465, 0, 7, 1024);
    x.fillStyle = 'rgba(240,196,90,0.92)'; x.fillRect(252, 0, 8, 420);
    const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = 8; tex.colorSpace = THREE.SRGBColorSpace;
    const road = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 })); road.receiveShadow = true; road.frustumCulled = false; group.add(road);
    // delineator posts for speed read (none in the canyon, where the walls do that job, and none under water)
    const N = Math.floor((Z.max - Z.min) / 45), posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 1.0, 0.05).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xe9e4d8, roughness: 0.6 }), N * 2);
    const refl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.16, 0.06).translate(0, 0.82, 0), new THREE.MeshStandardMaterial({ color: 0x301000, emissive: 0xff5a14, emissiveIntensity: 2.2 }), N * 2);
    const M = new THREE.Matrix4(); let k = 0;
    for (let i = 0; i < N; i++) for (const s of [-1, 1]) { const z = Z.min + i * 45, px = pathX(z) + s * 6.1; M.makeRotationY(pathYaw(z)); M.setPosition(px, heightAt(px, z) - 0.02, z); if (depthAt(px, z) > -0.6) M.makeScale(0, 0, 0); posts.setMatrixAt(k, M); refl.setMatrixAt(k++, M); }
    posts.frustumCulled = refl.frustumCulled = false; group.add(posts, refl);
  }

  // ---- rock: outcrops on the dunes, islets in the lake, buttes under the flight
  let flip = 0;
  const colliders: Collider[] = [], rocks: { o: THREE.Object3D; z0: number; z1: number; ahead: number }[] = [];
  {
    const variant = (seed: number, detail: number) => {
      const g0 = new THREE.IcosahedronGeometry(1, detail); g0.deleteAttribute('uv'); g0.deleteAttribute('normal'); const g = mergeVertices(g0, 1e-4), p = g.attributes.position, col = new Float32Array(p.count * 3), r = rng(seed), ph = [r() * 9, r() * 9, r() * 9];
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const n = Math.sin(x * 3.1 + ph[0]) * Math.sin(z * 2.7 + ph[1]) * 0.22 + Math.sin(x * 6.3 + z * 5.1 + ph[2]) * 0.08 + Math.sin(y * 9 + x * 2) * 0.03;
        const wall = 1 + n; x *= wall; z *= wall;
        y = Math.max(-0.4, Math.min(0.62 + n * 0.25, y * 1.5)); // flat top, sunk base
        const st = Math.round(y * 9) / 9; y = y * 0.55 + st * 0.45; const ledge = (Math.sin(st * 31 + ph[0]) * 0.5 + 0.5) * 0.07; x *= 1 + ledge; z *= 1 + ledge;
        p.setXYZ(i, x, y, z);
        const band = Math.sin(y * 26 + ph[1]) * 0.5 + 0.5, fine = Math.sin(y * 97 + ph[2]) * 0.5 + 0.5, c = new THREE.Color().setRGB(0.42 + band * 0.16 + fine * 0.04, 0.2 + band * 0.1 + fine * 0.02, 0.11 + band * 0.06);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
    };
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
    { const pw = positionWorld, b1 = mx_noise_float(pw.mul(vec3(0.19, 0.8, 0.19))), bump = vec3(b1, sin(pw.y.mul(2.1).add(b1.mul(4))).mul(0.5), sin(pw.x.mul(0.37).add(pw.z.mul(0.29)).add(b1.mul(5))));
      mat.colorNode = strataAt().mul(mix(float(0.78), float(1.0), smoothstep(float(0), float(0.5), normalWorld.y))); mat.normalNode = transformNormalToView(normalize(normalWorld.add(bump.mul(0.3)))); }
    const rnd = rng(42), M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3();
    type Spot = { x: number; z: number; sx: number; sy: number; sz: number };
    const place = (geo: THREE.BufferGeometry, all: Spot[], ahead: number) => { const by = new Map<number, Spot[]>(); for (const o of all) { const k = Math.floor(o.z / 3000); (by.get(k) ?? by.set(k, []).get(k)!).push(o); } for (const [k, spots] of by) {
      const im = new THREE.InstancedMesh(geo, mat, spots.length); rocks.push({ o: im, z0: k * 3000, z1: k * 3000 + 3000, ahead });
      spots.forEach((o, i) => {
        s.set(o.sx, o.sy, o.sz); q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rnd() * 6.28); const y = heightAt(o.x, o.z) + o.sy * 0.1;
        t.set(o.x, y, o.z); M.compose(t, q, s); im.setMatrixAt(i, M);
        colliders.push({ x: o.x, z: o.z, r: Math.max(o.sx, o.sz) * 1.12, top: y + o.sy * 0.6 });
      });
      im.frustumCulled = false; group.add(im);
    } };
    // outcrops: dunes and butte country only, well off the road
    for (let v = 0; v < 3; v++) {
      const spots: Spot[] = [];
      while (spots.length < 26) {
        const z = Z.min - 400 + rnd() * (Z.max - Z.min + 800), x = pathX(z) + (rnd() < 0.5 ? -1 : 1) * (90 + rnd() * 1500);
        if (wCanyon(z) > 0.02 || wLake(z) > 0.02 || reserved(z, Math.abs(x - pathX(z)))) continue;
        const sc = 5 + rnd() * 13; spots.push({ x, z, sx: sc * (0.8 + rnd() * 0.7), sy: sc * (0.6 + rnd() * 0.8), sz: sc * (0.8 + rnd() * 0.7) });
      }
      place(variant(11 + v * 7, 5), spots, 2600);
    }
    // buttes: big, tall, both sides of the flight path
    for (let v = 0; v < 2; v++) {
      const spots: Spot[] = [];
      for (let i = 0; i < 22; i++) {
        const z = 9500 + (i + rnd() * 0.8) / 22 * 4300, side = (i + v) % 2 ? 1 : -1, w = 55 + rnd() * 70, x = pathX(z) + side * (175 + w + rnd() * rnd() * 900);
        if (reserved(z, Math.abs(x - pathX(z)))) continue;
        spots.push({ x, z, sx: w * (0.8 + rnd() * 0.5), sy: 150 + rnd() * 170, sz: w * (0.8 + rnd() * 0.5) });
      }
      place(variant(71 + v * 13, 12), spots, 7000);
    }
    // islets: stand in the lake, clear of the channel the boat runs down
    { const spots: Spot[] = [];
      for (let i = 0; i < 12; i++) { const z = 6050 + (i + rnd() * 0.7) / 12 * 2750, side = i % 2 ? 1 : -1, w = 16 + rnd() * 26, x = pathX(z) + side * (95 + rnd() * 110); if (depthAt(x, z) < 4) continue; spots.push({ x, z, sx: w, sy: 55 + rnd() * 80, sz: w * (0.8 + rnd() * 0.5) }); }
      place(variant(97, 10), spots, 4500); }
  }

  // ---- water: one sheet over the flooded canyon; waves are analytic normals, depth comes from the terrain function
  {
    const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.06, metalness: 0, transparent: true });
    const w = positionWorld.xz, dist = length(cameraPosition.sub(positionWorld));
    const depth = float(WATER).sub(hNode(w));
    const calm = float(1).sub(smoothstep(float(40), float(600), dist).mul(0.88));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let sx: any = float(0), sz: any = float(0);
    for (const [dx, dz, len, amp, spd] of [[0.8, 0.6, 11, 0.05, 1.1], [-0.35, 0.94, 6.3, 0.045, 1.4], [0.97, -0.24, 3.1, 0.04, 1.9], [0.2, 0.98, 1.7, 0.035, 2.4], [-0.7, -0.7, 0.9, 0.03, 3.1]]) {
      const kk = Math.PI * 2 / len, c = cos(dot(w, vec2(dx, dz)).mul(kk).add(time.mul(spd))).mul(amp * kk * len * 0.16);
      sx = sx.add(c.mul(dx)); sz = sz.add(c.mul(dz));
    }
    const rx = sin(w.x.mul(1.9).add(w.y.mul(1.3)).add(time.mul(1.7))).mul(sin(w.y.mul(2.3).sub(time.mul(1.1)))).mul(0.045), rz = sin(w.y.mul(1.7).sub(w.x.mul(1.1)).add(time.mul(1.4))).mul(sin(w.x.mul(2.7).add(time.mul(0.9)))).mul(0.045);
    m.normalNode = transformNormalToView(normalize(vec3(sx.add(rx).mul(calm).negate(), 1, sz.add(rz).mul(calm).negate())));
    const lap = depth.add(sin(time.mul(0.9).add(dot(w, vec2(0.05, 0.03)))).mul(0.06));
    const foam = float(1).sub(smoothstep(float(120), float(420), dist)).mul(float(1).sub(smoothstep(float(0.02), float(0.5), lap))).mul(smoothstep(float(0.25), float(0.7), mx_noise_float(w.mul(1.6).add(vec2(0, time.mul(0.4)))).mul(0.5).add(0.5).add(float(0.35).sub(lap))));
    const deep = smoothstep(float(0), float(6), depth);
    m.colorNode = mix(mix(vec3(0.16, 0.3, 0.27), vec3(0.012, 0.055, 0.075), deep), vec3(0.95, 0.9, 0.84), foam);
    m.roughnessNode = mix(float(0.06), float(0.7), foam);
    m.opacityNode = mix(float(0.42), float(0.95), smoothstep(float(0), float(3), depth)).max(foam.mul(0.9)).mul(smoothstep(float(-0.03), float(0.04), depth));
    const water = new THREE.Mesh(new THREE.PlaneGeometry(3800, 4100).rotateX(-Math.PI / 2), m);
    water.position.set(0, WATER, 7450); water.renderOrder = -2; water.name = 'water'; group.add(water);
  }

  // ---- markers: a gantry over the road, a wider one on floats over the water, a ring in the air
  const markers: Marker[] = [];
  {
    const steel = new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.85, roughness: 0.36 }), ivory = new THREE.MeshStandardMaterial({ color: 0xe8e2d4, metalness: 0.1, roughness: 0.5 });
    const glowMat = () => new THREE.MeshStandardMaterial({ color: 0x301000, emissive: 0xff5a14, emissiveIntensity: 3.2 });
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xff6a2a, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const board = (top: string, big: string) => {
      const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const x = c.getContext('2d')!;
      x.fillStyle = '#16181c'; x.fillRect(0, 0, 1024, 256); x.fillStyle = '#ff6a2a'; x.fillRect(0, 0, 14, 256);
      x.fillStyle = 'rgba(255,246,234,0.62)'; x.font = '600 34px ui-monospace, Menlo, Consolas, monospace'; x.textBaseline = 'top'; x.fillText(top.toUpperCase().split('').join(' '), 52, 40);
      x.fillStyle = '#fff6ea'; x.font = '600 104px system-ui, -apple-system, "Segoe UI", sans-serif'; let f = 104; while (x.measureText(big).width > 930 && f > 40) { f -= 4; x.font = `600 ${f}px system-ui, -apple-system, "Segoe UI", sans-serif`; } x.fillText(big, 50, 104);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      return new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.6 });
    };
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); me.position.set(x, y, z); parent.add(me); return me; };
    const gantry = (span: number, h: number, floats: boolean, top: string, big: string, glow: THREE.Material) => {
      const g = new THREE.Group(), hw = span / 2, t = span > 20 ? 0.9 : 0.5;
      for (const s of [-1, 1]) {
        box(t, h + 2, t, steel, s * hw, h / 2 - 1, 0, g); box(t * 0.35, h - 1.2, t + 0.04, glow, s * (hw - t * 0.5), h / 2 - 0.2, 0, g);
        if (floats) { const f = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.4, 1.7, 20), ivory); f.position.set(s * hw, 0.25, 0); g.add(f); const b = new THREE.Mesh(new THREE.CylinderGeometry(2.14, 2.14, 0.4, 20), glow); b.position.set(s * hw, 0.7, 0); g.add(b); }
        else box(t * 2.4, 0.5, t * 2.4, ivory, s * hw, 0.2, 0, g);
      }
      box(span + t, t * 1.3, t, steel, 0, h, 0, g); box(span - t * 2, t * 0.22, t + 0.04, glow, 0, h - t * 0.76, 0, g);
      const bw = Math.min(span * 0.8, 15), bh = bw / 4, bm = board(top, big);
      for (const r of [0, Math.PI]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), bm); p.position.set(0, h + t * 0.65 + bh / 2 + 0.25, r ? -0.12 : 0.12); p.rotation.y = r; g.add(p); }
      box(bw + 0.3, bh + 0.3, 0.2, steel, 0, h + t * 0.65 + bh / 2 + 0.25, 0, g);
      for (const s of [-1, 1]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(t * 0.9, t * 0.9, 300, 10, 1, true), beamMat); b.position.set(s * hw, h + 150, 0); g.add(b); }
      return g;
    };
    const ring = (glow: THREE.Material) => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.TorusGeometry(26, 1.0, 14, 72), steel)); g.add(new THREE.Mesh(new THREE.TorusGeometry(24.9, 0.24, 8, 72), glow));
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4, b = box(2.6, 1.3, 2.6, ivory, Math.cos(a) * 26, Math.sin(a) * 26, 0, g); b.rotation.z = a; }
      return g;
    };
    for (const st of STOPS) {
      const ch = CHAPTERS[st.chapter], x = pathX(st.z), glow = glowMat(), isRing = STRETCHES[stretchAt(st.z)].vehicle === 'jet', onWater = depthAt(x, st.z) > 0.3;
      const top = st.of > 1 ? `${ch.name}  ${st.index + 1} / ${st.of}` : ch.name; // the gantry carries the project's name
      const g = isRing ? ring(glow) : gantry(onWater ? 36 : 15, onWater ? 10.5 : 6.6, onWater, top, st.title, glow);
      const y = isRing ? heightAt(x, st.z) + 78 : onWater ? WATER : heightAt(x, st.z);
      flatten(g); g.position.set(x, y, st.z); g.rotation.y = pathYaw(st.z) + Math.PI; group.add(g);
      markers.push({ z: st.z, x, y, ring: isRing, group: g, glow });
    }
    const start = gantry(15, 6.6, false, OWNER.line, OWNER.name, glowMat()); start.position.set(pathX(130), heightAt(pathX(130), 130), 130); start.rotation.y = pathYaw(130) + Math.PI; group.add(start);
  }

  const envScene = new THREE.Scene(); envScene.add(mkSky());
  const disc = new THREE.Mesh(new THREE.CircleGeometry(4000, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x9a6a44 })); disc.position.y = -2; envScene.add(disc);
  return {
    group, sun, sunDir, markers, colliders,
    bakeEnv(r, sc) { const pm = new THREE.PMREMGenerator(r); sc.environment = pm.fromScene(envScene as any, 0, 1, 80000).texture; sc.environmentIntensity = 0.75; pm.dispose(); },
    visit(i) { const g = markers[i]?.glow; if (g) { g.emissive.setHex(0x6fd8b4); g.emissiveIntensity = 1.5; } },
    update(f, all = false) {
      const ox = Math.round(f.x / (CELL * 4)) * CELL * 4, oz = Math.round(f.z / (CELL * 4)) * CELL * 4;
      near.position.set(ox, 0, oz); (uOff.value as THREE.Vector2).set(ox, oz);
      // the city build of the ground only while the city can be seen (during warm-up both get drawn once)
      const gk = all ? (flip = 1 - flip) : (f.z > CITY.z0 - 7000 && f.z < CITY.z1 + 1500 ? 1 : 0); near.material = nearMat[gk]; far.material = farMat[gk];
      // light for this point on the route
      let i = 0; while (i < MOOD.length - 2 && f.z > MOOD[i + 1].z) i++;
      const a = MOOD[i], b = MOOD[i + 1], k = sstep(a.z, b.z, f.z);
      const elev = a.elev + (b.elev - a.elev) * k; aim(elev); sky.sunPosition.value.copy(sunDir); uRip.value = Math.min(1, Math.max(0.3, elev / 7.5));
      for (const mk of markers) mk.group.visible = all || (mk.z > f.z - 300 && mk.z < f.z + 1900);
      for (const r of rocks) r.o.visible = all || (f.z > r.z0 - r.ahead && f.z < r.z1 + 900);
      sun.color.copy(cA.setHex(a.sun)).lerp(cB.setHex(b.sun), k); sun.intensity = a.si + (b.si - a.si) * k; hemi.intensity = a.hemi + (b.hemi - a.hemi) * k;
      fog.color.copy(cA.setHex(a.fog)).lerp(cB.setHex(b.fog), k);
      sky.position.copy(f); sun.target.position.copy(f); sun.position.copy(f).addScaledVector(sunDir, 60);
    },
  };
}
