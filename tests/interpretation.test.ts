// The rules that keep the app from overclaiming: caution, similarity, rarity, wording.

import { describe, expect, it } from 'vitest'
import { DarkCalibration } from '../src/core/calibration/darkCalibration'
import { buildObservationCrystal } from '../src/core/buildObservationCrystal'
import { interpretObservation } from '../src/core/interpretObservation'
import { buildHotPixelLookup } from '../src/core/measurement/hotPixels'
import { findSimilarCrystals, vectorFromCrystal } from '../src/core/memory/similarCrystals'
import { MIN_RARITY_BASELINE } from '../src/core/memory/rarityBaseline'
import { buildInputFromCameraFrame, detectNextEvent } from '../src/core/observation/detectObservationEvent'
import { createRecurrenceEntry, createReviewEntry, needsRecheck } from '../src/core/revision/review'
import type { CalibrationUse, ObservationCrystal, ObservationInput, ReviewLabel } from '../src/types/observation'
import { darkFrame, drawDisc, drawLine, H, lightPixel, W } from './frames'

const PNG = 'data:image/png;base64,AAAA'
const NONE: CalibrationUse = { status: 'none', reason: 'No dark calibration.' }
const APPLIED: CalibrationUse = { status: 'applied', reason: 'Dark baseline applied.', frameCount: 40, deviceProfileId: 'p1' }

const camera = (luminance: Float32Array, calibration = NONE, hot?: ReturnType<typeof buildHotPixelLookup>) =>
  buildInputFromCameraFrame({ luminance, width: W, height: H, rawImageUri: PNG, cameraLabel: 'cam', exposureMs: 0 }, calibration, hot)

const trackFrame = (seed: number, dx = 0, length = 40) => {
  const frame = darkFrame(seed)
  drawLine(frame, 60 + dx, 80, 60 + dx + length, 80 + length / 2)
  return frame
}
const blobFrame = (seed: number, r = 6) => { const f = darkFrame(seed); drawDisc(f, 150, 120, r); return f }

let serial = 0
function save(input: ObservationInput, archive: ObservationCrystal[] = [], review?: ReviewLabel): ObservationCrystal {
  const { result, guide, homeCheck, similarContext } = interpretObservation(input, archive)
  const crystal = { ...buildObservationCrystal(result, guide, homeCheck, similarContext), id: `c${serial += 1}` }
  return review ? { ...crystal, revisionHistory: [createReviewEntry(crystal.id, { label: review })] } : crystal
}

const temporal = (recurrenceCount = 0): ObservationInput['temporal'] =>
  ({ transientScore: 1, previousMean: 6, currentMean: 180, frameGapMs: 500, globalChangeRatio: 0, recurrenceCount })

