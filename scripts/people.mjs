// Pedestrian looks from the Gemini character sheets (docs/img-src/people/person-<id>.jpg: one person per image, three
// orthographic views side by side: front, side (facing left), back, standing with the arms down, on flat magenta).
// node scripts/people.mjs [--debug]
// Writes public/tex/people.webp (an atlas: three cells per person, front, side, back, each cut round the person and
// filled out past the outline so the edges never show the background) and src/city/people-looks.ts: per person, a body
// fitted to the photos (crowd-geo.ts builds it): at each height, the slice of the body, an arm, a leg, the skirt or the
// hair is as wide as the front and back views show it and as deep as the side view does, so the views, projected back
// onto it, land where they belong. Also where the joints are (shoulders, elbows, hips, knees) and where the arms are in
// the side view (the side of the body behind them is painted from just in front of or behind them).
// `--debug` draws the fitted slices and joints on each sheet (shots/people-<id>.png).
// Uses Chrome's canvas through playwright-core (nothing to install).
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import path from 'node:path';
const src = 'docs/img-src/people', DEBUG = process.argv.includes('--debug');
// id; build (0 broad shoulders .. 1 hips); a skirt or dress; long hair down the back
const LOOKS = [['a', 0.1, 0, 0], ['b', 0.85, 0, 1], ['c', 0.15, 0, 0], ['d', 0.9, 1, 1], ['e', 0.05, 0, 0], ['f', 0.85, 1, 0], ['g', 0.2, 0, 0], ['h', 0.8, 0, 1]];
const CW = 384, CH = 768, AW = 3072, PER = AW / CW; // cell size, atlas width, cells per atlas row
/** the head top on the figure (metres, soles at 0): every view is scaled so its person is this tall */
const TOP = 1.758;

