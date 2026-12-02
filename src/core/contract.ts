// THE CONTRACT. Every module is written against these types and nothing else from another module.
// Only the orchestrator edits this file. If you need something that is not here, say so in your report; do not work round it.
//
// Modules and who owns them:
//   src/vehicles  (given)      the four vehicle models, the rebuild transition, the simulation. Garage agent may edit.
//   src/world     world agent  the infinite procedural world                      -> createWorld()
//   src/missions  mission agent missions, tasks, progression, save                -> createStore(), createMissions()
//   src/garage    garage agent vehicle variants (liveries, tuning, shape options) -> VARIANTS, applyVariant()
//   src/ui        ui agent     title, garage screen, HUD, minimap, big map, pause -> createUI()
//   src/main.ts   orchestrator boot, loop, input, camera, glue
// Units: metres, seconds, radians. +y is up. A heading (yaw) of 0 faces +z; forward = (sin yaw, 0, cos yaw).
import type * as THREE from 'three/webgpu';

export type Form = 'car' | 'bike' | 'boat' | 'jet';
export const FORMS: Form[] = ['car', 'bike', 'boat', 'jet'];
export interface XZ { x: number; z: number }

// ---------------------------------------------------------------- world
/** What the vehicle simulation needs from the ground. Sea level is WATER everywhere: water exists wherever the ground is below it. */
export interface Terrain {
  WATER: number;
  heightAt(x: number, z: number): number;
  /** depth of water at a point: WATER - heightAt. Negative on dry land. */
  depthAt(x: number, z: number): number;
  /** true on the paved surface of a road */
  onRoad(x: number, z: number): boolean;
  /** (city) the highest floor above the ground at a point (the viaduct's deck and ramps) that something at height y stands
   *  on: at most a little above y. -Infinity where there is none */
  floorAt?(x: number, z: number, y: number): number;
}
export type Biome = 'desert' | 'grassland' | 'forest' | 'alpine' | 'coast';
export type PlaceKind = 'town' | 'dock' | 'airstrip' | 'peak' | 'landmark';
/** A named point of interest. Deterministic: the same seed gives the same places for ever, anywhere in the infinite world. */
export interface Place { id: string; kind: PlaceKind; name: string; x: number; z: number; /** radius of the place in metres */ r: number; /** heading of its main axis (a runway, a pier, a high street) */ yaw: number }
/** nearest point on the road network */
export interface RoadHit { dist: number; x: number; z: number; /** heading along the road at that point */ yaw: number }
export interface Collider { x: number; z: number; r: number; /** world height of its top; above that you pass over */ top: number;
  /** (city) when set, an axis-aligned box of these half extents centred on (x, z); r is then its bounding radius */ hx?: number; hz?: number;
  /** (city) when set, it starts this high (a parapet up on the viaduct): below that you pass under */ bot?: number }
