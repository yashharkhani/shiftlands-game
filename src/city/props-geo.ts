// Street trees, palms and parked cars: one instanced geometry and one material each, placed by two per-instance vec4.
// Trees: a trunk and a crown of leaf cards (alpha cut-outs of a leaf cluster, public/tex/leaves.webp) with normals
// pointing out from the crown's middle, so it shades as one soft volume; conifers stretch the crown.
// Palms: a tall ringed trunk and nine arched fronds (public/tex/palm.webp). Both sway a little in the wind.
// Parked cars: saloon, hatchback, SUV, van and taxi from Gemini reference sheets, a smooth body of about 390 triangles
// with the sheet's photo views projected on it (see the cars section below and scripts/cars.mjs).
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, float, vec2, vec3 as vec3_, sin, cos, abs, mix, smoothstep, step, select, normalize, fract, floor, attribute, positionGeometry, normalGeometry, varyingProperty, transformNormalToView, texture, uv, time, textureLoad, ivec2, uniformArray, round, clamp, pow, max, min, dot } from 'three/tsl';
import { cityTextures } from './surface';
import { CAR_TYPES, CAR_ATLAS } from './car-shapes';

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

// ---------------------------------------------------------------- parked cars
// Built from Gemini reference sheets (scripts/cars.mjs: car-shapes.ts and public/tex/cars.webp). Every type has the same
// mesh layout: 14 stations along the car, each a ring of 11 points (up the left side, over the roof, down the right),
// an underside, flat end caps, and two axles of wheels. Each type's positions and normals sit in a small float texture
// (two rows per type), and the vertex shader reads the instance's type there, so all types are one instanced draw.
// The colour is the sheet's own photo views projected onto the body (side, plan, front, rear, blended by the normal);
// silver paint takes the instance's colour, the taxi keeps its livery.
const RING = [0, 0.38, 0.72, 0.9, 1]; // ring heights up each side, as a share from the sill to the top
const SEG = 10; // wheel segments
type CarType = (typeof CAR_TYPES)[number];
/** one type's mesh (positions, normals) in the shared layout, and the layout itself (index, part, vertex id) */
function carMesh(t: CarType) {
  const pos: number[] = [], part: number[] = [], idx: number[] = [];
  const v = (x: number, y: number, z: number, pt: number) => { pos.push(x, y, z); part.push(pt); return pos.length / 3 - 1; };
  const wfAt = (y: number) => { const f = Math.min(1, Math.max(0, y / t.H)) * (t.wf.length - 1), i = Math.floor(f), k = f - i; return t.wf[i] + ((t.wf[Math.min(i + 1, t.wf.length - 1)] ?? 0) - t.wf[i]) * k; };
  const ring = (s: CarType['stations'][number]) => {
    const side = (sg: number) => RING.map((f, k) => { const y = s.yb + (s.yt - s.yb) * f; return [sg * s.hw * wfAt(y) * (k === 4 ? 0.9 : 1), y, s.z]; });
    return [...side(1), [0, s.yt + 0.015, s.z], ...side(-1).reverse()];
  };
  const rings = t.stations.map(ring), R = rings[0].length, NS = rings.length;
  // body: rings joined station to station
  const base = pos.length / 3;
  for (const r of rings) for (const p of r) v(p[0], p[1], p[2], 0);
  for (let i = 0; i + 1 < NS; i++) for (let j = 0; j + 1 < R; j++) {
    const a = base + i * R + j, b = a + 1, c = a + R + 1, d = a + R; idx.push(a, b, c, a, c, d);
  }
  // underside (own vertices, part 1): the bottom edge of each ring, right to left
  const ub = pos.length / 3;
  for (const r of rings) { const L0 = r[0], R0 = r[R - 1]; v(R0[0], R0[1], R0[2], 1); v(L0[0], L0[1], L0[2], 1); }
  for (let i = 0; i + 1 < NS; i++) { const a = ub + i * 2, b = a + 1, c = a + 3, d = a + 2; idx.push(a, b, c, a, c, d); }
  // end caps (own vertices: flat), rear facing -z, front facing +z
  for (const [r, front] of [[rings[0], false], [rings[NS - 1], true]] as const) {
    const o = pos.length / 3; let cx = 0, cy = 0; for (const p of r) { cx += p[0] / R; cy += p[1] / R; }
    v(cx, cy, r[0][2], 0); for (const p of r) v(p[0], p[1], p[2], 0);
    for (let j = 0; j < R; j++) { const a = o + 1 + j, b = o + 1 + (j + 1) % R; if (front) idx.push(o, a, b); else idx.push(o, b, a); }
  }
  // wheels: a cylinder across each axle (tread part 2, caps part 3, the caps take the side view's wheel)
  for (const w of t.wheels) {
    const tw = t.W / 2 * 0.86, o = pos.length / 3;
    for (let k = 0; k <= SEG; k++) { const a = k / SEG * Math.PI * 2, y = w.r + Math.sin(a) * w.r, z = w.z + Math.cos(a) * w.r; v(tw, y, z, 2); v(-tw, y, z, 2); }
    for (let k = 0; k < SEG; k++) { const a = o + k * 2; idx.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    for (const sg of [1, -1]) {
      const c = v(sg * tw, w.r, w.z, 3), r0 = pos.length / 3;
      for (let k = 0; k < SEG; k++) { const a = k / SEG * Math.PI * 2; v(sg * tw, w.r + Math.sin(a) * w.r, w.z + Math.cos(a) * w.r, 3); }
      for (let k = 0; k < SEG; k++) { const a = r0 + k, b = r0 + (k + 1) % SEG; if (sg > 0) idx.push(c, b, a); else idx.push(c, a, b); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return { g, part, idx };
}
let carData: THREE.DataTexture | null = null, carBase: { meshes: ReturnType<typeof carMesh>[]; n: number } | null = null;
/** all parked-car types in one instanced geometry: the layout, with a vertex id to read each type's shape by (a new
 *  geometry each call, for another pool such as the police's; the shapes are made once) */
export function carGeometry() {
  if (carBase) return layoutGeometry(carBase.meshes, carBase.n);
  const meshes = CAR_TYPES.map(carMesh), n = meshes[0].g.attributes.position.count;
  carBase = { meshes, n };
  // every type's positions and normals: row 2t positions, 2t + 1 normals
  const data = new Float32Array(n * CAR_TYPES.length * 2 * 4);
  meshes.forEach((m, t) => {
    if (m.g.attributes.position.count !== n) throw new Error('car types differ in layout');
    const p = m.g.attributes.position, q = m.g.attributes.normal;
    for (let i = 0; i < n; i++) {
      data.set([p.getX(i), p.getY(i), p.getZ(i), 1], ((t * 2) * n + i) * 4);
      data.set([q.getX(i), q.getY(i), q.getZ(i), 0], ((t * 2 + 1) * n + i) * 4);
    }
  });
  carData = new THREE.DataTexture(data, n, CAR_TYPES.length * 2, THREE.RGBAFormat, THREE.FloatType);
  carData.magFilter = carData.minFilter = THREE.NearestFilter; carData.needsUpdate = true;
  return layoutGeometry(meshes, n);
}
function layoutGeometry(meshes: ReturnType<typeof carMesh>[], n: number) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', meshes[0].g.attributes.position); g.setAttribute('normal', meshes[0].g.attributes.normal);
  g.setAttribute('part', new THREE.Float32BufferAttribute(meshes[0].part, 1));
  g.setAttribute('vid', new THREE.Float32BufferAttribute(Array.from({ length: n }, (_, i) => i), 1));
  g.setIndex(meshes[0].idx);
  return g;
}
export function carMaterial() {
  if (!carData) carGeometry();
  const P = attribute('cP', 'vec4') as any, M = attribute('cM', 'vec4') as any;
  const vL = varyingProperty('vec3', 'cL'), vN = varyingProperty('vec3', 'cNl'), vW = varyingProperty('vec3', 'cNw'), vPt = varyingProperty('float', 'cPt'), vT = varyingProperty('vec3', 'cT'), vK = varyingProperty('float', 'cK'), vLv = varyingProperty('float', 'cLv');
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.35, metalness: 0.3 });
  m.positionNode = Fn(() => {
    const k = M.y.toInt(), id = (attribute('vid', 'float') as any).toInt();
    const lp = (textureLoad(carData!, ivec2(id, k.mul(2))) as any).xyz, ln = (textureLoad(carData!, ivec2(id, k.mul(2).add(1))) as any).xyz;
    vL.assign(lp); vN.assign(ln); vW.assign(turn(P, ln)); vPt.assign(attribute('part', 'float')); vK.assign(M.y); vLv.assign(M.z);
    vT.assign(pow(decode(M.x), vec3(2.2, 2.2, 2.2))); // the palette is sRGB; the textures are linear
    return placeAt(P, lp);
  })();
  m.normalNode = transformNormalToView(normalize(vW));
  // the photo views: each type's row in the atlas; side, plan, front, rear cells, blended by the normal
  const D1 = uniformArray(CAR_TYPES.map(t => new THREE.Vector4(t.L, t.H, t.Wt, t.Wf)), 'vec4'), D2 = uniformArray(CAR_TYPES.map(t => new THREE.Vector4(t.Wr, t.paint, t.tint, 0)), 'vec4');
  const ki = round(vK).toInt(), d1 = D1.element(ki) as any, d2 = D2.element(ki) as any;
  const p = vL, n = normalize(vN), A = CAR_ATLAS, row = vK;
  const cell = (u: any, vv: any, c: number) => vec2(float(A.cells[c][0]).add(clamp(u, 0.003, 0.997).mul(A.cells[c][1])).div(A.size),
    float(1).sub(row.add(float(1).sub(clamp(vv, 0.003, 0.997))).mul(A.row / A.size)));
  const TX = cityTextures(), zU = p.z.div(d1.x).add(0.5), yV = p.y.div(d1.y);
  const tS = texture(TX.cars, cell(zU, yV, 0)).rgb, tT = texture(TX.cars, cell(zU, p.x.div(d1.z).add(0.5), 1)).rgb;
  const tF = texture(TX.cars, cell(p.x.div(d1.w).add(0.5), yV, 2)).rgb, tR = texture(TX.cars, cell(p.x.negate().div(d2.x).add(0.5), yV, 3)).rgb;
  const capW = vPt.greaterThan(2.5); // wheel caps: the side view only
  const wS = select(capW, float(1), pow(abs(n.x), float(3))), wT = select(capW, float(0), pow(max(n.y, 0), float(3)));
  const wF = select(capW, float(0), pow(max(n.z, 0), float(3))), wR = select(capW, float(0), pow(max(n.z.negate(), 0), float(3)));
  const sum = wS.add(wT).add(wF).add(wR).max(1e-4);
  const ph = tS.mul(wS).add(tT.mul(wT)).add(tF.mul(wF)).add(tR.mul(wR)).div(sum).toVar();
  // silver paint takes the car's colour: unsaturated, fairly bright texels, scaled by the sheet's paint brightness
  const mx = max(max(ph.x, ph.y), ph.z), mn = min(min(ph.x, ph.y), ph.z), sat = mx.sub(mn).div(mx.max(1e-3)), l = dot(ph, vec3(0.299, 0.587, 0.114));
  const paint = smoothstep(float(0.2), float(0.08), sat).mul(smoothstep(float(0.1), float(0.22), l)).mul(d2.z);
  let c: any = mix(ph, vT.mul(l.div(pow(d2.y, float(2.2)))).min(1.2), paint);
  // (cM.z = 1) a painted police livery: navy below the waist, white above, on the paint only
  const waist = smoothstep(float(0.5), float(0.47), p.y.div(d1.y)).mul(paint).mul(vLv);
  c = mix(c, vec3(0.012, 0.022, 0.06).mul(l.div(pow(d2.y, float(2.2))).mul(3)).min(0.08), waist);
  c = select(vPt.greaterThan(0.5).and(vPt.lessThan(1.5)), vec3(0.015, 0.015, 0.017), c);   // underside
  c = select(vPt.greaterThan(1.5).and(vPt.lessThan(2.5)), vec3(0.03, 0.03, 0.032), c);    // tyre tread
  m.colorNode = c;
  // glossy paint and glass (dark texels above the waist), matt tyres and trim low down
  const dark = smoothstep(float(0.06), float(0.02), l), upper = smoothstep(float(0.45), float(0.6), p.y.div(d1.y));
  m.roughnessNode = select(vPt.greaterThan(0.5), float(0.85), mix(mix(float(0.32), float(0.75), dark), float(0.06), dark.mul(upper)));
  m.metalnessNode = select(vPt.greaterThan(0.5), float(0), mix(mix(float(0.35), float(0), dark), float(0.4), dark.mul(upper)));
  return m;
}
