// Test page driver for missions: a scripted player, deterministic runs, optional render (?render=1).
import * as THREE from 'three/webgpu';
import type { Form, GameEvent, MissionKind, PlayerState } from '../core/contract';
import { createDevWorld } from './dev-world';
import { createMissions, createStore, SAVE_KEY } from './index';
import { levelFromXp, xpForLevel } from './store';

const render = new URLSearchParams(location.search).has('render');
const scene = new THREE.Scene();
const world = createDevWorld(scene, 1234, render);
try { localStorage.removeItem(SAVE_KEY); } catch { /* */ }
const store = createStore({ seed: 1234, equipped: { car: 'c0', bike: 'b0', boat: 'o0', jet: 'j0' }, owned: ['c0', 'b0', 'o0', 'j0'] });
const missions = createMissions(scene, world, store);
const events: GameEvent[] = [];
missions.on(e => events.push(e));

const P: PlayerState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, form: 'car', busy: false, alt: 0, grounded: true, onWater: false, onRoad: true, boosting: false };
const surf = (x: number, z: number) => Math.max(world.heightAt(x, z), world.WATER);
function tp(x: number, z: number, form: Form, y?: number) {
  P.x = x; P.z = z; P.form = form; const s = surf(x, z);
  if (y !== undefined && y > s + 3) { P.y = y; P.alt = y - s; P.grounded = false; } else { P.y = s; P.alt = 0; P.grounded = true; }
  P.onWater = world.depthAt(x, z) > 0; P.speed = 0;
}
const step = (dt: number) => missions.update(dt, P);
const settle = (n = 14) => { for (let i = 0; i < n; i++) step(0.05); };
const snap = () => { const p = store.profile; return { cash: p.cash, xp: p.xp, level: p.level }; };
const slim = (evs: GameEvent[]) => evs.map(e => e.type === 'offer-near' ? 'offer-near' : e.type === 'started' ? 'started' : e.type === 'checkpoint' ? `cp ${e.done}/${e.total}` : e.type === 'discovered' ? `discovered ${e.place.name}(+${e.cash}$)` : e.type === 'toast' ? `toast "${e.text}"` : e.type === 'level-up' ? `LEVEL-UP ${e.level}` : e.type);
const compress = (a: string[]) => { const o: string[] = []; for (const s of a) { const l = o[o.length - 1]; const m = l && /^(.*) x(\d+)$/.exec(l); if (l === s) o[o.length - 1] = s + ' x2'; else if (m && m[1] === s) o[o.length - 1] = `${s} x${+m[2] + 1}`; else o.push(s); } return o; };

function offerKinds() { const c: Record<string, number> = {}; for (const m of missions.offers()) c[m.kind] = (c[m.kind] ?? 0) + 1; return c; }
function formFor(k: MissionKind): Form { return k === 'boat-slalom' ? 'boat' : k === 'air-rings' ? 'jet' : 'car'; }

/** teleport along a spiral until an offer of this kind exists, stand in it */
function goToOffer(kind: MissionKind, startIdx = 0, skip = 0): boolean {
  let seen = 0;
  for (let k = startIdx; k < 80; k++) {
    const a = k * 2.4, r = 700 + k * 450, x = Math.cos(a) * r, z = Math.sin(a) * r;
    tp(x, z, 'car'); settle(16);
    const m = missions.offers().find(o => o.kind === kind);
    if (m && seen++ >= skip) {
      const mk = missions.markers().find(q => q.ref === m.id)!;
      tp(mk.x, mk.z, formFor(kind), mk.y); settle(2);
      if (missions.near?.id === m.id) return true;
    }
  }
  return false;
}
function target() { const ms = missions.markers(); return ms.find(m => m.kind === 'next') ?? ms.find(m => m.kind === 'goal'); }

/** fly/drive a straight line to each checkpoint, switching form when asked */
function driveRoute(speedFrac = 0.9): number {
  let guard = 0;
  while (missions.active && !missions.active.result && guard++ < 20000) {
    const want = missions.wantedForm(); if (want) P.form = want;
    const t = target(); if (!t) break;
    const cruise = { car: 55, bike: 60, boat: 45, jet: 105 }[P.form] * speedFrac;
    const dx = t.x - P.x, dz = t.z - P.z, d = Math.hypot(dx, dz), dt = 0.1, mv = Math.min(d, cruise * dt);
    P.speed = cruise; if (d > 0.01) { P.x += (dx / d) * mv; P.z += (dz / d) * mv; P.yaw = Math.atan2(dx, dz); }
    const s = surf(P.x, P.z);
    if (t.y !== undefined) { P.y += clampStep(t.y - P.y, 40 * dt); P.alt = P.y - s; P.grounded = false; } else { P.y = s; P.alt = 0; P.grounded = true; }
    P.onWater = world.depthAt(P.x, P.z) > 0;
    step(dt);
  }
  return guard;
}
const clampStep = (v: number, m: number) => Math.max(-m, Math.min(m, v));

