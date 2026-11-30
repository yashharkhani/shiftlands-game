// People: who lives at each place, how they talk, and why they need you. Deterministic per seed and place; no DOM, no three.js.
// Everything here is original writing. Lines are short on purpose: they are read while driving.
import type { CargoKind, Contact, MissionKind, Place, PlaceKind } from '../core/contract';

// ------------------------------------------------------------------------------------------------ hashing
export function hstr(s: string, salt = 0): number {
  let h = 2166136261 ^ salt; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0;
}
export const pickH = <T,>(a: readonly T[], h: number): T => a[h % a.length];

// ------------------------------------------------------------------------------------------------ names
const GIVEN = ['Mara', 'Teodor', 'Ines', 'Rafi', 'Oona', 'Bram', 'Celeste', 'Dagny', 'Emeka', 'Fen', 'Gus', 'Hollis', 'Ilse', 'Joaquin', 'Kit', 'Lior',
  'Mabel', 'Noor', 'Otto', 'Pia', 'Rosalind', 'Sami', 'Tove', 'Ulla', 'Vik', 'Wren', 'Yusuf', 'Zora', 'Aurelio', 'Bettina', 'Cosmo', 'Delphine',
  'Elio', 'Faye', 'Gideon', 'Hana', 'Ivo', 'Juno', 'Kasimir', 'Lotte', 'Matteo', 'Nell', 'Orla', 'Priya', 'Rune', 'Sunniva', 'Tobias', 'Una',
  'Vera', 'Wim', 'Yara', 'Zeb', 'Agnes', 'Basil', 'Clem', 'Dot', 'Edda', 'Florin', 'Hugo', 'Ida', 'Jonas', 'Kaja', 'Leif', 'Marisol', 'Nico',
  'Odile', 'Percy', 'Rosa', 'Silas', 'Tamsin', 'Ugo', 'Viggo', 'Winnie', 'Ada', 'Bo', 'Cyrus', 'Dina', 'Esme', 'Farid', 'Gwen', 'Hal', 'Imke'];
const FAMILY = ['Oduya', 'Lindqvist', 'Marchetti', 'Pell', 'Abara', 'Castellan', 'Achterberg', 'Baptiste', 'Carrow', 'Dahl', 'Fairweather', 'Holloway',
  'Ibarra', 'Jansen', 'Kettle', 'Lowe', 'Moreau', 'Okafor', 'Quist', 'Rasmussen', 'Szabo', 'Thorne', 'Underhill', 'Whitlow', 'Yilmaz', 'Zubiri',
  'Blom', 'Delacroix', 'Eke', 'Ferris', 'Gale', 'Haddad', 'Ivers', 'Juhl', 'Kowal', 'Novak', 'Ortega', 'Pratt', 'Rook', 'Tamm', 'Vos', 'Hartigan',
  'Brannock', 'Coyle', 'Mendes', 'Sorensen', 'Tuck', 'Ashdown', 'Penhallow', 'Treloar', 'Kastner', 'Bellamy', 'Fitch', 'Lomax', 'Varga',
  'Halloran', 'Petrakis', 'Nilsen', 'Strand', 'Corrigan', 'Dusault', 'Amsel', 'Brightwater', 'Culver', 'Dorsey', 'Elling', 'Fennimore', 'Grout'];

// ------------------------------------------------------------------------------------------------ temperaments and traits
export type Temper = 'warm' | 'gruff' | 'nervous' | 'dry' | 'chirpy';
const TEMPERS: Temper[] = ['warm', 'gruff', 'nervous', 'dry', 'chirpy'];
const TRAITS: Record<Temper, string[]> = {
  warm: ['Feeds everyone who walks in. Everyone.', 'Remembers your name, and your mother\'s.', 'Calls every driver "love". Means it.', 'Leaves the porch light on for latecomers.', 'Tips in biscuits. Generous biscuits.', 'Knows which roads flood, and who to ring when they do.'],
  gruff: ['Has not been impressed since about 1990.', 'Says "fine" the way other people say "excellent".', 'Owns one jumper and a strong opinion about it.', 'Times everything. Even lunch.', 'Will tell you exactly what you did wrong. Twice.', 'Hates waiting. Hates hurrying. Mostly hates both.'],
  nervous: ['Writes the route down three times, just in case.', 'Checks the weather hourly. Trusts it never.', 'Hums when worried, so hums a lot.', 'Keeps a spare of everything, and a spare spare.', 'Apologises to furniture.', 'Has a plan B, C and a laminated D.'],
  dry: ['Speaks in understatement. Even about fires.', 'Collects bad postcards on purpose.', 'Has a joke for every occasion. Most are about gravel.', 'Never early, never late, never surprised.', 'Reads the small print for fun.', 'Raises one eyebrow; that\'s the whole review.'],
  chirpy: ['Waves at every vehicle. Every single one.', 'Celebrates small wins loudly. And big ones louder.', 'Has given a name to every pothole in town.', 'Hums the radio jingle, all day, slightly wrong.', 'Thinks every job is the best job yet.', 'Brings a flask of cocoa to every emergency.'],
};

// ------------------------------------------------------------------------------------------------ roles
/** a delivery load: label (as said in a sentence), short (for titles), kind, why (first person, {dest}) */
export type CargoDef = [label: string, short: string, kind: CargoKind, why: string];
/** a job pitch: title template and why template, first person */
type Pitch = [title: string, why: string];
interface Role { id: string; title: string; at: PlaceKind[]; color: number; offers: MissionKind[]; cargo?: CargoDef[]; pitch?: Partial<Record<MissionKind, Pitch[]>> }

