// Sport bike: full fairing, twin-spar frame, inline engine, single-sided look kept simple (double swingarm), stubby exhaust.
// Axes as the car: +z forward, +y up. Rear axle at z = -0.71, front axle at z = +0.72.
import * as THREE from 'three/webgpu';
import { Loft, spline, prim, merge, T, rbox } from './geom';
import { type Mats, buildWheel } from './vehicle';
import { collectPieces } from './assemble';
import { type Craft, type Shape, R, mesh, node, range, shellOf, bar, beam, tube, countTris } from './craft';

const RAKE = 0.42, SEG = 4, J = (k: number) => k * SEG;

/** Mudguard: an arc of a lathe around the axle. a0: start angle from the top (negative = towards the rear), len: arc length, both in radians. */
function fender(Rw: number, hw: number, a0: number, len: number) {
  const pr = [[Rw + 0.018, -hw], [Rw + 0.034, -hw * 0.6], [Rw + 0.04, 0], [Rw + 0.034, hw * 0.6], [Rw + 0.018, hw]].map(([r, x]) => new THREE.Vector2(r, x));
  return prim(new THREE.LatheGeometry(pr, 20, Math.PI * 1.5 + a0, len), T(0, 0, 0, 0, 0, -Math.PI / 2));
}

/**
 * Shape options of the bike (missing = stock):
 *   fairing 2 full (stock), 1 half (upper fairing and screen only, engine and frame on show), 0 naked (round headlamp on the forks)
 *   screen  height of the screen, 1 = stock (1.8 is a touring screen)
 *   tail    length of the seat and tail unit, 1 = stock (0.7 short and kicked up .. 1.2 long)
 *   dirt    1: off-road stance: chassis 12 cm higher on longer forks, bigger knobbly wheels, high front mudguard, skid plate
 *   bars    0 clip-ons (stock), 1 a raised, swept tubular handlebar on risers, 2 a flat, low, wide bar
 *   bags    1: a pair of hard panniers either side of the tail
 */
