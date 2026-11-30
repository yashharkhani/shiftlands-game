// The city's sky, driven by the time of day (mood.ts): zenith, the band towards the sun, the horizon away from it, the
// light of the city on low cloud, the sun disc, stars on clear dark nights, a cloud layer whose cover and colours change
// from an overcast night (clouds lit orange from below by the streets) through dusk to a grey overcast day.
// One sky function drives the dome, the fog colour and the environment map (so glass and car paint reflect the same sky).
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, float, vec2, vec3, vec4, max, mix, pow, exp, dot, normalize, length, smoothstep, clamp, positionWorld, cameraPosition, modelViewProjection, texture, time } from 'three/tsl';
import type { MoodClock } from './mood';

export function makeSky(o: { mood: MoodClock; noise: THREE.Texture; low: boolean }) {
  const U: any = o.mood.U, S = U.sunDir;
  const skyNoDisc = (d: any) => {
    const y = max(d.y, 0), mu = dot(d, S as any), sw = max(mu, 0);
    const horizon = mix(U.cool, U.warm, pow(sw, 2.6).mul(0.95).add(mu.mul(0.5).add(0.5).mul(0.1)));
    const up = mix(U.high, U.zenith, smoothstep(float(0.04), float(0.6), y));
    let col: any = mix(up, horizon, pow(float(1).sub(y), 9));
    col = col.add(U.city.mul(pow(float(1).sub(y), 22).mul(0.35))); // the city's light on the haze, low all round
    return col.add(U.warm.mul(vec3(0.85, 0.75, 0.65)).mul(pow(sw, 40).mul(1.1).add(pow(sw, 5).mul(0.35))).mul(U.disc));
  };
  const clouds = (d: any, mu: any) => {
    const uv = d.xz.div(d.y.add(0.06)).mul(0.11).add(vec2(time.mul(0.0012), time.mul(0.0005)));
    const a = texture(o.noise, uv).r, b = texture(o.noise, uv.mul(3.7).add(0.31)).g, c = a.mul(0.7).add(b.mul(0.3));
    // more cover: a lower threshold, so the layer closes up into an overcast sky
    const lo = float(0.78).sub(U.cover.mul(0.42));
    const m = smoothstep(lo, lo.add(0.2), c).mul(smoothstep(float(0.01), float(0.12), d.y));
    const sw = max(mu, 0);
    const cl = mix(U.cloudBase, U.cloudLit, pow(sw, 2.2).mul(U.disc).mul(0.9).add(0.1).min(1));
    // underside lit by the city at night (warm, strongest low down)
    const lit = cl.add(U.city.mul(0.25).mul(float(1).sub(d.y).pow(3))).mul(mix(float(1), float(0.72), smoothstep(float(0.6), float(0.9), c)));
    return { m, lit };
  };
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  mat.vertexNode = Fn(() => { const p: any = modelViewProjection; p.z.assign(p.w); return p; })();
  mat.colorNode = Fn(() => {
    const d = normalize(positionWorld.sub(cameraPosition)).toVar(), mu = dot(d, S as any);
    let col: any = skyNoDisc(d).toVar();
    const disc = smoothstep(float(0.99965), float(0.99982), mu);
    col = col.add(vec3(2.4, 1.0, 0.45).mul(pow(max(mu, 0), 700).mul(2.5)).add(vec3(30, 13, 5).mul(disc)).mul(U.disc));
    // stars where the sky is dark and clear
    const st = texture(o.noise, d.xz.div(d.y.add(0.25)).mul(3.1)).a;
    const dark = float(1).sub(smoothstep(float(0.02), float(0.12), U.high.x.add(U.high.y).add(U.high.z)));
    col = col.add(vec3(1, 1, 1).mul(smoothstep(float(0.93), float(0.99), st)).mul(smoothstep(float(0.35), float(0.8), d.y)).mul(0.7).mul(float(1).sub(U.cover)).mul(dark.max(0.15)));
    if (!o.low) { const c = clouds(d, mu); col = mix(col, c.lit, c.m.mul(0.9)); }
    else { // the light sky has no cloud layer: overcast greys it towards the cloud colour instead
      col = mix(col, U.cloudBase.add(U.city.mul(0.15)), U.cover.mul(0.6).mul(smoothstep(float(0.0), float(0.3), d.y)));
    }
    return vec4(col, 1);
  })();
  const mkDome = () => { const s = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat); s.scale.setScalar(26000); s.frustumCulled = false; s.name = 'sky'; return s; };
  const fogNodes = (density: number, reach: number) => {
    const rel = positionWorld.sub(cameraPosition), dist = length(rel), d = rel.div(max(dist, 1e-3));
    const hm = max(cameraPosition.y.add(positionWorld.y).mul(0.5), 0);
    const dens = float(density).mul(U.fog).mul(exp(hm.mul(-1 / 700)).mul(0.8).add(0.2));
    const dd = dist.mul(dens);
    const f = clamp(float(1).sub(exp(dd.mul(dd).add(dd.mul(0.4)).negate())), 0, 1).max(smoothstep(float(reach * 0.6), float(reach * 0.98), dist)).toVar();
    const hz = normalize(vec3(d.x, clamp(d.y, 0, 0.3), d.z));
    const sky = skyNoDisc(hz).mul(float(1).sub(U.cover.mul(0.35))).add(U.cloudBase.mul(U.cover.mul(0.35)));
    const aerial = mix(U.aerial, U.aerialSun, pow(max(dot(hz, S as any), 0), 3));
    return { color: mix(sky, aerial, float(1).sub(f).mul(0.5)), factor: f };
  };
  return { mkDome, fogNodes, material: mat };
}
