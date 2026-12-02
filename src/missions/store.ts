// Profile and progression. One localStorage key, versioned, tolerant of anything it finds there.
//
// Level curve: cumulative xp needed to BE level L is  100 * (L-1)^1.6
//   L2 = 100, L3 = 303, L4 = 580, L5 = 919, L8 = 2250, L10 = 3363, L15 = 6820, L20 = 11117 ...
// A tier 1 mission pays about 45-70 xp, so level 2 comes after two missions and each level then takes a few more.
import type { Form, Profile, Store } from '../core/contract';
import { sanitizeStory } from './story';

export const SAVE_KEY = 'shiftlands.profile';
const FORMS: Form[] = ['car', 'bike', 'boat', 'jet'];

export function xpForLevel(l: number): number { return l <= 1 ? 0 : Math.round(100 * Math.pow(l - 1, 1.6)); }
export function levelFromXp(xp: number): number {
  let l = Math.max(1, Math.floor(Math.pow(Math.max(0, xp) / 100, 1 / 1.6)) + 1);
  while (xpForLevel(l + 1) <= xp) l++;
  while (l > 1 && xpForLevel(l) > xp) l--;
  return l;
}

type Defaults = { seed: number; equipped: Record<Form, string>; owned: string[] };

function fresh(d: Defaults): Profile {
  return {
    version: 1, seed: d.seed, cash: 150, xp: 0, level: 1,
    owned: d.owned.slice(), equipped: { ...d.equipped },
    discovered: [],
    stats: { distance: 0, missions: 0, airtime: 0, topSpeed: 0, playtime: 0 },
    settings: { quality: 'auto', sound: true, units: 'kmh', invertY: false },
  };
}
const num = (v: unknown, d: number, lo = 0, hi = 1e12) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const strs = (v: unknown, d: string[]) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, 5000) : d);

/** Merge whatever was stored over a fresh profile, field by field. Returns null when it is not a profile at all. */
function sanitize(raw: unknown, d: Defaults): Profile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  if (r.version !== 1) return null;
  const p = fresh(d);
  p.seed = num(r.seed, d.seed, -2147483648, 4294967295);
  p.cash = Math.floor(num(r.cash, p.cash)); p.xp = Math.floor(num(r.xp, 0)); p.level = levelFromXp(p.xp);
  p.owned = strs(r.owned, p.owned); for (const id of d.owned) if (!p.owned.includes(id)) p.owned.push(id);
  if (r.equipped && typeof r.equipped === 'object') for (const f of FORMS) if (typeof r.equipped[f] === 'string') p.equipped[f] = r.equipped[f];
  p.discovered = strs(r.discovered, []);
  const s = r.stats && typeof r.stats === 'object' ? r.stats : {};
  p.stats = { distance: num(s.distance, 0), missions: Math.floor(num(s.missions, 0)), airtime: num(s.airtime, 0), topSpeed: num(s.topSpeed, 0), playtime: num(s.playtime, 0) };
  const t = r.settings && typeof r.settings === 'object' ? r.settings : {};
  p.settings = {
    quality: t.quality === 'low' || t.quality === 'high' ? t.quality : 'auto', sound: t.sound !== false,
    units: t.units === 'mph' ? 'mph' : 'kmh', invertY: t.invertY === true,
  };
  const l = r.last;
  if (l && typeof l === 'object' && isFinite(l.x) && isFinite(l.z) && FORMS.includes(l.form)) p.last = { x: l.x, z: l.z, yaw: num(l.yaw, 0, -100, 100), form: l.form };
  const st = sanitizeStory(r.story); if (st) p.story = st; // round 6; older saves have none and get one on first use
  if (Array.isArray(r.jumps)) p.jumps = strs(r.jumps, []); if (Array.isArray(r.tokens)) p.tokens = strs(r.tokens, []); // round 17
  return p;
}

function storage(): Storage | null { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } }

export type StoreImpl = Store & { /** mark dirty without notifying listeners (for stats and last position) */ touch(): void;
  /** (round 6) cash paid back by a garage voucher on the last purchase, 0 if none */ readonly refund: number };

export function createStore(defaults: Defaults): Store {
  let profile: Profile = fresh(defaults);
  try {
    const ls = storage(); const txt = ls?.getItem(SAVE_KEY);
    if (txt) profile = sanitize(JSON.parse(txt), defaults) ?? profile;
  } catch { /* corrupt: keep the fresh profile */ }

  const listeners = new Set<(p: Profile) => void>();
  let lastSpend = 0, refund = 0; // a storyline voucher pays part of the next garage purchase back: main.ts buys with spend() then own()
  let dirty = false, timer: ReturnType<typeof setTimeout> | null = null;

  const save = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty) return;
    try { storage()?.setItem(SAVE_KEY, JSON.stringify(profile)); dirty = false; } catch { /* quota or private mode: try again next change */ }
  };
  const touch = () => { dirty = true; if (!timer) timer = setTimeout(() => { timer = null; save(); }, 3000); };
  const emit = () => { touch(); for (const cb of listeners) { try { cb(profile); } catch (e) { console.error(e); } } };

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  }

  const store: StoreImpl = {
    get profile() { return profile; },
    levelProgress() {
      const l = profile.level, a = xpForLevel(l), b = xpForLevel(l + 1);
      // next = cumulative xp at which the next level is reached; into = 0..1 through this level
      return { level: l, into: Math.min(1, Math.max(0, (profile.xp - a) / (b - a))), next: b };
    },
    earn(cash, xp) {
      profile.cash += Math.max(0, Math.round(cash)); profile.xp += Math.max(0, Math.round(xp));
      profile.level = levelFromXp(profile.xp); emit();
    },
    spend(cash) { if (cash < 0 || cash > profile.cash) return false; profile.cash -= Math.round(cash); lastSpend = Math.round(cash); emit(); return true; },
    own(id) {
      if (profile.owned.includes(id)) return;
      profile.owned.push(id); refund = 0;
      const v = profile.story?.voucher ?? 0;
      if (v > 0 && lastSpend > 0) { refund = Math.round(lastSpend * v / 100); profile.cash += refund; profile.story!.voucher = 0; }
      lastSpend = 0; emit();
    },
    get refund() { return refund; },
    patch(p) {
      Object.assign(profile, p);
      if (p.xp !== undefined) profile.level = levelFromXp(profile.xp);
      emit();
    },
    save() { dirty = true; save(); },
    reset() { profile = fresh(defaults); dirty = true; save(); emit(); },
    onChange(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    touch,
  };
  return store;
}
