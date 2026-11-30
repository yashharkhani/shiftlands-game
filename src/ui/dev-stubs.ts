// Fakes that satisfy the contract, for ui-test.html. Nothing here ships in the game.
import type { ActiveMission, Biome, Form, GameEvent, Garage, Marker, Mission, MissionKind, Missions, Place, PlaceKind, PlayerState, Profile, Store, UIDeps, Variant, World } from '../core/contract';

const hash = (x: number, z: number) => { let h = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const vnoise = (x: number, z: number) => { const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz); const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
const fbm = (x: number, z: number) => vnoise(x, z) * 0.6 + vnoise(x * 2.1, z * 2.1) * 0.28 + vnoise(x * 4.3, z * 4.3) * 0.12;

const NAMES = ['Ashby Cross', 'Port Calder', 'Halvern', 'Mirefield', 'Stonewick', 'Kestrel Bay', 'Dunmore', 'Tarn End', 'Oxley Strip', 'Brindle', 'Harrow Quay', 'Cold Ridge', 'Vale Landing', 'Sorrel', 'Pike Point', 'Anvil Rock'];
const KINDS: PlaceKind[] = ['town', 'dock', 'airstrip', 'town', 'peak', 'landmark', 'town', 'dock'];

export function makeWorld(): World {
  const height = (x: number, z: number) => fbm(x / 2600 + 3.7, z / 2600 - 1.3) - 0.41;
  const roadAt = (x: number, z: number) => { const gx = Math.abs(((x + 350) % 700 + 700) % 700 - 350), gz = Math.abs(((z + 250) % 900 + 900) % 900 - 450); return Math.min(gx + vnoise(z / 300, 5) * 40, gz + vnoise(x / 300, 9) * 40) < 9; };
  const places: Place[] = [];
  for (let i = 0; i < 40; i++) {
    const a = i * 2.399, r = 300 + Math.sqrt(i) * 1500; const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const kind = KINDS[i % KINDS.length]; places.push({ id: 'p' + i, kind, name: NAMES[i % NAMES.length] + (i >= NAMES.length ? ' ' + (i / NAMES.length + 1 | 0) : ''), x, z, r: kind === 'town' ? 260 : 140, yaw: 0 });
  }
  const builtUp = (x: number, z: number) => { for (const p of places) if (p.kind === 'town' && (p.x - x) ** 2 + (p.z - z) ** 2 < 220 * 220) return true; return false; };
  const biomeAt = (x: number, z: number): Biome => { const h = height(x, z), t = vnoise(x / 3000 + 9, z / 3000); return h < 0.02 ? 'coast' : h > 0.3 ? 'alpine' : t < 0.35 ? 'desert' : t < 0.65 ? 'grassland' : 'forest'; };
  const w = {
    seed: 1, WATER: 0, heightAt: height, depthAt: (x: number, z: number) => -height(x, z), onRoad: roadAt, biomeAt,
    nearestRoad: (x: number, z: number) => ({ dist: 0, x, z, yaw: 0 }),
    placesNear: (x: number, z: number, radius: number, kind?: PlaceKind) => places.filter(p => (!kind || p.kind === kind) && Math.hypot(p.x - x, p.z - z) < radius).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)),
    prepare: () => true,
    solidsNear: () => [], spawn: () => ({ x: 0, z: 0, yaw: 0 }), update: () => {}, bakeEnv: () => {},
    mapColor(x: number, z: number) {
      const h = height(x, z);
      if (h < 0) return h < -0.07 ? 0x1d3f55 : 0x2c6a80;
      if (h < 0.012) return 0xd9c58f;
      if (builtUp(x, z)) return 0x8a7a6e;
      if (roadAt(x, z)) return 0xe9dcc4;
      switch (biomeAt(x, z)) { case 'desert': return 0xcba96b; case 'grassland': return 0x6f8f4a; case 'forest': return 0x3d6a3a; case 'alpine': return h > 0.4 ? 0xe8e6e0 : 0x8b8478; default: return 0xd9c58f; }
    },
  };
  return w as unknown as World;
}

const XP_FOR = (lvl: number) => Math.round(100 * lvl ** 1.4);
export function makeStore(): Store {
  const subs = new Set<(p: Profile) => void>();
  const fresh = (): Profile => ({ version: 1, seed: 7, cash: 1200, xp: 140, level: 2, owned: ['car-0', 'bike-0', 'boat-0', 'jet-0'], equipped: { car: 'car-0', bike: 'bike-0', boat: 'boat-0', jet: 'jet-0' }, discovered: ['p0', 'p1', 'p3'], stats: { distance: 0, missions: 0, airtime: 0, topSpeed: 0, playtime: 0 }, settings: { quality: 'auto', sound: true, units: 'kmh', invertY: false }, last: { x: 0, z: 0, yaw: 0, form: 'car' } });
  const s: Store = {
    profile: fresh(),
    levelProgress() { const l = s.profile.level; const base = l > 1 ? XP_FOR(l - 1) : 0; const next = XP_FOR(l); return { level: l, into: Math.max(0, Math.min(1, (s.profile.xp - base) / (next - base))), next }; },
    earn(c, x) { const p = s.profile; p.cash += c; p.xp += x; while (p.xp >= XP_FOR(p.level)) p.level++; emit(); },
    spend(c) { if (s.profile.cash < c) return false; s.profile.cash -= c; emit(); return true; },
    own(id) { if (!s.profile.owned.includes(id)) s.profile.owned.push(id); emit(); },
    patch(p) { Object.assign(s.profile, p); emit(); },
    save() {}, reset() { (s as { profile: Profile }).profile = fresh(); emit(); },
    onChange(cb) { subs.add(cb); return () => subs.delete(cb); },
  };
  const emit = () => subs.forEach(f => f(s.profile));
  return s;
}

