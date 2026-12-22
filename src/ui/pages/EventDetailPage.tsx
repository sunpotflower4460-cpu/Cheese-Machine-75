import { useMemo, useState } from 'react'
import type { Route } from '../../App'
import type { ObservationCrystal, ObservationSession, UserReview } from '../../types/observation'
import { NavBar } from '../components/NavBar'
import { GuidePanel } from '../components/GuidePanel'
import { OverlayCanvas } from '../components/OverlayCanvas'
import { RevisionTimeline } from '../components/RevisionTimeline'
import { ConfidenceBadge } from '../components/ConfidenceBadge'
import { buildOverlayHypothesis } from '../../core/simulation/buildOverlayHypothesis'
import { Layers, ChevronLeft, Tag, Cpu, AlertTriangle, Upload, Camera } from 'lucide-react'
import { MeasuredSourceBadge } from '../components/MeasuredSourceBadge'
import { AnalysisProvenanceCard } from '../components/AnalysisProvenanceCard'
import { classifyMorphology } from '../../core/morphology/classifyMorphology'
import { findSimilarCrystals, latestReview, summarizeSimilar, vectorFromCrystal } from '../../core/memory/similarCrystals'
import { needsRecheck, REVIEW_LABELS } from '../../core/revision/review'
import { FeatureGrid } from '../components/FeatureGrid'
import { HomeCheckChips } from '../components/HomeCheckChips'
import { QualityFlags } from '../components/QualityFlags'
import { ReviewForm } from '../components/ReviewForm'
import { SessionStats } from '../components/SessionStats'
import { SimilarCrystalsCard } from '../components/SimilarCrystalsCard'

type EventDetailPageProps = {
  crystal: ObservationCrystal | null
  crystals: ObservationCrystal[]
  sessions: ObservationSession[]
  onReview: (crystalId: string, review: UserReview) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onOpenStudio: (id: string) => void
  navigate: (to: Route) => void
  navigateToEvent: (id: string) => void
}

/** Crystal detail tabs aligned to the 4 observation layers */
type Tab = 'raw' | 'measured' | 'inferred' | 'revised'

