import type {
  DataQualityFlag,
  EventFeatures,
  ObservationBinding,
  ObservationNode,
  ObservationPattern,
  ObservationStateVector,
  StateContributionMap,
  StateContributor,
} from '../../types/observation'

/** What the measurement was able to rule out, whatever the candidate looks like. */
export type EvidenceKind = {
  realPixels: boolean
  /** A dark baseline was applied, so known bad pixels are excluded */
  calibrated: boolean
  /** Compared with the previous frame, so static light is excluded */
  temporal: boolean
}

/**
 * A clean shape cannot rule out what was never checked. Each missing check leaves a floor under the
 * artifact risk and a ceiling over the confidence. Even with both checks, one sensor cannot exclude
 * its own one-off glitches. The numbers are chosen limits, not measured probabilities.
 */
export function evidenceLimits({ realPixels, calibrated, temporal }: EvidenceKind) {
  if (!realPixels) return { minArtifactRisk: 0.5, maxConfidence: 0.5, reason: 'No sensor pixels were measured, so nothing could be ruled out.' }
  if (calibrated && temporal) return { minArtifactRisk: 0.15, maxConfidence: 0.8, reason: 'Known bad pixels and static light are ruled out; a one-off sensor glitch is not.' }
  if (calibrated) return { minArtifactRisk: 0.25, maxConfidence: 0.7, reason: 'A single frame cannot tell a static bright spot from a brief one.' }
  if (temporal) return { minArtifactRisk: 0.3, maxConfidence: 0.65, reason: 'Without a dark calibration, a flickering pixel looks the same.' }
  return { minArtifactRisk: 0.4, maxConfidence: 0.55, reason: 'One uncalibrated frame cannot rule out hot pixels or static light.' }
}

export type ObservationStateVectorMappingInput = {
  nodes: ObservationNode[]
  bindings: ObservationBinding[]
  patterns: ObservationPattern[]
  features: EventFeatures
  unmeasured?: Array<keyof EventFeatures>
  qualityFlags?: DataQualityFlag[]
  /** Fraction of the primary candidate on known bad pixels; undefined when no calibration was applied */
  hotPixelOverlap?: number
  evidence: EvidenceKind
}

/**
 * M6: Nodes / Bindings / Patterns / Features → ObservationStateVector
 *
 * 観測ノード場の発火状況と測定特徴量をまとめて、
 * 「どれくらい確からしいか / どれくらい注意すべきか」を表す
 * ObservationStateVector へ写像する。
 */
