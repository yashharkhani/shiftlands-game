// The fleet: four separately modelled vehicles, and the transition that takes one apart and builds the next from its
// pieces (assemble.ts). Only one is whole at any time. Every vehicle carries its own livery (paint, trim and accent
// materials); everything else (glass, rubber, metals, lights, emissives) is one shared set. A vehicle can be swapped
// for another build of the same form at any time (fleet.replace), which is how the garage equips a variant.
import * as THREE from 'three/webgpu';
import { buildVehicle, makeMaterials, STOCK_LIVERY, type Livery, type Mats, type CarShape } from './vehicle';
import { buildBoat } from './boat';
import { buildJet } from './jet';
import { buildBike } from './bike';
import { collectPieces, Morph } from './assemble';
import { type Craft, type Form, type Anim, type Shape, countTris } from './craft';

export const FORMS: Form[] = ['car', 'bike', 'boat', 'jet'];
/** how to build one craft: livery colours, shape options for that form's builder, and a tag kept on the craft */
export interface CraftSpec { paint?: Livery; shape?: Shape; tag?: string }
export interface Fleet {
  group: THREE.Group; crafts: Record<Form, Craft>; glow: { burner: number; energy: number; lights: number };
  /** the materials shared by every craft (only paint, graphite and accent differ per craft) */
  shared: Mats;
  /** from === to: that vehicle whole. Otherwise p in 0..1 is how far `from` has been rebuilt into `to`. */
  show(from: Form, to: Form, p: number): void;
  place(pos: THREE.Vector3, pitch: number, yaw: number, roll: number): void;
  animate(a: Omit<Anim, 'w'>): void; applyGlow(): void;
  /**
   * Put a newly built craft (from buildCraft(form, spec, fleet.shared)) in the place of the current one of its form:
   * same slot in `crafts`, same transform and visibility, rebuilds involving that form re-planned (one under way carries
   * on with the new pieces), listeners told, then the old craft's geometries and own materials disposed. Returns the old one.
   */
  replace(form: Form, craft: Craft): Craft;
  /** called by replace() after the swap and before the old craft is disposed: move anything you attached to the old one (plumes, lights) and re-run makeWhole on the new one. Returns an unsubscribe function. */
  onReplace(cb: (form: Form, craft: Craft, old: Craft) => void): () => void;
}

function buildCar(m: Mats, shape?: Shape): Craft {
  const v = buildVehicle({ clean: true, mats: m, shape: shape as CarShape });
  const pieces = collectPieces(v.root, v.rig.parts.map(p => p.node));
  return {
    form: 'car', root: v.root, body: v.body, pieces, nozzles: v.nozzles, tips: [], rear: v.wheels.filter(w => !w.front).map(w => w.steer), stats: { parts: pieces.length, tris: countTris(v.root) },
    animate({ sim, w }) {
      v.body.rotation.z = -sim.latG * 0.022 * w; v.body.rotation.x = -sim.accel * 0.0022 * w; v.body.position.y = -sim.landed * 0.07 * w;
      v.wheels.forEach((wh, i) => { wh.spin.rotation.x = sim.wheelSpin; if (wh.front) wh.steer.rotation.y = sim.steer * w * (wh.x > 0 ? 1 : -1); wh.susp.position.y = (sim.susp[i] - sim.landed * 0.04) * w; });
    },
  };
}

/** meshes each craft built itself (so that disposing it never touches what the game attached to it, like plumes) */
const OWN = new WeakMap<Craft, Set<THREE.Mesh>>();

/** Build one craft. Pass `shared` (fleet.shared) so that it reuses the fleet's non-livery materials. */
export function buildCraft(form: Form, spec: CraftSpec = {}, shared?: Mats): Craft {
  const m = makeMaterials(spec.paint ?? STOCK_LIVERY, shared), sh = spec.shape;
  const c = form === 'car' ? buildCar(m, sh) : form === 'bike' ? buildBike(m, sh) : form === 'boat' ? buildBoat(m, sh) : buildJet(m, sh);
  c.mats = m; c.tag = spec.tag;
  const own = new Set<THREE.Mesh>(); c.root.traverse(o => { if ((o as THREE.Mesh).isMesh) own.add(o as THREE.Mesh); }); OWN.set(c, own);
  return c;
}

/** Free a craft that is no longer used: its geometries (and the merged copies makeWhole added) and every material that is not in `shared`. */
export function disposeCraft(c: Craft, shared: Mats) {
  const keep = new Set<THREE.Material>(Object.values(shared)), own = OWN.get(c), mats = new Set<THREE.Material>();
  c.root.traverse(o => {
    const me = o as THREE.Mesh; if (!me.isMesh) return;
    if (own ? !own.has(me) && me.userData.whole !== false : false) return; // something the game attached: not ours to free
    me.geometry.dispose();
    for (const mt of Array.isArray(me.material) ? me.material : [me.material]) if (!keep.has(mt)) mats.add(mt);
  });
  for (const mt of mats) mt.dispose();
  c.root.removeFromParent();
}

