import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { RigidBody, type RapierRigidBody } from '@react-three/rapier'
import { topFace, type DiceFace } from '../lib/diceMath'
import { buildDie, type DieDef, type ShapeKind } from '../lib/shapes'
import { buildDiceMaterial } from '../lib/diceAtlas'
import { DRAMATIC_DROP, STANDARD_ROLL, useFade } from './useFade'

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
  // When true, the die fades out (does not re-roll). Near-zero opacity fires onFaded.
  leaving?: boolean
  onFaded?: () => void
  // Higher drop + stronger downward velocity on the first auto-roll — used
  // for the "thrown in from above" feel after a shape swap.
  dramatic?: boolean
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
  { def, onResult, onRolling, leaving = false, onFaded, dramatic = false },
  ref,
) {
  const bodyRef = useRef<RapierRigidBody>(null)
  const phase = useRef<'idle' | 'rolling' | 'settled'>('idle')
  const settleCount = useRef(0)
  const calibFaceRef = useRef<number | null>(null)

  // Procedural material — shared across renders of the same kind via useMemo.
  const material = useMemo(
    () => buildDiceMaterial(def.atlas, def.normalMap),
    [def.atlas, def.normalMap],
  )

  // Expose face normals in the same DiceFace shape the GLB D20 uses so
  // existing helpers (topFace) work unchanged.
  const faces: DiceFace[] = useMemo(
    () => def.faceNormals.map((normal, index) => ({ index, normal: normal.clone() })),
    [def.faceNormals],
  )

  const performRoll = (opts?: { dramatic?: boolean }) => {
    const body = bodyRef.current
    if (!body) return

    const tune = opts?.dramatic ? DRAMATIC_DROP : STANDARD_ROLL

    const px = (Math.random() - 0.5) * tune.xzJitter
    const pz = (Math.random() - 0.5) * tune.xzJitter
    body.setTranslation({ x: px, y: tune.y, z: pz }, true)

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
        x: (Math.random() - 0.5) * tune.velXZJitter,
        y: tune.velY,
        z: (Math.random() - 0.5) * tune.velXZJitter,
      },
      true,
    )
    body.setAngvel(
      {
        x: (Math.random() - 0.5) * tune.torque,
        y: (Math.random() - 0.5) * tune.torque,
        z: (Math.random() - 0.5) * tune.torque,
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
    roll: () => performRoll(),
    showFace,
    exitCalibration,
    faces,
  }))

  // Initial auto-roll. `dramatic=true` (set by App when this mount comes
  // from a shape swap) uses a higher drop + stronger downward velocity.
  // Fire on the next animation frame instead of after a 250ms timeout:
  // the old delay let gravity pull the die down ~1 unit before performRoll
  // teleported it back up, which read as a visible "flash" mid-drop.
  useEffect(() => {
    const h = requestAnimationFrame(() => performRoll({ dramatic }))
    return () => cancelAnimationFrame(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Fade controller. The procedural die owns a single material; we still
  // route through the shared root-based helper so GLB and procedural dice
  // behave identically during the swap animation.
  const meshRef = useRef<THREE.Mesh | null>(null)
  useFade(meshRef, { leaving, onFaded })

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

  // Spawn above the arena so the die doesn't flash at y=0 (half-inside the
  // floor) while waiting for the intro setTimeout to fire. For a dramatic
  // swap-in the starting height is even higher so the 250ms pre-roll still
  // reads as a real drop.
  const spawnY = dramatic ? DRAMATIC_DROP.y : STANDARD_ROLL.y

  return (
    <RigidBody
      ref={bodyRef}
      position={[0, spawnY, 0]}
      colliders="hull"
      mass={def.physics.mass}
      restitution={def.physics.restitution}
      friction={def.physics.friction}
      linearDamping={def.physics.linearDamping}
      angularDamping={def.physics.angularDamping}
      ccd
    >
      <mesh ref={meshRef} geometry={def.geometry} material={material} castShadow receiveShadow />
    </RigidBody>
  )
})
