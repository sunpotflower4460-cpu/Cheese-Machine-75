import type { ObservationHomeCheck } from '../../types/observation'

/** Result of the caution check in plain words */
export function HomeCheckChips({ homeCheck }: { homeCheck: ObservationHomeCheck }) {
  const chips = [
    homeCheck.cautionUp && { label: 'Extra caution', color: 'bg-red-900/40 text-red-300 border-red-800/40' },
    homeCheck.softenClaim && { label: 'No strong claim', color: 'bg-amber-900/40 text-amber-300 border-amber-800/40' },
    homeCheck.holdAsInteresting && { label: 'Hold as interesting', color: 'bg-blue-900/40 text-blue-300 border-blue-800/40' },
    homeCheck.keepAsStrongCandidate && { label: 'Priority for recheck', color: 'bg-violet-900/40 text-violet-300 border-violet-800/40' },
  ].filter((chip) => chip !== false)

  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map(({ label, color }) => (
        <span key={label} className={`text-xs border px-2 py-0.5 rounded ${color}`}>{label}</span>
      ))}
    </div>
  )
}
