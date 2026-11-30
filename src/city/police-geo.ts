// The police's own vehicles, built in code: a patrol helicopter and a patrol boat (navy and white, flashing red and blue),
// and the roof light bar the patrol cars wear. The cars themselves are the parked-car models (props-geo.ts).
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, attribute, float, vec3 as vec3_, sin, cos, select, time, positionGeometry, normalGeometry, transformNormalToView, normalize, varyingProperty, step, max } from 'three/tsl';

const vec3: any = vec3_;

const NAVY = 0x1b2a4a, WHITE = 0xeef0f2, GLASS = 0x0d1218, BLACK = 0x15161a, GREY = 0x6a6e74;
type Col = (x: number, y: number, z: number) => number;
/** a smooth closed shape from rings across z (ellipses in x and y), back to front, with a point at each end; coloured per vertex */
function loftZ(rings: Array<{ z: number; rx: number; ry: number; cy: number; cx?: number }>, seg: number, back: [number, number, number], front: [number, number, number], col: Col) {
  const P: number[] = [], I: number[] = [];
  P.push(...back);
  for (const r of rings) for (let j = 0; j < seg; j++) { const a = (j / seg) * Math.PI * 2; P.push((r.cx ?? 0) + Math.cos(a) * r.rx, r.cy + Math.sin(a) * r.ry, r.z); }
  P.push(...front);
  const n = rings.length, last = 1 + n * seg;
  for (let j = 0; j < seg; j++) I.push(0, 1 + (j + 1) % seg, 1 + j);
  for (let i = 0; i + 1 < n; i++) for (let j = 0; j < seg; j++) {
    const a = 1 + i * seg + j, b = 1 + i * seg + (j + 1) % seg, c = b + seg, d = a + seg; I.push(a, b, c, a, c, d);
  }
  for (let j = 0; j < seg; j++) I.push(last, 1 + (n - 1) * seg + j, 1 + (n - 1) * seg + (j + 1) % seg);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
  return paint(g, col);
}
function paint(g: THREE.BufferGeometry, col: Col | number) {
  const p = g.attributes.position, c = new Float32Array(p.count * 3), t = new THREE.Color();
  for (let i = 0; i < p.count; i++) { t.setHex(typeof col === 'number' ? col : col(p.getX(i), p.getY(i), p.getZ(i))); c[i * 3] = t.r; c[i * 3 + 1] = t.g; c[i * 3 + 2] = t.b; }
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g.index ? g.toNonIndexed() : g;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, col: number) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), col);
const cyl = (r: number, len: number, x: number, y: number, z: number, axis: 'x' | 'z' | 'y', col: number, seg = 8) => {
  const g = new THREE.CylinderGeometry(r, r, len, seg); if (axis === 'x') g.rotateZ(Math.PI / 2); if (axis === 'z') g.rotateX(Math.PI / 2); g.translate(x, y, z); return paint(g, col);
};
function merge(list: THREE.BufferGeometry[]) {
  const pos: number[] = [], nrm: number[] = [], col: number[] = [];
  for (const g of list) {
    const q = g.index ? g.toNonIndexed() : g;
    if (!q.attributes.normal) q.computeVertexNormals();
    const p = q.attributes.position, n = q.attributes.normal, c = q.attributes.color;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nrm.push(n.getX(i), n.getY(i), n.getZ(i)); col.push(c.getX(i), c.getY(i), c.getZ(i)); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
const bodyMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.25 });

/** the lamps on a police vehicle, local to it: x, y, z, red (1) or blue (0) */
export type Lamps = Array<[number, number, number, number]>;

