import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef, type MutableRefObject } from 'react'
import * as THREE from 'three'

// Named camera poses. `top-down` is slightly tilted so the lookAt vector
// is never exactly parallel to camera.up (gimbal-lock singularity).
const POSES = {
  default: {
    pos: new THREE.Vector3(0, 6.5, 7),
    target: new THREE.Vector3(0, 0.5, 0),
  },
  'top-down': {
    pos: new THREE.Vector3(0, 7.8, 2.2),
    target: new THREE.Vector3(0, 1.2, 0),
  },
} as const

export type CameraCommand = keyof typeof POSES | null

type Props = {
  command: CameraCommand
  onArrive: () => void
  // Ref to the OrbitControls instance so we can sync its target while
  // animating — otherwise dragging afterward snaps back to the old target.
  controls: MutableRefObject<{ target: THREE.Vector3; update: () => void } | null>
}

export function CameraRig({ command, onArrive, controls }: Props) {
  const { camera } = useThree()
  const anim = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null)

  useEffect(() => {
    if (command) anim.current = POSES[command]
  }, [command])

  useFrame((_, dt) => {
    if (!anim.current) return
    const { pos, target } = anim.current
    const k = Math.min(1, dt * 5)

    camera.position.lerp(pos, k)

    const c = controls.current
    if (c) {
      c.target.lerp(target, k)
      c.update()
    } else {
      camera.lookAt(target)
    }

    // Close enough — stop animating and hand control back.
    if (
      camera.position.distanceToSquared(pos) < 0.0025 &&
      (!c || c.target.distanceToSquared(target) < 0.0025)
    ) {
      anim.current = null
      onArrive()
    }
  })

  return null
}
