import type { Marker, PlayerState, World } from '../core/contract';
import { path2d } from './icons';

export const TILE_PX = 64;
const BASE_M = 4; // metres per pixel at lod 0
export const lodMpp = (lod: number) => BASE_M * 2 ** lod;
export const lodSize = (lod: number) => TILE_PX * lodMpp(lod);
const MAX_LOD = 7;
/** smallest lod whose pixels cover at least `k` x a screen pixel's worth of metres */
export function pickLod(mppScreen: number, k: number) { for (let l = 0; l < MAX_LOD; l++) if (lodMpp(l) >= mppScreen * k) return l; return MAX_LOD; }

interface Tile { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D; key: number; used: number; fine: boolean }
interface Want { lod: number; tx: number; tz: number; d: number; fine: boolean }
const COARSE_PX = 16;

/** Square map tiles painted from world.mapColor into small canvases, in a recycled cache.
 *  A tile is first painted as a cheap 16x16 stand-in (256 samples, about 1 ms) and drawn at once, then refined to 64x64 a few rows per frame. */
export class TileCache {
  private tiles = new Map<number, Tile>();
  private want: Want[] = [];
  private nWant = 0;
  private img = new ImageData(TILE_PX, TILE_PX);
  private px = new Uint32Array(this.img.data.buffer);
  private cimg = new ImageData(COARSE_PX, COARSE_PX);
  private cpx = new Uint32Array(this.cimg.data.buffer);
  private cc = (() => { const c = document.createElement('canvas'); c.width = c.height = COARSE_PX; return c; })();
  private cctx = this.cc.getContext('2d')!;
  frame = 1;
  painted = 0;
  constructor(private world: World, private max = 360) {}
  private key(l: number, tx: number, tz: number) { return ((tz + 1048576) * 2097152 + (tx + 1048576)) * 8 + l; }
  /** the tile if anything is painted (coarse or fine), else null; unfinished tiles are queued */
  get(l: number, tx: number, tz: number, cx: number, cz: number): HTMLCanvasElement | null {
    const t = this.tiles.get(this.key(l, tx, tz));
    if (t) { t.used = this.frame; if (t.fine) return t.c; }
    const s = lodSize(l), dx = (tx + 0.5) * s - cx, dz = (tz + 0.5) * s - cz;
    let w = this.want[this.nWant]; if (!w) w = this.want[this.nWant] = { lod: 0, tx: 0, tz: 0, d: 0, fine: false };
    w.lod = l; w.tx = tx; w.tz = tz; w.d = dx * dx + dz * dz; w.fine = !!t; this.nWant++;
    return t ? t.c : null;
  }
  /** call once per frame after drawing. Paints stand-ins for tiles that have nothing (nearest first) for up to `coarseMs`, then refines tiles for up to `fineMs` more. Work is sliced every 16 samples, so a frame overshoots by well under a millisecond. */
  pump(coarseMs: number, fineMs: number) {
    const t0 = performance.now();
    while (this.nWant > 0 || this.job) {
      if (!this.job) {
        let bi = -1; for (let i = 0; i < this.nWant; i++) if (!this.want[i].fine && (bi < 0 || this.want[i].d < this.want[bi].d)) bi = i;
        if (bi >= 0) { const w = this.want[bi]; this.want[bi] = this.want[--this.nWant]; this.want[this.nWant] = w; this.startCoarse(w.lod, w.tx, w.tz); }
        else break;
      }
      if (this.job && !this.run(this.job, t0 + coarseMs)) return this.endPump();
    }
    if (!this.fjob) {
      let bi = -1; for (let i = 0; i < this.nWant; i++) if (this.want[i].fine && (bi < 0 || this.want[i].d < this.want[bi].d)) bi = i;
      if (bi >= 0) { const w = this.want[bi]; const t = this.tiles.get(this.key(w.lod, w.tx, w.tz)); if (t && !t.fine) this.fjob = { t, k: t.key, n: TILE_PX, m: lodMpp(w.lod), x0: w.tx * lodSize(w.lod), z0: w.tz * lodSize(w.lod), idx: 0 }; }
    }
    if (this.fjob) this.run(this.fjob, performance.now() + fineMs);
    this.endPump();
  }
  private endPump() { this.nWant = 0; this.frame++; }
  private take(): Tile | null {
    if (this.tiles.size < this.max) {
      const c = document.createElement('canvas'); c.width = c.height = TILE_PX; const ctx = c.getContext('2d')!; ctx.imageSmoothingEnabled = false;
      return { c, ctx, key: -1, used: 0, fine: false };
    }
    let old: Tile | null = null;
    for (const t of this.tiles.values()) if (t.used < this.frame - 1 && (!old || t.used < old.used)) old = t;
    if (old) { this.tiles.delete(old.key); if (this.job && this.job.t === old) this.job = null; if (this.fjob && this.fjob.t === old) this.fjob = null; }
    return old;
  }
  private fjob: { t: Tile; k: number; n: number; m: number; x0: number; z0: number; idx: number } | null = null;
  private job: { t: Tile; k: number; n: number; m: number; x0: number; z0: number; idx: number } | null = null;
  private startCoarse(l: number, tx: number, tz: number) {
    const k = this.key(l, tx, tz); if (this.tiles.has(k)) return;
    const t = this.take(); if (!t) return;
    t.key = k; t.fine = false; t.used = this.frame;
    this.job = { t, k, n: COARSE_PX, m: lodMpp(l) * (TILE_PX / COARSE_PX), x0: tx * lodSize(l), z0: tz * lodSize(l), idx: 0 };
  }
  /** paint samples of the current job until `until` (ms timestamp); true when the job finished */
  private run(jb: NonNullable<TileCache['job']>, until: number): boolean {
    const n = jb.n, total = n * n, px = n === COARSE_PX ? this.cpx : this.px, wd = this.world, pad = jb.m * 0.5; // roads are drawn at least a pixel wide
    const { m, x0, z0 } = jb;
    while (jb.idx < total) {
      const end = Math.min(total, jb.idx + 16);
      for (let k = jb.idx; k < end; k++) {
        const j = (k / n) | 0, i = k - j * n, c = wd.mapColor(x0 + (i + 0.5) * m, z0 + (j + 0.5) * m, pad);
        px[k] = 0xff000000 | ((c & 255) << 16) | (c & 0xff00) | ((c >> 16) & 255);
      }
      jb.idx = end;
      if (jb.idx < total && performance.now() >= until) return false;
    }
    const t = jb.t;
    if (n === COARSE_PX) { this.cctx.putImageData(this.cimg, 0, 0); t.ctx.imageSmoothingEnabled = false; t.ctx.drawImage(this.cc, 0, 0, TILE_PX, TILE_PX); t.used = this.frame; this.tiles.set(jb.k, t); }
    else { t.ctx.putImageData(this.img, 0, 0); t.fine = true; this.painted++; }
    if (jb === this.job) this.job = null; else this.fjob = null; return true;
  }
  /** draw all tiles of `lod` covering the world rect, in a context whose transform already maps world metres to the screen. */
  draw(ctx: CanvasRenderingContext2D, lod: number, minX: number, minZ: number, maxX: number, maxZ: number, cx: number, cz: number, maxR = Infinity) {
    const s = lodSize(lod), m = lodMpp(lod), half = s * 0.7072;
    const a = Math.floor(minX / s), b = Math.floor(maxX / s), c = Math.floor(minZ / s), d = Math.floor(maxZ / s);
    for (let tz = c; tz <= d; tz++) for (let tx = a; tx <= b; tx++) {
      if (maxR < Infinity) { const dx = (tx + 0.5) * s - cx, dz = (tz + 0.5) * s - cz; if (dx * dx + dz * dz > (maxR + half) * (maxR + half)) continue; }
      const img = this.get(lod, tx, tz, cx, cz);
      if (img) ctx.drawImage(img, tx * s, tz * s, s + m, s + m);
    }
  }
}

