# Shiftlands

An original open-world driving game for the browser: one vehicle that rebuilds itself as a car, a bike, a boat or a jet,
an endless procedural country, and missions that never run out. Plan and module contract: `PLAN.md`, `src/core/contract.ts`.

## Run
```
npm install
npm run dev        # http://localhost:5230
npm run build      # type-check and production build into dist/ (3.5 MB with textures)
npm run preview    # serve dist/ at http://localhost:5240
```

## Hosting (GitHub Pages)
`.github/workflows/pages.yml` builds the game and publishes `dist/` to GitHub Pages on every push to `main` (or by
hand: Actions tab, "Deploy to GitHub Pages", Run workflow). The build uses a relative base (`vite.config.ts`), so it
works at `https://<user>.github.io/<repo>/` with no repo name in the config. One-time setup: repo Settings, Pages,
Source "GitHub Actions". Pages needs a public repo on the free plan (a private repo needs GitHub Pro or higher; the
site itself is public either way). WebGPU needs HTTPS, which Pages serves. Test a build under a sub-path before
pushing: `npm run build`, then `npx vite preview --base /shiftlands-game/` (in Git Bash prefix `MSYS_NO_PATHCONV=1`).

## Play
W A S D drive / fly · Shift boost · 1 car, 2 bike, 3 boat, 4 jet · F take off / land · Enter start a mission ·
M big map (click a found town, dock or airstrip to travel) · J journal · C camera · R recover · Esc pause.
Progress is saved in the browser (localStorage).

## What is in it
- **World** (`src/city`, since round 9): an endless city at dusk, from a seed: a dense street grid with avenues and
  highways, downtown towers, mid-rise blocks, homes, industry and a port, parks, the coast, hill districts, airports,
  landmarks. No terrain, road or building meshes are stored per place: flat grids follow the camera and are displaced
  on the GPU by the same height function the physics uses, the road plan is painted by the ground shader, and every
  building is an instanced box drawn by one facade shader. The old wild country (`src/world`) is still there: `?world=wild`.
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

## Round 7: crashes (2026-11-21)
The crash physics built for the portfolio's test drive and journey (`yashharkhani-portfolio`, branch `crash-physics`),
brought over and fitted to the open world. Copies of every changed file as it was before: `docs/before-crash/` (see its `ABOUT.md`).

- **A hit** (`src/vehicles/crash.ts`): the vehicle is a box, sized per form, against everything solid near it.
  - What is solid: buildings, sheds, parked cars, trees, rock, lamps and poles, and faces too steep to climb.
  - A hit is an impulse with bounce, friction and turning inertia. A knock throws the vehicle back, an off-centre hit spins it,
    and for a moment the controls go soft (`sim.slip`, `spin`, `stun`, `shock` in `sim.ts`).
- **Tiers**, by speed into the obstacle:
  - Under 2.5 m/s: a scrape (sparks).
  - Above that: a knock; above 45 % of the vehicle's limit, a hard knock with a short hit-stop.
  - At the limit, a wreck: car 16, bike 10, boat 13, jet 18 m/s. Touchdowns: 22, 15, 20 and 30 m/s.
  - Coming down out of the jet is a landing, never a crash.
- **A wreck:**
  - The vehicle comes apart into the pieces its rebuilds use. They tumble, bounce, roll, lie flat, float on water and stop
    against walls, in slow motion at first.
  - A camera watches from a spot with a clear view. It moves if a building or tree gets in the way.
  - After 2.3 s the vehicle is rebuilt, 1.6 s of grace follows, and it drives on:
    - wheels: on the nearest road within 150 m, heading the way it was going (else a few metres back from the hit);
    - the boat: in open water near by;
    - the jet: in the air over the crash, at least 60 m up.
  - When that is far from the crash, the camera cuts back instead of sliding through the town.
- **Sound** (`audio.hit`, new in the contract):
  - A thud, a crunch and a bite of metal, louder for harder hits.
  - A wreck adds the rattle of pieces; the rebuild servo plays while it goes back together.
  - Nobody has listened to any of it yet.
- **Missions** read crashes through `PlayerState`, as before: a knock or a wreck is a sudden loss of speed.
  - Fragile loads and passengers feel it. A wreck costs a fragile load about 44 % of its condition, and about 4 s.
- **Fixed on the way** (these mattered only once hits became real):
  - Street lamps and quay masts were solids 999 m tall. A jet crossing a town at any height would have wrecked on a lamp
    post. They now have their models' heights, 6.2 m and 9 m.
  - A parked car was one circle of 1.5 m, which reached 0.45 m onto the road. It is now two car-width circles along the car.
  - `main.ts` held on to the array `world.solidsNear()` returns. The world reuses that array for every caller, and the
    missions query it too, so until the vehicle had moved 20 m it could be testing another place's solids. It now copies them.
- **Tested** (headless Chrome on this laptop):
  - `scripts/crash.mjs`, 19 checks, all pass:
    - a knock, a glancing hit (it spins), a hard knock;
    - wrecks of the car, bike, jet (low into a town) and boat, each rebuilt on the road, in the air or on the water with every piece back;
    - the same crash twice gives the same debris;
    - a 14 m drop is a hard knock and a 32 m drop a wreck;
    - the jet comes down onto its wheels with no contact;
    - the garage swaps the car's build in the middle of a wreck;
    - 0.74 km of town road from the start with no contact.
  - The WebGL2 fallback (`?webgl`) draws a wreck. `npm run build` passes.
  - Busiest town: 166 solids within 70 m of the vehicle (the pool holds 256).
  - Missions by the autopilot (`scripts/drive.mjs` now also reports knocks, wrecks and what each hit was).
    Six kinds on seeds 777 and 4242, driven flat out as always:
    - 8 of 12 completed: on 777 delivery, race, time trial, rescue and multi; on 4242 delivery, race and rescue.
    - 4 did not: explore on 777, and time trial and explore on 4242, ran out of time; multi on 4242 was in the wrong vehicle too long.
    - Boat slalom, air rings and stunt (777) completed with no contact at all.
    - Why: the autopilot steers straight at its targets, at up to 180 km/h through towns and back lots. That worked while the
      old push-out slid it round whatever it touched. It now wrecks 0 to 18 times a mission against parked cars, lamps,
      trees, sheds and houses, and after a rebuild it often heads back into the same lot.
    - Round 6 recorded every kind completing on these seeds.
    - A careful mode (`--careful`: under the wreck speed in towns and off the road) did worse, 4 of 12: the autopilot keeps
      bumping along obstacles instead of going round them. Steering round obstacles is not built.
- **Not verified:** by hand (the limits, spin and slow motion are tuned from numbers and screenshots), the sound, the phone.
- **Test hooks:** `__m.set({ wreck: true | m/s, hold: true })` (hold: only scripted steps move the game), `__m.crash`
  (`state`, `wrecks`, `last`: tier, impact, what it hit).

