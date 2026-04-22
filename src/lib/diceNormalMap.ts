import * as THREE from 'three'

// Procedural normal-map atlas for the procedural dice.
//
// Mirrors the cell layout of `buildNumberAtlas` (same cols×rows grid, same
// cell order, same canvas size rule). Each cell encodes two effects composited
// into one tangent-space normal map:
//   1. Chamfered edges — normals bend outward in a thin margin around the cell
//      perimeter to simulate a bevel.
//   2. Engraved numerals — Sobel-gradient-derived normals push slightly
//      "inward" across digit strokes so the clearcoat reads them as recessed.
//
// Encoding (OpenGL convention — Three.js default):
//   R = (n.x * 0.5 + 0.5) * 255
//   G = (n.y * 0.5 + 0.5) * 255   // +G is "up"
//   B = (n.z * 0.5 + 0.5) * 255
// Flat normal (0, 0, 1) → (128, 128, 255).
//
// colorSpace stays default (linear). Normal maps must NOT be SRGB.

import { buildNumberAtlas } from './diceAtlas'

// ─── Tunables ───────────────────────────────────────────────────────────
// Surface these so we can nudge visuals without touching the algorithm.
const BEVEL_FRACTION = 0.06 // bevel margin = max(4, cellSize * BEVEL_FRACTION)
const BEVEL_MIN_PX = 4
const BEVEL_MAX_ANGLE_DEG = 40 // max tilt at cell edge
const ENGRAVE_STRENGTH = 0.02 // Sobel multiplier — higher = deeper-looking engrave
const ENGRAVE_BLUR_PASSES = 2 // soften the digit mask before taking gradients
// ─────────────────────────────────────────────────────────────────────────

