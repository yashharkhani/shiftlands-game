// Surface textures for the city (public/tex, made from Gemini images by scripts/tex.mjs) and a bump from each texture's
// own light and dark: the normal is tilted by the screen-space slope of the texture's luminance (Mikkelsen's surface
// gradient method), so mortar joints, aggregate and formwork lines catch the light with no separate normal maps.
// Missing textures (not generated yet) fall back to a flat mid grey, so the city still draws.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { float, vec3, dot, cross, normalize, abs, sign, dFdx, dFdy, positionView } from 'three/tsl';

export const TEX = ['asphalt', 'brick', 'concrete', 'plaster', 'metal', 'roof', 'pavement', 'grass', 'tiles', 'facade', 'cars', 'carmask', 'leaves', 'palm', 'bark', 'people'] as const;
export type TexName = typeof TEX[number];

let cache: Record<string, THREE.Texture> | null = null;
/** the city's textures, loaded once (they fill in a moment after the first frame) */
export function cityTextures(): Record<TexName, THREE.Texture> {
  if (cache) return cache as Record<TexName, THREE.Texture>;
  cache = {};
  const loader = new THREE.TextureLoader();
  for (const n of TEX) {
    const t = loader.load(`${import.meta.env.BASE_URL ?? '/'}tex/${n}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = n === 'carmask' ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 8;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    cache[n] = t;
  }
  return cache as Record<TexName, THREE.Texture>;
}

/** a view-space normal `n` tilted by the height `h` (a float node, e.g. the texture's luminance) times `k`. Derivatives:
 *  call outside any branch. */
export function bump(n: any, h: any, k: number | any) {
  const hh = h.mul(k);
  const dpx = dFdx(positionView), dpy = dFdy(positionView), dhx = dFdx(hh), dhy = dFdy(hh);
  const r1 = cross(dpy, n), r2 = cross(n, dpx), det = dot(dpx, r1);
  const grad = sign(det).mul(r1.mul(dhx).add(r2.mul(dhy)));
  return normalize(abs(det).mul(n).sub(grad));
}
export const lum = (c: any) => dot(c, vec3(0.299, 0.587, 0.114));
void float;
