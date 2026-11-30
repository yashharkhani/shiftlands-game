// Street trees, palms and parked cars: one instanced geometry and one material each, placed by two per-instance vec4.
// Trees: a trunk and a crown of leaf cards (alpha cut-outs of a leaf cluster, public/tex/leaves.webp) with normals
// pointing out from the crown's middle, so it shades as one soft volume; conifers stretch the crown.
// Palms: a tall ringed trunk and nine arched fronds (public/tex/palm.webp). Both sway a little in the wind.
// Cars: a body, a glass cabin with a painted roof, two axles; tail lights, number plates and window glints are painted in
// the shader from the car's own coordinates. Three shapes from one mesh (saloon, hatch, SUV) by scaling.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, float, vec2, vec3 as vec3_, sin, cos, abs, mix, smoothstep, step, select, normalize, fract, floor, attribute, positionGeometry, normalGeometry, varyingProperty, transformNormalToView, texture, uv, time } from 'three/tsl';
import { cityTextures } from './surface';

const vec3: any = vec3_;
const decode = (t: any) => vec3(floor(t.div(65536)), floor(t.div(256)).mod(256), t.mod(256)).div(255);
/** place a local vertex by an instance's (x, y, z, yaw) */
const placeAt = (P: any, l: any) => { const c = cos(P.w), s = sin(P.w); return vec3(P.x.add(c.mul(l.x)).add(s.mul(l.z)), P.y.add(l.y), P.z.sub(s.mul(l.x)).add(c.mul(l.z))); };
const turn = (P: any, n: any) => { const c = cos(P.w), s = sin(P.w); return vec3(c.mul(n.x).add(s.mul(n.z)), n.y, s.negate().mul(n.x).add(c.mul(n.z))); };

