// Measured → quality flags.
// Flags describe how far the measurement can be trusted. Anything that was not actually assessed
// (e.g. device motion from a single frame) is left undefined instead of being guessed.

import type { DataQualityFlag, ObservationInput, QualityAssessment } from '../../types/observation'
import { HOT_OVERLAP_HIGH } from '../measurement/hotPixels'
import { MAX_DARK_MEDIAN } from '../calibration/darkCalibration'
import { isRealMeasuredSource } from './measuredSource'

const clamp = (value: number) => Math.max(0, Math.min(1, value))

function pushFlag(flags: DataQualityFlag[], notes: string[], flag: DataQualityFlag, note: string) {
  if (flags.includes(flag)) return
  flags.push(flag)
  notes.push(note)
}

const BRIGHT_MEDIAN = 100
const MANY_ISOLATED_COMPONENTS = 12
const LOW_SNR = 8
/** Above this distance between background and threshold, noise hides a good part of what could be there */
const NOISE_REACH_HIGH = 80

export function assessDataQuality(input: ObservationInput): QualityAssessment {
  const flags: DataQualityFlag[] = []
  const notes: string[] = []
  const { calibration, temporal, thresholdSignal: signal, features } = input
  const isPixelMeasurement = input.measuredSource !== undefined && isRealMeasuredSource(input.measuredSource)
  const calibrated = calibration?.status === 'applied' || input.measuredSource === 'calibrated-pixel'

  if (input.measuredSource === 'placeholder-dimension') {
    pushFlag(flags, notes, 'placeholder-measurement', signal?.extractionError
      ?? 'Values are placeholders derived from image dimensions, not sensor readings.')
  }

  if (calibrated) {
    pushFlag(flags, notes, 'calibrated-session', calibration?.reason ?? 'Dark calibration was applied.')
  } else {
    pushFlag(flags, notes, 'baseline-missing', calibration?.reason ?? 'No dark calibration is attached to this observation.')
    if (calibration?.status === 'stale') {
      pushFlag(flags, notes, 'calibration-stale', 'The dark baseline is out of date.')
    }
  }

  const thermalNoiseScore = Number(clamp(features.noiseScore).toFixed(3))
  if (thermalNoiseScore > 0.5) {
    pushFlag(flags, notes, 'thermal-noise-high', 'Background noise is elevated in this frame.')
  }

  const reach = signal ? signal.stats.threshold - signal.stats.median : 0
  if (isPixelMeasurement && reach > NOISE_REACH_HIGH) {
    pushFlag(flags, notes, 'thermal-noise-high', `This frame's own noise reaches far up: only spots at least ${Math.round(reach)} levels above the background stand out. Fainter events are not seen.`)
  }

  let lightLeakScore: number | undefined
  if (isPixelMeasurement && signal) {
    const { stats, foreground, components } = signal
    lightLeakScore = Number(clamp(stats.median / BRIGHT_MEDIAN).toFixed(3))

    if (stats.median > BRIGHT_MEDIAN || foreground.ratio > 0.45) {
      pushFlag(flags, notes, 'frame-too-bright', 'The whole frame is bright. Sparse events cannot be separated from ordinary light here.')
    } else if (stats.median > MAX_DARK_MEDIAN) {
      pushFlag(flags, notes, 'light-leak-suspected', `The background is not dark (typical brightness ${stats.median.toFixed(0)} of 255). Light may be reaching the sensor.`)
    }

    const accepted = components?.totalAccepted ?? components?.acceptedComponents.length ?? 0
    const rejected = components?.totalRejected ?? components?.rejectedComponents.length ?? 0
    if (accepted === 0) {
      pushFlag(flags, notes, 'no-candidate', rejected > 0
        ? `Only ${rejected} isolated single bright pixel(s) were found — below the minimum candidate size.`
        : 'Nothing in this frame rose above the detection threshold.')
    } else if ((stats.peakSnr ?? Infinity) < LOW_SNR) {
      pushFlag(flags, notes, 'low-signal', `The brightest pixel is only ${stats.peakSnr!.toFixed(1)}σ above the background.`)
    }
    if (accepted + rejected >= MANY_ISOLATED_COMPONENTS) {
      pushFlag(flags, notes, 'many-isolated-pixels', `${accepted + rejected} separate bright spots in one frame. Sensor noise or hot pixels are a likely explanation.`)
    }

    const overlap = signal.detectedTracks?.[0]?.hotPixelOverlap
    if (overlap !== undefined && overlap >= HOT_OVERLAP_HIGH) {
      pushFlag(flags, notes, 'hot-pixel-overlap-high', `${Math.round(overlap * 100)}% of the candidate's signal lies on known hot or unstable pixels.`)
    }

    if (calibrated && !flags.includes('thermal-noise-high') && thermalNoiseScore < 0.15 && stats.median <= MAX_DARK_MEDIAN) {
      pushFlag(flags, notes, 'good-dark-frame', 'Dark-frame conditions are favourable. This is still not proof of origin.')
    }
  }

  // Motion can only be judged by comparing frames.
  let stabilityScore: number | undefined
  if (temporal) {
    stabilityScore = Number(clamp(1 - (temporal.globalChangeRatio * 500)).toFixed(3))
    if (stabilityScore > 0.8) {
      pushFlag(flags, notes, 'stable-device', 'The rest of the frame did not change between samples.')
    }
    if (temporal.recurrenceCount > 0) {
      pushFlag(flags, notes, 'recurring-location', `The same place flashed ${temporal.recurrenceCount} more time(s) in this session, which points to an unstable pixel.`)
    }
  }

  const isJpeg = /^data:image\/jpe?g/.test(input.rawImageUri ?? '')
  if (isJpeg) {
    pushFlag(flags, notes, 'compression-risk', 'The image is JPEG-compressed; compression blocks can distort small bright features.')
  }

  return {
    flags,
    notes,
    lightLeakScore,
    thermalNoiseScore,
    // More dark frames describe the sensor better; the gain flattens out around 100.
    calibrationQuality: calibrated && calibration?.frameCount ? Number(clamp(calibration.frameCount / 100).toFixed(3)) : undefined,
    compressionRisk: isJpeg ? 0.7 : undefined,
    stabilityScore,
  }
}
