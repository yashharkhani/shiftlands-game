# Shiftlands

An original open-world driving game for the browser: one vehicle that rebuilds itself as a car, a bike, a boat or a jet,
an endless procedural country, and missions that never run out. Plan and module contract: `PLAN.md`, `src/core/contract.ts`.

## Run
```
npm install
npm run dev        # http://localhost:5230
npm run build      # type-check and production build into dist/ (1.7 MB)
```

## Play
W A S D drive / fly · Shift boost · 1 car, 2 bike, 3 boat, 4 jet · F take off / land · Enter start a mission ·
M big map (click a found town, dock or airstrip to travel) · J journal · C camera · R recover · Esc pause.
Progress is saved in the browser (localStorage).

## What is in it
- **World** (`src/world`): infinite, from a seed. Five biomes, sea and lakes, an endless road network with causeways,
  towns, docks, airstrips, peaks, landmarks. No terrain or road meshes are stored: flat grids follow the camera and are
  displaced on the GPU by the same height function the physics uses.
- **Missions** (`src/missions`): eight kinds (delivery, race, time trial, air rings, boat slalom, explore, stunt,
  multi-vehicle), generated for ever from the places near the player; cash, XP, levels, discoveries, save.
- **Garage** (`src/garage`, `src/vehicles`): 16 variants, four per vehicle type, each with its own livery, shape and tuning.
- **UI** (`src/ui`): title, garage, HUD with a rotating minimap (bottom-right), big map with fast travel, pause, settings,
  onboarding, touch controls.
- **Art** (`public/img`, sources in `docs/img-src`): generated with Gemini through the Antigravity CLI.

## Who built what
Orchestrated by Claude (scaffold, contract, `src/main.ts`, integration, testing). World and garage by Opus subagents,
missions and UI by Sonnet subagents, images by Gemini. Each agent's own test page is kept: `world-test.html`,
`missions-test.html`, `ui-test.html`, `garage-test.html`.

## Tested (2026-11-13, this laptop: i5-8265U, Intel UHD 620; Chrome uses the Intel graphics)
- Headless run of the real game: title, play, a mission from offer to result (time trial: 3 stars, reward paid), picking
  up air-ring, explore and stunt missions, boat on water, jet, buying and equipping a variant, pause, big map, save.
- Phone-size layout (390 x 844) and the WebGL2 fallback (`?webgl`) both render.
- Frame rate in a visible Chrome window at 1280 x 720, default settings: 39 to 48 fps (town 40, road 40, bike 48,
  boat 46, jet 39 to 41). That is with the light world, which "auto" picks on integrated graphics; the full-detail world
  measured 23 to 31 fps here. Load to ready: about 17 s.
