// Guide text builder for Cheese Machine 75
// Converts pipeline results into human-readable interpretation guides
// Philosophy: do not overclaim; show what is seen, why, alternatives, and what is uncertain
//
// 写像 M10: Pipeline + Home → Guide
// このファイルは ObservationPipelineResult と ObservationHomeCheck を受け取り、
// 人間向けの解釈ガイド (GuideBundle) を生成する。
//
// Guide は「断定」ではなく「測定・仮説・保留」を橋渡しするテキスト。
// Guide の材料 (GuideInput) を明示することで、どこから何が来ているかを追いやすくする。

import type { GuideBundle, ObservationHomeCheck, ObservationPipelineResult, SimilarContext } from '../../types/observation'
import { deriveMeasuredSource } from '../observation/measuredSource'
import { classifyMorphology } from '../morphology/classifyMorphology'
import { candidateWording } from '../wording/candidateWording'

/**
 * M10 の入力材料をまとめた内部型。
 * パイプライン結果とホームチェックから、ガイド生成に必要な要素を抽出したもの。
 */
type GuideInput = {
  /** Measured 層由来: 測定された特徴量 */
  features: ObservationPipelineResult['input']['features']
  /** Nodes 層由来: 発火した観測ノード */
  activatedNodes: ObservationPipelineResult['activatedNodes']
  /** Nodes 層由来: 引き上げられたパターン */
  liftedPatterns: ObservationPipelineResult['liftedPatterns']
  /** Inferred 層: 状態ベクトル（信頼度・アーティファクトリスクなど） */
  stateVector: ObservationPipelineResult['stateVector']
  /** M8 由来: 慎重度・主張抑制フラグ */
  homeCheck: ObservationHomeCheck
}

/** pipelineResult と homeCheck から GuideInput を構築するヘルパー */
function buildGuideInput(result: ObservationPipelineResult, homeCheck: ObservationHomeCheck): GuideInput {
  return {
    features: result.input.features,
    activatedNodes: result.activatedNodes,
    liftedPatterns: result.liftedPatterns,
    stateVector: result.stateVector,
    homeCheck,
  }
}

/**
 * M10: Pipeline + Home → Guide
 *
 * ObservationPipelineResult と ObservationHomeCheck を受け取り、
 * quickGuide / deepGuide / bridgeGuide / cautionNotes を含む GuideBundle を返す。
 *
 * @param result - M4 の出力 (ObservationPipelineResult)
 * @param homeCheck - M8 の出力 (ObservationHomeCheck)。必須: Guide が Home Check を素通りしないようにするため。
 * @param similar - M7 の出力 (SimilarContext)。アーカイブからの文脈。証拠ではない。
 */
