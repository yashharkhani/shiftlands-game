// Screenshots of the mission story layer (round 6): node scripts/mis-shots.mjs [--w 1280 --h 720] [--suffix ""]
// Writes shots/mis-*.png: offer, briefing, fragile meter, radio, result, storyline offer, rescue, journal.
import { chromium } from 'playwright-core';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const W = +arg('w', 1280), H = +arg('h', 720), sfx = arg('suffix', '');
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const p = await b.newPage({ viewport: { width: W, height: H } });
p.on('pageerror', e => console.log('[pageerror]', String(e.stack || e).slice(0, 500)));
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html?seed=${arg('seed', 777)}`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 });
await p.evaluate(() => { localStorage.clear(); localStorage.setItem('shiftlands.ui.onboard', '3'); window.__m.set({ play: true }); });
await p.waitForTimeout(1500);
const shot = async (name, wait = 900) => { await p.waitForTimeout(wait); await p.screenshot({ path: `shots/mis-${name}${sfx}.png` }); console.log('shot', name); };
const ev = (f, a) => p.evaluate(f, a);
const clear = async () => { await ev(() => document.querySelector('#r-ok')?.click()); const t0 = Date.now(); await p.waitForFunction(() => !window.__m.missions.active, null, { timeout: 30000 }).catch(() => console.log('still active')); console.log('cleared in', Date.now() - t0, 'ms'); };
// helpers in the page
await ev(() => {
  const m = window.__m, D = m.missions.dev;
  window.__h = {
    find(kinds, want) { for (let k = 0; k < 12; k++) { const a = k * 2.4, r = k ? 1200 + k * 800 : 0; const x = m.player.x + Math.cos(a) * r, z = m.player.z + Math.sin(a) * r; const l = kinds === 'story' ? D.story(x, z) : D.scan(x, z, kinds); const s = l.find(want || (() => true)); if (s) return s; } return null; },
    stand(s) { D.offer(s); const f0 = s.allowed ? s.allowed[0] : 'car', f = f0 === 'jet' && !s.air ? 'car' : f0, y = s.cps[0] ? Math.atan2(s.cps[0].x - s.ox, s.cps[0].z - s.oz) : 0; m.set({ at: [s.ox - Math.sin(y) * 4, s.oz - Math.cos(y) * 4, y, f], input: { throttle: 0, steer: 0, pitch: 0, boost: false, brake: true } }); },
  };
});
// 1. an offer with fragile cargo
const t1 = await ev(() => { const s = __h.find(['delivery'], s => s.m.story && s.m.story.cargo && s.m.story.cargo.kind === 'fragile') || __h.find(['delivery']); window.__s = s; __h.stand(s); return s.m.title; });
console.log('offer:', t1); await shot('offer', 1800);
// 2. start: the briefing on the radio
await ev(() => { window.__m.actions.startMission(window.__s.m.id); }); await shot('briefing', 2600);
// 3. drive on, take a knock: the condition meter drops
await ev(() => window.__m.set({ input: { throttle: 0.6, steer: 0, pitch: 0, boost: false, brake: false } })); await p.waitForTimeout(2500);
await ev(() => window.__m.missions.dev.knock(0.4)); await shot('fragile', 500);
// 4. a mid-mission radio line
await p.waitForTimeout(5500); await ev(() => window.__m.missions.dev.talk('mid')); await shot('radio', 700);
// 5. the result card
await ev(() => { window.__m.set({ input: { throttle: 0, steer: 0, pitch: 0, boost: false, brake: true } }); window.__m.missions.dev.end(true); }); await shot('result', 2200);
await clear();
// 6. a storyline step
const t6 = await ev(() => { const s = __h.find('story'); if (!s) return null; window.__s = s; __h.stand(s); return s.m.title + ' / ' + s.m.story.chain.title; });
console.log('story:', t6); await shot('story', 1800);
await ev(() => { window.__m.missions.dev.force(window.__s); }); await p.waitForTimeout(1500); await ev(() => window.__m.missions.dev.end(true)); await p.waitForTimeout(1500);
await clear();
// 7. a rescue: someone waiting by the road, flare above them
const t7 = await ev(() => { const s = __h.find(['rescue'], s => !s.cps[0].forms || s.cps[0].forms[0] !== 'boat') || __h.find(['rescue']); window.__s = s; __h.stand(s); window.__m.missions.dev.force(s); const c = s.cps.find(q => q.pickup); const y = Math.atan2(c.x - s.ox, c.z - s.oz); window.__m.set({ at: [c.x - Math.sin(y) * 45, c.z - Math.cos(y) * 45, y, s.allowed ? s.allowed[0] : 'car'] }); return s.m.title; });
console.log('rescue:', t7); await shot('rescue', 2500);
await ev(() => window.__m.missions.dev.end(false)); await p.waitForTimeout(1200); await shot('result-fail', 1200);
await clear();
// 8. the journal
await ev(() => window.__m.set({ screen: 'journal' })); await shot('journal', 1200);
await b.close();
