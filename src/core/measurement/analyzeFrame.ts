// M2 core: luminance frame → measured features + the pixel evidence behind them.
// Pure function of its arguments, so uploads, single captures and sessions share one code path.

import type { DetectedComponent, DetectedTrack, EventFeatures, ThresholdSignal } from '../../types/observation'
import {
  DEFAULT_COMPONENT_CONNECTIVITY,
  DEFAULT_COMPONENT_SORT,
  DEFAULT_MIN_COMPONENT_PIXELS,
  segmentFrame,
  segmentPixels,
  type Segment,
} from './connectedComponents'
import { HOT_OVERLAP_HIGH, measureHotPixelOverlap, type HotPixelLookup } from './hotPixels'
import { measureTrack } from './pcaTrack'
import { measureBackground } from './threshold'

export const PIXEL_ANALYSIS_VERSION = '0.3.0'

const LUMINANCE_MAX = 255
const NOISE_STD_NORMALIZER = 40
/**
 * Extents are normalized on an absolute pixel scale: L / (L + 24), so 24 px → 0.5.
 * Dividing by the frame size would make every real track (typically 5–100 px) look like a dot.
 */
const EXTENT_HALF_SCALE_PX = 24
/** Blob size at which compactness starts to count as a "cluster" */
const CLUSTER_HALF_COUNT = 12

// Display/storage caps. Counts and geometry always use every pixel.
const MAX_COMPONENTS_KEPT = 40
const MAX_REJECTED_KEPT = 200
const MAX_PIXELS_PER_COMPONENT = 600
const MAX_PIXELS_KEPT = 4000

const clamp = (value: number): number => Math.max(0, Math.min(1, value))
const round4 = (value: number): number => Number(value.toFixed(4))

export const normalizeExtent = (px: number): number => px / (px + EXTENT_HALF_SCALE_PX)

export type FrameAnalysis = {
  features: EventFeatures
  thresholdSignal: ThresholdSignal
  unmeasuredFeatures: Array<keyof EventFeatures>
  /** Pixel indexes of the primary candidate, for temporal comparison. Not stored. */
  primaryIndexes: Int32Array | null
}

/** std of the pixels that are not part of any signal */
function backgroundStd(luminance: Float32Array, growThreshold: number): number {
  let count = 0, sum = 0, sumSquares = 0
  for (let i = 0; i < luminance.length; i += 1) {
    const value = luminance[i]
    if (value >= growThreshold) continue
    count += 1
    sum += value
    sumSquares += value * value
  }
  return count > 0 ? Math.sqrt(Math.max(0, (sumSquares / count) - ((sum / count) ** 2))) : 0
}

export type FrameAnalysisOptions = {
  hotPixels?: HotPixelLookup
  /** Preceding frame of a session: components already lit there rank behind fresh ones. */
  previousFrame?: Float32Array
}

