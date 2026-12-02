// Traffic: cars driving the streets round the vehicle, built from the parked cars' bodies (car-shapes.ts, props-geo.ts).
// Each keeps to a lane on the right of its road (one each way on streets, two on avenues and highways), takes a way at
// each junction, stops at the big junctions' reds (layout.ts sigState: the same clock the signal poles show), gives way
// at the small ones, keeps its distance from what is ahead (other cars, the police, the player, someone in the road),
// pulls over for a patrol car in a chase, and can be knocked about by the player (movers for the crash module). At dusk
// the headlights and tail lights come on; the brake lights show by day too.
// The pool is fixed: a car left too far behind is taken away and put back on a road further on, out of sight.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { time } from 'three/tsl';
import { G, HW, WATER, newAxis, sigOff, sigState, Cell, type City, type Roads } from './layout';
import { carGeometry, carMaterial } from './props-geo';
import { CAR_TYPES } from './car-shapes';
import { createGlowLayer, Glows } from '../world/light-glow';
import type { PlayerState, Mover, Traffic } from '../core/contract';

const TAU = Math.PI * 2;
const wrap = (a: number) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** lanes each way by road class (metres from the centre line, the inner one first): streets one, avenues and highways two */
const LANES = [[2.2], [1.8, 5.3], [2.8, 6.4]];
/** cruising speed by road class, m/s (40, 54 and 80 km/h) */
const VMAX = [11, 15, 22];
/** the parked mix: saloon, hatchback, SUV, van, taxi (car-shapes.ts order), as running shares; their paints */
const MIX = [0.34, 0.63, 0.85, 0.96, 1];
const PAINT = [0xd8d8d8, 0x1a1a1e, 0x8a8f96, 0xb02020, 0x1e3a70, 0xf2f2f0, 0x3a3f46, 0x6a1e1e, 0x2a5a3a, 0xc8a050, 0x204060, 0x909498];

interface Turn { ns: boolean; line: number; dir: number; cls: number; ln: number; tx: number; tz: number }
interface Car {
  on: boolean; x: number; y: number; z: number; yaw: number; speed: number;
  /** the road: along z (ns) or x at `line`, going `dir`, its class, which lane; the junction ahead (line, class) */
  ns: boolean; line: number; dir: number; cls: number; ln: number; jl: number; jc: number; decided: boolean; turn: Turn | null;
  k: number; tint: number; hx: number; hz: number;
  /** a knock: push and spin dying away, and a moment before it drives again */
  kx: number; kz: number; ks: number; stun: number;
  /** waiting to cross (seconds), braking (0..1), pulled over for the police (0..1), stood still (seconds), its own pace */
  wait: number; brake: number; pull: number; still: number; pace: number;
  /** held up behind something stopped that is not waiting at a light (the player, a knocked car): how long, and how far
   *  out it has swung to get past (0..1) */
  blockT: number; pass: number;
  /** its place in the pool; the car that stopped it last (-1: none, or not a car of the pool); a car it ignores for a
   *  moment to get out of a stand-off (two cars each waiting for the other) */
  id: number; blocker: number; ignore: number; ignoreT: number;
  /** stopped for a reason of the road's: at a red, giving way, or queueing behind a car that is (a jam is not). `ld`: how
   *  many cars back from the one at the red (in a ring of cars stopping each other it climbs every frame, so a jam is
   *  never taken for a queue) */
  legit: boolean; ld: number;
}
const blank = (): Car => ({ on: false, x: 0, y: 0, z: 0, yaw: 0, speed: 0, ns: true, line: 0, dir: 1, cls: 0, ln: 0, jl: 0, jc: 0, decided: false, turn: null, k: 0, tint: 0, hx: 1, hz: 2.3, kx: 0, kz: 0, ks: 0, stun: 0, wait: 0, brake: 0, pull: 0, still: 0, pace: 1, blockT: 0, pass: 0, id: 0, blocker: -1, ignore: -1, ignoreT: 0, legit: false, ld: 99 });