## Round 8: surroundings (2026-11-25)
The country round the road, made richer and kept light. The look is soft and stylised; near trees are unchanged.
Everything is still built in code, and no new texture or model files were added.
- **The far forest canopy** (`ground.ts`, new `cover.ts`):
  - Past the near trees, forests are the ground itself: raised by the trees' height (8.5 to 12.5 m, by species) and
    painted as crowns from the noise texture already sampled (no new taps).
    - It covers wherever `props.ts` would put trees, because both read the same chance fields (`cover.ts`).
    - Roads, towns, airstrips, water, the tree line and steep ground stay clear.
  - It rises from just past the full trees (150 m in the light world, 280 m in the full one) and reaches the fog.
  - Broadleaf is mid-green, birch yellow-green and conifers dark teal, and some broadleaf stands turn gold and rust.
    The canopy leans to the low sun.
  - It costs no draw call and no triangle. Bare hills beyond the trees are now wooded ridges, and forests show from the air.
  - Stand-in trees now go out to 850 m in the full world (was 1100); the light world keeps 550 m.
  - The broadleaf stand-in is a rounded 12-triangle crown with soft normals (it was an 8-triangle octahedron that read as a diamond).
- **Farmland** (new `fields.ts`): about half of open grassland is fields.
  - Columns 27 to 117 m wide, cut into fields of their own length, so the edges stagger.
  - Crops: pasture, meadow with flowers, wheat, stubble, ploughed earth, young rows, rapeseed and lavender, by hash, with rows
    that fade to their average where they get finer than a pixel. Every field has a grass margin.
  - One layout, written for the CPU and in TSL. The ground shader paints it only on farmland pixels (a branch), and the
    slow parts (the layout warp, the farmed share) come from the vertices, interpolated.
  - Farmland has no wild copses and few bushes or rocks in its fields.
- **Hedgerows:**
  - Some field edges have hedges (gaps for gates), painted as a dark line on the ground everywhere.
  - Near (within the full-tree range): a lumpy 1.75 m hedge, 62 triangles per 16 m, with a leaf-clump pattern from the
    noise texture (one tap, its own material).
  - Out to the stand-in range: a 4-triangle stand-in.
  - Now and then a tree stands in a hedge, with a stand-in like other trees, so hedgerows read as lines of trees from afar.
- **The forest edge** (near chunks, where a road runs through woods):
  - A row of trees 12 to 16 m out, about every 6 m, with gaps where the wood thins.
  - A broken second row behind it, and bushes in front.
  - Ferns in the scatter round the camera, and fallen logs on the forest floor.
- **Cost** (`scripts/perf-world.mjs`, new: frame times at a forest road, a farmland road, a jet over woods and over fields,
  seed 777, quality step 3, visible Chrome window).
  - The original was a frozen build of the code before this round. The two builds were alternated, and the laptop's load
    drifted a lot between rounds.
  - **Light world** (what this laptop plays): both builds hold the same 56 fps at all four spots, a frame cap, so the change
    shows only as less headroom.
    - GPU time per frame (median, `?gpu`): about +0.35 to 0.4 ms (+5 to 7 %) on the farmland road and over the woods, and the
      same on the forest road.
    - Draw calls at most +3. Triangles: about 200k on the farmland road for both builds; forest road 158k to 202k against 163k to 198k.
  - **Full world:** frames were 11 to 19 % slower in the first clean pair (forest road 23.2 → 25.7 ms, farmland road
    18.8 → 21.4, jet over woods 24.7 → 27.4, jet over fields 27.3 → 32.5). The GPU timer showed +7 to 12 %.
    Triangles were equal or lower, since stand-ins now stop at 850 m.
  - **World generation** (headless, 600 scripted steps; mean per frame):
    - Light world: unchanged within noise, 0.12 to 0.27 ms on both builds. The worst props frame is about 2 ms on both.
    - Full world: +0.05 to 0.3 ms.
- **Tested** (this laptop):
  - `scripts/crash.mjs`: all 19 checks pass.
  - No collider on any roadway: 2,626 colliders checked round five spots on seeds 777 and 4242.
  - The WebGL2 fallback draws the fields, hedges and canopy.
  - `tsc` and `vite build` pass. The build went to a scratch folder, because `dist/` is in git.
  - Screenshots, before and after, light world: `shots/before-final-*`, `shots/after-final-*`.
- **Not done or not verified:**
  - The mission autopilot (`scripts/drive.mjs`) was not re-run. The forest edge puts trees 12 m from forest roads, and the
    autopilot cuts corners.
  - Hedges are not solid: a car drives through them. The trees in them are solid.
  - Near hedges appear at the full-tree range (120 m in the light world), replacing the 4-triangle stand-in.
  - The minimap does not show fields.
  - Nobody has looked at it by hand, or on the phone.
- **Test hooks:** `world.dev.fields` (the layout on the CPU); `world.dev.ground.dev.dbg.value = 6` shows the farmland mask.

## Round 9: the city (2026-11-29)
The low-poly country did not match the smooth PBR vehicles, so the world is now an original city at dusk (`src/city`),
dense enough to feel like a big racing-game city from the road and from the air. The old world stays behind `?world=wild`
(round 8 is also copied to `../crew-2-game-backups/round8-2026-11-29`).
- **Plan** (`layout.ts`, CPU and TSL): avenues every 600 m both ways, every 4th a wide highway (with a causeway across
  shallow water); each 600 m strip between avenues holds 4, 5 or 6 blocks (150, 120 or 100 m). Cells can be big blocks,
  parks, stadiums, plazas with an observation tower, or airports (two cells, a runway along x). Streets end at the
  water. Downtown cores (one per 3.2 km), industry and hills decide what is built.
- **Blocks** (`blocks.ts`): towers in tiers (podium of shops, shaft, crown, spire, beacons), perimeter blocks of
  mid-rise with courtyards, houses with pitched roofs and front gardens, warehouses, container rows, port cranes, parks;
  along every kerb lamps, street trees, traffic lights at big junctions and parked cars. Deterministic per block, cached;
  the same data gives the colliders (now axis-aligned boxes for buildings).
- **Drawing**: four instanced pools (buildings, houses, trees, cars: one draw each) streamed per block in three levels
  (far: tall things to 1.45 / 2.3 km; mid: every building; near: plant, signs, kerb furniture, cars). `facade.ts` draws
  every box: window grids by kind, lit windows at dusk, glass that mirrors the sky, shop fronts and signs, neon blade
  signs, roofs; far away it settles to its average. The ground paints lanes, zebra crossings, kerbs, paving, lawns,
  parks, car parks, the runway and the lamps' pools of light; past the buildings it becomes a carpet of roofs and lit
  windows, so the city goes on to the horizon. Which road segments exist comes from a small texture worked out on the
  CPU (`roadmap.ts`): computing it per pixel cost about 100 ms a frame here.
