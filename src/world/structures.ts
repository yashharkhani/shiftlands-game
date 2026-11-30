// Towns and landmarks. Each one is a single merged mesh drawn with one facade shader (walls, lit windows, shop fronts;
// plain painted parts; glowing parts), built into a slot whose buffers are allocated once and reused: a handful of slots
// exist, the nearest towns and landmarks take them, and building is a generator run a little each frame.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { attribute, uv, float, vec2, vec3, floor, fract, dot, step, mix, smoothstep, length, cameraPosition, positionWorld, normalWorld, max } from 'three/tsl';
import type { Collider } from '../core/contract';
import { WATER, ROAD_HALF, RUN_PAVE, RUN_HW, type Terrain3 } from './terrain';
import type { TownInfo, LandmarkInfo } from './places';
import { Casters, type Shade } from './light-shade';
import { Glows, type GlowLayer } from './light-glow';
import { makeLots, lotTemplates, type Kit } from './town-lots';
import { tpl, M4, box, cyl, ico, bar, _c, type Tpl } from './town-kit';
import { sunDirection } from './ground';
const SUN = sunDirection();

// ---------------------------------------------------------------- the facade shader (styles: 0 shop street, 1 tower, 2 plain, 3 glow, 4 house)
// aux: x = seed + 1000 * (wall height in quarter metres), y = style, z = 1 on a roof face, w = the ground height under the part
const h21 = (p: any) => { const q: any = fract(p.mul(vec2(0.1031, 0.103))), d = dot(q, q.yx.add(33.33)); return fract(q.x.add(d).mul(q.y.add(d)).mul(3.7)); };
export function facadeMaterial(shade?: Shade) {
  // the colour attribute is read by hand (attribute("color")): vertexColors stays off, or three would multiply it in a second time
  const m = new THREE.MeshStandardNodeMaterial();
  const a = attribute('aux', 'vec4') as any, packed = floor(a.x.add(0.5)), hq = floor(packed.div(1000)), seed = packed.sub(hq.mul(1000)), wallTop = hq.mul(0.25);
  const style = a.y, roof = a.z, wallC = attribute('color', 'vec3') as any, f = uv() as any;
  const tower = step(float(0.5), style).mul(step(style, float(1.5))), plain = step(float(1.5), style).mul(step(style, float(3.5))), glow = step(float(2.5), style).mul(step(style, float(3.5))), house = step(float(3.5), style);
  const rs = fract(seed.mul(0.618)), cellSize = mix(vec2(mix(float(2.7), float(4.1), rs), 3.4), vec2(mix(float(2.1), float(2.9), rs), 3.7), tower), cell: any = floor(f.div(cellSize)), g: any = fract(f.div(cellSize));
  const inX = (lo: any, hi: any) => step(lo, g.x).mul(step(g.x, hi)), inY = (lo: number, hi: number) => step(float(lo), g.y).mul(step(g.y, float(hi)));
  const shop = float(1).sub(tower).sub(plain).sub(house), solidWall = float(1).sub(plain).mul(float(1).sub(roof)).mul(step(float(0), f.y));
  const ground = step(f.y, float(3.4)).mul(step(float(0), f.y)).mul(shop);
  const far = smoothstep(float(380), float(1400), length(cameraPosition.sub(positionWorld))), near = float(1).sub(far);
  const ws = fract(seed.mul(0.271)), wx0 = mix(float(0.16), float(0.3), ws), wx1 = float(1).sub(wx0), winUp = inX(wx0, wx1).mul(inY(0.28, 0.84));
  const winShop = mix(winUp, inX(float(0.05), float(0.95)).mul(inY(0.1, 0.8)), ground);
  const winTower = inX(float(0.05), float(0.95)).mul(inY(0.14, 0.9));
  const win = mix(winShop, winTower, tower).mul(solidWall);
  // upper-floor dressing on shop streets (and every floor of a house): a stone surround and sill, glazing bars, shutters on some
  const upper = shop.mul(float(1).sub(ground)).add(house).mul(solidWall).mul(near);
  const surround = inX(wx0.sub(0.05), wx1.add(0.05)).mul(inY(0.22, 0.88)).add(inX(wx0.sub(0.08), wx1.add(0.08)).mul(inY(0.2, 0.25))).min(1).mul(float(1).sub(winUp)).mul(upper);
  const bars = inX(float(0.488), float(0.512)).add(inY(0.6, 0.625)).min(1).mul(winUp).mul(upper);
  const shut = step(float(0.55), fract(seed.mul(0.53))).mul(inY(0.28, 0.84)).mul(inX(wx0.sub(0.17), wx0.sub(0.055)).add(inX(wx1.add(0.055), wx1.add(0.17))).min(1)).mul(upper).mul(step(float(0.22), wx0));
  const shutC = mix(mix(vec3(0.16, 0.34, 0.36), vec3(0.3, 0.38, 0.25), step(float(0.4), fract(seed.mul(0.77)))), vec3(0.5, 0.22, 0.13), step(float(0.75), fract(seed.mul(0.77))));
  const trim = mix(wallC, vec3(0.93, 0.89, 0.8), 0.55);
  const r1 = h21(cell.add(seed.mul(3.0)).add(0.5)), r2 = h21(cell.add(seed.mul(7.0)).add(vec2(41.5, 17.5)));
  const litAt = mix(mix(mix(float(0.48), float(0.12), ground), float(0.56), tower), float(0.62), house), lit = step(litAt, r1);
  const winF = mix(win.mul(float(1).sub(bars)), mix(float(0.36), float(0.72), tower).mul(solidWall), far), litF = mix(lit, float(1).sub(litAt), far);
  // glass: dark, two tints, the upper part catching the warm sky
  const glass0 = mix(vec3(0.03, 0.045, 0.06), vec3(0.07, 0.055, 0.04), step(float(0.5), fract(seed.mul(0.371))));
  const glass = mix(glass0, vec3(0.34, 0.3, 0.27), smoothstep(float(0.55), float(1.0), g.y).mul(0.45).mul(near));
  const floorLine = float(1).sub(tower.mul(step(g.y, float(0.06))).mul(0.35)).sub(shop.mul(float(1).sub(ground)).mul(step(g.y, float(0.08))).mul(0.22));
  // a darker plinth at the foot of the wall and a dark fascia over the shop windows
  const plinth = step(f.y, float(0.45)).mul(solidWall).mul(0.3), fascia = shop.mul(step(float(2.85), f.y)).mul(step(f.y, float(3.4))).mul(solidWall);
  const base = mix(mix(mix(wallC.mul(floorLine).mul(float(1).sub(plinth)), trim, surround.add(bars).min(1)), shutC, shut), wallC.mul(vec3(0.3, 0.29, 0.29)), fascia.mul(0.8));
  const wall = mix(mix(base, glass, winF), wallC.mul(vec3(0.42, 0.41, 0.4)), roof.mul(float(1).sub(plain)));
  // baked-in light: walls darken where they meet the ground and under the cornice or eaves, and lighten a little going up
  const tall = smoothstep(float(1.4), float(2.6), wallTop).mul(float(1).sub(roof)).mul(step(float(0), f.y));
  const foot = mix(float(0.58), float(1), smoothstep(float(0), float(1.5), f.y)), eave = float(1).sub(smoothstep(wallTop.sub(1.1), wallTop.sub(0.05), f.y).mul(0.3));
  const rise = mix(float(0.9), float(1.06), smoothstep(float(0), float(13), f.y));
  const baked = mix(float(1), foot.mul(eave).mul(rise), tall);
  let col: any = mix(wall, wallC.mul(0.2), glow).mul(baked);
  const N = normalWorld, L = vec3(SUN.x, SUN.y, SUN.z), ndl = max(dot(N, L), 0);
  if (shade) {
    const hag = positionWorld.y.sub(a.w);
    const sh = shade.node(positionWorld, hag, N, mix(float(0.25), float(1.3), step(float(0.5), N.y)));
    // in the shade a face keeps only its sky and bounce light: about A / (A + D cos) of what it had, and a cooler tint
    const keep = float(0.62).div(float(0.62).add(ndl.mul(1.7)));
    col = col.mul(mix(vec3(1, 1, 1), vec3(0.88, 0.94, 1.07).mul(keep), sh.shadow));
    // parts near the ground (car skirts, benches, crates) darken where the ground does
    const aoG = sh.ao.mul(float(1).sub(smoothstep(float(0.1), float(1.2), hag)));
    col = col.mul(float(1).sub(aoG.mul(0.45)));
  }
  m.colorNode = col;
  m.roughnessNode = mix(float(0.86), float(0.12), winF);
  m.metalnessNode = winF.mul(mix(float(0.1), float(0.7), tower));
  const warm = mix(vec3(1.0, 0.66, 0.36), vec3(0.72, 0.84, 1.0), step(float(0.86), r2));
  // a little warm light bounced up off the sunlit street onto the walls
  const bounce = wallC.mul(vec3(0.06, 0.04, 0.022)).mul(float(1).sub(smoothstep(float(0), float(9), f.y))).mul(solidWall).mul(float(1).sub(winF));
  m.emissiveNode = warm.mul(winF).mul(litF).mul(r2.mul(0.6).add(0.45)).mul(mix(float(1.0), float(0.62), ground)).mul(float(1).sub(glow)).add(wallC.mul(glow).mul(3.5)).add(bounce);
  return m;
}

