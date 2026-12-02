// Shiftlands: boot, the frame loop, input, camera, and the glue between the modules (see src/core/contract.ts).
import * as THREE from 'three/webgpu';
import { pass, screenUV, length, smoothstep, float } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { createTimeline, engine } from 'animejs';
import { buildFleet } from './vehicles/fleet';
import { Sim, setTerrain, type Input } from './vehicles/sim';
import { Particles, makePlume, makeFlame, Wake } from './vehicles/fx';
import { makeWhole, movingParts } from './vehicles/whole';
import { Crash, type Tier } from './vehicles/crash';
import { createWorld } from './core/world-pick';
import { createStore } from './missions/store';
import { createMissions } from './missions';
import { VARIANTS, createGarage, fleetSpec } from './garage';
import { FIRE } from './garage/variants';
import * as UIModule from './ui';
import { createAudio } from './audio';
import { FORMS, type Form, type PlayerState, type Actions, type Collider } from './core/contract';

engine.useDefaultMainLoop = false; // one clock: the render loop drives anime.js
const q = new URLSearchParams(location.search);
const $ = (id: string) => document.getElementById(id)!;
const boot = (p: number, text: string) => { $('boot-bar').style.width = Math.round(p * 100) + '%'; $('boot-text').textContent = text; };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const wrap = (a: number) => { a %= Math.PI * 2; return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a; };
const dampf = (c: number, t: number, r: number, dt: number) => c + (t - c) * (1 - Math.exp(-r * dt));
const dampAngle = (c: number, t: number, r: number, dt: number) => c + wrap(t - c) * (1 - Math.exp(-r * dt));
const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => r()));

// ---------------- save first: it holds the seed of the world and the quality setting
const stock = Object.fromEntries(FORMS.map(f => [f, VARIANTS.find(v => v.form === f && v.price === 0)!.id])) as Record<Form, string>;
const store = createStore({ seed: +(q.get('seed') ?? Math.floor(Math.random() * 1e9)), equipped: stock, owned: Object.values(stock) });
const profile = () => store.profile;

// ---------------- renderer
boot(0.05, 'Starting the renderer');
const renderer = new THREE.WebGPURenderer({ antialias: !q.has('low') && profile().settings.quality !== 'low', forceWebGL: q.has('webgl'), powerPreference: 'high-performance', trackTimestamp: q.has('gpu') });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = +(q.get('exp') ?? 0.42);
renderer.shadowMap.enabled = true;
(renderer as any).highPrecision = true; // the world is endless: coordinates get large, and the terrain shader needs full float precision
let pr = Math.min(devicePixelRatio, +(q.get('pr') ?? 1));
renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
await renderer.init(); await nextFrame();
// The world's detail is fixed when it is built. On integrated graphics and phones the full grid costs more than everything else
// together (measured: 23-31 fps full against 42-51 fps low on an Intel UHD 620), so "auto" picks the light world there.
const adapterInfo: any = await (navigator as any).gpu?.requestAdapter?.().then((a: any) => a?.info ?? null).catch(() => null);
const gpuName = `${adapterInfo?.vendor ?? ''} ${adapterInfo?.architecture ?? ''} ${adapterInfo?.description ?? ''}`.toLowerCase();
/** integrated and phone graphics: no shadow map at all. Switching it off mid-play stalls a frame for ~0.6 s while every material is rebuilt. */
const gov = { calm: 0, downAt: 0, shadowBack: 0, floor: /intel|mali|adreno|powervr/.test(gpuName) || matchMedia('(pointer: coarse)').matches ? 2 : 0 };
// Round 2 moved the ground's terrain maths into a compute pass on WebGPU: the full world now measures 40-54 fps on an Intel UHD 620
// (was 23-31), close to the light one, so only phones, the WebGL2 fallback and machines that proved too slow get the light world.
const weakGpu = matchMedia('(pointer: coarse)').matches || !(renderer as any).backend?.isWebGPUBackend || localStorage.getItem('shiftlands.lightworld') === '1'; void gpuName;
const lowQ = q.has('low') || profile().settings.quality === 'low' || (profile().settings.quality === 'auto' && weakGpu && !q.has('full'));

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.35, 60000);
boot(0.15, 'Laying out the country');
const world = createWorld(scene, { seed: profile().seed, low: lowQ });
world.bakeEnv(renderer, scene); setTerrain(world);
await nextFrame();

boot(0.35, 'Building the vehicles');
const fleet = buildFleet(fleetSpec(profile().equipped)); scene.add(fleet.group); // straight to the saved variants
const sim = new Sim();
const garage = createGarage(fleet, sim);
for (const f of FORMS) sim.tune[f] = { ...garage.equipped(f).tune };
await nextFrame();

// While a vehicle is whole it is drawn as a handful of merged meshes; its pieces come back for a rebuild.
const wholes = {} as Record<Form, ReturnType<typeof makeWhole>>;
function rewhole(f: Form) {
  const c = fleet.crafts[f], rest = new Sim(), moved = new Sim();
  Object.assign(moved, { latG: 1.2, accel: 9, steer: 0.4, wheelSpin: 2.3, susp: [0.05, -0.04, 0.03, -0.02], landed: 0.6, speed: 40, plane: 0.8, pitch: 0.2, roll: 0.3, boost: 1, afloat: 1, vy: 3, alt: 20 });
  const moving = movingParts(c.root, () => c.animate({ sim: rest, t: 0, throttle: 0, w: 1 }), () => c.animate({ sim: moved, t: 3.7, throttle: 1, w: 1 }));
  wholes[f] = makeWhole(c.root, moving);
}
// the jet's burners: added after the merge so they stay their own meshes
let plumes: ReturnType<typeof makePlume>[] = [];
const burnLight = new THREE.PointLight(0xff8a3a, 0, 26, 1.6);
function dressJet() { const j = fleet.crafts.jet; plumes = j.nozzles.map(n => { const p = makePlume(); n.add(p.group); return p; }); j.body.add(burnLight); burnLight.position.set(0, 0.6, -4.4); }
// fire thrust: flames at the exhausts of the car and bike builds that have it (FIRE), lit while boost is held
let flames: { form: Form; f: ReturnType<typeof makeFlame>; at: THREE.Object3D }[] = [];
function dressFire() {
  for (const q of flames) q.f.group.removeFromParent();
  flames = [];
  for (const form of ['car', 'bike'] as const) {
    const c = fleet.crafts[form]; if (!FIRE.has(c.tag ?? form + '-stock')) continue;
    for (const n of c.nozzles) { const f = makeFlame(form === 'bike' ? 0.85 : 1); if (form === 'car') f.group.position.z = 0.13; n.add(f.group); flames.push({ form, f, at: n }); }
  }
}
for (const f of FORMS) rewhole(f); dressJet(); dressFire();
// a swapped craft is a new object: merge it again, and give a new jet its burners (a new car or bike its flames, if it has them)
fleet.onReplace(form => { rewhole(form); if (form === 'jet') dressJet(); if (form === 'car' || form === 'bike') dressFire(); warm = Math.max(warm, 2); });

const dust = new Particles(scene, 600), sparks = new Particles(scene, 240, true), spray = new Particles(scene, 2000), wake = new Wake(scene, world.WATER + 0.035);
// a soft dark patch under the vehicle stands in for the shadow map at the lower quality steps
const blob = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!, g = x.createRadialGradient(64, 64, 6, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0.62)'); g.addColorStop(0.55, 'rgba(0,0,0,0.3)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  m.renderOrder = 1; m.rotation.order = 'YXZ'; m.visible = false; scene.add(m); return m;
})();

boot(0.5, 'Writing the missions');
const missions = createMissions(scene, world, store);
// ---------------- sound: synthesised, silent until the first key press or click (browsers require a gesture)
const audio = createAudio();
audio.setEnabled(profile().settings.sound !== false);
store.onChange(p => audio.setEnabled(p.settings.sound !== false));
missions.on(e => audio.event(e));
// a race on wheels has rivals: they line up beside the player and race the gates by road; the place at the finish, and
// first place pays half as much again
missions.on(e => {
  const R = world.rivals; if (!R) return;
  if (e.type === 'started' && e.mission.kind === 'race' && (sim.form === 'car' || sim.form === 'bike')) {
    const gates = missions.markers().filter(m => m.id.startsWith(e.mission.id + '#')).sort((a, b) => +a.id.split('#')[1] - +b.id.split('#')[1]).map(m => ({ x: m.x, z: m.z }));
    if (gates.length) R.start(gates, sim.pos.x, sim.pos.z, sim.yaw);
  } else if ((e.type === 'completed' || e.type === 'failed') && R.state.on) {
    const place = R.state.place, total = R.state.total; R.stop();
    if (e.type === 'completed') {
      const nth = ['1st', '2nd', '3rd', '4th'][place - 1] ?? `${place}th`;
      if (place === 1) { const bonus = Math.round(e.active.mission.reward.cash * 0.5 / 5) * 5; store.earn(bonus, 30); ui.notice?.('race', `1st place!`, `+$${bonus} for beating ${total - 1} rivals`, ''); }
      else ui.notice?.('race', `Finished ${nth} of ${total}`, 'Win it for a bonus', '');
    }
  }
});
for (const t of ['keydown', 'pointerdown'] as const) addEventListener(t, () => audio.resume(), { capture: true });

