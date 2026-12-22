// Observation Crystal storage. One event = one ObservationCrystal.

import type {
  AnalysisProvenance, MeasuredSource, ObservationCrystal, ObservationRevisionEntry,
} from '../types/observation'
import { classifyMorphology } from '../core/morphology/classifyMorphology'
import { getAll, putRecords, updateRecord } from './db'

/** Before v0.2 every crystal lived in one localStorage entry. */
const LEGACY_KEY = 'cheese_machine_crystals'
const LEGACY_MIGRATED_KEY = 'cheese_machine_crystals_migrated'

/** Minimal provenance stub for crystals saved before AnalysisProvenance was introduced. */
function missingProvenance(c: ObservationCrystal, source: MeasuredSource): AnalysisProvenance {
  return {
    measuredSource: source,
    algorithmId: source === 'placeholder-dimension' ? 'placeholder-v1' : source === 'pixel-derived' ? 'pixel-edge-v1' : 'authored-v1',
    analysisVersion: '0.0.0',
    createdAt: c.createdAt,
    rawInputKind: c.sourceType === 'uploaded-image' ? 'uploaded-image' : c.sourceType === 'camera' ? 'camera-frame' : 'sample',
    calibrationStatus: 'none',
    limitations: ['Provenance record unavailable — this crystal was saved before provenance tracking was added.'],
    warnings: [],
  }
}

/** Fill in fields that older versions did not write. Existing values are never changed. */
export function normalizeCrystal(c: ObservationCrystal): ObservationCrystal {
  const sourceType = c.sourceType ?? 'sample'
  // Early versions had no pixel analysis at all, so anything unlabelled is a placeholder or a sample.
  const measuredSource = c.measuredSource ?? (sourceType === 'sample' ? 'sample-authored' : 'placeholder-dimension')
  return {
    ...c,
    sourceType,
    measuredSource,
    analysisProvenance: c.analysisProvenance ?? missingProvenance(c, measuredSource),
    morphologyCandidate: c.morphologyCandidate ?? classifyMorphology({ features: c.features }),
    pipelineResult: {
      ...c.pipelineResult,
      qualityAssessment: c.pipelineResult.qualityAssessment ?? { flags: [], notes: [] },
      stateContributions: c.pipelineResult.stateContributions ?? {},
    },
    revisionHistory: c.revisionHistory ?? [],
    memoryLinks: c.memoryLinks ?? [],
    tags: c.tags ?? [],
  }
}

/**
 * Copy crystals out of localStorage once. The old entry is left in place as a fallback copy;
 * the marker is only set after the new database has committed.
 */
async function migrateLegacyCrystals(existing: ObservationCrystal[]): Promise<ObservationCrystal[]> {
  let raw: string | null = null
  try {
    if (localStorage.getItem(LEGACY_MIGRATED_KEY)) return []
    raw = localStorage.getItem(LEGACY_KEY)
  } catch {
    return [] // localStorage blocked: there is nothing we could migrate
  }
  if (!raw) return []

  let legacy: ObservationCrystal[]
  try {
    legacy = JSON.parse(raw) as ObservationCrystal[]
    if (!Array.isArray(legacy)) throw new Error('not a list')
  } catch {
    throw new Error('Crystals from an older version could not be read. They were left untouched in localStorage.')
  }
  const known = new Set(existing.map((c) => c.id))
  const missing = legacy.filter((c) => !known.has(c.id)).map(normalizeCrystal)
  await putRecords({ crystals: missing })
  localStorage.setItem(LEGACY_MIGRATED_KEY, new Date().toISOString())
  return missing
}

export const newestFirst = (a: ObservationCrystal, b: ObservationCrystal): number => b.createdAt.localeCompare(a.createdAt)

export async function loadCrystals(): Promise<{ crystals: ObservationCrystal[]; warning?: string }> {
  const stored = (await getAll('crystals')).map(normalizeCrystal)
  try {
    const migrated = await migrateLegacyCrystals(stored)
    return { crystals: [...stored, ...migrated].sort(newestFirst) }
  } catch (error) {
    return { crystals: stored.sort(newestFirst), warning: error instanceof Error ? error.message : String(error) }
  }
}

/** Append to the Revised layer. The callback form guarantees nothing else in the record is touched. */
export async function appendRevision(crystalId: string, entry: ObservationRevisionEntry): Promise<ObservationCrystal> {
  const updated = await updateRecord('crystals', crystalId, (current) => ({
    ...current,
    revisionHistory: [...(current.revisionHistory ?? []), entry],
  }))
  return normalizeCrystal(updated)
}
