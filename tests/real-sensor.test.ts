// Real dark frames (see fixtures/z30/README.md). Synthetic Gaussian noise hides how detection fails:
// real frames are black-clipped, gamma-encoded and interpolated, and their noise reaches much further.

import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { analyzeFrame } from '../src/core/measurement/analyzeFrame'
import { segmentFrame } from '../src/core/measurement/connectedComponents'
import { computeBrightnessStats } from '../src/core/measurement/threshold'
import { SessionAnalyzer } from '../src/core/session/sessionAnalyzer'
import { drawLine } from './frames'

const WIDTH = 640
const HEIGHT = 360
const load = (gain: number) => ['0p0666667', '0p125', '0p166667'].map((time) =>
  Float32Array.from(gunzipSync(readFileSync(new URL(`./fixtures/z30/gain${gain}_${time}s.gray.gz`, import.meta.url)))))

describe.each([8, 32])('real sensor noise at %i× gain', (gain) => {
  const frames = load(gain)

  it('is not mistaken for candidates', () => {
    for (const frame of frames) {
      const sigmaOnly = segmentFrame(frame, WIDTH, HEIGHT, computeBrightnessStats(frame)).accepted.length
      const found = analyzeFrame(frame, WIDTH, HEIGHT).thresholdSignal.components!.totalAccepted!
      expect(found).toBeLessThanOrEqual(3) // real hot pixels, which one frame cannot rule out
      expect(sigmaOnly).toBeGreaterThan(found) // what a plain 6 sigma cut would have reported
    }
  })

  it('gives no session candidate, while a brief bright track is still found', () => {
    const session = new SessionAnalyzer()
    frames.forEach((frame, i) => expect(session.process(frame, WIDTH, HEIGHT, i * 500).kind).not.toBe('candidate'))

    let found = 0
    for (let i = 0; i < 20; i += 1) {
      const withTrack = frames[2].slice()
      drawLine(withTrack, 60 + i * 24, 40 + i * 12, 90 + i * 24, 55 + i * 12, 220, WIDTH)
      const fresh = new SessionAnalyzer()
      fresh.process(frames[1], WIDTH, HEIGHT, 0)
      if (fresh.process(withTrack, WIDTH, HEIGHT, 500).kind === 'candidate') found += 1
    }
    expect(found).toBeGreaterThanOrEqual(18)
  })
})