// ---------------- crashes (src/vehicles/crash.ts): knocks, spins, and wrecks that come apart and rebuild
// What is solid near the vehicle is copied out of the world: solidsNear() hands every caller the same array and the same
// objects, and the missions query it too, so holding on to its result would leave the vehicle testing someone else's solids.
const solids: Collider[] = [], solidPool: Collider[] = [], solidsAt = new THREE.Vector3(1e9, 0, 1e9);
function nearSolids() {
  if (solidsAt.distanceToSquared(sim.pos) <= 20 * 20) return;
  const src = world.solidsNear(sim.pos.x, sim.pos.z, 70);
  for (let i = 0; i < src.length; i++) { const c = solidPool[i] ?? (solidPool[i] = { x: 0, z: 0, r: 0, top: 0 }); c.x = src[i].x; c.z = src[i].z; c.r = src[i].r; c.top = src[i].top; c.hx = src[i].hx; c.hz = src[i].hz; c.bot = src[i].bot; solids[i] = c; }
  solids.length = src.length; solidsAt.copy(sim.pos);
}
/** no solid within `r` of a point (where to put a rebuilt boat) */
const clear = (x: number, z: number, r: number) => solids.every(c => (c.hx ? Math.abs(c.x - x) > c.hx + r || Math.abs(c.z - z) > c.hz! + r : Math.hypot(c.x - x, c.z - z) > c.r + r));
// what the vehicle can knock about: the patrol cars and the traffic (stable arrays: their `on` says who is out)
const allMovers = [...(world.police?.movers ?? []), ...(world.traffic?.movers ?? []), ...(world.rivals?.movers ?? [])];
/** a stunt jump under way: off the lip of `j` (fast, along it), how long in the air, how high; time runs slow meanwhile */
const stunt = { on: false, j: null as null | { x: number; z: number; dx: number; dz: number; id: string }, t: 0, top: 0, scale: 1, cool: 0 };
/** the tokens to collect: a spinning gold piece each, the ones within 320 m (looked up again every half second) */
const tokens = { list: [] as Array<{ x: number; z: number; id: string; y: number }>, t: 0 };
const TOK = { M: new THREE.Matrix4(), Q: new THREE.Quaternion(), S: new THREE.Vector3(1, 1, 1), U: new THREE.Vector3(0, 1, 0) };
const tokenMesh = (() => {
  const m = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.42, 0), new THREE.MeshStandardMaterial({ color: 0xffc23a, emissive: 0xff9a10, emissiveIntensity: 2.2, metalness: 0.6, roughness: 0.3 }), 64);
  m.count = 0; m.frustumCulled = false; m.name = 'tokens'; scene.add(m); return m;
})();
let rainSaid = false;
/** the respray shop the vehicle is on: when it was last looked for, and whether its notice has been given */
const shop = { t: 0, said: false };
const crash = new Crash(sim, fleet, {
  ground: { heightAt: (x, z) => world.heightAt(x, z), surfaceAt: (x, z) => surface(x, z), depthAt: (x, z) => world.depthAt(x, z), WATER: world.WATER, floorAt: world.floorAt ? (x, z, y) => world.floorAt!(x, z, y) : undefined },
  solids, movers: allMovers, fx: { sparks, dust, spray }, steep: 1.25, // 1.25: the gradient that already stopped wheels here before crashes existed
  // (landing a stunt jump hard is part of the stunt: no bill, no damage, unless it wrecks)
  onHit: (k, tier) => { audio.hit?.(k, tier === 'wreck'); if (stunt.on && tier !== 'wreck' && crash.last.what === 'ground') return; chargeCrash(k, tier); witnessCrash(tier); if (st.playing) { if (tier === 'bump') hurt(4 + 10 * k); else if (tier === 'crash') hurt(8 + 22 * k); } },
  // Where a wrecked vehicle is rebuilt. The jet: in the air over the crash. The boat: in open water near by, back from what
  // it hit. Wheels: on the nearest road, heading the way it was going, or (far from any road) a few metres back from the hit.
  respawn(s, nx, nz) {
    const x = s.pos.x, z = s.pos.z, fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), d = fx * nx + fz * nz;
    const away = d < -0.2 ? Math.atan2(fx - 2 * d * nx, fz - 2 * d * nz) : s.yaw; // the heading mirrored off what it hit
    // the chase camera turns with it at once (the crash camera covers the turn, or cuts back after it)
    const put = (px: number, pz: number, yaw: number, y: number | undefined, speed: number) => { s.place(px, pz, yaw, y, speed); cam.yaw = yaw; cam.pitch = 0; };
    if (s.form === 'jet') return put(x, z, away, Math.min(1400, Math.max(surface(x, z) + 60, s.pos.y + 25)), 75);
    if (s.form === 'boat') {
      const a0 = nx || nz ? Math.atan2(nx, nz) : s.yaw + Math.PI;
      for (const r of [8, 16, 30, 50]) for (let i = 0; i < 8; i++) {
        const a = a0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 4, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
        if (world.depthAt(px, pz) > 1.2 && clear(px, pz, 4)) return put(px, pz, away, undefined, 8);
      }
    }
    const h = world.nearestRoad(x, z);
    if (h.dist < 150) { const along = Math.sin(h.yaw) * fx + Math.cos(h.yaw) * fz >= 0; return put(h.x, h.z, along ? h.yaw : h.yaw + Math.PI, undefined, 12); }
    put(x + nx * 5, z + nz * 5, away, undefined, 0);
  },
});
fleet.onReplace(form => crash.refit(form)); // the garage swapped a build: the crash takes the new one's pieces
// someone on foot hit: a thump (people never change the vehicle's physics: the crashes stay repeatable)
world.crowd?.on(e => { if (e.type === 'hit') { audio.hit?.(Math.min(0.5, 0.08 + e.speed / 120), false); if (st.playing) world.police?.crime(e.x, e.z); } });
/** A hard knock or a wreck frightens the people round it; a car rammed hard, with someone there to see it, is phoned in to
 *  the police a few seconds later (a witness stops to call) */
const report = { t: 0, x: 0, z: 0 };
function witnessCrash(tier: Tier) {
  if (!st.playing || (tier !== 'crash' && tier !== 'wreck')) return;
  const x = sim.pos.x, z = sim.pos.z, c = world.crowd;
  c?.panic?.(x, z, tier === 'wreck' ? 45 : 25);
  if (crash.last.what === 'traffic' && report.t <= 0 && (c?.witness?.(x, z, 40) ?? 0) > 0) { report.t = 3; report.x = x; report.z = z; }
}
/** What a crash costs, from the cash in hand (never more than there is): a hard knock a small bill, $10 to $25 by how
 *  hard; a wreck the rebuild, $40 just past what the vehicle can take up to $215 for the worst (by crash.sev). */
