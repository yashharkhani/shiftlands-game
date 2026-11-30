# Shiftlands: plan

An original open-world driving game for the browser. One vehicle that rebuilds itself as a car, a bike, a boat or a
jet, an endless procedural country to cross, and missions that never run out. It is in the vehicle-switching
open-world genre; it does not copy any existing game's name, map, vehicles, art or music, and must not.

Stack (pinned): three.js 0.187 (`three/webgpu`, TSL, WebGL2 fallback), anime.js 4.5.0, TypeScript, Vite. No other
runtime dependencies. Everything in the world is procedural: nothing is downloaded at run time except the game's own
code and a handful of small images in `public/img`.

## What the player does, start to finish
1. **Loading**: a progress line while the world's shaders compile.
2. **Title**: Continue / New game / Garage / Settings. The world turns slowly behind it.
3. **First minute**: three prompts taught by doing: drive to the marker, switch form (1 car, 2 bike, 3 boat, 4 jet), open the map.
4. **Free roam**: roads, towns, coast, hills, in any direction, for ever. Mission offers appear as beacons and as blips on the minimap.
5. **Mission**: drive into a beacon, Enter to start. Checkpoints, a clock where there is one, a result card with stars, cash and XP.
6. **Progress**: XP raises the level; cash and level unlock vehicle variants in the garage. Discovering places pays a little.
7. **Garage**: pick the variant for each form (livery, shape, tuning) on a turntable.
8. **Map** (M): the big map, with places found so far and fast travel to them.
9. Everything is saved to localStorage; Continue picks up where the player left off.

## Screen
- Minimap: bottom-right corner, round, rotates with the heading, north tick, roads, water, towns, the player arrow,
  mission blips (pinned to the rim when off the map), the route to the next checkpoint.
- Top-left: mission objective, clock, checkpoint count. Bottom-left: speed, form, the four form keys. Top-right: cash, level bar.
- Toasts for discoveries and level-ups. All of it legible at 1280 x 720 and at 390 x 844.

## Architecture
`src/core/contract.ts` is the contract: every module is written against those types only. Read it first.

| Folder | Owner | Exports |
|---|---|---|
| `src/vehicles` | given (garage agent may edit) | the four models, `buildFleet`, `Sim`, `setTerrain`, effects, `makeWhole` |
| `src/world` | world agent | `createWorld(scene, opts): World` |
| `src/missions` | mission agent | `createStore(...)`, `createMissions(scene, world, store)` |
| `src/garage` | garage agent | `VARIANTS`, `createGarage(fleet, sim)` |
| `src/ui` | ui agent | `createUI(root, deps)` |
| `src/main.ts`, `index.html` | orchestrator | boot, loop, input, camera, glue |
| `public/img` | image agent | title art, icons |

## The world must be very lightweight (hard budgets, at 1280 x 720 on an Intel UHD 620 laptop)
- No terrain meshes are stored or streamed: the ground is a few flat grids that follow the camera and are displaced
  on the GPU by one height function, which exists a second time on the CPU with identical maths for the physics.
- Roads are part of that function (a warped grid of lines), painted in the ground shader. No road meshes.
- At most 120 draw calls and 350,000 triangles from the world. Ground detail comes from one 256x256 noise texture
  built in code (at most 3 taps per pixel, 2 in the light world); no procedural noise calls in the ground shader. No per-pixel height evaluation except the water's depth.
- Chunk work (towns, props) is pooled and spread over frames: never more than 3 ms of it in one frame, no garbage per frame.
- Memory: nothing grows with distance travelled. Whatever is far away is recycled.
- Shadows are for the vehicle only (the vehicle's shadow box is 22 m). The world receives, it does not cast.

## Rules for every agent
- Work only in your own folder (and your own `*-test.html` page in the project root). Do not edit `src/core/contract.ts`,
  `package.json`, `vite.config.ts`, `index.html`, `src/main.ts` or another agent's folder. If the contract is missing
  something, finish what you can and say exactly what you need in your report.
- Other agents are writing their folders at the same time. Type-check with `npx tsc --noEmit 2>&1 | grep "src/<yourfolder>"`
  and fix only your own errors. Never fix or delete another agent's file.
- A dev server is already running at http://localhost:5230 (do not start another, do not kill it). Test in headless
  Chrome with `node scripts/shot.mjs "<page>.html?query" '<json>'` (see the script's first lines; it waits for
  `window.__m.ready` and calls `window.__m.set(...)`, so your test page must provide a `window.__m` with those).
  Look at the screenshots it writes to `shots/` with your image reader. Do not open visible browser windows.
- Do not install packages, download assets, or run installers. Do not use git.
- Reference code that already works on this laptop is in `docs/reference/` (a finished 14 km world built the same
  way: `route.ts` height function on CPU and GPU, `land.ts` ground and water shaders, `scenery.ts` instanced props and
  the building facade shader, `main.ts` loop and camera). Read what applies before you write. Lessons paid for there:
  hashes in shaders must be fed exact integers (interpolated floats speckle); per-pixel height normals cost 100 ms;
  everything new on screen stalls for seconds unless it was drawn once during warm-up; draw calls matter more than
  triangles on this machine; `powerPreference` is ignored and Chrome uses the Intel graphics.
- Report at the end: what you built (files), what you verified and how, what is not done or not verified, and
  anything in the contract you could not meet. Do not say something works unless you ran it.

## Phases
1. Scaffold, contract, plan (orchestrator). Done when this file exists.
2. Four modules in parallel (world: Opus; missions: Sonnet; UI: Sonnet; garage: Opus), each with its own test page.
   Images in parallel (Gemini through the Antigravity CLI).
3. Integration (orchestrator): `main.ts`, the real `index.html`, the full flow.
4. Test in the browser on this laptop: headless run of the whole flow, then frame times in a visible window.
5. Fix, tune, document (`README.md`).
