import * as THREE from 'three'

export type DiceFace = {
  index: number
  normal: THREE.Vector3
}

// Walk a loaded model, compute every triangle's normal + area, and cluster
// them into 20 distinct icosahedron-face directions.
//
// Area-weighted clustering is the whole game here: a D20 model has 20 big
// flat faces plus hundreds of tiny bevel/seam triangles whose normals point
// in "between" directions. If we weight every triangle equally, a big
// bevel strip can hijack a cluster and we end up with two clusters that
// are almost the same direction. Weighting by triangle area makes the real
// faces dominate and the bevel triangles become statistical dust.
export function extractFaceNormals(root: THREE.Object3D): DiceFace[] {
  type Tri = { normal: THREE.Vector3; area: number }
  const tris: Tri[] = []

  root.updateWorldMatrix(true, true)

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return
    const geom = mesh.geometry
    if (!geom || !geom.attributes.position) return

    const pos = geom.attributes.position as THREE.BufferAttribute
    const idx = geom.index
    const triCount = idx ? idx.count / 3 : pos.count / 3

    const a = new THREE.Vector3()
    const b = new THREE.Vector3()
    const c = new THREE.Vector3()
    const ab = new THREE.Vector3()
    const ac = new THREE.Vector3()
    const cross = new THREE.Vector3()

    // Transform vertices to the shared dice-root local frame. Computing the
    // cross product in that frame gives us the correct normal directly;
    // no separate normal matrix needed.
    const local = new THREE.Matrix4().copy(mesh.matrixWorld).premultiply(
      new THREE.Matrix4().copy(root.matrixWorld).invert(),
    )

    for (let t = 0; t < triCount; t++) {
      const ia = idx ? idx.getX(t * 3) : t * 3
      const ib = idx ? idx.getX(t * 3 + 1) : t * 3 + 1
      const ic = idx ? idx.getX(t * 3 + 2) : t * 3 + 2
      a.fromBufferAttribute(pos, ia).applyMatrix4(local)
      b.fromBufferAttribute(pos, ib).applyMatrix4(local)
      c.fromBufferAttribute(pos, ic).applyMatrix4(local)
      ab.subVectors(b, a)
      ac.subVectors(c, a)
      cross.crossVectors(ab, ac)
      const mag = cross.length()
      if (mag < 1e-10) continue
      tris.push({
        normal: cross.clone().multiplyScalar(1 / mag),
        area: 0.5 * mag,
      })
    }
  })

  if (tris.length === 0) return []

  // Sort triangles from biggest to smallest so the main faces seed clusters
  // first. Tiny bevel triangles either merge into an existing big-face
  // cluster or form small residual clusters we'll drop later.
  tris.sort((a, b) => b.area - a.area)

  // A cluster is accepted only if its normal lies within ~15° of an existing
  // cluster's SEED (not the drifting mean). Keeping the seed fixed avoids
  // the "cluster A and cluster B slowly converge to the same direction"
  // failure mode that produces two near-duplicate face normals.
  const MERGE_DOT = 0.965 // cos(15.2°)

  type Cluster = { seed: THREE.Vector3; sum: THREE.Vector3; area: number }
  const clusters: Cluster[] = []

  for (const tri of tris) {
    let best = -1
    let bestDot = MERGE_DOT
    for (let i = 0; i < clusters.length; i++) {
      const d = clusters[i].seed.dot(tri.normal)
      if (d > bestDot) {
        bestDot = d
        best = i
      }
    }
    if (best === -1) {
      clusters.push({
        seed: tri.normal.clone(),
        sum: tri.normal.clone().multiplyScalar(tri.area),
        area: tri.area,
      })
    } else {
      clusters[best].sum.addScaledVector(tri.normal, tri.area)
      clusters[best].area += tri.area
    }
  }

  // Keep the 20 largest clusters by total area — real faces always win by
  // a landslide over bevel/seam triangles.
  clusters.sort((a, b) => b.area - a.area)
  const top = clusters.slice(0, 20).map((c) => c.sum.clone().normalize())

  // Stable index ordering so face 0 is always the same face across sessions.
  top.sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z)

  return top.map((normal, index) => ({ index, normal }))
}

// Given face normals in local space and the die's current world quaternion,
// return the face whose normal is most aligned with world +Y (up).
export function topFace(
  faces: DiceFace[],
  quaternion: THREE.Quaternion,
): { faceIndex: number; alignment: number } {
  const up = new THREE.Vector3(0, 1, 0)
  let bestIdx = 0
  let bestDot = -Infinity
  const tmp = new THREE.Vector3()
  for (const f of faces) {
    tmp.copy(f.normal).applyQuaternion(quaternion)
    const d = tmp.dot(up)
    if (d > bestDot) {
      bestDot = d
      bestIdx = f.index
    }
  }
  return { faceIndex: bestIdx, alignment: bestDot }
}

// Default face-index → printed-number mapping, calibrated against the
// Vertexdon "D20 Dice (W20 Würfel)" model shipped in /public/d20.glb.
// The area-weighted clustering in extractFaceNormals produces a
// deterministic face index order for this mesh, so this baked-in mapping
// works for everyone out of the box. Swap in a different D20 model and
// users can re-run the "calibrate all" wizard to rewrite it.
export function defaultFaceMap(): number[] {
  return [3, 16, 17, 19, 8, 6, 9, 10, 14, 20, 7, 1, 12, 11, 4, 2, 13, 15, 5, 18]
}
