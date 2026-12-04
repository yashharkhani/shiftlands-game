// People on the pavements round the player. They are made where the player is about to be (out of sight, or far off),
// walk the pavements from corner to corner, turn, cross at the zebra crossings, stand about, step out of the way of a
// vehicle bearing down on them, and are knocked flying when one hits them; whoever sees it runs. Everything is CPU
// state for at most a couple of hundred people; the GPU gets each one's place and joint angles every frame (crowd-geo.ts).
// Nothing is stored about anybody who has been left behind: people are made fresh wherever the player goes.
import * as THREE from 'three/webgpu';
import { time } from 'three/tsl';
import { G, HW, SW, WATER, Cell, newAxis, sigOff, sigState, type City, type Roads } from './layout';
import { personGeometry, personMaterial, personBuffer, PF, FLAG, TOPS, BOTTOMS, SKIN, HAIR, SHOE, LOOKS } from './crowd-geo';
import type { PlayerState, Form, Crowd, CrowdEvent } from '../core/contract';

const enum St { WALK, IDLE, FLEE, FLY, DOWN, UP }
const R_MAX = 175, R_IN_VIEW = 90, R_OUT = 34;
/** the player's vehicle as a box: half length, half width */
const DIM: Record<Form, [number, number]> = { car: [2.35, 1.02], bike: [1.15, 0.45], boat: [3.2, 1.35], jet: [6.5, 5] };
const TAU = Math.PI * 2;
const wrap = (a: number) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
const sstep = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

interface Person {
  on: boolean; st: St; t: number;
  /** the path: the pavement of the road along z (ns) or x at `line`, on `side`, `lane` metres in from the kerb, going `dir` */
  ns: boolean; line: number; side: number; dir: number; cls: number; lane: number;
  /** the junction ahead: its line and class; `cross` 1 while crossing the road ahead, 2 while crossing this road */
  jl: number; jc: number; cross: number;
  x: number; z: number; tx: number; tz: number; speed: number; walk: number;
  /** off the path (stepped aside, got up somewhere else): walked back to it */
  ox: number; oz: number; dvx: number; dvz: number; dodge: number;
  yaw: number; ph: number; gait: number; fall: number; phone: boolean; alert: boolean;
  /** knocked down: the pelvis in the world, its velocity, the body's tumble */
  px: number; py: number; pz: number; vx: number; vy: number; vz: number; pitch: number; pv: number; roll: number; rv: number; hitV: number; lieP: number;
  sprawl: number[];
  hs: number; build: number; top: number; bot: number; pk: number; flags: number;
  /** a taxi fare: 1 waiting at the kerb (waving), 2 walking to the vehicle (tx, tz) */
  fare: number;
  /** about to cross where there are signals: waiting at the kerb until the cars on the road it crosses (along z: hns)
   *  have the red, at the junction (hjx, hjz) */
  hold: number; hns: boolean; hjx: number; hjz: number;
}
const blank = (): Person => ({
  on: false, st: St.WALK, t: 0, ns: true, line: 0, side: 1, dir: 1, cls: 0, lane: 1.6, jl: 0, jc: 0, cross: 0, x: 0, z: 0, tx: 0, tz: 0, speed: 0, walk: 1.3,
  ox: 0, oz: 0, dvx: 0, dvz: 0, dodge: 0, yaw: 0, ph: 0, gait: 1, fall: 0, phone: false, alert: true,
  px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, pitch: 0, pv: 0, roll: 0, rv: 0, hitV: 0, lieP: 0, sprawl: [0, 0, 0, 0, 0, 0, 0, 0],
  hs: 1, build: 0, top: 0, bot: 0, pk: 0, flags: 0, fare: 0, hold: 0, hns: true, hjx: 0, hjz: 0,
});

export interface CrowdOpts { low: boolean; /** is there something solid at this point below this height */ solid(x: number, z: number, y: number): boolean }

