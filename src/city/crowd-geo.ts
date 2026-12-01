/** a person's look from the Gemini sheets (people-looks.ts): the views' places in the atlas, and a body fitted to them
 *  (slices [y, x, z, x radius, z radius, squareness], joints, the arm in the side view); none: the figure's own clothes
 *  colours on the generic figure */
export interface Look { id: string; build: number; skirt: number; hair: number; cell: number; view: Array<{ u: number; ku: number; vt: number; vb: number }>;
  col: number[][]; skirtR: number[][]; hairR: number[][]; arm: number[][][]; leg: number[][][]; joints: number[][]; band: number[] }
export const LOOKS = PEOPLE_LOOKS as unknown as Look[];
// People, drawn as one instanced mesh. With looks (the Gemini sheets), each look has its own body, fitted to its photos
// by scripts/people.mjs: lofted slices (about 2000 triangles) whose outline matches the front, side and back views, so
// the views projected back onto it land in the right place; every look's body has the same vertices in the same order,
// and their rest positions and normals sit in a small float texture the vertex shader reads (by vertex and look).
// Without looks: one generic figure (about 900 triangles: lofted rings, an ellipsoid head) in per-person clothes colours.
// Every instance has its own height, and its pose comes from the CPU each frame as joint angles (hips, knees, shoulders,
// elbows, spread) plus a whole-body pitch and roll, so a walk, a run, a dive out of the way and a fall all use the same few
// numbers. The figure faces +z, feet at y = 0, about 1.75 m tall.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, float, vec2, vec4, vec3 as vec3_, sin, cos, mix, select, normalize, floor, attribute, positionGeometry, normalGeometry, varyingProperty, transformNormalToView, uniformArray, pow, smoothstep, max, clamp, abs, length, texture, textureLoad, ivec2, int, cameraPosition, positionWorld } from 'three/tsl';
import { cityTextures } from './surface';
import { PEOPLE_ATLAS, PEOPLE_LOOKS } from './people-looks';

const vec3: any = vec3_;
/** floats per person in the instance buffer: hP (x, y, z, yaw), hQ (pitch, roll, height scale, build), hJ1 (hip L, hip R,
 *  knee L, knee R), hJ2 (shoulder L, shoulder R, elbow L, elbow R), hJ3 (arm out L, arm out R, leg out L, leg out R),
 *  hC (top colour, bottom colour, skin + 8 hair + 64 shoes, flags) */
export const PF = 24;
/** flags in hC.w */
export const FLAG = { SHORT_SLEEVES: 1, SHORTS: 2, SKIRT: 4, LONG_HAIR: 8, /** an open jacket: the shirt under it (INNER[flags >> 5]) shows down the front */ JACKET: 16 } as const;
/** parts (what moves together) */
const PT = { BODY: 0, HEAD: 1, UARM_L: 2, FARM_L: 3, UARM_R: 4, FARM_R: 5, THIGH_L: 6, SHIN_L: 7, THIGH_R: 8, SHIN_R: 9, SKIRT: 10, HAIR: 11 };
/** materials (which colour) */
const MT = { SKIN: 0, HAIR: 1, TOP: 2, PELVIS: 3, SHOE: 4, FOREARM: 5, SHIN: 6, SKIRT: 7, SLEEVE: 8, THIGH: 9, FRONT: 10 };
/** joints, in the rest pose (left is +x) */
export const JOINT = { HIP: [0.095, 0.9], KNEE: [0.093, 0.52], SHOULDER: [0.19, 1.4], ELBOW: [0.215, 1.13], PELVIS: 0.95 };

export const SKIN = [0xf3cfa8, 0xe8b98e, 0xd09a6a, 0xb07848, 0x8a5634, 0x6a3e22, 0x4a2a18];
export const HAIR = [0x16110d, 0x241a12, 0x3a281a, 0x5a3e24, 0x8a6438, 0xc8a466, 0x8c8a86, 0x2e2420];
export const SHOE = [0xe6e6e2, 0x141414, 0x4a301c, 0x6a6c70];
export const TOPS = [0xe8e6e0, 0xd8d4cc, 0x9a9c9e, 0x2a2c30, 0x161618, 0x1e2a44, 0x2c4a7a, 0x8a1e22, 0xc0392b, 0xd8a83a, 0x5a6a3a, 0x2a6a6a, 0xd89aa8, 0x6a8ab0, 0xc8b490, 0x7a4a6a, 0xe07a3a, 0x3a5a3a];
export const INNER = [0xeeeeea, 0x18181a, 0x8a8c90, 0xa8c0d8];
export const BOTTOMS = [0x2f4a6e, 0x233452, 0x1a1d24, 0x141416, 0xb09a72, 0x5a5c60, 0x1c2638, 0x4a3a2a, 0x7a6a58, 0xd8d6d0];

/** a slice: centre, radii, material; n the squareness (2 an ellipse, more a rounded box); nose, a narrow ridge out of
 *  the front (metres) */
