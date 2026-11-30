// The route: one continuous strip of country, about 15 km long, that the whole journey runs through.
//   dune highway (car)  ->  red canyon (bike)  ->  flooded canyon (boat)  ->  butte country from the air (jet)  ->  the last mile (car)
// Everything is placed by z, the distance along the route. The ground is one height function, written twice with the same
// maths: heightAt() on the CPU for the physics and hNode() on the GPU for the terrain grid, so the vehicle sits on what you see.
import { Fn, float, sin, sqrt, smoothstep, abs, sign, max } from 'three/tsl';

export const WATER = 0;
/** where each stretch begins and ends (metres along the route) */
export const Z = { start: 0, canyonIn: 2700, canyon: 3100, canyonOut: 5350, lakeIn: 5500, lake: 5900, lakeOut: 8950, sky: 9350, land: 13500, end: 14100, min: -900, max: 15300 };

export type Vehicle = 'car' | 'bike' | 'boat' | 'jet';
/** The stretches of country, in order. `from` is where the vehicle for that stretch takes over; stops may sit between a and b. */
export interface Stretch { id: string; place: string; vehicle: Vehicle; from: number; a: number; b: number }
export const STRETCHES: Stretch[] = [
  { id: 'dunes', place: 'Dune highway', vehicle: 'car', from: -1e9, a: 250, b: 2620 },
  { id: 'canyon', place: 'Red canyon', vehicle: 'bike', from: 2850, a: 3080, b: 5480 },
  { id: 'lake', place: 'Flooded canyon', vehicle: 'boat', from: 5700, a: 5980, b: 8900 },
  { id: 'sky', place: 'Butte country, from the air', vehicle: 'jet', from: 8950, a: 9500, b: 13500 },
  { id: 'home', place: 'The last mile', vehicle: 'car', from: 13500, a: 14100, b: 14100 },
];
export const stretchAt = (z: number) => { let k = 0; for (let i = 0; i < STRETCHES.length; i++) if (z >= STRETCHES[i].from) k = i; return k; };

const sabs = (v: number) => Math.sqrt(v * v + 0.004);
export const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const wCanyon = (z: number) => sstep(2700, 3100, z) * (1 - sstep(5350, 5750, z));
export const wLake = (z: number) => sstep(5500, 5900, z) * (1 - sstep(8950, 9350, z));
export const wSky = (z: number) => sstep(9150, 9550, z);
/** centre line of the road. The canyon adds tight bends. */
export const pathX = (z: number) => 60 * Math.sin(z * 0.0016) + 25 * Math.sin(z * 0.0041 + 1.0) + wCanyon(z) * 42 * Math.sin(z * 0.0105);
export const pathYaw = (z: number) => Math.atan2(pathX(z + 1) - pathX(z - 1), 2);

function dune(x: number, z: number) {
  const a1 = (x * 0.8 + z * 0.6) * 0.011 + 1.7 * Math.sin((-x * 0.6 + z * 0.8) * 0.004);
  const a2 = (x * 0.3 - z * 0.95) * 0.023 + 1.3 * Math.sin(x * 0.006 + 2.0);
  return (1 - sabs(Math.sin(a1))) * 18 + (1 - sabs(Math.sin(a2))) * 6 + Math.sin(x * 0.05 + z * 0.02) * Math.sin(z * 0.043 - x * 0.01) * 0.8 - 8;
}
/** turns a smooth rise into ledges: flat shelves with steep faces between them, every STEP metres */
const STEP = 16, TK = STEP / (2 * Math.PI) * 0.85;
const terr = (t: number) => t - TK * Math.sin(t / STEP * 2 * Math.PI);
export function heightAt(x: number, z: number): number {
  const d = x - pathX(z), ad = Math.abs(d), sg = Math.sign(d);
  const wC = wCanyon(z), wL = wLake(z), wS = wSky(z), wD = Math.max(0, 1 - wC - wL - wS);
  const base = 20 + 5 * Math.sin(z * 0.0021) + 2.5 * Math.sin(z * 0.0057 + 2.0);
  const dn = dune(x, z), k = sstep(9, 85, ad);
  // canyon: a flat floor, two terraced walls, a plateau on top
  const inner = 13 + 7 * (0.5 + 0.5 * Math.sin(z * 0.023 + sg * 1.7));
  const wall = sstep(inner, inner + 13, ad) * 0.55 + sstep(inner + 24, inner + 44, ad) * 0.45;
  const hc = 70 + 22 * Math.sin(z * 0.0031 + sg * 2.1) + 10 * Math.sin(x * 0.013 + z * 0.017);
  const canyon = terr(wall * hc) + dn * 0.25 * sstep(inner + 44, inner + 140, ad);
  // lake: a wide flooded channel, a beach, then cliffs in two steps
  const wl = 300 + 110 * Math.sin(z * 0.0021 + 0.7) + 50 * Math.sin(z * 0.0067 + sg * 1.1);
  const lake = sstep(wl - 110, wl + 25, ad) * 13 + terr(sstep(wl + 70, wl + 130, ad) * 38 + sstep(wl + 170, wl + 250, ad) * 34) + dn * 0.25 * sstep(wl + 250, wl + 400, ad);
  return base + (-9 - base) * wL + wD * dn * k + wC * canyon + wL * lake + wS * dn * 0.45 * k * (1 - sstep(11250, 11450, z) * (1 - sstep(14500, 14700, z)));
}
export const inLake = (_x: number, z: number) => z > 5400 && z < 9500;
/** depth of water at a point (negative on dry land) */
export const depthAt = (x: number, z: number) => inLake(x, z) ? WATER - heightAt(x, z) : -1e3;
/** the visible surface: the water where there is water, otherwise the ground */
export const surfaceAt = (x: number, z: number) => { const h = heightAt(x, z); return inLake(x, z) ? Math.max(h, WATER) : h; };
export const terrain = { heightAt, roadX: pathX, depthAt, inLake, WATER };