export function createCrowd(group: THREE.Group, L: City, o: CrowdOpts): Crowd & { mesh: THREE.Mesh; people: Person[] } {
  const CAP = o.low ? 110 : 210;
  const geo = personGeometry(), buf = personBuffer(geo, CAP);
  geo.instanceCount = 0;
  const mesh = new THREE.Mesh(geo, personMaterial()); mesh.name = 'people'; mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;
  group.add(mesh);
  const people: Person[] = Array.from({ length: CAP }, blank);
  const { SX, SZ } = L.salts;
  const AX = newAxis(), RS: Roads = { x: newAxis(), z: newAxis(), cx: 0, cz: 0, ex: 0, ez: 0, cell: Cell.NORMAL };
  const subs: Array<(e: CrowdEvent) => void> = [];
  const emit = (e: CrowdEvent) => { for (const f of subs) f(e); };

  // ---------------------------------------------------------------- the street plan, as people need it
  /** the next line crossing a road along z (ns) or x, past `a` going `dir` */
  function nextLine(a: number, dir: number, ns: boolean) {
    const A = L.axis(a + dir * 0.02, ns ? SZ : SX, AX);
    const k = dir > 0 ? Math.floor(A.u / A.sp) + 1 : Math.ceil(A.u / A.sp) - 1;
    return A.i * G + k * A.sp;
  }
  /** the class of a line that crosses a road along z (ns) or x */
  const lineCls = (v: number, ns: boolean) => L.clsOf(L.axis(v + 1e-3, ns ? SZ : SX, AX), ns ? L.PHZ : L.PHX);
  /** does the road along z (ns) or x at `line` exist at `along` */
  const roadAt = (ns: boolean, line: number, along: number) => (ns ? L.roads(line + 0.01, along, RS).ex : L.roads(along, line + 0.01, RS).ez) > 0;
  const lat = (p: Person) => HW[p.cls] + p.lane;
  /** a viaduct ramp covers the pavement on `side` of the highway at `line` somewhere between a0 and a1 along it */
  const rampOn = (ns: boolean, line: number, side: number, a0: number, a1: number) => {
    for (const a of [a0, a1]) { const r = L.rampOf(ns, line, a, side); if (r && Math.max(a0, a1) > r.lo - 3 && Math.min(a0, a1) < r.hi + 3) return true; }
    return false;
  };
  const along = (p: Person) => (p.ns ? p.z : p.x);
  function aim(p: Person, a: number, latSide = p.side) {
    const l = p.line + latSide * lat(p);
    if (p.ns) { p.tx = l; p.tz = a; } else { p.tx = a; p.tz = l; }
  }
  /** head for the corner before the next junction (from `from` along the road) */
  function toCorner(p: Person, from = along(p)) {
    p.jl = nextLine(from, p.dir, p.ns); p.jc = lineCls(p.jl, p.ns); p.cross = 0;
    // (a ramp up to the viaduct over the pavement ahead: back the other way)
    if (p.cls === 2 && rampOn(p.ns, p.line, p.side, from, p.jl)) { p.dir = -p.dir; p.jl = nextLine(from, p.dir, p.ns); p.jc = lineCls(p.jl, p.ns); }
    aim(p, p.jl - p.dir * (HW[p.jc] + p.lane));
  }
  /** at a corner: turn, cross the road ahead, cross this road, or go back */
  function atCorner(p: Person, crossedHere = false) {
    const zl = p.jl, cc = p.jc, cm = p.cls, fleeing = p.st === St.FLEE;
    const beyond = zl + p.dir * (HW[cc] + SW[cc] + 8);
    const bx = p.ns ? p.line : beyond, bz = p.ns ? beyond : p.line;
    const ahead = roadAt(p.ns, p.line, beyond) && L.height(bx, bz) > WATER + 0.5;
    const out = p.line + p.side * (HW[cm] + SW[cm] + 8);
    const ox = p.ns ? out : zl, oz = p.ns ? zl : out;
    const corner = roadAt(!p.ns, zl, out) && L.height(ox, oz) > WATER + 0.5;
    if (!corner) { // no road meets ours on this side: walk on past the line, or back if ours ends
      if (ahead) toCorner(p, zl + p.dir); else { p.dir = -p.dir; toCorner(p); }
      return;
    }
    // (not round the corner onto a highway's pavement that a ramp covers)
    const acr = p.ns ? p.x : p.z, turnOK = cc < 2 || !rampOn(!p.ns, zl, -p.dir, acr, acr + p.side * 60);
    const wT = turnOK ? 0.35 : 0, wC = ahead && cc < 2 ? (fleeing ? 0.4 : 0.3) : 0, wM = !crossedHere && cm < 2 ? 0.2 : 0, wB = fleeing ? 0 : 0.15;
    let r = Math.random() * (wT + wC + wM + wB);
    if ((r -= wT) < 0) { // turn the corner: onto the road ahead, along this block
      const ns = !p.ns, side = -p.dir, dir = p.side;
      p.ns = ns; p.line = zl; p.cls = cc; p.side = side; p.dir = dir; toCorner(p);
    } else if ((r -= wC) < 0) { // straight over the road ahead, on its zebra crossing
      p.cross = 1; aim(p, zl + p.dir * (HW[cc] + p.lane));
      if (!fleeing && cm > 0 && cc > 0) { p.hold = 1; p.hns = !p.ns; p.hjx = p.ns ? p.line : zl; p.hjz = p.ns ? zl : p.line; } // signals: wait for the red
    } else if ((r -= wM) < 0) { // over this road, then decide again on the far corner
      p.cross = 2; aim(p, along(p), -p.side);
      if (!fleeing && cm > 0 && cc > 0) { p.hold = 1; p.hns = p.ns; p.hjx = p.ns ? p.line : zl; p.hjz = p.ns ? zl : p.line; }
    } else { p.dir = -p.dir; toCorner(p); }
  }
  function arrive(p: Person) {
    if (p.cross === 1) { toCorner(p, along(p)); return; }
    if (p.cross === 2) { p.side = -p.side; p.cross = 0; atCorner(p, true); return; }
    atCorner(p);
  }
  /** put a person back on the nearest pavement (after getting up somewhere else); the gap is walked off */
  function rejoin(p: Person, x: number, z: number) {
    const h = L.nearestRoad(x, z), ns = Math.abs(Math.sin(h.yaw)) < 0.5;
    const A = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX);
    p.ns = ns; p.line = A.line; p.cls = L.clsOf(A, ns ? L.PHX : L.PHZ);
    p.side = ((ns ? x : z) - p.line) >= 0 ? 1 : -1;
    const a = ns ? z : x, l = p.line + p.side * lat(p);
    p.x = ns ? l : a; p.z = ns ? a : l; p.ox = x - p.x; p.oz = z - p.z;
    toCorner(p);
  }

  // ---------------------------------------------------------------- making people
  /** how busy the pavements are here, 0..1 */
  function busy(x: number, z: number) {
    const c = L.roads(x, z, RS).cell;
    if (c === Cell.AIR_L || c === Cell.AIR_R) return 0.05;
    if (c === Cell.PARK) return 0.35;
    if (c === Cell.STADIUM) return 0.6;
    const D = L.density(x, z), I = L.fI(x, z);
    if (I > 0.5 && D < 0.62) return 0.15;
    return D > 0.6 ? 1 : D > 0.32 ? 0.72 : 0.32;
  }
  function dress(p: Person) {
    if (LOOKS.length) { // a person from the Gemini sheets (sometimes mirrored), at their own build
      const k = Math.floor(Math.random() * LOOKS.length), l = LOOKS[k], woman = l.build > 0.5;
      p.top = k; p.bot = Math.random() < 0.5 ? 1 : 0; p.pk = 0;
      p.build = Math.min(1, Math.max(0, l.build + (Math.random() - 0.5) * 0.15));
      p.hs = woman ? 0.93 + Math.random() * 0.07 : 0.97 + Math.random() * 0.09;
      p.flags = (l.skirt ? FLAG.SKIRT : 0) | (l.hair ? FLAG.LONG_HAIR : 0);
      return;
    }
    const woman = Math.random() < 0.5;
    p.build = woman ? 0.75 + Math.random() * 0.25 : Math.random() * 0.25;
    p.hs = woman ? 0.92 + Math.random() * 0.08 : 0.97 + Math.random() * 0.1;
    p.top = pick(TOPS); p.bot = pick(BOTTOMS);
    const skin = Math.floor(Math.random() * SKIN.length), old = Math.random() < 0.1, hair = old ? 6 : Math.floor(Math.random() * HAIR.length);
    p.pk = skin + 8 * (hair === 6 && !old ? 0 : hair) + 64 * Math.floor(Math.random() * SHOE.length);
    let f = 0;
    if (Math.random() < 0.4) f |= FLAG.SHORT_SLEEVES;
    else if (Math.random() < 0.35) f |= FLAG.JACKET | (Math.floor(Math.random() * 4) << 5);
    if (woman) { if (Math.random() < 0.3) f |= FLAG.SKIRT; else if (Math.random() < 0.12) f |= FLAG.SHORTS; if (Math.random() < 0.7) f |= FLAG.LONG_HAIR; }
    else { if (Math.random() < 0.15) f |= FLAG.SHORTS; if (Math.random() < 0.06) f |= FLAG.LONG_HAIR; }
    p.flags = f;
  }
  /** try to make someone near (x, z) on a pavement; false when the spot did not suit */
  function make(qx: number, qz: number, w0: number): Person | null {
    const h = L.nearestRoad(qx, qz); if (h.dist > 60) return null;
    const ns = Math.abs(Math.sin(h.yaw)) < 0.5, A = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX), line = A.line, cls = L.clsOf(A, ns ? L.PHX : L.PHZ);
    if (cls === 2 && Math.random() < 0.6) return null; // few walk along the highways
    const a = (ns ? h.z : h.x) + (Math.random() - 0.5) * 40;
    const B = L.axis(a, ns ? SZ : SX, AX), cc = lineCls(B.line, ns);
    if (Math.abs(a - B.line) < HW[cc] + SW[cc] + 0.6) return null; // not in a junction
    if (!roadAt(ns, line, a)) return null;
    const side = Math.random() < 0.5 ? 1 : -1, lane = 1.35 + Math.random() * 0.55, l = line + side * (HW[cls] + lane);
    if (cls === 2 && rampOn(ns, line, side, a, a)) return null;
    const x = ns ? l : a, z = ns ? a : l;
    if (L.height(x, z) < WATER + 0.6 || Math.random() > busy(x, z) / Math.max(0.05, w0)) return null;
    const p = people.find(q => !q.on); if (!p) return null;
    Object.assign(p, { on: true, st: St.WALK, t: 0, ns, line, cls, side, lane, dir: Math.random() < 0.5 ? 1 : -1, x, z, ox: 0, oz: 0, dodge: 0, fall: 0, pitch: 0, roll: 0, gait: 1, ph: Math.random() * TAU, phone: false, alert: Math.random() < 0.72, fare: 0 });
    p.walk = (1.15 + Math.random() * 0.45) * (0.9 + 0.1 * p.hs); p.speed = p.walk;
    dress(p); toCorner(p);
    p.yaw = Math.atan2(p.tx - p.x, p.tz - p.z);
    if (Math.random() < 0.14) { // standing about: alone (some on the phone), or two talking
      p.st = St.IDLE; p.t = 5 + Math.random() * 25; p.gait = 0; p.phone = Math.random() < 0.4; p.yaw = Math.random() * TAU;
      const q = Math.random() < 0.5 ? people.find(r => !r.on) : undefined;
      if (q) {
        Object.assign(q, { ...p, sprawl: q.sprawl, fare: 0 }); dress(q); q.phone = false;
        const d = 0.85, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
        q.ox = fx * d; q.oz = fz * d; q.yaw = p.yaw + Math.PI; q.t = p.t + Math.random() * 4; q.dir = -p.dir; toCorner(q);
      }
    }
    return p;
  }

  // ---------------------------------------------------------------- moving people
  function setFlee(p: Person, fx: number, fz: number, secs: number) {
    if (p.st !== St.WALK && p.st !== St.IDLE && p.st !== St.FLEE) return;
    p.st = St.FLEE; p.t = secs; p.speed = 3.6 + Math.random() * 1.3; p.phone = false;
    if (p.cross === 0) { const d = (p.ns ? p.z - fz : p.x - fx) >= 0 ? 1 : -1; if (d !== p.dir) { p.dir = d; toCorner(p); } }
  }
  /** knocked down by the player's vehicle */
  function hit(p: Person, pl: PlayerState, lx: number, wx: number, wz: number) {
    const v = pl.speed, av = Math.abs(v), fx = Math.sin(pl.yaw), fz = Math.cos(pl.yaw), rx = Math.cos(pl.yaw), rz = -Math.sin(pl.yaw), sd = lx >= 0 ? 1 : -1;
    p.st = St.FLY; p.t = 0; p.hitV = av; p.phone = false;
    p.px = wx; p.pz = wz; p.py = L.height(wx, wz) + 0.95 * p.hs;
    p.vx = fx * v * (0.72 + Math.random() * 0.2) + rx * sd * (1 + av * 0.07); p.vz = fz * v * (0.72 + Math.random() * 0.2) + rz * sd * (1 + av * 0.07);
    p.vy = Math.min(9, 1.8 + av * 0.13);
    p.yaw = pl.yaw + (v >= 0 ? Math.PI : 0) + (Math.random() - 0.5) * 0.6; // facing the vehicle: thrown backwards
    p.pitch = 0; p.pv = -(2.5 + av * 0.22) * (0.8 + Math.random() * 0.4); p.roll = 0; p.rv = (Math.random() - 0.5) * 5;
    const s = p.sprawl; for (let k = 0; k < 8; k++) s[k] = Math.random();
    emit({ type: 'hit', id: people.indexOf(p), x: wx, z: wz, speed: av, form: pl.form }); p.fare = 0;
    for (const q of people) if (q.on && q !== p && !q.fare && (q.x + q.ox - wx) ** 2 + (q.z + q.oz - wz) ** 2 < 45 * 45) setFlee(q, wx, wz, 7 + Math.random() * 5);
  }

  let fresh = 2, lastX = 1e9, lastZ = 1e9, want = 0, wantT = 0, ax = 0, az = 0, hidden = false;
  let sigT = 0; // the signals' clock (TSL time, as the poles and the traffic read it)
  const grid = new Map<number, Person[]>();
  const cam = new THREE.Vector3(), look = new THREE.Vector3();
  function step(p: Person, dt: number, pl: PlayerState, hl: number, hw: number, ground: boolean, moved: number) {
    // ---- on foot
    if (p.st === St.WALK || p.st === St.IDLE || p.st === St.FLEE) {
      let mx = 0, mz = 0;
      // at a signalled crossing: stand at the kerb until the cars on that road have the red (running away: just go)
      if (p.hold) { if (p.cross === 0 || p.st === St.FLEE || sigState(p.hns, sigOff(p.hjx, p.hjz), sigT) === 2) p.hold = 0; else { p.st = St.IDLE; p.t = 0.6; } }
      if (p.fare === 2) { // a fare walking to the vehicle (stops beside it)
        const ex = p.tx - (p.x + p.ox), ez = p.tz - (p.z + p.oz), e = Math.hypot(ex, ez), d = Math.min(Math.max(0, e - 1.7), p.walk * 1.15 * dt);
        if (e > 1e-3) { p.ox += ex / e * d; p.oz += ez / e * d; if (d > 0) { mx = ex; mz = ez; } }
        p.st = d > 0 ? St.WALK : St.IDLE; p.t = 1e9;
      } else if (p.fare === 1) { p.ph = (p.ph + dt * 7) % TAU; } // waving
      else if (p.dodge > 0) { // a quick run sideways out of the vehicle's way
        p.dodge -= dt; p.ox += p.dvx * dt; p.oz += p.dvz * dt; mx = p.dvx; mz = p.dvz;
      } else if (p.st !== St.IDLE) {
        let d = p.speed * dt;
        for (let k = 0; k < 3 && d > 0; k++) {
          const ex = p.tx - p.x, ez = p.tz - p.z, e = Math.hypot(ex, ez);
          if (e > d) { p.x += ex / e * d; p.z += ez / e * d; mx += ex / e; mz += ez / e; d = 0; }
          else { p.x = p.tx; p.z = p.tz; d -= e; arrive(p); }
        }
        // back to the path, at a walk (or a run)
        const og = Math.hypot(p.ox, p.oz);
        if (og > 1e-3) { const k = Math.min(og, (p.st === St.FLEE ? 3 : 1.4) * dt) / og; p.ox -= p.ox * k; p.oz -= p.oz * k; mx -= p.ox / og * 0.8; mz -= p.oz / og * 0.8; }
      }
      p.t -= dt;
      if (p.st === St.IDLE && p.t <= 0 && !p.fare) { p.st = St.WALK; p.speed = p.walk; p.phone = false; }
      if (p.st === St.FLEE && p.t <= 0) { p.st = St.WALK; p.speed = p.walk; }
      if (mx * mx + mz * mz > 1e-4) p.yaw += wrap(Math.atan2(mx, mz) - p.yaw) * (1 - Math.exp(-9 * dt));
      const gT = p.dodge > 0 || p.st === St.FLEE ? 2 : p.st === St.IDLE ? 0 : 1;
      p.gait += (gT - p.gait) * (1 - Math.exp(-6 * dt));
      const v = p.dodge > 0 ? 5 : p.st === St.IDLE ? 0 : p.fare === 2 ? p.walk : p.speed;
      p.ph = (p.ph + v * dt * Math.PI / (p.hs * (p.gait > 1.5 ? 1.15 : 0.72))) % TAU;
      // ---- the player's vehicle: get out of its way, get pushed by it, or get hit
      const wx = p.x + p.ox, wz = p.z + p.oz;
      if (!ground) return;
      const dx = wx - pl.x, dz = wz - pl.z; if (dx * dx + dz * dz > 30 * 30) return;
      const s = Math.sin(pl.yaw), c = Math.cos(pl.yaw), lz = dx * s + dz * c, lx = dx * c - dz * s, sp = pl.speed;
      // swept along the frame's travel, so a fast vehicle cannot pass through someone between frames
      const z0 = Math.min(lz, lz + moved), z1 = Math.max(lz, lz + moved);
      if (Math.abs(lx) < hw + 0.28 && z1 > -hl - 0.28 && z0 < hl + 0.28) {
        if (Math.abs(sp) > 2.2) { hit(p, pl, lx, wx, wz); return; }
        // pushed aside by a slow vehicle
        const out = (hw + 0.3 - Math.abs(lx)) * (lx >= 0 ? 1 : -1);
        p.ox += c * out; p.oz -= s * out;
        return;
      }
      // a vehicle tearing along the pavement (or a plaza) towards them: everyone in front of it runs, not only whoever
      // it is about to hit
      if (!pl.onRoad && p.fare !== 2 && p.st !== St.FLEE && Math.abs(sp) > 8 && (sp > 0 ? lz : -lz) > 0 && (sp > 0 ? lz : -lz) < 16 + Math.abs(sp) * 0.4 && Math.abs(lx) < hw + 4) {
        p.phone = false; setFlee(p, pl.x, pl.z, 4 + Math.random() * 3);
      }
      if (p.dodge <= 0 && p.fare !== 2 && Math.abs(sp) > 5 && Math.abs(lx) < hw + 1.4) {
        const ahead = sp > 0 ? lz - hl : -lz - hl, tti = ahead / Math.abs(sp);
        if (p.alert && tti > 0 && tti < 1.1 && Math.random() < dt * 2.6) { // most see it coming and jump clear, not all in time; some freeze
          const away = Math.abs(lx) < 0.15 ? (Math.random() < 0.5 ? 1 : -1) : Math.sign(lx);
          p.dodge = 0.55; p.dvx = c * away * 5; p.dvz = -s * away * 5; p.phone = false;
          setFlee(p, pl.x, pl.z, 3 + Math.random() * 3);
        }
      }
      return;
    }
    // ---- knocked down
    const g = L.height(p.px, p.pz);
    if (p.st === St.FLY) {
      p.vy -= 9.81 * dt;
      const nx = p.px + p.vx * dt, nz = p.pz + p.vz * dt;
      if (o.solid(nx, nz, p.py)) { p.vx *= -0.3; p.vz *= -0.3; } else { p.px = nx; p.pz = nz; }
      p.py += p.vy * dt; p.pitch += p.pv * dt; p.roll += p.rv * dt; p.fall = Math.min(1, p.fall + dt * 5);
      const gg = L.height(p.px, p.pz);
      if (p.py <= gg + 0.14 && p.vy < 0) {
        p.py = gg + 0.14;
        if (p.vy < -3.5) { p.vy *= -0.28; p.pv *= 0.5; p.vx *= 0.65; p.vz *= 0.65; }
        else { p.st = St.DOWN; p.t = 0; p.vy = 0; p.pitch = wrap(p.pitch); p.lieP = p.pitch >= 0 ? Math.PI / 2 : -Math.PI / 2; }
      }
      p.t += dt; if (p.t > 6) { p.st = St.DOWN; p.t = 0; p.lieP = -Math.PI / 2; }
      return;
    }
    if (p.st === St.DOWN) {
      const k = Math.exp(-5 * dt); p.vx *= k; p.vz *= k;
      const nx = p.px + p.vx * dt, nz = p.pz + p.vz * dt; if (!o.solid(nx, nz, g + 0.3)) { p.px = nx; p.pz = nz; }
      p.py = L.height(p.px, p.pz) + 0.14;
      p.pitch += (p.lieP - p.pitch) * (1 - Math.exp(-9 * dt)); p.roll += (0 - p.roll) * (1 - Math.exp(-4 * dt)); p.fall = Math.min(1, p.fall + dt * 3);
      p.t += dt;
      if (p.hitV < 12 && p.t > 3.5 + (p.hitV / 12) * 3) { p.st = St.UP; p.t = 0; }
      return;
    }
    // ---- getting up, then running off
    p.t += dt; const k = sstep(p.t / 1.3);
    p.pitch = p.lieP * (1 - k); p.roll *= 0.9; p.fall = 1 - k; p.py = g + 0.14 + (0.95 * p.hs - 0.14) * k;
    if (p.t >= 1.3) { p.st = St.WALK; p.pitch = 0; p.fall = 0; p.gait = 1; rejoin(p, p.px, p.pz); setFlee(p, pl.x, pl.z, 6); }
  }

  /** joint angles and the body for the GPU (see crowd-geo.ts for the layout) */
  function write(p: Person, f: Float32Array, i: number) {
    const o = i * PF, g = p.gait, ph = p.ph, sn = Math.sin(ph), cs = Math.cos(ph);
    const walk = Math.min(g, 1), run = Math.max(0, g - 1);
    // (a skirt: shorter steps)
    const hipA = (p.flags & FLAG.SKIRT ? 0.32 : 0.42) * walk + 0.4 * run, kneeA = 0.8 * walk + 0.8 * run, armA = 0.3 * walk + 0.55 * run, elbow = (LOOKS.length ? 0.05 : 0.16) + 0.08 * walk + 1.15 * run;
    let hL = hipA * sn, hR = -hipA * sn, kL = 0.05 + kneeA * Math.max(0, cs) ** 1.5, kR = 0.05 + kneeA * Math.max(0, -cs) ** 1.5;
    // (a look's arms already hang clear of its hips, as in its photos: only a little out, more when running)
    const out = LOOKS.length ? 0.012 + 0.05 * run : 0.06;
    let sL = -armA * sn, sR = armA * sn, eL = elbow, eR = elbow, aL = out, aR = out, lL = 0.02, lR = 0.02;
    if (p.phone && g < 0.5) { sR = 0.22; eR = 2.25; aR = -0.22; } // the hand up in front of the chest
    if (p.fare === 1) { sR = 0.5; aR = 2.35; eR = 0.35 + 0.35 * Math.sin(ph); } // hailing: an arm up, the hand waving
    const fa = p.fall;
    if (fa > 0) { // limp: arms flung out, legs apart and bent, each a little different
      const s = p.sprawl, m = (a: number, b: number) => a + (b - a) * fa;
      hL = m(hL, (s[0] - 0.5) * 0.9); hR = m(hR, (s[1] - 0.5) * 0.9); kL = m(kL, 0.2 + s[2] * 0.9); kR = m(kR, 0.2 + s[3] * 0.9);
      sL = m(sL, (s[4] - 0.5) * 1.6); sR = m(sR, (s[5] - 0.5) * 1.6); eL = m(eL, 0.3 + s[6] * 0.6); eR = m(eR, 0.3 + s[7] * 0.6);
      aL = m(aL, 0.7 + s[4] * 0.8); aR = m(aR, 0.7 + s[5] * 0.8); lL = m(lL, 0.15 + s[6] * 0.25); lR = m(lR, 0.15 + s[7] * 0.25);
    }
    let x: number, y: number, z: number, pitch: number, roll: number;
    if (p.st === St.FLY || p.st === St.DOWN || p.st === St.UP) { x = p.px; y = p.py - 0.95 * p.hs; z = p.pz; pitch = p.pitch; roll = p.roll; }
    else {
      x = p.x + p.ox; z = p.z + p.oz;
      y = L.height(x, z) + (0.022 * walk + 0.03 * run) * Math.cos(2 * ph) - 0.01 * walk;
      pitch = 0.03 * walk + 0.17 * run; roll = 0;
    }
    f[o] = x - ax; f[o + 1] = y; f[o + 2] = z - az; f[o + 3] = p.yaw;
    f[o + 4] = pitch; f[o + 5] = roll; f[o + 6] = p.hs; f[o + 7] = p.build;
    f[o + 8] = hL; f[o + 9] = hR; f[o + 10] = kL; f[o + 11] = kR;
    f[o + 12] = sL; f[o + 13] = sR; f[o + 14] = eL; f[o + 15] = eR;
    f[o + 16] = aL; f[o + 17] = aR; f[o + 18] = lL; f[o + 19] = lR;
    f[o + 20] = p.top; f[o + 21] = p.bot; f[o + 22] = p.pk; f[o + 23] = p.flags;
  }

  // ---------------------------------------------------------------- taxi fares
  let aboard: Person | null = null; // the look of the fare in the vehicle
  const fareOf = (id: number) => (id >= 0 && id < people.length && people[id].on && people[id].fare ? people[id] : null);
  let n = 0;
  const crowd = {
    mesh, people,
    get count() { return n; },
    hail(x: number, z: number) {
      const p = people.find(q => !q.on) ?? people.find(q => q.on && !q.fare && q.st !== St.FLY && q.st !== St.DOWN);
      if (!p) return -1;
      const h = L.nearestRoad(x, z), ns = Math.abs(Math.sin(h.yaw)) < 0.5, A = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX);
      const cls = L.clsOf(A, ns ? L.PHX : L.PHZ), off = (ns ? x : z) - A.line, side = Math.abs(off) > 0.5 ? Math.sign(off) : 1, lane = 0.9;
      const l = A.line + side * (HW[cls] + lane), a = ns ? z : x;
      Object.assign(p, { on: true, st: St.IDLE, t: 1e9, ns, line: A.line, cls, side, lane, dir: 1, x: ns ? l : a, z: ns ? a : l, ox: 0, oz: 0, dodge: 0, fall: 0, pitch: 0, roll: 0, gait: 0, ph: 0, phone: false, alert: true, fare: 1 });
      p.walk = 1.3; p.speed = p.walk; dress(p); toCorner(p);
      p.yaw = ns ? (side > 0 ? -Math.PI / 2 : Math.PI / 2) : (side > 0 ? Math.PI : 0); // facing the road
      return people.indexOf(p);
    },
    approach(id: number, x: number, z: number) {
      const p = fareOf(id); if (!p) return true;
      if (p.st === St.FLY || p.st === St.DOWN || p.st === St.UP) return false;
      p.fare = 2; p.tx = x; p.tz = z;
      return Math.hypot(x - (p.x + p.ox), z - (p.z + p.oz)) < 2.4;
    },
    board(id: number) {
      const p = fareOf(id); if (!p) return;
      aboard = { ...p, sprawl: p.sprawl.slice() }; p.on = false; p.fare = 0;
    },
    alight(x: number, z: number) {
      const p = people.find(q => !q.on) ?? people.find(q => q.on && !q.fare && q.st === St.WALK); if (!p) return;
      if (aboard) Object.assign(p, { hs: aboard.hs, build: aboard.build, top: aboard.top, bot: aboard.bot, pk: aboard.pk, flags: aboard.flags }); else dress(p);
      aboard = null;
      Object.assign(p, { on: true, st: St.WALK, t: 0, dodge: 0, fall: 0, pitch: 0, roll: 0, gait: 1, ph: 0, phone: false, alert: true, fare: 0, lane: 1.35 + Math.random() * 0.55 });
      p.walk = 1.25 + Math.random() * 0.3; p.speed = p.walk;
      rejoin(p, x, z); p.yaw = Math.atan2(-p.ox, -p.oz);
    },
    release(id: number) {
      const p = fareOf(id); if (!p) return;
      p.fare = 0; p.st = St.WALK; p.speed = p.walk; p.t = 0; toCorner(p);
    },
    on(cb: (e: CrowdEvent) => void) { subs.push(cb); return () => { const i = subs.indexOf(cb); if (i >= 0) subs.splice(i, 1); }; },
    /** something loud and frightening at (x, z) (a crash, a wreck): people within r run from it (the nearer, the surer) */
    panic(x: number, z: number, r: number) {
      for (const p of people) { if (!p.on || p.fare) continue; const d = Math.hypot(p.x + p.ox - x, p.z + p.oz - z); if (d < r && Math.random() < 1.2 - d / r) setFlee(p, x, z, 5 + Math.random() * 4); }
    },
    /** who saw something at (x, z) within r: the nearest one stops to phone it in; how many saw it */
    witness(x: number, z: number, r: number) {
      let n = 0, best: Person | null = null, bd = Infinity;
      for (const p of people) { if (!p.on || p.fare || !(p.st === St.WALK || p.st === St.IDLE || p.st === St.FLEE)) continue; const d = Math.hypot(p.x + p.ox - x, p.z + p.oz - z); if (d < r) { n++; if (d < bd) { bd = d; best = p; } } }
      if (best) { best.st = St.IDLE; best.t = 6; best.phone = true; best.yaw = Math.atan2(x - best.x, z - best.z); }
      return n;
    },
    update(dt: number, pl: PlayerState, camera: THREE.Camera) {
      camera.getWorldPosition(cam); sigT = (time as unknown as { value: number }).value;
      const high = cam.y - L.height(cam.x, cam.z) > 130;
      const jump = Math.hypot(pl.x - lastX, pl.z - lastZ) > 150; lastX = pl.x; lastZ = pl.z;
      if (high || jump) { for (const p of people) if (!p.fare) p.on = false; fresh = 2; }
      if (high !== hidden) { hidden = high; mesh.visible = !high; }
      if (Math.abs(pl.x - ax) > 2048 || Math.abs(pl.z - az) > 2048) { ax = Math.round(pl.x / 1024) * 1024; az = Math.round(pl.z / 1024) * 1024; mesh.position.set(ax, 0, az); }
      if (high) { geo.instanceCount = n = 0; return; }
      // ---- how many people this part of town has (looked up once a second)
      if ((wantT -= dt) <= 0 || fresh > 0) { wantT = 1; want = CAP * busy(pl.x, pl.z); }
      let live = 0; for (const p of people) if (p.on) live++;
      // ---- make people: out of sight, or far enough off that they do not pop up in front of the player
      const dir = camera.getWorldDirection(look), fw = Math.hypot(dir.x, dir.z) || 1;
      const tries = fresh > 0 ? 40 : live < want ? 3 : 0, w0 = Math.max(0.05, busy(pl.x, pl.z));
      for (let k = 0; k < tries && live < want; k++) {
        const r0 = fresh > 0 ? 12 : R_OUT, a = Math.random() * TAU, r = r0 + (R_MAX - 15 - r0) * Math.random();
        const qx = pl.x + Math.cos(a) * r, qz = pl.z + Math.sin(a) * r;
        if (fresh <= 0 && ((qx - cam.x) * dir.x + (qz - cam.z) * dir.z) / (fw * Math.hypot(qx - cam.x, qz - cam.z)) > 0.55 && r < R_IN_VIEW) continue;
        if (make(qx, qz, w0)) live++;
      }
      if (fresh > 0) fresh = live >= want * 0.9 ? 0 : fresh - Math.max(dt, 1 / 60);
      // ---- room for each other: walkers within a metre step apart, each to their own right (so two coming face to face
      // pass, and a crowd does not walk through itself); the push goes into the offset they walk off again
      if (dt > 0) {
        grid.clear();
        for (const p of people) if (p.on && (p.st === St.WALK || p.st === St.IDLE || p.st === St.FLEE) && !p.fare) {
          const k = Math.floor((p.x + p.ox) / 2) * 65536 + Math.floor((p.z + p.oz) / 2); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(p);
        }
        for (const p of people) {
          if (!p.on || !(p.st === St.WALK || p.st === St.IDLE || p.st === St.FLEE) || p.fare) continue;
          const px = p.x + p.ox, pz = p.z + p.oz, gx = Math.floor(px / 2), gz = Math.floor(pz / 2), fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
          for (let a = gx - 1; a <= gx + 1; a++) for (let b = gz - 1; b <= gz + 1; b++) {
            const l = grid.get(a * 65536 + b); if (!l) continue;
            for (const q of l) {
              if (q === p) continue;
              let nx = px - (q.x + q.ox), nz = pz - (q.z + q.oz); const d = Math.hypot(nx, nz); if (d >= 1 || d < 1e-4) continue;
              nx /= d; nz /= d;
              if (Math.abs(nx * fx + nz * fz) > 0.6 && p.st !== St.IDLE) { nx = fz; nz = -fx; } // face to face: step right, not back
              const k = (1 - d) * 5 * dt; p.ox += nx * k; p.oz += nz * k;
            }
          }
        }
      }
      // ---- move them, and drop whoever is left behind
      const [hl, hw] = DIM[pl.form], ground = pl.alt < (pl.form === 'jet' ? 2.5 : 1.6) && !pl.busy, moved = pl.speed * dt;
      for (const p of people) {
        if (!p.on) continue;
        const wx = p.st >= St.FLY ? p.px : p.x + p.ox, wz = p.st >= St.FLY ? p.pz : p.z + p.oz, d2 = (wx - pl.x) ** 2 + (wz - pl.z) ** 2;
        if (!p.fare && (d2 > R_MAX * R_MAX || (p.st === St.DOWN && (p.t > 45 || d2 > 120 * 120)))) { p.on = false; continue; }
        if (dt > 0) step(p, dt, pl, hl, hw, ground, moved);
      }
      // ---- to the GPU
      n = 0; for (const p of people) if (p.on) write(p, buf.arr, n++);
      geo.instanceCount = n; buf.ib.needsUpdate = true;
    },
  };
  return crowd;
}
