// The police. Knock someone down and you are wanted (a star for each, up to five); the police come in whatever matches
// what you are in: patrol cars on the roads for the car and the bike, boats on the water, helicopters for the jet. Cars
// drive the street grid towards you, choosing at each junction the way that brings them closest, and leave the road to
// come straight at you once they are near and nothing stands between. Stop near a patrol car (or a boat), wreck within
// sight of one, or let a helicopter sit on your tail long enough, and you are busted. Stay out of their sight long
// enough and they give up. Everything is made round the player and dropped when the chase is over.
import * as THREE from 'three/webgpu';
import { time, uv, float, vec3, length, smoothstep, uniform } from 'three/tsl';
import { G, HW, WATER, Cell, newAxis, type City, type Roads } from './layout';
import { carGeometry, carMaterial } from './props-geo';
import { CAR_TYPES } from './car-shapes';
import { buildHeli, buildBoat, lightBarGeometry, lightBarMaterial, flashOn, type Lamps } from './police-geo';
import { createGlowLayer, Glows } from '../world/light-glow';
import type { PlayerState, Police, PoliceEvent, PoliceState, Mover } from '../core/contract';

type Kind = 'car' | 'heli' | 'boat';
/** the police saloon and SUV (our own designs in a police livery, scripts/cars.mjs); without them a white saloon with
 *  the livery painted in the shader. Units take turns: saloon, SUV, saloon... */
const kindOf = (n: string) => (CAR_TYPES as readonly { name: string }[]).findIndex(t => t.name === n);
const PK = kindOf('police'), PK2 = kindOf('police-suv');
const LIVERY = PK >= 0 ? 0 : 1, KINDS = PK >= 0 ? [PK, PK2 >= 0 ? PK2 : PK] : [0, 0];
// (the light bar sits on the middle of the roof: the stations within 3 cm of its top)
const SHAPES = KINDS.map(k => { const t = CAR_TYPES[k], st = t.stations as readonly (readonly number[])[], top = Math.max(...st.map(s => s[1])), on = st.filter(s => s[1] > top - 0.03); return { t, roof: { z: on.reduce((a, s) => a + s[0], 0) / on.length, yt: top } }; });
const shapeOf = (slot: number) => SHAPES[slot % 2];
const COUNT: Record<Kind, number[]> = { car: [0, 2, 3, 4, 5, 6], heli: [0, 1, 1, 2, 2, 3], boat: [0, 1, 2, 2, 3, 3] };
const SIGHT: Record<Kind, number> = { car: 125, heli: 300, boat: 170 };
const CAP: Record<Kind, number> = { car: 6, heli: 3, boat: 3 };
const TAU = Math.PI * 2;
const wrap = (a: number) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Unit {
  on: boolean; kind: Kind; slot: number; x: number; y: number; z: number; yaw: number; speed: number; vx: number; vy: number; vz: number; pitch: number; roll: number;
  /** cars: the road (along z when ns) at `line`, going `dir`; the junction ahead; the waypoint; what happens there */
  ns: boolean; line: number; dir: number; cls: number; jl: number; jc: number; tx: number; tz: number; decided: boolean; turn: null | { ns: boolean; line: number; dir: number; cls: number };
  chase: boolean; offRoadT: number; leave: boolean; life: number; phase: number; stuck: number;
  /** knocked by the player: a push and a spin that die away; uTurn: the turn ahead is a turn back */
  kx: number; kz: number; ks: number; uTurn: boolean;
}
const blank = (kind: Kind, slot: number): Unit => ({ on: false, kind, slot, x: 0, y: 0, z: 0, yaw: 0, speed: 0, vx: 0, vy: 0, vz: 0, pitch: 0, roll: 0, ns: true, line: 0, dir: 1, cls: 0, jl: 0, jc: 0, tx: 0, tz: 0, decided: false, turn: null, chase: false, offRoadT: 0, leave: false, life: 0, phase: Math.random() * 10, stuck: 0, kx: 0, kz: 0, ks: 0, uTurn: false });

export interface PoliceOpts {
  low: boolean;
  /** how dark it is, 0 (day) to 1: the helicopter's searchlight */
  lights?(): number;
  /** something solid at a point below this height */
  solid(x: number, z: number, y: number): boolean;
  /** the highest thing within r of a point */
  topAt(x: number, z: number, r: number): number;
}