function runStunt(): void {
  const a = missions.active!, t = a.mission.title;
  const num = (re: RegExp) => +(re.exec(t)?.[1] ?? 0);
  if (t.startsWith('Steady hand')) { const kmh = num(/(\d+) km\/h/), s = num(/for (\d+) s/); P.speed = kmh / 3.6 + 2; for (let i = 0; i < (s + 2) * 10; i++) step(0.1); }
  else if (t.startsWith('Air time')) { const s = num(/(\d+(\.\d+)?) s/); P.grounded = false; P.alt = 6; for (let i = 0; i < (s + 1) * 10; i++) step(0.1); }
  else if (t.startsWith('Climb')) { const h = num(/(\d+) m/); P.form = 'jet'; P.grounded = false; for (let i = 0; i < 40; i++) { P.alt = (h + 20) * (i / 30); step(0.1); } }
  else { const d = num(/(\d+) m/); P.grounded = false; P.alt = 4; for (let i = 0; i < d / 3 + 5; i++) { P.x += 3; step(0.1); } P.grounded = true; P.alt = 0; step(0.1); }
}

function scenario(kind: MissionKind, mode: 'complete' | 'clock' | 'abandon' = 'complete', skip = 0) {
  events.length = 0;
  if (!goToOffer(kind, 0, skip)) return { kind, error: 'no offer found' };
  const m = missions.near!;
  const before = snap(); events.length = 0;
  const ok = missions.start(m.id);
  const out: Record<string, unknown> = { kind, mode, id: m.id, title: m.title, brief: m.brief, form: m.form, tier: m.tier, length: m.length, time: m.time, reward: m.reward, started: ok };
  if (!ok) return out;
  if (mode === 'abandon') { for (let i = 0; i < 20; i++) step(0.1); missions.abandon(); step(0.1); out.activeAfterAbandon = missions.active; }
  else if (mode === 'clock') { for (let i = 0; i < m.time + 5 && !missions.active?.result; i++) step(1); }
  else {
    if (kind === 'stunt') runStunt(); else driveRoute();
  }
  const a = missions.active;
  out.result = a?.result ?? null; out.objectiveAtEnd = a?.objective; out.cp = a ? `${a.done}/${a.total}` : null;
  out.usedFrac = a?.result && m.time ? +(a.result.time / m.time).toFixed(2) : undefined;
  for (let i = 0; i < 50; i++) step(0.1);
  out.activeClearedAfter5s = missions.active === null;
  out.events = compress(slim(events)); out.store = { before, after: snap() };
  return out;
}

function benchmark() {
  tp(500, 500, 'car'); settle(20); P.speed = 40;
  const t0 = performance.now();
  for (let i = 0; i < 10000; i++) { P.x += 0.6; P.z += 0.2; P.y = surf(P.x, P.z); missions.update(1 / 60, P); }
  const idle = (performance.now() - t0) / 10000;
  // with an active mission
  goToOffer('race'); missions.start(missions.near!.id);
  const t1 = performance.now();
  for (let i = 0; i < 10000; i++) { missions.update(1 / 60, P); }
  const act = (performance.now() - t1) / 10000;
  missions.abandon();
  // worst frame while driving through new territory (offers regenerating)
  tp(9000, 9000, 'car'); let worst = 0, n = 0;
  for (let i = 0; i < 6000; i++) { P.x += 1.0; P.z += 0.5; P.y = surf(P.x, P.z); const a = performance.now(); missions.update(1 / 60, P); const d = performance.now() - a; if (d > worst) worst = d; n++; }
  return { updateMsAvgRoaming: +idle.toFixed(4), updateMsAvgActive: +act.toFixed(4), worstFrameMsWhileTravelling4km: +worst.toFixed(2) };
}

function failModes() {
  const out: Record<string, unknown> = {};
  events.length = 0; goToOffer('delivery'); missions.start(missions.near!.id); P.x += 6000; for (let i = 0; i < 5; i++) step(0.1);
  out.leftRoute = [missions.active?.result?.reason, compress(slim(events))];
  for (let i = 0; i < 50; i++) step(0.1);
  events.length = 0; goToOffer('race'); missions.start(missions.near!.id); P.form = 'boat'; const want = missions.wantedForm(); let t = 0; while (!missions.active?.result && t < 20) { step(0.5); t += 0.5; }
  out.wrongForm = [want, t, missions.active?.result?.reason, compress(slim(events))];
  for (let i = 0; i < 50; i++) step(0.1);
  out.startFarAway = (() => { goToOffer('race'); const id = missions.near!.id; P.x += 300; step(0.1); return missions.start(id); })();
  return out;
}

