// Dark calibration: find pixels that light up again and again with the lens covered.
//
// A hot pixel cannot be recognized in one frame; repetition at the same coordinate is the evidence.
// Conversely, a pixel that lit up exactly once is NOT masked — that is what a real transient looks like.

import type { BackgroundModel, MaskedPixel } from '../../types/observation'
import { measureBackground } from '../measurement/threshold'

export const MIN_CALIBRATION_FRAMES = 30
/** Above threshold in at least this fraction of frames → hot */
const HOT_HIT_FRACTION = 0.3
/** Fewer hits than that, but at least this many separate frames → unstable */
const UNSTABLE_MIN_HITS = 2
/** Per-pixel std (brightest sample excluded) at or above this many levels… */
const UNSTABLE_STD = 6
/** …and this many times the noise of an ordinary pixel → unstable */
const UNSTABLE_NOISE_FACTOR = 4
/** A covered lens gives a near-black frame. Brighter than this and the session is measuring light, not the sensor. */
export const MAX_DARK_MEDIAN = 40
const MAX_BRIGHT_RATIO = 0.01
/** If this share of the sensor would be masked, the "dark" frames were not dark. */
const MAX_MASKED_RATIO = 0.02

export type FrameRejection = { ok: false; reason: string }

export class DarkCalibration {
  readonly width: number
  readonly height: number
  frameCount = 0
  private readonly hits: Uint16Array
  private readonly sum: Float32Array
  private readonly sumSquares: Float32Array
  private readonly peak: Float32Array
  private meanSum = 0
  private medianSum = 0
  private stdSum = 0
  private sigmaSum = 0

  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    const size = width * height
    this.hits = new Uint16Array(size)
    this.sum = new Float32Array(size)
    this.sumSquares = new Float32Array(size)
    this.peak = new Float32Array(size)
  }

  /** Adds one frame, or explains why it is not usable as a dark frame. */
  addFrame(luminance: Float32Array): { ok: true } | FrameRejection {
    if (luminance.length !== this.hits.length) {
      return { ok: false, reason: 'The camera resolution changed during calibration.' }
    }
    const stats = measureBackground(luminance, this.width, this.height)
    if (stats.median > MAX_DARK_MEDIAN) {
      return { ok: false, reason: `Frame is not dark (typical brightness ${stats.median.toFixed(0)} of 255). Cover the lens completely.` }
    }
    let bright = 0
    for (let i = 0; i < luminance.length; i += 1) if (luminance[i] >= stats.threshold) bright += 1
    if (bright / luminance.length > MAX_BRIGHT_RATIO) {
      return { ok: false, reason: 'Large bright areas are visible — light is probably leaking in.' }
    }

    for (let i = 0; i < luminance.length; i += 1) {
      const value = luminance[i]
      if (value >= stats.threshold) this.hits[i] += 1
      this.sum[i] += value
      this.sumSquares[i] += value * value
      if (value > this.peak[i]) this.peak[i] = value
    }
    this.frameCount += 1
    this.meanSum += stats.mean
    this.medianSum += stats.median
    this.stdSum += stats.std
    this.sigmaSum += stats.sigma
    return { ok: true }
  }

  build(deviceProfileId: string, id: string, createdAt: string): { ok: true; model: BackgroundModel } | FrameRejection {
    const n = this.frameCount
    if (n < MIN_CALIBRATION_FRAMES) {
      return { ok: false, reason: `Only ${n} dark frames were collected; at least ${MIN_CALIBRATION_FRAMES} are needed.` }
    }

    const unstableStd = Math.max(UNSTABLE_STD, UNSTABLE_NOISE_FACTOR * (this.sigmaSum / n))
    const hot: MaskedPixel[] = []
    const unstable: MaskedPixel[] = []
    const maxMasked = this.hits.length * MAX_MASKED_RATIO
    for (let i = 0; i < this.hits.length; i += 1) {
      const hits = this.hits[i]
      const peak = this.peak[i]
      // Dropping the single brightest sample keeps one genuine transient from marking its pixels as unstable.
      const restSum = this.sum[i] - peak
      const restMean = restSum / (n - 1)
      const restVariance = Math.max(0, ((this.sumSquares[i] - peak * peak) / (n - 1)) - (restMean * restMean))
      const std = Math.sqrt(restVariance)
      const isHot = hits / n >= HOT_HIT_FRACTION
      const isUnstable = !isHot && (hits >= UNSTABLE_MIN_HITS || std >= unstableStd)
      if (!isHot && !isUnstable) continue

      const pixel: MaskedPixel = {
        x: i % this.width,
        y: Math.floor(i / this.width),
        hitFrequency: Number((hits / n).toFixed(4)),
        mean: Number((this.sum[i] / n).toFixed(2)),
        std: Number(std.toFixed(2)),
      }
      if (isHot) hot.push(pixel)
      else unstable.push(pixel)
      if (hot.length + unstable.length > maxMasked) {
        return { ok: false, reason: 'Too much of the sensor looks noisy. Check for light leaks, let the device cool, and retry.' }
      }
    }

    return {
      ok: true,
      model: {
        id,
        deviceId: deviceProfileId,
        createdAt,
        frameWidth: this.width,
        frameHeight: this.height,
        frameCount: n,
        brightness: {
          mean: Number((this.meanSum / n).toFixed(3)),
          median: Number((this.medianSum / n).toFixed(3)),
          std: Number((this.stdSum / n).toFixed(3)),
        },
        hotPixelMask: hot,
        unstablePixelMask: unstable,
      },
    }
  }
}
