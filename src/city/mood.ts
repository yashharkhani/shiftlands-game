// Time of day: the city goes round overcast night -> dawn -> overcast day -> dusk -> night while you play (one round
// takes CYCLE seconds). Each mood is a preset of sky colours, the light from the sun (or the moon behind the clouds), the
// sky fill, how overcast it is, how bright the windows, lamps and signs are, and the exposure; the presets are blended.
// All of it lives in uniforms (the sky, fog, ground and facades read them) plus the three.js lights.
// ?time=night | dusk | day pins one; ?cycle=600 sets the length of a round in seconds.
// The weather goes round on its own clock: dry for some minutes, the cloud thickens, it rains a few minutes, it clears,
// and the roads take a couple of minutes to dry. Rain dims the sun, greys the sky and thickens the haze; the lamps
// come on early under it. ?weather=rain | clear pins it.
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';

export interface Mood {
  sunEl: number; sunAz: number; sun: number[]; sunI: number;
  hemiSky: number[]; hemiGround: number[]; hemiI: number;
  zenith: number[]; high: number[]; cool: number[]; warm: number[]; city: number[]; disc: number;
  cloudLit: number[]; cloudBase: number[]; cover: number;
  aerial: number[]; aerialSun: number[]; fog: number;
  /** windows, lamps, signs: 0 (off) .. 1 (night) */ lights: number; exposure: number; env: number;
}
const NIGHT: Mood = {
  sunEl: 58, sunAz: 205, sun: [0.55, 0.64, 0.9], sunI: 0.55,
  hemiSky: [0.2, 0.24, 0.36], hemiGround: [0.09, 0.07, 0.06], hemiI: 1.0,
  zenith: [0.01, 0.013, 0.026], high: [0.022, 0.028, 0.055], cool: [0.07, 0.068, 0.1], warm: [0.07, 0.068, 0.1], city: [0.42, 0.24, 0.12], disc: 0,
  cloudLit: [0.11, 0.085, 0.08], cloudBase: [0.035, 0.035, 0.05], cover: 0.85,
  aerial: [0.05, 0.05, 0.08], aerialSun: [0.06, 0.055, 0.07], fog: 1.15,
  lights: 1, exposure: 0.95, env: 1.4,
};
const DUSK: Mood = {
  sunEl: 3.5, sunAz: 74, sun: [1, 0.6, 0.36], sunI: 2.6,
  hemiSky: [0.37, 0.43, 0.66], hemiGround: [0.16, 0.14, 0.13], hemiI: 1.25,
  zenith: [0.035, 0.06, 0.2], high: [0.14, 0.2, 0.46], cool: [0.5, 0.46, 0.72], warm: [1.9, 0.78, 0.34], city: [0.9, 0.55, 0.32], disc: 1,
  cloudLit: [1.6, 0.62, 0.42], cloudBase: [0.16, 0.15, 0.26], cover: 0.5,
  aerial: [0.16, 0.16, 0.3], aerialSun: [0.75, 0.42, 0.3], fog: 1,
  lights: 0.85, exposure: 0.48, env: 0.8,
};
const DAY: Mood = {
  sunEl: 38, sunAz: 140, sun: [1, 0.95, 0.88], sunI: 2.4,
  hemiSky: [0.72, 0.78, 0.9], hemiGround: [0.36, 0.33, 0.3], hemiI: 1.35,
  zenith: [0.3, 0.38, 0.52], high: [0.52, 0.58, 0.68], cool: [0.74, 0.76, 0.8], warm: [0.86, 0.83, 0.78], city: [0, 0, 0], disc: 0.35,
  cloudLit: [1.15, 1.15, 1.17], cloudBase: [0.58, 0.61, 0.68], cover: 0.62,
  aerial: [0.58, 0.63, 0.72], aerialSun: [0.8, 0.78, 0.74], fog: 0.85,
  lights: 0.1, exposure: 0.42, env: 0.9,
};
/** the round: [start of the stretch (0..1), mood at its start] in order; between stretches the moods blend */
const ROUND: Array<[number, Mood]> = [[0, NIGHT], [0.3, NIGHT], [0.38, DAY], [0.62, DAY], [0.7, DUSK], [0.8, DUSK], [0.88, NIGHT], [1, NIGHT]];

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
function blend(a: Mood, b: Mood, k: number, out: Mood) {
  for (const key of Object.keys(a) as (keyof Mood)[]) {
    const va = a[key], vb = b[key];
    if (Array.isArray(va)) { const o = (out[key] as number[]); for (let i = 0; i < 3; i++) o[i] = lerp(va[i], (vb as number[])[i], k); }
    else (out as unknown as Record<string, number>)[key] = lerp(va as number, vb as number, k);
  }
  // the sun's direction: go the short way round in azimuth
  let da = b.sunAz - a.sunAz; if (da > 180) da -= 360; if (da < -180) da += 360; out.sunAz = a.sunAz + da * k;
  return out;
}

