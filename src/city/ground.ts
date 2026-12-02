// The city's ground, water, sky and light. The ground is the same camera-following grids as the wild world (a fine square
// and rings of coarser cells round it, the inner level pushed under the next ring where they overlap), displaced in the
// vertex shader by the city height function (cheap: a few sines; no compute pass needed). The fragment shader paints the
// street plan straight from layout.ts: asphalt with lane markings by road class, zebra crossings at junctions, kerbs and
// paving slabs, lawns, parks, parking lots, the runway. At dusk the street lamps' pools of light are painted on the road
// at the very spots blocks.ts stands the lamps; far away they merge into a warm glow along every street, so from the air
// the grid of lit streets runs to the horizon.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, sin, cos, abs, max, min, mix, smoothstep, normalize, length, dot, fract, step, select, fwidth, clamp, exp, floor,
  positionGeometry, positionWorld, cameraPosition, modelWorldMatrix, uniform, varyingProperty, transformNormalToView, time, fog, texture,
} from 'three/tsl';
import { WATER, HW, SW, LAMP_SP, RAMP, RUN_HW, RUN_HL, G, type City } from './layout';
import { groundNoiseTexture } from '../world/ground-tex';
import { makeSky } from './sky';
import type { MoodClock } from './mood';
import { createRoadMap } from './roadmap';
import { cityTextures, bump, lum } from './surface';

export const dbg = uniform(0);

function gridGeometry(m: number, c: number, h: number) {
  const n = m + 1, pos = new Float32Array(n * n * 3), idx: number[] = [], lo = (m - h) / 2, hi = (m + h) / 2;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.set([(i - m / 2) * c, 0, (j - m / 2) * c], (j * n + i) * 3);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    if (h > 0 && i >= lo && i < hi && j >= lo && j < hi) continue;
    const a = j * n + i, b = a + n; idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), m * c);
  return g;
}

