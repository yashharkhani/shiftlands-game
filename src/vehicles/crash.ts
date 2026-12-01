// Crashes: what happens when a vehicle meets something solid. Used by main.ts; the same module (with a respawn on a fixed
// route) drives the portfolio's test range and journey, where it was built and tested first.
//
// A hit is an impulse on the one simulated entity (sim.ts). The part of its velocity going into the obstacle bounces back
// (restitution), the part along it is rubbed away (friction), and a hit away from the centre line sets it spinning.
// Whatever the tyres, hull or wings have not yet brought back into line with the heading stays as `sim.slip`, so a knocked
// car skids and slides instead of stopping dead, and for a moment it does not answer the controls (`sim.stun`). Moving
// things (traffic) take their share of the impulse.
//
// A hit harder than the vehicle can take is a wreck. It comes apart into the pieces the rebuilds use (assemble.ts), and
// they fly, tumble, bounce, roll and slide, or float, under their own physics. Then they fly back together on the road
// and the drive carries on. The debris is seeded by where the crash happened, so a scripted run replays exactly; nothing
// in the frame loop allocates.
import * as THREE from 'three/webgpu';
import type { Sim, Form } from './sim';
import type { Fleet } from './fleet';
import type { Particles } from './fx';
import type { Piece } from './assemble';

/** something solid standing on the ground: an upright cylinder (rock, post), or with hx/hz an axis-aligned box (a city
 *  building; r is then its bounding radius) */
export interface Solid { x: number; z: number; r: number; top: number; hx?: number; hz?: number; /** it starts this high (a parapet up on the viaduct) */ bot?: number }
/** something that moves and can be knocked (traffic): a box on the ground with its own velocity and mass (t) */
export interface Mover { x: number; z: number; yaw: number; hx: number; hz: number; vx: number; vz: number; m: number; on: boolean; hit(dvx: number, dvz: number, spin: number): void }
export interface Ground { heightAt(x: number, z: number): number; surfaceAt(x: number, z: number): number; depthAt(x: number, z: number): number; WATER: number;
  /** floors above the ground (the viaduct): the highest at (x, z) a little above y at most, or -Infinity */ floorAt?(x: number, z: number, y: number): number }
export interface CrashOpts {
  ground: Ground; solids: Solid[]; movers?: Mover[];
  fx: { sparks: Particles; dust: Particles; spray: Particles };
  /** after a wreck: put the entity back where it can carry on, keeping its form (position, heading, speed: Sim.place).
   *  (nx, nz): the way it bounced off what it hit, level and unit; 0, 0 after a touchdown */
  respawn(sim: Sim, nx: number, nz: number): void;
  /** the gradient (rise over run) above which a face stops wheels like a wall; default 1.15 */
  steep?: number;
  /** a knock, a hard knock or a wreck (not scrapes): k is how hard against what this vehicle can take (1 and above wrecks it) */
  onHit?(k: number, tier: Tier): void;
}
/** scrape: touching, no knock. bump: a knock. crash: a hard knock (a moment of hit-stop). wreck: it came apart */
export type Tier = '' | 'scrape' | 'bump' | 'crash' | 'wreck';

/** Per form: half width, half length (m), mass (t), restitution, how readily an off-centre hit spins it, the speed into an
 *  obstacle that wrecks it, the touchdown speed that wrecks it (m/s), and its height (for the effects). */
interface Body { hx: number; hz: number; m: number; e: number; spin: number; wreck: number; land: number; h: number }
const BODY: Record<Form, Body> = {
  car: { hx: 0.98, hz: 2.38, m: 1.4, e: 0.22, spin: 0.8, wreck: 16, land: 22, h: 1.25 },
  bike: { hx: 0.42, hz: 1.12, m: 0.26, e: 0.15, spin: 1.1, wreck: 10, land: 15, h: 1.35 },
  boat: { hx: 1.18, hz: 3.0, m: 1.7, e: 0.3, spin: 0.55, wreck: 13, land: 20, h: 1.6 },
  jet: { hx: 3.4, hz: 3.9, m: 9, e: 0.15, spin: 0.35, wreck: 18, land: 30, h: 1.5 },
};
const KEYS = Object.keys(BODY.car) as (keyof Body)[], FORMS: Form[] = ['car', 'bike', 'boat', 'jet'];
/** below BUMP (m/s into the obstacle) a contact is only a scrape. Seconds: pieces flying, flying back, safe after */
const G = 9.81, MU = 0.35, BUMP = 2.5, REBUILD = 1.35, GHOST = 1.6;
const SPARK = [3, 1.1, 0.3], SAND = [0.82, 0.62, 0.42], FOAM = [2.3, 2.15, 1.95];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function rng(seed: number) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
/** a contact found against the vehicle's box: the normal (unit, level, from the obstacle to the vehicle), the overlap,
 *  and the arm (where it touches, from the vehicle's centre) */
const HIT = { nx: 0, nz: 0, depth: 0, ax: 0, az: 0 };

/** One piece of a wrecked vehicle. Its world matrix is T(c) * R(q) * O: O is the piece as it was at the crash, taken
 *  about its own centre, so c and q are all that move. ext: half sizes of its box in that frame; thin: its thinnest axis. */
interface Bit {
  piece: Piece; O: THREE.Matrix4; Oi: THREE.Matrix4; c: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3;
  ext: THREE.Vector3; thin: number; cs: THREE.Vector3; qs: THREE.Quaternion; d: number; wet: boolean; still: number; home: boolean;
}
const NONE: Bit[] = [];
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _s = new THREE.Vector3(), _v = new THREE.Vector3(), _P = new THREE.Vector3(), _ct = new THREE.Vector3();
const _box = new THREE.Box3(), _bb = new THREE.Box3(), ONE = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0), MIN_EXT = new THREE.Vector3(0.02, 0.02, 0.02);