const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
const looks = [], cells = [];
for (const [id, build, skirt, hair] of LOOKS) {
  const f = fs.existsSync(src) && fs.readdirSync(src).find(f => f.replace(/\.(jpe?g|png|webp)$/i, '') === 'person-' + id);
  if (!f) { console.log('missing', id); continue; }
  const data = `data:image/${f.endsWith('png') ? 'png' : f.endsWith('webp') ? 'webp' : 'jpeg'};base64,` + fs.readFileSync(path.join(src, f)).toString('base64');
  const r = await p.evaluate(async ({ data, skirt, longHair, TOP, DEBUG }) => {
    const img = new Image(); img.src = data; await img.decode();
    // keep the aspect: 1024 rows, as many columns as that makes
    const S = 1024, W = Math.round(S * img.width / img.height), c = document.createElement('canvas'); c.width = W; c.height = S;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0, W, S);
    const id = x.getImageData(0, 0, W, S), a = id.data, fg = new Uint8Array(W * S), M = 6;
    for (let i = 0; i < W * S; i++) {
      const R = a[i * 4], G = a[i * 4 + 1], B = a[i * 4 + 2], px = i % W, py = (i / W) | 0;
      fg[i] = (Math.min(R, B) - G > 60 && R > 100 && B > 100) || px < M || px >= W - M || py < M || py >= S - M ? 0 : 1;
    }
    // guide lines some sheets draw right across (nobody is as wide as the sheet): gone
    for (let yy = 0; yy < S; yy++) { let n = 0; for (let xx = 0; xx < W; xx++) n += fg[yy * W + xx]; if (n > W * 0.8) for (let xx = 0; xx < W; xx++) fg[yy * W + xx] = 0; }
    for (let xx = 0; xx < W; xx++) { let n = 0; for (let yy = 0; yy < S; yy++) n += fg[yy * W + xx]; if (n > S * 0.985) for (let yy = 0; yy < S; yy++) fg[yy * W + xx] = 0; }
    // the soft edge is part magenta: those pixels (a magenta cast, or the outline's outermost pixel) are dropped, and the
    // atlas later fills them from the body next to them
    const cast = new Uint8Array(W * S);
    for (let i = 0; i < W * S; i++) if (fg[i]) { const R = a[i * 4], G = a[i * 4 + 1], B = a[i * 4 + 2]; if (Math.min(R, B) - G > 12 && Math.abs(R - B) < 90) cast[i] = 1; }
    // and the outline's outer two pixels (the JPEG smears the magenta in)
    for (let pass = 0; pass < 2; pass++) { const edge = []; for (let i = W; i < W * S - W; i++) if (fg[i] && !cast[i] && ((!fg[i - 1] || cast[i - 1]) || (!fg[i + 1] || cast[i + 1]) || (!fg[i - W] || cast[i - W]) || (!fg[i + W] || cast[i + W]))) edge.push(i); for (const i of edge) cast[i] = 1; }
    for (let i = 0; i < W * S; i++) if (!fg[i] || cast[i]) a[i * 4 + 3] = 0;
    x.putImageData(id, 0, 0);
    const run = (v, k) => { let best = [0, -1], s = -1; for (let i = 0; i <= v.length; i++) { const on = i < v.length && v[i] > k; if (on && s < 0) s = i; if (!on && s >= 0) { if (i - s > best[1] - best[0] + 1) best = [s, i - 1]; s = -1; } } return best; };
    const SW = W / 3;
    const views = [0, 1, 2].map(q => { // the biggest blob in a strip: its rows, then its columns in those rows
      const x0 = Math.round(q * SW), x1 = Math.round((q + 1) * SW) - 1, rows = new Array(S).fill(0), cols = new Array(x1 - x0 + 1).fill(0);
      for (let yy = 0; yy < S; yy++) for (let xx = x0; xx <= x1; xx++) if (fg[yy * W + xx]) rows[yy]++;
      const [ry0, ry1] = run(rows, 1);
      for (let yy = ry0; yy <= ry1; yy++) for (let xx = x0; xx <= x1; xx++) if (fg[yy * W + xx]) cols[xx - x0]++;
      const [cx0, cx1] = run(cols, 1);
      return { x0: x0 + cx0, x1: x0 + cx1, y0: ry0, y1: ry1 };
    });
    /** the person's runs along a row of a view (pixels kept after the edge was dropped): [start, end] pairs */
    const runsRow = (v, row) => { const out = []; let s = -1; for (let xx = v.x0 - 1; xx <= v.x1 + 1; xx++) { const on = xx >= v.x0 && xx <= v.x1 && a[(row * W + xx) * 4 + 3] > 0; if (on && s < 0) s = xx; if (!on && s >= 0) { if (xx - s >= 3) out.push([s, xx - 1]); s = -1; } } return out; };
    // the side view must face left: the toes point the way the person faces, so a view whose feet reach further right of
    // the ankles than left is mirrored in place (pixels and mask)
    let sideFlipped = false;
    { const v = views[1], H = v.y1 - v.y0 + 1, foot = runsRow(v, Math.round(v.y1 - H * 0.012)), ank = runsRow(v, Math.round(v.y1 - H * 0.07));
      if (foot.length && ank.length) {
        const fs0 = foot[0][0], fe = foot[foot.length - 1][1], ac = (ank[0][0] + ank[ank.length - 1][1]) / 2;
        if (fe - ac > ac - fs0) {
          sideFlipped = true;
          for (let yy = v.y0; yy <= v.y1; yy++) for (let k = 0; k < (v.x1 - v.x0 + 1) >> 1; k++) {
            const i = yy * W + v.x0 + k, j = yy * W + v.x1 - k;
            for (let ch = 0; ch < 4; ch++) { const t = a[i * 4 + ch]; a[i * 4 + ch] = a[j * 4 + ch]; a[j * 4 + ch] = t; }
            const t = fg[i]; fg[i] = fg[j]; fg[j] = t;
          }
          x.putImageData(id, 0, 0);
        }
      } }

    // ---------------------------------------------------------------- the views in metres
    // Each view is scaled so the person is TOP tall (head top to soles). F and B are centred on the head, S on the body
    // at the chest. Person coordinates: x + = the person's left, z + = their front, y up from the soles.
    const G = views.map(v => ({ v, H: v.y1 - v.y0 + 1, ppm: (v.y1 - v.y0 + 1) / TOP, cx: (v.x0 + v.x1) / 2 }));
    const rowOf = (q, y) => Math.round(G[q].v.y1 + 0.5 - y * G[q].H / TOP);
    const pxOf = (q, m) => Math.round(q === 0 ? G[q].cx + m * G[q].ppm : G[q].cx - m * G[q].ppm);
    /** runs at a height, in person coordinates (x for the front and back views, z for the side view), sorted */
    const runsY = (q, y) => { const g = G[q], row = rowOf(q, y); if (row < g.v.y0 || row > g.v.y1) return []; const k = 1 / g.ppm;
      return runsRow(g.v, row).map(([s, e]) => q === 0 ? [(s - 0.5 - g.cx) * k, (e + 0.5 - g.cx) * k] : [-(e + 0.5 - g.cx) * k, -(s - 0.5 - g.cx) * k]).sort((m, n) => m[0] - n[0]); };
    const colourAt = (q, y, m) => { const row = rowOf(q, y), xx = pxOf(q, m), i = (row * W + xx) * 4; return a[i + 3] > 0 ? [a[i], a[i + 1], a[i + 2]] : null; };
    const patch = (q, y0, y1, m0, m1) => { const s = [0, 0, 0]; let n = 0; for (let y = y0; y <= y1; y += 0.004) for (let m = m0; m <= m1; m += 0.004) { const c2 = colourAt(q, y, m); if (c2) { s[0] += c2[0]; s[1] += c2[1]; s[2] += c2[2]; n++; } } return n ? s.map(v => v / n) : [128, 128, 128]; };
    const dist = (c1, c2) => Math.hypot(c1[0] - c2[0], c1[1] - c2[1], c1[2] - c2[2]);
    // F and B: the middle is the head's middle, a little below its top
    for (const q of [0, 2]) { let s2 = 0, n = 0; for (let y = TOP - 0.16; y < TOP - 0.07; y += 0.004) { const rs = runsRow(G[q].v, rowOf(q, y)); if (rs.length) { const r2 = rs.reduce((b2, r3) => (r3[1] - r3[0] > b2[1] - b2[0] ? r3 : b2)); s2 += (r2[0] + r2[1]) / 2; n++; } } if (n) G[q].cx = s2 / n; }
    // S: the middle of the body at the chest
    { const rs = runsRow(G[1].v, rowOf(1, 1.22)); if (rs.length) { const r2 = rs.reduce((b2, r3) => (r3[1] - r3[0] > b2[1] - b2[0] ? r3 : b2)); G[1].cx = (r2[0] + r2[1]) / 2; } }
    const FB = [0, 2], avg = (vs) => { const ok = vs.filter(v => v != null && isFinite(v)); return ok.length ? ok.reduce((s2, v) => s2 + v, 0) / ok.length : null; };
    const skinRef = patch(0, TOP - 0.165, TOP - 0.135, -0.025, 0.025), hairRef = patch(0, TOP - 0.035, TOP - 0.01, -0.03, 0.03);

    // ---------------------------------------------------------------- landmarks
    // the crotch: where the middle column turns to background for good (a skirt hides it: then by proportion)
    const crotchOf = (q) => { for (let y = 1.0; y > 0.5; y -= 0.004) { let gap = true; for (let k = 0; k <= 10; k++) if (colourAt(q, y - k * 0.004, 0)) { gap = false; break; } if (gap) return y; } return null; };
    const yCrotch = skirt ? 0.82 : (avg(FB.map(crotchOf)) ?? 0.82);
    // the shoulder tops: going up from the chest, where the outline narrows to under 72% of its widest (arms and all)
    const span = (q, y) => { const rs = runsY(q, y); return rs.length ? rs[rs.length - 1][1] - rs[0][0] : 0; };
    const shTop = (q) => { let mw = 0; for (let y = 1.15; y <= 1.42; y += 0.005) mw = Math.max(mw, span(q, y)); for (let y = 1.3; y < 1.62; y += 0.004) if (span(q, y) < 0.72 * mw) return y; return 1.47; };
    const yPiv = Math.min(1.47, Math.max(1.36, avg(FB.map(shTop)) - 0.05)), yArmpit = yPiv - 0.1, yElbow = yPiv - 0.3, yWrist0 = yElbow - 0.25;
    // the fingertips: going down the outermost edge from the wrist, where it steps in (to the hip or thigh) or ends
    const tipOf = (q, s) => { let prev = null; for (let y = yWrist0 - 0.06; y > yWrist0 - 0.3; y -= 0.004) { const rs = runsY(q, y); if (!rs.length) return y; const o = s > 0 ? rs[rs.length - 1][1] : rs[0][0]; if (prev !== null && s * (prev - o) > 0.012) return y + 0.004; prev = o; } return null; };
    // the hands themselves: skin within 10 cm in from the outermost edge (nearer the face's colour than the clothes'
    // in the middle of the body at that height), [outer, inner], or null
    const clothMid = (y) => (y < yCrotch ? patch(0, y - 0.01, y + 0.01, 0.07, 0.1) : patch(0, y - 0.01, y + 0.01, -0.03, 0.03));
    const handRow = (q, s, y, cr) => {
      const rs = runsY(q, y); if (!rs.length) return null;
      const o = s > 0 ? rs[rs.length - 1][1] : rs[0][0], st = 1 / G[q].ppm; let a0 = null, a1 = null, gap = 0;
      for (let k = 0; k * st < 0.1; k++) { const m = o - s * (k + 0.5) * st, c2 = colourAt(q, y, m), sk = c2 && dist(c2, skinRef) < 85 && dist(c2, skinRef) < 0.7 * dist(c2, cr); if (sk) { if (a0 == null) a0 = m; a1 = m; gap = 0; } else if (a0 != null && ++gap > 3) break; }
      return a0 == null || Math.abs(a1 - a0) < 0.012 ? null : [a0 + s * 0.5 * st, a1 - s * 0.5 * st];
    };
    const clothRows = new Map(); const clothOf = (y) => { const k = Math.round(y * 250); if (!clothRows.has(k)) clothRows.set(k, clothMid(y)); return clothRows.get(k); };
    // the fingertips: going down from the wrist, the last height with a hand (a miss or two allowed); else where the
    // outermost edge steps in
    const skinTip = (q, s) => { let last = null, miss = 0; for (let y = yWrist0 - 0.03; y > yWrist0 - 0.28; y -= 0.004) { if (handRow(q, s, y, clothOf(y))) { last = y; miss = 0; } else if (last != null && ++miss > 2) break; } return last; };
    // (each hand's own, from the front view: the back view hides the fingers; the wrist a hand above them)
    const tipS = {}; for (const s of [1, -1]) tipS[s] = Math.min(yWrist0 - 0.02, Math.max(yWrist0 - 0.22, skinTip(0, s) ?? skinTip(2, s) ?? tipOf(0, s) ?? yWrist0 - 0.185));
    const yTip = Math.min(tipS[1], tipS[-1]), yWrist = Math.max(yWrist0, (tipS[1] + tipS[-1]) / 2 + 0.13);
    const yKnee = 0.5, yHip = yCrotch + 0.075;

    // ---------------------------------------------------------------- the arms in the front and back views
    // An arm is the outermost thing from the shoulder to the fingertips. Where a gap shows between it and the body its
    // inner edge is measured; elsewhere it is the outer edge less a usual arm width (scaled to the widths measured).
    const lerpK = (K, y) => { if (y >= K[0][0]) return K[0][1]; for (let k = 1; k < K.length; k++) if (y >= K[k][0]) { const [y0, v0] = K[k - 1], [y1, v1] = K[k]; return v1 + (v0 - v1) * (y - y1) / (y0 - y1); } return K[K.length - 1][1]; };
    const wDef = (y) => lerpK([[yPiv + 0.05, 0.11], [yArmpit, 0.105], [yElbow, 0.085], [yWrist, 0.058], [yWrist - 0.06, 0.048], [yTip, 0.03]], y);
    const STEP = 0.005, ys = []; for (let y = 0; y <= TOP + 1e-6; y += STEP) ys.push(+y.toFixed(4));
    const yi = (y) => Math.max(0, Math.min(ys.length - 1, Math.round(y / STEP)));
    const armRaw = {}; // [q][s] -> per height { o, i (or null) }
    for (const q of FB) for (const s of [1, -1]) {
      const out = ys.map(y => {
        if (y < yTip || y > yPiv + 0.06) return null;
        // a hand: where its skin is
        if (y < yWrist - 0.015) { const hr = handRow(q, s, y, clothOf(y)); if (hr) return { o: hr[0], w: Math.abs(hr[1] - hr[0]) }; }
        const rs = runsY(q, y); if (!rs.length) return null;
        const rn = s > 0 ? rs[rs.length - 1] : rs[0], o = s > 0 ? rn[1] : rn[0];
        const sep = rs.length > 1 && !(rn[0] < 0.02 && rn[1] > -0.02) && y < yArmpit;
        let w = sep ? rn[1] - rn[0] : null;
        if (w != null && (w > wDef(y) * 1.6 || w < wDef(y) * 0.45)) w = null; // a hand on a thigh, or a sliver
        return { o, w };
      });
      armRaw[q * 2 + (s > 0 ? 0 : 1)] = out;
    }
    const arm = {}; // [q*2+side] -> per height { o, i, c, w } (smoothed)
    for (const key of Object.keys(armRaw)) {
      const raw = armRaw[key], s = key % 2 === 0 ? 1 : -1, ratios = raw.map((r2, k) => (r2 && r2.w ? r2.w / wDef(ys[k]) : null)).filter(v => v != null).sort((m, n) => m - n);
      const kS = ratios.length > 8 ? Math.min(1.3, Math.max(0.8, ratios[ratios.length >> 1])) : 1;
      const sm = (k, f) => { let s2 = 0, n = 0; for (let d = -2; d <= 2; d++) { const r2 = raw[k + d]; if (r2) { const v = f(r2, k + d); if (v != null) { s2 += v; n++; } } } return n ? s2 / n : null; };
      arm[key] = raw.map((r2, k) => {
        if (!r2) return null;
        const o = sm(k, q2 => q2.o), w0 = Math.min(wDef(ys[k]) * 1.5, Math.max(wDef(ys[k]) * 0.6, sm(k, (q2, k2) => q2.w ?? wDef(ys[k2]) * kS)));
        // where the arm is merged with the body its inner edge is a guess: the arm takes 12 mm more of the body, so the
        // body's edge (painted from just inside it) is the body's, not the arm's (a bare arm would show on a shirt)
        const w = w0 + (r2.w == null && ys[k] > yWrist + 0.06 ? 0.012 : 0); // (not by the hand: a cuff on a hip would take a strip of trouser)
        return { o, w, i: o - s * w, c: o - s * w / 2 };
      });
    }
    /** the arm at a height, front and back views averaged: centre, width */
    const armAt = (s, y) => { const k = yi(y), A = FB.map(q => arm[q * 2 + (s > 0 ? 0 : 1)][k]).filter(Boolean); return A.length ? { c: avg(A.map(v => v.c)), w: avg(A.map(v => v.w)), i: avg(A.map(v => v.i)) } : null; };
    const armOf = (q, s, y) => arm[q * 2 + (s > 0 ? 0 : 1)][yi(y)];

    // ---------------------------------------------------------------- the body column, skirt and legs (front, back)
    /** the run across the middle, its sides cut back to the arms' inner edges where an arm is merged with it */
    const midAt = (q, y) => {
      const rs = runsY(q, y); if (!rs.length) return null;
      const rn = rs.find(r2 => r2[0] <= 0 && r2[1] >= 0) ?? rs.reduce((b2, r3) => (Math.abs((r3[0] + r3[1]) / 2) < Math.abs((b2[0] + b2[1]) / 2) ? r3 : b2));
      let [l, rr] = rn;
      if (y >= yTip - 0.005 && y < yArmpit + 0.06) {
        const t = Math.max(0, Math.min(1, (y - yArmpit) / 0.06)); // above the armpit the shoulders are the body's
        const A = armOf(q, 1, y), B2 = armOf(q, -1, y);
        if (A && rr > A.i) rr = A.i + (rr - A.i) * t;
        if (B2 && l < B2.i) l = B2.i + (l - B2.i) * t;
      }
      return rr > l ? [l, rr] : null;
    };
    const colX = (y) => { const v = FB.map(q => midAt(q, y)).filter(Boolean); return v.length ? [avg(v.map(u => u[0])), avg(v.map(u => u[1]))] : null; };
    // the hem of a skirt or dress: where the middle run's width drops most, going down
    let yHem = null;
    if (skirt) {
      const wm = (y) => { const v = colX(y); return v ? v[1] - v[0] : 0; };
      let best = 0; for (let y = 0.4; y < 0.85; y += 0.005) { const d = wm(y + 0.012) - wm(y - 0.012); if (d > best) { best = d; yHem = y; } }
      yHem = yHem ?? 0.6;
    }
    /** a leg (side s) in the front or back view: the innermost run on its side (a run across the middle split there),
     *  cut back from a hand merged with it */
    const legOf = (q, s, y) => {
      let rs = runsY(q, y).map(([l, rr]) => (s > 0 ? [Math.max(l, 0), rr] : [l, Math.min(rr, 0)])).filter(([l, rr]) => rr - l > 0.012);
      if (s > 0) rs = rs.filter(([l]) => l >= 0); else rs = rs.filter(([, rr]) => rr <= 0);
      if (!rs.length) return null;
      let [l, rr] = s > 0 ? rs[0] : rs[rs.length - 1];
      const A = y >= yTip - 0.01 && y < yWrist ? armOf(q, s, y) : null;
      if (A) { if (s > 0) rr = Math.min(rr, A.i - 0.004); else l = Math.max(l, A.i + 0.004); }
      return rr > l ? [l, rr] : null;
    };
    const legX = (s, y) => { const v = FB.map(q => legOf(q, s, y)).filter(Boolean); return v.length ? [avg(v.map(u => u[0])), avg(v.map(u => u[1]))] : null; };

    // ---------------------------------------------------------------- the side view
    const sideRaw = ys.map(y => { const rs = runsY(1, y); return rs.length ? [rs[0][0], rs[rs.length - 1][1]] : null; }); // [back, front]
    const side = sideRaw.map(v => (v ? [...v] : null));
    // colour references from the front view: the hands' colour (where the arms end) and, at each height, the clothes
    // next to the arm (the body's edge; below the crotch the thigh). A pixel is skin when it is near the hands' colour
    // and clearly nearer it than the clothes' (khaki shorts are close to skin, but not that close)
    const yHand = (yTip + yWrist) / 2;
    const handRef = (() => { const v = []; for (const s of [1, -1]) { const A = armAt(s, yHand); if (A) v.push(patch(0, yHand - 0.02, yHand + 0.02, A.c - 0.008, A.c + 0.008)); } return v.length ? [0, 1, 2].map(k => avg(v.map(u => u[k]))) : skinRef; })();
    const clothRef = ys.map((y) => {
      if (y < yTip - 0.03 || y > yArmpit + 0.02) return null;
      if (y < yCrotch) { const L = legX(1, y); return L ? patch(0, y - 0.01, y + 0.01, (L[0] + L[1]) / 2 - 0.01, (L[0] + L[1]) / 2 + 0.01) : null; }
      const C = colX(y); return C ? patch(0, y - 0.01, y + 0.01, C[1] - 0.05, C[1] - 0.02) : null;
    });
    const skinAt = (c2, k) => { if (!c2) return false; const dh = dist(c2, handRef); if (dh > 75) return false; const cr = clothRef[k]; return !cr || dh < 0.7 * dist(c2, cr); };
    // the hand in the side view: its skin, down from the wrist (nearer the hands' colour than the clothes at the back of
    // the body there); how far down it reaches in this view (the views do not quite agree), its middle and its depth
    const clothS = (k) => { const v = sideRaw[k]; return v ? patch(1, ys[k] - 0.008, ys[k] + 0.008, v[0] + 0.015, v[0] + 0.035) : null; };
    const handZs = []; let ySTip = null;
    // (the colour learnt from the first rows found, the back of the hand by the wrist: the fingers below are in shade)
    { let miss = 0, ref = handRef; const seen = [];
      for (let k = yi(yWrist - 0.01); k >= yi(yWrist - 0.3); k--) {
        const v = sideRaw[k]; if (!v) break; const cr = clothS(k), zs = [], cs = [];
        for (let z = v[0]; z <= v[1]; z += 1 / G[1].ppm) { const c2 = colourAt(1, ys[k], z); if (c2 && dist(c2, ref) < (seen.length > 40 ? 75 : 60) && (!cr || dist(c2, ref) < 0.75 * dist(c2, cr))) { zs.push(z); cs.push(c2); } }
        if (zs.length >= 4) {
          handZs.push(...zs); ySTip = ys[k]; miss = 0;
          if (seen.length <= 40) { seen.push(...cs); if (seen.length > 40) ref = [0, 1, 2].map(j => avg(seen.map(c2 => c2[j]))); }
        } else if (ySTip != null && ++miss > 4) break;
      } }
    const yLow = Math.min(yTip, ySTip ?? yTip); // the lowest the hand reaches in any view
    // hands: in front of (or behind) the body in the side view: where the outline's front (back) pixel is skin, the
    // outline there is bridged straight across from just above to just below
    for (const e of [1, 0]) { // front, back
      const lo = yi(yLow - 0.015), hi = yi(yWrist + 0.04), mark = [];
      for (let k = lo; k <= hi; k++) { const v = side[k]; mark[k] = !!v && skinAt(colourAt(1, ys[k], v[e] + (e ? -0.006 : 0.006)), k); }
      let k = lo; while (k <= hi) {
        if (!mark[k]) { k++; continue; }
        let k2 = k; while (k2 + 1 <= hi && mark[k2 + 1]) k2++;
        const a0 = side[k - 2], b0 = side[k2 + 2];
        if (a0 && b0) for (let j = k; j <= k2; j++) { const t = (j - (k - 2)) / (k2 + 2 - (k - 2)), v = a0[e] + (b0[e] - a0[e]) * t; side[j][e] = e ? Math.min(side[j][e], v) : Math.max(side[j][e], v); }
        k = k2 + 1;
      }
    }
    // long hair down the back: from the back edge forward through the hair (nearer the head's hair colour than the
    // clothes at that height, or the chest's, in the front view), and through any gap (a ponytail hanging clear of the back)
    const hairBand = ys.map(() => null), clothB = ys.map((y) => { if (y < 0.88 || y > 1.58) return null; const yr = Math.min(y, yArmpit - 0.03), C = colX(yr); return C ? patch(0, yr - 0.01, yr + 0.01, C[1] - 0.05, C[1] - 0.02) : null; });
    const hairAt = (c2, k) => { if (!c2) return false; const dh = dist(c2, hairRef); if (dh > 120) return false; const cr = clothB[k]; return !cr || dh < 0.7 * dist(c2, cr); };
    let yHairLo = null, yHairTop = 1.56;
    if (longHair) {
      for (let k = yi(1.565); k >= yi(0.9); k--) {
        const v = side[k]; if (!v) break;
        let z = v[0], seen = false;
        while (z < v[1] - 0.02) { const c2 = colourAt(1, ys[k], z + 0.002); if (c2 && !hairAt(c2, k)) break; if (c2) seen = true; z += 1 / G[1].ppm; }
        if (!seen || z - v[0] < 0.012) { if (ys[k] < 1.5) break; else continue; }
        hairBand[k] = [v[0], z]; yHairLo = ys[k];
      }
      if (yHairLo != null && yHairLo > 1.42) yHairLo = null; // only round the neck: the head's
      if (yHairLo != null) for (let k = yi(yHairLo); k <= yi(1.565); k++) if (hairBand[k] && side[k]) side[k][0] = hairBand[k][1];
      // higher up, behind the head: hair hanging clear of it (a ponytail, with a gap before the head) is the hair's too
      if (yHairLo != null) for (let k = yi(1.57); k <= yi(TOP - 0.08); k++) {
        const rs = runsY(1, ys[k]); if (rs.length < 2 || rs[1][0] - rs[0][1] < 0.004 || !side[k]) continue;
        hairBand[k] = [rs[0][0], rs[1][0]]; side[k][0] = rs[1][0]; yHairTop = ys[k];
      }
    }
    const sideZ = (y, d = 0.006) => { const v = []; for (let yy = y - d; yy <= y + d + 1e-6; yy += STEP) { const s2 = side[yi(yy)]; if (s2) v.push(s2); } return v.length ? [avg(v.map(u => u[0])), avg(v.map(u => u[1]))] : null; };
    // the arm in the side view: where its skin shows above the wrist (a bare forearm), row by row; the hand at one depth;
    // up at the shoulder, the middle of the body at the armpit
    const armZRow = ys.map(() => null);
    for (let k = yi(yWrist + 0.01); k <= yi(yArmpit); k++) {
      const v = sideRaw[k]; if (!v) continue; const zs = [];
      for (let z = v[0]; z <= v[1]; z += 1 / G[1].ppm) if (skinAt(colourAt(1, ys[k], z), k)) zs.push(z);
      if (zs.length >= 6) { zs.sort((m, n) => m - n); armZRow[k] = zs[zs.length >> 1]; }
    }
    let zHand = null, dHand = 0.09;
    if (handZs.length > 40) { handZs.sort((m, n) => m - n); zHand = handZs[handZs.length >> 1]; dHand = Math.min(0.09, Math.max(0.06, handZs[Math.floor(handZs.length * 0.85)] - handZs[Math.floor(handZs.length * 0.15)] + 0.01)); }
    const sArm = sideZ(yArmpit, 0.02), zSh = sArm ? (sArm[0] + sArm[1]) / 2 - 0.008 : 0;
    const sLeg = sideZ(0.8, 0.02); if (zHand == null) zHand = sLeg ? (sLeg[0] + sLeg[1]) / 2 : 0;
    // anchors: each found row (the median of its neighbours: a stray row is dropped), and the shoulder
    // (only rows in a run of 6 or more: a patch of shirt in shadow can pass for skin)
    for (let k = 0; k < ys.length;) { if (armZRow[k] == null) { k++; continue; } let k2 = k; while (k2 + 1 < ys.length && armZRow[k2 + 1] != null) k2++; if (k2 - k + 1 < 6) for (let j = k; j <= k2; j++) armZRow[j] = null; k = k2 + 1; }
    const anchors = [[yPiv, zSh], [yHand, zHand], [yLow, zHand]];
    for (let k = 0; k < ys.length; k++) if (armZRow[k] != null) { const nb = []; for (let d = -4; d <= 4; d++) if (armZRow[k + d] != null) nb.push(armZRow[k + d]); nb.sort((m, n) => m - n); const md = nb[nb.length >> 1]; if (nb.length >= 3 && Math.abs(armZRow[k] - md) < 0.03) anchors.push([ys[k], md]); }
    anchors.sort((m, n) => m[0] - n[0]);
    const armZ = (y) => { if (y <= anchors[0][0]) return anchors[0][1]; for (let k = 1; k < anchors.length; k++) if (y <= anchors[k][0]) { const [y0, z0] = anchors[k - 1], [y1, z1] = anchors[k]; return z0 + (z1 - z0) * (y - y0) / Math.max(1e-6, y1 - y0); } return anchors[anchors.length - 1][1]; };
    // (the hand narrows to the fingertips)
    const armD = (y, w, tip = yTip) => (y < yWrist - 0.02 ? dHand * (0.65 + 0.35 * Math.max(0, (y - tip) / (yWrist - 0.02 - tip))) : y < yWrist + 0.02 ? (dHand + w * 1.1) / 2 : w * (y < yElbow ? 1.1 : 1.0));

    // ---------------------------------------------------------------- the slices (rings) of each part
    // [y, x centre, z centre, x radius, z radius, squareness]: the views' outlines averaged over a few heights
    const IN = 0.002, r4 = (v) => +v.toFixed(4);
    const ring = (y, xs, zs, n) => [r4(y), r4((xs[0] + xs[1]) / 2), r4((zs[0] + zs[1]) / 2), r4(Math.max(0.004, (xs[1] - xs[0]) / 2 - IN)), r4(Math.max(0.004, (zs[1] - zs[0]) / 2 - IN)), n];
    const near = (f, y, d = 0.006) => { const v = []; for (let yy = y - d; yy <= y + d + 1e-6; yy += STEP) { const u = f(yy); if (u) v.push(u); } return v.length ? [avg(v.map(u => u[0])), avg(v.map(u => u[1]))] : null; };
    const lin = (a0, a1, n) => Array.from({ length: n }, (_, k) => a0 + (a1 - a0) * k / (n - 1));
    // the face in the side view: its profile (the outline's front) from the chin to the brow. The nose is taken out of it
    // (bridged straight from under it to the top of it) and kept as a ridge of its own, so the face's front is the face
    // (the cheeks, the eyes) and not a ridge at the nose tip's depth right across it
    const prof = (y) => { const v = side[yi(y)]; return v ? v[1] : null; };
    let nose = null;
    { let yt = null, zt = -1; for (let y = TOP - 0.21; y < TOP - 0.1; y += STEP) { const z = prof(y); if (z != null && z > zt) { zt = z; yt = y; } }
      const lowest = (a0, a1) => { let yb = null, zb = 1; for (let y = a0; y <= a1; y += STEP) { const z = prof(y); if (z != null && z < zb) { zb = z; yb = y; } } return yb; };
      const ys2 = yt != null ? lowest(yt - 0.035, yt - 0.008) : null, yn = yt != null ? lowest(yt + 0.012, yt + 0.055) : null;
      if (ys2 != null && yn != null) {
        const plane = (y) => prof(ys2) + (prof(yn) - prof(ys2)) * (y - ys2) / (yn - ys2), h = zt - plane(yt);
        if (h > 0.006 && h < 0.04) nose = { ys: ys2, yn, yt, plane, h: (y) => (y > ys2 && y < yn ? Math.max(0, (prof(y) ?? 0) - plane(y)) : 0) };
      } }
    // long hair seen beside the neck in the front view hangs behind it (the hair part is there): the neck is only as
    // wide as the skin between the hair
    const yChin = (nose ? nose.ys : TOP - 0.17) - 0.065;
    const isHairF = (c2) => c2 && dist(c2, hairRef) < 85 && dist(c2, hairRef) < 0.75 * dist(c2, skinRef);
    // (out from the middle until four pixels running are hair or background: a shadow on a cheek is not hair)
    const neckX = (y) => { const st = 1 / G[0].ppm, out = (d) => { let m = 0, run = 0, last = 0; while (Math.abs(m) < 0.15) { m += d * st; const c2 = colourAt(0, y, m); if (!c2 || isHairF(c2)) { if (++run >= 4) break; } else { run = 0; last = m; } } return last; };
      const l = out(-1), rr = out(1); return rr - l > 0.06 ? [l, rr] : null; };
    // (how much hair the neck loses at most: only when it is a lot is it hair beside the neck, not a shadow)
    const neckCut = (y) => { const v = colX(y); if (!v || yHairLo == null || dist(hairRef, skinRef) < 60) return null; const nx = neckX(y); return nx ? { v, w: [Math.max(v[0], nx[0]), Math.min(v[1], nx[1])] } : null; };
    let hairSides = 0; for (let y = yPiv + 0.06; y < yChin; y += 0.01) { const c2 = neckCut(y); if (c2) hairSides = Math.max(hairSides, (c2.v[1] - c2.v[0]) - (c2.w[1] - c2.w[0])); }
    // (with hair beside the neck, the face too is only its skin, up to the eyes: the hair beside it is the hair part's,
    // which reaches that high behind the head; the views disagree where that hair is, and this way neither paints skin
    // on hair or hair on skin)
    const yNarrowTop = hairSides >= 0.03 && nose ? nose.yn : yChin;
    // (each side's edge the median of 7 heights, 3.5 cm, and at least 5.5 cm out above the chin: a smooth face)
    const narrowed = new Map();
    if (hairSides >= 0.03) for (let k = yi(yPiv + 0.04); k <= yi(yNarrowTop + 0.06); k++) { const c2 = neckCut(ys[k]); if (c2) narrowed.set(k, c2.w); }
    const med = (vs) => { const o = vs.slice().sort((m, n) => m - n); return o[o.length >> 1]; };
    const colXh = (y) => {
      if (hairSides < 0.03 || y < yPiv + 0.06 || y > yNarrowTop + 0.04) return colX(y);
      const k = yi(y), ls = [], rs = []; for (let d = -3; d <= 3; d++) { const w = narrowed.get(k + d); if (w) { ls.push(w[0]); rs.push(w[1]); } }
      const v = colX(y); if (!ls.length || !v) return v; const mn = y > yChin ? 0.055 : 0.045;
      const w = [Math.max(v[0], Math.min(med(ls), -mn)), Math.min(v[1], Math.max(med(rs), mn))], t = Math.min(1, Math.max(0, (y - yNarrowTop) / 0.04)), b2 = t * t * (3 - 2 * t);
      return [w[0] + (v[0] - w[0]) * b2, w[1] + (v[1] - w[1]) * b2]; // (back out to the whole head above the eyes, gradually)
    };
    // the column: the hips to the head top (the torso, neck and head in one; the neck and head in 1 cm slices)
    const colYs = [...lin(yCrotch + 0.012, 1.3, 12), ...lin(1.32, 1.44, 5), ...lin(1.455, TOP - 0.004, 31)];
    // (the torso averaged over more height than the neck and head: hands and folds would make it lumpy)
    // (at the very top a view may have no outline left: a small slice where the last one was, not a usual one)
    let lastC = [0, 0];
    const col = colYs.map(y => { const dd = y < yPiv - 0.06 ? 0.018 : 0.004, sh = skirt && y < yCrotch + 0.09 ? 0.94 : 1, top = y > TOP - 0.03, x0 = near(colXh, y, dd) ?? (top ? [lastC[0] - 0.01, lastC[0] + 0.01] : [-0.05, 0.05]), z0 = sideZ(y, dd) ?? (top ? [lastC[1] - 0.01, lastC[1] + 0.01] : [-0.05, 0.05]); lastC = [(x0[0] + x0[1]) / 2, (z0[0] + z0[1]) / 2];
      const nh = nose ? Math.min(nose.h(y), z0[1] - z0[0] - 0.02) : 0; if (nh > 0) z0[1] -= nh;
      const xs = [(x0[0] + x0[1]) / 2 + (x0[0] - x0[1]) / 2 * sh, (x0[0] + x0[1]) / 2 + (x0[1] - x0[0]) / 2 * sh], zs = [(z0[0] + z0[1]) / 2 + (z0[0] - z0[1]) / 2 * sh, (z0[0] + z0[1]) / 2 + (z0[1] - z0[0]) / 2 * sh];
      return [...ring(y, xs, zs, skirt && y < yPiv - 0.04 ? 2.6 : y < yCrotch + 0.1 ? 2.0 : y < yCrotch + 0.2 ? +(2.0 + 0.6 * (y - yCrotch - 0.1) / 0.1).toFixed(2) : y < yPiv - 0.04 ? 2.6 : y < yPiv + 0.06 ? 2.3 : 2.2), r4(nh)]; });
    // the jaw: in the front view the slices from the chin up to the ears are as wide as the jaw, but the jaw is only at
    // the front; behind it they narrow smoothly from the head down to the neck (else a ledge runs round the back of the
    // neck at the chin's height): each slice's x radius behind its middle, [7]
    { const yEar = nose ? nose.yt + 0.015 : TOP - 0.15, yNk = yChin - 0.03, rAt = (y) => { let b2 = col[0]; for (const r2 of col) if (Math.abs(r2[0] - y) < Math.abs(b2[0] - y)) b2 = r2; return b2[3]; };
      for (const r2 of col) { let rb = r2[3]; if (r2[0] > yNk && r2[0] < yEar) { const t = (r2[0] - yNk) / (yEar - yNk), t2 = t * t * (3 - 2 * t); rb = Math.min(r2[3], rAt(yNk) + (rAt(yEar) - rAt(yNk)) * t2); } r2.push(r4(rb)); } }
    // the skirt (folded into the hips when there is none)
    // (straight down to the hem: the hem's own row is half skirt, half legs; the top just inside the hips)
    // (a second slice just above the hem keeps its edge crisp; the top reaches well up into the hips, inside them)
    const skirtR = skirt ? [yHem + 0.004, ...lin(yHem + 0.008, yCrotch + 0.12, 6)].map((y, k) => { const yy = Math.max(y, yHem + 0.025), sh = k === 6 ? 0.95 : k === 5 ? 0.985 : 1, xs = near(colX, yy, 0.012) ?? [-0.15, 0.15], zs = sideZ(yy, 0.012) ?? [-0.1, 0.1], xc = (xs[0] + xs[1]) / 2, zc = (zs[0] + zs[1]) / 2;
      return ring(y, [xc + (xs[0] - xc) * sh, xc + (xs[1] - xc) * sh], [zc + (zs[0] - zc) * sh, zc + (zs[1] - zc) * sh], 2.6); }) : lin(0.9, 0.95, 7).map(y => [r4(y), 0, 0, 0.004, 0.004, 2]);
    // long hair down the back (or none: folded into the head)
    let hairR = lin(1.6, 1.62, 6).map(y => [r4(y), 0, -0.02, 0.004, 0.004, 2]);
    if (yHairLo != null) {
      const hx = (y) => { // the hair across, in the back view: from the middle out while it is the hair's colour
        const step = 1 / G[2].ppm; if (!hairAt(colourAt(2, y, 0), yi(y))) return null;
        let l = 0, rr = 0; while (l > -0.2) { if (!hairAt(colourAt(2, y, l - step), yi(y))) break; l -= step; } while (rr < 0.2) { if (!hairAt(colourAt(2, y, rr + step), yi(y))) break; rr += step; } return [l, rr]; };
      const yTopH = hairSides >= 0.03 ? Math.max(yHairTop, yNarrowTop) : Math.max(1.56, yHairTop), backAt = (y) => { const v = sideRaw[yi(y)]; return v ? [v[0] + 0.004, v[0] + 0.07] : null; };
      hairR = lin(yHairLo + 0.01, yTopH, 6).map(y => { const hz = near((yy) => hairBand[yi(yy)], y, 0.008) ?? backAt(y) ?? [-0.1, -0.08]; return ring(y, near(hx, y, 0.008) ?? [-0.06, 0.06], [hz[0], hz[1] + 0.02], 2.0); });
    }
    // arms, one piece each from inside the shoulder to the fingertips: 5 slices of upper arm, 3 round the elbow (where
    // it bends), 8 of forearm and hand
    const armRings = (s) => [...lin(yPiv + 0.03, yElbow + 0.06, 5), yElbow + 0.03, yElbow, yElbow - 0.03, ...lin(yElbow - 0.06, tipS[s] + 0.006, 8)].map((y, k) => {
      const A = armAt(s, Math.min(y, yPiv + 0.05)) ?? { c: s * 0.22, w: wDef(y) }, d = armD(y, A.w, tipS[s]), zc = armZ(y), sh = k === 0 ? 0.72 : 1;
      return ring(y, [A.c - A.w / 2 * sh, A.c + A.w / 2 * sh], [zc - d / 2 * sh, zc + d / 2 * sh], y < yWrist ? 2.2 : 2.0);
    });
    // legs: the thigh from inside the hips to the knee, the shin and foot from the knee to the sole; under a skirt the
    // thighs are a usual size (nobody sees them)
    const legBelow = (s) => near((y) => legX(s, y), (yHem ?? yCrotch) - 0.03, 0.012) ?? [s > 0 ? 0.02 : -0.16, s > 0 ? 0.16 : -0.02];
    const legZBelow = sideZ((yHem ?? yCrotch) - 0.03, 0.012) ?? [-0.07, 0.07];
    const legAt = (s, y) => {
      if (y > (yHem ?? yCrotch) - 0.012) { // under the skirt, or up in the hips: towards a usual thigh
        const lb = legBelow(s), t = Math.min(1, Math.max(0, (y - ((yHem ?? yCrotch) - 0.012)) / Math.max(0.05, yCrotch - (yHem ?? yCrotch)))), c0 = (lb[0] + lb[1]) / 2, w0 = lb[1] - lb[0];
        const c2 = c0 + (s * 0.085 - c0) * (skirt ? t : 0), w = w0 + (0.15 - w0) * (skirt ? t : 0), zc = (legZBelow[0] + legZBelow[1]) / 2, dz = legZBelow[1] - legZBelow[0];
        return { xs: [c2 - w / 2, c2 + w / 2], zs: skirt ? [zc - dz / 2 - 0.01 * t, zc + dz / 2 + 0.01 * t] : (sideZ(Math.min(y, yCrotch - 0.01)) ?? legZBelow) };
      }
      return { xs: near((yy) => legX(s, yy), y) ?? [s > 0 ? 0.03 : -0.15, s > 0 ? 0.15 : -0.03], zs: sideZ(y) ?? [-0.06, 0.06] };
    };
    // (one piece each from inside the hips to the sole: 5 slices of thigh, 3 round the knee, 5 of shin, 6 of foot)
    const legRings = (s) => [...lin(yCrotch + 0.06, yKnee + 0.07, 5), yKnee + 0.035, yKnee, yKnee - 0.035, ...lin(yKnee - 0.07, 0.14, 5), 0.115, 0.09, 0.065, 0.045, 0.025, 0.008].map((y, k) => {
      const L = legAt(s, Math.min(y, yCrotch - 0.015)), sh = k === 0 ? 0.85 : 1;
      const c2 = (L.xs[0] + L.xs[1]) / 2, w = (L.xs[1] - L.xs[0]) * sh, zc = (L.zs[0] + L.zs[1]) / 2, d = (L.zs[1] - L.zs[0]) * sh;
      return ring(y, [c2 - w / 2, c2 + w / 2], [zc - d / 2, zc + d / 2], y < 0.13 ? 2.4 : 2.0);
    });
    const arms = [armRings(1), armRings(-1)], legs = [legRings(1), legRings(-1)];
    // joints, per side: shoulder, elbow, hip, knee (x, y, z)
    const joints = [1, -1].map(s => {
      const sh = armAt(s, yPiv - 0.04), el = armAt(s, yElbow), hp = legAt(s, yCrotch - 0.04), kn = legAt(s, yKnee);
      const cx2 = (v) => (v.xs[0] + v.xs[1]) / 2, cz = (v) => (v.zs[0] + v.zs[1]) / 2;
      return [sh ? sh.c : s * 0.19, yPiv, zSh, el ? el.c : s * 0.215, yElbow, armZ(yElbow), cx2(hp), yHip, cz(hp), cx2(kn), yKnee, cz(kn)].map(r4);
    });
    // the arm in the side view, for painting the side of the body behind it from just in front of or behind the arm:
    // at the hand, the wrist, the elbow and the armpit, the height, then the arm's z middle there, then its half depth;
    // then the fingertips' height, the crotch's, the hem's (0: no skirt) and where the head's rules start (above the
    // shoulders); then the body's back and front there (the
    // side of the body is painted from inside them: behind the back may be a ponytail)
    const BY = [yHand, yWrist, yElbow, yArmpit], bw = (y) => (armAt(1, y)?.w ?? wDef(y));
    const band = [...BY, ...BY.map(armZ), ...BY.map(y => armD(y, bw(y)) / 2), yLow, yCrotch, yHem ?? 0, yPiv + 0.07, ...BY.map(y => (sideZ(y, 0.012) ?? [-0.1, 0.1])[0]), ...BY.map(y => (sideZ(y, 0.012) ?? [-0.1, 0.1])[1])].map(r4);

    // (--debug) the slices and joints drawn on the sheet
    let dbg = null;
    if (DEBUG) {
      const d = document.createElement('canvas'); d.width = W; d.height = S; const g = d.getContext('2d'); g.drawImage(c, 0, 0);
      const line = (q, y, m0, m1, col2) => { g.strokeStyle = col2; g.lineWidth = 2; g.beginPath(); g.moveTo(pxOf(q, m0), rowOf(q, y)); g.lineTo(pxOf(q, m1), rowOf(q, y)); g.stroke(); };
      const draw = (rs, col2) => { for (const [y, xc, zc, rx, rz] of rs) { line(0, y, xc - rx, xc + rx, col2); line(2, y, xc - rx, xc + rx, col2); line(1, y, zc - rz, zc + rz, col2); } };
      draw(col, '#0f0'); draw(skirtR, '#f0f'); draw(hairR, '#fa0'); arms.forEach(r2 => draw(r2, '#0ff')); legs.forEach(r2 => draw(r2, '#ff0'));
      for (const j of joints) for (let k = 0; k < 4; k++) { g.fillStyle = '#f00'; for (const q of [0, 2]) { g.beginPath(); g.arc(pxOf(q, j[k * 3]), rowOf(q, j[k * 3 + 1]), 5, 0, 7); g.fill(); } g.beginPath(); g.arc(pxOf(1, j[k * 3 + 2]), rowOf(1, j[k * 3 + 1]), 5, 0, 7); g.fill(); }
      g.fillStyle = '#00f'; g.beginPath(); g.arc(pxOf(1, zHand), rowOf(1, yHand), 7, 0, 7); g.fill();
      g.fillStyle = '#f0f'; for (const [y, z] of anchors) g.fillRect(pxOf(1, z) - 2, rowOf(1, y) - 1, 4, 3);
      // the band the shader keeps the body's side out of (as crowd-geo.ts computes it): white, the body's back and front: red
      { const B = band, pw = (y, o) => { const t = (a, b2) => Math.min(1, Math.max(0, (y - a) / (b2 - a))); return y < B[1] ? B[o] + (B[o + 1] - B[o]) * t(B[0], B[1]) : y < B[2] ? B[o + 1] + (B[o + 2] - B[o + 1]) * t(B[1], B[2]) : B[o + 2] + (B[o + 3] - B[o + 2]) * t(B[2], B[3]); };
        for (let y = B[12] - 0.02; y < B[3] + 0.03; y += 0.01) { const zc = pw(y, 4), hd = pw(y, 8) + 0.035; g.fillStyle = '#fff'; g.fillRect(pxOf(1, zc + hd) - 1, rowOf(1, y), 3, 3); g.fillRect(pxOf(1, zc - hd) - 1, rowOf(1, y), 3, 3); g.fillStyle = '#f00'; g.fillRect(pxOf(1, pw(y, 16)) - 1, rowOf(1, y), 3, 3); g.fillRect(pxOf(1, pw(y, 20)) - 1, rowOf(1, y), 3, 3); } }
      dbg = d.toDataURL('image/png');
    }
    return { W, url: c.toDataURL('image/png'), G: G.map(g => ({ cx: g.cx, ppm: g.ppm, H: g.H, y0: g.v.y0, y1: g.v.y1 })), sideFlipped, dbg,
      fit: { col, skirtR, hairR, arm: arms, leg: legs, joints, band }, info: { hairSides: r4(hairSides), nose: nose && [r4(nose.ys), r4(nose.yt), r4(nose.yn), r4(nose.h(nose.yt))], yCrotch: r4(yCrotch), yPiv: r4(yPiv), yTip: r4(yTip), yWrist: r4(yWrist), tips: [r4(tipS[1]), r4(tipS[-1])], ySTip, yHem: yHem && r4(yHem), yHairLo, zHand: r4(zHand), dHand: r4(dHand), skin: skinRef.map(Math.round), hair: hairRef.map(Math.round), hand: handRef.map(Math.round), anchors: anchors.length } };
  }, { data, skirt, longHair: hair, TOP, DEBUG });
  if (r.dbg) { fs.mkdirSync('shots', { recursive: true }); fs.writeFileSync(`shots/people-${id}.png`, Buffer.from(r.dbg.split(',')[1], 'base64')); }
  // cells: each view cut to a box twice as tall as wide round its middle, from the head to the soles (a small margin)
  const k0 = cells.length;
  const view = r.G.map((m, q) => {
    const pad = m.H * 0.02, h = m.H + 2 * pad, w = h * CW / CH, x0 = m.cx - w / 2, y0 = m.y0 - pad, k = k0 + q;
    // only this view's own third of the sheet (the box is wider than a third: the next view must not show in it)
    const s0 = Math.max(x0, Math.round(q * r.W / 3)), s1 = Math.min(x0 + w, Math.round((q + 1) * r.W / 3));
    cells.push({ url: r.url, sx: s0, sy: y0, sw: s1 - s0, sh: h, dx: (s0 - x0) / w, dw: (s1 - s0) / w, k });
    // in the cell's own 0..1: the middle across, metres to cell width, the head top and the soles
    return { u: +((m.cx - x0) / w).toFixed(4), ku: +(m.ppm / w).toFixed(4), vt: +(pad / h).toFixed(4), vb: +((pad + m.H) / h).toFixed(4) };
  });
  looks.push({ id, build, skirt, hair, cell: k0, view, ...r.fit });
  if (r.sideFlipped) console.log(`person-${id}: side view faced right, mirrored`);
  console.log(`person-${id}:`, JSON.stringify(r.info));
}
if (!looks.length) { console.log('no sheets'); await b.close(); process.exit(1); }
// ---- the atlas: the cells, then their colours spread outwards into the empty space round each person (so sampling
// just past the outline, or a mip level, never reaches the background)
const rowsN = Math.ceil(cells.length / PER), AH = Math.max(CH, Math.ceil(rowsN * CH / 256) * 256);
const atlas = await p.evaluate(async ({ cells, CW, CH, AW, AH, PER }) => {
  const c = document.createElement('canvas'); c.width = AW; c.height = AH; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  const ims = new Map();
  for (const q of cells) {
    let im = ims.get(q.url); if (!im) { im = new Image(); im.src = q.url; await im.decode(); ims.set(q.url, im); }
    x.save(); x.beginPath(); x.rect((q.k % PER) * CW, Math.floor(q.k / PER) * CH, CW, CH); x.clip();
    x.drawImage(im, q.sx, q.sy, q.sw, q.sh, (q.k % PER) * CW + q.dx * CW, Math.floor(q.k / PER) * CH, q.dw * CW, CH); x.restore();
  }
  const id = x.getImageData(0, 0, AW, AH), a = id.data, n = AW * AH, on = new Uint8Array(n);
  for (let i = 0; i < n; i++) on[i] = a[i * 4 + 3] > 250 ? 1 : 0;
  let front = []; for (let i = 0; i < n; i++) if (!on[i]) { const px = i % AW, py = (i / AW) | 0; if ((px > 0 && on[i - 1]) || (px < AW - 1 && on[i + 1]) || (py > 0 && on[i - AW]) || (py < AH - 1 && on[i + AW])) front.push(i); }
  const seen = new Int32Array(n).fill(-1); // each pixel once per pass
  for (let it = 0; it < 64 && front.length; it++) {
    const next = [], set = [];
    for (const i of front) {
      if (on[i]) continue; const px = i % AW, py = (i / AW) | 0; let r2 = 0, g2 = 0, b2 = 0, k = 0;
      for (const j of [px > 0 ? i - 1 : -1, px < AW - 1 ? i + 1 : -1, py > 0 ? i - AW : -1, py < AH - 1 ? i + AW : -1]) if (j >= 0 && on[j]) { r2 += a[j * 4]; g2 += a[j * 4 + 1]; b2 += a[j * 4 + 2]; k++; }
      if (k) set.push([i, r2 / k, g2 / k, b2 / k]);
    }
    for (const [i, r2, g2, b2] of set) { a[i * 4] = r2; a[i * 4 + 1] = g2; a[i * 4 + 2] = b2; a[i * 4 + 3] = 255; on[i] = 1; }
    for (const [i] of set) { const px = i % AW, py = (i / AW) | 0; for (const j of [px > 0 ? i - 1 : -1, px < AW - 1 ? i + 1 : -1, py > 0 ? i - AW : -1, py < AH - 1 ? i + AW : -1]) if (j >= 0 && !on[j] && seen[j] !== it + 1) { seen[j] = it + 1; next.push(j); } }
    front = next;
  }
  for (let i = 0; i < n; i++) if (!on[i]) { a[i * 4] = 70; a[i * 4 + 1] = 68; a[i * 4 + 2] = 66; a[i * 4 + 3] = 255; }
  x.putImageData(id, 0, 0);
  return c.toDataURL('image/webp', 0.9);
}, { cells, CW, CH, AW, AH, PER });
fs.writeFileSync('public/tex/people.webp', Buffer.from(atlas.split(',')[1], 'base64'));
fs.writeFileSync('src/city/people-looks.ts',
  '// Generated by scripts/people.mjs from the Gemini character sheets (docs/img-src/people). Do not edit by hand.\n' +
  '// The atlas public/tex/people.webp has three cells per person (front, side facing left, back), `cell` the first; per\n' +
  '// view: u the body\'s middle across the cell, ku cell widths per metre, vt and vb the head top and the soles down it.\n' +
  '// The body fitted to the views (metres; x + = the person\'s left, z + = their front, y up from the soles): slices\n' +
  '// [y, x centre, z centre, x radius, z radius, squareness] of the column (hips to head top), the skirt, the long hair,\n' +
  '// each arm (16: 5 upper arm, 3 round the elbow, 8 forearm and hand) and leg (19: 5 thigh, 3 round the knee, 11 shin\n' +
  '// and foot), left then right; joints per side (shoulder, elbow, hip, knee: x, y, z); band: the arm in the side view\n' +
  '// (see scripts/people.mjs).\n' +
  `export const PEOPLE_ATLAS = { cw: ${CW}, ch: ${CH}, w: ${AW}, h: ${AH}, per: ${PER}, top: ${TOP} } as const;\n` +
  `export const PEOPLE_LOOKS = ${JSON.stringify(looks)} as const;\n`);
console.log(`wrote public/tex/people.webp (${AW} x ${AH}) and src/city/people-looks.ts: ${looks.length} people`);
await b.close();
