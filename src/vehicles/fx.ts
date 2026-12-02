// Effects: one pooled billboard particle system (dust, sparks, wingtip vapour) and the afterburner plumes.
import * as THREE from 'three/webgpu';
import { instancedDynamicBufferAttribute, uv, length, smoothstep, float, vec3, mix, time, sin, uniform, mx_noise_float, vec2, attribute } from 'three/tsl';

export class Particles {
  N: number; pos: THREE.InstancedBufferAttribute; col: THREE.InstancedBufferAttribute; sprite: THREE.Sprite;
  vel: Float32Array; life: Float32Array; max: Float32Array; grow: Float32Array; size: Float32Array; alpha: Float32Array; drag: Float32Array; grav: Float32Array; head = 0;
  constructor(scene: THREE.Scene, N = 900, additive = false) {
    this.N = N; this.pos = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); this.col = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
    this.vel = new Float32Array(N * 3); this.life = new Float32Array(N); this.max = new Float32Array(N).fill(1); this.grow = new Float32Array(N); this.size = new Float32Array(N); this.alpha = new Float32Array(N); this.drag = new Float32Array(N); this.grav = new Float32Array(N);
    const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const ip = instancedDynamicBufferAttribute(this.pos, 'vec4') as any, ic = instancedDynamicBufferAttribute(this.col, 'vec4') as any;
    mat.positionNode = ip.xyz; mat.scaleNode = ip.w;
    const d = length(uv().sub(0.5)).mul(2);
    mat.colorNode = ic.rgb; mat.opacityNode = ic.a.mul(float(1).sub(smoothstep(float(0.15), float(1), d)));
    this.sprite = new THREE.Sprite(mat); this.sprite.count = N; this.sprite.frustumCulled = false; this.sprite.renderOrder = 5; scene.add(this.sprite);
  }
  emit(p: THREE.Vector3, v: THREE.Vector3, o: { size: number; grow: number; life: number; alpha: number; color: number[]; drag?: number; g?: number }) {
    const i = this.head; this.head = (this.head + 1) % this.N;
    this.pos.array.set([p.x, p.y, p.z, o.size], i * 4); this.col.array.set([o.color[0], o.color[1], o.color[2], 0], i * 4);
    this.vel.set([v.x, v.y, v.z], i * 3); this.life[i] = o.life; this.max[i] = o.life; this.grow[i] = o.grow; this.size[i] = o.size; this.alpha[i] = o.alpha; this.drag[i] = o.drag ?? 1.5; this.grav[i] = o.g ?? 0;
  }
  update(dt: number) {
    const P = this.pos.array as Float32Array, C = this.col.array as Float32Array;
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) { if (C[i * 4 + 3] !== 0) { C[i * 4 + 3] = 0; P[i * 4 + 3] = 0; } continue; }
      this.life[i] -= dt; const t = 1 - Math.max(0, this.life[i]) / this.max[i], k = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= k; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt; this.vel[i * 3 + 2] *= k;
      P[i * 4] += this.vel[i * 3] * dt; P[i * 4 + 1] += this.vel[i * 3 + 1] * dt; P[i * 4 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] += this.grow[i] * dt; P[i * 4 + 3] = this.size[i];
      C[i * 4 + 3] = this.alpha[i] * Math.min(1, t * 8) * (1 - t) * (1 - t);
    }
    this.pos.needsUpdate = true; this.col.needsUpdate = true;
  }
}

/** Afterburner plume: two additive cones with scrolling noise, driven by one intensity uniform. */
export function makePlume() {
  const power = uniform(0), g = new THREE.Group();
  const layer = (r: number, len: number, hot: boolean) => {
    const geo = new THREE.CylinderGeometry(r, r * 0.25, len, 20, 12, true).rotateX(Math.PI / 2).translate(0, 0, -len / 2);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const t = float(1).sub(uv().y); // 0 at nozzle -> 1 at tail
    const n = mx_noise_float(vec2(uv().x.mul(9), t.mul(5).sub(time.mul(9)))).mul(0.5).add(0.5);
    const shock = sin(t.mul(34).sub(time.mul(14))).mul(0.5).add(0.5).mul(float(1).sub(t)).mul(0.5);
    const c = hot ? mix(vec3(1.0, 0.95, 0.9), vec3(0.45, 0.6, 1.0), t) : mix(vec3(1.0, 0.55, 0.2), vec3(1.0, 0.25, 0.5), t);
    m.colorNode = c.mul(power).mul(hot ? 3.2 : 1.5).mul(n.mul(0.6).add(0.6).add(shock));
    m.opacityNode = float(1).sub(t).pow(hot ? 1.2 : 1.8).mul(power).mul(hot ? 0.9 : 0.55);
    const me = new THREE.Mesh(geo, m); me.frustumCulled = false; me.renderOrder = 6; me.userData.whole = false; g.add(me); return me;
  };
  const core = layer(0.085, 1.3, true), outer = layer(0.13, 2.6, false);
  return { group: g, set(p: number, boost: number) { power.value = p; core.scale.z = 0.5 + p * (0.7 + boost); outer.scale.z = 0.35 + p * (0.8 + boost * 1.3); g.visible = p > 0.01; } };
}

/** Exhaust flame, the car's and the bike's fire thrust: a short blue-white core going yellow and a longer orange tongue
 *  going red, both flickering (scrolling noise, and a length that changes every frame). `scale`: 1 for the car's
 *  exhausts (12 cm across), less for the bike's can. */