describe('evidence limits', () => {
  it('never calls a perfect-looking track risk-free, and trusts it more with every check made', () => {
    const plain = interpretObservation(camera(trackFrame(1)), []).result.stateVector
    const calibrated = interpretObservation(camera(trackFrame(1), APPLIED), []).result.stateVector
    const both = interpretObservation({ ...camera(trackFrame(1), APPLIED), temporal: temporal() }, []).result.stateVector
    expect(plain.artifactRisk).toBeGreaterThanOrEqual(0.4)
    expect(plain.confidence).toBeLessThanOrEqual(0.55)
    expect(calibrated.artifactRisk).toBeLessThan(plain.artifactRisk)
    expect(both.artifactRisk).toBeLessThan(calibrated.artifactRisk)
    expect(both.artifactRisk).toBeGreaterThan(0.1)
    expect(both.confidence).toBeLessThanOrEqual(0.8)
  })

  it('never marks an uncalibrated frame or a sample as a priority candidate', () => {
    expect(interpretObservation(camera(trackFrame(2)), []).homeCheck.keepAsStrongCandidate).toBe(false)
    for (let i = 0; i < 5; i += 1) {
      const { homeCheck, result } = interpretObservation(detectNextEvent(i).event, [])
      expect(homeCheck.keepAsStrongCandidate).toBe(false)
      expect(result.stateVector.confidence).toBeLessThanOrEqual(0.5)
    }
  })

  it('has nothing to say about an empty frame', () => {
    const { result, homeCheck, guide } = interpretObservation(camera(darkFrame(3)), [])
    expect(result.qualityAssessment.flags).toContain('no-candidate')
    expect(result.stateVector.particleLikelihood).toBe(0)
    expect(homeCheck.keepAsStrongCandidate).toBe(false)
    expect(guide.quickGuide).toMatch(/No candidate/)
  })

  it('raises artifact risk when the candidate lies on calibrated hot pixels', () => {
    const calibration = new DarkCalibration(W, H)
    const hotFrame = (seed: number) => {
      const f = darkFrame(seed)
      for (const x of [200, 201, 202]) lightPixel(f, x, 50, 200)
      return f
    }
    for (let i = 0; i < 40; i += 1) calibration.addFrame(hotFrame(100 + i))
    const built = calibration.build('p1', 'b1', '2026-01-01T00:00:00.000Z')
    if (!built.ok) throw new Error(built.reason)
    const { result, homeCheck } = interpretObservation(camera(hotFrame(999), APPLIED, buildHotPixelLookup(built.model)), [])
    expect(result.qualityAssessment.flags).toContain('hot-pixel-overlap-high')
    expect(result.stateVector.artifactRisk).toBeGreaterThan(0.5)
    expect(homeCheck).toMatchObject({ cautionUp: true, softenClaim: true, keepAsStrongCandidate: false })
  })

  it('withdraws the priority mark when the same place flashes again', () => {
    const base = camera(trackFrame(4), APPLIED)
    const once = interpretObservation({ ...base, temporal: temporal(0) }, [])
    const again = interpretObservation({ ...base, qualityAssessment: undefined, temporal: temporal(1) }, [])
    expect(once.homeCheck.keepAsStrongCandidate).toBe(true)
    expect(again.homeCheck.keepAsStrongCandidate).toBe(false)
    expect(again.result.stateVector.artifactRisk).toBeGreaterThan(once.result.stateVector.artifactRisk)
  })
})

describe('similar events', () => {
  const target = () => ({ ...camera(trackFrame(10), APPLIED), temporal: temporal() })

  it('ranks the same shape above a different one and explains why', () => {
    const track = save({ ...camera(trackFrame(11, 30), APPLIED), temporal: temporal() })
    const blob = save({ ...camera(blobFrame(12), APPLIED), temporal: temporal() })
    const matches = interpretObservation(target(), [blob, track]).similar
    expect(matches[0].crystal.id).toBe(track.id)
    expect(matches[0].keyMatches.length).toBeGreaterThan(0)
    expect(matches.some((m) => m.crystal.id === blob.id)).toBe(false)
  })

  it('excludes the event itself and never mixes samples with real measurements', () => {
    const real = save(target())
    const sample = save(detectNextEvent(0).event)
    expect(findSimilarCrystals(vectorFromCrystal(real), [real, sample], { excludeId: real.id })).toEqual([])
  })

  it('lets reviews lower a claim but never raise one', () => {
    const alone = interpretObservation(target(), []).homeCheck
    expect(alone.keepAsStrongCandidate).toBe(true)
    const archiveOf = (label?: ReviewLabel) => [11, 12, 13].map((s) => save({ ...camera(trackFrame(s), APPLIED), temporal: temporal() }, [], label))
    const artifact = interpretObservation(target(), archiveOf('likely-artifact'))
    expect(artifact.similarContext.stance).toBe('artifact-leaning')
    expect(artifact.homeCheck).toMatchObject({ cautionUp: true, softenClaim: true, keepAsStrongCandidate: false })
    expect(artifact.guide.cautionNotes.join(' ')).toMatch(/artifact/)

    const uncalibrated = camera(trackFrame(10))
    for (const label of ['candidate-worth-recheck', 'interesting-unknown', undefined] as const) {
      const { homeCheck, result } = interpretObservation(uncalibrated, archiveOf(label))
      expect(homeCheck.keepAsStrongCandidate).toBe(false)
      expect(result.stateVector).toEqual(interpretObservation(uncalibrated, []).result.stateVector)
    }
  })

  it('reports contradictory reviews as contradictory', () => {
    const a = save({ ...camera(trackFrame(11), APPLIED), temporal: temporal() }, [], 'likely-artifact')
    const b = save({ ...camera(trackFrame(12), APPLIED), temporal: temporal() }, [], 'candidate-worth-recheck')
    expect(interpretObservation(target(), [a, b]).similarContext.stance).toBe('conflicting')
  })
})