export function createCityGround(group: THREE.Group, scene: THREE.Scene, L: City, o: { low: boolean; rf: number; mood: MoodClock }) {
  const MD = o.mood, SD = MD.sunDir.clone();
  const RM = createRoadMap(L);
  const C0 = o.low ? 4 : 2, M = o.low ? 48 : 96, LEVELS = o.low ? 7 : 8, SN = o.low ? 4 : 8, H = M / 2 - SN;
  const uLv = uniform(new THREE.Vector4()).onObjectUpdate(({ object }: any) => object.userData.lv);
  const vN = varyingProperty('vec3', 'cgN'), vI = varyingProperty('vec4', 'cgI');
  const pushDown = (h: any) => {
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xz;
    const out = max(abs(wp.x.sub(uLv.z)), abs(wp.y.sub(uLv.w))).greaterThan(uLv.y.add(0.01));
    return vec3(positionGeometry.x, h.sub(select(out, uLv.x.mul(2).add(2), float(0))), positionGeometry.z);
  };
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  mat.positionNode = Fn(() => {
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xz.toVar();
    const t = L.gHeight(wp.x, wp.y), e = uLv.x.mul(0.5);
    const hx = L.gHeight(wp.x.add(e), wp.y).h, hz = L.gHeight(wp.x, wp.y.add(e)).h;
    vN.assign(normalize(vec3(t.h.sub(hx), e, t.h.sub(hz))));
    vI.assign(vec4(t.C, t.A, L.gDensity(wp.x, wp.y), L.gI(wp.x, wp.y)));
    return pushDown(t.h);
  })();
  const nrm = normalize(vN);
  let GN: any = null;
  const NT = groundNoiseTexture();
  {
    const p = positionWorld, x = p.x, z = p.z, y = p.y, xz = vec2(x, z), dist = length(cameraPosition.sub(p));
    const tM = texture(NT, xz.mul(1 / 430)), tD = texture(NT, xz.mul(1 / 37));
    const tF: any = o.low ? vec4(0.5, 0.5, 0.5, 0.5) : texture(NT, xz.mul(1 / 4.3));
    const fine = clamp(tD.r.mul(0.6).add(tD.g.mul(0.4)), 0, 1), speck = tF.a.mul(0.3).add(0.85);
    const { SX, SZ } = L.salts;
    const AX = L.gAxis(x, SX), AZ = L.gAxis(z, SZ);
    const cx = L.gCls(AX, L.PHX).toVar(), cz = L.gCls(AZ, L.PHZ).toVar();
    // which road segments exist here and what the cell is: a few texels of the road map (worked out on the CPU)
    const seg = RM.gSegments(AX, AZ, cx, cz);
    const ex = seg.ex.toVar(), ez = seg.ez.toVar(), mode = seg.mode.toVar(), open = seg.open.toVar(), air = seg.air.toVar();
    const hwOf = (c: any) => select(c.lessThan(0.5), float(HW[0]), select(c.lessThan(1.5), float(HW[1]), float(HW[2])));
    const swOf = (c: any) => select(c.lessThan(0.5), float(SW[0]), select(c.lessThan(1.5), float(SW[1]), float(SW[2])));
    const hwX = hwOf(cx).toVar(), hwZ = hwOf(cz).toVar(), swX = swOf(cx), swZ = swOf(cz);
    const dX = abs(AX.d).toVar(), dZ = abs(AZ.d).toVar();
    const fw = fwidth(x).add(fwidth(z)).mul(0.5).add(0.01).toVar();
    const cover = (d: any, hw: any) => float(1).sub(smoothstep(hw.sub(fw), hw.add(fw), d));
    const line = (d: any, c: number, w: number) => float(1).sub(smoothstep(float(w).sub(fw), float(w).add(fw), abs(d.sub(c)))).mul(clamp(float(w * 2).div(fw), 0, 1));
    const roadX = cover(dX, hwX).mul(ex).toVar(), roadZ = cover(dZ, hwZ).mul(ez).toVar();
    const walkX = cover(dX, hwX.add(swX)).mul(ex), walkZ = cover(dZ, hwZ.add(swZ)).mul(ez);
    const road = max(roadX, roadZ).toVar(), walk = max(walkX, walkZ).mul(float(1).sub(road)).toVar();
    const junction = roadX.mul(roadZ);
    // ---- markings along one road. d: signed distance across, a: distance along, c: class
    const dash = (a: any, on: number, per: number) => step(fract(a.div(per)), float(on / per));
    const marks = (d: any, a: any, c: any, hw: any) => {
      const ad = abs(d);
      const street = line(d, 0, 0.07).mul(dash(a, 3, 7.5)).add(line(ad, HW[0] - 2.3, 0.06));
      const ave = line(ad, 0.18, 0.06).add(line(ad, 3.45, 0.07).mul(dash(a, 3, 9))).add(line(ad, HW[1] - 2.4, 0.06));
      const hwy = line(ad, 1.0, 0.08).add(line(ad, 4.6, 0.08).mul(dash(a, 4, 12))).add(line(ad, 8.2, 0.08).mul(dash(a, 4, 12))).add(line(ad, hw.sub(1.3), 0.1));
      const yellow = select(c.greaterThan(0.5), line(ad, 0.18, 0.06).mul(select(c.lessThan(1.5), float(1), float(0))).add(select(c.greaterThan(1.5), line(ad, 1.0, 0.08), float(0))), float(0));
      return { white: select(c.lessThan(0.5), street, select(c.lessThan(1.5), ave.sub(line(ad, 0.18, 0.06)), hwy.sub(line(ad, 1.0, 0.08)))).max(0), yellow, median: select(c.greaterThan(1.5), cover(ad, float(0.6)), float(0)) };
    };
    const mX = marks(AX.d, z, cx, hwX), mZ = marks(AZ.d, x, cz, hwZ);
    // markings stop inside junctions; zebra crossings just outside them, stop lines behind
    const zebraX = roadX.mul(ez).mul(step(hwZ.add(0.8), dZ)).mul(step(dZ, hwZ.add(4.2))).mul(step(fract(AX.d.div(1.15)), float(0.55))).mul(step(dX, hwX.sub(0.4)));
    const zebraZ = roadZ.mul(ex).mul(step(hwX.add(0.8), dX)).mul(step(dX, hwX.add(4.2))).mul(step(fract(AZ.d.div(1.15)), float(0.55))).mul(step(dZ, hwZ.sub(0.4)));
    const nearJX = ez.mul(step(dZ, hwZ.add(5))), nearJZ = ex.mul(step(dX, hwX.add(5)));
    const white = mX.white.mul(roadX).mul(float(1).sub(nearJX)).add(mZ.white.mul(roadZ).mul(float(1).sub(nearJZ))).add(zebraX).add(zebraZ).min(1).mul(float(1).sub(junction));
    const yellow = mX.yellow.mul(roadX).mul(float(1).sub(nearJX)).add(mZ.yellow.mul(roadZ).mul(float(1).sub(nearJZ))).min(1).mul(float(1).sub(junction));
    const median = mX.median.mul(roadX).mul(float(1).sub(nearJX)).add(mZ.median.mul(roadZ).mul(float(1).sub(nearJZ))).min(1).mul(float(1).sub(junction));
    // ---- surfaces
    const dR = select(roadX.greaterThan(roadZ), dX, dZ), hwR = select(roadX.greaterThan(roadZ), hwX, hwZ);
    const lane = abs(fract(dR.div(3.45)).sub(0.5));
    const tyres = float(1).sub(smoothstep(float(0.06), float(0.2), abs(lane.sub(0.25)))).mul(tD.g.mul(0.6).add(0.4)).mul(step(dR, hwR.sub(2.4)));
    const patchA = smoothstep(float(0.72), float(0.78), tM.b.mul(0.4).add(tD.b.mul(0.6)));
    // the Gemini textures: asphalt (two scales, the coarse one turned, so its repeat does not show), paving slabs, lawn grass,
    // gravel on the far roofs
    const TX = cityTextures();
    const sA = texture(TX.asphalt, xz.div(4.2)).rgb, sA2 = texture(TX.asphalt, vec2(x.mul(0.6).add(z.mul(0.8)), z.mul(0.6).sub(x.mul(0.8))).div(19)).rgb;
    const sPv = texture(TX.pavement, xz.div(7.2)).rgb, sRf = texture(TX.roof, xz.div(9)).rgb; // 4 x 4 slabs of 1.8 m
    const sG = texture(TX.grass, xz.div(2.8)).rgb;
    const asphaltH = lum(sA).mul(0.7).add(lum(sA2).mul(0.3));
    const asphalt = sA.mul(0.62).add(sA2.mul(0.18)).mul(0.36).mul(float(1).sub(tyres.mul(0.22))).mul(float(1).sub(patchA.mul(0.2))).toVar();
    // pavements: the slab picture, a pale kerb stone at the road edge
    const pave = sPv.mul(0.4);
    const kerb = max(cover(dX, hwX.add(0.32)).sub(roadX).mul(ex), cover(dZ, hwZ.add(0.32)).sub(roadZ).mul(ez)).max(0);
    // lots: lawns where it is green (parks, homes), paving downtown, concrete in the yards
    const D = vI.z, I = vI.w;
    const bh = L.gBlock(AX, AZ);
    // a small park on some blocks of ordinary cells (blocks.ts makes the same choice from the same hash), all of a park cell
    const greenBlock = step(bh, vI.y.mul(0.2).add(0.04)).mul(step(mode, float(0.5))).max(select(open.greaterThan(0.5).and(open.lessThan(1.5)), float(1), float(0)));
    const res = float(1).sub(smoothstep(float(0.27), float(0.36), D)), ind = smoothstep(float(0.45), float(0.62), I).mul(float(1).sub(smoothstep(float(0.58), float(0.66), D)));
    // lawns: the grass picture, worn to a dry yellow-brown in patches
    const grass = mix(sG.mul(0.46), sG.mul(vec3(0.95, 0.78, 0.5)).mul(0.6), smoothstep(float(0.6), float(0.8), tM.r)).mul(fine.mul(0.3).add(0.85));
    const plaza = sPv.mul(vec3(0.5, 0.48, 0.45)).mul(fine.mul(0.25).add(0.88));
    const yard = mix(vec3(0.2, 0.2, 0.2), vec3(0.28, 0.27, 0.25), tD.b).mul(speck);
    // park paths: the same slow pattern blocks.ts leaves trees out of
    const pathP = sin(x.mul(0.045)).mul(sin(z.mul(0.05))).add(sin(x.add(z).mul(0.02)));
    const parkC = mix(grass, vec3(0.3, 0.27, 0.22).mul(speck), smoothstep(float(0.62), float(0.7), pathP).mul(float(1).sub(smoothstep(float(0.82), float(0.9), pathP))));
    let lot: any = mix(mix(plaza, grass, res.mul(0.85)), yard, ind);
    lot = mix(lot, parkC, greenBlock);
    // stadium cells: a car park round the bowl, a pitch inside it
    const scx = AX.i.add(0.5).mul(G), scz = AZ.i.add(0.5).mul(G), ell = length(vec2(x.sub(scx).div(150), z.sub(scz).div(112)));
    const stall = step(fract(x.div(2.7)), float(0.06)).mul(step(fract(z.div(18)), float(0.7)));
    const stadium = mix(mix(vec3(0.07, 0.07, 0.075).mul(speck), vec3(0.5, 0.5, 0.48), stall.mul(0.6)), mix(vec3(0.07, 0.2, 0.06), vec3(0.09, 0.24, 0.07), step(float(0.5), fract(x.sub(scx).div(9)))), step(ell, float(0.62)));
    lot = select(open.greaterThan(1.5), stadium, lot);
    // airports: grass, the runway along x with its markings
    const xr = select(air.lessThan(1.5), AX.i.add(1).mul(G), AX.i.mul(G)), zr = AZ.i.add(0.5).mul(G);
    const ra = x.sub(xr), rc = abs(z.sub(zr));
    const onRun = cover(rc, float(RUN_HW)).mul(step(abs(ra), float(RUN_HL))).mul(step(float(0.5), air));
    const runMarks = line(z.sub(zr), 0, 0.45).mul(dash(ra, 30, 50)).mul(step(abs(ra), float(RUN_HL - 60)))
      .add(line(rc, RUN_HW - 1.2, 0.35))
      .add(step(float(RUN_HL - 50), abs(ra)).mul(step(abs(ra), float(RUN_HL - 10))).mul(step(fract(rc.div(2.6)), float(0.55))).mul(step(rc, float(RUN_HW - 3)))).min(1).mul(onRun);
    lot = select(air.greaterThan(0.5), mix(grass.mul(1.1), asphalt, onRun), lot);
    // past where buildings are drawn the blocks become a carpet of dark roofs with a warm glow of windows, so the city
    // goes on to the horizon (built: not parks, airports, stadiums; how lit: how dense)
    const carpet = smoothstep(float(o.rf * 0.5), float(o.rf * 0.92), dist).mul(float(1).sub(greenBlock)).mul(step(air, float(0.5))).mul(step(open, float(0.5))).mul(smoothstep(float(1.5), float(3), y)).toVar();
    const roofs = sRf.mul(0.32).mul(mix(float(0.7), float(1.2), tD.b)).mul(mix(float(1), float(0.6), ind));
    lot = mix(lot, roofs, carpet);
    // ---- put it together
    let col: any = lot;
    col = mix(col, pave, walk);
    col = mix(col, vec3(0.42, 0.41, 0.39).mul(speck), kerb.mul(float(1).sub(road)));
    col = mix(col, asphalt, road);
    col = mix(col, vec3(0.42, 0.42, 0.4).mul(speck), median);
    const wear = smoothstep(float(0.12), float(0.3), tF.a.mul(0.5).add(tD.g.mul(0.5))).mul(0.3).add(0.7);
    const fade = float(1).sub(smoothstep(float(300), float(1100), dist).mul(0.7));
    col = mix(col, vec3(0.8, 0.79, 0.74), white.add(runMarks).min(1).mul(wear).mul(fade));
    col = mix(col, vec3(0.75, 0.55, 0.12), yellow.mul(wear).mul(fade));
    // beaches and the embankment at the water: wet and dark below the line
    const wet = smoothstep(float(WATER - 0.15), float(WATER + 0.6), y.sub(tD.g.mul(0.3)));
    col = mix(mix(vec3(0.16, 0.15, 0.13), vec3(0.24, 0.22, 0.19), fine), col, smoothstep(float(1.2), float(2.2), y)).mul(mix(float(0.5), float(1), wet));
    // ---- lamp light: pools under each lamp (both kerbs, every LAMP_SP along), merging to a glow far away
    // Only where blocks.ts stands a lamp: none within the crossing road's paving and pavement and 6 m beyond. The three
    // nearest lamp places along the road each light their pool if a lamp stands there, so the light falls away smoothly
    // towards a junction (it used to stop dead 6 m short of the crossing road, which left the junction an unlit grey patch
    // with a hard edge: a different ground, it looked). dJ: the signed distance to the nearest crossing line, along the road.
    const pool = (dAcross: any, along: any, hw: any, dJ: any, gapJ: any) => {
      const n0 = floor(along.sub(LAMP_SP / 2).div(LAMP_SP).add(0.5)), dc = abs(dAcross.sub(hw.sub(1.4))), dc2 = dc.mul(dc);
      let sum: any = float(0);
      for (const k of [-1, 0, 1]) {
        const da = n0.add(k).mul(LAMP_SP).add(LAMP_SP / 2).sub(along), r2 = da.mul(da).add(dc2);
        sum = sum.add(exp(r2.div(-46)).add(exp(r2.div(-320)).mul(0.28)).mul(step(gapJ, abs(dJ.add(da)))));
      }
      return sum;
    };
    // (highways: blocks.ts leaves the lamps out where a ramp up to the viaduct climbs the outer lane, on the + side
    // after each avenue, on the - side before it)
    const R0 = HW[1] + SW[1] + RAMP.GAP - 4, R1 = HW[2] + SW[2] + RAMP.GAP + RAMP.CLIMB + RAMP.FLAT + 4;
    const inR = (u: any) => step(float(R0), u).mul(step(u, float(R1)));
    const noLamp = (d: any, along: any, c: any) => { const u = along.sub(floor(along.div(G)).mul(G)); return select(c.greaterThan(1.5), select(d.greaterThan(0), inR(u), inR(float(G).sub(u))), float(0)); };
    const pX = pool(dX, z, hwX, AZ.d, hwZ.add(swZ).add(6)).mul(ex).mul(cover(dX, hwX.add(swX).add(2))).mul(float(1).sub(noLamp(AX.d, z, cx)));
    const pZ = pool(dZ, x, hwZ, AX.d, hwX.add(swX).add(6)).mul(ez).mul(cover(dZ, hwZ.add(swZ).add(2))).mul(float(1).sub(noLamp(AZ.d, x, cz)));
    const farL = smoothstep(float(220), float(700), dist);
    const glowAvg = max(cover(dX, hwX.add(swX)).mul(ex), cover(dZ, hwZ.add(swZ)).mul(ez)).mul(0.11);
    const lampLight = mix(max(pX, pZ), glowAvg, farL).mul(MD.U.lights);
    const lampC = vec3(1.0, 0.62, 0.3);
    // the runway's edge lights and the airport, a faint glow
    const runGlow = onRun.mul(0.02);
    // the ground's bump: asphalt grain on roads, slab texture on pavements, fading out with distance
    GN = bump(transformNormalToView(nrm), mix(mix(lum(sG).mul(greenBlock), lum(sPv), walk), asphaltH, road), float(0.05).mul(float(1).sub(smoothstep(float(30), float(120), dist))));
    mat.colorNode = (select as any)(dbg.equal(1), vec3(roadX, roadZ, walk), select(dbg.equal(2), vec3(ex, ez, open.div(2)), select(dbg.equal(3), vec3(fract(AX.d.div(10)), fract(AZ.d.div(10)), air.div(2)), select(dbg.equal(4), nrm.mul(0.5).add(0.5), select(dbg.equal(5), vec3(D, I, vI.y), col.mul(float(1).sub(MD.U.wet.mul(mix(float(0.18), float(0.3), road)))).mul(float(1).sub(smoothstep(float(0.56), float(0.66), tM.g.mul(0.6).add(tD.r.mul(0.4))).mul(road).mul(MD.U.wet).mul(0.25))))))));
    // the light of lamps falls on the surface: tint the ground colour by it and add a little of its own (the road reads lit)
    const windows = vec3(1.0, 0.62, 0.32).mul(D.mul(0.16).add(0.02)).mul(tD.r.mul(0.8).add(0.6)).mul(carpet).mul(float(1).sub(road)).mul(float(1).sub(walk)).mul(MD.U.lights);
    mat.emissiveNode = lampC.mul(lampLight.mul(col.mul(3.2).add(0.035))).add(runGlow).add(windows);
    // asphalt a little glossy (it catches the sky and the lamps); paint and pavements matt
    // rain: the asphalt darker and glossy, puddles in its hollows nearly mirrors; pavements darker, a little glossy
    const rw = MD.U.wet, puddle = smoothstep(float(0.56), float(0.66), tM.g.mul(0.6).add(tD.r.mul(0.4))).mul(road).mul(rw);
    mat.roughnessNode = mix(mix(mix(float(0.92), float(0.78), walk), mix(float(0.5), float(0.62), patchA), road).add(white.mul(0.2)).mul(mix(float(0.4), float(1), wet)), mix(float(0.42), float(0.2), road), rw.mul(0.85)).mul(float(1).sub(puddle.mul(0.85)));
    void cos; void floor; void min; void dot;
  }
  mat.normalNode = GN;

  const levels: THREE.Mesh[] = [];
  for (let k = 0; k < LEVELS; k++) {
    const c = C0 * 2 ** k, mesh = new THREE.Mesh(gridGeometry(M, c, k === 0 ? 0 : H), mat);
    mesh.frustumCulled = false; mesh.receiveShadow = k === 0; mesh.castShadow = false; mesh.renderOrder = -10 + k; mesh.name = 'ground' + k;
    mesh.userData.lv = new THREE.Vector4(c, 1e9, 0, 0); mesh.userData.cell = c;
    group.add(mesh); levels.push(mesh);
  }
  const reach = (M / 2) * C0 * 2 ** (LEVELS - 1);

  // ---------------------------------------------------------------- water: a dark glossy sheet that mirrors the dusk
  const waterMat = new THREE.MeshStandardNodeMaterial({ transparent: true, roughness: 0.05, metalness: 0 });
  {
    const w = positionWorld.xz, dist = length(cameraPosition.sub(positionWorld));
    const depth = float(WATER).sub(Fn(() => L.gHeight(w.x, w.y).h)()).toVar();
    const calm = float(1).sub(smoothstep(float(40), float(900), dist).mul(0.85));
    let sx: any = float(0), sz: any = float(0);
    for (const [dx, dz, len, amp, spd] of [[0.8, 0.6, 9, 0.05, 1.1], [-0.35, 0.94, 5.1, 0.045, 1.4], [0.97, -0.24, 2.7, 0.04, 1.9], [0.2, 0.98, 1.4, 0.035, 2.4]]) {
      const kk = (Math.PI * 2) / len, fade = float(1).sub(smoothstep(float(len * 12), float(len * 60), dist));
      const c = cos(dot(w, vec2(dx, dz)).mul(kk).add(time.mul(spd))).mul(amp * kk * len * 0.16).mul(fade);
      sx = sx.add(c.mul(dx)); sz = sz.add(c.mul(dz));
    }
    waterMat.normalNode = transformNormalToView(normalize(vec3(sx.mul(calm).negate(), 1, sz.mul(calm).negate())));
    const shallow = mix(vec3(0.03, 0.09, 0.1), vec3(0.01, 0.035, 0.06), smoothstep(float(0.5), float(6), depth));
    waterMat.colorNode = shallow;
    waterMat.roughnessNode = mix(float(0.03), float(0.12), smoothstep(float(200), float(3000), dist));
    waterMat.opacityNode = mix(float(0.55), float(0.97), smoothstep(float(0), float(2.5), depth)).mul(smoothstep(float(-0.05), float(0.05), depth));
  }
  waterMat.envMapIntensity = 1.0;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(reach * 2, reach * 2, 24, 24).rotateX(-Math.PI / 2), waterMat);
  water.frustumCulled = false; water.renderOrder = -1; water.name = 'water'; group.add(water);

  // ---------------------------------------------------------------- sky, sun, light, fog
  const atmo = makeSky({ mood: MD, noise: NT, low: o.low });
  const sky = atmo.mkDome(); sky.renderOrder = 50; group.add(sky); // last of the opaque things: only the sky you see is shaded
  // the sun (or the moon behind the clouds): its shadow map covers the street round the vehicle, buildings and trees cast
  const SR = o.low ? 48 : 70;
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -SR, right: SR, top: SR, bottom: -SR, near: 1, far: 900 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05; sun.shadow.radius = 3;
  group.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1); group.add(hemi);
  const fogDensity = (o.low ? 1.7 : 1) * 1.6e-4;
  scene.fog = new THREE.FogExp2(0x4a4a6a, fogDensity);
  { const f = atmo.fogNodes(fogDensity, reach); (scene as any).fogNode = fog(f.color, f.factor); }
  const envScene = new THREE.Scene(); envScene.add(atmo.mkDome());
  // the city in the reflections: the ground, and a ring of warm lights low on the horizon (strong at night, gone by day)
  const discMat = new THREE.MeshBasicMaterial({ color: 0x15131a }), ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.9, 0.45), side: THREE.BackSide });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(4000, 24).rotateX(-Math.PI / 2), discMat); disc.position.y = -2; envScene.add(disc);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(3000, 3000, 160, 48, 1, true), ringMat);
  ring.position.y = 40; envScene.add(ring);
  let rend: THREE.WebGPURenderer | null = null, rscene: THREE.Scene | null = null, pm: THREE.PMREMGenerator | null = null, envRT: THREE.RenderTarget | null = null;
  const pinExp = typeof location !== 'undefined' && new URLSearchParams(location.search).has('exp');
  function bake() {
    if (!rend || !rscene) return;
    const m = MD.cur, k = m.lights;
    discMat.color.setRGB(0.02 + 0.2 * (1 - k), 0.02 + 0.2 * (1 - k), 0.025 + 0.2 * (1 - k));
    ringMat.color.setRGB(1.6 * k, 0.9 * k, 0.45 * k);
    pm ??= new THREE.PMREMGenerator(rend);
    // re-bakes render into the same target: a new environment texture would rebuild every material that reflects it
    // (measured: a 0.5 to 0.8 s frame on each re-bake), and the garage stage keeps a reference to this texture
    const rt = pm.fromScene(envScene as any, 0, 1, 80000, (envRT ? { renderTarget: envRT } : {}) as any);
    if (rscene.environment !== rt.texture) rscene.environment = rt.texture;
    rscene.environmentIntensity = m.env;
    envRT = rt as unknown as THREE.RenderTarget;
  }
  /** lights, exposure and the environment map from the time of day */
  function light(dt: number) {
    const again = MD.step(dt), m = MD.cur;
    SD.copy(MD.sunDir);
    sun.color.setRGB(m.sun[0], m.sun[1], m.sun[2]); sun.intensity = m.sunI;
    hemi.color.setRGB(m.hemiSky[0], m.hemiSky[1], m.hemiSky[2]); hemi.groundColor.setRGB(m.hemiGround[0], m.hemiGround[1], m.hemiGround[2]); hemi.intensity = m.hemiI;
    if (rend && !pinExp) rend.toneMappingExposure = m.exposure;
    if (again) bake();
  }
  light(0);
  return {
    levels, water, sky, sun, sunDir: SD, hemi, reach, dbg, roadmap: RM, mood: MD,
    bakeEnv(r: THREE.WebGPURenderer, sc: THREE.Scene) { rend = r; rscene = sc; bake(); },
    /** tests: the environment map's render target (re-baked in place as the sky changes) */
    get envRT() { return envRT; },
    update(f: THREE.Vector3, dt = 0) {
      light(dt);
      let prev: THREE.Vector4 | null = null;
      for (let k = 0; k < levels.length; k++) {
        const Lm = levels[k], c = Lm.userData.cell as number, s = c * SN;
        const cxp = Math.round(f.x / s) * s, czp = Math.round(f.z / s) * s;
        Lm.position.set(cxp, 0, czp);
        const lv = Lm.userData.lv as THREE.Vector4; lv.set(c, 1e9, 0, 0);
        if (prev) prev.set(prev.x, (H / 2) * c, cxp, czp);
        prev = lv;
      }
      RM.update(f.x, f.z);
      const ws = 64; water.position.set(Math.round(f.x / ws) * ws, WATER, Math.round(f.z / ws) * ws);
      // the shadow camera follows in steps of a texel (no shimmer as the vehicle moves)
      const tx = (2 * SR) / 2048, sx = Math.round(f.x / tx) * tx, sz = Math.round(f.z / tx) * tx;
      sky.position.copy(f); sun.target.position.set(sx, f.y, sz); sun.position.set(sx, f.y, sz).addScaledVector(SD, 400);
    },
  };
}