export function buildObservationStateVector({
  nodes,
  bindings,
  patterns,
  features,
  unmeasured = [],
  qualityFlags = [],
  hotPixelOverlap,
  evidence,
}: ObservationStateVectorMappingInput): { stateVector: ObservationStateVector; contributions: StateContributionMap; debugNotes: string[] } {
  const hasNode = (id: string) => nodes.some((node) => node.id === id)
  const nodeLabel = (id: string) => nodes.find((n) => n.id === id)?.label ?? id

  const contributions: StateContributionMap = {
    confidence: [],
    artifactRisk: [],
    particleLikelihood: [],
    noiseLevel: [],
    raritySignal: [],
    geometryClarity: [],
    claimStrength: [],
    caution: [],
  }

  const addContribution = (key: keyof ObservationStateVector, contributor: StateContributor) => {
    if (!contributions[key]) contributions[key] = []
    contributions[key]!.push(contributor)
  }

  const stateVector: ObservationStateVector = {
    confidence: 0.4,
    artifactRisk: features.noiseScore * 0.7,
    particleLikelihood: 0.3,
    noiseLevel: features.noiseScore,
    raritySignal: features.rarityScore,
    geometryClarity: unmeasured.includes('length') ? 0 : features.linearity * 0.6 + (1 - features.curvature) * 0.4,
    claimStrength: 0.3,
    caution: 0.3,
  }

  addContribution('confidence', { sourceType: 'feature', sourceId: 'prior', label: 'Baseline prior', weight: stateVector.confidence, reason: 'Default confidence before nodes/patterns are considered.' })
  addContribution('artifactRisk', { sourceType: 'feature', sourceId: 'noiseScore', label: 'Noise score', weight: stateVector.artifactRisk, reason: 'Higher noise raises perceived artifact risk.' })
  addContribution('particleLikelihood', { sourceType: 'feature', sourceId: 'prior', label: 'Baseline shape prior', weight: stateVector.particleLikelihood, reason: 'Neutral prior before evidence.' })
  addContribution('noiseLevel', { sourceType: 'feature', sourceId: 'noiseScore', label: 'Noise score', weight: features.noiseScore, reason: 'Measured noise level.' })
  addContribution('raritySignal', { sourceType: 'feature', sourceId: 'rarityScore', label: 'Rarity score', weight: features.rarityScore, reason: unmeasured.includes('rarityScore') ? 'Not measured: too few comparable observations. Contributes nothing.' : 'Rarity vs. the archive contributes directly to raritySignal.' })
  addContribution('geometryClarity', { sourceType: 'feature', sourceId: 'linearity', label: 'Linearity', weight: features.linearity, reason: 'Higher linearity clarifies geometry.' })
  addContribution('geometryClarity', { sourceType: 'feature', sourceId: 'curvature', label: 'Curvature', weight: 1 - features.curvature, reason: 'Lower curvature keeps tracks easy to follow.' })
  addContribution('claimStrength', { sourceType: 'feature', sourceId: 'prior', label: 'Baseline claim prior', weight: stateVector.claimStrength, reason: 'Conservative claim baseline.' })
  addContribution('caution', { sourceType: 'feature', sourceId: 'prior', label: 'Caution baseline', weight: stateVector.caution, reason: 'Default caution until signals tilt either way.' })

  if (hasNode('possible_particle_candidate')) {
    stateVector.particleLikelihood += 0.3
    stateVector.confidence += 0.2
    stateVector.claimStrength += 0.25
    addContribution('particleLikelihood', { sourceType: 'node', sourceId: 'possible_particle_candidate', label: nodeLabel('possible_particle_candidate'), weight: 0.3, reason: 'The shape rules found a track-like candidate.' })
    addContribution('confidence', { sourceType: 'node', sourceId: 'possible_particle_candidate', label: nodeLabel('possible_particle_candidate'), weight: 0.2, reason: 'Candidate node lifts confidence.' })
    addContribution('claimStrength', { sourceType: 'node', sourceId: 'possible_particle_candidate', label: nodeLabel('possible_particle_candidate'), weight: 0.25, reason: 'A clear shape can be described more plainly. It says nothing about the cause.' })
  }
  if (hasNode('likely_sensor_artifact')) {
    stateVector.artifactRisk += 0.3
    stateVector.confidence -= 0.15
    stateVector.caution += 0.3
    addContribution('artifactRisk', { sourceType: 'node', sourceId: 'likely_sensor_artifact', label: nodeLabel('likely_sensor_artifact'), weight: 0.3, reason: 'Artifact indicators raise the risk.' })
    addContribution('confidence', { sourceType: 'node', sourceId: 'likely_sensor_artifact', label: nodeLabel('likely_sensor_artifact'), weight: -0.15, reason: 'Artifact suspicion lowers confidence.' })
    addContribution('caution', { sourceType: 'node', sourceId: 'likely_sensor_artifact', label: nodeLabel('likely_sensor_artifact'), weight: 0.3, reason: 'Calls for caution in interpretation.' })
  }
  if (hasNode('linear_trace')) {
    stateVector.particleLikelihood += 0.2
    stateVector.confidence += 0.1
    addContribution('particleLikelihood', { sourceType: 'node', sourceId: 'linear_trace', label: nodeLabel('linear_trace'), weight: 0.2, reason: 'The shape is close to a straight line.' })
    addContribution('confidence', { sourceType: 'node', sourceId: 'linear_trace', label: nodeLabel('linear_trace'), weight: 0.1, reason: 'Linear trace supports confidence.' })
  }
  if (hasNode('low_noise_context')) {
    stateVector.confidence += 0.15
    stateVector.artifactRisk -= 0.2
    addContribution('confidence', { sourceType: 'node', sourceId: 'low_noise_context', label: nodeLabel('low_noise_context'), weight: 0.15, reason: 'Low-noise context boosts confidence.' })
    addContribution('artifactRisk', { sourceType: 'node', sourceId: 'low_noise_context', label: nodeLabel('low_noise_context'), weight: -0.2, reason: 'Low noise makes a random fluctuation less likely.' })
  }
  if (hasNode('unusual_event')) {
    stateVector.raritySignal += 0.2
    stateVector.caution += 0.1
    addContribution('raritySignal', { sourceType: 'node', sourceId: 'unusual_event', label: nodeLabel('unusual_event'), weight: 0.2, reason: 'Unusual event raises rarity signal.' })
    addContribution('caution', { sourceType: 'node', sourceId: 'unusual_event', label: nodeLabel('unusual_event'), weight: 0.1, reason: 'Unusual events warrant caution until validated.' })
  }
  if (hasNode('worth_recheck')) {
    stateVector.caution += 0.2
    addContribution('caution', { sourceType: 'node', sourceId: 'worth_recheck', label: nodeLabel('worth_recheck'), weight: 0.2, reason: 'Marked for recheck; keep caution elevated.' })
  }
  if (hasNode('archive_worthy')) {
    stateVector.claimStrength += 0.15
    stateVector.confidence += 0.1
    addContribution('claimStrength', { sourceType: 'node', sourceId: 'archive_worthy', label: nodeLabel('archive_worthy'), weight: 0.15, reason: 'A clear, low-noise signal can be described more plainly.' })
    addContribution('confidence', { sourceType: 'node', sourceId: 'archive_worthy', label: nodeLabel('archive_worthy'), weight: 0.1, reason: 'Archive-worthy classification increases confidence.' })
  }

  // Quality evidence acts on the state itself, so every later layer sees it.
  const addFlagEffect = (flag: DataQualityFlag, label: string, artifactRisk: number, confidence: number, reason: string) => {
    if (!qualityFlags.includes(flag)) return
    stateVector.artifactRisk += artifactRisk
    stateVector.confidence += confidence
    stateVector.caution += artifactRisk / 2
    addContribution('artifactRisk', { sourceType: 'feature', sourceId: flag, label, weight: artifactRisk, reason })
    addContribution('confidence', { sourceType: 'feature', sourceId: flag, label, weight: confidence, reason })
    addContribution('caution', { sourceType: 'feature', sourceId: flag, label, weight: artifactRisk / 2, reason })
  }
  if (hotPixelOverlap !== undefined && hotPixelOverlap > 0) {
    const weight = Number((hotPixelOverlap * 0.5).toFixed(3))
    stateVector.artifactRisk += weight
    addContribution('artifactRisk', { sourceType: 'feature', sourceId: 'hotPixelOverlap', label: 'Hot-pixel overlap', weight, reason: 'Share of the candidate lying on pixels known to be hot or unstable.' })
  }
  addFlagEffect('recurring-location', 'Recurring location', 0.4, -0.2, 'The same place flashed repeatedly in one session.')
  addFlagEffect('many-isolated-pixels', 'Many isolated spots', 0.2, -0.1, 'Many separate bright spots suggest sensor noise.')
  addFlagEffect('light-leak-suspected', 'Light leak suspected', 0.2, -0.15, 'The background is not dark.')
  addFlagEffect('frame-too-bright', 'Frame too bright', 0.3, -0.25, 'Ordinary light dominates the frame.')
  addFlagEffect('low-signal', 'Low signal', 0.1, -0.1, 'The signal is barely above the background.')
  if (qualityFlags.includes('no-candidate')) {
    // There is no event to be confident about.
    for (const key of ['confidence', 'particleLikelihood', 'claimStrength'] as const) {
      stateVector[key] = 0
      contributions[key] = [{ sourceType: 'feature', sourceId: 'no-candidate', label: 'No candidate found', weight: 0, reason: 'Nothing rose above the detection threshold.' }]
    }
  }

  patterns.forEach((pattern) => {
    addContribution('particleLikelihood', {
      sourceType: 'pattern',
      sourceId: pattern.id,
      label: pattern.label,
      weight: undefined,
      reason: 'This pattern was matched. It adds nothing to the value.',
    })
  })

  const clamp = (value: number) => Math.max(0, Math.min(1, value))
  for (const key of Object.keys(stateVector) as Array<keyof ObservationStateVector>) {
    stateVector[key] = clamp(stateVector[key])
  }

  if (!qualityFlags.includes('no-candidate')) {
    const limits = evidenceLimits(evidence)
    if (stateVector.artifactRisk < limits.minArtifactRisk) {
      addContribution('artifactRisk', { sourceType: 'feature', sourceId: 'evidence-limit', label: 'Lowest value this measurement allows', weight: limits.minArtifactRisk - stateVector.artifactRisk, reason: limits.reason })
      stateVector.artifactRisk = limits.minArtifactRisk
    }
    if (stateVector.confidence > limits.maxConfidence) {
      addContribution('confidence', { sourceType: 'feature', sourceId: 'evidence-limit', label: 'Highest value this measurement allows', weight: limits.maxConfidence - stateVector.confidence, reason: limits.reason })
      stateVector.confidence = limits.maxConfidence
    }
  }

  return {
    stateVector,
    contributions,
    debugNotes: [
      `M6 mapped ${nodes.length} nodes, ${bindings.length} bindings, ${patterns.length} patterns into ObservationStateVector.`,
    ],
  }
}
