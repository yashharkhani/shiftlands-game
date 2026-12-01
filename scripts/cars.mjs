// Parked-car assets from the Gemini reference sheets (docs/img-src/cars/car-<type>.jpg: one car per image, four
// orthographic views in the quarters: top-left side (front to the right), top-right plan (front to the right),
// bottom-left front, bottom-right rear, on flat magenta). node scripts/cars.mjs
// Writes public/tex/cars.webp (an atlas: one row per type, the four views cut to their outlines; alpha: where the
// paint is, cleaned of speckle) and src/city/car-shapes.ts (per type: size, wheels, the outline the mesh is built from
// in props-geo.ts: 40 slices along the car, the body's bottom lifted round each wheel into an arch, and which 14
// slices the plain body of distant cars uses).
// Uses Chrome's canvas through playwright-core (nothing to install).
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import path from 'node:path';
const src = 'docs/img-src/cars';
// type, real length in metres (the sheet sets the other sizes in proportion), and whether its paint takes a tint
const TYPES = [['sedan', 4.75, 1], ['hatch', 4.15, 1], ['suv', 4.65, 1], ['van', 5.1, 1], ['taxi', 4.75, 0]];
// police cars: our own saloon and SUV repainted in an original livery, straight on the photo views (Gemini's police
// sheets all came out as a real police cruiser: docs/img-src/cars/rejected). The paint keeps the photo's light and
// shade: white, with a royal blue band along the lower doors edged above and below with a thin reflective lime line,
// running round the front and rear bumpers too, and a black push bar on the front. (The navy lower body before read as
// black at dusk and night.) The lettering is the shader's (props-geo.ts: it must read the right way on both sides).
const POLICE = [['police', 'sedan'], ['police-suv', 'suv']];
/** the police band: from and to (shares of the car's height, from the ground) */
const POLICE_BAND = [0.33, 0.49];
const ROW = 290, AW = 2048, CELLS = [[0, 768], [768, 768], [1536, 256], [1792, 256]]; // side, top, front, rear: x, width
const N = 40, NLO = 14; // stations along the car: the detailed body's, and the plain body's (a subset)

