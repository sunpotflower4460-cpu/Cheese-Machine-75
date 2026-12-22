// 写像 M2: Raw image → Measured features
// Real pixels go through core/measurement/analyzeFrame. If the image cannot be read at all,
// dimension-derived placeholder values are returned and labelled as such.

import type { EventFeatures, MeasuredSource, ThresholdSignal } from '../../types/observation'
import { loadImagePixels } from '../measurement/imageLoader'
import { analyzeFrame, PIXEL_ANALYSIS_VERSION } from '../measurement/analyzeFrame'
import {
  DEFAULT_COMPONENT_CONNECTIVITY,
  DEFAULT_COMPONENT_SORT,
  DEFAULT_MIN_COMPONENT_PIXELS,
} from '../measurement/connectedComponents'

/** Clamp a value between 0 and 1 */
const clamp = (v: number): number => Math.max(0, Math.min(1, v))

function buildDimensionFeatures(width: number, height: number): EventFeatures {
  const safeWidth = Math.max(1, width)
  const safeHeight = Math.max(1, height)
  const aspectRatio = safeWidth / safeHeight
  const linearity = clamp(0.5 + (aspectRatio > 1 ? 0.15 : -0.1))
  const length = clamp(0.4 + Math.min(Math.max(aspectRatio - 0.5, 0), 1) * 0.3)

  return {
    brightness: 0.5,
    length,
    width: clamp(0.2 - (linearity - 0.5) * 0.2),
    linearity,
    curvature: 0.2,
    scatterScore: 0.25,
    clusterScore: 0.2,
    rarityScore: 0.5,
    noiseScore: 0.3,
  }
}

function buildPlaceholderThresholdSignal(
  width: number,
  height: number,
  extractionError?: string,
): ThresholdSignal {
  return {
    stats: {
      mean: 0,
      median: 0,
      std: 0,
      max: 0,
      min: 0,
      threshold: 0,
    },
    foreground: {
      width: Math.max(1, width),
      height: Math.max(1, height),
      threshold: 0,
      pixels: [],
      count: 0,
      ratio: 0,
    },
    components: {
      components: [],
      acceptedComponents: [],
      rejectedComponents: [],
      filteredCount: 0,
      minPixelCount: DEFAULT_MIN_COMPONENT_PIXELS,
      connectivity: DEFAULT_COMPONENT_CONNECTIVITY,
      sortBy: DEFAULT_COMPONENT_SORT,
    },
    detectedTracks: [],
    extractionError,
  }
}

export type MeasuredBundle = {
  features: EventFeatures
  thresholdSignal: ThresholdSignal
  measuredSource: Extract<MeasuredSource, 'pixel-derived' | 'placeholder-dimension'>
  unmeasuredFeatures: Array<keyof EventFeatures>
  analysisVersion: string
}

export function extractEventFeatures(raw: Partial<EventFeatures>): EventFeatures {
  return {
    brightness: clamp(raw.brightness ?? 0.5),
    length: clamp(raw.length ?? 0.3),
    width: clamp(raw.width ?? 0.15),
    linearity: clamp(raw.linearity ?? 0.5),
    curvature: clamp(raw.curvature ?? 0.2),
    scatterScore: clamp(raw.scatterScore ?? 0.2),
    clusterScore: clamp(raw.clusterScore ?? 0.2),
    rarityScore: clamp(raw.rarityScore ?? 0.3),
    noiseScore: clamp(raw.noiseScore ?? 0.3),
  }
}

export async function analyzeImagePixels(imageUri: string, width: number, height: number): Promise<MeasuredBundle> {
  try {
    const loaded = await loadImagePixels(imageUri)
    const { features, thresholdSignal, unmeasuredFeatures } = analyzeFrame(loaded.luminance, loaded.width, loaded.height)
    return {
      features, thresholdSignal, unmeasuredFeatures,
      measuredSource: 'pixel-derived',
      analysisVersion: PIXEL_ANALYSIS_VERSION,
    }
  } catch (error) {
    const reason = error instanceof Error ? `: ${error.message}` : '.'
    return {
      features: buildDimensionFeatures(width, height),
      thresholdSignal: buildPlaceholderThresholdSignal(
        width, height, `Pixel analysis failed; using placeholder dimension features${reason}`,
      ),
      measuredSource: 'placeholder-dimension',
      unmeasuredFeatures: Object.keys(buildDimensionFeatures(width, height)) as Array<keyof EventFeatures>,
      analysisVersion: PIXEL_ANALYSIS_VERSION,
    }
  }
}
