// Storylines: some people have a three-step story. Step three is bigger and pays a real reward.
// Also the save helpers for people, trust, jobs, lamps and revealed places (Profile.story).
import type { MissionKind, Place, PlaceKind, Profile, StorySave } from '../core/contract';
import type { CargoDef, Person } from './people';
import { hstr } from './people';

export type Perk = 'voucher' | 'reveal' | 'cash';
/** one way a step can be played: a kind, a title, a why ({here} {dest} {list} {n} {alt} {who}); optional load for deliveries */
export interface Alt { kind: MissionKind; title: string; why: string; cargo?: CargoDef }
export interface ChainDef { id: string; title: string; roles: string[]; home: PlaceKind[]; steps: [Alt[], Alt[], Alt[]]; perk: Perk; amount: number; cash: number; reward: string }

export const CHAINS: ChainDef[] = [
  { id: 'fair', title: 'The {here} Harvest Fair', roles: ['baker', 'grocer', 'clerk', 'florist', 'beekeeper'], home: ['town'], perk: 'voucher', amount: 25, cash: 300,
    reward: 'Workshop voucher: 25% back on your next garage purchase',
    steps: [
      [{ kind: 'delivery', title: 'A judge for the fair', why: 'The fair needs a judge, and the best one lives in {dest}. Take these samples and win them over.', cargo: ['the tasting samples', 'Tasting samples', 'perishable', ''] },
        { kind: 'race', title: 'Posters on every gate', why: 'Nobody knows the fair is on. Take every gate round {here} with the posters flying.' }],
      [{ kind: 'race', title: 'Posters on every gate', why: 'The judge said yes! Now nobody knows the fair is on. Take all {n} gates round {here} with the posters flying.' },
        { kind: 'time-trial', title: 'Signs up', why: 'The judge said yes! Put the fair signs up along the road out of {here}, before the wind takes them.' }],
      [{ kind: 'delivery', title: 'The prize cake', why: 'Change of plan: the prize table is in {dest}. Four tiers of winning cake. Every tier matters.', cargo: ['the prize cake', 'Prize cake', 'fragile', ''] },
        { kind: 'stunt', title: 'Opening jump', why: 'The fair opens with a jump. Yours. Make it one they talk about.' }],
    ] },
  { id: 'clinic', title: 'The Night Clinic', roles: ['doctor', 'vet', 'rescue', 'lifeguard'], home: ['town'], perk: 'reveal', amount: 6, cash: 400,
    reward: 'The clinic\'s district map: far towns, docks and airstrips marked on yours',
    steps: [
      [{ kind: 'delivery', title: 'The last box of antivenom', why: 'The night clinic at {dest} has an adder bite and no antivenom. This is the last box in {here}.', cargo: ['the antivenom', 'Antivenom', 'urgent', ''] },
        { kind: 'rescue', title: 'Out after dark', why: '' }],
      [{ kind: 'rescue', title: 'Out after dark', why: '' },
        { kind: 'delivery', title: 'Saline for the night shift', why: '{dest} needs saline for the night shift. Glass bottles; treat them like eggs.', cargo: ['the saline', 'Saline', 'fragile', ''] }],
      [{ kind: 'multi', title: 'Supplies for the far side', why: 'The far-side clinic is cut off. Road, water, then air: take the whole night\'s supplies.', cargo: ['the clinic supplies', 'Clinic supplies', 'fragile', ''] },
        { kind: 'delivery', title: 'A machine for {dest}', why: '{dest} gets its first X-ray machine tonight. It is heavy, precious and borrowed.', cargo: ['the X-ray machine', 'X-ray machine', 'fragile', ''] }],
    ] },
  { id: 'onair', title: '{here} on Air', roles: ['radio', 'film'], home: ['town', 'airstrip'], perk: 'cash', amount: 0, cash: 750,
    reward: '$750 from the listeners\' prize fund',
    steps: [
      [{ kind: 'time-trial', title: 'Signal test', why: 'Drive the road out of {here} flat out while I check the signal keeps up with you.' },
        { kind: 'race', title: 'Signal test', why: 'Run the {n} gates round {here} while I check every street gets the signal.' },
        { kind: 'air-rings', title: 'Signal test', why: 'Fly the rings while I check the signal reaches the sky. It should. Probably.' }],
      [{ kind: 'stunt', title: 'Listeners\' dare', why: 'The listeners voted. They want a stunt. I have promised them a stunt.' }],
      [{ kind: 'race', title: 'The live final', why: 'Live, on air: {n} gates round {here}. The whole town is listening. No pressure.' },
        { kind: 'air-rings', title: 'The live final', why: 'Live, on air: the finale flyover. The whole town is on the roofs.' }],
    ] },
  { id: 'letters', title: 'Lost Letters', roles: ['post', 'teacher', 'historian', 'surveyor', 'clerk'], home: ['town'], perk: 'reveal', amount: 6, cash: 250,
    reward: 'The old postal map: far places marked on yours',
    steps: [
      [{ kind: 'explore', title: 'Return to sender', why: 'A sack of letters turned up, all to places nobody here has been: {list}. Find them.' }],
      [{ kind: 'delivery', title: 'Forty years late', why: 'Half those letters were for {dest}. Some are forty years late. Let\'s not make it forty-one.', cargo: ['the old letters', 'Old letters', 'urgent', ''] }],
      [{ kind: 'explore', title: 'The last address', why: 'One letter left, addressed to {list}. Nobody\'s lived there in years. Go anyway.' },
        { kind: 'survey', title: 'The last address', why: 'One letter left, for {list}. Fly over and photograph it; we\'ll know if anyone\'s home.' }],
    ] },
  { id: 'testdrive', title: 'The Long Test Drive', roles: ['mechanic'], home: ['town'], perk: 'voucher', amount: 30, cash: 300,
    reward: 'Trade price: 30% back on your next garage purchase',
    steps: [
      [{ kind: 'time-trial', title: 'Shake-down', why: 'New engine, old road. Drive out of {here} flat out and tell me what falls off.' }],
      [{ kind: 'stunt', title: 'Stress test', why: 'Nothing fell off! Now let\'s try harder to make it.' }],
      [{ kind: 'race', title: 'Race-day spec', why: 'Full race trim. {n} gates round {here}. If it holds together, it\'s yours to brag about.' },
        { kind: 'time-trial', title: 'Race-day spec', why: 'Full race trim. One road out of {here}, flat out. If it holds together, you can brag.' }],
    ] },
  { id: 'channel', title: 'The New Channel', roles: ['harbour', 'ferry', 'boatwright', 'lifeguard', 'biologist', 'fish'], home: ['dock'], perk: 'voucher', amount: 25, cash: 400,
    reward: 'Harbour thanks: 25% back on your next garage purchase',
    steps: [
      [{ kind: 'boat-slalom', title: 'Mark the channel', why: 'We\'re laying a new ferry channel off {here}. Run the {n} buoys and see if a boat really fits.' }],
      [{ kind: 'rescue', title: 'Opening day', why: '' },
        { kind: 'boat-slalom', title: 'Second survey', why: 'The buoys shifted overnight. Run all {n} again so the ferry doesn\'t find out the hard way.' }],
      [{ kind: 'multi', title: 'The first crossing', why: 'Opening day: carry the ribbon by road, boat and air, for the grandest opening this coast has seen.', cargo: ['the ceremonial ribbon', 'Ribbon', 'urgent', ''] },
        { kind: 'boat-slalom', title: 'Ribbon run', why: 'The mayor cuts the ribbon once you\'ve run the channel one more time. Faster than before.' }],
    ] },
  { id: 'storm', title: 'Storm Watch', roles: ['met', 'tower', 'duster'], home: ['airstrip'], perk: 'reveal', amount: 6, cash: 500,
    reward: 'The weather map: far places marked on yours',
    steps: [
      [{ kind: 'stunt', title: 'Probe launch', why: 'A storm is coming. Launch the probe at {alt} m so we know how big.' },
        { kind: 'air-rings', title: 'First readings', why: 'A storm is coming. Fly the sensor rings so we know how big.' }],
      [{ kind: 'survey', title: 'Before the clouds', why: 'Photograph {list} before the clouds swallow them. Hold steady over each.' },
        { kind: 'air-rings', title: 'Wind line', why: 'Fly the wind line. Each ring is a sensor; each sensor is a warning.' }],
      [{ kind: 'air-rings', title: 'The storm line', why: 'Last flight before it hits. Every ring is a warning for someone downwind. Fly them all.' },
        { kind: 'survey', title: 'The storm line', why: 'Last flight before it hits: photograph {list} so we can warn them.' }],
    ] },
  { id: 'wings', title: 'Wings for {here}', roles: ['instructor', 'rescue', 'photo', 'tower', 'film'], home: ['airstrip'], perk: 'voucher', amount: 25, cash: 500,
    reward: 'Flying club thanks: 25% back on your next garage purchase',
    steps: [
      [{ kind: 'air-rings', title: 'First solo', why: 'The flying club wants proof the rings are fair before the students try. Fly them first.' }],
      [{ kind: 'survey', title: 'Aerial atlas', why: 'The club is making an atlas. Start with {list}. Level wings, steady camera.' },
        { kind: 'stunt', title: 'Ceiling check', why: 'The club wants to know the ceiling is safe at {alt} m. Go and see.' }],
      [{ kind: 'air-rings', title: 'The display', why: 'Air display for the whole town. Every ring, every eye on you.' }],
    ] },
];
const CH = new Map(CHAINS.map(c => [c.id, c]));
export const chainDef = (id: string) => CH.get(id.split('@')[0]);

