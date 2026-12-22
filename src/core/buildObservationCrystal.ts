// Build an ObservationCrystal from pipeline results
// This is the main record unit of Cheese Machine 75
//
// 写像 M11: Raw + Measured + Inferred → ObservationCrystal
// このファイルは複数の観測層をひとつの記録単位（Crystal）に結晶化する責務を担う。
//
// Crystal が束ねる層:
//   Raw      ... rawImageUri, sourceType (元画像 URI・観測起点)
//   Measured ... features (EventFeatures) — M2 出力、Raw から直接抽出した特徴量のみ
//   Inferred ... pipelineResult (nodes/bindings/patterns/stateVector), guideBundle, homeCheck
//                — M4/M6/M8/M10 出力。測定値から pipeline が推定・構築したもの
//   Revised  ... revisionHistory, memoryLinks, recheckFlag — 事後改訂・再評価

import type {
  AnalysisProvenance,
  DetectionAlgorithmId,
  GuideBundle,
  MeasuredSource,
  MorphologyCandidate,
  ObservationCrystal,
  ObservationHomeCheck,
  ObservationInput,
  ObservationPipelineResult,
  SimilarContext,
} from '../types/observation'
import { deriveMeasuredSource } from './observation/measuredSource'
import { PIXEL_ANALYSIS_VERSION } from './measurement/analyzeFrame'
import { classifyMorphology } from './morphology/classifyMorphology'

