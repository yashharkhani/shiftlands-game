// The ground, the water and the sky. No terrain is stored: a few flat grids follow the camera and are displaced on the GPU
// by the height function in terrain.ts. Level 0 is a fine square round the focus; each next level is a ring with cells
// twice the size, snapped to a few of its own cells so its vertices never swim. A ring's hole is a little smaller than
// the level inside it; the inner level's vertices that fall outside the hole are pushed down under the ring, which hides
// the overlap and fills any crack between the two. On WebGPU the heights (and what the shader paints from) are worked out
// by a compute pass only when a level moves, into storage buffers the vertex shader reads; on WebGL2 the vertex shader
// evaluates the height function itself.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, sin, cos, sqrt, abs, max, min, mix, smoothstep, normalize, length, dot, fract, step, select, fwidth, clamp,
  positionGeometry, positionWorld, cameraPosition, modelWorldMatrix, uniform, varyingProperty, transformNormalToView, time, fog, texture,
  instanceIndex, instancedArray, storage, round, uint, If,
} from 'three/tsl';
import { WATER, ROAD_HALF, FLAT, RUN_PAVE, type Terrain3 } from './terrain';
import { groundNoiseTexture } from './ground-tex';
import { makeAtmosphere } from './ground-sky';
import type { Shade } from './light-shade';
import { gGrove, gMixOf, gTreeChance, gTreeShares, treeRanges } from './cover';
import type { Fields } from './fields';

export interface GroundOpts { low: boolean; shade?: Shade; fields?: Fields }
export const dbg = uniform(0);
export const SUN_ELEV = 9, SUN_AZ = THREE.MathUtils.degToRad(28);
export const sunDirection = () => new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - SUN_ELEV), SUN_AZ);

/** a square grid of m x m cells of size c, centred on the origin, with a square hole of h x h cells (h = 0: none) */
function gridGeometry(m: number, c: number, h: number) {
  const n = m + 1, pos = new Float32Array(n * n * 3), idx: number[] = [], lo = (m - h) / 2, hi = (m + h) / 2;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.set([(i - m / 2) * c, 0, (j - m / 2) * c], (j * n + i) * 3);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    if (h > 0 && i >= lo && i < hi && j >= lo && j < hi) continue;
    const a = j * n + i, b = a + n;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), m * c);
  return g;
}

