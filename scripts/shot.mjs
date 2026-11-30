// Headless Chrome capture: node scripts/shot.mjs <page.html?query> <shots.json | inline JSON> [--w 1280 --h 720]
// Each shot: { name, set: {...passed to window.__m.set}, wait?: ms, eval?: "js" }
import { chromium } from 'playwright-core'; import fs from 'node:fs';
const [page, spec] = process.argv.slice(2); const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const shots = JSON.parse(fs.existsSync(spec) ? fs.readFileSync(spec, 'utf8') : spec);
const port = process.env.PORT || 5230;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--force_high_performance_gpu', ...(process.env.AUTOPLAY ? ['--autoplay-policy=no-user-gesture-required'] : [])] });
const p = await b.newPage({ viewport: { width: arg('w', 1280), height: arg('h', 720) } });
p.on('console', m => { const t = m.text(); if (!/\[vite\]|Download the/.test(t)) console.log('[console]', t.slice(0, 400)); }); p.on('pageerror', e => console.log('[pageerror]', String(e.stack || e).slice(0, 900)));
await p.goto(`http://localhost:${port}/${page}`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 120000 });
fs.mkdirSync('shots', { recursive: true });
for (const s of shots) {
  if (s.set) await p.evaluate(o => window.__m.set(o), s.set);
  if (s.eval) console.log(s.name, '=>', JSON.stringify(await p.evaluate(s.eval)));
  await p.waitForTimeout(s.wait ?? 350);
  if (s.name) await p.screenshot({ path: `shots/${s.name}.png` });
}
await b.close();
