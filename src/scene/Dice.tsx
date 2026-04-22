import { useEffect, useImperativeHandle, useMemo, useRef, forwardRef } from 'react'
import * as THREE from 'three'
import { useGLTF } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { RigidBody, type RapierRigidBody } from '@react-three/rapier'
import { extractFaceNormals, topFace, type DiceFace } from '../lib/diceMath'
import { DRAMATIC_DROP, STANDARD_ROLL, useFade } from './useFade'

const MODEL_URL = '/d20.glb'
const TARGET_DIAMETER = 1.6
const SETTLE_FRAMES = 24
const SETTLE_SPEED = 0.08
const SETTLE_SPIN = 0.08
const COCKED_THRESHOLD = 0.82 // top-face alignment below this = cocked

export type RollResult = { faceIndex: number; alignment: number }

export type DiceHandle = {
  roll: () => void
  faces: DiceFace[]
  peekTopFace: () => RollResult | null
  showFace: (faceIndex: number) => void
  exitCalibration: () => void
}

type Props = {
  onResult: (r: RollResult) => void
  onRolling: () => void
  // When true, the die fades out (does not re-roll). When it reaches
  // near-zero opacity, `onFaded` fires — the parent uses that to unmount.
  leaving?: boolean
  onFaded?: () => void
  // When true, the first auto-roll after mount uses a higher starting
  // position + stronger downward velocity so the swap feels like someone
  // just chucked the die into the arena.
  dramatic?: boolean
}

export const Dice = forwardRef<DiceHandle, Props>(function Dice(
  { onResult, onRolling, leaving = false, onFaded, dramatic = false },
  ref,
) {
  const gltf = useGLTF(MODEL_URL)

  // Clone, recenter on its bounding-box center, and rescale so the die
  // is a predictable size regardless of what units the GLB was exported in.
  const { scene, faces } = useMemo(() => {
    const cloned = gltf.scene.clone(true)
    cloned.updateMatrixWorld(true)

    const box = new THREE.Box3().setFromObject(cloned)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const maxDim = Math.max(size.x, size.y, size.z) || 1
    const scale = TARGET_DIAMETER / maxDim

    // Push the pivot of every child so the dice spins around its geometric
    // center after the parent's scale is applied.
    cloned.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if ((mesh as unknown as { isMesh?: boolean }).isMesh && mesh.geometry) {
        mesh.geometry = mesh.geometry.clone()
        mesh.geometry.translate(-center.x, -center.y, -center.z)
        mesh.castShadow = true
        mesh.receiveShadow = true
      }
    })
    cloned.scale.setScalar(scale)
    cloned.updateMatrixWorld(true)

    const extracted = extractFaceNormals(cloned)
    // Sanity check: two adjacent icosahedron face normals should have
    // dot ≈ 0.745 (cos 41.8°). Anything above ~0.9 means clustering
    // produced a near-duplicate and detection will misfire.
    if (extracted.length === 20) {
      let worst = -Infinity
      for (let i = 0; i < extracted.length; i++) {
        for (let j = i + 1; j < extracted.length; j++) {
          const d = extracted[i].normal.dot(extracted[j].normal)
          if (d > worst) worst = d
        }
      }
      if (worst > 0.9) {
        // eslint-disable-next-line no-console
        console.warn(`[dice] face clusters too close (max dot=${worst.toFixed(3)})`)
      }
    } else {
      // eslint-disable-next-line no-console
      console.warn('[dice] extracted', extracted.length, 'faces — expected 20')
    }
    return { scene: cloned, faces: extracted }
  }, [gltf])

  const bodyRef = useRef<RapierRigidBody>(null)
  const phase = useRef<'idle' | 'rolling' | 'settled'>('idle')
  const settleCount = useRef(0)
  // When non-null, useFrame pins the die to this orientation each tick so
  // we can inspect any face without physics interfering. This is more
  // reliable than toggling RigidBody type across Rapier versions.
  const calibFaceRef = useRef<number | null>(null)

  const performRoll = (opts?: { dramatic?: boolean }) => {
    const body = bodyRef.current
    if (!body) return

    const tune = opts?.dramatic ? DRAMATIC_DROP : STANDARD_ROLL

    const px = (Math.random() - 0.5) * (opts?.dramatic ? DRAMATIC_DROP.xzJitter : STANDARD_ROLL.xzJitter)
    const pz = (Math.random() - 0.5) * (opts?.dramatic ? DRAMATIC_DROP.xzJitter : STANDARD_ROLL.xzJitter)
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
    faces,
    peekTopFace: () => {
      const body = bodyRef.current
      if (!body) return null
      const r = body.rotation()
      const q = new THREE.Quaternion(r.x, r.y, r.z, r.w)
      return topFace(faces, q)
    },
    showFace,
    exitCalibration,
  }))

  // Initial automatic roll so the scene isn't static on first load. Fire on
  // the next frame instead of after 250ms — the old delay let gravity yank
  // the die down ~1 unit before performRoll teleported it back up, which
  // looked like a visible flash mid-drop during a shape swap.
  useEffect(() => {
    const h = requestAnimationFrame(() => performRoll({ dramatic }))
    return () => cancelAnimationFrame(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Fade controller — no-op while `leaving=false`. When the parent flips
  // `leaving=true` we animate every material under `scene` from opacity 1 → 0
  // and fire `onFaded` so the parent can swap in the next die.
  const fadeRootRef = useRef<THREE.Object3D | null>(scene)
  useEffect(() => {
    fadeRootRef.current = scene
  }, [scene])
  useFade(fadeRootRef, { leaving, onFaded })

  // Reused to avoid allocating per frame.
  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const calibQuat = useMemo(() => new THREE.Quaternion(), [])

  useFrame(() => {
    const body = bodyRef.current
    if (!body) return

    // Calibration pin: clamp the die to a chosen face-up orientation every frame.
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

        // Cocked: no face is clearly up. Nudge it and keep rolling.
        if (res.alignment < COCKED_THRESHOLD) {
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

  // Spawn above the arena so the die doesn't flash at y=0 before the
  // intro setTimeout fires. See matching comment in Die.tsx.
  const spawnY = dramatic ? DRAMATIC_DROP.y : STANDARD_ROLL.y

  return (
    <RigidBody
      ref={bodyRef}
      position={[0, spawnY, 0]}
      colliders="hull"
      mass={1.2}
      restitution={0.25}
      friction={0.85}
      linearDamping={0.2}
      angularDamping={0.35}
      ccd
    >
      <primitive object={scene} />
    </RigidBody>
  )
})

useGLTF.preload(MODEL_URL)