- **Light** (`sky.ts`): dusk, the sun 3.5 degrees up, a violet zenith, an orange band, a lilac horizon, city light on
  the haze; the environment map has a ring of warm light so car paint and glass catch the city.
- **Places** (`places.ts`): districts at some avenue junctions (named by their zone: Downtown, Square, Heights, Yards),
  piers where the sea is close, airports, hill tops (kept clear, with a mast), towers, stadiums, big wheels. The HUD
  names the district you are in (`World.areaName`).
- **Missions**: unchanged in kind. Gates are not blocked by lamp posts; air rings are lifted over buildings
  (`World.topAt`); a saved position from another world is put back on the nearest road.
- **Crashes**: buildings are boxes; `crash.ts` has box-against-vehicle contact (separating axes), pieces bounce off
  boxes, the crash camera sees them.

### Checks (this laptop, Intel UHD 620)
- `scripts/crash.mjs`: 20/20 (two checks adapted: a glancing hit runs in at 35 degrees to a building's flat face; the jet
  comes down on an airport runway, as there is no open country). Includes 2.6 km of road driving with no contact.
- `scripts/drive.mjs`: race 3 stars, air rings 3 stars (no ring inside a tower). The delivery failed: the autopilot
  steers in straight lines between checkpoints and drives into building rows (a bot limit, not a game fault).
- `scripts/perf.mjs`, visible window: light city 48 to 59 fps (town 59, road 55, bike 59, boat 54, jet low 52,
  jet 600 m 48), 150k to 280k triangles, 49 to 73 draw calls in all. Full city 31 to 47 fps at the lowest resolution
  step (the old full world measured 23 to 31).
- Streaming at 160 m/s (jet) and driving: world.update mean 0.08 to 0.18 ms, worst 2.7 ms, no frame over 30 ms.
- WebGL2 (`?webgl`) draws the same city.

