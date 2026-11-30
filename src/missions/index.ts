// Missions: endless deterministic offers, checkpoints, results, discovery, and the beacons/gates/rings that show them.
// No DOM. Talks to the world only through the World interface, to the save through Store.
import * as THREE from 'three/webgpu';
import type { ActiveMission, CargoKind, Contact, Form, GameEvent, Journal, Marker, Mission, MissionKind, MissionStory, Missions, Place, PlaceKind, PlayerState, RadioLine, Store, World } from '../core/contract';
import type { StoreImpl } from './store';
import { cargoFor, contactFor, fareFor, fill, memoryLine, paxLine, peopleAt, pickH, pitchFor, radioLine, reputationLine, shortName, strandedFor, trustLabel } from './people';
import type { CargoDef, Ctx, Moment, Person, PMoment } from './people';
import { chainAt, chainDef, storyOf } from './story';
import type { Alt, ChainDef } from './story';
import { CargoRun, CargoView } from './cargo';
import type { CargoEvt } from './cargo';
export { createStore, xpForLevel, levelFromXp, SAVE_KEY } from './store';

// ------------------------------------------------------------------------------------------------ tuning
const CRUISE: Record<Form, number> = { car: 55, bike: 60, boat: 45, jet: 105 };
const SLACK = [2.6, 2.0, 1.6, 1.35, 1.18];            // time limit = par * slack, tier 1..5
const ROAD_FORMS: Form[] = ['car', 'bike'];
const COLORS: Record<MissionKind, number> = {
  delivery: 0xffb02e, race: 0xff4d6d, 'time-trial': 0xc77dff, 'air-rings': 0x4dd2ff,
  'boat-slalom': 0x2ee6a6, explore: 0x9be15d, stunt: 0xff6ad5, multi: 0xf4f1de, rescue: 0xff7a59, survey: 0xe9e2d0, taxi: 0xf5c518,
};
const C_LAMP = 0xffb84a, C_STORY = 0xffd23f;
const C_NEXT = 0x39ff9c, C_CHECK = 0x6fd3ff, C_GOAL = 0xffd23f, C_PLACE = 0xffd24a, C_PLACE_SEEN = 0x8d99a6;
const OFFER_TARGET = 8, OFFER_KEEP = 3200, OFFER_FIND = 2500, REGEN_MOVE = 250, MAX_PER_KIND = 2;
const GROUND_R = 12, AIR_R = 60, RESULT_SECS = 4, WRONG_FORM_SECS = 6, COOLDOWN = 900;

// ------------------------------------------------------------------------------------------------ helpers
function h32(a: number, b: number, c = 0, d = 0): number {
  let h = Math.imul(a | 0, 0x9E3779B1) ^ Math.imul(b | 0, 0x85EBCA6B) ^ Math.imul(c | 0, 0xC2B2AE35) ^ Math.imul(d | 0, 0x27D4EB2F);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15; return h >>> 0;
}
function strHash(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
function mulberry(a: number): () => number { return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (((t ^ (t >>> 14)) >>> 0) / 4294967296); }; }
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const r5 = (v: number) => Math.round(v / 5) * 5;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const km = (m: number) => (m < 1000 ? `${r5(m)} m` : `${(m / 1000).toFixed(1)} km`);
function pname(p: Place): string {
  const n = p.name;
  if (p.kind === 'dock') return /dock|pier|harbou?r|quay|wharf|port|landing/i.test(n) ? n : n + ' Dock';
  if (p.kind === 'airstrip') return /air|strip|field|runway/i.test(n) ? n : n + ' Airstrip';
  if (p.kind === 'peak') return /mount|mt\b|peak|ridge|fell|pike|crag|tor\b/i.test(n) ? n : 'Mount ' + n;
  return n;
}
const short = (p: Place) => p.name.replace(/\s+(Dock|Airstrip|Pier|Harbou?r)$/i, '');

type CPType = 'gate' | 'ring' | 'buoy' | 'point' | 'zone';
interface CP { type: CPType; x: number; z: number; y: number; r: number; air: boolean; yaw: number; hw: number; forms: Form[] | null; label: string; /** dense road points leading here (tests only) */ via?: Pt[];
  /** stop here (speed under 4 m/s, inside r) for this many seconds */ stop?: number; /** someone is picked up here */ pickup?: boolean;
  /** (taxi) the fare gets out here */ dropoff?: boolean;
  /** zone: hold the jet level, over it, for this many seconds */ steady?: number }
interface Stunt { type: 'hold' | 'airtime' | 'altitude' | 'jump'; v: number; t: number }
interface Spec {
  m: Mission; src: string; cps: CP[]; ox: number; oz: number; oy: number; or: number; air: boolean;
  allowed: Form[] | null; stunt: Stunt | null; color: number; segLim: number[]; objective0: string; tale: Tale;
}
/** the story side of a mission: who, from where, what is carried, which storyline step */
interface Tale {
  who: Person; home: { id: string; name: string; full: string; kind: PlaceKind }; key: string; ctx: Ctx;
  cargo?: { kind: CargoKind; label: string; short: string; from: number }; pax?: string;
  chain?: { id: string; def: ChainDef; step: number }; stunt?: string;
}
interface Src { key: string; x: number; z: number; place?: Place; h: number; score: number }
interface StartPt { x: number; z: number; yaw: number; y: number; r: number; air: boolean; place?: Place }
interface Pt { x: number; z: number; yaw: number }