export interface World extends Terrain {
  readonly seed: number;
  /** everything the world draws; already added to the scene by createWorld */
  readonly group: THREE.Group;
  readonly sun: THREE.DirectionalLight;
  readonly sunDir: THREE.Vector3;
  biomeAt(x: number, z: number): Biome;
  nearestRoad(x: number, z: number): RoadHit;
  /** places whose centre is within `radius` of the point, nearest first. Must be cheap enough to call a few times a second with radius up to 6000. */
  placesNear(x: number, z: number, radius: number, kind?: PlaceKind): Place[];
  /** (round 4) work out the places within `radius` for at most `budget` ms, without a long frame; true once placesNear over that area is cheap.
   *  Call it each frame (or each generation step) until it returns true, then query. */
  prepare(x: number, z: number, radius: number, budget: number): boolean;
  /** solid things near a point (buildings, big rocks, trees with trunks worth hitting). Called every frame with r about 60. */
  solidsNear(x: number, z: number, r: number): Collider[];
  /** flat colour of the map at a point, 0xRRGGBB: water, land by biome, road, built-up. Used to paint minimap tiles; must not allocate. */
  /** `pad` widens roads by that many metres either side, so they do not vanish between samples on a coarse map. */
  mapColor(x: number, z: number, pad?: number): number;
  /** call once a frame. Streams the world round the focus. `warm` = draw everything creatable now once, so pipelines are compiled behind the loading screen. */
  update(focus: THREE.Vector3, dt: number, warm?: boolean): void;
  /** build the environment map for reflections; call once after createWorld */
  bakeEnv(renderer: THREE.WebGPURenderer, scene: THREE.Scene): void;
  /** a good place to start: on a road in a town near the origin */
  spawn(): { x: number; z: number; yaw: number };
  /** (city) the highest thing within r of a point (ground, water or a building's top), anywhere, streamed or not: for air rings */
  topAt?(x: number, z: number, r: number): number;
  /** (city) the district a point is in, for the HUD; '' when none */
  areaName?(x: number, z: number): string;
  /** (city) the people on the pavements round the player */
  crowd?: Crowd;
  /** (city) the police: wanted stars, the chase, busted */
  police?: Police;
  /** (city) the cars driving the streets */
  traffic?: Traffic;
  /** (city) rival cars in a race */
  rivals?: Rivals;
  /** (city) the weather: how hard it rains now, and how wet the ground is (0..1) */
  readonly weather?: { rain: number; wet: number };
  /** (city) the stunt jumps within r of a point: each ramp's lip, which way it launches, and its cell (an id) */
  jumpsNear?(x: number, z: number, r: number): Array<{ x: number; z: number; dx: number; dz: number; id: string }>;
  /** (city) the tokens to collect within r of a point, and their cells (ids) */
  tokensNear?(x: number, z: number, r: number): Array<{ x: number; z: number; id: string }>;
  /** (city) the respray shops within r of a point: the middle of each forecourt */
  shopsNear?(x: number, z: number, r: number): Array<{ x: number; z: number }>;
  /** (city) the GPS: the way by road from (x0, z0), facing yaw, to (x1, z1), a polyline x, z, ...; null when there is none */
  route?(x0: number, z0: number, yaw: number, x1: number, z1: number): number[] | null;
}
/** something that moves and can be knocked (a patrol car): a capsule (half width hx, half length hz) on the ground with
 *  its own velocity and mass (t). The same shape as the crash module's Mover. */
export interface Mover { x: number; z: number; yaw: number; hx: number; hz: number; vx: number; vz: number; m: number; on: boolean; hit(dvx: number, dvz: number, spin: number): void }
export type PoliceKind = 'car' | 'heli' | 'boat';
export interface PoliceState {
  /** 0 = not wanted, up to 5 */ stars: number;
  /** some unit can see the player now (the stars flash when not) */ seen: boolean;
  /** 0..1 how close they are to busting the player */ catching: number;
  /** the units in the chase, for the maps */ units: Array<{ x: number; z: number; kind: PoliceKind }>;
}
export type PoliceEvent = { type: 'wanted'; stars: number }
  /** fine: what it costs (the game sets what it actually took before the UI hears of it) */ | { type: 'busted'; stars: number; fine: number } | { type: 'escaped' }
  /** a roadblock has been set up ahead; the player drove over a spike strip */ | { type: 'roadblock' } | { type: 'spiked' };
