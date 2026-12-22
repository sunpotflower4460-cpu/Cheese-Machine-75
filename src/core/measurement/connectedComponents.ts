// Segment a luminance frame into connected bright components.
//
// Hysteresis: a component must contain a pixel at or above the seed threshold, and then extends
// through neighbours at or above the lower grow threshold. This keeps the faint tail of a track
// without admitting isolated noise.
//
// Works on typed arrays: a multi-megapixel frame must not allocate one object per pixel.

import type { BrightnessStats, ForegroundPixel } from '../../types/observation'

export const DEFAULT_COMPONENT_CONNECTIVITY = 8 as const
export const DEFAULT_MIN_COMPONENT_PIXELS = 2
export const DEFAULT_COMPONENT_SORT = 'totalLuminance' as const

const round4 = (value: number): number => Number(value.toFixed(4))

/** Internal component: pixel positions are kept as frame indexes so nothing is lost before geometry is measured. */
export type Segment = {
  indexes: Int32Array
  pixelCount: number
  centroid: { x: number; y: number }
  boundingBox: { x: number; y: number; width: number; height: number }
  maxLuminance: number
  meanLuminance: number
  totalLuminance: number
  totalSignal: number
}

export type Segmentation = {
  width: number
  height: number
  foregroundCount: number
  /** Brightest (by background-subtracted signal) first */
  accepted: Segment[]
  rejected: Segment[]
}

export function segmentFrame(
  luminance: Float32Array,
  width: number,
  height: number,
  stats: BrightnessStats,
  minPixelCount = DEFAULT_MIN_COMPONENT_PIXELS,
): Segmentation {
  const size = width * height
  if (luminance.length !== size) {
    throw new Error(`Luminance pixel count (${luminance.length}) does not match dimensions (${size}).`)
  }

  const seed = stats.threshold
  const grow = stats.growThreshold ?? stats.threshold
  const visited = new Uint8Array(size)
  let queue = new Int32Array(1024)
  const accepted: Segment[] = []
  const rejected: Segment[] = []
  let foregroundCount = 0

  for (let start = 0; start < size; start += 1) {
    if (visited[start] || luminance[start] < seed) continue

    let length = 1
    queue[0] = start
    visited[start] = 1
    let minX = width, minY = height, maxX = -1, maxY = -1
    let sumX = 0, sumY = 0, total = 0, peak = Number.NEGATIVE_INFINITY

    for (let head = 0; head < length; head += 1) {
      const index = queue[head]
      const x = index % width
      const y = (index - x) / width
      const value = luminance[index]
      sumX += x
      sumY += y
      total += value
      if (value > peak) peak = value
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y

      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
          const neighbour = (ny * width) + nx
          if (visited[neighbour] || luminance[neighbour] < grow) continue
          visited[neighbour] = 1
          if (length === queue.length) {
            const larger = new Int32Array(queue.length * 2)
            larger.set(queue)
            queue = larger
          }
          queue[length] = neighbour
          length += 1
        }
      }
    }

    foregroundCount += length
    const segment: Segment = {
      indexes: queue.slice(0, length),
      pixelCount: length,
      centroid: { x: round4(sumX / length), y: round4(sumY / length) },
      boundingBox: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
      maxLuminance: round4(peak),
      meanLuminance: round4(total / length),
      totalLuminance: round4(total),
      totalSignal: round4(total - (stats.median * length)),
    }
    if (length >= minPixelCount) accepted.push(segment)
    else rejected.push(segment)
  }

  const bySignal = (a: Segment, b: Segment) => b.totalSignal - a.totalSignal
  accepted.sort(bySignal)
  rejected.sort(bySignal)
  return { width, height, foregroundCount, accepted, rejected }
}

export function segmentPixels(segment: Segment, luminance: Float32Array, width: number, limit: number): ForegroundPixel[] {
  return Array.from(segment.indexes.subarray(0, limit), (index) => ({
    x: index % width,
    y: Math.floor(index / width),
    luminance: round4(luminance[index]),
  }))
}
