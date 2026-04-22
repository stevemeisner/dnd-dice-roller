import * as THREE from 'three'
import type { FaceGroup } from './shapes'

// Applies a real geometric inset bevel to a non-indexed die geometry.
//
// Motivation
// ──────────
// Platonic solids as rendered by three.js have hard polygon edges. The
// procedural dice used to lean on a normal-map bake (`diceNormalMap.ts`)
// to simulate a bevel, but at close range the silhouette still reads as
// sharp because the mesh itself is flat. This pass replaces that with
// honest geometry: each face becomes a smaller polygon (the "inset")
// sitting on the original face plane, and the gap between neighboring
// insets is filled by tilted bevel strips.
//
// Algorithm (per face)
// ────────────────────
//   1. Recover the ordered polygon boundary for the face from its
//      triangle list. Interior (diagonal) edges are the ones that appear
//      in BOTH directions across the face's triangles; boundary edges
//      appear in a single direction. Chain them head-to-tail.
//   2. Inset each boundary vertex toward the face centroid by
//      `insetFraction` in the face plane. That's the new "face interior"
//      polygon. Triangulate it as a fan around its centroid.
//   3. For every original boundary edge (shared with exactly one
//      neighbor face), emit a tilted quad connecting face A's inset
//      version of (v0, v1) to face B's inset version of the same
//      positions (v1, v0) — the neighbor traverses the edge in reverse.
//      That quad is the bevel strip; its normal averages the two face
//      normals.
//
// Output layout
// ─────────────
// The returned geometry is non-indexed, same convention as the input.
// Vertices are emitted in this order:
//
//   [ per face: triangulated inset interior (fan) ]
//   [ per unique shared edge: 2 bevel-strip triangles ]
//
// Each returned `FaceGroup.triangles` lists ONLY the interior
// triangle-start indices for that face, in the same order as the input
// face list. That means `applyAtlasUVs` and the numeral bake never
// touch the bevel strips — they get whatever UVs the zero-initialized
// buffer gives them (corner of the atlas cell, which reads as body
// colour). That's deliberate: the user never sees numerals on the bevel.

type OrderedFace = {
  // The face's original polygon boundary in CCW order (unique positions),
  // already extracted in the new geometry ordering.
  boundary: THREE.Vector3[]
  // Inset versions of `boundary`, same length, same order.
  inset: THREE.Vector3[]
  // Face centroid (unchanged by the inset — interior stays on the face plane).
  centroid: THREE.Vector3
  // Unit outward face normal.
  normal: THREE.Vector3
}

type PositionKey = string

function posKey(v: THREE.Vector3): PositionKey {
  // 5 decimal places is plenty for the unit-scale shapes we build here;
  // rounding keeps float noise from splitting shared vertices into
  // distinct map buckets.
  return `${v.x.toFixed(5)}|${v.y.toFixed(5)}|${v.z.toFixed(5)}`
}

function edgeKey(aKey: PositionKey, bKey: PositionKey): string {
  return aKey < bKey ? `${aKey}#${bKey}` : `${bKey}#${aKey}`
}

function readVert(pos: THREE.BufferAttribute, i: number): THREE.Vector3 {
  return new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i))
}

