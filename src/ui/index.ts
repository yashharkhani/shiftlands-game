// Shiftlands UI: plain DOM + 2D canvas over the game canvas. See the contract (UI, UIDeps) in src/core/contract.ts.
import { animate, stagger } from 'animejs';
import type { ActiveMission, Contact, Form, GameEvent, Journal, Marker, Mission, PlayerState, RadioLine, Screen, UI, UIDeps, Variant } from '../core/contract';
import { FORMS } from '../core/contract';
import { FORM_NAMES, MISSION_NAMES, STAR, svg } from './icons';
import { BigMap, MapMarker, Minimap, TileCache, routeAhead, ROUTE_MISSION, ROUTE_WAYPOINT, type MapRoute } from './maptiles';
import { CSS } from './style';

// ------------------------------------------------------------------ touch input (not in the contract: main.ts reads this)
export interface TouchState { throttle: number; steer: number; pitch: number; boost: boolean; brake: number }
const TS: TouchState = { throttle: 0, steer: 0, pitch: 0, boost: false, brake: 0 };
let touchMode = false, touchLive = false;
const touchListeners = new Set<(on: boolean) => void>();
/** Force on-screen controls on or off (they are on by default for coarse pointers). */
export function setTouchMode(on: boolean) { touchMode = on; touchListeners.forEach(f => f(on)); }
/** Current on-screen control state while the play screen is up on a touch device, else null. steer +1 = right, pitch +1 = nose up. */
export function touchInput(): TouchState | null { return touchMode && touchLive ? TS : null; }

// ------------------------------------------------------------------ interface sounds (main.ts forwards these to audio.ui)
export type UiSound = 'move' | 'select' | 'back' | 'deny' | 'buy';
let soundCb: ((k: UiSound) => void) | null = null;
/** Register the one callback that plays interface sounds. */
export function onUiSound(cb: (kind: UiSound) => void): void { soundCb = cb; }

