// VX-01: an original transforming vehicle, generated entirely from code (no model files).
// Car form: low mid-engine coupe. Jet form: swing-wing lifting body with canted tails.
// Boat form: the belly opens into a V hull with chine flats, a bow and a transom; the engines become waterjets.
// Every panel is a rigid part cut from one lofted shell; every mechanism has a hinge or slide
// with a real pivot, and the whole thing is posed by Rig.pose(s).
//
// Axes: +z forward, +y up, +x = left side of the vehicle. Units: metres.
import * as THREE from 'three/webgpu';
import { Loft, sampleSection, spline, wingGeo, latheX, prim, merge, T, plate, creaseNormals, rbox, type Rect } from './geom';
import { Rig, Link, E } from './rig';

export interface WheelRef { susp: THREE.Object3D; steer: THREE.Object3D; spin: THREE.Object3D; front: boolean; x: number; z: number; r: number }
export interface Vehicle {
  root: THREE.Group; body: THREE.Group; rig: Rig; wheels: WheelRef[];
  nozzles: THREE.Object3D[]; wingtips: THREE.Object3D[]; glow: { burner: number; energy: number; lights: number };
  applyGlow(): void; stats: { parts: number; meshes: number; tris: number; tracks: number };
}

// ---------------------------------------------------------------- shell definition
const SEG = 6, J1 = SEG, J2 = 2 * SEG, J3 = 3 * SEG, J4 = 4 * SEG, J5 = 5 * SEG, J6 = 6 * SEG;
const Z0 = -2.3, Z1 = 2.3, DZ = 0.04;
const W = spline([[-2.3, 0.80], [-2.0, 0.93], [-1.32, 0.99], [-0.5, 0.955], [0.3, 0.94], [1.38, 0.965], [2.0, 0.88], [2.2, 0.75], [2.3, 0.6]]);
const YB = spline([[-2.3, 0.36], [-1.9, 0.24], [-1.2, 0.15], [1.5, 0.15], [2.1, 0.17], [2.3, 0.23]]);
const YBELT = spline([[-2.3, 0.62], [-1.32, 0.56], [0, 0.5], [1.38, 0.5], [2.3, 0.4]]);
const YSH = spline([[-2.3, 0.8], [-1.32, 0.87], [-0.5, 0.81], [0.5, 0.78], [1.38, 0.785], [2.0, 0.63], [2.3, 0.49]]);
const INSET = spline([[-2.3, 0.07], [-1.32, 0.05], [0, 0.075], [1.38, 0.05], [2.3, 0.06]]);
const YTOP = spline([[-2.3, 0.85], [-1.6, 0.94], [-1.0, 1.05], [-0.35, 1.165], [0.1, 1.15], [0.8, 0.85], [1.1, 0.79], [1.38, 0.76], [2.0, 0.61], [2.3, 0.46]]);
const WR = spline([[-2.3, 0.66], [-1.5, 0.64], [-0.9, 0.56], [-0.3, 0.55], [0.2, 0.56], [0.8, 0.66], [1.38, 0.72], [2.0, 0.62], [2.3, 0.42]]);
const DRE = spline([[-2.3, 0.02], [-1.5, 0.03], [-0.9, 0.08], [-0.3, 0.09], [0.2, 0.08], [0.8, 0.02], [2.3, 0.01]]);

function ctrl(z: number): [number, number][] {
  const w = W(z), yb = YB(z), ysh = YSH(z), wsh = w - INSET(z), yt = YTOP(z), wr = Math.min(WR(z), wsh - 0.03);
  return [[0, yb], [w * 0.8, yb], [w, yb + 0.13], [w, YBELT(z)], [wsh, ysh], [wr, yt - DRE(z)], [0, yt]];
}
function buildShell(): Loft {
  const st: { z: number; zs: number; sc: number }[] = [];
  const cap = (zEnd: number, len: number, dir: number) => { const o = []; for (let k = 1; k <= 5; k++) { const t = k / 5 * Math.PI / 2; o.push({ z: zEnd + dir * len * Math.sin(t), zs: zEnd, sc: Math.max(0.035, Math.cos(t)) }); } return o; };
  for (const c of cap(Z0, 0.05, -1).reverse()) st.push(c);
  const n = Math.round((Z1 - Z0) / DZ);
  for (let k = 0; k <= n; k++) st.push({ z: Z0 + k * DZ, zs: Z0 + k * DZ, sc: 1 });
  for (const c of cap(Z1, 0.11, 1)) st.push(c);
  const secs = st.map(s => { const pts = sampleSection(ctrl(s.zs), SEG), yc = YBELT(s.zs); return pts.map(([x, y]) => [x * s.sc, yc + (y - yc) * s.sc] as [number, number]); });
  return new Loft(st.length, J6 + 1, st.map(s => s.z), (i, j) => [secs[i][j][0], secs[i][j][1], st[i].z]);
}

// ---------------------------------------------------------------- materials
/** The three livery colours of one vehicle, 0xRRGGBB: body paint, trim (the dark contrast panels), accent (stripes, calipers; it glows during a rebuild). */
export interface Livery { body: number; trim: number; accent: number }
export const STOCK_LIVERY: Livery = { body: 0xe8e4dc, trim: 0x23262b, accent: 0xff4f14 };
/** The materials that carry livery colour: every vehicle gets its own copies. All the others can be shared. */
export const LIVERY_MATS = ['paint', 'graphite', 'accent'] as const;
const _hsl = { h: 0, s: 0, l: 0 };
/**
 * The vehicle material set. `livery` colours paint, trim (graphite) and accent; with `shared`, every material that does
 * not carry livery colour (glass, rubber, metals, lights, emissives) is taken from that set instead of being made again.
 */
