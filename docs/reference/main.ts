// The journey: the whole portfolio as one drive. Each chapter (a company) is a stretch of country with its own vehicle, and the
// vehicle rebuilds itself where one stretch runs into the next. Stops along the way open a panel and hold the moment still.
// Three cameras: chase (third person), trackside (you, seen by a camera standing ahead on the route), seat (first person).
import * as THREE from 'three/webgpu';
import { pass, screenUV, length, smoothstep, float } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { createTimeline, animate, stagger, engine } from 'animejs';
import { buildFleet } from '../morph/fleet';
import { Sim, setTerrain, type Input, type Form } from '../morph/sim';
import { Particles, makePlume, Wake } from '../morph/fx';
import { buildLand } from './land';
import { buildScenery } from './scenery';
import { makeWhole, movingParts } from './whole';
import { terrain, heightAt, surfaceAt, pathX, WATER, Z, STRETCHES, stretchAt } from './route';
import { OWNER, type Fact } from './content';
import { CHAPTERS, STOPS, chapterAt, findHash, type Stop } from './layout';

setTerrain(terrain); // before the first Sim
engine.useDefaultMainLoop = false; // one clock: the render loop drives anime.js
const q = new URLSearchParams(location.search);
const low = q.has('low'), touch = matchMedia('(pointer: coarse)').matches;
const renderer = new THREE.WebGPURenderer({ antialias: !low, forceWebGL: q.has('webgl'), powerPreference: 'high-performance', trackTimestamp: q.has('gpu') });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = +(q.get('exp') ?? 0.4);
renderer.shadowMap.enabled = true;
let pr = Math.min(devicePixelRatio, +(q.get('pr') ?? 1));
renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.35, 60000);
const land = buildLand(scene, low ? { near: 640, seg: 160 } : { fine: q.has('fine') });
land.bakeEnv(renderer, scene);
const scenery = buildScenery(scene), solids = [...land.colliders, ...scenery.colliders];
const fleet = buildFleet(); scene.add(fleet.group); const jetC = fleet.crafts.jet, boatC = fleet.crafts.boat;
const sim = new Sim();
// While a vehicle is whole it is drawn as a handful of merged meshes; its hundreds of pieces come back for a rebuild.
const wholes = Object.fromEntries((Object.keys(fleet.crafts) as Form[]).map(f => {
  const c = fleet.crafts[f], rest = new Sim(), moved = new Sim();
  Object.assign(moved, { latG: 1.2, accel: 9, steer: 0.4, wheelSpin: 2.3, susp: [0.05, -0.04, 0.03, -0.02], landed: 0.6, speed: 40, plane: 0.8, pitch: 0.2, roll: 0.3, boost: 1, afloat: 1, vy: 3, alt: 20 });
  const moving = movingParts(c.root, () => c.animate({ sim: rest, t: 0, throttle: 0, w: 1 }), () => c.animate({ sim: moved, t: 3.7, throttle: 1, w: 1 }));
  return [f, makeWhole(c.root, moving)];
})) as Record<Form, ReturnType<typeof makeWhole>>;
const blob = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!, g = x.createRadialGradient(64, 64, 6, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0.62)'); g.addColorStop(0.55, 'rgba(0,0,0,0.3)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  m.renderOrder = 1; m.rotation.order = 'YXZ'; m.visible = false; scene.add(m); return m;
})();
const dust = new Particles(scene, 700), sparks = new Particles(scene, 260, true), spray = new Particles(scene, 2600), wake = new Wake(scene, WATER + 0.035);
const plumes = jetC.nozzles.map(n => { const p = makePlume(); n.add(p.group); return p; });
const burnLight = new THREE.PointLight(0xff8a3a, 0, 26, 1.6); jetC.body.add(burnLight); burnLight.position.set(0, 0.6, -4.4);

// ---------------- rebuild choreography (anime.js timeline, seeked by the sim clock so it scrubs both ways)
const DUR = 2600;
const cine = { orbit: 0, slow: 0, energy: 0, punch: 0 };
const tl = createTimeline({ autoplay: false, defaults: { ease: 'linear' } })
  .add(cine, { orbit: [{ to: 1, duration: 800, ease: 'inOutSine' }, { to: 1, duration: 800 }, { to: 0, duration: 1000, ease: 'inOutSine' }] }, 0)
  .add(cine, { slow: [{ to: 1, duration: 600, ease: 'outQuad' }, { to: 1, duration: 1200 }, { to: 0, duration: 800, ease: 'inQuad' }] }, 0)
  .add(cine, { energy: [{ to: 1, duration: 1300, ease: 'inOutSine' }, { to: 0, duration: 1300, ease: 'inOutSine' }] }, 0)
  .add(cine, { punch: [{ to: 1, duration: 220, ease: 'outExpo' }, { to: 0, duration: 880, ease: 'inOutQuad' }] }, 1650);

// ---------------- state
type View = 'chase' | 'side' | 'seat';
const VIEWS: View[] = ['chase', 'side', 'seat'], VIEW_NAME: Record<View, string> = { chase: 'Chase', side: 'Trackside', seat: 'Seat' };
const st = { started: false, auto: false, view: 'chase' as View, open: null as Stop | null, chapter: -1, stretch: 0, reading: false, prevZ: 0, ts: 0, sh: 1, showA: 2.45, jumping: false, index: false };
const seen = new Set<number>();
const $ = (id: string) => document.getElementById(id)!;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const wrap = (a: number) => { a %= Math.PI * 2; return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a; };
const dampf = (c: number, t: number, r: number, dt: number) => c + (t - c) * (1 - Math.exp(-r * dt));
const dampAngle = (c: number, t: number, r: number, dt: number) => c + wrap(t - c) * (1 - Math.exp(-r * dt));

