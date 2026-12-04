// Arcade simulation. One entity, four handling models (car, bike, boat, jet), and transitions that blend between them:
// the entity (position, heading, velocity) never changes identity, only which vehicle is shown and the physics weights.
//
// The form is a small state machine: `form` is what it is, `to` what it is becoming, p how far along (0..1).
// The player chooses flying or not (F) and car or bike on land (B); water always gives the boat.
import * as THREE from 'three/webgpu';
import type { Terrain } from '../core/contract';

// The ground the simulation runs on. The world installs itself with setTerrain() before the first Sim is made.
let T: Terrain = { WATER: 0, heightAt: () => 0, depthAt: () => -1e3, onRoad: () => false };
export function setTerrain(t: Terrain) { T = t; }
const heightAt = (x: number, z: number) => T.heightAt(x, z), depthAt = (x: number, z: number) => T.depthAt(x, z);

export interface Input { throttle: number; steer: number; pitch: number; boost: boolean; brake: boolean }
export type Form = 'car' | 'jet' | 'boat' | 'bike';
export type Mode = Form | 'to-jet' | 'to-car' | 'to-boat' | 'to-bike';
export const DUR_JET = 2.6, DUR_SURF = 2.0; // seconds of real time for a full rebuild
const G = 9.81, WB = 2.7, TRACK = 1.62;
const damp = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const toward = (v: number, t: number, d: number) => v < t ? Math.min(t, v + d) : Math.max(t, v - d);