interface Ring { y: number; x?: number; z?: number; rx: number; rz: number; m: number; n?: number; nose?: number; rxB?: number }
/** (aux: each vertex's depth behind its slice's front, for the shader: the face is the front of the head) */
const pos: number[] = [], nrm: number[] = [], pm: number[] = [], idx: number[] = [], aux: number[] = [], frt: number[] = [];
/** the column's angles round a slice: closer together at the front, for the face and the nose */
const COL_ANG = [0, 40, 62, 73, 80, 85, 90, 95, 100, 107, 118, 140, 180, 230, 270, 310].map(d => (d * Math.PI) / 180);
/** a smooth closed shape from horizontal elliptical rings (bottom to top), with a pole at each end; `ang` the angles of
 *  the vertices round each ring (else evenly spaced) */
function loft(rings: Ring[], seg: number, part: number, lo: { y: number; x?: number; z?: number; m: number }, hi: { y: number; x?: number; z?: number; m: number }, ang?: number[]) {
  const P: number[] = [], M: number[] = [], I: number[] = [], D: number[] = [], F: number[] = [];
  const v = (x: number, y: number, z: number, m: number, d = 0.1, f = 0) => { P.push(x, y, z); M.push(m); D.push(d); F.push(f); return P.length / 3 - 1; };
  const lp = v(lo.x ?? rings[0].x ?? 0, lo.y, lo.z ?? rings[0].z ?? 0, lo.m);
  const base = P.length / 3;
  for (const r of rings) for (let j = 0; j < seg; j++) {
    const a = ang ? ang[j] : (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = 2 / (r.n ?? 2);
    // (rxB: narrower behind the middle, from just behind the sides; the jaw is only at the front)
    const k = Math.min(1, Math.max(0, (s + 0.6) / 0.45)), rx = r.rxB != null ? r.rxB + (r.rx - r.rxB) * k * k * (3 - 2 * k) : r.rx;
    const x = (r.x ?? 0) + Math.sign(c) * Math.abs(c) ** e * rx, z0 = (r.z ?? 0) + Math.sign(s) * Math.abs(s) ** e * r.rz;
    const z = z0 + (r.nose && s > 0 ? r.nose * Math.exp(-(((x - (r.x ?? 0)) / 0.011) ** 2)) : 0);
    v(x, r.y, z, r.m, Math.max(0, (r.z ?? 0) + r.rz - z), Math.sign(s) * Math.abs(s) ** e);
  }
  const last = rings[rings.length - 1], hp = v(hi.x ?? last.x ?? 0, hi.y, hi.z ?? last.z ?? 0, hi.m);
  for (let j = 0; j < seg; j++) { const a = base + j, b = base + (j + 1) % seg; I.push(lp, a, b); }
  for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < seg; j++) {
    const a = base + i * seg + j, b = base + i * seg + (j + 1) % seg, c = b + seg, d = a + seg; I.push(a, d, c, a, c, b);
  }
  const top = base + (rings.length - 1) * seg;
  for (let j = 0; j < seg; j++) { const a = top + j, b = top + (j + 1) % seg; I.push(hp, b, a); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
  const o = pos.length / 3, n = g.attributes.normal;
  for (let i = 0; i < P.length / 3; i++) { pos.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); nrm.push(n.getX(i), n.getY(i), n.getZ(i)); pm.push(part, M[i], 1); aux.push(D[i]); frt.push(F[i]); }
  for (const k of I) idx.push(o + k);
}
/** an ellipsoid as rings; `mat` picks each vertex's colour from its place on it */
function ellipsoid(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, seg: number, lat: number, part: number, mat: (y: number, z: number) => number) {
  const rings: Ring[] = [];
  for (let k = 1; k < lat; k++) { const ph = Math.PI * (1 - k / lat), s = Math.sin(ph), y = cy + Math.cos(ph) * ry; rings.push({ y, x: cx, z: cz, rx: rx * s, rz: rz * s, m: mat((y - cy) / ry, 0) }); }
  // per-vertex colour (the hairline runs lower at the back): rebuild the material ids after the loft
  const o = pos.length / 3;
  loft(rings, seg, part, { y: cy - ry, x: cx, z: cz, m: mat(-1, 0) }, { y: cy + ry, x: cx, z: cz, m: mat(1, 0) });
  for (let i = o; i < pos.length / 3; i++) pm[i * 3 + 1] = mat((pos[i * 3 + 1] - cy) / ry, (pos[i * 3 + 2] - cz) / rz);
}

