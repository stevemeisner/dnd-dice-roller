import { RigidBody, CuboidCollider } from '@react-three/rapier'

const HALF_X = 5
const HALF_Z = 5
const WALL_H = 4
const WALL_T = 0.5

export function Arena() {
  return (
    <>
      {/* Floor — visible tabletop */}
      <RigidBody type="fixed" friction={1.1} restitution={0.1}>
        <mesh receiveShadow position={[0, -0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[HALF_X * 2, HALF_Z * 2]} />
          <meshStandardMaterial color="#1a1410" roughness={0.9} metalness={0.05} />
        </mesh>
        <CuboidCollider args={[HALF_X, 0.05, HALF_Z]} position={[0, -0.05, 0]} />
      </RigidBody>

      {/* Subtle inlaid ring for visual interest */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
        <ringGeometry args={[2.4, 2.55, 64]} />
        <meshStandardMaterial
          color="#b8862b"
          emissive="#3a2808"
          roughness={0.4}
          metalness={0.8}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
        <ringGeometry args={[3.4, 3.46, 64]} />
        <meshStandardMaterial
          color="#6b4a15"
          roughness={0.5}
          metalness={0.6}
        />
      </mesh>

      {/* Four invisible walls so the die can't fly off the table */}
      <RigidBody type="fixed" friction={0.6} restitution={0.4}>
        <CuboidCollider args={[WALL_T, WALL_H, HALF_Z]} position={[HALF_X + WALL_T, WALL_H, 0]} />
        <CuboidCollider args={[WALL_T, WALL_H, HALF_Z]} position={[-HALF_X - WALL_T, WALL_H, 0]} />
        <CuboidCollider args={[HALF_X, WALL_H, WALL_T]} position={[0, WALL_H, HALF_Z + WALL_T]} />
        <CuboidCollider args={[HALF_X, WALL_H, WALL_T]} position={[0, WALL_H, -HALF_Z - WALL_T]} />
      </RigidBody>
    </>
  )
}
