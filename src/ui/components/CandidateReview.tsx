// Everything a person needs to decide whether to keep a candidate: the evidence first, then the inference.

import { useMemo, useState } from 'react'
import { ChevronRight, Layers, Save, Trash2 } from 'lucide-react'
import { buildAnalysisProvenance, buildObservationCrystal } from '../../core/buildObservationCrystal'
import { interpretObservation } from '../../core/interpretObservation'
import { classifyMorphology } from '../../core/morphology/classifyMorphology'
import { buildOverlayHypothesis } from '../../core/simulation/buildOverlayHypothesis'
import { candidateWording } from '../../core/wording/candidateWording'
import { deriveMeasuredSource } from '../../core/observation/measuredSource'
import type { ObservationCrystal, ObservationInput } from '../../types/observation'
import { AnalysisProvenanceCard } from './AnalysisProvenanceCard'
import { FeatureGrid } from './FeatureGrid'
import { GuidePanel } from './GuidePanel'
import { HomeCheckChips } from './HomeCheckChips'
import { MeasuredSourceBadge } from './MeasuredSourceBadge'
import { OverlayCanvas } from './OverlayCanvas'
import { QualityFlags } from './QualityFlags'
import { SimilarCrystalsCard } from './SimilarCrystalsCard'

type Props = {
  input: ObservationInput
  crystals: ObservationCrystal[]
  onSave: (crystal: ObservationCrystal) => Promise<void>
  onOpen: (id: string) => void
  /** Leave without saving, or move on after saving */
  onDone: () => void
  doneLabel: string
  discardLabel?: string
}

export function CandidateReview({ input, crystals, onSave, onOpen, onDone, doneLabel, discardLabel }: Props) {
  const [showOverlay, setShowOverlay] = useState(true)
  const [saveState, setSaveState] = useState<{ phase: 'open' | 'saving' | 'saved' | 'failed'; id?: string; error?: string }>({ phase: 'open' })
  // The archive as it was when the review opened: saving this candidate must not change its own interpretation.
  const [archive] = useState(crystals)

  const view = useMemo(() => {
    const interpretation = interpretObservation(input, archive)
    const measured = interpretation.result.input
    const source = measured.measuredSource ?? deriveMeasuredSource(measured.sourceType)
    return {
      ...interpretation,
      input: measured,
      source,
      provenance: buildAnalysisProvenance(measured, measured.context.timestamp),
      overlays: buildOverlayHypothesis(measured.features, measured.thresholdSignal),
      copy: candidateWording({
        morphology: classifyMorphology(measured).morphologyClass,
        qualityFlags: interpretation.result.qualityAssessment.flags,
        measuredSource: source,
        homeCheck: interpretation.homeCheck,
        calibrationStatus: measured.calibration?.status,
        artifactRisk: interpretation.result.stateVector.artifactRisk,
      }),
    }
  }, [input, archive])
  const { result, guide, homeCheck, similar, similarContext, provenance, overlays, copy, source } = view
  const sv = result.stateVector
  // With nothing found there is no event these numbers could describe.
  const noCandidate = result.qualityAssessment.flags.includes('no-candidate')

  const save = async () => {
    setSaveState({ phase: 'saving' })
    const crystal = buildObservationCrystal(result, guide, homeCheck, similarContext)
    try {
      await onSave(crystal)
      setSaveState({ phase: 'saved', id: crystal.id })
    } catch (error) {
      setSaveState({ phase: 'failed', error: error instanceof Error ? error.message : String(error) })
    }
  }

  const actions = (
    <div>
      <div className="flex flex-col sm:flex-row gap-2">
        {saveState.phase === 'saved' ? (
          <>
            <button onClick={() => onOpen(saveState.id!)} className="flex-1 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-sm font-medium px-4 py-3">
              Saved. Open details
            </button>
            <button onClick={onDone} className="flex items-center justify-center gap-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-sm font-medium px-4 py-3">
              {doneLabel}<ChevronRight size={14} />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={save}
              disabled={saveState.phase === 'saving'}
              className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-green-700 hover:bg-green-600 disabled:bg-slate-700 text-white text-sm font-medium px-4 py-3"
            >
              <Save size={16} />{saveState.phase === 'saving' ? 'Saving…' : 'Save as Observation Crystal'}
            </button>
            <button onClick={onDone} className="flex items-center justify-center gap-2 rounded-lg border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium px-4 py-3">
              {discardLabel ? <><Trash2 size={14} />{discardLabel}</> : <>{doneLabel}<ChevronRight size={14} /></>}
            </button>
          </>
        )}
      </div>
      {saveState.phase === 'failed' && (
        <p role="alert" className="mt-2 text-sm text-red-300">Not saved: {saveState.error}</p>
      )}
    </div>
  )

  return (
    <section aria-label="Candidate review" className="space-y-4">
      <div className="rounded-lg border border-slate-700 bg-slate-900 p-3">
        <h2 className="text-sm font-semibold text-white mb-1">Candidate review</h2>
        <p className="text-sm text-slate-200">{copy.summarySentence} {copy.cautionSentence}</p>
        <p className="mt-1 text-xs text-slate-400 break-words">
          {new Date(view.input.context.timestamp).toLocaleString()} · {view.input.context.deviceId}
        </p>
      </div>

      <div className="flex flex-col sm:flex-row items-start gap-4">
        <div className="w-full sm:w-[300px] shrink-0">
          <OverlayCanvas
            key={view.input.eventId}
            rawImageUri={view.input.rawImageUri}
            hypotheses={overlays}
            thresholdSignal={view.input.thresholdSignal}
            showOverlay={showOverlay}
            width={300}
            height={225}
          />
          <button onClick={() => setShowOverlay((v) => !v)} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs px-3 py-1.5">
            <Layers size={12} />{showOverlay ? 'Show raw image only' : 'Show overlay layers'}
          </button>
        </div>
        <div className="flex-1 w-full space-y-3">
          <MeasuredSourceBadge source={source} showDescription />
          <QualityFlags flags={result.qualityAssessment.flags} />
          <HomeCheckChips homeCheck={homeCheck} />
          {!noCandidate && <dl className="space-y-1.5 text-xs">
            {([
              ['Artifact risk', sv.artifactRisk],
              ['Track-like shape', sv.particleLikelihood],
              ['Confidence in this interpretation', sv.confidence],
            ] as Array<[string, number]>).map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">{label} <span className="text-slate-400">(inferred)</span></dt>
                <dd className="text-slate-200 font-mono">{Math.round(value * 100)}%</dd>
              </div>
            ))}
          </dl>}
        </div>
      </div>

      {actions}

      <GuidePanel guide={guide} />

      {similar.length > 0 && <SimilarCrystalsCard matches={similar} context={similarContext} onOpen={onOpen} />}

      <details className="bg-slate-800 border border-slate-700 rounded-lg p-3">
        <summary className="cursor-pointer text-slate-300 text-sm">Measurements and provenance</summary>
        <div className="mt-3 space-y-3">
          <FeatureGrid features={view.input.features} input={view.input} />
          <AnalysisProvenanceCard provenance={provenance} defaultExpanded />
          <ul className="space-y-1">
            {result.qualityAssessment.notes.map((note) => <li key={note} className="text-slate-300 text-xs">{note}</li>)}
          </ul>
        </div>
      </details>

      <details className="bg-slate-800 border border-slate-700 rounded-lg p-3">
        <summary className="cursor-pointer text-slate-300 text-sm">Text you can share</summary>
        <p className="mt-2 text-slate-200 text-sm select-all">{copy.publicShareText}</p>
      </details>
    </section>
  )
}
