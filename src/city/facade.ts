// Every building, sign, lamp post and crane is a box: one instanced unit box (or the same box with a pitched roof) placed
// by three per-instance vec4 (position + yaw, size + roof height, kind + colour + seed + lit share). One material draws
// them all and works out the facade from the kind, in the building's own coordinates (wall, roof and facade-picture
// textures from public/tex, see surface.ts):
// window grids (curtain walls, ribbon windows, punched windows), shop fronts on the ground floor, lit windows at dusk,
// glass that reflects the sky (the environment map), roofs, neon signs, lamp heads, traffic lights, container rows.
// Far away the window grid settles to its average, so it never shimmers.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec3 as vec3_, vec4, sin, cos, abs, max, min, mix, smoothstep, step, fract, floor, round, select, clamp, dot, length, normalize, fwidth,
  attribute, positionGeometry, normalGeometry, varyingProperty, transformNormalToView, uniformArray, cameraPosition, positionWorld, texture, vec2, dFdx, dFdy, time } from 'three/tsl';
import { K } from './blocks';
import { SIG } from './layout';
import { cityTextures, bump, lum } from './surface';
const vec3: any = vec3_;

/** the unit box: x, z in [-0.5, 0.5], y in [0, 1]. With `roof`, two roof slopes and gables over it (attribute
 *  roofF = 1 on those vertices; y = 1 at the eaves, 2 at the ridge, which runs along x), and 0.25 on the walls under
 *  it (a house's walls: they never slope, whatever its roof height). */
