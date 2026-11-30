// Test page for the garage (garage-test.html): a studio, the fleet, the garage, a turntable camera, and window.__m for
// scripts/shot.mjs. set() accepts { variant: id } (equip, show that form whole), { preview: id }, { cam: [azimuth deg,
// elevation deg, distance (0 = fit)] }, { morph: [from, to, p] } (hold a rebuild at p), { whole: form }, { spin: deg/s }.
import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildFleet, buildCraft, disposeCraft, FORMS } from '../vehicles/fleet';
import { Sim } from '../vehicles/sim';
import type { Form } from '../core/contract';
import { VARIANTS, createGarage, specOf } from './index';

const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: location.search.includes('webgl') });
await renderer.init();
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);

// ---- studio: soft room reflections, a key light with shadows, a fill, a turntable floor
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x9aa0a7);
const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.85; pm.dispose();
const key = new THREE.DirectionalLight(0xfff4e6, 2.4); key.position.set(7, 12, 6); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 }); key.shadow.bias = -0.0005; key.shadow.normalBias = 0.02; scene.add(key, key.target);
scene.add(new THREE.HemisphereLight(0xe4ecf4, 0x4d5157, 0.7));
const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 72).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x80868d, roughness: 0.85, metalness: 0 }));
floor.receiveShadow = true; scene.add(floor);
const disc = new THREE.Mesh(new THREE.RingGeometry(4.6, 4.75, 96).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x5c6167, roughness: 0.6 }));
disc.position.y = 0.002; scene.add(disc);
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 300);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

// ---- the fleet and the garage
const triCount = (root: THREE.Object3D) => { let t = 0; root.traverse(o => { const me = o as THREE.Mesh; if (me.isMesh) { const g = me.geometry; t += (g.index ? g.index.count : g.attributes.position.count) / 3; } }); return Math.round(t); };
const t0 = performance.now();
const fleet = buildFleet(); scene.add(fleet.group);
const fleetMs = performance.now() - t0;
const sim = new Sim();
const stockTris = Object.fromEntries(FORMS.map(f => [f, triCount(fleet.crafts[f].root)])) as Record<Form, number>;
const garage = createGarage(fleet, sim);
const slot = garage.preview(VARIANTS[0].id); slot.visible = false; scene.add(slot);

// ---- camera on a turntable round whatever is shown
const cam = { az: 35, el: 12, dist: 0, spin: 0 }, target = new THREE.Vector3(0, 0.6, 0); let radius = 3;
let showing: THREE.Object3D[] = [fleet.crafts.car.root];
function frame() {
  const box = new THREE.Box3(); for (const o of showing) { o.updateMatrixWorld(true); box.expandByObject(o); }
  if (box.isEmpty()) return;
  box.getCenter(target); radius = box.getSize(new THREE.Vector3()).length() / 2;
}
function aim() {
  const d = cam.dist > 0 ? cam.dist : radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.82;
  const az = THREE.MathUtils.degToRad(cam.az), el = THREE.MathUtils.degToRad(cam.el);
  camera.position.set(target.x + Math.sin(az) * Math.cos(el) * d, target.y + Math.sin(el) * d, target.z + Math.cos(az) * Math.cos(el) * d);
  camera.lookAt(target); camera.near = Math.max(0.05, d / 100); camera.far = d * 20; camera.updateProjectionMatrix();
}
let current: Form = 'car';
const hud = document.getElementById('hud')!;
function info(extra = '') {
  const v = garage.equipped(current), tm = garage.times[current];
  hud.textContent = `${v.name} (${v.id})  ${v.price ? v.price + ' cash, level ' + v.level : 'stock'}\nspeed ${v.card.speed}  accel ${v.card.accel}  handling ${v.card.handling}\ntris ${triCount(fleet.crafts[current].root)} (stock ${stockTris[current]})${tm ? `  equip ${tm.total.toFixed(1)} ms` : ''}${extra ? '\n' + extra : ''}`;
}