// ---------------- input
const keys = new Set<string>(); let override: Partial<Input> | null = null;
const look = { yaw: 0, pitch: 0, drag: false, idle: 9 };
const NEUTRAL: Input = { throttle: 0, steer: 0, pitch: 0, boost: false, brake: false };
const k = (...c: string[]) => c.some(x => keys.has(x)) ? 1 : 0;
const readKeys = (): Input => {
  const pad = navigator.getGamepads?.()[0];
  const i: Input = { throttle: k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'), steer: k('KeyA', 'ArrowLeft') - k('KeyD', 'ArrowRight'), pitch: k('KeyS', 'ArrowDown') - k('KeyW', 'ArrowUp'), boost: !!k('ShiftLeft', 'ShiftRight'), brake: !!k('ControlLeft', 'KeyX') };
  if (pad) { const dz = (x: number) => Math.abs(x) < 0.12 ? 0 : x; i.steer ||= -dz(pad.axes[0]); i.pitch ||= dz(pad.axes[1]); i.throttle ||= (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0); i.boost ||= !!pad.buttons[0]?.pressed; }
  return i;
};
/** The autopilot: holds the centre line at touring speed, and in the air holds the height of the rings. */
const CRUISE: Record<Form, number> = { car: 46, bike: 44, boat: 40, jet: 58 };
function pilot(): Input {
  const sp = Math.abs(sim.speed), L = 16 + sp * 0.7, z = sim.pos.z, flying = sim.s >= 1;
  const lane = !flying && sim.b < 0.5 && !sim.busy ? 2.3 : 0; // on the road it keeps left; oncoming traffic has the other side
  const err = wrap(Math.atan2(pathX(z + L) + lane - sim.pos.x, L) - sim.yaw);
  const zc = z + L * 0.6, curv = Math.abs(pathX(zc + 8) - 2 * pathX(zc) + pathX(zc - 8)) / 64;
  const vt = Math.min(CRUISE[sim.busy ? sim.to : sim.form], Math.sqrt(8 / Math.max(curv, 1e-5)));
  const o: Input = { throttle: sim.speed > vt + 5 ? -1 : sim.speed > vt ? 0 : clamp((vt - sim.speed) * 0.3, 0.15, 1), steer: clamp(err * (flying ? 2.2 : 3.2), -1, 1), pitch: 0, boost: false, brake: flying };
  if (flying) { const want = clamp((surfaceAt(pathX(z + 140), z + 140) + 78 - sim.pos.y) * 0.011, -0.3, 0.38); o.pitch = clamp((want - sim.pitch) * 4, -1, 1) || 0.001; }
  return o;
}
function input(): Input {
  if (st.open || !st.started) return NEUTRAL;
  const m = readKeys(); let i = m;
  if (st.auto) { i = pilot(); if (m.steer) i.steer = m.steer; if (m.throttle) { i.throttle = m.throttle; i.pitch = m.pitch; } i.boost ||= m.boost; if (m.brake) i.brake = true; }
  return override ? { ...i, ...override } : i;
}

// ---------------- post: bloom + soft vignette
let post: THREE.RenderPipeline | null = null;
try {
  const sp = pass(scene, camera); post = new THREE.RenderPipeline(renderer);
  const vig = float(1).sub(smoothstep(float(0.55), float(1.5), length(screenUV.sub(0.5)).mul(2)).mul(0.55));
  const glow = bloom(sp.min(float(6)), 0.16, 0.45, 1.6); glow.setResolutionScale(+(q.get('bloom') ?? 0.3)); // bloom is a blur: a third of the resolution is plenty
  post.outputNode = sp.add(glow).mul(vig);
} catch (e) { console.warn('post off', e); }
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

// ---------------- chapters, stops, travel
const cam = { yaw: 0, pitch: 0, dist: 7.5, h: 2.1, fov: 58 };
const spot = { p: new THREE.Vector3(), z: NaN, side: 1, fov: 30 };
/** put the vehicle on the route at z, in the form that stretch of country calls for */
function placeAt(z: number) {
  const si = stretchAt(z), v = STRETCHES[si].vehicle;
  sim.land = v === 'bike' || v === 'boat' ? 'bike' : 'car';
  sim.reset(z);
  if (v === 'jet') { sim.form = sim.to = 'jet'; sim.pos.y = heightAt(sim.pos.x, z) + 78; sim.grounded = false; sim.speed = 80; }
  else sim.speed = !st.started ? 0 : sim.form === 'boat' ? 24 : 28;
  st.prevZ = z; cam.yaw = sim.yaw; cam.pitch = 0; spot.z = NaN; look.yaw = look.pitch = 0;
  st.stretch = si; enterChapter(chapterAt(z));
}
/** driven into a new stretch of country: the vehicle changes (the water changes it to a boat by itself) */
function enterStretch(si: number) {
  const prev = st.stretch; st.stretch = si; const v = STRETCHES[si].vehicle;
  if (v === 'jet') { sim.land = 'car'; if (sim.goal !== 'jet') { sim.hold = false; sim.want('jet'); } }
  else if (v !== 'boat') {
    sim.land = v;
    if (sim.goal === 'jet') { if (si > prev && STRETCHES[prev].vehicle === 'jet') sim.toggle(); } else if (sim.goal !== 'boat') sim.want(v);
  }
}
/** a new company: the name goes up, the top bar follows */
function enterChapter(ci: number) {
  st.chapter = ci; const c = CHAPTERS[ci];
  $('chap').textContent = [`${String(ci + 1).padStart(2, '0')} / ${String(CHAPTERS.length).padStart(2, '0')}`, c.name, c.role, c.years].filter(Boolean).join(' · ');
  document.querySelectorAll('#route .seg, #rnames span').forEach(e => e.classList.toggle('cur', (e as HTMLElement).dataset.c === String(ci)));
  if (st.started) showCard(ci);
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
/** a row of numbers: the value large, what it measures small */
function facts(box: HTMLElement, list: Fact[] = []) { box.replaceChildren(...list.map(f => { const d = el('div'); d.append(el('b', f.value), el('span', f.label)); return d; })); box.style.display = list.length ? '' : 'none'; }
const tags = (box: HTMLElement, list: string[] = []) => { box.replaceChildren(...list.map(t => el('span', t))); box.style.display = list.length ? '' : 'none'; };
function links(box: HTMLElement, s: Stop) { box.replaceChildren(...(s.links ?? []).map(l => { const a = el('a', l.label + ' ↗'); a.href = l.href; a.target = '_blank'; a.rel = 'noopener'; return a; })); box.style.display = s.links?.length ? '' : 'none'; }
function media(box: HTMLElement, s: Stop) { box.replaceChildren(); box.style.display = s.media ? '' : 'none'; if (s.media) { const i = el('img'); i.src = s.media.src; i.alt = s.media.alt; i.loading = 'lazy'; i.decoding = 'async'; box.append(i); } }
let cardTl: ReturnType<typeof createTimeline> | null = null;
/** the company card: who, what you did there, the headline numbers. It rides over the drive and goes by itself. */
function showCard(ci: number) {
  const c = CHAPTERS[ci];
  $('ck').textContent = `Chapter ${String(ci + 1).padStart(2, '0')} · ${c.place}`; $('ch').textContent = c.name; $('cs').textContent = [c.role, c.years, c.where].filter(Boolean).join(' · ');
  $('cx').textContent = c.summary; facts($('cf'), c.facts);
  cardTl?.pause();
  cardTl = createTimeline()
    .add('#card', { opacity: [0, 1], translateY: [22, 0], duration: 800, ease: 'outExpo' }, 0)
    .add('#cr', { scaleX: [0, 1], duration: 900, ease: 'outExpo' }, 150)
    .add('#cx, #cf > div', { opacity: [0, 1], translateY: [10, 0], delay: stagger(70), duration: 600, ease: 'outQuad' }, 350)
    .add('#card', { opacity: 0, translateY: -14, duration: 600, ease: 'inQuad' }, 5600);
}
/** a project: the moment holds and its panel opens */
function openStop(s: Stop) {
  st.open = s; st.showA = 2.45; seen.add(s.n); land.visit(s.n); keys.clear(); cardTl?.pause(); $('card').style.opacity = '0';
  history.replaceState(null, '', '#' + s.hash);
  document.querySelector(`#route .dot[data-n="${s.n}"]`)?.classList.add('seen');
  const c = CHAPTERS[s.chapter];
  $('pk').textContent = [c.name, s.role, s.when].filter(Boolean).join(' · '); $('pn').textContent = s.of > 1 ? `${s.index + 1} / ${s.of}` : '';
  $('pt').textContent = s.title; $('pl').textContent = s.line; facts($('pf'), s.facts);
  $('pp').replaceChildren(...s.points.map(t => el('li', t))); $('pp').style.display = s.points.length ? '' : 'none';
  tags($('ptags'), s.stack); media($('pm'), s); links($('plinks'), s);
  $('pmore').style.display = s.more?.length ? '' : 'none';
  $('pnext').textContent = s.n < STOPS.length - 1 ? 'Next' : 'Start again';
  const p = $('panel'); p.style.display = 'block'; p.scrollTop = 0;
  animate(p, { opacity: [0, 1], translateX: [touch ? 0 : 36, 0], translateY: [touch ? 30 : 0, 0], duration: 600, ease: 'outExpo' });
  animate('#panel > *', { opacity: [0, 1], translateY: [12, 0], delay: stagger(45, { start: 140 }), duration: 500, ease: 'outQuad' });
}
function closeStop() {
  if (!st.open) return; setCase(false); st.open = null; st.showA = wrap(st.showA);
  const p = $('panel'); animate(p, { opacity: 0, translateX: touch ? 0 : 24, duration: 260, ease: 'inQuad', onComplete: () => { if (!st.open) p.style.display = 'none'; } });
}
/** the long read for the open project */
function setCase(on: boolean) {
  const s = st.open; st.reading = on && !!s; $('case').style.display = st.reading ? 'block' : 'none'; if (!st.reading || !s) return;
  const c = CHAPTERS[s.chapter];
  $('ek').textContent = [c.name, s.role, s.when].filter(Boolean).join(' · '); $('et').textContent = s.title; $('el').textContent = s.line; facts($('ef'), s.facts); media($('em'), s);
  $('eb').replaceChildren(...s.points.map(t => el('p', t, 'pt')), ...(s.more ?? []).map(t => el('p', t))); tags($('etags'), s.stack); links($('elinks'), s);
  $('case').scrollTop = 0; animate('#case .in', { opacity: [0, 1], translateY: [16, 0], duration: 450, ease: 'outExpo' });
}
/** cut to another place on the route, behind a short fade */
function jump(z: number, then?: () => void) {
  if (st.jumping) return; st.jumping = true; closeStop(); setIndex(false);
  const f = $('fade'); f.style.opacity = '1';
  setTimeout(() => { placeAt(z); then?.(); requestAnimationFrame(() => requestAnimationFrame(() => { f.style.opacity = '0'; st.jumping = false; })); }, 470);
}
const approach = (n: number) => STOPS[n].z - (land.markers[n].ring ? 430 : 180);
const jumpToStop = (n: number) => { begin(st.auto); jump(n < STOPS.length ? approach(n) : 0); };
function begin(auto: boolean) {
  setAuto(auto); if (st.started) return; st.started = true; st.showA = wrap(st.showA); document.body.classList.remove('pre');
  animate('#intro', { opacity: 0, duration: 500, ease: 'inQuad', onComplete: () => { $('intro').style.display = 'none'; } });
  showCard(st.chapter);
}
function setAuto(on: boolean) { st.auto = on; $('bauto').classList.toggle('on', on); }
function setView(v: View) { st.view = v; spot.z = NaN; $('bview').textContent = `View · ${VIEW_NAME[v]}`; }
function setIndex(on: boolean) { st.index = on; $('index').style.display = on ? 'block' : 'none'; if (on) animate('#index .in', { opacity: [0, 1], translateY: [16, 0], duration: 450, ease: 'outExpo' }); }

// ---------------- DOM: route bar, index, intro, buttons
{
  const R1 = Z.end + 260, pct = (z: number) => clamp(z / R1, 0, 1) * 100;
  const line = $('rline'), names = $('rnames');
  const chapterStart = (ci: number) => { const z = Math.max(0, CHAPTERS[ci].from); return z + (STRETCHES[stretchAt(z)].vehicle === 'jet' ? 250 : 20); };
  CHAPTERS.forEach((c, i) => {
    const a = pct(Math.max(0, c.from)), b = pct(i < CHAPTERS.length - 1 ? CHAPTERS[i + 1].from : R1);
    const s = el('div', '', 'seg'); s.dataset.c = String(i); s.style.left = a + 0.25 + '%'; s.style.width = b - a - 0.5 + '%'; line.append(s);
    const n = el('span', `${String(i + 1).padStart(2, '0')} ${c.name}`); n.dataset.c = String(i); n.style.width = b - a + '%'; n.title = `${c.name}: go to the start of this chapter`;
    n.onclick = () => { begin(st.auto); jump(chapterStart(i)); }; names.append(n);
  });
  STOPS.forEach(s => { const d = el('button', '', 'dot'); d.dataset.n = String(s.n); d.style.left = pct(s.z) + '%'; d.title = d.ariaLabel = `${CHAPTERS[s.chapter].name}: ${s.title}`; d.onclick = () => jumpToStop(s.n); line.append(d); });
  const me = el('div', '', 'me'); me.id = 'me'; line.append(me);
  (window as any).__pct = pct; (window as any).__chapterStart = chapterStart;

  // the index: the same content as a page. A company, its numbers, then each project with its outcome.
  const list = $('ilist');
  CHAPTERS.forEach(c => {
    const sec = el('section'), head = el('div', '', 'head'), ol = el('ol'), f = el('div', '', 'facts'), tg = el('div', '', 'tags');
    head.append(el('b', c.name), el('span', [c.role, c.years, c.where, c.place].filter(Boolean).join(' · ')));
    facts(f, c.facts); tags(tg, c.stack);
    c.stops.forEach(s => {
      const li = el('li'), tx = el('div'), go = el('button', 'Go there'), meta = [...(s.facts ?? []).map(x => `${x.value} ${x.label}`), ...(s.stack ?? [])].join(' · ');
      tx.append(el('strong', s.title), el('em', s.line)); if (meta) tx.append(el('small', meta));
      go.onclick = () => jumpToStop(s.n); li.append(el('i', String(s.index + 1).padStart(2, '0')), tx, go); ol.append(li);
    });
    sec.append(head, el('p', c.summary), f, tg, ol); list.append(sec);
  });
  $('owner').textContent = OWNER.name; $('ik').textContent = OWNER.line; $('ih').textContent = OWNER.name;
  $('ip').textContent = `${CHAPTERS.length - 1} companies and ${STOPS.length - 1} projects along one road, in a vehicle that rebuilds itself for each stretch of country: car, bike, boat, jet. Drive it, or sit back and be driven.`;
  $('idrive').onclick = () => begin(false); $('iauto').onclick = () => begin(true); $('iindex').onclick = $('bindex').onclick = () => setIndex(!st.index); $('iclose').onclick = () => setIndex(false);
  $('bview').onclick = () => setView(VIEWS[(VIEWS.indexOf(st.view) + 1) % VIEWS.length]); $('bauto').onclick = () => { if (!st.started) begin(true); else setAuto(!st.auto); };
  $('pgo').onclick = () => closeStop(); $('pnext').onclick = () => { const n = st.open ? st.open.n + 1 : 0; jumpToStop(n); };
  $('pmore').onclick = () => setCase(true); $('eclose').onclick = () => setCase(false);
  setView('chase');
  if (touch) { $('idrive').style.display = 'none'; $('iauto').classList.add('go'); } // no steering on a touch screen yet: ride along
}
addEventListener('keydown', e => {
  if (e.repeat || e.metaKey || e.altKey) return;
  if (e.code === 'Escape') { if (st.reading) setCase(false); else if (st.index) setIndex(false); else closeStop(); return; }
  if (e.code === 'KeyI') { setIndex(!st.index); return; }
  if (st.index || st.reading) return;
  if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); if (!st.started) begin(false); else if (st.open) closeStop(); else if (e.code === 'Space') sim.toggle(); return; }
  if (e.code === 'KeyC') return setView(VIEWS[(VIEWS.indexOf(st.view) + 1) % VIEWS.length]);
  if (e.code === 'KeyP') { if (!st.started) begin(true); else setAuto(!st.auto); return; }
  if (!st.started) { if (/^(Key[WASD]|Arrow)/.test(e.code)) begin(false); else return; }
  if (e.code === 'KeyN') { const n = STOPS.find(s => s.z > sim.pos.z + 1 && s !== st.open); return jumpToStop(n ? n.n : STOPS.length); }
  if (st.open) { if (/^(Key[WASD]|Arrow)/.test(e.code)) closeStop(); else return; }
  keys.add(e.code);
  if (e.code === 'KeyF') sim.toggle(); if (e.code === 'KeyB') sim.swap(); if (e.code === 'KeyR') placeAt(sim.pos.z);
});
addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
renderer.domElement.addEventListener('pointerdown', e => { look.drag = true; renderer.domElement.setPointerCapture(e.pointerId); });
addEventListener('pointerup', () => { look.drag = false; look.idle = 0; });
addEventListener('pointermove', e => { if (look.drag) { look.yaw -= e.movementX * 0.005; look.pitch = clamp(look.pitch + e.movementY * 0.004, -0.25, 0.9); } });