function chargeCrash(k: number, tier: Tier) {
  if (!st.playing || (tier !== 'crash' && tier !== 'wreck')) return;
  if (tier === 'wreck') sim.flat = 0; // (the rebuild puts it together with whole tyres)
  const bill = tier === 'wreck' ? 40 + 110 * crash.sev : 10 + 15 * clamp((k - 0.45) / 0.55, 0, 1);
  const cost = Math.min(profile().cash, Math.round(bill / 5) * 5);
  if (cost > 0) { store.patch({ cash: profile().cash - cost }); ui.charged?.(cost, tier === 'wreck'); }
}
// ---------------- damage. Knocks take the vehicle's health down: under 60 % it smokes, under 30 % black smoke, under 12 %
// it burns, and at nothing it burns four seconds and blows apart (a wreck). Panels come loose as it goes (the merged copy
// is made again with them askew) and the paint dulls. A wreck's rebuild, or a respray shop, makes it whole again.
const dmg = { hp: 100, level: 0, burn: 0, wasWrecked: false, moved: new Map<THREE.Object3D, { p: THREE.Vector3; q: THREE.Quaternion }>() };
const LOOSE: Record<'car' | 'bike', RegExp> = { car: /fender|door|hood|tail fascia|rear quarter|intake flap|sill/, bike: /fairing|mirror|tail cowl|belly pan|headlight|rear hugger/ };
const DIRT = new THREE.Color(0x2c2620);
function remergeFor(f: Form) { (wholes[f] as unknown as { dispose?(): void }).dispose?.(); rewhole(f); }
/** n more panels askew on the car and the bike */
function loosen(n: number) {
  for (const f of ['car', 'bike'] as const) {
    const c = fleet.crafts[f], cand = c.pieces.filter(pc => LOOSE[f].test(pc.node.name) && !dmg.moved.has(pc.node));
    for (let k = 0; k < n && cand.length; k++) {
      const nd = cand.splice(Math.floor(Math.random() * cand.length), 1)[0].node;
      dmg.moved.set(nd, { p: nd.position.clone(), q: nd.quaternion.clone() });
      nd.rotateOnAxis(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), (0.05 + Math.random() * 0.07) * (f === 'bike' ? 1.4 : 1));
      nd.position.y -= 0.01 + Math.random() * 0.03; nd.position.x += (Math.random() - 0.5) * 0.04;
    }
    remergeFor(f);
  }
}
/** the paint dulled and darkened by wear w (0..1) */
function paintWear(w: number) {
  for (const f of ['car', 'bike'] as const) {
    const m = fleet.crafts[f].mats as unknown as Record<string, THREE.MeshPhysicalMaterial> | undefined; if (!m) continue;
    for (const mat of [m.paint, m.graphite]) {
      if (!mat) continue; const ud = mat.userData as { base?: { c: THREE.Color; r: number; cc: number } };
      if (!ud.base) ud.base = { c: mat.color.clone(), r: mat.roughness, cc: mat.clearcoat };
      mat.color.copy(ud.base.c).lerp(DIRT, w * 0.7); mat.roughness = Math.min(1, ud.base.r + w * 0.4); mat.clearcoat = Math.max(0.12, ud.base.cc * (1 - w * 0.85));
    }
  }
}
function hurt(amount: number) {
  if (dmg.burn > 0 || crash.wrecked || !(sim.form === 'car' || sim.form === 'bike')) return;
  dmg.hp = Math.max(0, dmg.hp - amount);
  const lv = dmg.hp < 25 ? 3 : dmg.hp < 50 ? 2 : dmg.hp < 75 ? 1 : 0;
  if (lv > dmg.level) { loosen(2 * (lv - dmg.level)); dmg.level = lv; }
  paintWear(1 - dmg.hp / 100);
  if (dmg.hp <= 0) { dmg.burn = 4; ui.notice?.('bolt', 'Engine fire!', 'Get clear: it is going to blow', 'wnt'); }
}
function mend() {
  dmg.hp = 100; dmg.level = 0; dmg.burn = 0;
  if (dmg.moved.size) { for (const [nd, o] of dmg.moved) { nd.position.copy(o.p); nd.quaternion.copy(o.q); } dmg.moved.clear(); remergeFor('car'); remergeFor('bike'); }
  paintWear(0);
}
// a spike strip: punctured tyres (until a respray shop, or a rebuild)
world.police?.on(e => { if (e.type === 'spiked') sim.flat = 1; });
// busted: a fine, a moment to take it in, then back on a road near by with the chase called off
const bust = { t: 0, fine: 0 };
world.police?.on(e => {
  if (e.type !== 'busted') return;
  // the fine: by stars, but never more than half the cash in hand (at least $25 when there is that much)
  const cash = profile().cash, fine = Math.min(cash, e.fine, Math.max(25, Math.round(cash * 0.5 / 5) * 5)); e.fine = fine; bust.t = 3; bust.fine = fine; audio.ui('deny');
  if (fine > 0) store.patch({ cash: profile().cash - fine });
});

// ---------------- the garage turntable: its own small scene, drawn instead of the world while the garage screen is up
const stage = new THREE.Scene(), stageCam = new THREE.PerspectiveCamera(34, innerWidth / innerHeight, 0.2, 200), turn = new THREE.Group();
{ stage.environment = scene.environment; stage.environmentIntensity = 1.6; stage.background = new THREE.Color(0x120d09);
  const key = new THREE.DirectionalLight(0xffe2c4, 9); key.position.set(5, 7, 4); const rim = new THREE.DirectionalLight(0x9db8ff, 5); rim.position.set(-6, 3, -5); const fill = new THREE.DirectionalLight(0xfff0e0, 3.5); fill.position.set(-4, 5, 7); stage.add(fill);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(7, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1a1512, roughness: 0.35, metalness: 0.2 }));
  const ring = new THREE.Mesh(new THREE.RingGeometry(4.9, 5.0, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff6a2a })); ring.position.y = 0.01;
  stage.add(key, rim, new THREE.HemisphereLight(0xbfd0ff, 0x3a2a1c, 1.6), floor, ring, turn); }
let shownPreview: string | null = null;

// ---------------- rebuild choreography (anime.js timeline, seeked by the sim clock)
const DUR = 2600, cine = { orbit: 0, slow: 0, energy: 0, punch: 0 };
const tl = createTimeline({ autoplay: false, defaults: { ease: 'linear' } })
  .add(cine, { orbit: [{ to: 1, duration: 800, ease: 'inOutSine' }, { to: 1, duration: 800 }, { to: 0, duration: 1000, ease: 'inOutSine' }] }, 0)
  .add(cine, { slow: [{ to: 1, duration: 600, ease: 'outQuad' }, { to: 1, duration: 1200 }, { to: 0, duration: 800, ease: 'inQuad' }] }, 0)
  .add(cine, { energy: [{ to: 1, duration: 1300, ease: 'inOutSine' }, { to: 0, duration: 1300, ease: 'inOutSine' }] }, 0)
  .add(cine, { punch: [{ to: 1, duration: 220, ease: 'outExpo' }, { to: 0, duration: 880, ease: 'inOutQuad' }] }, 1650);

// ---------------- post: bloom + soft vignette
let post: THREE.RenderPipeline | null = null;
try {
  const sp = pass(scene, camera); post = new THREE.RenderPipeline(renderer);
  const vig = float(1).sub(smoothstep(float(0.55), float(1.5), length(screenUV.sub(0.5)).mul(2)).mul(0.55));
  const glow = bloom(sp.min(float(6)), 0.16, 0.45, 1.9); glow.setResolutionScale(0.3); // threshold 1.9: the sun, lamps and glints bloom; sunlit walls do not haze over
  post.outputNode = sp.add(glow).mul(vig);
} catch (e) { console.warn('post off', e); }
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = stageCam.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); stageCam.updateProjectionMatrix(); });

