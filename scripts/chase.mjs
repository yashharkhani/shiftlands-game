// Police chases, played by a getaway driver: a crime, then the player's car runs the street grid at a set speed, turning
// at random at junctions (never back), for up to 120 s of game time. Reports, per run, how it ended (busted, escaped,
// still going), when, how close the police got, how often they lost sight, and how many units got stuck.
// node scripts/chase.mjs [--speed 30] [--runs 4] [--stars 1] [--seed 424242]
// The car is moved along the roads directly (no steering: this tests the police, not a driver), the game loop held.
import { chromium } from 'playwright-core';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const p = await b.newPage({ viewport: { width: 640, height: 360 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html?seed=${arg('seed', 424242)}&q=4&nocrowd`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 });
await p.evaluate(() => { localStorage.clear(); window.__m.set({ play: true }); });
await p.waitForTimeout(1500);
const out = [];
for (let run = 0; run < arg('runs', 4); run++) {
  const r = await p.evaluate(({ speed, stars, run }) => {
    const m = window.__m, W = m.world, L = W.dev.L, P = W.police, G = 600, HWs = [6, 10, 14];
    let seed = 1234567 + run * 7919; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    P.clear(); m.set({ hold: true });
    // start on a road near the origin of this run
    const s0 = W.spawn(), h = W.nearestRoad(s0.x + run * 900, s0.z - run * 700), ns0 = Math.abs(Math.sin(h.yaw)) < 0.5;
    const AX = { i: 0, n: 5, sp: 120, u: 0, k: 0, line: 0, d: 0, ave: false, a: 0, b: 0 }, R = { x: { ...AX }, z: { ...AX }, cx: 0, cz: 0, ex: 0, ez: 0, cell: 0 };
    const S = { ns: ns0, line: L.axis((ns0 ? h.x : h.z) + 0.01, ns0 ? L.salts.SX : L.salts.SZ, { ...AX }).line, dir: 1, a: ns0 ? h.z : h.x };
    const roadAt = (ns, line, a) => (ns ? L.roads(line + 0.01, a, R).ex : L.roads(a, line + 0.01, R).ez) > 0 && L.height(ns ? line : a, ns ? a : line) > 0.5;
    const nextLine = (a, dir, ns) => { const A = L.axis(a + dir * 0.05, ns ? L.salts.SZ : L.salts.SX, { ...AX }); const k = dir > 0 ? Math.floor(A.u / A.sp) + 1 : Math.ceil(A.u / A.sp) - 1; return A.i * G + k * A.sp; };
    let jl = nextLine(S.a, S.dir, S.ns), cur = speed;
    const lane = () => (S.ns ? -S.dir : S.dir) * 3;
    const place = () => { const x = S.ns ? S.line + lane() : S.a, z = S.ns ? S.a : S.line + lane(); m.sim.pos.set(x, L.height(x, z) + 0.05, z); m.sim.yaw = S.ns ? (S.dir > 0 ? 0 : Math.PI) : (S.dir > 0 ? Math.PI / 2 : -Math.PI / 2); m.sim.speed = cur; };
    place(); m.set({ input: { throttle: 0, steer: 0, pitch: 0, boost: false, brake: false } });
    const ev = []; const off = P.on(e => ev.push({ t: T, ...e }));
    let T = 0, minD = 1e9, lost = 0, wasSeen = false, maxUnits = 0, wrecks = 0, stuckGone = 0, end = 'going', endT = 120, rams = 0, lastKnock = m.crash.last.n;
    for (let k = 0; k < stars; k++) P.crime(m.player.x, m.player.z);
    const dt = 1 / 60;
    // the way out of the next crossing is chosen early, so the car can brake for a turn (to 14 m/s, at 12 m/s/s) like a
    // real one; it speeds up again at 10 m/s/s
    const choose = () => { const opts = [];
      if (roadAt(S.ns, S.line, jl + S.dir * 20)) opts.push([S.ns, S.line, S.dir, 2]);
      for (const d of [1, -1]) if (roadAt(!S.ns, jl, S.line + d * 20)) opts.push([!S.ns, jl, d, 1]);
      if (!opts.length) opts.push([S.ns, S.line, -S.dir, 1]);
      let w = rnd() * opts.reduce((s2, o) => s2 + o[3], 0); for (const o of opts) { if ((w -= o[3]) < 0) return o; } return opts[0]; };
    let pick = choose();
    for (let f = 0; f < 120 * 60; f++) {
      // the getaway: along the road; at a crossing straight on (2 in 4), left or right (where those roads go), never back
      const turnAhead = pick[0] !== S.ns || pick[2] !== S.dir, dj = Math.abs(jl - S.a);
      const want = turnAhead ? Math.min(speed, Math.sqrt(14 * 14 + 2 * 12 * dj)) : speed;
      cur += Math.max(-12 * dt, Math.min(10 * dt, want - cur));
      S.a += S.dir * cur * dt;
      if (S.dir * (S.a - jl) >= 0) {
        if (pick[0] === S.ns) { S.dir = pick[2]; S.a = jl; } // straight on (or back)
        else { const a2 = S.line; S.ns = pick[0]; S.line = pick[1]; S.dir = pick[2]; S.a = a2; } // turned: along the new road from the crossing
        jl = nextLine(S.a, S.dir, S.ns); pick = choose();
      }
      place(); m.set({ step: 1 }); T += dt;
      if (m.crash.wrecked) { wrecks++; m.crash.cancel(); }
      if (m.crash.last.n !== lastKnock) { lastKnock = m.crash.last.n; rams++; }
      const st = P.state; let d = 1e9; for (const u of st.units) d = Math.min(d, Math.hypot(u.x - m.player.x, u.z - m.player.z));
      minD = Math.min(minD, d); maxUnits = Math.max(maxUnits, st.units.length);
      if (wasSeen && !st.seen) lost++; wasSeen = st.seen;
      if (ev.some(e => e.type === 'busted')) { end = 'busted'; endT = T; break; }
      if (ev.some(e => e.type === 'escaped')) { end = 'escaped'; endT = T; break; }
    }
    for (const u of P.units) if (!u.on && u.stuck > 6) stuckGone++;
    off(); P.clear(); m.set({ input: null, hold: false });
    return { end, t: +endT.toFixed(1), minD: Math.round(minD), lostSight: lost, maxUnits, knocks: rams, wrecks, stuck: stuckGone, stars: ev.filter(e => e.type === 'wanted').map(e => e.stars).pop() ?? stars };
  }, { speed: arg('speed', 30), stars: arg('stars', 1), run });
  out.push(r);
  console.log(`speed ${arg('speed', 30)} m/s, run ${run + 1}:`, JSON.stringify(r));
}
const n = out.length, c = k => out.filter(r => r.end === k).length;
console.log(`summary: busted ${c('busted')}/${n}, escaped ${c('escaped')}/${n}, going ${c('going')}/${n}; closest median ${out.map(r => r.minD).sort((a, b) => a - b)[n >> 1]} m`);
await b.close();
