import type { ObservationCrystal } from '../../types/observation'
import { latestReview } from '../../core/memory/similarCrystals'
import { needsRecheck, REVIEW_LABELS } from '../../core/revision/review'
import { AlertTriangle, Camera, Tag, Upload } from 'lucide-react'

type EventCardProps = {
  crystal: ObservationCrystal
  onClick?: () => void
}

export function EventCard({ crystal, onClick }: EventCardProps) {
  const noCandidate = (crystal.pipelineResult.qualityAssessment?.flags ?? []).includes('no-candidate')
  const sv = crystal.pipelineResult.stateVector
  const review = latestReview(crystal)
  const topPattern = crystal.pipelineResult.liftedPatterns[0]
  const date = new Date(crystal.createdAt).toLocaleString()
  const isUploaded = crystal.sourceType === 'uploaded-image'
  const isCamera = crystal.sourceType === 'camera'

  return (
    <button
      onClick={onClick}
      className="w-full text-left bg-slate-800 hover:bg-slate-700/60 border border-slate-700 hover:border-slate-500 rounded-lg p-4 transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-white font-medium text-sm truncate">
              {crystal.morphologyCandidate.label}
            </span>
            {needsRecheck(crystal) && (
              <AlertTriangle size={13} className="text-amber-400 shrink-0" aria-label="Needs recheck" />
            )}
            {isUploaded && (
              <span className="flex items-center gap-0.5 bg-blue-900/40 text-blue-300 border border-blue-700/40 text-[11px] px-1.5 py-0.5 rounded shrink-0">
                <Upload size={9} />
                uploaded
              </span>
            )}
            {isCamera && (
              <span className="flex items-center gap-0.5 bg-amber-900/40 text-amber-200 border border-amber-800/40 text-[11px] px-1.5 py-0.5 rounded shrink-0">
                <Camera size={9} />
                camera
              </span>
            )}
          </div>
          {topPattern && (
            <p className="text-slate-400 text-xs mb-2">{topPattern.label}</p>
          )}
          <div className="flex flex-wrap gap-1 mb-2">
            {crystal.tags.map((tag) => (
              <span key={tag} className="flex items-center gap-0.5 bg-slate-700 text-slate-300 text-xs px-1.5 py-0.5 rounded">
                <Tag size={9} />
                {tag}
              </span>
            ))}
          </div>
          <p className="text-slate-400 text-xs">{date}{review && ` · Reviewed: ${REVIEW_LABELS[review.label].label}`}</p>
        </div>
        {!noCandidate && <div className="shrink-0 flex flex-col items-end gap-1">
          <span className="text-slate-400 text-xs">artifact risk <span className="font-mono text-slate-200">{Math.round(sv.artifactRisk * 100)}%</span></span>
          <span className="text-slate-400 text-xs">confidence <span className="font-mono text-slate-200">{Math.round(sv.confidence * 100)}%</span></span>
        </div>}
      </div>
    </button>
  )
}
