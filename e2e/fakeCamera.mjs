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

/**
 * Camera for browsers that cannot play a file as one: runs inside the page and replaces getUserMedia
 * with a canvas stream of the same scene. Permission prompts and camera hardware are not covered.
 */
export function installCanvasCamera({ hotPixels, tracks, frames, width = 640, height = 480 }) {
  // On the prototype: WebKit may recreate the navigator.mediaDevices object and lose a property set on it.
  MediaDevices.prototype.getUserMedia = async () => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    // WebKit only delivers frames of a canvas that is part of the page.
    canvas.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.01;pointer-events:none'
    document.body.append(canvas)
    const context = canvas.getContext('2d')
    const image = context.createImageData(width, height)
    let frame = 0
    const set = (x, y, value) => image.data.fill(value, ((y * width) + x) * 4, (((y * width) + x) * 4) + 3)
    const draw = () => {
      for (let i = 0; i < image.data.length; i += 4) {
        const noise = 5 + (3 * (Math.random() + Math.random() + Math.random() - 1.5))
        image.data[i] = image.data[i + 1] = image.data[i + 2] = noise
        image.data[i + 3] = 255
      }
      for (const [x, y] of hotPixels) set(x, y, 215)
      for (const { frame: at, from, to } of tracks) {
        if (at !== frame % frames) continue
        const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2)
        for (let s = 0; s <= steps; s += 1) {
          set(Math.round(from[0] + (((to[0] - from[0]) * s) / steps)), Math.round(from[1] + (((to[1] - from[1]) * s) / steps)), 238)
        }
      }
      context.putImageData(image, 0, 0)
      stream?.getVideoTracks()[0].requestFrame?.()
      frame += 1
    }
    let stream
    draw()
    stream = canvas.captureStream(10)
    const timer = setInterval(draw, 100)
    const [track] = stream.getVideoTracks()
    // Canvas tracks get a random name each time; a camera keeps its own, and its calibration depends on it.
    Object.defineProperty(track, 'label', { value: 'Canvas camera' })
    const stop = track.stop.bind(track)
    track.stop = () => { clearInterval(timer); canvas.remove(); stop() }
    return stream
  }
}
