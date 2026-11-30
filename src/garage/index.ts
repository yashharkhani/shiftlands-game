// The garage: which variant of each form is in use, swapping it into the fleet, and the turntable preview.
// One built craft per form lives in the fleet, plus at most one preview; nothing else is kept.
import * as THREE from 'three/webgpu';
import type { Form, Garage, Variant } from '../core/contract';
import { FORMS, buildCraft, disposeCraft, type Fleet, type CraftSpec } from '../vehicles/fleet';
import type { Sim } from '../vehicles/sim';
import type { Craft } from '../vehicles/craft';
import { flatten } from '../vehicles/whole';
import { VARIANTS, BY_ID, stockOf } from './variants';

export { VARIANTS };

/** how the vehicles code builds a variant */
export function specOf(v: Variant): CraftSpec { return { paint: v.paint, shape: v.shape, tag: v.id }; }

/** Build the fleet with these variants from the start (no stock build first): buildFleet(fleetSpec(profile.equipped)). Unknown ids fall back to stock. */
export function fleetSpec(equipped: Partial<Record<Form, string>>): Partial<Record<Form, CraftSpec>> {
  const o: Partial<Record<Form, CraftSpec>> = {};
  for (const f of FORMS) { const v = BY_ID.get(equipped[f] ?? ''); o[f] = specOf(v && v.form === f ? v : stockOf(f)); }
  return o;
}

export interface GarageTimes { build: number; swap: number; total: number }
export interface GarageExt extends Garage {
  /** milliseconds the last equip of each form took (build of the craft, swap into the fleet, total) */
  readonly times: Partial<Record<Form, GarageTimes>>;
  /** free the preview (when the garage screen closes) */
  clearPreview(): void;
}

export function createGarage(fleet: Fleet, sim: Sim): GarageExt {
  const cur = {} as Record<Form, Variant>, times: Partial<Record<Form, GarageTimes>> = {};
  for (const f of FORMS) {
    const c = fleet.crafts[f], v = BY_ID.get(c.tag ?? '');
    cur[f] = v && v.form === f ? v : stockOf(f);
    if (!c.tag) c.tag = cur[f].id; // a fleet built without specs is the stock fleet
    sim.tune[f] = { ...cur[f].tune };
  }
  const slot = new THREE.Group(); slot.name = 'garage preview';
  let pv: Craft | null = null, pvId = '';
  const find = (id: string) => { const v = BY_ID.get(id); if (!v) throw new Error(`garage: no variant "${id}"`); return v; };
  const clearPreview = () => { if (pv) disposeCraft(pv, fleet.shared); pv = null; pvId = ''; };
  return {
    times,
    equip(id) {
      const v = find(id), f = v.form;
      if (fleet.crafts[f].tag !== v.id) {
        const t0 = performance.now(), c = buildCraft(f, specOf(v), fleet.shared), t1 = performance.now();
        fleet.replace(f, c);
        const t2 = performance.now(); times[f] = { build: t1 - t0, swap: t2 - t1, total: t2 - t0 };
      }
      sim.tune[f] = { ...v.tune };
      cur[f] = v;
    },
    equipped(form) { return cur[form]; },
    preview(id) {
      if (id === pvId && pv) return slot;
      const v = find(id);
      clearPreview();
      const c = buildCraft(v.form, specOf(v), fleet.shared);
      flatten(c.root); // a turntable never comes apart: a handful of merged meshes instead of hundreds of draw calls
      const box = new THREE.Box3().setFromObject(c.root, true);
      c.root.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2); // centred, resting on y = 0
      slot.add(c.root); pv = c; pvId = id;
      return slot;
    },
    clearPreview,
  };
}