export class Crash {
  /** ok: driving. scatter: the pieces are flying. rebuild: they are flying back together */
  state: 'ok' | 'scatter' | 'rebuild' = 'ok';
  /** the last wreck: how bad (0 just past what the vehicle can take, 1 at 2.5 times that, up to 1.6), and how long its
   *  pieces are left to fly and settle before they go back (s) */
  sev = 0; scatterT = 2.3;
  /** the last wreck was up on a floor above the ground (the viaduct): its pieces land on the floors too */
  private elev = false;
  /** the latest contact: how hard (m/s into the obstacle), what it counted as, and how many knocks so far */
  last = { impact: 0, tier: '' as Tier, n: 0, what: '' as '' | 'solid' | 'traffic' | 'face' | 'ground' | 'test', r: 0, h: 0 };
  /** what the contact being worked out is against: a solid (its radius and height), traffic, a steep face, the ground */
  private what: { what: '' | 'solid' | 'traffic' | 'face' | 'ground' | 'test'; r: number; h: number } = { what: '', r: 0, h: 0 };
  /** wrecks so far (tests, and the mission autopilot's report) */
  wrecks = 0;
  /** multiply the page's time step by this (the slow motion of a wreck, the hit-stop of a hard knock); glow for the pieces */
  timeScale = 1; energy = 0;
  private t = 0; private since = 0; private stopT = 0; private ghost = 0; private thuds = 0; private camW = 0; private fresh = false; private resume = 0; private noted = false; private fromJet = false; private cut = false;
  private form: Form = 'car'; private bits = {} as Record<Form, Bit[]>; private live = NONE; private near: Solid[] = [];
  private eye = new THREE.Vector3(); private eyeTo = new THREE.Vector3(); private recheck = 0; private look = new THREE.Vector3(); private centre = new THREE.Vector3(); private hitN = new THREE.Vector3();
  private body: Body = { ...BODY.car }; private reduce: boolean;

