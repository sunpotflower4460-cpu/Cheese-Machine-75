// Measure the geometry of one bright component: principal axis, extent, straightness, bend.
// This is geometry only — it says nothing about what produced the light.

import type { DetectedTrack } from '../../types/observation'

const EPSILON = 1e-9
const CENTERLINE_STEPS = 10
/** Below these sizes a bend cannot be told apart from pixel quantization. */
const MIN_CURVE_PIXELS = 6
const MIN_CURVE_LENGTH_PX = 6

const clamp = (value: number): number => Math.max(0, Math.min(1, value))
const round4 = (value: number): number => Number(value.toFixed(4))

function classifyTrack(
  lengthPx: number, widthPx: number, linearity: number, curvature: number, pixelCount: number,
): DetectedTrack['kind'] {
  const aspectRatio = lengthPx / Math.max(1, widthPx)
  if (pixelCount <= 2 || (lengthPx < 2 && pixelCount <= 4)) return 'spot'
  if (curvature >= 0.3) return 'curved'
  if (linearity < 0.25 || aspectRatio < 1.3) return 'cluster'
  if (lengthPx < 8) return 'short-line'
  if (linearity > 0.7) return 'long-line'
  return 'unknown'
}

/** Weighted least-squares fit v = a + b·u + c·u². Returns null when the system is singular. */
function fitQuadratic(u: Float64Array, v: Float64Array, w: Float64Array): [number, number, number] | null {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0
  for (let i = 0; i < u.length; i += 1) {
    const x = u[i], x2 = x * x, wi = w[i]
    s0 += wi; s1 += wi * x; s2 += wi * x2; s3 += wi * x2 * x; s4 += wi * x2 * x2
    t0 += wi * v[i]; t1 += wi * x * v[i]; t2 += wi * x2 * v[i]
  }
  const det = s0 * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s2 * s3) + s2 * (s1 * s3 - s2 * s2)
  if (Math.abs(det) < EPSILON) return null
  const a = (t0 * (s2 * s4 - s3 * s3) - s1 * (t1 * s4 - s3 * t2) + s2 * (t1 * s3 - s2 * t2)) / det
  const b = (s0 * (t1 * s4 - t2 * s3) - t0 * (s1 * s4 - s2 * s3) + s2 * (s1 * t2 - t1 * s2)) / det
  const c = (s0 * (s2 * t2 - s3 * t1) - s1 * (s1 * t2 - t1 * s2) + t0 * (s1 * s3 - s2 * s2)) / det
  return [a, b, c]
}

/**
 * @param xs,ys   pixel coordinates of every pixel in the component
 * @param weights background-subtracted signal per pixel (faint halo pixels pull the axis less)
 */
export function measureTrack(
  id: string, componentId: string, xs: ArrayLike<number>, ys: ArrayLike<number>, weights: ArrayLike<number>,
): DetectedTrack {
  const count = xs.length
  let weightSum = 0, centerX = 0, centerY = 0
  const w = new Float64Array(count)
  for (let i = 0; i < count; i += 1) {
    w[i] = Math.max(EPSILON, weights[i])
    weightSum += w[i]
    centerX += w[i] * xs[i]
    centerY += w[i] * ys[i]
  }
  centerX /= Math.max(EPSILON, weightSum)
  centerY /= Math.max(EPSILON, weightSum)

  let covXX = 0, covYY = 0, covXY = 0
  for (let i = 0; i < count; i += 1) {
    const dx = xs[i] - centerX, dy = ys[i] - centerY
    covXX += w[i] * dx * dx
    covYY += w[i] * dy * dy
    covXY += w[i] * dx * dy
  }
  covXX /= weightSum
  covYY /= weightSum
  covXY /= weightSum

  const trace = covXX + covYY
  const discriminant = Math.sqrt(Math.max(0, ((covXX - covYY) ** 2) + (4 * covXY * covXY)))
  const angle = 0.5 * Math.atan2(2 * covXY, covXX - covYY)
  const vx = Math.cos(angle), vy = Math.sin(angle)

  const u = new Float64Array(count)
  const v = new Float64Array(count)
  let minAlong = Infinity, maxAlong = -Infinity, minAcross = Infinity, maxAcross = -Infinity
  for (let i = 0; i < count; i += 1) {
    const dx = xs[i] - centerX, dy = ys[i] - centerY
    u[i] = (dx * vx) + (dy * vy)
    v[i] = (dy * vx) - (dx * vy)
    minAlong = Math.min(minAlong, u[i])
    maxAlong = Math.max(maxAlong, u[i])
    minAcross = Math.min(minAcross, v[i])
    maxAcross = Math.max(maxAcross, v[i])
  }

  const lengthPx = maxAlong - minAlong
  const widthPx = maxAcross - minAcross
  const linearity = clamp(1 - (widthPx / Math.max(1, lengthPx)))
  const anisotropy = trace > EPSILON ? clamp(discriminant / trace) : 0

  // Bend: the quadratic must explain most of the sideways spread, otherwise it is thickness, not curvature.
  let curvature = 0
  let bend: [number, number, number] | null = null
  if (count >= MIN_CURVE_PIXELS && lengthPx >= MIN_CURVE_LENGTH_PX) {
    const fit = fitQuadratic(u, v, w)
    if (fit) {
      let total = 0, residual = 0
      for (let i = 0; i < count; i += 1) {
        total += w[i] * v[i] * v[i]
        residual += w[i] * (v[i] - (fit[0] + fit[1] * u[i] + fit[2] * u[i] * u[i])) ** 2
      }
      const explained = total > EPSILON ? 1 - (residual / total) : 0
      const sagitta = Math.abs(fit[2]) * (lengthPx / 2) ** 2
      if (explained > 0.5 && sagitta >= 1) {
        // sagitta relative to the half-chord: 0 = straight, 1 = semicircle
        curvature = clamp(sagitta / (lengthPx / 2))
        bend = fit
      }
    }
  }

  const countScore = clamp((count - 1) / 12)
  const confidence = count <= 2
    ? clamp(0.15 + (0.2 * anisotropy))
    : clamp(0.25 + (0.5 * anisotropy) + (0.25 * countScore))

  const toFrame = (along: number, across: number) => ({
    x: round4(centerX + (vx * along) - (vy * across)),
    y: round4(centerY + (vy * along) + (vx * across)),
  })
  // Measured centreline: the fitted curve when there is a real bend, else just the axis ends.
  const points = bend
    ? Array.from({ length: CENTERLINE_STEPS + 1 }, (_, i) => {
      const along = minAlong + (lengthPx * i) / CENTERLINE_STEPS
      return toFrame(along, bend[0] + bend[1] * along + bend[2] * along * along)
    })
    : [toFrame(minAlong, 0), toFrame(maxAlong, 0)]

  return {
    id,
    componentId,
    kind: classifyTrack(lengthPx, widthPx, linearity, curvature, count),
    points,
    principalAxis: { start: toFrame(minAlong, 0), end: toFrame(maxAlong, 0), angleRad: round4(angle) },
    lengthPx: round4(lengthPx),
    widthPx: round4(widthPx),
    linearity: round4(linearity),
    curvature: round4(curvature),
    confidence: round4(confidence),
  }
}
