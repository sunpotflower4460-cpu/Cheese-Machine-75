import { POSITIVE_QUALITY_FLAGS, QUALITY_FLAG_LABELS } from '../../core/observation/qualityFlagCatalog'
import type { DataQualityFlag } from '../../types/observation'

export function QualityFlags({ flags }: { flags: DataQualityFlag[] }) {
  const groups = [
    { title: 'Warnings', items: flags.filter((f) => !POSITIVE_QUALITY_FLAGS.has(f)), head: 'text-amber-300', chip: 'bg-amber-900/30 text-amber-200 border-amber-700/40' },
    { title: 'Supports the measurement, not a claim', items: flags.filter((f) => POSITIVE_QUALITY_FLAGS.has(f)), head: 'text-green-300', chip: 'bg-green-900/30 text-green-200 border-green-700/40' },
  ]
  return (
    <>
      {groups.filter((g) => g.items.length > 0).map((g) => (
        <div key={g.title} className="mb-2">
          <p className={`${g.head} text-[11px] mb-1`}>{g.title}</p>
          <div className="flex flex-wrap gap-1.5">
            {g.items.map((flag) => (
              <span key={flag} className={`text-xs border px-2 py-0.5 rounded ${g.chip}`}>{QUALITY_FLAG_LABELS[flag]}</span>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}
