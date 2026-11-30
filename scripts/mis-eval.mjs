// Evaluate JS in the running game (headless): node scripts/mis-eval.mjs "<query>" "<js expression, may be async>"
import { chromium } from 'playwright-core';
const [query, js] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
p.on('pageerror', e => console.log('[pageerror]', String(e.stack || e).slice(0, 600)));
p.on('console', m => { const t = m.text(); if (t.startsWith('[eval]')) console.log(t.slice(7)); else if (m.type() === 'error') console.log('[console.error]', t.slice(0, 400)); });
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html?${query}`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 });
await p.evaluate(() => { localStorage.clear(); window.__m.set({ play: true }); });
await p.waitForTimeout(800);
console.log(JSON.stringify(await p.evaluate(`(async () => { const m = window.__m, log = (...a) => console.log('[eval] ' + a.join(' ')); ${js} })()`), null, 1));
await b.close();
