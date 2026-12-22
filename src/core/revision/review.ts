// 写像 M12: UserReview → Revised layer
// Reviews are appended. Raw, Measured and the original Inferred records are never rewritten.

import type { ObservationCrystal, ObservationRevisionEntry, ReviewLabel, UserReview } from '../../types/observation'
import { latestReview } from '../memory/similarCrystals'

export const REVIEW_LABELS: Record<ReviewLabel, { label: string; description: string }> = {
  'likely-artifact': { label: 'Likely artifact', description: 'Probably a sensor or setup effect.' },
  'interesting-unknown': { label: 'Interesting, unknown', description: 'Looked at again; cause still open.' },
  'candidate-worth-recheck': { label: 'Worth a recheck', description: 'Deserves another look or more data.' },
  'bad-data': { label: 'Bad data', description: 'The capture itself was not usable.' },
  'needs-calibration': { label: 'Needs calibration', description: 'Cannot be judged without a dark baseline.' },
}

export function createReviewEntry(crystalId: string, review: UserReview, timestamp = new Date().toISOString()): ObservationRevisionEntry {
  const note = review.note?.trim()
  return {
    id: newRevisionId(),
    crystalId,
    timestamp,
    trigger: 'manual',
    note: note || REVIEW_LABELS[review.label].description,
    review: { label: review.label, ...(note ? { note } : {}) },
  }
}

const newRevisionId = () => `rev_${crypto.randomUUID?.() ?? `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`}`

/** The session saw another flash at the place of an already saved candidate. */
export function createRecurrenceEntry(crystalId: string, timestamp = new Date().toISOString()): ObservationRevisionEntry {
  return {
    id: newRevisionId(),
    crystalId,
    timestamp,
    trigger: 'recheck_flag',
    note: 'The same place flashed again later in the same session. This points to an unstable pixel — recheck as a possible artifact.',
  }
}

/**
 * Whether an event still waits for someone to look at it.
 * The latest review decides; the original recheckFlag stays in the record as it was saved.
 */
export function needsRecheck(crystal: ObservationCrystal): boolean {
  const review = latestReview(crystal)
  if (!review) return crystal.recheckFlag
  return review.label === 'candidate-worth-recheck' || review.label === 'needs-calibration'
}
