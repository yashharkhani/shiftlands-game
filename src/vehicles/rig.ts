// Transformation rig: the whole vehicle pose is a pure function of one number per mode, each in [0, 1]
// (all 0 = car; jet = 1 is the jet; boat = 1 is the boat). Every moving part owns tracks with their own
// window and easing, tagged with the modes that use them. A track shared by several modes (the wheels
// retract for both the jet and the boat) is driven by the largest of their values, so a direct
// jet <-> boat crossfade keeps the gear up. Everything can be scrubbed, reversed or frozen for stills.
import * as THREE from 'three/webgpu';

export type Ease = (t: number) => number;
const back = (k: number): Ease => t => { const u = t - 1; return 1 + (k + 1) * u * u * u + k * u * u; };
export const E = {
  lin: (t: number) => t,
  io: (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  in: (t: number) => t * t * t,
  snap: back(1.35),           // overshoot then settle: reads as a latch closing
  soft: back(0.6),
  ioBack: (t: number) => { const c = 1.2 * 1.525; return t < 0.5 ? (Math.pow(2 * t, 2) * ((c + 1) * 2 * t - c)) / 2 : (Math.pow(2 * t - 2, 2) * ((c + 1) * (t * 2 - 2) + c) + 2) / 2; },
};

export type ModeId = 'jet' | 'boat' | 'bike';
export type ModeWeights = Partial<Record<ModeId, number>>;
interface Track { modes: ModeId[]; node: THREE.Object3D; s0: number; s1: number; ease: Ease; p?: THREE.Vector3; r?: THREE.Vector3; sc?: THREE.Vector3 }
interface Rest { p: THREE.Vector3; r: THREE.Euler; s: THREE.Vector3 }
export interface PartInfo { node: THREE.Object3D; name: string; group: string; dir: THREE.Vector3 }

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

/** Telescoping strut between two anchors; re-aimed after every pose so pistons really follow the parts. */
export class Link {
  sleeve: THREE.Mesh; rod: THREE.Mesh;
  constructor(public root: THREE.Object3D, public a: THREE.Object3D, public b: THREE.Object3D, matSleeve: THREE.Material, matRod: THREE.Material, public lenSleeve: number, public lenRod: number, r = 0.016) {
    this.sleeve = new THREE.Mesh(new THREE.CylinderGeometry(r, r, lenSleeve, 10).translate(0, lenSleeve / 2, 0), matSleeve);
    this.rod = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, lenRod, 8).translate(0, -lenRod / 2, 0), matRod);
    this.sleeve.castShadow = this.rod.castShadow = true; root.add(this.sleeve, this.rod);
  }
  update() {
    this.root.worldToLocal(this.a.getWorldPosition(_a)); this.root.worldToLocal(this.b.getWorldPosition(_b));
    _d.subVectors(_b, _a).normalize();
    this.sleeve.position.copy(_a); this.sleeve.quaternion.setFromUnitVectors(_up, _d);
    this.rod.position.copy(_b); this.rod.quaternion.copy(this.sleeve.quaternion);
  }
}

export class Rig {
  tracks: Track[] = []; rest = new Map<THREE.Object3D, Rest>(); links: Link[] = []; parts: PartInfo[] = [];
  private key = ''; private cur: ModeId[] = ['jet'];
  constructor(public root: THREE.Object3D) {}
  /** Select which mode(s) the following move() calls belong to. */
  mode(...m: ModeId[]) { this.cur = m; return this; }
  /** Add a delta (relative to the car pose) applied over the window [s0, s1]. Rotations are Euler deltas in radians. */
  move(node: THREE.Object3D, s0: number, s1: number, to: { p?: number[]; r?: number[]; sc?: number[] }, ease: Ease = E.io) {
    if (!this.rest.has(node)) this.rest.set(node, { p: node.position.clone(), r: node.rotation.clone(), s: node.scale.clone() });
    this.tracks.push({ modes: this.cur, node, s0, s1, ease, p: to.p && new THREE.Vector3(...to.p), r: to.r && new THREE.Vector3(...to.r), sc: to.sc && new THREE.Vector3(...to.sc) });
    return this;
  }
  /** Register a rigid part (for the exploded view and the part count). */
  part(node: THREE.Object3D, name: string, group: string, dir?: number[]) {
    if (!this.rest.has(node)) this.rest.set(node, { p: node.position.clone(), r: node.rotation.clone(), s: node.scale.clone() });
    const d = new THREE.Vector3();
    if (dir) d.set(dir[0], dir[1], dir[2]);
    else { const b = new THREE.Box3().setFromObject(node); b.getCenter(d); node.parent!.worldToLocal(d); d.y -= 0.55; d.multiply(_a.set(1.0, 1.25, 0.55)); if (d.lengthSq() < 1e-6) d.set(0, 1, 0); d.normalize(); }
    this.parts.push({ node, name, group, dir: d }); node.name = name;
    return node;
  }
  /** Car <-> jet only (the v1 interface). */
  pose(s: number, explode = 0) { this.poseModes({ jet: s }, explode); }
  poseModes(w: ModeWeights, explode = 0) {
    const key = `${w.jet ?? 0}|${w.boat ?? 0}|${w.bike ?? 0}|${explode}`;
    if (key === this.key) return;
    this.key = key;
    for (const [n, r] of this.rest) { n.position.copy(r.p); n.rotation.copy(r.r); n.scale.copy(r.s); }
    for (const t of this.tracks) {
      let s = 0; for (const m of t.modes) { const v = w[m] ?? 0; if (v > s) s = v; }
      const u = s <= t.s0 ? 0 : s >= t.s1 ? 1 : t.ease((s - t.s0) / (t.s1 - t.s0));
      if (u === 0) continue;
      if (t.p) t.node.position.addScaledVector(t.p, u);
      if (t.r) { t.node.rotation.x += t.r.x * u; t.node.rotation.y += t.r.y * u; t.node.rotation.z += t.r.z * u; }
      if (t.sc) t.node.scale.addScaledVector(t.sc, u);
    }
    if (explode > 0) for (const p of this.parts) p.node.position.addScaledVector(p.dir, explode);
    this.root.updateMatrixWorld(true);
    for (const l of this.links) l.update();
  }
}
