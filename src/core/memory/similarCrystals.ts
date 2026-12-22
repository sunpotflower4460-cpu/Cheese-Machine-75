// Similar Crystal search: transparent weighted distance over the local archive.
//
// Every dimension that contributes is returned with its values, so a match can be audited.
// Similarity is context for caution and review. It never strengthens a claim.

import type {
  DataQualityFlag, EventFeatures, MeasuredSource, MorphologyClass, ObservationCrystal,
  ObservationInput, ObservationPipelineResult, ObservationStateVector, ReviewLabel,
  SimilarContext, UserReview,
} from '../../types/observation'
import { classifyMorphology } from '../morphology/classifyMorphology'
import { deriveMeasuredSource, isRealMeasuredSource } from '../observation/measuredSource'

export const DEFAULT_TOP_K = 5
/** Below this score two events are not called similar at all. */
export const MIN_SIMILARITY = 0.7
/** A difference of this size on a 0–1 dimension counts as "nothing in common". */
const FULL_DIFFERENCE = 0.5
/** Ceiling when the two were measured by different algorithms: their numbers are not on the same scale. */
const CROSS_VERSION_CAP = 0.6

type Dimension = keyof EventFeatures | 'artifactRisk' | 'morphology' | 'qualityFlags'

const FEATURE_WEIGHTS: Partial<Record<keyof EventFeatures, number>> = {
  length: 2,
  width: 1.5,
  linearity: 1.5,
  curvature: 1,
  brightness: 1,
  clusterScore: 1,
  scatterScore: 0.5,
  noiseScore: 1,
}
const ARTIFACT_RISK_WEIGHT = 1
const MORPHOLOGY_WEIGHT = 2
const QUALITY_WEIGHT = 1

/** Flags that only describe how the frame was taken, not what is in it */
const CONTEXT_ONLY_FLAGS: DataQualityFlag[] = ['baseline-missing', 'calibrated-session', 'calibration-stale']

export type CrystalSimilarityVector = {
  features: EventFeatures
  unmeasured: Array<keyof EventFeatures>
  stateVector: ObservationStateVector
  morphology: MorphologyClass
  qualityFlags: DataQualityFlag[]
  measuredSource: MeasuredSource
  analysisVersion: string
  deviceId: string
}

export type SimilarityMatch = {
  crystal: ObservationCrystal
  score: number
  dimensions: Array<{ key: Dimension; closeness: number; weight: number; detail: string }>
  /** The dimensions that agree most, strongest first */
  keyMatches: string[]
  sameDevice: boolean
  sameMeasuredSource: boolean
  sameMorphology: boolean
  sameAnalysisVersion: boolean
  latestReview?: UserReview
}

export function latestReview(crystal: ObservationCrystal): UserReview | undefined {
  for (let i = crystal.revisionHistory.length - 1; i >= 0; i -= 1) {
    const review = crystal.revisionHistory[i].review
    if (review) return review
  }
  return undefined
}

function deviceKey(input: ObservationInput): string {
  return input.calibration?.deviceProfileId ?? input.context.deviceId
}

export function vectorFromResult(result: ObservationPipelineResult): CrystalSimilarityVector {
  const { input } = result
  return {
    features: input.features,
    unmeasured: input.unmeasuredFeatures ?? [],
    stateVector: result.stateVector,
    morphology: classifyMorphology(input).morphologyClass,
    qualityFlags: result.qualityAssessment?.flags ?? [],
    measuredSource: input.measuredSource ?? deriveMeasuredSource(input.sourceType),
    analysisVersion: input.analysisVersion ?? 'legacy',
    deviceId: deviceKey(input),
  }
}

export function vectorFromCrystal(crystal: ObservationCrystal): CrystalSimilarityVector {
  return {
    ...vectorFromResult(crystal.pipelineResult),
    features: crystal.features,
    morphology: crystal.morphologyCandidate.morphologyClass,
    measuredSource: crystal.measuredSource,
  }
}

function compareFlags(a: DataQualityFlag[], b: DataQualityFlag[]): number {
  const left = new Set(a.filter((flag) => !CONTEXT_ONLY_FLAGS.includes(flag)))
  const right = new Set(b.filter((flag) => !CONTEXT_ONLY_FLAGS.includes(flag)))
  const union = new Set([...left, ...right])
  if (union.size === 0) return 1
  return [...left].filter((flag) => right.has(flag)).length / union.size
}