export function buildGuideText(
  result: ObservationPipelineResult,
  homeCheck: ObservationHomeCheck,
  similar?: SimilarContext,
): GuideBundle {
  // M10 の入力材料を GuideInput として明示する
  const guideInput: GuideInput = buildGuideInput(result, homeCheck)
  const { stateVector, activatedNodes, liftedPatterns, features } = guideInput
  const hasNode = (id: string) => activatedNodes.some((n) => n.id === id)
  const qualityFlags = result.qualityAssessment?.flags ?? []
  const measuredSource = result.input.measuredSource ?? deriveMeasuredSource(result.input.sourceType)
  const wording = candidateWording({
    morphology: classifyMorphology(result.input).morphologyClass,
    qualityFlags,
    measuredSource,
    homeCheck: guideInput.homeCheck,
    calibrationStatus: result.input.calibration?.status,
    artifactRisk: stateVector.artifactRisk,
  })

  if (qualityFlags.includes('no-candidate')) {
    return {
      quickGuide: wording.summarySentence,
      deepGuide: `**What is seen:** ${wording.summarySentence} ${result.qualityAssessment.notes.join(' ')}`,
      bridgeGuide: 'Keep observing. Most frames are empty; an observation session counts them so that candidates can be put in proportion.',
      cautionNotes: [wording.cautionSentence],
    }
  }

  // Quick guide – 1-2 sentences
  let quickGuide = wording.summarySentence
  if (homeCheck.cautionUp || homeCheck.softenClaim || hasNode('worth_recheck')) {
    quickGuide = `${wording.summarySentence} ${wording.cautionSentence}`
  }

  // Deep guide
  const lines: string[] = []
  lines.push(`**What is seen:** ${wording.summarySentence} Brightness ${features.brightness.toFixed(2)}, length ${features.length.toFixed(2)}, linearity ${features.linearity.toFixed(2)}.`)

  if (hasNode('linear_trace')) {
    lines.push(`A high-linearity path is present (${features.linearity.toFixed(2)}), supporting a track-like candidate interpretation.`)
  }
  if (hasNode('curved_track')) {
    lines.push(`The path shows significant curvature (${features.curvature.toFixed(2)}). Keep this as a geometry hint only and recheck against artifacts.`)
  }
  if (hasNode('scattered_path')) {
    lines.push(`Scattering is visible (scatter score: ${features.scatterScore.toFixed(2)}). This can reflect complex signal structure, but also noise accumulation.`)
  }
  if (hasNode('clustered_flash')) {
    lines.push(`A tight cluster of bright pixels is present. This can occur from transient sensor events or hot-pixel groups.`)
  }

  lines.push(`**Why it appears this way:** The node pipeline activated ${activatedNodes.length} nodes. Dominant signals: ${activatedNodes.slice(0, 3).map((n) => n.label).join(', ')}.`)

  if (liftedPatterns.length > 0) {
    lines.push(`Pattern match: ${liftedPatterns[0].label} (score: ${liftedPatterns[0].score.toFixed(2)}).`)
  }

  const { temporal, calibration } = result.input
  if (temporal) {
    lines.push(`**Compared with the previous frame:** ${Math.round(temporal.transientScore * 100)}% of the signal was absent ${temporal.frameGapMs} ms earlier. This separates it from static bright spots; it does not identify the cause.`)
  }
  if (calibration) {
    lines.push(`**Calibration:** ${calibration.reason}`)
  }
  if (similar && similar.stance !== 'none') {
    lines.push(`**From the archive:** ${similar.reason}`)
  }

  const deepGuide = lines.join(' ')

  // Bridge guide
  let bridgeGuide = ''
  if (hasNode('likely_sensor_artifact')) {
    bridgeGuide = qualityFlags.includes('hot-pixel-overlap-high')
      ? 'The dark calibration already knows these pixels as unreliable. Discard this event, or save it and review it as a likely artifact.'
      : 'Run a dark calibration and see whether this place lights up again. If it does, review this event as a likely artifact.'
  } else if (similar?.stance === 'artifact-leaning') {
    bridgeGuide = 'Open the similar events and check why they were judged artifacts before spending more time on this one.'
  } else if (similar?.stance === 'conflicting' || similar?.stance === 'unresolved') {
    bridgeGuide = 'Hold this as interesting and recheck it alongside the similar events. Their status is not settled either.'
  } else if (!qualityFlags.includes('calibrated-session') && result.input.sourceType === 'camera') {
    bridgeGuide = 'Run a dark calibration for this camera, then keep observing. Without it, a hot pixel cannot be ruled out.'
  } else if (hasNode('simulation_recommended')) {
    bridgeGuide = 'Compare it with another saved event in the Lab view, and record your judgement as a review once you have rechecked it.'
  } else if (hasNode('worth_recheck')) {
    bridgeGuide = 'Save this event and revisit it with a fresh eye. It may connect to a pattern only visible across multiple observations.'
  } else {
    bridgeGuide = 'Archive this observation for future reference. Even ambiguous events contribute to baseline characterization.'
  }

  // Caution notes
  const cautionNotes: string[] = [wording.cautionSentence]
  if (similar?.stance === 'artifact-leaning' || similar?.stance === 'conflicting') {
    cautionNotes.push(similar.reason)
  } else if (similar?.stance === 'unresolved') {
    cautionNotes.push(`${similar.reason} Hold this as interesting and recheck; resemblance is not confirmation.`)
  } else if (similar?.stance === 'recheck-leaning') {
    cautionNotes.push(similar.reason)
  }

  if (stateVector.artifactRisk > 0.5) {
    cautionNotes.push(`Artifact risk is elevated (${(stateVector.artifactRisk * 100).toFixed(0)}%). Keep this as a candidate and recheck before interpretation.`)
  }
  if (features.noiseScore > 0.5) {
    cautionNotes.push(`Noise level is significant (${features.noiseScore.toFixed(2)}). Signal features may be partially noise-driven.`)
  }
  if (stateVector.claimStrength > 0.7 && stateVector.confidence < 0.6) {
    cautionNotes.push('Claim strength is high but confidence is moderate. Consider softening the interpretation.')
  }
  if (hasNode('likely_sensor_artifact')) {
    cautionNotes.push('Sensor artifact indicators are active. Treat this event with strong skepticism.')
  }

  return { quickGuide, deepGuide, bridgeGuide, cautionNotes }
}
