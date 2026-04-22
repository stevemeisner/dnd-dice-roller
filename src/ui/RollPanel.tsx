import { useState } from 'react'

export type HistoryEntry = { number: number; faceIndex: number; at: number; kind?: string }

type Props = {
  title: string                         // e.g. "D20" or "D6"
  status: 'idle' | 'rolling' | 'settled'
  current: number | null
  currentFaceIndex: number | null
  history: HistoryEntry[]
  critValue: number | null              // e.g. 20 for d20, null for others
  fumbleValue: number | null            // e.g. 1 for d20, null for others
  formatValue?: (n: number) => string   // custom render (d100 shows "00", "10", etc.)
  onRoll: () => void
  onRelabel?: (n: number) => void       // undefined = hide relabel button
  onStartCalibration?: () => void       // undefined = hide calibrate button
}

export function RollPanel({
  title,
  status,
  current,
  currentFaceIndex,
  history,
  critValue,
  fumbleValue,
  formatValue = (n) => String(n),
  onRoll,
  onRelabel,
  onStartCalibration,
}: Props) {
  const [relabelOpen, setRelabelOpen] = useState(false)
  const [relabelInput, setRelabelInput] = useState('')

  const isCrit = critValue != null && current === critValue
  const isFumble = fumbleValue != null && current === fumbleValue
  const rolling = status === 'rolling'
  const canCalibrate = !!onStartCalibration
  const canRelabel = !!onRelabel

  const count = history.length
  const sum = history.reduce((a, b) => a + b.number, 0)
  const avg = count ? (sum / count).toFixed(1) : '—'

  const submitRelabel = () => {
    if (!onRelabel) return
    const n = parseInt(relabelInput, 10)
    if (Number.isFinite(n) && n >= 1 && n <= 20) {
      onRelabel(n)
      setRelabelOpen(false)
      setRelabelInput('')
    }
  }

  return (
    <div style={styles.wrap}>
      <div style={styles.headerRow}>
        <h1 style={styles.title}>{title}</h1>
        <div style={styles.stats}>
          <span>rolls <b>{count}</b></span>
          <span>avg <b>{avg}</b></span>
        </div>
      </div>

      <div style={{ ...styles.result, ...(isCrit ? styles.crit : isFumble ? styles.fumble : null) }}>
        {rolling ? (
          <div style={styles.resultNumber}>…</div>
        ) : current == null ? (
          <div style={styles.resultSubtle}>ready</div>
        ) : (
          <>
            <div style={styles.resultNumber}>{formatValue(current)}</div>
            {isCrit && <div style={styles.flair}>NATURAL {critValue}</div>}
            {isFumble && <div style={styles.flair}>CRITICAL MISS</div>}
          </>
        )}
      </div>

      <button
        style={{ ...styles.rollBtn, ...(rolling ? styles.rollBtnDisabled : null) }}
        onClick={onRoll}
        disabled={rolling}
      >
        {rolling ? 'rolling…' : 'ROLL'}
      </button>

      {(canCalibrate || canRelabel) && (
      <div style={styles.calibSection}>
        {!relabelOpen ? (
          <div style={styles.calibButtons}>
            {canRelabel && (
              <button
                style={styles.calibToggle}
                onClick={() => setRelabelOpen(true)}
                disabled={rolling || current == null}
                title="Fix just the currently showing face."
              >
                wrong? relabel one
              </button>
            )}
            {canRelabel && canCalibrate && <span style={styles.calibSep}>·</span>}
            {canCalibrate && (
              <button
                style={styles.calibToggle}
                onClick={onStartCalibration}
                disabled={rolling}
                title="Step through all faces in order and teach the app the full mapping."
              >
                calibrate all
              </button>
            )}
          </div>
        ) : (
          <div style={styles.calibRow}>
            <span style={styles.calibLabel}>
              face #{currentFaceIndex} ={' '}
            </span>
            <input
              type="number"
              min={1}
              max={20}
              value={relabelInput}
              onChange={(e) => setRelabelInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submitRelabel()}
              autoFocus
              style={styles.calibInput}
            />
            <button style={styles.calibSave} onClick={submitRelabel}>save</button>
            <button style={styles.calibCancel} onClick={() => setRelabelOpen(false)}>×</button>
          </div>
        )}
      </div>
      )}

      <div style={styles.historyWrap}>
        <div style={styles.historyLabel}>recent</div>
        <div style={styles.historyRow}>
          {history.length === 0 && <span style={styles.historyEmpty}>no rolls yet</span>}
          {history.slice(0, 12).map((h, i) => {
            const hi = critValue != null && h.number === critValue
            const lo = fumbleValue != null && h.number === fumbleValue
            return (
              <span
                key={h.at}
                style={{
                  ...styles.chip,
                  ...(hi ? styles.chipCrit : lo ? styles.chipFumble : null),
                  opacity: 1 - i * 0.05,
                }}
              >
                {formatValue(h.number)}
              </span>
            )
          })}
        </div>
      </div>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    position: 'absolute',
    top: 20,
    left: 20,
    width: 290,
    padding: '18px 20px 20px',
    background: 'rgba(12, 10, 20, 0.78)',
    backdropFilter: 'blur(14px)',
    WebkitBackdropFilter: 'blur(14px)',
    border: '1px solid rgba(184, 134, 43, 0.25)',
    borderRadius: 14,
    boxShadow: '0 12px 40px rgba(0,0,0,0.5)',
    color: '#f5f2e8',
    userSelect: 'none',
    zIndex: 10,
  },
  headerRow: {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: {
    margin: 0,
    fontSize: 24,
    letterSpacing: 6,
    fontWeight: 700,
    color: '#d4a847',
  },
  stats: {
    display: 'flex',
    gap: 12,
    fontSize: 11,
    letterSpacing: 1,
    opacity: 0.7,
    textTransform: 'uppercase',
  },
  result: {
    height: 110,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: 10,
    background: 'rgba(0,0,0,0.35)',
    marginBottom: 12,
    transition: 'all 200ms ease',
  },
  resultNumber: {
    fontSize: 64,
    fontWeight: 800,
    lineHeight: 1,
    color: '#f5f2e8',
    letterSpacing: -2,
    fontVariantNumeric: 'tabular-nums',
  },
  resultSubtle: {
    fontSize: 14,
    letterSpacing: 3,
    textTransform: 'uppercase',
    opacity: 0.4,
  },
  crit: {
    borderColor: '#d4a847',
    background: 'linear-gradient(180deg, rgba(212,168,71,0.25) 0%, rgba(0,0,0,0.35) 100%)',
    boxShadow: '0 0 30px rgba(212, 168, 71, 0.35) inset',
  },
  fumble: {
    borderColor: '#8b2a2a',
    background: 'linear-gradient(180deg, rgba(139,42,42,0.25) 0%, rgba(0,0,0,0.35) 100%)',
  },
  flair: {
    marginTop: 6,
    fontSize: 11,
    letterSpacing: 4,
    fontWeight: 700,
    color: '#d4a847',
  },
  rollBtn: {
    width: '100%',
    padding: '14px 0',
    fontSize: 16,
    letterSpacing: 6,
    fontWeight: 700,
    color: '#0a0a12',
    background: 'linear-gradient(180deg, #d4a847 0%, #a87b2c 100%)',
    border: 'none',
    borderRadius: 10,
    cursor: 'pointer',
    textTransform: 'uppercase',
    transition: 'transform 80ms ease, box-shadow 80ms ease',
    boxShadow: '0 4px 14px rgba(212,168,71,0.3)',
  },
  rollBtnDisabled: {
    opacity: 0.5,
    cursor: 'default',
  },
  calibSection: {
    marginTop: 10,
    minHeight: 26,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  calibButtons: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  calibSep: {
    fontSize: 10,
    color: 'rgba(245,242,232,0.25)',
  },
  calibToggle: {
    fontSize: 10,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: 'rgba(245,242,232,0.5)',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    padding: '2px 4px',
  },
  calibRow: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 },
  calibLabel: { opacity: 0.7, fontFamily: 'ui-monospace, Menlo, monospace' },
  calibInput: {
    width: 52,
    padding: '3px 6px',
    fontSize: 13,
    background: 'rgba(0,0,0,0.4)',
    border: '1px solid rgba(212,168,71,0.4)',
    borderRadius: 4,
    color: '#f5f2e8',
    fontFamily: 'ui-monospace, Menlo, monospace',
  },
  calibSave: {
    fontSize: 10,
    letterSpacing: 1,
    padding: '3px 8px',
    background: '#d4a847',
    color: '#0a0a12',
    border: 'none',
    borderRadius: 4,
    cursor: 'pointer',
    fontWeight: 700,
  },
  calibCancel: {
    fontSize: 14,
    padding: '0 6px',
    background: 'transparent',
    color: 'rgba(245,242,232,0.5)',
    border: 'none',
    cursor: 'pointer',
  },
  historyWrap: { marginTop: 16 },
  historyLabel: {
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    opacity: 0.4,
    marginBottom: 6,
  },
  historyRow: { display: 'flex', flexWrap: 'wrap', gap: 5 },
  historyEmpty: { fontSize: 11, opacity: 0.4 },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 28,
    height: 26,
    padding: '0 6px',
    fontSize: 13,
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
    background: 'rgba(255,255,255,0.06)',
    borderRadius: 6,
    border: '1px solid rgba(255,255,255,0.08)',
  },
  chipCrit: {
    background: 'rgba(212,168,71,0.18)',
    borderColor: 'rgba(212,168,71,0.5)',
    color: '#d4a847',
  },
  chipFumble: {
    background: 'rgba(139,42,42,0.25)',
    borderColor: 'rgba(139,42,42,0.6)',
    color: '#e88',
  },
}