let built: THREE.InstancedBufferGeometry | null = null;
/** the looks' fitted bodies: rest positions (row 2k) and normals (row 2k + 1) per vertex, for look k */
let fitTex: THREE.DataTexture | null = null;
export function personGeometry() {
  if (built) return built;
  if (LOOKS.length) return (built = fittedGeometry());
  pos.length = nrm.length = pm.length = idx.length = 0;
  const S = 12, L = 7; // segments round the body and round a limb
  // ---- body: hips to neck (the waist and the neck are doubled rings, so the colours meet on a clean line)
  loft([
    { y: 0.84, rx: 0.13, rz: 0.1, m: MT.PELVIS }, { y: 0.92, rx: 0.172, rz: 0.115, z: -0.005, m: MT.PELVIS }, { y: 1.0, rx: 0.162, rz: 0.106, m: MT.PELVIS },
    { y: 1.0, rx: 0.162, rz: 0.106, m: MT.TOP }, { y: 1.08, rx: 0.15, rz: 0.1, m: MT.TOP }, { y: 1.2, rx: 0.16, rz: 0.11, z: 0.005, m: MT.TOP },
    { y: 1.31, rx: 0.176, rz: 0.118, z: 0.01, m: MT.TOP }, { y: 1.4, rx: 0.188, rz: 0.104, m: MT.TOP }, { y: 1.455, rx: 0.14, rz: 0.084, m: MT.TOP },
    { y: 1.478, rx: 0.068, rz: 0.062, m: MT.TOP }, { y: 1.478, rx: 0.068, rz: 0.062, m: MT.SKIN }, { y: 1.56, rx: 0.052, rz: 0.054, z: 0.006, m: MT.SKIN },
  ], S, PT.BODY, { y: 0.8, m: MT.PELVIS }, { y: 1.585, z: 0.006, m: MT.SKIN });
  // the front of the shirt (an open jacket shows it)
  for (let i = 0; i < pos.length / 3; i++) if (pm[i * 3 + 1] === MT.TOP && pos[i * 3 + 2] > 0.02 && Math.abs(pos[i * 3]) < 0.075 && pos[i * 3 + 1] < 1.47) pm[i * 3 + 1] = MT.FRONT;
  // ---- head: hair over the top and the back; a nose and ears
  ellipsoid(0, 1.645, 0.012, 0.083, 0.113, 0.1, 10, 8, PT.HEAD, (y, z) => (y > 0.3 - 0.8 * Math.max(0, -z) ? MT.HAIR : MT.SKIN));
  loft([{ y: 1.6, z: 0.108, rx: 0.011, rz: 0.012, m: MT.SKIN }, { y: 1.625, z: 0.108, rx: 0.01, rz: 0.013, m: MT.SKIN }], 5, PT.HEAD, { y: 1.593, z: 0.104, m: MT.SKIN }, { y: 1.652, z: 0.1, m: MT.SKIN });
  for (const sd of [1, -1]) loft([{ y: 1.618, x: 0.08 * sd, rx: 0.011, rz: 0.016, m: MT.SKIN }, { y: 1.646, x: 0.083 * sd, rx: 0.013, rz: 0.019, m: MT.SKIN }], 5, PT.HEAD, { y: 1.6, x: 0.079 * sd, m: MT.SKIN }, { y: 1.668, x: 0.08 * sd, m: MT.SKIN });
  // ---- long hair down the back (folded into the head unless the person has it)
  loft([{ y: 1.44, rx: 0.075, rz: 0.035, z: -0.07, m: MT.HAIR }, { y: 1.53, rx: 0.088, rz: 0.06, z: -0.05, m: MT.HAIR }, { y: 1.63, rx: 0.092, rz: 0.086, z: -0.022, m: MT.HAIR }, { y: 1.71, rx: 0.088, rz: 0.09, z: -0.008, m: MT.HAIR }],
    S, PT.HAIR, { y: 1.41, z: -0.07, m: MT.HAIR }, { y: 1.75, z: -0.005, m: MT.HAIR });
  // ---- skirt (folded away unless worn)
  loft([{ y: 0.6, rx: 0.245, rz: 0.19, m: MT.SKIRT }, { y: 0.8, rx: 0.21, rz: 0.15, m: MT.SKIRT }, { y: 0.93, rx: 0.19, rz: 0.13, m: MT.SKIRT }, { y: 1.03, rx: 0.168, rz: 0.11, m: MT.SKIRT }],
    S, PT.SKIRT, { y: 0.6, m: MT.SKIRT }, { y: 1.04, m: MT.SKIRT });
  for (const sd of [1, -1]) {
    const l = sd > 0;
    // ---- leg: thigh, then shin and shoe (one part below the knee)
    const hx = 0.095 * sd;
    loft([{ y: 0.52, x: 0.093 * sd, rx: 0.053, rz: 0.057, m: MT.THIGH }, { y: 0.63, x: 0.093 * sd, rx: 0.063, rz: 0.067, m: MT.THIGH }, { y: 0.8, x: hx, rx: 0.079, rz: 0.084, m: MT.THIGH }, { y: 0.93, x: hx * 0.9, rx: 0.083, rz: 0.088, m: MT.THIGH }],
      L, l ? PT.THIGH_L : PT.THIGH_R, { y: 0.49, x: 0.093 * sd, m: MT.THIGH }, { y: 0.97, x: hx * 0.85, m: MT.THIGH });
    loft([{ y: 0.115, x: 0.092 * sd, z: -0.005, rx: 0.036, rz: 0.038, m: MT.SHIN }, { y: 0.24, x: 0.092 * sd, z: -0.006, rx: 0.039, rz: 0.042, m: MT.SHIN }, { y: 0.4, x: 0.093 * sd, z: -0.01, rx: 0.051, rz: 0.058, m: MT.SHIN }, { y: 0.54, x: 0.093 * sd, rx: 0.052, rz: 0.056, m: MT.SHIN }],
      L, l ? PT.SHIN_L : PT.SHIN_R, { y: 0.1, x: 0.092 * sd, m: MT.SHIN }, { y: 0.565, x: 0.093 * sd, m: MT.SHIN });
    loft([{ y: 0.012, x: 0.094 * sd, z: 0.048, rx: 0.046, rz: 0.125, m: MT.SHOE }, { y: 0.045, x: 0.094 * sd, z: 0.05, rx: 0.05, rz: 0.13, m: MT.SHOE }, { y: 0.085, x: 0.093 * sd, z: 0.03, rx: 0.045, rz: 0.098, m: MT.SHOE }, { y: 0.12, x: 0.092 * sd, z: 0, rx: 0.038, rz: 0.045, m: MT.SHOE }],
      L, l ? PT.SHIN_L : PT.SHIN_R, { y: 0, x: 0.094 * sd, z: 0.05, m: MT.SHOE }, { y: 0.13, x: 0.092 * sd, m: MT.SHOE });
    // ---- arm: upper arm (sleeve), forearm (sleeve or skin), hand
    loft([{ y: 1.12, x: 0.215 * sd, rx: 0.037, rz: 0.04, m: MT.SLEEVE }, { y: 1.25, x: 0.212 * sd, rx: 0.044, rz: 0.046, m: MT.SLEEVE }, { y: 1.37, x: 0.205 * sd, rx: 0.05, rz: 0.053, m: MT.SLEEVE }, { y: 1.44, x: 0.18 * sd, rx: 0.05, rz: 0.055, m: MT.SLEEVE }],
      L, l ? PT.UARM_L : PT.UARM_R, { y: 1.1, x: 0.215 * sd, m: MT.SLEEVE }, { y: 1.47, x: 0.17 * sd, m: MT.SLEEVE });
    loft([{ y: 0.745, x: 0.222 * sd, rx: 0.016, rz: 0.03, m: MT.SKIN }, { y: 0.8, x: 0.222 * sd, rx: 0.021, rz: 0.046, m: MT.SKIN }, { y: 0.86, x: 0.221 * sd, rx: 0.024, rz: 0.04, m: MT.SKIN },
      { y: 0.885, x: 0.22 * sd, rx: 0.027, rz: 0.03, m: MT.SKIN }, { y: 0.885, x: 0.22 * sd, rx: 0.029, rz: 0.032, m: MT.FOREARM }, { y: 1.02, x: 0.218 * sd, rx: 0.035, rz: 0.038, m: MT.FOREARM }, { y: 1.15, x: 0.215 * sd, rx: 0.038, rz: 0.04, m: MT.FOREARM }],
      L, l ? PT.FARM_L : PT.FARM_R, { y: 0.725, x: 0.222 * sd, m: MT.SKIN }, { y: 1.165, x: 0.215 * sd, m: MT.FOREARM });
  }
  // ambient occlusion, by rule: under the arms, between the legs, under the chin, the crotch
  for (let i = 0; i < pos.length / 3; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], part = pm[i * 3], ax = Math.abs(x);
    let ao = 1;
    if (part === PT.BODY) {
      if (y > 1.02 && y < 1.4) ao -= 0.32 * Math.min(1, Math.max(0, (ax - 0.1) / 0.06)) * Math.min(1, (1.4 - y) / 0.06);
      if (y < 0.9) ao -= 0.3 * (0.9 - y) / 0.1;
      if (y > 1.47 && z > -0.02) ao -= 0.3 * Math.min(1, (y - 1.47) / 0.04);
    } else if (part >= PT.THIGH_L && part <= PT.SHIN_R) {
      const inner = ax < 0.093 ? (0.093 - ax) / 0.05 : 0; ao -= 0.25 * Math.min(1, inner) * (y > 0.5 ? 1 : 0.6);
      if (y > 0.82) ao -= 0.22 * (y - 0.82) / 0.12;
    } else if (part >= PT.UARM_L && part <= PT.FARM_R) {
      if (ax < 0.212 && y > 0.95) ao -= 0.22 * Math.min(1, (0.212 - ax) / 0.03);
    } else if (part === PT.HEAD && y < 1.56) ao -= 0.15;
    pm[i * 3 + 2] = Math.max(0.45, ao);
  }
  built = geometryOf(pos, nrm, pm, idx);
  return built;
}
/** the instanced geometry: pm is (part, material, AO, the vertex's number) */
function geometryOf(P: number[], N: number[], M: number[], I: number[]) {
  const g = new THREE.InstancedBufferGeometry(), nv = P.length / 3, pm4 = new Float32Array(nv * 4);
  for (let i = 0; i < nv; i++) { pm4[i * 4] = M[i * 3]; pm4[i * 4 + 1] = M[i * 3 + 1]; pm4[i * 4 + 2] = M[i * 3 + 2]; pm4[i * 4 + 3] = i; }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P.slice(), 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N.slice(), 3));
  g.setAttribute('pm', new THREE.BufferAttribute(pm4, 4)); g.setIndex(I.slice());
  return g;
}