// ---------------------------------------------------------------- templates (helpers in town-kit.ts)
function makeTemplates() {
  const tree = tpl([[cyl(0.14, 0.22, 2.6, 5, M4(0, 1.3, 0)), 0x4a3828], [ico(1, 1, M4(0, 3.6, 0, 0, 0, 0, 2.3, 1.7, 2.3)), 0x5f7f36], [ico(1, 0, M4(0.9, 3.1, 0.6, 0.4, 0.3, 0, 1.4, 1.1, 1.4)), 0x6a8a3c]], 1.2);
  const conifer = tpl([[cyl(0.12, 0.2, 2, 5, M4(0, 1, 0)), 0x3e2e22], [cyl(0.05, 2.2, 4.2, 7, M4(0, 3.6, 0)), 0x2b4424], [cyl(0.05, 1.6, 3.2, 7, M4(0, 5.6, 0)), 0x33502a]], 1.2);
  /** a parked car: a body with a lower skirt, a cabin whose glass leans in, four wheels, lamps (the white body takes the paint) */
  const cabin = (() => { const g = new THREE.BoxGeometry(1.52, 0.52, 2.2), p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * 0.86); p.setZ(i, p.getZ(i) > 0 ? p.getZ(i) - 0.42 : p.getZ(i) + 0.22); } return g.translate(0, 1.13, -0.2); })();
  const car = tpl([[box(1.78, 0.5, 4.3, M4(0, 0.66, 0)), 0xffffff, 2], [cabin, 0x15181d, 2], [box(1.8, 0.24, 4.34, M4(0, 0.36, 0)), 0x16171a, 2],
    ...[[0.78, 1.35], [-0.78, 1.35], [0.78, -1.35], [-0.78, -1.35]].map(([x, z]) => [new THREE.CylinderGeometry(0.33, 0.33, 0.24, 7, 1, true).applyMatrix4(M4(x, 0.33, z, 0, 0, Math.PI / 2)), 0x101113, 2] as [THREE.BufferGeometry, number, number]),
    [box(0.36, 0.12, 0.05, M4(0.58, 0.76, 2.16)), 0xfff2dc, 2], [box(0.36, 0.12, 0.05, M4(-0.58, 0.76, 2.16)), 0xfff2dc, 2], [box(0.4, 0.1, 0.05, M4(0.55, 0.78, -2.16)), 0x8a1a12, 2], [box(0.4, 0.1, 0.05, M4(-0.55, 0.78, -2.16)), 0x8a1a12, 2]], 0.55);
  const boat = tpl([[box(2.3, 1.0, 7.0, M4(0, 0.25, 0)), 0xf2efe8], [box(2.32, 0.12, 7.02, M4(0, 0.7, 0)), 0x2f6f8f], [box(1.6, 0.9, 2.2, M4(0, 1.2, -0.8)), 0xe8e2d4], [box(1.62, 0.32, 1.7, M4(0, 1.32, -0.7)), 0x14202a], [cyl(0.05, 0.07, 6, 5, M4(0, 3.7, 0.9)), 0xd8d2c4]]);
  const lamp = tpl([[cyl(0.07, 0.1, 6.2, 5, M4(0, 3.1, 0)), 0x2a2c30], [box(1.4, 0.09, 0.09, M4(0.65, 6.15, 0)), 0x2a2c30], [box(0.55, 0.08, 0.26, M4(1.25, 6.07, 0)), 0xffc070, 3]], 0.9);
  const edgeLight = tpl([[box(0.3, 0.3, 0.3, M4(0, 0.15, 0)), 0xfff0d0, 3]]);
  const greenLight = tpl([[box(0.32, 0.3, 0.32, M4(0, 0.15, 0)), 0x40ff80, 3]]);
  const post = tpl([[cyl(0.16, 0.16, 6, 5, M4(0, -1.8, 0)), 0x4a3828]]);
  const tower = tpl([[cyl(1.1, 2.0, 74, 10, M4(0, 37, 0)), 0xe9e4d8], [box(2.6, 2.8, 6.6, M4(0, 75, 0.6)), 0xe9e4d8], [box(0.5, 0.3, 0.5, M4(0, 76.6, -1.8)), 0xff3020, 3]]);
  const lighthouse = tpl([[ico(1, 1, M4(0, -2.5, 0, 0, 0, 0, 9, 5, 9)), 0x6a5a4a], [cyl(2.6, 3.6, 10, 16, M4(0, 5, 0)), 0xf2efe8], [cyl(2.3, 2.6, 9, 16, M4(0, 14.5, 0)), 0xb5371f], [cyl(2.0, 2.3, 8, 16, M4(0, 23, 0)), 0xf2efe8],
    [cyl(3.2, 3.2, 0.4, 16, M4(0, 27.2, 0)), 0x2a2c30], [cyl(1.5, 1.5, 2.8, 12, M4(0, 28.8, 0)), 0xfff2c0, 3], [new THREE.ConeGeometry(2.1, 2.2, 12).translate(0, 31.3, 0), 0x2a2c30], [box(5, 3, 4, M4(5, 1.5, 0)), 0xe8e2d4], [box(5.4, 0.4, 4.4, M4(5, 3.1, 0)), 0x8a3b2e]]);
  const mastParts: [THREE.BufferGeometry, number, number?][] = [], H = 96, c = 0x9a9ea4;
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) mastParts.push([bar(sx * 2.6, 0, sz * 2.6, sx * 0.5, H, sz * 0.5, 0.24), c]);
  for (let y = 8; y < H - 4; y += 9) { const r = 2.6 - (y / H) * 2.1; for (const s of [-1, 1]) { mastParts.push([bar(-r, y, s * r, r, y, s * r, 0.12), c]); mastParts.push([bar(s * r, y, -r, s * r, y, r, 0.12), c]); mastParts.push([bar(-r, y - 8, s * r, r, y, s * r, 0.1), c]); } }
  for (const y of [32, 64, H]) mastParts.push([box(0.8, 0.8, 0.8, M4(0, y + 0.4, 0)), 0xff2a14, 3]);
  mastParts.push([box(5, 3, 4, M4(6, 1.5, 3)), 0xc9c2b4], [box(5.3, 0.3, 4.3, M4(6, 3.1, 3)), 0x5a5e64]);
  const mast = tpl(mastParts);
  const arch = (() => { // a rock arch: a deformed half ring standing on two feet
    const g = new THREE.TorusGeometry(26, 7.5, 9, 18, Math.PI), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = Math.sin(x * 0.31 + y * 0.17) * Math.sin(z * 0.6 + y * 0.23) * 2.2 + Math.sin(y * 0.9) * 0.8; p.setXYZ(i, x * (1 + n * 0.02), y * 1.2 + n * 0.6, z * (1.3 + n * 0.05)); }
    return tpl([[g, 0x9a5a36], [ico(1, 1, M4(-26, 0, 0, 0, 0.4, 0, 12, 9, 12)), 0x8a4e30], [ico(1, 1, M4(26, 0, 0, 0, 1.1, 0, 12, 8, 12)), 0x8a4e30]], 0, true);
  })();
  const sock = tpl([[cyl(0.06, 0.08, 6, 5, M4(0, 3, 0)), 0xd8d8d8], [cyl(0.45, 0.2, 2.2, 7, M4(1.1, 5.8, 0, 0, 0, Math.PI / 2)), 0xff6a14]]);
  // ---- street and harbour furniture (white parts take the tint given to put)
  /** a street tree: slim trunk, a round clipped crown, a dark grate at its foot */
  const streetTree = tpl([[box(1.2, 0.06, 1.2, M4(0, 0.03, 0)), 0x2a2c30], [cyl(0.1, 0.15, 2.6, 5, M4(0, 1.3, 0)), 0x4a3828], [ico(1, 1, M4(0, 3.5, 0, 0, 0, 0, 1.6, 1.45, 1.6)), 0x6f8f3c], [ico(1, 0, M4(0.6, 3.0, 0.4, 0, 0.5, 0, 0.9, 0.8, 0.9)), 0x7d9a44]], 1.0);
  /** a shop awning, 1 m wide (scaled to the shop front): sloping canvas and a valance; z points out over the pavement */
  const awning = tpl([[box(1, 0.06, 1.7, M4(0, -0.28, 0.82, 0.33, 0, 0)), 0xffffff], [box(1, 0.3, 0.04, M4(0, -0.68, 1.62)), 0xffffff], [box(1, 0.08, 0.1, M4(0, 0.02, 0.02)), 0x2a2c30]]);
  const bench = tpl([[box(1.8, 0.07, 0.45, M4(0, 0.45, 0)), 0x8a5a3a], [box(1.8, 0.4, 0.06, M4(0, 0.75, -0.22, -0.15, 0, 0)), 0x8a5a3a], [box(0.07, 0.45, 0.42, M4(-0.8, 0.22, 0)), 0x2a2c30], [box(0.07, 0.45, 0.42, M4(0.8, 0.22, 0)), 0x2a2c30]], 0.3);
  const planter = tpl([[box(1.4, 0.55, 0.8, M4(0, 0.27, 0)), 0xb8a890], [ico(1, 0, M4(0, 0.75, 0, 0, 0.3, 0, 0.7, 0.42, 0.42)), 0x55702e], [ico(1, 0, M4(0.35, 0.9, 0.1, 0, 1.3, 0, 0.3, 0.3, 0.3)), 0xd9a441]], 0.4);
  const acUnit = tpl([[box(1.6, 0.9, 1.1, M4(0, 0.45, 0)), 0xb8b8b4], [box(1.0, 0.06, 0.7, M4(0, 0.93, 0)), 0x5a5e64]]);
  const tank = tpl([[cyl(0.9, 0.9, 1.6, 8, M4(0, 2.4, 0)), 0x8a6a4a], [new THREE.ConeGeometry(0.95, 0.5, 8).translate(0, 3.45, 0), 0x5a4632], ...[[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]].map(([x, z]) => [box(0.1, 1.6, 0.1, M4(x, 0.8, z)), 0x3a3c40] as [THREE.BufferGeometry, number])]);
  const bollard = tpl([[cyl(0.16, 0.2, 0.5, 6, M4(0, 0.25, 0)), 0x23262b], [cyl(0.24, 0.22, 0.1, 6, M4(0, 0.55, 0)), 0x23262b]]);
  const crates = tpl([[box(1.2, 1.2, 1.2, M4(0, 0.6, 0)), 0xb08a5a], [box(1.2, 1.2, 1.2, M4(1.3, 0.6, 0.2, 0, 0.2, 0)), 0x9c7a4c], [box(1.1, 1.1, 1.1, M4(0.6, 1.75, 0.1, 0, 0.5, 0)), 0xc49a64], [box(0.9, 0.5, 1.4, M4(-1.2, 0.25, 0.4)), 0x2f6f8f]], 0.8);
  const container = tpl([[box(2.45, 2.6, 6.1, M4(0, 1.3, 0)), 0xffffff], [box(2.5, 0.12, 6.15, M4(0, 2.62, 0)), 0xd8d8d8], [box(2.35, 2.3, 0.04, M4(0, 1.3, 3.07)), 0x777777]], 1.0);
  /** a small dockside jib crane: a mast, a boom out over the water, a hook line and a counterweight */
  const crane = tpl([[box(2.6, 1.2, 2.6, M4(0, 0.6, 0)), 0x5a5e64], [box(0.8, 13, 0.8, M4(0, 7.5, 0)), 0xd9862a], [bar(0, 13.6, -3, 0, 13.6, 12, 0.55), 0xd9862a], [bar(0, 14, 0, 0, 16.5, 0, 0.3), 0xd9862a],
    [bar(0, 16.5, 0, 0, 13.8, 11.5, 0.08), 0x2a2c30], [bar(0, 16.5, 0, 0, 13.8, -2.8, 0.08), 0x2a2c30], [box(1.6, 1.4, 1.4, M4(0, 13.2, -3.2)), 0x3a3c40], [bar(0, 13.4, 10.5, 0, 7.5, 10.5, 0.05), 0x2a2c30], [box(0.5, 0.4, 0.5, M4(0, 7.3, 10.5)), 0xffc040]]);
  /** an arched hangar 1 m long (scaled along z), 24 m wide, 11 m high, with a dark door face at +z */
  const hangar = tpl([[new THREE.CylinderGeometry(12, 12, 1, 14, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).scale(1, 11 / 12, 1), 0xffffff],
    [new THREE.CircleGeometry(12, 14, 0, Math.PI).scale(1, 11 / 12, 1).rotateY(Math.PI).translate(0, 0, -0.5), 0xffffff], [new THREE.CircleGeometry(12, 14, 0, Math.PI).scale(1, 11 / 12, 1).translate(0, 0, 0.5), 0xe8e2d4],
    [box(17, 8, 0.05, M4(0, 4, 0.52)), 0x3a3d42], [box(0.3, 8, 0.07, M4(0, 4, 0.53)), 0x5a5e64]], 2.5);
  const fuelTank = tpl([[cyl(2.1, 2.1, 4.2, 12, M4(0, 2.1, 0)), 0xeeeae2], [cyl(2.12, 2.12, 0.5, 12, M4(0, 3.3, 0)), 0xff6a2a], [cyl(1.9, 0.6, 0.6, 12, M4(0, 4.5, 0)), 0xd8d4cc]], 1.2);
  /** a small high-wing propeller plane (an original simple design), nose to +z */
  const plane = tpl([[cyl(0.55, 0.32, 5.2, 7, M4(0, 1.4, 0, Math.PI / 2, 0, 0)), 0xffffff], [cyl(0.32, 0.12, 2.6, 6, M4(0, 1.55, -3.9, Math.PI / 2, 0, 0)), 0xffffff], [box(10, 0.12, 1.5, M4(0, 2.1, 0.5)), 0xffffff],
    [box(0.9, 0.5, 1.1, M4(0, 1.75, 1.2)), 0x1c2228], [box(0.08, 1.3, 1.0, M4(0, 2.0, -5.0, -0.2, 0, 0)), 0xff6a2a], [box(3.2, 0.08, 0.8, M4(0, 1.6, -4.9)), 0xffffff], [box(0.1, 1.9, 0.1, M4(0, 1.4, 2.66)), 0x2a2c30],
    [bar(-0.6, 0, 0.4, -0.5, 1.0, 0.5, 0.06), 0x2a2c30], [bar(0.6, 0, 0.4, 0.5, 1.0, 0.5, 0.06), 0x2a2c30], [cyl(0.24, 0.24, 0.16, 8, M4(0.65, 0.24, 0.4, 0, 0, Math.PI / 2)), 0x15171a], [cyl(0.24, 0.24, 0.16, 8, M4(-0.65, 0.24, 0.4, 0, 0, Math.PI / 2)), 0x15171a],
    [bar(0.9, 1.4, 0.7, 2.4, 2.05, 0.7, 0.06), 0x9a9ea4], [bar(-0.9, 1.4, 0.7, -2.4, 2.05, 0.7, 0.06), 0x9a9ea4]]);
  const redLight = tpl([[box(0.3, 0.3, 0.3, M4(0, 0.15, 0)), 0xff3020, 3]]);
  return { tree, conifer, car, boat, lamp, edgeLight, greenLight, post, tower, lighthouse, mast, arch, sock, streetTree, awning, bench, planter, acUnit, tank, bollard, crates, container, crane, hangar, fuelTank, plane, redLight };
}

