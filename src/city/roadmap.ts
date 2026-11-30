// The street plan's discrete answers for the ground shader, worked out on the CPU and kept in a small texture that
// follows the camera, so a pixel reads a few texels instead of hashing cells and sampling the coast field.
// One texel per junction slot: strip i, line k (0..7) along x and row j, line m along z sit at texel (i*8 + k, j*8 + m),
// wrapped into 512 x 512 (64 x 64 cells, 38 km: more than the ground's reach), so moving only fills the new cells.
//   R  the junction is dry land (C > LANDC)        G  the coast field there is above -0.06 (highways cross on a causeway)
//   B  the cell's street mode, open ground, airport half and whether its west avenue was removed (bits, per cell)
// A segment exists when its cell keeps it and both its ends are dry (or, for a highway, both are near the shore):
// layout.ts exists() says the same on the CPU.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { float, floor, mod, select, ivec2, textureLoad, abs } from 'three/tsl';
import { G, LANDC, Cell, type City } from './layout';

const N = 512, CELLS = 64;

export function createRoadMap(L: City) {
  const data = new Uint8Array(N * N * 4);
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  const owner = new Float64Array(CELLS * CELLS).fill(NaN);
  const { SX, SZ } = L.salts;
  const md = (v: number, m: number) => ((v % m) + m) % m;
  function fill(ci: number, cj: number) {
    const t = L.cellType(ci, cj), mode = L.modeOf(t), open = t === Cell.PARK ? 1 : t === Cell.STADIUM ? 2 : 0, air = t === Cell.AIR_L ? 1 : t === Cell.AIR_R ? 2 : 0;
    const bits = mode | (open << 2) | (air << 4) | (L.airLeft(ci - 1, cj) ? 64 : 0);
    const nI = L.nOf(ci, SX), nJ = L.nOf(cj, SZ), spx = G / nI, spz = G / nJ;
    for (let k = 0; k < 8; k++) for (let m = 0; m < 8; m++) {
      const o = (md(cj * 8 + m, N) * N + md(ci * 8 + k, N)) * 4;
      if (k < nI && m < nJ) { const C = L.fC(ci * G + k * spx, cj * G + m * spz); data[o] = C > LANDC ? 255 : 0; data[o + 1] = C > -0.06 ? 255 : 0; }
      else { data[o] = 0; data[o + 1] = 0; }
      data[o + 2] = bits; data[o + 3] = 255;
    }
  }
  let fci = NaN, fcj = NaN;
  /** keep the 64 x 64 cells round the focus filled (only cells new to the window are worked out) */
  function update(fx: number, fz: number) {
    const ci0 = Math.floor(fx / G), cj0 = Math.floor(fz / G);
    if (ci0 === fci && cj0 === fcj) return 0;
    fci = ci0; fcj = cj0;
    let n = 0;
    for (let ci = ci0 - CELLS / 2; ci < ci0 + CELLS / 2; ci++) for (let cj = cj0 - CELLS / 2; cj < cj0 + CELLS / 2; cj++) {
      const s = md(ci, CELLS) * CELLS + md(cj, CELLS), key = ci * 1048576 + cj;
      if (owner[s] === key) continue;
      owner[s] = key; fill(ci, cj); n++;
    }
    if (n) tex.needsUpdate = true;
    return n;
  }

  // ---- TSL
  const at = (gx: any, gz: any) => textureLoad(tex, ivec2(mod(gx, N).toInt(), mod(gz, N).toInt()));
  const decode = (b: any) => { const v = floor(b.mul(255).add(0.5)); return { mode: mod(v, 4), open: mod(floor(v.div(4)), 4), air: mod(floor(v.div(16)), 4), west: floor(v.div(64)) }; };
  /** which segments exist at a pixel, and its cell, from layout's gAxis results; cx, cz the classes */
  function gSegments(AX: any, AZ: any, cx: any, cz: any) {
    const cell = decode(at(AX.i.mul(8), AZ.i.mul(8)).b);
    // junction texel index of a line (k = n is the next strip's line 0) and of the far end of a segment (b + 1)
    const lineIdx = (A: any) => select(A.k.greaterThan(A.n.sub(0.5)), A.i.add(1).mul(8), A.i.mul(8).add(A.k));
    const endIdx = (A: any) => select(A.b.add(1).greaterThan(A.n.sub(0.5)), A.i.add(1).mul(8), A.i.mul(8).add(A.b).add(1));
    const startIdx = (A: any) => A.i.mul(8).add(A.b);
    const mid = (A: any) => abs(A.k.sub(floor(A.n.mul(0.5)))).lessThan(0.5);
    const keep = (A: any) => select(cell.mode.lessThan(0.5).or(cell.mode.lessThan(1.5).and(mid(A))), float(1), float(0));
    // N-S line: its cell keeps it (streets), or its avenue was not removed by an airport (cell to its east, west bit)
    const westGone = decode(at(AX.a.mul(8), AZ.i.mul(8)).b).west;
    const keepX = select(AX.ave.greaterThan(0.5), float(1).sub(westGone), keep(AX));
    const keepZ = select(AZ.ave.greaterThan(0.5), float(1), keep(AZ));
    const gxL = lineIdx(AX), x0 = at(gxL, startIdx(AZ)), x1 = at(gxL, endIdx(AZ));
    const gzL = lineIdx(AZ), z0 = at(startIdx(AX), gzL), z1 = at(endIdx(AX), gzL);
    const dryX = x0.r.mul(x1.r).max(select(cx.greaterThan(1.5), x0.g.mul(x1.g), float(0)));
    const dryZ = z0.r.mul(z1.r).max(select(cz.greaterThan(1.5), z0.g.mul(z1.g), float(0)));
    return { ex: keepX.mul(dryX), ez: keepZ.mul(dryZ), mode: cell.mode, open: cell.open, air: cell.air };
  }
  return { tex, update, gSegments };
}