/** one look's body: the column (hips to head top), skirt, long hair, then per side the upper arm, forearm and hand,
 *  thigh, shin and foot; the same vertices in the same order for every look */
function fittedBody(l: Look) {
  pos.length = nrm.length = pm.length = idx.length = aux.length = frt.length = 0;
  // (m: how far a slice turns with the forearm or shin, 0 above the elbow or knee, 1 below, in between round it)
  const R = (rs: number[][], W?: number[]): Ring[] => rs.map(([y, x, z, rx, rz, n, nose, rxB], k) => ({ y, x, z, rx, rz, n, nose, rxB, m: W ? W[k] : 0 })).sort((a, b) => a.y - b.y);
  /** a loft through the slices, closed by a point below the lowest (dlo under it, or at loY) and above the highest */
  const part = (rs: number[][], seg: number, pt: number, dlo: number, dhi: number, loY?: number, W?: number[], ang?: number[], dzhi = 0) => {
    const rr = R(rs, W), lo = rr[0], hi = rr[rr.length - 1];
    loft(rr, seg, pt, { y: loY ?? lo.y - dlo, x: lo.x, z: lo.z, m: lo.m }, { y: hi.y + dhi, x: hi.x, z: (hi.z ?? 0) + dzhi, m: hi.m }, ang);
  };
  const bendW = (n: number) => [0, 0, 0, 0, 0, 0.15, 0.5, 0.85, ...new Array(n - 8).fill(1)];
  part(l.col, COL_ANG.length, PT.BODY, 0.012, Math.max(0.002, PEOPLE_ATLAS.top - l.col[l.col.length - 1][0]), undefined, undefined, COL_ANG);
  part(l.skirtR, 14, PT.SKIRT, 0.002, 0.012);
  part(l.hairR, 8, PT.HAIR, 0.02, 0.04, undefined, undefined, undefined, 0.07); // (its top a cone up and forwards into the head)
  ([[0, 1], [1, -1]] as const).forEach(([k, sd]) => {
    const a = l.arm[k], g = l.leg[k], L = sd > 0;
    // (one piece from shoulder to fingertips, hip to sole: it bends at the elbow or knee with no seam)
    part(a, 8, L ? PT.UARM_L : PT.UARM_R, 0.012, 0.025, undefined, bendW(a.length));
    part(g, 8, L ? PT.THIGH_L : PT.THIGH_R, 0, 0.03, 0, bendW(g.length));
  });
  return { P: pos.slice(), N: nrm.slice(), M: pm.slice(), I: idx.slice(), A: aux.slice(), F: frt.slice() };
}
/** a look flipped left for right: its own body (lofted from the flipped slices, so its triangles still face outwards),
 *  the arms, legs and joints swapping sides; the sheet's views are read flipped too (lookColor) */
