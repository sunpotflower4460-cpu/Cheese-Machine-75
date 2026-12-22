// Export / import. The archive lives only in this browser, so a file is the only real backup.

import type { ObservationCrystal, ObservationSession } from '../types/observation'
import { REVIEW_LABELS } from '../core/revision/review'
import { latestReview } from '../core/memory/similarCrystals'
import type { StoreRecords } from './db'
import { normalizeCrystal } from './crystalStorage'

const FORMAT = 'cheese-machine-75/archive'
const VERSION = 1

export type ArchiveContents = {
  crystals: ObservationCrystal[]
  sessions: Array<StoreRecords['sessions']>
  profiles: Array<StoreRecords['profiles']>
  baselines: Array<StoreRecords['baselines']>
}

export function serializeArchive(contents: ArchiveContents, exportedAt = new Date().toISOString()): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, exportedAt, ...contents })
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isUnit = (value: unknown): boolean => typeof value === 'number' && value >= 0 && value <= 1

const FEATURE_KEYS = [
  'brightness', 'length', 'width', 'linearity', 'curvature', 'scatterScore', 'clusterScore', 'rarityScore', 'noiseScore',
]
const STATE_KEYS = [
  'confidence', 'artifactRisk', 'particleLikelihood', 'noiseLevel', 'raritySignal', 'geometryClarity', 'claimStrength', 'caution',
]

/** Enough structure that every screen can render it, and no image that would be fetched from the network. */
function isCrystal(value: unknown): value is ObservationCrystal {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.createdAt !== 'string') return false
  const { features, guideBundle, homeCheck, pipelineResult, rawImageUri } = value
  if (!isRecord(features) || !FEATURE_KEYS.every((key) => isUnit(features[key]))) return false
  if (!isRecord(guideBundle) || !Array.isArray(guideBundle.cautionNotes)) return false
  if (!isRecord(homeCheck) || !Array.isArray(homeCheck.reasons)) return false
  if (typeof rawImageUri !== 'string' || (rawImageUri !== '' && !rawImageUri.startsWith('data:image/'))) return false
  if (!isRecord(pipelineResult)) return false
  const { stateVector, input } = pipelineResult
  return isRecord(stateVector) && STATE_KEYS.every((key) => isUnit(stateVector[key]))
    && Array.isArray(pipelineResult.activatedNodes)
    && Array.isArray(pipelineResult.liftedPatterns)
    && isRecord(input) && isRecord(input.context) && isRecord(input.features)
}

function isSession(value: unknown): value is ObservationSession {
  return isRecord(value) && typeof value.id === 'string' && typeof value.startedAt === 'string'
    && ['activeMs', 'analyzedFrameCount', 'candidateFrameCount', 'targetFps'].every((key) => typeof value[key] === 'number')
    && isRecord(value.rejectedCounts) && Array.isArray(value.savedCrystalIds)
}

export type ImportedArchive = Pick<ArchiveContents, 'crystals' | 'sessions'> & { skipped: number }

/**
 * Baselines are exported for the record but never imported: camera labels such as "back camera" repeat
 * across phones, and another sensor's hot-pixel mask would make observations look calibrated when they are not.
 */
export function parseArchive(text: string): ImportedArchive {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  if (!isRecord(data) || data.format !== FORMAT || !Array.isArray(data.crystals)) {
    throw new Error('This is not a Cheese Machine 75 archive file.')
  }
  if (typeof data.version !== 'number' || data.version > VERSION) {
    throw new Error('This archive was written by a newer version of the app.')
  }
  const crystals = data.crystals.filter(isCrystal).map(normalizeCrystal)
  return {
    crystals,
    sessions: Array.isArray(data.sessions) ? data.sessions.filter(isSession) : [],
    skipped: data.crystals.length - crystals.length,
  }
}

const csvCell = (value: string | number | undefined): string => {
  const text = String(value ?? '')
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** One row per crystal. Unmeasured features are left empty rather than exported as numbers. */
export function toCsv(crystals: ObservationCrystal[]): string {
  const header = [
    'id', 'created_at', 'source_type', 'measured_source', 'algorithm', 'analysis_version', 'calibration', 'device', 'session',
    ...FEATURE_KEYS.map((key) => `measured_${key}`),
    'length_px', 'width_px', 'pixel_count', 'x', 'y', 'peak_snr', 'hot_pixel_overlap', 'transient_score',
    'inferred_morphology', 'inferred_artifact_risk', 'inferred_confidence', 'quality_flags', 'latest_review', 'review_note',
  ]
  const rows = crystals.map((c) => {
    const { input, stateVector, qualityAssessment } = c.pipelineResult
    const track = input.thresholdSignal?.detectedTracks?.[0]
    const component = input.thresholdSignal?.components?.acceptedComponents[0]
    const review = latestReview(c)
    return [
      c.id, c.createdAt, c.sourceType, c.measuredSource, c.analysisProvenance.algorithmId, c.analysisProvenance.analysisVersion,
      c.analysisProvenance.calibrationStatus, input.context.deviceId, c.observationSessionId,
      ...FEATURE_KEYS.map((key) => {
        const feature = key as keyof ObservationCrystal['features']
        return input.unmeasuredFeatures?.includes(feature) ? undefined : c.features[feature]
      }),
      track?.lengthPx, track?.widthPx, component?.pixelCount, component?.centroid.x, component?.centroid.y,
      input.thresholdSignal?.stats.peakSnr, track?.hotPixelOverlap, input.temporal?.transientScore,
      c.morphologyCandidate.morphologyClass, stateVector.artifactRisk, stateVector.confidence,
      qualityAssessment.flags.join(' '), review ? REVIEW_LABELS[review.label].label : undefined, review?.note,
    ].map(csvCell).join(',')
  })
  return [header.join(','), ...rows].join('\r\n')
}

export function downloadText(fileName: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