// ---- the same function for the GPU. Keep the two in step: any change above has to be made here too.
/* eslint-disable @typescript-eslint/no-explicit-any */
const S = (a: number, b: number, x: any) => smoothstep(float(a), float(b), x);
const terrN = (t: any) => t.sub(sin(t.mul(2 * Math.PI / STEP)).mul(TK));
export const hNode: (p: any) => any = Fn(([p]: any[]) => {
  const x = p.x, z = p.y;
  const wC = S(2700, 3100, z).mul(float(1).sub(S(5350, 5750, z))), wL = S(5500, 5900, z).mul(float(1).sub(S(8950, 9350, z))), wS = S(9150, 9550, z), wD = max(float(0), float(1).sub(wC).sub(wL).sub(wS));
  const px = sin(z.mul(0.0016)).mul(60).add(sin(z.mul(0.0041).add(1.0)).mul(25)).add(wC.mul(42).mul(sin(z.mul(0.0105))));
  const d = x.sub(px), ad = abs(d), sg = sign(d);
  const base = float(20).add(sin(z.mul(0.0021)).mul(5)).add(sin(z.mul(0.0057).add(2.0)).mul(2.5));
  const a1 = x.mul(0.8).add(z.mul(0.6)).mul(0.011).add(sin(x.mul(-0.6).add(z.mul(0.8)).mul(0.004)).mul(1.7));
  const a2 = x.mul(0.3).sub(z.mul(0.95)).mul(0.023).add(sin(x.mul(0.006).add(2.0)).mul(1.3));
  const s1 = sin(a1), s2 = sin(a2);
  const dn = float(1).sub(sqrt(s1.mul(s1).add(0.004))).mul(18).add(float(1).sub(sqrt(s2.mul(s2).add(0.004))).mul(6)).add(sin(x.mul(0.05).add(z.mul(0.02))).mul(sin(z.mul(0.043).sub(x.mul(0.01)))).mul(0.8)).sub(8);
  const k = smoothstep(float(9), float(85), ad);
  const inner = float(13).add(sin(z.mul(0.023).add(sg.mul(1.7))).mul(0.5).add(0.5).mul(7));
  const wall = smoothstep(inner, inner.add(13), ad).mul(0.55).add(smoothstep(inner.add(24), inner.add(44), ad).mul(0.45));
  const hc = float(70).add(sin(z.mul(0.0031).add(sg.mul(2.1))).mul(22)).add(sin(x.mul(0.013).add(z.mul(0.017))).mul(10));
  const canyon = terrN(wall.mul(hc)).add(dn.mul(0.25).mul(smoothstep(inner.add(44), inner.add(140), ad)));
  const wl = float(300).add(sin(z.mul(0.0021).add(0.7)).mul(110)).add(sin(z.mul(0.0067).add(sg.mul(1.1))).mul(50));
  const lake = smoothstep(wl.sub(110), wl.add(25), ad).mul(13).add(terrN(smoothstep(wl.add(70), wl.add(130), ad).mul(38).add(smoothstep(wl.add(170), wl.add(250), ad).mul(34)))).add(dn.mul(0.25).mul(smoothstep(wl.add(250), wl.add(400), ad)));
  return base.add(float(-9).sub(base).mul(wL)).add(wD.mul(dn).mul(k)).add(wC.mul(canyon)).add(wL.mul(lake)).add(wS.mul(dn).mul(0.45).mul(k).mul(float(1).sub(S(11250, 11450, z).mul(float(1).sub(S(14500, 14700, z))))));
});
