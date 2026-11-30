// Finds long frames in the first seconds of play (visible window) and says which part took the time. node scripts/hitch.mjs [query]
import { chromium } from 'playwright-core';
const query = process.argv[2] || 'seed=777';
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1296,810'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html?${query}`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 }); await p.bringToFront();
const log = await p.evaluate(() => new Promise(res => {
  const m = window.__m, t0 = performance.now(), out = [], parts = {};
  const wrap = (o, k, name) => { const f = o[k].bind(o); o[k] = (...a) => { const t = performance.now(); const r = f(...a); parts[name] = (parts[name] || 0) + performance.now() - t; return r; }; };
  wrap(m.world, 'update', 'world'); wrap(m.missions, 'update', 'missions'); wrap(m.ui, 'update', 'ui'); wrap(m.renderer, 'render', 'render'); wrap(m.sim, 'step', 'sim');
  new PerformanceObserver(l => { for (const e of l.getEntries()) out.push(`longtask ${(e.startTime - t0).toFixed(0)}ms +${e.duration.toFixed(0)}`); }).observe({ type: 'longtask' });
  let last = performance.now(), lv = m.frame.level;
  const s = m.world.spawn(); m.set({ play: true, at: [s.x, s.z, s.yaw, 'car'], input: null });
  const f = now => {
    const d = now - last; last = now;
    if (d > 120) out.push(`frame at ${(now - t0).toFixed(0)}ms took ${d.toFixed(0)}ms; parts ${Object.entries(parts).map(([k, v]) => k + ' ' + v.toFixed(0)).join(', ')}; level ${m.frame.level}; offers ${m.missions.offers().length}`);
    if (m.frame.level !== lv) { out.push(`level ${lv} -> ${m.frame.level} at ${(now - t0).toFixed(0)}ms`); lv = m.frame.level; }
    for (const k in parts) parts[k] = 0;
    if (now - t0 < 14000) requestAnimationFrame(f); else res(out);
  };
  requestAnimationFrame(f);
}));
console.log(log.join('\n')); await b.close();