const PAINTS = [[0xd8452b, 0x222222, 0xffc83d], [0x2b6fd8, 0xe8e8e8, 0xff6a2a], [0x2e2e32, 0x8f8f96, 0x8fe0c4], [0xe8d9b5, 0x7a5a2a, 0xd8452b], [0x1f8f6a, 0xf0f0f0, 0xffd23d], [0x7a2bd8, 0x1a1a1a, 0xff9ae0]];
const NAMES_V: Record<Form, string[]> = { car: ['Roadster', 'Dune Runner', 'Gran Turismo', 'Hot Hatch', 'Rally Spec', 'Night Coupe'], bike: ['Commuter', 'Trail Blazer', 'Streetfighter', 'Cafe Racer'], boat: ['Skiff', 'Cruiser', 'Hydrofoil', 'Powerboat'], jet: ['Trainer', 'Stunt Wing', 'Interceptor', 'Delta'] };
export const VARIANTS_STUB: Variant[] = (['car', 'bike', 'boat', 'jet'] as Form[]).flatMap(f => NAMES_V[f].map((name, i) => {
  const pc = PAINTS[i % PAINTS.length];
  return { id: `${f}-${i}`, form: f, name, blurb: ['A balanced all-rounder. Easy to love, hard to hate.', 'Light and loose; happiest on dirt and in corners.', 'Fast in a straight line and brave on the brakes.', 'Quick off the line and tidy in traffic.', 'Built for gravel stages: soft, grippy and loud.', 'Low, wide, and expensive to look at.'][i % 6], price: i === 0 ? 0 : 400 * i * i + 300, level: i === 0 ? 1 : i * 2, tune: { speed: 1, accel: 1, grip: 1 }, paint: { body: pc[0], trim: pc[1], accent: pc[2] }, card: { speed: 4 + (i * 7 + f.length) % 6, accel: 3 + (i * 5 + 2) % 7, handling: 4 + (i * 3 + 1) % 6 } } as Variant;
}));

export function makeGarage(store: Store): Garage {
  return {
    equip(id) { const v = VARIANTS_STUB.find(x => x.id === id)!; store.profile.equipped[v.form] = id; store.patch({ equipped: { ...store.profile.equipped } }); },
    equipped(f) { return VARIANTS_STUB.find(v => v.id === store.profile.equipped[f])!; },
    preview() { return {} as never; },
  };
}

export interface FakeMissions extends Missions { _emit(e: GameEvent): void; _near: Mission | null; _setNear(on: boolean): void; _checkpoint(): void; _finish(ok: boolean): void; _player: { x: number; z: number } }
const OFFERS: Mission[] = ([
  ['delivery', 'Courier run: Ashby to Port Calder', 'Carry the parcels before the shops close. Mind the speed bumps.', 'car', 3200, 600, 140, 240],
  ['boat-slalom', 'Harbour slalom', 'Weave the buoys in the bay. Clip one and you lose seconds.', 'boat', 1400, 450, 120, 90],
  ['air-rings', 'Ring the valley', 'Fly the jet through twelve rings low over the river.', 'jet', 6200, 900, 260, 150],
  ['explore', 'Find the old lighthouse', 'Somewhere on the north coast. No clock, no rush.', 'any', 5000, 300, 80, 0],
] as [MissionKind, string, string, Form | 'any', number, number, number, number][]).map(([kind, title, brief, form, length, cash, xp, time], i) => ({ id: 'm' + i, kind, title, brief, form, start: { x: 500 + i * 700, z: 300 - i * 500 }, length, tier: 1 + i, reward: { cash, xp }, time,
  story: i === 0 ? { contact: { id: 'p0/baker', name: 'Mara Oduya', role: 'Baker', trait: 'Feeds everyone who walks in.', placeId: 'p0', place: 'Ashby Cross', color: 0xf2c078 }, why: brief, cargo: { kind: 'fragile' as const, label: 'the wedding cake' }, memory: 'Back again? The last one arrived in one piece.', trust: { level: 2, label: 'Familiar face' }, chain: { id: 'fair@p0', title: 'The Ashby Harvest Fair', step: 3, of: 3, reward: 'Workshop voucher: 25% back on your next garage purchase' } } : undefined }));