const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
const out = [], imgs = [];
for (const [name, L, tint] of TYPES) {
  const f = fs.readdirSync(src).find(f => f.replace(/\.(jpe?g|png)$/i, '') === 'car-' + name);
  if (!f) { console.log('missing', name); out.push(null); imgs.push(null); continue; }
  const data = `data:image/${f.endsWith('png') ? 'png' : 'jpeg'};base64,` + fs.readFileSync(path.join(src, f)).toString('base64');
  const r = await p.evaluate(async ({ data }) => {
    const img = new Image(); img.src = data; await img.decode();
    const S = 1024, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'); x.drawImage(img, 0, 0, S, S);
    const id = x.getImageData(0, 0, S, S), a = id.data, fg = new Uint8Array(S * S);
    const H = S / 2, M = 18; // quarter size; a margin round each quarter is ignored (some sheets draw grid lines there)
    for (let i = 0; i < S * S; i++) {
      const R = a[i * 4], G = a[i * 4 + 1], B = a[i * 4 + 2], px = i % S, py = Math.floor(i / S), ex = px % H, ey = py % H;
      fg[i] = Math.min(R, B) - G > 70 && R > 110 && B > 110 || ex < M || ex >= H - M || ey < M || ey >= H - M ? 0 : 1;
    }
    // background clear (the atlas spreads the car's own colours a few texels into it, so a body sampled just past its
    // outline is not edged in background); car pixels with a magenta cast (see-through glass and the outline's soft
    // edge) to a neutral grey of their brightness
    for (let i = 0; i < S * S; i++) {
      if (!fg[i]) { a[i * 4] = 28; a[i * 4 + 1] = 28; a[i * 4 + 2] = 30; a[i * 4 + 3] = 0; continue; }
      const R = a[i * 4], G = a[i * 4 + 1], B = a[i * 4 + 2];
      if (Math.min(R, B) - G > 12) { const l = Math.min(R, B) * 0.55 + G * 0.45, v = Math.round(l * 0.8); a[i * 4] = v; a[i * 4 + 1] = v; a[i * 4 + 2] = Math.round(v * 1.05); }
    }
    const run = (v, k) => { let best = [0, -1], s = -1; for (let i = 0; i <= v.length; i++) { const on = i < v.length && v[i] > k; if (on && s < 0) s = i; if (!on && s >= 0) { if (i - s > best[1] - best[0] + 1) best = [s, i - 1]; s = -1; } } return best; };
    const bbox = q => { // the biggest blob's box in a quarter: its rows first (a stray view or label above or below is
      // dropped), then its columns counted in those rows only
      const x0 = (q % 2) * H, y0 = Math.floor(q / 2) * H, rows = new Array(H).fill(0), cols = new Array(H).fill(0);
      for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < H; xx++) if (fg[(y0 + yy) * S + x0 + xx]) rows[yy]++;
      const [ry0, ry1] = run(rows, 2);
      for (let yy = ry0; yy <= ry1; yy++) for (let xx = 0; xx < H; xx++) if (fg[(y0 + yy) * S + x0 + xx]) cols[xx]++;
      const [cx0, cx1] = run(cols, 2);
      return { x0: x0 + cx0, x1: x0 + cx1, y0: y0 + ry0, y1: y0 + ry1 };
    };
    const B4 = [0, 1, 2, 3].map(bbox);
    // side and plan views must have the front to the right: the end with the red tail lights is the rear, so a view
    // with more red at its right end is mirrored in place (pixels and mask)
    const flipped = [];
    for (const q of [0, 1]) {
      const bb = B4[q], w = bb.x1 - bb.x0 + 1, band = Math.round(w * 0.18); let left = 0, right = 0;
      for (let yy = bb.y0; yy <= bb.y1; yy++) for (let k = 0; k < band; k++) for (const [cx, side] of [[bb.x0 + k, 0], [bb.x1 - k, 1]]) {
        const i = yy * S + cx; if (!fg[i]) continue; const R = a[i * 4], G = a[i * 4 + 1], B = a[i * 4 + 2];
        if (R > 140 && R - G > 80 && R - B > 60) side ? right++ : left++;
      }
      if (right > left) {
        for (let yy = bb.y0; yy <= bb.y1; yy++) for (let k = 0; k < w >> 1; k++) {
          const i = yy * S + bb.x0 + k, j = yy * S + bb.x1 - k;
          for (let ch = 0; ch < 4; ch++) { const t = a[i * 4 + ch]; a[i * 4 + ch] = a[j * 4 + ch]; a[j * 4 + ch] = t; }
          const t = fg[i]; fg[i] = fg[j]; fg[j] = t;
        }
      }
      flipped.push(right > left);
    }
    x.putImageData(id, 0, 0);
    const sd = B4[0], tp = B4[1], fr = B4[2], rq = B4[3];
    // side: top and bottom of the car in every column; plan: half width in every column; front, rear: half width in
    // every row
    const side = [], plan = [], front = [], rear = [];
    for (let yy = rq.y1; yy >= rq.y0; yy--) { let l = -1, rr = -1; for (let cx = rq.x0; cx <= rq.x1; cx++) if (fg[yy * S + cx]) { if (l < 0) l = cx; rr = cx; } rear.push(l < 0 ? 0 : (rr - l + 1) / 2); }
    for (let cx = sd.x0; cx <= sd.x1; cx++) { let t = -1, bo = -1; for (let yy = sd.y0; yy <= sd.y1; yy++) if (fg[yy * S + cx]) { if (t < 0) t = yy; bo = yy; } side.push([t < 0 ? sd.y1 : t, bo < 0 ? sd.y1 : bo]); }
    for (let cx = tp.x0; cx <= tp.x1; cx++) { let t = -1, bo = -1; for (let yy = tp.y0; yy <= tp.y1; yy++) if (fg[yy * S + cx]) { if (t < 0) t = yy; bo = yy; } plan.push(t < 0 ? 0 : (bo - t + 1) / 2); }
    for (let yy = fr.y1; yy >= fr.y0; yy--) { let l = -1, rr = -1; for (let cx = fr.x0; cx <= fr.x1; cx++) if (fg[yy * S + cx]) { if (l < 0) l = cx; rr = cx; } front.push(l < 0 ? 0 : (rr - l + 1) / 2); }
    // the paint's brightness: the median brightness of unsaturated, fairly bright pixels in the side view
    const lums = [];
    for (let yy = sd.y0; yy <= sd.y1; yy += 2) for (let cx = sd.x0; cx <= sd.x1; cx += 2) { const i = yy * S + cx; if (!fg[i]) continue; const R = a[i * 4] / 255, G = a[i * 4 + 1] / 255, B = a[i * 4 + 2] / 255, mx = Math.max(R, G, B), mn = Math.min(R, G, B); if (mx > 0.35 && (mx - mn) / mx < 0.15) lums.push(0.299 * R + 0.587 * G + 0.114 * B); }
    lums.sort((p, q) => p - q);
    return { B4, side, plan, front, rear, flipped, paint: lums.length ? lums[Math.floor(lums.length / 2)] : 0.6, url: c.toDataURL('image/png') };
  }, { data });
  imgs.push({ url: r.url, B4: r.B4 });
  // ---- shape in metres
  const sd = r.B4[0], wpx = sd.x1 - sd.x0 + 1, s = L / wpx, Hh = (sd.y1 - sd.y0 + 1) * s;
  const zOf = i => (i + 0.5) * s - L / 2;
  const yt = r.side.map(([t]) => (sd.y1 + 1 - t) * s), yb = r.side.map(([, bo]) => (sd.y1 - bo) * s);
  // wheels: where the outline's bottom reaches the ground; the sill: the bottom between them
  const runs = []; let st = -1;
  for (let i = 0; i <= yb.length; i++) { const on = i < yb.length && yb[i] < 0.03 * Hh; if (on && st < 0) st = i; if (!on && st >= 0) { runs.push([st, i - 1]); st = -1; } }
  runs.sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
  let wh = runs.slice(0, 2).map(([a2, b2]) => (a2 + b2) / 2).sort((p, q) => p - q);
  if (wh.length < 2) wh = [wpx * 0.2, wpx * 0.78];
  const mid = yb.slice(Math.round(wh[0] + (wh[1] - wh[0]) * 0.3), Math.round(wh[0] + (wh[1] - wh[0]) * 0.7)).sort((p, q) => p - q);
  const sill = Math.max(0.12, mid.length ? mid[Math.floor(mid.length / 2)] : 0.25);
  const wheels = wh.map(c => { // radius from the tyre's width at 60 % of the sill height (a circle on the ground)
    const hq = sill * 0.6; let a2 = 0; while (c + a2 < yb.length - 1 && c - a2 > 0 && (yb[Math.round(c + a2)] < hq || yb[Math.round(c - a2)] < hq)) a2++;
    const aw = a2 * s, rr = (aw * aw + hq * hq) / (2 * hq);
    return { z: +zOf(c).toFixed(3), r: +Math.min(0.46, Math.max(0.27, rr)).toFixed(3) };
  });
  // plan: half width along the car (same length); body width: a high percentile (mirrors are thin spikes)
  const tp = r.B4[1], st2 = L / (tp.x1 - tp.x0 + 1);
  const hwAt = z => { const i = Math.min(r.plan.length - 1, Math.max(0, Math.round((z + L / 2) / st2 - 0.5))); return r.plan[i] * st2; };
  const sortedHw = r.plan.map(v => v * st2).sort((p, q) => p - q), Wb = 2 * sortedHw[Math.floor(sortedHw.length * 0.7)];
  const Wt = (tp.y1 - tp.y0 + 1) * st2; // the plan view's full width (with mirrors), for its texture
  // front: cross-section half width by height, as a share of the lower body's (no mirrors, no bulges)
  const fr = r.B4[2], sf = Hh / (fr.y1 - fr.y0 + 1), Wf = (fr.x1 - fr.x0 + 1) * sf;
  const fb = r.front.slice(Math.floor(r.front.length * 0.15), Math.floor(r.front.length * 0.45)).sort((p, q) => p - q), body = fb[Math.floor(fb.length / 2)] || 1;
  const wf = []; for (let k = 0; k <= 16; k++) { const i = Math.min(r.front.length - 1, Math.round(k / 16 * (r.front.length - 1))); wf.push(+Math.min(1, r.front[i] / body).toFixed(3)); }
  const rr2 = r.B4[3], Wr = (rr2.x1 - rr2.x0 + 1) * (Hh / (rr2.y1 - rr2.y0 + 1));
  const rb = r.rear.slice(Math.floor(r.rear.length * 0.15), Math.floor(r.rear.length * 0.45)).sort((p, q) => p - q), bodyR = rb[Math.floor(rb.length / 2)] || 1;
  const wr = []; for (let k = 0; k <= 16; k++) { const i = Math.min(r.rear.length - 1, Math.round(k / 16 * (r.rear.length - 1))); wr.push(+Math.min(1, r.rear[i] / bodyR).toFixed(3)); }
  // the wheel arches: the body's bottom over each wheel, an arch from the sill up to just over the tyre
  const arch = (z) => { let y = 0; for (const w of wheels) { const rx = w.r * 1.28, dz = Math.abs(z - w.z); if (dz < rx) y = Math.max(y, sill + (2 * w.r + 0.045 - sill) * Math.sqrt(1 - (dz / rx) ** 2)); } return y; };
  // stations: 40 along the car, closer together at the ends (where the bumpers round off), each [z, top, bottom, half
  // width] (the outline's top and bottom averaged over a few columns: no single column's noise)
  const avgAt = (arr, i, d = 2) => { let a2 = 0, n = 0; for (let k = -d; k <= d; k++) { const j = i + k; if (j >= 0 && j < arr.length) { a2 += arr[j]; n++; } } return a2 / n; };
  const cols = Array.from({ length: N }, (_, k) => { const t = k / (N - 1), e = 0.5 - 0.5 * Math.cos(Math.PI * t); return Math.round(1 + (wpx - 3) * (0.35 * e + 0.65 * t)); });
  const stations = cols.map(i => { const z = zOf(i); return [+z.toFixed(3), +avgAt(yt, i).toFixed(3), +Math.max(sill, avgAt(yb, i), arch(z)).toFixed(3), +Math.min(Wb / 2, hwAt(z)).toFixed(3)]; });
  // the plain body: the ends, then greedily the station where straight lines between the chosen ones miss the outline
  // most (top, bottom, half width)
  const errAt = (ch) => { let worst = -1, at = -1; const cs = [...ch].sort((p, q) => p - q); for (let k = 0; k + 1 < cs.length; k++) { const a2 = cs[k], b2 = cs[k + 1]; for (let i = a2 + 1; i < b2; i++) { const t = (stations[i][0] - stations[a2][0]) / (stations[b2][0] - stations[a2][0]); let e = 0; for (const [c, wgt] of [[1, 1], [2, 0.8], [3, 0.5]]) e += wgt * Math.abs(stations[a2][c] + (stations[b2][c] - stations[a2][c]) * t - stations[i][c]); if (e > worst) { worst = e; at = i; } } } return at; };
  const lo = [0, N - 1]; while (lo.length < NLO) lo.push(errAt(lo)); lo.sort((p, q) => p - q);
  out.push({ name, L, H: +Hh.toFixed(3), W: +Wb.toFixed(3), Wt: +Wt.toFixed(3), Wf: +Wf.toFixed(3), Wr: +Wr.toFixed(3), sill: +sill.toFixed(3), paint: +r.paint.toFixed(3), tint, wheels, wf, wr, stations, lo });
  console.log(name.padEnd(7), `L ${L} H ${Hh.toFixed(2)} W ${Wb.toFixed(2)} (front ${Wf.toFixed(2)}) sill ${sill.toFixed(2)} wheels ${wheels.map(w => w.z.toFixed(2) + '/' + w.r.toFixed(2)).join(' ')} paint ${r.paint.toFixed(2)} mirrored ${r.flipped.map(f => f ? 'yes' : 'no').join('/')}`);
}
const wheelsUV = (o) => o.wheels.map(w => ({ u: (w.z + o.L / 2) / o.L, v: w.r / o.H, ru: w.r / o.L * 1.1, rv: w.r / o.H * 1.1 }));
out.forEach((o, k) => { if (o && imgs[k]) imgs[k].wh = wheelsUV(o); });
for (const [name, base] of POLICE) { const k = TYPES.findIndex(t => t[0] === base); if (!out[k]) continue; out.push({ ...out[k], name, tint: 0 }); const o = out[k]; imgs.push({ ...imgs[k], police: o.paint }); }
// ---- the atlas: row per type; side, plan, front, rear, each cut to its outline's box
const [atlas, maskUrl] = await p.evaluate(async ({ imgs, ROW, AW, CELLS, POLICE_BAND }) => {
  const c = document.createElement('canvas'); c.width = AW; c.height = AW; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  const MK = new Uint8ClampedArray(AW * AW * 4); for (let i = 3; i < MK.length; i += 4) MK[i] = 255; // the paint mask (grey)
  for (let t = 0; t < imgs.length; t++) {
    if (!imgs[t]) continue;
    const im = new Image(); im.src = imgs[t].url; await im.decode();
    for (let q = 0; q < 4; q++) { const bb = imgs[t].B4[q], [cx, cw] = CELLS[q]; x.drawImage(im, bb.x0, bb.y0, bb.x1 - bb.x0 + 1, bb.y1 - bb.y0 + 1, cx, t * ROW, cw, ROW); }
    // the paint, per cell: unsaturated and not dark (a texel by itself: reflections make it speckle), then the majority
    // of each texel's 7 x 7 neighbours decides (specks go, small parts like a light or a badge stay), then softened
    // by a 3 x 3 average; kept in its own texture (carmask.webp: the shader tints there), the wheels left out
    // the colours spread outwards from the outline, 12 texels, then dark where they did not reach
    for (let q = 0; q < 4; q++) {
      const [cx, cw] = CELLS[q], id = x.getImageData(cx, t * ROW, cw, ROW), a = id.data, n = cw * ROW, on = new Uint8Array(n);
      for (let i = 0; i < n; i++) on[i] = a[i * 4 + 3] > 250 ? 1 : 0;
      for (let it = 0; it < 12; it++) {
        const set = [];
        for (let i = 0; i < n; i++) { if (on[i]) continue; const px = i % cw, py = (i / cw) | 0; let r2 = 0, g2 = 0, b2 = 0, k = 0;
          for (const j of [px > 0 ? i - 1 : -1, px < cw - 1 ? i + 1 : -1, py > 0 ? i - cw : -1, py < ROW - 1 ? i + cw : -1]) if (j >= 0 && on[j]) { r2 += a[j * 4]; g2 += a[j * 4 + 1]; b2 += a[j * 4 + 2]; k++; }
          if (k) set.push([i, r2 / k, g2 / k, b2 / k]); }
        for (const [i, r2, g2, b2] of set) { a[i * 4] = r2; a[i * 4 + 1] = g2; a[i * 4 + 2] = b2; a[i * 4 + 3] = 255; on[i] = 1; }
      }
      for (let i = 0; i < n; i++) if (!on[i]) { a[i * 4] = 28; a[i * 4 + 1] = 28; a[i * 4 + 2] = 30; a[i * 4 + 3] = 255; }
      x.putImageData(id, cx, t * ROW);
    }
    const masks = [];
    for (let q = 0; q < 4; q++) {
      const [cx, cw] = CELLS[q], id = x.getImageData(cx, t * ROW, cw, ROW), a = id.data, raw = new Uint8Array(cw * ROW), sum = new Int32Array((cw + 1) * (ROW + 1));
      for (let i = 0; i < cw * ROW; i++) { const R = a[i * 4] / 255, G = a[i * 4 + 1] / 255, B = a[i * 4 + 2] / 255, mx = Math.max(R, G, B), mn = Math.min(R, G, B), l = 0.299 * R + 0.587 * G + 0.114 * B; raw[i] = mx > 0 && (mx - mn) / mx < 0.2 && l > 0.13 ? 1 : 0; }
      if (q === 0 && imgs[t].wh) for (let yy = 0; yy < ROW; yy++) for (let xx = 0; xx < cw; xx++) { const u = (xx + 0.5) / cw, v = 1 - (yy + 0.5) / ROW; if (imgs[t].wh.some(w => ((u - w.u) / w.ru) ** 2 + ((v - w.v) / w.rv) ** 2 < 1)) raw[yy * cw + xx] = 0; }
      for (let yy = 0; yy < ROW; yy++) for (let xx = 0; xx < cw; xx++) sum[(yy + 1) * (cw + 1) + xx + 1] = raw[yy * cw + xx] + sum[yy * (cw + 1) + xx + 1] + sum[(yy + 1) * (cw + 1) + xx] - sum[yy * (cw + 1) + xx];
      const box = (x0, y0, x1, y1) => sum[y1 * (cw + 1) + x1] - sum[y0 * (cw + 1) + x1] - sum[y1 * (cw + 1) + x0] + sum[y0 * (cw + 1) + x0];
      const maj = new Uint8Array(cw * ROW);
      for (let yy = 0; yy < ROW; yy++) for (let xx = 0; xx < cw; xx++) { const x0 = Math.max(0, xx - 3), x1 = Math.min(cw, xx + 4), y0 = Math.max(0, yy - 3), y1 = Math.min(ROW, yy + 4); maj[yy * cw + xx] = box(x0, y0, x1, y1) * 2 > (x1 - x0) * (y1 - y0) ? 1 : 0; }
      const m = new Float32Array(cw * ROW);
      for (let yy = 0; yy < ROW; yy++) for (let xx = 0; xx < cw; xx++) { let s2 = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = xx + dx, Y = yy + dy; if (X >= 0 && X < cw && Y >= 0 && Y < ROW) { s2 += maj[Y * cw + X]; n++; } } m[yy * cw + xx] = s2 / n; }
      if (imgs[t].police === undefined) for (let yy = 0; yy < ROW; yy++) for (let xx = 0; xx < cw; xx++) { const j = ((t * ROW + yy) * AW + cx + xx) * 4, v = Math.round(m[yy * cw + xx] * 255); MK[j] = MK[j + 1] = MK[j + 2] = v; }
      masks.push(m);
    }
    if (imgs[t].police === undefined) continue;
    // the livery: every paint texel takes white, or the band's blue, at the photo's own light and shade
    const pl = imgs[t].police, WHITE = [0.84, 0.845, 0.85], BLUE = [0.07, 0.26, 0.8], LIME = [0.74, 0.95, 0.2];
    for (let q = 0; q < 4; q++) {
      const [cx, cw] = CELLS[q], id = x.getImageData(cx, t * ROW, cw, ROW), a = id.data, mk = masks[q];
      const [b0, b1] = q === 1 ? [-1, -1] : POLICE_BAND; // (the plan view: all white)
      for (let yy = 0; yy < ROW; yy++) for (let xx = 0; xx < cw; xx++) {
        const i = (yy * cw + xx) * 4, R = a[i] / 255, G = a[i + 1] / 255, B = a[i + 2] / 255, f = mk[yy * cw + xx];
        if (f <= 0) continue;
        // (the photo's light and shade, a reflection's dark speck lifted: the livery's colour is not lost in it; the livery
        // takes no tint: its rows of the mask stay empty)
        const l = 0.299 * R + 0.587 * G + 0.114 * B, v = 1 - (yy + 0.5) / ROW, k = Math.min(1.22, Math.max(0.35, l / pl));
        const c = q !== 1 && (Math.abs(v - b1) < 0.008 || Math.abs(v - b0) < 0.006) ? LIME : v > b0 && v < b1 ? BLUE : WHITE;
        a[i] = Math.min(255, R * 255 * (1 - f) + c[0] * k * 255 * f); a[i + 1] = Math.min(255, G * 255 * (1 - f) + c[1] * k * 255 * f); a[i + 2] = Math.min(255, B * 255 * (1 - f) + c[2] * k * 255 * f);
      }
      x.putImageData(id, cx, t * ROW);
    }
    // the push bar over the front's lower middle
    { const [cx, cw] = CELLS[2], y0 = t * ROW; x.fillStyle = '#121316';
      x.fillRect(cx + cw * 0.3, y0 + ROW * 0.6, cw * 0.4, ROW * 0.05); x.fillRect(cx + cw * 0.33, y0 + ROW * 0.6, cw * 0.05, ROW * 0.3); x.fillRect(cx + cw * 0.62, y0 + ROW * 0.6, cw * 0.05, ROW * 0.3); }
  }
  // the mask at half size (it is smooth)
  const mc = document.createElement('canvas'); mc.width = mc.height = AW; mc.getContext('2d').putImageData(new ImageData(MK, AW, AW), 0, 0);
  const mh = document.createElement('canvas'); mh.width = mh.height = AW / 2; const mx2 = mh.getContext('2d'); mx2.imageSmoothingQuality = 'high'; mx2.drawImage(mc, 0, 0, AW / 2, AW / 2);
  return [c.toDataURL('image/webp', 0.88), mh.toDataURL('image/webp', 0.9)];
}, { imgs, ROW, AW, CELLS, POLICE_BAND });
fs.writeFileSync('public/tex/cars.webp', Buffer.from(atlas.split(',')[1], 'base64'));
fs.writeFileSync('public/tex/carmask.webp', Buffer.from(maskUrl.split(',')[1], 'base64'));
fs.writeFileSync('src/city/car-shapes.ts',
  '// Generated by scripts/cars.mjs from the Gemini car sheets (docs/img-src/cars). Do not edit by hand.\n' +
  '// Per type: length L, height H, body width W, texture widths (plan Wt, front Wf, rear Wr), sill height, paint\n' +
  '// brightness, whether the paint takes a tint, wheels (z, radius), the front and rear cross-sections (half width by\n' +
  '// height, 0..1), the stations along the car ([z, top, bottom (lifted into the wheel arches), half width]) and which\n' +
  '// of them the plain body uses (lo). Metres, car-local: x left, y up, z forward.\n' +
  `export const CAR_ATLAS = { row: ${ROW}, size: ${AW}, cells: ${JSON.stringify(CELLS)} } as const;\n` +
  `export const CAR_TYPES = ${JSON.stringify(out)} as const;\n` +
  `/** the police band (props-geo.ts letters it): from and to, shares of the car's height */\nexport const POLICE_BAND = ${JSON.stringify(POLICE_BAND)} as const;\n`);
console.log('wrote public/tex/cars.webp and src/city/car-shapes.ts');
await b.close();
