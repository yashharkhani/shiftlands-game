// The whole synthesiser. It only needs a BaseAudioContext, so the same graph runs live (AudioContext) and in
// tests (OfflineAudioContext). update() allocates nothing: every node is created in the constructor, and
// parameter writes happen at ~30 Hz through setTargetAtTime (no steps, so no clicks).
import type { PlayerState, GameEvent, Form } from '../core/contract';

export interface Extra { throttle: number; rebuild: number; paused: boolean }
const cl = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const WRITE_DT = 1 / 30;

// D major pentatonic (Hz): everything musical sits in this key
const D4 = 293.66, A4 = 440, FS4 = 369.99;
const D5 = 587.33, E5 = 659.25, FS5 = 739.99, A5 = 880, B5 = 987.77, D6 = 1174.66, E6 = 1318.5, FS6 = 1479.98, A6 = 1760;
const SCALE = [D5, E5, FS5, A5, B5, D6, E6];

interface Noises { white: AudioBuffer; pink: AudioBuffer }
function makeNoises(ctx: BaseAudioContext): Noises {
  const n = Math.floor(ctx.sampleRate * 3);
  const white = ctx.createBuffer(1, n, ctx.sampleRate), pink = ctx.createBuffer(1, n, ctx.sampleRate);
  const w = white.getChannelData(0), p = pink.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, s = 12345;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0; const x = (s / 4294967296) * 2 - 1; w[i] = x * 0.7;
    b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.969 * b2 + x * 0.153852;
    b3 = 0.8665 * b3 + x * 0.3104856; b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898;
    p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11; b6 = x * 0.115926;
  }
  return { white, pink };
}
function loopSrc(ctx: BaseAudioContext, buf: AudioBuffer): AudioBufferSourceNode {
  const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * buf.duration); return s;
}
function bq(ctx: BaseAudioContext, type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode {
  const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b;
}
function gn(ctx: BaseAudioContext, v: number): GainNode { const g = ctx.createGain(); g.gain.value = v; return g; }
function osc(ctx: BaseAudioContext, type: OscillatorType, f: number): OscillatorNode {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.start(); return o;
}

// ---------------------------------------------------------------- piston engines (car and bike)
interface PistonCfg {
  gears: number[]; /** speed range of the last gear above the final bound */ topSpan: number;
  f0: number; f1: number; lpLo: number; lpHi: number; rev: number; base: number; sqMix: number; q: number;
  tyre: number; tyreF: number;
}
class Piston {
  out: GainNode; rpm = 0.2; gear = 0;
  private o1: OscillatorNode; private o2: OscillatorNode; private o3: OscillatorNode;
  private lp: BiquadFilterNode; private body: GainNode; private ig: GainNode; private ifl: BiquadFilterNode;
  private tg: GainNode; private tf: BiquadFilterNode; private gg: GainNode; private gf: BiquadFilterNode;
  constructor(ctx: BaseAudioContext, dest: AudioNode, nz: Noises, private c: PistonCfg) {
    this.out = gn(ctx, 0); this.out.connect(dest);
    this.lp = bq(ctx, 'lowpass', 400, c.q); this.body = gn(ctx, 0.1);
    this.o1 = osc(ctx, 'sawtooth', 60); this.o2 = osc(ctx, 'sawtooth', 60.4); this.o3 = osc(ctx, 'square', 30);
    const g2 = gn(ctx, 0.7), g3 = gn(ctx, c.sqMix);
    this.o1.connect(this.lp); this.o2.connect(g2).connect(this.lp); this.o3.connect(g3).connect(this.lp);
    this.lp.connect(this.body).connect(this.out);
    this.ifl = bq(ctx, 'bandpass', 900, 0.9); this.ig = gn(ctx, 0);
    loopSrc(ctx, nz.white).connect(this.ifl).connect(this.ig).connect(this.out);
    this.tf = bq(ctx, 'bandpass', c.tyreF, 0.8); this.tg = gn(ctx, 0);
    loopSrc(ctx, nz.pink).connect(this.tf).connect(this.tg).connect(this.out);
    this.gf = bq(ctx, 'bandpass', 2200, 0.45); this.gg = gn(ctx, 0);
    loopSrc(ctx, nz.white).connect(this.gf).connect(this.gg).connect(this.out);
  }
  /** commanded fundamental in Hz (for tests) */ freq() { return this.c.f0 + this.rpm * (this.c.f1 - this.c.f0); }
  update(t: number, dt: number, sp: number, thr: number, onRoad: boolean, grounded: boolean) {
    const g = this.c.gears; let i = 0;
    while (i < g.length && sp > g[i]) i++;
    const lo = i === 0 ? 0 : g[i - 1], hi = i < g.length ? g[i] : lo + this.c.topSpan;
    const frac = cl((sp - lo) / (hi - lo), 0, 1);
    const start = i === 0 ? 0.12 : 0.42;
    this.gear = i;
    const target = (start + (1 - start) * frac) * (0.88 + 0.12 * thr) + 0.04 * thr * (i === 0 ? 1 : 0);
    const k = this.c.rev * (target < this.rpm ? 1.6 : 1);
    this.rpm += (target - this.rpm) * Math.min(1, dt * k);
    const f = this.c.f0 + this.rpm * (this.c.f1 - this.c.f0);
    this.o1.frequency.setTargetAtTime(f, t, 0.03);
    this.o2.frequency.setTargetAtTime(f * 1.006, t, 0.03);
    this.o3.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    this.lp.frequency.setTargetAtTime(this.c.lpLo + (this.c.lpHi - this.c.lpLo) * (0.2 * this.rpm + 0.8 * thr), t, 0.05);
    this.body.gain.setTargetAtTime(this.c.base * (0.55 + 0.35 * thr + 0.1 * this.rpm), t, 0.05);
    this.ifl.frequency.setTargetAtTime(700 + this.rpm * 1100, t, 0.06);
    this.ig.gain.setTargetAtTime(0.035 * thr * (0.4 + this.rpm), t, 0.06);
    const roll = grounded ? Math.pow(cl(sp / 40, 0, 1), 1.2) : 0;
    this.tf.frequency.setTargetAtTime(this.c.tyreF + sp * 9, t, 0.1);
    this.tg.gain.setTargetAtTime(this.c.tyre * roll * (onRoad ? 1 : 0.4), t, 0.1);
    this.gg.gain.setTargetAtTime(onRoad ? 0 : this.c.tyre * 1.5 * (grounded ? cl(sp / 25, 0, 1) : 0), t, 0.1);
    this.gf.frequency.setTargetAtTime(1600 + sp * 20, t, 0.1);
  }
}

// ---------------------------------------------------------------- the engine
export class AudioEngine {
  readonly ctx: BaseAudioContext;
  private master: GainNode; private duck: GainNode;
  private engineBus: GainNode; private worldBus: GainNode; private uiBus: GainNode; private stingBus: GainNode;
  private nz: Noises;
  private car: Piston; private bike: Piston;
  // boat
  private boatOut: GainNode; private boatO1: OscillatorNode; private boatO2: OscillatorNode; private boatLp: BiquadFilterNode;
  private boatBody: GainNode; private boatBurF: BiquadFilterNode; private boatBurG: GainNode; private washF: BiquadFilterNode; private washG: GainNode;
  // jet
  private jetOut: GainNode; private whine: OscillatorNode[] = []; private whineG: GainNode; private roarLp: BiquadFilterNode; private roarG: GainNode;
  private jwF: BiquadFilterNode; private jwG: GainNode;
  // ambience
  private ambF: BiquadFilterNode; private ambG: GainNode;
  // rebuild
  private rbO1: OscillatorNode; private rbO2: OscillatorNode; private rbBp: BiquadFilterNode; private rbG: GainNode; private rbG2: GainNode;

  private fade = [0, 0, 0, 0]; // car, bike, boat, jet
  private acc = 0; private boostAmt = 0; private airT = 0;
  private prevGrounded = true; private prevBoost = false; private prevRebuild = 0; private rbStage = 0; private thumped = false;
  private prevPaused = false; private enabled = true;

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx; const nz = (this.nz = makeNoises(ctx));
    const t = ctx.currentTime;
    // master chain: buses -> (duck for engine and world) -> compressor -> master -> soft clip -> out
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 14; comp.ratio.value = 3; comp.attack.value = 0.03; comp.release.value = 0.3;
    this.master = gn(ctx, 0);
    const shaper = ctx.createWaveShaper(); const curve = new Float32Array(2049);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / 1024) - 1) * 1.0);
    shaper.curve = curve;
    comp.connect(this.master).connect(shaper).connect(ctx.destination);
    this.duck = gn(ctx, 1); this.duck.connect(comp);
    this.engineBus = gn(ctx, 0.3); this.engineBus.connect(this.duck);
    this.worldBus = gn(ctx, 0.6); this.worldBus.connect(this.duck);
    this.uiBus = gn(ctx, 0.8); this.uiBus.connect(comp);
    this.stingBus = gn(ctx, 1.5); this.stingBus.connect(comp);
    this.master.gain.setTargetAtTime(0.85, t, 0.05);

    this.car = new Piston(ctx, this.engineBus, nz, {
      gears: [9, 18, 27, 36, 45], topSpan: 18, f0: 34, f1: 118, lpLo: 260, lpHi: 1900, rev: 7, base: 0.34, sqMix: 0.6, q: 0.9, tyre: 0.1, tyreF: 500,
    });
    this.bike = new Piston(ctx, this.engineBus, nz, {
      gears: [8, 16, 24, 33, 42, 51], topSpan: 18, f0: 62, f1: 235, lpLo: 700, lpHi: 3600, rev: 14, base: 0.26, sqMix: 0.25, q: 1.4, tyre: 0.07, tyreF: 800,
    });

    // boat: slow outboard, amplitude wobble, burble, wash
    this.boatOut = gn(ctx, 0); this.boatOut.connect(this.engineBus);
    this.boatO1 = osc(ctx, 'sawtooth', 32); this.boatO2 = osc(ctx, 'square', 48);
    this.boatLp = bq(ctx, 'lowpass', 300, 0.9); this.boatBody = gn(ctx, 0.2);
    const bg2 = gn(ctx, 0.35); this.boatO1.connect(this.boatLp); this.boatO2.connect(bg2).connect(this.boatLp);
    this.boatLp.connect(this.boatBody).connect(this.boatOut);
    const wob = osc(ctx, 'sine', 5.5), wobG = gn(ctx, 0.07); wob.connect(wobG).connect(this.boatBody.gain);
    this.boatBurF = bq(ctx, 'bandpass', 190, 2); this.boatBurG = gn(ctx, 0.12);
    loopSrc(ctx, nz.pink).connect(this.boatBurF).connect(this.boatBurG).connect(this.boatOut);
    const wob2 = osc(ctx, 'sine', 2.3), wob2G = gn(ctx, 60); wob2.connect(wob2G).connect(this.boatBurF.frequency);
    this.washF = bq(ctx, 'bandpass', 900, 0.6); this.washG = gn(ctx, 0);
    loopSrc(ctx, nz.white).connect(this.washF).connect(this.washG).connect(this.boatOut);

    // jet: quiet whine cluster, big noise roar, wind
    this.jetOut = gn(ctx, 0); this.jetOut.connect(this.engineBus);
    this.whineG = gn(ctx, 0.02);
    for (const m of [1, 1.51, 2.07]) { const o = osc(ctx, 'sine', 900 * m); this.whine.push(o); o.connect(this.whineG); }
    this.whineG.connect(this.jetOut);
    this.roarLp = bq(ctx, 'lowpass', 600, 0.5); this.roarG = gn(ctx, 0.05);
    loopSrc(ctx, nz.pink).connect(this.roarLp).connect(this.roarG).connect(this.jetOut);
    this.jwF = bq(ctx, 'highpass', 900, 0.5); this.jwG = gn(ctx, 0);
    loopSrc(ctx, nz.white).connect(this.jwF).connect(this.jwG).connect(this.jetOut);

    // ambience bed
    this.ambF = bq(ctx, 'bandpass', 500, 0.35); this.ambG = gn(ctx, 0.003);
    loopSrc(ctx, nz.pink).connect(this.ambF).connect(this.ambG).connect(this.worldBus);

    // rebuild servo
    this.rbO1 = osc(ctx, 'sawtooth', 200); this.rbO2 = osc(ctx, 'sine', 400);
    this.rbBp = bq(ctx, 'bandpass', 600, 3); this.rbG = gn(ctx, 0); this.rbG2 = gn(ctx, 0);
    const fl = osc(ctx, 'sine', 13), flG = gn(ctx, 25); fl.connect(flG).connect(this.rbO1.frequency);
    this.rbO1.connect(this.rbBp).connect(this.rbG).connect(this.worldBus);
    this.rbO2.connect(this.rbG2).connect(this.worldBus);
  }

  // the police siren: a wail (a slow sweep up and down), made the first time the police come
  private sirenG: GainNode | null = null;
  siren(g: number) {
    if (!this.sirenG) {
      if (g <= 0.001) return;
      const ctx = this.ctx, o1 = osc(ctx, 'sawtooth', 1000), o2 = osc(ctx, 'triangle', 1000);
      const lp = bq(ctx, 'lowpass', 2600, 0.7), bp = bq(ctx, 'peaking', 1300, 1.2); bp.gain.value = 6;
      const lfo = osc(ctx, 'sine', 0.27), sweep = gn(ctx, 380); lfo.connect(sweep); sweep.connect(o1.frequency); sweep.connect(o2.frequency);
      const mix1 = gn(ctx, 0.35); o1.connect(mix1).connect(lp); o2.connect(lp);
      this.sirenG = gn(ctx, 0); lp.connect(bp).connect(this.sirenG).connect(this.worldBus);
    }
    this.sirenG.gain.setTargetAtTime(this.enabled ? Math.min(1, g) ** 2 * 0.2 : 0, this.ctx.currentTime, 0.12);
  }

  /** debug: [gear, fundamental Hz] of the piston voice for a form */
  dbg(f: 'car' | 'bike'): [number, number] { const v = f === 'car' ? this.car : this.bike; return [v.gear, v.freq()]; }
  setEnabled(on: boolean) {
    this.enabled = on;
    this.master.gain.setTargetAtTime(on ? 0.85 : 0, this.ctx.currentTime, 0.05);
  }

  // ------------------------------------------------------------ continuous
  update(dt: number, p: PlayerState, ex: Extra) {
    if (!this.enabled) return;
    // events that must not be missed run every call; parameter writes run at ~30 Hz
    if (!p.grounded) this.airT += dt;
    else if (!this.prevGrounded) {
      if (this.airT > 0.3) this.landing(p.onWater, cl(this.airT / 1.5, 0.25, 1));
      this.airT = 0;
    }
    this.prevGrounded = p.grounded;
    if (p.boosting && !this.prevBoost) this.boostPush();
    this.prevBoost = p.boosting;
    const rb = ex.rebuild;
    if (rb > 0) {
      if (this.prevRebuild <= 0) this.rbStage = 0;
      while (this.rbStage < 6 && rb >= 0.12 + this.rbStage * 0.13) { this.tick(this.rbStage); this.rbStage++; }
      if (rb >= 0.94 && !this.thumped) { this.thump(); this.thumped = true; }
    } else {
      if (this.prevRebuild > 0.5 && !this.thumped) this.thump();
      this.thumped = false;
    }
    this.prevRebuild = rb;

    this.acc += dt;
    if (this.acc < WRITE_DT) return;
    const d = this.acc; this.acc = 0;
    const t = this.ctx.currentTime;

    if (ex.paused !== this.prevPaused) { this.prevPaused = ex.paused; }
    this.duck.gain.setTargetAtTime(ex.paused ? 0 : 1, t, 0.04);

    const sp = Math.abs(p.speed), thr = cl(ex.throttle, 0, 1);
    const f = p.form === 'car' ? 0 : p.form === 'bike' ? 1 : p.form === 'boat' ? 2 : 3;
    const rbDuck = rb > 0 ? 1 - 0.75 * Math.sin(Math.PI * cl(rb, 0, 1)) : 1;
    for (let i = 0; i < 4; i++) {
      const tg = i === f ? rbDuck : 0;
      this.fade[i] += (tg - this.fade[i]) * Math.min(1, d * 7);
    }
    const sp01 = cl(sp / 80, 0, 1);

    if (this.fade[0] > 0.003 || f === 0) { this.car.update(t, d, sp, thr, p.onRoad, p.grounded); this.car.out.gain.setTargetAtTime(f === 0 ? rbDuck : 0, t, 0.08); }
    if (this.fade[1] > 0.003 || f === 1) { this.bike.update(t, d, sp, thr, p.onRoad, p.grounded); this.bike.out.gain.setTargetAtTime(f === 1 ? rbDuck : 0, t, 0.08); }
    if (this.fade[2] > 0.003 || f === 2) {
      const s01 = cl(sp / 55, 0, 1);
      this.boatOut.gain.setTargetAtTime(f === 2 ? rbDuck : 0, t, 0.08);
      const fr = 26 + 22 * s01 + 10 * thr;
      this.boatO1.frequency.setTargetAtTime(fr, t, 0.06); this.boatO2.frequency.setTargetAtTime(fr * 1.5, t, 0.06);
      this.boatLp.frequency.setTargetAtTime(240 + 700 * thr + 300 * s01, t, 0.08);
      this.boatBody.gain.setTargetAtTime(0.2 + 0.12 * thr, t, 0.08);
      this.boatBurG.gain.setTargetAtTime(0.06 + 0.1 * thr, t, 0.08);
      this.washF.frequency.setTargetAtTime(800 + sp * 28, t, 0.1);
      this.washG.gain.setTargetAtTime((p.onWater ? 0.13 : 0.015) * Math.pow(s01, 1.1), t, 0.1);
    }
    if (this.fade[3] > 0.003 || f === 3) {
      this.jetOut.gain.setTargetAtTime(f === 3 ? rbDuck * 3.2 : 0, t, 0.08);
      const bt = p.boosting ? 1 : 0; this.boostAmt += (bt - this.boostAmt) * Math.min(1, d * 4);
      const j01 = cl(sp / 150, 0, 1), alt01 = cl(p.alt / 400, 0, 1);
      const wf = 650 + 450 * j01 + 120 * thr + 250 * this.boostAmt;
      for (let i = 0; i < 3; i++) this.whine[i].frequency.setTargetAtTime(wf * (i === 0 ? 1 : i === 1 ? 1.51 : 2.07), t, 0.1);
      this.whineG.gain.setTargetAtTime(0.012 + 0.012 * j01, t, 0.1);
      this.roarLp.frequency.setTargetAtTime(450 + 1900 * j01 + 1300 * this.boostAmt + 500 * thr, t, 0.1);
      this.roarG.gain.setTargetAtTime((0.04 + 0.09 * j01 + 0.1 * this.boostAmt + 0.04 * thr) * (1 - 0.3 * alt01), t, 0.1);
      this.jwF.frequency.setTargetAtTime(700 + 1800 * alt01 + 600 * j01, t, 0.15);
      this.jwG.gain.setTargetAtTime(0.1 * Math.pow(j01, 1.4) * (1 - 0.65 * alt01), t, 0.15);
    }
    // ambience: nearly silent when stopped
    const alt01 = cl(p.alt / 300, 0, 1);
    this.ambF.frequency.setTargetAtTime(350 + 900 * sp01 + 500 * alt01, t, 0.2);
    this.ambG.gain.setTargetAtTime(0.003 + 0.07 * Math.pow(sp01, 1.3) + 0.02 * alt01, t, 0.2);
    // rebuild servo
    if (rb > 0) {
      const r = cl(rb, 0, 1);
      const fr = r < 0.7 ? 260 + 650 * (r / 0.7) : 910 - 490 * ((r - 0.7) / 0.3);
      const env = Math.pow(Math.sin(Math.PI * Math.pow(r, 0.85)), 0.7);
      this.rbO1.frequency.setTargetAtTime(fr * 0.5, t, 0.03); this.rbO2.frequency.setTargetAtTime(fr * 1.5, t, 0.03);
      this.rbBp.frequency.setTargetAtTime(fr * 1.6, t, 0.03);
      this.rbG.gain.setTargetAtTime(0.16 * env, t, 0.03); this.rbG2.gain.setTargetAtTime(0.03 * env, t, 0.03);
    } else { this.rbG.gain.setTargetAtTime(0, t, 0.03); this.rbG2.gain.setTargetAtTime(0, t, 0.03); }
  }

  // ------------------------------------------------------------ one-shots (allocate nodes; only on events)
  private burst(buf: AudioBuffer, t0: number, dur: number, f0: number, f1: number, q: number, vol: number, dest: AudioNode, type: BiquadFilterType = 'bandpass') {
    const s = this.ctx.createBufferSource(); s.buffer = buf; const b = bq(this.ctx, type, f0, q); const g = this.ctx.createGain();
    b.frequency.setValueAtTime(f0, t0); b.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.02, dur * 0.2)); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(b).connect(g).connect(dest); s.start(t0, Math.random() * 2); s.stop(t0 + dur + 0.05);
  }
  private sweep(type: OscillatorType, f0: number, f1: number, t0: number, dur: number, vol: number, dest: AudioNode) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(dest); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  private note(f: number, t0: number, dur: number, vol: number, type: OscillatorType, dest: AudioNode, sparkle = 0) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(dest); o.start(t0); o.stop(t0 + dur + 0.05);
    if (sparkle > 0) this.note(f * 2, t0, dur * 0.6, vol * sparkle, 'sine', dest, 0);
  }
  private bell(f: number, t0: number, vol: number) {
    const parts = [1, 2.76, 5.4], amp = [1, 0.35, 0.12], dec = [1.4, 0.8, 0.4];
    for (let i = 0; i < 3; i++) this.note(f * parts[i], t0, dec[i], vol * amp[i], 'sine', this.stingBus);
  }

  private landing(water: boolean, v: number) {
    const t = this.ctx.currentTime + 0.005;
    this.sweep('sine', 120, 38, t, 0.28, 0.4 * v, this.worldBus);
    this.burst(this.nz.pink, t, 0.22, 700, 150, 0.7, 0.3 * v, this.worldBus, 'lowpass');
    if (water) this.burst(this.nz.white, t, 0.7, 2600, 700, 0.6, 0.3 * v, this.worldBus);
  }
  private boostPush() {
    const t = this.ctx.currentTime + 0.005;
    this.burst(this.nz.white, t, 0.55, 500, 3200, 1.2, 0.2, this.worldBus);
    this.sweep('sine', 70, 150, t, 0.45, 0.28, this.worldBus);
    this.sweep('triangle', 140, 420, t, 0.35, 0.08, this.worldBus);
  }
  private tick(i: number) {
    const t = this.ctx.currentTime + 0.003, f = 2300 + (i % 3) * 420;
    this.note(f, t, 0.05, 0.07, 'triangle', this.worldBus); this.note(f * 1.38, t, 0.035, 0.05, 'sine', this.worldBus);
  }
  private thump() {
    this.thumped = true;
    const t = this.ctx.currentTime + 0.005;
    this.sweep('sine', 100, 42, t, 0.25, 0.3, this.worldBus);
    this.burst(this.nz.pink, t, 0.08, 1400, 500, 1, 0.12, this.worldBus);
  }

  /** a radio key-up: a squelch of band-limited noise, then a two-note chirp through a narrow 'handset' filter.
   *  A passenger in the vehicle gets no squelch, only a soft tick, since they are not on the radio. */
  private radio(mood: 'info' | 'good' | 'warn' | 'bad', inCab: boolean) {
    const t = this.ctx.currentTime + 0.005, u = this.uiBus;
    if (inCab) { this.note(1320, t, 0.05, 0.035, 'sine', u); return; }
    const hp = bq(this.ctx, 'bandpass', 1900, 2.2); hp.connect(u);
    this.burst(this.nz.white, t, 0.11, 2600, 1400, 1.4, 0.07, hp);
    const f0 = mood === 'warn' || mood === 'bad' ? 1180 : 1480, f1 = mood === 'warn' || mood === 'bad' ? 980 : 1760;
    this.note(f0, t + 0.09, 0.06, 0.05, 'square', hp); this.note(f1, t + 0.15, 0.08, 0.05, 'square', hp);
    setTimeout(() => { try { hp.disconnect(); } catch { /* gone */ } }, 600);
  }
  /** cargo taking a knock: a hollow wooden thunk, louder for harder hits */
  private knock(hit: number) {
    const t = this.ctx.currentTime + 0.005, v = cl(0.12 + hit * 0.5, 0, 0.5);
    this.sweep('triangle', 210, 95, t, 0.16, v * 0.6, this.worldBus);
    this.burst(this.nz.pink, t, 0.07, 900, 300, 1.4, v * 0.4, this.worldBus);
  }
  /** the vehicle hitting something: a low thud of the body, a crunch, a bright bite of metal and a short ring of a panel,
   *  all louder for harder hits (k: 1 = as hard as it can take). A wreck adds the rattle of pieces coming down. */
  crash(k: number, wreck: boolean) {
    if (!this.enabled) return;
    const t = this.ctx.currentTime + 0.005, v = cl(0.25 + k * 0.6, 0.25, 0.85), w = this.worldBus;
    this.sweep('sine', 140, 36, t, 0.3 + 0.2 * v, 0.45 * v, w);
    this.burst(this.nz.pink, t, 0.18 + 0.12 * v, 1800, 260, 0.8, 0.35 * v, w, 'lowpass');
    this.burst(this.nz.white, t, 0.09, 3800, 2200, 2.5, 0.18 * v, w);
    this.sweep('triangle', 620, 380, t, 0.12, 0.05 * v, w);
    if (wreck) for (let i = 0; i < 7; i++) {
      const ti = t + 0.18 + i * 0.09 + Math.random() * 0.06;
      this.burst(this.nz.white, ti, 0.05, 2600 + Math.random() * 1800, 1200, 3, 0.07 * (1 - i / 8), w);
      this.sweep('triangle', 300 + Math.random() * 500, 160, ti, 0.07, 0.03, w);
    }
  }

  // ------------------------------------------------------------ stingers and ui
  event(e: GameEvent) {
    if (!this.enabled) return;
    const t = this.ctx.currentTime + 0.01, s = this.stingBus;
    switch (e.type) {
      case 'started': this.note(D5, t, 0.35, 0.2, 'triangle', s, 0.25); this.note(A5, t + 0.1, 0.5, 0.2, 'triangle', s, 0.25); break;
      case 'checkpoint': {
        const k = e.total > 0 ? Math.round(cl(e.done / e.total, 0, 1) * (SCALE.length - 1)) : 0;
        this.note(SCALE[k], t, 0.22, 0.22, 'triangle', s, 0.35); break;
      }
      case 'completed': { const n = [D5, FS5, A5, D6]; for (let i = 0; i < 4; i++) this.note(n[i], t + i * 0.11, i === 3 ? 0.9 : 0.35, 0.2, 'triangle', s, 0.3); break; }
      case 'failed': this.note(A4, t, 0.3, 0.2, 'triangle', s); this.note(FS4, t + 0.16, 0.3, 0.2, 'triangle', s); this.note(D4, t + 0.32, 0.55, 0.18, 'triangle', s); break;
      case 'discovered': this.bell(FS5, t, 0.16); break;
      case 'level-up': { const n = [D5, FS5, A5, D6, FS6, A6]; for (let i = 0; i < 6; i++) this.note(n[i], t + i * 0.07, i === 5 ? 0.8 : 0.25, 0.17, 'triangle', s, 0.3); break; }
      case 'offer-near': this.note(A6, t, 0.25, 0.07, 'sine', s); break;
      case 'radio': this.radio(e.line.mood, e.line.who.id.startsWith('pax:')); break;
      case 'cargo-hit': this.knock(e.hit); break;
      case 'story': this.bell(D6, t, 0.12); this.bell(A5, t + 0.16, 0.1); break;
      default: break;
    }
  }
  ui(kind: 'move' | 'select' | 'back' | 'deny' | 'buy') {
    if (!this.enabled) return;
    const t = this.ctx.currentTime + 0.005, u = this.uiBus;
    switch (kind) {
      case 'move': this.note(A5, t, 0.04, 0.07, 'sine', u); break;
      case 'select': this.note(FS5, t, 0.07, 0.1, 'triangle', u); this.note(A5, t + 0.05, 0.12, 0.1, 'triangle', u); break;
      case 'back': this.note(A5, t, 0.06, 0.09, 'triangle', u); this.note(FS5, t + 0.05, 0.1, 0.08, 'triangle', u); break;
      case 'deny': this.note(150, t, 0.09, 0.1, 'triangle', u); this.note(125, t + 0.1, 0.12, 0.1, 'triangle', u); break;
      case 'buy': this.note(D6, t, 0.12, 0.1, 'triangle', u, 0.3); this.note(A6, t + 0.07, 0.3, 0.1, 'triangle', u, 0.3); break;
    }
  }
}
export type { Form };