function offersAt(x: number, z: number) {
  tp(x, z, 'car'); settle(20);
  const list = missions.offers().map(o => `${o.kind}/t${o.tier} "${o.title}" ${Math.round(Math.hypot(o.start.x - x, o.start.z - z))}m`);
  return { at: [x, z], count: list.length, kinds: offerKinds(), list, markers: missions.markers().length };
}

function saveTest() {
  const out: Record<string, unknown> = {};
  const defaults = { seed: 1234, equipped: { car: 'c0', bike: 'b0', boat: 'o0', jet: 'j0' } as Record<Form, string>, owned: ['c0', 'b0', 'o0', 'j0'] };
  store.earn(500, 321); store.own('c9'); store.patch({ settings: { quality: 'high', sound: false, units: 'mph', invertY: true } }); store.save();
  const raw = localStorage.getItem(SAVE_KEY)!; out.savedBytes = raw.length;
  const s2 = createStore(defaults); const a = store.profile, b = s2.profile;
  out.roundTrip = JSON.stringify(a) === JSON.stringify(b);
  out.restored = { cash: b.cash, xp: b.xp, level: b.level, owned: b.owned.length, units: b.settings.units, discovered: b.discovered.length };
  const bad = (txt: string | null) => { if (txt === null) localStorage.removeItem(SAVE_KEY); else localStorage.setItem(SAVE_KEY, txt); const p = createStore(defaults).profile; return { cash: p.cash, xp: p.xp, level: p.level, owned: p.owned.length }; };
  out.corruptJson = bad('{not json'); out.wrongVersion = bad('{"version":9,"cash":999}'); out.emptyObject = bad('{"version":1}');
  out.garbageFields = bad('{"version":1,"cash":"lots","xp":-5,"owned":7,"equipped":{"car":12},"stats":null,"last":{"x":"a"}}');
  out.arrayInstead = bad('[1,2,3]'); out.noData = bad(null);
  // levels
  out.levels = [1, 2, 3, 4, 5, 8, 10, 15, 20].map(l => `${l}:${xpForLevel(l)}`).join(' ');
  out.levelCheck = [0, 99, 100, 302, 303, 3365].map(x => `${x}->${levelFromXp(x)}`).join(' ');
  const s3 = createStore(defaults); const ev: number[] = []; s3.onChange(p => ev.push(p.level));
  s3.earn(10, 95); s3.earn(10, 10); out.progress = s3.levelProgress(); out.spendTooMuch = s3.spend(99999); out.spendOk = s3.spend(10); out.levelEvents = ev;
  s3.reset(); out.afterReset = { cash: s3.profile.cash, xp: s3.profile.xp, level: s3.profile.level };
  localStorage.removeItem(SAVE_KEY);
  return out;
}

function discoveryTest() {
  events.length = 0; tp(0, 0, 'car'); settle(12);
  const pl = world.placesNear(0, 0, 2500).slice(0, 2); const log: unknown[] = [];
  for (const p of pl) { const b = snap(); tp(p.x, p.z, 'car'); settle(15); log.push({ place: p.name, kind: p.kind, before: b, after: snap() }); }
  tp(pl[0].x, pl[0].z, 'car'); settle(15);
  return { log, events: compress(slim(events)), discovered: store.profile.discovered.length, markersPlace: missions.markers().filter(m => m.kind === 'place').length };
}

// ------------------------------------------------------------------------------------------------ optional render
let renderer: THREE.WebGPURenderer | null = null;
const cam = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 1, 20000);
async function initRender() {
  renderer = new THREE.WebGPURenderer({ antialias: true }); await renderer.init(); renderer.setSize(innerWidth, innerHeight); document.body.appendChild(renderer.domElement);
  scene.background = new THREE.Color(0x9cc0d8);
  const loop = () => { world.update(new THREE.Vector3(P.x, P.y, P.z), 0.016); renderer!.render(scene, cam); requestAnimationFrame(loop); };
  loop();
}

(window as any).__m = {
  ready: false,
  set(o: any) {
    if (o.p) { tp(o.p[0], o.p[1], o.form ?? 'car', o.p[2]); settle(o.settle ?? 12); }
    if (o.cam) { cam.position.set(...(o.cam as [number, number, number])); cam.lookAt(...(o.look as [number, number, number])); }
    if (o.active === 'start' && missions.near) missions.start(missions.near.id);
  },
  scenario, failModes, offersAt, benchmark, saveTest, discoveryTest, goToOffer, offerKinds,
  start: (id: string) => missions.start(id), missions, store, world, P, step, settle, tp, driveRoute,
  markers: () => missions.markers(),
  drawCalls: () => missions.group.children.filter(c => (c as any).visible).length,
  groupInfo: () => missions.group.children.map(c => `${(c as any).isInstancedMesh ? 'inst' : c.type} n=${(c as any).count} vis=${c.visible}`),
};
(async () => { if (render) await initRender(); (window as any).__m.ready = true; })();