export function buildFleet(spec: Partial<Record<Form, CraftSpec>> = {}): Fleet {
  const shared = makeMaterials(), group = new THREE.Group();
  const crafts = {} as Record<Form, Craft>;
  crafts.car = buildCraft('car', spec.car, shared); crafts.jet = buildCraft('jet', spec.jet, shared); crafts.boat = buildCraft('boat', spec.boat, shared); crafts.bike = buildCraft('bike', spec.bike, shared);
  for (const f of FORMS) { const c = crafts[f]; c.root.rotation.order = 'YXZ'; c.root.visible = f === 'car'; group.add(c.root); }
  const morphs = new Map<string, Morph>(); let active: Morph | null = null;
  const key = (a: Form, b: Form) => FORMS.indexOf(a) < FORMS.indexOf(b) ? a + '>' + b : b + '>' + a;
  const plan = (a: Form, b: Form) => { const [x, y] = FORMS.indexOf(a) < FORMS.indexOf(b) ? [a, b] : [b, a]; morphs.set(x + '>' + y, new Morph(crafts[x], crafts[y], FORMS.indexOf(x) * 4 + FORMS.indexOf(y))); };
  // plan every pairing up front, so the first rebuild does not stall
  for (let i = 0; i < FORMS.length; i++) for (let j = i + 1; j < FORMS.length; j++) plan(FORMS[i], FORMS[j]);
  const glow = { burner: 0, energy: 0, lights: 1 }, weight: Record<Form, number> = { car: 1, jet: 0, boat: 0, bike: 0 };
  const last = { from: 'car' as Form, to: 'car' as Form, p: 0 }, listeners = new Set<(form: Form, craft: Craft, old: Craft) => void>();
  const fleet: Fleet = {
    group, crafts, glow, shared,
    show(from, to, p) {
      last.from = from; last.to = to; last.p = p;
      for (const f of FORMS) { crafts[f].root.visible = f === from || (f === to && p > 0); weight[f] = f === from ? (from === to ? 1 : 1 - p) : f === to ? p : 0; }
      if (from === to || p <= 0) { if (active) { active.release(); active = null; } return; }
      const fwd = FORMS.indexOf(from) < FORMS.indexOf(to), a = fwd ? from : to, b = fwd ? to : from, k = key(a, b);
      let mo = morphs.get(k); if (!mo) { plan(a, b); mo = morphs.get(k)!; }
      if (active && active !== mo) active.release();
      active = mo; crafts[a].root.updateMatrixWorld(true); crafts[b].root.updateMatrixWorld(true);
      mo.apply(fwd ? p : 1 - p);
    },
    place(pos, pitch, yaw, roll) { for (const f of FORMS) { const r = crafts[f].root; r.position.copy(pos); r.rotation.set(-pitch, yaw, roll); } },
    animate(a) { for (const f of FORMS) if (crafts[f].root.visible) crafts[f].animate({ ...a, w: weight[f] > 0.5 ? 1 : weight[f] * 2 }); },
    applyGlow() {
      const m = shared;
      m.burner.emissiveIntensity = glow.burner * 9; m.energy.emissiveIntensity = glow.energy * 5;
      m.navL.emissiveIntensity = m.navR.emissiveIntensity = glow.lights * 5; m.head.emissiveIntensity = 5 * glow.lights; m.tail.emissiveIntensity = 4 * glow.lights;
      for (const f of FORMS) crafts[f].mats!.accent.emissiveIntensity = 0.25 + glow.energy * 2.6; // the accent is livery, so one per craft
    },
    replace(form, craft) {
      const old = crafts[form]; if (old === craft) return old;
      // a rebuild holding pieces of the old craft lets go of them; it is planned again below and picked up at the same p
      if (active && (active.A === old || active.B === old)) { active.release(); active = null; }
      for (const f of FORMS) if (f !== form) morphs.delete(key(f, form));
      const r = craft.root; r.rotation.order = 'YXZ';
      r.position.copy(old.root.position); r.quaternion.copy(old.root.quaternion); r.scale.copy(old.root.scale); r.visible = old.root.visible;
      group.remove(old.root); group.add(r); crafts[form] = craft;
      craft.mats!.accent.emissiveIntensity = old.mats!.accent.emissiveIntensity;
      for (const f of FORMS) if (f !== form) plan(f, form);
      if ((last.from === form || last.to === form) && last.from !== last.to && last.p > 0) fleet.show(last.from, last.to, last.p);
      for (const cb of listeners) cb(form, craft, old);
      disposeCraft(old, shared);
      return old;
    },
    onReplace(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
  return fleet;
}