/** the storyline offered at this place, if any: deterministic per seed. About half of towns, docks and airstrips have one. */
export function chainAt(seed: number, place: Place | undefined, folk: Person[]): { def: ChainDef; who: Person; id: string } | null {
  if (!place || (place.kind !== 'town' && place.kind !== 'dock' && place.kind !== 'airstrip')) return null;
  const h = hstr(place.id, seed + 404);
  if (h % 100 >= 55) return null;
  const fits = CHAINS.filter(c => c.home.includes(place.kind) && folk.some(p => c.roles.includes(p.roleId)));
  if (!fits.length) return null;
  const def = fits[(h >>> 8) % fits.length], who = folk.find(p => def.roles.includes(p.roleId))!;
  return { def, who, id: `${def.id}@${place.id}` };
}

// ------------------------------------------------------------------------------------------------ the save
export function freshStory(): StorySave { return { trust: {}, places: {}, met: {}, chains: {}, jobs: [], lit: [], revealed: [], voucher: 0 }; }
/** the story part of the save, made (or repaired) on first use. Old saves have none. */
export function storyOf(p: Profile): StorySave {
  const s = p.story as Partial<StorySave> | undefined;
  if (s && typeof s === 'object' && s.trust && s.met && s.chains && Array.isArray(s.jobs) && Array.isArray(s.lit) && Array.isArray(s.revealed) && s.places) return s as StorySave;
  const f = freshStory(); if (s && typeof s === 'object') Object.assign(f, Object.fromEntries(Object.entries(s).filter(([k, v]) => k in f && typeof v === typeof (f as unknown as Record<string, unknown>)[k])));
  p.story = f; return f;
}
/** tolerant copy of whatever was stored, for the store's sanitize; null when unusable */
export function sanitizeStory(raw: unknown): StorySave | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>, f = freshStory();
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
  for (const [k, v] of Object.entries(obj(r.trust))) if (typeof v === 'number' && isFinite(v)) f.trust[k] = Math.max(0, Math.min(999, v));
  for (const [k, v] of Object.entries(obj(r.places))) { const o = obj(v); if (typeof o.name === 'string' && typeof o.kind === 'string') f.places[k] = { name: o.name, kind: o.kind as PlaceKind }; }
  for (const [k, v] of Object.entries(obj(r.met))) { const o = obj(v); if (typeof o.name === 'string') f.met[k] = { name: o.name, role: String(o.role ?? ''), trait: String(o.trait ?? ''), placeId: String(o.placeId ?? ''), color: Number(o.color) || 0xffffff, n: Number(o.n) || 0, ok: Number(o.ok) || 0, tag: String(o.tag ?? 'ok') }; }
  for (const [k, v] of Object.entries(obj(r.chains))) { const o = obj(v); if (typeof o.title === 'string') f.chains[k] = { title: o.title, who: String(o.who ?? ''), role: String(o.role ?? ''), placeId: String(o.placeId ?? ''), step: Math.max(0, Math.min(3, Number(o.step) || 0)), reward: String(o.reward ?? '') }; }
  if (Array.isArray(r.jobs)) f.jobs = r.jobs.filter(j => j && typeof j === 'object' && typeof (j as Record<string, unknown>).title === 'string').slice(-30) as StorySave['jobs'];
  if (Array.isArray(r.lit)) f.lit = r.lit.filter(l => l && isFinite((l as Record<string, number>).x) && isFinite((l as Record<string, number>).z)).slice(-48) as StorySave['lit'];
  if (Array.isArray(r.revealed)) f.revealed = r.revealed.filter(l => l && typeof (l as Record<string, unknown>).id === 'string' && isFinite((l as Record<string, number>).x)).slice(-80) as StorySave['revealed'];
  f.voucher = typeof r.voucher === 'number' && isFinite(r.voucher) ? Math.max(0, Math.min(90, r.voucher)) : 0;
  return f;
}
