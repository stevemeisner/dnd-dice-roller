import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { ContactShadows, Environment, OrbitControls } from '@react-three/drei'
import { Physics } from '@react-three/rapier'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { Arena } from './scene/Arena'
import { CameraRig, type CameraCommand } from './scene/CameraRig'
import { Dice, type DiceHandle, type RollResult as D20Result } from './scene/Dice'
import { Die, useDieDef, type DieHandle } from './scene/Die'
import { RollPanel, type HistoryEntry } from './ui/RollPanel'
import { CalibrationPanel } from './ui/CalibrationPanel'
import { CameraControls } from './ui/CameraControls'
import { DicePicker, type ShapeKind } from './ui/DicePicker'
import { defaultFaceMap } from './lib/diceMath'

// d20 map lives in localStorage; other dice are exact and don't need persistence.
const FACE_MAP_KEY = 'd20-face-map-v2'
const D20_FACE_COUNT = 20

function loadFaceMap(): number[] {
  try {
    const raw = localStorage.getItem(FACE_MAP_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length === D20_FACE_COUNT && parsed.every((v) => typeof v === 'number' && !Number.isNaN(v))) {
        return parsed
      }
    }
  } catch {}
  return defaultFaceMap()
}

function saveFaceMap(map: number[]) {
  try {
    localStorage.setItem(FACE_MAP_KEY, JSON.stringify(map))
  } catch {}
}

type CalibrationState =
  | { active: false }
  | { active: true; faceIndex: number; entries: number[] }

// Per-shape config for the roll UI.
const SHAPE_META: Record<ShapeKind, { crit: number | null; fumble: number | null; format?: (n: number) => string }> = {
  d4:   { crit: 4,   fumble: 1 },
  d6:   { crit: 6,   fumble: 1 },
  d8:   { crit: 8,   fumble: 1 },
  d10:  { crit: 10,  fumble: 1, format: (n) => (n === 0 ? '10' : String(n)) },
  d12:  { crit: 12,  fumble: 1 },
  d20:  { crit: 20,  fumble: 1 },
  d100: { crit: null, fumble: null, format: (n) => n.toString().padStart(2, '0') },
}