export function makeMaterials(livery: Livery = STOCK_LIVERY, shared?: Mats) {
  const phys = (o: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(o);
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
  const trim = new THREE.Color(livery.trim), light = trim.getHSL(_hsl).l > 0.45; // pale trims read as paint, not as dark metal
  let glow = 0xff3a00; // the stock accent glows a little deeper than it is painted; other accents glow in their own hue
  if (livery.accent !== STOCK_LIVERY.accent) { new THREE.Color(livery.accent).getHSL(_hsl); glow = new THREE.Color().setHSL(_hsl.h, Math.min(1, _hsl.s * 1.05), _hsl.l * 0.93).getHex(); }
  const own = {
    paint: phys({ color: livery.body, metalness: 0.15, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.05 }),
    graphite: phys({ color: livery.trim, metalness: light ? 0.3 : 0.7, roughness: 0.36, clearcoat: 0.7, clearcoatRoughness: 0.12 }),
    accent: std({ color: livery.accent, metalness: 0.2, roughness: 0.45, emissive: glow, emissiveIntensity: 0.25 }),
  };
  if (shared) return { ...shared, ...own };
  return {
    ...own,
    carbon: std({ color: 0x131417, metalness: 0.35, roughness: 0.48 }),
    inner: std({ color: 0x0a0b0c, metalness: 0.2, roughness: 0.85, side: THREE.DoubleSide }),
    glass: phys({ color: 0x0b1016, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.66, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide }),
    alu: std({ color: 0xc3c6cc, metalness: 1, roughness: 0.3 }),
    steel: std({ color: 0x55585e, metalness: 1, roughness: 0.42 }),
    titan: std({ color: 0x7a6a58, metalness: 1, roughness: 0.38, side: THREE.DoubleSide }),
    rubber: std({ color: 0x0d0d0e, metalness: 0, roughness: 0.9 }),
    seat: std({ color: 0x2a2320, metalness: 0, roughness: 0.75 }),
    head: std({ color: 0x111111, emissive: 0xfff1dc, emissiveIntensity: 5 }),
    tail: std({ color: 0x220000, emissive: 0xff1a08, emissiveIntensity: 4 }),
    energy: std({ color: 0x1a0d06, emissive: 0xff6a1a, emissiveIntensity: 0 }),
    burner: std({ color: 0x050505, emissive: 0xffa040, emissiveIntensity: 0, side: THREE.DoubleSide }),
    navL: std({ color: 0x200000, emissive: 0xff2010, emissiveIntensity: 0 }),
    navR: std({ color: 0x002000, emissive: 0x20ff50, emissiveIntensity: 0 }),
    gel: std({ color: 0xd8d4cb, metalness: 0, roughness: 0.55, side: THREE.DoubleSide }),
    vinyl: std({ color: 0xece8df, metalness: 0, roughness: 0.7 }),
    gold: std({ color: 0xb08a3c, metalness: 1, roughness: 0.32 }),
  };
}
export interface Mats {
  paint: THREE.MeshPhysicalMaterial; graphite: THREE.MeshPhysicalMaterial; accent: THREE.MeshStandardMaterial;
  carbon: THREE.MeshStandardMaterial; inner: THREE.MeshStandardMaterial; glass: THREE.MeshPhysicalMaterial; alu: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial; titan: THREE.MeshStandardMaterial; rubber: THREE.MeshStandardMaterial; seat: THREE.MeshStandardMaterial;
  head: THREE.MeshStandardMaterial; tail: THREE.MeshStandardMaterial; energy: THREE.MeshStandardMaterial; burner: THREE.MeshStandardMaterial;
  navL: THREE.MeshStandardMaterial; navR: THREE.MeshStandardMaterial; gel: THREE.MeshStandardMaterial; vinyl: THREE.MeshStandardMaterial; gold: THREE.MeshStandardMaterial;
}

// ---------------------------------------------------------------- wheel
// Wheel geometry is the slowest thing in a build (lathes with crease normals), and every wheel of a size is the same:
// the geometry of the last few sizes is kept here as never-drawn templates (CPU arrays only) and copied for each wheel.
type WheelGeos = { tire: THREE.BufferGeometry; rim: THREE.BufferGeometry; cap: THREE.BufferGeometry; disc: THREE.BufferGeometry; cal: THREE.BufferGeometry; hub: THREE.BufferGeometry };
const WHEELS = new Map<string, WheelGeos>();
function wheelGeos(R: number, Wd: number, faceK: number, knobs: boolean): WheelGeos {
  const k = `${R}|${Wd}|${faceK}|${knobs ? 1 : 0}`, hit = WHEELS.get(k); if (hit) return hit;
  const hw = Wd / 2, rin = R - 0.098;
  const tp: [number, number][] = [[rin - 0.004, -hw * 0.78], [rin + 0.012, -hw * 0.95], [rin + 0.05, -hw], [R - 0.03, -hw * 0.985], [R - 0.008, -hw * 0.9], [R, -hw * 0.74]];
  for (const g of [-0.42, 0, 0.42]) { const a = g * hw; tp.push([R, a - 0.011], [R - 0.008, a - 0.007], [R - 0.008, a + 0.007], [R, a + 0.011]); }
  tp.push([R, hw * 0.74], [R - 0.008, hw * 0.9], [R - 0.03, hw * 0.985], [rin + 0.05, hw], [rin + 0.012, hw * 0.95], [rin - 0.004, hw * 0.78]);
  let tg = latheX(tp, 56, 0.5);
  if (knobs) {
    const g: THREE.BufferGeometry[] = [tg], n = Math.round(2 * Math.PI * R / 0.07);
    for (let k = 0; k < n; k++) for (const [x, w, off] of [[0, hw * 0.55, 0], [hw * 0.78, hw * 0.4, 0.5], [-hw * 0.78, hw * 0.4, 0.5]]) {
      const a = (k + off) / n * Math.PI * 2, r = R + 0.004;
      g.push(prim(new THREE.BoxGeometry(w, 0.028, 0.042), T(x, Math.cos(a) * r, Math.sin(a) * r, a, 0, 0)));
    }
    tg = merge(g);
  }
  const barrel = latheX([[rin + 0.008, -hw * 0.8], [rin - 0.006, -hw * 0.74], [rin - 0.02, -hw * 0.5], [rin - 0.022, hw * 0.45], [rin - 0.004, hw * 0.74], [rin + 0.008, hw * 0.8], [rin + 0.008, hw * 0.86], [rin - 0.018, hw * 0.86], [rin - 0.03, hw * 0.6]], 56, 0.6);
  const sp: THREE.BufferGeometry[] = [barrel];
  const face = hw * faceK, len = rin - 0.07;
  for (let k = 0; k < 5; k++) for (const off of [-0.17, 0.17]) {
    const a = k / 5 * Math.PI * 2 + off;
    const g = new THREE.BoxGeometry(0.032, len, 0.03); const p = g.attributes.position;
    for (let v = 0; v < p.count; v++) { const y = p.getY(v); if (y > 0) { p.setZ(v, p.getZ(v) * 0.62); p.setX(v, p.getX(v) + 0.012); } else p.setX(v, p.getX(v) - 0.05); }
    sp.push(prim(g, T(face, Math.cos(a - off * 0.55) * (0.05 + len / 2), Math.sin(a - off * 0.55) * (0.05 + len / 2), a - off * 0.55 + (off > 0 ? -0.1 : 0.1), 0, 0)));
  }
  sp.push(prim(new THREE.CylinderGeometry(0.075, 0.085, 0.07, 20), T(face - 0.045, 0, 0, 0, 0, Math.PI / 2)));
  for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2 + 0.3; sp.push(prim(new THREE.CylinderGeometry(0.011, 0.011, 0.02, 6), T(face - 0.005, Math.cos(a) * 0.05, Math.sin(a) * 0.05, 0, 0, Math.PI / 2))); }
  const g: WheelGeos = {
    tire: tg, rim: merge(sp), cap: prim(new THREE.CylinderGeometry(0.03, 0.03, 0.012, 16), T(face - 0.006, 0, 0, 0, 0, Math.PI / 2)),
    disc: latheX([[0.07, -0.014], [0.19, -0.014], [0.19, 0.014], [0.07, 0.014], [0.07, -0.014]], 40, 0.5),
    cal: rbox(0.06, 0.1, 0.17, 3, 0.015), hub: prim(new THREE.CylinderGeometry(0.05, 0.06, 0.16, 14), T(-0.03, 0, 0, 0, 0, Math.PI / 2)),
  };
  WHEELS.set(k, g); if (WHEELS.size > 8) WHEELS.delete(WHEELS.keys().next().value!);
  return g;
}

