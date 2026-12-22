type ConfidenceBadgeProps = {
  value: number   // 0–1
  label?: string
  size?: 'sm' | 'md'
}

/** Deliberately uncoloured: a green number would read as "confirmed", which no value here means. */
export function ConfidenceBadge({ value, label, size = 'sm' }: ConfidenceBadgeProps) {
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border bg-slate-800 text-slate-200 border-slate-600 font-mono ${size === 'md' ? 'text-sm' : 'text-xs'}`}>
      {label && <span className="text-slate-400">{label}</span>}
      <span>{Math.round(value * 100)}%</span>
    </span>
  )
}
