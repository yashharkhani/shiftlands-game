// Where the built-up places are along the route. Shared by the terrain (flat ground, paved city blocks),
// the rock scatter (keeps out) and the scenery (puts the buildings there).
export const CITY = { z0: 11450, z1: 13280, half: 660, pitch: 90, street: 14 };
export const AIRFIELD = { z0: 13540, z1: 14080 };
/** road towns: a strip of shops either side of the road */
export const TOWNS = [{ z0: -260, z1: 330 }, { z0: 1620, z1: 1840 }, { z0: 14180, z1: 14620 }];
/** harbour town on the shelf above the beach, left of the channel */
export const HARBOUR = { z0: 6420, z1: 7260 };
/** true where rock and wild plants must keep out. lat is the distance from the centre of the road. */
export function reserved(z: number, lat: number) {
  if (z > CITY.z0 - 120 && z < CITY.z1 + 120 && lat < CITY.half + 120) return true;
  if (z > AIRFIELD.z0 - 60 && z < AIRFIELD.z1 + 60 && lat < 340) return true;
  return TOWNS.some(t => z > t.z0 - 30 && z < t.z1 + 30 && lat < 48);
}
