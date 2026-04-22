# CLAUDE.md

Context and gotchas for anyone (including future Claude) working on this repo.

## What this is

A React Three Fiber + Rapier physics D&D dice roller. One scene, one arena, one die at a time. Pick a shape (d4/d6/d8/d10/d12/d20/d100) and roll — real physics, automatic face detection, result displayed.

## Stack (pinned — don't casually bump)

- React 18.3 · TypeScript 5 · Vite 5
- three 0.169 · @react-three/fiber 8.18 · @react-three/drei 9.122 · @react-three/rapier 1.5
- Bun for dev (`bun install`, `bun run dev`)

## Two dice paths (important)

There are **two independent dice components**. They share the settle-detection + face-normal topology logic but load differently:

- **`src/scene/Dice.tsx`** — the D20 only. Loads a GLB from `public/d20.glb`. Face normals extracted at runtime by clustering triangle normals (`src/lib/diceMath.ts:extractFaceNormals`). Face index → printed number lives in a **calibrated localStorage map** (`d20-face-map-v2`), with a hardcoded default in `diceMath.defaultFaceMap()` captured for this specific Vertexdon model.
- **`src/scene/Die.tsx`** — procedural d4/d6/d8/d10/d12/d100. Geometry, face normals, and face maps are all computed in `src/lib/shapes.ts` with exact math. No calibration needed — face maps are baked in.

If someone swaps the GLB for a different D20, they need to re-run the "calibrate all" wizard (which rewrites the localStorage map). The procedural dice are model-free and Just Work.

## Face detection

Every die exposes an array of `DiceFace { index, normal }` where `normal` is the outward unit vector in local space. After physics settles, we rotate each face normal by the body's world quaternion and pick the one most aligned with +Y — that's the top face. `topFace(faces, q)` in `diceMath.ts`.

Settle is detected by low linear + angular velocity over N consecutive frames (defaults: speed < 0.08, spin < 0.08, 24 frames ≈ 0.4s).

Cocked state = top face's alignment with +Y is below the shape's `cockedThreshold`. We apply a small impulse + torque and keep waiting.

## Calibration (d20 only)

The d20 model's textured numerals don't correspond to any deterministic order, so we ship with a map calibrated against the Vertexdon "D20 Dice (W20 Würfel)" asset in `public/d20.glb`. Users can re-run the wizard if they swap the model. During calibration:

- `Die.showFace(i)` pins the body's pose every frame (via `calibFaceRef` + `useFrame`) so the requested face points +Y.
- The camera snaps overhead via `CameraRig` so the face is unambiguous.
- The wizard steps 0..19, user types the printed number, saves to localStorage.

Do **not** use `RigidBody.setBodyType(Fixed)` for this — we tried, `setRotation` calls on Fixed bodies don't always propagate through `@react-three/rapier`'s render sync. The every-frame pin works reliably.

## Camera rig

`CameraRig` animates the camera on explicit commands (`'default'`, `'top-down'`, `null`). It used to lerp continuously — felt like a bungee fighting OrbitControls. Now it only animates when a command is set, arrives, fires `onArrive`, and releases. OrbitControls' `onStart` clears any in-flight command so user drags cancel the animation cleanly.

`CameraControls.tsx` provides the reset + top-down buttons (keyboard: R / T).

## Known traps we hit

- **`Environment preset="sunset"`** (drei) hangs on an HTTP request to `raw.githubusercontent.com` if it doesn't resolve quickly, and because `Suspense` falls back to `null`, the entire 3D scene goes invisible. Removed — we use lots of lights instead.
- **`useDieDef` in `Die.tsx`** breaks React Fast Refresh (the file exports both a component and a non-component function). HMR still works but sometimes skips the refresh; hard-reload if you change shape code and the scene doesn't update.
- **Atlas `0` label** — d10 should render `0` as `"0"`, d100 as `"00"`. `buildNumberAtlas` now takes an optional explicit `labels: string[]` so each die formats its own labels.
- **Module-level dice def cache** (`DEF_CACHE` in `Die.tsx`) — means the atlas CanvasTexture is kept alive across HMR. If you edit `shapes.ts` or `diceAtlas.ts` you may need a hard reload to see texture changes.
- **`FACE_MAP_KEY`** is versioned (`d20-face-map-v2`). Bump it any time you change the extraction algorithm — old maps become meaningless when face-index ordering shifts.

## Physics notes

- `<RigidBody colliders="hull">` works for every shape (all convex). Don't use `trimesh` — trimesh colliders can't collide with each other in Rapier.
- Each procedural die has its own `physics` block in `shapes.ts` — d4 wants higher friction + damping (tetrahedra love to balance on edges otherwise), d6 wants a tight cocked threshold.
- We remount the `<Physics>` world with `key={activeShape}` on shape switches. That resets Rapier state and prevents stale bodies.

## File layout

```
src/
  App.tsx                 — main state + layout + shape switching
  main.tsx                — entry
  lib/
    diceMath.ts           — face normal extraction + topFace detector
    shapes.ts             — procedural geometry + face maps for d4/d6/d8/d10/d12/d100
    diceAtlas.ts          — number atlas CanvasTexture + material factory
  scene/
    Dice.tsx              — GLB-based D20 component
    Die.tsx               — procedural dice component (shared)
    Arena.tsx             — floor + walls + decorative ring
    CameraRig.tsx         — imperative camera animation
  ui/
    RollPanel.tsx         — result card, roll button, history, relabel
    CalibrationPanel.tsx  — 20-step calibration wizard UI
    DicePicker.tsx        — top-center shape selector
    CameraControls.tsx    — reset / top-down buttons
public/
  d20.glb                 — Vertexdon D20 model (CC-BY-SA; see credits in model dir)
models/                   — original downloads (fbx/glb/gltf variants), not shipped
```

## Quick checks before you commit

- `bunx tsc --noEmit` — must be clean.
- Roll each die at least once in the browser. Both the result readout and the recent-chip should show a number (never NaN, never stuck on "rolling…" for more than ~3s).
- Scene must render without the Environment HDR (offline check). If you see an empty canvas but UI visible, `Suspense` has fallen into a fetch somewhere — check the network tab.

## Decisions worth knowing

- **Procedural dice don't use calibration.** Their face maps are mathematically exact and don't depend on textures.
- **D20 keeps its GLB.** It looks better than anything we'd build procedurally, and calibrating once is a tolerable trade.
- **History is per-shape.** Mixed-dice averages aren't meaningful. Switching shapes doesn't destroy history — it just swaps which one is shown.
- **No environment map.** Tried `<Environment>` with `preset="sunset"` — fragile (external CDN) and killed the scene when it stalled. Replaced with ambient + hemisphere + two directional + two point lights tuned for the blue/gold palette.