## Round 10: towards realistic surroundings (2026-11-29)
Aim (the owner's reference: a Three.js/WebGPU street under an overpass, soft night light, photo textures): look first,
about 30 fps on this laptop accepted.
- **Textures from Gemini** (Antigravity CLI, brief in `docs/city-texture-brief.md`): asphalt, brick, cast concrete,
  plaster, corrugated metal, roof gravel (sources `docs/img-src/city`, WebP in `public/tex` by `scripts/tex.mjs`). The
  quota ran out after those six; `docs/city-texture-brief-2.md` lists the 13 still to make (paving, roof tiles, grass,
  windows, shop fronts, murals, palm frond, leaves, bark). Until then `scripts/tex.mjs` draws stand-ins for the leaves,
  palm frond and bark. Walls are textured by building kind and tinted per building; the ground has real asphalt (two
  scales so the repeat does not show), concrete under the paving slabs, gravel on far roofs. A bump from each
  texture's own light and dark (`surface.ts`) gives joints and grain relief without normal maps.
- **Time of day** (`mood.ts`): overcast night, dawn, overcast day, dusk, round and round (18 min a round; `?time=night|dusk|day`
  pins one, `?cycle=600` sets the length). Sky, clouds, fog, sun or moon light, sky fill, exposure, window and lamp
  brightness and the environment map (re-baked as the sky changes) all follow it.
- **Shadows**: the sun's shadow map now covers 140 m round the vehicle (2048 texels) and buildings, trees, palms and
  cars cast; shadows are the last thing the quality governor gives up.
- **Street detail**: elevated highways over every highway line (deck, parapets, deck lamps, pillars in the median that
  collide; `nearestRoad` puts you in a lane, not on a pillar); trees with leaf-card crowns and wind sway; palms on the
  avenues near the water and in some districts; awnings over shops, benches, bins, bus shelters; windows with frames,
  ceiling-lit rooms, blinds and curtains, offices lit in runs along a floor.
- Checks: `scripts/crash.mjs` 20/20. `scripts/perf.mjs low` (visible window): 29 to 41 fps (town 30, road 31, bike 33,
  boat 30, jet low 29, jet 600 m 41), 120k to 270k triangles; it was 48 to 59 before this round.

## Round 11: the second set of Gemini textures (2026-11-29)
- Gemini made 9 of the 13 in `docs/city-texture-brief-2.md` (log `docs/city-texture-job-3.log`): paving slabs, roof
  tiles, lawn grass, a home window, an office pane, two shop fronts (both versions of the second kept, so three), two
  murals. The quota ran out again before mural C, the palm frond, the leaves and the bark; the next morning
  `docs/city-texture-brief-3.md` got those four (log `docs/city-texture-job-4.log`; the palm frond asked for left to
  right, stalk at the left, so it maps onto the frond cards as it is). All 19 textures are now Gemini's; the drawn
  stand-ins in `scripts/tex.mjs` only come back if a source image is removed.
- `scripts/tex.mjs` packs the windows, shop fronts and murals into one atlas, `public/tex/facade.webp` (4 x 2 slots of
  512), so the facade shader samples it once per pixel. It samples with gradients taken from the continuous wall
  coordinates, so the slot edges do not pick the smallest mip and leave seams.
- Upper-floor panes show the window picture: homes a white frame with curtains, offices dark glass with ceiling panels.
  At night the glass glows with the room, curtains more, ceiling panels most. The ground floor of city buildings and
  of tower podiums is a row of shop fronts with lit interiors and the neon sign bands over them. A tower standing on
  its podium, and a setback crown, carry a flag (seed + 2) so they get no shop floor of their own. Viaduct pillars
  (most faces) and one windowless side wall on some low buildings carry a mural; the wall's grain shows through the
  paint. Pitched roofs have clay tiles, some weathered grey. Pavements and plazas use the slab picture, lawns the grass.
- Checks: `scripts/crash.mjs` 20/20. `scripts/perf.mjs low`: 31 to 49 fps on the first run (town 35, road 34, bike 31,
  boat 37, jet low 37, jet 600 m 49), 26 to 39 fps on a later run when the CPU timings had doubled too (laptop hot after
  three crash runs). With the last four textures in: 22 to 39 fps (CPU timings still in the slow state).
- **The long frames (0.7 to 1 s, about one per perf run) are gone.** Cause: each time the sky moved on, `ground.ts`
  baked the environment map into a new render target and gave the scene the new texture, and every material that
  reflects it was rebuilt (`scripts/stalls.mjs "low&cycle=60"`: 20 frames of 500 to 770 ms in 25 s, one per re-bake).
  Re-bakes now render into the same target (PMREMGenerator's `renderTarget` option), so the texture never changes:
  3 long frames in the same test, all while loading, and the map's pixels still follow the clock (read back at day,
  night and dusk). This also fixes the garage stage, which kept the first map and was left with a disposed texture.
  `scripts/stalls.mjs` lists every frame over 150 ms while driving, with the quality step, environment swaps and the
  time in world.update and render.
- **Viaduct deck**: asphalt (the gravel texture at a fine scale) with three lanes each way, white edge lines, dashed
  lane lines and a yellow double line; at night the deck lamps light it (their spacing offset is kept in the deck's
  seed, so the shader knows where they stand).
- Checks after these: `scripts/crash.mjs` 20/20. `scripts/perf.mjs low`: 28 to 37 fps, worst frame 50 to 100 ms in
  every scene (it was 670 to 1030 ms in one scene of each run).

## Round 12: realistic parked cars (2026-11-30)
Only the city's parked cars changed; the player's vehicle is untouched.
- **Gemini reference sheets** (`docs/car-brief.md`, log `docs/car-job.log`, sources `docs/img-src/cars`): one original
  car per image, side, plan, front and rear views on magenta. Saloon, hatchback, SUV, van and taxi are in; the police
  car's first sheet was rejected (views turned, an extra view, too close to a real model) and waits for a cleaner one
  (task 3). Gemini's sheets were imperfect (views facing the wrong way, grid lines, labels, front and rear drawn larger):
  `scripts/cars.mjs` copes. It keys the magenta out, ignores a margin round each quarter, takes each view's biggest
  blob (rows, then columns in those rows), mirrors a side or plan view whose red tail lights are at the right, greys
  out see-through glass, and reads the shape: the outline's top and the sill along the car, the wheels (where the
  outline reaches the ground; radius from the tyre's width), the width along the car from the plan, and the
  cross-section from the front view (half width by height, mirrors clipped). It picks 14 stations along the car where
  straight lines would miss the outline most (at least 20 cm apart), and writes `src/city/car-shapes.ts` and the atlas
  `public/tex/cars.webp` (a row per type: side, plan, front, rear).
- **The mesh** (`props-geo.ts`): every type has the same layout, 14 rings of 11 points (up the side, over the roof,
  down the other side), an underside, flat end caps and two wheel cylinders (about 390 triangles). Each type's
  positions and normals sit in a float texture; the vertex shader reads the instance's type there, so all types stay
  one instanced draw. The photo views are projected onto the body by the normal (side, plan, front, rear); the wheel
  caps take the side view's wheels. Silver paint takes the instance's colour (unsaturated bright texels, scaled by the
  sheet's paint brightness); the taxi keeps its livery. Glass and paint are glossy, tyres and trim matt.
- `blocks.ts`: types by share (saloon 34 %, hatch 29 %, SUV 22 %, van 11 %, taxi 4 %), one random number as before;
  each car's collision box is its real size.
- Checks: `scripts/crash.mjs` 20/20. `scripts/perf.mjs low`: 32 to 41 fps (310k to 418k triangles, from 205k to 290k);
  the full world draws about 1.4k parked cars near the camera, about 960k triangles in a town street.

## Round 13: people, police, passengers (2026-11-30)
### People on the pavements
- `src/city/crowd.ts` (who is where and what they do) and `src/city/crowd-geo.ts` (the figure and its pose on the GPU),
  made in `city/index.ts` and given to the game as `world.crowd` (contract: `Crowd`, `CrowdEvent`).
- **The figure**: about 1,300 triangles built in code, smooth lofted rings for the body and limbs, an ellipsoid head
  with a nose and ears, shoes, hands. One instanced draw for everybody. Each person has a height, a build (shoulders or
  hips), a top, trousers or a skirt or shorts, short or long sleeves, sometimes an open jacket over a shirt, skin, hair
  (short or long, some grey) and shoes. Simple ambient occlusion is baked by rule (under the arms, between the legs,
  under the chin). The pose comes from the CPU every frame as joint angles (hips, knees, shoulders, elbows, spread)
  plus a whole-body pitch and roll, so the walk, the run, the side-step, the fall and getting up are the same numbers.
  All instance data is one interleaved buffer (WebGPU allows only eight vertex buffers).
- **Where they walk**: people are made out of sight or far off (90 m in view, 34 m out of it, 12 m on a fresh start
  or after fast travel), weighted by how busy the place is (downtown most, parks and industry few, hardly any by
  highways), up to 210 (110 in the light world), and dropped past 175 m. They walk the pavements 1.35 to 1.9 m in from
  the kerb (clear of the lamp posts and traffic lights), and at each corner turn, cross the road ahead on its zebra,
  cross their own road, or go back; a road that ends turns them round. Some stand about, alone (some on the phone) or
  two talking.
- **The player's vehicle**: someone it is about to run into usually runs sideways out of the way (about 28 % freeze); a
  slow vehicle pushes people aside; above 2.2 m/s it knocks them flying (the hit is swept along the frame's travel, so
  speed cannot skip it). They tumble, bounce off buildings, land and lie still; below about 43 km/h they get up after
  a few seconds and run off. Everyone within 45 m runs away. A hit is a `CrowdEvent` (for the police, below) and a
  thump; it never changes the vehicle's physics, so the crash tests stay repeatable. Nobody stays down for ever: the
  fallen are cleared after 45 s or 120 m.
- Checks: `scripts/perf.mjs low` with and without people (`?nocrowd`) is the same within run-to-run noise (town street
  38.1 against 37.4 ms; +145k triangles, +0.5 ms CPU per frame); `scripts/crash.mjs` 20/20; WebGPU and WebGL2.

### Realistic people (Gemini sheets)
- `docs/people-brief.md` (log `docs/people-job.log`, sources `docs/img-src/people`): eight original, ordinary people,
  one per image, front, side (facing left) and back, standing with the arms down, on magenta: a man in a rolled-sleeve
  shirt, a woman in a knit sweater and jeans, an older man in a wool jacket, a woman in a red dress, a young man in a
  hoodie, a woman in a blazer and pencil skirt, a man in a field jacket, a woman in a t-shirt and shorts.
- `scripts/people.mjs` cuts the three views (dropping guide lines, mirroring a side view that faces the wrong way: the
  toes point the way a person faces), drops the outline's magenta-tinged edge, spreads the body's colours outwards into
  the empty space, and writes the atlas `public/tex/people.webp` (3072 x 2304, 384 x 768 a view) and
  `src/city/people-looks.ts`. `--debug` draws the fitted body on each sheet (`shots/people-<id>.png`).

### People fitted to their photos (round 14)
The first version projected the sheets onto one generic figure, and they did not fit it: faces ran down long necks (the
neck was found at the mouth on the long-haired looks), hair and shoulders landed on the wrong surfaces, hands were
mittens of smeared colour, and arms showed on the body's sides. Now each look has its own body, built from its photos:
- **The body is the photos' outline.** `people.mjs` slices each person every 5 mm up the body: at each height the
  front and back views give how wide the body, each arm and each leg are, and the side view how deep. The body is lofted
  through those slices (the column from the hips to the head top, one piece per arm and per leg, the skirt, the long hair
  down the back), so every view, projected straight back onto it, lands where it belongs. Arms are the outermost thing
  from the shoulder down; where a gap shows, their inner edge is measured, elsewhere it is a usual arm width (and the arm
  takes a centimetre more of the body, so the body's edge is never painted with arm). Hands are found by their skin
  (nearer the face's colour than the clothes beside them: khaki shorts are close to skin, but not that close), each
  hand's fingertips on its own. In the side view: long hair is the head's hair colour from the back edge forwards (and a
  ponytail hanging clear of the back), so the back is not a hump; a hand in front of the hip is bridged over; the arm's
  depth comes from its skin (bare forearms, the hand), or the middle of the body at the armpit.
- **Joints from the photos**: the shoulder a little under where the outline narrows, the hip above the measured crotch,
  each at the arm's or leg's own middle. The elbow and knee bend each arm and leg as one piece (the slices round the
  joint share the bend), so nothing seams there; a skirt follows the thighs (each half most of the way with its own), so
  legs do not push through it, and a skirt look takes shorter steps.
- **Where the side view shows the arm**, the body's side (and, by the hand, the thigh's) is painted from just in front of
  or behind it instead (mirrored out past the arm, kept inside the body's depth, and from the front and back views
  where there is no body beside the hand). The side photo's hand can hang lower than the front photo's (the views do not
  quite agree); that is measured too.
- **Faces** (after a close look showed them distorted): the head is sliced every centimetre, and its slices are denser
  round the front. The side view's profile has its nose taken out (bridged from under it to its top), so the face's
  front is the cheeks and eyes, not a ridge at the nose tip's depth right across it; the nose is put back as a narrow
  ridge. The side view shows the face edge on, and painted on the side of the head it put a second pair of eyes where
  the face is not: the front 4 or 5 cm of each slice of the head is painted from the front view, unless it is seen from
  nearly side on. The jaw is only at the front: behind it the slices narrow smoothly to the neck (no ledge round the
  back of the neck at the chin's height), and under the jaw the side view paints what faces down. What faces up or
  down is painted from the front view in a slice's front half and the back view in its back half (before, the back
  of a head could show eyes or lips). A ponytail hanging clear of the head, and long hair seen beside a neck, are the
  hair part's (painted from the back view); with hair beside the neck the face and neck are only as wide as their skin.
- **Each body's vertices are in the same order**, so one instanced mesh draws every look: the rest positions and normals
  of the 16 bodies (eight looks, and each mirrored: built flipped, so its triangles still face outwards) sit in a float
  texture the vertex shader reads by vertex and body. Mirrored people read their views flipped back.
- About 2900 triangles a person (900 before). `scripts/perf.mjs low`: 47 fps in the town street (39 before, within the
  usual range); the people texture is 0.36 MB. WebGL2 renders them the same.

### Police
- `src/city/police.ts` (the chase) and `src/city/police-geo.ts` (helicopter, boat, light bar), made in `city/index.ts`
  and given to the game as `world.police` (contract: `Police`, `PoliceState`, `PoliceEvent`, `Mover`).
- **Wanted**: knocking someone down is a crime, a star each, up to five; so is ramming a patrol car at speed (being
  rammed by one is not). The units come in whatever matches the player's vehicle: patrol cars for the car and the bike
  (2 to 6 by stars), patrol boats on the water (1 to 3), helicopters for the jet (1 to 3). Change vehicle in front of
  them and the matching units are sent; the others drive off.
- **The patrol cars** are our own saloon and SUV in an original police livery, taking turns: `scripts/cars.mjs` repaints
  their photo views (white, a royal blue band along the middle of the doors edged with thin reflective lime lines and
  running round the bumpers, a black push bar; POLICE lettered by the shader, round 15), keeping the photo's light and
  shade and leaving the wheels and glass alone; they are car
  types `police` and `police-suv` (parked cars never use them), with a flashing red and blue roof bar (with halos).
  Gemini's police car sheets (`docs/car-brief-police.md`, two runs, four drafts in `docs/img-src/cars/rejected`, not
  committed) all came out as a well-known real police cruiser, so none is used. They drive the street grid: at every junction the way out that ends nearest their goal, slowing for
  turns (walking pace for a turn back); within 55 m and with nothing solid between, they leave the lanes and come
  straight at the player, cutting in ahead. They are movers in the crash module: the player knocks them about and
  they push back, so they can box the player in. **The helicopter** (built in code: navy and white, spinning rotors,
  flashing lamps) holds over the player above the roofs, or sits on a jet's tail. **The boats** steer round the shore
  and ease up alongside.
- **Busted**: held still (under 3.2 m/s) within 7.5 m of a patrol car for 1.6 s, within 11 m of a boat, wrecked
  within 35 m of either, or a helicopter within 75 m of the jet for 5 s. A fine of $50 + $75 a star, never more than half
  the cash in hand (at least $25), the BUSTED card, three seconds without controls, then back on a road near by.
- **Escape**: units see the player within 125 m (cars), 170 m (boats) or 300 m (helicopters). Out of everyone's sight
  they go to where the player was last seen, then search round it; reinforcements come only while someone sees the
  player. 8 s plus 3 s a star out of sight and they give up ("You lost them"); that clock only starts once a unit has
  seen the player (or 45 s after the crime). No fast travel while wanted. Patrol cars ease off as they close on the
  player from behind, so contact is a nudge; knocking a patrol car is a crime only when the player drove into it.
- **Tuning by play** (`scripts/chase.mjs`: a getaway driver runs the street grid at a set speed, braking for turns, for
  up to 120 s; 3 runs each): at 15 m/s the police stay on the bumper (no escape); at 30 m/s 2 of 3 escape (31 to 64 s);
  at 45 m/s 3 of 3 (17 to 65 s); at three stars and 45 m/s 2 of 3 (36 to 100 s). What it found and fixed: the escape
  clock ran before any unit had arrived (every chase "escaped" at 11 s); patrol cars only tailed; a patrol car running
  into the player raised the stars; patrol cars caught up at full speed (rams at 10 to 16 m/s).
- **The screen**: the stars under the cash (flashing while unseen; under the map buttons on a phone), a Busting bar,
  red and blue dots on the minimap (held on the rim when further), a synthesised siren (a wail) as loud as the nearest
  unit is near, the BUSTED card with the fine.
- Checks (headless, `seed=424242`): a car chase from 190 m to a bust in about 10 s; a helicopter chase of a jet to a
  bust; a boat chase to a bust; an escape (out of sight for 16 s at two stars); the phone layout.
  `scripts/crash.mjs` now runs without people (`?nocrowd`): they are made at random, and a knocked-down passer-by
  brings the police, so two runs of the same crash would differ. 20/20.

### Passengers: taxi jobs
- A new mission kind, `taxi` (contract `MissionKind`), offered in town and in the street grid, and always at least one
  on offer. A cab dispatcher gives the job; the fare waits a few blocks away (a real person from the crowd, on the
  kerb, waving: `Crowd.hail`). Stop beside them: they walk over, and the stop only counts once they are at the car
  (`approach`, `board`). Then drive them to another district by road (0.6 to 2.5 km), car only, and stop: they get
  out and walk off to the pavement (`alight`). Pay is the fare plus a comfort bonus (the round-6 passenger meter:
  knocks and air time shake them), three stars by time, the passenger's lines on the radio ("Taxi! Over here!").
  Knock your own fare down and the job is over; abandon it and they go back to being a passer-by.
- Checks: a whole job in headless Chrome (offer, hail, walk over, board, three checkpoints, drop-off, alight, result:
  "Priya got to Morford Heights, all smiles, with 2:13 to spare", $200).

## Round 15: car bodies and paint (2026-12-01)
Close up, the cars (the police most of all) looked melted: a coarse body (14 slices of 11 points), the side photo's
wheels painted flat on the body over the real ones, paint tinted texel by texel (reflections made it speckle red and
grey), and the plan photo's white roof bleeding down the side windows.
- **Bodies** (`scripts/cars.mjs`, `props-geo.ts`): 40 slices along each car, closer at the bumpers, each 14 points up
  each side and 5 across the roof, as high as the side photo, as wide as the plan photo, and narrowing up its height as
  the front and rear photos both do. Over each wheel the body's bottom rises into an arch, and the wheel shows: a
  16-sided cylinder just inside the body's sides, its ends the side photo's wheel. The roof's edges sit just under the
  side photo's outline (the outline's top is the roof's middle), and each photo's colours are spread 12 texels past its
  outline, so a body sampled just outside it is not edged in background.
- **Near and far**: the detailed body (about 2000 triangles) draws the parked cars within 70 m of the vehicle (45 on the
  light setting) and every police car; beyond, a plain body of 14 of the same slices (about 450). `stream.ts` copies the
  near ones into their own instanced mesh each frame; both shaders test the same distance, so a car is drawn by one or
  the other, never both or neither. About 45 of 850 parked cars are near at a time.
- **Paint**: where the paint is, per photo texel, then each texel goes with the majority of its 7 x 7 neighbours (specks
  go, lights and badges stay) and is softened; kept in `public/tex/carmask.webp`, which the shader blends like the
  photos. The police livery is painted on that mask too (clean edges, no grey specks in the white).
- **Which photo where**: the plan photo only on what is nearly level (roof, bonnet, boot lid), the front and rear photos
  only on what faces them squarely; the side photo has the rest, the glass leaning in included.
- **The police cars' livery** (asked for after the first look: the navy lower body read as black, at dusk and night most
  of the car): white, with a royal blue band along the middle of the doors (from 33 to 49 % of the car's height) edged
  above and below with a thin lime line, running round the front and rear bumpers; POLICE in heavy white capitals in
  the band on the doors and in blue across the bonnet. The lettering is the shader's, from a small canvas texture: the
  side photo paints both sides the same way round, so lettering in it would read backwards on the right; the shader
  runs it front to back on the left and back to front on the right, so it reads left to right from either side.
- Also fixed: the people's shader passed 17 values from vertex to pixel stage in some lighting (a police chase), over
  WebGPU's 16, and that variant failed to build; packed into fewer.
- Checks: `scripts/crash.mjs` 19/19; `scripts/perf.mjs low` 46 fps in the town street (47 before).

## Round 16: the viaduct to drive on, fire thrust, crash costs (2026-12-01)
- **The viaduct is a road** (`blocks.ts`, `layout.ts`, `city/index.ts`, `sim.ts`, `crash.ts`). The elevated highway
  used to be a flat slab per stretch at its own height (steps of 4 m on average along a hilly highway, up to 14 m), and
  nothing could drive on it: a car landing on it fell through. Now:
  - The deck rises and falls with the hills: `L.deckTop` is 12 m over the highest ground within 75 m along the line,
    and each stretch is built in straight pieces of about 55 m between those heights. Boxes can slope along their
    length (a rise in the box record, sheared in the facade shader), so the deck, its parapets and the ramps are still
    plain boxes. Stretches meet over the crossings at the same height.
  - Ramps: after every avenue crossing (every 600 m) a ramp climbs the outer lane on each side of the highway, the +
    side going +, the - side going -: 170 m of climb (about 7 %, eased at both ends) and 32 m level with the deck, open
    to it. A streets crossing under the climb has at least 4.9 m of headroom. The ramp's outer wall angles in at its
    end to meet the deck's parapet, so a car driving straight on is led onto the deck. No street lamps (their arms)
    where a ramp climbs past; the ground leaves their light out there too.
  - Driving on it: the deck and the ramps are floors (a list per block, like the solids). The vehicle stands on the
    highest floor at most 1.2 m above it (`world.floorAt`), so it drives up a ramp, along the deck and off its end,
    while underneath the street traffic is untouched. Parapets and ramp walls are solids with a bottom: only what is up
    there meets them. Under the low part of a ramp it is solid to the ground; under the high part, pillars. A wreck up
    there leaves its pieces on the deck.
  - Tested: up both ramps of a N-S highway and an E-W one, along the deck and off it down the other ramp, no contact
    at all; along the steepest stretch of a hilly deck (5.5 %), no contact.
- **Crossroads** (asked: "still looks like a different terrain"): the lamp light on the road stopped dead 6 m short of
  every crossing road (where the lamps stop), so at dusk and night the junction was an unlit grey patch with a hard
  edge. Now the ground paints only the pools of lamps that stand (the three nearest places along the road), so the
  light falls away smoothly across the junction.
- **The camera behind a police car** (asked: a chasing car came right up and the camera was inside it): the chase
  camera rises over any patrol car near the line from the vehicle to the camera, enough for that line to clear its
  roof (3.8 m up with a car half a metre behind, 2.8 m at 2 m, back down smoothly).
- **Crash costs** (asked): a hard knock costs $10 to $25 by how hard, a wreck $40 to $215 by how bad (never more than
  the cash in hand); a red notice says so and the cash flashes red.
- **Debris by speed** (asked: "the parts get thrown away at the same speed and in the same manner"): how bad a wreck is
  (0 just past what the vehicle can take, 1 at 2.5 times that: the car at 58 and 144 km/h) sets how many pieces come off
  (on the ground, 30 % just past it, from the side that hit, the rest stay as the battered shell; all of them from
  1), how fast they leave, how high, how fast they spin, and how long the slow motion and the settling last. Measured
  into the same wall: 60 km/h, 6 of 63 pieces off, the farthest 5.6 m; 100 km/h, 35, 22 m; 130 km/h, 53, 40 m;
  200 km/h, all, 81 m and 15 m up. In the air everything comes apart, as before.
- **Fire thrust** (asked: for one car and a bike): the stock coupe and the stock sport bike (`FIRE` in
  `garage/variants.ts`) breathe fire from their exhausts while Shift is held: a blue-white core into an orange tongue,
  flickering, with embers. Shift's boost was already there (+50 % pull, a higher top speed).
- **The police car** (asked: "improve the quality"): a new light bar (rounded, on four feet, a chrome trim, a clear lens
  with red and blue lamp modules taking turns and a clear middle that strobes white between); glossy, not metallic,
  white paint; POLICE in the band across the back as well.
- Checks: `scripts/crash.mjs` 19/19 (the boat check now steps into the scatter instead of a fixed time past it: light
  wrecks settle sooner); a police chase to a bust, no errors; the build. Frame rate: this laptop's GPU was busy with
  other work during the measurement, so the last commit and this one were measured in turn, twice each: 24 and 24 fps
  against 23 and 23 in the town street (the same within the noise; 46 before on a quiet machine).

## Round 17: open-world features, one stage at a time (2026-12-02)
Each stage is tested in the game, pushed, and checked on the live site before the next.
- **Stage 1, traffic** (`city/traffic.ts`): 70 cars (36 on the light setting) drive the streets within 300 m of the
  vehicle, built from the parked cars' bodies (the detailed one within 70 m). Each keeps to a lane on the right (one
  each way on streets, two on avenues and highways), goes straight on or turns at junctions, keeps its distance from
  what is ahead (cars, patrol cars, the player, someone in the road), pulls over for a patrol car in a chase, and
  passes something stopped in its lane for no reason of the road's (the player, a knocked car): it waits a moment,
  swings out at a crawl until it has room, goes by, and pulls back in. The player can knock them about (movers). At
  dusk headlights and tail lights come on; brake lights show by day too.
  - **Signals**: where two big roads cross, the signal poles now run a cycle (layout.ts `SIG`: 12.5 s green and 2.5 s
    amber each way, offset per junction). The poles' shader and the traffic read the same clock, so cars stop at the
    red you see; people wait at the kerb for the red before crossing there (otherwise a stream of people kept the cars
    waiting at busy downtown crossings for ever).
  - Measured: over 70 s of play 70 cars, none overlapping, none off the road, none waiting longer than a red (the
    longest 6 to 17 s), about 37 km/h on average; a car held up behind the parked player passes it without touching.
    `?notraffic` turns them off (the crash suite uses it: they are random). Frame time: 1 to 3 ms more on the light
    setting (24 and 25 fps without, 22 and 24 with, measured in turn).
- **Stage 2, GPS** (`city/route.ts`, `ui/maptiles.ts`): the quickest way by road, over the street grid's junctions
  (A*; cost in time: length over a speed by road class, highways quickest, a little for each turn, more for turning
  back), drawn on the minimap and the big map from the vehicle on: amber to the mission's next point (instead of the
  straight dashed line), violet to a waypoint. Click empty space on the big map to set a waypoint; click the pin to
  clear it; it clears itself when reached. Worked out again every 1.5 s, and at once when a target changes or the
  vehicle leaves the way (28 m off); on wheels only (a boat or a jet keeps the straight line). Routes to points 0.5 to
  2.5 km away: 2 to 4 ms each, all on roads, 1.3 to 1.6 times the straight distance.