// ------------------------------------------------------------------ small helpers
type El = HTMLElement;
function h(tag: string, cls = '', text = '', id = ''): El { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; if (id) e.id = id; return e; }
function hh(tag: string, cls: string, html: string, id = ''): El { const e = h(tag, cls, '', id); e.innerHTML = html; return e; }
const $ = <T extends El = El>(root: El, sel: string) => root.querySelector(sel) as T;
function setText(e: El, v: string) { const a = e as El & { _t?: string }; if (a._t !== v) { a._t = v; e.textContent = v; } }
function setShown(e: El, on: boolean, display = 'block') { const a = e as El & { _s?: boolean }; if (a._s !== on) { a._s = on; e.style.display = on ? display : 'none'; } }
function setCls(e: El, c: string, on: boolean) { if (e.classList.contains(c) !== on) e.classList.toggle(c, on); }
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US');
const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const hex = (c: number) => '#' + (c >>> 0).toString(16).padStart(6, '0').slice(-6);
const initials = (n: string) => n.split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase();
/** a round badge with someone's initials in their colour */
const avatar = (c: { name: string; color: number }, cls = 'av') => `<span class="${cls}" style="background:${hex(c.color)}">${esc(initials(c.name))}</span>`;
const CARGO_WORD: Record<string, string> = { fragile: 'Fragile', urgent: 'Urgent', perishable: 'Perishable', passenger: 'Passenger' };
const CARGO_TIP: Record<string, string> = { fragile: 'knocks and hard landings cost pay', urgent: 'pays more the sooner it arrives', perishable: 'fresh for half the clock, then loses value', passenger: 'smooth rides tip well; they hate air time' };
const fmtClock = (s: number) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const fmtTime = (s: number) => { const m = Math.floor(s / 60); return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`; };
const FORM_KEY: Record<Form, string> = { car: '1', bike: '2', boat: '3', jet: '4' };
const PLACE_NAMES: Record<string, string> = { town: 'Town', dock: 'Dock', airstrip: 'Airstrip', peak: 'Peak', landmark: 'Landmark' };
const BIOME_NAMES: Record<string, string> = { desert: 'Desert flats', grassland: 'Grassland', forest: 'Forest', alpine: 'Highlands', coast: 'Coast' };
const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const LS_ONBOARD = 'shiftlands.ui.onboard';
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

/** fade/slide children in; falls back to clearing inline styles in case nothing ticks the animation clock */
function appear(targets: El | El[] | NodeListOf<Element>, dy = 14, delay = 50) {
  const list = (targets instanceof HTMLElement ? [targets] : Array.from(targets)) as El[];
  if (!list.length) return;
  if (reduced) { list.forEach(e => { e.style.opacity = ''; e.style.transform = ''; }); return; }
  animate(list, { opacity: [0, 1], translateY: [dy, 0], duration: 520, delay: stagger(delay), ease: 'outExpo' });
  setTimeout(() => list.forEach(e => { e.style.opacity = ''; e.style.transform = ''; }), 520 + delay * list.length + 350);
}
function countUp(e: El, to: number, fmt: (n: number) => string, delay = 0, dur = 1100) {
  e.textContent = fmt(0);
  if (reduced || to <= 0) { e.textContent = fmt(to); return; }
  const o = { v: 0 };
  animate(o, { v: to, duration: dur, delay, ease: 'outExpo', onUpdate: () => { e.textContent = fmt(Math.round(o.v)); } });
  setTimeout(() => { e.textContent = fmt(to); }, delay + dur + 300);
}

/** what a variant changes, as up to three short phrases */
function shapeWords(v: Variant): string {
  const s = v.shape; if (!s) return 'Stock shape';
  const o: string[] = [], n = (k: string) => s[k];
  const has = (k: string) => n(k) !== undefined;
  if (v.form === 'car') {
    if (n('ride') > 0.04) o.push('Lifted'); else if (n('ride') < -0.005) o.push('Lowered');
    if (n('wing') === 0) o.push('No wing'); else if (n('wing') === 2) o.push('Tall wing'); else if (n('wing') === 3) o.push('Ducktail');
    if (n('flares')) o.push('Wide arches'); if (n('splitter')) o.push('Splitter'); if (n('scoop')) o.push('Roof scoop'); if (n('lamps')) o.push('Lamp bar');
  } else if (v.form === 'bike') {
    if (n('fairing') === 0) o.push('Naked'); else if (n('fairing') === 1) o.push('Half fairing');
    if (n('dirt')) o.push('Knobby tyres'); if (n('bars') === 1) o.push('Raised bars'); else if (n('bars') === 2) o.push('Flat bars');
    if (n('screen') > 1.2) o.push('Tall screen'); if (n('bags')) o.push('Hard bags'); if (has('tail')) o.push(n('tail') < 1 ? 'Short tail' : 'Long tail');
  } else if (v.form === 'boat') {
    if (has('length')) o.push(n('length') < 1 ? 'Short hull' : 'Long hull'); if (n('beam') > 1.02) o.push('Wide beam');
    if (n('top') === 0) o.push('Open deck'); else if (n('top') === 2) o.push('Hardtop');
    if (has('motors')) o.push(n('motors') + (n('motors') === 1 ? ' motor' : ' motors'));
  } else {
    if (n('canards')) o.push('Canards'); if (n('stores') === 1) o.push('Drop tanks'); else if (n('stores') === 2) o.push('Tip pods');
    if (n('span') > 1) o.push('Long wings'); else if (n('span') < 1) o.push('Short wings'); if (n('sweep') > 1.1) o.push('Swept wings'); else if (n('sweep') < 0.8) o.push('Straight wings');
    if (n('nose') > 1.2) o.push('Long nose'); if (n('fins') === 1) o.push('One fin');
  }
  return o.length ? o.slice(0, 3).join(' · ') : 'Stock shape';
}

let styled = false;
function injectStyle() { if (styled) return; styled = true; const s = document.createElement('style'); s.dataset.ui = 'shiftlands'; s.textContent = CSS; document.head.append(s); }

interface Scr { el: El; enter?: () => void; exit?: () => void; key?: (e: KeyboardEvent) => boolean }

export function createUI(root: HTMLElement, deps: UIDeps): UI {
  injectStyle();
  const { world, missions, store, garage, variants, actions } = deps;
  const sl = h('div', 'sl'); root.append(sl);
  const setTouchClass = (on: boolean) => sl.classList.toggle('touch', on);
  if (typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches)) touchMode = true;
  try { const q = new URLSearchParams(location.search).get('touch'); if (q === '1') touchMode = true; else if (q === '0') touchMode = false; } catch { /* ignore */ }
  setTouchClass(touchMode); touchListeners.add(setTouchClass);

  let screen: Screen = 'loading';
  let lastP: PlayerState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, form: 'car', busy: false, alt: 0, grounded: true, onWater: false, onRoad: true, boosting: false };
  let garageFrom: Screen = 'title', mapFrom: Screen = 'play', journalFrom: Screen = 'play';
  const prof = () => store.profile;
  const discovered = () => new Set(prof().discovered);
  const speedUnit = () => prof().settings.units === 'mph' ? 'mph' : 'km/h';
  const speedOf = (s: number) => Math.round(Math.abs(s) * (prof().settings.units === 'mph' ? 2.23694 : 3.6));
  const distText = (m: number) => prof().settings.units === 'mph' ? (m < 160 ? Math.round(m * 3.281) + ' ft' : (m / 1609.34).toFixed(1) + ' mi') : (m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1) + ' km');
  let sndSkip = false;
  const snd = (k: UiSound) => { if (prof().settings.sound !== false) soundCb?.(k); };
  const patchSettings = (p: Partial<ReturnType<typeof prof>['settings']>) => store.patch({ settings: { ...prof().settings, ...p } });

  const cache = new TileCache(world);
  const screens = {} as Record<Screen, Scr>;
  const navKeys = (e: KeyboardEvent, scope: El) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
    const bs = Array.from(scope.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(b => b.offsetParent !== null && b.closest('.menu,.panel,.set'));
    if (!bs.length) return false;
    const i = bs.indexOf(document.activeElement as HTMLButtonElement);
    bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus(); snd('move'); return true;
  };

  // ================================================================== settings panel (title + pause)
  function buildSettings(onBack: () => void) {
    const el = h('div', 'panel'); el.append(h('div', 'lbl', 'Shiftlands'), h('h2', '', 'Settings'));
    const set = h('div', 'set'); el.append(set);
    const rows: { refresh: () => void }[] = [];
    const seg = (label: string, opts: [string, string][], get: () => string, put: (v: string) => void) => {
      const r = h('div', 'r'); r.append(h('span', '', label)); const g = h('div', 'seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); r.append(g);
      const btns = opts.map(([v, t]) => { const b = h('button', '', t) as HTMLButtonElement; b.onclick = () => { put(v); refresh(); }; g.append(b); return [v, b] as const; });
      const refresh = () => btns.forEach(([v, b]) => b.setAttribute('aria-pressed', String(get() === v)));
      rows.push({ refresh }); set.append(r);
    };
    seg('Quality', [['auto', 'Auto'], ['low', 'Low'], ['high', 'High']], () => prof().settings.quality, v => { actions.setQuality(v as 'auto'); patchSettings({ quality: v as 'auto' }); });
    seg('Speed units', [['kmh', 'km/h'], ['mph', 'mph']], () => prof().settings.units, v => patchSettings({ units: v as 'kmh' }));
    seg('Sound', [['on', 'On'], ['off', 'Off']], () => prof().settings.sound === false ? 'off' : 'on', v => patchSettings({ sound: v === 'on' }));
    seg('Invert flight pitch', [['off', 'Off'], ['on', 'On']], () => prof().settings.invertY ? 'on' : 'off', v => patchSettings({ invertY: v === 'on' }));
    let cam = 'chase';
    seg('Camera', [['chase', 'Chase'], ['hood', 'Hood'], ['far', 'Far']], () => cam, v => { cam = v; actions.setCamera(v as 'chase'); });
    const back = h('button', '', 'Back') as HTMLButtonElement; back.innerHTML = svg('back') + 'Back'; back.onclick = onBack; back.dataset.snd = 'back';
    const row = h('div', 'row'); row.append(back); el.append(row);
    return { el, refresh: () => rows.forEach(r => r.refresh()), back };
  }

  // ================================================================== loading
  {
    const el = hh('div', 'scr', `<div class="c"><h1>Shiftlands</h1><div class="bar"><i></i></div><p></p></div>`, 'sl-loading');
    screens.loading = { el };
  }
  const loadBar = () => $(screens.loading.el, '.bar i'), loadText = () => $(screens.loading.el, 'p');

  // ================================================================== title
  const title = (() => {
    const el = h('div', 'scr', '', 'sl-title');
    const art = h('div', 'art'); el.append(art, h('div', 'scrim'));
    const img = new Image(); img.onload = () => { art.style.backgroundImage = `url(${img.src})`; art.classList.add('on'); }; img.src = `${import.meta.env.BASE_URL}img/title.webp`;
    const col = h('div', 'col'); el.append(col);
    const main = h('div', 'view');
    main.append(h('div', 'lbl eyebrow', 'Open-world · one vehicle · four forms'), h('h1', '', 'Shiftlands'), h('p', 'lbl tag', 'Car · Bike · Boat · Jet. Infinite country. Missions that never run out.'));
    const menu = h('div', 'menu'); main.append(menu);
    const mk = (label: string, fn: () => void, sub = '') => { const b = h('button', '') as HTMLButtonElement; b.innerHTML = `${label}${sub ? `<small>${sub}</small>` : ''}`; b.onclick = fn; menu.append(b); return b; };
    const bCont = mk('Continue', () => { actions.play(); ui.show('play'); });
    mk('New game', () => view('new'));
    mk('Garage', () => { garageFrom = 'title'; ui.show('garage'); });
    mk('Settings', () => view('settings'));
    const ctl = hh('div', 'ctl glass', `<b>W A S D</b><span>drive and steer</span><b>Shift / Space</b><span>boost / brake</span><b>1 2 3 4</b><span>car, bike, boat, jet</span><b>Enter</b><span>start a mission</span><b>M</b><span>big map</span><b>Esc</b><span>pause</span>`);
    main.append(ctl);

    // new game
    const nw = h('div', 'view panel'); nw.style.display = 'none';
    const nwH = h('h2', '', 'New game'), nwP = h('p', '');
    const seedBox = h('div', 'seed'); seedBox.append(h('label', 'lbl', 'World seed'));
    const seed = document.createElement('input'); seed.type = 'text'; seed.inputMode = 'numeric'; seed.maxLength = 12; seed.setAttribute('aria-label', 'World seed'); seed.autocomplete = 'off'; seedBox.append(seed);
    const dice = h('button', '') as HTMLButtonElement; dice.textContent = 'Random seed'; dice.onclick = () => { seed.value = String(Math.floor(Math.random() * 1e6)); };
    const go = h('button', 'go') as HTMLButtonElement, cancel = h('button', '') as HTMLButtonElement; cancel.textContent = 'Cancel'; cancel.dataset.snd = 'back'; cancel.onclick = () => view('main');
    const nrow = h('div', 'row'); nrow.append(go, dice, cancel);
    nw.append(h('div', 'lbl', 'New game'), nwH, nwP, seedBox, nrow);
    go.onclick = () => {
      const t = seed.value.trim(); let n = /^\d+$/.test(t) ? parseInt(t, 10) : 0;
      if (!/^\d+$/.test(t) && t) for (let i = 0; i < t.length; i++) n = (Math.imul(n, 31) + t.charCodeAt(i)) >>> 0;
      if (!t) n = Math.floor(Math.random() * 1e6);
      lsSet(LS_ONBOARD, '0'); ob.reset(); actions.newGame(n); actions.play(); ui.show('play');
    };
    const st = buildSettings(() => view('main')); st.el.style.display = 'none'; st.el.classList.add('view');
    col.append(main, nw, st.el);
    let cur = 'main';
    const hasSave = () => !!prof().last;
    function view(v: string) {
      cur = v; main.style.display = v === 'main' ? '' : 'none'; nw.style.display = v === 'new' ? '' : 'none'; st.el.style.display = v === 'settings' ? '' : 'none';
      if (v === 'new') {
        seed.value = String(Math.floor(Math.random() * 1e6));
        const save = hasSave();
        nwH.textContent = save ? 'Start over?' : 'New game';
        nwP.textContent = save ? `This replaces your saved progress: level ${prof().level}, ${money(prof().cash)}. The old world is kept only if you Cancel.` : 'The seed decides the whole country, for ever. The same seed gives the same world.';
        nwP.classList.toggle('warn', save); go.textContent = save ? 'Replace save and start' : 'Start';
        seed.focus();
      }
      if (v === 'settings') st.refresh();
      if (v === 'main') focusFirst();
      appear(col.querySelectorAll(`.view:not([style*="none"]) > *`) as NodeListOf<El>, 10, 35);
    }
    function focusFirst() { (bCont.style.display !== 'none' ? bCont : (menu.children[1] as HTMLElement)).focus({ preventScroll: true }); }
    const scr: Scr = {
      el,
      enter() {
        bCont.style.display = hasSave() ? '' : 'none'; view('main');
        appear(el.querySelectorAll('.col .eyebrow, .col h1, .col .tag, .col .menu > button, .col .ctl') as NodeListOf<El>, 18, 60);
      },
      key(e) {
        if (e.key === 'Escape') { if (cur !== 'main') { view('main'); return true; } return false; }
        if (cur === 'main') return navKeys(e, menu);
        if (cur === 'settings') return navKeys(e, st.el);
        if (cur === 'new' && e.key === 'Enter' && e.target === seed) { go.click(); return true; }
        return false;
      },
    };
    return scr;
  })();
  screens.title = title;

  // ================================================================== pause
  const pause = (() => {
    const el = h('div', 'scr', '', 'sl-pause'); el.append(h('div', 'scrim'));
    const col = h('div', 'col'); el.append(col);
    const main = h('div', 'view'); main.append(h('div', 'lbl', 'Shiftlands'), h('h1', '', 'Paused'));
    const menu = h('div', 'menu'); main.append(menu);
    const mk = (label: string, icon: string, fn: () => void, cls = '') => { const b = h('button', cls) as HTMLButtonElement; b.innerHTML = svg(icon) + label; b.onclick = fn; menu.append(b); return b; };
    const bRes = mk('Resume', 'bolt', () => resume());
    mk('Garage', 'car', () => { garageFrom = 'pause'; ui.show('garage'); });
    mk('Map', 'map', () => { mapFrom = 'pause'; ui.show('map'); });
    mk('Journal', 'book', () => { journalFrom = 'pause'; ui.show('journal'); });
    mk('Settings', 'gear', () => view('settings'));
    mk('Recover vehicle', 'locate', () => { actions.reset(); resume(); });
    mk('Quit to title', 'back', () => { store.save(); actions.pause(false); ui.show('title'); }, 'sub');
    const st = buildSettings(() => view('main')); st.el.style.display = 'none';
    col.append(main, st.el);
    let cur = 'main';
    function view(v: string) { cur = v; main.style.display = v === 'main' ? '' : 'none'; st.el.style.display = v === 'settings' ? '' : 'none'; if (v === 'settings') st.refresh(); else bRes.focus(); }
    function resume() { actions.pause(false); ui.show('play'); }
    return {
      el, resume,
      enter() { view('main'); appear(col.querySelectorAll('.lbl,h1,.menu>button') as NodeListOf<El>, 12, 40); },
      key(e: KeyboardEvent) {
        if (e.key === 'Escape') { if (cur !== 'main') view('main'); else resume(); return true; }
        return navKeys(e, cur === 'main' ? menu : st.el);
      },
    } as Scr & { resume(): void };
  })();
  screens.pause = pause;

  // ================================================================== garage
  const gar = (() => {
    const el = h('div', 'scr', '', 'sl-garage'); el.append(h('div', 'scrim'));
    const top = h('div', 'top'); el.append(top);
    const back = h('button', '') as HTMLButtonElement; back.innerHTML = svg('back') + 'Back'; back.onclick = () => leave(); back.dataset.snd = 'back';
    const tabs = h('div', 'tabs'); tabs.setAttribute('role', 'tablist');
    const wallet = h('div', 'wallet'); wallet.innerHTML = '<span class="lbl"></span><b></b>';
    top.append(back, h('h1', '', 'Garage'), tabs, wallet);
    const bottom = h('div', 'bottom'); el.append(bottom);
    const act = h('div', 'act'), cards = h('div', 'cards'); bottom.append(act, cards);
    let form: Form = 'car', sel: string | null = null, msg = '', bad = false;
    const tabBtns = FORMS.map(f => { const b = h('button', '') as HTMLButtonElement; b.setAttribute('role', 'tab'); b.innerHTML = `${svg(f)}${FORM_NAMES[f]}<kbd>${FORM_KEY[f]}</kbd>`; b.onclick = () => pickForm(f); tabs.append(b); return b; });
    const list = () => variants.filter(v => v.form === form);
    const owned = (v: Variant) => v.price === 0 || prof().owned.includes(v.id);
    const cur = () => variants.find(v => v.id === sel) ?? list()[0];
    function pickForm(f: Form, keepSel = false) {
      if (form !== f && screen === 'garage') snd('move'); form = f; if (!keepSel) { sel = garage.equipped(f)?.id ?? list()[0]?.id ?? null; msg = ''; }
      render(); cards.scrollLeft = 0; const s = cards.querySelector('[aria-pressed=true]') as El | null; s?.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    function pickVariant(id: string) { if (sel !== id) snd('move'); sel = id; msg = ''; render(); }
    function render() {
      tabBtns.forEach((b, i) => b.setAttribute('aria-selected', String(FORMS[i] === form)));
      const p = prof(); const eqId = garage.equipped(form)?.id;
      setText($(wallet, 'b'), `${money(p.cash)}  ·  LV ${p.level}`); setText($(wallet, '.lbl'), 'Cash · level');
      cards.replaceChildren(...list().map(v => {
        const own = owned(v), locked = !own && v.level > p.level, poor = !own && !locked && p.cash < v.price;
        const b = h('button', 'vc' + (locked ? ' locked' : '')) as HTMLButtonElement; b.setAttribute('aria-pressed', String(v.id === sel));
        const stat = (k: string, n: number) => `<span>${k}</span><i><b style="width:${Math.max(0, Math.min(10, n)) * 10}%"></b></i>`;
        const swatch = `<span style="display:inline-flex;gap:3px">${[v.paint.body, v.paint.trim, v.paint.accent].map(c => `<span style="width:9px;height:9px;border-radius:50%;background:#${c.toString(16).padStart(6, '0')};border:1px solid rgba(255,246,234,.4)"></span>`).join('')}</span>`;
        b.innerHTML = `<span class="n"><span>${v.name}</span>${swatch}</span><span class="b">${v.blurb}</span><span class="sh">${shapeWords(v)}</span><span class="st">${stat('SPD', v.card.speed)}${stat('ACC', v.card.accel)}${stat('HND', v.card.handling)}</span>` +
          `<span class="pr ${own ? 'own' : locked ? 'lock' : poor ? 'poor' : 'buy'}">${own ? svg('check') + 'Owned' : locked ? svg('lock') + 'Locked: level ' + v.level : poor ? money(v.price) + '<small>need ' + money(v.price - p.cash) + ' more</small>' : money(v.price)}${v.id === eqId ? '<span class="eq">Equipped</span>' : ''}</span>`;
        b.onclick = () => pickVariant(v.id);
        return b;
      }));
      const v = cur(); act.replaceChildren();
      if (!v) return;
      const own = owned(v), isEq = v.id === eqId, locked = !own && v.level > p.level;
      act.append(h('span', 'nm', v.name));
      const btn = h('button', isEq ? '' : own ? 'go' : 'hot') as HTMLButtonElement; btn.id = 'g-act';
      if (isEq) { btn.innerHTML = svg('check') + 'Equipped'; btn.disabled = true; }
      else if (own) { btn.innerHTML = 'Equip'; btn.onclick = () => doEquip(v); }
      else { btn.innerHTML = locked ? svg('lock') + `Locked: level ${v.level}` : `Buy  ${money(v.price)}`; btn.onclick = () => doBuy(v); if (locked) { btn.setAttribute('aria-disabled', 'true'); btn.className = 'lockbtn'; } }
      act.append(btn);
      const vch = p.story?.voucher ?? 0;
      const m = h('span', 'msg' + (bad ? ' bad' : ''), msg || (locked ? `Needs level ${v.level}` : !own && vch > 0 ? `Voucher: ${vch}% back (${money(v.price * vch / 100)})` : '')); m.setAttribute('role', 'status'); if (locked && !msg) m.classList.add('bad'); act.append(m);
    }
    function doEquip(v: Variant) { actions.equip(v.id); msg = ''; bad = false; render(); }
    function doBuy(v: Variant) {
      const p = prof(); bad = true;
      if (p.level < v.level) msg = `Reach level ${v.level} to buy this (you are level ${p.level}).`;
      else if (p.cash < v.price) msg = `Not enough cash: ${money(v.price - p.cash)} short.`;
      else if (actions.buy(v.id)) { const rf = (store as unknown as { refund?: number }).refund ?? 0; msg = rf > 0 ? `Bought. Your voucher paid back ${money(rf)}. Press Equip to use it.` : 'Bought. Press Equip to use it.'; bad = false; }
      else msg = 'Cannot buy this right now.';
      sndSkip = true; snd(bad ? 'deny' : 'buy');
      render();
      if (!bad) animate($(act, '.msg'), { opacity: [0, 1], duration: 400 });
    }
    function leave() { ui.show(garageFrom); }
    store.onChange(() => { if (screen === 'garage') render(); });
    return {
      el, get preview() { return screen === 'garage' ? (cur()?.id ?? null) : null; },
      enter() { pickForm(FORMS.includes(lastP.form) ? lastP.form : 'car'); appear([top, bottom], 12, 80); (cards.querySelector('[aria-pressed=true]') as El | null)?.focus({ preventScroll: true }); },
      key(e: KeyboardEvent) {
        if (e.key === 'Escape') { leave(); return true; }
        if (e.key >= '1' && e.key <= '4') { pickForm(FORMS[+e.key - 1]); return true; }
        const l = list(); const i = l.findIndex(v => v.id === sel);
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          const n = l[Math.max(0, Math.min(l.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))]; if (n) { pickVariant(n.id); const b = cards.querySelectorAll<El>('.vc')[l.indexOf(n)]; b?.focus({ preventScroll: true }); b?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: reduced ? 'auto' : 'smooth' }); }
          return true;
        }
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement && e.target.id === 'g-act')) { const b = act.querySelector<HTMLButtonElement>('button:not(:disabled)'); b?.click(); return true; }
        return false;
      },
    } as Scr & { readonly preview: string | null };
  })();
  screens.garage = gar;

  // ================================================================== play (HUD)
  const play = el0();
  function el0() { return h('div', 'scr', '', 'sl-play'); }
  play.innerHTML = `
  <div class="hud glass" id="h-mission" style="display:none"><div class="k"><span class="mi"></span><span class="lbl mk"></span></div><div class="t"></div><div class="o"></div>
    <div class="hb"><i></i></div>
    <div class="cg"><span class="cgk"></span><span class="cgl"></span><div class="cgb"><i></i></div><b class="cgv"></b></div>
    <div class="r"><div class="num clock"></div><div class="rp" style="display:none"><div class="lbl">Place</div><div class="num rpn" style="font-size:22px"></div></div><div class="cp"><div class="lbl">Checkpoints</div><div class="num cpn" style="font-size:22px"></div><div class="pips"></div></div></div></div>
  <div class="hud glass" id="h-offer" style="display:none"><div class="k"><span class="mi"></span><span class="lbl mk"></span><span class="sty"></span></div>
    <div class="who"></div><div class="t"></div><p class="mem"></p><p class="brief"></p><p class="how"></p><div class="chips"></div>
    <div class="meta"><div><span>Vehicle</span><b class="mf"></b></div><div><span>Length</span><b class="ml"></b></div><div><span>Reward</span><b class="mr"></b></div><div><span>Clock</span><b class="mt"></b></div></div>
    <button class="go" id="o-start"></button></div>
  <div class="hud" id="h-radio" aria-live="polite"></div>
  <div class="hud" id="h-stats"><div class="num cash"></div><div class="lv"><span class="lbl lvt"></span><div class="bar"><i></i></div></div>
    <div class="wanted" style="display:none"><div class="stars">${'<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/></svg>'.repeat(5)}</div>
      <div class="bust"><span class="lbl">Busting</span><div class="bb"><i></i></div></div></div><div class="fps lbl"></div></div>
  <div id="h-busted" class="hud" aria-live="assertive"><b>Busted</b><span class="lbl"></span></div>
  <div class="hud" id="h-speed"><div><span class="num v">0</span><span class="u">km/h</span></div><div class="f"><span class="fi"></span><b class="fn"></b><span class="fb"></span></div><div class="hp" aria-label="Vehicle health"><i></i></div><div class="fk" role="group" aria-label="Vehicle form"></div></div>
  <div class="hud" id="h-map"><canvas aria-label="Minimap"></canvas></div><div class="hud" id="h-place"></div>
  <div id="h-center" class="hud"><div id="h-toasts" aria-live="polite"></div></div>
  <div id="h-wrong" class="hud"></div>
  <div id="h-result" class="glass" role="dialog" aria-label="Mission result"></div>
  <div id="h-tip" class="hud"><span class="tick">${svg('check')}</span><span class="n"></span><span class="tx"></span><button>Skip</button></div>
  <div class="tc" id="t-pad"><span style="left:50%;top:6px;transform:translateX(-50%)">UP</span><span style="left:50%;bottom:6px;transform:translateX(-50%)">DN</span><span style="left:8px;top:50%;transform:translateY(-50%)">L</span><span style="right:8px;top:50%;transform:translateY(-50%)">R</span><i></i></div>
  <div class="tc" id="t-btns"><button class="tb" id="t-gas">Gas</button><button class="tb" id="t-brk">Brake</button><button class="tb" id="t-bst">Boost</button></div>
  <div class="tmenu"><button id="t-map" aria-label="Map">${svg('map')}</button><button id="t-pause" aria-label="Pause">${svg('pause')}</button></div>`;
  const P = (s: string) => $(play, s);
  const hWanted = P('#h-stats .wanted'), hStars = Array.from(P('#h-stats .stars').children) as El[], hBust = P('#h-stats .bust'), hBustBar = P('#h-stats .bb i'), hBusted = P('#h-busted');
  const hMission = P('#h-mission'), hOffer = P('#h-offer'), hStats = P('#h-stats'), hWrong = P('#h-wrong'), hResult = P('#h-result'), hTip = P('#h-tip'), hToasts = P('#h-toasts');
  const speedEl = P('#h-speed .v'), unitEl = P('#h-speed .u'), fk = P('#h-speed .fk'), placeEl = P('#h-place');
  const fkBtns = FORMS.map(f => { const b = hh('button', '', `${svg(f)}<span>${FORM_KEY[f]}</span>`) as HTMLButtonElement; b.setAttribute('aria-label', `${FORM_NAMES[f]} (${FORM_KEY[f]})`); b.onclick = () => actions.setForm(f); fk.append(b); return b; });
  const miniCv = P('#h-map canvas') as unknown as HTMLCanvasElement;
  const mini = new Minimap(miniCv, cache);
  screens.play = { el: play };

  // touch controls
  {
    const pad = P('#t-pad'), thumb = $(pad, 'i'); let pid = -1;
    const mv = (e: PointerEvent) => { const r = pad.getBoundingClientRect(), R = r.width / 2 - 14; let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2); const d = Math.hypot(dx, dy); if (d > R) { dx *= R / d; dy *= R / d; } thumb.style.transform = `translate(${dx}px,${dy}px)`; TS.steer = Math.abs(dx / R) < 0.08 ? 0 : dx / R; TS.pitch = Math.abs(dy / R) < 0.08 ? 0 : -dy / R; };
    pad.addEventListener('pointerdown', e => { pid = e.pointerId; pad.setPointerCapture(pid); mv(e); e.preventDefault(); });
    pad.addEventListener('pointermove', e => { if (e.pointerId === pid) mv(e); });
    const end = (e: PointerEvent) => { if (e.pointerId !== pid) return; pid = -1; thumb.style.transform = ''; TS.steer = 0; TS.pitch = 0; };
    pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
    const hold = (id: string, on: (d: boolean) => void) => { const b = P(id); b.addEventListener('pointerdown', e => { b.setPointerCapture(e.pointerId); b.classList.add('down'); on(true); e.preventDefault(); }); const up = () => { b.classList.remove('down'); on(false); }; b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up); };
    hold('#t-gas', d => { TS.throttle = d ? 1 : 0; }); hold('#t-brk', d => { TS.brake = d ? 1 : 0; }); hold('#t-bst', d => { TS.boost = d; });
    P('#t-map').onclick = () => { mapFrom = 'play'; ui.show('map'); };
    P('#t-pause').onclick = () => { actions.pause(true); ui.show('pause'); };
  }

  // ---- onboarding
  const ob = (() => {
    const steps = [
      { t: 'Drive into the glowing marker', tt: undefined as string | undefined, k: 'marker' },
      { t: 'Switch vehicle: keys 1 2 3 4', tt: 'Tap a vehicle button', k: 'form' },
      { t: 'Press M for the big map', tt: 'Tap the map button', k: 'map' },
    ];
    let n = Math.min(3, parseInt(lsGet(LS_ONBOARD) ?? '0', 10) || 0), lock = false, startForm: Form | null = null, shown = -1;
    const render = () => {
      if (n >= 3) { setShown(hTip, false); return; }
      if (shown !== n) { shown = n; $(hTip, '.n').textContent = `${n + 1}/3`; $(hTip, '.tx').textContent = touchMode ? (steps[n].tt ?? steps[n].t) : steps[n].t; hTip.classList.remove('done'); hTip.style.display = 'flex'; (hTip as El & { _s?: boolean })._s = true; appear(hTip, 10, 0); }
    };
    const done = (k: string) => {
      if (n >= 3 || lock || steps[n].k !== k) return;
      lock = true; hTip.classList.add('done');
      setTimeout(() => { n++; lsSet(LS_ONBOARD, String(n)); lock = false; shown = -1; if (screen === 'play') render(); }, 1000);
    };
    return {
      render, done, finish() { n = 3; lsSet(LS_ONBOARD, '3'); setShown(hTip, false); }, reset() { n = 0; shown = -1; lock = false; startForm = null; },
      tick(p: PlayerState) { if (screen !== 'play' || n >= 3) return; render(); if (startForm === null) startForm = p.form; if (p.form !== startForm && !p.busy) { if (steps[n].k === 'form') done('form'); startForm = p.form; } if (steps[n].k === 'marker' && (missions.near || missions.active)) done('marker'); },
    };
  })();
  $(hTip, 'button').onclick = () => ob.finish();

  // ---- cash and level
  let shownCash = -1, shownLv = -1, shownProg = -1;
  const cashEl = $(hStats, '.cash'), lvt = $(hStats, '.lvt'), lvBar = $(hStats, '.bar i');
  function refreshStats(flash = false) {
    const p = prof(); if (p.cash !== shownCash) { if (flash && p.cash > shownCash && shownCash >= 0 && !reduced) { cashEl.classList.remove('up'); void cashEl.offsetWidth; cashEl.classList.add('up'); } shownCash = p.cash; cashEl.textContent = money(p.cash); cashEl.classList.add('num'); }
    const lp = store.levelProgress(); const frac = Math.max(0, Math.min(1, lp.into > 1 && lp.next > 0 ? lp.into / lp.next : lp.into));
    if (lp.level !== shownLv) { shownLv = lp.level; lvt.textContent = `Level ${lp.level}`; }
    const w = Math.round(frac * 1000); if (w !== shownProg) { shownProg = w; lvBar.style.width = w / 10 + '%'; }
  }
  store.onChange(() => refreshStats(true)); refreshStats();

  // ---- the police
  let bustTimer: ReturnType<typeof setTimeout> | 0 = 0;
  world.police?.on(e => {
    if (e.type === 'wanted' && e.stars === 1) toast('bolt', 'Wanted', 'The police are on their way. Get out of sight.', 'wnt', 4200);
    else if (e.type === 'escaped') toast('check', 'You lost them', 'The police have given up', '', 3600);
    else if (e.type === 'roadblock') toast('bolt', 'Roadblock ahead', 'They have closed the road: find another way', 'wnt', 3600);
    else if (e.type === 'spiked') toast('bolt', 'Spike strip', 'Tyres punctured: a respray shop mends them', 'wnt', 4600);
    else if (e.type === 'busted') {
      $(hBusted, '.lbl').textContent = e.fine > 0 ? `Fine ${money(e.fine)}` : 'No cash to fine';
      hBusted.classList.add('on'); if (bustTimer) clearTimeout(bustTimer); bustTimer = setTimeout(() => { hBusted.classList.remove('on'); bustTimer = 0; }, 3000);
    }
  });

  // ---- toasts
  function toast(icon: string, a: string, s = '', cls = '', life = 3400) {
    const t = hh('div', 'toast ' + cls, `${svg(icon)}<div><span class="a"></span>${s ? '<span class="s"></span>' : ''}</div>`); $(t, '.a').textContent = a; if (s) $(t, '.s').textContent = s;
    hToasts.append(t); while (hToasts.children.length > 3) hToasts.firstElementChild?.remove();
    if (!reduced) animate(t, { opacity: [0, 1], translateY: [-14, 0], scale: [0.96, 1], duration: 450, ease: 'outExpo' });
    setTimeout(() => { t.style.opacity = ''; t.style.transform = ''; }, 600);
    setTimeout(() => { if (reduced) { t.remove(); return; } animate(t, { opacity: 0, translateY: -8, duration: 350, ease: 'inQuad' }); setTimeout(() => t.remove(), 450); }, life);
  }

  // ---- result card
  let resultOpen = false;
  function showResult(a: ActiveMission) {
    const r = a.result; if (!r) return;
    resultOpen = true; hResult.classList.toggle('fail', !r.ok); hToasts.replaceChildren(); hToasts.style.visibility = 'hidden';
    const st = a.mission.story, who = st?.contact;
    hResult.innerHTML = `<div class="lbl k">${r.ok ? (st?.chain && st.chain.step === st.chain.of ? 'Storyline complete' : 'Job done') : 'Job failed'}</div><div class="t"></div><div class="why"></div>
      ${who && r.quote ? `<div class="q">${avatar(who)}<div><p></p><span class="lbl"></span></div></div>` : ''}
      <div class="stars">${[0, 1, 2].map(() => `<svg viewBox="0 0 24 24"><path d="${STAR}"/></svg>`).join('')}</div>
      <div class="g"><div><b class="rt">0:00.0</b><span class="lbl">Time</span></div><div><b class="rc">$0</b><span class="lbl">Cash</span></div><div><b class="rx">0</b><span class="lbl">XP</span></div></div>
      ${r.lines && r.lines.length > 1 ? `<div class="pay">${r.lines.map(l => `<span${l.bad ? ' class="bad"' : ''}>${esc(l.label)}</span><b${l.bad ? ' class="bad"' : ''}>${esc(l.value)}</b>`).join('')}</div>` : ''}
      ${r.trust ? `<div class="tr">${svg('town')}<span>${esc(r.trust.place)}: ${r.trust.from === r.trust.to ? `trust grew (${esc(r.trust.to)})` : `${esc(r.trust.from)} → <b>${esc(r.trust.to)}</b>`}</span></div>` : ''}
      ${r.unlock ? `<div class="ul">${svg('book')}<span></span></div>` : ''}
      <div class="row" style="display:flex;gap:10px"><button class="go" id="r-ok">Continue <kbd>Enter</kbd></button></div>`;
    $(hResult, '.t').textContent = a.mission.title; $(hResult, '.why').textContent = r.story ?? (r.reason || (r.ok ? 'Well driven.' : ''));
    if (who && r.quote) { $(hResult, '.q p').textContent = `“${r.quote}”`; $(hResult, '.q .lbl').textContent = `${who.name} · ${who.role}`; }
    if (r.unlock) $(hResult, '.ul span').textContent = r.unlock;
    hResult.style.display = 'block';
    if (!reduced) animate(hResult, { opacity: [0, 1], translateY: [20, 0], scale: [0.97, 1], duration: 550, ease: 'outExpo' });
    setTimeout(() => { hResult.style.opacity = ''; hResult.style.transform = ''; }, 800);
    const stars = hResult.querySelectorAll<SVGElement>('.stars svg');
    stars.forEach((s, i) => { if (r.ok && i < r.stars) setTimeout(() => { s.classList.add('on'); if (!reduced) animate(s, { scale: [0.3, 1.25, 1], rotate: [-25, 0], duration: 600, ease: 'outBack' }); }, reduced ? 0 : 500 + i * 260); });
    countUp($(hResult, '.rt'), r.time * 10, n => fmtTime(n / 10), 100, 900);
    countUp($(hResult, '.rc'), r.cash, money, 250); countUp($(hResult, '.rx'), r.xp, n => String(n), 400);
    $(hResult, '#r-ok').onclick = closeResult; ($(hResult, '#r-ok') as HTMLElement).focus({ preventScroll: true });
  }
  function closeResult() { if (!resultOpen) return; resultOpen = false; hToasts.style.visibility = ''; if (reduced) hResult.style.display = 'none'; else { animate(hResult, { opacity: 0, translateY: 10, duration: 250, ease: 'inQuad' }); setTimeout(() => { if (!resultOpen) { hResult.style.display = 'none'; hResult.style.opacity = ''; hResult.style.transform = ''; } }, 300); } }

  // ---- events
  missions.on((e: GameEvent) => {
    switch (e.type) {
      case 'started': closeResult(); if (!e.mission.story) toast(e.mission.kind, 'Mission started', e.mission.title); ob.done('marker'); break;
      case 'checkpoint': toast('check', `Checkpoint ${e.done} / ${e.total}`, '', '', 1600); pulsePips(); break;
      case 'completed': case 'failed': showResult(e.active); break;
      case 'discovered': toast(e.place.kind, `Discovered ${e.place.name}`, `+${money(e.cash)}   +${e.xp} XP`, 'disc'); ob.done('marker'); break;
      case 'level-up': toast('bolt', `Level ${e.level}`, 'New vehicles may be available in the garage', 'lvl', 4200); break;
      case 'toast': toast('landmark', e.text); break;
      case 'radio': radio(e.line); break;
      case 'cargo-hit': if (!reduced) { hm.cg.classList.remove('hit'); void hm.cg.offsetWidth; hm.cg.classList.add('hit'); setTimeout(() => hm.cg.classList.remove('hit'), 600); } break;
      case 'story': toast('book', e.text, e.sub ?? '', 'sto', 5200); break;
      default: break;
    }
  });
  function pulsePips() { const l = hMission.querySelectorAll('.pips i.d'); if (!reduced && l.length) animate(l, { scaleY: [3, 1], duration: 500, ease: 'outExpo' }); }

  // ---- mission + offer cards
  let shownMissionId = '', shownOfferId = '', pipTotal = -1, pipDone = -1;
  const mm = (m: El) => ({ i: $(m, '.mi'), k: $(m, '.mk'), t: $(m, '.t') });
  const hm = { ...mm(hMission), o: $(hMission, '.o'), clock: $(hMission, '.clock'), cpn: $(hMission, '.cpn'), pips: $(hMission, '.pips'),
    cg: $(hMission, '.cg'), cgk: $(hMission, '.cgk'), cgl: $(hMission, '.cgl'), cgb: $(hMission, '.cgb i'), cgv: $(hMission, '.cgv'), hb: $(hMission, '.hb'), hbi: $(hMission, '.hb i') };
  const ho = { ...mm(hOffer), brief: $(hOffer, '.brief'), f: $(hOffer, '.mf'), l: $(hOffer, '.ml'), r: $(hOffer, '.mr'), tm: $(hOffer, '.mt'), btn: $(hOffer, '#o-start') as HTMLButtonElement,
    who: $(hOffer, '.who'), mem: $(hOffer, '.mem'), how: $(hOffer, '.how'), chips: $(hOffer, '.chips'), sty: $(hOffer, '.sty') };
  ho.btn.onclick = () => { if (missions.near) actions.startMission(missions.near.id); };
  function fillOffer(m: Mission) {
    ho.i.innerHTML = svg(m.kind); ho.k.textContent = `${MISSION_NAMES[m.kind] ?? m.kind} · Tier ${m.tier}`; ho.t.textContent = m.title;
    const st = m.story;
    if (st) {
      const c = st.contact;
      ho.who.innerHTML = `${avatar(c)}<div><b>${esc(c.name)}</b><span>${esc(c.role)} · ${esc(c.place)}${st.trust.level > 0 ? ` · <i>${esc(st.trust.label)}</i>` : ''}</span></div>`;
      ho.who.title = c.trait;
      ho.mem.textContent = st.memory ? `“${st.memory}”` : ''; setShown(ho.mem, !!st.memory);
      ho.brief.textContent = st.why || m.brief; ho.how.textContent = st.why && m.brief.startsWith(st.why) ? m.brief.slice(st.why.length).trim() : ''; setShown(ho.how, !!ho.how.textContent);
      ho.sty.innerHTML = st.chain ? `${svg('book')}Storyline ${st.chain.step}/${st.chain.of}` : ''; setShown(ho.sty, !!st.chain, 'inline-flex');
      const chips: string[] = [];
      if (st.cargo) chips.push(`<span class="chip c-${st.cargo.kind}" title="${esc(CARGO_TIP[st.cargo.kind] ?? '')}"><b>${CARGO_WORD[st.cargo.kind] ?? st.cargo.kind}</b>${esc(CARGO_TIP[st.cargo.kind] ?? '')}</span>`);
      if (st.chain) chips.push(`<span class="chip c-story"><b>${esc(st.chain.title)}</b>${st.chain.step === st.chain.of ? esc(st.chain.reward) : `part ${st.chain.step} of ${st.chain.of}`}</span>`);
      ho.chips.innerHTML = chips.join(''); setShown(ho.chips, chips.length > 0, 'flex'); setShown(ho.who, true, 'flex');
    } else { setShown(ho.who, false); setShown(ho.mem, false); setShown(ho.how, false); setShown(ho.chips, false); setShown(ho.sty, false); ho.brief.textContent = m.brief; }
    ho.f.innerHTML = (m.form === 'any' ? '' : svg(m.form, 'sm')) + ' ' + (FORM_NAMES[m.form] ?? m.form); (ho.f.firstElementChild as SVGElement | null)?.setAttribute('style', 'width:14px;height:14px;vertical-align:-2px');
    ho.l.textContent = distText(m.length); ho.r.textContent = `${money(m.reward.cash)} · ${m.reward.xp} XP`; ho.tm.textContent = m.time > 0 ? fmtClock(m.time) : 'None';
    ho.btn.innerHTML = touchMode ? (st ? 'Take the job' : 'Start mission') : (st ? 'Take the job <kbd>Enter</kbd>' : 'Start mission <kbd>Enter</kbd>');
  }

  // ---- markers + place name cache
  let mk: MapMarker[] = [], mkT = 99, plT = 99, shownPlace = '', shownUnit = '';
  // ---- the GPS: the way by road to the mission's next point, and to the player's waypoint (set on the big map). Worked
  // out again every 1.5 s, at once when a target changes or the vehicle leaves the way; on wheels only (a boat or a jet
  // goes straight, with the dashed line)
  const nav = { t: 0, routes: [] as MapRoute[], wp: null as { x: number; z: number } | null, mKey: '', wKey: '', mission: null as number[] | null, way: null as number[] | null };
  function updateNav(dt: number, p: PlayerState) {
    nav.t -= dt;
    if (nav.wp && Math.hypot(nav.wp.x - p.x, nav.wp.z - p.z) < 35) { nav.wp = null; toast('check', 'Waypoint reached', '', '', 2200); }
    const nx = mk.find(m => m.m.kind === 'next'), mKey = nx ? `${Math.round(nx.m.x)},${Math.round(nx.m.z)}` : '', wKey = nav.wp ? `${Math.round(nav.wp.x)},${Math.round(nav.wp.z)}` : '';
    const off = (r: number[] | null) => !!r && routeAhead(r, p.x, p.z).d > 28;
    if (nav.t > 0 && mKey === nav.mKey && wKey === nav.wKey && !off(nav.mission) && !off(nav.way)) return;
    nav.t = 1.5; nav.mKey = mKey; nav.wKey = wKey;
    const wheels = (p.form === 'car' || p.form === 'bike') && !p.busy;
    const go = (x: number, z: number) => (wheels && world.route ? world.route(p.x, p.z, p.yaw, x, z) : null);
    nav.mission = nx ? go(nx.m.x, nx.m.z) : null; nav.way = nav.wp ? go(nav.wp.x, nav.wp.z) : null;
    nav.routes = [...(nav.way ? [{ pts: nav.way, color: ROUTE_WAYPOINT }] : []), ...(nav.mission ? [{ pts: nav.mission, color: ROUTE_MISSION }] : [])];
  }
  /** set (or, with null, clear) the waypoint */
  function setWaypoint(w: { x: number; z: number } | null) { nav.wp = w; nav.t = 0; updateNav(0, lastP); }
  const isFound = (m: Marker, d: Set<string>) => m.kind !== 'place' || d.has(m.id) || (!!m.ref && d.has(m.ref));
  function refreshMarkers() {
    const d = discovered(); mk = missions.markers().map(m => ({ m, found: isFound(m, d) || (m.kind === 'place' && d.has(m.id.slice(6))) }));
    // the respray shops round the player
    for (const j of world.jumpsNear?.(lastP.x, lastP.z, 3200) ?? []) mk.push({ m: { id: `jump:${j.id}`, kind: 'jump', x: j.x, z: j.z, r: 5, color: 0xffc21a, label: 'Stunt jump' }, found: true });
    for (const s of world.shopsNear?.(lastP.x, lastP.z, 3200) ?? []) mk.push({ m: { id: `shop:${Math.round(s.x)},${Math.round(s.z)}`, kind: 'shop', x: s.x, z: s.z, r: 5, color: 0xff3a8a, label: 'Respray' }, found: true });
  }
  const hinted = new Set<string>();
  function hint(id: string, text: string, icon: string) { const k = 'shiftlands.ui.hint.' + id; if (hinted.has(id) || lsGet(k)) return; hinted.add(id); lsSet(k, '1'); toast(icon, text, '', '', 5000); }
  function refreshPlace(p: PlayerState) {
    const near = world.placesNear(p.x, p.z, 1800)[0]; let name = '', pre = '';
    if (near && Math.hypot(near.x - p.x, near.z - p.z) <= Math.max(near.r * 1.4, 160)) { name = near.name; pre = PLACE_NAMES[near.kind] ?? ''; }
    else { name = p.onWater ? 'Open water' : (world.areaName?.(p.x, p.z) || BIOME_NAMES[world.biomeAt(p.x, p.z)] || 'Wilds'); }
    if (near && near.kind === 'dock' && Math.hypot(near.x - p.x, near.z - p.z) < 260 && p.form !== 'boat') hint('boat', touchMode ? 'Water ahead: tap the boat button' : 'Water ahead: press 3 for the boat', 'boat');
    else if (p.onWater && p.form !== 'boat' && p.form !== 'jet') hint('boat', touchMode ? 'On water: tap the boat button' : 'On water: press 3 for the boat', 'boat');
    if (pre === 'Town') hint('town', touchMode ? 'Orange beacons are missions: drive in, then tap Start' : 'Orange beacons are missions: drive in, then press Enter', 'delivery');
    const key = pre + '|' + name; if (key !== shownPlace) { shownPlace = key; placeEl.innerHTML = pre ? `<span>${pre}</span>` : ''; placeEl.append(document.createTextNode(name)); }
  }

  function updatePlay(dt: number, p: PlayerState, fps: number) {
    lastP = p;
    { const hp = Math.round((p.health ?? 1) * 100), el = P('#h-speed .hp') as El & { _h?: number }; if (el._h !== hp) { el._h = hp; const bar = el.firstElementChild as HTMLElement; bar.style.width = hp + '%'; bar.style.background = hp > 60 ? 'var(--done)' : hp > 30 ? '#ffb020' : '#ff4a3a'; el.classList.toggle('low', hp <= 30); } }
    // speed + form
    setText(speedEl, String(speedOf(p.speed))); const u = speedUnit(); if (u !== shownUnit) { shownUnit = u; unitEl.textContent = u; }
    setText(P('#h-speed .fn'), (p.busy ? 'Rebuilding' : FORM_NAMES[p.form] ?? p.form)); const fi = P('#h-speed .fi'); if ((fi as El & { _f?: string })._f !== p.form) { (fi as El & { _f?: string })._f = p.form; fi.innerHTML = svg(p.form); (fi.firstElementChild as SVGElement).style.cssText = 'width:20px;height:20px;vertical-align:-5px'; }
    FORMS.forEach((f, i) => { const b = fkBtns[i]; setCls(b, 'on', f === p.form); setCls(b, 'off', f !== p.form && (f === 'boat' ? !p.onWater : f === 'jet' ? false : p.onWater)); });
    setText(P('#h-stats .fps'), Math.round(fps / 5) * 5 + ' fps');
    // mission
    const a = missions.active, near = missions.near;
    if (a) {
      const m = a.mission; setShown(hMission, true); setShown(hOffer, false);
      if (shownMissionId !== m.id) { shownMissionId = m.id; hm.i.innerHTML = svg(m.kind); hm.k.textContent = m.story ? `${MISSION_NAMES[m.kind] ?? m.kind} · for ${m.story.contact.name.split(' ')[0]}` : MISSION_NAMES[m.kind] ?? m.kind; hm.t.textContent = m.title; pipTotal = -1; appear(hMission, 12, 0);
        const c = a.cargo; setShown(hm.cg, !!c, 'grid'); if (c) { hm.cgk.textContent = CARGO_WORD[c.kind] ?? c.kind; hm.cgk.className = 'cgk c-' + c.kind; hm.cgl.textContent = c.label; } }
      setText(hm.o, a.objective);
      const c = a.cargo;
      if (c) {
        const w = Math.round(c.value * 100); const wa = hm.cgb as El & { _w?: number }; if (wa._w !== w) { wa._w = w; hm.cgb.style.width = w + '%'; setCls(hm.cg, 'low', c.value < 0.4); }
        setText(hm.cgv, c.meter === 'Waiting' ? 'waiting' : c.kind === 'urgent' ? money(c.pay) : `${w}%`); setText(hm.cgl, c.meter === 'Waiting' ? c.label : `${c.label} · ${c.meter.toLowerCase()}`);
      }
      const hd = a.hold; setShown(hm.hb, hd !== undefined && hd > 0); if (hd !== undefined) { const w = Math.round(hd * 100); const ha = hm.hbi as El & { _w?: number }; if (ha._w !== w) { ha._w = w; hm.hbi.style.width = w + '%'; } }
      const timed = isFinite(a.left); setText(hm.clock, fmtClock(timed ? a.left : a.elapsed)); setCls(hm.clock, 'low', timed && a.left < 10); setCls(hm.clock, 'free', !timed);
      setShown($(hMission, '.cp'), a.total > 0); setText(hm.cpn, `${a.done} / ${a.total}`);
      { const rs = world.rivals?.state; setShown($(hMission, '.rp'), !!rs?.on); if (rs?.on) setText($(hMission, '.rpn'), `${rs.place} / ${rs.total}`); }
      if (pipTotal !== a.total || pipDone !== a.done) { if (pipTotal !== a.total) hm.pips.replaceChildren(...Array.from({ length: Math.min(a.total, 24) }, () => document.createElement('i'))); pipTotal = a.total; pipDone = a.done; Array.from(hm.pips.children).forEach((c, i) => c.classList.toggle('d', i < a.done)); }
    } else {
      shownMissionId = ''; setShown(hMission, false);
      if (near) { setShown(hOffer, true); if (shownOfferId !== near.id) { shownOfferId = near.id; fillOffer(near); appear(hOffer, 12, 0); } }
      else { shownOfferId = ''; setShown(hOffer, false); }
    }
    // wrong vehicle
    const want = a ? missions.wantedForm() : null;
    const wrong = !!want && want !== p.form && !p.busy;
    setShown(hWrong, wrong, 'flex'); if (wrong) { const k = `${want}|${FORM_KEY[want!]}`; if ((hWrong as El & { _k?: string })._k !== k) { (hWrong as El & { _k?: string })._k = k; hWrong.innerHTML = `${svg(want!)}<span>Wrong vehicle: switch to ${want!.toUpperCase()} (${FORM_KEY[want!]})</span>`; } }
    // wanted: the stars (flashing while the police cannot see the player) and how near they are to a bust
    const ps = world.police?.state, stars = ps ? ps.stars : 0;
    setShown(hWanted, stars > 0);
    if (ps && stars > 0) {
      hStars.forEach((s, i) => setCls(s, 'on', i < stars)); setCls(hWanted, 'lost', !ps.seen);
      setShown(hBust, ps.catching > 0.02); const w = Math.round(ps.catching * 100), ba = hBustBar as El & { _w?: number }; if (ba._w !== w) { ba._w = w; hBustBar.style.width = w + '%'; }
    }
    // maps
    mkT += dt; if (mkT > 0.25) { mkT = 0; refreshMarkers(); }
    plT += dt; if (plT > 0.5) { plT = 0; refreshPlace(p); }
    updateNav(dt, p);
    mini.draw(dt, p, mk, reduced, stars > 0 ? ps!.units : undefined, nav.routes, nav.wp, world.rivals?.state.on ? world.rivals.state.units : undefined);
    ob.tick(p);
  }

  screens.play.enter = () => { mini.resize(); mkT = plT = 99; touchLive = true; ob.render(); appear([hStats, P('#h-speed')], 10, 80); };
  screens.play.exit = () => { touchLive = false; TS.throttle = TS.steer = TS.pitch = TS.brake = 0; TS.boost = false; };
  screens.play.key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { if (resultOpen) closeResult(); else { actions.pause(true); ui.show('pause'); } return true; }
    if (e.key === 'm' || e.key === 'M') { mapFrom = 'play'; ui.show('map'); return true; }
    if ((e.key === 'j' || e.key === 'J') && missions.journal) { journalFrom = 'play'; ui.show('journal'); return true; }
    if (e.key === 'Enter') { if (resultOpen) { closeResult(); return true; } if (!missions.active && missions.near) { actions.startMission(missions.near.id); return true; } }
    return false;
  };
  window.addEventListener('resize', () => { if (screen === 'play') mini.resize(); });

  // ---- the radio: one speaker card at a time, timed to the length of the line
  const hRadio = P('#h-radio'); const rq: RadioLine[] = []; let rOn = false, rTimer: ReturnType<typeof setTimeout> | 0 = 0;
  function radio(l: RadioLine) {
    if (missions.active?.result) return; // the result card carries the last word
    rq.push(l); while (rq.length > 3) rq.shift(); if (!rOn) nextRadio();
  }
  function nextRadio() {
    const l = rq.shift(); if (!l) { rOn = false; hRadio.classList.remove('on'); return; }
    rOn = true; const c: Contact = l.who;
    hRadio.className = 'hud on m-' + l.mood;
    hRadio.innerHTML = `${avatar(c)}<div><span class="lbl"><b></b> · ${esc(c.role)}${c.place ? ' · ' + esc(c.place) : ''}</span><p></p></div><i class="sig"><i></i><i></i><i></i></i>`;
    $(hRadio, 'b').textContent = c.name.split(' ')[0]; $(hRadio, 'p').textContent = l.text;
    if (!reduced) animate(hRadio, { opacity: [0, 1], translateX: [-12, 0], duration: 320, ease: 'outExpo' });
    if (rTimer) clearTimeout(rTimer);
    rTimer = setTimeout(() => { if (!reduced) animate(hRadio, { opacity: 0, duration: 260, ease: 'inQuad' }); rTimer = setTimeout(nextRadio, reduced ? 0 : 280); }, Math.min(7000, 2600 + l.text.length * 45));
  }
  const clearRadio = () => { rq.length = 0; if (rTimer) clearTimeout(rTimer); rTimer = 0; rOn = false; hRadio.classList.remove('on'); hRadio.style.opacity = ''; };
  missions.on(e => { if (e.type === 'completed' || e.type === 'failed') clearRadio(); });

  // ================================================================== journal
  const jour = (() => {
    const el = h('div', 'scr', '', 'sl-journal'); el.append(h('div', 'scrim'));
    el.insertAdjacentHTML('beforeend', `<div class="top"><button id="j-close">${svg('back')}Back <kbd>J</kbd></button><h1>Journal</h1><span class="lbl sp"></span></div><div class="perks"></div><div class="cols"></div>`);
    const cols = $(el, '.cols'), perks = $(el, '.perks'), sub = $(el, '.top .sp');
    ($(el, '#j-close') as El).dataset.snd = 'back'; $(el, '#j-close').onclick = () => ui.show(journalFrom);
    const empty = (t: string) => `<p class="none">${esc(t)}</p>`;
    function render() {
      const j: Journal | undefined = missions.journal?.();
      if (!j) { cols.innerHTML = empty('Nothing written yet.'); return; }
      const met = j.places.reduce((n, p) => n + p.people.length, 0);
      sub.textContent = `${met} ${met === 1 ? 'person' : 'people'} met · ${j.places.length} ${j.places.length === 1 ? 'place' : 'places'} · ${prof().stats.missions} jobs done`;
      perks.innerHTML = j.perks.map(t => `<span>${svg('bolt')}${esc(t)}</span>`).join(''); setShown(perks, j.perks.length > 0, 'flex');
      const stories = j.stories.length ? j.stories.map(s => `<div class="it st${s.done ? ' done' : ''}"><div class="h"><b>${esc(s.title)}</b><span class="steps">${[1, 2, 3].map(i => `<i class="${i <= s.step ? 'd' : ''}"></i>`).join('')}</span></div>
          <span class="lbl">${esc(s.who)} · ${esc(s.role)} · ${esc(s.place)}</span><p>${esc(s.next)}</p><p class="rw">${s.done ? 'Earned' : 'Reward'}: ${esc(s.reward)}</p></div>`).join('')
        : empty('No storylines yet. A gold ring round a mission beacon means someone has a longer story to tell.');
      const places = j.places.length ? j.places.map(p => `<div class="it pl"><div class="h"><b>${svg(p.kind)}${esc(p.name)}</b><span class="lbl">${esc(p.label)}</span></div><div class="tb"><i style="width:${Math.round(p.into * 100)}%"></i></div>
          ${p.people.map(q => `<div class="pp">${avatar(q)}<div><b>${esc(q.name)}</b> <span class="lbl">${esc(q.role)} · ${q.jobs} ${q.jobs === 1 ? 'job' : 'jobs'}</span><p>${esc(q.trait)}</p>${q.memory ? `<p class="mm">“${esc(q.memory)}”</p>` : ''}</div></div>`).join('')}</div>`).join('')
        : empty('Nobody knows you yet. Take a job from a beacon and people will start to remember.');
      const jobs = j.jobs.length ? j.jobs.map(x => `<div class="it jb${x.ok ? '' : ' bad'}"><div class="h"><b>${esc(x.title)}</b><span class="num">${x.ok ? money(x.cash) : 'failed'}</span></div><span class="lbl">${esc(x.who)} · ${esc(x.place)}</span><p>${esc(x.line)}</p></div>`).join('')
        : empty('No jobs yet.');
      cols.innerHTML = `<section><h2>Storylines</h2>${stories}</section><section><h2>Places and people</h2>${places}</section><section><h2>Recent jobs</h2>${jobs}</section>`;
    }
    return {
      el,
      enter() { render(); cols.scrollTop = 0; appear(el.querySelectorAll('.top, .perks, .cols section') as NodeListOf<El>, 10, 60); ($(el, '#j-close') as HTMLElement).focus({ preventScroll: true }); },
      key(e: KeyboardEvent) {
        if (e.key === 'Escape' || e.key === 'j' || e.key === 'J') { ui.show(journalFrom); return true; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { cols.scrollBy({ top: e.key === 'ArrowDown' ? 120 : -120 }); return true; }
        return false;
      },
    } as Scr;
  })();
  screens.journal = jour;

  // ================================================================== big map
  const mapScr = (() => {
    const el = h('div', 'scr', '', 'sl-map'); const cv = document.createElement('canvas'); cv.setAttribute('aria-label', 'World map'); el.append(cv, h('div', 'vig'));
    el.insertAdjacentHTML('beforeend', `<div class="top"><button id="m-close" style="pointer-events:auto">${svg('close')}Close <kbd>M</kbd></button><h1>Map</h1><button id="m-journal" style="pointer-events:auto">${svg('book')}Journal <kbd>J</kbd></button><span class="lbl sp">Drag to pan · wheel to zoom · tap a town, dock or airstrip to travel</span></div>
      <div class="legend"><span><i class="wp"></i>Click the map: waypoint</span><span><i></i>Mission</span><span>${svg('town')}Found place</span><span><i class="q"></i>Not found yet ?</span></div>
      <div class="zoom"><button id="m-in" aria-label="Zoom in">${svg('plus')}</button><button id="m-out" aria-label="Zoom out">${svg('minus')}</button><button id="m-me" aria-label="Centre on me">${svg('locate')}</button></div>
      <div id="m-card" class="glass"><button class="x" aria-label="Close card">${svg('close')}</button><div class="k"><span class="mi"></span><span class="lbl mk"></span></div><div class="t"></div><p class="brief"></p><div class="meta"></div><div class="row" style="display:flex;gap:10px"></div></div>`);
    const big = new BigMap(cv, cache); const card = $(el, '#m-card'); let selId: string | null = null; let raf = 0, last = 0, stT = 99;
    const found = new Set<string>();
    const label = (m: MapMarker) => {
      if (big.scale > 70) return null;
      if (m.m.kind === 'place') return m.found ? (m.m.label ?? null) : null;
      if (m.m.kind === 'offer') return big.scale < 30 ? (m.m.label ?? null) : null;
      return null;
    };
    const close = () => { cancelAnimationFrame(raf); ui.show(mapFrom); };
    ($(el, '#m-close') as El).dataset.snd = 'back'; $(el, '#m-close').onclick = close;
    $(el, '#m-journal').onclick = () => { cancelAnimationFrame(raf); journalFrom = mapFrom; ui.show('journal'); }; $(card, '.x').onclick = () => select(null);
    $(el, '#m-in').onclick = () => big.zoomAt(big.W / 2, big.H / 2, 0.7); $(el, '#m-out').onclick = () => big.zoomAt(big.W / 2, big.H / 2, 1.4);
    $(el, '#m-me').onclick = () => { big.cx = lastP.x; big.cz = lastP.z; };
    function select(id: string | null) {
      selId = id; const m = mk.find(x => x.m.id === id);
      if (!m) { card.style.display = 'none'; return; }
      card.style.display = 'block'; const k = $(card, '.mk'), t = $(card, '.t'), brief = $(card, '.brief'), meta = $(card, '.meta'), row = $(card, '.row'), ic = $(card, '.mi');
      row.replaceChildren(); meta.replaceChildren();
      if (m.m.kind === 'offer') {
        const ms = missions.offers().find(o => o.id === (m.m.ref ?? m.m.id)); ic.innerHTML = svg(m.m.icon ?? 'delivery');
        k.textContent = ms ? `${MISSION_NAMES[ms.kind] ?? ms.kind} · Tier ${ms.tier}` : 'Mission'; t.textContent = ms?.title ?? m.m.label ?? 'Mission'; brief.textContent = ms ? (ms.story ? `${ms.story.contact.name}, ${ms.story.contact.role.toLowerCase()}: “${ms.story.why}”` : ms.brief) : 'Drive into the beacon to see this mission.';
        if (ms) meta.innerHTML = `<div><span>Vehicle</span><b>${FORM_NAMES[ms.form] ?? ms.form}</b></div><div><span>Length</span><b>${distText(ms.length)}</b></div><div><span>Reward</span><b>${money(ms.reward.cash)}</b></div><div><span>Clock</span><b>${ms.time > 0 ? fmtClock(ms.time) : 'None'}</b></div>`;
        const d = Math.hypot(m.m.x - lastP.x, m.m.z - lastP.z); const away = h('span', 'lbl', `${distText(d)} away`); row.append(away);
      } else if (m.m.kind === 'place') {
        const kind = String(m.m.icon ?? m.m.ref ?? 'landmark'); ic.innerHTML = svg(m.found ? kind : 'landmark');
        k.textContent = m.found ? (PLACE_NAMES[kind] ?? 'Place') : 'Unexplored'; t.textContent = m.found ? (m.m.label ?? 'Place') : 'Unknown place';
        brief.textContent = m.found ? 'You have been here.' : 'Drive close to discover it. It pays cash and XP.';
        if (m.found && (kind === 'town' || kind === 'dock' || kind === 'airstrip')) {
          const b = h('button', 'hot') as HTMLButtonElement; b.innerHTML = svg('locate') + 'Travel here'; b.onclick = () => { const wanted = !!world.police?.state.stars; if (!wanted) actions.travel(m.m.x, m.m.z); actions.pause(false); ui.show('play'); if (wanted) toast('bolt', 'Not while wanted', 'Lose the police first', 'wnt', 3200); }; row.append(b); setTimeout(() => b.focus({ preventScroll: true }), 0);
        } else row.append(h('span', 'lbl', `${distText(Math.hypot(m.m.x - lastP.x, m.m.z - lastP.z))} away`));
      } else if (m.m.kind === 'jump') {
        ic.innerHTML = svg('stunt'); k.textContent = 'Stunt jump'; t.textContent = 'Stunt jump';
        brief.textContent = 'Hit the ramp fast and land 20 m out or more. The first landing pays $150 and $5 a metre.';
        row.append(h('span', 'lbl', `${distText(Math.hypot(m.m.x - lastP.x, m.m.z - lastP.z))} away`));
      } else if (m.m.kind === 'shop') {
        ic.innerHTML = svg('gear'); k.textContent = 'Respray'; t.textContent = 'Respray shop';
        brief.textContent = 'Drive onto the forecourt slowly. Wanted: if the police cannot see you, they lose you, for cash. It mends punctured tyres too.';
        row.append(h('span', 'lbl', `${distText(Math.hypot(m.m.x - lastP.x, m.m.z - lastP.z))} away`));
      } else { ic.innerHTML = svg('race'); k.textContent = 'Objective'; t.textContent = m.m.label ?? 'Checkpoint'; brief.textContent = ''; }
      appear(card, 10, 0);
    }
    // pointer: pan, pinch, click
    const ptrs = new Map<number, { x: number; y: number }>(); let moved = 0, pinch = 0, downAt = { x: 0, y: 0 };
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY }); moved = 0; downAt = { x: e.offsetX, y: e.offsetY }; pinch = 0; cv.classList.add('drag'); });
    cv.addEventListener('pointermove', e => {
      const p = ptrs.get(e.pointerId); if (!p) return;
      if (ptrs.size === 1) { const dx = e.offsetX - p.x, dy = e.offsetY - p.y; moved += Math.abs(dx) + Math.abs(dy); big.cx -= dx * big.scale; big.cz -= dy * big.scale; }
      else if (ptrs.size === 2) { p.x = e.offsetX; p.y = e.offsetY; const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch > 0 && d > 0) big.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinch / d); pinch = d; moved = 99; }
      p.x = e.offsetX; p.y = e.offsetY;
    });
    const up = (e: PointerEvent) => {
      if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); pinch = 0; if (!ptrs.size) cv.classList.remove('drag');
      if (e.type === 'pointerup' && moved < 8 && !ptrs.size) hit(downAt.x, downAt.y);
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', e => { e.preventDefault(); big.zoomAt(e.offsetX, e.offsetY, Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0016 * 1.6)); }, { passive: false });
    function hit(sx: number, sy: number) {
      let best: MapMarker | null = null, bd = 22 * 22; const q = [0, 0];
      for (const m of mk) { if (m.m.kind === 'checkpoint') continue; big.toScreen(m.m.x, m.m.z, q); const d = (q[0] - sx) ** 2 + (q[1] - sy) ** 2; const pr = m.m.kind === 'offer' ? 0.6 : 1; if (d * pr < bd) { bd = d * pr; best = m; } }
      select(best ? best.m.id : null);
      // nothing there: a waypoint (or, on the one there is, none)
      if (!best) { const w = [0, 0]; big.toWorld(sx, sy, w); if (nav.wp) { big.toScreen(nav.wp.x, nav.wp.z, q); if ((q[0] - sx) ** 2 + (q[1] - sy - 10) ** 2 < 20 * 20) { setWaypoint(null); return; } } setWaypoint({ x: w[0], z: w[1] }); }
    }
    function frame(t: number) {
      const dt = Math.min(0.1, (t - last) / 1000 || 0.016); last = t; stT += dt; if (stT > 0.5) { stT = 0; refreshMarkers(); if (selId && !card.style.display.includes('none')) { /* keep */ } }
      big.draw(dt, lastP, mk, label, reduced, selId, nav.routes, nav.wp);
      raf = requestAnimationFrame(frame);
    }
    void found;
    return {
      el,
      enter() {
        big.resize(); big.cx = lastP.x; big.cz = lastP.z; big.scale = 7; refreshMarkers(); select(null); last = performance.now(); raf = requestAnimationFrame(frame); ob.done('map');
        appear(el.querySelectorAll('.top, .zoom') as NodeListOf<El>, 8, 60); ($(el, '#m-close') as HTMLElement).focus({ preventScroll: true });
      },
      exit() { cancelAnimationFrame(raf); },
      key(e: KeyboardEvent) {
        if (e.key === 'Escape') { if (card.style.display === 'block') select(null); else close(); return true; }
        if (e.key === 'm' || e.key === 'M') { close(); return true; }
        if ((e.key === 'j' || e.key === 'J') && missions.journal) { cancelAnimationFrame(raf); journalFrom = mapFrom; ui.show('journal'); return true; }
        if (e.key === '+' || e.key === '=') { big.zoomAt(big.W / 2, big.H / 2, 0.75); return true; }
        if (e.key === '-' || e.key === '_') { big.zoomAt(big.W / 2, big.H / 2, 1.33); return true; }
        const st = 80 * big.scale;
        if (e.key === 'ArrowLeft') { big.cx += st; return true; } if (e.key === 'ArrowRight') { big.cx -= st; return true; }
        if (e.key === 'ArrowUp') { big.cz += st; return true; } if (e.key === 'ArrowDown') { big.cz -= st; return true; }
        return false;
      },
      resize() { big.resize(); },
    } as Scr & { resize(): void };
  })();
  screens.map = mapScr;
  window.addEventListener('resize', () => { if (screen === 'map') (mapScr as unknown as { resize(): void }).resize(); });

  // ================================================================== wiring
  (['loading', 'title', 'garage', 'play', 'pause', 'map', 'journal'] as Screen[]).forEach(s => sl.append(screens[s].el));
  window.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const k = screens[screen].key; if (!k) return;
    if (e.target instanceof HTMLInputElement && e.key !== 'Escape' && e.key !== 'Enter') return;
    if (k(e)) { e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape' || ((e.key === 'm' || e.key === 'M') && screen === 'map') || ((e.key === 'j' || e.key === 'J') && screen === 'journal')) snd('back'); }
  }, true);
  sl.addEventListener('click', e => {
    const b = (e.target as El).closest('button'); if (!b) return;
    if (sndSkip) { sndSkip = false; return; }
    snd((b.dataset.snd as UiSound) || 'select');
  });

  const ui: UI = {
    get screen() { return screen; },
    get capturing() { return screen !== 'play'; },
    get previewId() { return screen === 'garage' ? (gar as unknown as { preview: string | null }).preview : null; },
    show(s: Screen) {
      if (s === screen) return;
      screens[screen].exit?.(); const prev = screen; screen = s;
      for (const k of Object.keys(screens) as Screen[]) screens[k].el.classList.toggle('on', k === s);
      void prev;
      screens[s].enter?.();
      if (s !== 'play') (document.activeElement as HTMLElement | null)?.blur?.();
      if (s === 'pause' || s === 'title') { (document.activeElement as HTMLElement | null)?.blur?.(); }
      if (s === 'pause') ($(screens.pause.el, '.menu button') as HTMLElement).focus({ preventScroll: true });
    },
    update(dt: number, p: PlayerState, fps: number) { if (screen === 'play') updatePlay(dt, p, fps); else lastP = p; },
    notice(icon: string, title: string, sub = '', kind: '' | 'wnt' | 'dmg' = '') { toast(icon, title, sub, kind, 3600); if (kind === 'dmg' && !reduced) { cashEl.classList.remove('dn'); void cashEl.offsetWidth; cashEl.classList.add('dn'); } },
    charged(cost: number, wreck: boolean) {
      if (!(cost > 0)) return;
      toast('gear', `${wreck ? 'Repairs' : 'Damage'} −${money(cost)}`, wreck ? 'Wrecked: the rebuild is not free' : 'That was a hard knock', 'dmg', 2600);
      if (!reduced) { cashEl.classList.remove('dn'); void cashEl.offsetWidth; cashEl.classList.add('dn'); }
    },
    loading(progress: number, text: string) { loadBar().style.width = Math.round(Math.max(0, Math.min(1, progress)) * 100) + '%'; setText(loadText(), text); },
  };
  Object.defineProperty(ui, 'nav', { value: nav, enumerable: false }); // (tests)
  Object.defineProperty(ui, 'setWaypoint', { value: setWaypoint, enumerable: false });
  screens.loading.el.classList.add('on');
  return ui;
}
