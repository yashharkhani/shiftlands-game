// Frame times where the surroundings are heaviest, in a visible Chrome window (headless Chrome throttles frames): driving
// a forest road, driving a farmland road, a jet over the woods and over the fields. Spots are for seed 777.
// node scripts/perf-world.mjs [query] [--port 5230 --secs 5 --settle 6000]
// Compare two builds by serving each (npx vite preview --outDir <dir> --port <n>) and running this against both, in turns.
import { chromium } from 'playwright-core';
const query = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1296,810'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
await p.goto(`http://localhost:${arg('port', 5230)}/index.html?seed=777${query ? '&' + query : ''}`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 }); await p.bringToFront();
console.log(await p.evaluate(() => (window.__m.renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2') + ', light world: ' + window.__m.lowQ));
const go = { throttle: 1, steer: 0, pitch: 0, boost: false, brake: false };
const FOREST = [-12358, -1648], FARM = [-5607, -3462];
const steps = [
  ['forest road', `m => { const h = m.world.nearestRoad(${FOREST}); m.set({ play: true, at: [h.x, h.z, h.yaw, 'car'], input: GO }); }`],
  ['farmland road', `m => { const h = m.world.nearestRoad(${FARM}); m.set({ at: [h.x, h.z, h.yaw, 'car'], input: GO }); }`],
  ['jet, woods, 260 m', `m => { const h = m.world.nearestRoad(${FOREST}); m.set({ at: [h.x, h.z, h.yaw, 'jet'], input: GO }); m.set({ alt: 260 }); }`],
  ['jet, fields, 120 m', `m => { const h = m.world.nearestRoad(${FARM}); m.set({ at: [h.x, h.z, h.yaw, 'jet'], input: GO }); m.set({ alt: 120 }); }`],
];
console.log('where'.padEnd(20), 'mean', '  p95', ' max', ' fps', 'calls', '   tris', ' step');
for (const [name, fn] of steps) {
  await p.evaluate(`(${fn.replaceAll('GO', JSON.stringify(go))})(window.__m)`);
  await p.waitForTimeout(arg('settle', 6000));
  const r = await p.evaluate(secs => new Promise(res => { const d = []; let last = performance.now(); const s0 = last; const f = now => { d.push(now - last); last = now; if (now - s0 < secs * 1000) requestAnimationFrame(f); else { if (d.length > 1) d.shift(); d.sort((a, b) => a - b); const i = window.__m.renderer.info.render; res({ mean: d.reduce((a, b) => a + b, 0) / d.length, p95: d[Math.floor(d.length * 0.95)], max: d[d.length - 1], calls: i.drawCalls, tris: i.triangles, lv: window.__m.frame.level, cpu: window.__m.frame.cpu }); } }; requestAnimationFrame(f); }), arg('secs', 5));
  // with ?gpu in the query: the median GPU time per frame over the same window (frame times hide it under a frame cap)
  const gpu = await p.evaluate(() => { const a = (window.__m.gpu && window.__m.gpu.all || []).slice(-150).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : NaN; });
  console.log(name.padEnd(20), r.mean.toFixed(1).padStart(4), r.p95.toFixed(1).padStart(5), r.max.toFixed(0).padStart(4), (1000 / r.mean).toFixed(0).padStart(4), String(r.calls).padStart(5), String(r.tris).padStart(7), String(r.lv).padStart(4), Number.isNaN(gpu) ? '' : '  gpu ' + gpu.toFixed(1), '  cpu ms:', Object.entries(r.cpu).map(([k, v]) => k + ' ' + v.toFixed(1)).join(' '));
}
await b.close();