// ---------------- game state and what the UI may do
type CamMode = 'chase' | 'hood' | 'far';
const st = { paused: false, camMode: 'chase' as CamMode, playing: false, since: 0, dist: 0, air: 0 };
const frame = { last: performance.now(), acc: 0, n: 0, ms: 16, fps: 60, time: 0, real: 0, level: 0, nopost: false, hold: false, cpu: { sim: 0, missions: 0, world: 0, ui: 0, tick: 0, draw: 0 } };
const lap = (key: keyof typeof frame.cpu, t0: number) => { const t = performance.now(); frame.cpu[key] += (t - t0 - frame.cpu[key]) * 0.05; return t; }; // smoothed main-thread time per part, for scripts/perf.mjs
// carry on from the last place, put back on the nearest road (the save may be from another world: inside a building now)
const spawn = (() => {
  const l = profile().last; if (!l) return world.spawn();
  if (l.form === 'jet' || (l.form === 'boat' && world.depthAt(l.x, l.z) > 1.5)) return l;
  const h = world.nearestRoad(l.x, l.z); return h.dist < 400 ? { ...l, x: h.x, z: h.z, yaw: h.yaw } : world.spawn();
})();
function placeAt(x: number, z: number, yaw: number, form?: Form) {
  crash.cancel(); // a wreck in progress is dropped: the vehicle is whole at its new place
  if (form === 'car' || form === 'bike') sim.land = form;
  sim.reset(x, z, yaw);
  if (form === 'jet') { sim.form = sim.to = 'jet'; sim.pos.y = world.heightAt(x, z) + 60; sim.grounded = false; sim.speed = 80; }
  cam.yaw = yaw; cam.pitch = 0; look.yaw = look.pitch = 0;
}
function setForm(f: Form) {
  if (crash.wrecked) return; // in pieces: it rebuilds as what it was
  sim.hold = false;
  if (f === 'jet') { if (sim.goal !== 'jet') sim.want('jet'); return; }
  const wet = world.depthAt(sim.pos.x, sim.pos.z) > 0.32;
  if (f === 'boat') { if (wet && sim.goal !== 'boat') sim.want('boat'); return; } // no boats on land
  sim.land = f; if (!wet) sim.want(f); else if (sim.goal === 'jet') sim.want('boat'); // over water the wheels wait for the shore
}
let reloading = false;
const actions: Actions = {
  play() { if (reloading) return; st.playing = true; st.paused = false; ui.show('play'); },
  pause(on) { st.paused = on; },
  setForm,
  equip(id) { const v = VARIANTS.find(x => x.id === id); if (!v || !profile().owned.includes(id)) return; garage.equip(id); store.patch({ equipped: { ...profile().equipped, [v.form]: id } }); },
  buy(id) { const v = VARIANTS.find(x => x.id === id); if (!v || profile().owned.includes(id) || profile().level < v.level || !store.spend(v.price)) return false; store.own(id); actions.equip(id); return true; },
  startMission(id) { missions.start(id); },
  abandonMission() { missions.abandon(); },
  travel(x, z) { if (world.police?.state.stars) return; // no fast travel out of a chase
    const h = world.nearestRoad(x, z); placeAt(h.x, h.z, h.yaw, sim.land); st.playing = true; st.paused = false; ui.show('play'); },
  setCamera(m) { st.camMode = m; },
  setQuality(qv) { store.patch({ settings: { ...profile().settings, quality: qv } }); if (qv === 'high') setLevel(0); else if (qv === 'low') setLevel(4); },
  reset() { const h = world.nearestRoad(sim.pos.x, sim.pos.z); placeAt(h.x, h.z, h.yaw, sim.land); },
  // a new seed is a new country, so the page starts again; the flag makes it go straight into play
  newGame(seed) { store.reset(); store.patch({ seed }); store.save(); sessionStorage.setItem('shiftlands.autoplay', '1'); reloading = true; location.href = location.pathname; },
};
boot(0.6, 'Drawing the instruments');
const ui = UIModule.createUI($('ui'), { world, missions, store, garage, variants: VARIANTS, actions });
(UIModule as any).onUiSound?.((k: 'move' | 'select' | 'back' | 'deny' | 'buy') => audio.ui(k));
const touchInput: (() => { throttle: number; steer: number; pitch: number; boost: boolean; brake: number } | null) | undefined = (UIModule as any).touchInput;

// ---------------- input
const keys = new Set<string>(); let override: Partial<Input> | null = null;
const look = { yaw: 0, pitch: 0, drag: false, idle: 9 };
const cam = { yaw: spawn.yaw, pitch: 0, dist: 7.5, h: 2.1, fov: 58, lift: 0 };
const k = (...c: string[]) => c.some(x => keys.has(x)) ? 1 : 0;
function input(): Input {
  if (!st.playing || st.paused || ui.capturing) return { throttle: 0, steer: 0, pitch: 0, boost: false, brake: false };
  if (bust.t > 0) return { throttle: 0, steer: 0, pitch: 0, boost: false, brake: true };
  const pad = navigator.getGamepads?.()[0], inv = profile().settings.invertY ? -1 : 1;
  const i: Input = { throttle: k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'), steer: k('KeyA', 'ArrowLeft') - k('KeyD', 'ArrowRight'), pitch: (k('KeyS', 'ArrowDown') - k('KeyW', 'ArrowUp')) * inv, boost: !!k('ShiftLeft', 'ShiftRight'), brake: !!k('ControlLeft', 'KeyX') };
  if (pad) { const dz = (x: number) => Math.abs(x) < 0.12 ? 0 : x; i.steer ||= -dz(pad.axes[0]); i.pitch ||= dz(pad.axes[1]) * inv; i.throttle ||= (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0); i.boost ||= !!pad.buttons[0]?.pressed; }
  const t = touchInput?.(); if (t) { i.throttle = (t.throttle ?? 0) - (t.brake ? 1 : 0) * (sim.s > 0.5 ? 0 : 1); i.steer = -(t.steer ?? 0); i.pitch = (t.pitch ?? 0) * inv; i.boost = !!t.boost; i.brake = !!t.brake && sim.s > 0.5; } // the UI's pad: right is positive there, left here
  return override ? { ...i, ...override } : i;
}
addEventListener('keydown', e => {
  if (e.repeat || e.metaKey || e.altKey || !st.playing || st.paused || ui.capturing) return;
  keys.add(e.code);
  const digit = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code); if (digit >= 0) setForm(FORMS[digit]);
  if (e.code === 'KeyF' || e.code === 'Space') { e.preventDefault(); if (!crash.wrecked) { sim.hold = false; sim.toggle(); } }
  if (e.code === 'KeyC') st.camMode = st.camMode === 'chase' ? 'far' : st.camMode === 'far' ? 'hood' : 'chase';
  if (e.code === 'KeyR') actions.reset();
  // Esc, M and Enter belong to the UI
});
addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
renderer.domElement.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') { look.drag = true; renderer.domElement.setPointerCapture(e.pointerId); } });
addEventListener('pointerup', () => { look.drag = false; look.idle = 0; });
addEventListener('pointermove', e => { if (look.drag) { look.yaw -= e.movementX * 0.005; look.pitch = clamp(look.pitch + e.movementY * 0.004, -0.25, 0.9); } });

// ---------------- frame
const T1 = new THREE.Vector3(), T2 = new THREE.Vector3(), T3 = new THREE.Vector3(), E = new THREE.Euler(0, 0, 0, 'YXZ'), Qv = new THREE.Quaternion(), Qt = new THREE.Quaternion();
const FLIP = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.PI);
const SEAT: Record<Form, [number, number, number]> = { car: [0, 1.16, 0.62], bike: [0, 1.36, 0.1], boat: [0, 1.95, -0.55], jet: [0, 1.32, 2.5] };
const SAND = [0.82, 0.62, 0.42], FOAM = [2.3, 2.15, 1.95], MIST = [1.3, 1.22, 1.1];
const player: PlayerState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, form: 'car', busy: false, alt: 0, grounded: true, onWater: false, onRoad: true, boosting: false };
let readThrottle = 0;
const surface = (x: number, z: number) => Math.max(world.heightAt(x, z), world.WATER);