export function createPolice(group: THREE.Group, L: City, o: PoliceOpts): Police & { units: Unit[] } {
  const { SX, SZ } = L.salts;
  const AX = newAxis(), RS: Roads = { x: newAxis(), z: newAxis(), cx: 0, cz: 0, ex: 0, ez: 0, cell: Cell.NORMAL };
  const subs: Array<(e: PoliceEvent) => void> = [];
  const emit = (e: PoliceEvent) => { for (const f of subs) f(e); };

  // ---------------------------------------------------------------- what is drawn
  const cars = Array.from({ length: CAP.car }, (_, i) => blank('car', i)), helis = Array.from({ length: CAP.heli }, (_, i) => blank('heli', i)), boats = Array.from({ length: CAP.boat }, (_, i) => blank('boat', i));
  const units = [...cars, ...helis, ...boats];
  // a roadblock (three stars and up): up to four patrol cars parked across the road ahead of the player, out of sight, and
  // from four stars a spike strip before it; whoever drives over the strip has punctured tyres (the game slows them)
  const RB = 4, blockCars = Array.from({ length: RB }, (_, i) => blank('car', i));
  const allCars = [...cars, ...blockCars], NC = allCars.length;
  const rb = { on: false, x: 0, z: 0, life: 0, cool: 0 };
  interface Spike { on: boolean; x0: number; z0: number; x1: number; z1: number; hit: boolean; mesh: THREE.Mesh }
  const carGeo = carGeometry(true), cP = new Float32Array(NC * 4), cM = new Float32Array(NC * 4);
  const cPa = new THREE.InstancedBufferAttribute(cP, 4), cMa = new THREE.InstancedBufferAttribute(cM, 4);
  cPa.setUsage(THREE.DynamicDrawUsage); cMa.setUsage(THREE.DynamicDrawUsage); carGeo.setAttribute('cP', cPa); carGeo.setAttribute('cM', cMa); carGeo.instanceCount = 0;
  const carMesh = new THREE.Mesh(carGeo, carMaterial({ hi: true })); carMesh.frustumCulled = false; carMesh.castShadow = true; carMesh.receiveShadow = true; carMesh.name = 'police cars';
  const barGeo = lightBarGeometry(), lP = new Float32Array(NC * 4), lF = new Float32Array(NC * 4);
  const lPa = new THREE.InstancedBufferAttribute(lP, 4), lFa = new THREE.InstancedBufferAttribute(lF, 4);
  lPa.setUsage(THREE.DynamicDrawUsage); lFa.setUsage(THREE.DynamicDrawUsage); barGeo.setAttribute('lP', lPa); barGeo.setAttribute('lF', lFa); barGeo.instanceCount = 0;
  const barMesh = new THREE.Mesh(barGeo, lightBarMaterial()); barMesh.frustumCulled = false; barMesh.name = 'police light bars';
  const heliM = helis.map(() => buildHeli()), boatM = boats.map(() => buildBoat());
  for (const m of [...heliM, ...boatM]) { m.group.visible = false; group.add(m.group); }
  group.add(carMesh, barMesh);
  // the spike strips: a long low bar in yellow and black stripes
  const stripeTex = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 8; const g = c.getContext('2d')!; for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#141414' : '#f2c21a'; g.fillRect(i * 8, 0, 8, 8); } const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const spikes: Spike[] = Array.from({ length: 2 }, () => {
    const mat = new THREE.MeshStandardMaterial({ map: stripeTex.clone(), roughness: 0.6, metalness: 0.3 }); (mat.map as THREE.Texture).needsUpdate = true;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.07, 0.5), mat); mesh.visible = false; mesh.name = 'spike strip'; group.add(mesh);
    return { on: false, x0: 0, z0: 0, x1: 0, z1: 0, hit: false, mesh };
  });
  // the helicopters' searchlights after dusk: a pale cone down to the player and a pool of light where it lands
  const dark = uniform(0);
  const beamMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  beamMat.colorNode = vec3(1, 0.95, 0.82); beamMat.opacityNode = float(0.075).mul(uv().y.mul(0.75).add(0.25)).mul(dark);
  const poolMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  poolMat.colorNode = vec3(1, 0.96, 0.85); poolMat.opacityNode = float(1).sub(smoothstep(float(0.35), float(1), length(uv().sub(0.5)).mul(2))).mul(0.5).mul(dark);
  const beamGeo = new THREE.CylinderGeometry(0.05, 1, 1, 24, 1, true).translate(0, -0.5, 0), poolGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
  const beams = helis.map(() => { const b = new THREE.Mesh(beamGeo, beamMat), q = new THREE.Mesh(poolGeo, poolMat); b.frustumCulled = q.frustumCulled = false; b.visible = q.visible = false; b.renderOrder = q.renderOrder = 6; group.add(b, q); return { b, q }; });
  const UPN = new THREE.Vector3(0, -1, 0), V1 = new THREE.Vector3();
  const glowLayer = createGlowLayer(group, 64), halos = new Glows(64);
  let ax = 0, az = 0;

  // ---------------------------------------------------------------- the street grid (cars)
  const lane = (cls: number) => (cls === 2 ? 5.2 : cls === 1 ? 3.3 : 2.4);
  /** where a car on this road keeps, across it: on the right of its way */
  const latOf = (ns: boolean, dir: number, cls: number) => (ns ? -dir : dir) * lane(cls);
  function nextLine(a: number, dir: number, ns: boolean) {
    const A = L.axis(a + dir * 0.05, ns ? SZ : SX, AX);
    const k = dir > 0 ? Math.floor(A.u / A.sp) + 1 : Math.ceil(A.u / A.sp) - 1;
    return A.i * G + k * A.sp;
  }
  const lineCls = (v: number, ns: boolean) => L.clsOf(L.axis(v + 1e-3, ns ? SZ : SX, AX), ns ? L.PHZ : L.PHX);
  const roadAt = (ns: boolean, line: number, along: number) => (ns ? L.roads(line + 0.01, along, RS).ex : L.roads(along, line + 0.01, RS).ez) > 0 && L.height(ns ? line : along, ns ? along : line) > WATER + 0.3;
  const alongOf = (u: Unit) => (u.ns ? u.z : u.x);
  function toJunction(u: Unit, from = alongOf(u)) {
    u.jl = nextLine(from, u.dir, u.ns); u.jc = lineCls(u.jl, u.ns); u.decided = false; u.turn = null;
    const l = u.line + latOf(u.ns, u.dir, u.cls);
    if (u.ns) { u.tx = l; u.tz = u.jl + u.dir * 6; } else { u.tx = u.jl + u.dir * 6; u.tz = l; }
  }
  /** at a junction: the way out that ends nearest the player */
  function decide(u: Unit, px: number, pz: number) {
    u.decided = true;
    const opts: Array<{ ns: boolean; line: number; dir: number; cls: number; ex: number; ez: number; pen: number }> = [];
    const jx = u.ns ? u.line : u.jl, jz = u.ns ? u.jl : u.line, probe = 70;
    if (roadAt(u.ns, u.line, u.jl + u.dir * (HW[u.jc] + 12))) opts.push({ ns: u.ns, line: u.line, dir: u.dir, cls: u.cls, ex: u.ns ? jx : jx + u.dir * probe, ez: u.ns ? jz + u.dir * probe : jz, pen: 0 });
    for (const d of [1, -1]) if (roadAt(!u.ns, u.jl, u.line + d * (HW[u.cls] + 12))) opts.push({ ns: !u.ns, line: u.jl, dir: d, cls: u.jc, ex: u.ns ? jx + d * probe : jx, ez: u.ns ? jz : jz + d * probe, pen: 8 });
    opts.push({ ns: u.ns, line: u.line, dir: -u.dir, cls: u.cls, ex: u.ns ? jx : jx - u.dir * probe, ez: u.ns ? jz - u.dir * probe : jz, pen: 160 });
    let best = opts[0], bd = Infinity;
    for (const q of opts) { const d = Math.hypot(q.ex - px, q.ez - pz) + q.pen + Math.random() * 6; if (d < bd) { bd = d; best = q; } }
    if (best.ns === u.ns && best.dir === u.dir) { toJunction(u, u.jl + u.dir); return; }
    // turn (or turn back): drive to where the two lanes cross, then on along the new road
    const nl = best.line + latOf(best.ns, best.dir, best.cls), ol = u.line + latOf(u.ns, u.dir, u.cls);
    if (u.ns) { u.tx = ol; u.tz = best.ns ? u.jl - u.dir * 4 : nl; } else { u.tx = best.ns ? nl : u.jl - u.dir * 4; u.tz = ol; }
    u.turn = { ns: best.ns, line: best.line, dir: best.dir, cls: best.cls }; u.uTurn = best.ns === u.ns;
  }
  /** back onto the nearest road, heading the player's way */
  function rejoin(u: Unit, px: number, pz: number) {
    const h = L.nearestRoad(u.x, u.z), ns = Math.abs(Math.sin(h.yaw)) < 0.5, A = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX);
    u.ns = ns; u.line = A.line; u.cls = L.clsOf(A, ns ? L.PHX : L.PHZ);
    u.dir = ((ns ? pz - u.z : px - u.x) >= 0) ? 1 : -1; u.chase = false;
    toJunction(u);
  }

  /** a roadblock across the player's road beyond the next junction at least 150 m ahead (and a spike strip before it
   *  from four stars); nothing if that road ends, is under water, or the player is not on a road */
  function makeRoadblock(p: PlayerState) {
    const h = L.nearestRoad(p.x, p.z); if (h.dist > 10) return false;
    const ns = Math.abs(Math.sin(h.yaw)) < 0.5, A = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX), line = A.line, cls = L.clsOf(A, ns ? L.PHX : L.PHZ);
    const dir = (ns ? Math.cos(p.yaw) : Math.sin(p.yaw)) >= 0 ? 1 : -1, along = ns ? p.z : p.x;
    const j = nextLine(along + dir * 150, dir, ns), jc = lineCls(j, ns), a = j + dir * (HW[jc] + 14);
    for (const q of [a, a - dir * 18]) { if (!roadAt(ns, line, q)) return false; }
    // across the road: two cars on a street, three on an avenue, four on a highway (clear of the viaduct's pillars)
    const hw = HW[cls], acr = cls === 0 ? [-2.9, 2.9] : cls === 1 ? [-6.4, 0, 6.4] : [-10.2, -3.7, 3.7, 10.2];
    blockCars.forEach((u, k) => {
      if (k >= acr.length) { u.on = false; return; }
      const c = acr[k] + (Math.random() - 0.5) * 0.6, x = ns ? line + c : a + (Math.random() - 0.5) * 1.2, z = ns ? a + (Math.random() - 0.5) * 1.2 : line + c;
      Object.assign(u, { on: true, x, z, y: L.height(x, z), yaw: (ns ? Math.PI / 2 : 0) + (Math.random() - 0.5) * 0.5, speed: 0, kx: 0, kz: 0, ks: 0, leave: false, life: 0 });
    });
    rb.on = true; rb.x = ns ? line : a; rb.z = ns ? a : line; rb.life = 0;
    for (const sp of spikes) { sp.on = false; sp.mesh.visible = false; }
    if (state.stars >= 4) { // a spike strip 16 m before it, all across the road
      const sp = spikes[0], sa = a - dir * 16, w = hw * 2 - 1;
      sp.on = true; sp.hit = false;
      if (ns) { sp.x0 = line - w / 2; sp.x1 = line + w / 2; sp.z0 = sa - 0.3; sp.z1 = sa + 0.3; } else { sp.x0 = sa - 0.3; sp.x1 = sa + 0.3; sp.z0 = line - w / 2; sp.z1 = line + w / 2; }
      const mx = (sp.x0 + sp.x1) / 2, mz = (sp.z0 + sp.z1) / 2;
      sp.mesh.position.set(mx, L.height(mx, mz) + 0.035, mz); sp.mesh.rotation.set(0, ns ? 0 : Math.PI / 2, 0); sp.mesh.scale.set(w, 1, 1);
      ((sp.mesh.material as THREE.MeshStandardMaterial).map as THREE.Texture).repeat.set(w / 1.6, 1); sp.mesh.visible = true;
    }
    emit({ type: 'roadblock' });
    return true;
  }
  function clearRoadblock() { rb.on = false; for (const u of blockCars) u.on = false; for (const sp of spikes) { sp.on = false; sp.mesh.visible = false; } }

  // ---------------------------------------------------------------- making and moving units
  const cam = new THREE.Vector3(), look = new THREE.Vector3();
  const inView = (x: number, z: number) => { const dx = x - cam.x, dz = z - cam.z, d = Math.hypot(dx, dz) || 1; return (dx * look.x + dz * look.z) / (d * (Math.hypot(look.x, look.z) || 1)) > 0.5; };
  function spawn(u: Unit, p: PlayerState) {
    for (let k = 0; k < 12; k++) {
      const a = Math.random() * TAU, r = u.kind === 'heli' ? 380 : 170 + Math.random() * 90, qx = p.x + Math.cos(a) * r, qz = p.z + Math.sin(a) * r;
      if (k < 8 && r < 260 && inView(qx, qz)) continue;
      if (u.kind === 'car') {
        const h = L.nearestRoad(qx, qz); if (h.dist > 90) continue;
        const ns = Math.abs(Math.sin(h.yaw)) < 0.5, A = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX);
        if (!roadAt(ns, A.line, ns ? h.z : h.x)) continue;
        Object.assign(u, { on: true, ns, line: A.line, cls: L.clsOf(A, ns ? L.PHX : L.PHZ), chase: false, leave: false, life: 0, speed: 20, stuck: 0, kx: 0, kz: 0, ks: 0 });
        u.dir = ((ns ? p.z - h.z : p.x - h.x) >= 0) ? 1 : -1;
        const l = u.line + latOf(ns, u.dir, u.cls); u.x = ns ? l : h.x; u.z = ns ? h.z : l; u.y = L.height(u.x, u.z);
        u.yaw = ns ? (u.dir > 0 ? 0 : Math.PI) : (u.dir > 0 ? Math.PI / 2 : -Math.PI / 2);
        toJunction(u); return true;
      }
      if (u.kind === 'boat') {
        if (WATER - L.height(qx, qz) < 2.5) continue;
        Object.assign(u, { on: true, x: qx, z: qz, y: WATER, yaw: Math.atan2(p.x - qx, p.z - qz), speed: 12, leave: false, life: 0, stuck: 0 }); return true;
      }
      Object.assign(u, { on: true, x: qx, z: qz, y: Math.max(p.y + 60, L.height(qx, qz) + 90), yaw: Math.atan2(p.x - qx, p.z - qz), vx: 0, vy: 0, vz: 0, speed: 0, leave: false, life: 0, stuck: 0 });
      return true;
    }
    return false;
  }
  /** steer a heading towards a point within a turn rate; returns the distance to it */
  function steer(u: Unit, tx: number, tz: number, rate: number, dt: number) {
    const want = Math.atan2(tx - u.x, tz - u.z), d = wrap(want - u.yaw);
    u.yaw = wrap(u.yaw + clamp(d, -rate * dt, rate * dt));
    return Math.hypot(tx - u.x, tz - u.z);
  }
  const lineClear = (x0: number, z0: number, x1: number, z1: number) => { for (let k = 1; k <= 4; k++) { const t = k / 5; if (o.solid(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 1)) return false; } return true; };

  function moveCar(u: Unit, p: PlayerState, dt: number, vmax: number) {
    const dx = p.x - u.x, dz = p.z - u.z, dp = Math.hypot(dx, dz);
    // close and nothing in between: straight at the player (cut in ahead of them a little)
    if (!u.leave && dp < 55 && lineClear(u.x, u.z, p.x, p.z)) { u.chase = true; u.offRoadT = 0; }
    else if (u.chase && (dp > 85 || (u.offRoadT += dt) > 4)) rejoin(u, p.x, p.z);
    let want = vmax;
    if (u.chase) {
      const lead = clamp(dp / 25, 0, 1), fx = Math.sin(p.yaw) * p.speed * lead, fz = Math.cos(p.yaw) * p.speed * lead;
      steer(u, p.x + fx, p.z + fz, Math.min(2.6, 18 / Math.max(3, u.speed)), dt);
      want = Math.min(vmax, Math.abs(p.speed) + 3 + Math.max(0, dp - 6) * 0.6);
      if (dp < 6.5) want = Math.min(want, Math.abs(p.speed) * 0.9);
      if (dp < 4.8) want = 0;
    } else {
      const tx = u.leave ? u.x + Math.sin(u.yaw) * 50 : p.x, tz = u.leave ? u.z + Math.cos(u.yaw) * 50 : p.z;
      const dj = Math.abs(u.jl - alongOf(u));
      if (!u.decided && dj < 75) decide(u, tx, tz);
      const d = steer(u, u.tx, u.tz, Math.min(2.4, 16 / Math.max(3, u.speed)), dt);
      if (u.turn) {
        const vt = u.uTurn ? 5 : 13; want = Math.min(vmax, Math.sqrt(vt * vt + 2 * 14 * Math.max(0, d - 5)));
        if (d < 2.5 + u.speed * 0.12) { const t = u.turn; u.ns = t.ns; u.line = t.line; u.dir = t.dir; u.cls = t.cls; toJunction(u); }
      } else if (dj < 1 || (u.dir * ((u.ns ? u.z : u.x) - u.jl) > 0)) toJunction(u, u.jl + u.dir);
    }
    // closing on the player from behind: ease off, so a touch is a nudge, not a wreck
    if (!u.leave && dp < 45 && dx * Math.sin(u.yaw) + dz * Math.cos(u.yaw) > 0) want = Math.min(want, Math.abs(p.speed) + 3 + Math.max(0, dp - 6) * 0.6);
    // keep off each other
    for (const q of cars) if (q !== u && q.on) { const ex = q.x - u.x, ez = q.z - u.z, d = Math.hypot(ex, ez); if (d < 9 && ex * Math.sin(u.yaw) + ez * Math.cos(u.yaw) > 0) want = Math.min(want, d < 5 ? 0 : q.speed); }
    u.speed += clamp(want - u.speed, -22 * dt, 13 * dt);
    // a knock from the player: pushed and spun, dying away
    const kd = Math.exp(-2.2 * dt); u.yaw = wrap(u.yaw + u.ks * dt); u.kx *= kd; u.kz *= kd; u.ks *= Math.exp(-3 * dt);
    const nx = u.x + (Math.sin(u.yaw) * u.speed + u.kx) * dt, nz = u.z + (Math.cos(u.yaw) * u.speed + u.kz) * dt;
    if (u.chase && o.solid(nx, nz, L.height(nx, nz) + 0.8)) { u.speed *= 0.3; rejoin(u, p.x, p.z); }
    else { u.x = nx; u.z = nz; }
    u.y = L.height(u.x, u.z);
    u.stuck = u.speed < 1 && dp > 30 ? u.stuck + dt : 0;
  }
  function moveHeli(u: Unit, p: PlayerState, dt: number, jet: boolean) {
    // over the player (behind them in a jet chase), above the roofs
    const bx = jet ? 0 : -Math.sin(p.yaw) * 22, bz = jet ? 0 : -Math.cos(p.yaw) * 22, tx = u.leave ? u.x + Math.sin(u.yaw) * 300 : p.x + bx, tz = u.leave ? u.z + Math.cos(u.yaw) * 300 : p.z + bz;
    const ex = tx - u.x, ez = tz - u.z, d = Math.hypot(ex, ez) || 1, vmax = jet ? 88 : 60, sp = Math.min(vmax, d * 0.9);
    const wx = ex / d * sp, wz = ez / d * sp, a = 20 * dt;
    u.vx += clamp(wx - u.vx, -a, a); u.vz += clamp(wz - u.vz, -a, a);
    const floor = o.topAt(u.x + u.vx * 1.5, u.z + u.vz * 1.5, 28) + 22, ty = Math.max(floor, jet ? p.y : p.y + 26);
    u.vy += clamp(clamp((ty - u.y) * 1.4, -14, 18) - u.vy, -25 * dt, 25 * dt);
    u.x += u.vx * dt; u.y = Math.max(floor - 6, u.y + u.vy * dt); u.z += u.vz * dt;
    const hs = Math.hypot(u.vx, u.vz), face = hs > 6 ? Math.atan2(u.vx, u.vz) : Math.atan2(p.x - u.x, p.z - u.z);
    const turn = wrap(face - u.yaw); u.yaw = wrap(u.yaw + clamp(turn, -1.4 * dt, 1.4 * dt));
    u.pitch += (clamp(hs / vmax, 0, 1) * 0.28 - u.pitch) * (1 - Math.exp(-3 * dt)); u.roll += (-clamp(turn, -0.5, 0.5) * 0.7 - u.roll) * (1 - Math.exp(-3 * dt));
    u.speed = hs;
  }
  function moveBoat(u: Unit, p: PlayerState, dt: number) {
    const dp = Math.hypot(p.x - u.x, p.z - u.z), tx = u.leave ? u.x + Math.sin(u.yaw) * 80 : p.x, tz = u.leave ? u.z + Math.cos(u.yaw) * 80 : p.z;
    let want = Math.atan2(tx - u.x, tz - u.z), ok = false;
    for (const off of [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4]) { const h = want + off; if (WATER - L.height(u.x + Math.sin(h) * 16, u.z + Math.cos(h) * 16) > 1.4) { want = h; ok = true; break; } }
    const rate = Math.min(1.8, 30 / Math.max(4, u.speed));
    u.yaw = wrap(u.yaw + clamp(wrap(want - u.yaw), -rate * dt, rate * dt));
    // come in fast, then ease up alongside (a boat cannot stop on the spot)
    let sp = ok ? 33 : 0; if (!u.leave) { sp = Math.min(sp, Math.abs(p.speed) + Math.max(0, dp - 7) * 0.9); if (dp < 8) sp = Math.min(sp, Math.abs(p.speed) * 0.9); }
    u.speed += clamp(sp - u.speed, -14 * dt, 9 * dt);
    const nx = u.x + Math.sin(u.yaw) * u.speed * dt, nz = u.z + Math.cos(u.yaw) * u.speed * dt;
    if (WATER - L.height(nx, nz) > 0.9) { u.x = nx; u.z = nz; } else u.speed = 0;
    u.y = WATER + Math.sin(u.life * 2.1 + u.phase) * 0.05; u.pitch = -clamp(u.speed / 33, 0, 1) * 0.06; u.roll = Math.sin(u.life * 1.3 + u.phase) * 0.03;
  }

  // ---------------------------------------------------------------- the chase
  const state: PoliceState = { stars: 0, seen: false, catching: 0, units: [] };
  let unseen = 0, bust = 0, lastMedium: Kind = 'car', warming = false, hadHalos = false;
  /** where the units head: the player while someone can see them; once out of sight, where they were last seen, then
   *  places round it (a search). The movement code reads it like the player (x, y, z, yaw, speed). */
  const goal = { x: 0, y: 0, z: 0, yaw: 0, speed: 0 }, last = { x: 0, y: 0, z: 0 };
  let searchT = 0, dispatch = false;
  /** someone has seen the player since the crime (until then the escape clock waits: they know where the call came from) */
  let contact = false, sinceCrime = 0;
  // the patrol cars as movers for the crash module: knocked about by the player's vehicle, and a crime to ram
  const movers: Mover[] = allCars.map(u => ({ x: 0, z: 0, yaw: 0, hx: shapeOf(u.slot).t.W / 2, hz: shapeOf(u.slot).t.L / 2, vx: 0, vz: 0, m: 1.7, on: false,
    hit(dvx: number, dvz: number, spin: number) {
      u.kx += dvx; u.kz += dvz; u.ks += spin;
      // a crime only when the player drove into it: the knock sends it the way the player is going (a patrol car that
      // runs into the player's back is knocked backwards against it)
      const dv = Math.hypot(dvx, dvz);
      if (dv > 2.5 && state.stars > 0 && Math.abs(playerSpeed) > 7 && (dvx * Math.sin(playerYaw) + dvz * Math.cos(playerYaw)) * Math.sign(playerSpeed) > 0.6 * dv) police.crime(u.x, u.z);
    } }));
  let playerSpeed = 0, playerYaw = 0;
  const unitViews = units.map(() => ({ x: 0, z: 0, kind: 'car' as Kind }));
  function clear() {
    for (const u of units) u.on = false;
    clearRoadblock();
    state.stars = 0; state.seen = false; state.catching = 0; unseen = 0; bust = 0; dispatch = false; contact = false; sinceCrime = 0;
  }

  const police: Police & { units: Unit[] } = {
    units, state,
    crime(_x: number, _z: number) {
      const s = Math.min(5, state.stars + 1);
      if (s !== state.stars) { state.stars = s; emit({ type: 'wanted', stars: s }); }
      unseen = 0; dispatch = true; sinceCrime = 0;
    },
    clear,
    movers,
    /** (a respray shop) they have lost the player: the stars go and the units leave */
    lose() { state.stars = 0; bust = 0; state.catching = 0; contact = false; unseen = 0; for (const u of units) if (u.on) u.leave = true; },
    on(cb: (e: PoliceEvent) => void) { subs.push(cb); return () => { const i = subs.indexOf(cb); if (i >= 0) subs.splice(i, 1); }; },
    /** draw one of each, out of sight, so their pipelines are built behind the loading screen */
    warm(on: boolean) { warming = on; },
    update(dt: number, p: PlayerState, x: { wrecked: boolean; camera: THREE.Camera }) {
      x.camera.getWorldPosition(cam); x.camera.getWorldDirection(look); playerSpeed = p.speed; playerYaw = p.yaw;
      const medium: Kind = p.busy ? lastMedium : p.form === 'jet' ? 'heli' : p.form === 'boat' ? 'boat' : 'car';
      if (medium !== lastMedium && unseen < 3 && state.stars > 0) dispatch = true; // changed vehicle in front of them: the matching units come
      lastMedium = medium;
      const vmax = 44 + state.stars * 2;
      // ---- who should be out
      if (dt > 0) {
        for (const k of ['car', 'heli', 'boat'] as Kind[]) {
          // units are sent on a crime (or a change of vehicle in front of them); reinforcements only while one sees the player
          // (from three stars a helicopter joins a chase on the roads too)
          const need = state.stars > 0 && k === medium ? COUNT[k][state.stars] : state.stars >= 3 && k === 'heli' && medium === 'car' ? 1 : 0, more = dispatch || state.seen;
          let n = 0;
          for (const u of units) if (u.on && u.kind === k && !u.leave) { if (n >= need) u.leave = true; else n++; }
          if (more) for (const u of units) if (n < need && !u.on && u.kind === k && spawn(u, p)) n++;
          if (k === medium && n >= need) dispatch = false;
        }
      }
      // ---- move
      let near = Infinity, seen = false, catching = false, heliLock = false;
      if (unseen < 1.5) { goal.x = p.x; goal.y = p.y; goal.z = p.z; goal.yaw = p.yaw; goal.speed = p.speed; last.x = p.x; last.y = p.y; last.z = p.z; searchT = 0; }
      else if ((searchT -= dt) <= 0) { // search: the last place they saw the player, then round about it
        searchT = 9; const a = Math.random() * TAU, r = unseen < 6 ? 0 : 60 + Math.random() * 160;
        goal.x = last.x + Math.cos(a) * r; goal.z = last.z + Math.sin(a) * r; goal.y = last.y; goal.speed = 0;
      }
      const G0 = goal as unknown as PlayerState;
      if (dt > 0) for (const u of units) {
        if (!u.on) continue;
        u.life += dt;
        if (u.kind === 'car') moveCar(u, G0, dt, vmax); else if (u.kind === 'heli') moveHeli(u, G0, dt, medium === 'heli'); else moveBoat(u, G0, dt);
        const d = Math.hypot(p.x - u.x, p.z - u.z), d3 = Math.hypot(d, p.y - u.y);
        // gone too far, stuck, or done: away with it (it comes back nearer if it is still needed)
        if (d > (u.kind === 'heli' ? 900 : 520) || u.stuck > 6 || (u.leave && ((d > 150 && !inView(u.x, u.z)) || u.life > 60))) { u.on = false; continue; }
        if (u.leave) continue;
        near = Math.min(near, d3);
        if (d3 < SIGHT[u.kind]) seen = true;
        const slow = Math.abs(p.speed) < 3.2;
        if ((u.kind === 'car' && d < 7.5 && slow && !p.busy) || (u.kind === 'boat' && d < 11 && slow) || (x.wrecked && d < 35 && u.kind !== 'heli')) catching = true;
        if (u.kind === 'heli' && medium === 'heli' && d3 < 75) heliLock = true;
      }
      if (state.stars > 0 && dt > 0) {
        // ---- busted: held still beside them, or a helicopter on the tail of a jet
        bust = catching ? bust + dt / 1.6 : heliLock ? bust + dt / 5 : Math.max(0, bust - dt * 0.6);
        state.catching = Math.min(1, bust);
        if (bust >= 1) { const s = state.stars; for (const u of units) if (u.on) u.leave = true; state.stars = 0; bust = 0; state.catching = 0; contact = false; emit({ type: 'busted', stars: s, fine: 50 + 75 * s }); }
        // ---- out of their sight long enough: they give up
        state.seen = seen; if (seen) contact = true; sinceCrime += dt;
        unseen = seen || (!contact && sinceCrime < 45) ? 0 : unseen + dt;
        if (state.stars > 0 && unseen > 8 + 3 * state.stars) { state.stars = 0; for (const u of units) if (u.on) u.leave = true; contact = false; emit({ type: 'escaped' }); }
      }
      // ---- the roadblock: made ahead of a fast player at three stars and up, dropped once passed or the chase cools
      if (dt > 0) {
        rb.cool -= dt;
        if (!rb.on && state.stars >= 3 && rb.cool <= 0 && medium === 'car' && !p.busy && Math.abs(p.speed) > 8) { if (!makeRoadblock(p)) rb.cool = 3; }
        if (rb.on) {
          rb.life += dt;
          const d = Math.hypot(p.x - rb.x, p.z - rb.z);
          if ((d > 240 && rb.life > 8 && !inView(rb.x, rb.z)) || rb.life > 80 || state.stars < 3) { clearRoadblock(); rb.cool = 25; }
          for (const u of blockCars) if (u.on) { const kd = Math.exp(-2.2 * dt); u.x += u.kx * dt; u.z += u.kz * dt; u.yaw = wrap(u.yaw + u.ks * dt); u.kx *= kd; u.kz *= kd; u.ks *= Math.exp(-3 * dt); u.y = L.height(u.x, u.z); }
          // over the spike strip on wheels: the tyres go (once a strip)
          for (const sp of spikes) if (sp.on && !sp.hit && !p.busy && (p.form === 'car' || p.form === 'bike') && p.alt < 1 && p.x > sp.x0 - 1.2 && p.x < sp.x1 + 1.2 && p.z > sp.z0 - 1.2 && p.z < sp.z1 + 1.2) { sp.hit = true; emit({ type: 'spiked' }); }
        }
      }
      // ---- to the GPU
      if (Math.abs(p.x - ax) > 2048 || Math.abs(p.z - az) > 2048) { ax = Math.round(p.x / 1024) * 1024; az = Math.round(p.z / 1024) * 1024; carMesh.position.set(ax, 0, az); barMesh.position.set(ax, 0, az); }
      const t = (time as unknown as { value: number }).value;
      let nc = 0; halos.clear();
      const lamp = (u: Unit, l: Lamps) => {
        const c = Math.cos(u.yaw), s = Math.sin(u.yaw), cp = Math.cos(u.pitch), sp = Math.sin(u.pitch);
        for (const [lx, ly, lz, red] of l) {
          if (!flashOn(t, u.phase, red === 1)) continue;
          const y2 = ly * cp - lz * sp, z2 = ly * sp + lz * cp; // the nose dips (pitch) before the heading turns it
          halos.add(u.x + c * lx + s * z2, u.y + y2, u.z - s * lx + c * z2, red ? 2.2 : 2.6, red ? 0xff2a1a : 0x2a5aff, 1.6, 900);
        }
      };
      for (const u of allCars) {
        if (!u.on) continue;
        const i = nc++, c = Math.cos(u.yaw), s = Math.sin(u.yaw);
        cP[i * 4] = u.x - ax; cP[i * 4 + 1] = u.y; cP[i * 4 + 2] = u.z - az; cP[i * 4 + 3] = u.yaw;
        const sh = shapeOf(u.slot), ROOF = sh.roof;
        cM[i * 4] = 0xf4f4f2; cM[i * 4 + 1] = KINDS[u.slot % 2]; cM[i * 4 + 2] = LIVERY; cM[i * 4 + 3] = 0;
        const rz = ROOF.z;
        lP[i * 4] = u.x - ax + s * rz; lP[i * 4 + 1] = u.y + ROOF.yt - 0.01; lP[i * 4 + 2] = u.z - az + c * rz; lP[i * 4 + 3] = u.yaw;
        lF[i * 4] = u.phase; lF[i * 4 + 1] = u.leave ? 0 : 1;
        if (!u.leave) for (const [lx, red] of [[0.29, 1], [-0.29, 0]]) if (flashOn(t, u.phase, red === 1)) halos.add(u.x + s * rz + c * lx, u.y + ROOF.yt + 0.08, u.z + c * rz - s * lx, 1.9, red ? 0xff2a1a : 0x2a5aff, 1.6, 900);
      }
      if (warming && nc === 0) { nc = 1; cP.fill(0, 0, 4); cP[1] = -1e4; cM[0] = 0xffffff; cM[1] = KINDS[0]; lP.fill(0, 0, 4); lP[1] = -1e4; }
      carGeo.instanceCount = barGeo.instanceCount = nc;
      for (const a of [cPa, cMa, lPa, lFa]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, nc) * 4); a.needsUpdate = true; }
      helis.forEach((u, i) => {
        const m = heliM[i]; m.group.visible = u.on || warming;
        if (!u.on) { if (warming) m.group.position.set(cam.x, -1e4, cam.z); return; }
        m.group.position.set(u.x, u.y, u.z); m.group.rotation.set(u.pitch, u.yaw, u.roll, 'YXZ');
        m.rotor.rotation.y += dt * 38; m.tail.rotation.x += dt * 60;
        if (!u.leave) lamp(u, m.lamps);
      });
      boats.forEach((u, i) => {
        const m = boatM[i]; m.group.visible = u.on || warming;
        if (!u.on) { if (warming) m.group.position.set(cam.x, -1e4, cam.z); return; }
        m.group.position.set(u.x, u.y, u.z); m.group.rotation.set(u.pitch, u.yaw, u.roll, 'YXZ');
        if (!u.leave) lamp(u, m.lamps);
      });
      if (warming && halos.n === 0) halos.add(cam.x, -1e4, cam.z, 1, 0, 0, 1);
      if (halos.n || hadHalos) { glowLayer.set(0, halos.n ? halos : null); hadHalos = halos.n > 0; }
      // ---- the patrol cars are solid to the player (movers); what the map and the HUD show
      allCars.forEach((u, i) => { const m = movers[i]; m.on = u.on; m.x = u.x; m.z = u.z; m.yaw = u.yaw; m.vx = Math.sin(u.yaw) * u.speed + u.kx; m.vz = Math.cos(u.yaw) * u.speed + u.kz; });
      // the searchlights: after dusk, from each helicopter in the chase down to the player (wandering a little)
      const dk = clamp(o.lights?.() ?? 0, 0, 1); dark.value = dk;
      helis.forEach((u, i) => {
        const B = beams[i], show = u.on && !u.leave && dk > 0.15; B.b.visible = B.q.visible = show || warming; if (!show) { if (warming) { B.b.position.set(cam.x, -1e4, cam.z); B.q.position.set(cam.x, -1e4, cam.z); } return; }
        const tx = p.x + Math.sin(t * 0.7 + u.phase) * 2.5, tz = p.z + Math.cos(t * 0.53 + u.phase) * 2.5, ty = p.y + 0.15, sx = u.x, sy = u.y - 1.3, sz = u.z;
        V1.set(tx - sx, ty - sy, tz - sz); const len = V1.length(); V1.divideScalar(len || 1);
        B.b.position.set(sx, sy, sz); B.b.quaternion.setFromUnitVectors(UPN, V1); B.b.scale.set(6.5, len, 6.5);
        B.q.position.set(tx, ty, tz); B.q.scale.setScalar(7.5);
      });
      let nu = 0; state.units.length = 0;
      for (const u of units) if (u.on && !u.leave) { const v = unitViews[nu++]; v.x = u.x; v.z = u.z; v.kind = u.kind; state.units.push(v); }
      void near;
    },
  };
  return police;
}