function set(o: { variant?: string; preview?: string; cam?: number[]; morph?: [Form, Form, number]; whole?: Form; spin?: number }) {
  if (o.variant) {
    const v = VARIANTS.find(x => x.id === o.variant)!; garage.equip(v.id); current = v.form;
    fleet.show(current, current, 0); fleet.group.visible = true; slot.visible = false; showing = [fleet.crafts[current].root]; frame(); info();
  }
  if (o.preview) {
    garage.preview(o.preview); slot.visible = true; fleet.group.visible = false; showing = [slot]; frame(); info('preview ' + o.preview);
  }
  if (o.whole) { current = o.whole; fleet.show(current, current, 0); fleet.group.visible = true; slot.visible = false; showing = [fleet.crafts[current].root]; frame(); info(); }
  if (o.morph) {
    const [a, b, p] = o.morph; fleet.group.visible = true; slot.visible = false; fleet.show(a, b, p); current = b;
    showing = [fleet.crafts[a].root, fleet.crafts[b].root]; frame(); info(`rebuild ${a} -> ${b} at p = ${p}`);
  }
  if (o.cam) { cam.az = o.cam[0] ?? cam.az; cam.el = o.cam[1] ?? cam.el; cam.dist = o.cam[2] ?? 0; }
  if (o.spin !== undefined) cam.spin = o.spin;
  aim();
}

/** Every piece of both crafts, relative to its root: run the rebuild from -> to through p = 0..1, finish whole, compare. */
function checkMorph(from: Form, to: Form, steps = 24) {
  const crafts = [fleet.crafts[from], fleet.crafts[to]], inv = new THREE.Matrix4(), rel = new THREE.Matrix4();
  fleet.show(from, from, 0);
  const snap = () => crafts.flatMap(c => { c.root.updateMatrixWorld(true); inv.copy(c.root.matrixWorld).invert(); return c.pieces.map(p => ({ p, m: rel.multiplyMatrices(inv, p.node.matrixWorld).clone() })); });
  const before = snap();
  for (let k = 1; k <= steps; k++) fleet.show(from, to, k / steps);
  const midHidden = crafts[0].pieces.filter(p => !p.node.visible).length; // at p = 1 every piece of `from` should be gone
  fleet.show(to, to, 0);
  const after = snap();
  let maxDisp = 0, displaced = 0, invisible = 0, frozen = 0;
  before.forEach((b, i) => {
    const e1 = b.m.elements, e2 = after[i].m.elements; let d = 0; for (let k = 0; k < 16; k++) d = Math.max(d, Math.abs(e1[k] - e2[k]));
    maxDisp = Math.max(maxDisp, d); if (d > 1e-5) displaced++;
    if (!b.p.node.visible) invisible++; if (!b.p.node.matrixAutoUpdate) frozen++;
  });
  return { from, to, pieces: before.length, fromPiecesHiddenAtP1: `${midHidden}/${crafts[0].pieces.length}`, invisibleAfter: invisible, frozenAfter: frozen, displacedAfter: displaced, maxMatrixDiff: +maxDisp.toExponential(2), shown: FORMS.filter(f => fleet.crafts[f].root.visible) };
}

/** Build every variant once outside the fleet (then free it): triangles, pieces and build time per variant. */
function survey() {
  return VARIANTS.map(v => {
    const t = performance.now(), c = buildCraft(v.form, specOf(v), fleet.shared), ms = performance.now() - t, tris = triCount(c.root);
    const r = { id: v.id, tris, stock: stockTris[v.form], rise: +((tris / stockTris[v.form] - 1) * 100).toFixed(1), pieces: c.pieces.length, nozzles: c.nozzles.length, tips: c.tips.length, rear: c.rear.length, buildMs: +ms.toFixed(1) };
    disposeCraft(c, fleet.shared); return r;
  });
}

let last = performance.now(), ready = false;
renderer.setAnimationLoop(now => {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (cam.spin) { cam.az += cam.spin * dt; aim(); }
  fleet.applyGlow();
  renderer.render(scene, camera);
});
set({ variant: 'car-stock', cam: [35, 12, 0] });
// draw everything once so the first shots are not waiting on shader compiles
for (const f of FORMS) fleet.crafts[f].root.visible = true;
await renderer.compileAsync(scene, camera); renderer.render(scene, camera);
fleet.show('car', 'car', 0);
ready = true;

(window as any).__m = { get ready() { return ready; }, garage, fleet, sim, renderer, scene, camera, set, checkMorph, survey, stockTris, triCount, fleetMs, VARIANTS, THREE };