// ---------------------------------------------------------------- helicopter (faces +z, skids at y = 0)
export function buildHeli() {
  const livery: Col = (x, y, z) => (z > 0.7 && y > 1.32 && Math.abs(x) < 0.82 ? GLASS : y < 1.12 ? NAVY : y < 1.24 ? 0xd8b04a : WHITE);
  const body = loftZ([
    { z: -1.95, rx: 0.42, ry: 0.5, cy: 1.62 }, { z: -1.3, rx: 0.78, ry: 0.82, cy: 1.45 }, { z: -0.2, rx: 0.9, ry: 0.95, cy: 1.4 },
    { z: 0.9, rx: 0.86, ry: 0.9, cy: 1.36 }, { z: 1.75, rx: 0.62, ry: 0.68, cy: 1.26 }, { z: 2.25, rx: 0.3, ry: 0.36, cy: 1.18 },
  ], 14, [0, 1.65, -2.2], [0, 1.15, 2.45], livery);
  const boom = loftZ([{ z: -6.3, rx: 0.08, ry: 0.1, cy: 1.98 }, { z: -4, rx: 0.13, ry: 0.15, cy: 1.85 }, { z: -2.1, rx: 0.2, ry: 0.24, cy: 1.72 }], 8, [0, 2, -6.4], [0, 1.7, -1.9], (_x, _y, z) => (z < -5.4 ? NAVY : WHITE));
  const parts = [body, boom,
    box(0.07, 1.15, 0.75, 0, 2.45, -6.1, NAVY), box(1.7, 0.05, 0.38, 0, 1.95, -5.2, NAVY),
    cyl(0.12, 0.35, 0, 2.38, -0.1, 'y', GREY), box(1.0, 0.22, 1.5, 0, 2.22, -0.4, WHITE),
    cyl(0.05, 3.2, 0.95, 0.06, 0.1, 'z', BLACK, 6), cyl(0.05, 3.2, -0.95, 0.06, 0.1, 'z', BLACK, 6),
  ];
  for (const sx of [0.95, -0.95]) for (const z of [-0.8, 0.9]) { const g = new THREE.CylinderGeometry(0.035, 0.035, 0.75, 5); g.rotateZ(sx > 0 ? -0.5 : 0.5); g.translate(sx * 0.82, 0.4, z); parts.push(paint(g, BLACK)); }
  const g = merge(parts);
  const group = new THREE.Group(), mesh = new THREE.Mesh(g, bodyMat()); mesh.castShadow = true; group.add(mesh);
  // main rotor: two blades and a faint disc; tail rotor
  const rotor = new THREE.Group(); rotor.position.set(0, 2.62, -0.1);
  const blade = new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.6 });
  for (const a of [0, Math.PI / 2]) { const b = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.04, 0.26), blade); b.rotation.y = a; rotor.add(b); }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(4.8, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x202226, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
  rotor.add(disc);
  const tail = new THREE.Group(); tail.position.set(0.12, 2.3, -6.15);
  for (const a of [0, Math.PI / 2]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.3, 0.12), blade); b.rotation.x = a; tail.add(b); }
  group.add(rotor, tail);
  const lamps: Lamps = [[0.45, 0.55, 0.4, 1], [-0.45, 0.55, 0.4, 0], [0, 2.95, -6.1, 1], [0, 0.7, 1.9, 0]];
  return { group, rotor, tail, lamps, /** where the searchlight hangs */ light: new THREE.Vector3(0, 0.55, 1.7) };
}

