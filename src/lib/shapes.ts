import * as THREE from 'three'
import { bakeDiceMaps } from './diceNormalMap'
import { applyInsetBevel } from './insetBevel'

export type ShapeKind = 'd4' | 'd6' | 'd8' | 'd10' | 'd12' | 'd100'

export type DiePhysics = {
  mass: number
  restitution: number
  friction: number
  linearDamping: number
  angularDamping: number
}

export type DieDef = {
  kind: ShapeKind
  geometry: THREE.BufferGeometry
  // Outward unit normal per face index, expressed in the die's LOCAL frame
  // (before any physics rotation). Face 0's normal is the first logical
  // face's normal, etc. Always length 1.
  faceNormals: THREE.Vector3[]
  // Printed number for each face index. faceMap[i] is what gets read out
  // when face i is on top. 1-indexed values except d10/d100 which include 0.
  faceMap: number[]
  // Approximate diameter — matches the GLB D20's 1.6 for scene consistency.
  size: number
  physics: DiePhysics
  // Minimum top-face alignment (dot with world +Y) to count as "not cocked".
  cockedThreshold: number
  // Generated emissive-map atlas; surfaced here so the Die component can
  // build a material without re-baking the texture on every render.
  atlas: THREE.CanvasTexture
  // Procedural tangent-space normal map covering the same cells as `atlas`.
  // Gives each face chamfered edges + engraved numerals. Baked once per kind
  // alongside the emissive atlas by `bakeDiceMaps`.
  normalMap: THREE.CanvasTexture
}

// Matches the GLB D20's target diameter so all dice read at the same scale.
const TARGET_SIZE = 1.6

// ─────────────────────────────────────────────────────────────────────────
// Shared helpers
// ─────────────────────────────────────────────────────────────────────────

export type FaceGroup = {
  // Triangle indices (into the non-indexed vertex list, in multiples of 3)
  // that belong to this logical face. For a Platonic triangle face this is
  // a single triangle; for a d6 quad it's 2 triangles; for a d12 pentagon
  // it's 3 triangles; for a d10 kite it's 2 triangles.
  triangles: number[]
  normal: THREE.Vector3
  centroid: THREE.Vector3
  // The vertex (in world coords) we treat as the face's "up" reference when
  // the face is lying flat on top of the die. Determines atlas V direction.
  upVertex: THREE.Vector3
  // Circumradius of the face polygon used to normalize UV coordinates.
  circumradius: number
}

// For the given triangle (vertices a, b, c), compute its area-weighted normal.
function triNormal(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): THREE.Vector3 {
  const ab = new THREE.Vector3().subVectors(b, a)
  const ac = new THREE.Vector3().subVectors(c, a)
  return new THREE.Vector3().crossVectors(ab, ac).normalize()
}

// Read a vertex from a non-indexed BufferGeometry position attribute.
function readVert(pos: THREE.BufferAttribute, i: number): THREE.Vector3 {
  return new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i))
}

// Write a UV pair to the given index in the uv attribute.
function writeUV(uv: THREE.BufferAttribute, i: number, u: number, v: number) {
  uv.setXY(i, u, v)
}

