# D&D Dice Roller

A full D&D dice set (d4, d6, d8, d10, d12, d20, d100) rolled with real Rapier physics in the browser. React Three Fiber + Three.js + TypeScript. D20 is a loaded `.glb`; the rest are built procedurally with exact geometry and glowing gold numerals on blue resin.

## Run

```bash
bun install
bun run dev
```

Open http://localhost:5173.

## Controls

- **Drag** to orbit · **Scroll** to zoom · **Space** or click ROLL to roll
- **R** resets the camera · **T** snaps to top-down
- Top-center picker switches dice shape

## D20 calibration

The D20 ships with a face map calibrated against the Vertexdon D20 model in `public/d20.glb`. If you swap in a different D20 `.glb`, click **calibrate all** in the roll panel and step through the 20 faces — the map saves to `localStorage` and persists.

Procedural dice (d4–d12, d100) don't need calibration — their face maps are computed mathematically.

## Credits

`public/d20.glb` — "D20 Dice (W20 Würfel)" by [VerteXdon](https://sketchfab.com/verteXdon) on Sketchfab, licensed under [CC Attribution-ShareAlike 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Architecture

See `CLAUDE.md` for the full design notes + gotchas.
