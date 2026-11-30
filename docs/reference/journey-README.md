# Journey (`journey.html`)

The whole portfolio as one drive. Built on the v3 fleet in `../morph` (four vehicles, rebuild transition); nothing in
`../morph`, `../morph-v1` or `../morph-v2` was changed except that `sim.ts` can now be given another terrain (`setTerrain`).

## What it is
- One continuous route, about 14 km: dune highway (car) -> red canyon (bike) -> flooded canyon (boat) -> butte country
  from the air (jet) -> the last mile (car). One chapter per company; each chapter has 5 stops, the last has 1.
- The vehicle rebuilds itself where one stretch runs into the next: at the canyon mouth, where the road runs into the
  lake, at the far end of the lake, and where the flight ends.
- A stop is a gantry over the road, a wider one on floats, or a ring in the air. Passing it holds the moment (time
  nearly stops, the camera circles) and opens a panel. Enter, Space or Continue goes on.
- Three cameras (C): chase (third person), trackside (a camera standing ahead on the route that watches you pass),
  seat (first person).
- Ways through it without driving: autopilot (P, or "Ride along"), the route bar (a dot per stop, click to go),
  N for the next stop, and the index (I, or "Just read it") with every stop as plain text.

## How companies and projects sit in it
- A company is a chapter; a project is a stop. `content.ts` holds only companies and their projects, no positions.
- `layout.ts` shares the four stretches of country between the companies and spaces each company's projects evenly.
  Up to 4 companies get whole stretches (more projects, more stretches; or set `span`), so a company starts where the
  vehicle changes. More than 4 share stretches. Checked with 1, 2, 4 and 6 companies.
- Where each level of detail shows:
  company: a card docked left as the chapter starts (role, years, summary, up to 3 numbers), the top-left line, the route bar;
  project: the name on the gantry, then the panel (one-line outcome, up to 3 numbers, up to 3 points, stack, one picture, links);
  long form: "Read more" opens a full page for that project; the index lists everything as one page.
- Every project has a link (`#company/project`) that lands on that stop with its panel open; `#company` starts that chapter.
- The console warns when projects sit closer than reads well (280 m on the ground, 520 m in the air) or a title is too long for the gantry.

## What is along the road (`scenery.ts`, `places.ts`)
- Dune highway: a road town at the start (shops with signs and awnings, paving, street lamps, palms, parked cars,
  people, a fuel stop), a second town at an oasis with a water tower, a wind farm, a power line.
- Red canyon: market stalls where the canyon widens, five footbridges overhead with people on them, brush.
- Flooded canyon: a harbour street on the shelf above the beach, piers, moored boats, sailing boats, channel buoys,
  a lighthouse with a turning beam.
- From the air: balloons, then a city on a street grid (about 250 blocks, tallest in the middle) that the flight
  passes through; the ground there is paved, lamp-lit, with cars as moving points of light.
- The last mile: an airfield (hangars, tower with a turning radar, parked aircraft, runway lights) and a last town.
- Everywhere: cactus and brush (kept off cliffs, water and built places), drifting clouds, bird flocks, oncoming
  traffic on the other side of the road (the autopilot keeps left).
- Bounds: faces too steep to climb stop wheels; rock, buildings, towers and traffic are solid; 800 m from the road
  on the ground (1500 m in the air) the HUD warns, and 220 m further it puts you back on the road.
- Limits: buildings are boxes with a window shader, people are simple figures that slide rather than walk, the harbour
  is 300 m or more from the boat's channel, towers and plants cast no shadows.

## Speed (measured 2026-11-12, visible Chrome, 1280 x 720, this laptop: i5-8265U, Intel UHD 620 + NVIDIA MX250)
- Chrome gives WebGPU the Intel graphics on this laptop (it ignores the power preference on Windows). All figures below are on that.
- Default page (the governor picks the quality): 37 to 57 fps along the route, mean 21.7 ms, settling at quality step 3 or 4.
- Full quality fixed (`?q=0`): 22 to 30 fps, mean 38.6 ms. The old test range (`drive.html`) measured 38 to 39 ms in the same harness.
- Draw calls 80 to 190 (were 200 to 430), triangles 0.5 to 0.75 M (were 1.0 to 1.5 M).
- What was done: the vehicle is drawn as about 10 merged meshes while whole (`whole.ts`; was 60 to 114 pieces, twice with
  the shadow pass); stop markers merged; scenery no longer drawn into the shadow map; rock and props drawn in 800 m
  buckets only when near; terrain grid 720 m / 240 cells and 3 height evaluations per vertex (was 900 / 300 and 5); no
  noise lookups left in the ground, one in rock, one in water; far ground uses matte lighting; the city street code is
  compiled only into the ground material used near the city; bloom at 0.3 resolution; shadow map 1024.
- Loading: everything on the route is drawn once behind "Building the route" and the page waits for the GPU, about
  13 s here. Before, the same work happened as stalls of up to 8 s the first time each place came into view.
- Quality steps (`?q=0..4` fixes one): 0 full, 1 resolution 0.8, 2 a soft patch instead of the shadow map, 3 no bloom, 4 resolution 0.62.
- Scripts: `scripts/perf.mjs` (frame times along the route), `perf-cpu.mjs` (simulation / draw / GPU split, add nothing),
  `perf-gpu.mjs` and `perf-ab.mjs` (GPU time per frame, and what each part costs; these need `?gpu`, which they add),
  `perf-base.mjs` (blank page and old test range for comparison). `NVIDIA=1` forces the NVIDIA card; in this harness that
  was slower and erratic (50 to 100 ms).
- Not measured: the phone, and the page in the owner's own Chrome window.

## Files
- `whole.ts`: merges the vehicle's pieces (and the stop markers) to cut draw calls.
- `scenery.ts`: towns, harbour, city, airfield, plants, people, and everything that moves.
- `places.ts`: where the built-up places are (shared by terrain, rock and scenery).
- `layout.ts`: turns the content into chapters and stops along the route.
- `content.ts`: chapters and stops. **All text is placeholder**; this is the only file to edit for real content.
- `route.ts`: the shape of the country. One height function written twice (CPU for physics, TSL for the terrain
  grid); the two must be kept in step.
- `land.ts`: sky and the sun that sinks along the route, terrain, road, water, rock, stop markers.
- `main.ts`: loop, stops, chapters, cameras, autopilot, HUD.

## Query flags
`?z=7000` start there · `?go` / `?go=auto` skip the intro · `?webgl` force WebGL2 · `?low` small terrain grid ·
`?fine` per-pixel cliff normals (measured about 120 ms a frame in headless Chrome here, so off by default) · `?pr=1`.

## Tested (headless Chrome on this laptop only)
- Autopilot run of the full route by stepping the simulation: all 21 stops open, every vehicle change happens
  (car -> bike z 2850, bike -> boat z 5747, boat -> jet z 8950, jet -> car z 13501), about 5 minutes of route time.
- Live: Ride along, a stop opening, Continue, a route dot, C and N keys. 390 x 844 layout. WebGL2 fallback renders.
- Not tested: by hand, on the phone, with a real gamepad. Frame rate could not be measured (headless throttles frames).

## Known gaps
- No touch steering: on a touch screen it only rides along.
- Rock and stop gantries do not cast shadows; rock is solid, gantry posts are not.
- Cliff faces show the 3 m terrain grid as slanted facets up close.
- `index.html` is still the old shell; the journey is not the site's front page yet.
