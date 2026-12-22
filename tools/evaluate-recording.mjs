// Run the app's own detector over a recording of a covered camera.
//
//   node tools/evaluate-recording.mjs <video> [--fps 2] [--calibrate 60] [--start 0] [--limit <frames>]
//
// The first --calibrate frames build the dark calibration, the rest is treated as one observation session.
// Every 20th frame is also tested with drawn tracks, which shows what the noise of this camera hides.
// Needs ffmpeg. Record without lossy compression, for example with -c:v ffv1.

import { spawn, spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    fps: { type: 'string', default: '2' },
    calibrate: { type: 'string', default: '60' },
    start: { type: 'string', default: '0' },
    limit: { type: 'string', default: 'Infinity' },
  },
})
const file = positionals[0]
if (!file) throw new Error('Give the recording as the first argument.')
const fps = Number(values.fps)
const calibrationFrames = Number(values.calibrate)
const limit = Number(values.limit)

const probe = spawnSync('ffprobe', [
  '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file,
], { encoding: 'utf8' })
if (probe.status !== 0) throw new Error(probe.stderr || String(probe.error))
const [width, height] = probe.stdout.trim().split(',').map(Number)

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const load = (path) => vite.ssrLoadModule(`/src/core/${path}.ts`)
const { SessionAnalyzer } = await load('session/sessionAnalyzer')
const { DarkCalibration } = await load('calibration/darkCalibration')
const { buildHotPixelLookup } = await load('measurement/hotPixels')
const { analyzeFrame } = await load('measurement/analyzeFrame')
const { rgbaToLuminance } = await load('measurement/luminance')

async function* readFrames() {
  const ffmpeg = spawn('ffmpeg', [
    '-v', 'error', '-ss', values.start, '-i', file, '-vf', `fps=${fps}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-',
  ], { stdio: ['ignore', 'pipe', 'inherit'] })
  const frame = new Uint8ClampedArray(width * height * 4)
  let filled = 0
  try {
    for await (const chunk of ffmpeg.stdout) {
      for (let at = 0; at < chunk.length;) {
        const size = Math.min(chunk.length - at, frame.length - filled)
        frame.set(chunk.subarray(at, at + size), filled)
        at += size
        filled += size
        if (filled < frame.length) continue
        filled = 0
        yield rgbaToLuminance(frame, width, height)
      }
    }
  } finally {
    ffmpeg.kill()
  }
}

const TRACK_BRIGHTNESS = [60, 90, 120, 160, 200, 250]
function withTrack(luminance, brightness, seed) {
  const frame = luminance.slice()
  const left = Math.floor((width - 40) * ((seed * 0.618) % 1))
  const top = Math.floor((height - 20) * ((seed * 0.414) % 1))
  for (let step = 0; step <= 60; step += 1) {
    const index = (Math.round(top + (step * 0.25)) * width) + Math.round(left + (step * 0.5))
    frame[index] = Math.max(frame[index], brightness)
  }
  return { frame, x: left + 15, y: top + 7.5 }
}

const calibration = new DarkCalibration(width, height)
const refused = {}
const verdicts = {}
const candidates = []
const thresholds = []
const found = Object.fromEntries(TRACK_BRIGHTNESS.map((b) => [b, 0]))
let hotPixels
let baseline = null
let session = null
let previous = null
let count = 0
let sessionFrames = 0
let trackTests = 0

for await (const luminance of readFrames()) {
  if (count >= limit) break
  count += 1
  if (count <= calibrationFrames) {
    const added = calibration.addFrame(luminance)
    if (!added.ok) refused[added.reason] = (refused[added.reason] ?? 0) + 1
    continue
  }
  if (!session) {
    const built = calibrationFrames > 0 ? calibration.build('recording', 'recording', new Date().toISOString()) : null
    if (built?.ok) {
      hotPixels = buildHotPixelLookup(built.model)
      baseline = { hot: built.model.hotPixelMask.length, unstable: built.model.unstablePixelMask.length }
    } else if (built) baseline = { failed: built.reason }
    session = new SessionAnalyzer(hotPixels)
  }
  const atMs = (count * 1000) / fps
  const verdict = session.process(luminance, width, height, atMs)
  const key = verdict.reason ?? verdict.kind
  verdicts[key] = (verdicts[key] ?? 0) + 1
  if (verdict.kind === 'candidate') {
    const { stats, components } = verdict.analysis.thresholdSignal
    const [main] = components.acceptedComponents
    candidates.push({
      second: Number(values.start) + ((count - 1) / fps),
      x: Math.round(main.centroid.x), y: Math.round(main.centroid.y),
      pixels: main.pixelCount, brightest: Math.round(main.maxLuminance), threshold: Math.round(stats.threshold),
    })
  }
  if (previous && sessionFrames % 20 === 0) {
    const { stats } = analyzeFrame(luminance, width, height, { hotPixels }).thresholdSignal
    thresholds.push({ median: stats.median, threshold: stats.threshold })
    trackTests += 1
    for (const brightness of TRACK_BRIGHTNESS) {
      const { frame, x, y } = withTrack(luminance, brightness, trackTests)
      const pair = new SessionAnalyzer(hotPixels)
      pair.process(previous, width, height, 0)
      const result = pair.process(frame, width, height, 1000 / fps)
      const at = result.kind === 'candidate' && result.analysis.thresholdSignal.components.acceptedComponents[0].centroid
      if (at && Math.hypot(at.x - x, at.y - y) < 12) found[brightness] += 1
    }
  }
  previous = luminance
  sessionFrames += 1
}
await vite.close()

const range = (key) => {
  const sorted = thresholds.map((t) => t[key]).sort((a, b) => a - b)
  return sorted.length ? [sorted[0], sorted[sorted.length >> 1], sorted[sorted.length - 1]].map((v) => Number(v.toFixed(1))) : null
}
console.log(JSON.stringify({
  file, width, height, fps,
  calibration: { frames: Math.min(count, calibrationFrames), ...baseline, refused },
  session: { frames: sessionFrames, hours: Number((sessionFrames / fps / 3600).toFixed(3)), verdicts },
  backgroundMinMedianMax: range('median'),
  thresholdMinMedianMax: range('threshold'),
  tracksFoundPercent: trackTests
    ? Object.fromEntries(Object.entries(found).map(([b, n]) => [b, Math.round((100 * n) / trackTests)])) : null,
  candidates,
}, null, 2))