describe('rarity', () => {
  it('is not measured until enough comparable events exist, then ranks an odd shape high', () => {
    const archive: ObservationCrystal[] = []
    for (let i = 0; i < MIN_RARITY_BASELINE - 1; i += 1) archive.push(save(camera(trackFrame(20 + i, i))))
    const early = interpretObservation(camera(blobFrame(50)), archive).result.input
    expect(early.unmeasuredFeatures).toContain('rarityScore')
    archive.push(save(camera(trackFrame(40, 5))), save(camera(trackFrame(41, 7))))
    const odd = interpretObservation(camera(blobFrame(50)), archive).result.input
    const usual = interpretObservation(camera(trackFrame(51, 3)), archive).result.input
    expect(odd.unmeasuredFeatures).not.toContain('rarityScore')
    expect(odd.features.rarityScore).toBeGreaterThan(0.85)
    expect(odd.features.rarityScore).toBeGreaterThan(usual.features.rarityScore)
  })
})

describe('reviews', () => {
  it('the latest review decides about rechecking, a recurrence note does not', () => {
    const crystal = { ...save(camera(trackFrame(60))), recheckFlag: true }
    expect(needsRecheck(crystal)).toBe(true)
    const reviewed = { ...crystal, revisionHistory: [createReviewEntry(crystal.id, { label: 'likely-artifact' }), createRecurrenceEntry(crystal.id)] }
    expect(needsRecheck(reviewed)).toBe(false)
  })
})

describe('wording', () => {
  // Statements of detection. Negated forms ("does not confirm") are allowed.
  const FORBIDDEN = [
    /cosmic ray (was )?(detected|captured|observed)/i, /muon (was )?(detected|captured|observed)/i,
    /particle (was )?(detected|captured|observed|confirmed)/i, /confirmed (particle|muon|cosmic ray|detection)/i,
    /\bproves\b/i, /\bis (a )?(particle|muon|cosmic ray)\b/i, /\bdetected a (particle|muon|cosmic)/i,
  ]
  it('no generated text claims a detection', () => {
    const inputs: ObservationInput[] = [
      ...[0, 1, 2, 3, 4].map((i) => detectNextEvent(i).event),
      camera(darkFrame(70)), camera(trackFrame(71)), camera(trackFrame(71), APPLIED), camera(blobFrame(72)),
      camera(blobFrame(73, 1), APPLIED), camera(darkFrame(74, { level: 130 })), camera(darkFrame(75, { level: 60 })),
      { ...camera(trackFrame(76), APPLIED), temporal: temporal() }, { ...camera(trackFrame(76), APPLIED), qualityAssessment: undefined, temporal: temporal(2) },
    ]
    for (const input of inputs) {
      const crystal = save(input)
      const text = JSON.stringify({ ...crystal, rawImageUri: '' })
      for (const pattern of FORBIDDEN) expect(text).not.toMatch(pattern)
      expect(crystal.guideBundle.cautionNotes.length).toBeGreaterThan(0)
    }
  })
})
