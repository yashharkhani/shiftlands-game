// Sun shadows and contact darkening for towns, docks and airstrips, without a shadow map.
// Everything the towns build records simple casters (boxes, with a bottom and a top). They are rasterised on the CPU,
// once, into a small "shade" texture: per 1 m texel, the height band (above the local ground) in which a point is cut off
// from the sun by something, and how much ambient light the ground there loses (contact darkening). Any material
// then knows whether a point is in a building's shadow with one texture tap: no shadow pass, no per-frame cost, and it works
// at every quality step and on WebGL2. The sun is low (golden hour), so shadows are long and read from far away.
//
// The texture is a toroidal window of 4 x 4 tiles of 256 m round the camera (a 16-layer array texture, 256 x 256 RGBA8):
//   R  top of the shadow band (metres above the ground, 0.25 m steps)   G  its bottom (255 = none)
//   B  contact darkening of the ground (0..1)                          A  coverage of the shadow outline (a clean edge)
// A tile is cleared when it becomes part of the window, and is rasterised again (a little per frame) when a site that
// overlaps it is finished or recycled. Only that layer is uploaded.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { texture, uniform, float, floor, clamp, smoothstep, min } from 'three/tsl';

export const CAST_STRIDE = 14;
const TS = 256, NT = 4, NL = NT * NT, Q = 4; // tile size (texels = metres), tiles per side, layers, height steps per metre
/** a growable list of casters (one per site and generation): cx, cz, ux, uz, hw, hd, bottom, top, aoR, aoK, minx, minz, maxx, maxz */
export class Casters {
  f: Float32Array; n = 0; x0 = 1e9; z0 = 1e9; x1 = -1e9; z1 = -1e9;
  constructor(cap: number) { this.f = new Float32Array(cap * CAST_STRIDE); }
  clear() { this.n = 0; this.x0 = this.z0 = 1e9; this.x1 = this.z1 = -1e9; }
}

