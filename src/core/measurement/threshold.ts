// Background statistics and the two-level detection threshold.
//
// The frame is modelled as "mostly dark background + a few bright pixels", so the background is
// described with the median and a sigma-clipped standard deviation. Unlike mean/std these are not
// dragged upward by the very event we are looking for. The seed cut has to be strict because a session
// looks at thousands of megapixels per hour; the lower grow cut recovers the faint parts of a seed.
//
// k·sigma alone only works for Gaussian noise. measureBackground() therefore raises both cuts to
// where the noise of the actual frame ends (see noiseTail.ts).

import type { BrightnessStats } from '../../types/observation'
import { measureNoiseTail } from './noiseTail'

const LUMINANCE_MAX = 255
/** Histogram resolution: 1/16 of a luminance level */
const BINS_PER_LEVEL = 16
const BIN_COUNT = (LUMINANCE_MAX + 1) * BINS_PER_LEVEL

export const SEED_SIGMA = 6
export const GROW_SIGMA = 3
/** 8-bit frames are often perfectly flat (MAD = 0); these floors stop ±1-level jitter from counting. */
export const MIN_SEED_ABOVE_BACKGROUND = 16
export const MIN_GROW_ABOVE_BACKGROUND = 8
const MIN_SIGMA = 1

const round4 = (value: number): number => Number(value.toFixed(4))

function medianFromHistogram(histogram: Uint32Array, count: number): number {
  const target = Math.floor((count - 1) / 2)
  let cumulative = 0
  for (let bin = 0; bin < histogram.length; bin += 1) {
    cumulative += histogram[bin]
    if (cumulative > target) return bin / BINS_PER_LEVEL
  }
  return 0
}

export function computeBrightnessStats(luminance: Float32Array): Required<BrightnessStats> {
  const count = luminance.length
  if (count === 0) {
    return {
      mean: 0, median: 0, std: 0, max: 0, min: 0, sigma: MIN_SIGMA, peakSnr: 0,
      threshold: MIN_SEED_ABOVE_BACKGROUND, growThreshold: MIN_GROW_ABOVE_BACKGROUND,
    }
  }

  const histogram = new Uint32Array(BIN_COUNT)
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  let sum = 0
  let sumSquares = 0
  for (let i = 0; i < count; i += 1) {
    const value = luminance[i]
    if (value < min) min = value
    if (value > max) max = value
    sum += value
    sumSquares += value * value
    histogram[Math.min(BIN_COUNT - 1, Math.max(0, Math.round(value * BINS_PER_LEVEL)))] += 1
  }

  const mean = sum / count
  const std = Math.sqrt(Math.max(0, (sumSquares / count) - (mean * mean)))
  const median = medianFromHistogram(histogram, count)

  const medianBin = Math.round(median * BINS_PER_LEVEL)
  const deviations = new Uint32Array(BIN_COUNT)
  for (let bin = 0; bin < BIN_COUNT; bin += 1) deviations[Math.abs(bin - medianBin)] += histogram[bin]
  const mad = medianFromHistogram(deviations, count)

  // The MAD of 8-bit data moves in whole levels and can underestimate sigma by >10 %.
  // It is only used to clip outliers; sigma itself is the std of what remains.
  const clipBin = Math.ceil(4 * Math.max(MIN_SIGMA, 1.4826 * mad) * BINS_PER_LEVEL)
  let clippedCount = 0
  let clippedSquares = 0
  for (let bin = 0; bin <= Math.min(clipBin, BIN_COUNT - 1); bin += 1) {
    clippedCount += deviations[bin]
    clippedSquares += deviations[bin] * ((bin / BINS_PER_LEVEL) ** 2)
  }
  const sigma = Math.max(MIN_SIGMA, Math.sqrt(clippedSquares / Math.max(1, clippedCount)))

  const threshold = Math.min(LUMINANCE_MAX, median + Math.max(MIN_SEED_ABOVE_BACKGROUND, SEED_SIGMA * sigma))
  const growThreshold = Math.min(threshold, median + Math.max(MIN_GROW_ABOVE_BACKGROUND, GROW_SIGMA * sigma))

  return {
    mean: round4(mean),
    median: round4(median),
    std: round4(std),
    max: round4(max),
    min: round4(min),
    sigma: round4(sigma),
    peakSnr: round4((max - median) / sigma),
    threshold: round4(threshold),
    growThreshold: round4(growThreshold),
  }
}

/**
 * Background statistics with the thresholds raised to what this frame's noise really reaches.
 * A threshold of 256 means that noise reaches full brightness: nothing can be told apart from it.
 */
export function measureBackground(
  luminance: Float32Array, width: number, height: number, isExcluded?: (index: number) => boolean,
): Required<BrightnessStats> {
  const stats = computeBrightnessStats(luminance)
  const tail = measureNoiseTail(luminance, width, height, isExcluded)
  const threshold = Math.min(LUMINANCE_MAX + 1, Math.max(stats.threshold, tail.ceiling))
  return {
    ...stats,
    threshold: round4(threshold),
    growThreshold: round4(Math.min(threshold, Math.max(stats.growThreshold, tail.shoulder))),
  }
}
