import { describe, expect, it } from 'vitest'
import { DarkCalibration } from '../src/core/calibration/darkCalibration'
import { CALIBRATION_MAX_AGE_MS, resolveCalibration } from '../src/core/calibration/resolveCalibration'
import { analyzeFrame } from '../src/core/measurement/analyzeFrame'
import { buildHotPixelLookup } from '../src/core/measurement/hotPixels'
import { SessionAnalyzer, type FrameVerdict } from '../src/core/session/sessionAnalyzer'
import type { BackgroundModel, DeviceProfile } from '../src/types/observation'
import { darkFrame, drawLine, H, lightPixel, rng, W } from './frames'

const HOT = [{ x: 40, y: 50 }, { x: 41, y: 50 }, { x: 200, y: 180 }]
const FLICKER = { x: 90, y: 30 }

function sensorFrame(seed: number, flickerOn: boolean): Float32Array {
  const frame = darkFrame(seed)
  for (const { x, y } of HOT) lightPixel(frame, x, y, 200)
  if (flickerOn) { lightPixel(frame, FLICKER.x, FLICKER.y, 160); lightPixel(frame, FLICKER.x + 1, FLICKER.y, 150) }
  return frame
}

function calibrate(): BackgroundModel {
  const calibration = new DarkCalibration(W, H)
  for (let i = 0; i < 40; i += 1) {
    const frame = sensorFrame(1000 + i, i % 9 === 0)
    if (i === 12) drawLine(frame, 250, 60, 270, 70) // a genuine one-off during calibration
    expect(calibration.addFrame(frame)).toEqual({ ok: true })
  }
  const built = calibration.build('device-1', 'baseline-1', '2026-01-01T00:00:00.000Z')
  if (!built.ok) throw new Error(built.reason)
  return built.model
}

describe('dark calibration', () => {
  it('finds hot and unstable pixels and ignores a one-off event', () => {
    const model = calibrate()
    expect(model.hotPixelMask.map(({ x, y }) => ({ x, y }))).toEqual(HOT)
    expect(model.unstablePixelMask.map(({ x, y }) => ({ x, y }))).toEqual([FLICKER, { x: FLICKER.x + 1, y: FLICKER.y }])
  })

  it('refuses lit frames, resolution changes and too few frames', () => {
    const calibration = new DarkCalibration(W, H)
    expect(calibration.addFrame(darkFrame(1, { level: 90 })).ok).toBe(false)
    expect(calibration.addFrame(new Float32Array(10)).ok).toBe(false)
    expect(calibration.addFrame(darkFrame(1)).ok).toBe(true)
    expect(calibration.build('d', 'b', '').ok).toBe(false)
  })

  it('applies only a matching, recent baseline', () => {
    const model = calibrate()
    const profile: DeviceProfile = {
      id: 'device-1', deviceLabel: '', userAgent: '', cameraLabel: '', sourceType: 'camera', firstSeenAt: '', baselineIds: [model.id],
    }
    const created = new Date(model.createdAt).getTime()
    const at = (ms: number, width = W) => resolveCalibration(profile, [model], { width, height: H }, created + ms)
    expect(at(1000).use.status).toBe('applied')
    expect(at(CALIBRATION_MAX_AGE_MS + 1).use.status).toBe('stale')
    expect(at(CALIBRATION_MAX_AGE_MS + 1).model).toBeDefined()
    expect(at(1000, 640).use.status).toBe('available')
    expect(at(1000, 640).model).toBeUndefined()
    expect(resolveCalibration(undefined, [model], { width: W, height: H }).use.status).toBe('none')
  })

  it('marks overlap, and ranks a real candidate ahead of a brighter hot pixel', () => {
    const hotPixels = buildHotPixelLookup(calibrate())
    const onlyHot = analyzeFrame(sensorFrame(1, false), W, H, { hotPixels })
    expect(onlyHot.thresholdSignal.detectedTracks![0].hotPixelOverlap).toBeGreaterThan(0.9)

    const frame = sensorFrame(2, false)
    drawLine(frame, 150, 100, 153, 102, 60)
    const mixed = analyzeFrame(frame, W, H, { hotPixels })
    expect(mixed.thresholdSignal.detectedTracks![0].hotPixelOverlap).toBe(0)
    expect(mixed.thresholdSignal.detectedTracks!.length).toBe(2) // the hot one is kept, not discarded
  })
})

