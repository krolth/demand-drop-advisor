export type StatusKind = 'ok' | 'degraded' | 'outage' | 'error'

const COLOR: Record<StatusKind, string> = { ok: 'var(--good)', degraded: 'var(--warning)', outage: 'var(--critical)', error: 'var(--critical)' }

/** Status is shown by shape AND label, never color alone: circle = ok, triangle = degraded, square = outage/error. */
export default function StatusBadge({ kind, label }: { kind: StatusKind; label: string }) {
  const c = COLOR[kind]
  return (
    <span className="status" style={{ color: kind === 'ok' ? 'var(--ink-3)' : c }}>
      <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden>
        {kind === 'ok' && <circle cx="5" cy="5" r="4" fill={c} />}
        {kind === 'degraded' && <path d="M5 1 9.3 9H.7z" fill={c} />}
        {(kind === 'outage' || kind === 'error') && <rect x="1" y="1" width="8" height="8" rx="1.5" fill={c} />}
      </svg>
      {label}
    </span>
  )
}