export function buildBike(m: Mats, shape: Shape = {}): Craft {
  const fairing = shape.fairing ?? 2, scr = shape.screen ?? 1, tl = shape.tail ?? 1, dirt = !!shape.dirt, bars = shape.bars ?? 0, bags = !!shape.bags;
  const lift = dirt ? 0.12 : 0, RF = dirt ? 0.335 : 0.3, RR = dirt ? 0.325 : 0.31, ZR = -0.71, HEAD = { y: 0.96 + lift, z: 0.43 }, PIV = { y: 0.44 + lift, z: -0.17 };
  const tz = (z: number) => -0.28 + (z + 0.28) * tl, ut = (z: number) => -0.28 + (z + 0.28) / tl; // tail stretch and its inverse
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const up = lift ? node(body, 0, lift, 0, 'chassis') : body; // everything the suspension carries (raised for the off-road stance)
  const sides = [node(up), node(up)]; sides[1].scale.x = -1;

  // ---- rear wheel, swingarm, chain, hugger
  const rearW = node(body, 0, RR, ZR, 'rear wheel'); const rw = buildWheel(m, RR, dirt ? 0.16 : 0.19, 0, { knobs: dirt }); rearW.add(rw.spin, rw.fixed); rw.spin.traverse(o => { o.castShadow = true; });
  mesh(merge([beam([0.13, PIV.y, PIV.z], [0.13, RR, ZR - 0.04], 0.035, 0.085), beam([-0.13, PIV.y, PIV.z], [-0.13, RR, ZR - 0.04], 0.035, 0.085), prim(new THREE.BoxGeometry(0.26, 0.07, 0.08), T(0, PIV.y - 0.03, PIV.z - 0.14)),
    prim(new THREE.CylinderGeometry(0.035, 0.035, 0.34, 12), T(0, PIV.y, PIV.z, 0, 0, Math.PI / 2))]), m.alu, body, 'swingarm');
  mesh(merge([prim(new THREE.CylinderGeometry(0.105, 0.105, 0.008, 28), T(0.105, RR, ZR, 0, 0, Math.PI / 2)), beam([0.105, PIV.y + 0.05, PIV.z + 0.08], [0.105, RR + 0.1, ZR], 0.012, 0.016), beam([0.105, PIV.y - 0.045, PIV.z + 0.08], [0.105, RR - 0.1, ZR], 0.012, 0.016)]), m.steel, body, 'chain and sprocket');
  mesh(prim(fender(RR, 0.1, -0.2, 1.5), T(0, RR, ZR)), m.inner, body, 'rear hugger');
  mesh(merge([prim(new THREE.CylinderGeometry(0.035, 0.035, 0.26, 12), T(0, 0.56, -0.2, 0.5)), prim(new THREE.CylinderGeometry(0.02, 0.02, 0.36, 8), T(0, 0.56, -0.2, 0.5))]), m.accent, up, 'rear shock');

  // ---- frame, subframe, engine, radiator, exhaust (in the chassis' own frame: y as for the stock bike)
  const hy = 0.96, py = 0.44;
  mesh(merge([beam([0.125, hy - 0.05, HEAD.z - 0.04], [0.14, py + 0.06, PIV.z + 0.02], 0.04, 0.1), beam([-0.125, hy - 0.05, HEAD.z - 0.04], [-0.14, py + 0.06, PIV.z + 0.02], 0.04, 0.1),
    prim(new THREE.CylinderGeometry(0.04, 0.04, 0.2, 12), T(0, hy - 0.07, HEAD.z + 0.03, -RAKE)), prim(rbox(0.05, 0.22, 0.1, 2, 0.015), T(0.14, py, PIV.z)), prim(rbox(0.05, 0.22, 0.1, 2, 0.015), T(-0.14, py, PIV.z))]), m.alu, up, 'frame');
  mesh(merge([bar([0.1, 0.76, -0.12], [0.07, 0.88, tz(-0.95)], 0.014), bar([-0.1, 0.76, -0.12], [-0.07, 0.88, tz(-0.95)], 0.014), bar([0.13, 0.5, -0.2], [0.08, 0.84, tz(-0.7)], 0.012), bar([-0.13, 0.5, -0.2], [-0.08, 0.84, tz(-0.7)], 0.012)]), m.steel, up, 'subframe');
  mesh(merge([prim(rbox(0.36, 0.26, 0.4, 3, 0.04), T(0, 0.4, 0.08)), prim(rbox(0.33, 0.24, 0.2, 3, 0.03), T(0, 0.6, 0.2, 0.4)), prim(rbox(0.3, 0.07, 0.36, 2, 0.02), T(0, 0.25, 0.08)),
    prim(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 20), T(-0.2, 0.38, 0.0, 0, 0, Math.PI / 2)), prim(new THREE.CylinderGeometry(0.085, 0.085, 0.06, 20), T(0.2, 0.36, 0.14, 0, 0, Math.PI / 2))]), m.graphite, up, 'engine block');
  mesh(merge([prim(new THREE.BoxGeometry(0.36, 0.26, 0.03), T(0, 0.57, 0.41, 0.25)), ...[-0.12, -0.04, 0.04, 0.12].map(x => tube([[x, 0.62, 0.3], [x, 0.5, 0.37], [x * 0.8, 0.32, 0.33], [x * 0.5, 0.2, 0.18], [-0.04, 0.19, -0.1]], 0.017, 16, 6))]), m.titan, up, 'exhaust headers');
  mesh(merge([prim(new THREE.CylinderGeometry(0.06, 0.055, 0.38, 16), T(-0.17, 0.27, -0.38, Math.PI / 2 - 0.22, 0, 0)), prim(new THREE.CylinderGeometry(0.045, 0.06, 0.05, 16), T(-0.17, 0.315, -0.585, Math.PI / 2 - 0.22, 0, 0)), bar([-0.04, 0.19, -0.1], [-0.17, 0.23, -0.2], 0.03)]), m.titan, up, 'exhaust can');
  // where the exhaust can ends, pointing out of it (back and a little up): the fire thrust's flame comes from here
  const pipe = new THREE.Object3D(); pipe.name = 'exhaust outlet'; pipe.position.set(-0.17, 0.32, -0.612); pipe.rotation.x = 0.22; up.add(pipe);
  mesh(merge([...[1, -1].flatMap(sx => [bar([sx * 0.15, 0.42, -0.26], [sx * 0.26, 0.42, -0.26], 0.012), prim(rbox(0.02, 0.16, 0.09, 2, 0.006), T(sx * 0.155, 0.47, -0.25))])]), m.alu, up, 'rearsets');
  if (dirt) mesh(merge([prim(rbox(0.3, 0.018, 0.52, 2, 0.006), T(0, 0.205, 0.1, 0.06)), prim(new THREE.BoxGeometry(0.3, 0.12, 0.016), T(0, 0.26, 0.37, -0.5))]), m.alu, up, 'skid plate');

  // ---- front end: everything that turns with the bars hangs off the steering axis
  const head = node(up, 0, hy, HEAD.z); head.rotation.x = -RAKE;
  const steer = node(head);
  const ext = (lift - (RF - 0.3)) / Math.cos(RAKE), FL = 0.725 + ext; // longer forks for the raised stance and bigger wheel
  const clip = (sx: number) => prim(new THREE.CylinderGeometry(0.014, 0.014, 0.24, 8), T(sx * 0.23, -0.02, -0.03, 0, sx * -0.35, Math.PI / 2 - sx * -0.2));
  mesh(merge([...[1, -1].flatMap(sx => [prim(new THREE.CylinderGeometry(0.026, 0.026, 0.46 + ext, 14), T(sx * 0.105, -0.17 - ext / 2, 0.03)), ...(bars ? [] : [clip(sx)])])]), m.gold, steer, 'fork tubes');
  mesh(merge([...[1, -1].flatMap(sx => [prim(new THREE.CylinderGeometry(0.031, 0.031, 0.36, 14), T(sx * 0.105, -FL + 0.2, 0.03)), prim(rbox(0.05, 0.09, 0.07, 2, 0.012), T(sx * 0.105, -FL + 0.01, 0.015))]),
    prim(rbox(0.28, 0.03, 0.1, 2, 0.01), T(0, 0.03, 0.02)), prim(rbox(0.28, 0.035, 0.1, 2, 0.01), T(0, -0.15, 0.02)), prim(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 8), T(0, -FL, 0.0, 0, 0, Math.PI / 2))]), m.alu, steer, 'fork legs and clamps');
  if (!bars) mesh(merge([1, -1].flatMap(sx => [prim(new THREE.CylinderGeometry(0.018, 0.018, 0.12, 10), T(sx * 0.31, -0.035, -0.06, 0, sx * -0.35, Math.PI / 2 - sx * -0.2)), prim(new THREE.BoxGeometry(0.14, 0.008, 0.014), T(sx * 0.27, -0.03, 0.0, 0, sx * -0.3, sx * 0.2))])), m.rubber, steer, 'grips and levers');
  else { // tubular handlebar on two risers (1 raised and swept back, 2 flat, low and wide), with grips, levers and (without a fairing) mirrors
    const flat = bars === 2, rise = flat ? 0.085 : 0.17, P = (x: number) => [x, rise + (flat ? 0.015 : 0.05) * (Math.abs(x) / 0.4) ** 2, -0.02 - (flat ? 0.05 : 0.12) * (Math.abs(x) / 0.4) ** 2];
    mesh(merge([tube([-0.4, -0.3, -0.15, 0, 0.15, 0.3, 0.4].map(P), 0.012, 24, 8), ...[1, -1].flatMap(sx => [bar([sx * 0.05, 0.035, 0.02], [sx * 0.05, rise, -0.02], 0.017), bar([sx * 0.09, rise + 0.002, -0.024], [sx * 0.05, rise, -0.02], 0.016)])]), m.steel, steer, 'handlebar');
    const g: THREE.BufferGeometry[] = [];
    for (const sx of [1, -1]) { g.push(bar(P(sx * 0.32), P(sx * 0.44), 0.019, 10)); const a = P(sx * 0.28); g.push(prim(new THREE.BoxGeometry(0.15, 0.008, 0.014), T(a[0] + sx * 0.06, a[1] - 0.005, a[2] + 0.06, 0, sx * -0.25, 0))); }
    mesh(merge(g), m.rubber, steer, 'grips and levers');
    if (fairing === 0) mesh(merge([1, -1].flatMap(sx => { const a = P(sx * 0.27); return [bar(a, [sx * 0.33, a[1] + 0.1, a[2] - 0.03], 0.007), prim(new THREE.SphereGeometry(0.05, 10, 8), T(sx * 0.35, a[1] + 0.12, a[2] - 0.035, 0, 0, 0, 1.2, 0.7, 0.5))]; })), m.graphite, steer, 'mirrors');
  }
  const frontW = node(steer, 0, -FL, 0, 'front wheel'); frontW.rotation.x = RAKE;
  const fw = buildWheel(m, RF, dirt ? 0.1 : 0.12, 0, { knobs: dirt }); frontW.add(fw.spin, fw.fixed); fw.spin.traverse(o => { o.castShadow = true; });
  const paint2 = m.paint.clone(); paint2.side = THREE.DoubleSide;
  if (dirt) mesh(fender(RF + 0.085, 0.08, -0.95, 1.95), paint2, frontW, 'front fender'); // high off-road guard, clear of the mud
  else mesh(fender(RF, 0.075, -1.25, 2.3), paint2, frontW, 'front fender');
  if (fairing === 0) { // round headlamp in a shell on the fork tubes, facing level ahead
    const lamp = node(steer, 0, -0.14, 0.15, 'headlamp'); lamp.rotation.x = RAKE;
    mesh(merge([prim(latheX0([[0.001, -0.1], [0.06, -0.095], [0.095, -0.05], [0.105, 0.0], [0.1, 0.02]]), T(0, 0, 0, 0, 0, 0)), ...[1, -1].map(sx => prim(new THREE.BoxGeometry(0.03, 0.05, 0.1), T(sx * 0.098, 0, -0.07)))]), m.graphite, lamp);
    mesh(prim(new THREE.CircleGeometry(0.093, 24), T(0, 0, 0.019)), m.head, lamp, '', false);
    mesh(prim(new THREE.BoxGeometry(0.16, 0.006, 0.01), T(0, 0.106, 0.0)), m.accent, lamp, '', false);
  }

  // ---- bodywork: nose and side fairings from one loft, with the screen on top
  const WF = spline([[-0.2, 0.19], [0.1, 0.25], [0.42, 0.245], [0.72, 0.2], [0.93, 0.155], [1.02, 0.1]]);
  const YFB = spline([[-0.2, 0.24], [0.2, 0.17], [0.34, 0.2], [0.44, 0.63], [0.8, 0.7], [1.02, 0.79]]);
  const YFT = spline([[-0.2, 0.74], [0.2, 0.84], [0.45, 0.93], [0.7, 0.91], [0.9, 0.86], [1.02, 0.83]]);
  if (fairing > 0) {
    const fzs = [...range(-0.2, 0.3, 0.05), ...range(0.32, 0.46, 0.02), ...range(0.5, 1.02, 0.04)];
    const fair = shellOf(fzs, z => { const w = WF(z), yb = YFB(z), yt = YFT(z), h = yt - yb; return [[0, yb], [w * 0.72, yb + 0.015], [w, yb + h * 0.4], [w * 0.96, yb + h * 0.75], [w * 0.55, yt - 0.015], [0, yt]]; }, SEG, { b: 0.06, yc: z => (YFB(z) + YFT(z)) / 2 });
    const fi = (z: number) => fair.iAt(z), iN = fi(0.5), FN = fair.ni - 1;
    if (fairing > 1) mesh(fair.panel({ rects: [R(0, fi(0.42), 0, J(1) + 1)], side: 'both', back: true }), m.graphite, up, 'belly pan');
    const lamp = R(fi(0.9), fi(1.0), J(2) + 1, J(3) + 2);
    sides.forEach((S, si) => {
      const vent = R(fi(0.02), fi(0.22), J(2), J(3));
      if (fairing > 1) {
        mesh(fair.panel({ rects: [R(0, iN, J(1) + 1, J(4))], not: [vent], back: true }), m.paint, S, `side fairing ${si}`);
        mesh(prim(new THREE.BoxGeometry(0.004, 0.035, 0.5), T(WF(0.2) * 0.99, 0.37, 0.12, 0, 0, 0.1)), m.accent, S, `fairing stripe ${si}`, false);
      }
      mesh(fair.panel({ rects: [R(iN, FN, 0, J(5))], not: [lamp], back: true }), m.paint, S, `nose fairing ${si}`);
      mesh(fair.panel({ rects: [lamp], gap: 0.002, thick: 0.004 }), m.head, S, `headlight ${si}`, false);
      mesh(merge([bar([0.15, 0.97, 0.62], [0.3, 1.02, 0.6], 0.008), prim(new THREE.SphereGeometry(0.05, 10, 8), T(0.33, 1.03, 0.59, 0, 0, 0, 1.2, 0.7, 0.5))]), m.graphite, S, `mirror ${si}`);
    });
    const SZ0 = 0.47, SZ1 = 0.97, ws = 1 + (scr - 1) * 0.3, HS = spline([[SZ0, 0.24 * scr], [0.62, 0.2 * scr], [0.8, 0.1 * scr], [SZ1, 0.0]]), WS = spline([[SZ0, 0.16 * ws], [0.7, 0.17 * ws], [0.9, 0.11 * ws], [SZ1, 0.03]]);
    const sz = range(SZ0, SZ1, 0.05), CJ = 9;
    const sl = new Loft(sz.length, CJ, sz, (i, j) => { const z = sz[i], a = Math.PI / 2 * j / (CJ - 1); return [j === CJ - 1 ? 0 : WS(z) * Math.cos(a), YFT(z) - 0.03 + (HS(z) + 0.03) * Math.sin(a), z]; });
    mesh(sl.panel({ rects: [R(0, sz.length - 1, 0, CJ - 1)], side: 'both', thick: 0.004, gap: 0 }), m.glass, up, 'screen glass');
  }
  mesh(prim(rbox(0.2, 0.07, 0.03, 2, 0.01), T(0, 0.93, 0.5, -0.5)), m.carbon, up, 'instrument cluster');

  // ---- tank
  { const WT = spline([[-0.3, 0.1], [-0.12, 0.165], [0.14, 0.2], [0.34, 0.17], [0.44, 0.11]]), YTT = spline([[-0.3, 0.86], [-0.12, 0.98], [0.12, 1.035], [0.32, 1.01], [0.44, 0.95]]), YTB = 0.76;
    const tank = shellOf(range(-0.3, 0.44, 0.037), z => { const w = WT(z), yt = YTT(z); return [[0, YTB], [w * 0.9, YTB + 0.01], [w, YTB + (yt - YTB) * 0.55], [w * 0.62, yt - 0.012], [0, yt]]; }, SEG, { a: 0.03, b: 0.04, yc: z => (YTB + YTT(z)) / 2 });
    mesh(tank.panel({ rects: [R(0, tank.ni - 1, J(1), J(4))], side: 'both', gap: 0, back: true }), m.paint, up, 'tank');
    mesh(merge([prim(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 20), T(0, YTT(0.2) + 0.002, 0.2, -0.1))]), m.graphite, up, 'filler cap', false); }

  // ---- seat and tail (stretched or shortened about its front end by `tail`)
  { const WT = spline([[-1.1, 0.03], [-0.98, 0.1], [-0.62, 0.155], [-0.28, 0.14]]), YB = spline([[-1.1, 0.93], [-0.62, 0.8], [-0.28, 0.73]]), YT = spline([[-1.1, 0.98], [-0.88, 0.99], [-0.68, 0.9], [-0.5, 0.855], [-0.28, 0.84]]);
    const tail = shellOf(range(-1.1, -0.28, 0.041).map(tz), zz => { const z = ut(zz), w = WT(z), yb = YB(z), yt = YT(z); return [[0, yb], [w * 0.85, yb + 0.01], [w, yb + (yt - yb) * 0.55], [w * 0.7, yt - 0.006], [0, yt]]; }, SEG, { a: 0.02, yc: zz => (YB(ut(zz)) + YT(ut(zz))) / 2 });
    const iS = tail.iAt(tz(-0.68)), n = tail.ni - 1;
    mesh(tail.panel({ rects: [R(iS, n, J(3), J(4))], side: 'both', back: true }), m.seat, up, 'rider seat');
    mesh(tail.panel({ rects: [R(0, n, 0, J(4))], not: [R(iS, n, J(3), J(4))], side: 'both', back: true }), m.paint, up, 'tail cowl');
    mesh(prim(rbox(0.09, 0.03, 0.02, 2, 0.008), T(0, 0.955, tz(-1.125))), m.tail, up, 'tail light', false);
    mesh(merge([beam([0, 0.86, tz(-1.0)], [0, 0.66, tz(-1.0) - 0.16], 0.03, 0.02), prim(new THREE.BoxGeometry(0.17, 0.11, 0.006), T(0, 0.64, tz(-1.0) - 0.17, -0.35))]), m.carbon, up, 'plate hanger');
    if (bags) for (const sx of [1, -1]) { // hard panniers hung off the subframe
      const z = tz(-0.8), g = node(up, sx * 0.27, 0.66, z, `pannier ${sx > 0 ? 'L' : 'R'}`);
      mesh(prim(rbox(0.17, 0.32, 0.5, 3, 0.05)), m.paint, g);
      mesh(merge([prim(new THREE.BoxGeometry(0.176, 0.02, 0.5), T(0, 0.09, 0)), prim(new THREE.BoxGeometry(0.02, 0.06, 0.09), T(sx * 0.09, 0.03, 0.12))]), m.graphite, g);
      mesh(merge([bar([-sx * 0.085, 0.14, 0.18], [-sx * 0.19, 0.18, 0.3], 0.01), bar([-sx * 0.085, -0.1, -0.18], [-sx * 0.16, 0.16, -0.08], 0.01)]), m.steel, g);
    }
  }

  const explicit = [rearW, frontW, ...up.children.filter(c => /headlamp|pannier/.test(c.name)), ...steer.children.filter(c => c.name === 'headlamp')];
  const pieces = collectPieces(root, explicit);
  return {
    form: 'bike', root, body, pieces, nozzles: [pipe], tips: [], rear: [rearW], stats: { parts: pieces.length, tris: countTris(root) },
    animate({ sim, w }) {
      const air = sim.grounded ? 1 : 0.3;
      body.rotation.z = Math.max(-0.82, Math.min(0.82, Math.atan(sim.latG * 0.9))) * w * air;
      body.rotation.x = -Math.max(0, Math.min(0.5, (sim.accel - 9) * 0.03)) * w * air; body.position.y = -sim.landed * 0.05 * w;
      steer.rotation.y = sim.steer * 0.7 * w; rw.spin.rotation.x = fw.spin.rotation.x = sim.wheelSpin * 1.1;
    },
  };
}

/** Lathe about the z axis (opening towards +z) from a [radius, z] profile. */
function latheX0(profile: [number, number][]) {
  return prim(new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), z)), 24), T(0, 0, 0, Math.PI / 2, 0, 0));
}
