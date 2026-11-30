// Jet: single-seat twin-engine light fighter layout. Chined forebody, bubble canopy, side intakes, cropped delta wing,
// twin canted fins, all-moving tailplanes. Shown clean (gear up): it only exists in the air.
// Axes as the car: +z forward (nose), +y up.
import * as THREE from 'three/webgpu';
import { Loft, spline, prim, merge, T, wingGeo, plate, rbox, type WingSpec } from './geom';
import type { Mats } from './vehicle';
import { collectPieces } from './assemble';
import { type Craft, type Shape, R, mesh, node, range, buildNozzle, countTris, beam } from './craft';

const Z0 = -3.3, Z1 = 4.3, NJ = 25;
const W = spline([[Z0, 0.74], [-2.4, 0.86], [-0.5, 0.9], [0.7, 0.78], [1.5, 0.5], [2.4, 0.4], [3.3, 0.25], [4.0, 0.09], [Z1, 0.012]]);
const YB = spline([[Z0, 0.4], [-2, 0.3], [0.5, 0.26], [1.8, 0.3], [3.0, 0.44], [4.0, 0.6], [Z1, 0.665]]);
const YT = spline([[Z0, 0.9], [-2, 1.0], [-0.4, 1.1], [0.7, 1.16], [1.5, 1.06], [2.6, 0.96], [3.5, 0.85], [4.0, 0.74], [Z1, 0.69]]);
const SQ = spline([[Z0, 3.4], [0.5, 3.2], [1.6, 2.5], [3.0, 2.2], [Z1, 2.0]]);

/** where a point on one planform lands on another: same fraction of span, same fraction of local chord */
function onWing(a: WingSpec, b: WingSpec, x: number, z: number): [number, number] {
  const t = x / a.span, za = (a.zLE ?? 0) - a.sweep * t, ca = a.c0 + (a.c1 - a.c0) * t, u = (za - z) / ca;
  return [t * b.span, (b.zLE ?? 0) - b.sweep * t - u * (b.c0 + (b.c1 - b.c0) * t)];
}

/**
 * Shape options of the jet (missing = stock):
 *   span    wing span, 1 = stock (0.85 .. 1.25)          sweep   leading-edge sweep, 1 = stock (0.7 .. 1.35); more sweep, smaller tip chord
 *   fins    2 twin canted fins (stock), 1 one tall fin on the spine
 *   canards 1: small foreplanes on the intakes
 *   nose    length of the radome and forebody ahead of the canopy, 1 = stock (up to 1.4)
 *   stores  0 clean (stock), 1 drop tanks on pylons under the wings, 2 pods on the wing tips in place of the rails
 */
