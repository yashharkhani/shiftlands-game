// Halos round the lights of towns, docks and airstrips: street and quay lamps, fuel station canopies, runway lights.
// One draw for all of them: camera-facing quads (an instanced quad, placed in the vertex shader), a soft warm falloff, added
// on top. They read as lit lamps at golden hour with or without bloom, and fade out with distance.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, attribute, vec4, float, length, smoothstep, positionGeometry, cameraViewMatrix, cameraProjectionMatrix, cameraPosition, varyingProperty, uniform, pow, max } from 'three/tsl';

const STRIDE = 8; // x, y, z, size, r, g, b, reach (how far away it still shows, m)
/** the lights one site recorded while it was built */
export class Glows {
  f: Float32Array; n = 0;
  constructor(cap: number) { this.f = new Float32Array(cap * STRIDE); }
  clear() { this.n = 0; }
  add(x: number, y: number, z: number, size: number, hex: number, k = 1, reach = 900) {
    if ((this.n + 1) * STRIDE > this.f.length) return;
    const o = this.n++ * STRIDE, f = this.f;
    f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = size; f[o + 4] = ((hex >> 16) & 255) / 255 * k; f[o + 5] = ((hex >> 8) & 255) / 255 * k; f[o + 6] = (hex & 255) / 255 * k; f[o + 7] = reach;
  }
}

export function createGlowLayer(group: THREE.Group, cap = 2400) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const pa = new Float32Array(cap * 4), ca = new Float32Array(cap * 4);
  const pAttr = new THREE.InstancedBufferAttribute(pa, 4), cAttr = new THREE.InstancedBufferAttribute(ca, 4);
  pAttr.setUsage(THREE.DynamicDrawUsage); cAttr.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('gPos', pAttr); g.setAttribute('gCol', cAttr); g.instanceCount = 0;
  const strength = uniform(1);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const P = attribute('gPos', 'vec4') as any, C = attribute('gCol', 'vec4') as any;
  const vFade = varyingProperty('float', 'gFade');
  mat.vertexNode = Fn(() => {
    const d = length(P.xyz.sub(cameraPosition));
    vFade.assign(float(1).sub(smoothstep(C.w.mul(0.55), C.w, d)).mul(smoothstep(float(3), float(10), d)));
    const mv: any = cameraViewMatrix.mul(vec4(P.xyz, 1)).toVar(), pg: any = positionGeometry;
    // grow a little with distance so far lights stay a few pixels wide; pull towards the camera so the lamp itself never cuts the halo
    const s = P.w.mul(max(float(1), d.mul(1 / 260)));
    return cameraProjectionMatrix.mul(vec4(mv.xy.add(pg.xy.mul(s)), mv.z.add(s.mul(0.6)), 1));
  })();
  const r = length((positionGeometry as any).xy);
  const fall = pow(max(float(1).sub(r), 0), float(2.2));
  mat.colorNode = C.xyz.mul(strength);
  mat.opacityNode = fall.mul(vFade);
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.name = 'glows'; mesh.castShadow = mesh.receiveShadow = false;
  group.add(mesh);

  const lists: (Glows | null)[] = [];
  /** a site's lights changed: copy every live list into the instance buffers (a few hundred lights, only when a site finishes) */
  function set(i: number, G: Glows | null) {
    if (i >= 0) lists[i] = G;
    let n = 0;
    for (const L of lists) if (L) for (let k = 0; k < L.n && n < cap; k++, n++) {
      const o = k * STRIDE, f = L.f;
      pa[n * 4] = f[o]; pa[n * 4 + 1] = f[o + 1]; pa[n * 4 + 2] = f[o + 2]; pa[n * 4 + 3] = f[o + 3];
      ca[n * 4] = f[o + 4]; ca[n * 4 + 1] = f[o + 5]; ca[n * 4 + 2] = f[o + 6]; ca[n * 4 + 3] = f[o + 7];
    }
    g.instanceCount = n; mesh.visible = n > 0;
    pAttr.clearUpdateRanges(); pAttr.addUpdateRange(0, Math.max(1, n) * 4); pAttr.needsUpdate = true;
    cAttr.clearUpdateRanges(); cAttr.addUpdateRange(0, Math.max(1, n) * 4); cAttr.needsUpdate = true;
  }
  /** warm-up: draw at least one (invisible) halo so the pipeline is compiled behind the loading screen */
  let dummy = false;
  function warm(on: boolean) {
    if (on && g.instanceCount === 0) { dummy = true; pa.fill(0, 0, 4); ca.fill(0, 0, 4); pa[1] = -1e4; g.instanceCount = 1; mesh.visible = true; pAttr.needsUpdate = true; cAttr.needsUpdate = true; }
    else if (!on && dummy) { dummy = false; set(-1, null); }
  }
  // (city) many lists change in one frame: put() them all, then commit() copies once
  let dirty = false;
  const put = (i: number, G: Glows | null) => { lists[i] = G; dirty = true; };
  const commit = () => { if (dirty) { dirty = false; dummy = false; set(-1, null); } };
  return { mesh, set: (i: number, G: Glows | null) => { dummy = false; set(i, G); }, warm, strength, put, commit };
}
export type GlowLayer = ReturnType<typeof createGlowLayer>;