export class Sim {
  pos = new THREE.Vector3(); yaw = 0; pitch = 0; roll = 0; speed = 0; vy = 0; grounded = true;
  steer = 0; wheelSpin = 0; latG = 0; accel = 0; alt = 0; onRoad = true; landed = 0; boost = 0;
  /** punctured tyres (a police spike strip), 0..1: slower, a wobble in the steering; mended at a respray shop or by a rebuild */
  flat = 0; private wob = 0;
  /** the roads are wet (rain), 0..1: less grip */
  rainWet = 0;
  susp = [0, 0, 0, 0];
  /** what it is, what it is becoming, how far along; next is a change queued behind the one under way. hold freezes it (stills, tests) */
  form: Form = 'car'; to: Form = 'car'; p = 0; next: Form | null = null; land: 'car' | 'bike' = 'car'; hold = false;
  /** water state: depth of water under the vehicle, floating or not, planing 0..1, how deep the hull sits, 0..1 afloat (smoothed) */
  depth = 0; onWater = false; plane = 0; draft = 0.3; afloat = 0;
  /** per-form tuning from the garage: 1 = stock */
  tune: Record<Form, { speed: number; accel: number; grip: number }> = { car: { speed: 1, accel: 1, grip: 1 }, bike: { speed: 1, accel: 1, grip: 1 }, boat: { speed: 1, accel: 1, grip: 1 }, jet: { speed: 1, accel: 1, grip: 1 } };
  /** after a knock (crash.ts): the world-space velocity (x, z) the tyres, hull or wings have not yet brought back into line
   *  with the heading, a yaw rate from an off-centre hit, how much control is lost (0..1), and how hard it was hit (0..1, for the camera) */
  slip = new THREE.Vector2(); spin = 0; stun = 0; shock = 0;
  /** the last touchdown: how hard (m/s), and whether it happened on this step */
  touch = 0; justLanded = false;
  private get tn() { return this.tune[this.busy && this.p > 0.5 ? this.to : this.form]; }
  constructor() { this.reset(); }
  reset(x = 0, z = 0, yaw = 0) {
    this.pos.set(x, 0, z); this.pos.y = this.surfAt(x, z, -Infinity); this.yaw = yaw;
    this.pitch = this.roll = this.speed = this.vy = 0; this.grounded = true; this.hold = false;
    this.slip.set(0, 0); this.spin = this.stun = this.shock = 0; this.justLanded = false;
    this.steer = this.latG = this.accel = this.landed = this.boost = this.plane = this.afloat = this.wheelSpin = 0; this.susp.fill(0); // a fresh start: nothing carried over
    this.form = this.to = depthAt(x, z) > 0.32 ? 'boat' : this.land; this.p = 0; this.next = null;
  }
  /** put it down somewhere without changing what it is (after a wreck). y: a height in the air, or leave it out for the surface */
  place(x: number, z: number, yaw: number, y?: number, speed = 0) {
    this.pos.set(x, y ?? this.surfAt(x, z, -Infinity), z); this.yaw = yaw; this.speed = speed; this.vy = 0; this.pitch = this.roll = 0;
    this.grounded = y === undefined; this.alt = this.pos.y - this.surfAt(x, z);
    this.slip.set(0, 0); this.spin = this.stun = 0; this.latG = this.accel = this.landed = 0;
  }
  /** weight of one form: 1 when it is that vehicle, falling to 0 as it is rebuilt into another */
  w(f: Form) { return this.form === f ? (this.to === f ? 1 : 1 - this.p) : this.to === f ? this.p : 0; }
  get s() { return this.w('jet'); } get b() { return this.w('boat'); } get k() { return this.w('bike'); }
  get goal(): Form { return this.next ?? this.to; }
  get busy() { return this.form !== this.to; }
  /** direction of the flying weight: +1 taking off, -1 coming down, 0 settled */
  get dir() { return this.hold || !this.busy ? 0 : this.to === 'jet' ? 1 : this.form === 'jet' ? -1 : 0; }
  get mode(): Mode { return this.busy ? ('to-' + this.to) as Mode : this.form; }
  want(f: Form) {
    if (f === this.goal) return;
    if (!this.busy) { this.to = f; this.p = 0; this.next = null; }
    else if (f === this.form) { const t = this.form; this.form = this.to; this.to = t; this.p = 1 - this.p; this.next = null; } // turn back
    else if (f === this.to) this.next = null; else this.next = f;
  }
  private below(): Form { return depthAt(this.pos.x, this.pos.z) > 0.32 ? 'boat' : this.land; }
  /** fly / stop flying. What it becomes on the way down depends on what is below. */
  toggle() { this.hold = false; this.want(this.goal === 'jet' ? this.below() : 'jet'); }
  /** car <-> bike (takes effect on land) */
  swap() { this.hold = false; this.land = this.land === 'car' ? 'bike' : 'car'; if (this.goal === 'car' || this.goal === 'bike') this.want(this.land); }
  advance(dtReal: number) {
    if (this.hold || !(dtReal > 0) || !this.busy) return;
    this.p += dtReal / (this.form === 'jet' || this.to === 'jet' ? DUR_JET : DUR_SURF);
    if (this.p >= 1) { this.form = this.to; this.p = 0; if (this.next && this.next !== this.form) this.to = this.next; this.next = null; }
  }
  /** the surface the vehicle rests on: the ground, or the water once it is deep enough to float, or a floor above the
   *  ground (the viaduct's deck and ramps) it is on, or level with (`y`: how high it is; -Infinity: the ground only) */
  surfAt(x: number, z: number, y = this.pos.y) { const g = Math.max(heightAt(x, z), T.WATER - this.draft); return T.floorAt ? Math.max(g, T.floorAt(x, z, y)) : g; }

