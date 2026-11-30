// Where the wild trees stand, as smooth fields. props.ts places trees with these chances (CPU), and the ground shader
// raises far forests into a canopy from the same fields (GPU), so the canopy stands where the trees would. The CPU and
// TSL versions are the same maths written twice: keep them in step.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { float, sin, max, clamp, vec4 } from 'three/tsl';
import type { Weights } from './terrain';

/** how far trees are drawn: full trees out to `near`, cheap stand-ins out to `far`; past that only the canopy (the full
 * world's stand-ins reached 1100 m before the canopy took over the distance) */
export const treeRanges = (low: boolean) => ({ near: low ? 120 : 225, far: low ? 550 : 850 });

/** dense stands and clearings (0..1) */
export const grove = (x: number, z: number) => Math.min(1, Math.max(0, 0.5 + 0.42 * Math.sin(x * 0.0061 + 1.3) * Math.sin(z * 0.0053 + 1.7) + 0.24 * Math.sin((x * 0.8 + z * 0.6) * 0.017 + Math.sin(z * 0.011))));
/** a forest's species mix drifts between broadleaf-and-birch (0) and conifer-and-fir (1) stands */
export const mixOf = (x: number, z: number) => 0.5 + 0.5 * Math.sin(x * 0.0019 + z * 0.0011 + 2.1 + Math.sin(z * 0.0023) * 1.5);
/** the chance a wild candidate is a tall tree (before the light world's density factor); `farm` (fields.ts) clears the
 * grassland copses: farmland has its trees in the hedgerows instead */
export function treeChance(W: Weights, gr: number, farm: number) { const g4 = gr * gr * gr * gr; return W.f * (0.5 + 0.45 * gr) + W.a * (0.22 + 0.22 * gr) + W.g * (0.012 + 0.34 * g4) * (1 - farm) + W.c * 0.012; }
/** species weights of a tall tree: broadleaf, birch, conifer, fir (unnormalised) */
export function treeKinds(W: Weights, mx: number, out: number[]) {
  out[0] = W.f * (1 - mx) * 0.62 + (W.g * 0.8 + W.c * 1) * (1 - W.d); out[1] = W.f * ((1 - mx) * 0.28 + 0.05) + W.g * 0.2;
  out[2] = W.f * (mx * 0.5 + 0.03) + W.a * 0.42; out[3] = W.f * mx * 0.4 + W.a * 0.58;
  return out;
}

// ---------------------------------------------------------------- GPU
export const gGrove = (x: any, z: any) => clamp(sin(x.mul(0.0061).add(1.3)).mul(sin(z.mul(0.0053).add(1.7))).mul(0.42)
  .add(sin(x.mul(0.8).add(z.mul(0.6)).mul(0.017).add(sin(z.mul(0.011)))).mul(0.24)).add(0.5), 0, 1);
export const gMixOf = (x: any, z: any) => sin(x.mul(0.0019).add(z.mul(0.0011)).add(2.1).add(sin(z.mul(0.0023)).mul(1.5))).mul(0.5).add(0.5);
/** W: { c, a, d, f, g } nodes */
export const gTreeChance = (W: any, gr: any, farm: any) => { const g2 = gr.mul(gr); return W.f.mul(gr.mul(0.45).add(0.5)).add(W.a.mul(gr.mul(0.22).add(0.22))).add(W.g.mul(g2.mul(g2).mul(0.34).add(0.012)).mul(float(1).sub(farm))).add(W.c.mul(0.012)); };
/** the shares of conifers (conifer + fir) and of birch among the tall trees, as vec4(conifer, birch, 0, 0) */
export const gTreeShares = (W: any, mx: any) => {
  const nd = float(1).sub(W.d), wB = W.f.mul(float(1).sub(mx)).mul(0.62).add(W.g.mul(0.8).add(W.c).mul(nd)), wBi = W.f.mul(float(1).sub(mx).mul(0.28).add(0.05)).add(W.g.mul(0.2));
  const wC = W.f.mul(mx.mul(0.5).add(0.03)).add(W.a.mul(0.42)), wF = W.f.mul(mx).mul(0.4).add(W.a.mul(0.58));
  const tot = max(wB.add(wBi).add(wC).add(wF), 1e-4);
  return vec4(wC.add(wF).div(tot), wBi.div(tot), 0, 0);
};
