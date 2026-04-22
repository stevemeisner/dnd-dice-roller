import { useEffect, useRef, useState } from 'react'

type Props = {
  step: number
  total: number
  entries: number[]
  onSubmit: (n: number) => void
  onCancel: () => void
}

export function CalibrationPanel({ step, total, entries, onSubmit, onCancel }: Props) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setValue('')
    inputRef.current?.focus()
  }, [step])

  const duplicate = Number.isFinite(parseInt(value, 10)) && entries.includes(parseInt(value, 10))

  const submit = () => {
    const n = parseInt(value, 10)
    if (!Number.isFinite(n) || n < 1 || n > 20) return
    onSubmit(n)
  }

  const progress = (entries.length / total) * 100

  return (
    <div style={styles.wrap}>
      <div style={styles.header}>
        <div style={styles.badge}>CALIBRATE</div>
        <div style={styles.stepCount}>
          {step} / {total}
        </div>
      </div>

      <div style={styles.progressTrack}>
        <div style={{ ...styles.progressFill, width: `${progress}%` }} />
      </div>

      <div style={styles.prompt}>
        Look at the die.<br />
        <b style={styles.promptEm}>What number is on top?</b>
      </div>

      <div style={styles.inputRow}>
        <input
          ref={inputRef}
          type="number"
          min={1}
          max={20}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') onCancel()
          }}
          style={{
            ...styles.input,
            ...(duplicate ? styles.inputWarn : null),
          }}
          placeholder="?"
          autoFocus
        />
        <button style={styles.submit} onClick={submit}>
          next →
        </button>
      </div>

      {duplicate && (
        <div style={styles.warning}>
          {value} is already used — if you mistyped earlier, hit cancel and restart.
        </div>
      )}

      <div style={styles.entriesRow}>
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            style={{
              ...styles.dot,
              ...(i < entries.length ? styles.dotDone : i === entries.length ? styles.dotActive : null),
            }}
          />
        ))}
      </div>

      <button style={styles.cancel} onClick={onCancel}>
        cancel & reset
      </button>

      <div style={styles.foot}>
        Drag to orbit if the top face is hard to read.<br />
        Esc cancels · Enter submits.
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    position: 'absolute',
    top: 20,
    left: 20,
    width: 320,
    padding: '18px 20px 18px',
    background: 'rgba(12, 10, 20, 0.86)',
    backdropFilter: 'blur(16px)',
    WebkitBackdropFilter: 'blur(16px)',
    border: '1px solid rgba(212, 168, 71, 0.45)',
    borderRadius: 14,
    boxShadow: '0 14px 50px rgba(0,0,0,0.6)',
    color: '#f5f2e8',
    userSelect: 'none',
    zIndex: 10,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  badge: {
    fontSize: 11,
    letterSpacing: 4,
    fontWeight: 700,
    color: '#d4a847',
    padding: '3px 8px',
    border: '1px solid rgba(212,168,71,0.6)',
    borderRadius: 4,
  },
  stepCount: {
    fontSize: 13,
    fontFamily: 'ui-monospace, Menlo, monospace',
    opacity: 0.7,
  },
  progressTrack: {
    height: 3,
    background: 'rgba(255,255,255,0.08)',
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 16,
  },
  progressFill: {
    height: '100%',
    background: 'linear-gradient(90deg, #a87b2c 0%, #d4a847 100%)',
    transition: 'width 220ms ease',
  },
  prompt: {
    fontSize: 15,
    lineHeight: 1.4,
    marginBottom: 14,
    color: 'rgba(245,242,232,0.85)',
  },
  promptEm: {
    color: '#f5f2e8',
    fontWeight: 700,
    fontSize: 17,
  },
  inputRow: {
    display: 'flex',
    gap: 8,
    marginBottom: 14,
  },
  input: {
    flex: 1,
    padding: '12px 14px',
    fontSize: 20,
    fontWeight: 700,
    textAlign: 'center',
    background: 'rgba(0,0,0,0.5)',
    border: '1px solid rgba(212,168,71,0.4)',
    borderRadius: 8,
    color: '#f5f2e8',
    fontFamily: 'ui-monospace, Menlo, monospace',
    outline: 'none',
  },
  inputWarn: {
    borderColor: '#c47a3a',
    boxShadow: '0 0 0 2px rgba(196, 122, 58, 0.15)',
  },
  warning: {
    marginTop: -8,
    marginBottom: 12,
    padding: '6px 10px',
    fontSize: 11,
    lineHeight: 1.35,
    color: '#e8b88a',
    background: 'rgba(196, 122, 58, 0.12)',
    border: '1px solid rgba(196, 122, 58, 0.3)',
    borderRadius: 6,
  },
  submit: {
    padding: '0 18px',
    fontSize: 13,
    letterSpacing: 2,
    fontWeight: 700,
    color: '#0a0a12',
    background: 'linear-gradient(180deg, #d4a847 0%, #a87b2c 100%)',
    border: 'none',
    borderRadius: 8,
    cursor: 'pointer',
    textTransform: 'uppercase',
  },
  entriesRow: {
    display: 'flex',
    gap: 4,
    justifyContent: 'center',
    marginBottom: 12,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    background: 'rgba(255,255,255,0.1)',
    transition: 'all 180ms ease',
  },
  dotDone: { background: '#d4a847' },
  dotActive: { background: '#f5f2e8', boxShadow: '0 0 8px rgba(245,242,232,0.5)' },
  cancel: {
    width: '100%',
    padding: '8px 0',
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: 'rgba(245,242,232,0.5)',
    background: 'transparent',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: 6,
    cursor: 'pointer',
  },
  foot: {
    marginTop: 12,
    fontSize: 10,
    lineHeight: 1.5,
    color: 'rgba(245,242,232,0.35)',
    textAlign: 'center',
  },
}
