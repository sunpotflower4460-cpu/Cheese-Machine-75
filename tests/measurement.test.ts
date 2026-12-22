import { describe, expect, it } from 'vitest'
import { analyzeFrame, normalizeExtent } from '../src/core/measurement/analyzeFrame'
import { computeBrightnessStats } from '../src/core/measurement/threshold'
import { classifyMorphology } from '../src/core/morphology/classifyMorphology'
import { darkFrame, drawArc, drawDisc, drawLine, H, lightPixel, W } from './frames'

const shapeOf = (frame: Float32Array) => {
  const analysis = analyzeFrame(frame, W, H)
  return { ...analysis, morphology: classifyMorphology({ ...analysis, measuredSource: 'pixel-derived' }).morphologyClass }
}

describe('background threshold', () => {
  it('recovers level and sigma of the noise, and is not moved by a bright event', () => {
    const clean = computeBrightnessStats(darkFrame(1, { level: 30, noise: 4 }))
    const frame = darkFrame(1, { level: 30, noise: 4 })
    drawDisc(frame, 100, 100, 20, 250)
    const withEvent = computeBrightnessStats(frame)
    expect(clean.median).toBeCloseTo(30, 0)
    expect(clean.sigma).toBeGreaterThan(3)
    expect(clean.sigma).toBeLessThan(5)
    expect(Math.abs(withEvent.threshold - clean.threshold)).toBeLessThanOrEqual(2)
  })

  it('reports no candidate in 200 noise-only frames (15 megapixels)', () => {
    let candidates = 0
    for (let seed = 0; seed < 200; seed += 1) {
      const { primaryIndexes } = analyzeFrame(darkFrame(seed, { level: 20, noise: 5 }), W, H)
      if (primaryIndexes) candidates += 1
    }
    expect(candidates).toBe(0)
  })
})

describe('geometry', () => {
  it.each([0, 15, 45, 80, 90, 135])('measures a 40 px straight line at %i°', (degrees) => {
    const frame = darkFrame(degrees + 1)
    const a = (degrees * Math.PI) / 180
    drawLine(frame, 160 - 20 * Math.cos(a), 120 - 20 * Math.sin(a), 160 + 20 * Math.cos(a), 120 + 20 * Math.sin(a))
    const { thresholdSignal, features, morphology } = shapeOf(frame)
    const track = thresholdSignal.detectedTracks![0]
    expect(track.lengthPx).toBeGreaterThan(38)
    expect(track.lengthPx).toBeLessThan(43)
    const delta = Math.abs(((((track.principalAxis.angleRad - a) % Math.PI) + Math.PI * 1.5) % Math.PI) - Math.PI / 2)
    expect(delta).toBeLessThan(0.05)
    expect(features.curvature).toBeLessThan(0.1)
    expect(morphology).toBe('track')
  })

  it('gives the same length regardless of frame size', () => {
    const big = darkFrame(3, { width: 1280, height: 720 })
    drawLine(big, 400, 300, 440, 300, 180, 1280)
    const small = darkFrame(3)
    drawLine(small, 100, 100, 140, 100)
    expect(analyzeFrame(big, 1280, 720).features.length).toBeCloseTo(analyzeFrame(small, W, H).features.length, 2)
    expect(normalizeExtent(24)).toBe(0.5)
  })

  it('measures curvature as sagitta over half-chord', () => {
    for (const sweep of [1, 1.6, 2.2]) {
      const frame = darkFrame(4)
      drawArc(frame, 160, 120, 30, 0.3, sweep)
      const expected = (1 - Math.cos(sweep / 2)) / Math.sin(sweep / 2)
      expect(analyzeFrame(frame, W, H).features.curvature).toBeCloseTo(expected, 1)
    }
  })

  it('tells arc, blob and dot apart', () => {
    const arc = darkFrame(5)
    drawArc(arc, 160, 120, 25, 0, 2.4)
    const blob = darkFrame(6)
    drawDisc(blob, 160, 120, 6)
    const dot = darkFrame(7)
    drawLine(dot, 160, 120, 161, 121)
    expect(shapeOf(arc).morphology).toBe('worm')
    expect(shapeOf(blob).morphology).toBe('cluster')
    expect(shapeOf(dot).morphology).toBe('spot')
  })

  it('keeps the faint tail of a track (hysteresis)', () => {
    const frame = darkFrame(8, { level: 5, noise: 0 })
    drawLine(frame, 100, 100, 110, 100, 200)
    drawLine(frame, 111, 100, 120, 100, 15) // below the seed threshold, above the grow threshold
    expect(analyzeFrame(frame, W, H).thresholdSignal.detectedTracks![0].lengthPx).toBeCloseTo(20, 0)
  })

  it('reports geometry as unmeasured when nothing is found', () => {
    const { features, unmeasuredFeatures, morphology } = shapeOf(darkFrame(9))
    expect(features.length).toBe(0)
    expect(unmeasuredFeatures).toContain('length')
    expect(morphology).toBe('unknown')
  })

  it('caps stored pixels but not counts on a very bright scene', () => {
    const frame = darkFrame(10)
    drawDisc(frame, 160, 120, 60, 250)
    const { thresholdSignal } = analyzeFrame(frame, W, H)
    expect(thresholdSignal.foreground.count).toBeGreaterThan(11000)
    expect(thresholdSignal.foreground.pixels.length).toBeLessThanOrEqual(4000)
    expect(thresholdSignal.foreground.truncated).toBe(true)
    expect(thresholdSignal.detectedTracks![0].lengthPx).toBeGreaterThan(115)
  })

  it('rejects a single bright pixel but records it', () => {
    const frame = darkFrame(11)
    lightPixel(frame, 50, 60, 220)
    const { primaryIndexes, thresholdSignal } = analyzeFrame(frame, W, H)
    expect(primaryIndexes).toBeNull()
    expect(thresholdSignal.components!.rejectedComponents[0].centroid).toEqual({ x: 50, y: 60 })
  })
})