/** town styles: each town takes one (from its biome and its own hash), so neighbouring towns differ in palette, roofs and density */
interface TownStyle { walls: number[]; roofs: number[]; gable: number; gap: number; house: number[]; fence: number }
const STYLES: Record<string, TownStyle> = {
  brick: { walls: [0xb5583e, 0xa8553a, 0xc0704c, 0x9c4a30, 0xd9b48a, 0xc98f66, 0xe3cfae, 0x8f4a36], roofs: [0x4a4e56, 0x5a3a2e, 0x6e6a64, 0x3e4148], gable: 0.5, gap: 0.2, house: [0xc0704c, 0xe3cfae, 0xd9b48a, 0xb5583e, 0xeee2c8], fence: 0x6a5a4a },
  white: { walls: [0xf0e6d2, 0xeee2c8, 0xe8d8b8, 0xf4efe4, 0xdcc49a, 0x9fb3a8, 0xe3cfae, 0xb8ccd0], roofs: [0xb5583e, 0xa84a30, 0x9c4a30, 0xc0603a], gable: 0.4, gap: 0.3, house: [0xf4efe4, 0xeee2c8, 0xb8ccd0, 0xe8d8b8, 0xdcc49a], fence: 0xe8e2d4 },
  adobe: { walls: [0xd6a46c, 0xd9b48a, 0xc98f66, 0xdcc49a, 0xc4a27a, 0xe3cfae, 0xb88a5c, 0xe0c090], roofs: [0x8a6a4a, 0x7a5a3e, 0x6e6a64, 0x9a6a44], gable: 0.15, gap: 0.35, house: [0xd6a46c, 0xdcc49a, 0xc98f66, 0xe3cfae], fence: 0xc4a27a },
  timber: { walls: [0xe8d8b8, 0xd8bf9c, 0x8a5a3a, 0x7a5a3e, 0xf0e6d2, 0xc4a27a, 0x9a6a44, 0xeee2c8], roofs: [0x4a4e56, 0x3a3c40, 0x5a3a2e, 0x2f3438], gable: 0.85, gap: 0.3, house: [0x8a5a3a, 0xe8d8b8, 0x7a5a3e, 0xd8bf9c, 0xf0e6d2], fence: 0x5a4632 },
  pastel: { walls: [0x9fb3a8, 0xe3cfae, 0xd9a48a, 0xa8bcc4, 0xe8d8b8, 0xd6b46c, 0xc8b4a8, 0xf0e6d2], roofs: [0x8a3b2e, 0x4a4e56, 0x6e6a64, 0x7a2e24], gable: 0.55, gap: 0.25, house: [0x9fb3a8, 0xa8bcc4, 0xe3cfae, 0xd9a48a, 0xf0e6d2], fence: 0xf0eadc },
};
const WALLS = [0xe3cfae, 0xd9b48a, 0xc0704c, 0xeee2c8, 0xd6a46c, 0xb5583e, 0xe8d8b8, 0xc98f66, 0xdcc49a, 0x9fb3a8, 0xf0e6d2, 0xa8553a, 0xd8bf9c, 0xc4a27a], AWN = [0xff6a2a, 0x2f6f8f, 0xe8e2d4, 0x7a1f14, 0x3d6a4a, 0xd9a441, 0x23565e];
const BOXES = [0xb5371f, 0x2f6f8f, 0xd9a441, 0xe8e2d4, 0x3d6a4a, 0xc0602a];
const ROOFS = [0x8a3b2e, 0x9c4a30, 0x4a4e56, 0x5a3a2e, 0x6e6a64, 0x7a2e24];
const PAINT = [0xe8e2d4, 0x8a8f94, 0x1c1f24, 0xb5371f, 0x2f6f8f, 0xd9a441, 0xf4f0e6, 0x4a5a44, 0x6a2a3a];