export const ROLES: Role[] = [
  { id: 'dispatch', title: 'Cab dispatcher', at: ['town'], color: 0xf5c518, offers: ['taxi'] },
  { id: 'baker', title: 'Baker', at: ['town'], color: 0xf2c078, offers: ['delivery', 'race', 'time-trial'],
    cargo: [
      ['the wedding cake', 'Wedding cake', 'fragile', 'Three tiers, one road, and a bride at {dest} who will inspect the icing.'],
      ['a tray of morning rolls', 'Morning rolls', 'perishable', 'The café at {dest} opens soon. The rolls are still warm; keep them that way.'],
      ['my sourdough starter', 'Sourdough starter', 'fragile', 'My sourdough starter is forty years old and {dest} borrowed it for the show. Do not shake it.'],
      ['sixty pies', 'Pies', 'perishable', 'The football club at {dest} ordered sixty pies. Half-time is the deadline.'],
    ],
    pitch: { race: [['The bread round', 'My delivery boy quit. Run his round of gates through {here} and I\'ll know if the route was the problem.']],
      'time-trial': [['Before the dough rises', 'I swear I can drive this road before my dough rises. Prove me right.']] } },
  { id: 'doctor', title: 'Doctor', at: ['town'], color: 0x9fd8cb, offers: ['delivery', 'rescue', 'multi'],
    cargo: [
      ['the antivenom', 'Antivenom', 'urgent', 'A farmhand at {dest} was bitten by an adder. The antivenom is in the cool box. Go.'],
      ['a rack of blood samples', 'Blood samples', 'fragile', 'These samples go to the lab at {dest}. Glass vials, so mind every bump.'],
      ['the insulin', 'Insulin', 'urgent', 'The pharmacy at {dest} ran dry this morning and people are waiting.'],
      ['a cool box of vaccines', 'Vaccines', 'perishable', '{dest} runs its vaccine clinic this afternoon. The cool box only stays cold so long.'],
    ] },
  { id: 'mechanic', title: 'Mechanic', at: ['town'], color: 0xb8c4cf, offers: ['delivery', 'time-trial', 'stunt', 'race'],
    cargo: [
      ['a gearbox', 'Gearbox', 'urgent', 'The tow truck at {dest} has no gearbox, so nothing at {dest} is getting towed. Hurry.'],
      ['a crate of headlamps', 'Headlamps', 'fragile', 'Headlamps for the night bus at {dest}. Glass, obviously.'],
      ['a box of spark plugs', 'Spark plugs', 'urgent', 'Half the tractors in {dest} won\'t start. These will fix that.'],
    ],
    pitch: { 'time-trial': [['Shake-down run', 'I\'ve rebuilt the suspension. Take it down the road out of {here} flat out and tell me what rattles.']],
      stunt: [['Warranty void', 'I need to know the chassis can take a beating. Go and give it one.']], race: [['Brake test', 'New brakes. Run the gates round {here} and use them. Often.']] } },
  { id: 'post', title: 'Mail carrier', at: ['town'], color: 0xe58a6b, offers: ['delivery', 'explore', 'race'],
    cargo: [
      ['the registered post', 'Registered post', 'urgent', 'The last post from {dest} goes soon. These letters need to be on it.'],
      ['a parcel marked "This way up"', 'Parcel', 'fragile', 'It says "This way up" on all four sides. For {dest}. Good luck.'],
      ['the exam papers', 'Exam papers', 'urgent', 'The school at {dest} sits its exams this morning. Without papers it\'s just a quiet room.'],
    ],
    pitch: { explore: [['Return to sender', 'I\'ve a sack of letters addressed to {list}. I have never heard of {list}. Find them.']],
      race: [['The long round', 'My round has {n} stops round {here} and a dog at every one. Do it faster than me.']] } },
  { id: 'florist', title: 'Florist', at: ['town'], color: 0xf2a7c3, offers: ['delivery', 'explore'],
    cargo: [
      ['the bridal bouquet', 'Bouquet', 'fragile', 'The bride at {dest} walks down the aisle soon. Her bouquet is still here.'],
      ['a van of lilies', 'Lilies', 'perishable', 'Lilies for the gallery opening at {dest}. They wilt if you look at them wrong.'],
      ['a potted lemon tree', 'Lemon tree', 'fragile', 'A lemon tree for the mayor of {dest}. It\'s been through a lot. Be kind to it.'],
    ],
    pitch: { explore: [['Wildflower hunt', 'Somebody swears there are blue orchids near {list}. Go and look before the bees do.']] } },
  { id: 'teacher', title: 'Schoolteacher', at: ['town'], color: 0xc9b1e8, offers: ['delivery', 'explore'],
    cargo: [
      ['Pip and his volcano', 'Pip', 'passenger', 'Pip missed the bus to the science fair at {dest}. His volcano is on his lap. Please don\'t let it erupt.'],
      ['the class hamster', 'Class hamster', 'fragile', 'The class hamster spends the holidays at {dest}. He gets carsick.'],
    ],
    pitch: { explore: [['Field trip, scouted', 'Thirty children, one coach, no idea what\'s at {list}. Go first. Report back.']] } },
  { id: 'grocer', title: 'Grocer', at: ['town'], color: 0x9bd36a, offers: ['delivery', 'multi'],
    cargo: [
      ['a crate of strawberries', 'Strawberries', 'perishable', 'Strawberries for the tennis club at {dest}. They go soft if you dawdle.'],
      ['two dozen eggs', 'Eggs', 'fragile', 'The bakery at {dest} ran out of eggs. Two dozen. They\'ll count them.'],
      ['a block of ice', 'Ice', 'perishable', 'The fish stall at {dest} needs ice before the afternoon sun finds it.'],
    ] },
  { id: 'vet', title: 'Vet', at: ['town'], color: 0xd9b48f, offers: ['delivery', 'rescue'],
    cargo: [
      ['Biscuit', 'Biscuit', 'passenger', 'Biscuit is going home to {dest}. He is very large, very good, and does not like bumps.'],
      ['a crate of chicks', 'Chicks', 'fragile', 'Thirty chicks for the farm at {dest}. They chirp louder when you brake.'],
      ['the foaling kit', 'Foaling kit', 'urgent', 'A mare at {dest} is foaling and it isn\'t going well. Everything they need is in this bag.'],
    ] },
  { id: 'beekeeper', title: 'Beekeeper', at: ['town'], color: 0xf5d050, offers: ['delivery', 'explore'],
    cargo: [
      ['a crate of honey jars', 'Honey', 'fragile', 'Honey for the market at {dest}. Glass jars. Very sticky if dropped.'],
      ['a queen bee', 'Queen bee', 'fragile', 'A new queen for a hive at {dest}. She is small, royal and easily offended.'],
    ],
    pitch: { explore: [['Where the bees go', 'My bees keep flying towards {list}. I\'d like to know what\'s so good about it.']] } },
  { id: 'radio', title: 'Radio host', at: ['town'], color: 0xff8f6b, offers: ['race', 'stunt', 'time-trial', 'delivery'],
    cargo: [['a transmitter valve', 'Transmitter valve', 'fragile', 'Our relay at {dest} blew a valve. No valve, no breakfast show.']],
    pitch: { race: [['Live on air', 'I\'m commentating live. {n} gates round {here}. Give me something to shout about.']],
      stunt: [['Listener request', 'A listener asked for something daring. I said yes before asking you. Sorry.']],
      'time-trial': [['Traffic report', 'The traffic report says the road out of {here} is clear. Let\'s find out how clear.']] } },
  { id: 'film', title: 'Film crew', at: ['town', 'landmark', 'airstrip'], color: 0xffb02e, offers: ['stunt', 'survey', 'race', 'air-rings', 'delivery'],
    cargo: [['the camera lenses', 'Lenses', 'fragile', 'The crew at {dest} shoots at sunset and has no lenses. That\'s just looking.'],
      ['our lead actor', 'Lead actor', 'passenger', 'Our lead overslept. The set is at {dest}. Don\'t let them nap again.']],
    pitch: { stunt: [['One take', 'We need it for the trailer and we\'ve budget for one take. Make it count.']],
      race: [['Tracking shot', 'The camera car is chasing you through {n} gates round {here}. Look heroic.']],
      survey: [['Opening shot', 'The film opens on {list}, from the air. Hold it level so the audience doesn\'t feel sick.']],
      'air-rings': [['Flyover', 'Fly the rings for the flyover scene. The rings won\'t be in the film. You will.']] } },
  { id: 'surveyor', title: 'Surveyor', at: ['town', 'landmark'], color: 0x7fb7e6, offers: ['explore', 'survey', 'time-trial'],
    pitch: { explore: [['Off the map', 'My map stops at {here}. Beyond that it just says "probably fields". Check {list}.']],
      survey: [['Survey flight', 'The new road plans need aerial photos of {list}. Fly over and hold steady; the camera does the rest.']],
      'time-trial': [['Measure the road', 'I\'m measuring the road out of {here}. The quickest way to measure it is quickly.']] } },
  { id: 'clerk', title: 'Town clerk', at: ['town'], color: 0xd0c3a8, offers: ['race', 'explore', 'delivery'],
    cargo: [['the signed planning forms', 'Planning forms', 'urgent', 'The council at {dest} votes on the new bridge today. These forms have to be there before the vote.']],
    pitch: { race: [['Gate inspection', 'The council wants the new gates round {here} tested before the fair. Somebody fast, please.']] } },
  // docks
  { id: 'harbour', title: 'Harbour master', at: ['dock'], color: 0x6fd3ff, offers: ['boat-slalom', 'rescue', 'multi', 'explore'],
    pitch: { 'boat-slalom': [['The new channel', 'We\'ve laid a new channel off {here}. Run it before the ferries do.']] } },
  { id: 'ferry', title: 'Ferry skipper', at: ['dock'], color: 0x4aa8d8, offers: ['multi', 'boat-slalom', 'rescue'],
    pitch: { 'boat-slalom': [['Shortcut test', 'I\'m sure there\'s a quicker line through those buoys. Show me before I try it with forty passengers.']] } },
  { id: 'fish', title: 'Fishmonger', at: ['dock'], color: 0x9ad0c2, offers: ['boat-slalom', 'explore', 'multi'],
    pitch: { 'boat-slalom': [['Lobster pots', 'My pots are marked with buoys and my boat\'s in bits. Run the line so I know they\'re all there.']] } },
  { id: 'lifeguard', title: 'Lifeguard', at: ['dock', 'town'], color: 0xff6f61, offers: ['rescue', 'boat-slalom'],
    pitch: { 'boat-slalom': [['Drill', 'Lifeguard drill: {n} buoy gates, quick as you can. Pretend someone\'s waving.']] } },
  { id: 'boatwright', title: 'Boatwright', at: ['dock'], color: 0xc8a27a, offers: ['boat-slalom', 'multi'],
    pitch: { 'boat-slalom': [['Sea trial', 'Fresh varnish, new rudder. Take her through the gates and tell me she turns.']] } },
  { id: 'biologist', title: 'Marine biologist', at: ['dock'], color: 0x5fd0a0, offers: ['boat-slalom', 'explore', 'rescue'],
    pitch: { 'boat-slalom': [['Sample buoys', 'Each of these buoys holds a water sample jar. Pass every one; the net does the rest.']] } },
  // airstrips
  { id: 'tower', title: 'Tower controller', at: ['airstrip'], color: 0xa0b8ff, offers: ['air-rings', 'stunt', 'survey'],
    pitch: { 'air-rings': [['Approach check', 'The new approach markers are up. Fly them in order and tell me if any are in the wrong sky.']],
      stunt: [['Ceiling test', 'I need to know the radio reaches {alt} m. Climb, and keep talking.']] } },
  { id: 'instructor', title: 'Flight instructor', at: ['airstrip'], color: 0xffc06b, offers: ['air-rings', 'stunt', 'survey'],
    pitch: { 'air-rings': [['Check ride', 'Your check ride. Rings in order, nose up, no showing off. Some showing off.']],
      stunt: [['Climb drill', 'Climb to {alt} m above the ground. Smoothly. I\'m grading smoothly.']] } },
  { id: 'duster', title: 'Crop-spray pilot', at: ['airstrip'], color: 0xb6d96b, offers: ['air-rings', 'survey'],
    pitch: { 'air-rings': [['Spray line', 'The farms want their spray line flown. The rings mark the fields. Don\'t spray the vicar.']],
      survey: [['Field count', 'I need photos of {list} for the harvest count. Level wings, steady, click.']] } },
  { id: 'rescue', title: 'Rescue coordinator', at: ['airstrip', 'town'], color: 0xff7a59, offers: ['rescue', 'air-rings', 'survey', 'multi'],
    pitch: { survey: [['Search pattern', 'Someone saw a flare near {list}. Fly over each and hold steady so the camera can look properly.']] } },
  { id: 'photo', title: 'Aerial photographer', at: ['airstrip', 'landmark'], color: 0xe9e2d0, offers: ['survey', 'air-rings'],
    pitch: { survey: [['Postcards', 'The tourist board wants postcards of {list}. From the air, level, no wobble.']] } },
  { id: 'met', title: 'Weather officer', at: ['airstrip', 'peak'], color: 0x9fe0ff, offers: ['stunt', 'survey', 'air-rings'],
    pitch: { stunt: [['Weather probe', 'Launch the weather probe at {alt} m. You are the launcher. Congratulations.']],
      survey: [['Cloud readings', 'I need cloud readings over {list}. Hold level over each and the sensor does the rest.']],
      'air-rings': [['Wind trail', 'The balloons left a trail of rings. Fly it so we can log the wind.']] } },
  // peaks and landmarks
  { id: 'ranger', title: 'Ranger', at: ['peak', 'landmark', 'town'], color: 0x8fbf6a, offers: ['air-rings', 'explore', 'rescue', 'survey'],
    pitch: { 'air-rings': [['Fire watch', 'Fly the fire-watch rings over the ridge. If you see smoke, shout.']],
      explore: [['Trail check', 'The trail markers near {list} washed out in the storm. See what\'s still standing.']] } },
  { id: 'warden', title: 'Hut warden', at: ['peak'], color: 0xd8c6a0, offers: ['air-rings', 'explore'],
    pitch: { 'air-rings': [['Supply line', 'The hut needs its supply route marked. Fly the rings so the drop pilots can follow.']] } },
  { id: 'historian', title: 'Historian', at: ['landmark', 'town'], color: 0xc9a0dc, offers: ['explore', 'survey', 'stunt'],
    pitch: { explore: [['Old stones', 'An old map mentions {list}. Old maps lie. Go and catch it lying.']],
      survey: [['Before and after', 'I have a drawing of {list} from long ago. I need a photo from the same spot in the sky.']] } },
];
const ROLE_BY_ID = new Map(ROLES.map(r => [r.id, r]));
export const roleOf = (c: Contact) => ROLE_BY_ID.get(c.id.split('/')[1]) ?? ROLES[0];