export function analyzeFrame(
  luminance: Float32Array, width: number, height: number, options: FrameAnalysisOptions = {},
): FrameAnalysis {
  const { hotPixels, previousFrame } = options
  if (hotPixels && (hotPixels.width !== width || hotPixels.height !== height)) {
    throw new Error('Hot-pixel mask does not match the frame size.')
  }
  const stats = measureBackground(luminance, width, height, hotPixels && ((index) => hotPixels.mask[index] === 1))
  const segmentation = segmentFrame(luminance, width, height, stats)

  const overlapOf = (segment: Segment): number | undefined =>
    hotPixels ? measureHotPixelOverlap(segment.indexes, luminance, stats.median, hotPixels) : undefined

  const wasAlreadyLit = (segment: Segment): boolean => {
    if (!previousFrame) return false
    let lit = 0
    for (const index of segment.indexes) if (previousFrame[index] >= stats.growThreshold) lit += 1
    return lit / segment.pixelCount >= 0.5
  }

  // Known-hot and static components stay in the record but rank behind everything else,
  // so they cannot hide a fainter candidate in the same frame.
  const ranked = segmentation.accepted
    .map((segment) => {
      const overlap = overlapOf(segment)
      return { segment, overlap, demoted: (overlap ?? 0) >= HOT_OVERLAP_HIGH || wasAlreadyLit(segment) }
    })
    .sort((a, b) => Number(a.demoted) - Number(b.demoted))

  let pixelBudget = MAX_PIXELS_KEPT
  const toComponent = (segment: Segment, overlap: number | undefined, id: string): DetectedComponent => {
    const limit = Math.min(MAX_PIXELS_PER_COMPONENT, pixelBudget)
    const pixels = segmentPixels(segment, luminance, width, limit)
    pixelBudget -= pixels.length
    return {
      id,
      pixels,
      pixelCount: segment.pixelCount,
      centroid: segment.centroid,
      boundingBox: segment.boundingBox,
      maxLuminance: segment.maxLuminance,
      meanLuminance: segment.meanLuminance,
      totalLuminance: segment.totalLuminance,
      totalSignal: segment.totalSignal,
      ...(overlap !== undefined ? { hotPixelOverlap: overlap } : {}),
      ...(pixels.length < segment.pixelCount ? { pixelsTruncated: true } : {}),
    }
  }

  const kept = ranked.slice(0, MAX_COMPONENTS_KEPT)
  const acceptedComponents = kept.map(({ segment, overlap }, i) => toComponent(segment, overlap, `component-${i + 1}`))
  const rejectedComponents = segmentation.rejected
    .slice(0, MAX_REJECTED_KEPT)
    .map((segment, i) => toComponent(segment, overlapOf(segment), `component-${kept.length + i + 1}`))

  const detectedTracks: DetectedTrack[] = kept.map(({ segment, overlap }, i) => {
    const xs = segment.indexes.map((index) => index % width)
    const ys = segment.indexes.map((index) => Math.floor(index / width))
    const signal = Float32Array.from(segment.indexes, (index) => luminance[index] - stats.median)
    const track = measureTrack(`track-component-${i + 1}`, `component-${i + 1}`, xs, ys, signal)
    return overlap !== undefined ? { ...track, hotPixelOverlap: overlap } : track
  })

  const primary = kept[0]?.segment
  const track = detectedTracks[0]
  const noiseScore = clamp(backgroundStd(luminance, stats.growThreshold) / NOISE_STD_NORMALIZER)
  const keptPixels = [...acceptedComponents, ...rejectedComponents].flatMap((component) => component.pixels)

  const thresholdSignal: ThresholdSignal = {
    stats,
    foreground: {
      width,
      height,
      threshold: stats.threshold,
      pixels: keptPixels,
      count: segmentation.foregroundCount,
      ratio: Number((segmentation.foregroundCount / Math.max(1, width * height)).toFixed(8)),
      truncated: keptPixels.length < segmentation.foregroundCount,
    },
    components: {
      components: [...acceptedComponents, ...rejectedComponents],
      acceptedComponents,
      rejectedComponents,
      filteredCount: segmentation.rejected.length,
      totalAccepted: segmentation.accepted.length,
      totalRejected: segmentation.rejected.length,
      minPixelCount: DEFAULT_MIN_COMPONENT_PIXELS,
      connectivity: DEFAULT_COMPONENT_CONNECTIVITY,
      sortBy: DEFAULT_COMPONENT_SORT,
    },
    detectedTracks,
  }

  if (!primary || !track) {
    // Nothing above threshold: geometry does not exist, so it is reported as unmeasured rather than guessed.
    return {
      features: {
        brightness: 0, length: 0, width: 0, linearity: 0, curvature: 0,
        scatterScore: 0, clusterScore: 0, rarityScore: 0, noiseScore: round4(noiseScore),
      },
      thresholdSignal,
      unmeasuredFeatures: [
        'brightness', 'length', 'width', 'linearity', 'curvature', 'scatterScore', 'clusterScore', 'rarityScore',
      ],
      primaryIndexes: null,
    }
  }

  const headroom = Math.max(1, LUMINANCE_MAX - stats.median)
  const totalSignal = [...segmentation.accepted, ...segmentation.rejected]
    .reduce((sum, segment) => sum + segment.totalSignal, 0)
  const fill = primary.pixelCount / ((track.lengthPx + 1) * (track.widthPx + 1))
  const roundness = (track.widthPx + 1) / (track.lengthPx + 1)

  return {
    features: {
      // Mean and peak contrast of the primary candidate against the background
      brightness: round4(clamp(
        0.5 * ((primary.meanLuminance - stats.median) / headroom) + 0.5 * ((primary.maxLuminance - stats.median) / headroom),
      )),
      length: round4(normalizeExtent(track.lengthPx)),
      width: round4(normalizeExtent(track.widthPx)),
      linearity: track.linearity,
      curvature: track.curvature,
      // Share of the frame's signal that lies OUTSIDE the primary candidate
      scatterScore: round4(clamp(1 - (primary.totalSignal / Math.max(1e-6, totalSignal)))),
      // Filled × round × big enough to be more than a dot
      clusterScore: round4(clamp(fill) * clamp(roundness) * (primary.pixelCount / (primary.pixelCount + CLUSTER_HALF_COUNT))),
      rarityScore: 0,
      noiseScore: round4(noiseScore),
    },
    thresholdSignal,
    // Rarity needs a population to compare against; see core/memory/rarityBaseline.ts
    unmeasuredFeatures: ['rarityScore'],
    primaryIndexes: primary.indexes,
  }
}
