// Turns the source art in docs/img-src (large PNGs) into small WebP files in public/img, using Chrome's own encoder.
// node scripts/img.mjs
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import path from 'node:path';
const src = 'docs/img-src', out = 'public/img';
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
for (const f of fs.readdirSync(src).filter(f => f.endsWith('.png'))) {
  const wide = !f.startsWith('mission-'), W = wide ? 1600 : 512, data = 'data:image/png;base64,' + fs.readFileSync(path.join(src, f)).toString('base64');
  const r = await p.evaluate(async ({ data, W, q }) => {
    const img = new Image(); img.src = data; await img.decode();
    const c = document.createElement('canvas'); c.width = W; c.height = Math.round(W * img.naturalHeight / img.naturalWidth);
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
    return { url: c.toDataURL('image/webp', q), w: img.naturalWidth, h: img.naturalHeight, ow: c.width, oh: c.height };
  }, { data, W, q: wide ? 0.78 : 0.8 });
  const buf = Buffer.from(r.url.split(',')[1], 'base64'), name = f.replace('.png', '.webp');
  fs.writeFileSync(path.join(out, name), buf); console.log(name.padEnd(28), `${r.w}x${r.h} -> ${r.ow}x${r.oh}`, (buf.length / 1024).toFixed(0) + ' KB');
}
await b.close();
