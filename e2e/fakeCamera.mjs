// Writes a Y4M file that Chromium can play as its camera: dark noise, fixed hot pixels, brief tracks.

import { closeSync, openSync, writeSync } from 'node:fs'

const FPS = 10
/** The first two touch, so together they are large enough to be taken for a candidate. */
export const HOT_PIXELS = [[100, 80], [101, 80], [400, 300], [520, 60], [250, 410]]

function rng(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `tracks`: [{ frame, from: [x, y], to: [x, y] }] — each is lit in its one frame only. */
export function writeFakeCamera(path, { width = 640, height = 480, frames, tracks = [] }) {
  const random = rng(75)
  const file = openSync(path, 'w')
  writeSync(file, `YUV4MPEG2 W${width} H${height} F${FPS}:1 Ip A1:1 C420mpeg2\n`)
  const chroma = Buffer.alloc((width * height) / 2, 128)
  for (let f = 0; f < frames; f += 1) {
    const luma = Buffer.alloc(width * height)
    for (let i = 0; i < luma.length; i += 1) {
      const gauss = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
      luma[i] = Math.max(16, Math.min(235, Math.round(22 + (1.5 * gauss))))
    }
    for (const [x, y] of HOT_PIXELS) luma[(y * width) + x] = 200
    for (const { frame, from, to } of tracks) {
      if (frame !== f) continue
      const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2)
      for (let s = 0; s <= steps; s += 1) {
        const x = Math.round(from[0] + ((to[0] - from[0]) * s) / steps)
        const y = Math.round(from[1] + ((to[1] - from[1]) * s) / steps)
        luma[(y * width) + x] = 220
      }
    }
    writeSync(file, 'FRAME\n')
    writeSync(file, luma)
    writeSync(file, chroma)
  }
  closeSync(file)
}
