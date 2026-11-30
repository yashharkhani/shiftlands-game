// Worst single-frame cost of missions.update and world.update while playing at speed, in a visible window.
// node scripts/spikes.mjs [query] [--secs 20]
import { chromium } from 'playwright-core';
const query = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'seed=777';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1296,810'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html?${query}`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 }); await p.bringToFront();
await p.evaluate(() => {
  const m = window.__m; const rec = window.__rec = { missions: [], world: [] };
  const W = m.world, calls = window.__calls = {}; let inM = false;
  for (const fn of ['placesNear', 'nearestRoad', 'solidsNear', 'heightAt', 'depthAt', 'onRoad', 'biomeAt']) { const f = W[fn].bind(W); W[fn] = (...a) => { if (!inM) return f(...a); const t = performance.now(); const r = f(...a); const d = performance.now() - t; const c = calls[fn] ??= { n: 0, ms: 0 }; c.n++; c.ms += d; return r; }; }
  const slow = window.__slow = [];
  for (const k of ['missions', 'world']) { const o = m[k], f = o.update.bind(o); o.update = (...a) => { if (k === 'missions') { inM = true; for (const c in calls) delete calls[c]; } const t = performance.now(); f(...a); const d = performance.now() - t; rec[k].push(d); if (k === 'missions') { inM = false; if (d > 3) slow.push([d.toFixed(1), m.missions.dev.stats().profLbl, JSON.stringify(Object.fromEntries(Object.entries(calls).map(([q, c]) => [q, c.n + '/' + c.ms.toFixed(1)])))]); } }; }
});
await p.evaluate(() => window.__m.set({ play: true })); await p.waitForTimeout(4000);
console.log('first seconds of play:', await p.evaluate(() => { const d = window.__rec.missions.slice().sort((a, b) => b - a); return 'worst mission frames ' + d.slice(0, 3).map(x => x.toFixed(1)).join(' ') + ' ms; ' + window.__slow.join(' | '); }));
const go = { throttle: 1, steer: 0, pitch: 0, boost: false, brake: false };
const runs = [
  ['car on road', m => { const s = m.world.spawn(); m.set({ play: true, at: [s.x, s.z, s.yaw, 'car'], input: { throttle: 1, steer: 0, pitch: 0, boost: true, brake: false } }); }],
  ['jet 400 m boost', m => { m.set({ form: 'jet' }); m.set({ alt: 400, pitch: 0, input: { throttle: 1, steer: 0.04, pitch: 0, boost: true, brake: false } }); }],
];
for (const [name, fn] of runs) {
  await p.evaluate(`(${fn})(window.__m)`); await p.waitForTimeout(3000);
  await p.evaluate(() => { window.__rec.missions.length = 0; window.__slow.length = 0; window.__rec.world.length = 0; const s = window.__m.missions.dev.stats(); window.__s0 = { ...s }; });
  await p.waitForTimeout(arg('secs', 20) * 1000);
  const r = await p.evaluate(() => { const R = window.__rec, o = {}; for (const k in R) { const d = R[k].slice().sort((a, b) => a - b); o[k] = { n: d.length, mean: d.reduce((a, b) => a + b, 0) / d.length, p99: d[Math.floor(d.length * 0.99)], max: d[d.length - 1], over3: d.filter(x => x > 3).length }; } o.speed = window.__m.player.speed; o.stats = window.__m.missions.dev.stats(); o.offers = window.__m.missions.offers().length; return o; });
  console.log(name, 'speed', r.speed.toFixed(0), 'offers', r.offers, 'fill max', r.stats.profMax.toFixed(2), r.stats.profLbl);
  console.log((await p.evaluate(() => window.__slow.splice(0).join(String.fromCharCode(10)))));
  for (const k of ['missions', 'world']) console.log('  ', k.padEnd(9), 'frames', r[k].n, 'mean', r[k].mean.toFixed(3), 'p99', r[k].p99.toFixed(2), 'max', r[k].max.toFixed(2), '>3ms', r[k].over3);
}
await b.close();
