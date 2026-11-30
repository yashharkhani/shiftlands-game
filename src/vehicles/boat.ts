// Speedboat: 6 m deep-V sports runabout with a wraparound screen, open cockpit, targa arch and twin outboards.
// Axes as the car: +z forward (bow), +y up, origin on the keel line amidships.
import * as THREE from 'three/webgpu';
import { spline, prim, merge, T, latheX, creaseNormals, rbox } from './geom';
import type { Mats } from './vehicle';
import { collectPieces } from './assemble';
import { type Craft, type Shape, R, mesh, node, range, shellOf, tube, bar, countTris } from './craft';

const ZT = -2.9, ZB = 3.1;
const BC = spline([[ZT, 0.93], [-1, 0.99], [0.8, 0.95], [1.9, 0.68], [2.6, 0.32], [ZB, 0.012]]);   // half beam at the chine
const BS = spline([[ZT, 1.07], [-1, 1.14], [0.8, 1.12], [1.9, 0.92], [2.6, 0.55], [2.95, 0.2], [ZB, 0.02]]); // half beam at the sheer
const YK = spline([[ZT, 0.0], [1.0, 0.0], [2.0, 0.1], [2.6, 0.36], [2.95, 0.72], [ZB, 1.0]]);      // keel
const YC = spline([[ZT, 0.3], [0.5, 0.32], [1.8, 0.47], [2.6, 0.78], [ZB, 1.06]]);                 // chine
const YS = spline([[ZT, 0.98], [-1, 0.98], [1, 1.03], [2.4, 1.13], [ZB, 1.2]]);                    // sheer
const SEG = 4, J = (k: number) => k * SEG;
function ctrl(z: number): [number, number][] {
  const bc = BC(z), bs = BS(z), yk = YK(z), yc = Math.max(YC(z), yk + 0.02), ys = Math.max(YS(z), yc + 0.06), yd = ys + 0.05 * bs;
  return [[0, yk], [bc * 0.55, yk + (yc - yk) * 0.55], [bc - 0.02 * bc, yc - 0.006], [bc + 0.014 * bc, yc + 0.03], [(bc + bs) / 2 + 0.02 * bs, (yc + ys) / 2],
    [bs, ys - 0.03], [bs - 0.03 * bs, ys + 0.03], [bs * 0.55, yd + 0.02], [0, yd + 0.03]];
}

function outboard(m: Mats, parent: THREE.Object3D, x: number, size = 0.86) {
  const g = node(parent, x, 0.1, ZT - 0.02, 'outboard'); g.scale.setScalar(size);
  const tilt = node(g, 0, 0.78, 0);
  // cowling
  mesh(merge([prim(rbox(0.4, 0.5, 0.62, 5, 0.14), T(0, 0.52, -0.28, -0.06)), prim(rbox(0.33, 0.12, 0.5, 3, 0.05), T(0, 0.24, -0.27))]), m.graphite, tilt);
  mesh(merge([prim(new THREE.BoxGeometry(0.405, 0.035, 0.4), T(0, 0.46, -0.3, -0.06)), prim(new THREE.BoxGeometry(0.2, 0.012, 0.3), T(0, 0.775, -0.3, -0.06))]), m.accent, tilt, '', false);
  // midsection, anti-ventilation plate, gearcase, skeg
  mesh(merge([prim(rbox(0.15, 0.95, 0.27, 3, 0.05), T(0, -0.27, -0.27)), prim(rbox(0.34, 0.02, 0.42, 2, 0.008), T(0, -0.66, -0.34)),
    prim(latheX([[0.012, -0.24], [0.06, -0.17], [0.075, 0.0], [0.07, 0.16], [0.045, 0.24]], 20, 0.6), T(0, -0.86, -0.3, 0, -Math.PI / 2, 0)),
    prim(new THREE.BoxGeometry(0.014, 0.2, 0.2), T(0, -1.0, -0.3, 0.25))]), m.graphite, tilt);
  // transom bracket
  mesh(merge([prim(rbox(0.3, 0.34, 0.12, 2, 0.02), T(0, -0.1, -0.06)), prim(new THREE.CylinderGeometry(0.03, 0.03, 0.36, 10), T(0, 0.04, -0.1, 0, 0, Math.PI / 2))]), m.steel, g).position.y = 0.78;
  const prop = node(tilt, 0, -0.86, -0.56);
  const blades: THREE.BufferGeometry[] = [prim(new THREE.CylinderGeometry(0.04, 0.05, 0.14, 14), T(0, 0, 0, Math.PI / 2))];
  for (let k = 0; k < 3; k++) blades.push(prim(new THREE.SphereGeometry(0.1, 10, 6), T(0, 0, 0, 0, 0, k / 3 * Math.PI * 2).multiply(T(0, 0.1, 0, 0, 0.6, 0, 0.55, 1, 0.08))));
  mesh(merge(blades), m.alu, prop);
  return { g, tilt, prop };
}