- **Stage 3, the police escalate** (`city/police.ts`): from three stars a roadblock goes up across the player's road
  beyond the next junction at least 150 m ahead (two patrol cars on a street, three on an avenue, four on a highway,
  lights flashing; ramming them is another crime), and a helicopter joins a chase on the roads, its searchlight on the
  player after dusk (a pale cone and a pool of light). From four stars a spike strip lies 16 m before the roadblock:
  over it on wheels, the tyres are punctured (half the top speed, a wobble in the steering, sparks from the rims) until
  a respray shop or a rebuild. **Respray shops** (`layout.ts shopAt`): about a third of the ordinary and big cells have
  one in their south-west block, facing the avenue (a garage with a lit pink sign, on both maps); onto its forecourt
  slowly while the police cannot see you, they lose you ($100 plus $60 a star); punctured tyres are mended there too
  ($40). Patrol cars still grow from two to six with the stars. Tested: four stars on the spawn's highway, the
  roadblock and strip went up 200 m ahead; over the strip, punctured; a helicopter with its light came; a respray took
  $340 and cleared four stars and the tyres.
- **Stage 4, people react** (`city/crowd.ts`): a vehicle tearing along the pavement or a plaza makes everyone in front
  of it run, not only whoever it is about to hit (17 ran from a car on the pavement at 45 km/h); a hard knock or a
  wreck sends the people round it running (22 of 36 within 45 m of a wreck); a car rammed hard with someone there to
  see it is phoned in: the nearest witness stops to call, and three seconds later the police come. People give each
  other room: walkers within a metre step apart, each to their own right, so two coming face to face pass (pairs
  closer than 0.45 m among 210 walkers: about 14 before, 0 to 3 now).
