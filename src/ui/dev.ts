import { createUI, setTouchMode, touchInput } from './index';
import { makeDeps } from './dev-stubs';
import type { PlayerState, Screen, GameEvent } from '../core/contract';

const q = new URLSearchParams(location.search);
if (q.get('touch') === '1') setTouchMode(true);
const { deps, store, missions, log } = makeDeps();
const ui = createUI(document.getElementById('ui')!, deps);
const player: PlayerState = { x: 0, y: 0, z: 0, yaw: 0.6, pitch: 0, roll: 0, speed: 0, form: 'car', busy: false, alt: 0, grounded: true, onWater: false, onRoad: true, boosting: false };
// start on dry land
for (let r = 0; r < 6000; r += 100) { let found = false; for (let a = 0; a < 6.28; a += 0.5) { const x = Math.cos(a) * r, z = Math.sin(a) * r; if (deps.world.heightAt(x, z) > 0.06) { player.x = x; player.z = z; found = true; break; } } if (found) break; }
let moving = false, fps = 60, t0 = performance.now();

function step(dt: number) {
  if (moving) { player.x += Math.sin(player.yaw) * player.speed * dt; player.z += Math.cos(player.yaw) * player.speed * dt; player.yaw += dt * 0.15; }
  (missions as unknown as { _player: { x: number; z: number } })._player = player;
  ui.update(dt, player, fps);
}
function loop(t: number) { const dt = Math.min(0.1, (t - t0) / 1000); t0 = t; step(dt); requestAnimationFrame(loop); }

function bench(n: number) {
  moving = true; player.speed = 40; const times: number[] = [];
  for (let i = 0; i < 600; i++) step(1 / 60); // warm the tile cache
  for (let i = 0; i < n; i++) { const a = performance.now(); step(1 / 60); times.push(performance.now() - a); }
  times.sort((a, b) => a - b); const mean = times.reduce((s, v) => s + v, 0) / n;
  return { n, mean, p50: times[n >> 1], p99: times[Math.floor(n * 0.99)], max: times[n - 1] };
}
function benchCold(n: number) { // keep moving fast so new tiles are always needed
  moving = true; player.speed = 90; const times: number[] = []; let worst = 0;
  for (let i = 0; i < n; i++) { const a = performance.now(); player.x += 300; step(1 / 60); const d = performance.now() - a; times.push(d); worst = Math.max(worst, d); }
  return { n, mean: times.reduce((s, v) => s + v, 0) / n, max: worst };
}

(window as unknown as Record<string, unknown>).__m = {
  ready: true, ui, player, log, store, deps, bench, benchCold, touchInput,
  set(o: Record<string, unknown>) {
    if (o.touch !== undefined) setTouchMode(!!o.touch);
    if (o.player) Object.assign(player, o.player);
    if (o.moving !== undefined) moving = !!o.moving;
    if (o.fps) fps = o.fps as number;
    if (o.profile) store.patch(o.profile as never);
    if (o.earn) store.earn((o.earn as number[])[0], (o.earn as number[])[1]);
    if (o.clearOnboard) { try { localStorage.removeItem('shiftlands.ui.onboard'); } catch { /* */ } }
    if (o.save === false) { delete (store.profile as { last?: unknown }).last; store.patch({}); }
    if (o.near !== undefined) (missions as unknown as { _setNear(b: boolean): void })._setNear(!!o.near);
    if (o.screen) ui.show(o.screen as Screen);
    if (o.event) (missions as unknown as { _emit(e: GameEvent): void })._emit(o.event as GameEvent);
    if (o.mission) {
      const mm = missions as unknown as { _checkpoint(): void; _finish(ok: boolean): void };
      if (o.mission === 'start') { missions.start('m0'); } else if (o.mission === 'form') missions.start('m1'); else if (o.mission === 'checkpoint') mm._checkpoint(); else if (o.mission === 'complete') mm._finish(true); else if (o.mission === 'fail') mm._finish(false);
    }
    if (o.mission === 'timelow' && missions.active) missions.active.left = 7.3;
    if (o.timelow && missions.active) missions.active.left = 7.3;
    for (let i = 0; i < ((o.frames as number) ?? 20); i++) step(1 / 60);
  },
};
requestAnimationFrame(loop);
ui.loading(0.62, 'Compiling shaders: roads');