function tick(dtReal: number) {
  frame.real += dtReal;
  const live = st.playing && !st.paused && ui.screen === 'play';
  sim.advance(live ? dtReal : 0); crash.tick(live ? dtReal : 0);
  const busy = sim.busy, jetT = busy && (sim.form === 'jet' || sim.to === 'jet'), amp = jetT ? 1 : 0.5;
  tl.seek((busy ? sim.p : 0) * DUR);
  const orbit = cine.orbit * amp * (sim.to === 'jet' || sim.to === 'boat' ? 1 : -1), wheels = sim.w('car') + sim.k;
  stunt.scale += ((stunt.on ? 0.42 : 1) - stunt.scale) * (1 - Math.exp(-(stunt.on ? 6 : 3) * dtReal));
  const dt = live ? dtReal * (1 - 0.5 * cine.slow * amp) * crash.timeScale * stunt.scale : 0; // a wreck plays in slow motion; a hard knock holds a moment; a stunt jump flies in it
  const inp = input(); readThrottle = inp.throttle;
  const fwd = T1.set(Math.sin(sim.yaw), 0, Math.cos(sim.yaw));
  if (dt > 1e-5) {
    const px = sim.pos.x, pz = sim.pos.z;
    const c0 = performance.now(); if (!crash.wrecked) sim.step(dt, inp); frame.time += dt;
    // ---- what is solid: faces too steep to climb, buildings, rock and trees. A knock bounces, skids and spins it; a hit
    // harder than the vehicle can take wrecks it (src/vehicles/crash.ts)
    nearSolids(); crash.step(dt, px, pz); lap('sim', c0);
  }
  Object.assign(player, { x: sim.pos.x, y: sim.pos.y, z: sim.pos.z, yaw: sim.yaw, pitch: sim.pitch, roll: sim.roll, speed: sim.speed, form: busy && sim.p > 0.5 ? sim.to : sim.form, busy, alt: sim.pos.y - sim.surfAt(sim.pos.x, sim.pos.z), grounded: sim.grounded, onWater: sim.onWater, onRoad: sim.onRoad, boosting: sim.boost > 0.5, health: dmg.hp / 100 });
  if (live) {
    const c0 = performance.now(); missions.update(dt, player); lap('missions', c0);
    // the missions module keeps the record (distance, top speed, last position) in the save
  }
  // people walk on behind the title screen too; they stop with the game
  world.crowd?.update(st.paused || ui.screen === 'map' || ui.screen === 'garage' || ui.screen === 'journal' ? 0 : live ? dt : dtReal, player, camera);
  // the police: the chase moves with the game; after a bust, back on a road and the chase is over
  world.police?.update(live ? dt : 0, player, { wrecked: crash.wrecked, camera });
  world.traffic?.update(live ? dt : 0, player, { camera });
  // the weather: wet roads grip less; a word when the rain comes
  { const wx = world.weather; sim.rainWet = wx ? wx.wet : 0;
    if (wx && live) { if (wx.rain > 0.5 && !rainSaid) { rainSaid = true; ui.notice?.('map', 'Rain', 'Wet roads: they grip less', ''); } else if (wx.rain < 0.1) rainSaid = false; } }
  if (world.rivals?.state.on && !missions.active) world.rivals.stop();
  world.rivals?.update(live ? dt : 0, player);
  // ---- stunt jumps: off a ramp's lip fast and along it starts one (slow motion while it flies); on landing, how far.
  // The first landing of each past 20 m pays: $150 and $5 a metre
  if (live && world.jumpsNear && (sim.form === 'car' || sim.form === 'bike') && !busy) {
    stunt.cool -= dtReal;
    if (!stunt.on && stunt.cool <= 0 && !sim.grounded && !crash.wrecked) {
      for (const j of world.jumpsNear(sim.pos.x, sim.pos.z, 40)) {
        const along = (sim.pos.x - j.x) * j.dx + (sim.pos.z - j.z) * j.dz, across = Math.abs((sim.pos.x - j.x) * j.dz - (sim.pos.z - j.z) * j.dx);
        const v = sim.speed * (Math.sin(sim.yaw) * j.dx + Math.cos(sim.yaw) * j.dz);
        if (along > -1 && along < 6 && across < 5 && v > 12) { stunt.on = true; stunt.j = j; stunt.t = 0; stunt.top = 0; break; }
      }
    }
    if (stunt.on) {
      stunt.t += dt; stunt.top = Math.max(stunt.top, sim.alt);
      if ((sim.grounded && stunt.t > 0.25) || crash.wrecked || stunt.t > 8) {
        const j = stunt.j!, dist = Math.round((sim.pos.x - j.x) * j.dx + (sim.pos.z - j.z) * j.dz); stunt.on = false; stunt.cool = 2;
        const done = profile().jumps ?? [];
        if (crash.wrecked || dist < 20) ui.notice?.('stunt', crash.wrecked ? 'Stunt jump: crashed' : `Stunt jump: ${dist} m`, 'Not far enough: land 20 m out', '');
        else if (done.includes(j.id)) ui.notice?.('stunt', `Stunt jump: ${dist} m`, `Done before (${done.length} landed)`, '');
        else { const cash = 150 + 5 * dist; store.patch({ jumps: [...done, j.id] }); store.earn(cash, 40); ui.notice?.('stunt', `Stunt jump! ${dist} m`, `+$${cash}  \u00b7  ${done.length + 1} landed`, ''); audio.ui('buy'); }
      }
    }
  } else if (stunt.on) stunt.on = false;
  // ---- tokens: driven (or flown) through, collected: $25, and $250 more for every tenth
  if ((tokens.t -= dtReal) <= 0 && world.tokensNear) {
    tokens.t = 0.5; const got = new Set(profile().tokens ?? []);
    tokens.list = world.tokensNear(sim.pos.x, sim.pos.z, 320).filter(q => !got.has(q.id)).slice(0, 64).map(q => ({ ...q, y: world.heightAt(q.x, q.z) + 1.25 }));
  }
  { const M = TOK.M, Q = TOK.Q, SC = TOK.S, up = TOK.U;
    tokenMesh.count = tokens.list.length;
    tokens.list.forEach((q, i) => { Q.setFromAxisAngle(up, frame.real * 1.8 + i); T2.set(q.x, q.y + Math.sin(frame.real * 2.2 + i) * 0.18, q.z); M.compose(T2, Q, SC); tokenMesh.setMatrixAt(i, M); });
    if (tokens.list.length) tokenMesh.instanceMatrix.needsUpdate = true;
    if (live && !crash.wrecked) for (const q of tokens.list) {
      if (Math.hypot(sim.pos.x - q.x, sim.pos.z - q.z) > (sim.form === 'jet' ? 5 : 3.2) || Math.abs(sim.pos.y + 0.6 - q.y) > 4) continue;
      const have = [...(profile().tokens ?? []), q.id], bonus = have.length % 10 === 0 ? 250 : 0;
      store.patch({ tokens: have }); store.earn(25 + bonus, 10); audio.ui('buy');
      ui.notice?.('check', `Token found: ${have.length}`, bonus ? `+$${25 + bonus}: every tenth pays $250 more` : '+$25', '');
      T2.set(q.x, q.y, q.z); for (let k = 0; k < 24; k++) { T3.set((Math.random() - 0.5) * 6, Math.random() * 5, (Math.random() - 0.5) * 6); sparks.emit(T2, T3, { size: 0.08, grow: -0.06, life: 0.5 + Math.random() * 0.4, alpha: 1, color: [3, 2.2, 0.6], drag: 1.6 }); }
      tokens.list = tokens.list.filter(o => o !== q); break;
    }
  }
  // the engine fire's countdown: then it blows apart; and once a wreck is rebuilt the vehicle is whole again
  if (dmg.burn > 0 && live && (dmg.burn -= dtReal) <= 0) { dmg.burn = 0; if (crash.state === 'ok') crash.force(28); }
  if (dmg.wasWrecked && crash.state === 'ok') mend();
  dmg.wasWrecked = crash.state !== 'ok';
  if (report.t > 0 && live && (report.t -= dtReal) <= 0) { world.police?.crime(report.x, report.z); ui.notice?.('bolt', 'A witness called the police', 'Someone saw you ram that car', 'wnt'); }
  // a respray shop: onto its forecourt slowly, on wheels. Wanted, and they cannot see you: they lose you, for cash.
  // Punctured tyres are mended either way
  if (live && (shop.t -= dtReal) <= 0 && world.shopsNear && (sim.form === 'car' || sim.form === 'bike') && !busy) {
    shop.t = 0.25;
    const ps = world.police?.state, stars = ps?.stars ?? 0, at = world.shopsNear(sim.pos.x, sim.pos.z, 25).find(s => Math.abs(sim.pos.x - s.x) < 4.2 && Math.abs(sim.pos.z - s.z) < 5.5);
    if (!at) shop.said = false;
    else if (Math.abs(sim.speed) < 7 && (stars > 0 || sim.flat > 0 || dmg.hp < 100)) {
      if (stars > 0 && ps!.seen) { if (!shop.said) { shop.said = true; ui.notice?.('bolt', 'They can see you', 'Lose the police first, then come back', 'wnt'); } }
      else {
        const cost = Math.min(profile().cash, (stars > 0 ? 100 + 60 * stars : 0) + (sim.flat > 0 ? 40 : 0) + Math.round((100 - dmg.hp) * 1.5 / 5) * 5);
        if (cost > 0) store.patch({ cash: profile().cash - cost });
        if (stars > 0) world.police!.lose();
        const fixed = dmg.hp < 100; sim.flat = 0; mend(); shop.t = 5; shop.said = true; audio.ui('buy');
        ui.notice?.('gear', stars > 0 ? `Resprayed \u2212${'$' + cost}` : fixed ? `Repaired \u2212${'$' + cost}` : `New tyres \u2212${'$' + cost}`, stars > 0 ? 'The police have lost you' : 'Good as new', 'dmg');
      }
    }
  }
  if (bust.t > 0 && live && (bust.t -= dtReal) <= 0) { world.police?.clear(); const h = world.nearestRoad(sim.pos.x, sim.pos.z); placeAt(h.x, h.z, h.yaw, sim.land); }

  fleet.place(sim.pos, sim.pitch, sim.yaw, sim.roll); fleet.animate({ sim, t: frame.time, throttle: inp.throttle }); fleet.show(sim.form, sim.to, sim.p);
  crash.apply(dt); // the pieces of a wreck, flying apart or flying home
  for (const f of FORMS) { const r = fleet.crafts[f].root; if (r.visible !== (r.parent === fleet.group)) { if (r.visible) fleet.group.add(r); else fleet.group.remove(r); } }
  for (const f of FORMS) wholes[f].set(warm > 0 ? warm % 2 === 0 : !((busy && (f === sim.form || f === sim.to)) || (crash.wrecked && f === sim.form)));

  // ---- glow, burners
  const fly = clamp((sim.s - 0.1) / 0.8, 0, 1), power = crash.wrecked ? 0 : fly * (0.55 + 0.45 * sim.boost) + (sim.dir > 0 ? 0.25 * Math.sin(Math.PI * sim.s) : 0);
  fleet.glow.energy = Math.max(cine.energy, crash.energy); fleet.glow.burner = Math.min(1, power * 1.1); fleet.applyGlow();
  plumes.forEach(p => p.set(Math.min(1, power), sim.boost)); burnLight.intensity = power * (60 + 160 * sim.boost);
  // fire thrust (FIRE builds): as strong as the boost, less with the throttle off; embers from each pipe
  const fire = live && !crash.wrecked && !busy && (sim.form === 'car' || sim.form === 'bike') ? sim.boost * (inp.throttle > 0 ? 1 : 0.55) : 0;
  for (const q of flames) {
    const p = q.form === sim.form ? fire : 0; q.f.set(p);
    if (p > 0.3 && dt > 1e-5 && Math.random() < dt * 28 * p) {
      q.at.getWorldPosition(T2); T3.copy(fwd).multiplyScalar(-(5 + Math.random() * 5)).addScaledVector(fwd, sim.speed * 0.8); T3.x += (Math.random() - 0.5) * 2; T3.y += Math.random() * 1.5; T3.z += (Math.random() - 0.5) * 2;
      sparks.emit(T2, T3, { size: 0.05, grow: -0.05, life: 0.25 + Math.random() * 0.25, alpha: 1, color: [3, 1.3, 0.35], drag: 2.5 });
    }
  }

  // ---- particles
  if (dt > 1e-5) {
    const wspd = Math.abs(sim.speed);
    if (sim.grounded && !sim.onWater && wspd > 3 && wheels > 0.8) {
      const rate = Math.min(1, wspd / 45) * (sim.onRoad ? 0.3 : 1);
      for (const w of fleet.crafts[sim.k > 0.5 ? 'bike' : 'car'].rear) if (Math.random() < rate * dt * 70) {
        w.getWorldPosition(T2); T2.y -= 0.28; T3.copy(fwd).multiplyScalar(-sim.speed * 0.12); T3.x += (Math.random() - 0.5) * 2.2; T3.y += 0.6 + Math.random() * 1.6; T3.z += (Math.random() - 0.5) * 2.2;
        dust.emit(T2, T3, { size: 0.5 + Math.random() * 0.5, grow: sim.onRoad ? 2.2 : 3.6, life: 1.4 + Math.random() * 1.2, alpha: sim.onRoad ? 0.1 : 0.24, color: SAND, drag: 1.1 });
      }
    }
    if (sim.s > 0.05 && sim.alt < 16 && !crash.wrecked) { // downwash kicks dust (or mist) off the surface
      const n = (1 - sim.alt / 16) * (0.4 + power) * dt * 110, col = sim.depth > 0 ? MIST : SAND;
      for (let i = 0; i < n; i++) if (Math.random() < n) {
        const a = Math.random() * 6.28, r = 1 + Math.random() * 3.5; T2.copy(sim.pos).addScaledVector(fwd, -3 - Math.random() * 6); T2.x += Math.cos(a) * r; T2.z += Math.sin(a) * r; T2.y = sim.surfAt(T2.x, T2.z) + 0.2;
        T3.set(Math.cos(a) * 5, 1.5 + Math.random() * 3, Math.sin(a) * 5).addScaledVector(fwd, sim.speed * 0.2);
        dust.emit(T2, T3, { size: 0.8 + Math.random(), grow: 5, life: 1.6 + Math.random() * 1.4, alpha: 0.2, color: col, drag: 1.3 });
      }
    }
    if (sim.landed > 0.5) for (let i = 0; i < (sim.onWater ? 14 : 6); i++) {
      const a = Math.random() * 6.28; T2.copy(sim.pos); T2.y += 0.2;
      if (sim.onWater) { T3.set(Math.cos(a) * 6, 5 + Math.random() * 7, Math.sin(a) * 6).addScaledVector(fwd, sim.speed * 0.5); spray.emit(T2, T3, { size: 0.25 + Math.random() * 0.3, grow: 1.5, life: 1.2, alpha: 0.6, color: FOAM, drag: 0.6, g: 12 }); }
      else { T3.set(Math.cos(a) * 7, 1 + Math.random() * 2, Math.sin(a) * 7).addScaledVector(fwd, sim.speed * 0.4); dust.emit(T2, T3, { size: 1, grow: 5, life: 1.8, alpha: 0.3, color: SAND, drag: 1.6 }); }
    }
    const sternX = sim.pos.x - fwd.x * 2.8, sternZ = sim.pos.z - fwd.z * 2.8;
    if (sim.onWater && sim.grounded && wspd > 3) { // bow spray off both sides and a rooster tail
      const rate = Math.min(1, wspd / 35), rx = Math.cos(sim.yaw), rz = -Math.sin(sim.yaw), bowAt = 2.3 - 2.2 * sim.plane;
      for (const side of [-1, 1]) for (let i = 0; i < 7; i++) if (Math.random() < rate * dt * 110) {
        const along = bowAt - Math.random() * 2.2;
        T2.set(sim.pos.x + fwd.x * along + rx * side, world.WATER + 0.05, sim.pos.z + fwd.z * along + rz * side);
        T3.set(rx * side * (2.5 + wspd * 0.11) * (0.6 + Math.random() * 0.8), 1.2 + wspd * 0.075 * Math.random(), rz * side * (2.5 + wspd * 0.11) * (0.6 + Math.random() * 0.8)).addScaledVector(fwd, sim.speed * 0.72);
        spray.emit(T2, T3, { size: 0.05 + Math.random() * 0.1, grow: 0.55, life: 0.45 + Math.random() * 0.55, alpha: 0.3, color: FOAM, drag: 0.9, g: 9 });
      }
      const jets = Math.max(0, readThrottle) * (0.5 + sim.boost) * sim.b;
      if (jets > 0.05) for (const n of fleet.crafts.boat.nozzles) for (let i = 0; i < 4; i++) if (Math.random() < jets * dt * 90) {
        n.getWorldPosition(T2); T2.y = world.WATER + 0.05;
        T3.copy(fwd).multiplyScalar(sim.speed * 0.55 - 7 - sim.boost * 6); T3.y = 2.2 + Math.random() * 2.5 + sim.boost * 3; T3.x += (Math.random() - 0.5) * 1.6; T3.z += (Math.random() - 0.5) * 1.6;
        spray.emit(T2, T3, { size: 0.06 + Math.random() * 0.08, grow: 0.8, life: 0.6 + Math.random() * 0.5, alpha: 0.3, color: FOAM, drag: 0.5, g: 11 });
      }
    }
    wake.update(dt, sternX, sternZ, sim.yaw, sim.onWater && sim.grounded ? Math.min(1, wspd / 14) * (0.35 + 0.65 * sim.b) : 0, sim.speed);
    if (sim.s >= 1 && !crash.wrecked && (Math.abs(sim.latG) > 1.6 || sim.boost > 0.6)) for (const w of fleet.crafts.jet.tips) { w.getWorldPosition(T2); T3.set(0, 0, 0); dust.emit(T2, T3, { size: 0.16, grow: 0.5, life: 0.7, alpha: 0.2, color: [1, 0.96, 0.9], drag: 0.2 }); }
    if (busy && sim.p > 0.12 && sim.p < 0.88) { // sparks while the parts are in the air
      const n = Math.sin(Math.PI * sim.p) * dt * 220;
      for (let i = 0; i < n; i++) if (Math.random() < n) {
        T2.copy(sim.pos).add(T3.set((Math.random() - 0.5) * 3.4, 0.2 + Math.random() * 1.8, (Math.random() - 0.5) * 6).applyAxisAngle(THREE.Object3D.DEFAULT_UP, sim.yaw));
        T3.set((Math.random() - 0.5) * 7, Math.random() * 4, (Math.random() - 0.5) * 7).addScaledVector(fwd, sim.speed * 0.9);
        sparks.emit(T2, T3, { size: 0.06, grow: -0.05, life: 0.35 + Math.random() * 0.45, alpha: 1, color: [3, 1.1, 0.3], drag: 1.2 });
      }
    }
    // damage: smoke from the engine under 60 %, black under 30 %, flames under 12 % (and while it burns)
    if ((sim.form === 'car' || sim.form === 'bike') && !busy && !crash.wrecked && dmg.hp < 60) {
      const c = fleet.crafts[sim.form], eng = c.pieces.find(pc => /engine cover|engine block/.test(pc.node.name)) ?? c.pieces[0];
      T2.copy(eng.cl).applyMatrix4(eng.node.matrixWorld); T2.y += 0.25;
      const w = (60 - dmg.hp) / 60, black = dmg.hp < 30 ? 1 : 0;
      if (Math.random() < dt * (6 + 16 * w)) { T3.set((Math.random() - 0.5) * 0.8, 1.2 + Math.random() * 1.4, (Math.random() - 0.5) * 0.8).addScaledVector(fwd, sim.speed * 0.6); dust.emit(T2, T3, { size: 0.45, grow: 1.4 + w, life: 1.4 + w, alpha: 0.28 + 0.2 * w, color: black ? [0.05, 0.05, 0.055] : [0.42, 0.42, 0.44], drag: 1.1 }); }
      if ((dmg.hp < 12 || dmg.burn > 0) && Math.random() < dt * (dmg.burn > 0 ? 70 : 35)) { T3.set((Math.random() - 0.5) * 1.2, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 1.2).addScaledVector(fwd, sim.speed * 0.7); sparks.emit(T2, T3, { size: 0.3 + Math.random() * 0.25, grow: -0.25, life: 0.35 + Math.random() * 0.3, alpha: 1, color: [3, 1.15 + Math.random() * 0.4, 0.22], drag: 1.4 }); }
    }
    // wet roads: spray off the wheels
    if (sim.rainWet > 0.3 && sim.grounded && !sim.onWater && Math.abs(sim.speed) > 8 && !busy && !crash.wrecked && (sim.form === 'car' || sim.form === 'bike')) for (const w of fleet.crafts[sim.form].rear) if (Math.random() < dt * 30 * sim.rainWet) {
      w.getWorldPosition(T2); T2.y -= 0.2; T3.copy(fwd).multiplyScalar(sim.speed * 0.35); T3.x += (Math.random() - 0.5) * 2.5; T3.y = 0.8 + Math.random() * 1.6; T3.z += (Math.random() - 0.5) * 2.5;
      spray.emit(T2, T3, { size: 0.35, grow: 1.6, life: 0.6 + Math.random() * 0.4, alpha: 0.22, color: [0.75, 0.78, 0.82], drag: 2.2, g: 3 });
    }
    // punctured tyres: sparks from the rims
    if (sim.flat > 0 && sim.grounded && Math.abs(sim.speed) > 4 && !busy && !crash.wrecked) for (const w of fleet.crafts[sim.form].rear) if (Math.random() < dt * 26) {
      w.getWorldPosition(T2); T2.y -= 0.25; T3.copy(fwd).multiplyScalar(-sim.speed * 0.4); T3.x += (Math.random() - 0.5) * 3; T3.y = Math.random() * 2.5; T3.z += (Math.random() - 0.5) * 3;
      sparks.emit(T2, T3, { size: 0.05, grow: -0.04, life: 0.25 + Math.random() * 0.3, alpha: 1, color: [3, 1.4, 0.4], drag: 1.6 });
    }
    dust.update(dt); sparks.update(dt); spray.update(dt);
  }

  // ---- camera: on the title screen it circles the vehicle; in play it chases, lagging in angle only
  const jet = clamp((sim.s - 0.3) / 0.6, 0, 1), sp = Math.abs(sim.speed), co = cine.orbit * amp, idle = !st.playing ? 1 : 0, far = st.camMode === 'far' ? 1 : 0;
  look.idle += dtReal; if (!look.drag && look.idle > 1.2) { look.yaw = dampf(look.yaw, 0, 2.5, dtReal); look.pitch = dampf(look.pitch, 0, 2.5, dtReal); }
  cam.yaw = dampAngle(cam.yaw, sim.yaw, sim.s >= 1 ? 2.6 : 4.2, dtReal); cam.pitch = dampf(cam.pitch, sim.pitch * jet, 2.4, dtReal);
  cam.dist = dampf(cam.dist, 6.4 + jet * 5.2 + sim.b * 2.6 - sim.k * 1.9 + sp * 0.012 + co * 2.6 + far * 9 + idle * 3, 3, dtReal); cam.h = dampf(cam.h, 1.7 + jet * 1.3 + sim.b * 0.7 - sim.k * 0.2 + co * 0.5 + far * 4, 3, dtReal);
  cam.fov = dampf(cam.fov, 54 + Math.min(26, sp * 0.16) + sim.boost * 7 + cine.punch * 9 - idle * 10, 4, dtReal);
  const a = cam.yaw + look.yaw + orbit * 1.05 + idle * (2.4 + frame.real * 0.07), el = look.pitch + 0.02 - cam.pitch * 0.75 + far * 0.12, cd = Math.cos(el) * cam.dist;
  camera.position.set(sim.pos.x - Math.sin(a) * cd, sim.pos.y + cam.h + Math.sin(el) * cam.dist, sim.pos.z - Math.cos(a) * cd);
  const shake = live ? (sp / 190) ** 2 * 0.05 + sim.landed * 0.12 + cine.punch * 0.05 + sim.shock * 0.22 : 0;
  camera.position.x += Math.sin(frame.time * 53) * shake; camera.position.y += Math.sin(frame.time * 67 + 1) * shake;
  camera.position.y = Math.max(camera.position.y, sim.surfAt(camera.position.x, camera.position.z) + 0.55); // (up on the viaduct: its deck)
  camera.position.y += carLift(dtReal);
  T2.copy(sim.pos).addScaledVector(fwd, 2.5 * (1 - co) * (1 - idle)); T2.y += 0.95 + jet * 0.5 + Math.sin(sim.pitch) * 6 * jet;
  camera.up.set(0, 1, 0); camera.lookAt(T2); camera.rotation.z += -sim.roll * 0.25 * jet;
  let fov = cam.fov;
  if (st.camMode === 'hood' && st.playing) { // the eyes ride with the vehicle
    const cur = fleet.crafts[sim.p > 0.5 ? sim.to : sim.form];
    E.set(-sim.pitch + cur.body.rotation.x * 0.6, sim.yaw, sim.roll + cur.body.rotation.z * 0.8); Qv.setFromEuler(E);
    T3.set(0, 0, 0); for (const f of FORMS) { const w = sim.w(f); if (w > 0) { T3.x += SEAT[f][0] * w; T3.y += SEAT[f][1] * w; T3.z += SEAT[f][2] * w; } }
    camera.position.copy(T3.applyQuaternion(Qv).add(sim.pos)); E.set(-look.pitch * 0.8, look.yaw, 0); camera.quaternion.copy(Qv.multiply(FLIP).multiply(Qt.setFromEuler(E)));
    fov = 66 + Math.min(18, sp * 0.1) + sim.boost * 6;
  }
  if (Math.abs(camera.fov - fov) > 0.02) { camera.fov = fov; camera.updateProjectionMatrix(); }
  crash.view(camera, live ? dtReal : 0); // during a wreck: a camera off to the side watches the pieces, then hands back

  blob.visible = (!world.sun.castShadow || warm > 0) && crash.state !== 'scatter';
  if (blob.visible) {
    const len = 4.6 + sim.s * 9 + sim.b * 2 - sim.k * 1.8, wid = 2.3 + sim.s * 8 + sim.b * 0.6 - sim.k * 1.3, up = clamp(1 - sim.alt / 60, 0, 1), sh = Math.hypot(world.sunDir.x, world.sunDir.z) || 1, ox = -world.sunDir.x / sh * (1.1 + sim.alt * 0.35), oz = -world.sunDir.z / sh * (1.1 + sim.alt * 0.35);
    blob.position.set(sim.pos.x + ox, sim.surfAt(sim.pos.x + ox, sim.pos.z + oz) + 0.06, sim.pos.z + oz); blob.rotation.set(sim.grounded ? -sim.pitch : 0, sim.yaw, sim.grounded ? sim.roll : 0); blob.scale.set(wid * 1.9, 1, len * 1.55);
    (blob.material as THREE.MeshBasicMaterial).opacity = up * up;
  }
  let c1 = performance.now(); world.update(sim.pos, dtReal, warm > 0); c1 = lap('world', c1);
  ui.update(dtReal, player, frame.fps); lap('ui', c1);
  audio.update(dtReal, player, { throttle: crash.wrecked ? 0 : readThrottle, rebuild: busy ? sim.p : crash.progress, paused: !live }); // the wreck's rebuild sounds like a rebuild
  { // the siren: as loud as the nearest unit in the chase is near
    const ps = world.police?.state; let g = 0;
    if (ps && ps.stars > 0 && live) for (const u of ps.units) g = Math.max(g, 1 - Math.hypot(u.x - sim.pos.x, u.z - sim.pos.z) / (u.kind === 'heli' ? 500 : 320));
    audio.siren?.(g);
  }
}

