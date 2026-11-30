// Turns the city's source textures (docs/img-src/city, large JPG/PNG from Gemini) into small WebP files in public/tex,
// using Chrome's own decoder and encoder (nothing to install). node scripts/tex.mjs
// Images on a flat magenta background (cut-outs: leaves, palm fronds) get that background keyed out to transparency.
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import path from 'node:path';
const src = 'docs/img-src/city', out = 'public/tex';
const SIZE = { asphalt: 1024, pavement: 1024 }; // the rest: 512
// one atlas for the facade pictures (public/tex/facade.webp, 4 x 2 slots of 512): the bottom row home window, office
// window, shop fronts A and B; the top row shop front C, murals A, B and C. facade.ts picks a slot per pixel. A missing
// mural is stood in for by another one mirrored and shifted in hue.
const ATLAS = ['window-home', 'window-office', 'shop-a', 'shop-b', 'shop-c', 'mural-a', 'mural-b', 'mural-c'];
// cut-outs whose subject Gemini drew at an angle: turned (degrees, clockwise) so it runs along x, base at the left
const TURN = JSON.parse(fs.existsSync('docs/img-src/city/turn.json') ? fs.readFileSync('docs/img-src/city/turn.json', 'utf8') : '{}');
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
const dataUrl = f => `data:image/${f.endsWith('png') ? 'png' : 'jpeg'};base64,` + fs.readFileSync(path.join(src, f)).toString('base64');
for (const f of fs.readdirSync(src).filter(f => /\.(jpe?g|png)$/i.test(f))) {
  const name = f.replace(/\.(jpe?g|png)$/i, ''), W = SIZE[name] ?? 512, key = /^(palm|leaves)$/.test(name);
  if (ATLAS.includes(name)) continue;
  const data = dataUrl(f), turn = TURN[name] ?? 0;
  const r = await p.evaluate(async ({ data, W, key, turn }) => {
    const img = new Image(); img.src = data; await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = W;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    if (turn) { // turned about the middle and scaled up so the diagonal subject fills the width
      if (key) { x.fillStyle = '#ff00ff'; x.fillRect(0, 0, W, W); }
      x.save(); x.translate(W / 2, W / 2); x.rotate(turn * Math.PI / 180); const sc = Math.SQRT2 * 0.98; x.drawImage(img, -W * sc / 2, -W * sc / 2, W * sc, W * sc); x.restore();
    } else x.drawImage(img, 0, 0, W, W);
    if (key) { // magenta to transparent, with a soft edge and the magenta spill taken out of the edge pixels
      const d = x.getImageData(0, 0, W, W), a = d.data;
      for (let i = 0; i < a.length; i += 4) {
        const R = a[i], G = a[i + 1], B = a[i + 2], m = Math.min(R, B) - G; // how magenta
        const k = Math.max(0, Math.min(1, (m - 40) / 80));
        a[i + 3] = Math.round(255 * (1 - k));
        if (k > 0 && k < 1) { a[i] = Math.min(R, G + 30); a[i + 2] = Math.min(B, G + 30); }
      }
      x.putImageData(d, 0, 0);
    }
    return { url: c.toDataURL('image/webp', 0.82), w: img.naturalWidth, h: img.naturalHeight };
  }, { data, W, key, turn });
  const buf = Buffer.from(r.url.split(',')[1], 'base64');
  fs.writeFileSync(path.join(out, name + '.webp'), buf);
  console.log((name + '.webp').padEnd(20), `${r.w}x${r.h} -> ${W}x${W}`, (buf.length / 1024).toFixed(0) + ' KB');
}
// the facade atlas
{
  const have = fs.readdirSync(src), find = n => have.find(f => f.replace(/\.(jpe?g|png)$/i, '') === n);
  const imgs = ATLAS.map(n => find(n) ? dataUrl(find(n)) : null);
  if (imgs.some(Boolean)) {
    const url = await p.evaluate(async imgs => {
      const S = 512, c = document.createElement('canvas'); c.width = S * 4; c.height = S * 2; const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high'; x.fillStyle = '#6a6a6a'; x.fillRect(0, 0, c.width, c.height);
      for (let i = 0; i < imgs.length; i++) {
        const stand = !imgs[i] && i >= 5 ? imgs.slice(5).find(Boolean) : null; // a missing mural: another, mirrored, new hue
        if (!imgs[i] && !stand) continue;
        const img = new Image(); img.src = imgs[i] ?? stand; await img.decode();
        // slot i: column i % 4; row 0 (slots 0-3) is the BOTTOM half (texture v runs up)
        const cx = (i % 4) * S, cy = (i < 4 ? 1 : 0) * S;
        if (stand) { x.save(); x.filter = 'hue-rotate(150deg) saturate(1.15)'; x.translate(cx + S, cy); x.scale(-1, 1); x.drawImage(img, 0, 0, S, S); x.restore(); }
        else x.drawImage(img, cx, cy, S, S);
      }
      return c.toDataURL('image/webp', 0.85);
    }, imgs);
    const buf = Buffer.from(url.split(',')[1], 'base64'); fs.writeFileSync(path.join(out, 'facade.webp'), buf);
    console.log('facade.webp'.padEnd(20), ATLAS.map((n, i) => imgs[i] ? n : '(' + n + ')').join(' '), (buf.length / 1024).toFixed(0) + ' KB');
  }
}
// stand-ins drawn here for images Gemini has not made yet (its quota ran out): leaf cluster, palm frond, palm bark.
// A Gemini image with the same name in docs/img-src/city replaces the stand-in (it is converted above instead).
const have = new Set(fs.readdirSync(src).map(f => f.replace(/\.(jpe?g|png)$/i, '')));
for (const name of ['leaves', 'palm', 'bark']) {
  if (have.has(name)) continue;
  const url = await p.evaluate(name => {
    const W = 512, c = document.createElement('canvas'); c.width = c.height = W; const x = c.getContext('2d');
    let s = 12345; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    if (name === 'leaves') { // a cluster of leaves, denser in the middle, lit from above
      for (let i = 0; i < 520; i++) {
        const a = r() * 6.283, d = Math.sqrt(r()) * W * 0.44, px = W / 2 + Math.cos(a) * d, py = W / 2 + Math.sin(a) * d * 0.92;
        const L = 16 + r() * 14, Wd = L * (0.42 + r() * 0.15), rot = r() * 6.283, up = 1 - py / W;
        const h = 82 + r() * 40, sat = 38 + r() * 22, li = 14 + up * 22 + r() * 10;
        x.save(); x.translate(px, py); x.rotate(rot);
        x.beginPath(); x.moveTo(-L / 2, 0); x.quadraticCurveTo(0, -Wd, L / 2, 0); x.quadraticCurveTo(0, Wd, -L / 2, 0); x.closePath();
        x.fillStyle = `hsl(${h},${sat}%,${li}%)`; x.fill();
        x.strokeStyle = `hsla(${h},${sat}%,${li * 0.6}%,0.7)`; x.lineWidth = 0.8; x.stroke();
        x.beginPath(); x.moveTo(-L / 2, 0); x.lineTo(L / 2, 0); x.strokeStyle = `hsla(${h},${sat}%,${li * 1.35}%,0.5)`; x.stroke();
        x.restore();
      }
    } else if (name === 'palm') { // one frond along x: the stalk from the left edge, leaflets either side drooping to the tip
      const spine = t => [W * (0.02 + 0.96 * t), W * 0.5 + Math.sin(t * Math.PI) * W * 0.03];
      for (let i = 0; i < 70; i++) {
        const t = 0.06 + i / 70 * 0.92, [sx, sy] = spine(t), len = W * 0.46 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.6);
        for (const side of [-1, 1]) {
          const ang = side * (0.55 + r() * 0.2) + 0.35, ex = sx + Math.cos(ang) * len * 0.55, ey = sy + Math.sin(ang) * len * side * side;
          const g = 30 + r() * 30;
          x.beginPath(); x.moveTo(sx, sy); x.lineTo(ex + 3, ey); x.lineTo(ex, ey + 2 * side); x.lineTo(sx + 5, sy); x.closePath();
          x.fillStyle = `hsl(${78 + r() * 22},${40 + r() * 20}%,${g * 0.6 + 8}%)`; x.fill();
        }
      }
      x.beginPath(); for (let t = 0; t <= 1; t += 0.02) { const [sx, sy] = spine(t); t === 0 ? x.moveTo(sx, sy) : x.lineTo(sx, sy); }
      x.strokeStyle = 'hsl(60,30%,28%)'; x.lineWidth = 5; x.stroke();
    } else { // palm bark: rings round the trunk, fibres between them (tiles up and down)
      x.fillStyle = '#6b5a48'; x.fillRect(0, 0, W, W);
      for (let i = 0; i < 4000; i++) { const px = r() * W, py = r() * W; x.fillStyle = `hsla(30,${15 + r() * 15}%,${20 + r() * 30}%,0.5)`; x.fillRect(px, py, 1 + r() * 2, 4 + r() * 10); }
      for (let k = 0; k < 16; k++) { const y = k * W / 16; x.fillStyle = 'rgba(35,26,18,0.75)'; x.fillRect(0, y, W, 5 + r() * 3); x.fillStyle = 'rgba(150,130,105,0.35)'; x.fillRect(0, y + 7, W, 3); }
    }
    return c.toDataURL('image/webp', 0.85);
  }, name);
  const buf = Buffer.from(url.split(',')[1], 'base64'); fs.writeFileSync(path.join(out, name + '.webp'), buf);
  console.log((name + '.webp').padEnd(20), 'stand-in (drawn)', (buf.length / 1024).toFixed(0) + ' KB');
}
await b.close();