// Assign per-vertex UVs so that each face (described by a FaceGroup) maps its
// 2D footprint into its atlas cell.
//
// For each face we build a local 2D frame:
//   right = perpendicular to `normal` and roughly in the -X/+X plane
//   up    = from centroid toward `upVertex`
// Each vertex is projected into (right, up), normalized to [-1, +1] by
// dividing by the face's circumradius, then mapped into the cell's
// [cellU0..cellU1] × [cellV0..cellV1] range. The result: the face's
// polygon fills its cell, with the `upVertex` pointing toward +V (top of
// the atlas cell).
function applyAtlasUVs(
  geom: THREE.BufferGeometry,
  faces: FaceGroup[],
  cols: number,
  rows: number,
) {
  const pos = geom.attributes.position as THREE.BufferAttribute
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2)

  for (let fi = 0; fi < faces.length; fi++) {
    const face = faces[fi]
    const col = fi % cols
    const row = Math.floor(fi / cols)
    // Atlas V: row 0 is top of canvas (v=1 in canvas space → but Three.js
    // UVs have v=0 at the bottom and the CanvasTexture handles the flip).
    // With default flipY=true (CanvasTexture default), canvas row 0 maps to
    // uv v = 1. So cell row 0 → v in [1 - 1/rows, 1]; cell row r → v in
    // [1 - (r+1)/rows, 1 - r/rows].
    const cellU0 = col / cols
    const cellU1 = (col + 1) / cols
    const cellV0 = 1 - (row + 1) / rows
    const cellV1 = 1 - row / rows

    // Build local 2D frame for this face.
    const up = new THREE.Vector3().subVectors(face.upVertex, face.centroid)
    // Project `up` onto the face plane (remove component along normal) so
    // the frame is exactly tangent to the face.
    up.addScaledVector(face.normal, -up.dot(face.normal))
    if (up.lengthSq() < 1e-10) {
      // Degenerate fallback — pick any tangent.
      up.set(0, 1, 0).addScaledVector(face.normal, -face.normal.y)
      if (up.lengthSq() < 1e-10) up.set(1, 0, 0)
    }
    up.normalize()
    const right = new THREE.Vector3().crossVectors(up, face.normal).normalize()

    const inv = 1 / face.circumradius

    for (const triStart of face.triangles) {
      for (let k = 0; k < 3; k++) {
        const vi = triStart + k
        const v = readVert(pos, vi)
        const rel = new THREE.Vector3().subVectors(v, face.centroid)
        const du = THREE.MathUtils.clamp(rel.dot(right) * inv, -1, 1)
        const dv = THREE.MathUtils.clamp(rel.dot(up) * inv, -1, 1)
        const u = (cellU0 + cellU1) / 2 + du * (cellU1 - cellU0) / 2
        const vv = (cellV0 + cellV1) / 2 + dv * (cellV1 - cellV0) / 2
        writeUV(uv, vi, u, vv)
      }
    }
  }

  geom.setAttribute('uv', uv)
}

// Sanity check: faceMap pairs whose normals are (nearly) antipodal should sum
// to the shape's opposite-face invariant. Logs a warning; never throws.
function verifyOppositeSums(
  kind: ShapeKind,
  faceNormals: THREE.Vector3[],
  faceMap: number[],
  expectedSum: number,
) {
  const n = faceNormals.length
  const checked = new Set<number>()
  for (let i = 0; i < n; i++) {
    if (checked.has(i)) continue
    let bestJ = -1
    let bestDot = -0.9 // must be strongly antipodal (dot < -0.9)
    for (let j = 0; j < n; j++) {
      if (j === i) continue
      const d = faceNormals[i].dot(faceNormals[j])
      if (d < bestDot) {
        bestDot = d
        bestJ = j
      }
    }
    if (bestJ === -1) continue
    checked.add(i)
    checked.add(bestJ)
    const sum = faceMap[i] + faceMap[bestJ]
    if (sum !== expectedSum) {
      // eslint-disable-next-line no-console
      console.warn(
        `[shapes:${kind}] opposite-face pair (${i},${bestJ}) sums to ${sum}, expected ${expectedSum}`,
      )
    }
  }
}

// Sanity check: every face's computed normal should point away from the
// origin (outward). Logs a warning if any face's normal · centroid < 0.
function verifyOutwardNormals(kind: ShapeKind, faces: FaceGroup[]) {
  for (let i = 0; i < faces.length; i++) {
    if (faces[i].normal.dot(faces[i].centroid) <= 0) {
      // eslint-disable-next-line no-console
      console.warn(`[shapes:${kind}] face ${i} normal not outward-pointing`)
    }
  }
}

// For a polygon face, pick the "up" vertex deterministically:
// the vertex whose projection onto world +Y (in the face's rest pose, i.e.
// after rotating the face to lie flat with its normal = +Y) is greatest.
// Since we don't know the rest pose at face-build time, we instead pick the
// vertex whose LOCAL position has the greatest Y coordinate before any
// rotation — this produces a deterministic "up" per face in the die's rest
// frame. Ties are broken by vertex index (the first one we saw).
//
// When the die settles with this face on top (normal → +Y), this `upVertex`
// points toward whichever world-horizontal direction the face happened to
// rotate through. The numeral's V-axis then reads "up from the viewer" as
// long as the camera is looking down the -Z axis... which it is, roughly
// (camera at (0, 6.5, 7)). Perfect alignment is not achievable for every
// possible rotation, but this scheme keeps the numeral consistently
// oriented rather than randomly rotated per roll.
function pickUpVertex(verts: THREE.Vector3[]): THREE.Vector3 {
  let best = 0
  for (let i = 1; i < verts.length; i++) {
    if (verts[i].y > verts[best].y + 1e-6) best = i
    else if (Math.abs(verts[i].y - verts[best].y) < 1e-6 && i < best) best = i
  }
  return verts[best].clone()
}