// ------------------------------------------------------------------------------------------------ contacts per place
export interface Person extends Contact { temper: Temper; roleId: string }
const people = new Map<string, Person[]>();
/** 2-4 people at a place (or one drifter for open country). Same seed, same place: same people, for ever. */
export function peopleAt(seed: number, place: Place | undefined, key: string): Person[] {
  const id = place ? place.id : key; const ck = seed + ':' + id; const hit = people.get(ck); if (hit) return hit;
  const kind: PlaceKind = place?.kind ?? 'town';
  const fit = ROLES.filter(r => r.at.includes(kind));
  const n = kind === 'town' ? 4 : kind === 'peak' || kind === 'landmark' ? 2 : 3;
  const out: Person[] = []; const used = new Set<string>();
  for (let i = 0; out.length < n && i < 24; i++) {
    const h = hstr(id, seed + i * 7919);
    const r = fit[h % fit.length]; if (used.has(r.id)) continue; used.add(r.id);
    const temper = TEMPERS[(h >>> 8) % TEMPERS.length];
    const name = `${GIVEN[(h >>> 4) % GIVEN.length]} ${FAMILY[(h >>> 13) % FAMILY.length]}`;
    out.push({ id: `${id}/${r.id}`, name, role: r.title, roleId: r.id, trait: pickH(TRAITS[temper], h >>> 17), temper, placeId: id, place: place ? shortName(place) : 'the road', color: r.color });
  }
  if (people.size > 600) people.clear(); people.set(ck, out); return out;
}
export const shortName = (p: Place) => p.name.replace(/\s+(Dock|Airstrip|Airfield|Field|Pier|Harbou?r|Quay|Landing)$/i, '');
export const personOf = (c: Contact): Person => { const r = roleOf(c); return { ...c, roleId: r.id, temper: (c as Person).temper ?? 'warm' }; };