export interface Police {
  readonly state: PoliceState;
  /** the patrol cars, for the crash module (always the same array; `on` says which are out) */
  readonly movers: Mover[];
  /** a crime at a point (someone on foot knocked down, a patrol car rammed): one more star */
  crime(x: number, z: number): void;
  /** call once a frame (dt 0 while paused) */
  update(dt: number, p: PlayerState, o: { wrecked: boolean; camera: THREE.Camera }): void;
  /** call off the chase at once (after a bust, a new game) */
  clear(): void;
  /** (a respray shop) they have lost the player: no stars, the units leave */
  lose(): void;
  /** draw one of each unit out of sight, so the pipelines are built behind the loading screen */
  warm(on: boolean): void;
  on(cb: (e: PoliceEvent) => void): () => void;
}
/** rival cars racing the player round a race's gates */
export interface Rivals {
  readonly movers: Mover[];
  /** the race in progress: how many race (the player too), the player's place now, rivals over the line so far, where they are */
  readonly state: { on: boolean; total: number; place: number; finished: number; units: Array<{ x: number; z: number }> };
  start(gates: Array<{ x: number; z: number }>, x: number, z: number, yaw: number): void;
  stop(): void;
  update(dt: number, p: PlayerState): void;
}
/** the cars driving the streets round the player */
export interface Traffic {
  /** the cars, for the crash module (always the same array; `on` says which are out) */
  readonly movers: Mover[];
  /** how many are out now */
  readonly count: number;
  /** call once a frame (dt 0 while paused) */
  update(dt: number, p: PlayerState, o: { camera: THREE.Camera }): void;
  /** take them all away (they come back round the player) */
  clear(): void;
  /** draw one out of sight, so the pipelines are built behind the loading screen */
  warm(on: boolean): void;
}
/** what happened to someone on foot */
export type CrowdEvent = { type: 'hit'; /** who (see hail) */ id: number; x: number; z: number; /** m/s */ speed: number; form: Form };
export interface Crowd {
  /** call once a frame (dt 0 while paused): people are made and dropped round the player, move, and react to the vehicle */
  update(dt: number, p: PlayerState, camera: THREE.Camera): void;
  on(cb: (e: CrowdEvent) => void): () => void;
  /** how many people are out now */
  readonly count: number;
  /** something frightening at a point (a crash): people within r run from it */
  panic?(x: number, z: number, r: number): void;
  /** who saw something at a point within r (the nearest stops to phone it in); how many */
  witness?(x: number, z: number, r: number): number;
  /** (taxi) someone waiting on the kerb nearest a point, waving; their id, or -1 when nobody could be put there */
  hail?(x: number, z: number): number;
  /** (taxi) the fare walks to the vehicle at (x, z); true once they are beside it */
  approach?(id: number, x: number, z: number): boolean;
  /** (taxi) the fare gets in (kept out of sight until they get out) */
  board?(id: number): void;
  /** (taxi) the fare who got in gets out at (x, z) and walks off to the pavement */
  alight?(x: number, z: number): void;
  /** (taxi) the fare is an ordinary passer-by again (the job is off) */
  release?(id: number): void;
}
export interface WorldOptions { seed: number; /** smaller grids and draw distances for slow machines */ low?: boolean }
// src/world/index.ts must export:  createWorld(scene: THREE.Scene, opts: WorldOptions): World

// ---------------------------------------------------------------- player, as the other modules see it
export interface PlayerState {
  x: number; y: number; z: number; yaw: number; pitch: number; roll: number;
  /** signed, metres per second */ speed: number;
  form: Form; /** true while it is being rebuilt into another form */ busy: boolean;
  /** height above the surface (ground or water) */ alt: number;
  grounded: boolean; onWater: boolean; onRoad: boolean; boosting: boolean;
  /** how whole the vehicle is, 0..1 (knocks take it down; a wreck, a rebuild or a respray shop put it back) */
  health?: number;
}

// ---------------------------------------------------------------- garage
export interface Tune { /** top speed, 1 = stock */ speed: number; accel: number; grip: number }
export interface Variant {
  id: string; form: Form; name: string; /** one line for the garage card */ blurb: string;
  /** 0 = owned from the start */ price: number; /** player level needed to buy */ level: number;
  tune: Tune;
  /** the three livery colours, 0xRRGGBB */ paint: { body: number; trim: number; accent: number };
  /** named shape options understood by that form's model builder, e.g. { spoiler: 1, rideHeight: 0.04 } */
  shape?: Record<string, number>;
  /** stats shown on the card, 0..10 */ card: { speed: number; accel: number; handling: number };
}
// src/garage/index.ts must export:
//   VARIANTS: Variant[]                        at least 3 per form; exactly one per form has price 0
//   createGarage(fleet, sim): Garage
export interface Garage {
  /** make this variant the one in use for its form: livery, shape, tuning. Safe to call at any time, including mid-drive. */
  equip(variantId: string): void;
  equipped(form: Form): Variant;
  /** a turntable preview for the garage screen: a group holding that variant's vehicle, whole, centred on the origin */
  preview(variantId: string): THREE.Object3D;
}

