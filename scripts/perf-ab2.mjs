// Frame time (not GPU time) with one thing switched off at a time, three rounds in rotation. node scripts/perf-ab2.mjs [query]
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1296,810'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto(`http://localhost:5230/index.html?${process.argv[2] ?? 'q=4'}`); await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 }); await p.bringToFront();
await p.evaluate(() => { const m = window.__m, s = m.world.spawn(); m.set({ play: true, at: [s.x, s.z, s.yaw, 'car'], input: { throttle: 0.5, steer: 0.02, pitch: 0, boost: false, brake: false } }); });
await p.waitForTimeout(8000);
const time = () => p.evaluate(() => new Promise(res => { let n = 0; const t0 = performance.now(); const f = now => { n++; if (now - t0 < 2500) requestAnimationFrame(f); else res((now - t0) / n); }; requestAnimationFrame(f); }));
const hide = re => `m.world.group.children.forEach(c=>{if(c.visible&&${re}.test(c.name||c.type)){c.visible=false;c.userData._h=true}})`;
const tests = { 'as is': '', 'HUD hidden': 'document.getElementById("ui").style.display="none"', 'no backdrop blur': 'document.documentElement.classList.add("noblur")', 'no ground': hide('/^ground/'), 'no water': hide('/^water/'), 'no towns': hide('/^site/'), 'no props': hide('/^(props|far)/'), 'no vehicle': 'm.fleet.group.visible=false', 'no beacons': 'm.missions.group.visible=false', 'no world at all': hide('/./'), 'paused': 'm.st.paused=true' };
await p.addStyleTag({ content: '.noblur *{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}' });
const sum = {};
for (let r = 0; r < 3; r++) for (const [name, code] of Object.entries(tests)) {
  await p.evaluate(code => { const m = window.__m; m.st.paused = false; document.documentElement.classList.remove('noblur'); m.world.group.children.forEach(c => { if (c.userData._h) { c.visible = true; c.userData._h = false; } }); m.fleet.group.visible = true; m.missions.group.visible = true; document.getElementById('ui').style.display = ''; if (code) eval(code); }, code);
  await p.waitForTimeout(500); (sum[name] ??= []).push(await time());
}
console.log('mean frame ms, three rounds, then the best');
for (const [name, v] of Object.entries(sum)) console.log(name.padEnd(18), v.map(x => x.toFixed(1).padStart(6)).join(''), '   best', Math.min(...v).toFixed(1));
await b.close();
