// One small tiling noise texture, made in code at start-up (about 5 ms): four independent channels the ground, water and
// sky shaders read at a few scales instead of evaluating noise per pixel. Mipmapped, so far-away detail averages out
// to a neutral 0.5 by itself.
//   r  smooth fbm, 4 cells per tile        (patches, macro tone)
//   g  fbm, 8 cells, 5 octaves             (grain, medium detail)
//   b  cellular: 1 - distance to the nearest of 12 x 12 jittered points (pebbles, crazing, clumps)
//   a  fbm, 32 cells, 2 octaves            (speckle)
import * as THREE from 'three/webgpu';

const N = 256;

function hash(i: number, j: number, s: number) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** periodic value noise, `p` cells per tile, at texel (x, y) */
function vnoise(x: number, y: number, p: number, s: number) {
  const fx = (x / N) * p, fy = (y / N) * p, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v), i1 = (i + 1) % p, j1 = (j + 1) % p;
  const a = hash(i % p, j % p, s), b = hash(i1, j % p, s), c = hash(i % p, j1, s), d = hash(i1, j1, s);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}
function fbm(x: number, y: number, p: number, oct: number, s: number) {
  let v = 0, amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++) { v += vnoise(x, y, p << o, s + o * 17) * amp; tot += amp; amp *= 0.5; }
  return v / tot;
}

let cached: THREE.DataTexture | null = null;
export function groundNoiseTexture() {
  if (cached) return cached;
  const data = new Uint8Array(N * N * 4), raw = new Float32Array(N * N * 4);
  const C = 12, pts: number[] = [];
  for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) pts.push((i + 0.15 + hash(i, j, 91) * 0.7) / C * N, (j + 0.15 + hash(i, j, 92) * 0.7) / C * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const o = (y * N + x) * 4;
    raw[o] = fbm(x, y, 4, 4, 1);
    raw[o + 1] = fbm(x, y, 8, 5, 2);
    // cellular, periodic: look at the 3 x 3 cells round this one
    const ci = Math.floor(x / N * C), cj = Math.floor(y / N * C); let best = 1e9;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = (ci + di + C) % C, jj = (cj + dj + C) % C, ox = (ci + di - ii) / C * N, oy = (cj + dj - jj) / C * N;
      const k = (jj * C + ii) * 2, dx = pts[k] + ox - x, dy = pts[k + 1] + oy - y;
      best = Math.min(best, dx * dx + dy * dy);
    }
    raw[o + 2] = 1 - Math.min(1, Math.sqrt(best) / (N / C) * 0.9);
    raw[o + 3] = fbm(x, y, 32, 2, 3);
  }
  // stretch each channel to fill 0..1 round a mean of 0.5, so 0.5 is neutral everywhere (and in the far mips)
  for (let c = 0; c < 4; c++) {
    let mean = 0, dev = 0;
    for (let k = c; k < raw.length; k += 4) mean += raw[k];
    mean /= N * N;
    for (let k = c; k < raw.length; k += 4) dev += (raw[k] - mean) ** 2;
    dev = Math.sqrt(dev / (N * N)) || 1;
    for (let k = c; k < raw.length; k += 4) data[k] = Math.max(0, Math.min(255, Math.round((0.5 + (raw[k] - mean) / dev * 0.19) * 255)));
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.anisotropy = 4; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  cached = t;
  return t;
}
