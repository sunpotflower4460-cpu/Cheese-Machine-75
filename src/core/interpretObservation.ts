// The one path from an ObservationInput to everything shown and saved: M4 → M6 → M7 → M8 → M10.
// Pages call this instead of wiring the steps themselves, so no screen can skip the Home Check.

import type { GuideBundle, ObservationCrystal, ObservationHomeCheck, ObservationInput, ObservationPipelineResult, SimilarContext } from '../types/observation'
import { buildGuideText } from './guide/buildGuideText'
import { applyRarityBaseline } from './memory/rarityBaseline'
import { findSimilarCrystals, summarizeSimilar, vectorFromResult, type SimilarityMatch } from './memory/similarCrystals'
import { buildObservationHomeCheck } from './observation/buildObservationHomeCheck'
import { runObservationPipeline } from './runObservationPipeline'

export type Interpretation = {
  result: ObservationPipelineResult
  homeCheck: ObservationHomeCheck
  guide: GuideBundle
  similar: SimilarityMatch[]
  similarContext: SimilarContext
}

export function interpretObservation(input: ObservationInput, archive: ObservationCrystal[]): Interpretation {
  const result = runObservationPipeline(applyRarityBaseline(input, archive))
  const similar = findSimilarCrystals(vectorFromResult(result), archive)
  const similarContext = summarizeSimilar(similar)
  const homeCheck = buildObservationHomeCheck(result, similarContext)
  return { result, homeCheck, guide: buildGuideText(result, homeCheck, similarContext), similar, similarContext }
}