const createId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `crystal_${crypto.randomUUID()}`
    : `crystal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

// ---------------------------------------------------------------------------
// Provenance helpers
// ---------------------------------------------------------------------------

function deriveAlgorithmId(source: MeasuredSource): DetectionAlgorithmId {
  switch (source) {
    case 'sample-authored':       return 'authored-v1'
    case 'placeholder-dimension': return 'placeholder-v1'
    case 'pixel-derived':         return 'pixel-threshold-v2'
    case 'calibrated-pixel':      return 'pixel-threshold-v2'
    case 'temporal-difference':   return 'temporal-diff-v1'
    case 'external-agent':        return 'external-agent-v1'
  }
}

function deriveRawInputKind(input: ObservationInput): AnalysisProvenance['rawInputKind'] {
  switch (input.sourceType) {
    case 'uploaded-image': return 'uploaded-image'
    case 'camera':         return input.observationSessionId ? 'camera-session' : 'camera-frame'
    default:               return 'sample'
  }
}

function deriveLimitations(source: MeasuredSource, input: ObservationInput): string[] {
  if (source === 'sample-authored') return ['Values authored for demo or testing purposes — not real sensor data.']
  if (source === 'external-agent') return ['Values supplied by an external agent — verify independently.']

  const limitations = source === 'temporal-difference'
    ? [
      'Only sampled frames were analysed; anything between samples was not seen.',
      'A difference between two frames shows that the light was brief, not what caused it.',
    ]
    : ['Single-frame analysis only: a static bright spot and a brief event look the same.']

  if (source === 'placeholder-dimension') {
    limitations.push('Measurement is a dimension-derived placeholder; no pixels were analysed.')
  } else {
    if (input.sourceType === 'camera') {
      limitations.push('Browser video is already processed (noise reduction, compression, auto exposure) before the app sees it.')
    }
    if (input.unmeasuredFeatures?.includes('rarityScore')) {
      limitations.push('Rarity was not measured: too few comparable observations are saved.')
    } else if (input.rarityBaselineCount) {
      limitations.push(`Rarity is relative to ${input.rarityBaselineCount} observations saved in this archive, not to a physical rate.`)
    }
    if (input.thresholdSignal?.foreground.truncated) {
      limitations.push('Only part of the bright pixels is stored for display; counts and geometry used all of them.')
    }
  }
  limitations.push('Morphology is a visual classification, not proof of origin.')
  return limitations
}

function deriveWarnings(source: MeasuredSource, input: ObservationInput): string[] {
  if (source === 'sample-authored' || source === 'external-agent') return []
  const warnings: string[] = []
  const status = input.calibration?.status ?? (source === 'calibrated-pixel' ? 'applied' : 'none')
  if (status !== 'applied') warnings.push(input.calibration?.reason ?? 'No dark calibration applied.')
  if (input.thresholdSignal?.extractionError) warnings.push(input.thresholdSignal.extractionError)
  return warnings
}

/**
 * Audit record of how the Measured values were produced.
 * Everything comes from what the input actually recorded; nothing is assumed from the source type alone.
 */
export function buildAnalysisProvenance(input: ObservationInput, createdAt = new Date().toISOString()): AnalysisProvenance {
  const source = input.measuredSource ?? deriveMeasuredSource(input.sourceType)
  return {
    measuredSource: source,
    algorithmId: input.algorithmId ?? deriveAlgorithmId(source),
    analysisVersion: input.analysisVersion ?? PIXEL_ANALYSIS_VERSION,
    createdAt,
    rawInputKind: deriveRawInputKind(input),
    calibrationId: input.calibration?.status === 'applied' || input.calibration?.status === 'stale'
      ? input.calibration.baselineId
      : undefined,
    calibrationStatus: input.calibration?.status ?? (source === 'calibrated-pixel' ? 'applied' : 'none'),
    limitations: deriveLimitations(source, input),
    warnings: deriveWarnings(source, input),
  }
}

// ---------------------------------------------------------------------------
// Crystal builder
// ---------------------------------------------------------------------------

/**
 * M11: Raw + Measured + Inferred → ObservationCrystal
 *
 * pipelineResult (Inferred: nodes/bindings/patterns/stateVector, M4/M6)、
 * guideBundle (Inferred: M10)、homeCheck (Inferred: M8)、
 * および類似 Crystal の文脈 (M7) を受け取り、ObservationCrystal を構築する。
 *
 * Measured 層は features (pipelineResult.input.features) のみ。
 * Crystal は「結晶化された観測記録」であり、保存後も revisionHistory と memoryLinks で改訂できる。
 */
export function buildObservationCrystal(
  pipelineResult: ObservationPipelineResult,
  guideBundle: GuideBundle,
  homeCheck: ObservationHomeCheck,
  similarContext?: SimilarContext,
): ObservationCrystal {
  const createdAt = new Date().toISOString()
  const { input } = pipelineResult
  const morphologyCandidate: MorphologyCandidate = classifyMorphology(input)

  return {
    id: createId(),
    createdAt,
    rawImageUri: input.rawImageUri ?? '',
    overlayImageUri: '',
    sourceType: input.sourceType ?? 'sample',
    features: input.features,
    measuredSource: input.measuredSource ?? deriveMeasuredSource(input.sourceType),
    analysisProvenance: buildAnalysisProvenance(input, createdAt),
    // The image is stored once, in the Raw layer above.
    pipelineResult: { ...pipelineResult, input: { ...input, rawImageUri: undefined } },
    guideBundle,
    homeCheck,
    morphologyCandidate,
    similarContext,
    observationSessionId: input.observationSessionId,
    revisionHistory: [],
    memoryLinks: similarContext?.crystalIds ?? [],
    recheckFlag: homeCheck.cautionUp || homeCheck.softenClaim,
    tags: deriveTags(pipelineResult),
  }
}

function deriveTags(result: ObservationPipelineResult): string[] {
  const tags: string[] = []
  const hasNode = (id: string) => result.activatedNodes.some((n) => n.id === id)

  if (hasNode('possible_particle_candidate')) tags.push('track-like-candidate')
  if (hasNode('likely_sensor_artifact')) tags.push('artifact-risk')
  if (result.qualityAssessment.flags.includes('no-candidate')) tags.push('no-candidate')
  if (hasNode('linear_trace')) tags.push('linear')
  if (hasNode('curved_track')) tags.push('curved')
  if (hasNode('unusual_event')) tags.push('unusual')
  if (hasNode('worth_recheck')) tags.push('recheck')
  if (hasNode('archive_worthy')) tags.push('notable')

  return tags
}