- Not tested: a person playing it, a phone, a gamepad, boat-slalom and multi missions end to end in the real world
  (they complete in the missions agent's stand-in world), touch controls with real touches.

## Round 2 (2026-11-17)
- World (Opus): the ground's terrain maths moved into a WebGPU compute pass, run only when a grid level moves; smoother
  trees, gable roofs, more lit windows, calmer sky and fog, warmer desert. Full world in a visible window on the Intel
  UHD 620: 40 to 54 fps (was 23 to 31), so it is now the default on WebGPU. Light world (phones, WebGL2): 44 to 60 fps.
- Missions (Sonnet): seven of eight kinds completed in the real world, five by real driving, sailing or flying
  (time trial, race, delivery, boat slalom, air rings); stunt, explore and multi by script or teleport. Fairer clocks,
  rings that clear terrain, reachable stunt targets.
- UI (Sonnet): phone layout, fast-filling map tiles, map labels without overlap, touch controls (`?touch=1`), sound hooks and setting, garage cards.
- Audio (Sonnet): synthesised engines, water, wind, rebuild, stingers and interface sounds (`src/audio`); nobody has listened to it yet.
  Listen by hand at `audio-test.html`.

## Round 3 (2026-11-18)
- World: the road step at T-junctions is gone (CPU and GPU heights checked at 14 junctions, max GPU/CPU difference 0.9 mm);
  town and landmark set-up and prop streaming spread over frames. Update at car speed meets its budget; at jet speed it
  was 0.81 ms mean / 4.5 ms worst on a busy machine (targets 0.5 / 3).
- Missions: offer generation spread over frames (worst frame 5 to 9 ms, down from 22 to 58 ms; target 3 not met);
  explore checkpoints moved onto land; no starts or checkpoints inside buildings; better titles; multi missions more common.
- Audio: the bike's clicks were the master compressor (fixed); engines and wind retuned to the game's real top speeds;
  the game's own sound engine confirmed running in the live game at about 0.02 ms a frame.
- Frame rate, visible window, Intel UHD 620, 1280 x 720, defaults (full world): 43 to 55 fps; load to ready 5.5 s.
- Served for other machines: `npm run dev` on port 5230 (reloads while editing), `npm run preview` on port 5240 (the built game, stable).

## Round 4 (2026-11-18)
- Mission hitches: wide place lookups over ground not yet worked out cost 9 to 20 ms in one go. The world now has
  `prepare(x, z, r, budget)` (in the contract), which works places out a step at a time; missions wait on it before querying.
  Also fixed: landmarks with small negative cell keys were queued as towns and never worked out in the background.
  Missions per frame, visible window: car mean 0.03 ms, worst 1.0 ms; jet with boost mean 0.45 ms, p99 1.8 ms,
  3 frames of 3.4 to 4.8 ms in 1,300 (they make almost no world calls: likely garbage collection). World at jet speed: mean 0.36 to 0.49 ms, worst 2.4 to 3.1 ms.
- Multi-vehicle missions completed for real (`scripts/drive.mjs`, an autopilot driving the real simulation): 6 of 6 on seeds
  777 and 4242, car then boat then jet, 3 stars each. Fixed on the way: the far buoy could sit in shallow water, where the boat rebuilds
  itself into wheels before reaching it, failing the mission for "wrong vehicle". It now sits in open water.
  Also driven for real on seed 4242: delivery, race, air rings, boat slalom (and on 777), explore (by jet), 2 of 2 each.
- Frame stalls: switching the shadow map off mid-play stalled for 0.6 to 0.75 s. Integrated and phone graphics now start without
  a shadow map (quality step 2), and the governor steps quality back up only after 3 calm seconds and 10 s since the last step down.
  Worst frame in every scene of `scripts/perf.mjs` dropped from 600 to 750 ms to 50 to 83 ms. Left: the first second after Play has
  2 or 3 frames of 200 to 400 ms, and turning bloom off costs one frame of about 150 ms.
- Title art: the jet in the key art looked like a real airliner and was painted out (original kept in `docs/img-src-original`).
  The title screen had been loading a file that did not exist (`/img/title.webp`), so it never showed its art; it now does, as solid
  key art behind the menu. The boot screen uses the same file.
- Frame rate, visible window, Intel UHD 620, defaults: 30 to 39 fps. This was measured while other programs were loading the
  laptop (everything, including untouched CPU work, ran about 1.5 times slower than in round 3); compare with 43 to 55 fps in round 3.
- New scripts: `scripts/drive.mjs` (plays missions for real), `scripts/spikes.mjs` (worst frame per module), `scripts/hitch.mjs` (long frames in the first seconds of play).

## Round 5: environment (2026-11-18)
Two Opus agents, one for ground and sky and one for props and towns. Everything is still built in code: no image or model files.
- Sky and fog (`src/world/ground-sky.ts`, new): a golden-hour sky with a sun disc and a light cloud layer replaces three's SkyMesh.
  The same function colours the fog and the environment map, so fog always matches the sky behind it and the pink-violet cast is gone.
  Fog thins with height, and distant mountains go blue-grey before they fade.
- Ground (`ground.ts`, plus `ground-tex.ts`, new): a 256x256 tiling noise texture built at start-up (mipmapped) replaces the shader noise call (3 taps, 2 in the light world).
  - Grassland: lush and sun-dried patches.
  - Forest floor: moss and needle litter.
  - Desert: stony flats and wind ripples.
  - Mountains: scree and cracked rock, plus a wet-sand band at the shore.
  - Roads: worn edges, gravel shoulders, dirt verges, patches, tyre tracks, some solid centre lines.
  - Water: clearer shallows, and drifting wind patches in the sun glint.
- Props (`props.ts` rewritten, `props-geo.ts`, new):
  - 10 tree kinds (broadleaf, conifer, fir, birch, palm, cactus, a desert tree, scrub, bush, rock), each varying in size and tint.
  - Forests have groves and clearings, and rocks form outcrops.
  - Along roads: reflector posts and km markers, signs, utility poles with wires, guard rails on banks and causeways, and fences.
  - Near the camera: grass, flowers and pebbles. Far trees now reach the ground instead of floating.
- Towns (`structures.ts`):
  - Facades have window surrounds, glazing bars and shutters, and roofs have cornices, parapets, AC units and tanks.
  - Streets have awnings, pavements and kerbs, lamps, street trees, benches, planters and better parked cars.
  - Docks have bollards, crates, containers and a crane.
  - Airstrips have edge and approach lights, hangars, fuel tanks and two small parked planes.
  - Small detail is built only near a town. Far towns are built without it, and are rebuilt with it on approach.
- Cost, measured on frozen builds of the old and new code, alternated in a visible window (Intel UHD 620, under load from other programs):
  the frame rate matches within noise over three pairs; the new code was 3 to 8 % slower in two pairs and faster in the third.
  - Draw calls are 49 to 82 (were 46 to 79).
  - Triangles are 198k to 310k (were 210k to 267k).
  - World update on the road takes 0.41 ms against 0.26 ms before.
  - `?low` and `?webgl` both render.
- Screenshots: `shots/ground-before-*` / `ground-after-*`, `shots/props-before-*` / `props-after-*`, and `shots/comb-*` (both changes together).

## Round 6: lighting, town surroundings, missions with meaning (2026-11-18)
Two Opus agents, one for lighting and towns and one for missions.

### Lighting and the ground around buildings
This laptop plays without a shadow map (quality step 2 to 4), so towns used to look flat. Now:
- **Shade map (new `src/world/light-shade.ts`):**
  - Towns record simple box "casters": buildings, tree crowns, cars, fences, sheds, hangars and tanks.
  - These are drawn on the CPU into a small texture (1 m per texel, a 4×4 window of 256 m tiles that follows the camera).
  - The ground and facade shaders read it with one lookup each. The result is long golden-hour sun shadows and contact darkening at every quality step, including `?low` and `?webgl`, with no shadow map.
  - It is redrawn only when a town is built or a tile enters the window.
- **Facades:**
  - Darker at the foot of the wall and under eaves, with warm bounce light near the ground.
  - Fixed a bug: the colour attribute was multiplied in twice, so every town colour was squared and muddy, and parked cars looked black.
- **Town styles:** each town takes a style (brick, whitewash, adobe, timber or pastel) from its biome and its own hash, with its own palette, roof forms and spacing.
- **Glows (`light-glow.ts`):** street, pier and quay lamps, the fuel canopy and runway lights get halos, all in one draw call. Exposure is 0.42 and the bloom threshold 1.9, so sunlit walls no longer haze over.
- **Surroundings (`town-lots.ts`):**
  - Back lots: fenced yards, sheds and garages, bins, car parks with painted bays, gardens.
  - Pitched-roof houses with drives along the roads out of town, so towns thin out into the country.
  - A fuel station (no brand) in about 60 % of towns.
  - A warehouse and harbour office at docks; an apron, terminal and fuel truck at airstrips.
- **Fixed during integration:** street lamps, street trees and parked cars beside one street could land on a crossing road (a lamp stood 0.4 m from one road's centre line). They now keep clear of every road. A scan of 16 towns on two seeds finds no collider on any roadway.
- **Cost (frozen builds, old and new alternated):** about +4 to 7 % frame time; peak 85 draw calls and 337k triangles. world.update is 0.47 ms on the road and 1.1 to 1.26 ms at jet speed (was 0.77), with its worst frames 3.3 to 3.8 ms.

### Missions
- **People (`src/missions/people.ts`):**
  - Every town, dock and airstrip has 2 to 4 fixed people per seed: a name, a role (florist, doctor, harbour master, film crew, rescue coordinator...), a temperament and a trait.
  - Every offer comes from one of them with a reason ("The bride at Laninside walks down the aisle soon. Her bouquet is still here.").
- **Cargo that changes how you drive (`cargo.ts`):**
  - Fragile: knocks and hard landings cost pay, shown on a condition meter.
  - Urgent: pay falls as the clock runs.
  - Perishable: fresh for half the clock.
  - Passenger: comfort tips, complaints about airtime, chat on the way.
  - The load rides visibly on the vehicle.
- **New kinds:**
  - Rescue: stop beside someone stranded on a road out of town or off a dock, and bring them home.
  - Survey: fly the jet level over 2 or 3 places for photos.
- **Radio:** the contact (and the passenger) speak at the start, mid-way, after knocks, near the goal and at the end, on a small card with a synthesised radio chirp.
- **Consequences:**
  - Each place has five trust levels, from Stranger to Local hero, paying 0 to 20 % more.
  - Contacts remember how the last job went.
  - A lamp is lit at every place you delivered to (saved).
- **Storylines (`story.ts`):** 8 three-step stories. The last step is harder and pays 1.5 times, plus a cash bonus, a garage voucher or far places revealed on the map.
- **Journal (J):** storylines, places and people with their trust, recent jobs and perks.
- **Old saves** load with defaults. Found places on the big map are now marked as found, so "Travel here" appears (a bug from earlier rounds).

### Checks
- **Autopilot (`scripts/drive.mjs`):** every kind completes for real on seeds 777 and 4242, including the two new kinds. drive.mjs now plays stunts too, and rejoins the road when it drifts off, since corners are now built up.
- **Per-frame cost:** the extra mission cost at jet speed is about +0.1 ms. Three generator steps were split during integration: the survey's place lookups, the boat rescue's open-water search, and a wider warm-up for surveys.
- **Screenshots in `shots/`:** `light-before/after-q4-*` and `light-before/after-q1-*`, and `mis-*` (plus `-phone` versions at 844×390).

## Known weak spots
- Looks: still low-poly and flat-shaded, and on this laptop it runs at reduced resolution. At driving height, open grass beside the road is fairly smooth.
  The view into the sun is hazy, partly from bloom (threshold set in main.ts). Shallow water barely shows at grazing angles, and the sea's wave banding is regular.
  Distant broadleaf stand-ins look like diamonds, and thin wires and rails can shimmer far away.
- The title art keeps a generic ivory supercar; its jet was painted out in round 4.
- Equipping a car variant takes about 100 ms (one hitch). Minimap tiles paint over several frames, so new ground appears a tile at a time.
- Sound: the owner has listened and is happy with it for now.
- World at jet speed: world.update mean about 1.1 ms with worst frames 3.3 to 3.8 ms (towns now have much more to build). Shade-map texels are 1 m, so edges can shimmer from high up; shadows reach only about 400 to 600 m, and wild trees neither cast nor receive them.
- Missions: a few frames of 3.4 to 6 ms while offers are worked out (terrain and place queries); fragile loads suffer from the autopilot's driving; some pitch lines repeat across many offers; nobody has played the new missions by hand or listened to the new sounds yet; time limits are generous for a good driver (3 stars at about 40 % of the clock); explore missions are quick by jet.
- Not tested: a person playing it, a real phone, a gamepad.

## Query flags
`?seed=123` · `?low` light world · `?full` full world even on integrated graphics · `?q=0..4` fix the quality step ·
`?webgl` · `?go` skip the title · `?gpu` GPU timing for `scripts/perf-ab.mjs`.
Scripts: `scripts/shot.mjs` (headless screenshots), `scripts/perf.mjs` (frame times in a visible window),
`scripts/perf-ab2.mjs` (what each part costs), `scripts/img.mjs` (art to WebP).