const MAXV = 64000, MAXI = 160000, HALF = 60000, MAXC = 400, MAXCAST = 1800, MAXGLOW = 500; // indices: the coarse part from 0, the detail part from HALF (moved down on finishing)
interface Slot {
  mesh: THREE.Mesh; geo: THREE.BufferGeometry; pos: Float32Array; nrm: Float32Array; uvs: Float32Array; aux: Float32Array; col: Float32Array; idx: Uint32Array;
  nv: number; ni: number; nd: number; nCoarse: number; lodNear: boolean; rad: number; key: string; live: boolean; gen: Generator<void, void, void> | null; ox: number; oz: number;
  /** built with its detail (only towns near the camera are); being rebuilt to add it */ detail: boolean; rebuild: boolean; town: TownInfo | null;
  solids: Collider[]; ns: number; rotors: { x: number; y: number; z: number; yaw: number }[];
  /** sun shadow casters: being written, and the ones the shade texture shows */ cast: Casters; shown: Casters;
  /** light halos: being written, shown */ glw: Glows; glwShown: Glows;
}

export function createStructures(group: THREE.Group, T: Terrain3, opts: { low: boolean; shade?: Shade; glows?: GlowLayer }) {
  const NSLOTS = opts.low ? 5 : 8;
  const shade = opts.shade, glows = opts.glows;
  const mat = facadeMaterial(shade);
  const TP = makeTemplates();
  const slots: Slot[] = [];
  for (let s = 0; s < NSLOTS; s++) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(MAXV * 3), nrm = new Float32Array(MAXV * 3), uvs = new Float32Array(MAXV * 2), aux = new Float32Array(MAXV * 4), col = new Float32Array(MAXV * 3), idx = new Uint32Array(MAXI);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aux', new THREE.BufferAttribute(aux, 4)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0); geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    const mesh = new THREE.Mesh(geo, mat); mesh.visible = false; mesh.castShadow = false; mesh.receiveShadow = false; mesh.name = 'site' + s; group.add(mesh);
    slots.push({ mesh, geo, pos, nrm, uvs, aux, col, idx, nv: 0, ni: 0, nd: HALF, nCoarse: 0, lodNear: true, rad: 0, key: '', live: false, gen: null, ox: 0, oz: 0, solids: Array.from({ length: MAXC }, () => ({ x: 0, z: 0, r: 0, top: 0 })), ns: 0, rotors: [], detail: false, rebuild: false, town: null, cast: new Casters(MAXCAST), shown: new Casters(MAXCAST), glw: new Glows(MAXGLOW), glwShown: new Glows(MAXGLOW) });
  }
  // wind turbine rotors: one instanced pool, turned in the vertex shader
  const ROTORS = 6 * NSLOTS;
  const rotorGeo = (() => {
    const gs: THREE.BufferGeometry[] = [new THREE.SphereGeometry(1.4, 8, 6)];
    for (let k = 0; k < 3; k++) { const b = new THREE.BoxGeometry(2.0, 31, 0.32).translate(0, 16.4, 0), p = b.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - 0.7 * p.getY(i) / 32)); b.rotateZ(k * Math.PI * 2 / 3); gs.push(b); }
    const g = new THREE.BufferGeometry(), all = gs.map(x => x.toNonIndexed()), n = all.reduce((s, x) => s + x.attributes.position.count, 0), pos = new Float32Array(n * 3); let k = 0;
    for (const x of all) { pos.set(x.attributes.position.array as Float32Array, k); k += x.attributes.position.array.length; }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
  })();
  const rotorMat = new THREE.MeshStandardNodeMaterial({ color: 0xe9e4d8, roughness: 0.6 });
  const rotors = new THREE.InstancedMesh(rotorGeo, rotorMat, ROTORS); rotors.count = 0; rotors.frustumCulled = false; rotors.castShadow = false; group.add(rotors);

  // ---------------------------------------------------------------- writing into a slot
  let S!: Slot;
  const _m = new THREE.Matrix4(), _v = new THREE.Vector3();
  /** detail mode: what is written now is drawn only when the camera is near the site (cars, furniture, pavements) */
  let D = false;
  /** the ground height under what is being written (NaN: the part's own base); the shaders measure heights above it */
  let GND = NaN;
  const room = (nv: number, ni: number) => (!D || S.detail) && S.nv + nv <= MAXV && (D ? S.nd + ni <= MAXI : S.ni + ni <= HALF);
  const ix = (v: number) => { if (D) S.idx[S.nd++] = v; else S.idx[S.ni++] = v; };
  /** a box with the facade uv (metres along the face, height up the face); y is its ground line, sink buries the base */
  function boxAt(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, hex: number, style: number, seed: number, sink = 0) {
    if (!room(20, 30)) return;
    const cs = Math.cos(yaw), sn = Math.sin(yaw), hw = w / 2, hd = d / 2, y0 = -sink; _c.setHex(hex);
    const lx0 = x - S.ox, lz0 = z - S.oz, rr = Math.hypot(lx0, lz0) + Math.hypot(hw, hd); if (rr > S.rad) S.rad = rr;
    const hq = Math.min(400, Math.round(h * 4)), gnd = GND === GND ? GND : y;
    const quad = (pts: number[][], nx: number, ny: number, nz: number, uw: number, roof: number) => {
      const base = S.nv;
      for (let k = 0; k < 4; k++) {
        const [px, py, pz] = pts[k], i = S.nv++;
        S.pos[i * 3] = lx0 + px * cs + pz * sn; S.pos[i * 3 + 1] = y + py; S.pos[i * 3 + 2] = lz0 - px * sn + pz * cs;
        S.nrm[i * 3] = nx * cs + nz * sn; S.nrm[i * 3 + 1] = ny; S.nrm[i * 3 + 2] = -nx * sn + nz * cs;
        S.uvs[i * 2] = k === 1 || k === 2 ? uw : 0; S.uvs[i * 2 + 1] = k < 2 ? y0 : h;
        S.aux[i * 4] = (Math.floor(seed * 997) % 997) + 1000 * hq; S.aux[i * 4 + 1] = style; S.aux[i * 4 + 2] = roof; S.aux[i * 4 + 3] = gnd;
        S.col[i * 3] = _c.r; S.col[i * 3 + 1] = _c.g; S.col[i * 3 + 2] = _c.b;
      }
      ix(base); ix(base + 1); ix(base + 2); ix(base); ix(base + 2); ix(base + 3);
    };
    quad([[-hw, y0, hd], [hw, y0, hd], [hw, h, hd], [-hw, h, hd]], 0, 0, 1, w, 0);
    quad([[hw, y0, -hd], [-hw, y0, -hd], [-hw, h, -hd], [hw, h, -hd]], 0, 0, -1, w, 0);
    quad([[hw, y0, hd], [hw, y0, -hd], [hw, h, -hd], [hw, h, hd]], 1, 0, 0, d, 0);
    quad([[-hw, y0, -hd], [-hw, y0, hd], [-hw, h, hd], [-hw, h, -hd]], -1, 0, 0, d, 0);
    quad([[-hw, h, hd], [hw, h, hd], [hw, h, -hd], [-hw, h, -hd]], 0, 1, 0, w, 1);
  }
  /** a pitched roof on a w x d footprint at height y: two slopes (roof colour) and two gable ends (wall colour) */
  function gableAt(x: number, y: number, z: number, w: number, d: number, yaw: number, rise: number, roofHex: number, wallHex: number) {
    if (!room(16, 24)) return;
    const cs = Math.cos(yaw), sn = Math.sin(yaw), hw = w / 2 + 0.35, hd = d / 2 + 0.35, lx0 = x - S.ox, lz0 = z - S.oz, ln = Math.hypot(rise, hd), rr = Math.hypot(lx0, lz0) + Math.hypot(hw, hd); if (rr > S.rad) S.rad = rr;
    const gnd = GND === GND ? GND : y;
    const quad = (pts: number[][], nx: number, ny: number, nz: number, hex: number) => {
      const base = S.nv; _c.setHex(hex);
      for (let k = 0; k < 4; k++) {
        const [px, py, pz] = pts[k], i = S.nv++;
        S.pos[i * 3] = lx0 + px * cs + pz * sn; S.pos[i * 3 + 1] = y + py; S.pos[i * 3 + 2] = lz0 - px * sn + pz * cs;
        S.nrm[i * 3] = nx * cs + nz * sn; S.nrm[i * 3 + 1] = ny; S.nrm[i * 3 + 2] = -nx * sn + nz * cs;
        S.uvs[i * 2] = 0; S.uvs[i * 2 + 1] = -1; S.aux[i * 4] = 0; S.aux[i * 4 + 1] = 2; S.aux[i * 4 + 2] = 0; S.aux[i * 4 + 3] = gnd;
        S.col[i * 3] = _c.r; S.col[i * 3 + 1] = _c.g; S.col[i * 3 + 2] = _c.b;
      }
      ix(base); ix(base + 1); ix(base + 2); ix(base); ix(base + 2); ix(base + 3);
    };
    quad([[-hw, 0, hd], [hw, 0, hd], [hw, rise, 0], [-hw, rise, 0]], 0, hd / ln, rise / ln, roofHex);
    quad([[hw, 0, -hd], [-hw, 0, -hd], [-hw, rise, 0], [hw, rise, 0]], 0, hd / ln, -rise / ln, roofHex);
    const gw = w / 2, gd = d / 2;
    quad([[gw, 0, gd], [gw, 0, -gd], [gw, rise, 0], [gw, rise, 0]], 1, 0, 0, wallHex);
    quad([[-gw, 0, -gd], [-gw, 0, gd], [-gw, rise, 0], [-gw, rise, 0]], -1, 0, 0, wallHex);
  }
  /** a template, turned by yaw, scaled, at (x, y, z); colour override for parts painted white (cars) */
  function put(t: Tpl, x: number, y: number, z: number, yaw: number, s = 1, tint?: number, sx = 1, sy = 1, sz = 1) {
    if (!room(t.n, t.ni)) return;
    const v0 = S.nv;
    const cs = Math.cos(yaw), sn = Math.sin(yaw), lx0 = x - S.ox, lz0 = z - S.oz, rr = Math.hypot(lx0, lz0) + t.rad * s * Math.max(sx, sz); if (rr > S.rad) S.rad = rr; if (tint !== undefined) _c.setHex(tint);
    const gnd = GND === GND ? GND : y;
    for (let k = 0; k < t.n; k++) {
      const i = S.nv++, px = t.pos[k * 3] * s * sx, py = t.pos[k * 3 + 1] * s * sy, pz = t.pos[k * 3 + 2] * s * sz, nx = t.nrm[k * 3], ny = t.nrm[k * 3 + 1], nz = t.nrm[k * 3 + 2];
      S.pos[i * 3] = lx0 + px * cs + pz * sn; S.pos[i * 3 + 1] = y + py; S.pos[i * 3 + 2] = lz0 - px * sn + pz * cs;
      S.nrm[i * 3] = nx * cs + nz * sn; S.nrm[i * 3 + 1] = ny; S.nrm[i * 3 + 2] = -nx * sn + nz * cs;
      S.uvs[i * 2] = 0; S.uvs[i * 2 + 1] = -1; S.aux[i * 4] = 0; S.aux[i * 4 + 1] = t.sty[k]; S.aux[i * 4 + 2] = 0; S.aux[i * 4 + 3] = gnd;
      const white = tint !== undefined && t.col[k * 3] > 0.99 && t.col[k * 3 + 1] > 0.99 && t.col[k * 3 + 2] > 0.99, o = t.ao[k];
      S.col[i * 3] = (white ? _c.r : t.col[k * 3]) * o; S.col[i * 3 + 1] = (white ? _c.g : t.col[k * 3 + 1]) * o; S.col[i * 3 + 2] = (white ? _c.b : t.col[k * 3 + 2]) * o;
    }
    for (let k = 0; k < t.ni; k++) ix(v0 + t.idx[k]);
  }
  /** a sun shadow caster (see light-shade.ts): a box of half sizes hw x hd turned by yaw, from bottom to top metres above its ground */
  const cast = (x: number, z: number, hw: number, hd: number, yaw: number, bottom: number, top: number, aoR = 0, aoK = 0) => { if (shade && (!D || S.detail)) shade.box(S.cast, x, z, hw, hd, yaw, bottom, top, aoR, aoK); };
  const glow = (x: number, y: number, z: number, size: number, hex: number, k = 1, reach = 900) => { if (!D || S.detail) S.glw.add(x, y, z, size, hex, k, reach); };
  const solid = (x: number, z: number, r: number, top: number) => { if (S.ns < MAXC) { const c = S.solids[S.ns++]; c.x = x; c.z = z; c.r = r; c.top = top; } };
  const free = (x: number, z: number, r: number) => { for (let k = 0; k < S.ns; k++) { const c = S.solids[k], d = r + c.r; if ((c.x - x) ** 2 + (c.z - z) ** 2 < d * d) return false; } return true; };
  const K: Kit = { T, boxAt, gableAt, put, solid, cast, glow, free, detail: (on: boolean) => { D = on; }, ground: (y: number) => { GND = y; }, tree: TP.tree, car: TP.car, lamp: TP.lamp, sock: TP.sock };
  const lots = makeLots(K, lotTemplates());

  // ---------------------------------------------------------------- the builders (generators: yield = a good place to stop for this frame)
  function rng(seed: number) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const pick = <X,>(R: () => number, a: X[]) => a[Math.floor(R() * a.length)];

  /** a colour between two, 0xRRGGBB */
  const mixHex = (p: number, q: number, k: number) => (Math.round(((p >> 16) & 255) * (1 - k) + ((q >> 16) & 255) * k) << 16) | (Math.round(((p >> 8) & 255) * (1 - k) + ((q >> 8) & 255) * k) << 8) | Math.round((p & 255) * (1 - k) + (q & 255) * k);
  const KERB = ROAD_HALF + 2.3, FRONT = ROAD_HALF + 5.4;
  /** clear of the paving of every road by m (street furniture beside one road must not land on a crossing one) */
  const offRoads = (x: number, z: number, m: number) => { const q = T.sample(x, z); return !(q.eEW > 0 && q.dEW < ROAD_HALF + m) && !(q.eNS > 0 && q.dNS < ROAD_HALF + m); }; // pavement from the kerb to the building line
  const PAVE = 0xbdb3a3, KERBC = 0xdcd4c4;

  function* buildTown(t: TownInfo): Generator<void, void, void> {
    const R = rng(t.i * 73856093 ^ t.j * 19349663 ^ T.seed), R2 = rng(t.i * 19349663 ^ t.j * 83492791 ^ T.seed ^ 0x9e3779b9);
    const sz = t.level;
    // the town's style: from its biome, then its own hash (a separate stream, so the layout below is the same in every build)
    const R3 = rng(t.i * 2654435761 ^ t.j * 40503 ^ T.seed ^ 0x2c1b3c6d), Wt = { c: 0, g: 0, f: 0, d: 0, a: 0, C: 0, M: 0, A: 0 };
    T.weights(t.x, t.z, Wt);
    const pool = Wt.d > 0.5 ? ['adobe', 'adobe', 'white'] : Wt.a > 0.4 ? ['timber', 'timber', 'brick'] : Wt.c > 0.4 ? ['white', 'pastel', 'white'] : Wt.f > 0.4 ? ['timber', 'brick', 'brick'] : ['brick', 'pastel', 'white', 'brick'];
    const P = STYLES[pick(R3, pool)];
    const R4 = rng(t.i * 97531 ^ t.j * 2246822519 ^ T.seed ^ 0x51f15e3d); // back lots, outskirts and extras: their own stream
    const stArm = R3() < 0.6 ? Math.floor(R3() * 4) : -1, stSide = R3() < 0.5 ? -1 : 1;
    const armLen = [0, 0, 0, 0];
    // the four arms: walk the centre line, put buildings both sides
    for (let arm = 0; arm < 4; arm++) {
      if (!t.arms[arm]) continue;
      const ew = arm < 2, sgn = arm === 0 || arm === 2 ? 1 : -1, len = 120 + R() * 110; armLen[arm] = len;
      const at = (s: number) => { // centre-line point s metres out along this arm, with the unit direction outwards
        if (ew) { const x = t.x + sgn * s, z = T.lineZ(t.j, x), d = T.lineZd(t.j, x), l = Math.hypot(1, d); return { x, z, dx: sgn / l, dz: (sgn * d) / l }; }
        const z = t.z + sgn * s, x = T.lineX(t.i, z), d = T.lineXd(t.i, z), l = Math.hypot(1, d); return { x, z, dx: (sgn * d) / l, dz: sgn / l };
      };
      for (const side of [-1, 1]) {
        let s = 16 + R() * 6;
        while (s < len) {
          const w = 7 + R() * 9, dep = 8 + R() * 6, core = s < 80 ? 1 : 0, floors = 1 + Math.floor(R() * R() * 3.4) + core * Math.floor(R() * 2.4);
          const p = at(s + w / 2), nx = p.dz * side, nz = -p.dx * side; // normal to this side
          const off = FRONT + dep / 2, cx = p.x + nx * off, cz = p.z + nz * off;
          const smp = T.sample(cx, cz), gy = smp.h;
          const other = ew ? Math.abs(cx - T.lineX(t.i, cz)) : Math.abs(cz - T.lineZ(t.j, cx));
          if (other < dep / 2 + w / 2 + 9 || gy < WATER + 0.6 || smp.air > 0 || Math.abs(gy - sz) > 9) { s += w * 0.6; continue; }
          const yaw = Math.atan2(-nx, -nz), h = floors * 3.4 + 0.6, seed = R(), fx = -nx, fz = -nz;
          if (R() < 0.1) { // a pocket square: a tree, a bench, a planter
            { const ts = 0.9 + R() * 0.5; put(TP.tree, cx, gy, cz, R() * 6, ts); solid(cx, cz, 0.5, gy + 4); cast(cx, cz, 1.9 * ts, 1.9 * ts, 0, 2 * ts, 5.2 * ts, 0.9, 0.45); }
            D = true; put(TP.bench, cx + fx * (dep / 2 - 0.8), gy, cz + fz * (dep / 2 - 0.8), yaw); put(TP.planter, cx + fx * 1.5 + p.dx * 2.5, gy, cz + fz * 1.5 + p.dz * 2.5, yaw); D = false;
            s += w + 2; continue;
          }
          const wall = pick(R, P.walls), trim = mixHex(wall, (wall & 0xff) > 0xb0 ? 0x8a7a66 : 0xf2eadb, 0.45);
          const style = floors > 3 && R() < 0.45 ? 1 : 0;
          GND = gy;
          boxAt(cx, gy, cz, w, h, dep, yaw, wall, style, seed, 3);
          const rk = R();
          cast(cx, cz, w / 2, dep / 2, yaw, 0, h + (floors <= 2 && rk < P.gable ? (1.6 + dep * 0.16) * 0.5 : floors >= 3 && rk > 0.82 ? 3.9 : 0.5), 2.4, 0.6);
          if (floors <= 2 && rk < P.gable) gableAt(cx, gy + h, cz, w, dep, yaw, 1.6 + dep * 0.16, pick(R, P.roofs), wall);
          else {
            // a flat roof behind a cornice and parapet; some step back a top floor; things on the roof
            boxAt(cx, gy + h - 0.15, cz, w + 0.45, 0.65, dep + 0.45, yaw, trim, 2, seed, 0);
            if (floors >= 3 && rk > 0.82) { boxAt(cx - fx * 1.2, gy + h + 0.5, cz - fz * 1.2, w * 0.62, 3.3, dep * 0.6, yaw, wall, style, seed + 0.31, 0.5); boxAt(cx - fx * 1.2, gy + h + 3.65, cz - fz * 1.2, w * 0.62 + 0.3, 0.4, dep * 0.6 + 0.3, yaw, trim, 2, seed, 0); }
            D = true;
            if (R() < 0.7) put(TP.acUnit, cx - fx * dep * 0.2 + p.dx * w * 0.2, gy + h + 0.48, cz - fz * dep * 0.2 + p.dz * w * 0.2, yaw + 0.1);
            if (R() < 0.3) put(TP.tank, cx - fx * dep * 0.25 - p.dx * w * 0.25, gy + h + 0.48, cz - fz * dep * 0.25 - p.dz * w * 0.25, R() * 3);
            D = false;
          }
          D = true;
          // a string course over the ground floor; an awning over most shop fronts
          if (style === 0 && floors > 1) boxAt(cx, gy + 3.3, cz, w + 0.14, 0.18, dep + 0.14, yaw, trim, 2, seed, 0);
          if (style === 0 && R() < 0.75) put(TP.awning, cx + fx * (dep / 2), gy + 3.05, cz + fz * (dep / 2), yaw, 1, pick(R, AWN), w * 0.86, 1, 1);
          D = false;
          GND = NaN;
          solid(cx - (p.dx * w) / 4, cz - (p.dz * w) / 4, Math.min(w / 2, dep) * 0.55 + 0.6, gy + h); solid(cx + (p.dx * w) / 4, cz + (p.dz * w) / 4, Math.min(w / 2, dep) * 0.55 + 0.6, gy + h);
          lots.backLot(R4, cx, cz, w, dep, fx, fz, gy, core === 1, P);
          s += w + (R() < P.gap ? 3 + R() * 5 : 0.4);
          yield;
        }
        // the pavement and kerb, lamps, street trees, benches and planters, parked cars along this side
        if (S.detail) { // only towns near the camera get these: their own random stream, so the rest is the same either way
        D = true;
        const yawAt = (q: { dx: number; dz: number }) => Math.atan2(-q.dz * side, q.dx * side);
        for (let s2 = 14; s2 < len; s2 += 10) {
          const p = at(s2 + 5), nx = p.dz * side, nz = -p.dx * side, mo = (KERB + FRONT + 0.6) / 2, x = p.x + nx * mo, z = p.z + nz * mo, y = T.heightAt(x, z), yw = yawAt(p);
          if (s2 > 175 || Math.abs(T.heightAt(p.x + nx * KERB, p.z + nz * KERB) - T.heightAt(p.x + nx * (FRONT + 0.6), p.z + nz * (FRONT + 0.6))) > 0.35 || y < WATER + 0.3) continue;
          boxAt(x, y + 0.02, z, 10.25, 0.13, FRONT + 0.6 - KERB, yw, PAVE, 2, 0, 0.4);
          boxAt(p.x + nx * (KERB + 0.15), y + 0.02, p.z + nz * (KERB + 0.15), 10.25, 0.16, 0.3, yw, KERBC, 2, 0, 0.4);
        }
        yield;
        for (let s2 = 12; s2 < len; s2 += 26) {
          const p = at(s2), nx = p.dz * side, nz = -p.dx * side, lx = p.x + nx * (KERB + 0.45), lz = p.z + nz * (KERB + 0.45), ly = T.heightAt(lx, lz) + 0.15;
          if (!offRoads(lx, lz, 1)) continue;
          const yl = Math.atan2(-nx, -nz) - Math.PI / 2; put(TP.lamp, lx, ly - 0.05, lz, yl); solid(lx, lz, 0.25, ly + 6.2); glow(lx + 1.25 * Math.cos(yl), ly + 5.8, lz - 1.25 * Math.sin(yl), 1.8, 0xffb766, 0.6, 900);
          if (s2 + 13 < len - 4 && R2() < 0.75) { const q = at(s2 + 13), qx = q.x + q.dz * side * (KERB + 0.9), qz = q.z - q.dx * side * (KERB + 0.9); const ts = 0.85 + R2() * 0.35; if (offRoads(qx, qz, 1)) { put(TP.streetTree, qx, ly - 0.05, qz, R2() * 6, ts); solid(qx, qz, 0.4, ly + 4); cast(qx, qz, 1.45 * ts, 1.45 * ts, 0, 2.1 * ts, 4.9 * ts, 0.7, 0.35); } }
          if (R2() < 0.45) { const q = at(s2 + 6), bx = q.x + q.dz * side * (FRONT - 0.7), bz = q.z - q.dx * side * (FRONT - 0.7); put(R2() < 0.6 ? TP.bench : TP.planter, bx, ly - 0.03, bz, Math.atan2(-q.dz * side, q.dx * side)); }
        }
        yield;
        let nc = 0;
        for (let s2 = 20; s2 < len - 6; s2 += 6.5 + (R2() < 0.5 ? 0 : 5 + R2() * 16)) { if (++nc % 5 === 0) yield; const p = at(s2), nx = p.dz * side, nz = -p.dx * side, lx = p.x + nx * (ROAD_HALF + 1.05), lz = p.z + nz * (ROAD_HALF + 1.05); if (!offRoads(lx, lz, 0.8)) continue; const cy = Math.atan2(p.dx, p.dz) + (side > 0 ? 0 : Math.PI); put(TP.car, lx, T.heightAt(lx, lz) + 0.02, lz, cy, 1, pick(R2, PAINT)); { const ct = T.heightAt(lx, lz) + 1.5; solid(lx - p.dx * 1.2, lz - p.dz * 1.2, 0.92, ct); solid(lx + p.dx * 1.2, lz + p.dz * 1.2, 0.92, ct); } /* a parked car: two circles along it, as wide as the car (one wide circle reached onto the road) */ cast(lx, lz, 0.9, 2.15, cy, 0, 1.45, 1.0, 0.8); }
        D = false;
        }
        yield;
      }
    }
    // the edge of town: a fuel station on one arm of some towns, then houses thinning out along every arm
    for (let arm = 0; arm < 4; arm++) {
      if (!t.arms[arm]) continue;
      const ew = arm < 2, sgn = arm === 0 || arm === 2 ? 1 : -1, len = armLen[arm];
      const at = (s: number) => {
        if (ew) { const x = t.x + sgn * s, z = T.lineZ(t.j, x), d = T.lineZd(t.j, x), l = Math.hypot(1, d); return { x, z, dx: sgn / l, dz: (sgn * d) / l }; }
        const z = t.z + sgn * s, x = T.lineX(t.i, z), d = T.lineXd(t.i, z), l = Math.hypot(1, d); return { x, z, dx: (sgn * d) / l, dz: sgn / l };
      };
      const st = arm === stArm && lots.fuel(R4, at, len + 4, stSide) ? stSide : 0;
      yield;
      yield* lots.outskirts(R4, at, len, P, st);
    }
    // a few trees round the junction corners
    for (let k = 0; k < 6; k++) { const a = R() * Math.PI * 2, r = 14 + R() * 10, x = t.x + Math.sin(a) * r, z = t.z + Math.cos(a) * r, sm = T.sample(x, z); if ((sm.eEW > 0 && sm.dEW < 8) || (sm.eNS > 0 && sm.dNS < 8)) continue; const ts = 1 + R() * 0.4; put(TP.tree, x, sm.h, z, R() * 6, ts); solid(x, z, 0.5, sm.h + 4); cast(x, z, 1.9 * ts, 1.9 * ts, 0, 2 * ts, 5.2 * ts, 0.9, 0.45); }
    yield;
    // the dock: a pier out over the water, posts, bollards and lamps, a shed, containers, crates, a crane, boats alongside
    if (t.dock) {
      const d = t.dock, dx = Math.sin(d.yaw), dz = Math.cos(d.yaw), L = d.len, cx = d.x + dx * (L / 2 - 4), cz = d.z + dz * (L / 2 - 4), ax = dz, az = -dx;
      boxAt(cx, WATER + 1.0, cz, 3.4, 0.3, L + 8, d.yaw, 0x7a6248, 2, 0.4, 0);
      for (let u = -2; u <= L; u += 6) for (const s of [-1.5, 1.5]) put(TP.post, d.x + dx * u + dz * s, WATER + 1.0, d.z + dz * u - dx * s, 0);
      const gx = d.x - dx * 9, gz = d.z - dz * 9, gy = T.heightAt(gx, gz);
      GND = gy; boxAt(gx, gy, gz, 7, 3.4, 5, d.yaw, 0xc9c2b4, 2, 0.6, 1.5); boxAt(gx, gy + 3.4, gz, 7.4, 0.3, 5.4, d.yaw, 0x8a3b2e, 2, 0.6, 0); GND = NaN; cast(gx, gz, 3.5, 2.5, d.yaw, 0, 3.7, 1.6, 0.55);
      for (let u = 4; u <= L; u += 4) solid(d.x + dx * u, d.z + dz * u, 2.0, WATER + 1.2);
      // a crane at the root of the pier, its boom out over the water
      for (const u of [1, -3, -7]) { const kx = d.x + dx * u + ax * 4.2, kz = d.z + dz * u + az * 4.2, ky = T.heightAt(kx, kz); if (ky > WATER + 0.3) { put(TP.crane, kx, ky, kz, d.yaw); solid(kx, kz, 1.6, ky + 17); break; } }
      // containers and crates on the quay beside the shed
      for (let k = 0; k < 3; k++) { const u = -14 - k * 3.2, v = -6 - (k % 2) * 0.4, x = d.x + dx * u + ax * v, z = d.z + dz * u + az * v, y = T.heightAt(x, z); if (y < WATER + 0.4 || Math.abs(y - gy) > 2.5) continue; put(TP.container, x, y, z, d.yaw + Math.PI / 2 + (R() - 0.5) * 0.08, 1, pick(R, BOXES)); const two = k === 0 && R() < 0.6; if (two) { GND = y; put(TP.container, x, y + 2.6, z, d.yaw + Math.PI / 2 + 0.05, 1, pick(R, BOXES)); GND = NaN; } solid(x, z, 3.2, y + 2.7); cast(x, z, 1.25, 3.05, d.yaw + Math.PI / 2, 0, two ? 5.2 : 2.6, 1.2, 0.6); }
      D = true;
      for (let u = 1; u <= L; u += 7) for (const s of [-1.45, 1.45]) put(TP.bollard, d.x + dx * u + ax * s, WATER + 1.15, d.z + dz * u + az * s, 0);
      for (let u = 10; u <= L; u += 20) put(TP.lamp, d.x + dx * u - ax * 1.4, WATER + 1.15, d.z + dz * u - az * 1.4, d.yaw);
      { const x = gx + ax * 6, z = gz + az * 6, y = T.heightAt(x, z); if (y > WATER + 0.4) put(TP.crates, x, y, z, d.yaw + R2()); }
      { const x = d.x - dx * 3 - ax * 3, z = d.z - dz * 3 - az * 3, y = T.heightAt(x, z); if (y > WATER + 0.4) put(TP.crates, x, y, z, d.yaw + 2 + R2()); }
      D = false;
      yield* lots.dockExtras(R4, d, pick(R4, P.house));
      for (let k = 0; k < 4; k++) { const u = 14 + k * 11, s = k % 2 ? 4.4 : -4.4, bx = d.x + dx * u + dz * s, bz = d.z + dz * u - dx * s; if (T.heightAt(bx, bz) > WATER - 1.2) continue; put(TP.boat, bx, WATER - 0.15, bz, d.yaw + (R() - 0.5) * 0.15, 1); solid(bx, bz, 2.2, WATER + 1.5); }
      yield;
    }
    // the airstrip: edge, threshold and approach lights, an arched hangar, fuel tanks, a tower, a windsock, small planes
    if (t.strip) {
      const st = t.strip, yaw = Math.atan2(st.dx, st.dz), ax = st.dz, az = -st.dx;
      for (let u = -st.hl; u <= st.hl + 0.1; u += 30) for (const s of [-1, 1]) { const x = st.x + st.dx * u + ax * s * (RUN_PAVE + 0.6), z = st.z + st.dz * u + az * s * (RUN_PAVE + 0.6); put(TP.edgeLight, x, st.level, z, yaw); }
      for (const e of [-1, 1]) {
        for (let v = -12; v <= 12; v += 3) { const u = e * (st.hl + 4), x = st.x + st.dx * u + ax * v, z = st.z + st.dz * u + az * v; put(TP.greenLight, x, st.level, z, yaw); }
        for (let v = -12; v <= 12; v += 4) { const u = e * (st.hl + 6), x = st.x + st.dx * u + ax * v, z = st.z + st.dz * u + az * v; put(TP.redLight, x, st.level, z, yaw); }
        // approach lights: a line of bars out beyond each end, on the ground where it is dry
        for (let k = 1; k <= 5; k++) { const u = e * (st.hl + 6 + k * 14); for (let v = -4; v <= 4; v += 2) { const x = st.x + st.dx * u + ax * v, z = st.z + st.dz * u + az * v, y = T.heightAt(x, z); if (y < WATER + 0.3 || Math.abs(y - st.level) > 4) continue; put(TP.edgeLight, x, y, z, yaw); } }
      }
      yield;
      const hx = st.x + ax * (RUN_HW + 11) - st.dx * st.hl * 0.3, hz = st.z + az * (RUN_HW + 11) - st.dz * st.hl * 0.3;
      put(TP.hangar, hx, st.level, hz, yaw - Math.PI / 2, 1, 0xc9c2b4, 1, 1, 30); cast(hx, hz, 10.5, 15, yaw - Math.PI / 2, 0, 8.5, 2.5, 0.6); for (const e of [-1, 1]) for (const f of [-1, 1]) solid(hx + st.dx * 6 * e + ax * 7 * f, hz + st.dz * 6 * e + az * 7 * f, 8, st.level + 11);
      { const h2x = hx + st.dx * 34, h2z = hz + st.dz * 34; put(TP.hangar, h2x, st.level, h2z, yaw - Math.PI / 2, 0.75, 0xb5583e, 1, 1, 26); solid(h2x, h2z, 9, st.level + 8.5); cast(h2x, h2z, 7.9, 9.75, yaw - Math.PI / 2, 0, 6.4, 2.2, 0.6); }
      const tx = st.x + ax * (RUN_HW + 8) + st.dx * st.hl * 0.15, tz = st.z + az * (RUN_HW + 8) + st.dz * st.hl * 0.15;
      boxAt(tx, st.level, tz, 4, 12, 4, yaw, 0xd4c4a8, 2, 0.3, 3); boxAt(tx, st.level + 12, tz, 6, 3.4, 6, yaw, 0x23272d, 1, 0.77, 0); boxAt(tx, st.level + 15.4, tz, 6.6, 0.4, 6.6, yaw, 0xd4c4a8, 2, 0.3, 0); solid(tx, tz, 3.2, st.level + 15.8); cast(tx, tz, 2, 2, yaw, 0, 12, 1.4, 0.5); cast(tx, tz, 3, 3, yaw, 12, 15.8);
      for (let k = 0; k < 2; k++) { const x = tx + st.dx * (14 + k * 5.5) + ax * 6, z = tz + st.dz * (14 + k * 5.5) + az * 6; put(TP.fuelTank, x, st.level, z, 0); solid(x, z, 2.2, st.level + 4.8); cast(x, z, 1.85, 1.85, 0.4, 0, 4.6, 1.2, 0.5); }
      const wx = st.x + ax * (RUN_PAVE + 9) - st.dx * st.hl * 0.6, wz = st.z + az * (RUN_PAVE + 9) - st.dz * st.hl * 0.6; put(TP.sock, wx, st.level, wz, yaw + 0.7);
      D = true;
      for (let k = 0; k < 2; k++) { const u = st.hl * (0.05 - k * 0.12), x = st.x + st.dx * u + ax * (RUN_HW + 2), z = st.z + st.dz * u + az * (RUN_HW + 2); put(TP.car, x, st.level, z, yaw + 1.2, 1, pick(R2, PAINT)); }
      D = false; yield* lots.stripExtras(R4, st); D = true;
      for (let k = 0; k < 2; k++) { const u = -st.hl * 0.3 + (k ? 20 : -20), x = st.x + st.dx * u + ax * (RUN_HW + 2.5 + k * 3), z = st.z + st.dz * u + az * (RUN_HW + 2.5 + k * 3); put(TP.plane, x, st.level, z, yaw - Math.PI / 2 + (k ? 0.5 : -0.3), 1, k ? 0xeeeae2 : 0xd9a441); solid(x, z, 3.5, st.level + 2.5); }
      D = false;
      yield;
    }
  }

  function* buildMark(m: LandmarkInfo, slot: Slot): Generator<void, void, void> {
    if (m.type === 'lighthouse') { put(TP.lighthouse, m.x, m.y, m.z, m.yaw, 1.4); solid(m.x, m.z, 5.5, m.y + 45); }
    else if (m.type === 'mast') { put(TP.mast, m.x, m.y - 0.3, m.z, m.yaw); solid(m.x, m.z, 3.2, m.y + 96); }
    else if (m.type === 'arch') { const y = T.heightAt(m.x, m.z); put(TP.arch, m.x, y - 3, m.z, m.yaw); for (const s of [-1, 1]) solid(m.x + Math.cos(m.yaw) * s * 26, m.z - Math.sin(m.yaw) * s * 26, 11, y + 36); }
    else {
      const dx = Math.sin(m.yaw), dz = Math.cos(m.yaw);
      for (let t = -2.5; t <= 2.5; t++) {
        const x = m.x + dx * t * 130, z = m.z + dz * t * 130, y = T.heightAt(x, z);
        put(TP.tower, x, y - 1, z, m.yaw + 0.6); solid(x, z, 2.4, y + 76);
        slot.rotors.push({ x: x + Math.sin(m.yaw + 0.6) * 4.1, y: y - 1 + 75, z: z + Math.cos(m.yaw + 0.6) * 4.1, yaw: m.yaw + 0.6 });
        yield;
      }
    }
    yield;
  }

  function finish(s: Slot) {
    const g = s.geo;
    s.nCoarse = s.ni; s.idx.copyWithin(s.ni, HALF, s.nd); s.ni += s.nd - HALF; s.nd = HALF; s.lodNear = true;
    for (const name of ['position', 'normal', 'uv', 'aux', 'color']) { const a = g.getAttribute(name) as THREE.BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, s.nv * a.itemSize); a.needsUpdate = true; }
    const ix = g.index!; ix.clearUpdateRanges(); ix.addUpdateRange(0, s.ni); ix.needsUpdate = true;
    g.setDrawRange(0, s.ni);
    // the radius is tracked as parts are written (a loop over every vertex here ran cold, in the interpreter: milliseconds)
    g.boundingSphere!.center.set(0, s.mesh.userData.cy ?? 0, 0); g.boundingSphere!.radius = Math.max(1, s.rad) + 120;
    s.mesh.visible = s.ni > 0; s.live = true; s.gen = null; s.rebuild = false;
    if (glows) { const g = s.glwShown; s.glwShown = s.glw; s.glw = g; g.clear(); glows.set(slots.indexOf(s), s.glwShown); }
    if (shade) { const o = s.shown, x0 = o.x0, z0 = o.z0, x1 = o.x1, z1 = o.z1; s.shown = s.cast; s.cast = o; o.clear(); shade.setSource(slots.indexOf(s), s.shown, x0, z0, x1, z1); }
  }
  /** a slot let go: its shadows go too */
  function unpublish(s: Slot) { s.glw.clear(); s.glwShown.clear(); if (glows) glows.set(slots.indexOf(s), null); if (!shade) return; const o = s.shown; shade.setSource(slots.indexOf(s), null, o.x0, o.z0, o.x1, o.z1); o.clear(); s.cast.clear(); }
  const spin: { x: number; y: number; z: number; yaw: number }[] = [];
  function rebuildRotors() {
    spin.length = 0;
    for (const s of slots) if (s.live) for (const r of s.rotors) if (spin.length < ROTORS) spin.push(r);
    rotors.count = spin.length;
  }
  /** turn the rotors: a matrix each, written straight into the instance buffer */
  function animate(t: number) {
    if (!spin.length) return;
    const a = rotors.instanceMatrix.array as Float32Array;
    for (let k = 0; k < spin.length; k++) {
      const r = spin[k], ang = t * 1.3 + k * 1.7, cy = Math.cos(r.yaw), sy = Math.sin(r.yaw), cz = Math.cos(ang), sz = Math.sin(ang), o = k * 16;
      // RotY(yaw) * RotZ(ang), then the translation
      a[o] = cy * cz; a[o + 1] = sz; a[o + 2] = -sy * cz; a[o + 3] = 0;
      a[o + 4] = -cy * sz; a[o + 5] = cz; a[o + 6] = sy * sz; a[o + 7] = 0;
      a[o + 8] = sy; a[o + 9] = 0; a[o + 10] = cy; a[o + 11] = 0;
      a[o + 12] = r.x - anchorX; a[o + 13] = r.y; a[o + 14] = r.z - anchorZ; a[o + 15] = 1;
    }
    rotors.position.set(anchorX, 0, anchorZ);
    rotors.instanceMatrix.clearUpdateRanges(); rotors.instanceMatrix.addUpdateRange(0, spin.length * 16); rotors.instanceMatrix.needsUpdate = true;
  }
  void _m; void _v;
  let anchorX = 0, anchorZ = 0;

  const wanted: { key: string; d: number; town: TownInfo | null; mark: LandmarkInfo | null }[] = [];
  let lastQX = 1e18, lastQZ = 1e18, sinceQ = 0;
  const RANGE = opts.low ? 1800 : 3000;
  return {
    material: mat, slots, rotors, animate,
    /** live sites: their colliders */
    solids(x: number, z: number, r: number, out: Collider[], n: number) {
      for (const s of slots) {
        if (!s.live) continue;
        for (let k = 0; k < s.ns; k++) { const c = s.solids[k], d = r + c.r; if ((c.x - x) ** 2 + (c.z - z) ** 2 < d * d && n < out.length) { const o = out[n++]; o.x = c.x; o.z = c.z; o.r = c.r; o.top = c.top; } }
      }
      return n;
    },
    /** pick the sites near the focus, recycle slots, build a little; returns ms spent */
    update(fx: number, fz: number, sitesNear: (x: number, z: number, range: number, list: typeof wanted, now?: boolean) => typeof wanted, budget: number, all: boolean) {
      const t0 = performance.now();
      // detail (pavements, furniture, cars) is drawn only near a site: the far ones draw their coarse part
      // Towns are built without it while far; one the camera comes near is built again with it (the old mesh shows meanwhile)
      for (const s of slots) if (s.live) {
        const nr = Math.hypot(s.ox - fx, s.oz - fz) - s.rad < 420;
        if (nr !== s.lodNear) { s.lodNear = nr; s.geo.setDrawRange(0, nr ? s.ni : s.nCoarse); }
        if (nr && !s.detail && s.town && !s.gen) { S = s; s.detail = true; s.rebuild = true; s.nv = 0; s.ni = 0; s.nd = HALF; s.rad = 0; s.ns = 0; s.cast.clear(); s.glw.clear(); s.gen = buildTown(s.town); }
      }
      if (all || ++sinceQ > 20 || (fx - lastQX) ** 2 + (fz - lastQZ) ** 2 > 150 * 150) { // re-plan a few times a second (cheap: hashes and cached places)
        lastQX = fx; lastQZ = fz; sinceQ = 0;
        sitesNear(fx, fz, RANGE, wanted, all);
        if (wanted.length > NSLOTS) wanted.length = NSLOTS;
        let changed = false;
        for (const s of slots) if (s.key && !wanted.some(w => w.key === s.key)) { s.key = ''; s.live = false; s.gen = null; s.mesh.visible = false; s.rotors.length = 0; changed = true; unpublish(s); }
        for (const w of wanted) {
          if (slots.some(s => s.key === w.key)) continue;
          const s = slots.find(x => !x.key); if (!s) break;
          s.key = w.key; s.live = false; s.nv = 0; s.ni = 0; s.nd = HALF; s.rad = 0; s.ns = 0; s.rotors.length = 0; s.cast.clear(); s.glw.clear();
          const ox = w.town ? w.town.x : w.mark!.x, oz = w.town ? w.town.z : w.mark!.z;
          s.ox = Math.round(ox); s.oz = Math.round(oz); s.mesh.position.set(s.ox, 0, s.oz);
          s.town = w.town; s.rebuild = false; s.detail = !!w.town && Math.hypot(ox - fx, oz - fz) < 650;
          S = s; s.gen = w.town ? buildTown(w.town) : buildMark(w.mark!, s);
        }
        if (changed) rebuildRotors();
      }
      // build, nearest first, within the budget
      for (let wi = 0; wi < wanted.length; wi++) {
        const key = wanted[wi].key; let s: Slot | null = null;
        for (let q = 0; q < slots.length; q++) if (slots[q].key === key) { s = slots[q]; break; }
        if (!s || !s.gen) continue;
        S = s;
        while (true) {
          const r = s.gen.next();
          if (r.done) { finish(s); rebuildRotors(); break; }
          if (!all && performance.now() - t0 > budget) return performance.now() - t0;
        }
      }
      return performance.now() - t0;
    },
    /** warm-up: if nothing is built yet, put one small box in a free slot so the facade pipeline gets compiled */
    warmDummy(x: number, y: number, z: number) {
      if (slots.some(s => s.live && s.ni > 0)) return;
      const s = slots.find(q => !q.key); if (!s) return;
      s.key = '__warm'; s.town = null; s.detail = false; s.rebuild = false; s.nv = 0; s.ni = 0; s.nd = HALF; s.rad = 0; s.ns = 0; s.rotors.length = 0; s.cast.clear(); s.ox = Math.round(x); s.oz = Math.round(z); s.mesh.position.set(s.ox, 0, s.oz); S = s;
      boxAt(x, y - 30, z, 1, 1, 1, 0, 0xffffff, 0, 0.5, 0); put(TP.lamp, x, y - 30, z, 0); finish(s);
    },
    setAnchor(x: number, z: number) { anchorX = x; anchorZ = z; rebuildRotors(); },
  };
}
export type Structures = ReturnType<typeof createStructures>;