/** who at this place offers this kind of job (falls back to anyone there) */
export function contactFor(list: Person[], kind: MissionKind, h: number): Person {
  const ok = list.filter(p => ROLE_BY_ID.get(p.roleId)!.offers.includes(kind));
  return (ok.length ? ok : list)[h % (ok.length || list.length)];
}

// ------------------------------------------------------------------------------------------------ generic pitches, per kind
const GENERIC: Record<MissionKind, Pitch[]> = {
  delivery: [],
  race: [
    ['The café wager', 'I\'ve bet the whole café you can take {n} gates round {here} before the clock does. Don\'t make me buy the coffees.'],
    ['Road club pace', 'The {here} road club needs a pace-setter. {n} gates. Set a pace they\'ll complain about for weeks.'],
    ['Night bus route', 'We\'re timing the new night-bus route round {here}. Drive it like the night bus never could.'],
    ['Charity lap', 'Every gate you take round {here} is a pound for the school roof. {n} gates. Quickly, it\'s raining in.'],
  ],
  'time-trial': [
    ['Fresh tarmac', 'The road out of {here} was resurfaced last week. I want to know how fast it really is.'],
    ['A number for the brochure', 'I need a time for the {here} tourist brochure. Something that sounds impressive.'],
    ['Broken camera', 'The speed camera\'s broken and the council wants a number anyway. Give them a big one.'],
  ],
  'air-rings': [
    ['Air show markers', 'We hung marker rings for the air show. Somebody has to check they\'re in the right places. That\'s you.'],
    ['Ring survey', 'Survey rings out of {here}. Fly through each one in order; the instruments do the rest.'],
    ['Wind check', 'The wind\'s been doing strange things round {dest}. Fly the rings and let the sensors argue about it.'],
  ],
  'boat-slalom': [
    ['Regatta check', 'The regatta\'s on Sunday and the buoys might be in the wrong place. Find out the fun way: {n} gates.'],
    ['Channel markers', 'The storm moved the channel markers off {here}. Run all {n} so we know where the water really is.'],
  ],
  explore: [
    ['Somewhere out there', 'There\'s a letter addressed to "{list}, somewhere". Find somewhere.'],
    ['Still standing?', 'Nobody has checked on {list} since spring. Go and see they\'re still there.'],
    ['Blank map', 'My map has blank bits around {list}. I hate blank bits. Fill them in.'],
  ],
  stunt: [],
  multi: [
    ['Island supplies', 'The far clinic needs supplies, and the only way is road, water, then air. All three, in one go.'],
    ['Every way at once', 'It goes by road, then by boat, then by air. You\'re the road, the boat and the air.'],
  ],
  rescue: [],
  taxi: [],
  survey: [
    ['Photo pass', 'I need sharp photos of {list} from the air. Hold the jet level over each; I\'ll do the rest.'],
    ['Map update', 'The map of {list} is twenty years out of date. Fly over, hold steady, and we\'ll fix that.'],
  ],
};
const STUNT: Record<string, Pitch[]> = {
  hold: [['Speed sign', 'The new sign says {speed}. I need proof a car can hold that for {secs} seconds, or it\'s coming down.'],
    ['Steady hand', 'Hold {speed} for {secs} seconds on the road out of {here}. Not more, not less. Well, more is fine.']],
  airtime: [['Air under the wheels', 'The film club wants air under the wheels. {secs} seconds of it, in total, around {here}.'],
    ['Suspension test', 'Fly, land, repeat: {secs} seconds off the ground in total. I\'m testing the springs, not you. Mostly.']],
  jump: [['The long jump', 'There\'s a bet in {here} that nobody can jump {d} m. Settle it.'],
    ['Leap for the poster', 'A {d} m jump for the poster. One flight. Smile for the camera.']],
  altitude: [['Up and up', 'Climb to {alt} m above the ground from {here}. The balloon people say it can\'t be done before lunch.']],
};
// rescue: who is stranded and why
const STRANDED_ROAD: Array<[who: string, why: string]> = [
  ['an ice-cream seller', '{who}\'s van died out on the road with a full freezer. The van can wait. The ice cream can\'t, and neither can {who}.'],
  ['a cyclist with two flat tyres', '{who} set off with one spare tyre and found two nails.'],
  ['a birdwatcher who walked too far', '{who} followed a heron for six miles. The heron is fine. {who} is not.'],
  ['a tenor late for rehearsal', '{who} is our only tenor and broke down on the way to rehearsal. No tenor, no choir.'],
  ['a hitch-hiker with a cello', '{who} is out on the road with a cello and no lift. Gently: that cello cost more than my car.'],
  ['a walker with a sprained ankle', '{who} went for a "short walk" and came back with a long limp. Well, didn\'t come back. That\'s the problem.'],
  ['a farmer whose tractor quit', '{who}\'s tractor quit in the middle of the lane. The cows are delighted. {who} is not.'],
];
const STRANDED_WATER: Array<[who: string, why: string]> = [
  ['a kayaker blown past the point', '{who}\'s kayak drifted past the point and the wind is still rising.'],
  ['a fisher out of fuel', '{who} ran out of fuel chasing mackerel. Bring {who} in; the boat can wait for the tide.'],
  ['a paddleboarder, very tired', '{who} paddled out for "ten minutes" two hours ago.'],
  ['a swimmer caught by the tide', 'The tide caught {who} off {here}, and the tide is winning.'],
  ['two kids on an inflatable swan', '{who} and a cousin are drifting out on an inflatable swan. The swan is calm. Nobody else is.'],
];
// taxi: who wants a ride, and why
const FARES: string[] = [
  '{who} has a job interview across town in twenty minutes, and the bus just left without them.',
  '{who} is late for their own birthday dinner. The cake is already lit.',
  '{who} is the best man, and the wedding started without the rings in the room.',
  '{who} has front-row tickets and the doors close at eight.',
  '{who} needs to get to the station. Every train out tonight is the last one, they say.',
  '{who} just landed, lost their luggage and would very much like to be home.',
  '{who} is a nurse on the night shift, and the night shift has started.',
  '{who} left the oven on. Probably. Possibly. They would rather check.',
  '{who} is carrying a very large painting to a very small gallery.',
  '{who} has a first date and has changed shirts three times already.',
];
/** someone hailing a cab near a point, and why they are in a hurry */
export function fareFor(seed: number, key: string): { name: string; why: string } {
  const h = hstr(key, seed + 57), name = GIVEN[(h >>> 7) % GIVEN.length];
  return { name, why: FARES[(h >>> 3) % FARES.length].replace(/\{who\}/g, name) };
}
export function strandedFor(water: boolean, seed: number, key: string): { name: string; label: string; why: string } {
  const h = hstr(key, seed + 31), list = water ? STRANDED_WATER : STRANDED_ROAD, [what, why] = pickH(list, h >>> 3);
  const name = GIVEN[(h >>> 9) % GIVEN.length];
  return { name, label: what, why: why.replace(/\{who\}/g, name) };
}