export function boxGeometry(roof: boolean) {
  const pos: number[] = [], nrm: number[] = [], rf: number[] = [], idx: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[], r = roof ? 0.25 : 0) => {
    const o = pos.length / 3; for (const p of [a, b, c, d]) { pos.push(...p); nrm.push(...n); rf.push(r); }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  const h = 0.5;
  quad([h, 0, h], [h, 0, -h], [h, 1, -h], [h, 1, h], [1, 0, 0]);
  quad([-h, 0, -h], [-h, 0, h], [-h, 1, h], [-h, 1, -h], [-1, 0, 0]);
  quad([-h, 0, h], [h, 0, h], [h, 1, h], [-h, 1, h], [0, 0, 1]);
  quad([h, 0, -h], [-h, 0, -h], [-h, 1, -h], [h, 1, -h], [0, 0, -1]);
  quad([-h, 1, h], [h, 1, h], [h, 1, -h], [-h, 1, -h], [0, 1, 0]);
  quad([-h, 0, -h], [h, 0, -h], [h, 0, h], [-h, 0, h], [0, -1, 0]); // the underside: viaduct decks, awnings, shelter roofs are seen from below
  if (roof) {
    const s = Math.SQRT1_2;
    quad([-h, 1, h], [h, 1, h], [h, 2, 0], [-h, 2, 0], [0, s, s], 1);
    quad([h, 1, -h], [-h, 1, -h], [-h, 2, 0], [h, 2, 0], [0, s, -s], 1);
    for (const sx of [1, -1]) { const o = pos.length / 3; pos.push(sx * h, 1, sx * h, sx * h, 1, -sx * h, sx * h, 2, 0); for (let k = 0; k < 3; k++) { nrm.push(sx, 0, 0); rf.push(1); } idx.push(o, o + 1, o + 2); }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('roofF', new THREE.Float32BufferAttribute(rf, 1));
  g.setIndex(idx);
  return g;
}

// per kind: floor height, column width, window width share, window height share
const KINDS = Object.keys(K).length;
const P1 = new Array(KINDS).fill(null).map(() => new THREE.Vector4(3.5, 3, 0, 0));
// per kind: wall roughness, glass windows (0/1), how bright lit windows are, self-lit (signs, lamps: 0..1)
const P2 = new Array(KINDS).fill(null).map(() => new THREE.Vector4(0.8, 0, 1, 0));
const set = (k: number, a: number[], b: number[]) => { P1[k].set(a[0], a[1], a[2], a[3]); P2[k].set(b[0], b[1], b[2], b[3]); };
set(K.GLASS, [3.9, 1.6, 0.94, 0.88], [0.35, 1, 1.0, 0]);
set(K.OFFICE, [3.8, 3.2, 0.9, 0.58], [0.7, 1, 1.0, 0]);
set(K.BRICK, [3.3, 2.9, 0.48, 0.52], [0.9, 1, 1.1, 0]);
set(K.CONCRETE, [3.2, 3.1, 0.55, 0.5], [0.85, 1, 1.0, 0]);
set(K.HOUSE, [2.9, 3.6, 0.38, 0.42], [0.85, 1, 1.2, 0]);
set(K.WAREHOUSE, [5.5, 7, 0.7, 0.16], [0.6, 1, 0.6, 0]);
set(K.ROOF, [3, 3, 0, 0], [0.55, 0, 0, 0]);
set(K.SIGN, [3, 3, 0, 0], [0.4, 0, 0, 1]);
set(K.POLE, [3, 3, 0, 0], [0.45, 0, 0, 0]);
set(K.LAMP, [3, 3, 0, 0], [0.4, 0, 0, 1]);
set(K.CONTAINER, [2.6, 12.2, 0, 0], [0.6, 0, 0, 0]);
set(K.PLAIN, [3, 3, 0, 0], [0.85, 0, 0, 0]);
set(K.TRAFFIC, [3, 3, 0, 0], [0.5, 0, 0, 0]);
set(K.PODIUM, [4.5, 4.2, 0.92, 0.74], [0.6, 1, 0.95, 0]);
set(K.STADIUM, [7, 6, 0.96, 0.22], [0.8, 1, 1.6, 0]);
set(K.CRANE, [3, 3, 0, 0], [0.5, 0, 0, 0]);
set(K.PIER, [3, 3, 0, 0], [0.9, 0, 0, 0]);
set(K.BEACON, [3, 3, 0, 0], [0.4, 0, 0, 1]);
set(K.AWNING, [3, 3, 0, 0], [0.85, 0, 0, 0]);
set(K.PILLAR, [3, 3, 0, 0], [0.85, 0, 0, 0]);
set(K.DECK, [3, 3, 0, 0], [0.85, 0, 0, 0]);
set(K.RAMP, [3, 3, 0, 0], [0.85, 0, 0, 0]);
set(K.SHELTER, [3, 3, 0, 0], [0.08, 0, 0, 0]);

/** a cheap hash of a few small integers and a seed, 0..1 */
const hash3 = (a: any, b: any, c: any) => { const p: any = fract(vec3(a, b, c).mul(vec3(0.1031, 0.103, 0.0973))); const q: any = p.add(dot(p, p.yzx.add(33.33))); return fract(q.x.add(q.y).mul(q.z)); };

export function createFacadeMaterial(o: { low: boolean; lights: any }) {
  const iP = attribute('iP', 'vec4') as any, iS = attribute('iS', 'vec4') as any, iM = attribute('iM', 'vec4') as any;
  const vLoc = varyingProperty('vec3', 'bLoc'), vNl = varyingProperty('vec3', 'bNl'), vN = varyingProperty('vec3', 'bN');
  const vS = varyingProperty('vec4', 'bS'), vM = varyingProperty('vec4', 'bM');
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
  mat.positionNode = Fn(() => {
    const g = positionGeometry, rf = attribute('roofF', 'float') as any;
    const sx = iS.x, sy = iS.y, sz = iS.z, rh = iS.w;
    // (plain boxes: rh is a rise along the box's length, the viaduct's deck and ramps: the far end that much higher;
    // a house's walls (roofF 0.25) never slope: there rh is the roof's height)
    const plain = rf.lessThan(0.1);
    const ly0 = g.y.mul(sy), ly = select(rf.greaterThan(0.5), select(rh.greaterThan(0.01), sy.add(g.y.sub(1).mul(rh)), sy.sub(0.2)), select(plain, ly0.add(g.z.mul(rh)), ly0));
    const lx = g.x.mul(sx), lz = g.z.mul(sz);
    vLoc.assign(vec3(lx, select(rf.greaterThan(0.5), ly, ly0), lz)); vS.assign(iS); vM.assign(iM);
    // the roof slopes' real normal (their pitch depends on the roof height and the depth)
    const ng = normalGeometry as any;
    const nl: any = select(rf.greaterThan(0.5).and(abs(ng.z).greaterThan(0.1)), normalize(vec3(0, sz.mul(0.5), ng.z.sign().mul(rh.max(0.01)))), ng);
    vNl.assign(nl);
    // a sloping box's top and underside lean with it (for the light; the paint keeps the unsloped normal)
    const nw: any = select(plain.and(abs(ng.y).greaterThan(0.5)), normalize(vec3(0, ng.y, ng.y.mul(rh).div(sz).negate())), nl);
    const c = cos(iP.w), s = sin(iP.w);
    vN.assign(vec3(c.mul(nw.x).add(s.mul(nw.z)), nw.y, s.negate().mul(nw.x).add(c.mul(nw.z))));
    return vec3(iP.x.add(c.mul(lx)).add(s.mul(lz)), iP.y.add(ly), iP.z.sub(s.mul(lx)).add(c.mul(lz)));
  })();

  const A1 = uniformArray(P1, 'vec4'), A2 = uniformArray(P2, 'vec4');
  const kind = vM.x, ki = round(kind).toInt(), p1 = A1.element(ki) as any, p2 = A2.element(ki) as any;
  const tint = vM.y, seed = fract(vM.z), lit = vM.w, raised = vM.z.greaterThan(1.5); // raised: stands on another box
  const tc = vec3(floor(tint.div(65536)), floor(tint.div(256)).mod(256), tint.mod(256)).div(255).toVar();
  const is = (k: number) => abs(kind.sub(k)).lessThan(0.5);
  const nl = vNl, loc = vLoc, sx = vS.x, sy = vS.y, sz = vS.z;
  const side = abs(nl.y).lessThan(0.5), onX = abs(nl.x).greaterThan(0.5);
  const W = select(onX, sz, sx), u = select(onX, loc.z.add(sz.mul(0.5)), loc.x.add(sx.mul(0.5))), v = loc.y;
  const face = select(onX, nl.x.add(2), nl.z.add(5)); // 1, 3, 4, 6: which wall
  const fh = p1.x, ncol = max(float(1), round(W.div(p1.y))), cw = W.div(ncol);
  const cu = u.div(cw), cv = v.div(fh), col = floor(cu), fl = floor(cv), fu = fract(cu), fv = fract(cv);
  const dist = length(cameraPosition.sub(positionWorld));
  // pixel footprint in window cells (outside any branch: derivatives are not allowed in one)
  const fwu = fwidth(cu).add(1e-4), fwv = fwidth(cv).add(1e-4);
  const box1 = (f: any, half: any, fw: any) => smoothstep(half.add(fw), half.sub(fw), abs(f.sub(0.5)));
  const ground = v.lessThan(fh).and(raised.not()).and(is(K.BRICK).or(is(K.CONCRETE)).or(is(K.OFFICE)).or(is(K.GLASS)).or(is(K.PODIUM))); // the shop floor
  // a windowless side wall with a mural on it: some low brick, concrete and warehouse buildings, one face each
  const mWall = side.and(is(K.BRICK).or(is(K.CONCRETE)).or(is(K.WAREHOUSE))).and(sy.lessThan(34)).and(W.greaterThan(9)).and(hash3(seed.mul(13), face, 4).lessThan(0.08));
  // window share: shop fronts on the ground floor of city buildings are tall and wide
  const ww = select(ground, float(0.9), p1.z), wh = select(ground, float(0.8), p1.w);
  const winRaw = box1(fu, ww.mul(0.5), fwu).mul(box1(fv.sub(0.04), wh.mul(0.5), fwv)).mul(select(side, float(1), float(0))).mul(p2.y);
  const far = smoothstep(float(0.1), float(0.35), max(fwu, fwv)); // window grid finer than a pixel: settle to the average
  const win = mix(winRaw, ww.mul(wh).mul(p2.y).mul(select(side, float(1), float(0))), far).mul(select(mWall, float(0), float(1))).toVar();
  // which windows are lit: by window, a little by floor (a whole floor of offices on)
  const office = is(K.GLASS).or(is(K.OFFICE)).or(is(K.PODIUM));
  const run = floor(col.div(select(office, float(5), float(1)))); // offices: five windows share a light
  const hw = hash3(run.add(face.mul(97)), fl, seed.mul(311).add(face));
  const hf = hash3(fl, seed.mul(73), face.mul(3.1));
  const litP = clamp(lit.mul(0.62).mul(select(ground, float(1.5), float(1))).add(hf.sub(0.5).mul(0.35)).mul(select(hf.lessThan(0.14), float(0.2), float(1))), 0, 1);
  const on = smoothstep(litP.add(0.02), litP.sub(0.02), hw);
  const warm = mix(vec3(1.0, 0.55, 0.22), vec3(0.72, 0.84, 1.0), step(float(0.6), hash3(col, fl.add(13), seed.mul(17))).mul(select(is(K.GLASS).or(is(K.OFFICE)), float(0.9), float(0.2))));
  const room = hash3(col.add(5), fl, seed);
  const wu = fu.sub(0.5).div(ww.mul(0.5).max(0.05)).abs(), wv = fv.sub(0.04).sub(0.5).div(wh.mul(0.5).max(0.05)); // -1..1 across the pane
  const ceiling = smoothstep(float(-0.6), float(0.9), wv).mul(0.65).add(0.35);           // brighter towards the ceiling light
  const blinds = mix(float(1), mix(float(0.55), float(1), step(float(0.5), fract(wv.mul(9)))), step(room, float(0.3)).mul(select(office, float(1), float(0))));
  const curtain = mix(float(1), smoothstep(float(0.95), float(0.55), wu).mul(0.6).add(0.4), step(float(0.55), room).mul(select(office, float(0), float(1))));
  const inset = smoothstep(float(1.0), float(0.82), wu).mul(smoothstep(float(1.0), float(0.8), wv.abs()));      // the frame's shadow round the pane
  const litC = warm.mul(room.mul(0.8).add(0.5)).mul(p2.z).mul(ceiling).mul(blinds).mul(curtain).mul(inset.mul(0.6).add(0.4));
  const litFar = mix(on, litP, far); // far away, the average glow
  // ---- colours
  const roofFlat = nl.y.greaterThan(0.9), slope = nl.y.greaterThan(0.3).and(nl.y.lessThan(0.9));
  // ---- textured walls (Gemini textures, public/tex): brick, cast concrete, plaster or corrugated metal by kind, tinted by
  // the building's colour (each texture divided by its own average colour, so the tint sets the hue); gravel on flat roofs
  const TX = cityTextures(), isOf = (...ks: number[]) => ks.map(k => is(k)).reduce((p: any, q: any) => p.or(q));
  const tuv = select(side, vec2(u, v), vec2(loc.x, loc.z));
  const glassCOf = () => mix(vec3(0.03, 0.04, 0.065), tc.mul(0.24), select(is(K.GLASS), float(0.7), float(0.2))).mul(mix(float(0.55), float(1.1), smoothstep(float(0.2), float(0.95), fv)));
  const sB = texture(TX.brick, tuv.div(1.8)).rgb, sC = texture(TX.concrete, tuv.div(4.8)).rgb, sP = texture(TX.plaster, tuv.div(3)).rgb, sM = texture(TX.metal, tuv.div(3.2)).rgb;
  // roof gravel; finer on the viaduct deck, where it stands in for asphalt aggregate (one sample serves both)
  const sR = texture(TX.roof, vec2(loc.x, loc.z).div(select(isOf(K.DECK, K.RAMP), float(1.1), float(5)))).rgb;
  const brickT = sB.mul(mix(vec3(1, 1, 1), tc.div(vec3(0.55, 0.29, 0.21)), 0.45)), concT = sC.mul(tc.div(0.66)), plasT = sP.mul(tc.div(vec3(0.9, 0.87, 0.8))), metT = sM.mul(tc.div(0.5));
  const texC = select(is(K.BRICK), brickT, select(isOf(K.HOUSE, K.OFFICE), plasT, select(isOf(K.WAREHOUSE, K.ROOF, K.CRANE, K.GLASS), metT, select(isOf(K.CONCRETE, K.PODIUM, K.PLAIN, K.STADIUM, K.PILLAR, K.DECK, K.RAMP, K.PIER), concT, tc))));
  const texH = lum(select(is(K.BRICK), sB, select(isOf(K.HOUSE, K.OFFICE), sP, select(isOf(K.WAREHOUSE, K.ROOF, K.CRANE, K.GLASS, K.CONTAINER), sM, select(isOf(K.CONCRETE, K.PODIUM, K.PLAIN, K.STADIUM, K.PILLAR, K.DECK, K.RAMP, K.PIER), sC, vec3(0.5, 0.5, 0.5))))));
  const wall = texC.mul(mix(float(0.62), float(1), smoothstep(float(0), float(4), v))).toVar(); // contact shade at the foot
  // ---- the facade pictures (public/tex/facade.webp, Gemini images packed by scripts/tex.mjs): 4 x 2 slots, the bottom row
  // home window, office window, shop fronts A and B; the top row shop front C, murals A, B and C. Upper-floor panes show a
  // window picture, the ground floor of city buildings a shop front across the whole bay, viaduct pillars and the odd
  // windowless side wall a mural. One sample per pixel, with gradients taken from the continuous wall coordinates: the
  // slot coordinates jump at every cell edge, and plain sampling would pick the smallest mip along those edges (seams).
  const pil = is(K.PILLAR).and(side);
  const MS = select(pil, float(5), min(min(W.sub(1.5), sy.sub(1)), float(15)));               // the mural's size, m
  const mu = select(pil, u.div(5).add(hash3(seed, face, 1).mul(float(1).sub(W.div(5)).max(0))), u.sub(W.sub(MS).mul(0.5)).div(MS));
  const mv = v.sub(select(pil, float(0.3), float(0.5))).div(MS);
  const inM = step(float(0), mu).mul(step(mu, float(1))).mul(step(float(0), mv)).mul(step(mv, float(1)));
  const isM = mWall.or(pil.and(hash3(seed, face, 6).lessThan(0.8))).and(inM.greaterThan(0.5));
  const shop = ground.and(side).and(mWall.not());
  const homeW = isOf(K.BRICK, K.CONCRETE, K.HOUSE, K.WAREHOUSE);
  const hs = hash3(col, seed.mul(41), 2);
  const slot = select(isM, float(5).add(floor(hash3(seed, face, 8).mul(2.999))),
    select(shop, select(hs.lessThan(0.34), float(2), select(hs.lessThan(0.67), float(3), float(4))), select(homeW, float(0), float(1))));
  const pu = fu.sub(0.5).div(ww).add(0.5), pv = fv.sub(0.54).div(wh).add(0.5); // across the pane, 0..1
  const flip = step(float(0.5), hash3(col, fl.add(7), seed.mul(29))).mul(select(isM, float(0), float(1)));
  const lu0 = select(isM, mu, select(shop, fu, pu)), lv = select(isM, mv, select(shop, fv, pv));
  const lu = mix(lu0, float(1).sub(lu0), flip);
  const sc = select(isM, vec2(float(1).div(MS), float(1).div(MS)), select(shop, vec2(float(1).div(cw), float(1).div(fh)), vec2(float(1).div(cw.mul(ww)), float(1).div(fh.mul(wh))))).mul(vec2(0.25, 0.5));
  const uvW = vec2(u, v), gx = dFdx(uvW).mul(sc), gy = dFdy(uvW).mul(sc);
  const auv = vec2(slot.mod(4).add(clamp(lu, 0.003, 0.997)).mul(0.25), floor(slot.div(4)).add(clamp(lv, 0.003, 0.997)).mul(0.5));
  const fa = (texture(TX.facade, auv) as any).grad(gx, gy).rgb.toVar(), faL = lum(fa);
  // a home window: white frame, dark glass, curtains; an office pane: dark glass, ceiling panels
  const frame = select(homeW, smoothstep(float(0.3), float(0.5), faL), float(1).sub(box1(pu, float(0.46), float(0.01)).mul(box1(pv, float(0.46), float(0.01)))));
  const paneC = mix(glassCOf(), fa, select(homeW, float(0.9), float(0.7)));
  // lit at night: the glass glows with the room behind it, curtains (lighter in the picture) glow more, ceiling panels most
  const litT = warm.mul(float(1).sub(frame)).mul(select(homeW, faL.mul(4).add(0.3), faL.mul(5).add(smoothstep(float(0.1), float(0.95), pv).mul(0.16)).add(0.05))).mul(room.mul(0.5).add(0.6)).mul(p2.z);
  const litC2 = mix(litT, litC, far);
  // curtain walls: the wall between panes is the mullion, darker metal
  const glassC = glassCOf();
  // containers: one colour per container (column) and tier, with ribs
  const cpal = (h: any) => select(h.lessThan(0.16), vec3(0.62, 0.16, 0.12), select(h.lessThan(0.32), vec3(0.14, 0.3, 0.55), select(h.lessThan(0.48), vec3(0.15, 0.42, 0.24), select(h.lessThan(0.64), vec3(0.78, 0.42, 0.1), select(h.lessThan(0.8), vec3(0.8, 0.78, 0.72), vec3(0.4, 0.24, 0.5))))));
  const contC = cpal(hash3(col, fl, seed.mul(7))).mul(lum(sM).mul(1.6).add(0.2)).mul(mix(float(0.82), float(1), step(float(0.5), fract(u.div(0.32))))).mul(mix(float(0.6), float(1), smoothstep(float(0.02), float(0.08), fv).mul(smoothstep(float(0.03), float(0.1), fract(cu)))));
  // corrugated metal on warehouses
  const corr = mix(float(0.84), float(1.04), step(float(0.5), fract(u.div(0.6))));
  // pitched roofs: clay tiles (rows along the ridge), some weathered to grey
  const sT = texture(TX.tiles, vec2(loc.x, abs(loc.z)).div(2.6)).rgb;
  const roofC = select(slope, mix(sT, vec3(lum(sT)).mul(vec3(0.8, 0.85, 0.95)), step(float(0.6), seed).mul(0.85)).mul(0.8),
    sR.mul(0.62).mul(mix(float(1.35), float(1), smoothstep(float(0.4), float(1.2), min(min(abs(loc.x.abs().sub(sx.mul(0.5))), abs(loc.z.abs().sub(sz.mul(0.5)))), float(9))))));
  let col3: any = mix(wall, paneC, win);
  col3 = select(is(K.WAREHOUSE), mix(wall.mul(corr), paneC, win), col3);
  col3 = select(shop, fa, col3);
  col3 = select(isM, fa.mul(texH.mul(0.7).add(0.7)), col3); // paint on the wall: the wall's grain shows through
  col3 = select(is(K.CONTAINER), contC, col3);
  col3 = select(side.not().and(is(K.CONTAINER).not()), select(is(K.ROOF).or(is(K.POLE)).or(is(K.CRANE)).or(is(K.PIER)).or(is(K.PLAIN)), wall.mul(0.9), roofC), col3);
  // ---- light of its own
  // lit windows (the glass of an unlit window stays a dark reflective pane)
  let em: any = litC2.mul(litFar).mul(win).mul(select(dist.lessThan(30), float(0.8), float(1)));
  // shops: the lit interior glows (the bright parts of the picture), most shops open late
  const shopOn = step(hash3(col, seed.mul(3), 11), float(0.82));
  em = select(shop, fa.mul(smoothstep(float(0.08), float(0.4), faL)).mul(2.6).mul(shopOn).add(fa.mul(0.05)), em);
  em = select(isM, fa.mul(0.07), em); // murals: a little of the street lamps' light
  // shop fronts glow brighter and warmer; a band of shop signs above them
  // one sign per shop (not every shop has one lit), a strip over its window with a gap between shops
  const band = select(ground, smoothstep(float(0.8), float(0.83), fv).mul(smoothstep(float(0.95), float(0.92), fv)).mul(step(fl, float(0.5))), float(0))
    .mul(select(side, float(1), float(0))).mul(box1(fu, float(0.38), fwu)).mul(step(hash3(col, seed.mul(53), 9), float(0.55))).mul(select(mWall, float(0), float(1)));
  const signC = select(hash3(col, seed, 3).lessThan(0.33), vec3(1.0, 0.25, 0.4), select(hash3(col, seed, 5).lessThan(0.5), vec3(0.2, 0.8, 1.0), vec3(1.0, 0.7, 0.2)));
  em = em.add(signC.mul(band).mul(1.3));
  // signs and lamps: the whole box glows; signs in blocks like lettering
  const letters = mix(float(0.35), float(1), step(float(0.42), fract(u.mul(0.9).add(hash3(floor(v.mul(1.4)), seed, 1).mul(3)))).mul(step(float(0.25), fract(v.mul(1.4)))));
  const self = select(is(K.SIGN), tc.mul(letters).mul(3.2), select(is(K.LAMP), tc.mul(select(nl.y.greaterThan(0.5), float(0.1), float(5))), select(is(K.BEACON), vec3(4, 0.4, 0.2), vec3(0, 0, 0))));
  em = select(p2.w.greaterThan(0.5), self, em);
  // traffic lights: three lamps stacked on each face, the top red or the bottom green lit
  const tl = select(side, box1(fract(v.div(sy).mul(3)), float(0.28), float(0.02)).mul(box1(fu, float(0.3), float(0.02))), float(0));
  const tlRow = floor(v.div(sy).mul(3));
  // (lit >= 10: the junction's cycle, layout.ts SIG: which road the pole faces, and the junction's offset)
  const sNs = lit.greaterThan(10.995), sOff = lit.sub(10).sub(select(sNs, float(1), float(0))).div(0.98);
  const sCy = fract(time.div(SIG.T).add(sOff)).mul(SIG.T);
  const stNs = select(sCy.lessThan(SIG.G), float(0), select(sCy.lessThan(SIG.G + SIG.A), float(1), float(2)));
  const stEw = select(sCy.lessThan(SIG.G + SIG.A), float(2), select(sCy.lessThan(2 * SIG.G + SIG.A), float(0), float(1)));
  const sSt = select(sNs, stNs, stEw), lampOn = abs(sSt.sub(select(tlRow.lessThan(0.5), float(0), select(tlRow.lessThan(1.5), float(1), float(2))))).lessThan(0.5);
  const lampC = select(tlRow.lessThan(0.5), vec3(0.1, 2.6, 0.6), select(tlRow.lessThan(1.5), vec3(2.8, 1.3, 0.08), vec3(3, 0.15, 0.08)));
  const cycC = select(lampOn, lampC, lampC.mul(0.025));
  const tlC = select(lit.greaterThan(9.5), cycC, select(lit.greaterThan(0.5), select(tlRow.lessThan(0.5), vec3(0.1, 2.6, 0.6), vec3(0.02, 0.05, 0.03)), select(tlRow.greaterThan(1.5), vec3(3, 0.15, 0.08), vec3(0.06, 0.02, 0.02))));
  em = select(is(K.TRAFFIC), tlC.mul(tl), em);
  // stadium: a lit band under the rim
  em = select(is(K.STADIUM), vec3(1.4, 1.3, 1.1).mul(smoothstep(float(0.82), float(0.9), v.div(sy))).mul(select(side, float(1), float(0))), em);
  col3 = select(is(K.TRAFFIC), vec3(0.04, 0.04, 0.045), col3);
  // awnings: canvas in stripes; bus shelters: dark glass; the viaduct deck darker underneath
  col3 = select(is(K.AWNING), mix(tc, vec3(0.85, 0.83, 0.78), step(float(0.5), fract(select(onX, loc.z, loc.x).div(0.7))).mul(0.8)), col3);
  col3 = select(is(K.SHELTER), vec3(0.05, 0.07, 0.08), col3);
  col3 = select(is(K.DECK).and(nl.y.lessThan(-0.5)), tc.mul(0.45), col3);
  // the deck's road surface: asphalt with three lanes each way (3.5 m), white edge lines, dashed lane lines, a yellow
  // double line down the middle; anti-aliased by the pixel's footprint across the deck
  const dX = sx.greaterThan(sz), alongD = select(dX, loc.x, loc.z), acrossD = abs(select(dX, loc.z, loc.x)), aw = fwidth(acrossD).add(0.005);
  const ln = (c: number, hw: number) => smoothstep(float(hw).add(aw), float(hw).sub(aw), abs(acrossD.sub(c)));
  const dashD = step(fract(alongD.div(12)), float(0.42));
  const whiteL = max(ln(9.4, 0.08), max(ln(3.5, 0.065), ln(7, 0.065)).mul(dashD)), yellowL = ln(0.22, 0.06);
  const deckRoad = mix(mix(vec3(0.075, 0.075, 0.08).mul(lum(sR).mul(0.9).add(0.55)), vec3(0.62, 0.62, 0.6), whiteL.mul(0.85)), vec3(0.62, 0.46, 0.1), yellowL.mul(0.85));
  const deckTop = is(K.DECK).and(nl.y.greaterThan(0.5));
  col3 = select(deckTop, deckRoad, col3);
  // a ramp up to the deck: the same asphalt, a white line along each edge, darker underneath
  const rampTop = is(K.RAMP).and(nl.y.greaterThan(0.5)), acrossR = abs(loc.x), awR = fwidth(acrossR).add(0.005);
  const edgeR = smoothstep(float(0.08).add(awR), float(0.08).sub(awR), abs(acrossR.sub(sx.mul(0.5).sub(0.45))));
  col3 = select(rampTop, mix(vec3(0.075, 0.075, 0.08).mul(lum(sR).mul(0.9).add(0.55)), vec3(0.62, 0.62, 0.6), edgeR.mul(0.85)), col3);
  col3 = select(is(K.RAMP).and(nl.y.lessThan(-0.5)), tc.mul(0.45), col3);
  // the deck lamps' pools of light (lamps at both edges every 48 m, from the place blocks.ts keeps in the seed)
  const dA = abs(fract(alongD.sub(seed.mul(48)).div(48).add(0.5)).sub(0.5)).mul(48);
  const pool1 = (dc: any) => { const q = float(100).div(dA.mul(dA).add(dc.mul(dc)).add(100)); return q.mul(q.sqrt()); };
  const deckPool = pool1(acrossD.sub(9.8)).add(pool1(acrossD.add(9.8)));
  em = select(deckTop, vec3(1.0, 0.62, 0.3).mul(deckPool.mul(deckRoad.mul(4.5).add(0.05))), em);
  mat.colorNode = col3;
  const winF: any = select(shop, float(0), win); // glass (no bump, glossy): window panes; shop fronts are their picture
  mat.normalNode = bump(transformNormalToView(normalize(vN)), select(side, select(shop, faL, texH), select(slope, lum(sT), lum(sR))), float(0.035).mul(float(1).sub(winF)).mul(float(1).sub(smoothstep(float(40), float(160), dist))));
  // windows, signs and lamps follow the time of day (off by day, full at night)
  mat.emissiveNode = em.mul(o.lights);
  mat.roughnessNode = select(shop, float(0.45), mix(p2.x, float(0.06), winF.mul(float(1).sub(frame.mul(select(homeW, float(1), float(0))))).mul(float(1).sub(litFar.mul(0.7)))));
  // unlit panes mirror the evening sky (the environment map)
  mat.metalnessNode = select(side, winF.mul(float(1).sub(frame)).mul(float(1).sub(litFar)).mul(select(is(K.GLASS), float(0.75), float(0.45))), float(0)).max(select(is(K.POLE).or(is(K.CRANE)), float(0.5), float(0)));
  void o; void dot; void clamp; void vec4;
  return mat;
}
