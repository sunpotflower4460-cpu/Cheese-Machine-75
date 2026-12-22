// Look up known hot / unstable pixels from a dark calibration.

import type { BackgroundModel } from '../../types/observation'

/** At or above this fraction a component is treated as dominated by known bad pixels. */
export const HOT_OVERLAP_HIGH = 0.5

export type HotPixelLookup = {
  baselineId: string
  width: number
  height: number
  /** 1 where a pixel is masked, including the 8 neighbours that demosaicing bleeds into */
  mask: Uint8Array
}

export function buildHotPixelLookup(model: BackgroundModel): HotPixelLookup {
  const { frameWidth: width, frameHeight: height } = model
  const mask = new Uint8Array(width * height)
  for (const pixel of [...model.hotPixelMask, ...model.unstablePixelMask]) {
    for (let y = Math.max(0, pixel.y - 1); y <= Math.min(height - 1, pixel.y + 1); y += 1) {
      for (let x = Math.max(0, pixel.x - 1); x <= Math.min(width - 1, pixel.x + 1); x += 1) {
        mask[(y * width) + x] = 1
      }
    }
  }
  return { baselineId: model.id, width, height, mask }
}

/** Fraction of a component's signal that sits on masked pixels. */
export function measureHotPixelOverlap(
  indexes: Int32Array, luminance: Float32Array, background: number, lookup: HotPixelLookup,
): number {
  let masked = 0
  let total = 0
  for (const index of indexes) {
    const signal = Math.max(0, luminance[index] - background)
    total += signal
    if (lookup.mask[index]) masked += signal
  }
  return total > 0 ? Number((masked / total).toFixed(4)) : 0
}
