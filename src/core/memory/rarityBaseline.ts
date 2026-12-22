// Rarity = how far an event sits from what this archive has already seen.
//
// Conformal-style rank: take the event's mean distance to its nearest neighbours, and ask what
// fraction of past observations were less isolated than that. No distribution is assumed, and with
// too few observations the answer is "not measured" instead of a made-up number.

import type { EventFeatures, ObservationCrystal, ObservationInput } from '../../types/observation'
import { isRealMeasuredSource } from '../observation/measuredSource'

export const MIN_RARITY_BASELINE = 10
/** Newest observations only — the ranking is quadratic in this number. */
const MAX_RARITY_BASELINE = 300
const NEIGHBOURS = 3
const KEYS: Array<keyof EventFeatures> = ['brightness', 'length', 'width', 'linearity', 'curvature', 'clusterScore']

const distance = (a: EventFeatures, b: EventFeatures): number =>
  Math.sqrt(KEYS.reduce((sum, key) => sum + ((a[key] - b[key]) ** 2), 0) / KEYS.length)

function isolation(target: EventFeatures, others: EventFeatures[]): number {
  const nearest = others.map((other) => distance(target, other)).sort((a, b) => a - b).slice(0, NEIGHBOURS)
  return nearest.reduce((sum, d) => sum + d, 0) / Math.max(1, nearest.length)
}

export function applyRarityBaseline(input: ObservationInput, archive: ObservationCrystal[]): ObservationInput {
  const unmeasured = input.unmeasuredFeatures ?? []
  // Only real measurements lack a rarity value; authored samples carry their own.
  if (!input.measuredSource || !isRealMeasuredSource(input.measuredSource)) return input
  if (!unmeasured.includes('rarityScore') || unmeasured.includes('length')) return input

  const population = archive
    .filter((crystal) =>
      isRealMeasuredSource(crystal.measuredSource)
      && crystal.pipelineResult.input.analysisVersion === input.analysisVersion
      && !(crystal.pipelineResult.input.unmeasuredFeatures ?? []).includes('length'))
    .slice(0, MAX_RARITY_BASELINE)
    .map((crystal) => crystal.features)
  if (population.length < MIN_RARITY_BASELINE) return input

  const own = isolation(input.features, population)
  const lessIsolated = population.filter((features, i) =>
    isolation(features, population.filter((_, j) => j !== i)) < own).length
  return {
    ...input,
    features: { ...input.features, rarityScore: Number((lessIsolated / (population.length + 1)).toFixed(4)) },
    unmeasuredFeatures: unmeasured.filter((key) => key !== 'rarityScore'),
    rarityBaselineCount: population.length,
  }
}
