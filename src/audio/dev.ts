// Test harness: live controls for listening by hand, and offline renders with measurements.
import type { PlayerState, GameEvent, Form } from '../core/contract';
import { createAudio, AudioEngine } from './index';

const audio = createAudio();
const SR = 44100;
const mkP = (): PlayerState => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, form: 'car', busy: false, alt: 0, grounded: true, onWater: false, onRoad: true, boosting: false });
const mkE = () => ({ throttle: 0, rebuild: 0, paused: false });

// ---------------------------------------------------------------- analysis
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
/** dominant frequency in 20..600 Hz and spectral centroid (20..8000 Hz) of a 4096 window starting at time t */
function spec(x: Float32Array, t: number): { dom: number; cen: number } {
  const N = 8192, s0 = Math.min(Math.floor(t * SR), x.length - N);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = x[s0 + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  fft(re, im);
  let best = 0, bi = 0, num = 0, den = 0;
  const mag = new Float64Array(N / 2); for (let k = 0; k < N / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
  for (let k = 1; k < N / 2; k++) {
    const f = k * SR / N;
    if (f >= 20 && f <= 8000) { num += f * mag[k]; den += mag[k]; }
    if (f >= 25 && f <= 400) { const h = mag[k] * mag[2 * k] * mag[3 * k] * mag[4 * k]; if (h > best) { best = h; bi = k; } } // harmonic product spectrum
  }
  return { dom: Math.round(bi * SR / N), cen: Math.round(den > 0 ? num / den : 0) };
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;
function stats(x: Float32Array, from = 0, to = x.length / SR) {
  const a = Math.floor(from * SR), b = Math.min(x.length, Math.floor(to * SR));
  let peak = 0, sq = 0, clip = 0, maxJump = 0, clicks = 0;
  const B = 441; // 10 ms blocks: a click is a step far bigger than the typical step in its own block, and bigger than 0.05
  let jr = 0, jn = 0, bj = 0, bstart = a; const clickT: number[] = [];
  for (let i = a; i < b; i++) {
    const v = x[i], av = Math.abs(v); if (av > peak) peak = av; if (av >= 1) clip++; sq += v * v;
    if (i > a) { const j = Math.abs(v - x[i - 1]); if (j > maxJump) maxJump = j; jr += j * j; jn++; if (j > bj) bj = j; }
    if (jn === B || i === b - 1) { const rms = Math.sqrt(jr / Math.max(1, jn)); if (bj > 0.05 && bj > 8 * rms) { clicks++; if (clickT.length < 12) clickT.push(r3(i / SR)); } jr = 0; jn = 0; bj = 0; bstart = i; }
  }
  void bstart;
  const n = Math.max(1, b - a);
  return { peak: r3(peak), rms: r3(Math.sqrt(sq / n)), clip, maxJump: r3(maxJump), clicks, clickT };
}
const dbfs = (v: number) => (v > 1e-6 ? Math.round(20 * Math.log10(v) * 10) / 10 : -120);

// ---------------------------------------------------------------- offline renderer
type Step = (t: number, p: PlayerState, e: ReturnType<typeof mkE>) => void;
interface Scn { trace?: 'car' | 'bike'; dur: number; step: Step; at?: { t: number; fn: (eng: AudioEngine) => void }[]; probes?: number[] }
async function run(s: Scn): Promise<{ x: Float32Array; ms: number; tr: number[][] }> {
  const tr: number[][] = [];
  const off = new OfflineAudioContext(1, Math.ceil(s.dur * SR), SR);
  const eng = new AudioEngine(off); const p = mkP(), e = mkE(); const dt = 1 / 60;
  const at = (s.at || []).slice().sort((a, b) => a.t - b.t); let ai = 0;
  const T0 = performance.now();
  for (let i = 0; i * dt < s.dur - dt; i++) {
    const t = i * dt;
    off.suspend(Math.max(t, 0.003)).then(() => {
      s.step(t, p, e);
      while (ai < at.length && at[ai].t <= t + 1e-6) at[ai++].fn(eng);
      eng.update(dt, p, e);
      if (s.trace && i % 15 === 0) { const d = eng.dbg(s.trace); tr.push([r3(t), r3(p.speed), d[0], Math.round(d[1])]); }
      off.resume();
    });
  }
  const buf = await off.startRendering();
  return { x: buf.getChannelData(0).slice(), ms: Math.round(performance.now() - T0), tr };
}
function setForm(p: PlayerState, f: Form) { p.form = f; }

const SCEN: Record<string, () => Scn> = {
  car: () => ({ trace: 'car', dur: 14, probes: [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 9, 12],
    step: (t, p, e) => { setForm(p, 'car'); p.speed = t < 8 ? 51 * t / 8 : 36; p.onRoad = t < 8; e.throttle = 1; } }),
  bike: () => ({ trace: 'bike', dur: 10, probes: [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 9],
    step: (t, p, e) => { setForm(p, 'bike'); p.speed = Math.min(57, 57 * t / 8); p.onRoad = true; e.throttle = 1; } }),
  carsteady: () => ({ dur: 4, step: (_t, p, e) => { setForm(p, 'car'); p.speed = 20; e.throttle = 0.5; } }),
  bikesteady: () => ({ dur: 4, step: (_t, p, e) => { setForm(p, 'bike'); p.speed = 20; e.throttle = 0.5; } }),
  bikelow: () => ({ dur: 3, step: (_t, p, e) => { setForm(p, 'bike'); p.speed = 3; e.throttle = 1; } }),
  bikeslow: () => ({ dur: 3, step: (t, p, e) => { setForm(p, 'bike'); p.speed = t * 3; e.throttle = 1; } }),
  boat: () => ({ dur: 10, probes: [0.5, 2, 4, 6, 8],
    step: (t, p, e) => { setForm(p, 'boat'); p.speed = Math.min(53, 53 * t / 6); p.onWater = true; p.onRoad = false; e.throttle = 1; } }),
  jet: () => ({ dur: 10, probes: [0.5, 2, 3.5, 4.5, 6, 9],
    step: (t, p, e) => { setForm(p, 'jet'); p.grounded = false; p.alt = Math.min(250, t * 40); p.boosting = t >= 4; p.speed = p.boosting ? Math.min(185, 105 + 80 * (t - 4) / 2) : Math.min(105, 20 + 25 * t); e.throttle = 1; } }),
  rebuild: () => ({ dur: 7, probes: [1.9, 3.0, 3.8],
    step: (t, p, e) => { const r = (t - 2) / 2.5; e.rebuild = r > 0 && r < 1 ? r : 0; p.busy = e.rebuild > 0; p.form = t < 3.25 ? 'car' : 'jet'; p.speed = 30; p.grounded = true; e.throttle = 0.5; } }),
  landing: () => ({ dur: 4, step: (t, p, e) => { setForm(p, 'car'); p.speed = 25; e.throttle = 0.4; p.grounded = t < 0.5 || t > 1.7; } }),
  splash: () => ({ dur: 4, step: (t, p, e) => { setForm(p, 'boat'); p.speed = 10; e.throttle = 0.4; p.grounded = t < 0.5 || t > 1.7; p.onWater = true; } }),
  idle: () => ({ dur: 4, probes: [1, 3], step: (t, p, e) => { setForm(p, 'car'); p.speed = 0; e.throttle = 0; } }),
  // pause at 1.5 s, stinger while paused at 2.0, unpause at 2.5
  pause: () => ({ dur: 4, step: (t, p, e) => { setForm(p, 'car'); p.speed = 40; e.throttle = 1; e.paused = t >= 1.5 && t < 2.5; },
    at: [{ t: 2.0, fn: (g) => g.event({ type: 'checkpoint', done: 1, total: 4 }) }, { t: 2.2, fn: (g) => g.ui('select') }] }),
  // does the engine mask a stinger? car flat out, checkpoint at 2 s
  mix: () => ({ dur: 4, step: (t, p, e) => { setForm(p, 'car'); p.speed = 51; e.throttle = 1; p.onRoad = false; },
    at: [{ t: 2.0, fn: (g) => g.event({ type: 'checkpoint', done: 1, total: 4 }) }] }),
};
const fakeMission = { id: 'm', kind: 'race', title: 't', brief: 'b', form: 'any', start: { x: 0, z: 0 }, length: 100, tier: 1, reward: { cash: 1, xp: 1 }, time: 0 } as const;
const fakeActive = { mission: fakeMission, elapsed: 1, left: 1, done: 1, total: 1, objective: '' } as never;
const EVENTS: Record<string, GameEvent> = {
  started: { type: 'started', mission: fakeMission as never },
  'checkpoint 1/4': { type: 'checkpoint', done: 1, total: 4 }, 'checkpoint 3/4': { type: 'checkpoint', done: 3, total: 4 },
  completed: { type: 'completed', active: fakeActive }, failed: { type: 'failed', active: fakeActive },
  discovered: { type: 'discovered', place: { id: 'p', kind: 'town', name: 'x', x: 0, z: 0, r: 1, yaw: 0 }, cash: 1, xp: 1 },
  'level-up': { type: 'level-up', level: 2 }, 'offer-near': { type: 'offer-near', mission: fakeMission as never },
};
const UIS = ['move', 'select', 'back', 'deny', 'buy'] as const;

async function oneShot(fn: (g: AudioEngine) => void, dur = 2.2) {
  const { x } = await run({ dur, step: (_t, _p, e) => { e.paused = true; }, at: [{ t: 0.1, fn }] });
  const s = stats(x, 0.05, dur);
  // length: last time a 10 ms window exceeds -50 dBFS
  let end = 0; for (let i = 0; i < x.length - 441; i += 441) { let q = 0; for (let k = 0; k < 441; k++) q += x[i + k] * x[i + k]; if (Math.sqrt(q / 441) > 0.00316) end = i / SR; }
  const sp = spec(x, 0.1);
  return { ...s, dBpeak: dbfs(s.peak), lenS: r3(end - 0.1), dom: sp.dom, cen: sp.cen };
}

async function render(name: string, opt?: { events?: boolean }) {
  void opt;
  if (name === 'events') { const o: Record<string, unknown> = {}; for (const k of Object.keys(EVENTS)) o[k] = await oneShot((g) => g.event(EVENTS[k])); return o; }
  if (name === 'ui') { const o: Record<string, unknown> = {}; for (const k of UIS) o[k] = await oneShot((g) => g.ui(k), 1); return o; }
  const mk = SCEN[name]; if (!mk) return { error: 'unknown scenario', have: Object.keys(SCEN).concat(['events', 'ui']) };
  const sc = mk(); const { x, ms, tr } = await run(sc);
  const out: Record<string, unknown> = { scenario: name, renderMs: ms, whole: stats(x), dBrms: dbfs(stats(x).rms) };
  if (sc.trace) out.trace = tr.map((r) => r.join('/')).join(' ');
  if (sc.probes) out.probes = sc.probes.map((t) => { const s = spec(x, t), st = stats(x, t, t + 0.1); return { t, dom: s.dom, cen: s.cen, rms: st.rms }; });
  if (name === 'pause') {
    const w = (a: number, b: number) => stats(x, a, b).rms;
    out.rmsWindows = { before_1_4_1_5: w(1.4, 1.5), '1.5_1.6': w(1.5, 1.6), '1.6_1.75': w(1.6, 1.75), '1.75_2.0': w(1.75, 2.0), stinger_2_0_2_2: w(2.0, 2.2), ui_2_2_2_4: w(2.2, 2.4), after_unpause_3_0_3_5: w(3.0, 3.5) };
  }
  if (name === 'mix') {
    // crude: same scenario without the stinger gives engine-only level in the stinger window
    const sc2 = mk(); sc2.at = []; const r2 = await run(sc2);
    const win = stats(x, 2.0, 2.3).rms, eng = stats(r2.x, 2.0, 2.3).rms;
    out.engineOnlyRms = eng; out.withStingerRms = win; out.stingerOverEngineDb = dbfs(Math.sqrt(Math.max(1e-12, win * win - eng * eng))) - dbfs(eng);
  }
  if (name === 'rebuild') { out.rebuildWindowRms = stats(x, 2, 4.5).rms; out.quietBefore = stats(x, 1.5, 1.9).rms; }
  return out;
}

async function bench() {
  // Offline time is frozen, so events would pile up at one timestamp (not what a running context does).
  // Fresh engine every 300 calls (about 5 s of game time at 60 fps); only the update() loops are timed.
  const N = 100000, CH = 300; const p = mkP(), e = mkE(); p.speed = 30; e.throttle = 0.7;
  const run1 = (dt: number) => {
    let total = 0, n = 0;
    while (n < N) {
      const eng = new AudioEngine(new OfflineAudioContext(1, 128, SR));
      const t0 = performance.now();
      for (let i = 0; i < CH; i++) { p.speed = 30 + (i & 15); eng.update(dt, p, e); }
      total += performance.now() - t0; n += CH;
    }
    return total / n * 1000;
  };
  return { calls: N, avgMicrosAt60fps: r3(run1(1 / 60)), avgMicrosEveryCallWrites: r3(run1(1 / 30)) };
}

// ---------------------------------------------------------------- live state and page
const live = { p: mkP(), e: mkE(), rb: 0, rbFrom: 'car' as Form, rbTo: 'car' as Form, running: false };
function startRebuild(to: Form) { live.rbFrom = live.p.form; live.rbTo = to; live.rb = 0.0001; }
const M = {
  ready: true, audio, render, bench,
  set(o: Record<string, unknown>) {
    if (o.resume) audio.resume();
    if (o.state) Object.assign(live.p, o.state);
    if (o.extra) Object.assign(live.e, o.extra);
    if (typeof o.rebuildTo === 'string') startRebuild(o.rebuildTo as Form);
    if (o.event) audio.event(EVENTS[o.event as string]);
    if (o.ui) audio.ui(o.ui as 'move');
    if (typeof o.enabled === 'boolean') audio.setEnabled(o.enabled);
    sync();
  },
};
(window as unknown as { __m: unknown }).__m = M;

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (live.rb > 0) {
    live.rb += dt / 2.5; live.e.rebuild = live.rb < 1 ? live.rb : 0; live.p.busy = live.rb < 1;
    if (live.rb >= 0.5) live.p.form = live.rbTo;
    if (live.rb >= 1) live.rb = 0;
  }
  audio.update(dt, live.p, live.e);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const q = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
function sync() { const s = q('state'); if (s) s.textContent = `form ${live.p.form}  speed ${live.p.speed.toFixed(0)}  alt ${live.p.alt.toFixed(0)}  throttle ${live.e.throttle.toFixed(2)}  boost ${live.p.boosting}  road ${live.p.onRoad}  water ${live.p.onWater}  paused ${live.e.paused}`; }
function wire() {
  const bar = q('buttons'); if (!bar) return;
  const btn = (label: string, fn: () => void) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { audio.resume(); fn(); sync(); }; bar.appendChild(b); };
  btn('Resume audio', () => audio.resume());
  btn('Sound on', () => audio.setEnabled(true)); btn('Sound off', () => audio.setEnabled(false));
  for (const f of ['car', 'bike', 'boat', 'jet'] as Form[]) btn('Form: ' + f, () => { live.p.form = f; live.p.onWater = f === 'boat'; live.p.grounded = f !== 'jet'; live.p.alt = f === 'jet' ? 150 : 0; });
  for (const f of ['car', 'bike', 'boat', 'jet'] as Form[]) btn('Rebuild to ' + f, () => startRebuild(f));
  btn('Boost on/off', () => { live.p.boosting = !live.p.boosting; });
  btn('Off road on/off', () => { live.p.onRoad = !live.p.onRoad; });
  btn('Pause on/off', () => { live.e.paused = !live.e.paused; });
  btn('Land (airborne 1s then ground)', () => { live.p.grounded = false; setTimeout(() => { live.p.grounded = true; }, 1000); });
  for (const k of Object.keys(EVENTS)) btn('Event: ' + k, () => audio.event(EVENTS[k]));
  for (const k of UIS) btn('UI: ' + k, () => audio.ui(k));
  const sl = (id: string, fn: (v: number) => void) => { const el = q<HTMLInputElement>(id); if (el) el.oninput = () => { fn(+el.value); sync(); }; };
  sl('speed', (v) => { live.p.speed = v; }); sl('throttle', (v) => { live.e.throttle = v; }); sl('alt', (v) => { live.p.alt = v; });
}
wire(); sync();