/** How far the chase camera rises to keep clear of a patrol car behind the vehicle. A chasing car rams from behind, right
 *  where the camera hangs: inside it the camera saw its light bar from within and lost the player. Points along the boom
 *  (from 40 % of the way out to the camera) are tested against each car's box; one near a point lifts the camera so its
 *  line to the vehicle passes over that car's roof. Smoothed: up quickly, down slowly. */
const BOOM = [0.4, 0.6, 0.8, 1], ROOF_TOP = 2.05;
function carLift(dt: number) {
  const mv = allMovers; let want = 0;
  if (mv && st.camMode !== 'hood' && crash.state === 'ok') {
    const px = sim.pos.x, pz = sim.pos.z, eye = 0.95, hNow = camera.position.y - sim.pos.y;
    for (const m of mv) {
      if (!m.on || Math.abs(m.x - px) > 30 || Math.abs(m.z - pz) > 30) continue;
      const s = Math.sin(m.yaw), c = Math.cos(m.yaw);
      for (const t of BOOM) {
        const dx = px + (camera.position.x - px) * t - m.x, dz = pz + (camera.position.z - pz) * t - m.z;
        const out = Math.max(Math.abs(dx * s + dz * c) - m.hz, Math.abs(dx * c - dz * s) - m.hx, 0); // how far outside its box
        if (out >= 1.2) continue;
        const need = eye + (ROOF_TOP + 0.4 - eye) / t; // the camera's height for its line to the vehicle to clear the roof there
        want = Math.max(want, (need - hNow) * (1 - out / 1.2));
      }
    }
  }
  cam.lift = dampf(cam.lift, clamp(want, 0, 4), want > cam.lift ? 9 : 2.2, dt);
  return cam.lift;
}