// ------------------------------------------------------------------------------------------------ choosing a pitch
export interface Ctx { here: string; dest?: string; list?: string; n?: number; alt?: number; secs?: number; speed?: string; d?: number }
export const fill = (t: string, c: Record<string, string | number | undefined>) => t.replace(/\{(\w+)\}/g, (_, k) => (c[k] === undefined ? '' : String(c[k])));
const usable = (t: string, c: Ctx) => !/\{(\w+)\}/.test(t.replace(/\{(here|dest|list|n|alt|secs|speed|d)\}/g, (m, k) => ((c as unknown as Record<string, unknown>)[k] === undefined ? '{x}' : '')));

/** a title and a why for this person and job. `used` holds pitch keys already on offer, to avoid two offers saying the same thing */
export function pitchFor(p: Person, kind: MissionKind, ctx: Ctx, h: number, used: Set<string>, stuntType?: string): { title: string; why: string; key: string } {
  const role = ROLE_BY_ID.get(p.roleId)!;
  let pool: Array<[Pitch, string]> = [];
  const own = role.pitch?.[kind] ?? [];
  if (kind === 'stunt') { const s = STUNT[stuntType ?? 'jump'] ?? []; pool = s.map((q, i) => [q, `s:${stuntType}:${i}`]); if (stuntType !== 'altitude' && own.length && (h & 1)) pool.unshift([own[0], `r:${role.id}:${kind}:0`]); if (stuntType === 'altitude' && own.some(q => q[1].includes('{alt}'))) pool.unshift([own.find(q => q[1].includes('{alt}'))!, `r:${role.id}:alt`]); }
  else { pool = own.map((q, i) => [q, `r:${role.id}:${kind}:${i}`] as [Pitch, string]).concat(GENERIC[kind].map((q, i) => [q, `g:${kind}:${i}`] as [Pitch, string])); }
  pool = pool.filter(([q]) => usable(q[0], ctx) && usable(q[1], ctx));
  if (!pool.length) return { title: '', why: '', key: '' };
  // role pitches first half the time, then anything not already on offer
  const start = own.length && (h >>> 3) % 3 !== 0 ? 0 : (h >>> 5) % pool.length;
  for (let i = 0; i < pool.length; i++) { const [q, k] = pool[(start + i) % pool.length]; if (!used.has(k)) return { title: fill(q[0], ctx as never), why: fill(q[1], ctx as never), key: k }; }
  const [q, k] = pool[start % pool.length]; return { title: fill(q[0], ctx as never), why: fill(q[1], ctx as never), key: k };
}
/** a load for this person to send; falls back to an odd parcel when their trade has none */
const ODD: CargoDef[] = [
  ['a sealed envelope', 'Sealed envelope', 'urgent', 'This envelope has to reach {dest} today. I\'m not allowed to say why. I\'m not even sure I know.'],
  ['a box marked GLASS', 'Glassware', 'fragile', 'A box marked GLASS for {dest}. I\'ve checked; it really is glass.'],
  ['a basket of figs', 'Figs', 'perishable', 'Figs for my sister at {dest}. They\'re perfect today. Tomorrow, less so.'],
];
export function cargoFor(p: Person, h: number, used: Set<string>): CargoDef {
  const list = ROLE_BY_ID.get(p.roleId)!.cargo ?? ODD;
  for (let i = 0; i < list.length; i++) { const c = list[(h + i) % list.length]; if (!used.has('c:' + c[1])) return c; }
  return list[h % list.length];
}