- **Stage 5, damage you can see** (`main.ts`): knocks take the car's and the bike's health down (a hard knock at 30 km/h
  about a fifth; a bar under the speed, red and flashing under 30 %). Under 60 % the engine smokes, under 30 % black
  smoke, under 12 % it burns; at nothing it burns four seconds and blows apart (a wreck, with its repair bill). Panels
  come loose as it goes (two more at 75, 50 and 25 %: fenders, doors, bonnet, sills on the car; fairings, mirrors,
  tail on the bike; the merged copy of the vehicle is made again with them askew, `whole.ts dispose`), and the paint
  dulls and darkens. A wreck's rebuild makes it whole; a respray shop repairs it ($1.50 a point). Tested: six knocks
  at 30 km/h to nothing, the burn, the blow, the rebuild whole again; the merged copies stay one set (no doubles).
- **Stage 6, stunt jumps and tokens** (`layout.ts jumpAt, tokenAt`, `blocks.ts stuntRamp`, `main.ts`): most parks
  without a landmark have a stunt ramp (15 m long, 3.6 m up to its lip, chevrons, on posts; a floor to drive up, the
  trees kept off its run-up and its landing), on both maps. Off the lip fast and along it starts a jump: time runs at
  0.42 while it flies; landed 20 m out or more, the first time pays $150 and $5 a metre (saved in the profile), and a
  hard landing that ends a stunt is not billed. Tokens: a spinning gold piece on a pavement corner in about half the
  cells; through one, $25, and every tenth $250 more (saved). Tested: a ramp at 129 km/h with boost, 7 m up, landed
  91 m out, paid $605; a token collected.