// ---------------------------------------------------------------- save and progression
export interface Profile {
  version: 1; seed: number;
  cash: number; xp: number; /** derived from xp by the store */ level: number;
  owned: string[]; equipped: Record<Form, string>;
  /** ids of places the player has been to */ discovered: string[];
  stats: { distance: number; missions: number; airtime: number; topSpeed: number; playtime: number };
  settings: { quality: 'auto' | 'low' | 'high'; sound: boolean; units: 'kmh' | 'mph'; invertY: boolean };
  /** last position, to continue from */ last?: { x: number; z: number; yaw: number; form: Form };
  /** (round 6) people met, trust per place, storylines, recent jobs, perks. Missing in older saves: the missions module fills it in. */
  story?: StorySave;
  /** (round 17) stunt jumps landed and tokens collected (their cells, "ci,cj") */
  jumps?: string[]; tokens?: string[];
}
export interface Store {
  readonly profile: Profile;
  /** xp needed for the level after the current one, and how far in the player is (0..1) */
  levelProgress(): { level: number; into: number; next: number };
  earn(cash: number, xp: number): void;
  spend(cash: number): boolean;
  own(variantId: string): void;
  patch(p: Partial<Profile>): void;
  /** write to localStorage now (the store also saves by itself every few seconds when changed) */
  save(): void;
  reset(): void;
  onChange(cb: (p: Profile) => void): () => void;
}
// src/missions/store.ts must export:  createStore(defaults: { seed: number; equipped: Record<Form, string>; owned: string[] }): Store

// ---------------------------------------------------------------- missions
export type MissionKind = 'delivery' | 'race' | 'time-trial' | 'air-rings' | 'boat-slalom' | 'explore' | 'stunt' | 'multi'
  /** (round 6) reach someone stranded, stop beside them, bring them back */ | 'rescue'
  /** (round 13) a fare waiting at the kerb: stop beside them, drive them across town, stop to let them out */ | 'taxi'
  /** (round 6) fly over places and hold the jet steady over each for a photo */ | 'survey';
export interface Mission {
  id: string; kind: MissionKind; title: string; /** two sentences at most */ brief: string;
  /** the form it must be done in; 'any' = whatever suits. 'multi' missions change form on the way. */ form: Form | 'any';
  /** where it is picked up */ start: XZ;
  /** straight-line length in metres, for the card */ length: number;
  /** 1 easy .. 5 hard */ tier: number;
  reward: { cash: number; xp: number };
  /** seconds allowed; 0 = no clock */ time: number;
  /** (round 6) who asks for it and why; absent on missions made without a story */
  story?: MissionStory;
}