/** quality steps, cheapest loss first: 0 full, 1 lower resolution, 2 a soft patch instead of the shadow map, 3 no bloom, 4 lowest resolution */
function setLevel(lv: number) { frame.level = lv; document.documentElement.classList.toggle('lite', lv >= 3); // the glass blur behind panels goes with the bloom
  const top = Math.min(devicePixelRatio, 1.25); pr = Math.min(top, [top, 0.8, 0.8, 0.8, 0.62][lv]); renderer.setPixelRatio(pr); world.sun.castShadow = lv < 4; /* (city) shadows matter more than resolution or bloom: they go last */ frame.nopost = lv >= 3; }
if (q.has('q')) setLevel(clamp(+q.get('q')!, 0, 4)); else if (q.has('low') || profile().settings.quality === 'low') setLevel(4); else if (lowQ || gov.floor) setLevel(2); // the light world and integrated graphics start mid-way (no shadow map) and the governor takes it from there

// Warm-up: everything is drawn once behind the loading screen, then we wait for the GPU, so nothing compiles mid-drive.
let warm = 6, gpuReady = false, slow = 0;
const gpu = { frames: 0, busy: false, all: [] as number[] };
placeAt(spawn.x, spawn.z, spawn.yaw, profile().last?.form);
boot(0.75, 'Compiling the world');
renderer.setAnimationLoop(now => {
  const dt = clamp((now - frame.last) / 1000, 0, 0.05); frame.last = now; engine.update();
  let c2 = performance.now(); if (dt > 0 && !frame.hold) tick(dt); c2 = lap('tick', c2); // hold (tests): only scripted steps move the game
  world.police?.warm(warm > 1); world.traffic?.warm(warm > 1);
  if (warm > 0) { warm--; for (const c of Object.values(fleet.crafts)) { c.root.visible = true; fleet.group.add(c.root); }
    // the mission beacons, rings, gates and buoys: draw each once now, so the first offer does not compile a pipeline mid-drive
    for (const o of missions.group.children as THREE.InstancedMesh[]) { if (warm > 0 && o.isInstancedMesh && o.count === 0) { o.count = 1; o.visible = true; o.userData.warm = 1; } else if (warm === 0 && o.userData.warm) { o.count = 0; o.visible = false; delete o.userData.warm; } }
    if (warm === 0 && !gpuReady) { const dev = (renderer as any).backend?.device; (dev ? dev.queue.onSubmittedWorkDone() : Promise.resolve()).then(() => requestAnimationFrame(() => requestAnimationFrame(ready))); } }
  if (ui.screen === 'garage' && gpuReady) { // the turntable
    if (ui.previewId !== shownPreview) { shownPreview = ui.previewId; turn.clear(); if (shownPreview) turn.add(garage.preview(shownPreview)); }
    turn.rotation.y += dt * 0.35; const wide = innerWidth > innerHeight; stageCam.position.set(wide ? 8.2 : 12.5, 2.6, wide ? 8.2 : 12.5); stageCam.lookAt(0, wide ? -0.7 : 0.2, 0); // the cards sit along the bottom, so the vehicle rides high in the frame
    renderer.render(stage, stageCam);
  } else { if (shownPreview) { shownPreview = null; turn.clear(); garage.clearPreview(); } // leaving the garage frees the preview
    if (post && !frame.nopost) post.render(); else renderer.render(scene, camera); }
  lap('draw', c2);
  if (q.has('gpu')) { // GPU time per frame (timestamp queries), free of vsync. A resolve covers every frame since the one before it.
    gpu.frames++;
    if (!gpu.busy) { gpu.busy = true; const n = gpu.frames; gpu.frames = 0; renderer.resolveTimestampsAsync('render').then(v => { gpu.busy = false; if (v && v > 0 && n > 0) gpu.all.push(v / n); }); }
  }
  // governor: when frames run long, step the quality down; take it back when there is room
  frame.acc += dt; if (++frame.n === 60) {
    frame.ms = frame.acc / 60 * 1000; frame.fps = 1000 / Math.max(1, frame.ms); frame.acc = 0; frame.n = 0;
    if (gpuReady && !q.has('pr') && !q.has('q') && profile().settings.quality === 'auto' && ui.screen === 'play') {
      // down at once when slow; up only after three calm seconds and ten since the last step down. Shadows coming back recompile
      // every material (a few hundred ms), so they come back at most once a session.
      if (frame.ms > 24 && frame.level < 4) { setLevel(frame.level + 1); gov.calm = 0; gov.downAt = now; }
      else if (frame.ms < 14.5 && frame.level > gov.floor) {
        if (++gov.calm >= 3 && now - gov.downAt > 10000 && !(frame.level === 2 && gov.shadowBack >= 1)) { if (frame.level === 2) gov.shadowBack++; setLevel(frame.level - 1); gov.calm = 0; }
      } else gov.calm = 0;
      if (!lowQ && frame.level === 4 && frame.ms > 27 && ++slow > 12) localStorage.setItem('shiftlands.lightworld', '1');
    }
  }
});
function ready() {
  gpuReady = true; frame.last = performance.now(); boot(1, 'Ready');
  $('boot').classList.add('gone'); setTimeout(() => { $('boot').style.display = 'none'; }, 700);
  ui.show('title'); if (q.has('go') || sessionStorage.getItem('shiftlands.autoplay')) { sessionStorage.removeItem('shiftlands.autoplay'); actions.play(); }
}
addEventListener('pagehide', () => store.save());