- **Stage 7, races against rivals** (`city/rivals.ts`): a race taken on wheels has three rival cars (racing colours)
  lined up beside and behind the player. They race the gates by road (the GPS's way from gate to gate): each moves
  along that way at its own pace, drawn on it smoothed through the corners and on the right of its centre line,
  slowing for corners (how far the way turns ahead), slowing behind traffic, the player and each other and swinging
  out to pass, a little faster when well behind the player and slower when well ahead. They can be knocked about. The
  mission panel shows the player's place; first over the line pays half the reward again. Tested: in 15 s the rivals
  were 30 to 170 m along a 922 m course; taking the gates first, 1st place and the bonus ($110 + $55).
- **Stage 8, weather** (`city/mood.ts`, `city/rain.ts`, `city/ground.ts`): the weather goes round on its own clock
  (dry about six minutes, the cloud thickens, rain for three or so, it clears; the roads dry over two minutes). Rain
  greys the sky, dims the sun, thickens the haze and brings the lamps on early; streaks fall round the camera (worked
  out on the GPU: 3600, 1600 on the light setting); the asphalt goes dark and glossy with puddles nearly mirrors;
  wheels throw spray; the car and the bike grip about a quarter less. A notice says so when it starts. `?weather=rain`
  or `clear` pins it (the crash suite pins clear). Frame time: under a millisecond (34 and 38 fps clear, 35 and 38
  rain, in turn).

## Round 18: houses, bigger viaduct ramps (2026-12-02)
- **Houses leaned** (since Round 16): the sloping-box shear for the viaduct's deck and ramps (`facade.ts`) read the box's
  4th size as a rise along its length, but on a house that is its roof's height, so every house's walls were sheared by
  it. The house geometry now marks its walls (roofF 0.25) and only plain boxes slope.
- **The ramps up to the viaduct are bigger** (`layout.ts` RAMP, now `L.rampOf`, shared by the city and the crowd): 6.8 m
  wide instead of 3.8 (over the outer lane and the pavement), a 210 m climb instead of 170, and a 46 m level run onto the
  deck instead of 32 (the angled wall leading onto it is shallower). No walls at the foot, where the slab is low, so it can
  be driven onto at an angle (the inner wall, on the highway's side, starts once the slab is 2 m up, the outer one at
  1 m). No trees on the pavement it covers, no traffic light on the corner before its foot, no pillars in a side
  street's mouth; nobody walks that pavement (people turn back or take another way).
- **Steps no longer launch the car** (`sim.ts`): the vertical speed on the ground was the surface's rise over the frame,
  so a 0.27 m slab edge crossed in one frame threw the car up at 16 m/s (7 m into the air). Now a rise more than the
  slope behind and ahead accounts for is a step: climbed, without the upward speed.
- Checked: up the ramp at 120 to 300 km/h, straight in, merging from the highway's lane and swerving in late at the
  junction: on the deck every time, no knocks (before: merging at 180 km/h hit the inner wall's end and wrecked). The -
  side, down from the deck, an E-W highway: clean. People inside a ramp's low part over a minute beside one: 0.

## Known weak spots
- City (round 9): no traffic yet (people since round 13: eight looks fitted to their photos, round 14; they walk through each other and through benches; long straight hair beside a face is a flat sheet seen from a three-quarter view; necks inside hoods and collars smear a little under the jaw); the viaduct is the only road above the ground (round 16: drivable, ramps every 600 m; police and people stay below),
  and highways cross streets at junctions underneath it. Buildings are boxes (no balconies or setbacks below the crown); trees are simple round
  crowns. There is no GPS route: in the grid you steer by the beacon and the minimap. After a long fast travel the
  far blocks take a few seconds to fill in. Nobody has driven it by hand or looked at it on the phone. The notes below
  are about the wild world (`?world=wild`).
- Looks: still low-poly and flat-shaded, and on this laptop it runs at reduced resolution. At driving height, open grass beside the road is fairly smooth.
  The view into the sun is hazy, partly from bloom (threshold set in main.ts). Shallow water barely shows at grazing angles, and the sea's wave banding is regular.
  Thin wires and rails can shimmer far away. Near trees are still faceted, and the far canopy is a raised surface, so its
  silhouette is smooth past about 1.5 km. From the air under the low sun, some crops (stubble, young rows) read greyish.
- The title art keeps a generic ivory supercar; its jet was painted out in round 4.
- Equipping a car variant takes about 100 ms (one hitch). Minimap tiles paint over several frames, so new ground appears a tile at a time.
- Sound: the owner has listened and is happy with it for now.
- World at jet speed: world.update mean about 1.1 ms with worst frames 3.3 to 3.8 ms (towns now have much more to build). Shade-map texels are 1 m, so edges can shimmer from high up; shadows reach only about 400 to 600 m, and wild trees neither cast nor receive them.
- Missions: a few frames of 3.4 to 6 ms while offers are worked out (terrain and place queries); fragile loads suffer from the autopilot's driving; some pitch lines repeat across many offers; nobody has played the new missions by hand or listened to the new sounds yet; time limits are generous for a good driver (3 stars at about 40 % of the clock); explore missions are quick by jet.
- Crashes:
  - The pieces of a wreck do not collide with each other.
  - Solids are upright circles, so a long building is rounder than it looks; nothing that is hit moves.
  - The mission autopilot does not steer round obstacles, so since crashes it fails 4 of 12 road missions (see round 7).
  - Nobody has driven it by hand: how often a person wrecks in towns and forests (parked cars, lamps and trees all stop
    the car, and above 58 km/h straight into one is a wreck) is not known.
- Not tested: a person playing it, a real phone, a gamepad.

## Query flags
`?seed=123` · `?low` light world · `?full` full world even on integrated graphics · `?q=0..4` fix the quality step ·
`?webgl` · `?go` skip the title · `?nocrowd` no people · `?gpu` GPU timing for `scripts/perf-ab.mjs` · `?world=wild` the old country instead of the city.
`world-test.html` (free camera) shows whichever world is picked; `?ts` there enables GPU timing (`__m.gpuTime`).
Scripts: `scripts/shot.mjs` (headless screenshots), `scripts/perf.mjs` (frame times in a visible window),
`scripts/perf-ab2.mjs` (what each part costs), `scripts/perf-world.mjs` (frame and GPU times where the surroundings are
heaviest), `scripts/img.mjs` (art to WebP), `scripts/crash.mjs` (crash checks), `scripts/chase.mjs` (police chases
played by a getaway driver), `scripts/people.mjs` (pedestrian looks from the Gemini sheets).