const HOT = '#ff6a2a', INK = '#fff6ea', DONE = '#8fe0c4';
const MONO = 'ui-monospace,Consolas,monospace';

export interface MapMarker { m: Marker; found: boolean }
/** Draw one marker glyph centred at (x, y), `s` = half size in px. */
export function drawMarker(ctx: CanvasRenderingContext2D, mm: MapMarker, x: number, y: number, s: number, pulse: number, pinned = false) {
  const { m, found } = mm;
  ctx.save(); ctx.translate(x, y);
  const glyph = (name: string, r: number, fill: string, stroke: string) => {
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.2832); ctx.fillStyle = fill; ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(26,12,4,.7)'; ctx.stroke();
    if (r < 5) return;
    ctx.scale(r * 1.3 / 24, r * 1.3 / 24); ctx.translate(-12, -12); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = stroke; ctx.stroke(path2d(name));
  };
  if (m.kind === 'offer') {
    if (!pinned) { ctx.beginPath(); ctx.arc(0, 0, s + 3 + pulse * 3, 0, 6.2832); ctx.strokeStyle = `rgba(255,106,42,${0.5 - pulse * 0.4})`; ctx.lineWidth = 1.5; ctx.stroke(); }
    glyph(String(m.icon ?? 'delivery'), pinned ? s * 0.8 : s, HOT, '#1a0c04');
  } else if (m.kind === 'next') {
    ctx.beginPath(); ctx.arc(0, 0, s * 0.62 + pulse * 2, 0, 6.2832); ctx.fillStyle = HOT; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
  } else if (m.kind === 'checkpoint') {
    ctx.beginPath(); ctx.arc(0, 0, s * 0.45, 0, 6.2832); ctx.lineWidth = 2; ctx.strokeStyle = DONE; ctx.stroke();
  } else if (m.kind === 'goal') {
    glyph('race', s, DONE, '#10261e');
  } else if (m.kind === 'shop') {
    glyph('gear', s * 0.85, '#ff3a8a', '#1a0c04');
  } else if (m.kind === 'jump') {
    glyph('stunt', s * 0.85, '#ffc21a', '#1a0c04');
  } else if (found) {
    glyph(String(m.icon ?? 'landmark'), s * 0.82, 'rgba(26,18,12,.85)', INK);
  } else {
    ctx.beginPath(); ctx.arc(0, 0, s * 0.5, 0, 6.2832); ctx.fillStyle = 'rgba(26,18,12,.7)'; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,246,234,.6)'; ctx.stroke();
    ctx.fillStyle = INK; ctx.font = `600 ${Math.round(s * 0.8)}px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', 0, 0.5);
  }
  ctx.restore();
}

export function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, s: number) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.72, s * 0.8); ctx.lineTo(0, s * 0.4); ctx.lineTo(-s * 0.72, s * 0.8); ctx.closePath();
  ctx.fillStyle = INK; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = HOT; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore();
}

const isTop = (k: string) => k === 'offer' || k === 'next' || k === 'goal' || k === 'checkpoint';

/** Round, heading-up minimap on a canvas. */
/** A GPS route on a map: a polyline x, z, ... in the world, and its colour. */
export interface MapRoute { pts: number[]; color: string }
/** the colours: the way to the mission's next point, and to the player's waypoint */
export const ROUTE_MISSION = '#ffb020', ROUTE_WAYPOINT = '#b45cff';
/** where along a route the vehicle is: the index of the first point still ahead (the polyline is drawn from the vehicle on) */
export function routeAhead(pts: number[], x: number, z: number) {
  let best = 0, bd = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0, d = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
    if (d < bd) { bd = d; best = i + 2; }
  }
  return { i: best, d: Math.sqrt(bd) };
}
/** draw a route from the vehicle on, through `proj` (world to screen, into out[0], out[1]): a dark edge under a bright line */
function drawRoute(ctx: CanvasRenderingContext2D, r: MapRoute, px: number, pz: number, proj: (x: number, z: number, out: number[]) => void, w: number) {
  const out = [0, 0], { i } = routeAhead(r.pts, px, pz);
  ctx.beginPath(); proj(px, pz, out); ctx.moveTo(out[0], out[1]);
  for (let k = i; k + 1 < r.pts.length; k += 2) { proj(r.pts[k], r.pts[k + 1], out); ctx.lineTo(out[0], out[1]); }
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.lineWidth = w + 3; ctx.strokeStyle = 'rgba(20,12,8,.75)'; ctx.stroke();
  ctx.lineWidth = w; ctx.strokeStyle = r.color; ctx.stroke();
}
/** the player's waypoint: a violet pin */
function drawPin(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y - s * 1.6, s, Math.PI * 0.8, Math.PI * 2.2); ctx.closePath();
  ctx.fillStyle = '#b45cff'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,246,234,.95)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y - s * 1.6, s * 0.38, 0, 6.2832); ctx.fillStyle = 'rgba(255,246,234,.95)'; ctx.fill();
}

export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private css = 200; private dpr = 1;
  scale = 3; // metres per screen px (smoothed)
  private t = 0;
  private q = [0, 0];
  constructor(private cv: HTMLCanvasElement, private cache: TileCache) { this.ctx = cv.getContext('2d')!; }
  resize() {
    const r = this.cv.getBoundingClientRect(); const css = Math.round(r.width || this.cv.clientWidth || 200); const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const px = Math.round(css * dpr);
    if (css === this.css && dpr === this.dpr && this.cv.width === px) return;
    this.css = css; this.dpr = dpr; this.cv.width = this.cv.height = px;
  }
  draw(dt: number, p: PlayerState, markers: MapMarker[], reduced: boolean, police?: ReadonlyArray<{ x: number; z: number; kind: string }>, routes: MapRoute[] = [], pin: { x: number; z: number } | null = null, rivals?: ReadonlyArray<{ x: number; z: number }>) {
    const ctx = this.ctx, S = this.css, R = S / 2, dpr = this.dpr, q = this.q;
    // zoom out with speed, further in the air
    const target = 2.6 + Math.min(Math.abs(p.speed), 90) * 0.045 + (p.alt > 12 ? Math.min(p.alt, 300) * 0.012 + 1 : 0);
    this.scale += (target - this.scale) * Math.min(1, dt * (reduced ? 20 : 2.2));
    this.t += dt;
    const sc = this.scale, ppm = 1 / sc, lod = pickLod(sc, 0.75), rm = R * sc;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    ctx.save(); ctx.beginPath(); ctx.arc(R, R, R - 1, 0, 6.2832); ctx.clip();
    ctx.fillStyle = '#241912'; ctx.fillRect(0, 0, S, S);
    ctx.save(); ctx.translate(R, R); ctx.rotate(p.yaw); ctx.scale(-ppm, -ppm); ctx.translate(-p.x, -p.z);
    ctx.imageSmoothingEnabled = true;
    this.cache.draw(ctx, lod, p.x - rm, p.z - rm, p.x + rm, p.z + rm, p.x, p.z, rm * 1.02);
    ctx.restore();
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), pulse = reduced ? 0 : (this.t % 1.4) / 1.4;
    const proj = (wx: number, wz: number) => { const a = -(wx - p.x) * ppm, b = -(wz - p.z) * ppm; q[0] = a * cy - b * sy; q[1] = a * sy + b * cy; };
    // the GPS routes, from the vehicle on; the straight line to the next point only when there is no route to it
    for (const r of routes) drawRoute(ctx, r, p.x, p.z, (wx, wz, out) => { proj(wx, wz); out[0] = R + q[0]; out[1] = R + q[1]; }, 3.2);
    if (pin) { proj(pin.x, pin.z); let x = q[0], y = q[1]; const d = Math.hypot(x, y), lim = R - 12; if (d > lim) { x *= lim / d; y *= lim / d; } drawPin(ctx, R + x, R + y, 5); }
    if (!routes.some(r => r.color === ROUTE_MISSION)) for (const mm of markers) if (mm.m.kind === 'next') {
      proj(mm.m.x, mm.m.z); let x = q[0], y = q[1]; const d = Math.hypot(x, y), lim = R - 6;
      if (d > lim) { x *= lim / d; y *= lim / d; }
      ctx.beginPath(); ctx.moveTo(R, R); ctx.lineTo(R + x, R + y); ctx.setLineDash([5, 4]); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,106,42,.9)'; ctx.stroke(); ctx.setLineDash([]);
    }
    for (let pass = 0; pass < 2; pass++) for (const mm of markers) {
      const top = isTop(mm.m.kind); if (top !== (pass === 1)) continue;
      proj(mm.m.x, mm.m.z); let x = q[0], y = q[1]; const d = Math.hypot(x, y); let pinned = false;
      if (d > R - 9) { if (!top) continue; const lim = R - 9; x *= lim / d; y *= lim / d; pinned = true; }
      drawMarker(ctx, mm, R + x, R + y, S < 170 ? 7 : 8.5, pulse, pinned);
    }
    // the police in the chase: dots that flash red and blue, held on the rim when further off
    if (police) for (let i = 0; i < police.length; i++) {
      const u = police[i]; proj(u.x, u.z); let x = q[0], y = q[1]; const d = Math.hypot(x, y), lim = R - 7;
      if (d > lim) { x *= lim / d; y *= lim / d; }
      const red = reduced ? i % 2 === 0 : ((this.t * 4 + i) | 0) % 2 === 0;
      ctx.beginPath(); ctx.arc(R + x, R + y, u.kind === 'heli' ? 5.5 : 4.5, 0, 6.2832); ctx.fillStyle = red ? '#ff3b30' : '#3b6bff'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,246,234,.9)'; ctx.stroke();
    }
    // the rivals in a race: yellow dots, held on the rim when further off
    if (rivals) for (const u of rivals) { proj(u.x, u.z); let x = q[0], y = q[1]; const d = Math.hypot(x, y), lim = R - 7; if (d > lim) { x *= lim / d; y *= lim / d; } ctx.beginPath(); ctx.arc(R + x, R + y, 4.5, 0, 6.2832); ctx.fillStyle = '#ffc21a'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(26,12,4,.85)'; ctx.stroke(); }
    drawArrow(ctx, R, R, 0, S < 170 ? 8 : 10);
    ctx.restore();
    // north tick on the rim
    ctx.save(); ctx.translate(R, R); ctx.rotate(p.yaw);
    ctx.fillStyle = HOT; ctx.beginPath(); ctx.moveTo(0, -R + 1); ctx.lineTo(-4.5, -R + 11); ctx.lineTo(4.5, -R + 11); ctx.closePath(); ctx.fill();
    ctx.fillStyle = INK; ctx.font = `600 9px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', 0, -R + 21);
    ctx.strokeStyle = 'rgba(255,246,234,.5)'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { ctx.rotate(Math.PI / 2); ctx.beginPath(); ctx.moveTo(0, -R + 1); ctx.lineTo(0, -R + 6); ctx.stroke(); }
    ctx.restore();
    this.cache.pump(1.5, 0.7);
  }
}

