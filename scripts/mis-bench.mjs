// missions.update cost per simulated frame (headless, CPU only): car on the road and jet at 400 m with boost, 1800 ticks each.
// Same ticks for any build, so two builds can be compared under the same machine load. PORT=... node scripts/mis-bench.mjs [seed]
import { chromium } from 'playwright-core';
const seed = process.argv[2] || 777;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html?seed=${seed}&q=4`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 });
await p.evaluate(() => { localStorage.clear(); window.__m.set({ play: true }); });
await p.waitForTimeout(1000);
const r = await p.evaluate(async () => {
  const m = window.__m, rec = []; const f = m.missions.update.bind(m.missions);
  m.missions.update = (...a) => { const t = performance.now(); f(...a); rec.push(performance.now() - t); };
  const run = async (setup, n) => { setup(); rec.length = 0; for (let i = 0; i < n / 30; i++) { m.set({ step: 30 }); await new Promise(r => setTimeout(r, 0)); } const d = rec.slice().sort((a, b) => a - b); return { n: d.length, mean: +(d.reduce((a, b) => a + b, 0) / d.length).toFixed(3), p99: +d[Math.floor(d.length * 0.99)].toFixed(2), max: +d[d.length - 1].toFixed(2) }; };
  const s = m.world.spawn(); const go = { throttle: 1, steer: 0, pitch: 0, boost: true, brake: false };
  const car = await run(() => m.set({ at: [s.x, s.z, s.yaw, 'car'], input: go }), 1800);
  const f0 = m.missions.dev.stats().profFill; const jet = await run(() => { m.set({ form: 'jet', step: 60 }); m.set({ alt: 400, pitch: 0, input: { ...go, steer: 0.04 } }); }, 1800);
  jet.fill = +((m.missions.dev.stats().profFill - f0) / jet.n).toFixed(3); jet.by = Object.fromEntries(Object.entries(m.missions.dev.stats().profBy || {}).map(([k, v]) => [k, +v.toFixed(0)])); return { car, jet };
});
console.log(JSON.stringify(r));
await b.close();