function merge(parts: Array<{ g: THREE.BufferGeometry; part: number }>) {
  const pos: number[] = [], nrm: number[] = [], prt: number[] = [], uvs: number[] = [], idx: number[] = [];
  for (const { g, part } of parts) {
    const o = pos.length / 3, p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nrm.push(n.getX(i), n.getY(i), n.getZ(i)); prt.push(part); uvs.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0); }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(o + g.index.getX(i)); else for (let i = 0; i < p.count; i++) idx.push(o + i);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('part', new THREE.Float32BufferAttribute(prt, 1)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(idx);
  return g;
}
/** a quad (two triangles) from four corners, uv (0,0) (1,0) (1,1) (0,1), with the given normals */
function quads(list: Array<{ p: number[][]; n: number[][] }>) {
  const pos: number[] = [], nrm: number[] = [], uvs: number[] = [], idx: number[] = [];
  for (const q of list) { const o = pos.length / 3; for (let k = 0; k < 4; k++) { pos.push(...q.p[k]); nrm.push(...q.n[k]); } uvs.push(0, 0, 1, 0, 1, 1, 0, 1); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(idx);
  return g;
}

export function treeGeometry() {
  // nine leaf cards round the crown's middle (on a Fibonacci sphere), each facing out; normals from the middle
  const C = [0, 4.7, 0], R = 1.05, S = 1.9, cards: Array<{ p: number[][]; n: number[][] }> = [];
  for (let i = 0; i < 9; i++) {
    const y = 1 - (i + 0.5) / 9 * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996;
    const n = new THREE.Vector3(Math.cos(a) * r, y * 0.8, Math.sin(a) * r).normalize();
    const t1 = new THREE.Vector3().crossVectors(n, Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize(), t2 = new THREE.Vector3().crossVectors(n, t1);
    const c = new THREE.Vector3(C[0], C[1], C[2]).addScaledVector(n, R);
    const corner = (u: number, v: number) => { const q = c.clone().addScaledVector(t1, u * S).addScaledVector(t2, v * S); return [q.x, q.y, q.z]; };
    const nn = (p: number[]) => { const v = new THREE.Vector3(p[0] - C[0], (p[1] - C[1]) * 1.2, p[2] - C[2]).normalize(); return [v.x, v.y, v.z]; };
    const ps = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    cards.push({ p: ps, n: ps.map(nn) });
  }
  const trunk = new THREE.CylinderGeometry(0.15, 0.24, 4.2, 5, 1, true); trunk.translate(0, 2.1, 0);
  return merge([{ g: trunk, part: 0 }, { g: quads(cards), part: 1 }]);
}
export function palmGeometry() {
  // a trunk 8 m tall (scaled per instance) and nine fronds, each two cards: rising from the crown, then drooping
  const trunk = new THREE.CylinderGeometry(0.17, 0.26, 8, 6, 4, true); trunk.translate(0, 4, 0);
  const fr: Array<{ p: number[][]; n: number[][] }> = [], top = 8;
  for (let i = 0; i < 9; i++) {
    const a = i * 0.698 + (i % 2) * 0.2, dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx, w = 0.75 + (i % 3) * 0.1;
    const P = (r: number, y: number, s: number) => [dx * r + sx * s, top + y, dz * r + sz * s];
    const up = [0, 1, 0];
    // inner card: out 2.6 m, up 0.6; outer: out to 5 m, down 1.8 (the frond texture runs along u from base to tip)
    const half = (r0: number, y0: number, r1: number, y1: number, u0: number, u1: number) => {
      const p = [P(r0, y0, -w), P(r1, y1, -w), P(r1, y1, w), P(r0, y0, w)];
      fr.push({ p, n: [up, up, up, up] });
      return [u0, u1];
    };
    half(0, 0.1, 2.6, 0.7, 0, 0.5); half(2.6, 0.7, 5, -1.1, 0.5, 1);
  }
  const g = quads(fr);
  // the frond texture is one frond along u: the first card gets its first half, the second the rest
  const t = g.attributes.uv; for (let q = 0; q < fr.length; q++) { const h = q % 2 === 0 ? [0, 0.5] : [0.5, 1]; for (let k = 0; k < 4; k++) t.setX(q * 4 + k, k === 0 || k === 3 ? h[0] : h[1]); }
  return merge([{ g: trunk, part: 0 }, { g, part: 1 }]);
}

/** trees (pool 'trees') and palms (pool 'palms'): kind in tS.w (0 broadleaf, 1 conifer) */
export function treeMaterial(palm = false) {
  const P = attribute('tP', 'vec4') as any, S = attribute('tS', 'vec4') as any;
  const vC = varyingProperty('vec3', 'tC'), vN = varyingProperty('vec3', 'tN'), vH = varyingProperty('float', 'tH'), vP = varyingProperty('float', 'tPt');
  const TX = cityTextures();
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.45 });
  m.positionNode = Fn(() => {
    const g = positionGeometry as any, part = attribute('part', 'float') as any, leafy = part.greaterThan(0.5), con = step(float(0.5), S.w).mul(palm ? 0 : 1);
    // conifers: a narrow tall crown
    const sxz = select(leafy, mix(float(1), float(0.62), con), float(1)), syk = select(leafy, mix(float(1), float(1.75), con), float(1));
    // wind: the leaves sway, more at the tips and the top
    const ph = P.x.mul(0.37).add(P.z.mul(0.29)), sway = sin(time.mul(1.3).add(ph)).mul(0.5).add(sin(time.mul(2.7).add(ph.mul(1.7))).mul(0.25));
    const bend = select(leafy, g.y.sub(palm ? 7 : 3).max(0).mul(palm ? 0.06 : 0.025).mul(sway), float(0));
    const l = vec3(g.x.mul(sxz).add(bend), g.y.mul(syk).mul(S.y), g.z.mul(sxz).add(bend.mul(0.6))).mul(S.x);
    const leaf = decode(S.z).mul(mix(float(1), float(0.62), con));
    vC.assign(select(leafy, leaf, vec3(0.22, 0.17, 0.12)));
    vN.assign(turn(P, normalGeometry)); vH.assign(g.y.sub(palm ? 6 : 2.6).div(palm ? 3 : 4.4)); vP.assign(part);
    return placeAt(P, l);
  })();
  m.normalNode = transformNormalToView(normalize(vN));
  const leafT = texture(palm ? TX.palm : TX.leaves, uv());
  const barkT = texture(palm ? TX.bark : TX.bark, vec2(uv().x.mul(palm ? 2 : 1), uv().y.mul(palm ? 4 : 1.5)));
  const isLeaf = vP.greaterThan(0.5);
  // leaves: the texture's own greens, nudged towards each tree's tint; darker underneath and inside the crown
  const leafC = leafT.rgb.mul(mix(vec3(1, 1, 1), vC.div(vec3(0.3, 0.45, 0.18)), 0.35)).mul(mix(float(0.55), float(1.3), smoothstep(float(0), float(1), vH)));
  m.colorNode = select(isLeaf, leafC, barkT.rgb.mul(palm ? 0.9 : 0.6));
  m.opacityNode = select(isLeaf, leafT.a, float(1));
  void abs; void fract;
  return m;
}

/** a side profile (z, y) extruded across to half width w, flat sides; edges listed in `glass` are glass (part 1).
 *  Faces are turned to point away from the profile's middle. */
function extrude(P: Array<[number, number]>, w: number, glass: number[]) {
  const pos: number[] = [], part: number[] = [];
  const tri = (a: number[], b: number[], c: number[], pt: number) => { pos.push(...a, ...b, ...c); part.push(pt, pt, pt); };
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(P.map(([z, y]) => new THREE.Vector2(z, y)), [])) for (const s of [1, -1]) {
    const v = (k: number) => [s * w, P[k][1], P[k][0]]; tri(v(a), v(b), v(c), 0);
  }
  for (let k = 0; k < P.length; k++) {
    const A = P[k], B = P[(k + 1) % P.length], pt = glass.includes(k) ? 1 : 0;
    tri([-w, A[1], A[0]], [w, A[1], A[0]], [w, B[1], B[0]], pt); tri([-w, A[1], A[0]], [w, B[1], B[0]], [-w, B[1], B[0]], pt);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  let my = 0, mz = 0; for (const [z, y] of P) { mz += z / P.length; my += y / P.length; }
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i += 3) {
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3 - my, cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3 - mz;
    if (n.getX(i) * cx + n.getY(i) * cy + n.getZ(i) * cz < 0) { // inward: swap two corners, flip the normals
      for (const q of [0, 1, 2]) n.setXYZ(i + q, -n.getX(i + q), -n.getY(i + q), -n.getZ(i + q));
      const x1 = p.getX(i + 1), y1 = p.getY(i + 1), z1 = p.getZ(i + 1); p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)); p.setXYZ(i + 2, x1, y1, z1);
    }
  }
  return { g, part };
}
/** a car: the body (bumpers, bonnet, boot) and a narrower cabin (windscreen and rear window glass, part 1), each a side
 *  profile extruded across; two dark axle blocks under it are the wheels (part 2) */