/** someone on foot, as the crowd keeps them (only what the traffic reads) */
interface Walker { on: boolean; st: number; x: number; z: number; px: number; pz: number }
export interface TrafficOpts {
  low: boolean;
  /** the people (to stop for whoever is in the road) */
  people?: () => readonly Walker[];
  /** the police: their cars (to keep behind, and pull over for in a chase) and how wanted the player is */
  police?: { movers: readonly Mover[]; state: { stars: number } };
  /** how dark it is, 0 (day) to 1: the headlights */
  lights(): number;
  /** other cars to keep behind (racing rivals) */
  extra?: readonly Mover[];
}

export function createTraffic(group: THREE.Group, L: City, o: TrafficOpts): Traffic {
  const { SX, SZ } = L.salts;
  const N = o.low ? 36 : 70, R = o.low ? 240 : 300, NEAR = o.low ? 45 : 70;
  const AX = newAxis(), RS: Roads = { x: newAxis(), z: newAxis(), cx: 0, cz: 0, ex: 0, ez: 0, cell: Cell.NORMAL };
  const cars = Array.from({ length: N }, blank); cars.forEach((c, i) => { c.id = i; });

  // ---------------------------------------------------------------- what is drawn: near (the detailed body) and far
  const cP = new Float32Array(N * 4), cM = new Float32Array(N * 4);
  const cPa = new THREE.InstancedBufferAttribute(cP, 4), cMa = new THREE.InstancedBufferAttribute(cM, 4);
  cPa.setUsage(THREE.DynamicDrawUsage); cMa.setUsage(THREE.DynamicDrawUsage);
  const meshes = (['near', 'far'] as const).map(lod => {
    const g = carGeometry(lod === 'near'); g.setAttribute('cP', cPa); g.setAttribute('cM', cMa); g.instanceCount = 0;
    const mat = carMaterial({ hi: lod === 'near', lod }); (mat.userData.lodR as any).value = NEAR;
    const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; m.name = 'traffic ' + lod;
    group.add(m); return m;
  });
  const glowLayer = createGlowLayer(group, N * 4 + 4), lamps = new Glows(N * 4 + 4);
  let ax = 0, az = 0, warming = false, hadLamps = false;

  // ---------------------------------------------------------------- the street grid
  const latOf = (ns: boolean, dir: number, off: number) => (ns ? -dir : dir) * off;
  function nextLine(a: number, dir: number, ns: boolean) {
    const A = L.axis(a + dir * 0.05, ns ? SZ : SX, AX);
    const k = dir > 0 ? Math.floor(A.u / A.sp) + 1 : Math.ceil(A.u / A.sp) - 1;
    return A.i * G + k * A.sp;
  }
  const lineCls = (v: number, ns: boolean) => L.clsOf(L.axis(v + 1e-3, ns ? SZ : SX, AX), ns ? L.PHZ : L.PHX);
  const roadAt = (ns: boolean, line: number, along: number) => (ns ? L.roads(line + 0.01, along, RS).ex : L.roads(along, line + 0.01, RS).ez) > 0 && L.height(ns ? line : along, ns ? along : line) > WATER + 0.3;
  const alongOf = (c: Car) => (c.ns ? c.z : c.x);
  const laneOff = (c: { cls: number; ln: number }) => LANES[c.cls][Math.min(c.ln, LANES[c.cls].length - 1)];
  function toJunction(c: Car, from = alongOf(c)) { c.jl = nextLine(from, c.dir, c.ns); c.jc = lineCls(c.jl, c.ns); c.decided = false; c.turn = null; c.wait = 0; }
  /** at a junction: straight on most often, a turn sometimes, back only where nothing else goes on */
  function decide(c: Car) {
    c.decided = true;
    const opts: Turn[] = [], w: number[] = [];
    const add = (t: Turn, p: number) => { opts.push(t); w.push(p); };
    if (roadAt(c.ns, c.line, c.jl + c.dir * (HW[c.jc] + 14))) add({ ns: c.ns, line: c.line, dir: c.dir, cls: c.cls, ln: c.ln, tx: 0, tz: 0 }, 0.6);
    for (const d of [1, -1]) if (roadAt(!c.ns, c.jl, c.line + d * (HW[c.cls] + 14))) {
      // a right turn takes the outer lane, a left turn the inner one (heading +z the right is -x; heading +x it is +z)
      const right = c.ns ? d === -c.dir : d === c.dir;
      add({ ns: !c.ns, line: c.jl, dir: d, cls: c.jc, ln: right ? LANES[c.jc].length - 1 : 0, tx: 0, tz: 0 }, 0.2);
    }
    if (!opts.length) add({ ns: c.ns, line: c.line, dir: -c.dir, cls: c.cls, ln: 0, tx: 0, tz: 0 }, 1);
    let r = Math.random() * w.reduce((a, b) => a + b, 0), t = opts[0];
    for (let i = 0; i < opts.length; i++) { r -= w[i]; if (r <= 0) { t = opts[i]; break; } }
    if (t.ns === c.ns && t.dir === c.dir) return; // straight on: nothing to do until it is through
    // a turn (or back): drive to where the two lanes cross, then on along the new road
    const nl = t.line + latOf(t.ns, t.dir, laneOff(t)), ol = c.line + latOf(c.ns, c.dir, laneOff(c));
    if (c.ns) { t.tx = ol; t.tz = t.ns ? c.jl - c.dir * 4 : nl; } else { t.tx = t.ns ? nl : c.jl - c.dir * 4; t.tz = ol; }
    c.turn = t;
  }
  /** back onto the nearest road's lane, the way it is facing (after a knock, or put down somewhere) */
  function rejoin(c: Car) {
    const h = L.nearestRoad(c.x, c.z), ns = Math.abs(Math.sin(h.yaw)) < 0.5, A = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX);
    c.ns = ns; c.line = A.line; c.cls = L.clsOf(A, ns ? L.PHX : L.PHZ); c.ln = Math.min(c.ln, LANES[c.cls].length - 1);
    c.dir = (ns ? Math.cos(c.yaw) : Math.sin(c.yaw)) >= 0 ? 1 : -1;
    toJunction(c);
  }

  // ---------------------------------------------------------------- putting cars down
  const cam = new THREE.Vector3(), look = new THREE.Vector3();
  const inView = (x: number, z: number) => { const dx = x - cam.x, dz = z - cam.z, d = Math.hypot(dx, dz) || 1; return (dx * look.x + dz * look.z) / (d * (Math.hypot(look.x, look.z) || 1)) > 0.35; };
  function place(c: Car, p: PlayerState, r0: number, r1: number, hide: boolean) {
    for (let k = 0; k < 14; k++) {
      const a = Math.random() * TAU, r = r0 + Math.random() * (r1 - r0), qx = p.x + Math.cos(a) * r, qz = p.z + Math.sin(a) * r;
      if (hide && inView(qx, qz) && r < 240) continue;
      const h = L.nearestRoad(qx, qz); if (h.dist > 70) continue;
      const ns = Math.abs(Math.sin(h.yaw)) < 0.5, A = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX), line = A.line, along = ns ? h.z : h.x;
      if (!roadAt(ns, line, along)) continue;
      const B = L.axis(along + 1e-3, ns ? SZ : SX, AX); if (Math.abs(B.d) < HW[L.clsOf(B, ns ? L.PHZ : L.PHX)] + 9) continue; // not in a junction
      const cls = L.clsOf(A, ns ? L.PHX : L.PHZ), dir = Math.random() < 0.5 ? 1 : -1, ln = Math.floor(Math.random() * LANES[cls].length);
      const l = line + latOf(ns, dir, LANES[cls][ln]), x = ns ? l : along, z = ns ? along : l;
      if (Math.hypot(x - p.x, z - p.z) < 30) continue;
      if (cars.some(q => q.on && q !== c && Math.abs(q.x - x) < 14 && Math.abs(q.z - z) < 14)) continue;
      const u = Math.random(), kk = MIX.findIndex(m => u < m), T = CAR_TYPES[kk];
      Object.assign(c, { on: true, x, z, y: L.height(x, z), ns, line, dir, cls, ln, k: kk, tint: PAINT[Math.floor(Math.random() * PAINT.length)], hx: T.W / 2, hz: T.L / 2,
        kx: 0, kz: 0, ks: 0, stun: 0, wait: 0, brake: 0, pull: 0, still: 0, pace: 0.85 + Math.random() * 0.25, blockT: 0, pass: 0, blocker: -1, ignore: -1, ignoreT: 0 });
      c.yaw = ns ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? Math.PI / 2 : -Math.PI / 2);
      c.speed = VMAX[cls] * c.pace * 0.8;
      toJunction(c);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- driving
  const OB = { x: 0, z: 0, vx: 0, vz: 0, hz: 0 };
  let sigT = 0, stars = 0, px = 0, pz = 0, pvx = 0, pvz = 0, pOn = false;
  function drive(c: Car, dt: number) {
    const along = alongOf(c), toJ = c.dir * (c.jl - along);
    // what is ahead is judged along the road (along its heading while it turns), so swinging out to pass does not make
    // what it passes look out of the way before it is
    let fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    let want = VMAX[c.cls] * c.pace;
    if (c.stun > 0) { c.stun -= dt; want = 0; if (c.stun <= 0) { const lat = (c.ns ? c.x : c.z) - (c.line + latOf(c.ns, c.dir, laneOff(c))), off = wrap(c.yaw - (c.ns ? (c.dir > 0 ? 0 : Math.PI) : (c.dir > 0 ? Math.PI / 2 : -Math.PI / 2))); if (Math.abs(lat) > 1.5 || Math.abs(off) > 0.5) rejoin(c); } }
    if (!c.decided && toJ < 40) decide(c);
    // ---- where to: along the lane ahead, or round the corner
    let tx: number, tz: number;
    if (c.turn) {
      tx = c.turn.tx; tz = c.turn.tz;
      const d = Math.hypot(tx - c.x, tz - c.z), back = c.turn.ns === c.ns;
      want = Math.min(want, Math.sqrt((back ? 16 : 49) + 2 * 3.5 * Math.max(0, d - 3)));
      if (d < 2.2 + c.speed * 0.15) { const t = c.turn; c.ns = t.ns; c.line = t.line; c.dir = t.dir; c.cls = t.cls; c.ln = t.ln; toJunction(c); }
    } else {
      if (toJ < -2) toJunction(c, c.jl + c.dir); // through the junction: the next one
      const la = c.pass > 0.1 && c.speed < 4 ? 2.6 : 6 + c.speed * 0.55, lat = c.line + latOf(c.ns, c.dir, laneOff(c) + c.pull * 1.7 - c.pass * 3.2), a = alongOf(c) + c.dir * la; // (swinging out to pass: a sharper aim)
      tx = c.ns ? lat : a; tz = c.ns ? a : lat;
    }
    // ---- the junction ahead: a red (or an amber it can stop for) at the big ones; give way at the small ones
    const stopAt = toJ - (HW[c.jc] + 4.5);
    let stopAtFree = true, sigStop = false; // (not waiting at a light or giving way: whatever is ahead is not queueing for the junction)
    if (stopAt > -1.5 && toJ < 70) {
      let stop = false;
      if (c.cls > 0 && c.jc > 0) {
        const jx = c.ns ? c.line : c.jl, jz = c.ns ? c.jl : c.line, s = sigState(c.ns, sigOff(jx, jz), sigT);
        stop = s === 2 || (s === 1 && stopAt > c.speed * c.speed / 9);
      } else if (stopAt < 14 && c.jc >= c.cls) {
        // a small junction: wait while a car crossing on the other road is in it (not for ever: a stand-off goes after 4 s)
        const jx = c.ns ? c.line : c.jl, jz = c.ns ? c.jl : c.line, hxJ = HW[c.ns ? c.cls : c.jc] + 1.5, hzJ = HW[c.ns ? c.jc : c.cls] + 1.5;
        stop = cars.some(q => q.on && q !== c && q.ns !== c.ns && Math.abs(q.x - jx) < hxJ + 4 && Math.abs(q.z - jz) < hzJ + 4 && q.speed > 0.5);
        if (stop) { c.wait += dt; if (c.wait > 4) stop = false; } else c.wait = 0;
      }
      if (stop) { want = Math.min(want, Math.sqrt(2 * 4 * Math.max(0, stopAt - 0.5))); stopAtFree = false; sigStop = true; }
      if (stopAt < 30) stopAtFree = false;
    }
    // ---- what is ahead in its path: other cars, the police, the player, people in the road
    if (!c.turn) { fx = c.ns ? 0 : c.dir; fz = c.ns ? c.dir : 0; }
    const reach = c.turn ? 2.6 : 1.7;
    let blocked = false, passing = false;
    /** something ahead. `odd`: it may stand still for no reason of the road's (the player, a knocked car): held up behind
     *  one for a moment, the car swings out to its left at a crawl until it has a car's width of room, goes by, and stays
     *  out until it is past */
    let stopBy = -1;
    const ahead = (ox: number, oz: number, ovx: number, ovz: number, ohz: number, odd = false, who = -1) => {
      const dx = ox - c.x, dz = oz - c.z, al = dx * fx + dz * fz, lt = dx * fz - dz * fx, vo = Math.max(0, ovx * fx + ovz * fz); // (lt: to its left)
      if (odd && vo < 0.6 && al > -(c.hz + ohz + 3) && al - c.hz - ohz < 14 && Math.abs(lt) < 3.6) {
        passing = true;
        if (al > 0 && Math.abs(lt) < reach) blocked = true;
        if (c.pass > 0.3) { if (Math.abs(lt) > c.hx + 1.2 || al <= 0) return; want = Math.min(want, al - c.hz - ohz > 0.6 ? 1.6 : 0); return; }
      }
      if (al <= 0 || al > 42 || Math.abs(lt) > reach) return;
      const gap = al - c.hz - ohz - (odd && vo < 0.6 ? 2.5 : 0), s = 3 + c.speed * 0.9; // (stopped short of an odd one: room to swing out)
      if (gap < 1.2) want = 0;
      else { want = Math.min(want, vo + Math.sqrt(2 * 5 * Math.max(0, gap - 2))); if (gap < s) want = Math.min(want, vo * gap / s + (gap - 1.2) * 0.4); }
      if (want < 0.3) stopBy = who;
    };
    for (const q of cars) if (q.on && q !== c && !(q.id === c.ignore && c.ignoreT > 0) && Math.abs(q.x - c.x) < 44 && Math.abs(q.z - c.z) < 44) ahead(q.x, q.z, Math.sin(q.yaw) * q.speed, Math.cos(q.yaw) * q.speed, q.hz, q.stun > 0 || q.blockT > 2, q.id);
    c.blocker = stopBy; c.ignoreT = Math.max(0, c.ignoreT - dt);
    c.ld = sigStop ? 0 : stopBy >= 0 ? Math.min(99, cars[stopBy].ld + 1) : 99; c.legit = c.ld < 16;
    // a jam (stopped a while, and not at a red or queueing for one: a stand-off, a knot at a junction): it goes, ignoring
    // what stopped it for a moment, and straightens up; the knot comes undone. A queue at a red is left to wait
    if (c.still > 8 && !c.legit && c.blocker >= 0 && c.ignoreT <= 0) { c.ignore = c.blocker; c.ignoreT = 3; want = Math.max(want, 2); }
    if (o.police) for (const m of o.police.movers) if (m.on && Math.abs(m.x - c.x) < 44 && Math.abs(m.z - c.z) < 44) {
      ahead(m.x, m.z, m.vx, m.vz, m.hz, true);
      // a patrol car in a chase coming up behind: pull over to the kerb and let it by
      if (stars > 0) { const dx = m.x - c.x, dz = m.z - c.z, al = dx * fx + dz * fz, lt = dx * fz - dz * fx; if (al < 0 && al > -40 && Math.abs(lt) < 4.5) c.pull = Math.min(1, c.pull + dt * 1.5); }
    }
    if (o.extra) for (const m of o.extra) if (m.on && Math.abs(m.x - c.x) < 44 && Math.abs(m.z - c.z) < 44) ahead(m.x, m.z, m.vx, m.vz, m.hz);
    if (pOn && Math.abs(px - c.x) < 44 && Math.abs(pz - c.z) < 44) ahead(px, pz, pvx, pvz, 2.4, true);
    // held up: after a moment swing out and pass (back in once clear)
    c.blockT = blocked ? c.blockT + dt : Math.max(0, c.blockT - dt * 2);
    c.pass = c.blockT > 2.5 ? Math.min(1, c.pass + dt * 0.8) : passing ? c.pass : Math.max(0, c.pass - dt * 0.35);
    if (o.people) for (const w of o.people()) {
      if (!w.on) continue;
      const wx = w.st >= 3 ? w.px : w.x, wz = w.st >= 3 ? w.pz : w.z; // (flying or lying: where the body is)
      if (Math.abs(wx - c.x) > 22 || Math.abs(wz - c.z) > 22) continue;
      const dx = wx - c.x, dz = wz - c.z, al = dx * fx + dz * fz, lt = dx * fz - dz * fx;
      if (al > 0 && al < 20 && Math.abs(lt) < 1.9) want = Math.min(want, Math.max(0, (al - c.hz - 2.5) * 0.7));
    }
    if (stars === 0 || c.pull > 0) c.pull = Math.max(0, c.pull - dt * (stars === 0 ? 0.5 : 0.25));
    if (c.pull > 0.3) want = Math.min(want, 3 * (1 - c.pull) + 0.5);
    // ---- move
    c.brake = want < c.speed - 0.4 ? Math.min(1, c.brake + dt * 6) : Math.max(0, c.brake - dt * 4);
    c.speed += clamp(want - c.speed, -8 * dt, 3.2 * dt);
    if (c.speed < 0.05) c.speed = 0;
    if (c.speed > 0.3 && c.stun <= 0) { const d = wrap(Math.atan2(tx - c.x, tz - c.z) - c.yaw), rate = Math.min(2.2, 13 / Math.max(2.5, c.speed)); c.yaw = wrap(c.yaw + clamp(d, -rate * dt, rate * dt)); }
    const kd = Math.exp(-2.4 * dt); c.yaw = wrap(c.yaw + c.ks * dt); c.kx *= kd; c.kz *= kd; c.ks *= Math.exp(-3 * dt);
    c.x += (Math.sin(c.yaw) * c.speed + c.kx) * dt; c.z += (Math.cos(c.yaw) * c.speed + c.kz) * dt; c.y = L.height(c.x, c.z);
    c.still = c.speed < 0.5 ? c.still + dt : 0;
  }

  // ---------------------------------------------------------------- knocked about by the player
  const movers: Mover[] = cars.map(c => ({ x: 0, z: 0, yaw: 0, hx: 1, hz: 2.3, vx: 0, vz: 0, m: 1.3, on: false,
    hit(dvx: number, dvz: number, spin: number) {
      c.kx += dvx; c.kz += dvz; c.ks += spin;
      const dv = Math.hypot(dvx, dvz); c.stun = Math.max(c.stun, Math.min(4, 0.8 + dv * 0.35)); if (dv > 4) c.speed *= 0.3;
    } }));

  let filled = false, lastX = NaN, lastZ = NaN, count = 0;
  const traffic: Traffic = {
    movers,
    get count() { return count; },
    clear() { for (const c of cars) c.on = false; filled = false; },
    warm(on: boolean) { warming = on; },
    update(dt: number, p: PlayerState, x: { camera: THREE.Camera }) {
      x.camera.getWorldPosition(cam); x.camera.getWorldDirection(look);
      sigT = (time as unknown as { value: number }).value; stars = o.police?.state.stars ?? 0;
      pOn = !p.busy && p.form !== 'jet' && p.alt < 3; px = p.x; pz = p.z; pvx = Math.sin(p.yaw) * p.speed; pvz = Math.cos(p.yaw) * p.speed;
      // a long jump (fast travel, a new game): fill the streets round the new place at once
      if (!filled || !(Math.hypot(p.x - lastX, p.z - lastZ) < 250)) { for (const c of cars) { c.on = false; } for (const c of cars) place(c, p, 25, R, false); filled = true; }
      lastX = p.x; lastZ = p.z;
      if (dt > 0) for (const c of cars) {
        if (!c.on) { if (Math.random() < dt * 4) place(c, p, R * 0.55, R, true); continue; }
        drive(c, dt);
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        if (d > R + 70 || (c.still > 40 && d > 60 && !inView(c.x, c.z)) || (c.still > 60 && d > 100)) c.on = false;
      }
      // ---- to the GPU
      if (Math.abs(p.x - ax) > 2048 || Math.abs(p.z - az) > 2048) { ax = Math.round(p.x / 1024) * 1024; az = Math.round(p.z / 1024) * 1024; for (const m of meshes) m.position.set(ax, 0, az); }
      const dark = clamp(o.lights(), 0, 1); let n = 0; lamps.clear();
      for (const c of cars) {
        if (!c.on) continue;
        const i = n++, s = Math.sin(c.yaw), co = Math.cos(c.yaw);
        cP[i * 4] = c.x - ax; cP[i * 4 + 1] = c.y; cP[i * 4 + 2] = c.z - az; cP[i * 4 + 3] = c.yaw;
        cM[i * 4] = c.tint; cM[i * 4 + 1] = c.k; cM[i * 4 + 2] = 0; cM[i * 4 + 3] = 0;
        // lamps: headlights and tail lights after dusk, brake lights whenever it brakes (near enough to matter)
        if (Math.abs(c.x - cam.x) < 260 && Math.abs(c.z - cam.z) < 260) {
          const T = CAR_TYPES[c.k], wl = T.W * 0.36, zf = T.L / 2 + 0.05, zr = -T.L / 2 - 0.05, tail = 0.25 * dark + 0.9 * c.brake;
          for (const sd of [1, -1]) {
            if (dark > 0.05) lamps.add(c.x + co * wl * sd + s * zf, c.y + 0.68, c.z - s * wl * sd + co * zf, 1.25, 0xfff0d0, 1.3 * dark, 600);
            if (tail > 0.05) lamps.add(c.x + co * wl * sd + s * zr, c.y + 0.78, c.z - s * wl * sd + co * zr, 0.75 + 0.25 * c.brake, 0xff1a10, tail, 500);
          }
        }
      }
      if (warming && n === 0) { n = 1; cP.fill(0, 0, 4); cP[1] = -1e4; cM[0] = 0xffffff; cM[1] = 0; }
      for (const m of meshes) { (m.geometry as THREE.InstancedBufferGeometry).instanceCount = n; const lc = (m.material as THREE.Material).userData.lodC as any; lc.value.set(p.x - ax, 0, p.z - az); }
      for (const a of [cPa, cMa]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, n) * 4); a.needsUpdate = true; }
      if (warming && lamps.n === 0) lamps.add(cam.x, -1e4, cam.z, 1, 0, 0, 1);
      if (lamps.n || hadLamps) { glowLayer.set(0, lamps.n ? lamps : null); hadLamps = lamps.n > 0; }
      count = 0;
      cars.forEach((c, i) => { const m = movers[i]; m.on = c.on; if (!c.on) return; count++; m.x = c.x; m.z = c.z; m.yaw = c.yaw; m.hx = c.hx; m.hz = c.hz; m.vx = Math.sin(c.yaw) * c.speed + c.kx; m.vz = Math.cos(c.yaw) * c.speed + c.kz; });
    },
  };
  Object.defineProperty(traffic, 'cars', { value: cars, enumerable: false });
  return traffic;
}