// Build a FaceGroup from a list of triangle-start indices, reading vertices
// from the non-indexed geometry.
function makeFaceGroup(
  pos: THREE.BufferAttribute,
  triangles: number[],
  uniqueVertIdx?: number[],
): FaceGroup {
  // Collect unique vertices (some faces share vertices between triangles).
  const seen = new Map<string, THREE.Vector3>()
  const ordered: THREE.Vector3[] = []
  const list = uniqueVertIdx ?? triangles.flatMap((t) => [t, t + 1, t + 2])
  for (const vi of list) {
    const v = readVert(pos, vi)
    const key = `${v.x.toFixed(5)}|${v.y.toFixed(5)}|${v.z.toFixed(5)}`
    if (!seen.has(key)) {
      seen.set(key, v)
      ordered.push(v)
    }
  }

  // Centroid = mean of unique vertices.
  const centroid = new THREE.Vector3()
  for (const v of ordered) centroid.add(v)
  centroid.multiplyScalar(1 / ordered.length)

  // Normal from the first triangle in the group (CCW from outside).
  const t0 = triangles[0]
  const normal = triNormal(readVert(pos, t0), readVert(pos, t0 + 1), readVert(pos, t0 + 2))
  // Guard: flip if it points inward. Shouldn't happen for our constructions
  // but keeps things robust.
  if (normal.dot(centroid) < 0) normal.multiplyScalar(-1)

  // Circumradius = max distance from centroid to any vertex.
  let circumradius = 0
  for (const v of ordered) {
    const d = v.distanceTo(centroid)
    if (d > circumradius) circumradius = d
  }

  const upVertex = pickUpVertex(ordered)

  return { triangles, normal, centroid, upVertex, circumradius }
}

// ─────────────────────────────────────────────────────────────────────────
// Shape builders
// ─────────────────────────────────────────────────────────────────────────

// d4 — tetrahedron. 4 triangular faces. Canonical face map [1,2,3,4]; no
// opposite-face invariant (every pair of faces shares an edge), so we skip
// the sum check.
function buildD4(): DieDef {
  const radius = TARGET_SIZE * 0.65 // tetrahedra are "pointy" — fatten slightly
  const base = new THREE.TetrahedronGeometry(radius).toNonIndexed()
  const pos = base.attributes.position as THREE.BufferAttribute
  // TetrahedronGeometry in Three.js yields 4 triangles × 3 verts = 12 verts.
  const triangles: number[] = []
  for (let i = 0; i < pos.count; i += 3) triangles.push(i)

  const faces: FaceGroup[] = triangles.map((t) => makeFaceGroup(pos, [t]))
  verifyOutwardNormals('d4', faces)

  const beveled = applyInsetBevel(base, faces)
  verifyOutwardNormals('d4', beveled.faces)
  applyAtlasUVs(beveled.geometry, beveled.faces, 2, 2)

  const faceMap = [1, 2, 3, 4]
  const { emissiveMap: atlas, normalMap } = bakeDiceMaps(faceMap, 2, 2)

  return {
    kind: 'd4',
    geometry: beveled.geometry,
    faceNormals: beveled.faces.map((f) => f.normal.clone()),
    faceMap,
    size: TARGET_SIZE,
    physics: {
      mass: 0.9,
      restitution: 0.15,
      friction: 0.95,
      linearDamping: 0.25,
      angularDamping: 0.55,
    },
    cockedThreshold: 0.88,
    atlas,
    normalMap,
  }
}

