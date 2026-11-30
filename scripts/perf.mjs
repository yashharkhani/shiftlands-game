// Real frame times in a visible Chrome window (headless Chrome throttles frames). node scripts/perf.mjs [query] [--secs 5 --settle 6000]
// Plays the game: in town, on the open road, on water, in the air; reports mean / 95th / worst frame, draw calls, triangles, quality step.
import { chromium } from 'playwright-core';
const query = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', ...(process.env.NVIDIA ? ['--force_high_performance_gpu'] : []), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1296,810'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
const t0 = Date.now();
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html${query ? '?' + query : ''}`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 }); await p.bringToFront();
console.log('load to ready', ((Date.now() - t0) / 1000).toFixed(1), 's   ', await p.evaluate(() => (window.__m.renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2') + ' on "' + window.__m.gpuName.trim() + '", light world: ' + window.__m.lowQ));
const go = { throttle: 1, steer: 0, pitch: 0, boost: false, brake: false };
const steps = [
  ['town street', m => { const s = m.world.spawn(); m.set({ play: true, at: [s.x, s.z, s.yaw, 'car'], input: null }); }],
  ['road, car at speed', (m, go) => { m.set({ input: go }); }],
  ['bike', (m, go) => { m.set({ form: 'bike', input: go }); }],
  ['boat on water', (m, go) => { let d = m.world.placesNear(m.player.x, m.player.z, 6000, 'dock')[0]; if (!d) { for (let r = 200; r < 9000 && !d; r += 200) for (let a = 0; a < 6.28; a += 0.3) { const x = m.player.x + Math.cos(a) * r, z = m.player.z + Math.sin(a) * r; if (m.world.depthAt(x, z) > 3) { d = { x, z }; break; } } } let w = d; if (d) for (let r = 20; r < 500; r += 20) { let ok = false; for (let a = 0; a < 6.28; a += 0.4) { const x = d.x + Math.cos(a) * r, z = d.z + Math.sin(a) * r; if (m.world.depthAt(x, z) > 3) { w = { x, z }; ok = true; break; } } if (ok) break; } m.set({ at: [w.x, w.z, 0], input: { ...go, steer: 0.15 } }); }],
  ['jet, low', (m, go) => { const s = m.world.spawn(); m.set({ at: [s.x, s.z, s.yaw, 'jet'], input: go }); }],
  ['jet, 600 m, boost', (m, go) => { m.set({ alt: 600, input: { ...go, boost: true } }); }],
];
console.log('where'.padEnd(20), 'mean', '  p95', ' max', ' fps', 'calls', '   tris', ' step');
for (const [name, fn] of steps) {
  await p.evaluate(`(${fn})(window.__m, ${JSON.stringify(go)})`);
  await p.waitForTimeout(arg('settle', 6000));
  const r = await p.evaluate(secs => new Promise(res => { const d = []; let last = performance.now(); const s0 = last; const f = now => { d.push(now - last); last = now; if (now - s0 < secs * 1000) requestAnimationFrame(f); else { if (d.length > 1) d.shift(); d.sort((a, b) => a - b); const i = window.__m.renderer.info.render; res({ mean: d.reduce((a, b) => a + b, 0) / d.length, p95: d[Math.floor(d.length * 0.95)], max: d[d.length - 1], calls: i.drawCalls, tris: i.triangles, lv: window.__m.frame.level, cpu: window.__m.frame.cpu }); } }; requestAnimationFrame(f); }), arg('secs', 5));
  console.log(name.padEnd(20), r.mean.toFixed(1).padStart(4), r.p95.toFixed(1).padStart(5), r.max.toFixed(0).padStart(4), (1000 / r.mean).toFixed(0).padStart(4), String(r.calls).padStart(5), String(r.tris).padStart(7), String(r.lv).padStart(4), '  cpu ms:', Object.entries(r.cpu).map(([k, v]) => k + ' ' + v.toFixed(1)).join(' '));
}
await b.close();