const flipX = (rs: number[][]) => rs.map(([y, x, z, rx, rz, n]) => [y, -x, z, rx, rz, n]);
const flipJ = (j: number[]) => j.map((v, i) => (i % 3 === 0 ? -v : v));
const mirrored = (l: Look): Look => ({ ...l, col: flipX(l.col), skirtR: flipX(l.skirtR), hairR: flipX(l.hairR), arm: [flipX(l.arm[1]), flipX(l.arm[0])], leg: [flipX(l.leg[1]), flipX(l.leg[0])], joints: [flipJ(l.joints[1]), flipJ(l.joints[0])] });
/** the bodies: each look, then each look mirrored (body k + 8 is look k mirrored, for 8 looks) */
const BODIES = () => [...LOOKS, ...LOOKS.map(mirrored)];
function fittedGeometry() {
  const bodies = BODIES().map(fittedBody), nv = bodies[0].P.length / 3, nl = bodies.length;
  const data = new Float32Array(nv * 4 * 2 * nl);
  bodies.forEach((b, k) => {
    if (b.P.length !== nv * 3) throw new Error("people: the looks' bodies differ in size");
    for (let i = 0; i < nv; i++) {
      const o = (2 * k * nv + i) * 4, o2 = ((2 * k + 1) * nv + i) * 4;
      data[o] = b.P[i * 3]; data[o + 1] = b.P[i * 3 + 1]; data[o + 2] = b.P[i * 3 + 2]; data[o + 3] = b.A[i];
      data[o2] = b.N[i * 3]; data[o2 + 1] = b.N[i * 3 + 1]; data[o2 + 2] = b.N[i * 3 + 2]; data[o2 + 3] = b.F[i];
    }
  });
  fitTex = new THREE.DataTexture(data, nv, 2 * nl, THREE.RGBAFormat, THREE.FloatType);
  fitTex.magFilter = fitTex.minFilter = THREE.NearestFilter; fitTex.generateMipmaps = false; fitTex.needsUpdate = true;
  const b = bodies[0];
  return geometryOf(b.P, b.N, b.M, b.I);
}

/** the instance buffer: one interleaved buffer of PF floats per person (one vertex buffer: WebGPU allows eight) */
export function personBuffer(geo: THREE.InstancedBufferGeometry, cap: number) {
  const arr = new Float32Array(cap * PF), ib = new THREE.InstancedInterleavedBuffer(arr, PF, 1);
  ib.setUsage(THREE.DynamicDrawUsage);
  ['hP', 'hQ', 'hJ1', 'hJ2', 'hJ3', 'hC'].forEach((n, k) => geo.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, k * 4)));
  return { arr, ib };
}

const lin = (hex: number) => { const c = new THREE.Color(hex); return new THREE.Vector4(c.r, c.g, c.b, 0); }; // Color() takes sRGB hex to linear
const decode = (t: any) => vec3(floor(t.div(65536)), floor(t.div(256)).mod(256), t.mod(256)).div(255);
const rotX = (v: any, a: any) => { const c = cos(a), s = sin(a); return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c))); };
const rotZ = (v: any, a: any) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z); };
const bit = (f: any, k: number) => floor(f.div(k)).mod(2);

