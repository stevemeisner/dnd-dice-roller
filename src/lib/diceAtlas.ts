import * as THREE from 'three'

// Build a canvas-texture atlas of numerals. Each number occupies one cell in a
// cols×rows grid. White numerals on black background — the texture is used as
// an `emissiveMap` so black = base material shows through, white = glows.
//
// The caller must pass `numbers` in the same order as the geometry's face
// indices so that face i looks up cell i.
export function buildNumberAtlas(
  numbers: number[],
  cols: number,
  rows: number,
  labels?: string[], // optional explicit per-face strings (overrides defaults)
): THREE.CanvasTexture {
  const size = numbers.length > 15 ? 2048 : 1024
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!

  // Pure black fill — emissiveMap reads this as "no glow".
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

    // Start at the preferred font size and shrink if the text overflows the
    // cell (two-digit numbers on small cells are the common case).
    let fontPx = baseFontPx
    const maxTextWidth = cellW * 0.82
    ctx.font = fontWithSize(fontPx)
    while (ctx.measureText(label).width > maxTextWidth && fontPx > 8) {
      fontPx -= 2
      ctx.font = fontWithSize(fontPx)
    }

    ctx.fillText(label, cx, cy)

    // Underline 6, 9, and 66/99-ish labels to disambiguate orientation. Keeps
    // the traditional die convention.
    if (shouldUnderline(numbers[i])) {
      const metrics = ctx.measureText(label)
      const underlineY = cy + fontPx * 0.42
      const underlineW = Math.min(metrics.width * 0.9, cellW * 0.55)
      ctx.fillRect(cx - underlineW / 2, underlineY, underlineW, Math.max(2, fontPx * 0.06))
    }
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.needsUpdate = true
  texture.anisotropy = 8
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function fontWithSize(px: number): string {
  return `900 ${px}px "Inter", "Helvetica Neue", system-ui, sans-serif`
}

// "00" is how d100 shows 0; otherwise just the number.
function formatFaceLabel(n: number): string {
  if (n === 0) return '00'
  return String(n)
}

function shouldUnderline(n: number): boolean {
  // 6 and 9 look identical flipped; underline to disambiguate.
  if (n === 6 || n === 9) return true
  // Percentile-die pairs that read ambiguously flipped.
  if (n === 60 || n === 90) return true
  return false
}

// Shared physical material for procedural dice. Numerals glow via emissiveMap;
// body color is a deep twilight blue with a clearcoat gloss. We have no
// <Environment> in the scene right now, but the clearcoat + roughness still
// reads nicely under the existing directional + hemisphere lights.
//
// An optional `normalMap` (baked by `buildNormalAtlas` in diceNormalMap.ts)
// gives each face chamfered edges + engraved numerals without new geometry.
// Omit it and the material behaves exactly like before (backwards compatible).
export function buildDiceMaterial(
  atlas: THREE.CanvasTexture,
  normalMap?: THREE.CanvasTexture,
): THREE.MeshPhysicalMaterial {
  const params: THREE.MeshPhysicalMaterialParameters = {
    color: '#1b3a8a',
    roughness: 0.35,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.2,
    emissive: '#d4a847',
    emissiveIntensity: 0.9,
    emissiveMap: atlas,
    // DoubleSide so any accidentally-reversed bevel-strip or corner-cap
    // triangles from the inset bevel pass still render instead of
    // silently back-face culling and leaving the die see-through.
    side: THREE.DoubleSide,
  }
  if (normalMap) {
    params.normalMap = normalMap
    // 1.5 reads at normal viewing distance without digits looking cartoonish.
    // The real depth comes from the geometric inset-bevel pass (see shapes.ts);
    // the normal map just adds micro-detail (edge shading + faint engraving).
    params.normalScale = new THREE.Vector2(1.5, 1.5)
  }
  return new THREE.MeshPhysicalMaterial(params)
}
