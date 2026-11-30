# Before crashes (2026-11-21)

Copies of every file that adding crash physics changed, as they were just before. This project has no git, so these are
the way back: copy a file over its namesake under `src/` (or the project root, for `README.md`) to undo that part.

- `src/main.ts`, `src/vehicles/sim.ts`, `src/core/contract.ts`, `src/audio/engine.ts`, `src/audio/index.ts`, `README.md`
- `src/world/structures.ts`, `src/world/town-lots.ts` (collider fixes: lamp and mast heights, parked cars)

Not copied, because they are new or the change only added to them: `src/vehicles/crash.ts` (new; delete it),
`scripts/crash.mjs` (new), `scripts/drive.mjs` (now reports knocks and wrecks and what each hit was; its driving is
unchanged except that a wreck no longer counts as being stuck).

Undoing only `main.ts` and `sim.ts` turns crashes off. The world fixes are worth keeping either way.
