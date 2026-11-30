// Cargo: what the player carries, how it reacts to the drive, and the crate or passenger drawn on the vehicle.
// Mechanics read only PlayerState. Visuals are instanced meshes in the missions group (main.ts warms every one at load).
import * as THREE from 'three/webgpu';
import type { CargoKind, Form, PlayerState } from '../core/contract';

/** decelerations above this (m/s^2) are knocks: braking peaks near 45, a wall at speed near 430 */
const KNOCK_DECEL = 62, LAND_SOFT = 6;

export interface CargoEvt { hit: number; air: number; landed: boolean }
export class CargoRun {
  /** condition (fragile), comfort (passenger), freshness (perishable), or time left (urgent): 0..1 */
  value = 1; aboard = false;
  private prevSpeed = 0; private prevY = 0; private prevVy = 0; private wasAir = false; private airT = 0; private cool = 0; private first = true; private contact = 0; private px = 0; private pz = 0;
  constructor(readonly kind: CargoKind, readonly label: string, readonly base: number) {}
  get meter(): string { return this.kind === 'fragile' ? 'Condition' : this.kind === 'passenger' ? 'Comfort' : this.kind === 'perishable' ? 'Freshness' : 'Rush bonus'; }
  /** what the job pays right now, before trust and storyline bonuses */
  factor(): number {
    const v = this.value;
    return this.kind === 'fragile' ? 0.3 + 0.7 * v : this.kind === 'passenger' ? 0.8 + 0.4 * v : this.kind === 'perishable' ? 0.5 + 0.5 * v : 0.75 + 0.5 * v;
  }
  pay(): number { return Math.round((this.base * this.factor()) / 5) * 5; }
  /** call once a frame while the cargo is aboard; returns a knock / air event or null. Allocates nothing on the quiet path. */
  step(dt: number, p: PlayerState, elapsed: number, limit: number, out: CargoEvt): CargoEvt | null {
    if (dt <= 0) return null;
    const sp = Math.abs(p.speed), vy = (p.y - this.prevY) / dt;
    const air = !p.grounded && !p.onWater && p.alt > 0.6 && p.form !== 'jet';
    const jump = Math.hypot(p.x - this.px, p.z - this.pz) > 60; // teleported (recover, travel)
    let res: CargoEvt | null = null;
    if (this.cool > 0) this.cool -= dt;
    if (!this.first && !jump && !p.busy) {
      out.hit = 0; out.air = 0; out.landed = false;
      // crashes: sudden loss of speed
      // (one contact is one knock: scraping along a wall keeps decelerating but only the first frame counts; a jet in the air never knocks)
      const dec = (this.prevSpeed - sp) / dt, hard = dec > KNOCK_DECEL && this.prevSpeed > 6 && (p.form !== 'jet' || p.grounded);
      if (hard && this.contact <= 0) out.hit = Math.min(0.8, ((dec - KNOCK_DECEL) / 300) * Math.min(1, this.prevSpeed / 15) + 0.08);
      this.contact = hard ? 0.5 : this.contact - dt;
      // landings: how fast it was falling just before touching down
      if (this.wasAir && !air) { out.landed = true; out.air = this.airT; const fall = -this.prevVy; if (fall > LAND_SOFT) out.hit = Math.max(out.hit, Math.min(0.8, (fall - LAND_SOFT) / 14 + 0.06)); this.airT = 0; }
      if (air) this.airT += dt;
      if (out.hit > 0 && this.cool > 0) out.hit *= 0.25; // one crash is one knock
      if (out.hit > 0.03 || out.landed) {
        if (out.hit > 0.03) this.cool = 0.7;
        if (this.kind === 'fragile') this.value = Math.max(0, this.value - out.hit * 0.55);
        else if (this.kind === 'passenger') this.value = Math.max(0, this.value - out.hit * 0.35 - (out.landed && out.air > 0.45 ? 0.06 + 0.08 * Math.min(1.5, out.air) : 0));
        res = out;
      }
    }
    if (this.kind === 'urgent' && limit > 0) this.value = Math.max(0, 1 - elapsed / limit);
    else if (this.kind === 'perishable' && limit > 0) { const win = limit * 0.5; this.value = elapsed < win ? 1 : Math.max(0.25, 1 - ((elapsed - win) / (limit - win)) * 0.75); }
    this.first = false; this.prevSpeed = sp; this.prevVy = vy; this.prevY = p.y; this.wasAir = air; this.px = p.x; this.pz = p.z;
    return res;
  }
}

// ------------------------------------------------------------------------------------------------ visuals
/** where the load rides on each form, in the vehicle's frame (x right, y up, z forward) */
const SEAT: Record<Form, { crate: [number, number, number, number, number, number]; pax: [number, number, number] | null }> = {
  car: { crate: [0, 1.36, -0.75, 0.78, 0.4, 0.72], pax: null },
  bike: { crate: [0, 1.0, -0.95, 0.52, 0.42, 0.5], pax: [0, 0.78, -0.62] },
  boat: { crate: [0, 1.0, -2.1, 1.0, 0.7, 0.95], pax: [0.35, 0.75, -2.55] },
  jet: { crate: [0, -0.32, 0.2, 0.62, 0.62, 2.4], pax: null },
};
const CRATE_COL: Record<CargoKind, number> = { fragile: 0xe8c48a, urgent: 0xe85a3a, perishable: 0x7cc98f, passenger: 0x8a6e52 };

