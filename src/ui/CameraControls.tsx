type Props = {
  onReset: () => void
  onTopDown: () => void
  disabled?: boolean
}

export function CameraControls({ onReset, onTopDown, disabled }: Props) {
  return (
    <div style={styles.wrap}>
      <button
        style={{ ...styles.btn, ...(disabled ? styles.btnDisabled : null) }}
        onClick={onReset}
        disabled={disabled}
        title="Reset camera (R)"
        aria-label="Reset camera"
      >
        <ResetIcon />
      </button>
      <button
        style={{ ...styles.btn, ...(disabled ? styles.btnDisabled : null) }}
        onClick={onTopDown}
        disabled={disabled}
        title="Top-down view (T)"
        aria-label="Top-down view"
      >
        <TopDownIcon />
      </button>
    </div>
  )
}

function ResetIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <polyline points="3 4 3 10 9 10" />
    </svg>
  )
}

function TopDownIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 3 3 18 21 18 12 3" />
      <circle cx="12" cy="13.5" r="1.6" fill="currentColor" />
    </svg>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    position: 'absolute',
    bottom: 20,
    right: 20,
    display: 'flex',
    gap: 8,
    zIndex: 10,
  },
  btn: {
    width: 42,
    height: 42,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'rgba(12, 10, 20, 0.78)',
    backdropFilter: 'blur(14px)',
    WebkitBackdropFilter: 'blur(14px)',
    border: '1px solid rgba(184, 134, 43, 0.25)',
    borderRadius: 10,
    color: 'rgba(245, 242, 232, 0.75)',
    cursor: 'pointer',
    transition: 'color 120ms ease, border-color 120ms ease, background 120ms ease',
    boxShadow: '0 6px 18px rgba(0,0,0,0.35)',
  },
  btnDisabled: {
    opacity: 0.35,
    cursor: 'default',
  },
}