/**
 * Shape options of the boat (missing = stock):
 *   length  hull length, 1 = stock 6 m (0.9 .. 1.15)        beam  hull width, 1 = stock (0.92 .. 1.08)
 *   top     0 open (no arch), 1 targa arch (stock), 2 hardtop: a roof on the arch and two front posts
 *   motors  1 one big outboard, 2 twin (stock), 3 triple
 *   rail    0 no bow rail, 1 bow rail (stock)
 */
export function buildBoat(m: Mats, shape: Shape = {}): Craft {
  const Lk = shape.length ?? 1, Bk = shape.beam ?? 1, top = shape.top ?? 1, motors = shape.motors ?? 2, rail = shape.rail ?? 1;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const zs = [...range(ZT, 1.8, 0.1), ...range(1.86, ZB, 0.06)];
  const hull = shellOf(zs, ctrl, SEG), iz = (z: number) => hull.iAt(z), NI = hull.ni;
  const sides = [node(body), node(body)]; sides[1].scale.x = -1;
  const CA = -2.2, CF = 0.7;                       // cockpit opening
  const iA = iz(CA), iF = iz(CF), cuts = [0, iz(-1.2), iz(0.7), iz(1.9), NI - 1];
  const well = R(iA, iF, J(6) + 2, J(8));

  // ---- hull skin: bottom, chine strake, topsides, gunwale, deck, cut into sections along the length
  for (let k = 0; k < 4; k++) {
    const a = cuts[k], b = cuts[k + 1], tag = ['aft', 'mid', 'forward', 'bow'][k];
    mesh(hull.panel({ rects: [R(a, b, 0, J(2))], side: 'both', back: true }), m.graphite, body, `bottom ${tag}`);
    sides.forEach((S, si) => {
      mesh(hull.panel({ rects: [R(a, b, J(2), J(3))] }), m.accent, S, `chine ${tag} ${si}`);
      mesh(hull.panel({ rects: [R(a, b, J(3), J(5))], back: true }), m.paint, S, `topside ${tag} ${si}`);
      mesh(hull.panel({ rects: [R(a, b, J(5), J(6) + 2)], thick: 0.02 }), m.graphite, S, `gunwale ${tag} ${si}`);
    });
    if (k !== 1) mesh(hull.panel({ rects: [R(a, b, J(6) + 2, J(8))], not: [well], side: 'both', back: true }), m.paint, body, `deck ${tag}`);
  }
  { // transom: the last section as a flat plate
    const pts = Array.from({ length: hull.nj }, (_, j) => hull.pos(0, j)), sh = new THREE.Shape();
    pts.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1])); pts.slice(1, -1).reverse().forEach(p => sh.lineTo(-p[0], p[1]));
    mesh(prim(new THREE.ShapeGeometry(sh), T(0, 0, ZT + 0.004, 0, Math.PI, 0)), m.paint, body, 'transom');
    mesh(prim(new THREE.BoxGeometry(1.5, 0.05, 0.012), T(0, 0.78, ZT - 0.004)), m.accent, body, 'transom stripe', false);
  }
  // spray strakes on the bottom
  sides.forEach((S, si) => { const g: THREE.BufferGeometry[] = []; for (const f of [0.38, 0.7]) for (const z of range(-2.6, 1.4, 0.4)) { const bc = BC(z) * f, y = YK(z) + (YC(z) - YK(z)) * f; g.push(prim(new THREE.BoxGeometry(0.035, 0.018, 0.42), T(bc, y - 0.006, z, 0, 0, 0.33))); } mesh(merge(g), m.graphite, S, `strakes ${si}`); });

  // ---- cockpit liner: floor and inner sides, plus the two bulkheads
  const YF = 0.44, WI = (z: number) => BS(z) - 0.2;
  const liner = shellOf(range(CA, CF, 0.145), z => [[0, YF], [WI(z) - 0.12, YF], [WI(z) - 0.02, YF + 0.1], [WI(z) + 0.03, YS(z) + 0.03], [WI(z) + 0.06, YS(z) + 0.075]], 3);
  mesh(liner.panel({ rects: [R(0, liner.ni - 1, 0, liner.nj - 1)], side: 'both', gap: 0, thick: 0 }), m.gel, body, 'cockpit liner');
  mesh(merge([prim(new THREE.BoxGeometry(WI(CF) * 2, YS(CF) + 0.06 - YF, 0.04), T(0, (YS(CF) + 0.06 + YF) / 2, CF)), prim(new THREE.BoxGeometry(WI(CA) * 2, YS(CA) + 0.04 - YF, 0.04), T(0, (YS(CA) + 0.04 + YF) / 2, CA))]), m.gel, body, 'bulkheads');
  mesh(prim(new THREE.BoxGeometry(1.2, 0.006, 2.4), T(0, YF + 0.004, -0.75)), m.carbon, body, 'deck mat', false);

  // ---- helm: dash pods, wheel, throttle, instruments
  const dash: THREE.BufferGeometry[] = [], trim: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) { dash.push(prim(rbox(0.72, 0.34, 0.3, 3, 0.07), T(sx * 0.5, 0.93, CF - 0.12, 0.3))); trim.push(prim(new THREE.BoxGeometry(0.5, 0.16, 0.012), T(sx * 0.5, 0.97, CF - 0.275, 0.3))); }
  mesh(merge(dash), m.vinyl, body, 'dash');
  mesh(merge(trim), m.carbon, body, 'dash panels', false);
  const helm = node(body, -0.5, 0.93, CF - 0.36, 'helm wheel'); helm.rotation.x = 0.35;
  mesh(merge([prim(new THREE.TorusGeometry(0.17, 0.018, 8, 28)), ...[0, 1, 2].map(k => prim(new THREE.BoxGeometry(0.02, 0.17, 0.012), T(0, 0, 0, 0, 0, k * 2.094).multiply(T(0, 0.085, 0)))), prim(new THREE.CylinderGeometry(0.03, 0.03, 0.12, 10), T(0, 0, 0.06, Math.PI / 2))]), m.steel, helm);
  mesh(merge([prim(new THREE.BoxGeometry(0.03, 0.2, 0.03), T(-0.98, 1.08, 0.2, 0.5)), prim(new THREE.SphereGeometry(0.03, 10, 8), T(-0.98, 1.17, 0.25))]), m.steel, body, 'throttle');

  // ---- seats: two helm buckets, a stern bench, and a sun pad over the engine well
  const seat = (x: number, z: number, name: string) => {
    const g = node(body, x, YF, z, name);
    mesh(merge([prim(rbox(0.5, 0.14, 0.5, 4, 0.06), T(0, 0.36, 0)), prim(rbox(0.5, 0.56, 0.13, 4, 0.06), T(0, 0.66, -0.26, -0.2)),
      prim(rbox(0.1, 0.3, 0.5, 3, 0.04), T(0.24, 0.45, -0.02)), prim(rbox(0.1, 0.3, 0.5, 3, 0.04), T(-0.24, 0.45, -0.02))]), m.vinyl, g);
    mesh(merge([prim(new THREE.BoxGeometry(0.06, 0.5, 0.012), T(0, 0.68, -0.19, -0.2)), prim(new THREE.BoxGeometry(0.3, 0.012, 0.06), T(0, 0.435, 0.1))]), m.accent, g, '', false);
    mesh(prim(new THREE.CylinderGeometry(0.05, 0.09, 0.3, 14), T(0, 0.15, 0)), m.steel, g);
  };
  seat(-0.5, -0.12, 'helm seat'); seat(0.5, -0.12, 'mate seat');
  { const g = node(body, 0, YF, -1.9, 'stern bench'), w = WI(-1.9) * 2 - 0.1;
    mesh(merge([prim(rbox(w, 0.3, 0.5, 4, 0.07), T(0, 0.16, 0)), prim(rbox(w, 0.42, 0.14, 4, 0.06), T(0, 0.46, -0.24, -0.12))]), m.vinyl, g);
    mesh(merge([-0.45, 0, 0.45].map(x => prim(new THREE.BoxGeometry(0.014, 0.012, 0.44), T(x * w / 1.5, 0.315, 0)))), m.accent, g, '', false); }
  mesh(prim(rbox(1.5, 0.09, 0.56, 4, 0.04), T(0, YS(-2.55) + 0.1, -2.56)), m.vinyl, body, 'sun pad');

  // ---- wraparound windscreen and its frame
  { const P = (f: number, top: number) => { const s = Math.sin(f), c = Math.cos(f), y = YS(0.6) + 0.07; return [1.0 * s - 0.1 * s * top, y + top * (0.34 + 0.1 * c), 0.42 + 0.72 * c - (0.3 * c + 0.1) * top]; };
    const N = 32, pos: number[] = [], idx: number[] = [], A = 2.02;
    for (let i = 0; i <= N; i++) { const f = -A + 2 * A * i / N; pos.push(...P(f, 0), ...P(f, 1)); if (i < N) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    mesh(prim(g), m.glass, body, 'windscreen glass', false);
    const line = (top: number) => Array.from({ length: 17 }, (_, i) => P(-A + 2 * A * i / 16, top));
    mesh(merge([tube(line(1), 0.014, 48, 6), tube(line(0), 0.016, 48, 6), bar(P(-A, 0), P(-A, 1), 0.014), bar(P(A, 0), P(A, 1), 0.014), bar(P(-0.5, 0), P(-0.5, 1), 0.01), bar(P(0.5, 0), P(0.5, 1), 0.01)]), m.steel, body, 'screen frame'); }

  // ---- targa arch (or hardtop, or nothing), bow rail, cleats, lights
  if (top > 0) { const y = YS(-1.1), leg = (z0: number, lean: number) => [[1.08, y, z0], [1.02, y + 0.55, z0 - lean * 0.5], [0.8, y + 0.98, z0 - lean], [0.4, y + 1.1, -1.42], [0, y + 1.12, -1.44], [-0.4, y + 1.1, -1.42], [-0.8, y + 0.98, z0 - lean], [-1.02, y + 0.55, z0 - lean * 0.5], [-1.08, y, z0]];
    mesh(merge([tube(leg(-0.75, 0.6), 0.032, 60, 10), tube(leg(-1.55, -0.05), 0.032, 60, 10)]), m.paint, body, 'targa arch');
    if (top === 1) {
      mesh(merge([prim(rbox(0.9, 0.035, 0.2, 2, 0.012), T(0, y + 1.13, -1.42)), prim(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 8), T(0, y + 1.29, -1.44))]), m.graphite, body, 'arch top');
      mesh(prim(new THREE.SphereGeometry(0.03, 10, 8), T(0, y + 1.45, -1.44)), m.head, body, 'anchor light', false);
    } else { // hardtop: a crowned roof resting on the arch, carried forward over the helm on two raked posts from the screen corners
      const yr = y + 1.15, zf = 0.32, zb = -1.95, W2 = 1.04, pr: [number, number][] = [];
      for (let k = 0; k <= 12; k++) { const a = k / 12; pr.push([-W2 + 2 * W2 * a, 0.05 * Math.sin(Math.PI * a)]); }
      const sh = new THREE.Shape([...pr, [W2, -0.035], [-W2, -0.035]].map(([x, yy]) => new THREE.Vector2(x, yy)));
      const roof = prim(new THREE.ExtrudeGeometry(sh, { depth: zf - zb, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 3, curveSegments: 4 }), T(0, yr, zb));
      mesh(creaseNormals(roof, 0.6), m.paint, body, 'hardtop');
      mesh(merge([prim(new THREE.BoxGeometry(2 * W2 + 0.03, 0.05, 0.03), T(0, yr - 0.02, zf + 0.045)), prim(rbox(0.5, 0.03, 0.2, 2, 0.01), T(0, yr + 0.07, -0.9)), prim(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 8), T(0, yr + 0.22, -1.2))]), m.graphite, body, 'hardtop trim');
      mesh(prim(new THREE.SphereGeometry(0.03, 10, 8), T(0, yr + 0.38, -1.2)), m.head, body, 'anchor light', false);
      const sy = YS(0.6) + 0.07, corner = (sx: number) => [sx * 0.8, sy + 0.3, 0.16];
      mesh(merge([1, -1].map(sx => bar(corner(sx), [sx * 0.9, yr - 0.03, zf - 0.08], 0.03, 12))), m.paint, body, 'hardtop posts');
    }
  }
  if (rail) { const pts: number[][] = [], h = 0.26;
    for (const z of range(0.95, 2.95, 0.25)) pts.push([BS(z) - 0.07, YS(z) + h * Math.min(1, (z - 0.95) / 0.3 + 0.12), z]);
    const all = [...pts, [0, YS(ZB) + h, ZB - 0.02], ...pts.slice().reverse().map(p => [-p[0], p[1], p[2]])];
    const g = [tube(all, 0.014, 90, 8)];
    for (const z of [1.5, 2.1, 2.65]) for (const sx of [-1, 1]) g.push(bar([sx * (BS(z) - 0.07), YS(z) + 0.03, z], [sx * (BS(z) - 0.07), YS(z) + h, z], 0.011));
    mesh(merge(g), m.alu, body, 'bow rail'); }
  { const g: THREE.BufferGeometry[] = [];
    for (const [z, sx] of [[2.3, 1], [2.3, -1], [-2.6, 1], [-2.6, -1]]) g.push(prim(rbox(0.035, 0.03, 0.18, 2, 0.012), T(sx * (BS(z) - 0.1), YS(z) + 0.075, z)), prim(new THREE.BoxGeometry(0.03, 0.04, 0.06), T(sx * (BS(z) - 0.1), YS(z) + 0.05, z)));
    mesh(merge(g), m.alu, body, 'cleats'); }
  mesh(prim(new THREE.SphereGeometry(0.025, 8, 6), T(0.07, YS(2.9) + 0.07, 2.9)), m.navL, body, 'nav light red', false);
  mesh(prim(new THREE.SphereGeometry(0.025, 8, 6), T(-0.07, YS(2.9) + 0.07, 2.9)), m.navR, body, 'nav light green', false);

  // ---- outboards: one big, twin (stock) or three
  const obs = motors === 1 ? [outboard(m, body, 0, 1.0)] : motors === 3 ? [outboard(m, body, 0), outboard(m, body, 0.62), outboard(m, body, -0.62)] : [outboard(m, body, 0.42), outboard(m, body, -0.42)];
  const explicit: THREE.Object3D[] = [helm, ...obs.map(o => o.g), ...body.children.filter(c => /seat|bench/.test(c.name))];
  const nozzles = obs.map(o => node(o.tilt, 0, -0.86, -0.7));
  // ---- hull length and beam: the hull, deck and everything moulded or bolted to it stretch; seats, helm and motors keep their size and move with it
  if (Lk !== 1 || Bk !== 1) {
    const S = new THREE.Matrix4().makeScale(Bk, 1, Lk), k = new THREE.Vector3(Bk, 1, Lk);
    for (const c of body.children) {
      if ((sides as THREE.Object3D[]).includes(c)) c.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.applyMatrix4(S); });
      else if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).geometry.applyMatrix4(S);
      else c.position.multiply(k);
    }
  }
  const pieces = collectPieces(root, explicit);
  return {
    form: 'boat', root, body, pieces, nozzles, tips: [], rear: [], stats: { parts: pieces.length, tris: countTris(root) },
    animate({ sim, t, throttle, w }) {
      const fl = sim.afloat * w, chop = Math.min(1, Math.abs(sim.speed) / 40);
      // leans into the turn, lifts its bow as it planes, bobs at rest and chatters at speed
      body.rotation.z = Math.max(-0.3, Math.min(0.3, sim.latG * 0.07)) * fl;
      body.rotation.x = -(0.07 * sim.plane + Math.sin(t * 1.6) * 0.014 * (1 - sim.plane) + Math.sin(t * 12.3) * 0.006 * chop) * fl;
      body.position.y = (Math.sin(t * 1.9 + 1) * 0.03 * (1 - sim.plane) + Math.sin(t * 14.1) * 0.012 * chop - sim.landed * 0.12) * fl;
      for (const o of obs) { o.tilt.rotation.y = -sim.steer * 1.6; o.prop.rotation.z += (0.3 + Math.abs(sim.speed) * 0.05 + Math.max(0, throttle) * 0.5) * (sim.speed < -0.5 ? -1 : 1); }
    },
  };
}