export function makeFlame(scale = 1) {
  const power = uniform(0), g = new THREE.Group();
  const layer = (r: number, len: number, hot: boolean) => {
    const geo = new THREE.CylinderGeometry(r, r * 0.15, len, 16, 10, true).rotateX(Math.PI / 2).translate(0, 0, -len / 2);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const t = float(1).sub(uv().y); // 0 at the pipe -> 1 at the tip
    const n = mx_noise_float(vec2(uv().x.mul(7), t.mul(4).sub(time.mul(16)))).mul(0.5).add(0.5);
    const c = hot ? mix(vec3(0.55, 0.72, 1.0), vec3(1.0, 0.86, 0.45), t.mul(1.8).min(1)) : mix(vec3(1.0, 0.6, 0.15), vec3(0.9, 0.16, 0.04), t);
    m.colorNode = c.mul(power).mul(hot ? 3.0 : 1.9).mul(n.mul(0.7).add(0.5));
    m.opacityNode = float(1).sub(t).pow(hot ? 1.4 : 1.6).mul(power).mul(n.mul(0.5).add(0.6)).mul(hot ? 0.95 : 0.75);
    const me = new THREE.Mesh(geo, m); me.frustumCulled = false; me.renderOrder = 6; me.userData.whole = false; g.add(me); return me;
  };
  const core = layer(0.065, 0.75, true), outer = layer(0.125, 1.6, false);
  g.scale.setScalar(scale); g.visible = false;
  return { group: g, set(p: number) { power.value = p; const f = 0.75 + Math.random() * 0.5; core.scale.z = 0.5 + p * 0.7 * f; outer.scale.z = 0.35 + p * f; g.visible = p > 0.02; } };
}

/** Boat wake: a foam ribbon laid on the water behind the stern. It follows the path actually sailed, widens and fades with age. */
interface WakePt { x: number; z: number; rx: number; rz: number; age: number; a: number; d: number }
export class Wake {
  static LIFE = 6; N = 120; mesh: THREE.Mesh; pos: THREE.BufferAttribute; al: THREE.BufferAttribute; uvA: THREE.BufferAttribute; ageA: THREE.BufferAttribute;
  pts: WakePt[] = []; acc = 0; dist = 0;
  constructor(scene: THREE.Scene, public y: number) {
    const N = this.N, g = new THREE.BufferGeometry(), idx: number[] = [];
    this.pos = new THREE.BufferAttribute(new Float32Array(N * 6), 3); this.al = new THREE.BufferAttribute(new Float32Array(N * 2), 1); this.uvA = new THREE.BufferAttribute(new Float32Array(N * 4), 2); this.ageA = new THREE.BufferAttribute(new Float32Array(N * 2), 1);
    const nrm = new Float32Array(N * 6); for (let i = 0; i < N * 2; i++) nrm[i * 3 + 1] = 1;
    for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setAttribute('position', this.pos); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); g.setAttribute('uv', this.uvA); g.setAttribute('alpha', this.al); g.setAttribute('age', this.ageA); g.setIndex(idx);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const u = uv().x, arm = u.sub(0.5).abs().mul(2);
    const churn = smoothstep(float(0.36), float(0.66), mx_noise_float(vec2(u.mul(7), uv().y.mul(1.3))).mul(0.3).add(mx_noise_float(vec2(u.mul(19), uv().y.mul(3.7))).mul(0.2)).add(0.5).add(arm.mul(0.22)));
    m.colorNode = vec3(1.3, 1.2, 1.06);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const age = attribute('age', 'float') as any; // 0 at the stern -> 1 where the ribbon dies: the middle clears first, leaving the two arms of the V
    m.opacityNode = (attribute('alpha', 'float') as any).mul(churn).mul(float(1).sub(smoothstep(float(0.55), float(1), arm))).mul(mix(float(1), arm.pow(1.5), smoothstep(float(0.05), float(0.6), age))).mul(0.7);
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = -1; this.mesh.receiveShadow = true; scene.add(this.mesh);
  }
  /** x, z: stern position; strength 0..1 (0 while not on the water, which lets the ribbon fade out cleanly) */
  update(dt: number, x: number, z: number, yaw: number, strength: number, speed: number) {
    const P = this.pos.array as Float32Array, A = this.al.array as Float32Array, AG = this.ageA.array as Float32Array, U = this.uvA.array as Float32Array, rx = Math.cos(yaw), rz = -Math.sin(yaw);
    for (const p of this.pts) p.age += dt;
    while (this.pts.length && this.pts[this.pts.length - 1].age > Wake.LIFE) this.pts.pop();
    this.acc += dt; this.dist += Math.abs(speed) * dt;
    if (this.acc > Wake.LIFE / (this.N - 2)) { this.acc = 0; if (strength > 0 || this.pts.length) this.pts.unshift({ x, z, rx, rz, age: 0, a: strength, d: this.dist }); if (this.pts.length > this.N - 1) this.pts.pop(); }
    const put = (i: number, p: WakePt) => {
      const t = p.age / Wake.LIFE, hw = 0.55 + 4.2 * Math.pow(p.age, 0.75), a = p.a * Math.pow(1 - t, 1.6); AG[i * 2] = AG[i * 2 + 1] = t;
      P.set([p.x - p.rx * hw, this.y, p.z - p.rz * hw, p.x + p.rx * hw, this.y, p.z + p.rz * hw], i * 6); A[i * 2] = A[i * 2 + 1] = a; U.set([0, p.d, 1, p.d], i * 4);
    };
    const head: WakePt = { x, z, rx, rz, age: 0, a: strength, d: this.dist };
    put(0, head); let last = head;
    for (let i = 1; i < this.N; i++) { const p = this.pts[i - 1]; if (p) { put(i, p); last = p; } else { put(i, last); A[i * 2] = A[i * 2 + 1] = 0; } }
    this.pos.needsUpdate = this.al.needsUpdate = this.uvA.needsUpdate = this.ageA.needsUpdate = true;
  }
}
