// Long frames while driving, and what changed in them, in a visible window. node scripts/stalls.mjs [query] [--secs 25]
// Each frame over 150 ms is listed with: the quality step, whether the environment map (scene.environment) was swapped
// in that frame, and the time spent in world.update and renderer.render.
import { chromium } from 'playwright-core';
const query = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1296,810'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html${query ? '?' + query : ''}`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 }); await p.bringToFront();
const out = await p.evaluate(secs => new Promise(res => {
  const m = window.__m, t0 = performance.now(), log = [], parts = { world: 0, render: 0 };
  const wrap = (o, k, name) => { const f = o[k].bind(o); o[k] = (...a) => { const t = performance.now(); const r = f(...a); parts[name] += performance.now() - t; return r; }; };
  wrap(m.world, 'update', 'world'); wrap(m.renderer, 'render', 'render');
  const s = m.world.spawn(); m.set({ play: true, at: [s.x, s.z, s.yaw, 'car'], input: { throttle: 1, steer: 0, pitch: 0, boost: false, brake: false } });
  let last = performance.now(), env = m.scene.environment, swaps = 0, n = 0, long = 0, lv = m.frame.level;
  const f = now => {
    const d = now - last; last = now; n++;
    const swapped = m.scene.environment !== env; if (swapped) { swaps++; env = m.scene.environment; }
    if (d > 150) { long++; log.push(`${((now - t0) / 1000).toFixed(1)} s: ${d.toFixed(0)} ms  step ${m.frame.level}  env swapped ${swapped}  world ${parts.world.toFixed(0)} ms  render ${parts.render.toFixed(0)} ms`); }
    if (m.frame.level !== lv) { log.push(`${((now - t0) / 1000).toFixed(1)} s: quality step ${lv} -> ${m.frame.level}`); lv = m.frame.level; }
    parts.world = 0; parts.render = 0;
    if (now - t0 < secs * 1000) requestAnimationFrame(f); else res({ log, swaps, frames: n, long });
  };
  requestAnimationFrame(f);
}), arg('secs', 25));
console.log(out.log.join('\n'));
console.log(`frames ${out.frames}, over 150 ms: ${out.long}, environment swaps: ${out.swaps}`);
await b.close();