  constructor(public sim: Sim, public fleet: Fleet, public o: CrashOpts) {
    for (const f of FORMS) this.refit(f);
    this.reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  /** take the pieces of the craft now in use for a form. Call after fleet.replace (the garage equipped another build):
   *  a wreck of the old build is dropped first, since its pieces are about to be freed */
  refit(form: Form) {
    if (this.state !== 'ok' && this.form === form) this.cancel();
    this.bits[form] = this.fleet.crafts[form].pieces.map(piece => ({
      piece, O: new THREE.Matrix4(), Oi: new THREE.Matrix4(), c: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(),
      ext: new THREE.Vector3(), thin: 1, cs: new THREE.Vector3(), qs: new THREE.Quaternion(), d: 0, wet: false, still: 0, home: false }));
  }
  get wrecked() { return this.state !== 'ok'; }
  get label() { return this.state === 'scatter' ? 'wrecked · the pieces are settling' : this.state === 'rebuild' ? 'rebuilding' : ''; }
  /** 0..1 through the rebuild, for the HUD bar */
  get progress() { return this.state === 'rebuild' ? clamp(this.t / REBUILD, 0, 1) : 0; }
  /** the body of the vehicle as it is now (blended while it is between two forms) */
  private mix(): Body {
    const b = this.body;
    for (const k of KEYS) { let v = 0; for (const f of FORMS) { const w = this.sim.w(f); if (w > 0) v += BODY[f][k] * w; } b[k] = v; }
    return b;
  }

  /** Once per frame, before the page works out its time step. */
  tick(dtReal: number) {
    this.since += dtReal; this.stopT = Math.max(0, this.stopT - dtReal);
    this.timeScale = this.reduce ? 1 : (this.state === 'scatter' ? lerpN(0.6, 0.28, Math.min(1, this.sev)) + (0.72 - lerpN(0.32, 0, Math.min(1, this.sev))) * smooth(0.15, 1.1, this.since) : 1) * (this.stopT > 0 ? 0.3 : 1);
  }

  /** After sim.step (px, pz: where it was before the step): find contacts, apply the impulses, start a wreck. */
  step(dt: number, px: number, pz: number) {
    if (this.state !== 'ok' || !(dt > 0)) return;
    this.ghost = Math.max(0, this.ghost - dt); this.noted = false;
    const s = this.sim, B = this.mix(), g = this.o.ground;
    // a touchdown hard enough to hurt. Coming down out of the jet is a landing, not a crash: the vehicle rebuilds in the
    // air and drops onto its wheels or its hull by design, so that touchdown is never counted
    const landing = this.fromJet; if (s.s > 0) this.fromJet = true; else if (s.grounded) this.fromJet = false;
    if (s.justLanded && !landing && s.touch > B.land * 0.45) {
      this.what.what = 'ground'; this.what.r = this.what.h = 0;
      if (s.touch >= B.land && this.ghost <= 0) { this.wreck(0, 0, s.touch); return; }
      const k = s.touch / B.land; s.stun = Math.max(s.stun, k * 0.6); s.shock = Math.max(s.shock, k); s.vy = s.touch * 0.12; s.grounded = false;
      _P.set(s.pos.x, s.pos.y + 0.2, s.pos.z); this.burst(_P, 0, 0, s.touch * 0.6, s.onWater); this.note(s.touch, 'crash', k);
    }
    // a face too steep to climb (cliffs, the steep sides of peaks) stops wheels, from any angle
    if (s.s < 0.3 && !s.onWater) {
      const x = s.pos.x, z = s.pos.z, h = g.heightAt(x, z), gx = (g.heightAt(x + 1, z) - g.heightAt(x - 1, z)) / 2, gz = (g.heightAt(x, z + 1) - g.heightAt(x, z - 1)) / 2, sl = Math.hypot(gx, gz);
      if (sl > (this.o.steep ?? 1.15) && h > g.heightAt(px, pz) - 0.01 && s.pos.y < h + 1.5) {
        s.pos.x = px; s.pos.z = pz; if (s.grounded) s.pos.y = s.surfAt(px, pz);
        // a wall is a plane: met at an angle, the corner that reaches furthest into it touches first; met square on, the
        // whole face does (no turn). Within about 10 degrees of square the contact slides from the middle of the face to the corner
        const nx = -gx / sl, nz = -gz / sl, cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), dl = -(nx * cy - nz * sy), df = -(nx * sy + nz * cy);
        const lx = (Math.abs(dl) > Math.abs(df) ? Math.sign(dl) : clamp(dl / 0.18, -1, 1)) * B.hx, lz = (Math.abs(df) >= Math.abs(dl) ? Math.sign(df) : clamp(df / 0.18, -1, 1)) * B.hz;
        this.what.what = 'face'; this.what.r = 0; this.what.h = h - s.pos.y;
        this.contact(B, nx, nz, 0, cy * lx + sy * lz, -sy * lx + cy * lz, null, dt); if (this.state !== 'ok') return;
      }
    }
    if (this.ghost > 0) return;
    const reach = Math.hypot(B.hx, B.hz) + 0.2, cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    for (const c of this.o.solids) { // rock, buildings, towers, posts: a circle against the vehicle's box
      const dx = s.pos.x - c.x, dz = s.pos.z - c.z, lim = c.r + reach;
      if (dx > lim || dx < -lim || dz > lim || dz < -lim || s.pos.y >= c.top || (c.bot !== undefined && s.pos.y + B.h < c.bot)) continue;
      if (c.hx ? this.boxBox(B, cy, sy, c.x, c.z, c.hx, c.hz!) : this.circleBox(B, cy, sy, c.x, c.z, c.r)) { this.what.what = 'solid'; this.what.r = c.r; this.what.h = c.top - g.heightAt(c.x, c.z); this.contact(B, HIT.nx, HIT.nz, HIT.depth, HIT.ax, HIT.az, null, dt); if (this.state !== 'ok') return; }
    }
    if (this.o.movers && s.alt < 2.2) for (const c of this.o.movers) { // traffic: a capsule (its length, its width) against the vehicle's box
      if (!c.on) continue;
      const dx = s.pos.x - c.x, dz = s.pos.z - c.z, lim = c.hz + reach;
      if (dx > lim || dx < -lim || dz > lim || dz < -lim) continue;
      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), half = Math.max(0, c.hz - c.hx), t = clamp(dx * fx + dz * fz, -half, half);
      if (this.circleBox(B, cy, sy, c.x + fx * t, c.z + fz * t, c.hx)) { this.what.what = 'traffic'; this.what.r = c.hx; this.what.h = 0; this.contact(B, HIT.nx, HIT.nz, HIT.depth, HIT.ax, HIT.az, c, dt); if (this.state !== 'ok') return; }
    }
  }

  /** A circle (x, z, r) against the vehicle's box (cy, sy: its heading). Fills HIT; false if they do not touch. */
  private circleBox(B: Body, cy: number, sy: number, x: number, z: number, r: number) {
    const s = this.sim, dx = x - s.pos.x, dz = z - s.pos.z;
    const lx = dx * cy - dz * sy, lz = dx * sy + dz * cy; // the circle's centre in the vehicle's frame (across, along)
    let px = clamp(lx, -B.hx, B.hx), pz = clamp(lz, -B.hz, B.hz), nlx: number, nlz: number;
    const ex = lx - px, ez = lz - pz, d = Math.hypot(ex, ez);
    if (d > 1e-6) { if (d >= r) return false; nlx = -ex / d; nlz = -ez / d; HIT.depth = r - d; } // touching from outside: the nearest point of the box
    else { // the centre is inside the box: out through the nearer side
      const fx = B.hx - Math.abs(lx), fz = B.hz - Math.abs(lz);
      if (fx < fz) { nlx = lx > 0 ? -1 : 1; nlz = 0; px = lx > 0 ? B.hx : -B.hx; HIT.depth = fx + r; } else { nlx = 0; nlz = lz > 0 ? -1 : 1; pz = lz > 0 ? B.hz : -B.hz; HIT.depth = fz + r; }
    }
    HIT.nx = cy * nlx + sy * nlz; HIT.nz = -sy * nlx + cy * nlz; HIT.ax = cy * px + sy * pz; HIT.az = -sy * px + cy * pz;
    return true;
  }

  /** An axis-aligned box (centre x, z; half extents hx, hz) against the vehicle's box: separating axes (the two world axes,
   *  the vehicle's two). Fills HIT; false if they do not touch. The lever arm is the vehicle corner that reaches furthest
   *  into the box; met within about 10 degrees of square, it slides to the middle of that side (as for steep faces). */
  private boxBox(B: Body, cy: number, sy: number, x: number, z: number, hx: number, hz: number) {
    const s = this.sim, dx = x - s.pos.x, dz = z - s.pos.z, acy = Math.abs(cy), asy = Math.abs(sy);
    const ox = B.hx * acy + B.hz * asy + hx - Math.abs(dx); if (ox <= 0) return false;
    const oz = B.hx * asy + B.hz * acy + hz - Math.abs(dz); if (oz <= 0) return false;
    const lx = dx * cy - dz * sy, lz = dx * sy + dz * cy;
    const oa = B.hx + hx * acy + hz * asy - Math.abs(lx); if (oa <= 0) return false;
    const ob = B.hz + hx * asy + hz * acy - Math.abs(lz); if (ob <= 0) return false;
    const m = Math.min(ox, oz, oa, ob); let nx: number, nz: number;
    if (m === ox) { nx = dx > 0 ? -1 : 1; nz = 0; } else if (m === oz) { nx = 0; nz = dz > 0 ? -1 : 1; }
    else if (m === oa) { const g = lx > 0 ? -1 : 1; nx = cy * g; nz = -sy * g; } else { const g = lz > 0 ? -1 : 1; nx = sy * g; nz = cy * g; }
    const nlx = nx * cy - nz * sy, nlz = nx * sy + nz * cy;
    const px = (Math.abs(nlx) > 0.17 ? -Math.sign(nlx) : -nlx / 0.17) * B.hx, pz = (Math.abs(nlz) > 0.17 ? -Math.sign(nlz) : -nlz / 0.17) * B.hz;
    HIT.nx = nx; HIT.nz = nz; HIT.depth = m; HIT.ax = cy * px + sy * pz; HIT.az = -sy * px + cy * pz;
    return true;
  }

  /** One contact. n (unit, level) points from the obstacle to the vehicle; depth is how far they overlap; (ax, az) is
   *  where on the vehicle it touches, from its centre (the lever arm for the spin). */
  private contact(B: Body, nx: number, nz: number, depth: number, ax: number, az: number, other: Mover | null, dt: number) {
    const s = this.sim;
    s.pos.x += nx * depth; s.pos.z += nz * depth;
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), cp = Math.max(0.3, Math.cos(s.pitch * clamp((s.s - 0.3) / 0.45, 0, 1)));
    const vx = sy * s.speed * cp + s.slip.x, vz = cy * s.speed * cp + s.slip.y;
    _P.set(s.pos.x + ax, s.pos.y + B.h * 0.35, s.pos.z + az);
    // the velocity of that point (the body's own spin adds to it), relative to the other body
    const rvx = vx + s.spin * az - (other ? other.vx : 0), rvz = vz - s.spin * ax - (other ? other.vz : 0), vn = rvx * nx + rvz * nz;
    const tx = rvx - vn * nx, tz = rvz - vn * nz, ts = Math.hypot(tx, tz);
    if (ts > 4) this.scrape(_P, nx, nz, tx / ts, tz / ts, ts, dt);
    if (vn >= -0.05) { if (ts > 4) this.note(0, 'scrape'); return; } // already moving apart
    // a hit off the centre line turns the body instead of only pushing it back: its turning inertia (eased by the
    // tyres, B.spin) goes into how hard the contact pushes
    const invI = 3 * B.spin / (B.m * (B.hx * B.hx + B.hz * B.hz)), rn = az * nx - ax * nz;
    const impact = -vn, inv = 1 / B.m + rn * rn * invI + (other ? 1 / other.m : 0), jn = (1 + B.e) * impact / inv, jt = ts > 1e-3 ? Math.min(MU * jn, ts / inv) : 0;
    const Jx = jn * nx - (ts > 1e-3 ? jt * tx / ts : 0), Jz = jn * nz - (ts > 1e-3 ? jt * tz / ts : 0); // the impulse on the vehicle
    if (other) { // the other one takes the same impulse the other way, and turns about its own centre
      const bx = _P.x - other.x, bz = _P.z - other.z, ox = -Jx / other.m, oz = -Jz / other.m;
      other.hit(ox, oz, clamp((bz * ox - bx * oz) * 3 / (other.hx * other.hx + other.hz * other.hz), -5, 5));
    }
    if (impact >= B.wreck && this.ghost <= 0) { this.wreck(nx, nz, impact); return; }
    // the new velocity: what lies along the heading is speed, the rest is slip; the arm turns the impulse into spin
    const dvx = Jx / B.m, dvz = Jz / B.m, nvx = vx + dvx, nvz = vz + dvz, along = nvx * sy + nvz * cy, before = s.speed;
    s.speed = along / cp; s.slip.set(nvx - sy * along, nvz - cy * along);
    s.spin = clamp(s.spin + (az * Jx - ax * Jz) * invI, -4.5, 4.5);
    s.accel = clamp(s.accel + (s.speed - before) / Math.max(dt, 1 / 120) * 0.25, -60, 60); // the body pitches with the jolt
    if (impact < BUMP) { this.note(impact, 'scrape'); return; }
    const hard = impact >= B.wreck * 0.45;
    s.stun = Math.max(s.stun, clamp((impact - BUMP) / B.wreck * 1.1, 0, 0.85)); s.shock = Math.max(s.shock, Math.min(1, impact / B.wreck));
    if (hard) this.stopT = 0.08;
    this.burst(_P, nx, nz, impact, s.onWater); this.note(impact, hard ? 'crash' : 'bump');
  }
  /** keep the hardest contact of the step (two blocks touched at once must not report the lighter one) */
  private note(impact: number, tier: Tier, k = impact / this.body.wreck) {
    if (tier !== 'scrape') this.last.n++;
    if (this.noted && impact < this.last.impact && tier !== 'wreck') return;
    this.noted = true; this.last.impact = impact; this.last.tier = tier; this.last.what = this.what.what; this.last.r = this.what.r; this.last.h = this.what.h;
    if (tier !== 'scrape') this.o.onHit?.(k, tier);
  }

  /** The hit was more than the vehicle can take: it comes apart. n is the way it bounced off (0, 0 for a touchdown). */
  wreck(nx: number, nz: number, impact: number) {
    const s = this.sim;
    if (s.busy) { const f = s.p < 0.5 ? s.form : s.to; s.form = s.to = f; s.p = 0; s.next = null; } // a rebuild under way stops where it is nearer
    s.hold = false; this.form = s.form;
    this.fleet.show(this.form, this.form, 0);
    const root = this.fleet.crafts[this.form].root, B = this.mix(); root.updateMatrixWorld(true);
    // how everything was moving, and how it bounced: off the obstacle, or up off the ground
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), cp = Math.cos(s.pitch * clamp((s.s - 0.3) / 0.45, 0, 1));
    let bx = sy * s.speed * cp + s.slip.x, bz = cy * s.speed * cp + s.slip.y, by = s.grounded ? 0 : Math.max(0, s.vy) * 0.5;
    if (nx || nz) { const vn = bx * nx + bz * nz; if (vn < 0) { bx -= 1.3 * vn * nx; bz -= 1.3 * vn * nz; } } else by = impact * 0.32;
    const R = rng(Math.round(s.pos.x * 7) * 92821 + Math.round(s.pos.z * 7) * 68917 + FORMS.indexOf(this.form));
    // how bad: 0 just past what the vehicle can take, 1 at two and a half times that (the car: 58 and 144 km/h), on to 1.6.
    // Everything scales with it: how many pieces come off, how fast they leave, how high, how fast they turn, how long the
    // slow motion and the settling last
    const lim = nx || nz ? B.wreck : B.land, sev = clamp((impact - lim) / (lim * 1.5), 0, 1.6), s1 = Math.min(1, sev), more = Math.max(0, sev - 1) / 0.6; // (a touchdown: against the landing it can take)
    this.sev = sev; this.scatterT = 1.7 + 0.6 * s1 + 0.5 * more;
    const cx = s.pos.x, cyy = s.pos.y + B.h * 0.5, cz = s.pos.z;
    this.elev = s.pos.y > this.o.ground.heightAt(cx, cz) + 2;
    this.live = this.bits[this.form];
    for (const b of this.live) {
      const node = b.piece.node;
      b.c.copy(b.piece.cl).applyMatrix4(node.matrixWorld);
      b.O.makeTranslation(-b.c.x, -b.c.y, -b.c.z).multiply(node.matrixWorld); b.Oi.copy(b.O).invert();
      this.boxOf(node).getSize(b.ext).multiplyScalar(0.5).max(MIN_EXT);
      b.thin = b.ext.x <= b.ext.y && b.ext.x <= b.ext.z ? 0 : b.ext.y <= b.ext.z ? 1 : 2;
    }
    // on the ground a lighter crash breaks off only some pieces: those on the side that hit (underneath, for a touchdown),
    // a little at random; the rest stay where they are, the battered shell. In the air (or the jet) everything comes apart.
    const onGround = s.grounded && this.form !== 'jet', reach = Math.max(B.hx, B.hz);
    const off = onGround ? Math.ceil(this.live.length * (0.3 + 0.7 * s1)) : this.live.length;
    const rank = this.live.map(b => ({ b, k: (nx || nz ? -((b.c.x - cx) * nx + (b.c.z - cz) * nz) / reach : (cyy - b.c.y) / B.h) + R() * 0.6 }));
    rank.sort((a, b) => b.k - a.k);
    const loose = new Set(rank.slice(0, off).map(r => r.b));
    const maxV = 16 + 12 * s1 + 6 * more, jig = 0.5 + sev, up = 0.6 + 1.5 * sev, turn = 0.4 + 0.75 * sev;
    for (const b of this.live) {
      const node = b.piece.node;
      b.q.identity(); b.wet = false; b.home = false; node.matrixAutoUpdate = false; node.visible = true;
      if (!loose.has(b)) { b.v.set(0, 0, 0); b.w.set(0, 0, 0); b.still = 1; continue; } // stays on the shell, where it was
      // each loose piece leaves with the vehicle's bounce, thrown out from the middle and up, turning about a random axis
      _a.set(b.c.x - cx, b.c.y - cyy + 0.4, b.c.z - cz); if (_a.lengthSq() < 1e-6) _a.set(R() - 0.5, 1, R() - 0.5); _a.normalize();
      const out = (1 + R() * 3) * (0.8 + 2.6 * sev);
      b.v.set(bx * (0.55 + R() * 0.4) + _a.x * out + (R() - 0.5) * 2 * jig, by * (0.6 + R() * 0.6) + _a.y * out * 0.6 + (0.8 + R() * 2.5) * up, bz * (0.55 + R() * 0.4) + _a.z * out + (R() - 0.5) * 2 * jig);
      if (b.v.lengthSq() > maxV * maxV) b.v.setLength(maxV);
      b.w.set(R() - 0.5, R() - 0.5, R() - 0.5).normalize().multiplyScalar((3 + R() * 9) / (0.4 + b.ext.length()) * turn);
      b.still = 0;
    }
    this.near.length = 0; for (const c of this.o.solids) if (Math.abs(c.x - cx) < 90 && Math.abs(c.z - cz) < 90) this.near.push(c); // what the pieces can land against
    s.speed = 0; s.slip.set(0, 0); s.spin = s.vy = s.stun = s.landed = s.latG = s.accel = 0; s.shock = 1;
    this.state = 'scatter'; this.t = 0; this.since = 0; this.fresh = true; this.cut = false; this.wrecks++; this.centre.set(cx, cyy, cz); this.hitN.set(nx, 0, nz);
    _P.set(cx, cyy, cz); this.burst(_P, nx, nz, impact * 1.4, s.onWater); this.burst(_P, -nx, -nz, impact, s.onWater);
    this.note(impact, 'wreck');
  }
  /** test hook: wreck it now, as if it had run head-on into a wall */
  force(impact?: number) { this.what.what = 'test'; this.what.r = this.what.h = 0; if (this.state === 'ok') this.wreck(-Math.sin(this.sim.yaw), -Math.cos(this.sim.yaw), impact ?? this.mix().wreck * 1.3); }
  /** drop a wreck at once, and any grace period after one (the page is moving the vehicle somewhere else) */
  cancel() {
    this.ghost = 0;
    if (this.state === 'ok') return;
    for (const b of this.live) { b.piece.node.matrixAutoUpdate = true; b.piece.node.visible = true; }
    this.live = NONE; this.state = 'ok'; this.camW = 0; this.timeScale = 1; this.energy = 0; this.cut = false;
  }
  /** where the pieces are (tests: the same crash must give the same debris) */
  snapshot() { return this.live.map(b => [b.c.x, b.c.y, b.c.z].map(v => Math.round(v * 1000) / 1000)); }

  /** After fleet.show: move the pieces of a wreck. */
  apply(dt: number) {
    if (this.state === 'ok') { this.energy = 0; return; }
    this.sim.shock *= Math.exp(-2.5 * dt);
    this.fleet.crafts[this.form].root.updateMatrixWorld(true);
    this.t += dt;
    if (this.state === 'scatter') {
      const n = Math.max(1, Math.ceil(dt * 60 - 1e-6)), h = dt / n; this.thuds = 0; this.centre.set(0, 0, 0);
      for (const b of this.live) {
        if (dt > 0 && b.still < 0.5) for (let i = 0; i < n; i++) this.integrate(b, h);
        this.write(b.piece.node, b.c, b.q, b.O); this.centre.add(b.c);
      }
      this.centre.divideScalar(Math.max(1, this.live.length));
      this.energy = 0.8 * Math.exp(-2 * this.t);
      if (this.t >= this.scatterT) this.startRebuild();
    }
    if (this.state === 'rebuild') {
      this.flyHome(dt); this.energy = 0.9 * Math.sin(Math.PI * clamp(this.t / REBUILD, 0, 1));
      if (this.t >= REBUILD) this.finish();
    }
  }

  /** One step of a flying piece: gravity, drag, spin; bounce, slide and roll on the ground, float on the water. */
  private integrate(b: Bit, dt: number) {
    const g = this.o.ground, c = b.c, v = b.v;
    v.y -= G * dt; v.multiplyScalar(Math.exp(-0.06 * dt)); c.addScaledVector(v, dt);
    const wl = b.w.length(); if (wl > 1e-4) { _q.setFromAxisAngle(_a.copy(b.w).divideScalar(wl), wl * dt); b.q.premultiply(_q); }
    // how far the piece reaches below its centre at this attitude (its box, turned, towards -y)
    const { x, y, z, w } = b.q;
    const low = b.ext.x * Math.abs(2 * (x * y + w * z)) + b.ext.y * Math.abs(1 - 2 * (x * x + z * z)) + b.ext.z * Math.abs(2 * (y * z - w * x));
    let touch = false;
    if (g.depthAt(c.x, c.z) > 0.2) { // the lake: it floats, about half under
      if (c.y - low * 0.5 < g.WATER) { // it bobs up to ride with most of itself above the water (so it can still be seen)
        if (!b.wet) { if (v.y < -2.5) this.splash(c, -v.y); v.y *= 0.35; v.x *= 0.7; v.z *= 0.7; } // hitting the water takes most of the fall out of it: no deep plunge
        b.wet = touch = true; v.y += (G + (g.WATER + low * 0.3 - c.y) * 16) * dt; v.multiplyScalar(Math.exp(-2.2 * dt)); b.w.multiplyScalar(Math.exp(-1.4 * dt)); // buoyancy holds its weight, then springs it to the float line
      }
    } else {
      const h = this.elev && g.floorAt ? Math.max(g.heightAt(c.x, c.z), g.floorAt(c.x, c.z, c.y - low)) : g.heightAt(c.x, c.z);
      if (c.y - low < h) {
        c.y = h + low; touch = true;
        _a.set(-(g.heightAt(c.x + 0.5, c.z) - g.heightAt(c.x - 0.5, c.z)), 1, -(g.heightAt(c.x, c.z + 0.5) - g.heightAt(c.x, c.z - 0.5))).normalize(); // the ground's normal
        const vn = v.dot(_a);
        if (vn < 0) { v.addScaledVector(_a, -1.3 * vn); if (vn < -3.5) this.thud(c, -vn); }
        // it slides to a stop along the ground, rolling the way it slides
        _b.copy(v).addScaledVector(_a, -v.dot(_a));
        v.addScaledVector(_b, -(1 - Math.exp(-4.5 * dt)));
        if (_b.lengthSq() > 1) { _s.crossVectors(_a, _b).divideScalar(Math.max(0.08, low)); b.w.lerp(_s, 1 - Math.exp(-3 * dt)); } else b.w.multiplyScalar(Math.exp(-5 * dt));
      }
    }
    if (touch && v.lengthSq() < 6) { // slow enough to lie down: its thinnest side turns towards the sky
      _a.set(b.thin === 0 ? 1 : 0, b.thin === 1 ? 1 : 0, b.thin === 2 ? 1 : 0).applyQuaternion(b.q);
      _b.set(0, _a.y >= 0 ? 1 : -1, 0); _q.setFromUnitVectors(_a, _b); _q2.identity().slerp(_q, 1 - Math.exp(-3.5 * dt)); b.q.premultiply(_q2);
      b.w.multiplyScalar(Math.exp(-3 * dt));
    }
    for (const so of this.near) { // rock and walls stop pieces too
      if (c.y - low > so.top || (so.bot !== undefined && c.y + low < so.bot)) continue;
      if (so.hx) { // a box: out through the nearer side
        const dx = c.x - so.x, dz = c.z - so.z, fx = so.hx + 0.2 - Math.abs(dx), fz = so.hz! + 0.2 - Math.abs(dz);
        if (fx > 0 && fz > 0) {
          const nx = fx < fz ? Math.sign(dx) || 1 : 0, nz = fx < fz ? 0 : Math.sign(dz) || 1;
          if (nx) c.x = so.x + nx * (so.hx + 0.2); else c.z = so.z + nz * (so.hz! + 0.2);
          const vn = v.x * nx + v.z * nz; if (vn < 0) { v.x -= 1.35 * vn * nx; v.z -= 1.35 * vn * nz; b.w.multiplyScalar(0.7); }
        }
        continue;
      }
      const dx = c.x - so.x, dz = c.z - so.z, rr = so.r + 0.2, d2 = dx * dx + dz * dz;
      if (d2 < rr * rr) {
        const d = Math.sqrt(d2) || 1e-3, nx = dx / d, nz = dz / d; c.x = so.x + nx * rr; c.z = so.z + nz * rr;
        const vn = v.x * nx + v.z * nz; if (vn < 0) { v.x -= 1.35 * vn * nx; v.z -= 1.35 * vn * nz; b.w.multiplyScalar(0.7); }
      }
    }
    b.still = touch && v.lengthSq() < 0.05 && b.w.lengthSq() < 0.05 ? b.still + dt : 0;
  }

  /** The pieces have settled: put the entity back on the route and start them flying home. */
  private startRebuild() {
    const s = this.sim; this.o.respawn(s, this.hitN.x, this.hitN.z); this.resume = s.speed; s.speed = 0; // it stands still until it is whole, then moves off
    this.cut = Math.hypot(s.pos.x - this.centre.x, s.pos.z - this.centre.z) > 1.5 * (6 + 2.2 * Math.max(this.body.hx, this.body.hz)); // rebuilt far away: the camera cuts back
    this.fleet.place(s.pos, s.pitch, s.yaw, s.roll); this.fleet.crafts[this.form].root.updateMatrixWorld(true);
    // the frame goes back first and the outer skin last: order by how far each piece sits from the middle of the vehicle
    const mid = _s.set(s.pos.x, s.pos.y + this.mix().h * 0.5, s.pos.z), order = this.live.map(b => { this.target(b, _ct, _q2); return { b, d: _ct.distanceToSquared(mid) }; }).sort((a, b) => a.d - b.d);
    order.forEach(({ b }, i) => { b.d = 0.32 * i / Math.max(1, order.length - 1); b.cs.copy(b.c); b.qs.copy(b.q); b.home = false; });
    this.state = 'rebuild'; this.t = 0;
  }
  /** Where a piece belongs on the vehicle as it stands now: its centre, and its turn relative to the moment of the crash. */
  private target(b: Bit, outC: THREE.Vector3, outQ: THREE.Quaternion) {
    const node = b.piece.node;
    _m2.compose(node.position, node.quaternion, node.scale).premultiply(node.parent!.matrixWorld);
    outC.copy(b.piece.cl).applyMatrix4(_m2);
    _m.makeTranslation(-outC.x, -outC.y, -outC.z).multiply(_m2).multiply(b.Oi).decompose(_a, outQ, _b);
  }
  /** Each piece flies one arc, up and over, from where it lies to where it belongs, turning back as it goes. */
  private flyHome(dt: number) {
    const r = this.t / REBUILD; this.centre.set(0, 0, 0);
    for (const b of this.live) {
      const node = b.piece.node;
      if (b.home) { this.centre.add(_ct.copy(b.piece.cl).applyMatrix4(node.matrixWorld)); continue; }
      const u = clamp((r - b.d) / 0.68, 0, 1);
      this.target(b, _ct, _q2);
      if (u >= 1) { b.home = true; node.matrixAutoUpdate = true; this.centre.add(_ct); continue; } // home: its own transform takes over again
      const e = smoother(u);
      const k0 = (1 - e) * (1 - e), k1 = 2 * e * (1 - e), k2 = e * e, lift = 1 + 0.15 * b.cs.distanceTo(_ct);
      _P.set(b.cs.x * k0 + (b.cs.x + _ct.x) / 2 * k1 + _ct.x * k2, b.cs.y * k0 + (Math.max(b.cs.y, _ct.y) + lift) * k1 + _ct.y * k2, b.cs.z * k0 + (b.cs.z + _ct.z) / 2 * k1 + _ct.z * k2);
      _q.slerpQuaternions(b.qs, _q2, e);
      this.write(node, _P, _q, b.O); this.centre.add(_P);
      if (u > 0 && u < 0.85 && Math.random() < dt * 9) { _v.set((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3); this.o.fx.sparks.emit(_P, _v, { size: 0.05, grow: -0.04, life: 0.3 + Math.random() * 0.3, alpha: 1, color: SPARK, drag: 1.2 }); }
    }
    this.centre.divideScalar(Math.max(1, this.live.length));
  }
  private finish() {
    for (const b of this.live) { b.piece.node.matrixAutoUpdate = true; b.piece.node.visible = true; }
    this.live = NONE; this.state = 'ok'; this.ghost = GHOST; this.energy = 0; this.sim.speed = this.resume; this.cut = false;
  }
  /** set a piece's world matrix to T(c) R(q) O, through whatever its parent is doing this frame */
  private write(node: THREE.Object3D, c: THREE.Vector3, q: THREE.Quaternion, O: THREE.Matrix4) {
    _m.compose(c, q, ONE).multiply(O);
    _inv.copy(node.parent!.matrixWorld).invert(); node.matrix.multiplyMatrices(_inv, _m); node.matrixWorldNeedsUpdate = true;
  }
  /** the box of what is visible in a piece (exhaust plumes that are switched off do not count) */
  private boxOf(node: THREE.Object3D) {
    _box.makeEmpty();
    node.traverseVisible(o => { const me = o as THREE.Mesh; if (!me.isMesh) return; if (!me.geometry.boundingBox) me.geometry.computeBoundingBox(); _box.union(_bb.copy(me.geometry.boundingBox!).applyMatrix4(me.matrixWorld)); });
    if (_box.isEmpty()) _box.setFromCenterAndSize(_a.set(0, 0, 0), MIN_EXT);
    return _box;
  }

  /** Call after the page has placed its camera: during a wreck it cuts to a camera that watches the pieces, then hands back.
   *  When the vehicle is rebuilt far from the crash (on the nearest road), it cuts straight back instead: easing across
   *  that distance would carry the camera through whatever stands between. */
  view(camera: THREE.PerspectiveCamera, dtReal: number) {
    if (this.state === 'ok' && this.camW <= 0) return;
    if (this.cut) { this.camW = 0; return; }
    const B = this.mix(), far = 6 + 2.2 * Math.max(B.hx, B.hz); // how far back to stand: about 11 m for the car, 15 m for the jet
    if (this.fresh) { // back, up and off to the side of the line of the hit (the pieces fly across the picture, not into the lens)
      this.fresh = false; this.look.copy(this.centre);
      this.pickEye(camera.position, far, Math.max(camera.position.y + 1.2, this.centre.y + (this.sim.onWater ? 0.55 : 0.35) * far), this.eye);
      this.eyeTo.copy(this.eye); this.recheck = 0.3;
    }
    const want = this.state === 'scatter' ? 1 : this.state === 'rebuild' ? 1 - smoother(clamp(this.t / (REBUILD * 0.8), 0, 1)) : 0;
    this.camW = want > this.camW ? Math.min(want, this.camW + dtReal * 3.5) : want;
    if (this.camW <= 1e-3) { this.camW = 0; return; }
    this.look.lerp(this.centre, 1 - Math.exp(-5 * dtReal));
    // the pieces move: a few times a second, if something now stands between the camera and them, it moves to a clear spot
    if (this.state === 'scatter' && (this.recheck -= dtReal) <= 0) { this.recheck = 0.3; if (this.blocked(this.eyeTo, this.look) > 0) this.pickEye(this.eyeTo, far, this.eyeTo.y, this.eyeTo); }
    _a.subVectors(this.look, this.eyeTo); const d = _a.length(); if (d > far * 2) this.eyeTo.addScaledVector(_a, (d - far * 2) / d * (1 - Math.exp(-3 * dtReal))); // follow if the pieces go far
    this.eye.lerp(this.eyeTo, 1 - Math.exp(-2.5 * dtReal));
    this.eye.y = Math.max(this.eye.y, this.o.ground.surfaceAt(this.eye.x, this.eye.z) + 1);
    _m.lookAt(this.eye, this.look, UP); _q.setFromRotationMatrix(_m);
    const w = smoother(this.camW); camera.position.lerp(this.eye, w); camera.quaternion.slerp(_q, w);
  }

  /** Where the crash camera stands to watch the pieces (this.look) from about `far` away: off to either side of the line
   *  of the hit, or back towards `from`; at `low` first, then higher up. The first spot with a clear view wins (buildings,
   *  trees and hills in the way are counted), else the least blocked. `out` may be `from`. */
  private pickEye(from: THREE.Vector3, far: number, low: number, out: THREE.Vector3) {
    const at = this.look; _a.subVectors(from, at); _a.y = 0; const d = _a.length();
    if (d < 1e-3) _a.set(-Math.sin(this.sim.yaw), 0, -Math.cos(this.sim.yaw)); else _a.divideScalar(d);
    const dist = Math.max(Math.min(d, far * 2) + 2, far), high = at.y + 0.95 * far;
    const hit = this.hitN.lengthSq() > 0.25; _b.set(-this.hitN.z, 0, this.hitN.x); if (_b.dot(_a) < 0) _b.negate();
    let best = 1e9; _ct.copy(from);
    for (let i = 0; i < 6; i++) {
      const k = i % 3, up = i < 3 ? low : Math.max(low, high);
      if (k === 0) { if (!hit) continue; _v.copy(_a).multiplyScalar(0.45).addScaledVector(_b, 0.9); } else if (k === 1) { if (!hit) continue; _v.copy(_a).multiplyScalar(0.45).addScaledVector(_b, -0.9); } else _v.copy(_a);
      _v.normalize(); _P.copy(at).addScaledVector(_v, dist); _P.y = Math.max(up, this.o.ground.surfaceAt(_P.x, _P.z) + 1);
      const score = this.blocked(_P, at) + i * 0.01;
      if (score < best) { best = score; _ct.copy(_P); }
      if (score < 0.5) break;
    }
    out.copy(_ct);
  }
  /** how much stands between an eye and a point: solids the line passes through below their tops (thin ones, like trees,
   *  counted as at least 2 m wide for their crowns), the eye standing inside one, and ground rising above the line */
  private blocked(eye: THREE.Vector3, at: THREE.Vector3) {
    let n = 0; const dx = at.x - eye.x, dz = at.z - eye.z, l2 = dx * dx + dz * dz || 1;
    for (const so of this.near) {
      const t = clamp(((so.x - eye.x) * dx + (so.z - eye.z) * dz) / l2, 0, 1), ex = eye.x + dx * t - so.x, ez = eye.z + dz * t - so.z, r = Math.max(so.r, 2) + 0.3;
      const inside = so.hx ? Math.abs(ex) < so.hx + 0.3 && Math.abs(ez) < so.hz! + 0.3 : ex * ex + ez * ez < r * r;
      if (inside && eye.y + (at.y - eye.y) * t < so.top + 0.5) n += t === 0 ? 5 : 1;
    }
    for (let i = 1; i < 6; i++) { const t = i / 6; if (this.o.ground.heightAt(eye.x + dx * t, eye.z + dz * t) > eye.y + (at.y - eye.y) * t) n++; }
    return n;
  }

  // ---- effects
  private scrape(P: THREE.Vector3, nx: number, nz: number, tx: number, tz: number, ts: number, dt: number) {
    const n = Math.min(4, ts * dt * 9);
    for (let i = 0; i < n; i++) if (Math.random() < n - i) {
      const f = ts * (0.3 + Math.random() * 0.4);
      _v.set(tx * f + nx * (1 + Math.random() * 2), 0.5 + Math.random() * 2.5, tz * f + nz * (1 + Math.random() * 2));
      this.o.fx.sparks.emit(P, _v, { size: 0.04 + Math.random() * 0.04, grow: -0.03, life: 0.25 + Math.random() * 0.35, alpha: 1, color: SPARK, drag: 1.4, g: 9 });
    }
  }
  private burst(P: THREE.Vector3, nx: number, nz: number, impact: number, wet: boolean) {
    const { sparks, dust, spray } = this.o.fx, R = Math.random;
    for (let i = 0, n = Math.min(48, impact * 2.4); i < n; i++) {
      _v.set(nx * (1.5 + R() * 5) + (R() - 0.5) * 7, 1 + R() * 5.5, nz * (1.5 + R() * 5) + (R() - 0.5) * 7);
      sparks.emit(P, _v, { size: 0.05 + R() * 0.05, grow: -0.04, life: 0.3 + R() * 0.55, alpha: 1, color: SPARK, drag: 1.3, g: 9 });
    }
    for (let i = 0, n = Math.min(12, 2 + impact * 0.5); i < n; i++) {
      _v.set(nx * R() * 3 + (R() - 0.5) * 3, 0.6 + R() * 2.2, nz * R() * 3 + (R() - 0.5) * 3);
      if (wet) spray.emit(P, _v.multiplyScalar(2), { size: 0.15 + R() * 0.25, grow: 1.2, life: 0.9 + R() * 0.6, alpha: 0.5, color: FOAM, drag: 0.8, g: 10 });
      else dust.emit(P, _v, { size: 0.6 + R() * 0.6, grow: 3.2, life: 1.2 + R() * 1.2, alpha: 0.24, color: SAND, drag: 1.4 });
    }
  }
  /** a piece landing hard kicks up a puff of sand; a piece hitting the water a little spray. A few per frame at most:
   *  seventy pieces each throwing their own would bury the wreck in white */
  private thud(c: THREE.Vector3, speed: number) {
    if (this.thuds++ > 8) return;
    _v.set((Math.random() - 0.5) * 2, 0.5 + Math.random(), (Math.random() - 0.5) * 2);
    this.o.fx.dust.emit(c, _v, { size: 0.4 + Math.min(1, speed / 10), grow: 2.4, life: 1 + Math.random(), alpha: 0.22, color: SAND, drag: 1.5 });
  }
  private splash(c: THREE.Vector3, speed: number) {
    if (this.thuds++ > 3) return;
    for (let i = 0, n = Math.min(4, 1 + speed * 0.25); i < n; i++) {
      _v.set((Math.random() - 0.5) * 4, 2 + Math.random() * speed * 0.5, (Math.random() - 0.5) * 4);
      this.o.fx.spray.emit(c, _v, { size: 0.12 + Math.random() * 0.2, grow: 1, life: 0.8 + Math.random() * 0.5, alpha: 0.5, color: FOAM, drag: 0.7, g: 10 });
    }
  }
}