  step(dt: number, inp: Input) {
    // flight weight: how much of the jet model is active (wings carry weight only once they are out)
    const s = this.s, b = this.b, kb = this.k, fly = clamp((s - 0.3) / 0.45, 0, 1), rising = this.dir > 0;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    // a hard knock takes the controls away for a moment
    this.justLanded = false;
    const ctl = 1 - this.stun, thr = inp.throttle * ctl;
    this.wob += dt * 11;
    const str = inp.steer * ctl + (this.flat > 0 && this.grounded ? Math.sin(this.wob) * 0.09 * this.flat * Math.min(1, Math.abs(this.speed) / 8) : 0);

    // ---------------- water: pick the surface form, work out how the hull sits
    this.depth = depthAt(this.pos.x, this.pos.z);
    if (this.goal !== 'jet' && !this.hold) {
      const la = clamp(this.speed * 2.2, 0, 130), // look far enough ahead that the wheels are down before the beach arrives
        dm = Math.min(this.depth, depthAt(this.pos.x + fx * la, this.pos.z + fz * la));
      if (this.goal !== 'boat' && dm > 0.32) this.want('boat'); else if (this.goal === 'boat' && dm < 0.12) this.want(this.land);
    }
    this.plane = damp(this.plane, clamp((Math.abs(this.speed) - 8) / 30, 0, 1) * b, 2.5, dt);
    this.draft = 0.3 - 0.17 * this.plane;
    this.onWater = this.depth > this.draft;
    const wet = this.onWater && this.grounded;
    this.afloat = damp(this.afloat, wet ? 1 : 0, 5, dt);

    const ground = this.surfAt(this.pos.x, this.pos.z);
    this.onRoad = !this.onWater && T.onRoad(this.pos.x, this.pos.z);
    const v0 = this.speed;

    // ---------------- longitudinal
    if (fly < 1 && this.grounded && this.dir === 0) {
      // a car in the water wades slowly; a boat on the beach drags its hull
      const tn = this.tn, vmax = (wet ? lerp(18, 72, b) : (this.onRoad ? 96 + 6 * kb : 62) * (1 - 0.7 * b)) * tn.speed * (1 - 0.5 * this.flat * (1 - b));
      let a = 0;
      if (thr > 0) a = thr * (wet ? lerp(12, 15, b) : 17 + 5 * kb) * tn.accel * Math.max(0, 1 - this.speed / vmax) * (inp.boost ? 1.5 : 1);
      else if (thr < 0) a = (this.speed > 0.5 ? (wet ? -16 : -34) : -9 * Math.max(0, 1 + this.speed / 14)) * ctl;
      if (inp.brake) a -= Math.sign(this.speed) * (wet ? 14 : 30);
      const k = wet ? lerp(0.012, 0.0012, b) : (this.onRoad ? 0.0028 : 0.0075) + 0.02 * b;
      a -= Math.sign(this.speed) * (0.5 + k * this.speed * this.speed);
      this.speed += a * dt; if (Math.abs(this.speed) < 0.06 && thr === 0) this.speed = 0;
    } else {
      // thrust-borne: transforming or flying
      const cruise = (inp.boost ? 185 : inp.brake ? 58 : 105) * this.tn.speed;
      const target = fly > 0.99 ? cruise : rising ? Math.max(this.speed, 62) : Math.min(this.speed, 70);
      this.speed = damp(this.speed, target, fly > 0.99 ? 0.9 : 1.4, dt);
    }
    this.boost = damp(this.boost, inp.boost ? 1 : 0, 3, dt);

    // ---------------- heading
    const sa = str * lerp(0.52, wet ? lerp(0.05, 0.12, b) : 0.05, clamp(Math.abs(this.speed) / 75, 0, 1));
    this.steer = damp(this.steer, sa, wet ? 5 : 9, dt);
    let yawRate = 0;
    if (fly < 1) { // car / boat: kinematic bicycle with a lateral-g cap (the boat's is lower: it slides wide)
      const aLat = (this.grounded ? (wet ? lerp(7, 11.5, b) : (this.onRoad ? 15 : 10.5) * (1 - 0.22 * this.rainWet * (1 - b))) : 1.5) * this.tn.grip;
      const yr = clamp(this.speed / WB * Math.tan(this.steer), -aLat / Math.max(4, Math.abs(this.speed)), aLat / Math.max(4, Math.abs(this.speed)));
      yawRate += yr * (1 - fly);
    }
    if (fly > 0) { // jet: bank-to-turn
      const rollT = -str * 1.12; this.roll = damp(this.roll, rollT * fly, 3.2, dt);
      yawRate += -Math.tan(this.roll) * G / Math.max(40, this.speed) * 2.4 * fly;
      const pin = inp.pitch * ctl; // +1 = pull up
      this.pitch = clamp(this.pitch + pin * 0.95 * dt * fly, -1.0, 1.05);
      if (pin === 0) this.pitch = damp(this.pitch, rising && fly < 1 ? 0.14 : 0, fly > 0.99 ? 0.7 : 2, dt);
    }
    this.yaw += yawRate * dt;
    // ---------------- after a knock: a spin turns the vehicle over its own path (the velocity keeps its direction in the
    // world), then the tyres, the hull or the wings pull the sideways part of the velocity back into line with the heading
    const grip = fly > 0.99 ? 0.9 : !this.grounded ? 0.35 : wet ? lerp(1.4, 1.1, b) : (this.onRoad ? 3.4 : 2.4) * (1 + 0.4 * kb) * (1 - 0.3 * this.rainWet * (1 - b));
    if (this.spin !== 0) {
      const vx = Math.sin(this.yaw) * this.speed + this.slip.x, vz = Math.cos(this.yaw) * this.speed + this.slip.y;
      this.yaw += this.spin * dt;
      const nx = Math.sin(this.yaw), nz = Math.cos(this.yaw); this.speed = vx * nx + vz * nz; this.slip.set(vx - nx * this.speed, vz - nz * this.speed);
      this.spin *= Math.exp(-(fly > 0.99 ? 1.4 : !this.grounded ? 0.3 : wet ? 0.9 : 2.6) * dt); if (Math.abs(this.spin) < 0.02) this.spin = 0;
    }
    const slipLeft = this.slip.x * Math.cos(this.yaw) - this.slip.y * Math.sin(this.yaw); // the sideways part, + towards the left side
    this.slip.multiplyScalar(Math.exp(-grip * dt)); if (this.slip.lengthSq() < 1e-4) this.slip.set(0, 0);
    this.latG = damp(this.latG, clamp((yawRate * this.speed - slipLeft * grip) / G, -6, 6), 6, dt);

    // ---------------- translate
    const cp = Math.cos(this.pitch * fly);
    const ox = this.pos.x, oz = this.pos.z;
    this.pos.x += (Math.sin(this.yaw) * this.speed * cp + this.slip.x) * dt; this.pos.z += (Math.cos(this.yaw) * this.speed * cp + this.slip.y) * dt;
    const g2 = this.surfAt(this.pos.x, this.pos.z);

    // ---------------- vertical
    if (fly >= 1) {
      this.vy = Math.sin(this.pitch) * this.speed; this.pos.y += this.vy * dt;
      const ahead = this.surfAt(this.pos.x + Math.sin(this.yaw) * 45, this.pos.z + Math.cos(this.yaw) * 45), floor = Math.max(g2, ahead - 3) + 2.4;
      if (this.pos.y < floor) { this.pos.y = damp(this.pos.y, floor, 9, dt); if (this.pos.y < g2 + 1.6) this.pos.y = g2 + 1.6; this.pitch = Math.max(this.pitch, damp(this.pitch, 0.16, 4, dt)); }
      if (this.pos.y > 1400) { this.pos.y = 1400; this.pitch = Math.min(this.pitch, 0); }
      this.grounded = false;
    } else if (rising || (this.dir < 0 && s > 0.38)) {
      // thrust-borne transition: climb to a safe height, or hold while the gear (or the hull) comes back out
      const want = rising ? clamp((g2 + 9 - this.pos.y) * 1.6, -2, 11) + Math.sin(this.pitch) * this.speed * fly : clamp(-5 - (this.pos.y - g2) * 0.45, -60, 0);
      this.vy = damp(this.vy, want, 3.2, dt); this.pos.y = Math.max(g2 + (s > 0.05 ? 0.25 : 0), this.pos.y + this.vy * dt); this.grounded = false;
      if (!rising) { this.pitch = damp(this.pitch, 0, 2, dt); this.roll = damp(this.roll, 0, 2.5, dt); }
    } else {
      // ballistic: follows the surface, leaves it over crests, lands with a thump (or a splash)
      const yPred = this.pos.y + this.vy * dt - 0.5 * G * dt * dt;
      if (yPred <= g2 + 0.01) {
        let vGround = (g2 - ground) / dt;
        // a step up (the edge of a ramp's slab, the deck's kerb) is not a slope: the surface rose more over this frame than
        // the slope behind or ahead accounts for. Climb it with the slope ahead's rise only, not the step's (which would
        // throw the car into the air: 0.3 m in a frame is 18 m/s upward)
        const dx = this.pos.x - ox, dz = this.pos.z - oz, dl = Math.hypot(dx, dz);
        if (vGround > 0 && dl > 0.02) {
          const ux = dx / dl, uz = dz / dl;
          const back = ground - this.surfAt(ox - ux, oz - uz), fwd = this.surfAt(this.pos.x + ux, this.pos.z + uz) - g2;
          if (g2 - ground > Math.max(back, fwd, 0) * dl + 0.06) vGround = Math.max(0, fwd) * dl / dt;
        }
        if (!this.grounded) { this.touch = Math.abs(this.vy - vGround); this.justLanded = true; this.landed = Math.min(1, this.touch / 9); }
        this.pos.y = g2; this.vy = vGround; this.grounded = true;
      } else { this.pos.y = yPred; this.vy -= G * dt; this.vy = Math.max(this.vy, this.pos.y - g2 > 30 ? -60 : -30); this.grounded = false; }
    }
    this.alt = this.pos.y - g2;

    // ---------------- attitude from the surface plane (car, boat) / flight path
    if (fly < 1) {
      const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), h = (lx: number, lz: number) => this.surfAt(this.pos.x + cy * lx + sy * lz, this.pos.z - sy * lx + cy * lz);
      const fl = h(TRACK / 2, 1.38), fr = h(-TRACK / 2, 1.38), rl = h(TRACK / 2, -1.32), rr = h(-TRACK / 2, -1.32);
      const gp = Math.atan2((fl + fr - rl - rr) / 2, WB), gr = Math.atan2((fl + rl - fr - rr) / 2, TRACK);
      const k = (1 - fly);
      if (this.grounded) { this.pitch = damp(this.pitch, gp, 16, dt); this.roll = damp(this.roll, gr, 16, dt); const mean = (fl + fr + rl + rr) / 4; [fl, fr, rl, rr].forEach((v, i) => { this.susp[i] = damp(this.susp[i], clamp(v - mean - (i < 2 ? 1 : -1) * Math.tan(gp) * WB / 2 - (i % 2 ? -1 : 1) * Math.tan(gr) * TRACK / 2, -0.07, 0.07), 14, dt); }); }
      else if (this.dir === 0) { this.pitch = damp(this.pitch, clamp(Math.atan2(this.vy, Math.max(12, this.speed)) * 0.7, -0.5, 0.4), 2.2 * k, dt); this.roll = damp(this.roll, 0, 2, dt); for (let i = 0; i < 4; i++) this.susp[i] = damp(this.susp[i], -0.06, 6, dt); }
    }
    this.landed = Math.max(0, this.landed - dt * 2.2);
    this.stun = Math.max(0, this.stun - dt * 0.8); this.shock *= Math.exp(-4.5 * dt);
    this.accel = damp(this.accel, (this.speed - v0) / dt, 6, dt);
    this.wheelSpin += this.speed * dt / 0.345;
  }
}