export function createShade(sunDir: THREE.Vector3) {
  const hl = Math.hypot(sunDir.x, sunDir.z), sx = -sunDir.x / hl, sz = -sunDir.z / hl, tanE = sunDir.y / hl; // shadows fall along (sx, sz)
  const data = new Uint8Array(TS * TS * 4 * NL);
  const tex = new THREE.DataArrayTexture(data, TS, TS, NL);
  tex.format = THREE.RGBAFormat; tex.type = THREE.UnsignedByteType; tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.colorSpace = THREE.NoColorSpace; tex.needsUpdate = true;
  const words = new Uint32Array(data.buffer), EMPTY = new Uint8Array([0, 255, 0, 0]);
  const emptyWord = new Uint32Array(EMPTY.buffer)[0]; // R 0, G 255, B 0, A 0 in this machine's byte order
  const empty = (l: number) => { words.fill(emptyWord, l * TS * TS, (l + 1) * TS * TS); };
  for (let l = 0; l < NL; l++) empty(l);
  /** the window: its corner cell; x0, z0, x1, z1 in metres for the shader (a point outside is never shaded) */
  const uWin = uniform(new THREE.Vector4(1e9, 1e9, -1e9, -1e9));
  let bx = 1e9, bz = 1e9;
  const cellOf = new Int32Array(NL * 2).fill(1 << 30); // which cell each layer holds
  const dirty = new Uint8Array(NL); // 1 = rasterise again
  const sources: (Casters | null)[] = [];

  /** record a box caster: centre, half sizes along its own axes (yaw as in structures.ts), base ground height is implied (heights are above it) */
  function box(C: Casters, cx: number, cz: number, hw: number, hd: number, yaw: number, bottom: number, top: number, aoR = 0, aoK = 0) {
    if ((C.n + 1) * CAST_STRIDE > C.f.length) return;
    const ux = Math.cos(yaw), uz = -Math.sin(yaw), vx = -uz, vz = ux, L = top > 0 ? top / tanE : 0;
    const ex = hw * Math.abs(ux) + hd * Math.abs(vx) + aoR, ez = hw * Math.abs(uz) + hd * Math.abs(vz) + aoR;
    const minx = cx - ex + Math.min(0, sx * L), maxx = cx + ex + Math.max(0, sx * L), minz = cz - ez + Math.min(0, sz * L), maxz = cz + ez + Math.max(0, sz * L);
    const f = C.f, o = C.n++ * CAST_STRIDE;
    f[o] = cx; f[o + 1] = cz; f[o + 2] = ux; f[o + 3] = uz; f[o + 4] = hw; f[o + 5] = hd; f[o + 6] = bottom; f[o + 7] = top; f[o + 8] = aoR; f[o + 9] = aoK;
    f[o + 10] = minx; f[o + 11] = minz; f[o + 12] = maxx; f[o + 13] = maxz;
    if (minx < C.x0) C.x0 = minx; if (minz < C.z0) C.z0 = minz; if (maxx > C.x1) C.x1 = maxx; if (maxz > C.z1) C.z1 = maxz;
  }

  const markRect = (x0: number, z0: number, x1: number, z1: number) => {
    if (x1 < x0) return;
    for (let l = 0; l < NL; l++) { const X = cellOf[l * 2] * TS, Z = cellOf[l * 2 + 1] * TS; if (x1 >= X && x0 < X + TS && z1 >= Z && z0 < Z + TS) dirty[l] = 1; }
  };
  /** a site's casters changed (finished, or recycled: pass null). Tiles under the old and the new extent are rasterised again. */
  function setSource(i: number, C: Casters | null, oldX0 = 1e9, oldZ0 = 1e9, oldX1 = -1e9, oldZ1 = -1e9) {
    sources[i] = C; markRect(oldX0, oldZ0, oldX1, oldZ1); if (C) markRect(C.x0, C.z0, C.x1, C.z1);
  }

  // ---- rasterising one caster into one tile
  const W = new Float64Array(6), H = new Float64Array(6), WX = new Float64Array(6), WZ = new Float64Array(6), DIR = new Float64Array(12);
  function raster(f: Float32Array, o: number, layer: number, X: number, Z: number) {
    const cx = f[o], cz = f[o + 1], ux = f[o + 2], uz = f[o + 3], hw = f[o + 4], hd = f[o + 5], bot = f[o + 6], top = f[o + 7], aoR = f[o + 8], aoK = f[o + 9];
    const vx = -uz, vz = ux, L = top > 0 ? top / tanE : 0, su = sx * ux + sz * uz, sv = sx * vx + sz * vz, r = aoR + 0.75;
    // the swept footprint (rectangle + shadow segment, grown by the contact radius) as six half-planes w.p <= h
    const nx = -sz, nz = sx;
    DIR[0] = ux; DIR[1] = uz; DIR[2] = -ux; DIR[3] = -uz; DIR[4] = vx; DIR[5] = vz; DIR[6] = -vx; DIR[7] = -vz; DIR[8] = nx; DIR[9] = nz; DIR[10] = -nx; DIR[11] = -nz;
    for (let k = 0; k < 6; k++) {
      const wx = DIR[k * 2], wz = DIR[k * 2 + 1], wu = wx * ux + wz * uz, wv = wx * vx + wz * vz, wsd = wx * sx + wz * sz;
      WX[k] = wx; WZ[k] = wz; H[k] = wx * cx + wz * cz + hw * Math.abs(wu) + hd * Math.abs(wv) + Math.max(0, L * wsd); W[k] = H[k] + r;
    }
    const j0 = Math.max(0, Math.floor(f[o + 11] - r - Z)), j1 = Math.min(TS - 1, Math.ceil(f[o + 13] + r - Z));
    const base = layer * TS * TS * 4, iSu = Math.abs(su) > 1e-6 ? 1 / su : 0, iSv = Math.abs(sv) > 1e-6 ? 1 / sv : 0, gw = hw + 1, gd = hd + 1;
    for (let j = j0; j <= j1; j++) {
      const zc = Z + j + 0.5;
      let lo = X, hi = X + TS, ok = true;
      for (let k = 0; k < 6; k++) {
        const wx = WX[k], wz = WZ[k], rhs = W[k] - wz * zc;
        if (wx > 1e-6) hi = Math.min(hi, rhs / wx); else if (wx < -1e-6) lo = Math.max(lo, rhs / wx); else if (rhs < 0) { ok = false; break; }
      }
      if (!ok || hi < lo) continue;
      const i0 = Math.max(0, Math.ceil(lo - X - 0.5)), i1 = Math.min(TS - 1, Math.floor(hi - X - 0.5));
      const pz = zc - cz;
      for (let i = i0; i <= i1; i++) {
        const px = X + i + 0.5 - cx, pu = px * ux + pz * uz, pv = px * vx + pz * vz, q = base + (j * TS + i) * 4;
        // contact darkening: full under the footprint, fading out over aoR
        if (aoK > 0) {
          const du = Math.max(Math.abs(pu) - hw, 0), dv = Math.max(Math.abs(pv) - hd, 0), dd = Math.sqrt(du * du + dv * dv);
          if (dd < aoR) { const a = aoK * (1 - dd / aoR); const v = Math.round(a * a * 255); if (v > data[q + 2]) data[q + 2] = v; }
        }
        if (L <= 0) continue;
        // how far inside the true swept outline this texel's centre is: its coverage (A) gives the shadow a clean, straight edge
        const xc = X + i + 0.5; let sd = 1e9;
        for (let k = 0; k < 6; k++) sd = Math.min(sd, H[k] - WX[k] * xc - WZ[k] * zc);
        if (sd < -0.5) continue;
        // the stretch [e0, e1] of distances back towards the sun (along -s) over which the ray from this point runs through the box
        // (a box grown by a metre, so the texels just outside the outline carry heights too and the coverage alone sets the edge)
        let e0 = -1e9, e1 = 1e9;
        if (iSu !== 0) { const a = (pu - gw) * iSu, b = (pu + gw) * iSu; e0 = Math.max(e0, Math.min(a, b)); e1 = Math.min(e1, Math.max(a, b)); } else if (Math.abs(pu) > gw) continue;
        if (iSv !== 0) { const a = (pv - gd) * iSv, b = (pv + gd) * iSv; e0 = Math.max(e0, Math.min(a, b)); e1 = Math.min(e1, Math.max(a, b)); } else if (Math.abs(pv) > gd) continue;
        if (e1 < 0 || e0 > e1) continue;
        const cv = Math.round(Math.min(1, 0.5 + sd) * 255); if (cv > data[q + 3]) data[q + 3] = cv;
        const t = top - Math.max(e0, 0) * tanE; if (t <= 0) continue;
        const tv = Math.min(255, Math.round(t * Q)); if (tv > data[q]) data[q] = tv;
        const b = Math.max(0, bot - e1 * tanE), bv = Math.min(255, Math.round(b * Q)); if (bv < data[q + 1]) data[q + 1] = bv;
      }
    }
  }

  // ---- the work queue: one tile at a time, a few casters per step
  let cur = -1, curSrc = 0, curK = 0, wrote = false;
  const used = new Uint8Array(NL); // a layer holds something (an empty layer that stays empty is never uploaded again)
  const overlaps = (X: number, Z: number) => { for (const C of sources) if (C && C.n > 0 && C.x1 >= X && C.x0 < X + TS && C.z1 >= Z && C.z0 < Z + TS) return true; return false; };
  const clearLayer = (l: number) => { if (used[l]) { empty(l); used[l] = 0; tex.addLayerUpdate(l); tex.needsUpdate = true; } };
  function update(fx: number, fz: number, budget: number) {
    const t0 = performance.now();
    const nbx = Math.round(fx / TS) - NT / 2, nbz = Math.round(fz / TS) - NT / 2;
    if (nbx !== bx || nbz !== bz) {
      bx = nbx; bz = nbz;
      for (let cxi = bx; cxi < bx + NT; cxi++) for (let czi = bz; czi < bz + NT; czi++) {
        const l = (((cxi % NT) + NT) % NT) + NT * (((czi % NT) + NT) % NT);
        if (cellOf[l * 2] !== cxi || cellOf[l * 2 + 1] !== czi) { cellOf[l * 2] = cxi; cellOf[l * 2 + 1] = czi; clearLayer(l); dirty[l] = overlaps(cxi * TS, czi * TS) ? 1 : 0; if (cur === l) cur = -1; }
      }
      uWin.value.set(bx * TS, bz * TS, (bx + NT) * TS, (bz + NT) * TS);
    }
    while (performance.now() - t0 < budget) {
      if (cur < 0) { // the dirty tile nearest the focus
        let best = -1, bd = 1e18;
        for (let l = 0; l < NL; l++) if (dirty[l]) { const d = ((cellOf[l * 2] + 0.5) * TS - fx) ** 2 + ((cellOf[l * 2 + 1] + 0.5) * TS - fz) ** 2; if (d < bd) { bd = d; best = l; } }
        if (best < 0) break;
        cur = best; dirty[best] = 0; curSrc = 0; curK = 0; wrote = false; if (used[best]) empty(best);
      }
      const X = cellOf[cur * 2] * TS, Z = cellOf[cur * 2 + 1] * TS;
      let n = 0, done = false;
      while (n < 3) { // check the clock every few casters: one long shadow can be a few thousand texels
        if (curSrc >= sources.length) { done = true; break; }
        const C = sources[curSrc];
        if (!C || curK >= C.n || C.x1 < X || C.x0 >= X + TS || C.z1 < Z || C.z0 >= Z + TS) { curSrc++; curK = 0; continue; }
        const o = curK++ * CAST_STRIDE, f = C.f;
        if (f[o + 12] + 2 >= X && f[o + 10] - 2 < X + TS && f[o + 13] + 2 >= Z && f[o + 11] - 2 < Z + TS) { raster(f, o, cur, X, Z); n++; wrote = true; }
      }
      if (done) { if (wrote || used[cur]) { tex.addLayerUpdate(cur); tex.needsUpdate = true; } used[cur] = wrote ? 1 : 0; cur = -1; }
    }
    return performance.now() - t0;
  }
  const busy = () => { if (cur >= 0) return true; for (let l = 0; l < NL; l++) if (dirty[l]) return true; return false; };

  /** TSL: how much of the sun reaches point p (world), whose height above its own ground is hag; and the ground's contact darkening.
   *  nrm: world normal; surfaces that face sideways look up the texture a little way out along it (so a wall never shades itself). */
  function node(p: any, hag: any, nrm?: any, margin: any = 0.25) {
    let xz: any = p.xz;
    if (nrm) xz = xz.add(nrm.xz.mul(1.6)); // walls: 1.6 m out; roofs: (almost) none
    const cell: any = floor(xz.div(TS)), uv = xz.div(TS).sub(cell);
    const m: any = cell.sub(floor(cell.div(NT)).mul(NT)), layer = m.x.add(m.y.mul(NT));
    const s = texture(tex, uv).depth(layer.toInt());
    const top = s.r.mul(255 / Q), bot = s.g.mul(255 / Q);
    const w: any = uWin;
    const edge = min(min(xz.x.sub(w.x), w.z.sub(xz.x)), min(xz.y.sub(w.y), w.w.sub(xz.y)));
    const inWin = smoothstep(float(0), float(48), edge);
    const shadow = clamp(top.sub(hag).sub(margin).mul(1.6), 0, 1).mul(clamp(hag.sub(bot).mul(1.6).add(1), 0, 1)).mul(smoothstep(float(0.25), float(0.75), s.a)).mul(inWin);
    return { shadow, ao: s.b.mul(inWin) };
  }
  return { box, setSource, update, busy, node, tex, uWin, tanE, dir: { x: sx, z: sz } };
}
export type Shade = ReturnType<typeof createShade>;