// d6 — cube. BoxGeometry gives 12 triangles in the order:
//   +X (2 tris), -X, +Y, -Y, +Z, -Z. Three.js's BoxGeometry.groups confirm
//   this ordering. We group consecutive triangle pairs as one logical face.
//
// FaceMap convention (Western right-handed, opposites sum to 7):
//   +X → 2, -X → 5, +Y → 1, -Y → 6, +Z → 3, -Z → 4
function buildD6(): DieDef {
  const side = TARGET_SIZE
  const base = new THREE.BoxGeometry(side, side, side).toNonIndexed()
  const pos = base.attributes.position as THREE.BufferAttribute

  // Order of faces in BoxGeometry: +X, -X, +Y, -Y, +Z, -Z.
  // Each face = 2 triangles = 6 vertices in the non-indexed buffer.
  const faces: FaceGroup[] = []
  for (let f = 0; f < 6; f++) {
    const tris = [f * 6, f * 6 + 3]
    faces.push(makeFaceGroup(pos, tris))
  }

  // Numbers keyed by face-normal direction, independent of whatever order
  // Three.js happens to emit. Robust if three.js reorders in a future
  // release.
  const numberForNormal = (n: THREE.Vector3): number => {
    if (n.y > 0.5) return 1
    if (n.y < -0.5) return 6
    if (n.x > 0.5) return 2
    if (n.x < -0.5) return 5
    if (n.z > 0.5) return 3
    if (n.z < -0.5) return 4
    return 0
  }

  const faceMap = faces.map((f) => numberForNormal(f.normal))
  verifyOutwardNormals('d6', faces)
  verifyOppositeSums(
    'd6',
    faces.map((f) => f.normal),
    faceMap,
    7,
  )

  const beveled = applyInsetBevel(base, faces)
  verifyOutwardNormals('d6', beveled.faces)
  applyAtlasUVs(beveled.geometry, beveled.faces, 3, 2)

  // Atlas cells are keyed by face index, so we bake numerals in the same
  // order as `faceMap`.
  const { emissiveMap: atlas, normalMap } = bakeDiceMaps(faceMap, 3, 2)

  return {
    kind: 'd6',
    geometry: beveled.geometry,
    faceNormals: beveled.faces.map((f) => f.normal.clone()),
    faceMap,
    size: TARGET_SIZE,
    physics: {
      mass: 1.0,
      restitution: 0.22,
      friction: 0.88,
      linearDamping: 0.2,
      angularDamping: 0.4,
    },
    cockedThreshold: 0.95,
    atlas,
    normalMap,
  }
}

// d8 — octahedron. 8 triangular faces. Opposite faces sum to 9.
// OctahedronGeometry emits triangles in a deterministic order; we trust it
// and use faceMap = [1,8,2,7,3,6,4,5]. Critical invariant is that opposite
// faces sum to 9 — we verify at build time.
function buildD8(): DieDef {
  const radius = TARGET_SIZE * 0.75
  const base = new THREE.OctahedronGeometry(radius).toNonIndexed()
  const pos = base.attributes.position as THREE.BufferAttribute

  const faces: FaceGroup[] = []
  for (let i = 0; i < pos.count; i += 3) {
    faces.push(makeFaceGroup(pos, [i]))
  }

  // Sort face indices so antipodal pairs end up at positions (0,1), (2,3),
  // (4,5), (6,7). This lets us hardcode faceMap = [1,8,2,7,3,6,4,5] and
  // guarantee opposite faces sum to 9 regardless of Three's native ordering.
  const order = reorderForAntipodalPairs(faces.map((f) => f.normal))
  const reorderedFaces = order.map((i) => faces[i])
  const faceMap = [1, 8, 2, 7, 3, 6, 4, 5]

  verifyOutwardNormals('d8', reorderedFaces)
  verifyOppositeSums(
    'd8',
    reorderedFaces.map((f) => f.normal),
    faceMap,
    9,
  )

  // Rebuild geometry with faces in the reordered position-buffer order so
  // face index i maps to atlas cell i.
  const remapped = remapNonIndexedGeometry(base, order, 3)

  // Recompute face groups on the remapped geometry (UVs need the new vertex
  // indices).
  const remappedPos = remapped.attributes.position as THREE.BufferAttribute
  const remappedFaces: FaceGroup[] = []
  for (let i = 0; i < remappedPos.count; i += 3) {
    remappedFaces.push(makeFaceGroup(remappedPos, [i]))
  }

  const beveled = applyInsetBevel(remapped, remappedFaces)
  verifyOutwardNormals('d8', beveled.faces)
  applyAtlasUVs(beveled.geometry, beveled.faces, 4, 2)
  const { emissiveMap: atlas, normalMap } = bakeDiceMaps(faceMap, 4, 2)

  return {
    kind: 'd8',
    geometry: beveled.geometry,
    faceNormals: beveled.faces.map((f) => f.normal.clone()),
    faceMap,
    size: TARGET_SIZE,
    physics: {
      mass: 1.0,
      restitution: 0.25,
      friction: 0.85,
      linearDamping: 0.2,
      angularDamping: 0.35,
    },
    cockedThreshold: 0.9,
    atlas,
    normalMap,
  }
}