export function personMaterial() {
  const P = attribute('hP', 'vec4') as any, Q = attribute('hQ', 'vec4') as any, J1 = attribute('hJ1', 'vec4') as any, J2 = attribute('hJ2', 'vec4') as any, J3 = attribute('hJ3', 'vec4') as any, C = attribute('hC', 'vec4') as any;
  const vC = varyingProperty('vec3', 'hCol'), vN = varyingProperty('vec3', 'hNw'), vR = varyingProperty('float', 'hRough');
  // (looks) the rest pose and normal, for projecting the sheet's views; vA: part, look, mirrored, depth behind the slice's
  // front; vB: the slice's front-or-back, the yaw (packed: WebGPU passes at most 16 values from vertex to pixel, and
  // the lights and shadows take some)
  const vRP = varyingProperty('vec3', 'hRp'), vRN = varyingProperty('vec3', 'hRn'), vA = varyingProperty('vec4', 'hA'), vB = varyingProperty('vec4', 'hB');
  const SK = uniformArray(SKIN.map(lin), 'vec4'), HR = uniformArray(HAIR.map(lin), 'vec4'), SH = uniformArray(SHOE.map(lin), 'vec4'), IN = uniformArray(INNER.map(lin), 'vec4');
  const FIT = !!fitTex;
  // per body (look, then mirrored) and side (left, right): (shoulder x y z, elbow x), (elbow y z, hip x y), (hip z, knee x y z)
  const JT = uniformArray((FIT ? BODIES() : []).flatMap(l => l.joints.flatMap(j => [new THREE.Vector4(j[0], j[1], j[2], j[3]), new THREE.Vector4(j[4], j[5], j[6], j[7]), new THREE.Vector4(j[8], j[9], j[10], j[11])])).concat([new THREE.Vector4()]), 'vec4');
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
  m.positionNode = Fn(() => {
    const pmA = attribute('pm', 'vec4') as any, part = pmA.x, mat = pmA.y;
    const flags = C.w, hs = Q.z;
    const build = FIT ? float(0.5) : Q.w;
    let p: any = positionGeometry, n: any = normalGeometry;
    // (looks) which body: the look's, or its mirror image's
    const body = C.x.add(C.y.greaterThan(0.5).select(float(LOOKS.length), float(0))).toInt();
    if (FIT) { // the look's own body (its rest pose, as the sheet has it)
      const vi = pmA.w.toInt(), row = body.mul(2);
      const t0 = textureLoad(fitTex!, ivec2(vi, row)) as any;
      const t1 = textureLoad(fitTex!, ivec2(vi, row.add(1))) as any;
      p = t0.xyz; n = t1.xyz; vA.assign(vec4(part, C.x, C.y, t0.w)); vB.assign(vec4(t1.w, P.w, 0, 0));
    }
    // (looks) the rest pose, for projecting the sheet's views
    vRP.assign(p); vRN.assign(n);
    // build: broader shoulders or hips (the arms follow the shoulders)
    const hipF = mix(float(0.97), float(1.07), build), shF = mix(float(1.04), float(0.9), build);
    const isArm = part.greaterThan(1.5).and(part.lessThan(5.5)), isLeg = part.greaterThan(5.5).and(part.lessThan(9.5));
    const left = part.equal(2).or(part.equal(3)).or(part.equal(6)).or(part.equal(7)), sd = select(left, float(1), float(-1));
    if (!FIT) {
      const wF = mix(hipF, shF, smoothstep(float(1.0), float(1.36), p.y)), isBody = part.lessThan(0.5).or(part.equal(10));
      p = vec3(select(isBody, p.x.mul(wF), select(isArm, p.x.add(sd.mul(shF.sub(1)).mul(0.19)), p.x)), p.y, p.z);
      // folded away: the skirt and long hair unless worn
      p = select(part.equal(10).and(bit(flags, 4).lessThan(0.5)), vec3(0, 0.95, 0), p);
      p = select(part.equal(11).and(bit(flags, 8).lessThan(0.5)), vec3(0, 1.62, 0.01), p);
    }
    // the joints: the lower limb bends at the knee or elbow, then the whole limb swings and spreads at the hip or shoulder
    const lower = part.equal(3).or(part.equal(5)).or(part.equal(7)).or(part.equal(9));
    const swing = select(isArm, select(left, J2.x, J2.y), select(isLeg, select(left, J1.x, J1.y), float(0)));
    const bend = select(isArm, select(left, J2.z, J2.w).negate(), select(isLeg, select(left, J1.z, J1.w), float(0)));
    const spread = select(isArm, select(left, J3.x, J3.y), select(isLeg, select(left, J3.z, J3.w), float(0))).mul(sd);
    let up: any, lp: any;
    if (FIT) { // the body's joints
      const base = body.mul(6).add(select(left, int(0), int(3))), j0 = JT.element(base) as any, j1 = JT.element(base.add(1)) as any, j2 = JT.element(base.add(2)) as any;
      up = select(isArm, vec3(j0.x, j0.y, j0.z), vec3(j1.z, j1.w, j2.x)); lp = select(isArm, vec3(j0.w, j1.x, j1.y), vec3(j2.y, j2.z, j2.w));
    } else {
      const ux = select(isArm, shF.mul(0.19), float(0.095)).mul(sd), uy = select(isArm, float(1.4), float(0.9));
      const lx = select(isArm, shF.mul(0.215).add(float(0.025).mul(float(1).sub(shF))), float(0.093)).mul(sd), ly = select(isArm, float(1.13), float(0.52));
      up = vec3(ux, uy, 0); lp = vec3(lx, ly, 0);
    }
    // (a look's arm or leg is one piece: each vertex turns by its share of the bend)
    const bA = FIT ? bend.mul(mat) : select(lower, bend, float(0));
    p = rotX(p.sub(lp), bA).add(lp); n = rotX(n, bA);
    p = rotZ(rotX(p.sub(up), swing.negate()), spread).add(up); n = rotZ(rotX(n, swing.negate()), spread);
    if (FIT) { // a skirt goes with the legs: each half most of the way with its thigh, about the hips
      const hb = body.mul(6), h1 = JT.element(hb.add(1)) as any, h2 = JT.element(hb.add(2)) as any, pv = vec3(0, h1.w, h2.x);
      const sw = mix(J1.y, J1.x, smoothstep(float(-0.07), float(0.07), p.x)).mul(0.8).negate(), isSk = part.equal(10);
      p = select(isSk, rotX(p.sub(pv), sw).add(pv), p); n = select(isSk, rotX(n, sw), n);
    }
    // the whole body: height, then pitch and roll about the pelvis
    const pv = vec3(0, float(0.95).mul(hs), 0);
    p = p.mul(hs);
    p = rotZ(rotX(p.sub(pv), Q.x), Q.y).add(pv); n = rotZ(rotX(n, Q.x), Q.y);
    // colours: clothes are sRGB in the instance, palettes are linear already
    const top = pow(decode(C.x), vec3(2.2, 2.2, 2.2)), bot = pow(decode(C.y), vec3(2.2, 2.2, 2.2));
    const pk = C.z, skin = (SK.element(pk.mod(8).toInt()) as any).xyz, hair = (HR.element(floor(pk.div(8)).mod(8).toInt()) as any).xyz, shoe = (SH.element(floor(pk.div(64)).toInt()) as any).xyz;
    const shortS = bit(flags, 1), shorts = bit(flags, 2), skirt = bit(flags, 4), jacket = bit(flags, 16), inner = (IN.element(floor(flags.div(32)).mod(4).toInt()) as any).xyz;
    const col = select(mat.lessThan(0.5), skin, select(mat.lessThan(1.5), hair, select(mat.lessThan(2.5), top, select(mat.lessThan(3.5), bot,
      select(mat.lessThan(4.5), shoe, select(mat.lessThan(5.5), mix(top, skin, shortS), select(mat.lessThan(6.5), mix(bot, skin, max(shorts, skirt)),
        select(mat.lessThan(7.5), bot, select(mat.lessThan(8.5), top, select(mat.lessThan(9.5), mix(bot, skin, skirt), mix(top, inner, jacket)))))))))));
    if (!FIT) vC.assign(col.mul(pmA.z));
    // (looks) which part, which look
    if (!FIT) vR.assign(select(mat.lessThan(0.5), float(0.55), select(mat.lessThan(1.5), float(0.6), select(mat.lessThan(4.5).and(mat.greaterThan(3.5)), float(0.45), float(0.88)))));
    const c = cos(P.w), s = sin(P.w);
    vN.assign(vec3(c.mul(n.x).add(s.mul(n.z)), n.y, s.negate().mul(n.x).add(c.mul(n.z))));
    return vec3(P.x.add(c.mul(p.x)).add(s.mul(p.z)), P.y.add(p.y), P.z.sub(s.mul(p.x)).add(c.mul(p.z)));
  })();
  m.normalNode = transformNormalToView(normalize(vN));
  m.colorNode = FIT ? lookColor(vRP, vRN, vA.x, vA.y, vA.z, vA.w, vB.x, vB.y) : vC;
  m.roughnessNode = LOOKS.length ? float(0.78) : vR;
  return m;
}