// ---------------------------------------------------------------- patrol boat (faces +z, waterline at y = 0)
export function buildBoat() {
  const hull = loftZ([
    { z: -4.3, rx: 1.35, ry: 0.95, cy: 0.35 }, { z: -2, rx: 1.5, ry: 1.0, cy: 0.38 }, { z: 0.8, rx: 1.45, ry: 1.0, cy: 0.42 },
    { z: 2.8, rx: 1.1, ry: 0.95, cy: 0.5 }, { z: 4.0, rx: 0.55, ry: 0.85, cy: 0.62 },
  ], 14, [0, 0.4, -4.45], [0, 0.9, 4.7], (_x, y) => (y < 0.62 ? NAVY : y < 0.8 ? 0xd8b04a : WHITE));
  const parts = [hull,
    box(2.0, 0.08, 6.2, 0, 1.32, -0.6, 0x8a8c90),
    box(1.9, 1.15, 2.4, 0, 1.9, -0.6, WHITE), box(1.92, 0.5, 1.6, 0, 2.1, -0.3, GLASS), box(2.0, 0.08, 2.6, 0, 2.5, -0.6, WHITE),
    box(1.2, 0.1, 0.26, 0, 2.6, -0.4, BLACK), cyl(0.04, 1.2, 0, 3.1, -1.4, 'y', GREY, 6),
  ];
  const g = merge(parts);
  const group = new THREE.Group(), mesh = new THREE.Mesh(g, bodyMat()); mesh.castShadow = true; group.add(mesh);
  const lamps: Lamps = [[0.32, 2.68, -0.4, 1], [-0.32, 2.68, -0.4, 0], [0, 3.72, -1.4, 1]];
  return { group, lamps };
}

// ---------------------------------------------------------------- the patrol car's roof light bar (instanced)
/** per instance: lP (x, y, z, yaw) relative to the pool's anchor, lF (flash phase, on 0/1, _, _) */
export function lightBarGeometry() {
  const parts: THREE.BufferGeometry[] = [box(1.18, 0.07, 0.3, 0, 0.035, 0, BLACK), box(0.5, 0.085, 0.24, 0.29, 0.11, 0, 0xff2020), box(0.5, 0.085, 0.24, -0.29, 0.11, 0, 0x2050ff)];
  const m = merge(parts), g = new THREE.InstancedBufferGeometry();
  for (const k of ['position', 'normal', 'color']) g.setAttribute(k, m.attributes[k]);
  return g;
}
export function lightBarMaterial() {
  const P = attribute('lP', 'vec4') as any, F = attribute('lF', 'vec4') as any;
  const vC = varyingProperty('vec3', 'lbC'), vN = varyingProperty('vec3', 'lbN'), vE = varyingProperty('vec3', 'lbE');
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.3, metalness: 0.1 });
  m.positionNode = Fn(() => {
    const p: any = positionGeometry, n: any = normalGeometry, c = cos(P.w), s = sin(P.w), col: any = attribute('color', 'vec3');
    // the red lamp and the blue one take turns, a double flash each
    const ph = time.mul(7).add(F.x), red = col.x.greaterThan(0.5), blue = col.z.greaterThan(0.5).and(col.x.lessThan(0.5));
    const a = step(float(0.2), sin(ph)).mul(step(float(0), sin(ph.mul(4)))), b = step(float(0.2), sin(ph.add(Math.PI))).mul(step(float(0), sin(ph.mul(4))));
    vE.assign(select(red, vec3(1, 0.08, 0.05).mul(a), select(blue, vec3(0.1, 0.25, 1).mul(b), vec3(0, 0, 0))).mul(F.y).mul(9));
    vC.assign(max(col.mul(0.35), vec3(0.02, 0.02, 0.02)));
    vN.assign(vec3(c.mul(n.x).add(s.mul(n.z)), n.y, s.negate().mul(n.x).add(c.mul(n.z))));
    return vec3(P.x.add(c.mul(p.x)).add(s.mul(p.z)), P.y.add(p.y), P.z.sub(s.mul(p.x)).add(c.mul(p.z)));
  })();
  m.normalNode = transformNormalToView(normalize(vN));
  m.colorNode = vC; m.emissiveNode = vE;
  return m;
}
/** is the red lamp of a bar with this phase lit now (the same rule as the shader, for the halos) */
export function flashOn(t: number, phase: number, red: boolean) {
  const ph = t * 7 + phase + (red ? 0 : Math.PI);
  return Math.sin(ph) > 0.2 && Math.sin((t * 7 + phase) * 4) > 0;
}
