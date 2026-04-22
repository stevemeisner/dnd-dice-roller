import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'

// Shared fade logic for both dice components. When `leaving` flips true,
// the opacity of every material under the root object animates 1 → 0 over
// roughly `duration` ms. When it crosses the `fadedAt` threshold (0.05 by
// default) we fire `onFaded` exactly once so the parent can swap state.
//
// We also flip `transparent` + `depthWrite` during the fade so the die
// doesn't tear itself open (a MeshPhysicalMaterial with transparent=true
// and depthWrite=true punches a Z-hole through its own back faces), then
// restore both when we go back to idle so normal rolls are at full perf.

type FadeOptions = {
  leaving: boolean
  duration?: number
  fadedAt?: number
  onFaded?: () => void
}

// Walk an Object3D and call fn on every material (handling material arrays).
export function forEachMaterial(root: THREE.Object3D | null, fn: (m: THREE.Material) => void) {
  if (!root) return
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material
    if (!mat) return
    if (Array.isArray(mat)) mat.forEach(fn)
    else fn(mat)
  })
}

// Apply opacity / transparent / depthWrite to a single material in a way
// that's safe to undo. We remember the original settings so `reset()` puts
// the material back exactly how it was — important because GLB materials
// come out of a shared `useGLTF` cache, so mutating them across mounts
// would leak state.
type OriginalMat = { transparent: boolean; opacity: number; depthWrite: boolean }
const ORIGINAL = new WeakMap<THREE.Material, OriginalMat>()

function remember(mat: THREE.Material) {
  if (!ORIGINAL.has(mat)) {
    ORIGINAL.set(mat, {
      transparent: mat.transparent,
      opacity: mat.opacity,
      depthWrite: mat.depthWrite,
    })
  }
}

function restore(mat: THREE.Material) {
  const orig = ORIGINAL.get(mat)
  if (!orig) {
    mat.transparent = false
    mat.opacity = 1
    mat.depthWrite = true
  } else {
    mat.transparent = orig.transparent
    mat.opacity = orig.opacity
    mat.depthWrite = orig.depthWrite
  }
  mat.needsUpdate = true
}

export function useFade(
  targetRef: React.RefObject<THREE.Object3D | null>,
  opts: FadeOptions,
) {
  const { leaving, duration = 250, fadedAt = 0.05, onFaded } = opts
  const opacityRef = useRef(1)
  const firedRef = useRef(false)

  // Reset whenever `leaving` flips back to false so a canceled fade (or a
  // fresh mount after a swap) starts clean.
  useEffect(() => {
    if (!leaving) {
      opacityRef.current = 1
      firedRef.current = false
      const root = targetRef.current
      forEachMaterial(root, (mat) => restore(mat))
    } else {
      // Prime original-state snapshots so `restore()` later knows what to
      // return to. Also switch materials into their "fading" mode.
      const root = targetRef.current
      forEachMaterial(root, (mat) => {
        remember(mat)
        mat.transparent = true
        mat.depthWrite = false
        mat.needsUpdate = true
      })
    }
  }, [leaving, targetRef])

  // Always restore on unmount. Without this, a mid-fade unmount (e.g. shape
  // swap triggered mid-transition) would leave the shared GLB material at
  // opacity 0 for the next mount.
  useEffect(() => {
    return () => {
      const root = targetRef.current
      forEachMaterial(root, (mat) => restore(mat))
    }
  }, [targetRef])

  useFrame((_, delta) => {
    const root = targetRef.current
    if (!root) return
    if (leaving) {
      const step = (delta * 1000) / duration
      opacityRef.current = Math.max(0, opacityRef.current - step)
      const o = opacityRef.current
      forEachMaterial(root, (mat) => {
        mat.opacity = o
      })
      if (!firedRef.current && o <= fadedAt) {
        firedRef.current = true
        onFaded?.()
      }
    }
  })

  return opacityRef
}

// Physics tunables for the "dramatic" intro throw after a shape swap.
export const DRAMATIC_DROP = {
  y: 9,
  xzJitter: 1.5,
  velY: -15,
  velXZJitter: 1.5,
  torque: 25,
}

// Standard roll tunables (matches original `performRoll` behavior). Kept
// here so the two components and `DRAMATIC_DROP` live next to each other
// and it's obvious how they differ.
export const STANDARD_ROLL = {
  y: 4.5,
  xzJitter: 1.2,
  velY: -1,
  velXZJitter: 6,
  torque: 28,
}