// Recover the ordered polygon boundary for a face from its triangle list.
// Triangles are coplanar and CCW when viewed from outside. Interior
// diagonals appear as opposite-direction directed edges; boundary edges
// appear once.
function extractBoundary(
  pos: THREE.BufferAttribute,
  triangles: number[],
): THREE.Vector3[] {
  type DE = { a: PositionKey; b: PositionKey; aVec: THREE.Vector3; bVec: THREE.Vector3 }
  const directed: DE[] = []
  for (const t of triangles) {
    const v0 = readVert(pos, t)
    const v1 = readVert(pos, t + 1)
    const v2 = readVert(pos, t + 2)
    const k0 = posKey(v0)
    const k1 = posKey(v1)
    const k2 = posKey(v2)
    directed.push({ a: k0, b: k1, aVec: v0, bVec: v1 })
    directed.push({ a: k1, b: k2, aVec: v1, bVec: v2 })
    directed.push({ a: k2, b: k0, aVec: v2, bVec: v0 })
  }

  // Mark as-diagonal any edge whose reverse also exists in this face.
  const seenDirected = new Set<string>()
  for (const e of directed) seenDirected.add(`${e.a}>${e.b}`)
  const boundary = directed.filter((e) => !seenDirected.has(`${e.b}>${e.a}`))

  if (boundary.length === 0) return []

  // Chain boundary edges head-to-tail. Each vertex appears exactly once as
  // a source and once as a destination around the polygon, so the chain
  // is unique up to starting vertex.
  const byStart = new Map<PositionKey, DE>()
  for (const e of boundary) byStart.set(e.a, e)

  const ordered: THREE.Vector3[] = []
  let current = boundary[0]
  const visited = new Set<PositionKey>()
  for (let step = 0; step < boundary.length; step++) {
    if (visited.has(current.a)) break
    visited.add(current.a)
    ordered.push(current.aVec)
    const next = byStart.get(current.b)
    if (!next) break
    current = next
  }

  return ordered
}

// Inset each polygon vertex toward the centroid in the polygon's own
// plane. Since the boundary is planar, scaling the (vertex - centroid)
// vector keeps the inset vertex coplanar with the original face — which
// is what we want for `applyAtlasUVs`.
function insetPolygon(
  boundary: THREE.Vector3[],
  centroid: THREE.Vector3,
  fraction: number,
): THREE.Vector3[] {
  const scale = 1 - fraction
  return boundary.map((v) =>
    new THREE.Vector3()
      .subVectors(v, centroid)
      .multiplyScalar(scale)
      .add(centroid),
  )
}