// ---------------------------------------------------------------- people and stories (round 6, all optional)
/** fragile: knocks cost pay; urgent: pay falls with time; perishable: stays fresh for a while, then loses value; passenger: hates air time */
export type CargoKind = 'fragile' | 'urgent' | 'perishable' | 'passenger';
/** someone who lives at a place and hands out work. Deterministic per seed and place. */
export interface Contact {
  id: string; name: string; /** e.g. "Harbour master" */ role: string; /** one line of personality */ trait: string;
  placeId: string; /** the place's short name */ place: string;
  /** a colour for their badge, 0xRRGGBB */ color: number;
}
export interface MissionStory {
  contact: Contact;
  /** one or two short sentences: why this job exists */ why: string;
  /** what is carried, when something is */ cargo?: { kind: CargoKind; label: string };
  /** what the contact remembers of the player, when there is something */ memory?: string;
  /** a storyline step */ chain?: { id: string; title: string; step: number; of: number; /** what finishing the storyline gives */ reward: string };
  /** how much the contact's place trusts the player */ trust: { level: number; label: string };
}
/** one line on the radio from a contact or a passenger */
export interface RadioLine { who: Contact; text: string; mood: 'info' | 'good' | 'warn' | 'bad' }
export interface Journal {
  places: Array<{ id: string; name: string; kind: PlaceKind; trust: number; label: string; /** 0..1 towards the next label */ into: number;
    people: Array<{ name: string; role: string; trait: string; jobs: number; color: number; memory?: string }> }>;
  stories: Array<{ id: string; title: string; who: string; role: string; place: string; step: number; of: number; done: boolean; next: string; reward: string }>;
  jobs: Array<{ title: string; who: string; place: string; ok: boolean; line: string; cash: number }>;
  perks: string[];
}
/** what the save keeps of people and places; written only by the missions module */
export interface StorySave {
  trust: Record<string, number>;
  places: Record<string, { name: string; kind: PlaceKind }>;
  met: Record<string, { name: string; role: string; trait: string; placeId: string; color: number; n: number; ok: number; tag: string }>;
  chains: Record<string, { title: string; who: string; role: string; placeId: string; step: number; reward: string }>;
  jobs: Array<{ title: string; who: string; place: string; ok: boolean; line: string; cash: number }>;
  lit: Array<{ x: number; z: number; label: string }>;
  revealed: Array<{ id: string; name: string; kind: PlaceKind; x: number; z: number }>;
  /** percent back on the next garage purchase; 0 = none */ voucher: number;
}
/** something to show in the world and on the maps */
export interface Marker {
  id: string; kind: 'offer' | 'checkpoint' | 'next' | 'goal' | 'place' | 'shop' | 'jump';
  x: number; z: number; /** world height of the marker; undefined = on the surface */ y?: number;
  /** radius that counts as reaching it */ r: number;
  label?: string; /** 0xRRGGBB */ color: number;
  /** for offers: which mission; for places: which place kind */ ref?: string; icon?: MissionKind | PlaceKind;
}
export interface ActiveMission {
  mission: Mission; /** seconds since it started */ elapsed: number; /** seconds left, or Infinity */ left: number;
  /** checkpoints done and in total */ done: number; total: number;
  /** one line telling the player what to do now, e.g. "Reach the dock" */ objective: string;
  /** set when it has just ended */ result?: { ok: boolean; reason: string; cash: number; xp: number; time: number; stars: 1 | 2 | 3;
    /** (round 6) the contact's last word, what happened, how the pay was made up, trust change, storyline reward */
    quote?: string; story?: string; lines?: Array<{ label: string; value: string; bad?: boolean }>;
    trust?: { place: string; from: string; to: string; up: boolean }; unlock?: string };
  /** (round 6) the cargo on board, live: condition / freshness / comfort 0..1 and the pay it is worth now */
  cargo?: { kind: CargoKind; label: string; meter: string; value: number; pay: number };
  /** (round 6) a hold or stop in progress at the current checkpoint, 0..1 */
  hold?: number;
}
export type GameEvent =
  | { type: 'offer-near'; mission: Mission } | { type: 'offer-far' }
  | { type: 'started'; mission: Mission } | { type: 'checkpoint'; done: number; total: number }
  | { type: 'completed'; active: ActiveMission } | { type: 'failed'; active: ActiveMission }
  | { type: 'discovered'; place: Place; cash: number; xp: number }
  | { type: 'level-up'; level: number } | { type: 'toast'; text: string }
  /** (round 6) a contact or passenger speaks */ | { type: 'radio'; line: RadioLine }
  /** (round 6) the cargo took a knock; `hit` 0..1 */ | { type: 'cargo-hit'; hit: number; value: number }
  /** (round 6) a storyline moved on, a reward was given, trust grew */ | { type: 'story'; text: string; sub?: string };