export function App() {
  const d20Ref = useRef<DiceHandle>(null)
  const dieRef = useRef<DieHandle>(null)
  const controlsRef = useRef<OrbitControlsImpl | null>(null)

  const [activeShape, setActiveShape] = useState<ShapeKind>('d20')
  const [faceMap, setFaceMap] = useState<number[]>(() => loadFaceMap())
  const [status, setStatus] = useState<'idle' | 'rolling' | 'settled'>('idle')
  const [currentFaceIndex, setCurrentFaceIndex] = useState<number | null>(null)
  const [histories, setHistories] = useState<Record<ShapeKind, HistoryEntry[]>>({
    d4: [], d6: [], d8: [], d10: [], d12: [], d20: [], d100: [],
  })
  const [calibration, setCalibration] = useState<CalibrationState>({ active: false })
  const [cameraCmd, setCameraCmd] = useState<CameraCommand>(null)

  // Swap animation state machine:
  //   idle     — nothing happening; rolls allowed.
  //   leaving  — the visible die is fading out; `pending` is the target shape.
  //              While leaving, successive shape clicks just replace `pending`.
  //              onFaded from the die flips us into 'entering' and changes activeShape.
  //   entering — the new die mounts fresh (key change) and dramatically drops in.
  //              Rolls still disabled until the first onResult or a safety timeout.
  const [swap, setSwap] = useState<
    | { phase: 'idle' }
    | { phase: 'leaving'; pending: ShapeKind }
    | { phase: 'entering' }
  >({ phase: 'idle' })
  // true when the next mount of the die is from a shape swap (wants the
  // dramatic high-drop intro instead of the normal 4.5-unit drop).
  const [dramaticNext, setDramaticNext] = useState(false)

  const isD20 = activeShape === 'd20'
  const history = histories[activeShape]
  const meta = SHAPE_META[activeShape]

  // The procedural die definition for the active shape (skipped for d20).
  const proceduralDef = useDieDef(isD20 ? 'd6' : (activeShape as Exclude<ShapeKind, 'd20'>))

  // Current face -> displayed number. For d20 we read from the calibrated
  // faceMap; for others the face map is baked into the DieDef and exact.
  const current = useMemo(() => {
    if (currentFaceIndex == null) return null
    if (isD20) return faceMap[currentFaceIndex] ?? null
    return proceduralDef.faceMap[currentFaceIndex] ?? null
  }, [currentFaceIndex, isD20, faceMap, proceduralDef])

  const handleResult = useCallback(
    (res: { faceIndex: number; alignment: number }) => {
      // Mid-swap: the outgoing die may finish its roll while we're fading it
      // out. Its result is about to be thrown away anyway (we're swapping
      // shapes), so drop it rather than overwriting the displayed number.
      if (swap.phase === 'leaving') return

      setStatus('settled')
      setCurrentFaceIndex(res.faceIndex)
      const mapping = isD20 ? faceMap : proceduralDef.faceMap
      const mapped = mapping[res.faceIndex] ?? res.faceIndex + 1
      setHistories((prev) => ({
        ...prev,
        [activeShape]: [{ number: mapped, faceIndex: res.faceIndex, at: Date.now() }, ...prev[activeShape]].slice(0, 50),
      }))
      // First result after a shape swap closes out the 'entering' phase.
      if (swap.phase === 'entering') setSwap({ phase: 'idle' })
    },
    [activeShape, isD20, faceMap, proceduralDef, swap.phase],
  )

  const handleRolling = useCallback(() => {
    // Same reasoning as handleResult: don't flip UI status for a die we're
    // actively fading out.
    if (swap.phase === 'leaving') return
    setStatus('rolling')
    setCurrentFaceIndex(null)
  }, [swap.phase])

  const handleRoll = useCallback(() => {
    if (calibration.active) return
    if (swap.phase !== 'idle') return
    if (isD20) d20Ref.current?.roll()
    else dieRef.current?.roll()
  }, [calibration.active, isD20, swap.phase])

  const handleRelabel = useCallback(
    (n: number) => {
      if (!isD20 || currentFaceIndex == null) return
      setFaceMap((prev) => {
        const next = [...prev]
        next[currentFaceIndex] = n
        saveFaceMap(next)
        return next
      })
    },
    [currentFaceIndex, isD20],
  )

  const startCalibration = useCallback(() => {
    if (!isD20) return
    setCalibration({ active: true, faceIndex: 0, entries: [] })
    d20Ref.current?.showFace(0)
    setStatus('idle')
    setCurrentFaceIndex(null)
    setCameraCmd('top-down')
  }, [isD20])

  const cancelCalibration = useCallback(() => {
    setCalibration({ active: false })
    d20Ref.current?.exitCalibration()
    d20Ref.current?.roll()
    setCameraCmd('default')
  }, [])

  const submitCalibrationEntry = useCallback(
    (n: number) => {
      if (!calibration.active) return
      const entries = [...calibration.entries, n]
      if (entries.length >= D20_FACE_COUNT) {
        setFaceMap(entries)
        saveFaceMap(entries)
        setHistories((prev) => ({ ...prev, d20: [] }))
        setCalibration({ active: false })
        d20Ref.current?.exitCalibration()
        d20Ref.current?.roll()
        setCameraCmd('default')
        // eslint-disable-next-line no-console
        console.log('[calibration] final face map:', JSON.stringify(entries))
        return
      }
      setCalibration({ active: true, faceIndex: entries.length, entries })
      d20Ref.current?.showFace(entries.length)
    },
    [calibration],
  )

  const handleShapeChange = useCallback(
    (kind: ShapeKind) => {
      // Safety: exit any active calibration on the old shape.
      if (calibration.active) {
        setCalibration({ active: false })
        d20Ref.current?.exitCalibration()
      }

      // Clicking the currently-displayed shape while idle is a no-op. While
      // leaving to some other shape, clicking the current active shape
      // cancels the pending swap (fade reverses back in).
      if (kind === activeShape) {
        if (swap.phase === 'leaving') setSwap({ phase: 'idle' })
        return
      }

      // Already fading out? Just swap the destination — no need to unmount
      // the current die and re-fade from scratch. The animation continues.
      if (swap.phase === 'leaving') {
        setSwap({ phase: 'leaving', pending: kind })
        return
      }

      // Normal case: start fading the current die out. onFaded will flip us
      // into 'entering' and remount with the target shape.
      setSwap({ phase: 'leaving', pending: kind })
      setStatus('idle')
      setCurrentFaceIndex(null)
      setCameraCmd('default')
    },
    [activeShape, calibration.active, swap.phase],
  )

  // Called by the outgoing die once its fade reaches near-zero opacity.
  const handleFaded = useCallback(() => {
    setSwap((prev) => {
      if (prev.phase !== 'leaving') return prev
      const target = prev.pending
      // Remount happens via the key={activeShape} changes below; the new die
      // reads `dramaticNext` on its initial-auto-roll and gets the big drop.
      setDramaticNext(true)
      setActiveShape(target)
      setStatus('idle')
      setCurrentFaceIndex(null)
      return { phase: 'entering' }
    })
  }, [])

  // Safety: if the entering die never reports a result (e.g. got stuck on an
  // edge and the cocked-nudge loop spins forever in some corner case), free
  // up the roll button after a reasonable window so the user isn't deadlocked.
  useEffect(() => {
    if (swap.phase !== 'entering') return
    const t = setTimeout(() => {
      setSwap((prev) => (prev.phase === 'entering' ? { phase: 'idle' } : prev))
    }, 6000)
    return () => clearTimeout(t)
  }, [swap.phase])

  // The `dramatic` prop is read once at mount (by the die's auto-roll
  // useEffect). Clear the flag on the frame after activeShape changes so
  // future shape swaps correctly toggle it on/off.
  useEffect(() => {
    if (!dramaticNext) return
    // Defer one tick so the incoming <Die>/<Dice> reads `dramatic=true` at
    // its mount and we clear it immediately after. This effect runs after
    // the child effect on the same commit, so clearing here is safe.
    const h = requestAnimationFrame(() => setDramaticNext(false))
    return () => cancelAnimationFrame(h)
  }, [dramaticNext, activeShape])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      if (typing) return
      if (calibration.active) return

      if ((e.code === 'Space' || e.code === 'Enter') && status !== 'rolling' && swap.phase === 'idle') {
        e.preventDefault()
        handleRoll()
      } else if (e.code === 'KeyR') {
        setCameraCmd('default')
      } else if (e.code === 'KeyT') {
        setCameraCmd('top-down')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleRoll, status, calibration.active, swap.phase])

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <Canvas
        shadows
        camera={{ position: [0, 6.5, 7], fov: 45 }}
        gl={{ antialias: true }}
      >
        <color attach="background" args={['#0a0a12']} />
        <fog attach="fog" args={['#0a0a12', 10, 28]} />

        <ambientLight intensity={0.9} />
        <hemisphereLight args={['#ffe9b0', '#2a1f1a', 0.9]} />
        <directionalLight
          position={[6, 10, 4]}
          intensity={3.2}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-left={-6}
          shadow-camera-right={6}
          shadow-camera-top={6}
          shadow-camera-bottom={-6}
          shadow-bias={-0.0005}
        />
        <directionalLight position={[-4, 6, -2]} intensity={1.1} color="#9ab4ff" />
        <pointLight position={[-3, 2.5, 3]} intensity={2.2} color="#ffb766" distance={10} decay={2} />
        <pointLight position={[3, 2.5, -3]} intensity={1.4} color="#6aa2ff" distance={10} decay={2} />

        <Suspense fallback={null}>
          <Environment files="/studio.hdr" environmentIntensity={0.9} />
          <Physics gravity={[0, -30, 0]} key={activeShape /* hard-reset physics on shape swap */}>
            <Arena />
            {isD20 ? (
              <Dice
                ref={d20Ref}
                onResult={handleResult as (r: D20Result) => void}
                onRolling={handleRolling}
                leaving={swap.phase === 'leaving'}
                onFaded={handleFaded}
                dramatic={dramaticNext}
              />
            ) : (
              <Die
                key={activeShape}
                ref={dieRef}
                def={proceduralDef}
                onResult={handleResult}
                onRolling={handleRolling}
                leaving={swap.phase === 'leaving'}
                onFaded={handleFaded}
                dramatic={dramaticNext}
              />
            )}
          </Physics>
          <ContactShadows position={[0, 0.001, 0]} opacity={0.5} scale={10} blur={2.5} far={4} />
        </Suspense>

        <CameraRig
          command={cameraCmd}
          onArrive={() => setCameraCmd(null)}
          controls={controlsRef}
        />

        <OrbitControls
          ref={controlsRef}
          enablePan={false}
          enableDamping
          dampingFactor={0.08}
          minDistance={3.5}
          maxDistance={16}
          minPolarAngle={Math.PI * 0.05}
          maxPolarAngle={Math.PI * 0.49}
          zoomSpeed={0.9}
          rotateSpeed={0.75}
          onStart={() => setCameraCmd(null)}
        />
      </Canvas>

      <DicePicker value={activeShape} onChange={handleShapeChange} disabled={calibration.active} />

      {!calibration.active ? (
        <RollPanel
          title={activeShape.toUpperCase()}
          // Force 'rolling' while fading/entering so the ROLL button + keyboard
          // input are disabled through the whole swap animation. We intentionally
          // don't blank `current` so the outgoing die's last number stays on the
          // panel until the new die produces its own result.
          status={swap.phase !== 'idle' ? 'rolling' : status}
          current={current}
          currentFaceIndex={currentFaceIndex}
          history={history}
          critValue={meta.crit}
          fumbleValue={meta.fumble}
          formatValue={meta.format}
          onRoll={handleRoll}
          onRelabel={isD20 ? handleRelabel : undefined}
          onStartCalibration={isD20 ? startCalibration : undefined}
        />
      ) : (
        <CalibrationPanel
          step={calibration.faceIndex + 1}
          total={D20_FACE_COUNT}
          onSubmit={submitCalibrationEntry}
          onCancel={cancelCalibration}
          entries={calibration.entries}
        />
      )}

      <CameraControls
        onReset={() => setCameraCmd('default')}
        onTopDown={() => setCameraCmd('top-down')}
        disabled={calibration.active}
      />

      <div style={hintStyle}>
        {calibration.active
          ? 'drag to orbit · read the top face · type the number'
          : 'drag: orbit · scroll: zoom · space: roll · R: reset · T: top-down'}
      </div>
    </div>
  )
}

const hintStyle: React.CSSProperties = {
  position: 'absolute',
  bottom: 16,
  left: 0,
  right: 0,
  textAlign: 'center',
  fontSize: 11,
  letterSpacing: 3,
  textTransform: 'uppercase',
  opacity: 0.35,
  pointerEvents: 'none',
}