// ------------------------------------------------------------------------------------------------ the radio
export type Moment = 'start' | 'mid' | 'near' | 'win' | 'lose' | 'knock' | 'late';
const RADIO: Record<Temper, Record<Moment, string[]>> = {
  warm: {
    start: ['Thanks for this. {dest} knows you\'re coming.', 'You\'re a lifesaver. Possibly literally. Off you go.', 'Mind the bends. I\'ll put the kettle on.', 'Take {cargo} gently and come back hungry.', 'Off you go, love. Roads are kind today.'],
    mid: ['Halfway. You\'re doing grand.', 'Hearing good things from the road. Keep it up.', 'Steady as you go. You\'ve got this.', 'Halfway, and not a cross word. Lovely.'],
    near: ['Nearly there. {dest} has the door open.', 'Almost done. Lovely work.', 'I can practically hear you from here.', 'Last bit. Gently does it.'],
    win: ['Perfect. You\'ve made someone\'s day. Mine, mostly.', 'Bless you. Come back any time.', 'Lovely work. I owe you a slice of something.', 'There. Wasn\'t that nice? For me, I mean.'],
    lose: ['Don\'t worry about it. We\'ll sort something out.', 'Ah well. Roads are roads. Try again later?', 'Not your fault. Mostly. Come back when you\'re ready.'],
    knock: ['Ooh, that sounded expensive. Gently, love.', 'Easy! There\'s {cargo} in there.', 'Careful over the bumps, please.', 'Softly, softly. Think of {cargo}.'],
    late: ['Bit tight on time now. You can do it.', 'Not long left. Steady and quick.', 'Clock\'s getting low, love. Push on.'],
  },
  gruff: {
    start: ['Clock\'s running. Don\'t make me regret this.', 'Straight there. No sightseeing.', '{dest}. Quick as you like. Quicker, ideally.', 'Right. Go. Why are you still here?', 'You break {cargo}, you bought {cargo}.'],
    mid: ['Halfway. Don\'t slow down now.', 'Still in one piece? Stay that way.', 'You\'re on the clock, not on holiday.', 'Halfway. Fine. Keep going.'],
    near: ['Last stretch. Don\'t fluff it.', 'Nearly. Finish it properly.', 'Close. Close isn\'t done.', 'Last bit. Eyes up.'],
    win: ['Good. That\'ll do. That\'ll more than do.', 'Not bad. Don\'t let it go to your head.', 'Done right. I\'ll remember that.', 'Hm. Fine. Very fine, actually.'],
    lose: ['Well, that\'s that. Next time, faster.', 'Not good enough. You know it, I know it.', 'Hm. Come back when you mean it.'],
    knock: ['What was that? Smooth it out.', 'That\'s coming out of your pay.', 'Drive like it\'s yours. It isn\'t. Drive better.', 'Every bump, I\'m counting.'],
    late: ['Clock\'s nearly out. Move.', 'You\'re late. Be less late.', 'Time. Use the pedal on the right.'],
  },
  nervous: {
    start: ['Okay. Okay! Please be careful with {cargo}.', 'I\'ve written your route down three times. Good luck.', 'If anything goes wrong, tell me afterwards.', 'Go, go. Not too fast. But fast.', 'Right. Deep breath. That was for me.'],
    mid: ['Halfway? Already? Is everything all right?', 'Just checking in. Not panicking. Fine.', 'Halfway! I\'m breathing. You keep driving.', 'Still going? Good. Good good good.'],
    near: ['So close. Please don\'t do anything exciting now.', 'Nearly there! Careful! Sorry. Carry on.', 'Last bit. Gently. Gently.', 'I can\'t look. Tell me when it\'s done.'],
    win: ['Oh thank goodness. I can stop holding my breath.', 'It\'s there? All of it? You\'re wonderful.', 'I knew you could. I didn\'t, but I hoped.', 'I\'m going to have a little sit down. A happy one.'],
    lose: ['Oh no. Oh no no. It\'s fine. It\'s not fine. It\'s fine.', 'I\'ll just have a little sit down.', 'That\'s all right! Nobody\'s hurt! Probably!'],
    knock: ['What was that noise? Was that {cargo}?!', 'Please. Please. Gently.', 'I felt that from here.', 'Was that a bump? Tell me that wasn\'t a bump.'],
    late: ['The clock! Look at the clock! Sorry. Drive.', 'Not much time. I\'m not panicking. I am.', 'Hurry. Carefully. Hurry carefully.'],
  },
  dry: {
    start: ['Off you go. Do try to arrive with {cargo}.', 'The road to {dest} is the long grey thing. Follow it.', 'No pressure. Except all of it.', 'I\'d do it myself, but I value my weekends.', 'Good luck. Statistically, you\'ll need some.'],
    mid: ['Halfway. The other half is the same length, I\'m told.', 'Still going? Marvellous. Carry on.', 'Halfway there. Statistically promising.', 'Midway. I\'ve made tea. Well, half a tea.'],
    near: ['Nearly there. Try not to trip on the doorstep.', 'Final stretch. Do look where you\'re going.', 'Almost. The suspense is moderate.', 'Nearly. Don\'t get creative now.'],
    win: ['Splendid. I\'ll revise my opinion of you upwards.', 'Arrived. A rare and beautiful thing.', 'Well. That went suspiciously well.', 'Done. I may tell people I know you.'],
    lose: ['Ah. Well. There\'s always tomorrow, unfortunately.', 'That\'s one way to do it. The wrong way, but one way.', 'I\'ll file that under "learning experiences".'],
    knock: ['I heard that. So did {cargo}.', 'Fragile: from the Latin for "please don\'t".', 'Was that a pothole or a decision?', 'Interesting noise. Don\'t make it again.'],
    late: ['Time is, as ever, running out.', 'The clock would like a word.', 'You may wish to hurry. Or not. Mostly hurry.'],
  },
  chirpy: {
    start: ['Woo! Off we go! Well, off you go. I\'ll cheer.', '{dest} awaits! Big wave from me when you get there.', 'This is the most exciting thing all week!', 'Go go go! Sorry. Go at a sensible speed.', 'Ooh, {cargo} is in good hands!'],
    mid: ['Halfway!! You\'re a natural!', 'Ooh, look at you go. Halfway!', 'Halfway! I\'m doing a little dance.', 'Halfway! Everyone here says hello!'],
    near: ['Nearly there! I can\'t look! I\'m looking!', 'Final stretch! Big finish!', 'So close! Ahh!', 'Last bit! Make it pretty!'],
    win: ['YES! You absolute star!', 'Brilliant! I\'m telling everyone!', 'Wooo! Best driver in the county!', 'Amazing! I\'m naming a pothole after you!'],
    lose: ['Aw! So close! Next time for sure!', 'Bah! You\'ll get it next time!', 'Ooh, unlucky! Go again?'],
    knock: ['Whoa! Bumpy! Let\'s not do that again!', 'Oof! Gentle hands!', 'Eek! Careful!', 'Yikes! Is {cargo} okay?'],
    late: ['Hurry hurry! You\'ve got this!', 'Final countdown! Go!', 'Tick tock! Zoom!'],
  },
};
/** a radio line for this person at this moment; `seen` is a session-wide set so lines rotate */
export function radioLine(p: { temper: Temper }, m: Moment, c: { dest?: string; cargo?: string }, h: number, seen: Set<string>): string {
  const all = RADIO[p.temper][m].filter(t => (!t.includes('{dest}') || c.dest) && (!t.includes('{cargo}') || c.cargo));
  const list = all.length ? all : RADIO.warm[m].filter(t => !t.includes('{'));
  let pick = list[h % list.length];
  for (let i = 0; i < list.length; i++) { const t = list[(h + i) % list.length]; if (!seen.has(t)) { pick = t; break; } }
  seen.add(pick); if (seen.size > 120) seen.clear();
  return fill(pick, c);
}
// passengers and the stranded: their own voice, any temper
export type PMoment = 'board' | 'hail' | 'rescued' | 'chat' | 'air' | 'knock' | 'arrive';
const PAX: Record<PMoment, string[]> = {
  hail: ['Taxi! Over here! Oh, thank you.', 'You\'re free? Brilliant. I\'m in a hurry.', 'Finally. Hop to it, driver. Please.', 'Hi! Can you go fast? But also safely? Both?'],
  board: ['Hello! Thanks for this. Shall we?', 'Room for one more? Lovely.', 'I\'ll just hold on to this handle. Forever.', 'Seat belt on. Twice.'],
  rescued: ['Oh, thank goodness. I thought I\'d be here all night.', 'You found me! I was about to start naming the rocks.', 'Is that a vehicle? Is it for me? I could cry.', 'Hello! I am so very glad to see you.'],
  chat: ['Is it always this scenic round here?', 'My cousin drives like this. He\'s banned now.', 'Do you mind if I hum? I\'m going to hum.', 'Oh, look at that view. No, don\'t look. Road.', 'Are we nearly there? Sorry. Habit.', 'I once got lost for three days. Different story.', 'You drive very confidently. Is that the word?'],
  air: ['Were we just in the air?!', 'My stomach is still back there somewhere.', 'Wheels down, please. All of them.', 'I\'d like to stay on the ground, as a lifestyle.', 'That was a jump. I did not agree to a jump.'],
  knock: ['Ow. My tea.', 'Was that a kerb?', 'I bit my tongue. It\'s fine. It\'s fine.', 'Steady! I\'m made of soft bits.'],
  arrive: ['Thank you! That was nearly relaxing.', 'Here already? Lovely.', 'I\'ll tell everyone. Mostly the good parts.', 'Solid ground! I love it.'],
};
export function paxLine(m: PMoment, h: number, seen: Set<string>): string {
  const list = PAX[m]; let pick = list[h % list.length];
  for (let i = 0; i < list.length; i++) { const t = list[(h + i) % list.length]; if (!seen.has(t)) { pick = t; break; } }
  seen.add(pick); return pick;
}