export function buildNormalAtlas(
  numbers: number[],
  cols: number,
  rows: number,
  labels?: string[],
): THREE.CanvasTexture {
  const size = numbers.length > 15 ? 2048 : 1024
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!

  // 1. Start with flat normals everywhere (128, 128, 255).
  const imgData = ctx.createImageData(size, size)
  const out = imgData.data
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 128
    out[i + 1] = 128
    out[i + 2] = 255
    out[i + 3] = 255
  }

  const cellW = size / cols
  const cellH = size / rows
  const cellSize = Math.min(cellW, cellH)
  const bevelPx = Math.max(BEVEL_MIN_PX, cellSize * BEVEL_FRACTION)
  const maxAngleRad = (BEVEL_MAX_ANGLE_DEG * Math.PI) / 180

  // 2. Build the digit-mask canvas (same glyph layout as the emissive atlas).
  // Start from a fresh grayscale buffer drawn just like buildNumberAtlas, then
  // Gaussian-blur it a couple of times so the Sobel gradients aren't pixel-hard.
  const mask = buildDigitMask(numbers, cols, rows, size, labels)
  blurMask(mask, size, size, ENGRAVE_BLUR_PASSES)

  // 3. Composite: for each pixel compute bevelNormal + engraveNormal, sum the
  // xy tilts, renormalize with +Z, encode to bytes.
  //
  // We do the sampling/maths per-pixel. JS per-pixel on 2048² is ~4M ops; this
  // single fused pass keeps it under ~100ms in practice.
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      // ── Bevel: distance to nearest cell edge, in pixels ──
      const colF = px / cellW
      const rowF = py / cellH
      const col = Math.min(cols - 1, Math.floor(colF))
      const row = Math.min(rows - 1, Math.floor(rowF))
      const xInCell = px - col * cellW
      const yInCell = py - row * cellH

      const dLeft = xInCell
      const dRight = cellW - xInCell
      const dTop = yInCell
      const dBottom = cellH - yInCell

      let bevelX = 0
      let bevelY = 0
      // Find the minimum distance and which edge it corresponds to. Only
      // apply a tilt if we're inside the bevel margin.
      let minD = dLeft
      let edge: 'L' | 'R' | 'T' | 'B' = 'L'
      if (dRight < minD) {
        minD = dRight
        edge = 'R'
      }
      if (dTop < minD) {
        minD = dTop
        edge = 'T'
      }
      if (dBottom < minD) {
        minD = dBottom
        edge = 'B'
      }

      if (minD < bevelPx) {
        // Linear falloff in angle: full tilt at edge, flat at bevelPx inside.
        const t = 1 - minD / bevelPx
        const theta = maxAngleRad * t
        const s = Math.sin(theta)
        // Canvas Y grows downward; OpenGL normal-map G is +up. That means the
        // TOP of the cell (small canvas y) should tilt the normal toward +Y in
        // normal-map space, and the BOTTOM toward -Y.
        if (edge === 'L') bevelX = -s
        else if (edge === 'R') bevelX = s
        else if (edge === 'T') bevelY = s
        else bevelY = -s
      }

      // ── Engrave: Sobel gradient of the blurred digit mask ──
      // Using wrap-free clamped sampling. Sobel emphasises horizontal/vertical
      // derivatives with a 3×3 kernel. For a bright-digit-on-black mask, the
      // gradient points from dark→bright (into the digit). We negate so the
      // normal tilts away from the digit body → the digit reads recessed.
      let dx = 0
      let dy = 0
      // Only compute engraving away from the canvas border to avoid sampling
      // out-of-bounds. Borders are rare (no digits at the extreme edges).
      if (px > 0 && px < size - 1 && py > 0 && py < size - 1) {
        const i00 = (py - 1) * size + (px - 1)
        const i10 = (py - 1) * size + px
        const i20 = (py - 1) * size + (px + 1)
        const i01 = py * size + (px - 1)
        const i21 = py * size + (px + 1)
        const i02 = (py + 1) * size + (px - 1)
        const i12 = (py + 1) * size + px
        const i22 = (py + 1) * size + (px + 1)

        const m00 = mask[i00]
        const m10 = mask[i10]
        const m20 = mask[i20]
        const m01 = mask[i01]
        const m21 = mask[i21]
        const m02 = mask[i02]
        const m12 = mask[i12]
        const m22 = mask[i22]

        // Standard Sobel. Values are in 0..1.
        dx = m20 + 2 * m21 + m22 - (m00 + 2 * m01 + m02)
        dy = m02 + 2 * m12 + m22 - (m00 + 2 * m10 + m20)
      }

      // Engraved appearance:
      //   nx = -dx * k   (tilt away from the bright digit-body in X)
      //   ny = +dy * k   (canvas Y is down → flip sign to match OpenGL +Y=up,
      //                  which means -(-dy)=+dy relative to canvas dy)
      //
      // Polarity sanity: with a top-right light, a recessed digit should show
      // highlights along the top+right of each stroke and shadow along the
      // bottom+left. The signs below produce that assuming Sobel dx/dy point
      // dark→bright. If the digit looks raised instead, flip both signs.
      const engX = -dx * ENGRAVE_STRENGTH
      const engY = dy * ENGRAVE_STRENGTH

      // ── Composite ──
      let nx = bevelX + engX
      let ny = bevelY + engY
      let nz = 1
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz)
      nx /= len
      ny /= len
      nz /= len

      const outIdx = (py * size + px) * 4
      out[outIdx] = Math.round((nx * 0.5 + 0.5) * 255)
      out[outIdx + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      out[outIdx + 2] = Math.round((nz * 0.5 + 0.5) * 255)
      // alpha already 255
    }
  }

  ctx.putImageData(imgData, 0, 0)

  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  tex.anisotropy = 8
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  // colorSpace stays default (linear). Normal maps are NOT SRGB.
  return tex
}

// Convenience that bakes both maps in one go. shapes.ts uses this so each die
// walks away with a matched (emissive, normal) pair from one call.
export function bakeDiceMaps(
  numbers: number[],
  cols: number,
  rows: number,
  labels?: string[],
): { emissiveMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const emissiveMap = buildNumberAtlas(numbers, cols, rows, labels)
  const normalMap = buildNormalAtlas(numbers, cols, rows, labels)
  return { emissiveMap, normalMap }
}

