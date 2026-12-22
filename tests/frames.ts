// Synthetic dark frames with known ground truth.

export const W = 320
export const H = 240

/** Deterministic PRNG (mulberry32) so failures are reproducible. */
export function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function darkFrame(seed: number, { level = 6, noise = 2, width = W, height = H } = {}): Float32Array {
  const random = rng(seed)
  const frame = new Float32Array(width * height)
  for (let i = 0; i < frame.length; i += 1) {
    const gauss = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
    frame[i] = Math.max(0, Math.min(255, Math.round(level + (noise * gauss))))
  }
  return frame
}

export function lightPixel(frame: Float32Array, x: number, y: number, value: number, width = W): void {
  const index = (Math.round(y) * width) + Math.round(x)
  frame[index] = Math.max(frame[index], value)
}

export function drawLine(
  frame: Float32Array, x0: number, y0: number, x1: number, y1: number, value = 180, width = W,
): void {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2)
  for (let i = 0; i <= steps; i += 1) lightPixel(frame, x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, value, width)
}

/** Circular arc of `sweep` radians */
export function drawArc(frame: Float32Array, cx: number, cy: number, r: number, from: number, sweep: number, value = 180): void {
  const steps = Math.ceil(r * sweep * 2)
  for (let i = 0; i <= steps; i += 1) {
    const a = from + (sweep * i) / steps
    lightPixel(frame, cx + r * Math.cos(a), cy + r * Math.sin(a), value)
  }
}

export function drawDisc(frame: Float32Array, cx: number, cy: number, r: number, value = 180): void {
  for (let y = -r; y <= r; y += 1) for (let x = -r; x <= r; x += 1) if ((x * x) + (y * y) <= r * r) lightPixel(frame, cx + x, cy + y, value)
}