describe('session analyzer', () => {
  const run = (analyzer: SessionAnalyzer, frames: Float32Array[]): FrameVerdict[] =>
    frames.map((frame, i) => analyzer.process(frame, W, H, i * 500))
  const names = (verdicts: FrameVerdict[]) => verdicts.map((v) => (v.kind === 'rejected' ? v.reason : v.kind))

  it('separates a transient from a static hot pixel, even without calibration', () => {
    const event = sensorFrame(3, false)
    drawLine(event, 100, 100, 120, 110)
    const verdicts = run(new SessionAnalyzer(), [sensorFrame(1, false), sensorFrame(2, false), event, sensorFrame(4, false)])
    expect(names(verdicts)).toEqual(['reference', 'static', 'candidate', 'static'])
    const hit = verdicts[2] as Extract<FrameVerdict, { kind: 'candidate' }>
    expect(hit.temporal.transientScore).toBeGreaterThan(0.95)
    expect(hit.analysis.thresholdSignal.detectedTracks![0].lengthPx).toBeGreaterThan(20)
  })

  it('counts a lingering afterimage only once', () => {
    const event = darkFrame(1)
    drawLine(event, 100, 100, 120, 110)
    const after = darkFrame(2)
    drawLine(after, 100, 100, 120, 110, 120)
    expect(names(run(new SessionAnalyzer(), [darkFrame(0), event, after]))).toEqual(['reference', 'candidate', 'static'])
  })

  it('flags a second flash at the same place as recurring', () => {
    const verdicts = run(new SessionAnalyzer(), [darkFrame(0), sensorless(1), darkFrame(2), sensorless(3)])
    expect(names(verdicts)).toEqual(['reference', 'candidate', 'empty', 'recurring'])
    function sensorless(seed: number) {
      const frame = darkFrame(seed)
      lightPixel(frame, FLICKER.x, FLICKER.y, 160)
      lightPixel(frame, FLICKER.x + 1, FLICKER.y, 150)
      return frame
    }
  })

  it('rejects light changes and lit scenes', () => {
    const flash = darkFrame(2)
    for (let y = 40; y < 100; y += 1) for (let x = 40; x < 100; x += 1) flash[(y * W) + x] = 60 + ((x + y) % 3)
    drawLine(flash, 200, 200, 210, 200, 255)
    expect(names(run(new SessionAnalyzer(), [darkFrame(1), flash]))[1]).not.toBe('candidate')
    expect(names(run(new SessionAnalyzer(), [darkFrame(1), darkFrame(2, { level: 120 })]))[1]).toBe('notDark')
  })

  it('finds injected tracks among noise and known defects: high recall, no false candidates', () => {
    const analyzer = new SessionAnalyzer(buildHotPixelLookup(calibrate()))
    const random = rng(99)
    let injected = 0, found = 0, falseCandidates = 0
    for (let i = 0; i < 400; i += 1) {
      const frame = sensorFrame(5000 + i, i % 7 === 0)
      const hasTrack = i > 0 && i % 10 === 5
      if (hasTrack) {
        injected += 1
        const x = 20 + random() * 260, y = 20 + random() * 190, a = random() * Math.PI, half = 2 + random() * 8
        drawLine(frame, x - half * Math.cos(a), y - half * Math.sin(a), x + half * Math.cos(a), y + half * Math.sin(a), 40 + random() * 150)
      }
      const { kind } = analyzer.process(frame, W, H, i * 500)
      if (kind === 'candidate') { if (hasTrack) found += 1; else falseCandidates += 1 }
    }
    expect(falseCandidates).toBe(0)
    expect(found / injected).toBeGreaterThanOrEqual(0.95)
  })
})
