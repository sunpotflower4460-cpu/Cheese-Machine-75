import type { SimilarityMatch } from '../../core/memory/similarCrystals'
import { REVIEW_LABELS } from '../../core/revision/review'
import type { SimilarContext } from '../../types/observation'

type Props = {
  matches: SimilarityMatch[]
  context: SimilarContext
  onOpen: (id: string) => void
}

/** Similar archived events with the reasoning behind each match. */
export function SimilarCrystalsCard({ matches, context, onOpen }: Props) {
  return (
    <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
      <p className="text-slate-400 text-xs uppercase tracking-wide mb-1">Similar events in this archive</p>
      <p className="text-slate-300 text-sm">{context.reason}</p>
      <p className="text-slate-500 text-xs mt-1 mb-2">Resemblance is context for caution and review. It is not evidence of origin.</p>
      <div className="space-y-2">
        {matches.map((match) => {
          const { crystal, latestReview: review } = match
          const isArtifact = review?.label === 'likely-artifact' || review?.label === 'bad-data'
          return (
            <details key={crystal.id} className="bg-slate-900/60 border border-slate-700 rounded-md">
              <summary className="cursor-pointer p-2.5 text-xs">
                <span className="text-slate-200 font-semibold">{Math.round(match.score * 100)}% similar</span>
                <span className="text-slate-400"> · {crystal.morphologyCandidate.label} · {new Date(crystal.createdAt).toLocaleString()}</span>
                <span className={`block mt-1 ${isArtifact ? 'text-red-300' : review ? 'text-blue-300' : 'text-slate-500'}`}>
                  {review ? `Reviewed: ${REVIEW_LABELS[review.label].label}` : 'Not reviewed yet'}
                </span>
                {match.keyMatches.length > 0 && <span className="block mt-1 text-slate-400">Closest in: {match.keyMatches.join(', ')}</span>}
              </summary>
              <div className="border-t border-slate-700 p-2.5 text-xs">
                <p className="text-slate-400 mb-2">
                  {match.sameDevice ? 'Same device' : 'Different device'} · {match.sameMeasuredSource ? 'same' : 'different'} measurement source · {match.sameMorphology ? 'same' : 'different'} morphology
                  {!match.sameAnalysisVersion && ' · measured by a different analysis version, so the values are not directly comparable'}
                </p>
                <table className="w-full">
                  <thead>
                    <tr className="text-slate-500 text-left">
                      <th className="font-normal">Dimension</th><th className="font-normal">This vs that</th>
                      <th className="font-normal text-right">Closeness</th><th className="font-normal text-right">Weight</th>
                    </tr>
                  </thead>
                  <tbody className="text-slate-300 font-mono">
                    {match.dimensions.map((d) => (
                      <tr key={d.key}>
                        <td>{d.key}</td><td>{d.detail}</td>
                        <td className="text-right">{Math.round(d.closeness * 100)}%</td><td className="text-right">{d.weight}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button onClick={() => onOpen(crystal.id)} className="mt-2 rounded bg-slate-700 hover:bg-slate-600 px-3 py-1.5 text-slate-100">
                  Open this event
                </button>
              </div>
            </details>
          )
        })}
      </div>
    </div>
  )
}
