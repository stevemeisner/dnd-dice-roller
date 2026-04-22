export type ShapeKind = 'd4' | 'd6' | 'd8' | 'd10' | 'd12' | 'd20' | 'd100'

type Props = {
  value: ShapeKind
  onChange: (kind: ShapeKind) => void
  disabled?: boolean
}

const ORDER: ShapeKind[] = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100']

export function DicePicker({ value, onChange, disabled }: Props) {
  return (
    <div style={styles.wrap}>
      {ORDER.map((kind) => {
        const active = kind === value
        return (
          <button
            key={kind}
            style={{
              ...styles.chip,
              ...(active ? styles.chipActive : null),
              ...(disabled ? styles.chipDisabled : null),
            }}
            onClick={() => onChange(kind)}
            disabled={disabled || active}
            aria-pressed={active}
            title={active ? `${kind.toUpperCase()} (current)` : `Switch to ${kind.toUpperCase()}`}
          >
            {kind}
          </button>
        )
      })}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    position: 'absolute',
    top: 20,
    left: '50%',
    transform: 'translateX(-50%)',
    display: 'flex',
    gap: 4,
    padding: 4,
    background: 'rgba(12, 10, 20, 0.78)',
    backdropFilter: 'blur(14px)',
    WebkitBackdropFilter: 'blur(14px)',
    border: '1px solid rgba(184, 134, 43, 0.25)',
    borderRadius: 12,
    boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
    zIndex: 10,
  },
  chip: {
    minWidth: 46,
    padding: '8px 10px',
    fontSize: 12,
    letterSpacing: 2,
    fontWeight: 700,
    textTransform: 'uppercase',
    color: 'rgba(245, 242, 232, 0.55)',
    background: 'transparent',
    border: 'none',
    borderRadius: 8,
    cursor: 'pointer',
    transition: 'background 140ms ease, color 140ms ease',
    fontVariantNumeric: 'tabular-nums',
  },
  chipActive: {
    background: 'linear-gradient(180deg, rgba(212,168,71,0.18) 0%, rgba(212,168,71,0.05) 100%)',
    color: '#d4a847',
    cursor: 'default',
    boxShadow: 'inset 0 0 0 1px rgba(212,168,71,0.35)',
  },
  chipDisabled: {
    opacity: 0.35,
    cursor: 'default',
  },
}
