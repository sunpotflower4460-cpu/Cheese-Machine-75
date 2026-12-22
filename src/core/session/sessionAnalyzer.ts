// Frame-by-frame decision for an observation session.
//
// A sampled frame becomes a candidate only if something bright is there NOW, was NOT there in the
// previous frame, has not flashed at the same place before, and is not a known bad pixel.
// Passing these tests removes common artifacts. It is not evidence of what caused the event.

import type { ObservationSession, TemporalEvidence, ThresholdSignal } from '../../types/observation'
import { analyzeFrame, type FrameAnalysis } from '../measurement/analyzeFrame'
import { HOT_OVERLAP_HIGH, type HotPixelLookup } from '../measurement/hotPixels'
import { MAX_DARK_MEDIAN } from '../calibration/darkCalibration'

export const SESSION_DETECTION_VERSION = 'temporal-diff-v1/0.3.0'
export const TRANSIENT_SCORE_MIN = 0.6
/** If more than this share of the frame changed, the light or the device moved — not a local event. */
const GLOBAL_CHANGE_MAX = 0.002
/** A lit patch larger than this is light reaching the sensor, not a local sensor event. */
const MAX_EVENT_PIXELS = 1500
/** Two flashes within this distance count as the same place. */
const RECURRENCE_RADIUS_PX = 3
const MAX_REMEMBERED_FLASHES = 5000

export type RejectionReason = keyof ObservationSession['rejectedCounts']

export type FrameVerdict =
  | { kind: 'reference' }                                // first frame: nothing to compare against yet
  | { kind: 'empty' }                                    // nothing above threshold
  | { kind: 'rejected'; reason: RejectionReason; recurredAt?: { x: number; y: number } }
  | { kind: 'candidate'; analysis: FrameAnalysis; temporal: TemporalEvidence }

type Flash = { x: number; y: number; count: number }

/**
 * Compare the candidate's own pixels between frames.
 * `previous` and `current` are the two luminance frames; the raw frames themselves are never modified.
 */
export function measureTransient(
  current: Float32Array, previous: Float32Array, indexes: Int32Array, stats: ThresholdSignal['stats'],
): Pick<TemporalEvidence, 'transientScore' | 'previousMean' | 'currentMean' | 'globalChangeRatio'> {
  let currentSum = 0
  let previousSum = 0
  for (const index of indexes) {
    currentSum += current[index]
    previousSum += previous[index]
  }
  const currentMean = currentSum / indexes.length
  const previousMean = previousSum / indexes.length
  const signal = Math.max(1e-6, currentMean - stats.median)

  // The difference of two noisy frames is √2 noisier than one frame, so use the stricter seed distance.
  const changeThreshold = stats.threshold - stats.median
  let changed = 0
  for (let i = 0; i < current.length; i += 1) {
    if (Math.abs(current[i] - previous[i]) >= changeThreshold) changed += 1
  }

  return {
    transientScore: Number(Math.max(0, Math.min(1, (currentMean - previousMean) / signal)).toFixed(4)),
    previousMean: Number(previousMean.toFixed(2)),
    currentMean: Number(currentMean.toFixed(2)),
    // The candidate's own pixels do not count as "the rest of the frame changed"
    globalChangeRatio: Number((Math.max(0, changed - indexes.length) / current.length).toFixed(8)),
  }
}

export class SessionAnalyzer {
  private previous: { luminance: Float32Array; atMs: number } | null = null
  private readonly flashes: Flash[] = []
  private readonly hotPixels?: HotPixelLookup

  constructor(hotPixels?: HotPixelLookup) {
    this.hotPixels = hotPixels
  }

  /** Forget the previous frame (after a pause, the old frame is no longer a valid neighbour). */
  resetReference(): void {
    this.previous = null
  }

  /** @returns how often something already flashed here, then records this flash */
  private rememberFlash(at: { x: number; y: number }): number {
    const known = this.flashes.find((f) => Math.hypot(f.x - at.x, f.y - at.y) <= RECURRENCE_RADIUS_PX)
    if (known) {
      known.count += 1
      return known.count - 1
    }
    this.flashes.push({ ...at, count: 1 })
    if (this.flashes.length > MAX_REMEMBERED_FLASHES) this.flashes.shift()
    return 0
  }

  process(luminance: Float32Array, width: number, height: number, atMs: number): FrameVerdict {
    const previous = this.previous
    this.previous = { luminance, atMs }
    if (!previous || previous.luminance.length !== luminance.length) return { kind: 'reference' }

    const analysis = analyzeFrame(luminance, width, height, {
      hotPixels: this.hotPixels,
      previousFrame: previous.luminance,
    })
    const { stats, detectedTracks } = analysis.thresholdSignal
    if (stats.median > MAX_DARK_MEDIAN) return { kind: 'rejected', reason: 'notDark' }
    if (!analysis.primaryIndexes) return { kind: 'empty' }

    // Known-hot and static components rank last: if the first one is hot or static, there is nothing fresh.
    if ((detectedTracks?.[0]?.hotPixelOverlap ?? 0) >= HOT_OVERLAP_HIGH) return { kind: 'rejected', reason: 'hotPixel' }

    const evidence = measureTransient(luminance, previous.luminance, analysis.primaryIndexes, stats)
    if (evidence.globalChangeRatio > GLOBAL_CHANGE_MAX || analysis.primaryIndexes.length > MAX_EVENT_PIXELS) {
      return { kind: 'rejected', reason: 'globalChange' }
    }

    if (evidence.transientScore < TRANSIENT_SCORE_MIN) return { kind: 'rejected', reason: 'static' }
    return this.decide(analysis, evidence, atMs - previous.atMs)
  }

  private decide(
    analysis: FrameAnalysis,
    evidence: Omit<TemporalEvidence, 'frameGapMs' | 'recurrenceCount'>,
    frameGapMs: number,
  ): FrameVerdict {
    const at = analysis.thresholdSignal.components!.acceptedComponents[0].centroid
    const recurrenceCount = this.rememberFlash(at)
    if (recurrenceCount > 0) return { kind: 'rejected', reason: 'recurring', recurredAt: at }
    return {
      kind: 'candidate',
      analysis,
      temporal: { ...evidence, frameGapMs: Math.round(frameGapMs), recurrenceCount },
    }
  }
}

/** Is this location the same place as an earlier candidate? */
export function isSamePlace(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= RECURRENCE_RADIUS_PX
}
