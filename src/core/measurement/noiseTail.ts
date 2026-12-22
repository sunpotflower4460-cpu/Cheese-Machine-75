// How bright does this frame's own noise get?
//
// Camera frames are black-clipped, gamma-encoded, interpolated and often amplified, so their noise is
// far from Gaussian and "k sigma" says little about the brightest noise pixel. Instead the upper tail
// is read from the frame: find the levels exceeded by 3000 and by 300 pixels, and extend that
// exponential decay to where hardly any noise pixel is left. A session looks at thousands of frames per
// hour, so "rare" has to mean rare per session, not per frame.
//
// An event is local, noise is everywhere. Counting per tile and leaving out the brightest quarter of
// the tiles keeps an event from raising the very threshold that is meant to find it.

const GRID = 4
const TILES = GRID * GRID
const TILES_DROPPED = 4
const LEVELS = 256
const UPPER_COUNT = 3000
const LOWER_COUNT = 300
/** Noise pixels above the ceiling per frame: at two frames per second, less than one in ten hours */
const EXPECTED_FALSE_PIXELS = 0.00001

export type NoiseTail = {
  /** Level that noise alone is expected to exceed in about 1 of 100,000 frames; can be above 255 */
  ceiling: number
  /** Level exceeded by about 300 noise pixels in this frame */
  shoulder: number
}

export function measureNoiseTail(
  luminance: Float32Array, width: number, height: number, isExcluded?: (index: number) => boolean,
): NoiseTail {
  // above[tile][level] = pixels at or above the level
  const above = Array.from({ length: TILES }, () => new Uint32Array(LEVELS + 1))
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor((y * GRID) / height) * GRID
    for (let x = 0; x < width; x += 1) {
      const index = (y * width) + x
      if (isExcluded?.(index)) continue
      above[row + Math.floor((x * GRID) / width)][Math.max(0, Math.min(LEVELS - 1, Math.floor(luminance[index])))] += 1
    }
  }
  for (const tile of above) for (let level = LEVELS - 1; level >= 0; level -= 1) tile[level] += tile[level + 1]

  const logCount = new Float64Array(LEVELS + 1)
  for (let level = 0; level <= LEVELS; level += 1) {
    const kept = above.map((tile) => tile[level]).sort((a, b) => a - b).slice(0, TILES - TILES_DROPPED)
    logCount[level] = Math.log((kept.reduce((sum, n) => sum + n, 0) * (TILES / (TILES - TILES_DROPPED))) + 0.5)
  }

  /** Level at which the count falls to `count`, interpolated between whole levels */
  const levelFor = (count: number): number => {
    const target = Math.log(count)
    for (let level = 1; level <= LEVELS; level += 1) {
      if (logCount[level] > target) continue
      const drop = logCount[level - 1] - logCount[level]
      return drop > 0 ? level - 1 + Math.max(0, Math.min(1, (logCount[level - 1] - target) / drop)) : level
    }
    return LEVELS
  }

  const upper = levelFor(UPPER_COUNT)
  const shoulder = levelFor(LOWER_COUNT)
  const perLog = (shoulder - upper) / Math.log(UPPER_COUNT / LOWER_COUNT)
  return { shoulder, ceiling: shoulder + (perLog * Math.log(LOWER_COUNT / EXPECTED_FALSE_PIXELS)) }
}