// d12 — dodecahedron. 12 pentagonal faces. DodecahedronGeometry triangulates
// each pentagon as a fan of 3 triangles. We group triangles by their shared
// face normal.
function buildD12(): DieDef {
  const radius = TARGET_SIZE * 0.6
  const base = new THREE.DodecahedronGeometry(radius).toNonIndexed()
  const pos = base.attributes.position as THREE.BufferAttribute

  // Each pentagon = 3 consecutive triangles in Three's fan triangulation.
  // After toNonIndexed() that's 9 vertices per face, 12 faces, 108 verts.
  const faces: FaceGroup[] = []
  for (let f = 0; f < 12; f++) {
    const tris = [f * 9, f * 9 + 3, f * 9 + 6]
    // Collect the 5 unique vertices (pentagon) — the fan shares an apex.
    const allVertIdx: number[] = []
    for (const t of tris) allVertIdx.push(t, t + 1, t + 2)
    faces.push(makeFaceGroup(pos, tris, allVertIdx))
  }

  const order = reorderForAntipodalPairs(faces.map((f) => f.normal))
  const reorderedFaces = order.map((i) => faces[i])
  const faceMap = [1, 12, 2, 11, 3, 10, 4, 9, 5, 8, 6, 7]

  verifyOutwardNormals('d12', reorderedFaces)
  verifyOppositeSums(
    'd12',
    reorderedFaces.map((f) => f.normal),
    faceMap,
    13,
  )

  // For pentagon faces each "face" occupies 9 consecutive non-indexed
  // vertices, so the remap needs to move 9 verts at a time.
  const remapped = remapNonIndexedGeometry(base, order, 9)

  const remappedPos = remapped.attributes.position as THREE.BufferAttribute
  const remappedFaces: FaceGroup[] = []
  for (let f = 0; f < 12; f++) {
    const tris = [f * 9, f * 9 + 3, f * 9 + 6]
    const allVertIdx: number[] = []
    for (const t of tris) allVertIdx.push(t, t + 1, t + 2)
    remappedFaces.push(makeFaceGroup(remappedPos, tris, allVertIdx))
  }

  const beveled = applyInsetBevel(remapped, remappedFaces)
  verifyOutwardNormals('d12', beveled.faces)
  applyAtlasUVs(beveled.geometry, beveled.faces, 4, 3)
  const { emissiveMap: atlas, normalMap } = bakeDiceMaps(faceMap, 4, 3)

  return {
    kind: 'd12',
    geometry: beveled.geometry,
    faceNormals: beveled.faces.map((f) => f.normal.clone()),
    faceMap,
    size: TARGET_SIZE,
    physics: {
      mass: 1.2,
      restitution: 0.28,
      friction: 0.82,
      linearDamping: 0.2,
      angularDamping: 0.32,
    },
    cockedThreshold: 0.9,
    atlas,
    normalMap,
  }
}