function niceStep(v: number) { const e = 10 ** Math.floor(Math.log10(v)), f = v / e; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e; }

/** Full-screen north-up map. World to screen: sx = W/2 - (x - cx)/scale, sy = H/2 - (z - cz)/scale (north is +z, so east is -x). */
export class BigMap {
  private ctx: CanvasRenderingContext2D;
  W = 1; H = 1; dpr = 1;
  cx = 0; cz = 0; scale = 6;
  private t = 0;
  private q = [0, 0];
  constructor(readonly cv: HTMLCanvasElement, private cache: TileCache) { this.ctx = cv.getContext('2d')!; }
  resize() {
    const r = this.cv.getBoundingClientRect(); this.W = Math.max(1, Math.round(r.width)); this.H = Math.max(1, Math.round(r.height)); this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cv.width = Math.round(this.W * this.dpr); this.cv.height = Math.round(this.H * this.dpr);
  }
  toScreen(wx: number, wz: number, out: number[]) { out[0] = this.W / 2 - (wx - this.cx) / this.scale; out[1] = this.H / 2 - (wz - this.cz) / this.scale; }
  toWorld(sx: number, sy: number, out: number[]) { out[0] = this.cx - (sx - this.W / 2) * this.scale; out[1] = this.cz - (sy - this.H / 2) * this.scale; }
  zoomAt(sx: number, sy: number, f: number) {
    const w = [0, 0]; this.toWorld(sx, sy, w);
    this.scale = Math.min(160, Math.max(1.5, this.scale * f));
    this.cx = w[0] + (sx - this.W / 2) * this.scale; this.cz = w[1] + (sy - this.H / 2) * this.scale;
  }
  draw(dt: number, p: PlayerState, markers: MapMarker[], label: (m: MapMarker) => string | null, reduced: boolean, selected: string | null, routes: MapRoute[] = [], pin: { x: number; z: number } | null = null) {
    const ctx = this.ctx, W = this.W, H = this.H, q = this.q; this.t += dt;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#241912'; ctx.fillRect(0, 0, W, H);
    const sc = this.scale, lod = pickLod(sc, 2.2);
    const wx0 = this.cx - (W / 2) * sc, wx1 = this.cx + (W / 2) * sc, wz0 = this.cz - (H / 2) * sc, wz1 = this.cz + (H / 2) * sc;
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(-1 / sc, -1 / sc); ctx.translate(-this.cx, -this.cz);
    ctx.imageSmoothingEnabled = true;
    this.cache.draw(ctx, lod, wx0, wz0, wx1, wz1, this.cx, this.cz);
    ctx.restore();
    const step = niceStep(sc * 160); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,246,234,.07)'; ctx.beginPath();
    for (let x = Math.ceil(wx0 / step) * step; x <= wx1; x += step) { const sx = Math.round(W / 2 - (x - this.cx) / sc) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, H); }
    for (let z = Math.ceil(wz0 / step) * step; z <= wz1; z += step) { const sy = Math.round(H / 2 - (z - this.cz) / sc) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(W, sy); }
    ctx.stroke();
    const pulse = reduced ? 0 : (this.t % 1.4) / 1.4;
    this.toScreen(p.x, p.z, q); const px = q[0], py = q[1];
    for (const r of routes) drawRoute(ctx, r, p.x, p.z, (wx, wz, out) => this.toScreen(wx, wz, out), 4);
    if (pin) { this.toScreen(pin.x, pin.z, q); drawPin(ctx, q[0], q[1], 7); this.toScreen(p.x, p.z, q); }
    if (!routes.some(r => r.color === ROUTE_MISSION)) for (const mm of markers) if (mm.m.kind === 'next') { this.toScreen(mm.m.x, mm.m.z, q); ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(q[0], q[1]); ctx.setLineDash([6, 5]); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,106,42,.9)'; ctx.stroke(); ctx.setLineDash([]); }
    ctx.font = `600 10px ${MONO}`; ctx.textBaseline = 'middle';
    const cand: { text: string; x: number; y: number; pr: number }[] = [];
    for (let pass = 0; pass < 2; pass++) for (const mm of markers) {
      const top = isTop(mm.m.kind); if (top !== (pass === 1)) continue;
      this.toScreen(mm.m.x, mm.m.z, q); if (q[0] < -30 || q[1] < -30 || q[0] > W + 30 || q[1] > H + 30) continue;
      if (selected === mm.m.id) { ctx.beginPath(); ctx.arc(q[0], q[1], 17, 0, 6.2832); ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.stroke(); }
      drawMarker(ctx, mm, q[0], q[1], 11, pulse);
      const text = label(mm);
      if (text) cand.push({ text: text.length > 24 ? text.slice(0, 23) + '…' : text, x: q[0], y: q[1], pr: (selected === mm.m.id ? 0 : mm.m.kind === 'place' ? 1 : 2) });
    }
    cand.sort((a, b) => a.pr - b.pr);
    const placed: number[] = []; ctx.textAlign = 'left';
    for (const c of cand) {
      const w = ctx.measureText(c.text).width + 8, x0 = c.x + 11, y0 = c.y - 8; let hit = false;
      for (let i = 0; i < placed.length; i += 4) if (x0 < placed[i + 2] && x0 + w > placed[i] && y0 < placed[i + 3] && y0 + 16 > placed[i + 1]) { hit = true; break; }
      if (hit) continue;
      placed.push(x0 - 2, y0 - 2, x0 + w + 2, y0 + 18);
      ctx.fillStyle = 'rgba(22,14,9,.72)'; ctx.fillRect(x0, y0, w, 16); ctx.fillStyle = INK; ctx.fillText(c.text, x0 + 4, c.y + 0.5);
    }
    drawArrow(ctx, px, py, -p.yaw, 11);
    const bar = niceStep(sc * 120), bw = bar / sc;
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(20, H - 22); ctx.lineTo(20 + bw, H - 22); ctx.moveTo(20, H - 27); ctx.lineTo(20, H - 17); ctx.moveTo(20 + bw, H - 27); ctx.lineTo(20 + bw, H - 17); ctx.stroke();
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText(bar >= 1000 ? (bar / 1000) + ' KM' : bar + ' M', 20, H - 36);
    this.cache.pump(8, 8);
  }
}
