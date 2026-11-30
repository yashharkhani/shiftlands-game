// Plays a mission for real: finds an offer of a kind, starts it, and steers the real simulation (car / bike / boat / jet)
// through every checkpoint, changing form when the mission asks. Game time runs faster than real time (tick steps).
// node scripts/drive.mjs [kind=multi] [--n 1] [--seed 777] [--skip 0] [--careful: under the wreck speed in towns and off road]
// Kinds: delivery race time-trial air-rings boat-slalom explore stunt multi rescue survey. Rescue stops beside someone; survey holds the jet level over places.
import { chromium } from 'playwright-core';
const kind = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'multi';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
p.on('console', m => { const t = m.text(); if (t.startsWith('[drive]')) console.log(t.slice(8)); });
await p.goto(`http://localhost:${process.env.PORT || 5230}/index.html?seed=${arg('seed', 777)}&q=4`);
await p.waitForFunction(() => window.__m && window.__m.ready, null, { timeout: 180000 });
await p.evaluate(() => { localStorage.clear(); window.__m.set({ play: true }); });
await p.waitForTimeout(1500);

const result = await p.evaluate(async ({ kind, n, skip, trace, form, careful }) => {
  const process_trace = trace, process_form = form, process_careful = careful;
  const m = window.__m, W = m.world, log = (...a) => console.log('[drive] ' + a.join(' '));
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const out = [];
  // find offers of this kind on a spiral out from the start
  const found = [];
  for (let k = 0; k < 40 && found.length < n + skip; k++) {
    const a = k * 2.4, r = k ? 1500 + k * 900 : 0, x = m.player.x + Math.cos(a) * r, z = m.player.z + Math.sin(a) * r;
    for (const s of m.missions.dev.scan(x, z, [kind])) if (!found.some(f => f.m.id === s.m.id)) found.push(s);
  }
  log('found', found.length, kind, 'offers');
  for (const s of found.slice(skip, skip + n)) {
    const evs = [], radio = []; const off = m.missions.on(e => { if (e.type === 'radio') { radio.push(e.line.who.name.split(' ')[0] + ': ' + e.line.text); log('  radio', e.line.who.name.split(' ')[0] + ':', e.line.text); }
      if (e.type === 'cargo-hit') log('  knock', e.hit.toFixed(2), '->', Math.round(e.value * 100) + '%', 'form', m.player.form, 'speed', m.player.speed.toFixed(0), 'alt', m.player.alt.toFixed(1), 'water', m.player.onWater, 'at', m.player.x.toFixed(0), m.player.z.toFixed(0), 'yaw', m.player.yaw.toFixed(2), 'idx', m.missions.active && m.missions.active.done);
      if (e.type !== 'offer-near' && e.type !== 'offer-far' && e.type !== 'toast' && e.type !== 'radio' && e.type !== 'cargo-hit') evs.push(e); if (e.type === 'checkpoint') log('  checkpoint', e.done + '/' + e.total, 't=' + t.toFixed(0) + 's', 'form', m.player.form); });
    const f0 = s.allowed ? s.allowed[0] : process_form || 'car';
    const near = W.nearestRoad(s.ox, s.oz);
    m.set({ at: [s.ox, s.oz, (f0 === 'boat' || f0 === 'jet') && s.cps[0] ? Math.atan2(s.cps[0].x - s.ox, s.cps[0].z - s.oz) : near.yaw, f0 === 'jet' ? 'jet' : f0 === 'boat' ? undefined : f0], input: { throttle: 0, steer: 0, pitch: 0, boost: false, brake: true }, step: 30 });
    if (f0 === 'boat') m.set({ form: 'boat', step: 120 });
    const ok = m.missions.dev.force(s);
    log(`"${s.m.title}"`, 'tier', s.m.tier, 'cps', s.cps.length, 'limit', s.m.time.toFixed(0) + 's', 'forms', s.cps.map(c => (c.forms || ['any'])[0][0]).join(''), 'start ok', ok);
    let t = 0, stuck = 0, resets = 0, lastDone = -1, segT = 0, maxSeg = 0, zoneOut = false;
    const DT = 1 / 60, knocks0 = m.crash.last.n, wrecks0 = m.crash.wrecks;
    while (m.missions.active && !m.missions.active.result && t < 1500) {
      const a = m.missions.active, sp = m.missions.dev.spec, c = sp.cps[a.done], P = m.player, sim = m.sim;
      if (sp.stunt) { // stunts have no checkpoints: climb in the jet, or follow the road flat out (holds, jumps and air time come off crests)
        const want = m.missions.wantedForm(); if (want && want !== P.form && !P.busy) m.set({ form: want });
        const inp = { throttle: 1, steer: 0, pitch: 0, boost: true, brake: false };
        if (P.form === 'jet') { inp.pitch = clamp((0.45 - P.pitch) * 3, -1, 1); inp.boost = true; }
        else { const ah = W.nearestRoad(P.x + Math.sin(P.yaw) * 45, P.z + Math.cos(P.yaw) * 45); const e = wrap(Math.atan2(ah.x - P.x, ah.z - P.z) - P.yaw); inp.steer = clamp(e * 2, -1, 1); inp.boost = Math.abs(e) < 0.2; if (Math.abs(e) > 0.6 && P.speed > 25) { inp.throttle = 0; inp.brake = true; } }
        if (Math.abs(P.speed) < 3 && !P.busy && !m.crash.wrecked && P.form !== 'jet') stuck += DT * 10; else stuck = 0;
        if (stuck > 4) { m.actions.reset(); resets++; stuck = 0; }
        m.set({ input: inp, step: 10 }); t += DT * 10; if (((t * 6) | 0) % 120 === 0) await sleep(0);
        continue;
      }
      if (a.done !== lastDone) { lastDone = a.done; maxSeg = Math.max(maxSeg, segT); segT = 0; }
      // form
      const want = m.missions.wantedForm();
      if (want && want !== P.form && !P.busy && !(want === 'boat' && W.depthAt(P.x, P.z) < 0.4)) m.set({ form: want });
      // aim: along the road points when the leg has them, else straight at the checkpoint
      let tx = c.x, tz = c.z;
      if (c.via && c.via.length && (P.form === 'car' || P.form === 'bike')) {
        let bi = 0, bd = 1e18; for (let i = 0; i < c.via.length; i++) { const d = (c.via[i].x - P.x) ** 2 + (c.via[i].z - P.z) ** 2; if (d < bd) { bd = d; bi = i; } }
        let j = bi, acc = 0; while (j < c.via.length - 1 && acc < 45 + Math.abs(P.speed) * 0.8) { acc += Math.hypot(c.via[j + 1].x - c.via[j].x, c.via[j + 1].z - c.via[j].z); j++; }
        if (j >= c.via.length - 1 && Math.hypot(c.x - P.x, c.z - P.z) < 120) { tx = c.x; tz = c.z; } else { tx = c.via[j].x; tz = c.via[j].z; }
      }
      // off the road on wheels and the target is not right here: get back onto the road first (corners are built up now)
      if ((P.form === 'car' || P.form === 'bike') && Math.hypot(tx - P.x, tz - P.z) > 40) { const nr = W.nearestRoad(P.x, P.z), off = Math.hypot(nr.x - P.x, nr.z - P.z);
        if (off > 7) { const fx = Math.sin(nr.yaw), fz = Math.cos(nr.yaw), sg = (tx - nr.x) * fx + (tz - nr.z) * fz >= 0 ? 1 : -1, la = 30 + Math.abs(P.speed); tx = nr.x + fx * sg * la; tz = nr.z + fz * sg * la; } }
      const dist = Math.hypot(tx - P.x, tz - P.z), err = wrap(Math.atan2(tx - P.x, tz - P.z) - P.yaw);
      const inp = { throttle: 1, steer: clamp(err * 2.2, -1, 1), pitch: 0, boost: Math.abs(err) < 0.15 && dist > 150, brake: false };
      if (P.form === 'boat') { // the hull turns wide at speed: ease off to turn, and line up on a gate from 50 m out
        if (c.type === 'buoy' && dist > 60) { const ax = c.x - Math.sin(c.yaw) * 35, az = c.z - Math.cos(c.yaw) * 35, e2 = Math.atan2(ax - P.x, az - P.z) - P.yaw; inp.steer = clamp(Math.atan2(Math.sin(e2), Math.cos(e2)) * 2.4, -1, 1); }
        if (Math.abs(err) > 0.3 && P.speed > 24) inp.throttle = 0.15; if (Math.abs(err) > 0.9 && P.speed > 18) { inp.throttle = 0; inp.brake = true; }
        if (c.type === 'buoy') inp.boost = false;
      }
      if (P.form === 'car' || P.form === 'bike') { if (Math.abs(err) > 0.7 && P.speed > 22) { inp.throttle = 0; inp.brake = true; } }
      if ((P.form === 'car' || P.form === 'bike') && process_careful) { // --careful: keep under the speed that wrecks (crashes, round 7)
        // through built-up places and off the road. It does worse than flat out: the driver steers straight at targets, and without the old push-out that slid it round obstacles it keeps bumping along them
        const built = W.placesNear(P.x, P.z, 600).some(pl => pl.kind !== 'peak' && pl.kind !== 'landmark' && Math.hypot(pl.x - P.x, pl.z - P.z) < pl.r + 80);
        const cap = built || !P.onRoad ? (P.form === 'bike' ? 11 : 15) : 1e9;
        if (P.speed > cap) { inp.throttle = 0; inp.boost = false; if (P.speed > cap + 3) inp.brake = true; }
      }
      if (c.stop) { // pull up beside someone: brake in time, then sit still inside the circle
        const dc = Math.hypot(c.x - P.x, c.z - P.z), sp = Math.abs(P.speed);
        if (dc < Math.max(18, sp * sp / 14 + 10)) { inp.throttle = dc > c.r * 0.6 && sp < 3 ? 0.35 : 0; inp.boost = false; inp.brake = sp > 1.5; if (dc < c.r * 0.6) inp.steer = 0; }
      }
      if (P.form === 'jet') {
        const ty = c.air ? c.y : Math.max(W.heightAt(c.x, c.z), W.WATER) + (Math.hypot(c.x - P.x, c.z - P.z) < 600 ? 25 : 120);
        const ahead = Math.max(W.heightAt(P.x + Math.sin(P.yaw) * 250, P.z + Math.cos(P.yaw) * 250), W.WATER);
        const floor = ahead + 60, aimY = Math.max(ty, Math.hypot(c.x - P.x, c.z - P.z) > 400 ? floor : -1e9);
        const wantPitch = clamp(Math.atan2(aimY - P.y, Math.max(80, Math.hypot(c.x - P.x, c.z - P.z))), -0.45, 0.6);
        inp.pitch = clamp((wantPitch - P.pitch) * 4, -1, 1); inp.steer = clamp(err * 1.6, -1, 1); inp.boost = Math.abs(err) < 0.2 && Math.hypot(c.x - P.x, c.z - P.z) > 700;
        if (c.type === 'zone') { // a photo pass: high enough, then wings and nose level across the circle
          const dz = Math.hypot(c.x - P.x, c.z - P.z), safe = Math.max(W.heightAt(c.x, c.z), W.WATER) + 140;
          const wp = clamp(Math.atan2(safe - P.y, 600), -0.2, 0.25);
          if (zoneOut && dz > 1500) zoneOut = false; // badly lined up: fly out straight, then come round for a clean pass
          if (!zoneOut && dz < 900 && dz > c.r && Math.abs(err) > 0.6) zoneOut = true;
          if (zoneOut) inp.steer = 0;
          else if (dz < c.r) { inp.steer = clamp(-P.roll * 0.8, -0.1, 0.1); inp.pitch = clamp(-P.pitch * 3, -1, 1); inp.boost = false; } // over it: straight and level
          else if (dz < c.r * 2.2 && Math.abs(err) < 0.5) { inp.steer = clamp(err * 0.35, -0.12, 0.12); inp.pitch = clamp((Math.max(-0.08, Math.min(0.08, wp)) - P.pitch) * 3, -1, 1); inp.boost = false; }
          else inp.pitch = clamp((wp - P.pitch) * 4, -1, 1);
        }
      }
      // stuck: back to the road and carry on (a wreck is not stuck: it rebuilds by itself)
      if (Math.abs(P.speed) < 3 && !P.busy && !m.crash.wrecked && P.form !== 'jet') stuck += DT * 10; else stuck = 0;
      if (stuck > 4) { m.actions.reset(); resets++; stuck = 0; }
      if (process_trace && (((t * 6) | 0) % 6 === 0)) log('   t', t.toFixed(1), 'err', err.toFixed(2), 'zo', zoneOut, 'roll', P.roll.toFixed(2), 'alt', P.alt.toFixed(0), 'hold', m.missions.active.hold, 'form', P.form, 'want', want, 'busy', P.busy, 'depth', W.depthAt(P.x, P.z).toFixed(1), 'spd', P.speed.toFixed(0), 'to cp', Math.hypot(c.x - P.x, c.z - P.z).toFixed(0), 'cp depth', W.depthAt(c.x, c.z).toFixed(1), 'cp', c.type, (c.forms || []).join('/'));
      const kn = m.crash.last.n, wr = m.crash.wrecks;
      m.set({ input: inp, step: 10 }); t += DT * 10; segT += DT * 10;
      if (m.crash.last.n !== kn) { const L = m.crash.last, Q = m.player, nr = W.nearestRoad(Q.x, Q.z); // what it hit, and where
        log('  ' + (m.crash.wrecks !== wr ? 'WRECK' : 'hit') + ' ' + L.tier + ' ' + L.impact.toFixed(1) + ' m/s against ' + L.what + (L.what === 'solid' ? ` r ${L.r.toFixed(2)} h ${L.h.toFixed(1)}` : L.what === 'face' ? ` ${L.h.toFixed(1)} m above` : ''), 'form', Q.form, 'at', Q.x.toFixed(0), Q.z.toFixed(0), 'road', nr.dist.toFixed(1), 't=' + t.toFixed(0) + 's'); }
      if (((t * 6) | 0) % 120 === 0) await sleep(0);
    }
    const a = m.missions.active, res = a && a.result;
    const st = s.m.story, cg = a && a.cargo;
    out.push({ title: s.m.title, who: st ? `${st.contact.name}, ${st.contact.role} (${st.contact.place})` : '', cargo: cg ? `${cg.kind} ${cg.label} ${Math.round(cg.value * 100)}%` : '', chain: st && st.chain ? `${st.chain.title} ${st.chain.step}/3` : '',
      ok: !!(res && res.ok), reason: res ? res.reason : 'gave up after ' + t.toFixed(0) + 's', quote: res && res.quote, time: t.toFixed(0), limit: s.m.time.toFixed(0), stars: res && res.stars, resets,
      knocks: m.crash.last.n - knocks0, wrecks: m.crash.wrecks - wrecks0,
      events: evs.map(e => e.type).join(','), radio: radio.length, cash: res && res.cash, pay: res && res.lines ? res.lines.map(l => l.label + ' ' + l.value).join('; ') : '' });
    if (m.missions.active && !m.missions.active.result) m.missions.abandon();
    off(); m.set({ input: null, step: 400 });
  }
  return out;
}, { kind, n: arg('n', 1), skip: arg('skip', 0), trace: arg('trace', 0), form: (process.argv.find(a => a.startsWith('form=')) || '').slice(5) || null, careful: process.argv.includes('--careful') });
console.log(JSON.stringify(result, null, 1));
await b.close();
