// What costs what on the GPU: play the game at one spot, paused, hide one thing at a time, read GPU ms per frame. node scripts/perf-ab.mjs [query]
import { chromium } from 'playwright-core';
const extra = process.argv[2] ?? '';
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1296,810'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto(`http://localhost:5230/index.html?gpu&q=0&pr=1${extra ? '&' + extra : ''}`); await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 }); await p.bringToFront();
await p.evaluate(() => { const m = window.__m, s = m.world.spawn(); m.set({ play: true, at: [s.x, s.z, s.yaw, 'car'], input: { throttle: 1, steer: 0, pitch: 0, boost: false, brake: false } }); });
await p.waitForTimeout(9000); await p.evaluate(() => { window.__m.st.paused = true; });
const names = await p.evaluate(() => window.__m.world.group.children.map((c, i) => `${i}:${c.name || c.type}${c.isInstancedMesh ? ' x' + c.count : ''}${c.geometry ? ' ' + Math.round((c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position?.count ?? 0) / 3 * (c.isInstancedMesh ? c.count : 1) / 1000) + 'k' : ''}${c.visible ? '' : ' (hidden)'}`));
console.log('world.group:', names.join(' | '));
const measure = async code => { await p.evaluate(code => { const m = window.__m; m.frame.nopost = false; m.world.sun.castShadow = true; m.world.group.children.forEach(c => { if (c.userData._h) { c.visible = true; c.userData._h = false; } }); m.fleet.group.visible = true; m.missions.group.visible = true; document.getElementById('ui').style.display = ''; if (code) eval(code); }, code); await p.waitForTimeout(600); await p.evaluate(() => { window.__m.gpu.all.length = 0; }); await p.waitForTimeout(2200); return p.evaluate(() => { const a = window.__m.gpu.all.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)] ?? NaN; }); };
const hide = re => `m.world.group.children.forEach(c=>{if(c.visible&&${re}.test(c.name||c.type)){c.visible=false;c.userData._h=true}})`;
const kinds = [...new Set(await p.evaluate(() => window.__m.world.group.children.filter(c => c.visible).map(c => (c.name || c.type).replace(/[-_ ]?\d+$/, ''))))];
const tests = { 'as is': '', 'no bloom': 'm.frame.nopost=true', 'no shadow map': 'm.world.sun.castShadow=false', 'no vehicle': 'm.fleet.group.visible=false', 'no mission beacons': 'm.missions.group.visible=false', 'no HUD': 'document.getElementById("ui").style.display="none"' };
for (const k of kinds) tests['no ' + k] = hide('/^' + k.replace(/[^A-Za-z0-9 ]/g, '.') + '/');
tests['nothing of the world'] = hide('/./');
let base = 0; console.log('GPU ms per frame (median) at full quality, 1280x720');
for (const [name, code] of Object.entries(tests)) { const v = await measure(code); if (!code) base = v; console.log(name.padEnd(26), v.toFixed(1).padStart(6), code ? ('saves ' + (base - v).toFixed(1)).padStart(12) : ''); }
await b.close();
