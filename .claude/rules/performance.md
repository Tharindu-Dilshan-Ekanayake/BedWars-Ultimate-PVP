# Performance rules: low-end PCs and phones (this project)

Goal: the game loads fast and plays without lag on a cheap phone and an old laptop.
Order of priority: **1. performance, 2. gameplay, 3. visuals.** If a visual feature breaks a
budget, simplify it or turn it off on LOW. Do not ask first.

## This project is vanilla Three.js, not React Three Fiber

The global performance contract is written for R3F. Here it means:

| Global rule (R3F)                    | In this project                                                                 |
|--------------------------------------|---------------------------------------------------------------------------------|
| `useFrame`                           | anything called from `animate()` in `client/src/main.ts` (every `update` / `tick` / `prepare`, per-frame shader uniform code) |
| quality store                        | `client/src/bloxity/quality.ts` (`quality.get()`, `onChange`, `reportFps`)     |
| `<PerformanceMonitor>`               | `quality.reportFps` (resolution first, then preset, then view distance)        |
| `React.lazy` stages                  | dynamic `import()` (see `@colyseus/sdk` in `network/index.ts`)                   |
| `useProgress` loading screen         | boot screen in `client/index.html` + `client/src/boot.ts`, enter screen `ui/enterScreen.ts` |
| r3f-perf                             | dev overlay: F3 or `?perf` (`client/src/ui/fps/index.ts`)                       |
| GLB budget                           | there are no GLB files: models, textures and sounds are made in code. Keep it that way |

## Budgets (checked by `npm run perftest`)

| Metric                        | Phone (LOW)   | Desktop (HIGH) |
|-------------------------------|---------------|----------------|
| FPS                           | 60 (min 45)   | 60             |
| Draw calls                    | ≤ 80          | ≤ 150          |
| Triangles on screen           | ≤ 100k        | ≤ 300k         |
| Main-thread frame work        | ≤ 8 ms        | ≤ 8 ms         |
| Any single long task          | ≤ 50 ms       | ≤ 50 ms        |
| Initial JS (gzip, before menu)| ≤ 1.5 MB      | ≤ 1.5 MB       |
| Initial load (JS + assets)    | ≤ 5 MB        | ≤ 10 MB        |
| GPU texture size (max)        | 512px         | 1024px         |
| UI / background image file    | webp, ≤ 150 KB| webp, ≤ 150 KB |
| GPU texture memory            | ≤ 64 MB       | ≤ 128 MB       |
| Time to menu                  | ≤ 5 s on 4G   | ≤ 3 s          |

## Fast loading

- Nothing heavy in the first chunk. A feature used only in some screens, worlds or modes is
  loaded with `import()` when first needed (like the multiplayer client). Dev-only code stays
  behind `import.meta.env.DEV`.
- New dependency: state its gzip size first. Prefer writing 50 lines over adding a library.
- Art and sound are generated in code (`voxel/textures.ts`, `items/icons.ts`, `mobs/skins.ts`,
  `audio/sfx.ts`). Do not add image, model or audio files; if one is truly needed, it is webp
  (or ogg), within the size limit above, and loaded after the menu shows.
- Heavy startup work (atlas painting, icon warming, shader warming) is split into small steps
  and done in idle moments or a worker, so the menu shows and responds first.
- Only the land around the player is generated and meshed; never preload whole worlds or realms.

## No lag while playing

- **No allocations per frame.** No `new THREE.Vector3/Matrix4/Quaternion/Color/Euler/Box3`,
  no new arrays, objects or closures inside anything `animate()` calls. Use module-level
  scratch objects (`const _v = new THREE.Vector3()`, as in `bloxity/avatar.ts`).
- **Heavy work goes to a worker**: meshing, lighting, world generation, map previews, gzip
  (`voxel/worker.ts`, `map/preview.worker.ts`, `saves/cloud.worker.ts`). The main thread only
  uploads results. No synchronous loops over whole chunks or regions on the main thread.
- **Spread bursts over frames**: many block edits, region merges or spawns are queued and
  done a few per frame (see `regionRebuilds`, `REMESH_GAP_MS`, `REGION_GAP_MS`).
- **Instancing and merging**: repeated things (mobs, items, particles, name tags, players'
  parts) use `InstancedMesh` or one merged geometry. One mesh per object is not allowed.
- **Pools**: particles, dropped items, arrows, projectiles and effects come from a fixed-size
  pool with a cap. No unbounded arrays.
- **Shared geometry and materials** at module level; never create a material per object.
- **No new shader variants while playing**: new materials are warmed during loading
  (`warmTerrain`), not compiled on first sight. Do not toggle `material.needsUpdate` per frame.
- **No GPU stalls**: no `readPixels`, no `getError`, no resizing the drawing buffer except
  through `quality` (`core/index.ts`).
- **Distance limits**: anything far away is simplified or not drawn (far meshes `lodChunks`,
  `plantDistance`, cave culling). New visual features get a distance limit too. Exception, the
  user's: other players keep their real avatar at any distance (far ones are posed every 4th frame,
  `ANIMATE_FAR` in `network/remotePlayers.ts`, and not drawn out of view).
- **Dispose** geometries, materials and textures when a world, realm, screen or entity is
  removed. Leaving a world must free its GPU memory.
- **No per-frame DOM work**: update HUD text only when the value changes; never read layout
  (`offsetWidth`, `getBoundingClientRect`) in the frame loop.
- **Network**: send only changes, keep messages small, throttle position updates; never send
  whole chunks or inventories every tick.

## Quality presets (LOW / MEDIUM / HIGH)

- Every visual feature checks `quality.get()` (or listens with `quality.onChange`) and has a
  value for each preset in `PRESETS` in `bloxity/quality.ts`. New player default is LOW.
- LOW: pixel ratio 1, no realtime shadows, no post-processing, no extra particles, no short
  grass, flat flowers, shortest view distance, other players posed less often.
- Do not weaken the auto-drop logic in `reportFps` (resolution, preset, short view).

## Phones

- Phones are CPU-limited: cut JS work per frame first (fewer entities updated, cheaper AI on
  the client, fewer remeshes), not just pixels.
- Touch controls work for every new action (`ui/joystick/`); test with `?touch=1`.
- Keep the 120 Hz frame cap in `animate()` and the WebGL context loss handling in `core/index.ts`.
- Audio starts only after the first tap or click.

## Before saying a task is done

1. `npm --prefix client run lint` (type check).
2. `npm --prefix client run build`: report each chunk's size (raw and gzip); flag the first
   chunk if it grew by more than 50 KB.
3. List any new asset with its size.
4. If the change touches rendering, entities, the world or the frame loop:
   `npm --prefix client run perftest` (exits 1 when a budget breaks) and report its table.
   Multiplayer changes: `npm run loadtest` too.
5. Search the changed code for: `new THREE.` inside per-frame functions, new arrays or objects
   per frame, missing `dispose()`, features that ignore `quality`.
6. End with a **PERF REPORT**: budget table with measured values ✅/❌, what was over and how
   it was fixed, and the remaining risks on a low-end phone. Never say "optimized" without
   numbers. If anything is ❌, fix it first.