// ---------------- test hooks (scripts/shot.mjs)
(window as any).__m = {
  audio, gpu, gpuName, lowQ, sim, fleet, world, missions, bust, store, garage, ui, camera, renderer, scene, frame, st, look, actions, player, crash, solids, damage: { get hp() { return dmg.hp; }, hurt, mend }, get ready() { return gpuReady; },
  set(o: any) {
    if (o.play) actions.play();
    if (o.at) placeAt(o.at[0], o.at[1], o.at[2] ?? 0, o.at[3]);
    if (o.travel) actions.travel(o.travel[0], o.travel[1]);
    if (o.form) setForm(o.form);
    if (o.screen) ui.show(o.screen);
    if (o.cam) st.camMode = o.cam;
    if (o.alt !== undefined) { sim.pos.y = world.heightAt(sim.pos.x, sim.pos.z) + o.alt; sim.grounded = false; sim.vy = 0; }
    for (const key of ['speed', 'yaw', 'pitch', 'roll'] as const) if (o[key] !== undefined) sim[key] = o[key];
    if (o.look) { look.yaw = o.look[0]; look.pitch = o.look[1]; look.drag = true; }
    if (o.input !== undefined) override = o.input;
    if (o.hold !== undefined) frame.hold = o.hold;
    if (o.wreck) crash.force(typeof o.wreck === 'number' ? o.wreck : undefined); // wreck it now (true, or how hard in m/s)
    if (o.step) for (let i = 0; i < o.step; i++) tick(1 / 60);
  },
};