/** the person's colour from their sheet: the front, side and back views projected straight onto the look's own body
 *  (fitted to them: the body is where the sheet's person is) and blended by the rest normal. The side view shows the arm
 *  over the body's side: there the body's side (and, by the hand, the thigh's) is painted from just in front of or
 *  behind the arm instead. */
function lookColor(vRP: any, vRN: any, vPt: any, vLk: any, vMr: any, vDF: any, vFr: any, vYaw: any) {
  const A = PEOPLE_ATLAS, TOP = A.top, V4 = (v: number[]) => new THREE.Vector4(v[0], v[1], v[2], v[3]);
  const LK = uniformArray(LOOKS.flatMap(l => [
    ...l.view.map(v => new THREE.Vector4(v.u, v.ku, v.vt, v.vb)), new THREE.Vector4(l.cell, 0, 0, 0),
    V4(l.band.slice(0, 4)), V4(l.band.slice(4, 8)), V4(l.band.slice(8, 12)), V4(l.band.slice(12, 16)), V4(l.band.slice(16, 20)), V4(l.band.slice(20, 24)),
  ]), 'vec4');
  const at = (k: number) => LK.element(vLk.toInt().mul(10).add(k)) as any;
  const vF = at(0), vS = at(1), vB = at(2), cell = at(3).x, BY = at(4), BZ = at(5), BD = at(6), BX = at(7), BB = at(8), BF = at(9);
  const part = vPt, isLeg = part.greaterThan(5.5).and(part.lessThan(9.5)), isBody = part.lessThan(0.5).or(part.equal(10));
  // (a mirrored look's body is flipped: its views are read flipped back)
  const x = select(vMr.greaterThan(0.5), vRP.x.negate(), vRP.x), y = vRP.y, z = vRP.z;
  // the arm's middle and half depth in the side view at this height (hand, wrist, elbow, armpit; straight between)
  const t1 = clamp(y.sub(BY.x).div(BY.y.sub(BY.x)), 0, 1), t2 = clamp(y.sub(BY.y).div(BY.z.sub(BY.y)), 0, 1), t3 = clamp(y.sub(BY.z).div(BY.w.sub(BY.z)), 0, 1);
  const pw = (Q: any) => select(y.lessThan(BY.y), mix(Q.x, Q.y, t1), select(y.lessThan(BY.z), mix(Q.y, Q.z, t2), mix(Q.z, Q.w, t3)));
  const zc = pw(BZ), hd = pw(BD).add(0.035), dz = abs(z.sub(zc));
  const behind = isBody.and(y.greaterThan(BX.x.sub(0.04))).and(y.lessThan(BY.w.add(0.03))).or(isLeg.and(y.greaterThan(BX.x.sub(0.04))).and(y.lessThan(BY.y.add(0.02))));
  // (mirrored out past the arm's edge, not stretched from it: the cloth keeps its grain), on the side the point is on
  // unless there is no body there to paint from (a hand at the front of the hip), then the other; with neither, the
  // side view is not used there
  const inBand = behind.and(dz.lessThan(hd)), md = hd.mul(2).sub(dz), bF = pw(BF).sub(0.012), bB = pw(BB).add(0.012);
  const zF2 = zc.add(md), zB2 = zc.sub(md), roomF = zF2.lessThan(bF), roomB = zB2.greaterThan(bB);
  const useF = select(z.greaterThan(zc), roomF.or(roomB.not()), roomF.and(roomB.not()));
  const zs = select(inBand, select(useF, zF2, zB2).clamp(bB, bF), z), noSide = inBand.and(roomF.not()).and(roomB.not());
  // a leg under a skirt, just above the hem, is painted from just below it (stepping out from under the skirt it shows
  // a leg); higher up it keeps the skirt's paint (it may push through the skirt's front)
  const ys = select(isLeg.and(BX.z.greaterThan(0)).and(y.lessThan(BX.z.add(0.07))), y.min(BX.z.sub(0.02)), y);
  const cellUV = (c: any, u: any, v: any) => vec2(c.mod(A.per).add(clamp(u, 0.004, 0.996)).mul(A.cw / A.w), float(1).sub(floor(c.div(A.per)).add(clamp(v, 0.002, 0.998)).mul(A.ch / A.h)));
  const f = float(1).sub(ys.div(TOP)), down = (w: any) => w.z.add(w.w.sub(w.z).mul(f));
  const TX = cityTextures();
  const tF = texture(TX.people, cellUV(cell, vF.x.add(x.mul(vF.y)), down(vF))).rgb;
  const tS = texture(TX.people, cellUV(cell.add(1), vS.x.sub(zs.mul(vS.y)), down(vS))).rgb;
  const tB = texture(TX.people, cellUV(cell.add(2), vB.x.sub(x.mul(vB.y)), down(vB))).rgb;
  // front for what faces forward, back for what faces back, side for what faces sideways; what faces up (the shoulders'
  // and head's tops) from the front and back views, whose outline is just that
  const n = normalize(vRN) as any, up = n.y.mul(n.y).mul(0.5);
  // the head: the side view shows the face edge on, and on the side of the head it would land where the face is not (a
  // second pair of eyes): the face (the front 4 or 5 cm of each slice) is painted from the front view, unless it is
  // seen from nearly side on
  const V = normalize(cameraPosition.sub(positionWorld)) as any, cy = cos(vYaw), sy = sin(vYaw), vx: any = cy.mul(V.x).sub(sy.mul(V.z)), vz: any = sy.mul(V.x).add(cy.mul(V.z));
  const sideOn = smoothstep(0.85, 0.97, abs(vx).div(length(vec2(vx, vz)).max(0.0001)));
  const face = smoothstep(0.055, 0.035, vDF);
  const sOK = select(part.lessThan(0.5).and(y.greaterThan(BX.w)), mix(float(1).sub(face), float(1), sideOn), float(1));
  // (what faces up or down: from the front view if it is in the front half of its slice, else the back view; but under
  // the jaw, what faces down is the side view's, which shows it, not the front view's jaw line drawn out)
  const isHeadP = part.lessThan(0.5).and(y.greaterThan(BX.w)), downS = select(isHeadP, max(n.y.negate(), 0).mul(n.y).mul(n.y).mul(1.5), float(0));
  const upF = up.mul(smoothstep(-0.25, 0.25, vFr)), upB = up.sub(upF);
  // (long hair down the back is painted from the back view only: the side view has the gap between it and the neck
  // there, and the front view the face and neck in front of it)
  const isHair = part.equal(11);
  const wF = select(isHair, float(0), pow(max(n.z, 0), float(2)).add(upF).add(0.001)), wB = select(isHair, float(1), pow(max(n.z.negate(), 0), float(2)).add(upB)), wS = select(noSide.or(isHair), float(0), n.x.mul(n.x).mul(sOK).add(downS));
  return tF.mul(wF).add(tS.mul(wS)).add(tB.mul(wB)).div(wF.add(wS).add(wB));
}