// d10 / d100 — pentagonal trapezohedron. 10 kite faces, 2 apexes, 2 rings of
// 5 vertices each at y = ±0.3249, offset by 36°. Top ring aligns with apex
// angles 0, 72, 144, 216, 288. Bottom ring at 36, 108, 180, 252, 324.
//
// Each kite face has 4 vertices: top apex (or bottom apex), a top-ring vert,
// a bottom-ring vert, and its neighbor on the same ring. Triangulation must
// split along the kite's axis of symmetry (apex → opposite-ring vertex) or
// the triangles won't be coplanar.
//
// Constants below are from Wolfram MathWorld for an equator-radius-1
// pentagonal trapezohedron. We then scale by `TARGET_SIZE * 0.95 / 2` so the
// die's major dimension matches the d6.
function buildTrapezohedronGeometry(): {
  geometry: THREE.BufferGeometry
  faces: FaceGroup[]
} {
  const s = TARGET_SIZE * 0.55 // empirical — keeps the d10 visually similar to d6
  const APEX_Y = 0.9341 * s
  const RING_Y = 0.3249 * s
  const R = 1.0 * s

  const topApex = new THREE.Vector3(0, APEX_Y, 0)
  const bottomApex = new THREE.Vector3(0, -APEX_Y, 0)

  // Top ring: 5 verts at angles 0°, 72°, 144°, 216°, 288°, y = +RING_Y.
  // Bottom ring: offset by 36° (i.e., 36°, 108°, 180°, 252°, 324°), y = -RING_Y.
  const topRing: THREE.Vector3[] = []
  const botRing: THREE.Vector3[] = []
  for (let i = 0; i < 5; i++) {
    const aTop = (i * 72) * (Math.PI / 180)
    const aBot = (i * 72 + 36) * (Math.PI / 180)
    topRing.push(new THREE.Vector3(Math.cos(aTop) * R, RING_Y, Math.sin(aTop) * R))
    botRing.push(new THREE.Vector3(Math.cos(aBot) * R, -RING_Y, Math.sin(aBot) * R))
  }

  // 10 kite faces. Faces 0..4 are the TOP kites (touching the top apex);
  // faces 5..9 are the BOTTOM kites (touching the bottom apex).
  //
  // Top kite i (i in 0..4):
  //   vertices: topApex, topRing[i], botRing[i], topRing[(i+1) % 5]
  //             where botRing[i] is the bottom-ring vert BETWEEN topRing[i]
  //             and topRing[(i+1)%5] (since bottom is offset by 36°).
  //   kite axis of symmetry: topApex → botRing[i]. Triangulate along that
  //   diagonal so both triangles share it (= coplanar).
  //   Triangles: (topApex, topRing[i], botRing[i]) and
  //              (topApex, botRing[i], topRing[(i+1) % 5])
  //
  // Bottom kite i (i in 0..4):
  //   vertices: bottomApex, botRing[i], topRing[(i+1) % 5], botRing[(i+1) % 5]
  //             where topRing[(i+1)%5] sits BETWEEN botRing[i] and botRing[(i+1)%5].
  //   kite axis: bottomApex → topRing[(i+1) % 5].
  //   Triangles must be CCW viewed from outside (i.e., from below the die).
  //   (bottomApex, botRing[(i+1)%5], topRing[(i+1)%5]) and
  //   (bottomApex, topRing[(i+1)%5], botRing[i])
  //
  // Winding verified by spot-checking triNormal dot centroid > 0 in
  // verifyOutwardNormals.

  const vertices: THREE.Vector3[] = []
  const faceTriStarts: number[][] = [] // per face, list of triangle-start indices

  function pushTri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): number {
    const start = vertices.length
    vertices.push(a.clone(), b.clone(), c.clone())
    return start
  }

  // Top kites (face indices 0..4). CCW viewed from OUTSIDE (i.e., from
  // beyond the face's outward normal). The outward normal for a top kite
  // points up-and-out, so "outside" means above/outside the die.
  //
  // Verified by hand: for kite 0 with topApex=(0,+Y,0), topRing[0]=(R,+y,0),
  // botRing[0]=(0.81R,-y,0.59R), botRing[0] lies in +Z from topRing[0]'s
  // meridian. Going (topApex → botRing → topRing) traces the kite CCW when
  // viewed from outside.
  for (let i = 0; i < 5; i++) {
    const t0 = pushTri(topApex, botRing[i], topRing[i])
    const t1 = pushTri(topApex, topRing[(i + 1) % 5], botRing[i])
    faceTriStarts.push([t0, t1])
  }

  // Bottom kites (face indices 5..9)
  // We set it up so that bottom kite i is ANTIPODAL to top kite i.
  // Top kite i's axis points through botRing[i]. The antipodal face's axis
  // must point through -botRing[i], which means the bottom kite's shared
  // apex-diagonal vertex should be topRing[(i + something) % 5] such that
  // topRing[j] ≈ -botRing[i] in the xz plane.
  //
  // botRing[i] is at angle (72i + 36)°. -botRing[i] is at angle (72i + 216)°.
  // topRing[j] is at angle (72j)°. So j satisfies 72j ≡ 72i + 216 (mod 360),
  // → j ≡ i + 3 (mod 5).
  //
  // That means bottom kite i's apex-diagonal top-ring vertex is
  // topRing[(i + 3) % 5]. The two bottom-ring verts of that kite are the
  // ones adjacent to topRing[(i+3) % 5] in the trapezohedron — those are
  // botRing[(i + 2) % 5] and botRing[(i + 3) % 5].
  //
  // So bottom kite i = { bottomApex, botRing[(i+2)%5], topRing[(i+3)%5], botRing[(i+3)%5] }.
  // Triangulated along diagonal (bottomApex ↔ topRing[(i+3)%5]).
  for (let i = 0; i < 5; i++) {
    const a = botRing[(i + 2) % 5]
    const apexDiag = topRing[(i + 3) % 5]
    const b = botRing[(i + 3) % 5]
    // CCW from OUTSIDE (below the die, since these faces' outward normals
    // point down-and-out). Winding: bottomApex → apexDiag → b traces the
    // kite CCW from below; then bottomApex → a → apexDiag completes the
    // other half-kite. Verified by cross-product spot-check against the
    // known outward direction for i=0.
    const t0 = pushTri(bottomApex, apexDiag, b)
    const t1 = pushTri(bottomApex, a, apexDiag)
    faceTriStarts.push([t0, t1])
  }

  // Pack vertices into a Float32Array.
  const posArr = new Float32Array(vertices.length * 3)
  for (let i = 0; i < vertices.length; i++) {
    posArr[i * 3] = vertices[i].x
    posArr[i * 3 + 1] = vertices[i].y
    posArr[i * 3 + 2] = vertices[i].z
  }
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3))

  const pos = geom.attributes.position as THREE.BufferAttribute
  const faces: FaceGroup[] = []

  for (let i = 0; i < 10; i++) {
    // For a trapezohedron kite the "apex" vertex (the sharp point where 4
    // faces meet) is the natural "up" reference — it's also an axis of
    // symmetry, so the numeral reads consistently regardless of which way
    // the die lands.
    const apexVert = i < 5 ? topApex : bottomApex
    // Collect unique verts via a set (the diagonal is duplicated across
    // the two triangles in the kite).
    const tris = faceTriStarts[i]
    const allIdx: number[] = []
    for (const t of tris) allIdx.push(t, t + 1, t + 2)
    const fg = makeFaceGroup(pos, tris, allIdx)
    // Override upVertex with the apex for predictable numeral orientation.
    fg.upVertex.copy(apexVert)
    faces.push(fg)
  }

  return { geometry: geom, faces }
}

