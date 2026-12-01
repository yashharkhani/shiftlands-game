// The variants the player can own: four per form, one free. Each has its own livery, its own shape (options understood
// by that form's builder in src/vehicles) and its own tuning. Card stats are derived from the tuning.
import type { Form, Tune, Variant } from '../core/contract';

/** 0..10 for the garage card: 1.00 (stock) is 5, 1.25 is 10, 0.85 is 2 */
const stat = (t: number) => Math.round(Math.min(10, Math.max(0, 5 + (t - 1) * 20)) * 10) / 10;
const LADDER = [{ price: 0, level: 1 }, { price: 4000, level: 3 }, { price: 12000, level: 6 }, { price: 30000, level: 10 }];

function v(form: Form, rung: number, id: string, name: string, blurb: string, tune: [number, number, number], paint: [number, number, number], shape?: Record<string, number>): Variant {
  const t: Tune = { speed: tune[0], accel: tune[1], grip: tune[2] };
  return { id, form, name, blurb, ...LADDER[rung], tune: t, paint: { body: paint[0], trim: paint[1], accent: paint[2] }, shape, card: { speed: stat(t.speed), accel: stat(t.accel), handling: stat(t.grip) } };
}

export const VARIANTS: Variant[] = [
  // ---- car: wing 0 none / 1 stock / 2 tall / 3 ducktail lip, ride (m), flares, scoop, splitter, lamps
  v('car', 0, 'car-stock', 'VX Coupe', 'The coupe it all starts with. Balanced, honest, quick enough.', [1, 1, 1], [0xe8e4dc, 0x23262b, 0xff4f14]),
  v('car', 1, 'car-dust', 'Dustkicker', 'Jacked up for gravel, with a roof scoop and a lamp bar for the night stages.', [0.95, 1.12, 1.15], [0x2f6fb0, 0xeeeae2, 0xffc21a], { ride: 0.075, wing: 0, scoop: 1, lamps: 1 }),
  v('car', 2, 'car-night', 'Nightglass', 'Dropped low with a ducktail lip. Built for long fast roads.', [1.15, 1.04, 1.0], [0x1d2b4f, 0xa9b0b9, 0x3ad6ff], { ride: -0.02, wing: 3 }),
  v('car', 3, 'car-saw', 'Sawtooth', 'Widebody track car: flared arches, deep splitter, tall wing.', [1.22, 1.2, 1.25], [0xf2c014, 0x17181b, 0xe8231b], { flares: 1, wing: 2, splitter: 1, ride: -0.01 }),
  // ---- bike: fairing 2 full / 1 half / 0 naked, screen, tail, dirt, bars 0 clip-on / 1 raised / 2 flat, bags
  v('bike', 0, 'bike-stock', 'VX Sport', 'Fully faired sport bike. Light, sharp, eager.', [1, 1, 1], [0xe8e4dc, 0x23262b, 0xff4f14]),
  v('bike', 1, 'bike-mud', 'Mudlark', 'Knobbly tyres and long travel. Happiest where the road ends.', [0.92, 1.15, 1.18], [0x8fbf2e, 0x1f2023, 0xf3f0e8], { fairing: 0, dirt: 1, bars: 1, tail: 0.86 }),
  v('bike', 2, 'bike-haul', 'Longhaul', 'Half fairing, tall screen, hard bags. Made to cross the map.', [1.12, 0.98, 1.08], [0x6e1d2a, 0x2a2b2e, 0xd6ae55], { fairing: 1, screen: 1.8, tail: 1.15, bags: 1, bars: 1 }),
  v('bike', 3, 'bike-scrap', 'Scrapper', 'No fairing, short tail, wide bars, far too much power.', [1.2, 1.25, 1.1], [0x4b5058, 0x111214, 0xff2d55], { fairing: 0, tail: 0.72, bars: 2 }),
  // ---- boat: length, beam, top 0 open / 1 arch / 2 hardtop, motors 1..3, rail
  v('boat', 0, 'boat-stock', 'VX Runabout', 'Deep-V runabout with twin outboards and a targa arch.', [1, 1, 1], [0xe8e4dc, 0x23262b, 0xff4f14]),
  v('boat', 1, 'boat-skim', 'Skimmer', 'Short, open and light on one big motor. Turns on a coin.', [0.98, 1.18, 1.15], [0x2fb3c9, 0xf2efe7, 0xff6a5a], { length: 0.9, beam: 0.96, top: 0, motors: 1 }),
  v('boat', 2, 'boat-harbour', 'Harbourmaster', 'Longer, wider hull under a hardtop. Steady in any chop.', [1.08, 0.95, 1.18], [0x1f3557, 0xe9e3d3, 0xc9a14a], { length: 1.1, beam: 1.06, top: 2 }),
  v('boat', 3, 'boat-spray', 'Spraycutter', 'Long narrow racer on three outboards. Nothing on the water keeps up.', [1.25, 1.2, 1.0], [0xd8231f, 0x141518, 0xf4f1ea], { length: 1.12, beam: 0.94, top: 0, motors: 3, rail: 0 }),
  // ---- jet: span, sweep, fins 2 twin / 1 single, canards, nose, stores 0 clean / 1 drop tanks / 2 tip pods
  v('jet', 0, 'jet-stock', 'VX Kite', 'Twin-fin light fighter. Does everything well.', [1, 1, 1], [0xe8e4dc, 0x23262b, 0xff4f14]),
  v('jet', 1, 'jet-jinx', 'Jinx', 'Canards and tip pods for snap rolls and tight turns.', [1.0, 1.15, 1.22], [0x8d9ba7, 0x39434f, 0xffd21f], { canards: 1, stores: 2, span: 0.94, sweep: 1.12 }),
  v('jet', 2, 'jet-glass', 'Glasswing', 'Long straight wings and drop tanks. Glides, climbs, carves.', [1.1, 1.0, 1.12], [0xeef1f4, 0x2b5fa8, 0xd8302a], { span: 1.22, sweep: 0.72, stores: 1 }),
  v('jet', 3, 'jet-needle', 'Needle', 'Stretched nose, swept wings, one tall fin. Pure speed.', [1.25, 1.2, 0.95], [0x3c4149, 0x17191c, 0xff3b2f], { nose: 1.38, span: 0.86, sweep: 1.3, fins: 1 }),
];

/** the builds with fire thrust: flames from their exhausts while boost (Shift) is held. The coupe and the sport bike
 *  everyone starts with */
export const FIRE = new Set(['car-stock', 'bike-stock']);

export const BY_ID = new Map(VARIANTS.map(x => [x.id, x]));
export const stockOf = (form: Form) => VARIANTS.find(x => x.form === form && x.price === 0)!;