// ─── Internals ──────────────────────────────────────────────────────────

// Draw a white-on-black grayscale digit mask into a Float32Array (values 0..1).
// Layout matches buildNumberAtlas exactly so Sobel gradients land under the
// same UVs the emissive map does.
function buildDigitMask(
  numbers: number[],
  cols: number,
  rows: number,
  size: number,
  labels?: string[],
): Float32Array {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!

  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, size, size)

  const cellW = size / cols
  const cellH = size / rows
  const baseFontPx = Math.floor(Math.min(cellW, cellH) * 0.55)

  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  for (let i = 0; i < numbers.length; i++) {
    const col = i % cols
    const row = Math.floor(i / cols)
    const cx = col * cellW + cellW / 2
    const cy = row * cellH + cellH / 2

    const label = labels ? labels[i] : formatFaceLabel(numbers[i])

    let fontPx = baseFontPx
    const maxTextWidth = cellW * 0.82
    ctx.font = fontWithSize(fontPx)
    while (ctx.measureText(label).width > maxTextWidth && fontPx > 8) {
      fontPx -= 2
      ctx.font = fontWithSize(fontPx)
    }

    ctx.fillText(label, cx, cy)

    if (shouldUnderline(numbers[i])) {
      const metrics = ctx.measureText(label)
      const underlineY = cy + fontPx * 0.42
      const underlineW = Math.min(metrics.width * 0.9, cellW * 0.55)
      ctx.fillRect(
        cx - underlineW / 2,
        underlineY,
        underlineW,
        Math.max(2, fontPx * 0.06),
      )
    }
  }

  // Collapse RGBA → single luminance float per pixel (0..1). The digit is
  // white on black so any channel works; pick R.
  const imgData = ctx.getImageData(0, 0, size, size)
  const src = imgData.data
  const mask = new Float32Array(size * size)
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    mask[j] = src[i] / 255
  }
  return mask
}

// Cheap separable 3-tap box blur as a Gaussian approximation. Two passes gives
// us roughly a σ≈1.1 kernel, enough to soften pixel-hard glyph edges before
// Sobel without washing out the strokes.
function blurMask(mask: Float32Array, w: number, h: number, passes: number) {
  const tmp = new Float32Array(mask.length)
  for (let p = 0; p < passes; p++) {
    // Horizontal 1-2-1
    for (let y = 0; y < h; y++) {
      const row = y * w
      for (let x = 0; x < w; x++) {
        const xl = x > 0 ? x - 1 : 0
        const xr = x < w - 1 ? x + 1 : w - 1
        tmp[row + x] =
          (mask[row + xl] + 2 * mask[row + x] + mask[row + xr]) * 0.25
      }
    }
    // Vertical 1-2-1
    for (let y = 0; y < h; y++) {
      const yu = y > 0 ? y - 1 : 0
      const yd = y < h - 1 ? y + 1 : h - 1
      const rowU = yu * w
      const row = y * w
      const rowD = yd * w
      for (let x = 0; x < w; x++) {
        mask[row + x] =
          (tmp[rowU + x] + 2 * tmp[row + x] + tmp[rowD + x]) * 0.25
      }
    }
  }
}

// Kept local (mirrored from diceAtlas.ts) so the mask's font metrics match the
// emissive atlas pixel-for-pixel. If the emissive font changes, update both.
function fontWithSize(px: number): string {
  return `900 ${px}px "Inter", "Helvetica Neue", system-ui, sans-serif`
}

function formatFaceLabel(n: number): string {
  if (n === 0) return '00'
  return String(n)
}

function shouldUnderline(n: number): boolean {
  if (n === 6 || n === 9) return true
  if (n === 60 || n === 90) return true
  return false
}