export function makeMissions(world: World, store: Store): FakeMissions {
  const subs = new Set<(e: GameEvent) => void>();
  const m = {
    group: {} as never, active: null as ActiveMission | null, near: null as Mission | null, _near: null as Mission | null, _player: { x: 0, z: 0 },
    offers: () => OFFERS,
    markers(): Marker[] {
      const out: Marker[] = OFFERS.map((o, i) => ({ id: o.id, kind: 'offer', x: o.start.x, z: o.start.z, r: 25, color: 0xff6a2a, ref: o.id, icon: o.kind, label: o.title.split(':')[0] }));
      for (const p of world.placesNear(m._player.x, m._player.z, 9000)) out.push({ id: p.id, kind: 'place', x: p.x, z: p.z, r: p.r, color: 0xfff6ea, ref: p.kind, icon: p.kind, label: p.name });
      if (m.active) { const a = m.active; out.push({ id: 'cp-next', kind: 'next', x: 300, z: 700, r: 20, color: 0xff6a2a }, { id: 'cp-2', kind: 'checkpoint', x: -500, z: 1200, r: 20, color: 0x8fe0c4 }, { id: 'cp-goal', kind: 'goal', x: -900, z: 2000, r: 20, color: 0x8fe0c4, label: a.mission.title }); }
      return out;
    },
    start(id: string) { const ms = OFFERS.find(o => o.id === id); if (!ms) return false; m.active = { mission: ms, elapsed: 0, left: ms.time || Infinity, done: 0, total: 4, objective: 'Reach the dock at Port Calder' }; emit({ type: 'started', mission: ms }); return true; },
    abandon() { m.active = null; },
    update() {}, on(cb: (e: GameEvent) => void) { subs.add(cb); return () => subs.delete(cb); },
    wantedForm: () => (m.active && m.active.mission.form !== 'any' ? m.active.mission.form : null) as Form | null,
    journal: () => ({ places: [{ id: 'p0', name: 'Ashby Cross', kind: 'town' as PlaceKind, trust: 2, label: 'Familiar face', into: 0.5, people: [{ name: 'Mara Oduya', role: 'Baker', trait: 'Feeds everyone who walks in.', jobs: 2, color: 0xf2c078, memory: 'Back again? The last one arrived in one piece.' }] }],
      stories: [{ id: 'fair@p0', title: 'The Ashby Harvest Fair', who: 'Mara Oduya', role: 'Baker', place: 'Ashby Cross', step: 2, of: 3, done: false, next: 'Mara has step 3 waiting at Ashby Cross.', reward: 'Workshop voucher' }],
      jobs: [{ title: 'Pies for Halvern', who: 'Mara Oduya, Baker', place: 'Ashby Cross', ok: true, line: 'Pies reached Halvern, still fresh.', cash: 240 }], perks: ['Garage voucher: 25% back on your next purchase'] }),
    _emit(e: GameEvent) { emit(e); },
    _setNear(on: boolean) { m.near = on ? OFFERS[0] : null; },
    _checkpoint() { const a = m.active; if (!a) return; a.done = Math.min(a.total, a.done + 1); a.objective = a.done >= a.total ? 'Return to the start' : `Reach checkpoint ${a.done + 1}`; emit({ type: 'checkpoint', done: a.done, total: a.total }); },
    _finish(ok: boolean) {
      const a = m.active; if (!a) return;
      a.result = ok ? { ok, reason: 'Delivered with time to spare.', cash: a.mission.reward.cash, xp: a.mission.reward.xp, time: 187.4, stars: 2 } : { ok, reason: 'Time ran out before the last gate.', cash: 0, xp: 20, time: a.mission.time || 120, stars: 1 };
      if (ok) store.earn(a.result.cash, a.result.xp);
      emit({ type: ok ? 'completed' : 'failed', active: a }); m.active = null;
    },
  };
  const emit = (e: GameEvent) => subs.forEach(f => f(e));
  return m as unknown as FakeMissions;
}

export function makeDeps() {
  const world = makeWorld(), store = makeStore(), garage = makeGarage(store), missions = makeMissions(world, store);
  const log: string[] = [];
  const deps: UIDeps = {
    world, store, garage, missions, variants: VARIANTS_STUB,
    actions: {
      play: () => log.push('play'), pause: on => log.push('pause:' + on), setForm: f => log.push('form:' + f), equip: id => { garage.equip(id); log.push('equip:' + id); },
      buy: id => { const v = VARIANTS_STUB.find(x => x.id === id)!; if (store.profile.level < v.level || !store.spend(v.price)) return false; store.own(id); log.push('buy:' + id); return true; },
      startMission: id => { missions.start(id); log.push('start:' + id); }, abandonMission: () => missions.abandon(),
      travel: (x, z) => log.push(`travel:${Math.round(x)},${Math.round(z)}`), setCamera: c => log.push('cam:' + c), setQuality: q => log.push('quality:' + q), reset: () => log.push('reset'), newGame: s => log.push('new:' + s),
    },
  };
  return { deps, world, store, missions, log };
}
export type { PlayerState };