const tail = '<br><kbd>C</kbd>camera &nbsp;<kbd>P</kbd>autopilot &nbsp;<kbd>N</kbd>next stop &nbsp;<kbd>I</kbd>index';
const keyHelp: Record<string, string> = {
  car: '<kbd>W</kbd><kbd>S</kbd>throttle / brake &nbsp;<kbd>A</kbd><kbd>D</kbd>steer<br><kbd>Shift</kbd>boost &nbsp;<kbd>F</kbd>fly &nbsp;<kbd>B</kbd>bike' + tail,
  bike: '<kbd>W</kbd><kbd>S</kbd>throttle / brake &nbsp;<kbd>A</kbd><kbd>D</kbd>lean<br><kbd>Shift</kbd>boost &nbsp;<kbd>F</kbd>fly &nbsp;<kbd>B</kbd>car' + tail,
  jet: '<kbd>S</kbd><kbd>W</kbd>climb / dive &nbsp;<kbd>A</kbd><kbd>D</kbd>bank<br><kbd>Shift</kbd>afterburner &nbsp;<kbd>Ctrl</kbd>airbrake &nbsp;<kbd>F</kbd>land' + tail,
  boat: '<kbd>W</kbd><kbd>S</kbd>throttle / astern &nbsp;<kbd>A</kbd><kbd>D</kbd>helm<br><kbd>Shift</kbd>boost &nbsp;<kbd>F</kbd>fly' + tail };