export function compareVectors(a: CrystalSimilarityVector, b: CrystalSimilarityVector) {
  const dimensions: SimilarityMatch['dimensions'] = []
  const closeness = (x: number, y: number) => Math.max(0, 1 - (Math.abs(x - y) / FULL_DIFFERENCE))

  for (const [key, weight] of Object.entries(FEATURE_WEIGHTS) as Array<[keyof EventFeatures, number]>) {
    if (a.unmeasured.includes(key) || b.unmeasured.includes(key)) continue
    dimensions.push({
      key, weight, closeness: closeness(a.features[key], b.features[key]),
      detail: `${a.features[key].toFixed(2)} vs ${b.features[key].toFixed(2)}`,
    })
  }
  dimensions.push({
    key: 'artifactRisk', weight: ARTIFACT_RISK_WEIGHT,
    closeness: closeness(a.stateVector.artifactRisk, b.stateVector.artifactRisk),
    detail: `${a.stateVector.artifactRisk.toFixed(2)} vs ${b.stateVector.artifactRisk.toFixed(2)}`,
  })
  dimensions.push({
    key: 'morphology', weight: MORPHOLOGY_WEIGHT,
    closeness: a.morphology === b.morphology ? 1 : 0,
    detail: a.morphology === b.morphology ? a.morphology : `${a.morphology} vs ${b.morphology}`,
  })
  const flagCloseness = compareFlags(a.qualityFlags, b.qualityFlags)
  dimensions.push({
    key: 'qualityFlags', weight: QUALITY_WEIGHT, closeness: flagCloseness,
    detail: `${Math.round(flagCloseness * 100)}% shared`,
  })

  const weightSum = dimensions.reduce((sum, d) => sum + d.weight, 0)
  const raw = dimensions.reduce((sum, d) => sum + (d.weight * d.closeness), 0) / weightSum
  const sameAnalysisVersion = a.analysisVersion === b.analysisVersion
  return {
    score: Number((sameAnalysisVersion ? raw : Math.min(raw, CROSS_VERSION_CAP)).toFixed(4)),
    dimensions,
    sameAnalysisVersion,
  }
}

export function findSimilarCrystals(
  target: CrystalSimilarityVector,
  archive: ObservationCrystal[],
  options: { excludeId?: string; topK?: number } = {},
): SimilarityMatch[] {
  // An empty frame resembles every other empty frame; that is not useful context.
  if (target.qualityFlags.includes('no-candidate')) return []
  const targetIsReal = isRealMeasuredSource(target.measuredSource)

  return archive
    .filter((crystal) => crystal.id !== options.excludeId)
    // Authored/placeholder numbers must never act as evidence about real measurements, or the reverse.
    .filter((crystal) => isRealMeasuredSource(crystal.measuredSource) === targetIsReal)
    .map((crystal): SimilarityMatch => {
      const other = vectorFromCrystal(crystal)
      const { score, dimensions, sameAnalysisVersion } = compareVectors(target, other)
      return {
        crystal,
        score,
        dimensions,
        keyMatches: [...dimensions]
          .filter((d) => d.closeness >= 0.8)
          .sort((x, y) => (y.weight * y.closeness) - (x.weight * x.closeness))
          .slice(0, 3)
          .map((d) => `${d.key} (${d.detail})`),
        sameDevice: other.deviceId === target.deviceId,
        sameMeasuredSource: other.measuredSource === target.measuredSource,
        sameMorphology: other.morphology === target.morphology,
        sameAnalysisVersion,
        latestReview: latestReview(crystal),
      }
    })
    .filter((match) => match.score >= MIN_SIMILARITY)
    .sort((a, b) => b.score - a.score)
    .slice(0, options.topK ?? DEFAULT_TOP_K)
}

// ---------------------------------------------------------------------------
// Summary used by HomeCheck / Guide
// ---------------------------------------------------------------------------

const ARTIFACT_LABELS: ReviewLabel[] = ['likely-artifact', 'bad-data']

export function summarizeSimilar(matches: SimilarityMatch[]): SimilarContext {
  const labelCounts: SimilarContext['labelCounts'] = {}
  for (const { latestReview: review } of matches) {
    if (review) labelCounts[review.label] = (labelCounts[review.label] ?? 0) + 1
  }
  const similarCount = matches.length
  const reviewedCount = Object.values(labelCounts).reduce((sum, n) => sum + n, 0)
  const artifact = ARTIFACT_LABELS.reduce((sum, label) => sum + (labelCounts[label] ?? 0), 0)
  const recheck = labelCounts['candidate-worth-recheck'] ?? 0
  const base = { similarCount, reviewedCount, labelCounts, crystalIds: matches.map((m) => m.crystal.id) }

  if (similarCount === 0) {
    return { ...base, stance: 'none', reason: 'No comparable event is in the local archive.' }
  }
  if (artifact > 0 && recheck > 0) {
    return {
      ...base, stance: 'conflicting',
      reason: `Reviews of similar events disagree: ${artifact} marked as artifact or bad data, ${recheck} as worth a recheck.`,
    }
  }
  // One artifact review is enough to warn; suggesting a recheck needs a repeated pattern.
  if (artifact > 0) {
    return {
      ...base, stance: 'artifact-leaning',
      reason: `${artifact} of ${similarCount} similar event${similarCount === 1 ? '' : 's'} ${artifact === 1 ? 'was' : 'were'} later reviewed as likely artifact or bad data.`,
    }
  }
  if (recheck >= 2) {
    return {
      ...base, stance: 'recheck-leaning',
      reason: `${recheck} of ${similarCount} similar events were reviewed as worth a recheck. That is a reason to look again, not proof.`,
    }
  }
  return {
    ...base, stance: 'unresolved',
    reason: `${similarCount} similar event${similarCount === 1 ? ' is' : 's are'} in the archive without a settled review.`,
  }
}