export function createMissions(scene: THREE.Scene, world: World, store: Store): Missions {
  const W = world, WATER = world.WATER;
  const sstore = store as StoreImpl;
  const surf = (x: number, z: number) => Math.max(W.heightAt(x, z), WATER);
  const pnCache = new Map<string, Place[]>();
  /** placesNear with the query snapped to 400 m cells and cached: one real call per cell, the rest filtered here */
  const pn = (x: number, z: number, r: number, kind?: PlaceKind): Place[] => {
    const C = 400, cx = Math.round(x / C), cz = Math.round(z / C), key = cx + ',' + cz + ',' + r + ',' + (kind ?? '');
    let base = pnCache.get(key);
    if (!base) { base = world.placesNear(cx * C, cz * C, r + C * 0.71, kind); if (pnCache.size > 400) pnCache.clear(); pnCache.set(key, base); }
    const out = base.filter(q => Math.hypot(q.x - x, q.z - z) <= r); out.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)); return out;
  };
  // The world works places out lazily (up to ~0.5 ms each, a few ms for a wide first query). Touch the ground ahead in small tiles,
  // a little each frame, so the wide queries made while generating offers only ever hit finished work.
  // world.prepare works places out a step at a time (a cold wide placesNear can take 9-20 ms), so wait on it before querying.
  let warmR = 0, warmX = 0, warmZ = 0;
  function warmFor(x: number, z: number) { warmX = x; warmZ = z; warmR = 3200; }
  function warmStep() { if (warmR && W.prepare(warmX, warmZ, warmR, 0.6)) warmR = 0; }
  function* warmArea(x: number, z: number, r: number): Generator<void, void> { while (!W.prepare(x, z, r, 0.3)) yield; }
  // something tall stands within r (boxes are city buildings; thin posts and trees under 0.5 m across do not count:
  // a gate across a street is not blocked by the lamps on its pavements)
  const blockedAt = (x: number, z: number, r: number): boolean => {
    const g = W.heightAt(x, z);
    for (const c of W.solidsNear(x, z, r + 8)) {
      if (c.top <= g + 2) continue;
      if (c.hx) { if (Math.hypot(Math.max(0, Math.abs(c.x - x) - c.hx), Math.max(0, Math.abs(c.z - z) - c.hz!)) < r) return true; }
      else if (c.r >= 0.5 && Math.hypot(c.x - x, c.z - z) < c.r + r) return true;
    }
    return false;
  };
  /** the highest thing under an air ring's path: buildings too, where the world knows them */
  const skyAt = (x: number, z: number) => (W.topAt ? W.topAt(x, z, 35) : surf(x, z));
  let roadCalls = 0; const nr = (x: number, z: number) => { roadCalls++; return W.nearestRoad(x, z); };
  const listeners: Array<(e: GameEvent) => void> = [];
  const emit = (e: GameEvent) => { for (const cb of listeners) { try { cb(e); } catch (err) { console.error(err); } } };

  let clock = 0;                                   // seconds of play since creation
  const doneAt = new Map<string, number>();         // source key -> clock when completed (memory only)
  const doneCount = new Map<string, number>();      // source key -> times completed (changes what the source offers next)
  const bad = new Set<string>();                    // sources that could not make a mission

  // ============================================================================================== road walking
  /** walk along the road network. With a target it picks the move that gets closest; without, it mostly goes straight. */
  function* walkRoad(x: number, z: number, yaw: number, n: number, step: number, rnd: () => number, turn: number, tx?: number, tz?: number): Generator<void, Pt[]> {
    const out: Pt[] = []; let px = x, pz = z, py = yaw;
    const probe = (a: number, d: number): Pt | null => {
      const h = nr(px + Math.sin(a) * d, pz + Math.cos(a) * d);
      if (h.dist > 14) return null;
      if (Math.hypot(h.x - px, h.z - pz) < d * 0.45) return null;
      let yw = h.yaw; if (Math.cos(yw - a) < 0) yw += Math.PI;
      return { x: h.x, z: h.z, yaw: yw };
    };
    for (let i = 0; i < n; i++) {
      yield;
      let best: Pt | null = null;
      if (tx !== undefined && tz !== undefined) {
        let bs = 1e18;
        for (const o of [0, 1.5708, -1.5708, 0.7854, -0.7854]) for (const f of o === 0 ? [1] : [0.5, 1]) {
          const q = probe(py + o, step * f); if (!q) continue;
          const s = Math.hypot(tx - q.x, tz - q.z) + (o === 0 ? 0 : 6); if (s < bs) { bs = s; best = q; }
        }
        if (Math.hypot(tx - px, tz - pz) < step * 1.2) break;
      } else {
        const t = rnd() < turn, sgn = rnd() < 0.5 ? 1 : -1;
        const order = t ? [sgn * 1.5708, 0, -sgn * 1.5708] : [0, sgn * 1.5708, -sgn * 1.5708];
        for (const o of order) { for (const f of o === 0 ? [1] : [0.35, 0.7, 1]) { best = probe(py + o, step * f); if (best) break; } if (best) break; }
      }
      if (!best) break;
      out.push(best); px = best.x; pz = best.z; py = best.yaw;
    }
    return out;
  }
  const pathLen = (sx: number, sz: number, pts: Pt[]) => { let L = 0, x = sx, z = sz; for (const p of pts) { L += Math.hypot(p.x - x, p.z - z); x = p.x; z = p.z; } return L; };
  const gate = (p: Pt, forms: Form[] | null, label: string, r = 16): CP => ({ type: 'gate', x: p.x, z: p.z, y: surf(p.x, p.z), r, air: false, yaw: p.yaw, hw: 8, forms, label });
  const point = (x: number, z: number, r: number, yaw: number, forms: Form[] | null, label: string): CP => ({ type: 'point', x, z, y: surf(x, z), r, air: false, yaw, hw: r, forms, label });

  /** a road leg from (sx,sz) towards (tx,tz): a few gates and a final point. Falls back to straight line points when the road does not lead there. */
  function* roadLeg(sx: number, sz: number, tx: number, tz: number, forms: Form[] | null, rnd: () => number, dest: string, finalR: number): Generator<void, { cps: CP[]; len: number } | null> {
    const h0 = nr(sx, sz);
    const toT = Math.atan2(tx - sx, tz - sz); let y0 = h0.yaw; if (Math.cos(y0 - toT) < 0) y0 += Math.PI;
    const pts = yield* walkRoad(h0.x, h0.z, y0, 70, 90, rnd, 0, tx, tz);
    const last = pts[pts.length - 1];
    const cps: CP[] = [];
    if (last && Math.hypot(last.x - tx, last.z - tz) < 320) {
      const L = pathLen(h0.x, h0.z, pts), n = clamp(Math.round(L / 500) - 1, 1, 5);
      let acc = 0, k = 1, px = h0.x, pz = h0.z, cur: Pt[] = [];
      for (const p of pts) {
        acc += Math.hypot(p.x - px, p.z - pz); px = p.x; pz = p.z; cur.push(p);
        if (k <= n && acc >= (k * L) / (n + 1)) { const g = gate(p, forms, `Follow the road to ${dest}`); g.via = cur; cur = []; cps.push(g); k++; }
      }
      const fh = nr(tx, tz);
      const fx = fh.dist < 120 ? fh.x : tx, fz = fh.dist < 120 ? fh.z : tz;
      { const f = point(fx, fz, finalR, last.yaw, forms, `Reach ${dest}`); f.via = cur; cps.push(f); }
      return { cps, len: L + Math.hypot(fx - last.x, fz - last.z) };
    }
    return null; // the road does not lead there: no mission rather than a cross-country dash
  }

  /** from a shore point, find a heading with deep water ahead. Returns yaw and how far the deep water goes. */
  function* waterHeading(x: number, z: number, rnd: () => number, need: number): Generator<void, { yaw: number; run: number } | null> {
    const a0 = rnd() * Math.PI * 2; let best: { yaw: number; run: number } | null = null;
    for (let k = 0; k < 24; k++) {
      if (k % 4 === 3) yield;
      const a = a0 + (k * Math.PI * 2) / 24; let run = 0, firstDeep = false;
      for (let d = 30; d <= 1100; d += 30) {
        const dep = W.depthAt(x + Math.sin(a) * d, z + Math.cos(a) * d);
        if (dep > 1.2) { firstDeep = true; run = d; } else if (firstDeep || d > 150) break;
      }
      if (run >= need && (!best || run > best.run)) best = { yaw: a, run };
      if (best && best.run > need * 1.8) break;
    }
    return best;
  }

  // ============================================================================================== generation
  function pickTier(level: number, x: number, z: number, rnd: () => number): number {
    const far = Math.min(1, Math.floor(Math.hypot(x, z) / 8000));
    const j = rnd(); const jit = j < 0.15 ? -1 : j > 0.8 ? 1 : 0;
    return clamp(1 + Math.round(0.4 * (level - 1)) + far + jit, 1, level <= 2 ? 3 : 5);
  }
  const rewardFor = (tier: number, len: number) => ({
    cash: r5((70 + len * 0.045) * (1 + 0.4 * (tier - 1))),
    xp: Math.round((40 + len / 50) * (1 + 0.4 * (tier - 1))),
  });

  interface Gen {
    title: string; brief: string; formField: Form | 'any'; allowed: Form[] | null; cps: CP[];
    legs: Array<{ len: number; cruise: number }>; extra: number; stunt?: Stunt; fixedTime?: number; objective0: string; lenOverride?: number;
    /** words for the story: destination, place list, counts */ ctx?: Partial<Ctx>; /** rescue: who is stranded and why */ stranded?: { name: string; why: string };
  }

  /** nearest shore within 700 m: a point in water 1.5-3 m deep just off the beach, found by walking rays outward */
  function* shoreFrom(x: number, z: number, reach = 700): Generator<void, { x: number; z: number; yaw: number } | null> {
    let best: { x: number; z: number; yaw: number } | null = null, bd = 1e9;
    for (let k = 0; k < 12; k++) { if (k % 2 === 1) yield; const a = (k * Math.PI * 2) / 12;
      let prev = W.depthAt(x, z); if (prev > 0) return null;
      for (let d = 30; d <= reach && d < bd; d += Math.max(20, reach / 35)) { const qx = x + Math.sin(a) * d, qz = z + Math.cos(a) * d, dp = W.depthAt(qx, qz);
        if (dp > 0 && prev <= 0) { for (let e = 0; e < 14; e++) { const fx = qx + Math.sin(a) * e * 6, fz = qz + Math.cos(a) * e * 6; if (W.depthAt(fx, fz) > 2) { if (d < bd) { bd = d; best = { x: fx, z: fz, yaw: a }; } break; } } break; }
        prev = dp; } }
    return best;
  }
  function* startOf(kind: MissionKind, src: Src): Generator<void, { x: number; z: number; yaw: number; y: number; r: number; air: boolean; place?: Place } | null> {
    const r = yield* startOf0(kind, src);
    if (!r || r.air || kind === 'boat-slalom' || (kind === 'rescue' && src.place?.kind === 'dock') || !blockedAt(r.x, r.z, 10)) return r;
    if (kind === 'delivery' || kind === 'race' || kind === 'time-trial' || kind === 'multi' || kind === 'rescue' || kind === 'taxi') return null;
    for (const d of [25, 55]) for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4, x = r.x + Math.sin(a) * d, z = r.z + Math.cos(a) * d; if (W.depthAt(x, z) < -0.3 && slopeAt(x, z) < 0.5 && !blockedAt(x, z, 10)) return { ...r, x, z, y: surf(x, z) }; }
    return null;
  }
  function* startOf0(kind: MissionKind, src: Src): Generator<void, { x: number; z: number; yaw: number; y: number; r: number; air: boolean; place?: Place } | null> {
    const p = src.place;
    const wet = kind === 'boat-slalom' || (kind === 'rescue' && p?.kind === 'dock');
    if (wet && !(p && p.kind === 'dock' && W.depthAt(p.x, p.z) > 1.5)) { const sh = yield* shoreFrom(src.x, src.z); return sh ? { x: sh.x, z: sh.z, yaw: sh.yaw, y: WATER, r: GROUND_R + 6, air: false, place: p } : null; }
    if ((kind === 'air-rings' || kind === 'survey') && p && p.kind === 'peak') return { x: p.x, z: p.z, yaw: p.yaw, y: surf(p.x, p.z) + 75, r: AIR_R, air: true, place: p };
    const roadKind = kind === 'delivery' || kind === 'race' || kind === 'time-trial' || kind === 'multi' || kind === 'taxi' || (kind === 'rescue' && !wet);
    if (roadKind || !p || (p.kind === 'town' && !wet)) {
      const h = nr(src.x, src.z);
      const lim = p ? p.r * 1.3 + 40 : 50;
      if (h.dist <= lim && W.depthAt(h.x, h.z) < 0 && slopeAt(h.x, h.z) < 0.6) return { x: h.x, z: h.z, yaw: h.yaw, y: surf(h.x, h.z), r: GROUND_R, air: false, place: p };
      if (roadKind || !p) return null;
    }
    if (!wet && W.depthAt(p!.x, p!.z) > 0.3) return null;
    return { x: p!.x, z: p!.z, yaw: p!.yaw, y: surf(p!.x, p!.z), r: p!.kind === 'airstrip' ? 25 : GROUND_R, air: false, place: p };
  }
  const slopeAt = (x: number, z: number) => Math.hypot(W.heightAt(x + 3, z) - W.heightAt(x - 3, z), W.heightAt(x, z + 3) - W.heightAt(x, z - 3)) / 6;
  /** lift air rings so every leg between them clears the terrain by 45 m; false when the climb would be too steep */
  function* fixRings(cps: CP[], sx: number, sz: number, sy: number): Generator<void, boolean> {
    let px = sx, pz = sz, py = sy;
    for (const c of cps) {
      if (c.air) {
        const L = Math.hypot(c.x - px, c.z - pz), n = Math.max(2, Math.ceil(L / 30));
        for (let it = 0; it < 30; it++) {
          if (it % 2 === 1) yield;
          let ok = true;
          for (let k = 1; k <= n; k++) { const f = k / n; if (f * L < 220 && py < surf(px, pz) + 80) continue; const g = skyAt(px + (c.x - px) * f, pz + (c.z - pz) * f); if (py + (c.y - py) * f < g + 45) { ok = false; break; } }
          if (ok) break; c.y += 25; if (it === 29) return false;
        }
        if (c.y - py > L * 0.45 + 90) return false;
        yield;
      }
      px = c.x; pz = c.z; py = c.y;
    }
    return true;
  }
  /** a name for open water: the nearest dock, else the nearest town's bay */
  const waterName = (x: number, z: number, pl?: Place): string => {
    if (pl && pl.kind === 'dock') return pname(pl);
    const all = pn(x, z, 3500), d = all.find(q => q.kind === 'dock');
    if (d && Math.hypot(d.x - x, d.z - z) < 1500) return pname(d);
    const t = all.find(q => q.kind === 'town'); return t ? `${short(t)} Bay` : 'the open water';
  };
  const nearestName = (x: number, z: number): { n: string; p?: Place } => { const all = pn(x, z, 3000); const a = all.find(q => q.kind === 'town' || q.kind === 'dock') ?? all[0]; return a ? { n: short(a), p: a } : { n: 'open country' }; };

  function* genDelivery(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const here = sp.place ?? nearestName(sp.x, sp.z).p;
    const want = 600 + tier * 350, towns = pn(sp.x, sp.z, 900 + tier * 700, 'town').filter(t => t !== here && t.id !== here?.id && t.name.split(' ')[0] !== (here ?? { name: '' }).name.split(' ')[0] && Math.hypot(t.x - sp.x, t.z - sp.z) > 600);
    if (!towns.length) return null;
    towns.sort((a, b) => Math.abs(Math.hypot(a.x - sp.x, a.z - sp.z) - want) - Math.abs(Math.hypot(b.x - sp.x, b.z - sp.z) - want));
    const dest = towns[Math.floor(rnd() * Math.min(3, towns.length))];
    const A = here ? short(here) : nearestName(sp.x, sp.z).n, B = pname(dest);
    const leg = yield* roadLeg(sp.x, sp.z, dest.x, dest.z, ROAD_FORMS, rnd, B, 20); if (!leg) return null;
    const fin = leg.cps[leg.cps.length - 1]; if (nr(fin.x, fin.z).dist > 45 || W.depthAt(fin.x, fin.z) > 0 || slopeAt(fin.x, fin.z) > 0.7) return null;
    const t = [`Parcel run: ${A} to ${B}`, `Courier job: ${A} to ${B}`, `Freight dash: ${A} to ${B}`][Math.floor(rnd() * 3)];
    return {
      title: t, formField: 'any', allowed: ROAD_FORMS, cps: leg.cps, legs: [{ len: leg.len, cruise: 44 }], extra: 6, objective0: `Deliver to ${B}`,
      brief: `By road to ${B}, ${km(leg.len)}. Car or bike.`, ctx: { dest: B },
    };
  }
  function* genRace(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const n = clamp(6 + Math.floor(tier * 0.8) + Math.floor(rnd() * 3), 6, 12), step = 130 + rnd() * 60;
    const pts = yield* walkRoad(sp.x, sp.z, sp.yaw + (rnd() < 0.5 ? 0 : Math.PI), n, step, rnd, 0.22);
    if (pts.length < 6) return null;
    const cps = pts.map((p, i) => gate(p, ROAD_FORMS, `Gate ${i + 1} of ${pts.length}`, 18));
    const A = nearestName(sp.x, sp.z).n, L = pathLen(sp.x, sp.z, pts);
    const t = [`Road race: ${A}`, `${A} street circuit`, `Gate run: ${A}`][Math.floor(rnd() * 3)];
    return { title: t, formField: 'any', allowed: ROAD_FORMS, cps, legs: [{ len: L, cruise: 55 }], extra: 6, objective0: 'Take the first gate',
      brief: `${pts.length} gates in order, ${km(L)}. Car or bike.`, ctx: { n: pts.length } };
  }
  function* genTrial(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const len = 600 + tier * 120 + rnd() * 300, n = Math.max(4, Math.round(len / 110));
    const pts = yield* walkRoad(sp.x, sp.z, sp.yaw + (rnd() < 0.5 ? 0 : Math.PI), n, 110, rnd, 0.04);
    if (pts.length < 4) return null;
    const L = pathLen(sp.x, sp.z, pts), A = nearestName(sp.x, sp.z).n;
    const cps = [gate(pts[Math.floor(pts.length / 2)], ROAD_FORMS, 'Keep going, halfway gate', 18), gate(pts[pts.length - 1], ROAD_FORMS, 'Cross the finish line', 20)];
    return { title: [`Sprint: ${A}`, `Time trial: ${A} road`][Math.floor(rnd() * 2)], formField: 'any', allowed: ROAD_FORMS, cps, legs: [{ len: L, cruise: 58 }], extra: 4, objective0: 'Sprint to the halfway gate',
      brief: `One road, ${km(L)}, flat out.` };
  }
  function* genAir(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const cps: CP[] = []; let cx = sp.x, cz = sp.z, total = 0, name = '';
    const ring = (x: number, z: number, y: number, yaw: number, label: string): CP => ({ type: 'ring', x, z, y, r: 80, air: true, yaw, hw: 56, forms: ['jet'], label });
    const clear = (x: number, z: number, add: number) => skyAt(x, z) + add;
    if (!sp.air) { // from a runway: one ring just after take-off
      const yw = sp.yaw + (rnd() < 0.5 ? 0 : Math.PI), x = sp.x + Math.sin(yw) * 380, z = sp.z + Math.cos(yw) * 380;
      cps.push(ring(x, z, clear(x, z, 70), yw, 'Take off and fly through the first ring')); cx = x; cz = z; total += 380;
    }
    const rad = 2300 + tier * 750;
    const near = [...pn(sp.x, sp.z, rad, 'peak'), ...pn(sp.x, sp.z, rad, 'landmark'), ...pn(sp.x, sp.z, rad, 'airstrip')]
      .filter(p => p.id !== sp.place?.id && Math.hypot(p.x - sp.x, p.z - sp.z) > 500);
    const want = 1 + Math.min(2, Math.floor(tier / 2) + (rnd() < 0.4 ? 1 : 0)), targets: Place[] = [];
    near.sort((a, b) => h32(a.x | 0, a.z | 0, 7) - h32(b.x | 0, b.z | 0, 7));
    for (const p of near) { if (targets.length >= want) break; targets.push(p); }
    // order targets by nearest neighbour
    const ord: Place[] = []; let ox = cx, oz = cz; while (targets.length) { let bi = 0, bd = 1e18; targets.forEach((p, i) => { const d = Math.hypot(p.x - ox, p.z - oz); if (d < bd) { bd = d; bi = i; } }); const p = targets.splice(bi, 1)[0]; ord.push(p); ox = p.x; oz = p.z; }
    if (!ord.length) { // open sky: a gentle curve
      let yw = rnd() * 6.283; const n = 4 + Math.floor(tier / 2);
      for (let i = 0; i < n; i++) { yw += (rnd() - 0.5) * 0.7; const x = cx + Math.sin(yw) * 480, z = cz + Math.cos(yw) * 480; cps.push(ring(x, z, clear(x, z, 70 + rnd() * 60), yw, 'Fly through the next ring')); total += 480; cx = x; cz = z; }
      name = nearestName(sp.x, sp.z).n;
    } else {
      for (const p of ord) {
        const L = Math.hypot(p.x - cx, p.z - cz), n = clamp(Math.round(L / 480), 1, 3), yw = Math.atan2(p.x - cx, p.z - cz);
        for (let i = 1; i <= n; i++) {
          const f = i / n, x = cx + (p.x - cx) * f, z = cz + (p.z - cz) * f;
          const y = i === n ? clear(x, z, p.kind === 'peak' ? 85 : 70 + rnd() * 25) : clear(x, z, 80 + rnd() * 50);
          cps.push(ring(x, z, y, yw, i === n ? `Fly through the ring over ${pname(p)}` : 'Fly through the next ring'));
        }
        total += L; cx = p.x; cz = p.z;
      }
      const lastPeak = [...ord].reverse().find(p => p.kind === 'peak') ?? ord[ord.length - 1];
      name = pname(lastPeak);
    }
    if (cps.length < 3 || !(yield* fixRings(cps, sp.x, sp.z, sp.air ? sp.y : surf(sp.x, sp.z)))) return null;
    const n = cps.length;
    const title = n <= 8 && ord.length <= 1 ? `${WORDS[n] ?? n} rings over ${name}` : `Ring circuit: ${ord.length ? ord.map(short).join(' to ') : name}`;
    return { title, formField: 'jet', allowed: ['jet'], cps, legs: [{ len: total, cruise: 105 }], extra: sp.air ? 8 : 25, objective0: cps[0].label,
      brief: `${n} rings by jet, ${km(total)}${sp.air ? ', from high over the peak' : ', from the runway'}.`, ctx: { dest: name, n } };
  }
  function* genSlalom(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const spacing = 75; let n = clamp(6 + tier + Math.floor(rnd() * 2), 6, 10);
    let hd: { yaw: number; run: number } | null = null;
    for (; n >= 5 && !hd; n--) hd = yield* waterHeading(sp.x, sp.z, rnd, 90 + n * spacing); n++;
    if (!hd) return null;
    const cps: CP[] = []; const wig = 8 + tier * 5, ph = rnd() * 6.28;
    for (let i = 0; i < n; i++) {
      const d = 70 + i * spacing, lat = Math.sin(ph + i * 0.9) * wig;
      const bx = sp.x + Math.sin(hd.yaw) * d + Math.cos(hd.yaw) * lat, bz = sp.z + Math.cos(hd.yaw) * d - Math.sin(hd.yaw) * lat;
      const okw = (x: number, z: number) => W.depthAt(x, z) > 1.2;
      const px = Math.cos(hd.yaw) * 9, pz = -Math.sin(hd.yaw) * 9;
      if (!okw(bx, bz) || !okw(bx + px, bz + pz) || !okw(bx - px, bz - pz)) break;
      cps.push({ type: 'buoy', x: bx, z: bz, y: WATER, r: 12, air: false, yaw: hd.yaw, hw: 9, forms: ['boat'], label: `Slalom gate ${i + 1} of ${n}` });
    }
    if (cps.length < 4) return null;
    const dock = waterName(sp.x, sp.z, sp.place);
    const L = 70 + (cps.length - 1) * spacing;
    cps.forEach((c, i) => { c.label = `Slalom gate ${i + 1} of ${cps.length}`; });
    return { title: `${[`Buoy run: ${dock}`, `Slalom off ${dock}`, `${dock} slalom`][Math.floor(rnd() * 3)]}, ${cps.length} gates`, formField: 'boat', allowed: ['boat'], cps, legs: [{ len: L * 1.12, cruise: 45 }], extra: 8, objective0: cps[0].label,
      brief: `${cps.length} buoy gates near ${dock}. Boat only.`, ctx: { n: cps.length } };
  }
  /** a point on land at or beside a place that sits in water (a dock): the landward end */
  function landward(pl: Place): { x: number; z: number } | null {
    if (W.depthAt(pl.x, pl.z) < -0.3 && slopeAt(pl.x, pl.z) < 0.7) return { x: pl.x, z: pl.z };
    for (let d = 20; d <= 280; d += 20) for (let k = 0; k < 16; k++) { const a = (k * Math.PI) / 8, x = pl.x + Math.sin(a) * d, z = pl.z + Math.cos(a) * d; if (W.depthAt(x, z) < -0.6 && slopeAt(x, z) < 0.5) return { x, z }; }
    return null;
  }
  function* genExplore(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const disc = new Set(store.profile.discovered);
    const c = pn(sp.x, sp.z, 1800 + tier * 600).filter(p => !disc.has(p.id) && p.id !== sp.place?.id && Math.hypot(p.x - sp.x, p.z - sp.z) > 350);
    const n = tier >= 3 ? 3 : 2;
    if (c.length < n) return null;
    c.sort((a, b) => h32(a.x | 0, a.z | 0, 3) - h32(b.x | 0, b.z | 0, 3));
    const pick: Place[] = []; { let qx = sp.x, qz = sp.z; for (const q of c) { if (pick.length >= n) break; if (Math.hypot(q.x - qx, q.z - qz) < 2600) { pick.push(q); qx = q.x; qz = q.z; } } }
    if (pick.length < 2) return null;
    const ord: Place[] = []; let ox = sp.x, oz = sp.z;
    while (pick.length) { let bi = 0, bd = 1e18; pick.forEach((p, i) => { const d = Math.hypot(p.x - ox, p.z - oz); if (d < bd) { bd = d; bi = i; } }); const p = pick.splice(bi, 1)[0]; ord.push(p); ox = p.x; oz = p.z; }
    let L = 0; ox = sp.x; oz = sp.z; for (const p of ord) { const d = Math.hypot(p.x - ox, p.z - oz); if (d > 3000) return null; L += d; ox = p.x; oz = p.z; }
    const lps: Array<{ x: number; z: number } | null> = []; for (const q of ord) { lps.push(landward(q)); yield; } if (lps.some(q => !q)) return null;
    const cps = ord.map((p, i) => point(lps[i]!.x, lps[i]!.z, clamp(p.r, 30, 120), p.yaw, null, `Find ${pname(p)}`));
    const nm = ord.map(short), list = nm.length === 2 ? `${nm[0]} and ${nm[1]}` : `${nm[0]}, ${nm[1]} and ${nm[2]}`;
    return { title: `Uncharted: ${list}`, formField: 'any', allowed: null, cps, legs: [{ len: L * 1.2, cruise: 50 }], extra: 15, objective0: cps[0].label,
      brief: `Reach ${ord.length === 2 ? 'both' : 'all three'} in order, any vehicle, any route (${km(L)}).`, ctx: { list } };
  }
  function* genStunt(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const airstrip = sp.place?.kind === 'airstrip';
    const type: Stunt['type'] = airstrip ? 'altitude' : (['hold', 'airtime', 'jump'] as const)[Math.floor(rnd() * 3)];
    const A = sp.place ? short(sp.place) : nearestName(sp.x, sp.z).n;
    if (type === 'altitude') {
      const alt = Math.round((120 + 90 * tier) / 10) * 10;
      return { title: `Climb to ${alt} m`, formField: 'jet', allowed: ['jet'], cps: [], legs: [], extra: 0, stunt: { type, v: alt, t: 0 }, fixedTime: 100 - tier * 6, objective0: `Climb to ${alt} m above the ground`,
        brief: `Take off and climb to ${alt} m above the ground.`, ctx: { alt } };
    }
    if (type === 'hold') {
      const v = Math.round(27 + 3.5 * tier), t = 5 + tier;
      return { title: `Steady hand: ${Math.round(v * 3.6)} km/h for ${t} s`, formField: 'any', allowed: ROAD_FORMS, cps: [], legs: [], extra: 0, stunt: { type, v, t }, fixedTime: 90 - tier * 5, objective0: `Hold ${Math.round(v * 3.6)} km/h for ${t} s`,
        brief: `Hold ${Math.round(v * 3.6)} km/h for ${t} s. Find a long straight.`, ctx: { speed: `${Math.round(v * 3.6)} km/h`, secs: t } };
    }
    if (type === 'airtime') {
      const t = Math.round((2 + tier * 0.8) * 2) / 2;
      return { title: `Air time: ${t} s off the ground`, formField: 'any', allowed: ROAD_FORMS, cps: [], legs: [], extra: 0, stunt: { type, v: 0, t }, fixedTime: 120 - tier * 8, objective0: `Be airborne for ${t} s in total`,
        brief: `${t} s with the wheels off the ground, in total. Crests and dune lips count.`, ctx: { secs: t } };
    }
    const d = 30 + 12 * tier;
    return { title: `Long jump: ${d} m`, formField: 'any', allowed: ROAD_FORMS, cps: [], legs: [], extra: 0, stunt: { type: 'jump', v: d, t: 0 }, fixedTime: 100 - tier * 6, objective0: `Jump ${d} m in one flight`,
      brief: `One jump of ${d} m before you touch down.`, ctx: { d } };
  }
  function* genMulti(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const docks = pn(sp.x, sp.z, 5000, 'dock').filter(d => Math.hypot(d.x - sp.x, d.z - sp.z) > 500);
    const A = sp.place ? short(sp.place) : nearestName(sp.x, sp.z).n;
    let dock: { x: number; z: number; r: number; name: string } | null = docks.length ? { x: docks[0].x, z: docks[0].z, r: docks[0].r, name: pname(docks[0]) } : null;
    if (!dock) { const sh = yield* shoreFrom(sp.x, sp.z, 2500); if (sh) { const lx = sh.x - Math.sin(sh.yaw) * 70, lz = sh.z - Math.cos(sh.yaw) * 70; if (W.depthAt(lx, lz) < -0.3 && Math.hypot(lx - sp.x, lz - sp.z) > 500) dock = { x: lx, z: lz, r: 30, name: `${nearestName(lx, lz).n} shore` }; } }
    if (dock) {
      const dn = dock.name, cps: CP[] = [], legs: Array<{ len: number; cruise: number }> = [];
      const l1 = yield* roadLeg(sp.x, sp.z, dock.x, dock.z, ROAD_FORMS, rnd, dn, Math.max(22, Math.min(dock.r, 40))); if (!l1) return null;
      { const f = l1.cps[l1.cps.length - 1]; if (nr(f.x, f.z).dist > 45 || W.depthAt(f.x, f.z) > -0.3) return null; }
      cps.push(...l1.cps); legs.push({ len: l1.len, cruise: 55 });
      const hd = yield* waterHeading(dock.x, dock.z, rnd, 500); if (!hd) return null;
      const wl = Math.min(hd.run, 650 + tier * 60); let wx = dock.x, wz = dock.z;
      // the far buoy stays in open water: near a shore the boat rebuilds itself into wheels before the player can touch it
      const open = (x: number, z: number) => { if (W.depthAt(x, z) < 5) return false; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (W.depthAt(x + Math.sin(a) * 70, z + Math.cos(a) * 70) < 2) return false; } return true; };
      let wl2 = wl; while (wl2 > 300 && !open(dock.x + Math.sin(hd.yaw) * wl2, dock.z + Math.cos(hd.yaw) * wl2)) wl2 -= 25;
      if (wl2 <= 300) return null;
      yield;
      for (const f of [0.45, 1]) {
        wx = dock.x + Math.sin(hd.yaw) * (f < 1 ? wl * f : wl2); wz = dock.z + Math.cos(hd.yaw) * (f < 1 ? wl * f : wl2);
        cps.push({ type: f < 1 ? 'buoy' : 'point', x: wx, z: wz, y: WATER, r: f < 1 ? 14 : 30, air: false, yaw: hd.yaw, hw: 9, forms: ['boat'], label: f < 1 ? 'Cross the water by boat' : 'Reach the far buoy' });
      }
      legs.push({ len: wl * 1.1, cruise: 45 });
      const strips = pn(wx, wz, 6500, 'airstrip').filter(a => Math.hypot(a.x - wx, a.z - wz) > 600);
      let title = `Road and water: ${A} to the far buoy`, brief = `Drive to ${dn}, then the boat to the far buoy.`, dest = 'the far buoy';
      if (strips.length) {
        const st = strips[0], sn = pname(st), L = Math.hypot(st.x - wx, st.z - wz), yw = Math.atan2(st.x - wx, st.z - wz);
        const mx = wx + (st.x - wx) * 0.5, mz = wz + (st.z - wz) * 0.5;
        cps.push({ type: 'ring', x: mx, z: mz, y: surf(mx, mz) + 110, r: 80, air: true, yaw: yw, hw: 56, forms: ['jet'], label: 'Fly through the ring' });
        cps.push({ type: 'point', x: st.x, z: st.z, y: surf(st.x, st.z), r: Math.max(60, Math.min(st.r, 120)), air: false, yaw: st.yaw, hw: 20, forms: ['jet'], label: `Fly to ${sn}` });
        legs.push({ len: L, cruise: 105 }); title = `Land, sea and air: ${A} to ${sn}`; dest = sn;
        brief = `Road to ${dn}, boat across, jet to ${sn}: ${km(legs.reduce((a, b) => a + b.len, 0))}.`;
      }
      { const ai = cps.findIndex(c => c.air); if (ai >= 0 && !(yield* fixRings(cps.slice(ai), cps[ai - 1].x, cps[ai - 1].z, cps[ai - 1].y))) return null; }
    return { title, brief, formField: 'any', allowed: null, cps, legs, extra: 24, objective0: cps[0].label, ctx: { dest } };
    }
    const strips = pn(sp.x, sp.z, 3500, 'airstrip').filter(a => Math.hypot(a.x - sp.x, a.z - sp.z) > 600);
    if (!strips.length) return null;
    const st = strips[0], sn = pname(st), l1 = yield* roadLeg(sp.x, sp.z, st.x, st.z, ROAD_FORMS, rnd, sn, Math.max(25, Math.min(st.r, 60))); if (!l1) return null;
    { const f = l1.cps[l1.cps.length - 1]; if (nr(f.x, f.z).dist > 45 || W.depthAt(f.x, f.z) > 0) return null; }
    const peaks = pn(st.x, st.z, 5200, 'peak').filter(p => Math.hypot(p.x - st.x, p.z - st.z) > 800);
    if (!peaks.length) return null;
    const pk = peaks[0], L2 = Math.hypot(pk.x - st.x, pk.z - st.z), yw = Math.atan2(pk.x - st.x, pk.z - st.z), cps = [...l1.cps];
    const mx = st.x + (pk.x - st.x) * 0.5, mz = st.z + (pk.z - st.z) * 0.5;
    cps.push({ type: 'ring', x: mx, z: mz, y: surf(mx, mz) + 90, r: 80, air: true, yaw: yw, hw: 56, forms: ['jet'], label: 'Fly through the ring' });
    cps.push({ type: 'ring', x: pk.x, z: pk.z, y: surf(pk.x, pk.z) + 85, r: 80, air: true, yaw: yw, hw: 56, forms: ['jet'], label: `Fly through the ring over ${pname(pk)}` });
    if (!(yield* fixRings(cps.slice(l1.cps.length), st.x, st.z, surf(st.x, st.z)))) return null;
    return { title: `Drive and fly: ${A} to ${pname(pk)}`, formField: 'any', allowed: null, cps, legs: [{ len: l1.len, cruise: 55 }, { len: L2, cruise: 105 }], extra: 22, objective0: cps[0].label,
      brief: `Drive to ${sn}, then the jet over ${pname(pk)}.`, ctx: { dest: pname(pk) } };
  }

  /** someone stranded on a road out of town (car or bike) or on open water off a dock (boat): stop beside them, bring them back */
  function* genRescue(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const water = W.depthAt(sp.x, sp.z) > 0.8;
    const st = strandedFor(water, W.seed, `${Math.round(sp.x)},${Math.round(sp.z)}`), nm = st.name;
    if (water) {
      const hd = yield* waterHeading(sp.x, sp.z, rnd, 420); if (!hd) return null;
      const open = (x: number, z: number) => { if (W.depthAt(x, z) < 3) return false; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (W.depthAt(x + Math.sin(a) * 45, z + Math.cos(a) * 45) < 1.5) return false; } return true; };
      let d = Math.min(hd.run - 60, 360 + tier * 70); while (d > 250 && !open(sp.x + Math.sin(hd.yaw) * d, sp.z + Math.cos(hd.yaw) * d)) { d -= 25; yield; }
      if (d <= 250) return null;
      const x = sp.x + Math.sin(hd.yaw) * d, z = sp.z + Math.cos(hd.yaw) * d;
      const cps: CP[] = [
        { type: 'point', x, z, y: WATER, r: 22, air: false, yaw: hd.yaw, hw: 9, forms: ['boat'], label: `Stop beside ${nm}`, stop: 1.2, pickup: true },
        { type: 'point', x: sp.x, z: sp.z, y: WATER, r: 28, air: false, yaw: hd.yaw + Math.PI, hw: 9, forms: ['boat'], label: `Bring ${nm} back` },
      ];
      return { title: `Rescue: ${nm}`, formField: 'boat', allowed: ['boat'], cps, legs: [{ len: d * 2.3, cruise: 40 }], extra: 14, objective0: cps[0].label,
        brief: `Stop beside ${nm}, then bring them back: ${km(d * 2)}. Boat only.`, stranded: st };
    }
    const len = 650 + tier * 150 + rnd() * 250, n = Math.max(5, Math.round(len / 110));
    const pts = yield* walkRoad(sp.x, sp.z, sp.yaw + (rnd() < 0.5 ? 0 : Math.PI), n, 110, rnd, 0.1);
    if (pts.length < 5) return null;
    const last = pts[pts.length - 1], L = pathLen(sp.x, sp.z, pts);
    if (W.depthAt(last.x, last.z) > -0.3 || slopeAt(last.x, last.z) > 0.6 || blockedAt(last.x, last.z, 8)) return null;
    const mi = Math.floor(pts.length / 2), mid = pts[mi];
    const back = pts.slice(0, -1).reverse().map(q => ({ x: q.x, z: q.z, yaw: q.yaw + Math.PI }));
    const g1 = gate(mid, ROAD_FORMS, `Head out to ${nm}`, 18); g1.via = pts.slice(0, mi + 1);
    const stop = point(last.x, last.z, 16, last.yaw, ROAD_FORMS, `Stop beside ${nm}`); stop.stop = 1.2; stop.pickup = true; stop.via = pts.slice(mi + 1);
    const g2 = gate({ x: mid.x, z: mid.z, yaw: mid.yaw + Math.PI }, ROAD_FORMS, `Bring ${nm} home`, 18); g2.via = back.slice(0, pts.length - 1 - mi);
    const fin = point(sp.x, sp.z, 20, sp.yaw + Math.PI, ROAD_FORMS, `Bring ${nm} home`); fin.via = back.slice(pts.length - 1 - mi).concat([{ x: sp.x, z: sp.z, yaw: sp.yaw }]);
    return { title: `Rescue: ${nm}`, formField: 'any', allowed: ROAD_FORMS, cps: [g1, stop, g2, fin], legs: [{ len: L * 2, cruise: 48 }], extra: 12, objective0: g1.label,
      brief: `Stop beside ${nm}, then bring them home: ${km(L * 2)}. Car or bike.`, stranded: st };
  }
  /** a fare hailing a cab a few blocks off: stop beside them (they walk over and get in), drive them across town, stop to
   *  let them out. Car only. The fare is a real person on the kerb when the city has people (world.crowd). */
  function* genTaxi(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const fare = fareFor(W.seed, `${Math.round(sp.x)},${Math.round(sp.z)}`), nm = fare.name;
    const pts = yield* walkRoad(sp.x, sp.z, sp.yaw + (rnd() < 0.5 ? 0 : Math.PI), 2 + Math.floor(rnd() * 3), 110, rnd, 0.35);
    if (pts.length < 2) return null;
    const pk = pts[pts.length - 1];
    if (W.depthAt(pk.x, pk.z) > -0.3 || slopeAt(pk.x, pk.z) > 0.6 || blockedAt(pk.x, pk.z, 6)) return null;
    // where to: another district, 0.6 to 2.5 km off by road
    const here = sp.place ?? nearestName(sp.x, sp.z).p, want = 700 + tier * 320;
    const towns = pn(pk.x, pk.z, 1100 + tier * 650, 'town').filter(t => t.id !== here?.id && Math.hypot(t.x - pk.x, t.z - pk.z) > 550);
    if (!towns.length) return null;
    towns.sort((a, b) => Math.abs(Math.hypot(a.x - pk.x, a.z - pk.z) - want) - Math.abs(Math.hypot(b.x - pk.x, b.z - pk.z) - want));
    const dest = towns[Math.floor(rnd() * Math.min(3, towns.length))], B = pname(dest);
    const leg = yield* roadLeg(pk.x, pk.z, dest.x, dest.z, ['car'], rnd, B, 16); if (!leg) return null;
    const fin = leg.cps[leg.cps.length - 1]; if (nr(fin.x, fin.z).dist > 45 || W.depthAt(fin.x, fin.z) > 0 || slopeAt(fin.x, fin.z) > 0.7) return null;
    const pick = point(pk.x, pk.z, 16, pk.yaw, ['car'], `Pick up ${nm}`); pick.stop = 1.2; pick.pickup = true; pick.via = pts;
    const drop = point(fin.x, fin.z, 16, fin.yaw, ['car'], `Drop ${nm} at ${B}`); drop.stop = 1.2; drop.dropoff = true; drop.via = fin.via;
    for (const c of leg.cps) if (c !== fin) c.label = `Take ${nm} to ${B}`;
    const L1 = pathLen(sp.x, sp.z, pts);
    return { title: `Taxi: ${nm} to ${B}`, formField: 'car', allowed: ['car'], cps: [pick, ...leg.cps.slice(0, -1), drop], legs: [{ len: L1, cruise: 38 }, { len: leg.len, cruise: 46 }], extra: 16,
      objective0: pick.label, brief: `Pick up ${nm} on the kerb, then drive them to ${B}: ${km(L1 + leg.len)}. Car only.`, ctx: { dest: B }, stranded: { name: nm, why: fare.why } };
  }
  /** fly the jet over two or three places and hold it level over each, for a photo */
  function* genSurvey(sp: StartPt, tier: number, rnd: () => number): Generator<void, Gen | null> {
    const rad = 2200 + tier * 500;
    const all: Place[] = []; for (const k of ['landmark', 'peak', 'town', 'dock'] as PlaceKind[]) { all.push(...pn(sp.x, sp.z, rad, k)); yield; }
    const near = all.filter(p => p.id !== sp.place?.id && Math.hypot(p.x - sp.x, p.z - sp.z) > 700);
    const want = tier >= 3 ? 3 : 2; if (near.length < want) return null;
    near.sort((a, b) => h32(a.x | 0, a.z | 0, 13) - h32(b.x | 0, b.z | 0, 13));
    const pick: Place[] = []; for (const q of near) { if (pick.length >= want) break; if (!pick.some(o => Math.hypot(o.x - q.x, o.z - q.z) < 600)) pick.push(q); }
    if (pick.length < want) return null;
    const ord: Place[] = []; let ox = sp.x, oz = sp.z;
    while (pick.length) { let bi = 0, bd = 1e18; pick.forEach((p, i) => { const d = Math.hypot(p.x - ox, p.z - oz); if (d < bd) { bd = d; bi = i; } }); const p = pick.splice(bi, 1)[0]; ord.push(p); ox = p.x; oz = p.z; }
    let L = 0; ox = sp.x; oz = sp.z; for (const p of ord) { L += Math.hypot(p.x - ox, p.z - oz); ox = p.x; oz = p.z; }
    yield;
    const cps: CP[] = ord.map(p => ({ type: 'zone' as CPType, x: p.x, z: p.z, y: surf(p.x, p.z), r: 260 - tier * 12, air: false, yaw: 0, hw: 0, forms: ['jet'] as Form[], label: `Hold level over ${pname(p)}`, steady: 1.5 + tier * 0.15 }));
    const nm = ord.map(short), list = nm.length === 2 ? `${nm[0]} and ${nm[1]}` : `${nm[0]}, ${nm[1]} and ${nm[2]}`;
    return { title: `Survey: ${list}`, formField: 'jet', allowed: ['jet'], cps, legs: [{ len: L * 1.15 + 700, cruise: 105 }], extra: 25 + want * 8, objective0: cps[0].label,
      brief: `${want} photo passes by jet, ${km(L)}: wings level over each.`, ctx: { list } };
  }
  /** the multi-vehicle load when the job is not a storyline step */
  const MULTI_LOADS: CargoDef[] = [['the medical supplies', 'Medical supplies', 'fragile', ''], ['the spare radio', 'Spare radio', 'fragile', ''], ['the mail sacks', 'Mail sacks', 'urgent', '']];
  interface ChainPick { id: string; def: ChainDef; who: Person; step: number; alt: Alt }
  /** the story around a generated route: who asks, why, what is carried */
  function tell(kind: MissionKind, src: Src, sp: StartPt, g: Gen, rnd: () => number, ch: ChainPick | null): { title: string; brief: string; why: string; tale: Tale } {
    const homeP = src.place ?? nearestName(sp.x, sp.z).p;
    const folk = peopleAt(W.seed, homeP, src.key), h = Math.floor(rnd() * 2147483647);
    const who = ch ? ch.who : contactFor(folk, kind, h);
    const here = homeP ? shortName(homeP) : 'the crossroads';
    const ctx: Ctx = { here, ...g.ctx };
    const used = new Set<string>(); for (const q of specs) { used.add(q.tale.key); if (q.tale.cargo) used.add('c:' + q.tale.cargo.short); }
    let title = '', why = '', key = '', cg: CargoDef | undefined;
    if (ch) { title = fill(ch.alt.title, ctx as never); why = fill(ch.alt.why, ctx as never); cg = ch.alt.cargo; key = 'ch:' + ch.id; }
    else if (kind === 'delivery') { cg = cargoFor(who, h, used); key = 'c:' + cg[1]; }
    else if (kind !== 'rescue' && kind !== 'taxi') { const pt = pitchFor(who, kind, ctx, h, used, g.stunt?.type); title = pt.title; why = pt.why; key = pt.key; }
    if (kind === 'taxi' && g.stranded) { why = why || g.stranded.why; title = title || g.title; key = key || 't:' + g.stranded.name; }
    if (kind === 'rescue' && g.stranded) { const n = g.stranded.name; if (!why) why = fill(g.stranded.why, ctx as never); if (!title) title = pickH([`Fetch ${n}`, `${n} needs a lift`, `Bring ${n} home`, `${n}, stranded`], h >>> 4); key = key || 'r:' + n; }
    if (kind === 'multi' && !cg) { const own = (folk.length ? who : who); void own; cg = MULTI_LOADS[(h >>> 5) % MULTI_LOADS.length]; }
    if (kind === 'delivery' && cg) { const D = ctx.dest ?? 'town'; if (!title) title = (h >>> 6) % 2 ? `${cg[1]} for ${D}` : `${cg[1]} to ${D}`; if (!why) why = fill(cg[3], ctx as never); }
    if (!title) title = g.title;
    const pickupAt = g.cps.findIndex(c => c.pickup);
    const cargo = cg ? { kind: cg[2], label: cg[0], short: cg[1], from: 0 } : g.stranded ? { kind: 'passenger' as CargoKind, label: g.stranded.name, short: g.stranded.name, from: pickupAt + 1 } : undefined;
    const pax = cargo?.kind === 'passenger' ? (g.stranded?.name ?? cg![1]) : undefined;
    const tale: Tale = { who, home: { id: homeP?.id ?? src.key, name: here, full: homeP ? pname(homeP) : here, kind: homeP?.kind ?? 'town' }, key, ctx, cargo, pax, stunt: g.stunt?.type,
      chain: ch ? { id: ch.id, def: ch.def, step: ch.step } : undefined };
    // a stunt pitch already names its number; do not say it twice
    const said = kind === 'stunt' && [g.ctx?.alt, g.ctx?.secs, g.ctx?.d].some(v => v !== undefined && why.includes(String(v)));
    return { title, brief: why ? (said ? why : `${why} ${g.brief}`) : g.brief, why, tale };
  }
  /** the story as the UI sees it; rebuilt after every job so memory and trust stay current */
  function storyFor(t: Tale, why: string): MissionStory {
    const st = storyOf(store.profile), met = st.met[t.who.id], tr = st.trust[t.home.id] ?? 0;
    const h = strHash(t.who.id) + (met?.n ?? 0);
    const memory = met ? memoryLine(met.tag, h) : tr >= 3 ? reputationLine(t.home.name, h) : undefined;
    return { contact: t.who, why, cargo: t.cargo ? { kind: t.cargo.kind, label: t.cargo.label } : undefined, memory, trust: { level: tr, label: trustLabel(tr).label },
      chain: t.chain ? { id: t.chain.id, title: fill(t.chain.def.title, { here: t.home.name }), step: t.chain.step + 1, of: 3, reward: t.chain.def.reward } : undefined };
  }

  function* build(kind: MissionKind, src: Src, ch: ChainPick | null = null): Generator<void, Spec | null> {
    const n = doneCount.get(src.key) ?? 0;
    const rnd = mulberry(h32(W.seed, strHash(src.key), strHash(kind), n));
    yield* warmArea(src.x, src.z, kind === 'multi' ? 8000 : kind === 'air-rings' ? 6800 : kind === 'explore' ? 4900 : kind === 'survey' ? 4900 : kind === 'delivery' || kind === 'taxi' ? 4500 : 3600);
    const sp = yield* startOf(kind, src); if (!sp) return null;
    if ((kind === 'air-rings' || kind === 'survey') && !(sp.place && (sp.place.kind === 'peak' || sp.place.kind === 'airstrip'))) return null;
    const level = store.profile.level; let tier = pickTier(level, sp.x, sp.z, rnd);
    if (ch && ch.step === 2) tier = Math.min(5, tier + 1); // the last step of a storyline is the big one
    const g = yield* ({ delivery: genDelivery, race: genRace, 'time-trial': genTrial, 'air-rings': genAir, 'boat-slalom': genSlalom, explore: genExplore, stunt: genStunt, multi: genMulti, rescue: genRescue, survey: genSurvey, taxi: genTaxi } as const)[kind](sp, tier, rnd);
    if (!g) return null;
    for (const c of g.cps) { if (c.air || c.type === 'buoy' || c.forms?.[0] === 'boat' || c.forms?.[0] === 'jet') continue; if (blockedAt(c.x, c.z, c.type === 'gate' ? 9 : 6)) return null; yield; }
    // length (straight legs) and time
    let len = 0, lx = sp.x, lz = sp.z; for (const c of g.cps) { len += Math.hypot(c.x - lx, c.z - lz); lx = c.x; lz = c.z; }
    if (g.stunt) len = g.stunt.type === 'jump' ? g.stunt.v : g.stunt.type === 'altitude' ? g.stunt.v : g.stunt.v * g.stunt.t;
    let time = g.fixedTime ?? 0;
    if (!time) { let par = 0; for (const l of g.legs) par += l.len / (l.cruise * 0.8); time = Math.max(20, r5(par * SLACK[tier - 1] + g.extra)); }
    let rl = 0; for (const l of g.legs) rl += (l.len * 55) / l.cruise; if (g.legs.length === 0) rl = 600 + tier * 300;
    const rw = rewardFor(tier, Math.min(rl, 4500));
    const segLim: number[] = []; lx = sp.x; lz = sp.z;
    for (const c of g.cps) { segLim.push(Math.hypot(c.x - lx, c.z - lz) + (c.air ? 1500 : c.type === 'zone' ? 1800 : 900)); lx = c.x; lz = c.z; }
    if (ch && ch.step === 2) { rw.cash = r5(rw.cash * 1.5); rw.xp = Math.round(rw.xp * 1.5); }
    const told = tell(kind, src, sp, g, rnd, ch);
    const mission: Mission = {
      id: `${kind}:${src.key}:${n}${ch ? ':s' + ch.step : ''}`, kind, title: told.title, brief: told.brief, form: g.formField, start: { x: sp.x, z: sp.z },
      length: Math.round(len), tier, reward: rw, time, story: storyFor(told.tale, told.why),
    };
    return { m: mission, src: src.key, cps: g.cps, ox: sp.x, oz: sp.z, oy: sp.y, or: sp.r, air: sp.air, allowed: g.allowed, stunt: g.stunt ?? null, color: COLORS[kind], segLim, objective0: g.objective0, tale: told.tale };
  }

  // ============================================================================================== offers
  let specs: Spec[] = [];
  let offerList: Mission[] = [];
  let anchorX = NaN, anchorZ = NaN, dirX = 0, dirZ = 0;
  let needFill = true;
  let markersDirty = true, visDirty = true;

  const ALLOWED: Record<string, MissionKind[]> = {
    town: ['taxi', 'delivery', 'race', 'time-trial', 'explore', 'stunt', 'multi', 'boat-slalom', 'rescue'],
    cell: ['taxi', 'race', 'time-trial', 'delivery', 'stunt', 'explore', 'boat-slalom', 'multi', 'rescue'],
    dock: ['boat-slalom', 'boat-slalom', 'explore', 'rescue'],
    airstrip: ['air-rings', 'air-rings', 'stunt', 'survey'],
    peak: ['air-rings', 'survey'],
    landmark: ['explore', 'stunt'],
  };

  function* enumerate(px: number, pz: number): Generator<void, Src[]> {
    const out: Src[] = [], seed = W.seed;
    for (const p of pn(px, pz, OFFER_FIND)) {
      const h = h32(seed, strHash(p.id), 11) / 4294967296;
      const rare = p.kind === 'dock' || p.kind === 'airstrip' || p.kind === 'peak' ? 0.3 : 0;
      const ch = chainHere(p), story = ch ? (ch.step > 0 ? 0.45 : 0.12) : 0; // storylines in progress come first
      out.push({ key: p.id, x: p.x, z: p.z, place: p, h, score: 0.7 * h + 0.3 * (Math.hypot(p.x - px, p.z - pz) / OFFER_FIND) - rare - story - fwd(p.x - px, p.z - pz) });
    }
    yield;
    const S = 600, i0 = Math.floor((px - OFFER_FIND) / S), i1 = Math.floor((px + OFFER_FIND) / S), j0 = Math.floor((pz - OFFER_FIND) / S), j1 = Math.floor((pz + OFFER_FIND) / S);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      if (j === j0 && (i - i0) % 3 === 2) yield;
      const a = h32(seed, i, j, 5) / 4294967296; if (a > 0.55) continue;
      const x = (i + 0.15 + 0.7 * (h32(seed, i, j, 6) / 4294967296)) * S, z = (j + 0.15 + 0.7 * (h32(seed, i, j, 7) / 4294967296)) * S, d = Math.hypot(x - px, z - pz);
      if (d > OFFER_FIND) continue;
      out.push({ key: `c${i}_${j}`, x, z, h: a, score: 0.7 * a + 0.3 * (d / OFFER_FIND) - fwd(x - px, z - pz) });
    }
    yield; out.sort((a, b) => a.score - b.score); return out;
  }
  const fwd = (dx: number, dz: number) => { const d = Math.hypot(dx, dz); return d < 1 ? 0 : 0.2 * ((dx * dirX + dz * dirZ) / d); };
  /** the storyline at a place and how far the player is into it (step 0..2), or null when there is none or it is finished */
  function chainHere(p: Place | undefined): { id: string; def: ChainDef; who: Person; step: number } | null {
    if (!p) return null; const ca = chainAt(W.seed, p, peopleAt(W.seed, p, p.id)); if (!ca) return null;
    const step = storyOf(store.profile).chains[ca.id]?.step ?? 0; return step >= 3 ? null : { ...ca, step };
  }

  /** fills the offer list one small step at a time; every yield is at most ~13 road queries (< 1 ms) */
  function* fillGen(px: number, pz: number): Generator<void, void> {
    curLbl = 'enumerate'; const list = yield* enumerate(px, pz); yield;
    for (let ci = 0; ci < list.length && specs.length < OFFER_TARGET; ci++) {
      const c = list[ci];
      const ch = chainHere(c.place);
      const last = doneAt.get(c.key); if (last !== undefined && clock - last < (ch && ch.step > 0 ? 20 : COOLDOWN)) continue;
      const active = act && !act.result ? actSpec : null;
      if (bad.has(c.key) || specs.some(s => s.src === c.key || Math.hypot(s.ox - c.x, s.oz - c.z) < 220) || (active && active.src === c.key)) continue;
      const base = c.place ? ALLOWED[c.place.kind] : ALLOWED.cell;
      const counts: Record<string, number> = {}; for (const s of specs) counts[s.m.kind] = (counts[s.m.kind] ?? 0) + 1;
      const pool = Array.from(new Set(base)).filter(k => (counts[k] ?? 0) < (k === 'boat-slalom' || k === 'multi' || k === 'rescue' || k === 'survey' ? 1 : MAX_PER_KIND)); if (!pool.length && !ch) continue;
      // (round 13) a taxi job is always on offer somewhere: tried first until there is one
      const first = (k: MissionKind) => (k === 'taxi' && !counts.taxi ? -3 : 0);
      pool.sort((a, b) => (counts[a] ?? 0) - (counts[b] ?? 0) + first(a) - first(b) + (h32(strHash(c.key), strHash(a)) / 4294967296 - 0.5) * 1.5);
      let made = false;
      // a storyline step: always once it has begun, half the time before (so not every town opens with one)
      if (ch && (ch.step > 0 || h32(W.seed, strHash(c.key), 77, doneCount.get(c.key) ?? 0) % 2 === 0)) {
        for (const alt of ch.def.steps[ch.step]) {
          if ((alt.kind === 'air-rings' || alt.kind === 'survey') && c.place!.kind !== 'airstrip' && c.place!.kind !== 'peak') continue; // jets start from strips and peaks only
          curLbl = 'story:' + alt.kind + ':' + c.key; const s = yield* build(alt.kind, c, { ...ch, alt });
          if (s) { specs.push(s); offerList = specs.map(q => q.m); markersDirty = visDirty = true; made = true; break; }
          yield;
        }
      }
      if (!made) for (const k of pool) {
        curLbl = k + ':' + c.key; const s = yield* build(k, c);
        if (s) { specs.push(s); offerList = specs.map(q => q.m); markersDirty = visDirty = true; made = true; break; }
        yield;
      }
      if (!made) { bad.add(c.key); if (bad.size > 4000) bad.clear(); }
      yield;
    }
    needFill = false;
  }
  let job: Generator<void, void> | null = null; let profFill = 0, profMax = 0, profLbl = '', curLbl = ''; const profBy: Record<string, number> = {};
  const FILL_BUDGET_MS = 0.4;
  function tryFill(px: number, pz: number) {
    if (!job) job = fillGen(px, pz);
    const t0 = performance.now();
    do { const t1 = performance.now(); const done = job.next().done; const dtm = performance.now() - t1; profFill += dtm; { const k = curLbl.split(':').slice(0, curLbl.startsWith('story') ? 2 : 1).join(':'); profBy[k] = (profBy[k] ?? 0) + dtm; } if (dtm > profMax) { profMax = dtm; profLbl = curLbl; } if (done) { job = null; break; } } while (performance.now() - t0 < FILL_BUDGET_MS);
  }
  const drain = <T,>(g: Generator<void, T>): T => { for (;;) { const r = g.next(); if (r.done) return r.value; } };

  // ============================================================================================== state
  let act: ActiveMission | null = null;
  let actSpec: Spec | null = null;
  let idx = 0, wrongT = 0, resultT = 0;
  let holdT = 0, airT = 0, airSince = 0, jumpX = 0, jumpZ = 0, jumpOn = false, stuntKey = '';
  // round 6: the load, the radio, stops and steady holds
  let cargo: CargoRun | null = null; const cev: CargoEvt = { hit: 0, air: 0, landed: false };
  /** (taxi) the fare waiting on the kerb (a crowd id), until they get in */
  let fareId = -1;
  W.crowd?.on(e => { if (e.type === 'hit' && fareId >= 0 && e.id === fareId && act && !act.result) { fareId = -1; end(false, 'You knocked down your fare'); } });
  let stopT = 0, steadyT = 0, nearT = 0, saidMid = false, saidNear = false, saidLate = false, lastSay = -99, knockSay = -99, chatAt = 0, cargoKey = '';
  const radioQ: Array<{ t: number; line: RadioLine }> = []; const seen = new Set<string>();
  let revealJob: { x: number; z: number; n: number } | null = null;
  const fmtT = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US');
  const paxContact = (name: string, rescued: boolean): Contact => ({ id: 'pax:' + name, name, role: rescued ? 'Rescued' : 'Passenger', trait: '', placeId: '', place: '', color: 0xe8c4a0 });
  /** queue a radio line; lines leave the queue in order, never two at once */
  function say(who: Contact, text: string, mood: RadioLine['mood'], delay = 0) {
    const t = Math.max(clock + delay, radioQ.length ? radioQ[radioQ.length - 1].t + 2.6 : clock);
    radioQ.push({ t, line: { who, text, mood } }); if (radioQ.length > 6) radioQ.shift();
  }
  function talk(m: Moment, mood: RadioLine['mood'], delay = 0) {
    if (!actSpec) return; const t = actSpec.tale, c = t.cargo;
    say(t.who, radioLine(t.who, m, { dest: t.ctx.dest ?? (actSpec.m.kind === 'rescue' ? t.home.name : undefined), cargo: c && c.kind !== 'passenger' ? c.label : undefined }, h32(strHash(actSpec.m.id), clock * 10 | 0), seen), mood, delay);
    lastSay = clock;
  }
  function paxSay(m: PMoment, mood: RadioLine['mood'], delay = 0) {
    if (!actSpec?.tale.pax) return; say(paxContact(actSpec.tale.pax, actSpec.m.kind === 'rescue'), paxLine(m, h32(strHash(actSpec.m.id), clock * 10 | 0, 3), seen), mood, delay); lastSay = clock;
  }
  let nearSpec: Spec | null = null;
  let last: PlayerState | null = null;
  let px0 = NaN, py0 = 0, pz0 = 0;
  let lastLevel = store.profile.level;
  let statT = 0, accDist = 0, accAir = 0, accTop = 0, accPlay = 0;

  store.onChange(p => { if (!p.discovered.length && discovered.size) { discovered.clear(); placeMarkers.clear(); markersDirty = true; }
    if (p.level > lastLevel) for (let l = lastLevel + 1; l <= p.level; l++) emit({ type: 'level-up', level: l }); lastLevel = p.level; });

  const starsFor = (used: number, limit: number): 1 | 2 | 3 => { const f = used / limit; return f <= 0.62 ? 3 : f <= 0.82 ? 2 : 1; };

  function setObjective() {
    if (!act || !actSpec) return;
    const s = actSpec;
    if (s.stunt) return;
    act.objective = s.cps[idx] ? s.cps[idx].label : s.objective0;
  }
  function allowedNow(): Form[] | null {
    if (!actSpec) return null;
    if (actSpec.stunt) return actSpec.allowed;
    return actSpec.cps[idx]?.forms ?? actSpec.allowed;
  }
  /** one sentence: what happened */
  function told(ok: boolean, reason: string, used: number): string {
    const s = actSpec!, t = s.tale, c = t.cargo, k = s.m.kind, a = act!;
    if (!ok) return c && c.kind === 'fragile' && cargo && cargo.value <= 0.02 ? `${c.short} did not survive the trip.` : reason + '.';
    const spare = s.m.time > 0 ? `${cargo ? ',' : ''} with ${fmtT(Math.max(0, s.m.time - used))} to spare` : '';
    const how = !cargo ? '' : c!.kind === 'fragile' ? `, ${Math.round(cargo.value * 100)}% intact` : c!.kind === 'perishable' ? (cargo.value > 0.95 ? ', still fresh' : `, ${Math.round(cargo.value * 100)}% fresh`) : c!.kind === 'passenger' ? (cargo.value > 0.85 ? ', all smiles' : cargo.value > 0.5 ? ', a little shaken' : ', very shaken') : '';
    if (k === 'rescue') return `${t.pax} is home safe${how}${spare}.`;
    if (k === 'taxi') return `${t.pax} got to ${t.ctx.dest}${how}${spare}.`;
    if (k === 'delivery') return `${c ? (c.kind === 'passenger' ? t.pax : c.short) : 'The load'} reached ${t.ctx.dest}${how}${spare}.`;
    if (k === 'multi') return `${c ? c.short : 'The load'} went by road, water${s.cps.some(q => q.air || q.forms?.[0] === 'jet') ? ' and air' : ''} to ${t.ctx.dest}${how}.`;
    if (k === 'explore') return `${t.ctx.list} are on the map now.`;
    if (k === 'survey') return `Sharp photos of ${t.ctx.list}.`;
    if (k === 'stunt') return t.stunt === 'hold' ? `Held ${t.ctx.speed} for ${t.ctx.secs} s.` : t.stunt === 'airtime' ? `${t.ctx.secs} s of air, on record.` : t.stunt === 'jump' ? `A ${t.ctx.d} m jump, on camera.` : `Reached ${t.ctx.alt} m.`;
    const what = k === 'air-rings' ? 'rings' : k === 'boat-slalom' ? 'buoy gates' : 'gates';
    return k === 'time-trial' ? `The road, flat out, in ${fmtT(used)}.` : `All ${a.total} ${what} in ${fmtT(used)}.`;
  }
  function end(ok: boolean, reason: string) {
    if (!act || !actSpec) return;
    if (fareId >= 0) { W.crowd?.release?.(fareId); fareId = -1; }
    const s = actSpec, used = act.elapsed, t = s.tale;
    const stars = ok ? (s.m.time > 0 ? starsFor(used, s.m.time) : 1) : 1;
    const st = storyOf(store.profile), trust0 = st.trust[t.home.id] ?? 0, tl0 = trustLabel(trust0);
    // pay: the fee, what the load is worth now, trust in this place, the storyline's reward
    const base = s.m.reward.cash, lines: Array<{ label: string; value: string; bad?: boolean }> = [];
    let cash = 0, xp = 0, unlock: string | undefined;
    const final = !!t.chain && t.chain.step === 2;
    if (ok) {
      lines.push({ label: 'Fee', value: money(base) });
      let pay = base;
      if (cargo) { pay = cargo.pay(); const d = pay - base; if (d !== 0) lines.push({ label: `${cargo.meter} ${Math.round(cargo.value * 100)}%`, value: (d > 0 ? '+' : '−') + money(Math.abs(d)), bad: d < 0 }); }
      const tb = r5(pay * tl0.bonus); if (tb > 0) lines.push({ label: `Trust: ${tl0.label}`, value: '+' + money(tb) });
      cash = pay + tb; xp = s.m.reward.xp;
      if (final) { cash += t.chain!.def.cash; lines.push({ label: 'Storyline reward', value: '+' + money(t.chain!.def.cash) }); }
    }
    const quote = radioLine(t.who, ok ? 'win' : 'lose', { dest: t.ctx.dest }, h32(strHash(s.m.id), clock * 10 | 0, 9), seen);
    const story = told(ok, reason, used);
    // what the place and the person remember
    const trust1 = ok ? trust0 + 1 + (stars === 3 ? 1 : 0) : trust0;
    st.trust[t.home.id] = trust1; st.places[t.home.id] = { name: t.home.full, kind: t.home.kind };
    const tag = !ok ? 'failed' : cargo?.kind === 'fragile' ? (cargo.value > 0.9 ? 'intact' : cargo.value < 0.6 ? 'damaged' : stars === 3 ? 'fast' : 'ok')
      : cargo?.kind === 'passenger' ? (cargo.value > 0.85 ? 'comfy' : cargo.value < 0.5 ? 'bumpy' : 'ok') : stars === 3 ? 'fast' : stars === 1 && s.m.time > 0 ? 'slow' : 'ok';
    const w = t.who, m0 = st.met[w.id] ?? { name: w.name, role: w.role, trait: w.trait, placeId: t.home.id, color: w.color, n: 0, ok: 0, tag: 'ok' };
    m0.n++; if (ok) m0.ok++; m0.tag = tag; st.met[w.id] = m0;
    st.jobs.push({ title: s.m.title, who: `${w.name}, ${w.role}`, place: t.home.name, ok, line: story, cash }); if (st.jobs.length > 30) st.jobs.splice(0, st.jobs.length - 30);
    if (ok && t.chain) {
      const def = t.chain.def, step = t.chain.step + 1;
      st.chains[t.chain.id] = { title: fill(def.title, { here: t.home.name }), who: w.name, role: w.role, placeId: t.home.id, step, reward: def.reward };
      if (step >= 3) {
        unlock = `Storyline complete: ${def.reward}`;
        if (def.perk === 'voucher') st.voucher = Math.max(st.voucher, def.amount);
        if (def.perk === 'reveal') revealJob = { x: s.ox, z: s.oz, n: def.amount };
        st.lit.push({ x: s.ox + 14, z: s.oz + 14, label: fill(def.title, { here: t.home.name }) });
      } else unlock = `Storyline ${step} of 3 done. ${w.name.split(' ')[0]} will have more work at ${t.home.name}.`;
      xp = Math.round(xp * (final ? 1 : 1.1));
    }
    // a lamp where the load arrived
    if (ok && (s.m.kind === 'delivery' || s.m.kind === 'rescue' || s.m.kind === 'multi' || s.m.kind === 'taxi')) {
      const f = s.cps[s.cps.length - 1]; let lx = f.x + Math.cos(f.yaw) * 11, lz = f.z - Math.sin(f.yaw) * 11;
      if (W.depthAt(lx, lz) > -0.2 || blockedAt(lx, lz, 2)) { lx = f.x - Math.cos(f.yaw) * 11; lz = f.z + Math.sin(f.yaw) * 11; }
      if (W.depthAt(lx, lz) < -0.2) { st.lit.push({ x: lx, z: lz, label: `${s.m.title}` }); if (st.lit.length > 48) st.lit.splice(0, st.lit.length - 48); lampsAt = NaN; }
    }
    const trust = trust1 !== trust0 ? { place: t.home.name, from: tl0.label, to: trustLabel(trust1).label, up: true } : undefined;
    act.result = { ok, reason: story, cash, xp, time: used, stars: stars as 1 | 2 | 3, quote, story, lines, trust, unlock };
    act.left = ok ? act.left : 0; resultT = RESULT_SECS; markersDirty = visDirty = true;
    if (cargo && act.cargo) { act.cargo.value = cargo.value; act.cargo.pay = cargo.pay(); }
    radioQ.length = 0; emit({ type: 'radio', line: { who: w, text: quote, mood: ok ? 'good' : 'bad' } });
    if (ok && cargo?.kind === 'passenger') say(paxContact(t.pax!, s.m.kind === 'rescue'), paxLine('arrive', h32(strHash(s.m.id), 5), seen), 'good', 1.2);
    // offers from the same person or place now remember this
    for (const q of specs) if (q.tale.who.id === w.id || q.tale.home.id === t.home.id) q.m.story = storyFor(q.tale, q.m.story?.why ?? '');
    if (ok) {
      doneAt.set(s.src, clock); doneCount.set(s.src, (doneCount.get(s.src) ?? 0) + 1);
      specs = specs.filter(q => q !== s); offerList = specs.map(q => q.m); needFill = true; job = null;
      const sts = store.profile.stats; sts.missions++; sstore.touch();
      emit({ type: 'completed', active: act });
      store.earn(cash, xp);
      if (trust && trustLabel(trust1).label !== tl0.label) emit({ type: 'story', text: `${t.home.name}: ${trust.to}`, sub: `Trust grew. Jobs here pay ${Math.round(trustLabel(trust1).bonus * 100)}% more.` });
      if (unlock && t.chain && t.chain.step + 1 >= 3) emit({ type: 'story', text: 'Storyline complete', sub: t.chain.def.reward });
    } else { sstore.touch(); emit({ type: 'failed', active: act }); }
  }

  function reached(c: CP, p: PlayerState): boolean {
    const f = allowedNow(); if (f && !f.includes(p.form)) return false;
    // closest approach of the segment (previous position -> now) to the checkpoint
    const ax = px0, az = pz0, ay = py0, bx = p.x, bz = p.z, by = p.y;
    let dx = bx - ax, dz = bz - az, dy = c.air ? by - ay : 0;
    if (!isFinite(ax)) { dx = dz = dy = 0; }
    const l2 = dx * dx + dz * dz + dy * dy;
    let t = l2 > 1e-6 ? ((c.x - ax) * dx + (c.z - az) * dz + (c.air ? (c.y - ay) * dy : 0)) / l2 : 1;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = (isFinite(ax) ? ax : bx) + dx * t - c.x, qz = (isFinite(az) ? az : bz) + dz * t - c.z, qy = c.air ? (isFinite(ay) ? ay : by) + dy * t - c.y : 0;
    return qx * qx + qz * qz + qy * qy <= c.r * c.r;
  }

  function stepMission(dt: number, p: PlayerState) {
    const a = act!, s = actSpec!;
    a.elapsed += dt; a.left = s.m.time > 0 ? Math.max(0, s.m.time - a.elapsed) : Infinity;
    const f = allowedNow();
    if (f && !f.includes(p.form)) wrongT += dt; else if (wrongT > 0) wrongT = 0;
    if (wrongT > WRONG_FORM_SECS) { end(false, 'You were in the wrong vehicle for too long'); return; }
    if (s.m.time > 0 && a.elapsed >= s.m.time) { end(false, 'Time ran out'); return; }
    // the load on board
    const t = s.tale;
    if (cargo) {
      cargo.aboard = idx >= (t.cargo?.from ?? 0);
      if (cargo.aboard) {
        const ev = cargo.step(dt, p, a.elapsed, s.m.time, cev);
        if (ev && ev.hit > 0.03 && (cargo.kind === 'fragile' || cargo.kind === 'passenger')) {
          emit({ type: 'cargo-hit', hit: ev.hit, value: cargo.value });
          if (clock - knockSay > (cargo.kind === 'passenger' ? 9 : 6) && ev.hit > (cargo.kind === 'passenger' ? 0.15 : 0.08)) { knockSay = clock; if (cargo.kind === 'passenger') paxSay('knock', 'warn'); else if (cargo.kind === 'fragile') talk('knock', 'warn'); }
        }
        if (ev && ev.landed && ev.air > 0.5 && cargo.kind === 'passenger' && clock - knockSay > 7) { knockSay = clock; paxSay('air', 'warn'); }
        if (cargo.kind === 'fragile' && cargo.value <= 0.02) { end(false, `${t.cargo!.short} did not survive the trip`); return; }
        if (cargo.kind === 'passenger' && clock - lastSay > 9 && clock > chatAt) { chatAt = clock + 24 + (h32(idx, clock | 0) % 10); paxSay('chat', 'info'); }
      }
      const ac = a.cargo!; ac.value = cargo.value; ac.pay = cargo.pay();
      const key = cargo.aboard ? '1' : '0'; if (key !== cargoKey) { cargoKey = key; ac.meter = cargo.aboard ? cargo.meter : 'Waiting'; }
    }
    if (s.stunt) { stuntStep(dt, p); return; }
    const c = s.cps[idx];
    // the radio: halfway, nearly there, running late
    if ((nearT -= dt) <= 0) {
      nearT = 0.25;
      if (!saidMid && a.total >= 3 && a.done >= Math.ceil(a.total / 2) && idx < s.cps.length - 1 && clock - lastSay > 4) { saidMid = true; talk('mid', 'info'); }
      const lastCp = idx === s.cps.length - 1, dd = Math.hypot(p.x - c.x, p.z - c.z);
      if (!saidNear && lastCp && a.elapsed > 8 && dd < (c.air || c.type === 'zone' || p.form === 'jet' ? 900 : 320) && dd > c.r * 1.5) { saidNear = true; talk('near', 'info'); }
      if (!saidLate && s.m.time > 0 && a.elapsed > 12 && a.left < Math.max(12, s.m.time * 0.2) && clock - lastSay > 3) { saidLate = true; talk('late', 'warn'); }
    }
    let hit = false;
    if (c.stop) { // stop beside someone: inside the circle, nearly still, for a moment
      const f = allowedNow(), inside = Math.hypot(p.x - c.x, p.z - c.z) < c.r && (!f || f.includes(p.form));
      if (inside && Math.abs(p.speed) < 4) stopT += dt; else stopT = Math.max(0, stopT - dt * 2);
      // (taxi) the fare walks over once the vehicle has stopped; the stop counts when they are beside it
      const walked = !(c.pickup && fareId >= 0 && W.crowd?.approach) || (stopT > 0.3 && W.crowd.approach(fareId, p.x, p.z));
      a.hold = inside ? Math.min(1, stopT / c.stop) * (walked ? 1 : 0.85) : 0; hit = stopT >= c.stop && walked;
      const o = inside ? (Math.abs(p.speed) < 4 ? `Hold still: ${c.label.replace(/^Stop /, '')}` : 'Slow down to a stop') : c.label; if (a.objective !== o) a.objective = o;
    } else if (c.type === 'zone') { // a photo: over the place, wings level, nose level
      const over = Math.hypot(p.x - c.x, p.z - c.z) < c.r && p.form === 'jet' && !p.grounded && p.alt > 25;
      const level = Math.abs(p.roll) < 0.3 && Math.abs(p.pitch) < 0.3;
      if (over && level) steadyT += dt; else steadyT = Math.max(0, steadyT - dt * 0.6);
      a.hold = over ? Math.min(1, steadyT / c.steady!) : 0; hit = steadyT >= c.steady!;
      const o = over ? (level ? `Hold it... ${c.label.replace(/^Hold level over /, '')}` : 'Level the wings for the photo') : c.label; if (a.objective !== o) a.objective = o;
    } else hit = reached(c, p);
    if (hit) {
      idx++; a.done++; stopT = steadyT = 0; a.hold = undefined;
      emit({ type: 'checkpoint', done: a.done, total: a.total });
      markersDirty = visDirty = true;
      if (c.pickup) { paxSay(s.m.kind === 'taxi' ? 'board' : 'rescued', 'good'); talk('mid', 'info', 0.4); saidMid = true; chatAt = clock + 20; if (fareId >= 0) { W.crowd?.board?.(fareId); fareId = -1; } }
      if (c.dropoff) { const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw); W.crowd?.alight?.(p.x + rx * 1.6, p.z + rz * 1.6); }
      if (idx >= s.cps.length) { end(true, 'Finished'); return; }
      const nf = s.cps[idx].forms, pf = c.forms;
      if (nf && pf && nf[0] !== pf[0]) { wrongT = -3; emit({ type: 'toast', text: `Switch to the ${nf[0]}` }); }
      setObjective();
      return;
    }
    const lim = s.segLim[idx]; const d = c.air ? Math.hypot(p.x - c.x, p.z - c.z) : Math.hypot(p.x - c.x, p.z - c.z);
    if (d > lim) end(false, 'You left the route');
  }
  function stuntStep(dt: number, p: PlayerState) {
    const a = act!, st = actSpec!.stunt!; let prog = 0, text = '';
    const sp = Math.abs(p.speed);
    if (st.type === 'hold') {
      if (sp >= st.v) holdT += dt; else holdT = Math.max(0, holdT - dt * 2);
      prog = holdT / st.t; text = `Hold ${Math.round(st.v * 3.6)} km/h: ${holdT.toFixed(1)} / ${st.t} s`;
    } else if (st.type === 'airtime') {
      if (!p.grounded && !p.onWater && p.alt > 1.2) airT += dt;
      prog = airT / st.t; text = `Air time: ${airT.toFixed(1)} / ${st.t} s`;
    } else if (st.type === 'altitude') {
      prog = p.alt / st.v; text = `Altitude ${Math.round(p.alt)} / ${st.v} m`;
    } else {
      const air = !p.grounded && !p.onWater && p.alt > 1.2;
      if (air && !jumpOn) { jumpOn = true; jumpX = p.x; jumpZ = p.z; airSince = 0; }
      if (air) airSince = Math.hypot(p.x - jumpX, p.z - jumpZ); else if (jumpOn) { jumpOn = false; airSince = 0; }
      prog = airSince / st.v; text = `Jump distance ${Math.round(airSince)} / ${st.v} m`;
    }
    if (text !== stuntKey) { stuntKey = text; a.objective = text; }
    if (!saidMid && prog >= 0.5 && clock - lastSay > 4) { saidMid = true; talk('mid', 'info'); }
    if (!saidLate && actSpec!.m.time > 0 && a.elapsed > 12 && a.left < Math.max(12, actSpec!.m.time * 0.2)) { saidLate = true; talk('late', 'warn'); }
    if (prog >= 1) { a.done = 1; emit({ type: 'checkpoint', done: 1, total: 1 }); end(true, 'Finished'); }
  }

  function startMission(id: string): boolean {
    if (act && !act.result) return false;
    const s = specs.find(q => q.m.id === id); if (!s || !last || nearSpec !== s) return false;
    actSpec = s; idx = 0; wrongT = 0; resultT = 0; holdT = airT = airSince = 0; jumpOn = false; stuntKey = '';
    stopT = steadyT = nearT = 0; saidMid = saidNear = saidLate = false; knockSay = -99; cargoKey = ''; radioQ.length = 0;
    act = { mission: s.m, elapsed: 0, left: s.m.time > 0 ? s.m.time : Infinity, done: 0, total: s.stunt ? 1 : s.cps.length, objective: s.objective0 };
    const tc = s.tale.cargo;
    cargo = tc ? new CargoRun(tc.kind, tc.label, s.m.reward.cash) : null;
    if (cargo && tc) act.cargo = { kind: tc.kind, label: tc.kind === 'passenger' ? s.tale.pax! : tc.short, meter: tc.from > 0 ? 'Waiting' : cargo.meter, value: 1, pay: cargo.pay() };
    if (!s.stunt) setObjective();
    nearSpec = null; markersDirty = visDirty = true;
    emit({ type: 'offer-far' });
    emit({ type: 'started', mission: s.m });
    talk('start', 'info', 0.3);
    if (tc?.kind === 'passenger' && tc.from === 0) paxSay('board', 'info', 0.5);
    if (s.m.kind === 'taxi') { const pk = s.cps.find(c => c.pickup); fareId = pk && W.crowd?.hail ? W.crowd.hail(pk.x, pk.z) : -1; paxSay('hail', 'info', 2.2); }
    chatAt = clock + 22;
    return true;
  }
  function abandon() {
    if (!act) return;
    if (fareId >= 0) { W.crowd?.release?.(fareId); fareId = -1; }
    const had = !act.result; act = null; actSpec = null; cargo = null; radioQ.length = 0; markersDirty = visDirty = true;
    if (had) emit({ type: 'toast', text: 'Mission abandoned' });
  }

  // ============================================================================================== discovery and places
  let plX = NaN, plZ = NaN;
  let places: Place[] = []; let placeT = 0; let placeSig = '';
  const placeMarkers = new Map<string, Marker>();
  const discovered = new Set<string>(store.profile.discovered);
  const DISC: Record<string, [number, number]> = { town: [15, 12], dock: [20, 15], airstrip: [25, 18], peak: [40, 30], landmark: [30, 25] };
  function discover(p: PlayerState) {
    for (const pl of places) {
      if (discovered.has(pl.id)) continue;
      const dx = p.x - pl.x, dz = p.z - pl.z; if (dx * dx + dz * dz > pl.r * pl.r) continue;
      discovered.add(pl.id); store.patch({ discovered: store.profile.discovered.concat(pl.id) });
      const [cash, xp] = DISC[pl.kind] ?? [15, 10];
      markersDirty = true; placeMarkers.delete(pl.id);
      emit({ type: 'discovered', place: pl, cash, xp }); store.earn(cash, xp);
    }
  }
  function refreshPlaces(x: number, z: number) {
    places = pn(x, z, 3000);
    let sig = ''; for (let i = 0; i < places.length; i++) sig += places[i].id + (discovered.has(places[i].id) ? '+' : '-') + ',';
    if (sig !== placeSig) { placeSig = sig; markersDirty = true; }
  }

  // ============================================================================================== markers
  let markerCache: Marker[] = [];
  const offerMarkers = new Map<string, Marker>();
  function rebuildMarkers() {
    const out: Marker[] = [];
    for (const s of specs) {
      let m = offerMarkers.get(s.m.id);
      if (!m) { m = { id: s.m.id, kind: 'offer', x: s.ox, z: s.oz, y: s.air ? s.oy : undefined, r: s.or, label: s.m.title, color: s.color, ref: s.m.id, icon: s.m.kind }; offerMarkers.set(s.m.id, m); }
      out.push(m);
    }
    if (offerMarkers.size > 40) for (const k of offerMarkers.keys()) if (!specs.some(s => s.m.id === k)) offerMarkers.delete(k);
    if (act && actSpec && !act.result) {
      const n = actSpec.cps.length;
      for (let i = idx; i < n; i++) {
        const c = actSpec.cps[i], goal = i === n - 1;
        out.push({ id: `${actSpec.m.id}#${i}`, kind: goal ? 'goal' : i === idx ? 'next' : 'checkpoint', x: c.x, z: c.z, y: c.air ? c.y : undefined, r: c.r, label: c.label, color: goal ? C_GOAL : i === idx ? C_NEXT : C_CHECK });
      }
    }
    for (const pl of places) {
      let m = placeMarkers.get(pl.id);
      if (!m) { const seen = discovered.has(pl.id); m = { id: 'place:' + pl.id, kind: 'place', x: pl.x, z: pl.z, r: pl.r, label: seen ? pl.name : undefined, color: seen ? C_PLACE_SEEN : C_PLACE, ref: pl.kind, icon: pl.kind }; placeMarkers.set(pl.id, m); }
      out.push(m);
    }
    if (placeMarkers.size > 300) { const ids = new Set(places.map(p => p.id)); for (const k of placeMarkers.keys()) if (!ids.has(k)) placeMarkers.delete(k); }
    const rv = store.profile.story?.revealed; if (rv && rv.length) { const near = new Set(places.map(p => p.id)); for (const r of rv) if (!near.has(r.id)) out.push({ id: 'place:' + r.id, kind: 'place', x: r.x, z: r.z, r: 120, label: r.name, color: C_PLACE_SEEN, ref: r.kind, icon: r.kind }); }
    markerCache = out; markersDirty = false;
  }

  // ============================================================================================== 3D
  const group = new THREE.Group(); group.name = 'missions'; scene.add(group);
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _c = new THREE.Color(), _e = new THREE.Euler(), _up = new THREE.Vector3(0, 1, 0), _n = new THREE.Vector3();
  const addMat = (extra: object = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, ...extra });
  const solid = () => new THREE.MeshBasicMaterial({ fog: false });
  function mk(geo: THREE.BufferGeometry, mat: THREE.Material, max: number, order = 0) {
    const m = new THREE.InstancedMesh(geo, mat, max); m.frustumCulled = false; m.count = 0; m.visible = false; m.renderOrder = order;
    m.setColorAt(0, _c.set(0xffffff)); m.setMatrixAt(0, _m.identity()); group.add(m); return m;
  }
  const beaconGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 6, true).translate(0, 0.5, 0);
  { const pos = beaconGeo.attributes.position, col = new Float32Array(pos.count * 3); for (let i = 0; i < pos.count; i++) { const b = Math.pow(1 - pos.getY(i), 1.7) * 0.55; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = b; } beaconGeo.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  const ringGeo = new THREE.RingGeometry(0.02, 1, 44, 10).rotateX(-Math.PI / 2);
  { const pos = ringGeo.attributes.position, col = new Float32Array(pos.count * 3); for (let i = 0; i < pos.count; i++) { const d = Math.hypot(pos.getX(i), pos.getZ(i)), b = d >= 0.89 ? 1 : 0.08 + 0.3 * d * d; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = b; } ringGeo.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  const discGeo = new THREE.CircleGeometry(0.97, 40);
  { const col = new Float32Array(discGeo.attributes.position.count * 3).fill(1); discGeo.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  const beacons = mk(beaconGeo, addMat(), 48, 5), gring = mk(ringGeo, addMat(), 40, 4);
  const posts = mk(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), solid(), 12), bars = mk(new THREE.BoxGeometry(1, 1, 1), solid(), 6);
  const buoys = mk(new THREE.CylinderGeometry(0.5, 0.9, 2.6, 8).translate(0, 1.3, 0), solid(), 12);
  const torus = mk(new THREE.TorusGeometry(1, 0.05, 8, 48), solid(), 10), disc = mk(discGeo, addMat(), 10, 3);
  const lampPost = mk(new THREE.CylinderGeometry(0.12, 0.18, 1, 6).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x2b2420, roughness: 0.7 }), 24);
  const lampGlow = mk(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), 24, 5);
  const view = new CargoView((g, m, n) => mk(g, m, n));
  let lampsAt = NaN, lampsZ = 0; const nearLamps: Array<{ x: number; z: number }> = [];
  function refreshLamps(x: number, z: number) {
    const lit = store.profile.story?.lit; nearLamps.length = 0; lampsAt = x; lampsZ = z;
    if (lit) for (const l of lit) if (Math.hypot(l.x - x, l.z - z) < 2600 && nearLamps.length < 24) nearLamps.push(l);
    visDirty = true;
  }

  let nB = 0, nR = 0, nP = 0, nBar = 0, nBuoy = 0, nT = 0;
  const put = (m: THREE.InstancedMesh, i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, ry: number, col: number, k: number, tilt?: THREE.Quaternion) => {
    _q.setFromEuler(_e.set(0, ry, 0)); if (tilt) _q.premultiply(tilt);
    _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)); m.setMatrixAt(i, _m); m.setColorAt(i, _c.set(col).multiplyScalar(k));
  };
  const flat = (x: number, z: number) => { // quaternion that lays a ring on the slope
    const e = 6, dx = surf(x + e, z) - surf(x - e, z), dz = surf(x, z + e) - surf(x, z - e);
    _n.set(-dx / (2 * e), 1, -dz / (2 * e)).normalize(); return _q2.setFromUnitVectors(_up, _n);
  };
  const beacon = (x: number, y: number, z: number, h: number, rad: number, col: number, k = 1) => { put(beacons, nB++, x, y, z, rad, h, rad, 0, col, k); };
  const groundRing = (x: number, z: number, y: number, r: number, col: number, k = 1) => { put(gring, nR++, x, y + 0.35, z, r, 1, r, 0, col, k, flat(x, z)); };
  const airRing = (c: { x: number; z: number; y: number; yaw: number }, sc: number, col: number, k: number) => {
    put(torus, nT, c.x, c.y, c.z, sc, sc, sc, c.yaw, col, k); put(disc, nT, c.x, c.y, c.z, sc, sc, sc, c.yaw, col, k * 0.16); nT++;
  };

  function rebuildVisual() {
    nB = nR = nP = nBar = nBuoy = nT = 0;
    for (const s of specs) {
      if (act && !act.result && actSpec === s) continue;
      if (s.air) { airRing({ x: s.ox, z: s.oz, y: s.oy, yaw: 0 }, s.or * 0.9, s.color, 1); beacon(s.ox, surf(s.ox, s.oz), s.oz, s.oy - surf(s.ox, s.oz) + 200, 4, s.color, 0.9); }
      else { const y = s.oy; beacon(s.ox, y, s.oz, 230, 4.5, s.color, 0.9); groundRing(s.ox, s.oz, y, Math.max(s.or, 12) * 1.0, s.color); }
      if (s.tale.chain && !s.air) groundRing(s.ox, s.oz, s.oy + 0.05, Math.max(s.or, 12) * 1.45, C_STORY, 0.8); // a storyline: a second, gold ring
    }
    let nL = 0;
    for (const l of nearLamps) {
      const g = surf(l.x, l.z);
      put(lampPost, nL, l.x, g - 0.3, l.z, 1, 5.3, 1, 0, 0x2b2420, 1);
      put(lampGlow, nL, l.x, g + 5.2, l.z, 0.55, 0.55, 0.55, 0, C_LAMP, 1.2); nL++;
      beacon(l.x, g + 5, l.z, 70, 0.9, C_LAMP, 0.32);
    }
    if (act && actSpec && !act.result) {
      const n = actSpec.cps.length, win = actSpec.cps[idx]?.type === 'buoy' ? 4 : 3;
      for (let i = idx; i < n && i < idx + win; i++) {
        const c = actSpec.cps[i], goal = i === n - 1, cur = i === idx, col = goal ? C_GOAL : cur ? C_NEXT : C_CHECK, k = cur ? 1 : 0.55;
        if (c.type === 'ring') airRing(c, c.r * 0.75, col, k);
        else if (c.type === 'gate') {
          const px = Math.cos(c.yaw) * c.hw, pz = -Math.sin(c.yaw) * c.hw, ya = surf(c.x + px, c.z + pz), yb = surf(c.x - px, c.z - pz), top = Math.max(ya, yb) + 6.2;
          put(posts, nP++, c.x + px, ya - 0.5, c.z + pz, 0.8, top - ya + 0.5, 0.8, c.yaw, 0xe9edf2, k);
          put(posts, nP++, c.x - px, yb - 0.5, c.z - pz, 0.8, top - yb + 0.5, 0.8, c.yaw, 0xe9edf2, k);
          put(bars, nBar++, c.x, top, c.z, c.hw * 2 + 0.8, 0.7, 0.7, c.yaw, col, k);
        } else if (c.type === 'buoy') {
          const px = Math.cos(c.yaw) * c.hw, pz = -Math.sin(c.yaw) * c.hw;
          put(buoys, nBuoy++, c.x + px, WATER - 0.4, c.z + pz, 1, 1, 1, 0, 0xff4b3e, k); put(buoys, nBuoy++, c.x - px, WATER - 0.4, c.z - pz, 1, 1, 1, 0, 0x3be07a, k);
        } else if (c.type === 'zone') { groundRing(c.x, c.z, c.y, c.r, col, cur ? 0.7 : 0.4); groundRing(c.x, c.z, c.y, c.r * 0.12, col, cur ? 1 : 0.5); }
        else groundRing(c.x, c.z, c.y, c.r, col, cur ? 1 : 0.6);
        if (cur || goal) { const gy = c.air ? c.y + 30 : c.y; beacon(c.x, gy, c.z, goal ? 330 : 240, goal ? 7 : 4.5, col, goal ? 1 : 0.8); }
      }
    }
    const fin = (m: THREE.InstancedMesh, n: number) => { m.count = n; m.visible = n > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; };
    fin(beacons, nB); fin(gring, nR); fin(posts, nP); fin(bars, nBar); fin(buoys, nBuoy); fin(torus, nT); fin(disc, nT); fin(lampPost, nL); fin(lampGlow, nL);
    visDirty = false;
  }

  // ============================================================================================== update
  function update(dt: number, p: PlayerState) {
    last = p; clock += dt;
    // stats
    if (isFinite(px0)) { const d = Math.hypot(p.x - px0, p.z - pz0); if (d < 300) accDist += d; }
    accPlay += dt; accTop = Math.max(accTop, Math.abs(p.speed)); if (!p.grounded && p.alt > 1.2 && !p.onWater && (p.form === 'car' || p.form === 'bike')) accAir += dt;
    if ((statT += dt) > 2.5) {
      statT = 0; const st = store.profile.stats;
      st.distance += accDist; st.playtime += accPlay; st.airtime += accAir; st.topSpeed = Math.max(st.topSpeed, accTop);
      accDist = accPlay = accAir = 0; store.profile.last = { x: p.x, z: p.z, yaw: p.yaw, form: p.form }; sstore.touch();
    }
    // end-of-mission card
    if (act && act.result) { resultT -= dt; if (resultT <= 0) { act = null; actSpec = null; cargo = null; markersDirty = visDirty = true; } }
    if (radioQ.length && clock >= radioQ[0].t) emit({ type: 'radio', line: radioQ.shift()!.line });
    if (revealJob && W.prepare(revealJob.x, revealJob.z, 7000, 0.4)) reveal(revealJob);
    if (!isFinite(lampsAt) || Math.abs(p.x - lampsAt) + Math.abs(p.z - lampsZ) > 300) refreshLamps(p.x, p.z);
    // places and discovery
    if ((placeT -= dt) <= 0) { placeT = 0.5; if ((!isFinite(plX) || Math.hypot(p.x - plX, p.z - plZ) > 150)) { if (W.prepare(p.x, p.z, 3700, 0.4)) { plX = p.x; plZ = p.z; refreshPlaces(p.x, p.z); } else placeT = 0; } }
    discover(p);
    // offers follow the player
    if (!isFinite(anchorX)) { anchorX = p.x; anchorZ = p.z; needFill = true; job = null; warmFor(p.x, p.z); }
    const mv = Math.hypot(p.x - anchorX, p.z - anchorZ);
    if (mv > REGEN_MOVE) {
      dirX = (p.x - anchorX) / mv; dirZ = (p.z - anchorZ) / mv; anchorX = p.x; anchorZ = p.z;
      const keep = specs.filter(s => (actSpec === s) || Math.hypot(s.ox - p.x, s.oz - p.z) < OFFER_KEEP);
      if (keep.length !== specs.length) { specs = keep; offerList = specs.map(q => q.m); markersDirty = visDirty = true; }
      job = null; warmFor(p.x, p.z); needFill = true;
    }
    warmStep();
    if (needFill && specs.length < OFFER_TARGET && !warmR) tryFill(anchorX, anchorZ); else if (specs.length >= OFFER_TARGET) needFill = false;
    // which offer am I in
    let ns: Spec | null = null;
    if (!act) {
      let bd = 1e18;
      for (const s of specs) {
        const dx = p.x - s.ox, dz = p.z - s.oz; let d = dx * dx + dz * dz;
        if (s.air) { const dy = p.y - s.oy; d += dy * dy; if (d > s.or * s.or) continue; } else if (d > s.or * s.or || p.alt > 30) continue;
        if (d < bd) { bd = d; ns = s; }
      }
    }
    if (ns !== nearSpec) { nearSpec = ns; emit(ns ? { type: 'offer-near', mission: ns.m } : { type: 'offer-far' }); }
    if (act && !act.result) stepMission(dt, p);
    // the load rides on the vehicle; someone waiting to be picked up stands by the road
    const live = act && !act.result && actSpec ? actSpec : null;
    view.ride(p, live && cargo && cargo.aboard ? cargo.kind : null, live ? live.tale.who.color : 0);
    const pi = live ? live.cps.findIndex(c => c.pickup) : -1, wc = live && pi >= idx ? live.cps[pi] : null;
    view.waiting(wc ? { x: wc.x, y: surf(wc.x, wc.z), z: wc.z } : null, dt, 0x3d7fd8);
    px0 = p.x; py0 = p.y; pz0 = p.z;
    if (visDirty) rebuildVisual();
    if (markersDirty) rebuildMarkers();
  }

  /** a storyline's map reward: far towns, docks and airstrips, added as found (worked out with world.prepare first) */
  function reveal(j: { x: number; z: number; n: number }) {
    revealJob = null;
    const st = storyOf(store.profile), disc = new Set(store.profile.discovered);
    const far = W.placesNear(j.x, j.z, 7000).filter(p => (p.kind === 'town' || p.kind === 'dock' || p.kind === 'airstrip') && !disc.has(p.id) && Math.hypot(p.x - j.x, p.z - j.z) > 2200);
    far.sort((a, b) => h32(strHash(a.id), 3) - h32(strHash(b.id), 3));
    const got = far.slice(0, j.n);
    for (const p of got) { st.revealed.push({ id: p.id, name: p.name, kind: p.kind, x: p.x, z: p.z }); discovered.add(p.id); }
    if (st.revealed.length > 80) st.revealed.splice(0, st.revealed.length - 80);
    if (got.length) { store.patch({ discovered: store.profile.discovered.concat(got.map(p => p.id)) }); markersDirty = true; emit({ type: 'story', text: `${got.length} far places marked on your map`, sub: got.map(p => p.name).slice(0, 3).join(', ') + (got.length > 3 ? '...' : '') }); }
  }
  function journal(): Journal {
    const st = storyOf(store.profile);
    const places = Object.entries(st.places).map(([id, pl]) => {
      const t = st.trust[id] ?? 0, tl = trustLabel(t);
      const people = Object.values(st.met).filter(m => m.placeId === id).sort((a, b) => b.n - a.n)
        .map(m => ({ name: m.name, role: m.role, trait: m.trait, jobs: m.n, color: m.color, memory: m.tag !== 'ok' ? memoryLine(m.tag, strHash(m.name)) : undefined }));
      return { id, name: pl.name, kind: pl.kind, trust: t, label: tl.label, into: tl.into, people };
    }).sort((a, b) => b.trust - a.trust);
    const stories: Journal['stories'] = Object.entries(st.chains).map(([id, c]) => ({ id, title: c.title, who: c.who, role: c.role, place: st.places[c.placeId]?.name ?? '', step: c.step, of: 3, done: c.step >= 3, reward: c.reward,
      next: c.step >= 3 ? 'Complete' : `${c.who.split(' ')[0]} has step ${c.step + 1} waiting at ${st.places[c.placeId]?.name ?? 'home'}.` }));
    for (const q of specs) { const ch = q.tale.chain; if (ch && ch.step === 0 && !stories.some(x => x.id === ch.id)) stories.push({ id: ch.id, title: fill(ch.def.title, { here: q.tale.home.name }), who: q.tale.who.name, role: q.tale.who.role, place: q.tale.home.name, step: 0, of: 3, done: false, reward: ch.def.reward, next: `New: ${q.tale.who.name.split(' ')[0]} at ${q.tale.home.name} is asking for help.` }); }
    stories.sort((a, b) => Number(a.done) - Number(b.done) || b.step - a.step);
    const perks: string[] = [];
    if (st.voucher > 0) perks.push(`Garage voucher: ${st.voucher}% back on your next purchase`);
    if (st.revealed.length) perks.push(`${st.revealed.length} far places marked on your map`);
    if (st.lit.length) perks.push(`${st.lit.length} ${st.lit.length === 1 ? 'lamp' : 'lamps'} lit where you delivered`);
    return { places, stories, jobs: st.jobs.slice().reverse().slice(0, 14), perks };
  }

  const api: Missions = {
    group,
    get active() { return act; },
    get near() { return nearSpec ? nearSpec.m : null; },
    offers: () => offerList,
    markers: () => { if (markersDirty) rebuildMarkers(); return markerCache; },
    start: startMission,
    abandon,
    update,
    on(cb) { listeners.push(cb); return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); }; },
    wantedForm() {
      if (!act || act.result || !actSpec) return null;
      const f = allowedNow(); if (!f) return null;
      return last && f.includes(last.form) ? last.form : f[0];
    },
    journal,
  };
  // dev-only: scan / force offers for tests (window.__m.missions.dev). Not part of the contract.
  (api as any).dev = {
    scan(x: number, z: number, kinds?: MissionKind[]) {
      const out: Spec[] = [];
      for (const c of drain(enumerate(x, z))) {
        const base = c.place ? ALLOWED[c.place.kind] : ALLOWED.cell;
        for (const k of Array.from(new Set(base))) { if (kinds && !kinds.includes(k)) continue; const sp = drain(build(k, c)); if (sp) out.push(sp); }
      }
      return out;
    },
    force(s: Spec) {
      if (act && !act.result) return false;
      if (!last) return false; specs = specs.filter(q => q.m.id !== s.m.id); specs.push(s); offerList = specs.map(q => q.m); nearSpec = s; return startMission(s.m.id);
    },
    get spec() { return actSpec; },
    /** storyline step offers near a point (what fillGen would offer at places with a storyline) */
    story(x: number, z: number) {
      const out: Spec[] = [];
      for (const c of drain(enumerate(x, z))) { const ch = chainHere(c.place); if (!ch) continue; for (const alt of ch.def.steps[ch.step]) { const sp = drain(build(alt.kind, c, { ...ch, alt })); if (sp) { out.push(sp); break; } } }
      return out;
    },
    /** put an offer in the list without starting it (the player still has to stand in it) */
    offer(s: Spec) { specs = specs.filter(q => q.m.id !== s.m.id); specs.push(s); offerList = specs.map(q => q.m); markersDirty = visDirty = true; },
    /** a knock to the load, as if the player hit something */
    knock(hit: number) { if (!cargo || !act) return; cargo.value = Math.max(0, cargo.value - hit * 0.55); emit({ type: 'cargo-hit', hit, value: cargo.value }); talk('knock', 'warn'); },
    talk(m: Moment) { talk(m, 'info'); },
    end(ok: boolean) { end(ok, ok ? 'Finished' : 'Time ran out'); },
    stats: () => ({ roadCalls, profFill, profMax, profLbl, profBy: { ...profBy } }),
  };
  return api;
}