export interface Missions {
  /** the 3D beacons, rings and gates; already added to the scene by createMissions */
  readonly group: THREE.Group;
  readonly active: ActiveMission | null;
  /** the offer the player is standing in, if any (the UI shows "Enter to start") */
  readonly near: Mission | null;
  /** offers within reach of the player right now; regenerated as the player travels, for ever */
  offers(): Mission[];
  /** everything to draw on the maps: offers, the active mission's checkpoints, undiscovered and discovered places near by */
  markers(): Marker[];
  start(missionId: string): boolean;
  abandon(): void;
  /** call once a frame */
  update(dt: number, p: PlayerState): void;
  on(cb: (e: GameEvent) => void): () => void;
  /** the form the active mission wants right now (multi missions change it), or null */
  wantedForm(): Form | null;
  /** (round 6) people, trust, storylines and recent jobs, for the journal screen */
  journal?(): Journal;
}
// src/missions/index.ts must export:  createMissions(scene: THREE.Scene, world: World, store: Store): Missions

// ---------------------------------------------------------------- ui
/** what main.ts lets the UI do */
export interface Actions {
  /** leave the title or garage screen and play */ play(): void;
  pause(on: boolean): void;
  /** ask for a form (the simulation may refuse: no boats on land) */ setForm(f: Form): void;
  equip(variantId: string): void;
  buy(variantId: string): boolean;
  startMission(id: string): void; abandonMission(): void;
  /** put the player at a road near this point (fast travel from the big map; costs nothing) */ travel(x: number, z: number): void;
  setCamera(mode: 'chase' | 'hood' | 'far'): void;
  setQuality(q: 'auto' | 'low' | 'high'): void;
  /** recover: back on the nearest road, upright */ reset(): void;
  newGame(seed: number): void;
}
export type Screen = 'loading' | 'title' | 'garage' | 'play' | 'pause' | 'map' | /** (round 6) */ 'journal';
export interface UI {
  readonly screen: Screen;
  show(s: Screen): void;
  /** call once a frame while playing; must be cheap (touch the page only when a value changes) */
  update(dt: number, p: PlayerState, fps: number): void;
  /** set how far loading has got, 0..1, with a line of text */
  loading(progress: number, text: string): void;
  /** true while a menu wants the keyboard (main.ts then ignores driving keys) */
  readonly capturing: boolean;
  /** the garage screen shows a vehicle on a turntable; main.ts renders this object when the screen is 'garage' */
  readonly previewId: string | null;
  /** (crashes) a repair bill was just taken from the cash: say so, and the cash flashes */
  charged?(cost: number, wreck: boolean): void;
  /** a short notice in the HUD (icon name, a line, a smaller line; 'wnt' red, 'dmg' a cost) */
  notice?(icon: string, title: string, sub?: string, kind?: '' | 'wnt' | 'dmg'): void;
}
export interface UIDeps { world: World; missions: Missions; store: Store; garage: Garage; variants: Variant[]; actions: Actions }
// src/ui/index.ts must export:  createUI(root: HTMLElement, deps: UIDeps): UI
// The UI is plain DOM and 2D canvas over the WebGL canvas. It never touches three.js objects.

// ---------------------------------------------------------------- audio (round 2)
/** Everything the player hears. Synthesised in the browser with the Web Audio API: no sound files. */
export interface Audio {
  /** call from the first key press or click (browsers keep audio suspended until then); safe to call again */
  resume(): void;
  setEnabled(on: boolean): void;
  /** call once a frame while playing. `throttle` -1..1; `rebuild` 0..1 while the vehicle is changing form, else 0 */
  update(dt: number, p: PlayerState, extra: { throttle: number; rebuild: number; paused: boolean }): void;
  /** mission and progress events, for stingers */
  event(e: GameEvent): void;
  /** short interface sounds */
  ui(kind: 'move' | 'select' | 'back' | 'deny' | 'buy'): void;
  /** (crashes) the vehicle hit something: k is how hard against what it can take (1 and above wrecks it); wreck: it came apart */
  hit?(k: number, wreck: boolean): void;
  /** (police) the siren of the chase, 0 (none) to 1 (right here); call once a frame */
  siren?(gain: number): void;
}
// src/audio/index.ts must export:  createAudio(): Audio