let hudMode = '';
const shownText: Record<string, string> = {};
const put = (id: string, text: string) => { if (shownText[id] !== text) { shownText[id] = text; $(id).textContent = text; } };

// ---------------- frame
const T1 = new THREE.Vector3(), T2 = new THREE.Vector3(), T3 = new THREE.Vector3(), Pc = new THREE.Vector3(), Pv = new THREE.Vector3();
const Qc = new THREE.Quaternion(), Qv = new THREE.Quaternion(), Qt = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), M4 = new THREE.Matrix4();
const FLIP = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.PI);
/** where the eyes are in each vehicle (x, up, forward) */
const SEAT: Record<Form, [number, number, number]> = { car: [0, 1.16, 0.62], bike: [0, 1.36, 0.1], boat: [0, 1.95, -0.55], jet: [0, 1.32, 2.5] };
const FORMS: Form[] = ['car', 'bike', 'boat', 'jet'];
const frame = { last: performance.now(), acc: 0, n: 0, ms: 16, paused: false, time: 0, real: 0, world: 0, off: false, nopost: false, level: 0, cpuTick: 0, cpuDraw: 0, gpu: 0, gpuFrames: 0, gpuBusy: false, gpuAll: [] as number[] };
let readThrottle = 0;
const SAND = [0.82, 0.62, 0.42], FOAM = [2.3, 2.15, 1.95], MIST = [1.3, 1.22, 1.1];

