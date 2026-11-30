// The sky and the air. One art-directed sky function (golden hour: a deep teal zenith, a warm ivory-amber horizon towards
// the sun, a cool blue-grey one away from it, a sun disc with a halo) drives three things, so they always agree:
//   the sky dome (plus a cheap cloud layer read from the ground's noise texture),
//   the fog colour (the sky's horizon behind each pixel, shifted towards a blue-grey aerial haze while it is thin),
//   the environment map (baked from the same dome).
// The fog thins with height (a jet at altitude sees further) and always reaches full at the edge of the ground grids.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, max, mix, pow, exp, dot, normalize, length, smoothstep, clamp,
  positionWorld, cameraPosition, modelViewProjection, texture, time,
} from 'three/tsl';

export interface SkyOpts { sunDir: THREE.Vector3; noise: THREE.Texture; low: boolean }

export function makeAtmosphere(o: SkyOpts) {
  const S = vec3(o.sunDir.x, o.sunDir.y, o.sunDir.z);
  const ZENITH = vec3(0.2, 0.5, 1.0), HIGH = vec3(0.5, 0.82, 1.22);
  const COOL = vec3(1.02, 1.12, 1.22), WARM = vec3(1.6, 1.0, 0.5);
  /** sky radiance in direction d (unit), without the sun disc. Below the horizon it keeps the horizon's colour. */
  const skyNoDisc = (d: any) => {
    const y = max(d.y, 0), mu = dot(d, S), sw = max(mu, 0);
    const horizon = mix(COOL, WARM, pow(sw, 2.2).mul(0.9).add(mu.mul(0.5).add(0.5).mul(0.12)));
    const up = mix(HIGH, ZENITH, smoothstep(float(0.05), float(0.75), y));
    const col = mix(up, horizon, pow(float(1).sub(y), 7));
    return col.add(vec3(1.45, 0.82, 0.32).mul(pow(sw, 48).mul(1.3).add(pow(sw, 4).mul(0.3))));
  };
  // ---- the dome
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  mat.vertexNode = Fn(() => { const p: any = modelViewProjection; p.z.assign(p.w); return p; })();
  mat.colorNode = Fn(() => {
    const d = normalize(positionWorld.sub(cameraPosition)).toVar(), mu = dot(d, S);
    const base = skyNoDisc(d).toVar();
    let col: any = base;
    // the sun: a hot disc (bloom turns it into a glare) and a tight halo
    const disc = smoothstep(float(0.99975), float(0.99988), mu);
    col = col.add(vec3(2.6, 1.7, 0.95).mul(pow(max(mu, 0), 900).mul(3))).add(vec3(36, 27, 17).mul(disc));
    if (!o.low) {
      // clouds: two taps of the noise texture on a plane over the world, thinning to nothing at the horizon
      const uv = d.xz.div(d.y.add(0.06)).mul(0.11).add(vec2(time.mul(0.0016), time.mul(0.0007)));
      const a = texture(o.noise, uv).r, b = texture(o.noise, uv.mul(3.7).add(0.31)).g;
      const c = a.mul(0.7).add(b.mul(0.3));
      const m = smoothstep(float(0.57), float(0.76), c).mul(smoothstep(float(0.015), float(0.16), d.y)).toVar();
      const thick = smoothstep(float(0.55), float(0.85), c);
      const sw = max(mu, 0);
      const lit = mix(vec3(1.9, 1.75, 1.6), vec3(2.7, 1.75, 1.0), pow(sw, 3)); // sunlit tops, warm towards the sun
      const base = mix(vec3(0.8, 0.88, 1.02), vec3(1.7, 1.12, 0.66), pow(sw, 3)); // shaded undersides, teal-grey
      const cloud = mix(lit, base, thick.mul(0.65)).add(vec3(2.2, 1.5, 0.9).mul(pow(sw, 10)).mul(m.mul(float(1).sub(m)).mul(3)));
      col = mix(col, mix(cloud, base, pow(float(1).sub(d.y.max(0)), 6).mul(0.75)), m.mul(0.85));
    }
    return vec4(col, 1);
  })();
  const mkDome = () => { const s = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat); s.scale.setScalar(26000); s.frustumCulled = false; s.name = 'sky'; return s; };

  /** fog for every lit material. `density` = exp2 density at sea level; `reach` = where the ground grids end */
  const fogNodes = (density: number, reach: number) => {
    const rel = positionWorld.sub(cameraPosition), dist = length(rel), d = rel.div(max(dist, 1e-3));
    // height fog: the density at the mean height of the ray, thinning with altitude
    const hm = max(cameraPosition.y.add(positionWorld.y).mul(0.5), 0);
    const dens = float(density).mul(exp(hm.mul(-1 / 900)).mul(0.75).add(0.25));
    const dd = dist.mul(dens);
    const f = clamp(float(1).sub(exp(dd.mul(dd).add(dd.mul(0.35)).negate())), 0, 1).max(smoothstep(float(reach * 0.55), float(reach * 0.97), dist)).toVar();
    // colour: the sky right behind (at the horizon or just above), shifted towards a blue-grey aerial haze while the
    // fog is thin, so the middle distance (mountains) goes blue-grey and the far distance melts into the sky
    const hz = normalize(vec3(d.x, clamp(d.y, 0, 0.35), d.z));
    const sky = skyNoDisc(hz);
    const aerial = mix(vec3(0.42, 0.54, 0.7), vec3(1.25, 0.95, 0.72), pow(max(dot(hz, S), 0), 3));
    const col = mix(sky, aerial, float(1).sub(f).mul(0.55));
    return { color: col, factor: f };
  };
  return { mkDome, fogNodes, material: mat };
}