export function createGround(group: THREE.Group, scene: THREE.Scene, T: Terrain3, opts: GroundOpts) {
  const SD = sunDirection();
  // ---------------------------------------------------------------- grid levels
  // each level snaps to SN of its own cells; a ring's hole is SN cells short of the level inside it on each side, which is
  // exactly what the two snaps can be apart (so nothing ever shows through); a coarse snap means the levels move rarely
  const C0 = opts.low ? 4 : 2, M = opts.low ? 48 : 96, LEVELS = opts.low ? 7 : 8, SN = opts.low ? 4 : 8, H = M / 2 - SN;
  const uLv = uniform(new THREE.Vector4()).onObjectUpdate(({ object }: any) => object.userData.lv);
  const vN = varyingProperty('vec3', 'wNrm'), vBio = varyingProperty('vec4', 'wBio'), vEW = varyingProperty('vec4', 'wEW'), vNS = varyingProperty('vec4', 'wNS');
  const vAir = varyingProperty('vec4', 'wAir'), vMisc = varyingProperty('vec4', 'wMisc');

  const uK = uniform(0).onObjectUpdate(({ object }: any) => object.userData.k);
  const pushDown = (h: any) => { // the inner level's vertices outside the next ring's hole go under it
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xz;
    const out = max(abs(wp.x.sub(uLv.z)), abs(wp.y.sub(uLv.w))).greaterThan(uLv.y.add(0.01));
    return vec3(positionGeometry.x, h.sub(select(out, uLv.x.mul(2).add(2), float(0))), positionGeometry.z);
  };
  // ---- the far canopy. Past the distance where real trees stop being drawn, forests are the ground itself, raised by
  // the trees' height wherever props.ts would put trees (same chance fields, cover.ts) and painted as crowns. It costs no
  // draw call and no triangle, and reaches the fog: wooded ridges instead of bare hills.
  const vCan = varyingProperty('vec4', 'wCan'); // raise (m), crown density, conifer share, birch share
  // farmland's slow parts (fields.ts: the layout warp and the farmed share) change over hundreds of metres: worked out per
  // vertex and interpolated, which saves the ground's pixels seven sines
  const vFld = varyingProperty('vec4', 'wFld'); // warp u, warp v, farmed share, _
  const fieldSlow = (x: any, z: any) => { if (!opts.fields) return float(0); const s = opts.fields.gFarmSlow(x, z).toVar(), w = opts.fields.gWarp(x, z); vFld.assign(vec4(w.x, w.y, s, 0)); return s; };
  const TR = treeRanges(opts.low), CAN0 = TR.near * 1.25, CAN1 = TR.far * 0.7; // rises from just past the full trees
  /** how far to raise the ground at (x, z) for the canopy; also fills vCan. bio = (c, a, d, f), misc = (town, road, airstrip, _) */
  const canopy = (x: any, z: any, h: any, bio: any, misc: any, ny: any) => {
    const W = { c: bio.x, a: bio.y, d: bio.z, f: bio.w, g: max(float(1).sub(bio.x).sub(bio.y).sub(bio.z).sub(bio.w), 0) };
    const ch = gTreeChance(W, gGrove(x, z), opts.fields ? opts.fields.gFarm(x, z, W.g, fieldSlow(x, z)) : float(0)).toVar();
    const keep = float(1).sub(misc.y);
    // where props.ts keeps trees away: roads, towns, airstrips, water, the tree line, steep ground
    const cov = smoothstep(float(0.05), float(0.4), ch).mul(keep.mul(keep)).mul(float(1).sub(smoothstep(float(0), float(0.15), misc.x)))
      .mul(float(1).sub(smoothstep(float(0), float(0.1), misc.z))).mul(smoothstep(float(WATER + 1), float(WATER + 3), h))
      .mul(float(1).sub(smoothstep(float(235), float(275), h))).mul(smoothstep(float(0.8), float(0.88), ny)).toVar();
    const sh = gTreeShares(W, gMixOf(x, z)).toVar();
    // canopy height by species, in slow swells (long enough that the coarse far rings sample them without steps)
    const swell = sin(x.mul(0.017).add(sin(z.mul(0.011)).mul(1.4))).mul(sin(z.mul(0.019).add(sin(x.mul(0.009)).mul(1.2)))).mul(0.5).add(0.5);
    const H = mix(float(8.5), float(12.5), sh.x).mul(swell.mul(0.35).add(0.8));
    const up = H.mul(cov).mul(smoothstep(float(CAN0), float(CAN1), length(cameraPosition.sub(vec3(x, h, z))))).toVar();
    vCan.assign(vec4(up, clamp(ch.mul(1.7), 0, 1).mul(cov), sh.x, sh.y));
    return up;
  };
  // (a) the height function per vertex, three times (WebGL2 fallback): the vertex and two neighbours for the normal
  const groundMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
  groundMat.positionNode = Fn(() => {
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xz.toVar();
    const t = T.gTerrain(wp.x, wp.y);
    const e = uLv.x.mul(0.5);
    const hx = T.heightNode(wp.add(vec2(e, 0))), hz = T.heightNode(wp.add(vec2(0, e)));
    const n = normalize(vec3(t.h.sub(hx), e, t.h.sub(hz))).toVar();
    vN.assign(n);
    const bio = vec4(t.W.c, t.W.a, t.W.d, t.W.f).toVar(), misc = vec4(t.T, t.wr, t.wa, t.hn.sub(t.h)).toVar();
    vBio.assign(bio);
    vEW.assign(t.ew); vNS.assign(t.ns); vAir.assign(t.air); vMisc.assign(misc);
    return pushDown(t.h.add(canopy(wp.x, wp.y, t.h, bio, misc, n.y)));
  })();
  // (b) WebGPU: a compute pass evaluates each level's vertices once, when that level snaps to a new place, into storage
  // buffers (a border of one vertex round each level for the normals). The vertex shader only reads: its height, its four
  // neighbours' for a central-difference normal, and five vec4 of what the ground shader paints from.
  const NB = M + 3, NV = NB * NB;
  const hArr = instancedArray(NV * LEVELS, 'float'), aArr = instancedArray(NV * LEVELS * 5, 'vec4');
  // one dispatch covers every level; only the levels that moved this frame do any work (one call: each costs CPU time)
  const uL = Array.from({ length: LEVELS }, () => uniform(new THREE.Vector4())); // centre x, z, cell, 1 when it must be filled
  const fill = Fn(() => {
    const o = instanceIndex, k = o.div(NV), id = o.sub(k.mul(NV)), bi = id.mod(NB), bj = id.div(NB);
    let L: any = uL[LEVELS - 1]; for (let q = LEVELS - 2; q >= 0; q--) L = select(k.equal(uint(q)), uL[q], L);
    const Lv = vec4(L).toVar();
    If(Lv.w.greaterThan(0.5), () => {
      const x = Lv.x.add(bi.toFloat().sub(M / 2 + 1).mul(Lv.z)), z = Lv.y.add(bj.toFloat().sub(M / 2 + 1).mul(Lv.z));
      const t = T.gTerrain(x, z);
      hArr.element(o).assign(t.h);
      const a = o.mul(5).toVar();
      aArr.element(a).assign(vec4(t.W.c, t.W.a, t.W.d, t.W.f));
      aArr.element(a.add(1)).assign(t.ew); aArr.element(a.add(2)).assign(t.ns); aArr.element(a.add(3)).assign(t.air);
      aArr.element(a.add(4)).assign(vec4(t.T, t.wr, t.wa, t.hn.sub(t.h)));
    });
  })().compute(NV * LEVELS);
  const hR = storage(hArr.value, 'float', NV * LEVELS).toReadOnly(), aR = storage(aArr.value, 'vec4', NV * LEVELS * 5).toReadOnly();
  const fedMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
  fedMat.positionNode = Fn(() => {
    const gi = round(positionGeometry.x.div(uLv.x)).add(M / 2 + 1), gj = round(positionGeometry.z.div(uLv.x)).add(M / 2 + 1);
    const id = gj.mul(NB).add(gi).add(uK.mul(NV)).toUint().toVar();
    const h = hR.element(id).toVar(), hl = hR.element(id.sub(uint(1))), hr = hR.element(id.add(uint(1))), hd = hR.element(id.sub(uint(NB))), hu = hR.element(id.add(uint(NB)));
    const n = normalize(vec3(hl.sub(hr), uLv.x.mul(2), hd.sub(hu))).toVar();
    vN.assign(n);
    const a = id.mul(uint(5)).toVar();
    const bio = aR.element(a).toVar(), misc = aR.element(a.add(uint(4))).toVar();
    vBio.assign(bio); vEW.assign(aR.element(a.add(uint(1)))); vNS.assign(aR.element(a.add(uint(2)))); vAir.assign(aR.element(a.add(uint(3)))); vMisc.assign(misc);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xz.toVar();
    return pushDown(h.add(canopy(wp.x, wp.y, h, bio, misc, n.y)));
  })();
  const nrm = normalize(vN);
  let ribN: any = nrm;
  const NT = groundNoiseTexture();
  {
    const p = positionWorld, x = p.x, z = p.z, y = p.y, xz = vec2(x, z);
    const dist = length(cameraPosition.sub(p));
    // detail from the noise texture at three scales (mipmapped: far away each settles to a neutral 0.5)
    const tM = texture(NT, xz.mul(1 / 430)), tD = texture(NT, xz.mul(1 / 41));
    const tF: any = opts.low ? vec4(0.5, 0.5, 0.5, 0.5) : texture(NT, xz.mul(1 / 4.7));
    const noise = tD.r.sub(0.5).mul(2.2).add(tM.g.sub(0.5).mul(0.9)); // about -1..1, blobs of ~10 m on ~50 m
    const fine = clamp(tD.r.mul(0.6).add(tD.g.mul(0.4)), 0, 1);
    const near = float(1).sub(smoothstep(float(25), float(140), dist));
    const tone = sin(x.mul(0.0031).add(sin(z.mul(0.0023)).mul(1.7))).mul(sin(z.mul(0.0041).add(0.7))).mul(0.5).add(0.5);
    const coast = vBio.x, alp = vBio.y, des = vBio.z, forr = vBio.w, grass = max(float(1).sub(coast).sub(alp).sub(des).sub(forr), 0);
    const flat = smoothstep(float(0.6), float(0.84), nrm.y);
    const grain = tD.g.mul(0.36).add(0.82), speck = tF.a.mul(0.34).add(0.83), pebble = tF.b;
    // grassland: lush, mid and sun-dried patches, clumps and bare spots
    const pat = tM.r.mul(0.7).add(tone.mul(0.3)), dry = smoothstep(float(0.5), float(0.72), tM.g.mul(0.65).add(tD.r.mul(0.35)));
    const grassC = mix(mix(vec3(0.17, 0.27, 0.07), vec3(0.32, 0.36, 0.11), smoothstep(float(0.3), float(0.65), pat)), vec3(0.5, 0.43, 0.19), dry.mul(0.85))
      .mul(grain).mul(speck).mul(mix(float(1), float(0.72), smoothstep(float(0.7), float(0.95), tF.b).mul(near)));
    const soil = vec3(0.3, 0.23, 0.15);
    // forest floor: dark moss, needle litter
    const forestC = mix(mix(vec3(0.08, 0.14, 0.045), vec3(0.18, 0.23, 0.08), fine.mul(0.7).add(tone.mul(0.3))), vec3(0.22, 0.16, 0.09), smoothstep(float(0.55), float(0.8), tM.g.mul(0.6).add(tD.b.mul(0.4))).mul(0.7)).mul(grain).mul(speck);
    // desert: warm sand, pale crests, darker stony flats (reg)
    const desertBase = mix(mix(vec3(0.46, 0.2, 0.08), vec3(0.72, 0.38, 0.15), tone.mul(0.5).add(fine.mul(0.5))), vec3(0.8, 0.5, 0.25), smoothstep(float(0.95), float(0.995), nrm.y).mul(fine.mul(0.4).add(0.2)));
    const reg = smoothstep(float(0.62), float(0.8), tM.b.mul(0.5).add(tM.r.mul(0.5))).mul(flat);
    const desertC = mix(desertBase, vec3(0.36, 0.2, 0.11).mul(pebble.mul(0.5).add(0.75)), reg.mul(0.75)).mul(tD.g.mul(0.18).add(0.91)).mul(tF.a.mul(0.16).add(0.92));
    // alpine: meadow below, scree and rock above
    const alpLow = mix(vec3(0.22, 0.28, 0.11), vec3(0.37, 0.35, 0.2), fine).mul(grain).mul(speck);
    const scree = mix(vec3(0.3, 0.29, 0.27), vec3(0.5, 0.47, 0.43), tD.b.mul(0.6).add(pebble.mul(0.4)));
    const alpC = mix(alpLow, scree, smoothstep(float(90), float(210), y.add(noise.mul(40))));
    const sand = mix(vec3(0.7, 0.55, 0.34), vec3(0.86, 0.72, 0.5), fine).mul(tF.a.mul(0.14).add(0.93));
    const coastC = mix(sand, mix(vec3(0.22, 0.32, 0.09), vec3(0.44, 0.45, 0.18), fine.mul(0.6).add(tone.mul(0.4))).mul(grain).mul(speck), smoothstep(float(2.2), float(5.5), y.add(noise.mul(1.5))));
    let col: any = grassC.mul(grass).add(forestC.mul(forr)).add(desertC.mul(des)).add(alpC.mul(alp)).add(coastC.mul(coast));
    // bare soil where the grassy biomes get a little steep
    col = mix(col, soil.mul(grain), smoothstep(float(0.93), float(0.82), nrm.y).mul(flat).mul(grass.add(forr).add(alp.mul(0.5)).min(1)).mul(0.55));
    // banded rock where it is steep: reddish in the desert, grey elsewhere; cracked by the cellular channel
    const band = sin(y.mul(0.55).add(sin(x.mul(0.013).add(z.mul(0.011))).mul(2.5)).add(tD.g.mul(3))).mul(0.5).add(0.5);
    const bandF = mix(band, float(0.5), smoothstep(float(150), float(700), dist));
    const rock = mix(mix(vec3(0.3, 0.29, 0.27), vec3(0.47, 0.44, 0.4), fine.mul(0.75).add(bandF.mul(0.25))), mix(vec3(0.43, 0.21, 0.1), vec3(0.7, 0.4, 0.21), bandF), des.add(coast.mul(0.3)).min(1));
    col = mix(rock.mul(tD.b.mul(0.35).add(0.78)).mul(tF.b.mul(0.2).add(0.9)), col, flat);
    // beaches at the water's edge, wet darker sand at it and below it
    const beach = float(1).sub(smoothstep(float(0.5), float(1.9), y.add(fine.mul(0.9)))).mul(flat.mul(0.6).add(0.4)).mul(float(1).sub(alp.mul(0.6)));
    col = mix(col, sand, beach);
    const wet = smoothstep(float(WATER - 0.15), float(WATER + 0.7), y.sub(tD.g.mul(0.3)));
    col = col.mul(mix(float(0.5), float(1), wet));
    // snow on the high ground, where it can lie
    const snow = smoothstep(float(270), float(310), y.add(noise.mul(45))).mul(smoothstep(float(0.5), float(0.72), nrm.y)).mul(alp.mul(2).min(1));
    col = mix(col, vec3(0.9, 0.92, 0.96).mul(tD.g.mul(0.1).add(0.95)), snow);
    // ridges and gullies down steep mountainsides, seen from afar: a ribbed pattern across the fall line that tilts the
    // normal (shading only: no height is evaluated) and darkens the grooves a little
    // two fixed rib patterns (along x and along z, warped), blended by which way the slope faces, so they run downhill
    const fl = vec2(nrm.x, nrm.z), fall = fl.div(max(length(fl), 1e-3)), wx = fall.x.mul(fall.x), wz = float(1).sub(wx);
    const phZ = z.mul(0.07).add(sin(x.mul(0.011).add(tone.mul(3))).mul(2.4)), phX = x.mul(0.07).add(sin(z.mul(0.011).add(tone.mul(3))).mul(2.4));
    const gAmp = alp.min(1).mul(float(1).sub(flat)).mul(smoothstep(float(120), float(500), dist)).mul(smoothstep(float(50), float(150), y)).mul(0.5);
    let tilt: any = vec3(cos(phX).mul(wz), 0, cos(phZ).mul(wx)).mul(gAmp);
    col = col.mul(float(1).add(sin(phZ).mul(wx).add(sin(phX).mul(wz)).mul(gAmp).mul(0.3)));
    if (!opts.low) {
      // wind ripples on sand (desert flats and beaches), close by only: a warped wave across the wind tilts the normal
      const ph = x.mul(0.8).add(z.mul(0.6)).mul(2.6).add(tD.g.mul(16)).add(tM.r.mul(30));
      const rAmp = des.add(beach.mul(0.6)).min(1).mul(smoothstep(float(0.9), float(0.98), nrm.y)).mul(float(1).sub(smoothstep(float(14), float(60), dist))).mul(float(1).sub(reg)).mul(float(1).sub(smoothstep(float(0.4), float(0.9), vMisc.y))).mul(0.17);
      tilt = tilt.add(vec3(0.8, 0, 0.6).mul(cos(ph).mul(rAmp)));
      col = col.mul(float(1).add(sin(ph).mul(rAmp).mul(0.25)));
    }
    // the far canopy (see canopy()): crowns from the cellular channel (about 3.4 m apart) in clumps (about 36 m), dark gaps
    // where the stand is thin. The canopy leans to the sun and each crown's top leans further: forests catch the low sun.
    const canA = smoothstep(float(0.4), float(2.5), vCan.x).toVar();
    const crown = smoothstep(float(0.88).sub(vCan.y), float(1.12).sub(vCan.y), tD.b.mul(0.75).add(tM.b.mul(0.25))).toVar();
    const sl = Math.hypot(SD.x, SD.z);
    tilt = tilt.add(vec3(SD.x / sl, 0, SD.z / sl).mul(tD.b.sub(0.5).mul(1.4).add(0.35)).mul(canA));
    ribN = normalize(nrm.add(tilt));
    // the levelled band of a road and the plateau of a town
    const road = vMisc.y, town = vMisc.x;
    // in towns the levelled ground is a patchwork of packed earth, gravel and worn grass (it was one flat grey)
    const lev = mix(vec3(0.38, 0.34, 0.28), vec3(0.46, 0.43, 0.38), fine).mul(speck);
    const earth = mix(vec3(0.33, 0.26, 0.18), vec3(0.42, 0.35, 0.26), tD.b).mul(grain), gravel = mix(vec3(0.4, 0.39, 0.36), vec3(0.5, 0.48, 0.44), pebble).mul(speck);
    const patchT = mix(mix(earth, gravel, smoothstep(float(0.4), float(0.65), tD.g)), col.mul(0.92), smoothstep(float(0.5), float(0.72), tM.r.mul(0.6).add(tD.r.mul(0.4))).mul(0.85));
    col = mix(col, mix(lev, patchT, smoothstep(float(0.2), float(0.6), town)), smoothstep(float(0.85), float(1), road).mul(float(0.35).add(town.mul(0.5))).mul(flat));
    // ---- roads, painted: distance to the centre line of the nearest line each way (parameters come from the vertices)
    const ln = (v: any, t: any) => { const L = { b: v.x, p1: v.y, p2: v.z }; const s = T.gSlope(L, t); return { c: T.gPos(L, t), k: sqrt(s.mul(s).add(1)) }; };
    const lE = ln(vEW, x), lN = ln(vNS, z);
    const dE = z.sub(lE.c).div(lE.k), dN = x.sub(lN.c).div(lN.k);
    const eE = smoothstep(float(0.5), float(0.95), vEW.w), eN = smoothstep(float(0.5), float(0.95), vNS.w);
    const fwE = fwidth(dE).add(0.01), fwN = fwidth(dN).add(0.01);
    const cover = (d: any, fw: any, hw: any) => float(1).sub(smoothstep(float(hw).sub(fw), float(hw).add(fw), abs(d)));
    const stripe = (d: any, fw: any, c: number, hw: number) => float(1).sub(smoothstep(float(hw).sub(fw), float(hw).add(fw), abs(abs(d).sub(c)))).mul(clamp(float(hw * 2).div(fw), 0, 1));
    // a ragged tarmac edge: the half-width wanders a few centimetres with the noise
    const rag = tD.b.sub(0.5).mul(0.34).add(tF.g.sub(0.5).mul(0.22));
    const aE = cover(dE, fwE, rag.add(ROAD_HALF)).mul(eE), aN = cover(dN, fwN, rag.add(ROAD_HALF)).mul(eN);
    const dash = (s: any) => step(fract(s.div(12)), float(0.5));
    // some roads have a solid centre line, the rest dashed (from the line's own random phase)
    const solidE = step(fract(vEW.y.mul(1.37)), float(0.3)), solidN = step(fract(vNS.y.mul(1.37)), float(0.3));
    const centre = (d: any, fw: any, s: any, solid: any) => stripe(d, fw, 0, 0.08).mul(max(dash(s), solid));
    const linesE = stripe(dE, fwE, ROAD_HALF - 0.35, 0.09).add(centre(dE, fwE, x, solidE)).mul(eE).mul(float(1).sub(aN));
    const linesN = stripe(dN, fwN, ROAD_HALF - 0.35, 0.09).add(centre(dN, fwN, z, solidN)).mul(eN).mul(float(1).sub(aE));
    const pave = cover(dE, fwE, ROAD_HALF + 2.6).mul(eE).max(cover(dN, fwN, ROAD_HALF + 2.6).mul(eN)).mul(smoothstep(float(0.15), float(0.4), town));
    // the verge: trodden dirt along the road, broken up by the noise and thinning outwards
    const dV = min(abs(dE).add(float(1).sub(eE).mul(99)), abs(dN).add(float(1).sub(eN).mul(99)));
    // ---- farmland (fields.ts): crops in rows, grass margins at the field edges, the dark line where a hedge stands. Only on
    // gentle dry grassland, clear of roads, towns and airstrips. Each crop: a base and a row colour, a row spacing and how
    // strongly the rows show; rows fade to their average where they get finer than a pixel. Worked out only on farmland
    // pixels (a branch); derivatives are not allowed inside it (WGSL), so pixel sizes come from the world position outside.
    let fieldDbg: any = vec3(0, 0, 0);
    if (opts.fields) {
      const FL = opts.fields;
      const fm = FL.gFarm(x, z, grass, vFld.z).mul(smoothstep(float(FLAT + 3), float(FLAT + 8), dV)).mul(float(1).sub(smoothstep(float(0.02), float(0.12), vMisc.x)))
        .mul(float(1).sub(smoothstep(float(0), float(0.05), vMisc.z))).mul(smoothstep(float(0.92), float(0.97), nrm.y)).mul(smoothstep(float(WATER + 2), float(WATER + 4), y)).toVar();
      const fwX = fwidth(x).toVar(), fwZ = fwidth(z).toVar(), fwU = fwX.add(fwZ.mul(0.17)).add(0.002), fwV = fwZ.add(fwX.mul(0.17)).add(0.002); // u ~ x, v ~ z (the warp tilts them <= 0.17)
      const before = col;
      col = Fn(() => {
        const out = vec3(before).toVar();
        If(fm.greaterThan(0.002), () => {
          const fa = FL.gAt(x, z, vFld.xy), c = fa.crop;
          const per = (rows: number[][]) => { let r: any = vec3(rows[7][0], rows[7][1], rows[7][2]); for (let k = 6; k >= 0; k--) r = select(c.lessThan(k + 0.5), vec3(rows[k][0], rows[k][1], rows[k][2]), r); return r; };
          //                 pasture              meadow                wheat               stubble             ploughed            young rows          rapeseed           lavender
          const A = per([[0.2, 0.31, 0.075], [0.24, 0.33, 0.085], [0.53, 0.42, 0.14], [0.56, 0.5, 0.29], [0.29, 0.19, 0.115], [0.27, 0.2, 0.11], [0.78, 0.66, 0.1], [0.34, 0.28, 0.44]]);
          const B = per([[0.25, 0.36, 0.1], [0.29, 0.36, 0.11], [0.45, 0.34, 0.11], [0.47, 0.42, 0.23], [0.19, 0.12, 0.075], [0.18, 0.34, 0.065], [0.52, 0.56, 0.11], [0.19, 0.24, 0.09]]);
          const rw = per([[5, 0.25, 0], [5, 0, 0], [0.9, 0.45, 0], [4.2, 0.7, 0], [0.85, 0.85, 0], [0.75, 0.9, 0], [0.9, 0.25, 0], [1.5, 0.65, 0]]); // spacing (m), strength
          const alongU = fa.r2.lessThan(0.5);
          const ph = select(alongU, fa.u, fa.v).div(rw.x);
          const rowsAA = float(1).sub(smoothstep(float(0.2), float(0.5), select(alongU, fwU, fwV).div(rw.x)));
          const s = mix(float(0.5), smoothstep(float(0.25), float(0.75), sin(ph.mul(Math.PI * 2)).mul(0.5).add(0.5)), rowsAA);
          const fc = mix(A, B, s.mul(rw.y)).mul(fa.r2.mul(0.18).add(0.91)).mul(grain.mul(0.5).add(0.5)).mul(tM.r.mul(0.24).add(0.88)).toVar();
          // wild flowers in the meadows, close by
          const bloom = smoothstep(float(0.7), float(0.76), tF.a).mul(near).mul(select(c.lessThan(1.5).and(c.greaterThan(0.5)), float(1), float(0)));
          fc.assign(mix(fc, mix(vec3(0.85, 0.72, 0.2), vec3(0.6, 0.42, 0.75), tD.r), bloom));
          // a grass margin round every field, and under a hedge dark leaf litter and its shade (AA: the line thins out, never shimmers)
          fc.assign(mix(fc, grassC.mul(0.95), float(1).sub(smoothstep(float(1.0), float(2.6), min(fa.du, fa.dv)))));
          const line = (d: any, fw: any, on: any) => on.mul(cover(d, fw.add(0.02), 1.2)).mul(clamp(float(1.6).div(fw.add(0.02)), 0, 1));
          fc.assign(mix(fc, vec3(0.05, 0.1, 0.035), max(line(fa.du, fwU, fa.hu), line(fa.dv, fwV, fa.hv))));
          out.assign(mix(out, fc, fm));
        });
        return out;
      })();
      fieldDbg = (vec3 as any)(fm, 0, FL.gFarm(x, z, grass, vFld.z));
    }
    const vergeBreak = smoothstep(float(0.38), float(0.62), tD.g.mul(0.6).add(tF.a.mul(0.4)).add(float(1).sub(dV.div(FLAT)).mul(0.55)).sub(0.2));
    const farRoad = float(1).sub(smoothstep(float(150), float(700), dist).mul(0.75));
    const verge = cover(dE, fwE, FLAT - 0.5).mul(eE).max(cover(dN, fwN, FLAT - 0.5).mul(eN)).mul(vergeBreak).mul(farRoad);
    const shoulder = cover(dE, fwE, rag.mul(1.6).add(ROAD_HALF + 0.6)).mul(eE).max(cover(dN, fwN, rag.mul(1.6).add(ROAD_HALF + 0.6)).mul(eN));
    col = mix(col, mix(col.mul(0.7), mix(vec3(0.34, 0.28, 0.2), vec3(0.44, 0.38, 0.3), fine).mul(speck), 0.65), verge.mul(0.8));
    col = mix(col, mix(vec3(0.2, 0.185, 0.165), vec3(0.3, 0.27, 0.235), pebble).mul(grain), shoulder.mul(flat.mul(0.4).add(0.45)).mul(farRoad));
    col = mix(col, mix(vec3(0.42, 0.41, 0.39), vec3(0.5, 0.49, 0.46), fine).mul(tF.b.mul(0.12).add(0.94)), pave);
    // asphalt: aggregate speckle, darker repair patches, lighter worn tracks in each lane and darker tyre lines between
    const dR = select(aE.greaterThan(aN), dE, dN);
    const lane = abs(abs(dR).sub(2.1));
    const tyres = float(1).sub(smoothstep(float(0.18), float(0.5), abs(lane.sub(0.85)))).mul(tD.g.mul(0.6).add(0.4));
    const patchA = smoothstep(float(0.74), float(0.8), tM.b.mul(0.4).add(tD.b.mul(0.6)));
    const asphalt = mix(vec3(0.085, 0.085, 0.09), vec3(0.125, 0.12, 0.115), fine).mul(speck).mul(float(1).sub(tyres.mul(0.2))).mul(float(1).sub(patchA.mul(0.3)))
      .mul(float(1).add(smoothstep(float(0.5), float(0.1), lane).mul(0.08)));
    // the airstrip: paving, a dashed centre line, edge lines, threshold bars
    const hl = length(vAir.zw), has = step(float(1), hl), u = vAir.zw.div(max(hl, 1)), rel = vec2(x, z).sub(vAir.xy);
    const along = dot(rel, u), across = rel.x.mul(u.y).sub(rel.y.mul(u.x)), fwA = fwidth(across).add(0.01);
    const run = cover(across, fwA, RUN_PAVE).mul(step(abs(along), hl.add(10))).mul(has);
    const runLines = stripe(across, fwA, 0, 0.45).mul(step(fract(along.div(36)), float(0.5))).mul(step(abs(along), hl.sub(70)))
      .add(stripe(across, fwA, RUN_PAVE - 1, 0.3))
      .add(step(hl.sub(48), abs(along)).mul(step(abs(along), hl.sub(14))).mul(step(fract(across.div(2.6)), float(0.55))).mul(step(abs(across), float(11.5))))
      .min(1).mul(run);
    const runShoulder = float(1).sub(smoothstep(float(18), float(26), abs(across))).mul(step(abs(along), hl.add(30))).mul(has).mul(flat);
    col = mix(col, mix(vec3(0.27, 0.32, 0.12), vec3(0.34, 0.37, 0.16), fine).mul(grain), runShoulder.mul(float(1).sub(run)));
    const tar = aE.max(aN).max(run);
    col = mix(col, asphalt, tar);
    // canopy colours: broadleaf mid-green, birch yellow-green, conifers dark teal; some broadleaf stands turning gold and rust
    {
      const leaf0 = mix(mix(vec3(0.15, 0.25, 0.055), vec3(0.27, 0.34, 0.085), vCan.w), vec3(0.055, 0.14, 0.085), vCan.z);
      const gold = smoothstep(float(0.66), float(0.82), tM.r.mul(0.75).add(tD.r.mul(0.25))).mul(float(1).sub(vCan.z)).mul(0.65);
      const leaf = mix(leaf0, mix(vec3(0.46, 0.33, 0.07), vec3(0.5, 0.24, 0.07), tD.a), gold);
      // crown by crown close to; further off it settles to the stand's average (no speckle where crowns are under a pixel)
      const det = float(1).sub(smoothstep(float(500), float(2200), dist));
      const cover = mix(vCan.y.mul(0.35).add(0.65), crown, det), lit = mix(float(0.95), tD.b.mul(0.55).add(0.68), det);
      const canC = mix(col.mul(0.55), leaf.mul(lit).mul(tM.g.mul(0.24).add(0.88)), cover);
      col = mix(col, canC, canA.mul(float(1).sub(tar)));
    }
    // paint: worn and flaking close up, softened far away
    const wear = smoothstep(float(0.14), float(0.3), tF.a.mul(0.5).add(tD.g.mul(0.5))).mul(0.25).add(0.75);
    col = mix(col, vec3(0.86, 0.84, 0.79), linesE.add(linesN).add(runLines).min(1).mul(wear).mul(float(1).sub(smoothstep(float(250), float(900), dist).mul(0.6))));
    // sun shadows of buildings, trees and parked cars, and contact darkening round them (light-shade.ts): one texture tap
    let shDbg: any = vec3(0, 0, 0);
    if (opts.shade) {
      const sh = opts.shade.node(positionWorld, float(0));
      shDbg = vec3(sh.shadow, sh.ao, 0);
      const ndl = max(dot(ribN, vec3(SD.x, SD.y, SD.z)), 0);
      const k = mix(float(1), float(0.52), smoothstep(float(0.02), float(0.2), ndl));
      col = col.mul(mix(vec3(1, 1, 1), vec3(0.9, 0.95, 1.06).mul(k), sh.shadow)).mul(float(1).sub(sh.ao.mul(0.55)));
    }
    groundMat.colorNode = (select as any)(dbg.equal(1), vec3(linesE, linesN, runLines), select(dbg.equal(2), vec3(aE, aN, run), select(dbg.equal(3), vec3(fract(dE), fract(dN), eE), select(dbg.equal(4), nrm.mul(0.5).add(0.5), select(dbg.equal(5), shDbg, select(dbg.equal(6), fieldDbg, col))))));
    groundMat.roughnessNode = mix(mix(float(0.97), float(0.62), snow), float(0.82).sub(tyres.mul(0.1)), tar).mul(mix(float(0.45), float(1), wet));
  }
  groundMat.normalNode = transformNormalToView(ribN);
  fedMat.normalNode = groundMat.normalNode; fedMat.colorNode = groundMat.colorNode; fedMat.roughnessNode = groundMat.roughnessNode;
  let fed: THREE.WebGPURenderer | null = null, gpuR: THREE.WebGPURenderer | null = null; // set by bakeEnv when the renderer is WebGPU
  const setFed = (on: boolean) => { fed = on ? gpuR : null; for (const L of levels) L.material = fed ? fedMat : groundMat; placed.fill(NaN); };
  const placed: number[] = [];

  const levels: THREE.Mesh[] = [];
  for (let k = 0; k < LEVELS; k++) {
    const c = C0 * 2 ** k, mesh = new THREE.Mesh(gridGeometry(M, c, k === 0 ? 0 : H), groundMat);
    mesh.frustumCulled = false; mesh.receiveShadow = k === 0; mesh.castShadow = false; mesh.renderOrder = -10 + k; mesh.name = 'ground' + k;
    mesh.matrixAutoUpdate = true;
    mesh.userData.lv = new THREE.Vector4(c, 1e9, 0, 0); mesh.userData.cell = c; mesh.userData.k = k; placed.push(NaN, NaN);
    group.add(mesh); levels.push(mesh);
  }
  const reach = (M / 2) * C0 * 2 ** (LEVELS - 1); // half-size of the last level

  // ---------------------------------------------------------------- water: one sheet at sea level that follows the camera
  const waterMat = new THREE.MeshStandardNodeMaterial({ transparent: true, roughness: 0.07, metalness: 0 });
  {
    const w = positionWorld.xz, dist = length(cameraPosition.sub(positionWorld));
    const depth = float(WATER).sub(T.naturalNode(w)).toVar();
    const calm = float(1).sub(smoothstep(float(40), float(700), dist).mul(0.88));
    let sx: any = float(0), sz: any = float(0);
    for (const [dx, dz, len, amp, spd] of [[0.8, 0.6, 11, 0.05, 1.1], [-0.35, 0.94, 6.3, 0.045, 1.4], [0.97, -0.24, 3.1, 0.04, 1.9], [0.2, 0.98, 1.7, 0.035, 2.4], [-0.7, -0.7, 0.9, 0.03, 3.1]]) {
      const kk = (Math.PI * 2) / len, fade = float(1).sub(smoothstep(float(len * 12), float(len * 60), dist)); // short waves fade out before they alias
      const c = cos(dot(w, vec2(dx, dz)).mul(kk).add(time.mul(spd))).mul(amp * kk * len * 0.16).mul(fade);
      sx = sx.add(c.mul(dx)); sz = sz.add(c.mul(dz));
    }
    // wind patches: slow drifting areas of rougher and calmer water (catch the sun glint differently), from the noise texture
    const wind = texture(NT, w.mul(1 / 900).add(vec2(time.mul(0.0011), time.mul(0.0006)))).r;
    const gust = smoothstep(float(0.35), float(0.7), wind);
    waterMat.normalNode = transformNormalToView(normalize(vec3(sx.mul(calm).negate(), 1, sz.mul(calm).negate())));
    const lap = depth.add(sin(time.mul(0.9).add(dot(w, vec2(0.05, 0.03)))).mul(0.06));
    const fn = texture(NT, w.mul(1 / 7).add(vec2(0, time.mul(0.05)))).g.mul(0.6).add(texture(NT, w.mul(1 / 2.3).sub(vec2(time.mul(0.04), 0))).a.mul(0.4));
    const foam = float(1).sub(smoothstep(float(150), float(500), dist)).mul(float(1).sub(smoothstep(float(0.02), float(0.75), lap)))
      .mul(smoothstep(float(0.38), float(0.62), fn.add(float(0.3).sub(lap))));
    // colour by depth: clear turquoise over sand, teal, then a deep blue
    const shallowC = mix(vec3(0.16, 0.42, 0.38), vec3(0.04, 0.24, 0.27), smoothstep(float(0.3), float(4), depth));
    const waterC = mix(shallowC, mix(vec3(0.012, 0.075, 0.12), vec3(0.01, 0.05, 0.1), gust), smoothstep(float(3), float(16), depth));
    waterMat.colorNode = mix(waterC, vec3(0.95, 0.92, 0.86), foam);
    waterMat.roughnessNode = mix(mix(float(0.05), float(0.2), smoothstep(float(150), float(2500), dist)).add(gust.mul(0.07)), float(0.7), foam);
    waterMat.opacityNode = mix(float(0.35), float(0.96), smoothstep(float(0), float(3), depth)).max(foam.mul(0.9)).mul(smoothstep(float(-0.05), float(0.05), depth));
  }
  waterMat.envMapIntensity = 0.6;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(reach * 2, reach * 2, 24, 24).rotateX(-Math.PI / 2), waterMat);
  water.frustumCulled = false; water.renderOrder = -1; water.name = 'water'; group.add(water);

  // ---------------------------------------------------------------- sky, sun, light, fog (see ground-sky.ts)
  const sunDir = SD;
  const atmo = makeAtmosphere({ sunDir, noise: NT, low: opts.low });
  const sky = atmo.mkDome(); sky.renderOrder = -20; group.add(sky);
  const sun = new THREE.DirectionalLight(0xffb070, 5.0); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 120 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  group.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0x84a8c8, 0x6a5034, 1.05); group.add(hemi); // a teal sky fill: shadows go teal, not violet
  const fogDensity = (opts.low ? 2 : 1) * 1.45e-4;
  scene.fog = new THREE.FogExp2(0xb8c4c8, fogDensity);
  { const f = atmo.fogNodes(fogDensity, reach); (scene as any).fogNode = fog(f.color, f.factor); }

  const envScene = new THREE.Scene(); envScene.add(atmo.mkDome());
  const disc = new THREE.Mesh(new THREE.CircleGeometry(4000, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x6f6a4a })); disc.position.y = -2; envScene.add(disc);

  return {
    levels, water, sky, sun, sunDir, hemi, reach, cell0: C0, dev: { hArr, aArr, NB, NV, M, placed, setFed, dbg },
    bakeEnv(r: THREE.WebGPURenderer, sc: THREE.Scene) {
      if ((r as any).backend?.isWebGPUBackend) { gpuR = r; setFed(true); }
      const pm = new THREE.PMREMGenerator(r); sc.environment = pm.fromScene(envScene as any, 0, 1, 80000).texture; sc.environmentIntensity = 0.9; pm.dispose(); },
    update(f: THREE.Vector3) {
      let prev: THREE.Vector4 | null = null, dirty = false;
      for (let k = 0; k < levels.length; k++) {
        const L = levels[k], c = L.userData.cell as number, s = c * SN;
        const cx = Math.round(f.x / s) * s, cz = Math.round(f.z / s) * s;
        L.position.set(cx, 0, cz);
        const moved = placed[k * 2] !== cx || placed[k * 2 + 1] !== cz;
        uL[k].value.set(cx, cz, c, moved ? 1 : 0); dirty ||= moved; placed[k * 2] = cx; placed[k * 2 + 1] = cz;
        const lv = L.userData.lv as THREE.Vector4; lv.set(c, 1e9, 0, 0);
        if (prev) prev.set(prev.x, (H / 2) * c, cx, cz); // the level inside pushes down what is outside this ring's hole
        prev = lv;
      }
      if (fed && dirty) fed.compute(fill);
      const ws = 64; water.position.set(Math.round(f.x / ws) * ws, WATER, Math.round(f.z / ws) * ws);
      sky.position.copy(f); sun.target.position.copy(f); sun.position.copy(f).addScaledVector(sunDir, 60);
    },
  };
}