export function applyInsetBevel(
  geometry: THREE.BufferGeometry,
  faces: FaceGroup[],
  options?: { insetFraction?: number },
): { geometry: THREE.BufferGeometry; faces: FaceGroup[] } {
  // Smaller inset = smaller bevel band = less obvious any winding/gap
  // artifacts at the corners. 0.06 is close to a real Chessex die's edge
  // bevel proportion.
  const insetFraction = options?.insetFraction ?? 0.06
  const pos = geometry.attributes.position as THREE.BufferAttribute

  // ─── Pass 1: Recover each face's polygon boundary and inset it.
  const ordered: OrderedFace[] = faces.map((face) => {
    const boundary = extractBoundary(pos, face.triangles)
    const inset = insetPolygon(boundary, face.centroid, insetFraction)
    return {
      boundary,
      inset,
      centroid: face.centroid.clone(),
      normal: face.normal.clone(),
    }
  })

  // ─── Pass 2: Map each unique shared edge to its two owning faces and
  // the inset endpoints on each face (matched by original-vertex position).
  type EdgeSide = {
    faceIndex: number
    // Inset vertices corresponding to the shared edge's (a, b) endpoint
    // positions, in the face's own CCW traversal direction.
    insetAtA: THREE.Vector3
    insetAtB: THREE.Vector3
    // The edge's canonical (lexicographically ordered) endpoint position
    // keys — used to match the two sides.
    ka: PositionKey
    kb: PositionKey
  }

  const edgeMap = new Map<string, EdgeSide[]>()

  for (let fi = 0; fi < ordered.length; fi++) {
    const of = ordered[fi]
    const n = of.boundary.length
    for (let i = 0; i < n; i++) {
      const a = of.boundary[i]
      const b = of.boundary[(i + 1) % n]
      const ia = of.inset[i]
      const ib = of.inset[(i + 1) % n]
      const ka = posKey(a)
      const kb = posKey(b)
      const key = edgeKey(ka, kb)
      const side: EdgeSide = { faceIndex: fi, insetAtA: ia, insetAtB: ib, ka, kb }
      const existing = edgeMap.get(key)
      if (existing) existing.push(side)
      else edgeMap.set(key, [side])
    }
  }

  // ─── Pass 2b: Build corner groups. Each original vertex of the
  // polyhedron is shared by N faces; after inset, each face has its own
  // inset vertex near that original corner, leaving an N-gon hole. We fill
  // those holes with corner-cap fans.
  type CornerEntry = { inset: THREE.Vector3; origVertex: THREE.Vector3 }
  const cornerMap = new Map<PositionKey, CornerEntry[]>()
  for (const of of ordered) {
    for (let i = 0; i < of.boundary.length; i++) {
      const k = posKey(of.boundary[i])
      const arr = cornerMap.get(k) ?? []
      arr.push({ inset: of.inset[i], origVertex: of.boundary[i] })
      cornerMap.set(k, arr)
    }
  }

  // ─── Pass 3: Count output vertex slots.
  // Interior: per face, polygon triangulated as a fan around its centroid
  // → boundary.length triangles × 3 verts.
  // Bevel strips: per unique shared edge, 2 triangles × 3 verts.
  // Corner caps: per original vertex with N inset copies, (N-2) fan
  //   triangles × 3 verts (standard polygon fan count).
  let interiorVertCount = 0
  for (const of of ordered) interiorVertCount += of.boundary.length * 3

  let bevelVertCount = 0
  for (const sides of edgeMap.values()) {
    if (sides.length === 2) bevelVertCount += 6
  }

  let cornerVertCount = 0
  for (const group of cornerMap.values()) {
    if (group.length >= 3) cornerVertCount += (group.length - 2) * 3
  }

  const totalVerts = interiorVertCount + bevelVertCount + cornerVertCount
  const outArr = new Float32Array(totalVerts * 3)
  let cursor = 0

  function pushVert(v: THREE.Vector3) {
    outArr[cursor * 3] = v.x
    outArr[cursor * 3 + 1] = v.y
    outArr[cursor * 3 + 2] = v.z
    cursor++
  }

  // ─── Pass 4: Emit interior triangles per face, triangulated as a fan
  // around the face centroid. Record new triangle-start indices so the
  // updated FaceGroup.triangles array points at the new geometry.
  const newFaces: FaceGroup[] = []
  for (let fi = 0; fi < ordered.length; fi++) {
    const of = ordered[fi]
    const sourceFace = faces[fi]
    const newTris: number[] = []
    const n = of.inset.length
    for (let i = 0; i < n; i++) {
      const triStart = cursor
      // CCW viewed from outside: (centroid, inset[i], inset[i+1])
      //   — mirrors the outward winding of the source polygon, whose
      //   boundary was already CCW from outside.
      pushVert(of.centroid)
      pushVert(of.inset[i])
      pushVert(of.inset[(i + 1) % n])
      newTris.push(triStart)
    }

    // Recompute circumradius for the shrunken inset polygon. Leaving
    // this at the original value makes `applyAtlasUVs` apply the wrong
    // normalization and ships a too-small numeral that doesn't touch
    // the face's new boundary.
    let circumradius = 0
    for (const v of of.inset) {
      const d = v.distanceTo(of.centroid)
      if (d > circumradius) circumradius = d
    }

    // upVertex moves with the inset polygon so the numeral's V axis
    // stays pointed at the "same" corner of the (now smaller) face.
    const newUp = new THREE.Vector3()
      .subVectors(sourceFace.upVertex, of.centroid)
      .multiplyScalar(1 - insetFraction)
      .add(of.centroid)

    newFaces.push({
      triangles: newTris,
      normal: of.normal.clone(),
      centroid: of.centroid.clone(),
      upVertex: newUp,
      circumradius,
    })
  }

  // ─── Pass 5: Emit bevel strips, one per unique shared edge.
  // Given two sides of an edge (face A and face B):
  //   Face A traverses the shared edge as A.ka -> A.kb.
  //   Face B traverses it in the opposite direction as B.ka -> B.kb
  //     where B.ka corresponds to A.kb (and vice versa).
  //
  // So the bevel strip is the quad with corners (in CCW from outside):
  //   A.insetAtA, A.insetAtB, B.insetAtA, B.insetAtB
  // split into triangles:
  //   (A.insetAtA, A.insetAtB, B.insetAtA)
  //   (A.insetAtA, B.insetAtA, B.insetAtB)
  //
  // Intuition for the winding: (A.insetAtB - A.insetAtA) runs along the
  // inset edge on face A (tangent to the die surface near the edge).
  // (B.insetAtA - A.insetAtA) crosses from A's side over to B's side,
  // pointing away from the die center. Their cross product averages the
  // two adjacent face normals outward.
  for (const sides of edgeMap.values()) {
    if (sides.length !== 2) continue
    const A = sides[0]
    const B = sides[1]

    // Match B's endpoints to A's by position key. A traverses (ka → kb).
    // B traverses the same physical edge but in reverse, so B.ka == A.kb.
    // Fetch B's inset vertex at the A.ka position and at the A.kb position.
    let b_at_A_ka: THREE.Vector3
    let b_at_A_kb: THREE.Vector3
    if (B.ka === A.kb) {
      b_at_A_ka = B.insetAtB
      b_at_A_kb = B.insetAtA
    } else {
      // Fallback: shouldn't happen for a well-formed closed polyhedron,
      // but keeps the emitter safe against degenerate input.
      b_at_A_ka = B.insetAtA
      b_at_A_kb = B.insetAtB
    }

    // Triangle 1: (A.insetAtA, A.insetAtB, b_at_A_kb)
    pushVert(A.insetAtA)
    pushVert(A.insetAtB)
    pushVert(b_at_A_kb)
    // Triangle 2: (A.insetAtA, b_at_A_kb, b_at_A_ka)
    pushVert(A.insetAtA)
    pushVert(b_at_A_kb)
    pushVert(b_at_A_ka)
  }

  // ─── Pass 6: Emit corner caps. Each original vertex becomes a small
  // N-gon of inset vertices; fan it into (N-2) triangles so the die isn't
  // see-through at the corners. Fan order is CCW looking from outside the
  // die, determined by sorting the inset copies around the outward normal
  // at that corner (which, for an origin-centered polyhedron, is just the
  // original vertex direction).
  const tmpX = new THREE.Vector3()
  const tmpY = new THREE.Vector3()
  for (const group of cornerMap.values()) {
    if (group.length < 3) continue
    const origV = group[0].origVertex

    // Outward direction at this corner. For Platonic solids built in shapes.ts
    // this equals the normalized vertex position. We pick any non-parallel
    // axis to seed a local tangent basis.
    const outward = origV.clone().normalize()
    const seed = Math.abs(outward.y) < 0.9
      ? new THREE.Vector3(0, 1, 0)
      : new THREE.Vector3(1, 0, 0)
    tmpX.crossVectors(seed, outward).normalize()
    tmpY.crossVectors(outward, tmpX).normalize()

    // Sort inset copies by angle around the outward axis so the fan walks
    // the corner polygon in order.
    const withAngle = group.map((g) => {
      const rel = new THREE.Vector3().subVectors(g.inset, origV)
      const x = rel.dot(tmpX)
      const y = rel.dot(tmpY)
      return { inset: g.inset, angle: Math.atan2(y, x) }
    })
    withAngle.sort((a, b) => a.angle - b.angle)

    // Fan from verts[0]. Triangle winding (0, i, i+1) is CCW when viewed
    // along -outward (i.e., from outside the die looking at the corner),
    // which matches our convention for every other emitted triangle.
    for (let i = 1; i < withAngle.length - 1; i++) {
      pushVert(withAngle[0].inset)
      pushVert(withAngle[i].inset)
      pushVert(withAngle[i + 1].inset)
    }
  }

  const outGeom = new THREE.BufferGeometry()
  outGeom.setAttribute('position', new THREE.BufferAttribute(outArr, 3))
  outGeom.computeVertexNormals()

  return { geometry: outGeom, faces: newFaces }
}
