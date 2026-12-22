// Entry points that turn a Raw source (sample, upload, camera frame, session frame) into an ObservationInput

import type { CalibrationUse, ObservationInput, TemporalEvidence } from '../../types/observation'
import { SAMPLE_OBSERVATION_EVENTS } from './sampleObservationEvents'
import { analyzeImagePixels } from './extractEventFeatures'
import { analyzeFrame, PIXEL_ANALYSIS_VERSION, type FrameAnalysis } from '../measurement/analyzeFrame'
import type { HotPixelLookup } from '../measurement/hotPixels'
import { assessDataQuality } from './assessDataQuality'

/** Get a sample event by index (wraps around) */
export function getSampleEvent(index: number): ObservationInput {
  return SAMPLE_OBSERVATION_EVENTS[index % SAMPLE_OBSERVATION_EVENTS.length]
}

/** Get all sample events */
export function getAllSampleEvents(): ObservationInput[] {
  return [...SAMPLE_OBSERVATION_EVENTS]
}

/** Step through the built-in sample events */
export function detectNextEvent(currentIndex: number): { event: ObservationInput; nextIndex: number } {
  const idx = currentIndex % SAMPLE_OBSERVATION_EVENTS.length
  return { event: SAMPLE_OBSERVATION_EVENTS[idx], nextIndex: idx + 1 }
}

const newId = (prefix: string): string => `${prefix}-${crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`

const withQuality = (input: ObservationInput): ObservationInput => ({ ...input, qualityAssessment: assessDataQuality(input) })

/** Uploaded image → ObservationInput. The image itself is kept untouched as rawImageUri. */
export async function buildInputFromUploadedImage(
  imageUri: string,
  imageWidth: number,
  imageHeight: number,
  notes = 'User-uploaded image',
): Promise<ObservationInput> {
  const measured = await analyzeImagePixels(imageUri, imageWidth, imageHeight)
  return withQuality({
    eventId: newId('uploaded'),
    features: measured.features,
    thresholdSignal: measured.thresholdSignal,
    unmeasuredFeatures: measured.unmeasuredFeatures,
    measuredSource: measured.measuredSource,
    algorithmId: measured.measuredSource === 'pixel-derived' ? 'pixel-threshold-v2' : 'placeholder-v1',
    analysisVersion: measured.analysisVersion,
    calibration: {
      status: 'none',
      reason: 'Calibration belongs to a specific camera and cannot be applied to an uploaded image.',
    },
    context: {
      deviceId: 'uploaded-image',
      sessionId: newId('session-upload'),
      timestamp: new Date().toISOString(),
      exposureMs: 0,
      notes,
    },
    rawImageUri: imageUri,
    sourceType: 'uploaded-image',
    notes,
  })
}

/** One camera frame as grabbed from the video, before any interpretation */
export type CameraFrame = {
  luminance: Float32Array
  width: number
  height: number
  /** Lossless PNG of the same pixels */
  rawImageUri: string
  cameraLabel: string
  /** 0 when the browser does not report it */
  exposureMs: number
}

function buildCameraInput(
  frame: Omit<CameraFrame, 'luminance' | 'width' | 'height'>,
  analysis: FrameAnalysis,
  calibration: CalibrationUse,
  session?: { id: string; temporal: TemporalEvidence },
): ObservationInput {
  const notes = session ? 'Candidate frame frozen during an observation session' : 'Single frame captured from the browser camera'
  return withQuality({
    eventId: newId(session ? 'session' : 'camera'),
    features: analysis.features,
    thresholdSignal: analysis.thresholdSignal,
    unmeasuredFeatures: analysis.unmeasuredFeatures,
    measuredSource: session ? 'temporal-difference' : calibration.status === 'applied' ? 'calibrated-pixel' : 'pixel-derived',
    algorithmId: session ? 'temporal-diff-v1' : 'pixel-threshold-v2',
    analysisVersion: PIXEL_ANALYSIS_VERSION,
    calibration,
    temporal: session?.temporal,
    observationSessionId: session?.id,
    context: {
      deviceId: frame.cameraLabel,
      sessionId: session?.id ?? newId('session-camera'),
      timestamp: new Date().toISOString(),
      exposureMs: frame.exposureMs,
      notes,
    },
    rawImageUri: frame.rawImageUri,
    sourceType: 'camera',
    notes,
  })
}

/** Single camera frame → ObservationInput */
export function buildInputFromCameraFrame(
  frame: CameraFrame, calibration: CalibrationUse, hotPixels?: HotPixelLookup,
): ObservationInput {
  return buildCameraInput(frame, analyzeFrame(frame.luminance, frame.width, frame.height, { hotPixels }), calibration)
}

/** Session candidate → ObservationInput. The frame was already analysed by the SessionAnalyzer. */
export function buildInputFromSessionCandidate(
  frame: Omit<CameraFrame, 'luminance' | 'width' | 'height'>,
  analysis: FrameAnalysis,
  temporal: TemporalEvidence,
  calibration: CalibrationUse,
  sessionId: string,
): ObservationInput {
  return buildCameraInput(frame, analysis, calibration, { id: sessionId, temporal })
}
