// Street trees, palms and parked cars: one instanced geometry and one material each, placed by two per-instance vec4.
// Trees: a trunk and a crown of leaf cards (alpha cut-outs of a leaf cluster, public/tex/leaves.webp) with normals
// pointing out from the crown's middle, so it shades as one soft volume; conifers stretch the crown.
// Palms: a tall ringed trunk and nine arched fronds (public/tex/palm.webp). Both sway a little in the wind.
// Parked cars: saloon, hatchback, SUV, van and taxi from Gemini reference sheets, with the sheet's photo views projected
// on a body built from their outlines: a detailed body (about 2000 triangles, wheel arches, round 3D wheels) near the
// focus and for the police, a plain one (about 450) further off (see the cars section below and scripts/cars.mjs).
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, float, vec2, vec3 as vec3_, sin, cos, abs, mix, smoothstep, step, select, normalize, fract, floor, attribute, positionGeometry, normalGeometry, varyingProperty, transformNormalToView, texture, uv, time, textureLoad, ivec2, uniformArray, uniform, round, clamp, pow, max, min, dot, length } from 'three/tsl';
import { cityTextures } from './surface';
import { CAR_TYPES, CAR_ATLAS, POLICE_BAND } from './car-shapes';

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
// mesh layout: stations along the car, each a ring of points (up the left side, across the roof, down the right), an
// underside, flat end caps (the end stations are the bumpers' small tips), and two axles of wheels. At each station the
// body is as high as the side view, as wide as the plan view, and narrows up its height as the front and rear views do;
// over each wheel its bottom rises into an arch, and the wheel (a cylinder whose ends take the side view's wheel) shows.
// Two layouts: the detailed body (40 stations, 14 points up each side and 5 across the roof, 16-sided wheels) and the
// plain one (14 of those stations, 5 up each side, 1 on the roof, 10-sided wheels). Each type's positions and normals sit
// in a small float texture per layout (two rows per type), and the vertex shader reads the instance's type there, so all
// types are one instanced draw. The colour is the sheet's photo views projected onto the body (side, plan, front, rear,
// blended by the normal); the paint (carmask.webp, cleaned of speckle) takes the instance's colour, the taxi and the
// police keep their own.
const RING_LO = [0, 0.38, 0.72, 0.9, 1], RING_HI = [0, 0.05, 0.12, 0.21, 0.31, 0.42, 0.52, 0.61, 0.7, 0.78, 0.85, 0.91, 0.96, 1];
const ROOF_LO = [0], ROOF_HI = [0.62, 0.32, 0, -0.32, -0.62]; // across the roof, as shares of its half width
type CarType = (typeof CAR_TYPES)[number];
/** one type's mesh (positions, normals) in the shared layout, and the layout itself (index, part, vertex id) */
function carMesh(t: CarType, hi: boolean) {
  const pos: number[] = [], part: number[] = [], idx: number[] = [];
  const v = (x: number, y: number, z: number, pt: number) => { pos.push(x, y, z); part.push(pt); return pos.length / 3 - 1; };
  const prof = (w: readonly number[], y: number) => { const f = Math.min(1, Math.max(0, y / t.H)) * (w.length - 1), i = Math.floor(f), k = f - i; return w[i] + ((w[Math.min(i + 1, w.length - 1)] ?? 0) - w[i]) * k; };
  const halfW = (hw: number, y: number) => hw * Math.min(prof(t.wf, y), prof(t.wr, y));
  const RING = hi ? RING_HI : RING_LO, ROOF = hi ? ROOF_HI : ROOF_LO, SEG = hi ? 16 : 10;
  const ST = (hi ? t.stations : t.lo.map(i => t.stations[i])) as readonly (readonly number[])[];
  const ring = ([z, yt, yb, hw]: readonly number[]) => {
    // (the side view's outline is the roof's middle: the roof's edges are a little below it, never above)
    const drop = Math.min(0.03, (yt - yb) * 0.04), ytS = yt - drop;
    const side = (sg: number) => RING.map((f, k) => { const y = yb + (ytS - yb) * f; return [sg * halfW(hw, y) * (k === RING.length - 1 ? 0.92 : 1), y, z]; });
    const wTop = halfW(hw, ytS) * 0.92, roof = ROOF.map(f => [f * wTop, yt - drop * f * f, z]);
    return [...side(1), ...roof, ...side(-1).reverse()];
  };
  const rings = ST.map(ring), R = rings[0].length, NS = rings.length;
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
  // wheels: a cylinder across each axle, its ends just inside the body's sides (tread part 2, ends part 3: the ends
  // take the side view's wheel)
  for (const w of t.wheels) {
    const tw = t.W / 2 - 0.055, o = pos.length / 3;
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
interface CarSet { meshes: ReturnType<typeof carMesh>[]; n: number; data: THREE.DataTexture }
const carSets: Record<'lo' | 'hi', CarSet | null> = { lo: null, hi: null };
function carSet(hi: boolean): CarSet {
  const key = hi ? 'hi' : 'lo', have = carSets[key];
  if (have) return have;
  const meshes = CAR_TYPES.map(t => carMesh(t, hi)), n = meshes[0].g.attributes.position.count;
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
  const tex = new THREE.DataTexture(data, n, CAR_TYPES.length * 2, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.needsUpdate = true;
  return (carSets[key] = { meshes, n, data: tex });
}
/** all car types in one instanced geometry: the layout, with a vertex id to read each type's shape by (a new geometry
 *  each call, for another pool such as the police's; the shapes are made once). `hi`: the detailed body */
export function carGeometry(hi = false) {
  const set = carSet(hi), g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', set.meshes[0].g.attributes.position); g.setAttribute('normal', set.meshes[0].g.attributes.normal);
  g.setAttribute('part', new THREE.Float32BufferAttribute(set.meshes[0].part, 1));
  g.setAttribute('vid', new THREE.Float32BufferAttribute(Array.from({ length: set.n }, (_, i) => i), 1));
  g.setIndex(set.meshes[0].idx);
  return g;
}
/** the police lettering: POLICE in heavy capitals, white on clear (made once, on a canvas) */
let letters: THREE.CanvasTexture | null = null;
function policeLetters() {
  if (letters) return letters;
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256;
  const g = cv.getContext('2d')!; g.clearRect(0, 0, 1024, 256);
  g.font = '900 200px "Arial Black", "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
  const w = g.measureText('POLICE').width, k = Math.min(1, 980 / w); // (as wide as the canvas allows)
  g.setTransform(k, 0, 0, 1, 512 * (1 - k), 0); g.fillText('POLICE', 512, 134);
  letters = new THREE.CanvasTexture(cv); letters.generateMipmaps = true; letters.minFilter = THREE.LinearMipmapLinearFilter; letters.anisotropy = 8;
  return letters;
}
/** the cars' material. `hi`: for the detailed body. `lod`: drawn only beyond ('far') or within ('near') `userData.lodR`
 *  of `userData.lodC` (in the mesh's own coordinates), so the two bodies take turns by distance; else always */
export function carMaterial(o: { hi?: boolean; lod?: 'near' | 'far' } = {}) {
  const set = carSet(!!o.hi), lodC = uniform(new THREE.Vector3()), lodR = uniform(70);
  const P = attribute('cP', 'vec4') as any, M = attribute('cM', 'vec4') as any;
  const vL = varyingProperty('vec3', 'cL'), vN = varyingProperty('vec3', 'cNl'), vW = varyingProperty('vec3', 'cNw'), vPt = varyingProperty('float', 'cPt'), vT = varyingProperty('vec3', 'cT'), vK = varyingProperty('float', 'cK'), vLv = varyingProperty('float', 'cLv');
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.35, metalness: 0.3 });
  m.positionNode = Fn(() => {
    const k = M.y.toInt(), id = (attribute('vid', 'float') as any).toInt();
    const lp = (textureLoad(set.data, ivec2(id, k.mul(2))) as any).xyz, ln = (textureLoad(set.data, ivec2(id, k.mul(2).add(1))) as any).xyz;
    vL.assign(lp); vN.assign(ln); vW.assign(turn(P, ln)); vPt.assign(attribute('part', 'float')); vK.assign(M.y); vLv.assign(M.z);
    vT.assign(pow(decode(M.x), vec3(2.2, 2.2, 2.2))); // the palette is sRGB; the textures are linear
    const at = placeAt(P, lp);
    if (!o.lod) return at;
    const d = length(vec2(P.x.sub(lodC.x), P.z.sub(lodC.z))), hide = o.lod === 'far' ? d.lessThan(lodR) : d.greaterThanEqual(lodR);
    return select(hide, vec3(0, -1e4, 0), at);
  })();
  m.userData.lodC = lodC; m.userData.lodR = lodR;
  m.normalNode = transformNormalToView(normalize(vW));
  // the photo views: each type's row in the atlas; side, plan, front, rear cells, blended by the normal
  const D1 = uniformArray(CAR_TYPES.map(t => new THREE.Vector4(t.L, t.H, t.Wt, t.Wf)), 'vec4'), D2 = uniformArray(CAR_TYPES.map(t => new THREE.Vector4(t.Wr, t.paint, t.tint, 0)), 'vec4');
  const ki = round(vK).toInt(), d1 = D1.element(ki) as any, d2 = D2.element(ki) as any;
  const p = vL, n = normalize(vN), A = CAR_ATLAS, row = vK;
  const cell = (u: any, vv: any, c: number) => vec2(float(A.cells[c][0]).add(clamp(u, 0.003, 0.997).mul(A.cells[c][1])).div(A.size),
    float(1).sub(row.add(float(1).sub(clamp(vv, 0.003, 0.997))).mul(A.row / A.size)));
  const TX = cityTextures(), zU = p.z.div(d1.x).add(0.5), yV = p.y.div(d1.y);
  const uS = cell(zU, yV, 0), uT = cell(zU, p.x.div(d1.z).add(0.5), 1), uF = cell(p.x.div(d1.w).add(0.5), yV, 2), uR = cell(p.x.negate().div(d2.x).add(0.5), yV, 3);
  const tS = texture(TX.cars, uS).rgb, tT = texture(TX.cars, uT).rgb, tF = texture(TX.cars, uF).rgb, tR = texture(TX.cars, uR).rgb;
  const capW = vPt.greaterThan(2.5); // wheel caps: the side view only
  // (sharp: each surface takes the view that faces it, with a narrow blend round the corners; the plan view only for
  // what is nearly level, the roof, bonnet and boot lid: the glass leaning in up the sides is the side view's)
  const wS = select(capW, float(1), pow(abs(n.x), float(3))), wT = select(capW, float(0), pow(max(n.y, 0), float(8)));
  const wF = select(capW, float(0), pow(max(n.z, 0), float(6))), wR = select(capW, float(0), pow(max(n.z.negate(), 0), float(6)));
  const sum = wS.add(wT).add(wF).add(wR).max(1e-4);
  const ph = tS.mul(wS).add(tT.mul(wT)).add(tF.mul(wF)).add(tR.mul(wR)).div(sum).toVar();
  // the paint takes the car's colour (where the cleaned mask says paint), scaled by the sheet's paint brightness
  const mk = (u: any) => texture(TX.carmask, u).r;
  const l = dot(ph, vec3(0.299, 0.587, 0.114));
  const paint = mk(uS).mul(wS).add(mk(uT).mul(wT)).add(mk(uF).mul(wF)).add(mk(uR).mul(wR)).div(sum).mul(d2.z);
  let c: any = mix(ph, vT.mul(l.div(pow(d2.y, float(2.2)))).min(1.2), paint);
  // (cM.z = 1: no police types in the atlas) a painted police band, the atlas's blue, on the paint only
  const yh = p.y.div(d1.y), waist = smoothstep(float(POLICE_BAND[0] - 0.005), float(POLICE_BAND[0] + 0.005), yh).mul(smoothstep(float(POLICE_BAND[1] + 0.005), float(POLICE_BAND[1] - 0.005), yh)).mul(paint).mul(vLv);
  c = mix(c, vec3(0.006, 0.055, 0.6).mul(l.div(pow(d2.y, float(2.2)))).min(0.7), waist);
  // the police lettering: POLICE in white in the blue band on the doors, reading front to back on the left side and
  // back to front on the right (so it reads left to right on both: the side photo cannot, it is the same both sides),
  // and in blue across the bonnet, reading from in front
  const PL = uniformArray(CAR_TYPES.map(t => { const pol = t.name.startsWith('police') ? 1 : 0, w0 = t.wheels[0].z, w1 = t.wheels[1].z; return new THREE.Vector4(pol, (w0 + w1) / 2 + 0.06, (w1 - w0) * 0.62, w1 + 0.12); }), 'vec4');
  const pl = PL.element(ki) as any, LT = policeLetters();
  const b0 = d1.y.mul(POLICE_BAND[0]), bh = d1.y.mul(POLICE_BAND[1] - POLICE_BAND[0]);
  const uD = select(n.x.greaterThan(0), pl.y.sub(p.z), p.z.sub(pl.y)).div(pl.z).add(0.5), vD = p.y.sub(b0.add(bh.mul(0.13))).div(bh.mul(0.74));
  const inD = pl.x.greaterThan(0.5).and(abs(n.x).greaterThan(0.35)).and(uD.greaterThan(0)).and(uD.lessThan(1)).and(vD.greaterThan(0)).and(vD.lessThan(1));
  const aD = select(inD, texture(LT, vec2(uD, vD)).a, float(0));
  c = mix(c, vec3(0.78, 0.79, 0.8).mul(smoothstep(float(0), float(0.11), l).mul(0.45).add(0.55)), aD);
  const hB = float(0.26), wB = d1.z.mul(0.58), uB = p.x.div(wB).add(0.5), vB = pl.w.add(hB.mul(0.5)).sub(p.z).div(hB);
  const inB = pl.x.greaterThan(0.5).and(n.y.greaterThan(0.55)).and(p.y.greaterThan(d1.y.mul(0.4))).and(uB.greaterThan(0)).and(uB.lessThan(1)).and(vB.greaterThan(0)).and(vB.lessThan(1));
  const aB = select(inB, texture(LT, vec2(uB, vB)).a, float(0));
  c = mix(c, vec3(0.006, 0.05, 0.55).mul(smoothstep(float(0), float(0.3), l).mul(0.6).add(0.4)), aB);
  // and in white in the band round the back, reading from behind (the letters' own shape: the canvas is 4 to 1)
  const hR = bh.mul(0.74), uRr = p.x.negate().div(hR.mul(4)).add(0.5), vRr = p.y.sub(b0.add(bh.mul(0.13))).div(hR);
  const inR = pl.x.greaterThan(0.5).and(n.z.lessThan(-0.6)).and(uRr.greaterThan(0)).and(uRr.lessThan(1)).and(vRr.greaterThan(0)).and(vRr.lessThan(1));
  const aR = select(inR, texture(LT, vec2(uRr, vRr)).a, float(0));
  c = mix(c, vec3(0.78, 0.79, 0.8).mul(smoothstep(float(0), float(0.11), l).mul(0.45).add(0.55)), aR);
  c = select(vPt.greaterThan(0.5).and(vPt.lessThan(1.5)), vec3(0.015, 0.015, 0.017), c);   // underside
  c = select(vPt.greaterThan(1.5).and(vPt.lessThan(2.5)), vec3(0.03, 0.03, 0.032), c);    // tyre tread
  m.colorNode = c;
  // glossy paint and glass (dark texels above the waist), matt tyres and trim low down
  const dark = smoothstep(float(0.06), float(0.02), l), upper = smoothstep(float(0.45), float(0.6), p.y.div(d1.y));
  // (the police's paint: a glossy white, not metallic, which would grey it)
  const pol = pl.x.mul(paint).mul(float(1).sub(dark));
  m.roughnessNode = select(vPt.greaterThan(0.5), float(0.85), mix(mix(mix(float(0.32), float(0.75), dark), float(0.06), dark.mul(upper)), float(0.17), pol));
  m.metalnessNode = select(vPt.greaterThan(0.5), float(0), mix(mix(mix(float(0.35), float(0), dark), float(0.4), dark.mul(upper)), float(0.04), pol));
  return m;
}