export function EventDetailPage({
  crystal, crystals, sessions, onReview, onDelete, onOpenStudio, navigate, navigateToEvent,
}: EventDetailPageProps) {
  const [tab, setTab] = useState<Tab>('raw')
  const [showOverlay, setShowOverlay] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  // Recomputed on every visit: the archive and its reviews keep growing after this event was saved.
  const similar = useMemo(
    () => (crystal ? findSimilarCrystals(vectorFromCrystal(crystal), crystals, { excludeId: crystal.id }) : []),
    [crystal, crystals],
  )

  if (!crystal) {
    return (
      <div className="min-h-screen bg-slate-950 text-white">
        <NavBar navigate={navigate} current="/archive" />
        <div className="max-w-2xl mx-auto px-4 py-10 text-center">
          <p className="text-slate-400">Event not found.</p>
          <button onClick={() => navigate('/archive')} className="mt-4 text-slate-300 hover:text-white text-sm">
            ← Back to Archive
          </button>
        </div>
      </div>
    )
  }

  const overlays = buildOverlayHypothesis(crystal.features, crystal.pipelineResult.input.thresholdSignal)
  const sv = crystal.pipelineResult.stateVector
  const sourceLabel = crystal.sourceType ?? 'sample'
  const isUploaded = sourceLabel === 'uploaded-image'
  const isCamera = sourceLabel === 'camera'
  // Use saved morphologyCandidate if available; otherwise classify on the fly
  const morphologyCandidate = crystal.morphologyCandidate ?? classifyMorphology({ features: crystal.features })
  const qualityAssessment = crystal.pipelineResult.qualityAssessment ?? { flags: [], notes: [] }
  const review = latestReview(crystal)
  const recheck = needsRecheck(crystal)
  const { input } = crystal.pipelineResult
  const session = sessions.find((x) => x.id === crystal.observationSessionId)
  const similarContext = summarizeSimilar(similar)

  const handleDelete = async () => {
    if (!window.confirm('Delete this crystal from this device? This cannot be undone.')) return
    try {
      await onDelete(crystal.id)
      navigate('/archive')
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : String(error))
    }
  }

  const TABS: Array<{ id: Tab; label: string; layerNote: string }> = [
    { id: 'raw', label: 'Raw', layerNote: 'The source image and how it was captured, unmodified' },
    { id: 'measured', label: 'Measured', layerNote: 'Directly measured from raw input: extracted features and measurement quality (M2–M3)' },
    { id: 'inferred', label: 'Inferred', layerNote: 'Pipeline conclusions from measured data: nodes, bindings, patterns, state vector, caution check, guide bundle, overlay hypotheses (M4–M10)' },
    { id: 'revised', label: 'Revised', layerNote: 'Added later: your reviews, revision history, and similar events. Nothing here changes the other layers.' },
  ]

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <NavBar navigate={navigate} current="/archive" />

      <div className="max-w-2xl mx-auto px-4 py-6">
        {/* Back */}
        <button
          onClick={() => navigate('/archive')}
          className="flex items-center gap-1 text-slate-400 hover:text-white text-sm mb-4 transition-colors"
        >
          <ChevronLeft size={14} />
          Back to Archive
        </button>

        {/* Header */}
        <div className="flex items-start justify-between mb-4">
          <div>
            <h1 className="text-lg font-bold text-white">
              {morphologyCandidate.label}
            </h1>
            <p className="text-slate-400 text-xs font-mono mt-0.5">{crystal.id}</p>
          </div>
          <div className="flex gap-2">
            {!qualityAssessment.flags.includes('no-candidate') && <ConfidenceBadge value={sv.confidence} label="confidence" size="md" />}
          </div>
        </div>

        {/* Tags */}
        <div className="flex flex-wrap gap-1 mb-4">
          {crystal.tags.map((tag) => (
            <span key={tag} className="flex items-center gap-1 bg-slate-800 border border-slate-700 text-slate-300 text-xs px-2 py-0.5 rounded">
              <Tag size={10} />
              {tag}
            </span>
          ))}
        </div>

        {/* Image + overlay (quick view above tabs) */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-4 mb-6">
          <div className="shrink-0">
            <OverlayCanvas
              key={crystal.id}
              rawImageUri={crystal.rawImageUri}
              hypotheses={overlays}
              thresholdSignal={crystal.pipelineResult.input.thresholdSignal}
              showOverlay={showOverlay}
              width={220}
              height={220}
            />
            <button
              onClick={() => setShowOverlay((v) => !v)}
              className={`mt-2 flex items-center gap-1.5 text-xs px-3 py-1.5 rounded transition-colors w-full justify-center ${
                showOverlay ? 'bg-slate-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              <Layers size={12} />
              {showOverlay ? 'Hide overlay layers' : 'Show overlay layers'}
            </button>
          </div>
          <div className="flex-1 space-y-2">
            {/* Measured source badge — always visible so users can immediately see provenance */}
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3 text-xs">
              <div className="flex justify-between mb-1">
                <span className="text-slate-400 uppercase tracking-wide">M2 Source</span>
              </div>
              <MeasuredSourceBadge source={crystal.measuredSource} showDescription />
            </div>
            {/* Recheck status badge */}
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3 text-xs">
              <div className="flex justify-between mb-1">
                <span className="text-slate-400 uppercase tracking-wide">Recheck</span>
                <span className={recheck ? 'text-amber-300' : 'text-slate-300'}>
                  {recheck ? 'Needed' : 'Not pending'}
                </span>
              </div>
              <p className="text-slate-400 text-xs">
                {review ? `Latest review: ${REVIEW_LABELS[review.label].label}` : 'Not reviewed yet.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <button onClick={() => onOpenStudio(crystal.id)} className="rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 text-slate-200">Open in Studio</button>
              <button onClick={handleDelete} className="rounded bg-slate-800 hover:bg-red-900/50 border border-slate-700 px-3 py-1.5 text-red-300">Delete</button>
            </div>
            {deleteError && <p role="alert" className="text-red-300 text-xs">Not deleted: {deleteError}</p>}
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mb-1 border-b border-slate-800">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-2 text-sm transition-colors ${
                tab === id
                  ? 'text-white border-b-2 border-green-400'
                  : 'text-slate-400 hover:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {/* Layer note: shows which mapping stage output is being viewed */}
        <p className="text-slate-400 text-xs mb-4">
          {TABS.find((t) => t.id === tab)?.layerNote}
        </p>

        {/* Tab content */}

        {/* RAW: source image and capture context */}
        {tab === 'raw' && (
          <div className="space-y-4">
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <div className="flex items-center justify-between mb-3">
                <p className="text-slate-400 text-xs uppercase tracking-wide">Source image</p>
                <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded border bg-slate-700 text-slate-300 border-slate-600">
                  {isUploaded && <Upload size={11} />}
                  {isCamera && <Camera size={11} />}
                  {sourceLabel}
                </span>
              </div>
              {crystal.rawImageUri
                ? <img src={crystal.rawImageUri} alt="Unmodified source" className="w-full rounded bg-black" style={{ imageRendering: 'pixelated' }} />
                : <p className="text-slate-400 text-xs">No image is stored with this event.</p>}
              <p className="mt-2 text-slate-400 text-xs">
                {isUploaded ? 'Your uploaded file, stored unchanged.'
                  : isCamera ? 'The frame as the browser delivered it, stored without loss.'
                    : 'Hand-drawn example image, not a sensor capture.'}
              </p>
            </div>
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-slate-400 text-xs uppercase tracking-wide mb-2">Capture Context</p>
              <dl className="space-y-1 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Event ID</dt>
                  <dd className="text-slate-300 font-mono text-right break-all">{crystal.pipelineResult.input.eventId}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Source</dt>
                  <dd className="text-slate-300 font-mono text-right break-all">{sourceLabel}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Device</dt>
                  <dd className="text-slate-300 font-mono text-right break-all">{crystal.pipelineResult.input.context.deviceId}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Session</dt>
                  <dd className="text-slate-300 font-mono text-right break-all">{crystal.pipelineResult.input.context.sessionId}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Timestamp</dt>
                  <dd className="text-slate-300 font-mono text-right break-all">{crystal.pipelineResult.input.context.timestamp}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Exposure</dt>
                  <dd className="text-slate-300 font-mono text-right break-all">{input.context.exposureMs > 0 ? `${input.context.exposureMs} ms` : 'not reported by the camera'}</dd>
                </div>
                {crystal.pipelineResult.input.notes && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-400">Notes</dt>
                    <dd className="text-slate-300">{crystal.pipelineResult.input.notes}</dd>
                  </div>
                )}
              </dl>
            </div>
            {session ? (
              <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
                <p className="text-slate-400 text-xs uppercase tracking-wide mb-1">Observation session</p>
                <p className="text-slate-400 text-xs mb-2">
                  {new Date(session.startedAt).toLocaleString()} · {session.targetFps} samples per second · {session.status}
                </p>
                <SessionStats session={session} />
              </div>
            ) : crystal.observationSessionId && (
              <p className="text-slate-400 text-xs">The record of the session this came from is not on this device.</p>
            )}
          </div>
        )}

        {/* MEASURED: extracted features only (M2 output — what is directly measured from raw input) */}
        {tab === 'measured' && (
          <div className="space-y-4">
            {/* Measured source badge — always shown so the user knows the measurement provenance */}
            <div className="flex items-start gap-2">
              <MeasuredSourceBadge source={crystal.measuredSource} showDescription />
            </div>

            {/* Analysis Provenance card */}
            <AnalysisProvenanceCard provenance={crystal.analysisProvenance} />

            {/* Data quality flags */}
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-slate-400 text-xs uppercase tracking-wide mb-2 flex items-center gap-1">
                <AlertTriangle size={11} className="text-amber-400" /> Data Quality Flags
              </p>

              <QualityFlags flags={qualityAssessment.flags} />
              {qualityAssessment.notes.length > 0 ? (
                <ul className="space-y-0.5">
                  {qualityAssessment.notes.map((note, i) => (
                    <li key={i} className="text-slate-400 text-xs">• {note}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-400 text-xs">No quality notes recorded.</p>
              )}
            </div>

            {input.temporal && (
              <div className="bg-slate-800 border border-slate-700 rounded-lg p-3 text-xs">
                <p className="text-slate-400 uppercase tracking-wide mb-2">Compared with the previous frame</p>
                <dl className="space-y-1">
                  {([
                    ['Signal absent before', `${Math.round(input.temporal.transientScore * 100)}%`],
                    ['Mean brightness there', `${input.temporal.previousMean} → ${input.temporal.currentMean}`],
                    ['Time between frames', `${input.temporal.frameGapMs} ms`],
                    ['Rest of the frame that changed', `${(input.temporal.globalChangeRatio * 100).toFixed(3)}%`],
                    ['Further flashes at this place', String(input.temporal.recurrenceCount)],
                  ] as Array<[string, string]>).map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3">
                      <dt className="text-slate-400">{label}</dt><dd className="text-slate-200 font-mono">{value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="text-slate-400 mt-2">Derived from two frames. The stored raw image is the current frame only.</p>
              </div>
            )}

            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-slate-400 text-xs uppercase tracking-wide mb-3">Features</p>
              <FeatureGrid features={crystal.features} input={input} />
            </div>

            <div className="bg-slate-900/60 border border-slate-700 rounded-md p-2">
              <p className="text-slate-400 text-[11px]">
                Nodes, bindings, patterns, state vector, and caution check are in the <span className="text-slate-300">Inferred</span> tab — they are conclusions constructed by the pipeline, not direct measurements.
              </p>
            </div>
          </div>
        )}

        {/* INFERRED: activated nodes, bindings, patterns, state vector, caution check, guide bundle, overlay hypotheses (M4–M10) */}
        {tab === 'inferred' && (
          <div className="space-y-4">
            {/* Activated nodes */}
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <div className="flex items-center justify-between mb-2">
                <p className="text-slate-400 text-xs uppercase tracking-wide flex items-center gap-1">
                  <Cpu size={11} /> Activated Observation Nodes <span className="text-slate-400 text-[11px] ml-1">[M4]</span>
                </p>
                <p className="text-slate-400 text-[11px]">Feature → Node (Inferred)</p>
              </div>
              <div className="space-y-2">
                {crystal.pipelineResult.activatedNodes.map((n) => (
                  <div key={n.id} className="bg-slate-900/60 border border-slate-700 rounded-md p-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-200 text-xs font-mono">{n.label.replace(/_/g, ' ')}</span>
                      <span className="text-xs text-slate-400 font-mono">{n.category} {(n.value * 100).toFixed(0)}%</span>
                    </div>
                    <p className="text-slate-400 text-[11px] mt-1">Because: {n.reasons.join('; ')}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* State vector (M6) */}
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-slate-400 text-xs uppercase tracking-wide mb-2">
                State Vector <span className="text-slate-400 text-[11px]">[M6 — Inferred]</span>
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {(Object.entries(sv) as [string, number][]).map(([k, v]) => (
                  <div key={k} className="flex justify-between">
                    <span className="text-slate-400">{k}</span>
                    <span className="text-slate-300 font-mono">{v.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Morphology Candidate — Inferred */}
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-slate-400 text-xs uppercase tracking-wide mb-2 flex items-center gap-1">
                Morphology Candidate <span className="text-slate-400 text-[11px] ml-1">[Inferred]</span>
              </p>
              <div className="flex items-center justify-between mb-2">
                <span className="text-white text-sm font-semibold">{morphologyCandidate.label}</span>
                <span className="text-slate-300 font-mono text-xs">{(morphologyCandidate.confidence * 100).toFixed(0)}%</span>
              </div>
              <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden mb-2">
                <div className="h-full bg-violet-500 rounded-full" style={{ width: `${Math.round(morphologyCandidate.confidence * 100)}%` }} />
              </div>
              <div className="space-y-0.5 mb-2">
                {morphologyCandidate.reasons.map((r, i) => (
                  <p key={i} className="text-slate-400 text-xs">· {r}</p>
                ))}
              </div>
              <div className="bg-amber-900/20 border border-amber-800/30 rounded p-2 space-y-1">
                {morphologyCandidate.cautionNotes.map((n, i) => (
                  <p key={i} className="text-amber-300 text-xs">{n}</p>
                ))}
              </div>
            </div>

            <GuidePanel guide={crystal.guideBundle} />
            {crystal.pipelineResult.liftedPatterns.length > 0 && (
              <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
                <p className="text-slate-400 text-xs uppercase tracking-wide mb-2">Lifted Patterns <span className="text-slate-400 text-[11px]">[M4 — Inferred]</span></p>
                {crystal.pipelineResult.liftedPatterns.map((p) => (
                  <div key={p.id} className="mb-2">
                    <div className="flex items-center justify-between">
                      <span className="text-white text-sm font-medium">{p.label}</span>
                      <span className="text-slate-400 text-xs font-mono">{(p.score * 100).toFixed(0)}%</span>
                    </div>
                    <p className="text-slate-400 text-xs mt-0.5">{p.matchedNodes.join(', ')}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Home check result (M8) */}
            <div className="bg-slate-800 border border-amber-800/40 rounded-lg p-3">
              <p className="text-slate-400 text-xs uppercase tracking-wide mb-2 flex items-center gap-1">
                <AlertTriangle size={11} className="text-amber-400" /> Caution Check <span className="text-slate-400 text-[11px] ml-1">[M8 — Inferred]</span>
              </p>
              <div className="mb-2"><HomeCheckChips homeCheck={crystal.homeCheck} /></div>
              <ul className="space-y-0.5">
                {crystal.homeCheck.reasons.map((r, i) => (
                  <li key={i} className="text-slate-400 text-xs">• {r}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* REVISED: revision timeline, similar events, memory links */}
        {tab === 'revised' && (
          <div className="space-y-4">
            <ReviewForm onSubmit={(value) => onReview(crystal.id, value)} />
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-slate-400 text-xs uppercase tracking-wide mb-3">History</p>
              <RevisionTimeline entries={crystal.revisionHistory} />
            </div>
            <SimilarCrystalsCard matches={similar} context={similarContext} onOpen={navigateToEvent} />
          </div>
        )}
      </div>
    </div>
  )
}