export function buildJet(m: Mats, shape: Shape = {}): Craft {
  const sp = shape.span ?? 1, sw = shape.sweep ?? 1, fins = shape.fins ?? 2, canards = !!shape.canards, nose = shape.nose ?? 1, stores = shape.stores ?? 0;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const zs = [...range(Z0, 3.5, 0.1), ...range(3.55, Z1, 0.05)], NZ = 3.0, warp = (z: number) => z <= NZ ? z : NZ + (z - NZ) * nose;
  const fus = new Loft(zs.length, NJ, zs, (i, j) => {
    const z = zs[i], a = -Math.PI / 2 + Math.PI * j / (NJ - 1), n = 2 / SQ(z), w = W(z), yb = YB(z), yt = YT(z), yc = (yb + yt) / 2 - 0.04 * (yt - yb), s = Math.sin(a), c = Math.cos(a);
    return [j === 0 || j === NJ - 1 ? 0 : w * Math.pow(Math.abs(c), n), s < 0 ? yc - (yc - yb) * Math.pow(-s, n) : yc + (yt - yc) * Math.pow(s, n), warp(z)];
  });
  const iz = (z: number) => fus.iAt(z), NI = fus.ni;
  const sides = [node(body), node(body)]; sides[1].scale.x = -1;

  // ---- fuselage skin in zones, each with belly, two sides and spine
  const cuts = [0, iz(-2.2), iz(-0.8), iz(0.8), iz(2.0), iz(3.3), NI - 1], names = ['tail', 'aft', 'centre', 'cockpit', 'forward', 'radome'];
  for (let k = 0; k < 6; k++) {
    const a = cuts[k], b = cuts[k + 1], tag = names[k];
    if (k === 5) { mesh(fus.panel({ rects: [R(a, b, 0, NJ - 1)], side: 'both', back: true }), m.graphite, body, 'radome'); continue; }
    mesh(fus.panel({ rects: [R(a, b, 0, 7)], side: 'both', back: true }), m.paint, body, `belly ${tag}`);
    sides.forEach((S, si) => mesh(fus.panel({ rects: [R(a, b, 7, 17)], back: true }), m.paint, S, `side ${tag} ${si}`));
    mesh(fus.panel({ rects: [R(a, b, 17, NJ - 1)], side: 'both', back: true }), k === 3 ? m.graphite : m.paint, body, `spine ${tag}`);
  }
  mesh(prim(rbox(1.36, 0.42, 0.06, 3, 0.02), T(0, 0.66, Z0 + 0.06)), m.inner, body, 'aft bulkhead');
  mesh(prim(new THREE.ConeGeometry(0.014, 0.5, 8), T(0, 0.68, warp(Z1) + 0.2, Math.PI / 2)), m.alu, body, 'pitot');
  { // panel accents: a stripe along the spine and the national-marking-free livery band on the forebody
    const g = [prim(new THREE.BoxGeometry(0.1, 0.004, 2.2), T(0, YT(-1.3) + 0.012, -1.4, -0.07))];
    mesh(merge(g), m.accent, body, 'spine stripe', false); }

  // ---- canopy: windscreen + main bubble on a bow frame, cockpit tub, seat and pilot beneath
  const CZ0 = 1.0, CZ1 = 3.02, HC = spline([[CZ0, 0.02], [1.5, 0.3], [2.05, 0.4], [2.6, 0.3], [CZ1, 0.02]]), WC = spline([[CZ0, 0.06], [1.5, 0.3], [2.05, 0.35], [2.6, 0.28], [CZ1, 0.05]]);
  const czs = range(CZ0, CZ1, 0.0505), CJ = 11;
  const can = new Loft(czs.length, CJ, czs, (i, j) => { const z = czs[i], a = Math.PI / 2 * j / (CJ - 1), by = YT(z) - 0.06; return [j === CJ - 1 ? 0 : WC(z) * Math.cos(a), by + (HC(z) + 0.04) * Math.sin(a), warp(z)]; });
  const iw = can.iAt(2.5);
  mesh(can.panel({ rects: [R(0, iw, 0, CJ - 1)], side: 'both', thick: 0.006, gap: 0.002 }), m.glass, body, 'canopy glass');
  mesh(can.panel({ rects: [R(iw, can.ni - 1, 0, CJ - 1)], side: 'both', thick: 0.006, gap: 0.002 }), m.glass, body, 'windscreen glass');
  { const z = czs[iw], g: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 20; k++) { const a0 = Math.PI * k / 20, a1 = Math.PI * (k + 1) / 20, P = (a: number) => [WC(z) * 1.03 * Math.cos(a), YT(z) - 0.06 + (HC(z) + 0.05) * Math.sin(a), z]; const A = P(a0), B = P(a1); g.push(prim(new THREE.BoxGeometry(Math.hypot(B[0] - A[0], B[1] - A[1]) + 0.01, 0.022, 0.05), T((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, z, 0, 0, Math.atan2(B[1] - A[1], B[0] - A[0])))); }
    mesh(merge(g), m.graphite, body, 'canopy bow'); }
  { const pilot = node(body, 0, YT(1.9) - 0.04, 1.85, 'seat and pilot');
    mesh(merge([prim(rbox(0.34, 0.5, 0.1, 3, 0.03), T(0, 0.08, -0.22, -0.25)), prim(rbox(0.2, 0.14, 0.08, 3, 0.03), T(0, 0.32, -0.28, -0.2))]), m.seat, pilot);
    mesh(merge([prim(new THREE.SphereGeometry(0.115, 16, 12), T(0, 0.2, -0.08)), prim(rbox(0.4, 0.16, 0.2, 3, 0.06), T(0, 0.02, -0.1))]), m.vinyl, pilot);
    mesh(prim(new THREE.SphereGeometry(0.1, 12, 8, 0, Math.PI * 2, 0, 1.2), T(0, 0.2, -0.045, 1.2)), m.carbon, pilot, '', false);
    mesh(merge([prim(rbox(0.5, 0.14, 0.24, 3, 0.04), T(0, 0.05, 0.62, 0.35)), prim(new THREE.BoxGeometry(0.16, 0.12, 0.01), T(0, 0.2, 0.6, -0.5))]), m.carbon, pilot); }

  // ---- wing planform: the stock one, and this build's
  const W0: WingSpec = { span: 2.6, c0: 2.7, c1: 0.72, sweep: 1.85, zLE: 0 };
  const WN: WingSpec = { span: 2.6 * sp, c0: 2.7, c1: Math.min(1.0, 0.72 / sw), sweep: 1.85 * sp * sw, zLE: 0 };
  const stockWing = sp === 1 && sw === 1, dy = (x: number) => -Math.tan(0.035) * x;
  sides.forEach((S, si) => {
    const tag = si === 0 ? 'L' : 'R';
    // side intake: raked lip, splitter plate, dark throat
    { const g = node(S, 0, 0, 0, `intake ${tag}`);
      mesh(prim(rbox(0.36, 0.44, 1.3, 4, 0.07), T(0.68, 0.64, 1.3, 0, 0.1, 0)), m.paint, g);
      mesh(prim(rbox(0.27, 0.35, 0.05, 3, 0.05), T(0.745, 0.64, 1.935, 0, 0.1, 0)), m.inner, g, '', false);
      mesh(prim(new THREE.BoxGeometry(0.012, 0.4, 0.36), T(0.5, 0.64, 2.0, 0, 0.1, 0)), m.graphite, g); }
    if (canards) { // foreplane on the intake shoulder, a little dihedral
      const c = node(S, 0.8, 0.8, 1.88, `canard ${tag}`);
      mesh(wingGeo({ span: 0.84, c0: 0.72, c1: 0.22, sweep: 0.58, tc: 0.05, tc1: 0.04, zLE: 0, dihedral: 0.07, camber: 0, sections: 4 }), m.graphite, c);
      mesh(prim(new THREE.BoxGeometry(0.36, 0.004, 0.07), T(0.5, 0.045, -0.55, 0, 0.55, 0.07)), m.accent, c, '', false);
    }
    // leading-edge extension from the cockpit to the wing root
    mesh(prim(plate([[0.4, 2.75], [0.52, 2.2], [0.9, 1.0], [0.9, 0.55], [0.4, 0.55]], 0.035, 0.012), T(0, 0.86, 0)), m.paint, S, `strake ${tag}`);
    // wing + flaperon line + tip rail
    { const wing = node(S, 0.82, 0.72, 0.95, `wing ${tag}`);
      mesh(wingGeo({ span: WN.span, c0: WN.c0, c1: WN.c1, sweep: WN.sweep, tc: 0.042, tc1: 0.035, zLE: 0, dihedral: -0.035, camber: 0.006, sections: 10 }), m.paint, wing);
      if (stockWing) {
        mesh(merge([prim(new THREE.BoxGeometry(1.5, 0.004, 0.014), T(1.05, dy(1.05) + 0.033, -2.17, 0, 0.065, -0.035)), prim(new THREE.BoxGeometry(0.014, 0.004, 0.5), T(0.3, dy(0.3) + 0.03, -2.42, 0, 0, 0)), prim(new THREE.BoxGeometry(0.014, 0.004, 0.42), T(1.8, dy(1.8) + 0.024, -2.3))]), m.carbon, wing, '', false);
        mesh(prim(new THREE.BoxGeometry(0.5, 0.004, 0.16), T(2.3, dy(2.3) + 0.018, -2.2, 0, 0.6, -0.035)), m.accent, wing, '', false);
      } else { // the same lines, carried over to this planform
        const P = (x: number, z: number, y: number) => { const [a, b] = onWing(W0, WN, x, z); return [a, dy(a) + y, b]; };
        mesh(merge([beam(P(0.3, -2.12, 0.033), P(1.8, -2.22, 0.033), 0.014, 0.004), beam(P(0.3, -2.17, 0.03), P(0.3, -2.67, 0.03), 0.014, 0.004), beam(P(1.8, -2.11, 0.024), P(1.8, -2.51, 0.024), 0.014, 0.004)]), m.carbon, wing, '', false);
        const c = P(2.3, -2.2, 0.018); mesh(prim(new THREE.BoxGeometry(0.5 * sp, 0.004, 0.16), T(c[0], c[1], c[2], 0, 0.6 * sw, -0.035)), m.accent, wing, '', false);
      }
      const railZ = 0.95 - 2.2 - ((WN.sweep + WN.c1 / 2) - (W0.sweep + W0.c1 / 2));
      const rail = node(S, 0.82 + WN.span, 0.72 + dy(WN.span), railZ, `tip rail ${tag}`);
      if (stores === 2) { // wingtip pod: a long store with a pointed nose and a tail cone, nav light on its flank
        mesh(merge([prim(new THREE.CylinderGeometry(0.072, 0.072, 1.2, 16), T(0.06, 0, -0.05, Math.PI / 2)), prim(new THREE.ConeGeometry(0.072, 0.42, 16), T(0.06, 0, 0.76, Math.PI / 2)), prim(new THREE.ConeGeometry(0.072, 0.2, 16), T(0.06, 0, -0.75, -Math.PI / 2)),
          prim(new THREE.BoxGeometry(0.06, 0.03, 0.9), T(0.0, 0.0, -0.05))]), m.graphite, rail);
        mesh(prim(new THREE.BoxGeometry(0.004, 0.03, 0.5), T(0.132, 0, 0.1)), m.accent, rail, '', false);
        mesh(prim(new THREE.SphereGeometry(0.022, 8, 6), T(0.07, 0.075, 0.3)), si === 0 ? m.navL : m.navR, rail, '', false);
      } else {
        mesh(merge([prim(new THREE.CylinderGeometry(0.03, 0.03, 1.15, 12), T(0.03, 0, 0, Math.PI / 2)), prim(new THREE.ConeGeometry(0.03, 0.16, 12), T(0.03, 0, 0.655, Math.PI / 2))]), m.graphite, rail);
        mesh(prim(new THREE.SphereGeometry(0.022, 8, 6), T(0.03, 0.035, 0.3)), si === 0 ? m.navL : m.navR, rail, '', false);
      }
      if (stores === 1) { // drop tank on a pylon under the wing, a third of the way out
        const t = 0.36, x = WN.span * t, zc = -WN.sweep * t - 0.46 * (WN.c0 + (WN.c1 - WN.c0) * t), y = dy(x) - 0.042 * (WN.c0 + (WN.c1 - WN.c0) * t) * 0.5;
        const tk = node(S, 0.82 + x, 0.72 + y - 0.3, 0.95 + zc, `drop tank ${tag}`);
        const prof: [number, number][] = [[0.001, -0.88], [0.05, -0.8], [0.11, -0.6], [0.145, -0.3], [0.15, 0.0], [0.145, 0.3], [0.12, 0.55], [0.07, 0.78], [0.001, 0.92]];
        mesh(prim(new THREE.LatheGeometry(prof.map(([r, h]) => new THREE.Vector2(r, h)), 18), T(0, 0, 0, Math.PI / 2, 0, 0)), m.graphite, tk);
        mesh(merge([prim(rbox(0.035, 0.2, 0.7, 2, 0.01), T(0, 0.2, 0.05)), ...[1, 3, 5, 7].map(k => prim(new THREE.BoxGeometry(0.008, 0.14, 0.16), T(0, 0, -0.74, 0, 0, k * Math.PI / 4).multiply(T(0, 0.1, 0))))]), m.paint, tk);
        mesh(prim(new THREE.CylinderGeometry(0.151, 0.151, 0.06, 18, 1, true), T(0, 0, 0.45, Math.PI / 2)), m.accent, tk, '', false);
      }
    }
    // canted fin
    if (fins === 2) { const fin = node(S, 0.6, 0.96, -1.35, `fin ${tag}`); fin.rotation.z = Math.PI / 2 - 0.4;
      mesh(wingGeo({ span: 1.5, c0: 1.55, c1: 0.55, sweep: 1.15, tc: 0.04, tc1: 0.035, zLE: 0, camber: 0, sections: 6 }), m.paint, fin);
      mesh(prim(new THREE.BoxGeometry(0.3, 0.05, 0.5), T(1.36, 0, -1.42)), m.accent, fin, '', false);
      mesh(prim(new THREE.BoxGeometry(1.0, 0.045, 0.012), T(0.6, 0, -1.4, 0, -0.33, 0)), m.carbon, fin, '', false); }
    // all-moving tailplane
    { const stab = node(S, 0.74, 0.62, -2.95, `tailplane ${tag}`);
      const blade = mesh(wingGeo({ span: 1.4, c0: 1.3, c1: 0.5, sweep: 0.98, tc: 0.038, zLE: 0.65, dihedral: -0.03, camber: 0, sections: 6 }), m.paint, stab); blade.name = 'blade'; }
    // ventral fin
    mesh(prim(plate([[0, -3.1], [0, -2.2], [0.36, -2.75], [0.36, -3.1]], 0.02, 0.006), T(0.55, 0.36, 0, 0, 0, -Math.PI / 2 + 0.35)), m.graphite, S, `ventral fin ${tag}`);
  });
  if (fins === 1) { // one tall fin on the spine, its root following the spine down to the tail
    const F0: WingSpec = { span: 1.5, c0: 1.55, c1: 0.55, sweep: 1.15 }, F1: WingSpec = { span: 1.8, c0: 1.95, c1: 0.62, sweep: 1.3 };
    const zr = -1.2, fin = node(body, 0, YT(zr) - 0.035, zr, 'fin C'); fin.rotation.set(-Math.atan2(YT(zr) - YT(zr - F1.c0), F1.c0) * 0.9, 0, Math.PI / 2);
    mesh(wingGeo({ ...F1, tc: 0.04, tc1: 0.035, zLE: 0, camber: 0, sections: 6 }), m.paint, fin);
    const a = onWing(F0, F1, 1.36, -1.42), b = onWing(F0, F1, 0.127, -1.562), c = onWing(F0, F1, 1.073, -1.238);
    mesh(prim(new THREE.BoxGeometry(0.34, 0.05, 0.55), T(a[0], 0, a[1])), m.accent, fin, '', false);
    mesh(beam([b[0], 0, b[1]], [c[0], 0, c[1]], 0.012, 0.045), m.carbon, fin, '', false);
  }

  // ---- engines
  const nozzles: THREE.Object3D[] = [];
  for (const sx of [1, -1]) { const g = node(body, sx * 0.37, 0.64, Z0 - 0.02, 'engine nozzle'); g.scale.setScalar(1.55); const n = buildNozzle(m, g); nozzles.push(n.ref); }

  const explicit: THREE.Object3D[] = []; root.traverse(o => { if (/^(intake|wing|tip rail|fin|tailplane|engine nozzle|seat and pilot|canard|drop tank)/.test(o.name)) explicit.push(o); });
  const stabs = explicit.filter(o => o.name.startsWith('tailplane'));
  const tips: THREE.Object3D[] = []; root.traverse(o => { if (o.name.startsWith('tip rail')) tips.push(node(o, 0.03, 0, -0.55)); });
  const pieces = collectPieces(root, explicit);
  return {
    form: 'jet', root, body, pieces, nozzles, tips, rear: [], stats: { parts: pieces.length, tris: countTris(root) },
    animate({ sim, w }) { const el = (sim.pitch - (stabs[0].userData.p ?? 0)); stabs[0].userData.p = sim.pitch; const d = Math.max(-0.3, Math.min(0.3, el * 14)) * w; stabs.forEach((s, i) => { s.rotation.x = -d + (i ? 1 : -1) * sim.roll * 0.08 * w; }); },
  };
}