function buildD10(): DieDef {
  const { geometry, faces } = buildTrapezohedronGeometry()
  verifyOutwardNormals('d10', faces)

  // Opposite-face sums to 9 for standard d10. Our construction guarantees
  // top kite i is antipodal to bottom kite i (indices 0↔5, 1↔6, ..., 4↔9).
  // faceMap pairs must sum to 9: (0,9), (1,8), (2,7), (3,6), (4,5).
  // Using natural face order 0..9 → [0,1,2,3,4,5,6,7,8,9], the antipodal
  // pairs as constructed are (0,5), (1,6), (2,7), (3,8), (4,9) which sum
  // to 5, 7, 9, 11, 13 — WRONG.
  //
  // Fix: relabel so antipodal pairs sum to 9. Assign:
  //   top kites (0..4):   0, 1, 2, 3, 4
  //   bottom kites (5..9): 9, 8, 7, 6, 5
  const faceMap = [0, 1, 2, 3, 4, 9, 8, 7, 6, 5]

  verifyOppositeSums(
    'd10',
    faces.map((f) => f.normal),
    faceMap,
    9,
  )

  const beveled = applyInsetBevel(geometry, faces)
  verifyOutwardNormals('d10', beveled.faces)
  applyAtlasUVs(beveled.geometry, beveled.faces, 5, 2)

  // d10 labels are plain digits '0'..'9' — the "0" is NOT padded like d100.
  const labels = faceMap.map(String)
  const { emissiveMap: atlas, normalMap } = bakeDiceMaps(faceMap, 5, 2, labels)

  return {
    kind: 'd10',
    geometry: beveled.geometry,
    faceNormals: beveled.faces.map((f) => f.normal.clone()),
    faceMap,
    size: TARGET_SIZE,
    physics: {
      mass: 1.1,
      restitution: 0.25,
      friction: 0.85,
      linearDamping: 0.2,
      angularDamping: 0.35,
    },
    cockedThreshold: 0.85,
    atlas,
    normalMap,
  }
}