export class CargoView {
  private crate: THREE.InstancedMesh; private straps: THREE.InstancedMesh; private body: THREE.InstancedMesh; private head: THREE.InstancedMesh; private flare: THREE.InstancedMesh;
  private _m = new THREE.Matrix4(); private _b = new THREE.Matrix4(); private _w = new THREE.Matrix4(); private _l = new THREE.Matrix4(); private _q = new THREE.Quaternion(); private _e = new THREE.Euler(); private _p = new THREE.Vector3(); private _s = new THREE.Vector3(); private _c = new THREE.Color();
  private shown = false; private waitShown = false; private t = 0;
  constructor(add: (geo: THREE.BufferGeometry, mat: THREE.Material, max: number) => THREE.InstancedMesh) {
    const lit = (c: number, r = 0.8) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: 0 });
    this.crate = add(new THREE.BoxGeometry(1, 1, 1), lit(0xffffff), 2);
    this.straps = add(new THREE.BoxGeometry(1, 1, 1), lit(0x2a221c, 0.6), 4);
    this.body = add(new THREE.CapsuleGeometry(0.22, 0.5, 4, 8).translate(0, 0.47, 0), lit(0xffffff, 0.9), 2);
    this.head = add(new THREE.SphereGeometry(0.15, 12, 8).translate(0, 1.06, 0), lit(0xe8c4a0, 0.7), 2);
    this.flare = add(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), 1);
  }
  private set(m: THREE.InstancedMesh, i: number, base: THREE.Matrix4, x: number, y: number, z: number, sx: number, sy: number, sz: number, col: number) {
    this._l.compose(this._p.set(x, y, z), this._q.identity(), this._s.set(sx, sy, sz)); this._m.multiplyMatrices(base, this._l);
    m.setMatrixAt(i, this._m); m.setColorAt(i, this._c.set(col));
  }
  private fin(m: THREE.InstancedMesh, n: number) { m.count = n; m.visible = n > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  /** draw the load on the vehicle (kind null = nothing aboard) */
  ride(p: PlayerState | null, kind: CargoKind | null, coat: number) {
    if (!p || !kind || p.busy) { if (this.shown) { this.fin(this.crate, 0); this.fin(this.straps, 0); this.fin(this.body, 0); this.fin(this.head, 0); this.shown = false; } return; }
    this.shown = true;
    const base = this._b; this._e.set(-p.pitch, p.yaw, p.roll, 'XYZ'); this._q.setFromEuler(this._e); base.compose(this._p.set(p.x, p.y, p.z), this._q, this._s.set(1, 1, 1));
    const seat = SEAT[p.form];
    if (kind === 'passenger') {
      this.fin(this.crate, 0); this.fin(this.straps, 0);
      if (seat.pax) { const [x, y, z] = seat.pax; this.set(this.body, 0, base, x, y, z, 1, 1, 1, coat); this.set(this.head, 0, base, x, y, z, 1, 1, 1, 0xe8c4a0); this.fin(this.body, 1); this.fin(this.head, 1); }
      else { this.fin(this.body, 0); this.fin(this.head, 0); }
      return;
    }
    this.fin(this.body, 0); this.fin(this.head, 0);
    const [x, y, z, sx, sy, sz] = seat.crate;
    this.set(this.crate, 0, base, x, y, z, sx, sy, sz, CRATE_COL[kind]);
    if (p.form !== 'jet') { this.set(this.straps, 0, base, x, y, z - sz * 0.25, sx * 1.04, sy * 1.06, 0.07, 0x2a221c); this.set(this.straps, 1, base, x, y, z + sz * 0.25, sx * 1.04, sy * 1.06, 0.07, 0x2a221c); this.fin(this.straps, 2); }
    else this.fin(this.straps, 0);
    this.fin(this.crate, 1);
  }
  /** someone waiting to be picked up: a figure and a flare above them (null = nobody) */
  waiting(at: { x: number; y: number; z: number } | null, dt: number, coat: number) {
    if (!at) { if (this.waitShown) { if (!this.shown) { this.fin(this.body, 0); this.fin(this.head, 0); } this.fin(this.flare, 0); this.waitShown = false; } return; }
    this.t += dt; this.waitShown = true;
    const b2 = this._w.compose(this._p.set(at.x, at.y, at.z), this._q.identity(), this._s.set(2.2, 2.2, 2.2));
    const slot = this.shown && this.body.count === 1 ? 1 : 0;
    this.set(this.body, slot, b2, 0, 0, 0, 1, 1, 1, coat); this.set(this.head, slot, b2, 0, 0, 0, 1, 1, 1, 0xe8c4a0); this.fin(this.body, slot + 1); this.fin(this.head, slot + 1);
    const pulse = 1.6 + 0.5 * Math.sin(this.t * 6);
    this._m.compose(this._p.set(at.x, at.y + 9 + Math.sin(this.t * 1.7) * 0.6, at.z), this._q.identity(), this._s.set(pulse, pulse, pulse));
    this.flare.setMatrixAt(0, this._m); this.flare.setColorAt(0, this._c.set(0xff5a3a)); this.fin(this.flare, 1);
  }
}