// ------------------------------------------------------------------------------------------------ memory
/** what the person says next time, from how the last job went */
const MEMORY: Record<string, string[]> = {
  intact: ['Back again? The last one arrived in one piece.', 'You again! Not a scratch last time. Let\'s keep that going.', 'Last time: perfect. No pressure.'],
  damaged: ['You\'re back. The last delivery had... character. Gently this time?', 'Hello again. We\'re still sweeping up the last one.', 'Welcome back. Fewer bumps this time, perhaps?'],
  fast: ['Ah, the quick one. Same again?', 'Last time you beat the clock by miles. Fancy another?', 'Still the fastest I\'ve seen. Prove it twice.'],
  slow: ['Back again. A bit quicker this time, maybe?', 'Hello. Last time was cutting it fine.', 'Good to see you. Bring your fast shoes.'],
  failed: ['Ready for another go? No hard feelings.', 'Fresh start? I\'ve forgotten all about it. Mostly.', 'Back for revenge on the clock? Good.'],
  comfy: ['My last passenger still talks about that smooth ride.', 'They asked for you by name last time. Smoothly, again?'],
  bumpy: ['The last passenger walked the final mile. Smoother this time?', 'Gentler this time? My last passenger is still shaken.'],
  ok: ['Good to see you again.', 'Ah, a familiar face. Lovely.', 'You came back! Good sign.'],
};
export const memoryLine = (tag: string, h: number) => pickH(MEMORY[tag] ?? MEMORY.ok, h);
const WORD: string[] = ['Word in {here} is you\'re reliable.', 'Everyone in {here} says you\'re the one to ask.', 'Your name came up at the {here} pub. Good things.'];
export const reputationLine = (here: string, h: number) => fill(pickH(WORD, h), { here });

// ------------------------------------------------------------------------------------------------ trust
const TRUST: Array<[number, string]> = [[0, 'Stranger'], [1, 'Familiar face'], [3, 'Regular'], [6, 'Trusted'], [10, 'Local hero']];
export function trustLabel(t: number): { label: string; into: number; bonus: number } {
  let i = 0; while (i + 1 < TRUST.length && t >= TRUST[i + 1][0]) i++;
  const a = TRUST[i][0], b = TRUST[i + 1]?.[0] ?? a + 6;
  return { label: TRUST[i][1], into: Math.min(1, (t - a) / (b - a)), bonus: [0, 0.05, 0.1, 0.15, 0.2][i] };
}
