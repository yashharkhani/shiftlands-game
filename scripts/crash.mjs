// Crash tests in the real game (src/vehicles/crash.ts): a knock, a glancing hit, wrecks of the car, bike, jet and boat with
// the rebuild and where it puts the vehicle afterwards, the same crash twice, hard landings, a jet coming down onto its
// wheels (a landing, never a crash), and the garage swapping a build in the middle of a wreck.
// node scripts/crash.mjs [--seed 777]. Prints one line per check; screenshots go to shots/crash-*.png.
// The real-time loop is held (__m.set({ hold: true })), so scripted steps are the only clock and runs repeat exactly.
import { chromium } from 'playwright-core';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
p.on('pageerror', e => { errors.push(String(e)); console.log('[pageerror]', String(e.stack || e).slice(0, 600)); });
// no people (?nocrowd) and no traffic (?notraffic): they are made at random, and someone knocked down brings the police,
// so two runs would differ
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html?seed=${arg('seed', 777)}&go&q=4&nocrowd&notraffic&weather=clear`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 });
await p.evaluate(() => { localStorage.clear(); window.__m.set({ play: true, hold: true, step: 30 }); });

// helpers in the page
await p.evaluate(() => {
  const m = window.__m, W = m.world, N = { throttle: 0, steer: 0, pitch: 0, boost: false, brake: false };
  const h = c => c.top - W.heightAt(c.x, c.z);
  const segDist = (px, pz, ax, az, bx, bz) => { const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz))); return Math.hypot(px - ax - dx * t, pz - az - dz * t); };
  window.__t = {
    /** a solid of at least this radius and height near (x, z), with a clear, flat, dry run-up `gap` metres long */
    target(x, z, minR, minH, gap, skip = 0) {
      const all = W.solidsNear(x, z, 600).map(c => ({ ...c })); let found = 0;
      for (const c of all.filter(c => c.r >= minR && h(c) >= minH).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))) {
        for (let k = 0; k < 24; k++) {
          const a = k / 24 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a), sx = c.x + dx * (c.r + gap), sz = c.z + dz * (c.r + gap);
          if (W.depthAt(sx, sz) > -0.5) continue;
          let flat = true; for (let j = 0; j <= 12 && flat; j++) { const u = c.r + gap * j / 12; flat = Math.abs(W.heightAt(c.x + dx * u, c.z + dz * u) - W.heightAt(sx, sz)) < 1.2; } // level all the way in
          if (!flat) continue;
          if (all.some(o => o !== c && !(o.x === c.x && o.z === c.z) && segDist(o.x, o.z, sx, sz, c.x + dx * c.r, c.z + dz * c.r) < o.r + 3.2)) continue;
          if (found++ < skip) continue;
          return { c, sx, sz, dx, dz };
        }
      }
      return null;
    },
    /** drive at it from the run-up at a steady speed until the first contact; off: aim this far (in its radii) beside its centre */
    hit(form, t, speed, off = 0, alt) {
      const px = -t.dz, pz = t.dx, ax = t.c.x + px * t.c.r * off, az = t.c.z + pz * t.c.r * off, yaw = Math.atan2(ax - t.sx, az - t.sz);
      m.set({ at: [t.sx, t.sz, yaw, form], speed, input: N, ...(alt !== undefined ? { alt, pitch: 0 } : {}) });
      const n0 = m.crash.last.n, w0 = m.crash.wrecks; let i = 0;
      for (; i < 600; i++) { m.set({ step: 1 }); if (m.crash.last.n !== n0 || m.crash.wrecks !== w0) break; }
      return this.state({ steps: i });
    },
    state(extra = {}) {
      const s = m.sim, P = m.player, r = W.nearestRoad(P.x, P.z);
      return { ...extra, tier: m.crash.last.tier, impact: +m.crash.last.impact.toFixed(1), crash: m.crash.state, form: P.form, speed: +s.speed.toFixed(1), spin: +s.spin.toFixed(2),
        slip: +Math.hypot(s.slip.x, s.slip.y).toFixed(1), stun: +s.stun.toFixed(2), alt: +P.alt.toFixed(1), road: +r.dist.toFixed(1), water: +W.depthAt(P.x, P.z).toFixed(1), at: [+P.x.toFixed(1), +P.z.toFixed(1)] };
    },
    steps(n) { for (let i = 0; i < n; i++) m.set({ step: 1 }); return this.state(); },
    /** step until the wreck is over (or give up) */
    finish(max = 900) { let i = 0; while (m.crash.wrecked && i++ < max) m.set({ step: 1 }); return this.state({ steps: i, home: this.home() }); },
    home() { const c = m.fleet.crafts[m.sim.form]; return c.pieces.every(q => q.node.matrixAutoUpdate && q.node.visible); },
    /** where the wreck's pieces lie: lowest point above the surface (m), and how many are under the ground or below the water line */
    debris() { const W2 = W, out = { n: 0, under: 0, sunk: 0 }; const v = new m.camera.position.constructor();
      out.low = [];
      for (const q of m.fleet.crafts[m.sim.form].pieces) { v.copy(q.cl).applyMatrix4(q.node.matrixWorld); out.n++; /* the middle of the piece */ const g = W2.heightAt(v.x, v.z); if (W2.depthAt(v.x, v.z) > 0.2) { if (v.y < W2.WATER - 0.6) { out.sunk++; out.low.push([q.node.name, +(v.y - W2.WATER).toFixed(2), +W2.depthAt(v.x, v.z).toFixed(1)]); } } else if (v.y < g - 0.3) { out.under++; out.low.push([q.node.name, +(v.y - g).toFixed(2)]); } } return out; },
    /** open dry country: nothing taller than a metre within r */
    open(x, z, r) { for (let d = 0; d < 8000; d += 250) for (let k = 0; k < 16; k++) { const a = k / 16 * 6.283, px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d; if (W.depthAt(px, pz) < -3 && !W.solidsNear(px, pz, r).some(c => c.top - W.heightAt(c.x, c.z) > 1)) return [px, pz]; } return null; },
    water(x, z) { for (let r = 0; r < 6000; r += 150) for (let k = 0; k < 16; k++) { const a = k / 16 * 6.283, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r; if (W.depthAt(px, pz) > 4 && W.depthAt(px + 40, pz) > 4 && W.depthAt(px - 40, pz) > 4 && W.depthAt(px, pz + 40) > 4 && W.depthAt(px, pz - 40) > 4) return [px, pz]; } return null; },
  };
});
const ev = (f, ...a) => p.evaluate(f, ...a);
const shot = async name => { await p.waitForTimeout(250); await p.screenshot({ path: `shots/crash-${name}.png` }); };
const out = (name, r, ok) => console.log((ok ? 'PASS ' : 'FAIL ') + name.padEnd(26), JSON.stringify(r));

const start = await ev(() => [window.__m.player.x, window.__m.player.z]);
const T = await ev(([x, z]) => window.__t.target(x, z, 3, 5, 14), start);
if (!T) { console.log('no building with a clear run-up near the start'); process.exit(1); }
console.log('target', JSON.stringify({ x: T.c.x.toFixed(1), z: T.c.z.toFixed(1), r: T.c.r.toFixed(2) }));

// 1. a knock: 8 m/s square on
let r = await ev(t => window.__t.hit('car', t, 8), T); out('car knock 8 m/s', r, r.tier === 'bump' && r.crash === 'ok' && r.speed < 1);
await shot('1-knock');
// 2. glancing: aimed 0.8 radii beside the centre at 11 m/s: it bounces off, turning
// (city) a building's flat face met square on does not turn the car: run in at 35 degrees to the face instead
r = await ev(t => { if (!t.c.hx) return window.__t.hit('car', t, 11, 0.8);
  const onX = Math.abs(t.dx) > Math.abs(t.dz), nx = onX ? Math.sign(t.dx) : 0, nz = onX ? 0 : Math.sign(t.dz), fx = t.c.x + nx * t.c.hx, fz = t.c.z + nz * t.c.hz, a = 0.6;
  const ux = nx * Math.cos(a) - nz * Math.sin(a), uz = nz * Math.cos(a) + nx * Math.sin(a);
  return window.__t.hit('car', { c: { ...t.c, x: fx, z: fz, r: 0 }, sx: fx + ux * 16, sz: fz + uz * 16, dx: ux, dz: uz }, 11, 0); }, T); r.after = await ev(() => window.__t.steps(30)); out('car glancing 11 m/s', r, (r.tier === 'bump' || r.tier === 'crash') && Math.abs(r.spin) > 0.05 && r.crash === 'ok');
// 3. a hard knock below the limit: 12 m/s
r = await ev(t => window.__t.hit('car', t, 12), T); out('car hard knock 12 m/s', r, r.tier === 'crash' && r.crash === 'ok');
// 4. wreck at 22 m/s: comes apart, rebuilds on the road, every piece home
r = await ev(t => window.__t.hit('car', t, 22), T); out('car wreck 22 m/s', r, r.tier === 'wreck' && r.crash === 'scatter');
await ev(() => window.__t.steps(40)); await shot('2-car-wreck');
r = await ev(() => window.__t.steps(110)); r.debris = await ev(() => window.__t.debris()); out('car pieces settle', r, r.debris.under === 0); await shot('3-car-settled');
let i = 0; while ((await ev(() => window.__m.crash.state)) !== 'rebuild' && i++ < 400) await ev(() => window.__t.steps(5));
await ev(() => window.__t.steps(30)); await shot('4-car-rebuild');
r = await ev(() => window.__t.finish()); out('car rebuilt on the road', r, r.crash === 'ok' && r.home && r.road < 4 && r.speed > 10);
await ev(() => window.__t.steps(40)); await shot('5-car-after');
// 5. the same crash twice gives the same debris
const snap = await ev(t => { const a = []; for (let k = 0; k < 2; k++) { window.__t.hit('car', t, 22); window.__t.steps(60); a.push(JSON.stringify(window.__m.crash.snapshot())); window.__m.crash.cancel(); } return a; }, T);
out('same crash, same debris', { pieces: JSON.parse(snap[0]).length }, snap[0] === snap[1] && snap[0].length > 10);
// 6. the bike at 14 m/s
r = await ev(t => window.__t.hit('bike', t, 14), T); out('bike wreck 14 m/s', r, r.tier === 'wreck' && r.form === 'bike');
await ev(() => window.__t.steps(45)); await shot('6-bike-wreck');
r = await ev(() => window.__t.finish()); out('bike rebuilt', r, r.crash === 'ok' && r.home && r.form === 'bike');
// 7. hard landings: 14 m drop is a hard knock, 32 m wrecks it
r = await ev(([x, z]) => { const m = window.__m; m.set({ at: [x, z, 0, 'car'], speed: 0, input: { throttle: 0, steer: 0, pitch: 0, boost: false, brake: false }, alt: 14 }); const n0 = m.crash.last.n; let k = 0; while (m.crash.last.n === n0 && k++ < 300) m.set({ step: 1 }); return window.__t.state({ steps: k }); }, [T.sx, T.sz]);
out('car drop 14 m', r, r.tier === 'crash' && r.crash === 'ok');
r = await ev(([x, z]) => { const m = window.__m; m.set({ at: [x, z, 0, 'car'], speed: 0, alt: 32 }); const w0 = m.crash.wrecks; let k = 0; while (m.crash.wrecks === w0 && k++ < 400) m.set({ step: 1 }); return window.__t.state({ steps: k }); }, [T.sx, T.sz]);
out('car drop 32 m wrecks', r, r.tier === 'wreck'); await ev(() => window.__t.finish());
// 8. the jet, low through the town at 80 m/s into a building
const TJ = await ev(([x, z]) => window.__t.target(x, z, 3, 8, 160), start);
if (TJ) {
  r = await ev(t => { const w0 = window.__m.crash.wrecks, s = window.__t.hit('jet', t, 80, 0, 4); s.wrecked = window.__m.crash.wrecks - w0; return s; }, TJ); out('jet low into the town', r, r.wrecked === 1 && r.form === 'jet');
  await ev(() => window.__t.steps(50)); await shot('7-jet-wreck');
  r = await ev(() => window.__t.finish()); out('jet rebuilt in the air', r, r.crash === 'ok' && r.home && r.form === 'jet' && r.alt > 40);
} else console.log('SKIP jet: no building with a 160 m run-up');
// 9. the jet comes down onto its wheels over open country: a landing, never a crash
// (city) no open country to come down in: an airport's runway
const OP = await ev(([x, z]) => { const a = window.__m.world.placesNear(x, z, 30000, 'airstrip')[0]; return a ? [a.x, a.z] : window.__t.open(x, z, 900); }, start);
r = await ev(([x, z]) => { const m = window.__m, s = m.sim; const w0 = m.crash.wrecks, n0 = m.crash.last.n; m.set({ at: [x, z, 0, 'jet'], input: { throttle: 0, steer: 0, pitch: 0, boost: false, brake: false } }); m.set({ form: 'car' });
  let k = 0, down = -1; for (; k < 900; k++) { m.set({ step: 1 }); if (down < 0 && !s.busy && s.grounded) { down = k; m.set({ input: { throttle: 0, steer: 0, pitch: 0, boost: false, brake: true } }); } if (down >= 0 && k > down + 60) break; } // on its wheels: brake
  return window.__t.state({ down, wrecks: m.crash.wrecks - w0, knocks: m.crash.last.n - n0 }); }, OP);
out('jet comes down to car', r, r.wrecks === 0 && r.knocks === 0 && r.form === 'car');
// 10. the boat: wrecked on open water, the pieces float, it rebuilds on the water
const WP = await ev(([x, z]) => window.__t.water(x, z), start);
if (WP) {
  r = await ev(([x, z]) => { const m = window.__m; m.set({ at: [x, z, 0], speed: 14, input: { throttle: 0.5, steer: 0, pitch: 0, boost: false, brake: false } }); window.__t.steps(60); m.set({ wreck: 15 }); return window.__t.state(); }, WP);
  out('boat wreck', r, r.tier === 'wreck' && r.form === 'boat');
  // (a light wreck settles sooner: step a second into the scatter, not a fixed time past it)
  r = await ev(() => { const m = window.__m; let i = 0; while (m.crash.state === 'scatter' && i++ < 60) m.set({ step: 1 }); return window.__t.state(); }); await shot('8-boat-wreck');
  r.debris = await ev(() => { const m = window.__m; let d = null; while (m.crash.state === 'scatter') { d = window.__t.debris(); m.set({ step: 1 }); } return d; }); // as they lie when the rebuild starts
  out('boat pieces float', r, r.debris.sunk === 0);
  r = await ev(() => window.__t.finish()); out('boat rebuilt on the water', r, r.crash === 'ok' && r.home && r.form === 'boat' && r.water > 1);
} else console.log('SKIP boat: no open water within 6 km');
// 11. the garage swaps the car's build in the middle of a wreck: the wreck is dropped, the new build's pieces are used next time
r = await ev(t => { const m = window.__m, swap = m.garage.equipped('car').id === 'car-saw' ? 'car-stock' : 'car-saw';
  window.__t.hit('car', t, 22); const was = m.crash.state;
  m.garage.equip(swap); const after = m.crash.state;
  m.set({ wreck: true }); const n = m.crash.snapshot().length, pieces = m.fleet.crafts.car.pieces.length, fin = window.__t.finish();
  return { was, swap, after, n, pieces, fin, equipped: m.garage.equipped('car').id };
}, T);
out('garage swap mid-wreck', r, r.was === 'scatter' && r.after === 'ok' && r.n === r.pieces && r.fin.crash === 'ok' && r.fin.home);
// 12. along the road from the start, through the town and out, holding the road it is on (straight over crossings),
// until the road ends or two minutes are up: no contact at all
r = await ev(([x, z]) => { const m = window.__m, W = m.world; const h = W.nearestRoad(x, z);
  const reach = y => { let u = 0; while (u < 400 && W.nearestRoad(h.x + Math.sin(y) * u, h.z + Math.cos(y) * u).dist < 6) u += 10; return u; }; // the way the road goes on
  const y0 = reach(h.yaw) >= reach(h.yaw + Math.PI) ? h.yaw : h.yaw + Math.PI;
  m.set({ at: [h.x, h.z, y0, 'car'] }); const n0 = m.crash.last.n, w0 = m.crash.wrecks; let dist = 0, lx = m.player.x, lz = m.player.z, ry = y0;
  for (let k = 0; k < 60 * 120; k++) { const P = m.player, nr = W.nearestRoad(P.x, P.z); if (nr.dist > 12) break; /* the road ended: off into the country is not this test */ let y = nr.yaw; if (Math.cos(y - ry) < 0) y += Math.PI; if (Math.cos(y - ry) > 0.7) ry = y; // a crossing road is not taken
    const la = 10 + P.speed * 0.5, ox = Math.cos(y - ry) > 0.7 ? nr.x : P.x, oz = Math.cos(y - ry) > 0.7 ? nr.z : P.z, tx = ox + Math.sin(ry) * la, tz = oz + Math.cos(ry) * la; /* in a crossing: straight on */ let e = Math.atan2(tx - P.x, tz - P.z) - P.yaw; e = Math.atan2(Math.sin(e), Math.cos(e));
    m.set({ input: { throttle: P.speed < 22 ? 1 : 0, steer: Math.max(-1, Math.min(1, e * 2.2)), pitch: 0, boost: false, brake: Math.abs(e) > 0.6 && P.speed > 14 }, step: 1 }); dist += Math.hypot(P.x - lx, P.z - lz); lx = P.x; lz = P.z; }
  return window.__t.state({ km: +(dist / 1000).toFixed(2), knocks: m.crash.last.n - n0, wrecks: m.crash.wrecks - w0 }); }, start);
out('road drive, no contact', r, r.knocks === 0 && r.wrecks === 0 && r.km > 0.5);
await ev(() => window.__m.set({ hold: false, input: null }));
console.log(errors.length ? `${errors.length} page errors` : 'no page errors');
await b.close();