/** knobs: an off-road tyre, with rows of blocks standing proud of the tread. */
export function buildWheel(m: Mats, R: number, Wd: number, faceK = 0.62, opts: { knobs?: boolean } = {}) {
  const hw = Wd / 2, G = wheelGeos(R, Wd, faceK, !!opts.knobs);
  const tire = new THREE.Mesh(G.tire.clone(), m.rubber); tire.material = m.rubber;
  (tire.material as THREE.Material).side = THREE.DoubleSide;
  const rim = new THREE.Mesh(G.rim.clone(), m.alu); rim.material = m.alu.clone(); (rim.material as THREE.Material).side = THREE.DoubleSide;
  const cap = new THREE.Mesh(G.cap.clone(), m.accent);
  const spin = new THREE.Group(); spin.add(tire, rim, cap);
  const disc = new THREE.Mesh(G.disc.clone(), m.steel);
  disc.position.x = hw * 0.1; spin.add(disc);
  const fixed = new THREE.Group();
  const cal = new THREE.Mesh(G.cal.clone(), m.accent); cal.position.set(hw * 0.1, 0.1, -0.13); cal.rotation.x = -0.9; fixed.add(cal);
  const hub = new THREE.Mesh(G.hub.clone(), m.steel); fixed.add(hub);
  return { spin, fixed };
}

// ---------------------------------------------------------------- vehicle
/**
 * Shape options of the car (all optional; leaving them out gives the stock car):
 *   wing     0 none, 1 the stock low swan-neck wing, 2 a tall wing on long uprights with end plates, 3 a ducktail lip on the deck
 *   ride     ride height change in metres (-0.02 .. 0.09); the wheels stay on the ground and the body moves
 *   flares   1: bolt-on arch flares in the trim colour, track 5 cm wider each side, wider tyres
 *   scoop    1: an air scoop on the roof
 *   splitter 1: a deep front splitter with end plates and dive planes on the nose corners
 *   lamps    1: a bar of four spot lamps across the front of the bonnet
 */
