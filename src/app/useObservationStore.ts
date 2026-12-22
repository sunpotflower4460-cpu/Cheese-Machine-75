// App-wide access to everything that is persisted. UI state changes only after the write has committed.

import { useCallback, useEffect, useState } from 'react'
import type {
  BackgroundModel, DeviceProfile, ObservationCrystal, ObservationRevisionEntry, ObservationSession, UserReview,
} from '../types/observation'
import { createReviewEntry } from '../core/revision/review'
import { appendRevision, loadCrystals, newestFirst } from '../storage/crystalStorage'
import { deleteRecord, getAll, putRecords, updateRecord, type PendingCandidate } from '../storage/db'
import { saveBaseline as persistBaseline } from '../storage/deviceStorage'
import type { ImportedArchive } from '../storage/archiveFile'

type Data = {
  crystals: ObservationCrystal[]
  sessions: ObservationSession[]
  profiles: DeviceProfile[]
  baselines: BackgroundModel[]
  candidates: PendingCandidate[]
}

const EMPTY: Data = { crystals: [], sessions: [], profiles: [], baselines: [], candidates: [] }

const upsert = <T extends { id: string }>(list: T[], item: T): T[] =>
  (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [item, ...list])

export type ObservationStore = ReturnType<typeof useObservationStore>

export function useObservationStore() {
  const [data, setData] = useState<Data>(EMPTY)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async (): Promise<Data & { warning?: string }> => {
    const [{ crystals, warning }, sessions, profiles, baselines, candidates] = await Promise.all([
      loadCrystals(), getAll('sessions'), getAll('profiles'), getAll('baselines'), getAll('candidates'),
    ])
    return {
      crystals, profiles, baselines, warning,
      sessions: sessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
      candidates: candidates.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt)),
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    load().then(async ({ warning, ...loaded }) => {
      // A session still marked as running was cut off by a closed tab or a crash.
      const interrupted = loaded.sessions
        .filter((s) => s.status === 'running' || s.status === 'paused')
        .map((s): ObservationSession => ({ ...s, status: 'interrupted' }))
      await putRecords({ sessions: interrupted })
      if (cancelled) return
      setData({ ...loaded, sessions: loaded.sessions.map((s) => interrupted.find((x) => x.id === s.id) ?? s) })
      setNotice(warning ?? null)
      setStatus('ready')
    }).catch((error: unknown) => {
      if (cancelled) return
      setNotice(error instanceof Error ? error.message : String(error))
      setStatus('failed')
    })
    return () => { cancelled = true }
  }, [load])

  const saveCrystal = useCallback(async (crystal: ObservationCrystal) => {
    await putRecords({ crystals: [crystal] })
    setData((d) => ({ ...d, crystals: upsert(d.crystals, crystal).sort(newestFirst) }))
    // Ask the browser not to evict the archive under storage pressure. Refusal is not an error.
    void navigator.storage?.persist?.().catch(() => undefined)

    if (crystal.observationSessionId) {
      const session = await updateRecord('sessions', crystal.observationSessionId, (s) => ({
        ...s, savedCrystalIds: [...new Set([...s.savedCrystalIds, crystal.id])],
      })).catch(() => null) // the crystal itself is safe; it still names its session
      if (session) setData((d) => ({ ...d, sessions: upsert(d.sessions, session) }))
    }
  }, [])

  const removeCrystal = useCallback(async (id: string) => {
    await deleteRecord('crystals', id)
    setData((d) => ({ ...d, crystals: d.crystals.filter((c) => c.id !== id) }))
  }, [])

  const addRevision = useCallback(async (entry: ObservationRevisionEntry) => {
    const updated = await appendRevision(entry.crystalId, entry)
    setData((d) => ({ ...d, crystals: upsert(d.crystals, updated) }))
  }, [])

  const addReview = useCallback(
    (crystalId: string, review: UserReview) => addRevision(createReviewEntry(crystalId, review)),
    [addRevision],
  )

  const saveBaseline = useCallback(async (profile: DeviceProfile, model: BackgroundModel) => {
    const updated = await persistBaseline(profile, model)
    setData((d) => ({ ...d, profiles: upsert(d.profiles, updated), baselines: upsert(d.baselines, model) }))
  }, [])

  const createSession = useCallback(async (session: ObservationSession) => {
    await putRecords({ sessions: [session] })
    setData((d) => ({ ...d, sessions: upsert(d.sessions, session) }))
  }, [])

  /** Update a session's counters without touching savedCrystalIds, which reviews may be adding to meanwhile. */
  const updateSession = useCallback(async (session: ObservationSession) => {
    const merged = await updateRecord('sessions', session.id, (stored) => ({ ...session, savedCrystalIds: stored.savedCrystalIds }))
    setData((d) => ({ ...d, sessions: upsert(d.sessions, merged) }))
  }, [])

  const saveCandidate = useCallback(async (candidate: PendingCandidate) => {
    await putRecords({ candidates: [candidate] })
    setData((d) => ({
      ...d,
      candidates: d.candidates.some((c) => c.id === candidate.id)
        ? d.candidates.map((c) => (c.id === candidate.id ? candidate : c))
        : [...d.candidates, candidate],
    }))
  }, [])

  const removeCandidate = useCallback(async (id: string) => {
    await deleteRecord('candidates', id)
    setData((d) => ({ ...d, candidates: d.candidates.filter((c) => c.id !== id) }))
  }, [])

  /** Adds records that are not here yet. Existing ones are kept: an import must not overwrite later reviews. */
  const importArchive = useCallback(async (contents: ImportedArchive): Promise<number> => {
    const fresh = <T extends { id: string }>(incoming: T[], existing: T[]) =>
      incoming.filter((item) => !existing.some((x) => x.id === item.id))
    const current = await load()
    const crystals = fresh(contents.crystals, current.crystals)
    await putRecords({ crystals, sessions: fresh(contents.sessions, current.sessions) })
    const { crystals: c, sessions, profiles, baselines, candidates } = await load()
    setData({ crystals: c, sessions, profiles, baselines, candidates })
    return crystals.length
  }, [load])

  return {
    ...data, status, notice,
    dismissNotice: useCallback(() => setNotice(null), []),
    saveCrystal, removeCrystal, addRevision, addReview, saveBaseline, createSession, updateSession,
    saveCandidate, removeCandidate, importArchive,
  }
}