export function createMood() {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const pin = q.get('time'), CYCLE = +(q.get('cycle') ?? 1080);
  const cur: Mood = JSON.parse(JSON.stringify(DUSK));
  const col = () => uniform(new THREE.Color());
  const U = {
    sunDir: uniform(new THREE.Vector3(0, 1, 0)), zenith: col(), high: col(), cool: col(), warm: col(), city: col(), disc: uniform(1),
    cloudLit: col(), cloudBase: col(), cover: uniform(0.5), aerial: col(), aerialSun: col(), lights: uniform(1), fog: uniform(1),
    /** how wet the ground is, 0..1 (the ground and the facades read it) */ wet: uniform(0),
  };
  const wpin = q.get('weather');
  /** the weather: rain 0..1 now, how wet the ground is (it dries more slowly than the rain stops), its own clock */
  const weather = { rain: wpin === 'rain' ? 1 : 0, wet: wpin === 'rain' ? 1 : 0, t: 140 + Math.random() * 120 };
  /** where in the weather's round (seconds): dry 0..DRY, cloud building, rain, clearing; then again */
  const DRY = 360, BUILD = 50, RAIN = 200, CLEAR = 50, WR = DRY + BUILD + RAIN + CLEAR;
  function rainAt(t: number) { t %= WR; return t < DRY ? 0 : t < DRY + BUILD ? (t - DRY) / BUILD : t < DRY + BUILD + RAIN ? 1 : t < WR ? 1 - (t - DRY - BUILD - RAIN) / CLEAR : 0; }
  /** the rain laid over the time of day's mood */
  function wetMood(w: number) {
    if (w <= 0) return;
    const m = cur, k = w;
    m.cover = lerp(m.cover, 0.97, k); m.sunI *= 1 - 0.7 * k; m.hemiI *= 1 - 0.25 * k; m.disc *= 1 - k; m.fog *= 1 + 0.9 * k;
    for (const key of ['zenith', 'high', 'cool', 'warm'] as const) { const v = m[key], g = (v[0] + v[1] + v[2]) / 3 * 0.7; for (let i = 0; i < 3; i++) v[i] = lerp(v[i], g, k * 0.8); }
    for (let i = 0; i < 3; i++) { m.cloudLit[i] *= 1 - 0.55 * k; m.cloudBase[i] = lerp(m.cloudBase[i], (m.cloudBase[0] + m.cloudBase[1] + m.cloudBase[2]) / 3 * 0.8, k); m.aerial[i] = lerp(m.aerial[i], (m.aerial[0] + m.aerial[1] + m.aerial[2]) / 3, k * 0.7); }
    m.lights = Math.max(m.lights, 0.45 * k); m.exposure *= 1 + 0.15 * k;
  }
  const sunDir = new THREE.Vector3();
  // where in the round we start: a little after dusk, so the first minutes are the lit-up evening
  let t = pin === 'night' ? 0.15 : pin === 'day' ? 0.5 : pin === 'dusk' ? 0.75 : 0.83;
  let bakedAt = -1, bakedW = 0;
  function at(t: number) {
    let i = 0; while (i < ROUND.length - 2 && t >= ROUND[i + 1][0]) i++;
    const [t0, a] = ROUND[i], [t1, b] = ROUND[i + 1], k = t1 > t0 ? (t - t0) / (t1 - t0) : 0, s = k * k * (3 - 2 * k);
    return blend(a, b, s, cur);
  }
  function apply() {
    const m = cur;
    sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - m.sunEl), THREE.MathUtils.degToRad(m.sunAz));
    U.sunDir.value.copy(sunDir);
    const set = (u: ReturnType<typeof col>, v: number[]) => u.value.setRGB(v[0], v[1], v[2]); // linear values
    set(U.zenith, m.zenith); set(U.high, m.high); set(U.cool, m.cool); set(U.warm, m.warm); set(U.city, m.city);
    set(U.cloudLit, m.cloudLit); set(U.cloudBase, m.cloudBase); set(U.aerial, m.aerial); set(U.aerialSun, m.aerialSun);
    U.disc.value = m.disc; U.cover.value = m.cover; U.lights.value = m.lights; U.fog.value = m.fog; U.wet.value = weather.wet;
  }
  at(t); wetMood(weather.rain); apply();
  return {
    U, cur, sunDir, weather,
    /** advance the clock; true when the sky has changed enough that the environment map should be baked again */
    step(dt: number) {
      if (!pin) t = (t + dt / CYCLE) % 1;
      if (!wpin) { weather.t += dt; weather.rain = rainAt(weather.t); }
      weather.wet = weather.rain > weather.wet ? Math.min(weather.rain, weather.wet + dt / 20) : Math.max(weather.rain, weather.wet - dt / 120); // (wet in 20 s, dry in two minutes)
      at(t); wetMood(weather.rain); apply();
      if (bakedAt < 0 || (Math.abs(t - bakedAt) > 0.015 && !pin) || Math.abs(weather.rain - bakedW) > 0.12) { bakedAt = t; bakedW = weather.rain; return true; }
      return false;
    },
    get t() { return t; }, set t(v: number) { t = ((v % 1) + 1) % 1; at(t); apply(); bakedAt = -1; },
    pinned: !!pin,
  };
}
export type MoodClock = ReturnType<typeof createMood>;