export interface CarShape { wing?: number; ride?: number; flares?: number; scoop?: number; splitter?: number; lamps?: number }
/** clean: the car alone, without the stowed wings, canards and hull plates of the mechanical versions (v1, v2). */
export function buildVehicle(opts: { clean?: boolean; mats?: Mats; shape?: CarShape } = {}): Vehicle {
  const m = opts.mats ?? makeMaterials(), clean = !!opts.clean, sh = opts.shape ?? {};
  const wingType = sh.wing ?? 1, ride = sh.ride ?? 0, flares = !!sh.flares;
  const root = new THREE.Group(), body = new THREE.Group();
  if (ride) { const lift = new THREE.Group(); lift.name = 'ride height'; lift.position.y = ride; root.add(lift); lift.add(body); } else root.add(body);
  const rig = new Rig(root);
  const shell = buildShell(), raw = shell.clone();
  const iz = (z: number) => shell.iAt(z), NI = shell.ni;
  const FRONT = { z: 1.38, r: 0.345, w: 0.27, x: 0.805, ra: 0.385 }, REAR = { z: -1.32, r: 0.345, w: 0.31, x: 0.81, ra: 0.39 };
  if (flares) { FRONT.x += 0.05; FRONT.w += 0.03; REAR.x += 0.05; REAR.w += 0.04; }
  for (const a of [FRONT, REAR]) {
    shell.cut(a.z, a.r, a.ra, J1, J4, 'hole');
    shell.kill((_i, j, c) => j < J1 && Math.abs(c[2] - a.z) < a.ra * 0.93 && c[0] > 0.42);
  }
  // station indices of the cut lines
  const iB = iz(-2.02), iC = iz(-0.62), iD = iz(0.76), iE = iz(1.98), iDeck = iz(-1.12), iRoofR = iz(-0.62), iRoofF = iz(0.02);
  const R = (i0: number, i1: number, j0: number, j1: number): Rect => ({ i0, i1, j0, j1 });
  const mesh = (g: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, shadow = true) => { const o = new THREE.Mesh(g, mat); o.castShadow = shadow; o.receiveShadow = true; parent.add(o); return o; };
  const node = (parent: THREE.Object3D, x = 0, y = 0, z = 0) => { const o = new THREE.Group(); o.position.set(x, y, z); parent.add(o); return o; };

  const sides = [node(body), node(body)]; sides[1].scale.x = -1;
  const wheels: WheelRef[] = [], nozzles: THREE.Object3D[] = [], wingtips: THREE.Object3D[] = [];

  // ---- static structure: inner tub (seen through every panel gap and open bay), underbody, sills
  const intake = R(iz(-0.9), iz(-0.64), J2 + 2, J3 + 4);
  const bay = R(iB, iDeck, J5, J6);
  const cabin = [R(iDeck, iD, J4 + 1, J6)];
  const all = R(0, NI - 1, 0, J6);
  mesh(shell.panel({ rects: [all], not: [...cabin, bay, intake], side: 'both', gap: 0, thick: 0, offset: -0.022 }), m.inner, body);
  rig.part(mesh(shell.panel({ rects: [R(iB, iE, 0, J1)], side: 'both', gap: 0.003, thick: 0.01 }), m.carbon, body), 'underbody', 'chassis', [0, -1, 0]);

  // ---- centre panels
  const P = (name: string, group: string, o: Parameters<Loft['panel']>[0], mat: THREE.Material, parent: THREE.Object3D = body, dir?: number[]) =>
    rig.part(mesh(shell.panel(o), mat, parent), name, group, dir);
  P('hood', 'body', { rects: [R(iD, iE, J5, J6)], side: 'both' }, m.paint);
  P('windshield', 'canopy', { rects: [R(iRoofF, iD, J5 + 1, J6)], side: 'both', thick: 0.006 }, m.glass);
  P('roof', 'canopy', { rects: [R(iRoofR, iRoofF, J5 + 1, J6)], side: 'both' }, m.graphite);
  P('rear screen', 'canopy', { rects: [R(iDeck, iRoofR, J5 + 1, J6)], side: 'both', thick: 0.006 }, m.glass);
  if (sh.scoop) { // roof scoop: a side profile that follows the roof line, extruded across, with a dark mouth
    const zf = 0.0, zr = -0.62, prof: [number, number][] = [];
    for (let k = 0; k <= 8; k++) { const z = zr + (zf - zr) * k / 8; prof.push([z, YTOP(z) - 0.03]); }
    prof.push([zf, YTOP(zf) + 0.115], [zf - 0.06, YTOP(zf) + 0.125], [-0.3, YTOP(-0.3) + 0.085], [zr + 0.05, YTOP(zr) + 0.012]);
    const s = new THREE.Shape(prof.map(([z, y]) => new THREE.Vector2(-z, y)));
    const g = prim(new THREE.ExtrudeGeometry(s, { depth: 0.44, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 4 }), T(-0.22, 0, 0, 0, Math.PI / 2, 0));
    const sc = node(body); mesh(creaseNormals(g, 0.5), m.paint, sc);
    mesh(prim(new THREE.BoxGeometry(0.4, 0.09, 0.012), T(0, YTOP(zf) + 0.055, zf + 0.008)), m.inner, sc, false);
    mesh(prim(new THREE.BoxGeometry(0.46, 0.008, 0.3), T(0, YTOP(-0.15) + 0.115, -0.17, -0.08)), m.accent, sc, false);
    rig.part(sc, 'roof scoop', 'canopy', [0, 1, 0]);
  }
  const lightBar = R(1, iz(-2.12), J4 - 3, J4 - 1);
  const tailGrp = node(body);
  mesh(shell.panel({ rects: [R(0, iB, J2, J6)], not: [lightBar], side: 'both', back: true }), m.paint, tailGrp);
  mesh(shell.panel({ rects: [R(0, iB, J1 - 2, J2)], side: 'both' }), m.carbon, tailGrp);
  mesh(shell.panel({ rects: [lightBar], side: 'both', gap: 0.002, thick: 0.004 }), m.tail, tailGrp, false);
  rig.part(tailGrp, 'tail fascia', 'body', [0, 0, -1]);

  { // fixed glass engine cover: the wedge of deck the two tail fins do not cover when they lie flat
    const a = shell.at(iB, J5), b = shell.at(iDeck, J5);
    P('engine cover', 'engine', { rects: [bay], side: 'both', offset: -0.014, thick: 0.006, keep: (i, j) => { const c = shell.pos(i, j); return c[2] > b.p.z - 0.12 - 0.66 * (1 - c[0] / a.p.x); } }, m.graphite, body, [0, 1, 0.2]);
  }

  // ---- nose: slides forward on two telescoping sleeves
  const noseGrp = node(body);
  const lamp = R(iz(2.0), iz(2.27), J4 - 4, J4 - 2), duct = R(iz(2.06), NI - 3, J1 + 1, J2 + 4);
  mesh(shell.panel({ rects: [R(iE, NI - 1, J1, J6)], not: [lamp, duct], side: 'both', back: true }), m.paint, noseGrp);
  mesh(shell.panel({ rects: [lamp], side: 'both', gap: 0.002, thick: 0.004 }), m.head, noseGrp, false);
  mesh(shell.panel({ rects: [duct], side: 'both', gap: 0.002, thick: 0.004, offset: -0.012 }), m.inner, noseGrp);
  mesh(shell.panel({ rects: [R(iE, NI - 1, 0, J1)], side: 'both', back: true }), m.carbon, noseGrp);
  { // splitter blade + intake slats
    const g: THREE.BufferGeometry[] = [];
    g.push(prim(rbox(1.1, 0.012, 0.13, 2, 0.005), T(0, 0.2, 2.3)));
    for (const sx of [-1, 1]) g.push(prim(new THREE.BoxGeometry(0.012, 0.05, 0.1), T(sx * 0.3, 0.225, 2.28)));
    mesh(merge(g), m.carbon, noseGrp);
  }
  const pitot = mesh(prim(new THREE.ConeGeometry(0.018, 0.5, 10), T(0, YBELT(Z1) - 0.02, Z1 - 0.18, Math.PI / 2)), m.alu, noseGrp);
  if (sh.splitter) { // deep splitter on two struts, end plates, and a dive plane on each nose corner
    const g: THREE.BufferGeometry[] = [prim(rbox(1.78, 0.022, 0.42, 2, 0.008), T(0, 0.155, 2.14))];
    for (const sx of [-1, 1]) {
      g.push(prim(new THREE.BoxGeometry(0.014, 0.09, 0.36), T(sx * 0.889, 0.19, 2.12)), prim(new THREE.BoxGeometry(0.02, 0.06, 0.03), T(sx * 0.35, 0.18, 2.28)));
      g.push(prim(rbox(0.24, 0.012, 0.15, 2, 0.005), T(sx * 0.9, 0.37, 1.96, 0, sx * 0.25, sx * -0.28)));
    }
    mesh(merge(g), m.carbon, noseGrp);
    mesh(prim(new THREE.BoxGeometry(1.5, 0.006, 0.02), T(0, 0.168, 2.34)), m.accent, noseGrp, false);
  }
  rig.part(noseGrp, 'nose cone', 'nose', [0, 0, 1]);
  if (sh.lamps) { // four spot lamps on a bar across the front of the bonnet
    const lp = node(body), cans: THREE.BufferGeometry[] = [], lens: THREE.BufferGeometry[] = [], y = YTOP(1.86) + 0.1, z = 1.86;
    for (const x of [-0.5, -0.17, 0.17, 0.5]) {
      cans.push(prim(latheX([[0.001, -0.06], [0.05, -0.055], [0.078, -0.02], [0.082, 0.03], [0.074, 0.035]], 20, 0.6), T(x, y, z, 0, -Math.PI / 2, 0)));
      cans.push(prim(new THREE.BoxGeometry(0.02, 0.07, 0.03), T(x, y - 0.075, z - 0.02)));
      lens.push(prim(new THREE.CircleGeometry(0.07, 20), T(x, y, z + 0.033)));
    }
    cans.push(prim(new THREE.CylinderGeometry(0.014, 0.014, 1.2, 8), T(0, y - 0.105, z - 0.02, 0, 0, Math.PI / 2)));
    for (const sx of [-1, 1]) cans.push(prim(new THREE.BoxGeometry(0.03, 0.05, 0.12), T(sx * 0.58, y - 0.115, z - 0.06)));
    mesh(merge(cans), m.carbon, lp); mesh(merge(lens), m.head, lp, false);
    rig.part(lp, 'spot lamps', 'body', [0, 0.4, 1]);
  }
  const sleeve = (k: number) => {
    const sc = 1 - 0.018 * k, sec = sampleSection(ctrl(1.98), SEG), yc = YBELT(1.98);
    const l = new Loft(8, J6 + 1, [0, 1, 2, 3, 4, 5, 6, 7].map(i => 1.775 + i * 0.03), (i, j) => [sec[j][0] * sc, yc + (sec[j][1] - yc) * sc, 1.775 + i * 0.03]);
    const g = node(body);
    mesh(l.panel({ rects: [R(0, 7, 0, J6)], side: 'both', gap: 0, thick: 0.01 }), m.paint, g);
    mesh(l.panel({ rects: [R(5, 6, J1, J6)], side: 'both', gap: 0, thick: 0, offset: 0.002 }), m.energy, g, false);
    return rig.part(g, `nose sleeve ${k}`, 'nose', [0, 0.35 * k, 1]);
  };
  const sleeveA = sleeve(1), sleeveB = sleeve(2);
  rig.move(sleeveA, 0.5, 0.66, { p: [0, 0, 0.208] }, E.out).move(sleeveB, 0.5, 0.76, { p: [0, 0, 0.416] }, E.soft)
    .move(noseGrp, 0.5, 0.76, { p: [0, 0, 0.416] }, E.soft).move(pitot, 0.76, 0.88, { p: [0, 0, 0.3] }, E.out);

  // ---- engine bay (revealed when the tail fins lift) + cabin interior
  {
    const g: THREE.BufferGeometry[] = [], h: THREE.BufferGeometry[] = [];
    for (const sx of [-1, 1]) {
      const prof: [number, number][] = [[0.1, -1.1], [0.15, -1.02], [0.165, -0.7], [0.15, -0.55], [0.17, -0.4], [0.17, 0.0], [0.13, 0.08]];
      g.push(prim(latheX(prof, 28, 0.5), T(sx * 0.36, 0.585, -1.08, 0, -Math.PI / 2, 0)));
      for (let k = 0; k < 7; k++) h.push(prim(new THREE.TorusGeometry(0.172, 0.008, 6, 28), T(sx * 0.36, 0.585, -1.2 - k * 0.11)));
      h.push(prim(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 8), T(sx * 0.14, 0.72, -1.6, Math.PI / 2, 0, sx * 0.1)));
    }
    g.push(prim(rbox(1.2, 0.03, 1.05, 2, 0.01), T(0, 0.42, -1.58)));
    h.push(prim(new THREE.BoxGeometry(0.9, 0.025, 0.04), T(0, 0.8, -1.3, 0, 0.5, 0)), prim(new THREE.BoxGeometry(0.9, 0.025, 0.04), T(0, 0.8, -1.3, 0, -0.5, 0)));
    rig.part(mesh(merge(g), m.steel, body), 'turbine casings', 'engine', [0, 0.6, -0.2]);
    mesh(merge(h), m.titan, body);
    const cab: THREE.BufferGeometry[] = [], trim: THREE.BufferGeometry[] = [];
    for (const sx of [-1, 1]) {
      cab.push(prim(rbox(0.46, 0.12, 0.5, 3, 0.05), T(sx * 0.36, 0.34, -0.12)));
      cab.push(prim(rbox(0.44, 0.62, 0.12, 3, 0.05), T(sx * 0.36, 0.63, -0.4, -0.28)));
      cab.push(prim(rbox(0.24, 0.16, 0.09, 3, 0.04), T(sx * 0.36, 0.98, -0.5, -0.2)));
      trim.push(prim(new THREE.BoxGeometry(0.05, 0.5, 0.012), T(sx * 0.36, 0.64, -0.335, -0.28)));
    }
    cab.push(prim(rbox(1.5, 0.2, 0.34, 3, 0.06), T(0, 0.72, 0.62, 0.3)));
    cab.push(prim(rbox(0.22, 0.3, 1.0, 3, 0.04), T(0, 0.36, 0.1)));
    cab.push(prim(rbox(1.6, 0.04, 1.5, 2, 0.01), T(0, 0.2, 0.05)));
    trim.push(prim(new THREE.TorusGeometry(0.16, 0.016, 8, 28), T(0.36, 0.78, 0.4, -0.35)));
    trim.push(prim(new THREE.BoxGeometry(0.34, 0.11, 0.01), T(0.36, 0.86, 0.5, -0.5)));
    mesh(merge(cab), m.seat, body, false); mesh(merge(trim), m.accent, body, false);
  }

  // ---------------------------------------------------------------- one side (built twice; the right is a mirror group)
  sides.forEach((S, si) => {
    const tag = si === 0 ? 'L' : 'R';
    const SP = (name: string, group: string, o: Parameters<Loft['panel']>[0], mat: THREE.Material, parent: THREE.Object3D = S, dir?: number[]) => rig.part(mesh(shell.panel(o), mat, parent), `${name} ${tag}`, group, dir);
    // fixed skin
    SP('front fender', 'body', { rects: [R(iD, iE, J2, J5)] }, m.paint);
    SP('front rocker', 'chassis', { rects: [R(iD, iE, J1, J2)] }, m.carbon);
    SP('sill', 'chassis', { rects: [R(iC, iD, J1, J2)] }, m.carbon);
    SP('rear quarter', 'body', { rects: [R(iB, iC, J2, J4 + 1), R(iB, iDeck, J4 + 1, J5)], not: [intake] }, m.paint);
    SP('rear rocker', 'chassis', { rects: [R(iB, iC, J1, J2)] }, m.carbon);
    SP('roof rail', 'canopy', { rects: [R(iDeck, iD, J5 - 1, J5 + 1)] }, m.graphite);
    SP('quarter glass', 'canopy', { rects: [R(iDeck, iC, J4 + 1, J5 - 1)], thick: 0.006 }, m.glass);
    // door + glass + mirror + canard
    const door = node(S);
    mesh(shell.panel({ rects: [R(iC, iD, J2, J4 + 1)] }), m.paint, door);
    mesh(shell.panel({ rects: [R(iC, iD, J4 + 1, J5 - 1)], thick: 0.006 }), m.glass, door);
    rig.part(door, `door ${tag}`, 'body', [1, 0.1, 0]);
    { const a = shell.sideAt(0.6, 0.84, J3, J5);
      const mir = node(door, a.p.x, a.p.y, a.p.z);
      mesh(merge([prim(new THREE.SphereGeometry(0.075, 14, 10), T(0.13, 0.03, -0.02, 0, 0, 0, 0.75, 0.6, 1.25)), prim(new THREE.BoxGeometry(0.14, 0.014, 0.05), T(0.05, 0.0, 0))]), m.graphite, mir);
      rig.part(mir, `mirror ${tag}`, 'body', [1, 0.3, 0.2]); rig.move(mir, 0.3, 0.44, { r: [0, 1.25, 0] }, E.snap); }
    if (!clean) { const a = shell.sideAt(0.5, 0.6, J2, J4);
      const blade = node(door, a.p.x - 0.56, 0.6, 0.74);
      mesh(wingGeo({ span: 0.56, c0: 0.46, c1: 0.2, sweep: 0.22, tc: 0.06, zLE: 0 }), m.graphite, blade);
      mesh(prim(new THREE.BoxGeometry(0.5, 0.004, 0.02), T(0.27, 0.0145, -0.2, 0, -0.3, 0)), m.accent, blade, false);
      mesh(prim(new THREE.BoxGeometry(0.012, 0.05, 0.5), T(a.p.x + 0.001, 0.6, 0.5)), m.inner, door, false);
      rig.part(blade, `canard ${tag}`, 'flight', [1, 0.1, 0.3]); rig.move(blade, 0.64, 0.84, { p: [0.55, 0, 0], r: [0, 0, -0.06] }, E.snap); }
    // side intake flap (hinged at its front edge)
    { const zh = shell.zs[intake.i1], a = shell.sideAt(zh, 0.5, J2, J4);
      const hinge = node(S, a.p.x, 0, zh);
      const flap = mesh(shell.panel({ rects: [intake], back: true }), m.paint, hinge); flap.position.set(-a.p.x, 0, -zh);
      { const sl = []; for (let k = 0; k < 3; k++) sl.push(prim(new THREE.BoxGeometry(0.006, 0.2, 0.016), T(0.004, 0.5, -0.07 - k * 0.06))); mesh(merge(sl), m.inner, hinge, false); }
      mesh(prim(new THREE.BoxGeometry(0.02, 0.26, 0.24), T(a.p.x - 0.07, 0.5, zh - 0.13)), m.energy, S, false);
      rig.part(hinge, `intake flap ${tag}`, 'engine', [1, 0, -0.2]); rig.move(hinge, 0.02, 0.14, { r: [0, -0.5, 0] }, E.snap); }

    // wheels: retract like landing gear (swing about a longitudinal pivot), then a hinged door closes the arch
    for (const a of [FRONT, REAR]) {
      const front = a === FRONT, w0 = front ? 0.06 : 0.1;
      const susp = node(S, 0, 0, 0);
      const gear = node(susp, a.x - 0.18, a.r - 0.075 - ride, a.z); // ride height: the body rises, the wheels stay on the ground
      if (flares) { // bolt-on arch flare: a lip that steps out from the skin round the arch and covers the wider tyre
        const xi = front ? 0.885 : 0.915, xo = a.x + a.w / 2 + 0.03, ra = a.ra;
        const pr = [[ra + 0.105, xi], [ra + 0.07, xo - 0.035], [ra + 0.035, xo - 0.004], [ra + 0.004, xo], [ra - 0.004, xo - 0.012], [ra - 0.004, xi + 0.02]].map(([r, x]) => new THREE.Vector2(r, x));
        mesh(prim(new THREE.LatheGeometry(pr, 30, Math.PI * 1.5 - 1.78, 3.56), T(0, a.r, a.z, 0, 0, -Math.PI / 2)), m.graphite, S);
      }
      const steer = node(gear, 0.18, 0.075, 0);
      const wh = buildWheel(m, a.r, a.w); steer.add(wh.spin, wh.fixed);
      wh.spin.traverse(o => { o.castShadow = true; });
      mesh(merge([prim(new THREE.BoxGeometry(0.34, 0.03, 0.07), T(-0.02, 0.0, 0.12, 0, 0.3, 0.1)), prim(new THREE.BoxGeometry(0.34, 0.03, 0.07), T(-0.02, 0.0, -0.12, 0, -0.3, 0.1)),
        prim(new THREE.BoxGeometry(0.3, 0.025, 0.05), T(-0.02, 0.21, 0, 0, 0, -0.1)), prim(new THREE.CylinderGeometry(0.035, 0.035, 0.1, 12), T(0, 0, 0, Math.PI / 2))]), m.steel, gear);
      const strutTop = node(S, a.x - 0.36, a.r + 0.3, a.z), strutBot = node(gear, 0.06, 0.06, 0);
      rig.links.push(new Link(root, strutTop, strutBot, m.accent, m.alu, 0.2, 0.34, 0.022));
      rig.part(gear, `${front ? 'front' : 'rear'} wheel ${tag}`, 'gear', [1, -0.25, front ? 0.35 : -0.35]);
      rig.mode('jet', 'boat').move(gear, w0, w0 + 0.2, { r: [0, 0, Math.PI / 2] }, E.io); // the gear comes up for the jet and for the boat
      wheels.push({ susp, steer, spin: wh.spin, front, x: (si === 0 ? 1 : -1) * a.x, z: a.z, r: a.r });
      // arch door: the exact piece of skin that fills the arch, hinged along the arch crown
      const plug = raw.clone(); plug.cut(a.z, a.r, a.ra - 0.006, J1, J4, 'plug');
      const crest = shell.sideAt(a.z, a.r + a.ra - 0.012, J2, J4 + 2);
      const hinge = node(S, crest.p.x - 0.012, crest.p.y, a.z);
      const dm = mesh(plug.panel({ rects: [R(iz(a.z - a.ra) - 1, iz(a.z + a.ra) + 1, front ? J1 + 4 : J1, J4)], gap: 0, thick: 0.012, back: true }), m.paint, hinge); dm.position.set(-hinge.position.x, -hinge.position.y, -a.z);
      mesh(prim(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 8), T(0, 0, 0, Math.PI / 2)), m.alu, hinge);
      hinge.rotation.z = -1.5;
      if (front) { hinge.rotation.x = 0.24; hinge.position.y -= 0.025; } // stowed under the falling hood line
      rig.part(hinge, `${front ? 'front' : 'rear'} gear door ${tag}`, 'gear', [1, 0.5, front ? 0.2 : -0.2]);
      rig.move(hinge, w0 + 0.17, w0 + 0.31, front ? { r: [-0.24, 0, 1.5], p: [0, 0.025, 0] } : { r: [0, 0, 1.5] }, E.snap);
      rig.mode('jet');
    }

    // swing wing: stowed fore-aft under the floor, pivots out, then the outer panel telescopes and the tip folds up
    if (!clean) { const pivot = node(S, 0.5, 0.116, -0.82); pivot.rotation.y = -Math.PI / 2;
      mesh(wingGeo({ span: 1.55, c0: 0.8, c1: 0.64, sweep: 0.18, tc: 0.07, zLE: 0.4, sections: 8 }), m.graphite, pivot);
      mesh(merge([prim(new THREE.CylinderGeometry(0.17, 0.17, 0.02, 28), T(0, 0.034, 0)), prim(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 14), T(0, 0.05, 0))]), m.alu, pivot);
      mesh(merge([prim(new THREE.BoxGeometry(1.2, 0.004, 0.02), T(0.85, 0.031, -0.2, 0, -0.02, 0)), prim(new THREE.BoxGeometry(0.02, 0.004, 0.5), T(1.52, 0.022, 0.0))]), m.accent, pivot, false);
      const outer = node(pivot, 0.28, 0, 0);
      mesh(wingGeo({ span: 1.25, c0: 0.56, c1: 0.3, sweep: 0.22, tc: 0.058, zLE: 0.215, sections: 8 }), m.paint, outer);
      mesh(prim(new THREE.BoxGeometry(0.9, 0.003, 0.05), T(0.7, 0.0165, -0.12, 0, -0.1, 0)), m.accent, outer, false);
      const tip = node(outer, 1.25, 0, -0.005);
      mesh(wingGeo({ span: 0.3, c0: 0.3, c1: 0.11, sweep: 0.16, tc: 0.058, zLE: 0, sections: 3 }), m.accent, tip);
      mesh(prim(new THREE.SphereGeometry(0.018, 8, 6), T(0.02, 0, -0.02)), si === 0 ? m.navL : m.navR, tip, false);
      const tipRef = node(tip, 0.28, 0, -0.2); wingtips.push(tipRef);
      rig.part(pivot, `wing ${tag}`, 'flight', [1, -0.5, 0]);
      rig.part(outer, `outer wing ${tag}`, 'flight', [1, 0, 0]);
      rig.move(pivot, 0.3, 0.62, { r: [0, Math.PI / 2 + 0.2, 0.045] }, E.ioBack);
      rig.move(pivot, 0.3, 0.5, { p: [0, 0.03, 0] }, E.io);
      rig.move(outer, 0.56, 0.8, { p: [1.17, 0, 0] }, E.soft);
      rig.move(tip, 0.8, 0.92, { r: [0, 0, 1.2] }, E.snap); }

    // tail fin: lies flat as half of the engine cover, hinges up to a canted stabiliser
    { const a = shell.at(iB, J5), b = shell.at(iDeck, J5);
      const hinge = node(S, a.p.x - 0.01, a.p.y + 0.012, a.p.z + 0.02);
      hinge.rotation.x = -Math.atan2(b.p.y - a.p.y, b.p.z - a.p.z); hinge.rotation.order = 'XYZ';
      const fin = node(hinge); fin.rotation.z = -0.05;
      const span = a.p.x - 0.022, L = b.p.z - a.p.z - 0.03;
      const g = wingGeo({ span, c0: L, c1: 0.36, sweep: 0.68, tc: 0.035, tc1: 0.05, zLE: L, camber: 0, sections: 6 });
      const fm = mesh(g, m.paint, fin); fm.rotation.z = Math.PI;
      const lou: THREE.BufferGeometry[] = []; for (let k = 0; k < 5; k++) lou.push(prim(new THREE.BoxGeometry(span * (0.72 - k * 0.1), 0.006, 0.03), T(-span * 0.42, 0.02, L * 0.3 + k * 0.1, 0.5, 0, 0)));
      mesh(merge(lou), m.carbon, fin);
      mesh(prim(new THREE.BoxGeometry(0.012, 0.004, 0.34), T(-span + 0.03, 0.012, 0.06)), m.accent, fin, false);
      mesh(prim(new THREE.CylinderGeometry(0.014, 0.014, L, 8), T(0, 0, L / 2, Math.PI / 2)), m.alu, hinge);
      const anchorA = node(S, 0.5, 0.6, -1.62), anchorB = node(fin, -0.26, -0.01, L * 0.5);
      rig.links.push(new Link(root, anchorA, anchorB, m.steel, m.alu, 0.22, 0.4));
      rig.part(fin, `tail fin ${tag}`, 'flight', [0.5, 1, -0.2]);
      rig.move(fin, 0.56, 0.84, { r: [0, 0, -1.9] }, E.snap); }

    // rear wing half: flips over on its swan-neck arm to become a tailplane
    if (wingType === 2) { // tall wing: wider, deeper blade on a long upright, with an end plate and a gurney strip
      const pivot = node(S, 0.65, 0.8, -2.19);
      mesh(wingGeo({ span: 0.8, c0: 0.36, c1: 0.34, sweep: 0.02, tc: 0.11, zLE: 0.18, camber: -0.025, sections: 3 }), m.graphite, pivot).position.set(-0.65, 0.46, -0.04);
      mesh(merge([prim(rbox(0.03, 0.5, 0.17, 2, 0.01), T(-0.2, 0.22, -0.03, 0, 0, 0.12)), prim(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 12), T(-0.17, 0, -0.03, 0, 0, Math.PI / 2))]), m.alu, pivot);
      mesh(prim(rbox(0.014, 0.22, 0.46, 2, 0.006), T(0.157, 0.44, -0.06)), m.graphite, pivot);
      mesh(prim(new THREE.BoxGeometry(0.8, 0.026, 0.012), T(-0.25, 0.488, -0.215)), m.accent, pivot, false);
      rig.part(pivot, `tailplane ${tag}`, 'flight', [0.6, 0.7, -0.8]);
    } else if (wingType === 3) { // ducktail lip: a short kicked-up blade on the deck edge, in body colour
      const lip = node(S, 0, YTOP(-2.05) + 0.012, -2.0); lip.rotation.x = 0.4;
      mesh(wingGeo({ span: 0.78, c0: 0.36, c1: 0.32, sweep: 0.04, tc: 0.15, zLE: 0, dihedral: -0.085, camber: -0.035, sections: 4 }), m.paint, lip);
      mesh(prim(new THREE.BoxGeometry(0.74, 0.006, 0.024), T(0.39, 0.016 - 0.39 * 0.085, -0.33, 0, 0, -0.085)), m.accent, lip, false);
      rig.part(lip, `rear lip ${tag}`, 'body', [0.3, 0.6, -0.8]);
    } else if (wingType === 1) { const pivot = node(S, 0.65, 0.8, -2.19);
      const blade = mesh(wingGeo({ span: 0.7, c0: 0.3, c1: 0.27, sweep: 0.02, tc: 0.1, zLE: 0.15, camber: -0.02, sections: 3 }), m.carbon, pivot); blade.position.set(-0.65, 0.2, 0);
      mesh(merge([prim(new THREE.BoxGeometry(0.03, 0.2, 0.2), T(-0.12, 0.1, 0, 0, 0, 0.5)), prim(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 12), T(0, 0, 0, Math.PI / 2))]), m.alu, pivot);
      mesh(prim(new THREE.BoxGeometry(0.03, 0.035, 0.31), T(0.035, 0.2, 0)), m.accent, pivot, false);
      rig.part(pivot, `tailplane ${tag}`, 'flight', [0.6, 0.7, -0.8]);
      rig.move(pivot, 0.4, 0.62, { r: [0, 0, -Math.PI] }, E.ioBack); }

    // engine nozzle: slides aft, petals open, core lights
    { const nz = node(S, 0.36, 0.585, -2.2);
      mesh(prim(latheX([[0.118, 0.3], [0.15, 0.26], [0.158, 0.0], [0.15, -0.12], [0.138, -0.12], [0.14, 0.0], [0.12, 0.24]], 32, 0.6), T(0, 0, 0, 0, -Math.PI / 2, 0)), m.titan, nz);
      mesh(prim(new THREE.ConeGeometry(0.07, 0.2, 16), T(0, 0, 0.1, -Math.PI / 2)), m.steel, nz, false);
      mesh(prim(new THREE.CircleGeometry(0.135, 24), T(0, 0, 0.06, 0, Math.PI, 0)), m.burner, nz, false);
      for (let k = 0; k < 14; k++) {
        const ring = node(nz, 0, 0, -0.115); ring.rotation.z = k / 14 * Math.PI * 2;
        const h = node(ring, 0, 0.144, 0); h.rotation.x = -0.24;
        mesh(prim(new THREE.BoxGeometry(0.062, 0.006, 0.17), T(0, 0, -0.085)), m.titan, h);
        rig.mode('jet').move(h, 0.86, 0.98, { r: [0.2, 0, 0] }, E.snap);
        rig.mode('boat').move(h, 0.82, 0.96, { r: [-0.22, 0, 0] }, E.snap); // waterjet: petals close to a tight convergent nozzle
      }
      const ref = node(nz, 0, 0, -0.27); nozzles.push(ref);
      rig.part(nz, `nozzle ${tag}`, 'engine', [0.2, 0, -1]);
      rig.mode('jet', 'boat').move(nz, 0.0, 0.16, { p: [0, 0, -0.26] }, E.soft);
      rig.mode('boat').move(nz, 0.8, 0.95, { r: [-0.16, 0, 0] }, E.io); rig.mode('jet'); }
  });

  // ---------------------------------------------------------------- boat hull: the belly opens into a V
  // Stowed, everything lies flat under the floor in three thin layers. Deployed: two hull leaves hinge down
  // 22 degrees about the chine line, a keel beam drops into the gap between them, chine flats flip outward
  // to reach the body sides (closing the wheel wells from below), two bow cheeks swing up under the nose,
  // a stem post rises to join them, and a transom gate closes the stern.
  if (!clean) {
  rig.mode('boat');
  const HX = 0.58, HY = 0.082, DEAD = 0.38, LEAF_W = 0.568, ZS = -1.9, ZF = 1.8, ZTIP = 2.15, FLAP_W = 0.31, FLARE = 0.055;
  const keelEdge = { x: HX - LEAF_W * Math.cos(DEAD), y: HY - LEAF_W * Math.sin(DEAD) };
  sides.forEach((S, si) => {
    const tag = si === 0 ? 'L' : 'R';
    // hangers on the body (clear of the path the wing sweeps) + the leaf itself
    mesh(merge([-1.95, -1.45, 1.3, 1.75].map(z => prim(new THREE.BoxGeometry(0.03, 0.075, 0.09), T(HX + 0.012, HY + 0.034, z)))), m.alu, S);
    const leaf = node(S, HX, HY, 0);
    mesh(plate([[0, ZS], [0, ZF], [-LEAF_W, ZTIP], [-LEAF_W, ZS]], 0.008), m.carbon, leaf);
    mesh(merge([...[-0.42, -0.52].map(x => prim(new THREE.BoxGeometry(0.014, 0.012, 3.1), T(x, -0.009, -0.3, 0, 0, Math.PI / 4))),
      ...[-1.95, -1.45, 1.3, 1.75].map(z => prim(new THREE.CylinderGeometry(0.011, 0.011, 0.12, 8), T(0, 0.004, z, Math.PI / 2)))]), m.alu, leaf);
    rig.part(leaf, `hull leaf ${tag}`, 'hull', [0.25, -1, 0]);
    rig.move(leaf, 0.28, 0.5, { r: [0, 0, DEAD] }, E.io);
    { const top = node(S, 0.25, 0.32, 0), bot = node(leaf, -0.33, 0.004, 0);
      for (const z of [-1.3, 1.5]) { const a = node(top, 0, 0, z), b = node(bot, 0, 0, z); rig.links.push(new Link(root, a, b, m.steel, m.alu, 0.22, 0.14, 0.014)); } }
    // chine flat: stowed folded under the leaf, flips outward about the chine hinge
    const flap = node(leaf, 0, -0.012, 0);
    mesh(plate([[0, ZS], [0, ZF], [-FLAP_W, ZF], [-FLAP_W, ZS]], 0.008), m.paint, flap);
    mesh(prim(new THREE.BoxGeometry(0.018, 0.004, ZF - ZS - 0.3), T(-FLAP_W + 0.035, -0.0055, (ZS + ZF) / 2)), m.accent, flap, false);
    rig.part(flap, `chine flat ${tag}`, 'hull', [1, -0.6, 0]);
    rig.move(flap, 0.48, 0.72, { r: [0, 0, Math.PI + FLARE] }, E.io);
    // bow cheek: authored in its deployed position, then folded back under the leaf about the leaf's diagonal front edge
    { const Zax = new THREE.Vector3(0, 0, 1), toLeaf = (x: number, y: number, z: number) => new THREE.Vector3(x - HX, y - HY, z).applyAxisAngle(Zax, -DEAD);
      const A = new THREE.Vector3(0, 0, ZF), B = new THREE.Vector3(-LEAF_W, 0, ZTIP), C = toLeaf(0.016, 0.2, 2.44), D = toLeaf(0.71, 0.2, 1.98);
      const zq = B.clone().sub(A).normalize(), yq = new THREE.Vector3(0, 1, 0), xq = yq.clone().cross(zq), L = B.distanceTo(A);
      const K = node(leaf, A.x, A.y, A.z); K.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xq, yq, zq));
      const loc = (P: THREE.Vector3) => { const d = P.clone().sub(A); return [d.dot(xq), d.dot(yq), d.dot(zq)]; };
      const c = loc(C), d = loc(D), alpha = Math.atan2(c[1], c[0]), rad = (q: number[]) => q[0] * Math.cos(alpha) + q[1] * Math.sin(alpha);
      const cheek = node(K);
      const cm = mesh(plate([[0, 0], [0, L], [-rad(c), c[2]], [-rad(d), d[2]]], 0.008), m.paint, cheek); cm.position.y = -0.025 - si * 0.011;
      rig.part(cheek, `bow cheek ${tag}`, 'hull', [0.2, -0.5, 1]);
      rig.move(cheek, 0.56, 0.82, { r: [0, 0, Math.PI + alpha] }, E.io); }
  });
  { // keel beam + stem post
    const keel = node(body, 0, 0.115, 0);
    mesh(merge([prim(rbox(0.1, 0.04, ZTIP - ZS, 2, 0.012), T(0, 0, (ZTIP + ZS) / 2)), prim(new THREE.BoxGeometry(0.02, 0.03, ZTIP - ZS - 0.5), T(0, -0.028, (ZTIP + ZS) / 2 - 0.2))]), m.carbon, keel);
    rig.part(keel, 'keel beam', 'hull', [0, -1, 0]);
    rig.move(keel, 0.44, 0.62, { p: [0, keelEdge.y - 0.115, 0] }, E.soft);
    for (const z of [-1.35, 0.2, 1.6]) rig.links.push(new Link(root, node(body, 0, 0.33, z), node(keel, 0, 0.02, z), m.steel, m.alu, 0.19, 0.2, 0.014));
    const stem = node(keel, 0, 0.022, ZTIP);
    const sdy = 0.2 - (keelEdge.y + 0.022), sdz = 2.44 - ZTIP, sLen = Math.hypot(sdy, sdz), sAng = Math.PI - Math.asin(sdy / sLen);
    mesh(merge([prim(rbox(0.05, 0.012, sLen, 2, 0.005), T(0, 0.006, -sLen / 2)), prim(new THREE.CylinderGeometry(0.014, 0.014, 0.09, 10), T(0, 0.004, 0, 0, 0, Math.PI / 2))]), m.alu, stem);
    rig.part(stem, 'stem post', 'hull', [0, -0.3, 1]);
    rig.move(stem, 0.6, 0.82, { r: [-(2 * Math.PI - sAng), 0, 0] }, E.io); // swings down and forward, never through the nose
    // transom gate: lies under the diffuser, hinges down to close the stern of the V
    const GY = YB(ZS - 0.02) - 0.014, gSlope = Math.atan2(YB(ZS - 0.02) - YB(ZS + 0.33), 0.35), dep = (y: number) => (GY - y) / 0.995;
    const gate = node(body, 0, GY, ZS - 0.02); gate.rotation.x = gSlope;
    const chine = { x: HX + FLAP_W * Math.cos(DEAD + FLARE), y: HY - 0.012 + FLAP_W * Math.sin(DEAD + FLARE) };
    const half: [number, number][] = [[chine.x - 0.05, 0], [chine.x, 0.012], [chine.x, dep(chine.y)], [HX, dep(HY)], [keelEdge.x, dep(keelEdge.y)], [0, dep(keelEdge.y - 0.02)]];
    mesh(plate([...half, ...half.slice(0, -1).reverse().map(([x, z]) => [-x, z] as [number, number])], 0.01), m.paint, gate);
    mesh(merge([prim(new THREE.CylinderGeometry(0.012, 0.012, 1.5, 8), T(0, 0.004, 0, 0, 0, Math.PI / 2)), prim(new THREE.BoxGeometry(0.5, 0.004, 0.02), T(0, -0.007, 0.1))]), m.alu, gate);
    rig.part(gate, 'transom gate', 'hull', [0, -0.4, -1]);
    rig.move(gate, 0.58, 0.8, { r: [1.47 - gSlope, 0, 0] }, E.snap);
  }
  }
  rig.mode('jet');

  // ---- glow + stats
  const glow = { burner: 0, energy: 0, lights: 1 };
  const applyGlow = () => {
    m.burner.emissiveIntensity = glow.burner * 9; m.energy.emissiveIntensity = glow.energy * 5;
    m.accent.emissiveIntensity = 0.25 + glow.energy * 2.2; m.navL.emissiveIntensity = m.navR.emissiveIntensity = glow.burner > 0.05 ? 6 : 0;
    m.head.emissiveIntensity = 5 * glow.lights; m.tail.emissiveIntensity = 4 * glow.lights;
  };
  let meshes = 0, tris = 0;
  root.traverse(o => { const me = o as THREE.Mesh; if (me.isMesh) { meshes++; tris += me.geometry.attributes.position.count / 3; } });
  rig.pose(0);
  return { root, body, rig, wheels, nozzles, wingtips, glow, applyGlow, stats: { parts: rig.parts.length + 28, meshes, tris: Math.round(tris), tracks: rig.tracks.length } };
}
export { creaseNormals };
