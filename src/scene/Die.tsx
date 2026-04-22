import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { RigidBody, type RapierRigidBody } from '@react-three/rapier'
import { topFace, type DiceFace } from '../lib/diceMath'
import { buildDie, type DieDef, type ShapeKind } from '../lib/shapes'
import { buildDiceMaterial } from '../lib/diceAtlas'

const SETTLE_FRAMES = 24
const SETTLE_SPEED = 0.08
const SETTLE_SPIN = 0.08

export type DieResult = { faceIndex: number; alignment: number }

export type DieHandle = {
  roll: () => void
  showFace: (faceIndex: number) => void
  exitCalibration: () => void
  faces: DiceFace[]
}

type Props = {
  def: DieDef
  onResult: (r: DieResult) => void
  onRolling: () => void
}

// Module-level cache so repeated mounts of the same kind don't re-bake
// geometry + atlas. Each DieDef owns a CanvasTexture; building it is
// measurable (canvas draws + GPU upload) so we want to do it once per kind.
const DEF_CACHE = new Map<ShapeKind, DieDef>()

export function useDieDef(kind: ShapeKind): DieDef {
  return useMemo(() => {
    const cached = DEF_CACHE.get(kind)
    if (cached) return cached
    const def = buildDie(kind)
    DEF_CACHE.set(kind, def)
    return def
  }, [kind])
}

export const Die = forwardRef<DieHandle, Props>(function Die(
  { def, onResult, onRolling },
  ref,
) {
  const bodyRef = useRef<RapierRigidBody>(null)
  const phase = useRef<'idle' | 'rolling' | 'settled'>('idle')
  const settleCount = useRef(0)
  const calibFaceRef = useRef<number | null>(null)

  // Procedural material — shared across renders of the same kind via useMemo.
  const material = useMemo(() => buildDiceMaterial(def.atlas), [def.atlas])

  // Expose face normals in the same DiceFace shape the GLB D20 uses so
  // existing helpers (topFace) work unchanged.
  const faces: DiceFace[] = useMemo(
    () => def.faceNormals.map((normal, index) => ({ index, normal: normal.clone() })),
    [def.faceNormals],
  )

  const performRoll = () => {
    const body = bodyRef.current
    if (!body) return

    const px = (Math.random() - 0.5) * 1.2
    const pz = (Math.random() - 0.5) * 1.2
    body.setTranslation({ x: px, y: 4.5, z: pz }, true)

    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      ),
    )
    body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true)

    body.setLinvel(
      {
        x: (Math.random() - 0.5) * 6,
        y: -1,
        z: (Math.random() - 0.5) * 6,
      },
      true,
    )
    body.setAngvel(
      {
        x: (Math.random() - 0.5) * 28,
        y: (Math.random() - 0.5) * 28,
        z: (Math.random() - 0.5) * 28,
      },
      true,
    )

    phase.current = 'rolling'
    settleCount.current = 0
    onRolling()
  }

  const showFace = (faceIndex: number) => {
    if (!faces[faceIndex]) return
    calibFaceRef.current = faceIndex
    phase.current = 'settled'
    settleCount.current = 0
  }

  const exitCalibration = () => {
    calibFaceRef.current = null
  }

  useImperativeHandle(ref, () => ({
    roll: performRoll,
    showFace,
    exitCalibration,
    faces,
  }))

  useEffect(() => {
    const t = setTimeout(performRoll, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const calibQuat = useMemo(() => new THREE.Quaternion(), [])

  useFrame(() => {
    const body = bodyRef.current
    if (!body) return

    if (calibFaceRef.current != null) {
      const face = faces[calibFaceRef.current]
      if (face) {
        calibQuat.setFromUnitVectors(face.normal, upVec)
        body.setTranslation({ x: 0, y: 1.2, z: 0 }, true)
        body.setRotation(
          { x: calibQuat.x, y: calibQuat.y, z: calibQuat.z, w: calibQuat.w },
          true,
        )
        body.setLinvel({ x: 0, y: 0, z: 0 }, true)
        body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      }
      return
    }

    if (phase.current !== 'rolling') return

    const lv = body.linvel()
    const av = body.angvel()
    const speed = Math.hypot(lv.x, lv.y, lv.z)
    const spin = Math.hypot(av.x, av.y, av.z)

    if (speed < SETTLE_SPEED && spin < SETTLE_SPIN) {
      settleCount.current += 1
      if (settleCount.current >= SETTLE_FRAMES) {
        const r = body.rotation()
        const q = new THREE.Quaternion(r.x, r.y, r.z, r.w)
        const res = topFace(faces, q)

        if (res.alignment < def.cockedThreshold) {
          body.applyImpulse({ x: 0, y: 4.5, z: 0 }, true)
          body.applyTorqueImpulse(
            {
              x: (Math.random() - 0.5) * 3,
              y: (Math.random() - 0.5) * 3,
              z: (Math.random() - 0.5) * 3,
            },
            true,
          )
          settleCount.current = 0
          return
        }

        phase.current = 'settled'
        onResult(res)
      }
    } else {
      settleCount.current = 0
    }
  })

  return (
    <RigidBody
      ref={bodyRef}
      colliders="hull"
      mass={def.physics.mass}
      restitution={def.physics.restitution}
      friction={def.physics.friction}
      linearDamping={def.physics.linearDamping}
      angularDamping={def.physics.angularDamping}
      ccd
    >
      <mesh geometry={def.geometry} material={material} castShadow receiveShadow />
    </RigidBody>
  )
})
