// Rain: streaks falling round the camera. Each streak's place is worked out on the GPU from its own random numbers, the
// time and the camera, inside a box that moves with the camera (a streak that falls out of the bottom comes in again at
// the top), so the CPU does nothing per frame but set how hard it rains. Thin quads turned to face the camera about the
// vertical, a little slanted by the wind, fading with distance.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three/webgpu';
import { Fn, attribute, float, vec3, vec4, uniform, time, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, positionGeometry, fract, uv, smoothstep, length, varyingProperty, abs } from 'three/tsl';

export function createRain(group: THREE.Group, low: boolean) {
  const N = low ? 1600 : 3600, BOX = 46, HIGH = 26, FALL = 15;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) seed.set([Math.random(), Math.random(), Math.random(), 0.75 + Math.random() * 0.5], i * 4);
  g.setAttribute('rs', new THREE.InstancedBufferAttribute(seed, 4)); g.instanceCount = N;
  const amount = uniform(0), wind = uniform(new THREE.Vector2(1.2, 0.6));
  const vFade = varyingProperty('float', 'rnFade');
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  mat.vertexNode = Fn(() => {
    const s = attribute('rs', 'vec4') as any, p: any = positionGeometry;
    // the streak's place in the box round the camera: fixed across, falling (and blown) with time
    const fall = fract(s.y.sub(time.mul(FALL / HIGH).mul(s.w))), cx = cameraPosition.x, cz = cameraPosition.z;
    const bx = fract(s.x.sub(cx.div(BOX)).add(time.mul(wind.x).div(BOX))).sub(0.5).mul(BOX), bz = fract(s.z.sub(cz.div(BOX)).add(time.mul(wind.y).div(BOX))).sub(0.5).mul(BOX);
    const c = vec3(cx.add(bx), cameraPosition.y.add(fall.mul(HIGH)).sub(HIGH * 0.42), cz.add(bz));
    const d = length(c.sub(cameraPosition));
    vFade.assign(smoothstep(float(1.5), float(4), d).mul(float(1).sub(smoothstep(float(BOX * 0.32), float(BOX * 0.5), d))));
    // a thin quad, its length down the fall, its width across the view
    const mv: any = cameraViewMatrix.mul(vec4(c, 1)).toVar(), len = float(0.75).mul(s.w), lean = vec3(wind.x.mul(0.05), float(-1), wind.y.mul(0.05));
    const end: any = cameraViewMatrix.mul(vec4(c.add(lean.mul(len)), 1)), dir: any = end.xy.sub(mv.xy), dl = length(dir).max(1e-4), across: any = vec4(dir.y.negate(), dir.x, 0, 0).div(dl);
    const q = mv.add(vec4(end.xyz.sub(mv.xyz), 0).mul(p.y)).add(across.mul(p.x.mul(0.022)));
    return cameraProjectionMatrix.mul(q);
  })();
  mat.colorNode = vec3(0.72, 0.76, 0.82);
  mat.opacityNode = amount.mul(0.5).mul(vFade).mul(float(1).sub(abs(uv().x.sub(0.5)).mul(2)));
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 7; mesh.name = 'rain'; mesh.visible = false;
  group.add(mesh);
  return {
    /** how hard it rains, 0..1 */
    set(w: number) { amount.value = w; mesh.visible = w > 0.02; },
  };
}