function tick(dtReal: number) {
  frame.real += dtReal;
  const held = !!st.open || !st.started;
  st.ts = held ? Math.max(st.started ? 0.012 : 0, dampf(st.ts, 0, 7, dtReal)) : dampf(st.ts, 1, 3.5, dtReal); if (!held && st.ts > 0.995) st.ts = 1;
  sim.advance(dtReal * st.ts);
  // the cinematic layer follows the rebuild; changes that stay on the surface get a lighter touch
  const busy = sim.busy, jetT = busy && (sim.form === 'jet' || sim.to === 'jet'), amp = jetT ? 1 : 0.5;
  tl.seek((busy ? sim.p : 0) * DUR);
  const orbit = cine.orbit * amp * (sim.to === 'jet' || sim.to === 'boat' ? 1 : -1), wheels = sim.w('car') + sim.k;
  const dt = dtReal * st.ts * (1 - 0.5 * cine.slow * amp);
  const inp = input(); readThrottle = inp.throttle;
  if (dt > 1e-5) {
    const px = sim.pos.x, pz = sim.pos.z;
    sim.step(dt, inp); frame.time += dt;
    // ---- what bounds the world
    if (sim.s < 0.3 && !sim.onWater) { // a face too steep to climb stops wheels (canyon walls, cliffs round the lake), from any angle
      const x = sim.pos.x, z = sim.pos.z, slope = Math.hypot(heightAt(x + 1, z) - heightAt(x - 1, z), heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
      if (slope > 1.15 && heightAt(x, z) > heightAt(px, pz) - 0.01 && sim.pos.y < heightAt(x, z) + 1.5) { sim.pos.x = px; sim.pos.z = pz; sim.speed *= -0.2; }
    }
    for (const c of solids) { // rock, buildings and towers are solid
      const dx = sim.pos.x - c.x, dz = sim.pos.z - c.z, d2 = dx * dx + dz * dz;
      if (d2 < c.r * c.r && sim.pos.y < c.top) { const d = Math.sqrt(d2) || 1; sim.pos.x = c.x + dx / d * c.r; sim.pos.z = c.z + dz / d * c.r; sim.speed *= Math.exp(-4 * dt); }
    }
    if (sim.alt < 3) for (const c of scenery.traffic) if (c.on) { // so is the traffic
      const dx = sim.pos.x - c.x, dz = sim.pos.z - c.z, d2 = dx * dx + dz * dz;
      if (d2 < 4.6) { const d = Math.sqrt(d2) || 1; sim.pos.x = c.x + dx / d * 2.15; sim.pos.z = c.z + dz / d * 2.15; sim.speed *= Math.exp(-6 * dt); }
    }
    { // wander too far from the route and it brings you back
      const lat = Math.abs(sim.pos.x - pathX(sim.pos.z)), lim = sim.s > 0.5 ? 1500 : 800; frame.off = lat > lim;
      if (lat > lim + 220 && !st.jumping) jump(clamp(sim.pos.z, 0, Z.end));
    }
    const z = sim.pos.z;
    if (!st.jumping) {
      const si = stretchAt(z); if (si !== st.stretch) enterStretch(si);
      const ci = chapterAt(z); if (ci !== st.chapter) enterChapter(ci);
      for (const s of STOPS) { const tz = s.z - (land.markers[s.n].ring ? 75 : 13); if (st.prevZ < tz && z >= tz && Math.abs(sim.pos.x - pathX(s.z)) < (land.markers[s.n].ring ? 600 : 140)) { openStop(s); break; } }
      if (z > Z.max - 380 || z < Z.min + 120) jump(0);
    }
    st.prevZ = z;
  }

  fleet.place(sim.pos, sim.pitch, sim.yaw, sim.roll); fleet.animate({ sim, t: frame.time, throttle: inp.throttle }); fleet.show(sim.form, sim.to, sim.p);
  for (const f of FORMS) wholes[f].set(warm > 0 ? warm % 2 === 0 : !(sim.busy && (f === sim.form || f === sim.to)));

  // glow, burners
  const fly = clamp((sim.s - 0.1) / 0.8, 0, 1);
  const power = fly * (0.55 + 0.45 * sim.boost) + (sim.dir > 0 ? 0.25 * Math.sin(Math.PI * sim.s) : 0);
  fleet.glow.energy = cine.energy; fleet.glow.burner = Math.min(1, power * 1.1); fleet.applyGlow();
  plumes.forEach(p => p.set(Math.min(1, power), sim.boost)); burnLight.intensity = power * (60 + 160 * sim.boost);

  // particles
  const fwd = T1.set(Math.sin(sim.yaw), 0, Math.cos(sim.yaw));
  if (dt > 1e-5) {
    if (sim.grounded && !sim.onWater && Math.abs(sim.speed) > 3 && wheels > 0.8) {
      const rate = Math.min(1, Math.abs(sim.speed) / 45) * (sim.onRoad ? 0.35 : 1);
      for (const w of fleet.crafts[sim.k > 0.5 ? 'bike' : 'car'].rear) if (Math.random() < rate * dt * 70) {
        w.getWorldPosition(T2); T2.y -= 0.28;
        T3.copy(fwd).multiplyScalar(-sim.speed * 0.12).add(new THREE.Vector3((Math.random() - 0.5) * 2.2, 0.6 + Math.random() * 1.6, (Math.random() - 0.5) * 2.2));
        dust.emit(T2, T3, { size: 0.5 + Math.random() * 0.5, grow: sim.onRoad ? 2.2 : 3.6, life: 1.4 + Math.random() * 1.2, alpha: sim.onRoad ? 0.1 : 0.26, color: SAND, drag: 1.1 });
      }
    }
    if (sim.s > 0.05 && sim.alt < 16) { // downwash kicks sand (or mist) off the surface
      const n = (1 - sim.alt / 16) * (0.4 + power) * dt * 130, col = sim.depth > 0 ? MIST : SAND;
      for (let i = 0; i < n; i++) if (Math.random() < n) {
        const a = Math.random() * 6.28, r = 1 + Math.random() * 3.5; T2.copy(sim.pos).addScaledVector(fwd, -3 - Math.random() * 6); T2.x += Math.cos(a) * r; T2.z += Math.sin(a) * r; T2.y = surfaceAt(T2.x, T2.z) + 0.2;
        T3.set(Math.cos(a) * 5, 1.5 + Math.random() * 3, Math.sin(a) * 5).addScaledVector(fwd, sim.speed * 0.2);
        dust.emit(T2, T3, { size: 0.8 + Math.random(), grow: 5, life: 1.6 + Math.random() * 1.4, alpha: 0.22, color: col, drag: 1.3 });
      }
    }
    if (sim.landed > 0.5) for (let i = 0; i < (sim.onWater ? 14 : 6); i++) {
      const a = Math.random() * 6.28; T2.copy(sim.pos); T2.y += 0.2;
      if (sim.onWater) { T3.set(Math.cos(a) * 6, 5 + Math.random() * 7, Math.sin(a) * 6).addScaledVector(fwd, sim.speed * 0.5); spray.emit(T2, T3, { size: 0.25 + Math.random() * 0.3, grow: 1.5, life: 1.2, alpha: 0.6, color: FOAM, drag: 0.6, g: 12 }); }
      else { T3.set(Math.cos(a) * 7, 1 + Math.random() * 2, Math.sin(a) * 7).addScaledVector(fwd, sim.speed * 0.4); dust.emit(T2, T3, { size: 1, grow: 5, life: 1.8, alpha: 0.3, color: SAND, drag: 1.6 }); }
    }
    // water: bow spray off both chines, a rooster tail from the outboards, and the wake ribbon
    const sternX = sim.pos.x - fwd.x * 2.8, sternZ = sim.pos.z - fwd.z * 2.8, wspd = Math.abs(sim.speed);
    if (sim.onWater && sim.grounded && wspd > 3) {
      const rate = Math.min(1, wspd / 35), rx = Math.cos(sim.yaw), rz = -Math.sin(sim.yaw), bowAt = 2.3 - 2.2 * sim.plane;
      for (const side of [-1, 1]) for (let i = 0; i < 9; i++) if (Math.random() < rate * dt * 110) {
        const along = bowAt - Math.random() * 2.2;
        T2.set(sim.pos.x + fwd.x * along + rx * side * 1.0, WATER + 0.05, sim.pos.z + fwd.z * along + rz * side * 1.0);
        T3.set(rx * side * (2.5 + wspd * 0.11) * (0.6 + Math.random() * 0.8), 1.2 + wspd * 0.075 * Math.random(), rz * side * (2.5 + wspd * 0.11) * (0.6 + Math.random() * 0.8)).addScaledVector(fwd, sim.speed * 0.72);
        spray.emit(T2, T3, { size: 0.05 + Math.random() * 0.1, grow: 0.55, life: 0.45 + Math.random() * 0.55, alpha: 0.3, color: FOAM, drag: 0.9, g: 9 });
      }
      const jets = Math.max(0, readThrottle) * (0.5 + sim.boost) * sim.b;
      if (jets > 0.05) for (const n of boatC.nozzles) for (let i = 0; i < 5; i++) if (Math.random() < jets * dt * 90) {
        n.getWorldPosition(T2); T2.y = WATER + 0.05;
        T3.copy(fwd).multiplyScalar(sim.speed * 0.55 - 7 - sim.boost * 6); T3.y = 2.2 + Math.random() * 2.5 + sim.boost * 3; T3.x += (Math.random() - 0.5) * 1.6; T3.z += (Math.random() - 0.5) * 1.6;
        spray.emit(T2, T3, { size: 0.06 + Math.random() * 0.08, grow: 0.8, life: 0.6 + Math.random() * 0.5, alpha: 0.3, color: FOAM, drag: 0.5, g: 11 });
      }
    }
    wake.update(dt, sternX, sternZ, sim.yaw, sim.onWater && sim.grounded ? Math.min(1, wspd / 14) * (0.35 + 0.65 * sim.b) : 0, sim.speed);
    if (sim.s >= 1 && (Math.abs(sim.latG) > 1.6 || sim.boost > 0.6)) for (const w of jetC.tips) { w.getWorldPosition(T2); T3.set(0, 0, 0); dust.emit(T2, T3, { size: 0.16, grow: 0.5, life: 0.7, alpha: 0.2, color: [1, 0.96, 0.9], drag: 0.2 }); }
    if (busy && sim.p > 0.12 && sim.p < 0.88) { // sparks while the parts are in the air
      const n = Math.sin(Math.PI * sim.p) * dt * 260;
      for (let i = 0; i < n; i++) if (Math.random() < n) {
        T2.copy(sim.pos).add(T3.set((Math.random() - 0.5) * 3.4, 0.2 + Math.random() * 1.8, (Math.random() - 0.5) * 6).applyAxisAngle(THREE.Object3D.DEFAULT_UP, sim.yaw));
        T3.set((Math.random() - 0.5) * 7, Math.random() * 4, (Math.random() - 0.5) * 7).addScaledVector(fwd, sim.speed * 0.9);
        sparks.emit(T2, T3, { size: 0.06, grow: -0.05, life: 0.35 + Math.random() * 0.45, alpha: 1, color: [3, 1.1, 0.3], drag: 1.2 });
      }
    }
    dust.update(dt); sparks.update(dt); spray.update(dt);
  }

  // ---- chase camera: lags in angle, never in position; swings wide for a rebuild, and circles slowly while a stop is open
  const jet = clamp((sim.s - 0.3) / 0.6, 0, 1), sp = Math.abs(sim.speed), co = cine.orbit * amp;
  st.sh = dampf(st.sh, held ? 1 : 0, 3, dtReal); if (held) st.showA += dtReal * 0.1;
  const sh = st.sh;
  look.idle += dtReal; if (!look.drag && look.idle > 1.2) { look.yaw = dampf(look.yaw, 0, 2.5, dtReal); look.pitch = dampf(look.pitch, 0, 2.5, dtReal); }
  cam.yaw = dampAngle(cam.yaw, sim.yaw, sim.s >= 1 ? 2.6 : 4.2, dtReal); cam.pitch = dampf(cam.pitch, sim.pitch * jet, 2.4, dtReal);
  cam.dist = dampf(cam.dist, 6.4 + jet * 5.2 + sim.b * 2.6 - sim.k * 1.9 + sp * 0.012 * (1 - sh) + co * 2.6 + sh * 1.6, 3, dtReal); cam.h = dampf(cam.h, 1.7 + jet * 1.3 + sim.b * 0.7 - sim.k * 0.2 + co * 0.5 - sh * 0.5, 3, dtReal);
  cam.fov = dampf(cam.fov, 54 + Math.min(26, sp * 0.16) * (1 - sh) + sim.boost * 7 + cine.punch * 9 - sh * 12, 4, dtReal);
  const a = cam.yaw + look.yaw + orbit * 1.05 + sh * st.showA, el = look.pitch + 0.02 - cam.pitch * 0.75 * (1 - sh);
  const cd = Math.cos(el) * cam.dist;
  camera.position.set(sim.pos.x - Math.sin(a) * cd, sim.pos.y + cam.h + Math.sin(el) * cam.dist, sim.pos.z - Math.cos(a) * cd);
  const shake = ((sp / 190) ** 2 * 0.05 + sim.landed * 0.12 + cine.punch * 0.05) * st.ts;
  camera.position.x += Math.sin(frame.time * 53) * shake; camera.position.y += Math.sin(frame.time * 67 + 1) * shake;
  camera.position.y = Math.max(camera.position.y, surfaceAt(camera.position.x, camera.position.z) + 0.55);
  T2.copy(sim.pos).addScaledVector(fwd, 2.5 * (1 - co) * (1 - sh)); T2.y += 0.95 + jet * 0.5 + Math.sin(sim.pitch) * 6 * jet * (1 - sh);
  camera.up.set(0, 1, 0); camera.lookAt(T2); camera.rotation.z += -sim.roll * 0.25 * jet * (1 - sh);
  let fov = cam.fov;

  // ---- the other two views; a stop (or the intro) always pulls back to the chase camera
  if (st.view !== 'chase' && sh < 0.999) {
    Pc.copy(camera.position); Qc.copy(camera.quaternion); let vf = 50;
    if (st.view === 'side') {
      // trackside: a camera standing ahead beside the route; it follows you past, then the next one picks you up
      const dir = sim.speed < -1 ? -1 : 1, gone = (sim.pos.z - spot.z) * dir;
      if (!(gone < 55) || gone < -520 || spot.p.distanceTo(sim.pos) > 560) {
        spot.side = -spot.side; spot.z = sim.pos.z + dir * (70 + sp * 1.9);
        const lat = sim.alt > 25 ? 60 : 10.5, x = pathX(spot.z) + spot.side * lat;
        spot.p.set(x, surfaceAt(x, spot.z) + 1.5 + ((spot.z * 7.3) % 3 + 3) % 3, spot.z); spot.fov = 40;
      }
      Pv.copy(spot.p); T3.copy(sim.pos); T3.y += 0.8;
      M4.lookAt(Pv, T3, THREE.Object3D.DEFAULT_UP); Qv.setFromRotationMatrix(M4);
      const size = 5.5 + jet * 6 + sim.b * 2;
      spot.fov = dampf(spot.fov, clamp(THREE.MathUtils.radToDeg(2 * Math.atan(size / Math.max(4, Pv.distanceTo(T3)))), 4.5, 52), 5, dtReal); vf = spot.fov;
    } else {
      // seat: the eyes ride with the vehicle and lean with it
      const cur = fleet.crafts[sim.p > 0.5 ? sim.to : sim.form];
      E.set(-sim.pitch + cur.body.rotation.x * 0.6, sim.yaw, sim.roll + cur.body.rotation.z * 0.8); Qv.setFromEuler(E);
      Pv.set(0, 0, 0); for (const f of FORMS) { const w = sim.w(f); if (w > 0) { Pv.x += SEAT[f][0] * w; Pv.y += SEAT[f][1] * w; Pv.z += SEAT[f][2] * w; } }
      Pv.applyQuaternion(Qv).add(sim.pos);
      E.set(-look.pitch * 0.8, look.yaw, 0); Qv.multiply(FLIP).multiply(Qt.setFromEuler(E));
      vf = 66 + Math.min(18, sp * 0.1) + sim.boost * 6 + cine.punch * 6;
    }
    camera.position.lerpVectors(Pv, Pc, sh); camera.quaternion.slerpQuaternions(Qv, Qc, sh); fov = vf + (cam.fov - vf) * sh;
  }
  if (Math.abs(camera.fov - fov) > 0.02) { camera.fov = fov; camera.updateProjectionMatrix(); }
  blob.visible = !land.sun.castShadow || warm > 0;
  if (blob.visible) { // lies on the surface under the vehicle, thinner the higher it flies
    const len = 4.6 + sim.s * 9 + sim.b * 2 - sim.k * 1.8, wid = 2.3 + sim.s * 8 + sim.b * 0.6 - sim.k * 1.3, up = clamp(1 - sim.alt / 60, 0, 1);
    const sh = Math.hypot(land.sunDir.x, land.sunDir.z) || 1, ox = -land.sunDir.x / sh * (1.1 + sim.alt * 0.35), oz = -land.sunDir.z / sh * (1.1 + sim.alt * 0.35); // it falls away from the sun
    blob.position.set(sim.pos.x + ox, surfaceAt(sim.pos.x + ox, sim.pos.z + oz) + 0.06, sim.pos.z + oz); blob.rotation.set(sim.grounded ? -sim.pitch : 0, sim.yaw, sim.grounded ? sim.roll : 0); blob.scale.set(wid * 1.9, 1, len * 1.55);
    (blob.material as THREE.MeshBasicMaterial).opacity = up * up;
  }
  land.update(sim.pos, warm > 0);
  frame.world += st.started ? dt : dtReal; scenery.update(frame.world, dt, sim.pos, land.sunDir, warm > 0);

  // ---- HUD
  put('kmh', String(Math.round(sp * 3.6))); put('alt', sim.alt > 3 ? `ALT ${Math.round(sim.alt)} m` : '');
  const mode = sim.mode, shown = busy ? sim.to : sim.form;
  if (mode !== hudMode) { hudMode = mode; $('mname').textContent = busy ? `${sim.form} → ${sim.to}` : sim.form; $('keys').innerHTML = keyHelp[shown]; }
  const bar = ((busy ? sim.p : 0) * 100).toFixed(1) + '%', mePos = (window as any).__pct(sim.pos.z).toFixed(2) + '%';
  if (shownText.mbar !== bar) { shownText.mbar = bar; $('mbar').style.width = bar; } if (shownText.me !== mePos) { shownText.me = mePos; $('me').style.left = mePos; }
  const nx = STOPS.find(s => s.z > sim.pos.z);
  put('phase', busy ? (sim.p < 0.35 ? 'coming apart' : sim.p < 0.65 ? 'parts crossing over' : 'locking in')
    : st.open ? 'moment held · enter to go on' : frame.off ? 'leaving the route · turn back, or it will bring you back' : nx ? `next stop ${Math.round((nx.z - sim.pos.z) / 10) * 10} m${st.auto ? ' · autopilot' : ''}` : 'end of the road');
}

// Warm-up: draw all four vehicles for a few frames behind the loading fade, so their pipelines are built before the first rebuild needs them.
if (q.has('q')) { const lv = Math.min(4, Math.max(0, +q.get('q')!)); frame.level = lv; pr = [pr, 0.8, 0.8, 0.8, 0.62][lv]; renderer.setPixelRatio(pr); land.sun.castShadow = lv < 2; frame.nopost = lv >= 3; } // ?q=0..4 fixes the quality step
let warm = 6, gpuReady = false; // ready once the GPU has finished building what the warm-up frames asked for
placeAt(+(q.get('z') ?? 0));
if (q.has('go')) begin(q.get('go') === 'auto');
/** a link to a project (#company/project) or a company (#company) starts there */
function followHash() {
  const h = findHash(location.hash); if (!h.stop && h.chapter === undefined) return;
  const s = h.stop, z = s ? s.z - (land.markers[s.n].ring ? 75 : 13) : (window as any).__chapterStart(h.chapter);
  const arrive = () => { if (s) { st.sh = 1; openStop(s); } }; // a link to a project lands on it, panel open
  if (!st.started) { st.started = true; st.ts = 1; document.body.classList.remove('pre'); $('intro').style.display = 'none'; placeAt(z); arrive(); } else jump(z, arrive);
}
followHash(); addEventListener('hashchange', () => { if (!st.open || '#' + st.open.hash !== location.hash) followHash(); });
renderer.setAnimationLoop(now => {
  const dt = Math.max(0, Math.min(0.05, (now - frame.last) / 1000)); frame.last = now; engine.update();
  const c0 = performance.now(); if (!frame.paused && dt > 0) tick(dt); const c1 = performance.now();
  if (warm > 0) { warm--; for (const c of Object.values(fleet.crafts)) c.root.visible = true; if (warm === 0) { frame.last = performance.now(); const dev = (renderer as any).backend?.device; (dev ? dev.queue.onSubmittedWorkDone() : Promise.resolve()).then(() => requestAnimationFrame(() => requestAnimationFrame(() => { gpuReady = true; frame.last = performance.now(); }))); } }
  if (post && !frame.nopost) post.render(); else renderer.render(scene, camera);
  { const c2 = performance.now(); frame.cpuTick += (c1 - c0 - frame.cpuTick) * 0.05; frame.cpuDraw += (c2 - c1 - frame.cpuDraw) * 0.05; } // main-thread time: the simulation, and three.js issuing the draw calls
  if (q.has('gpu')) { // time the GPU itself spends, free of vsync. A resolve covers every frame drawn since the one before it, so divide.
    frame.gpuFrames++;
    if (!frame.gpuBusy) { frame.gpuBusy = true; const n = frame.gpuFrames; frame.gpuFrames = 0;
      renderer.resolveTimestampsAsync('render').then(v => { frame.gpuBusy = false; if (v && v > 0 && n > 0) { const per = v / n; frame.gpu = frame.gpu ? frame.gpu * 0.9 + per * 0.1 : per; frame.gpuAll.push(per); } }); }
  }
  // governor: when frames run long, give up resolution first, then the bloom pass; take them back when there is room
  frame.acc += dt; if (++frame.n === 60) {
    frame.ms = frame.acc / 60 * 1000; frame.acc = 0; frame.n = 0;
    if (!q.has('pr') && !q.has('q') && gpuReady) {
      const top = Math.min(devicePixelRatio, 1.25);
      // quality steps, cheapest loss first: 0 full, 1 lower resolution, 2 a soft patch instead of the shadow map, 3 no bloom, 4 lowest resolution
      const lv = frame.level + (frame.ms > 24 && frame.level < 4 ? 1 : frame.ms < 14.5 && frame.level > 0 ? -1 : 0);
      if (lv !== frame.level) { frame.level = lv; pr = Math.min(top, [top, 0.8, 0.8, 0.8, 0.62][lv]); renderer.setPixelRatio(pr); land.sun.castShadow = lv < 2; frame.nopost = lv >= 3; }
    }
    $('perf').textContent = `${frame.ms.toFixed(1)} ms${frame.gpu ? ' · gpu ' + frame.gpu.toFixed(1) : ''} · ${(renderer as any).backend?.isWebGPUBackend ? 'webgpu' : 'webgl2'} · res ${pr.toFixed(2)}${frame.level ? ' · quality step ' + frame.level : ''}`;
  }
});
const lift = () => { if (!gpuReady) requestAnimationFrame(lift); else requestAnimationFrame(() => { $('fade').style.opacity = '0'; $('fade').textContent = ''; }); }; lift();

// ---------------- test hooks (scripts/shot.mjs): freeze, travel, scrub
(window as any).__m = {
  sim, fleet, wholes, cine, camera, renderer, scene, look, frame, tl, st, land, STOPS, get ready() { return gpuReady; },
  set(o: any) {
    if (o.start !== undefined) begin(o.start === 'auto');
    if (o.z !== undefined) placeAt(o.z);
    if (o.stop !== undefined) placeAt(approach(o.stop));
    if (o.form) { sim.form = sim.to = o.form; sim.p = 0; sim.next = null; if (o.form === 'bike' || o.form === 'car') sim.land = o.form; }
    if (o.morph) { sim.form = o.morph[0]; sim.to = o.morph[1]; sim.p = o.morph[2]; sim.next = null; sim.hold = true; }
    if (o.hold !== undefined) sim.hold = o.hold;
    if (o.alt !== undefined) { sim.pos.y = heightAt(sim.pos.x, sim.pos.z) + o.alt; sim.grounded = false; sim.vy = 0; }
    for (const key of ['speed', 'yaw', 'pitch', 'roll'] as const) if (o[key] !== undefined) sim[key] = o[key];
    if (o.x !== undefined) sim.pos.x += o.x;
    if (o.view) setView(o.view);
    if (o.auto !== undefined) setAuto(o.auto);
    if (o.close) closeStop();
    if (o.index !== undefined) setIndex(o.index);
    if (o.look) { look.yaw = o.look[0]; look.pitch = o.look[1]; look.drag = true; }
    if (o.input !== undefined) override = o.input;
    if (o.toggle) sim.toggle();
    if (o.paused !== undefined) frame.paused = o.paused;
    if (o.step) { frame.paused = true; for (let i = 0; i < o.step; i++) tick(1 / 60); }
  },
};