function buildD100(): DieDef {
  const { geometry, faces } = buildTrapezohedronGeometry()
  verifyOutwardNormals('d100', faces)

  // Same antipodal layout as d10. Standard percentile die: pairs of tens
  // that sum to 90 (i.e. 00+90, 10+80, etc). Map top → 0,10,20,30,40 and
  // bottom (antipodal) → 90,80,70,60,50.
  const faceMap = [0, 10, 20, 30, 40, 90, 80, 70, 60, 50]

  verifyOppositeSums(
    'd100',
    faces.map((f) => f.normal),
    faceMap,
    90,
  )

  const beveled = applyInsetBevel(geometry, faces)
  verifyOutwardNormals('d100', beveled.faces)
  applyAtlasUVs(beveled.geometry, beveled.faces, 5, 2)

  // d100 labels are always two-digit: '00', '10', '20', ..., '90'.
  const labels = faceMap.map((n) => n.toString().padStart(2, '0'))
  const { emissiveMap: atlas, normalMap } = bakeDiceMaps(faceMap, 5, 2, labels)

  return {
    kind: 'd100',
    geometry: beveled.geometry,
    faceNormals: beveled.faces.map((f) => f.normal.clone()),
    faceMap,
    size: TARGET_SIZE,
    physics: {
      mass: 1.1,
      restitution: 0.25,
      friction: 0.85,
      linearDamping: 0.2,
      angularDamping: 0.35,
    },
    cockedThreshold: 0.85,
    atlas,
    normalMap,
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Face-ordering helpers
// ─────────────────────────────────────────────────────────────────────────

// Given a list of face normals, return an index permutation so that
// antipodal pairs are adjacent: output[0] and output[1] are antipodal,
// output[2] and output[3] are antipodal, etc.
//
// Used so we can hardcode faceMap arrays like [1,8,2,7,...] regardless of
// the native triangle emission order of Three's geometries.
function reorderForAntipodalPairs(normals: THREE.Vector3[]): number[] {
  const n = normals.length
  const used = new Array(n).fill(false)
  const order: number[] = []
  for (let i = 0; i < n; i++) {
    if (used[i]) continue
    let bestJ = -1
    let bestDot = Infinity
    for (let j = i + 1; j < n; j++) {
      if (used[j]) continue
      const d = normals[i].dot(normals[j])
      if (d < bestDot) {
        bestDot = d
        bestJ = j
      }
    }
    used[i] = true
    order.push(i)
    if (bestJ !== -1) {
      used[bestJ] = true
      order.push(bestJ)
    }
  }
  return order
}

// Permute a non-indexed BufferGeometry's position buffer so face indices
// match `order`. `vertsPerFace` is how many consecutive non-indexed vertices
// constitute one face (3 for a single-triangle face, 6 for a box quad,
// 9 for a dodecahedron pentagon).
function remapNonIndexedGeometry(
  geom: THREE.BufferGeometry,
  order: number[],
  vertsPerFace: number,
): THREE.BufferGeometry {
  const pos = geom.attributes.position as THREE.BufferAttribute
  const src = pos.array as Float32Array
  const dst = new Float32Array(src.length)
  for (let newIdx = 0; newIdx < order.length; newIdx++) {
    const oldIdx = order[newIdx]
    const srcStart = oldIdx * vertsPerFace * 3
    const dstStart = newIdx * vertsPerFace * 3
    for (let k = 0; k < vertsPerFace * 3; k++) {
      dst[dstStart + k] = src[srcStart + k]
    }
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(dst, 3))
  return out
}

// ─────────────────────────────────────────────────────────────────────────
// Public entry point
// ─────────────────────────────────────────────────────────────────────────

export function buildDie(kind: ShapeKind): DieDef {
  switch (kind) {
    case 'd4':
      return buildD4()
    case 'd6':
      return buildD6()
    case 'd8':
      return buildD8()
    case 'd10':
      return buildD10()
    case 'd12':
      return buildD12()
    case 'd100':
      return buildD100()
    default: {
      const _exhaustive: never = kind
      throw new Error(`unknown shape kind: ${_exhaustive as string}`)
    }
  }
}