export function carGeometry() {
  const body = extrude([[-2.22, 0.3], [2.22, 0.3], [2.26, 0.62], [2.05, 0.8], [1.05, 0.94], [-1.65, 0.98], [-2.2, 0.9], [-2.28, 0.6]], 0.92, []);
  const cab = extrude([[1.1, 0.93], [0.3, 1.38], [-0.75, 1.4], [-1.7, 0.97]], 0.78, [0, 2]);
  const ax1 = new THREE.BoxGeometry(1.8, 0.64, 0.66); ax1.translate(0, 0.32, 1.38);
  const ax2 = new THREE.BoxGeometry(1.8, 0.64, 0.66); ax2.translate(0, 0.32, -1.38);
  const out = merge([{ g: body.g, part: 0 }, { g: cab.g, part: 0 }, { g: ax1, part: 2 }, { g: ax2, part: 2 }]);
  // the per-face parts of the body and cabin (glass)
  const pa = out.attributes.part, pp = [...body.part, ...cab.part]; for (let i = 0; i < pp.length; i++) pa.setX(i, pp[i]);
  return out;
}
export function carMaterial() {
  const P = attribute('cP', 'vec4') as any, M = attribute('cM', 'vec4') as any;
  const vL = varyingProperty('vec3', 'cL'), vN = varyingProperty('vec3', 'cNl'), vW = varyingProperty('vec3', 'cNw'), vPt = varyingProperty('float', 'cPt'), vT = varyingProperty('vec3', 'cT');
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.3, metalness: 0.5 });
  m.positionNode = Fn(() => {
    const g = positionGeometry as any, k = M.y;
    // saloon, hatch, SUV
    const sz = select(k.lessThan(0.5), float(1), select(k.lessThan(1.5), float(0.88), float(1.04))), sy = select(k.lessThan(0.5), float(1), select(k.lessThan(1.5), float(1.04), float(1.2)));
    const l = vec3(g.x.mul(select(k.greaterThan(1.5), float(1.05), float(1))), g.y.mul(sy), g.z.mul(sz));
    vL.assign(g); vN.assign(normalGeometry); vW.assign(turn(P, normalGeometry)); vPt.assign(attribute('part', 'float')); vT.assign(decode(M.x));
    return placeAt(P, l);
  })();
  m.normalNode = transformNormalToView(normalize(vW));
  // glass: the windscreen and rear window, and the side windows above the waist between the pillars
  const sideWin = abs(vN.x).greaterThan(0.7).and(vL.y.greaterThan(0.99)).and(vL.y.lessThan(1.32)).and(vL.z.greaterThan(vL.y.sub(0.98).mul(-0.75).sub(1.62))).and(vL.z.lessThan(float(0.98).sub(vL.y.sub(0.98).mul(1.5))));
  const glassSide = vPt.greaterThan(0.5).and(vPt.lessThan(1.5)).or(sideWin.and(vPt.lessThan(0.5)));
  const tyre = vPt.greaterThan(1.5);
  const rear = vN.z.lessThan(-0.7).and(vPt.lessThan(0.5)), front = vN.z.greaterThan(0.5).and(vPt.lessThan(0.5));
  const lampBand = smoothstep(float(0.64), float(0.68), vL.y).mul(smoothstep(float(0.86), float(0.82), vL.y)).mul(smoothstep(float(0.42), float(0.5), abs(vL.x)));
  const plate = smoothstep(float(0.28), float(0.25), abs(vL.x)).mul(smoothstep(float(0.4), float(0.44), vL.y)).mul(smoothstep(float(0.62), float(0.58), vL.y));
  let c: any = vT;
  c = select(glassSide, vec3(0.03, 0.035, 0.045), c);
  c = select(tyre, vec3(0.025, 0.025, 0.028), c);
  c = select(rear.or(front), mix(c, vec3(0.85, 0.85, 0.8), plate), c);
  m.colorNode = c;
  m.emissiveNode = select(rear, vec3(1.1, 0.05, 0.03).mul(lampBand), select(front, vec3(0.5, 0.48, 0.42).mul(lampBand), vec3(0, 0, 0)));
  m.roughnessNode = select(glassSide, float(0.05), select(tyre, float(0.9), float(0.28)));
  m.metalnessNode = select(glassSide.or(tyre), float(0), float(0.55));
  void fract;
  return m;
}
