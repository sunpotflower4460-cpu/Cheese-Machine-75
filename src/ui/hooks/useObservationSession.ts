// Runs a low-frequency observation session on a live camera stream.
// The loop lives in refs; React state only mirrors it for display.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ObservationStore } from '../../app/useObservationStore'
import type { ResolvedCalibration } from '../../core/calibration/resolveCalibration'
import { buildHotPixelLookup } from '../../core/measurement/hotPixels'
import { assessDataQuality } from '../../core/observation/assessDataQuality'
import { buildInputFromSessionCandidate } from '../../core/observation/detectObservationEvent'
import { createRecurrenceEntry } from '../../core/revision/review'
import { isSamePlace, SESSION_DETECTION_VERSION, SessionAnalyzer } from '../../core/session/sessionAnalyzer'
import type { PendingCandidate } from '../../storage/db'
import type { ObservationInput, ObservationSession } from '../../types/observation'
import type { CameraStream } from './useCameraStream'

export const MAX_PENDING_CANDIDATES = 12
const PERSIST_INTERVAL_MS = 15_000

export type PauseReason = 'user' | 'hidden' | 'queue-full'

const placeOf = (input: ObservationInput) => input.thresholdSignal?.components?.acceptedComponents[0]?.centroid

type Engine = {
  session: ObservationSession
  analyzer: SessionAnalyzer
  calibration: ResolvedCalibration
  timer: number | undefined
  runningSince: number | null
  lastMediaTime: number
  lastPersist: number
  wakeLock: WakeLockSentinel | null
}

export function useObservationSession(camera: CameraStream, store: ObservationStore) {
  const [session, setSession] = useState<ObservationSession | null>(null)
  const [pauseReason, setPauseReason] = useState<PauseReason | null>(null)
  const [error, setError] = useState<string | null>(null)
  const engineRef = useRef<Engine | null>(null)
  const storeRef = useRef(store)
  const tickRef = useRef<() => void>(() => undefined)
  useEffect(() => { storeRef.current = store }, [store])

  const persist = useCallback((engine: Engine) => {
    engine.lastPersist = performance.now()
    storeRef.current.updateSession(engine.session).catch((e: unknown) => {
      setError(`Session progress could not be saved: ${e instanceof Error ? e.message : String(e)}`)
    })
  }, [])

  /** Fold the time since the last call into activeMs, so pauses never count as observing. */
  const accrueTime = (engine: Engine) => {
    const now = performance.now()
    if (engine.runningSince !== null) {
      engine.session = { ...engine.session, activeMs: engine.session.activeMs + (now - engine.runningSince) }
      engine.runningSince = now
    }
  }

  const halt = useCallback((engine: Engine) => {
    window.clearTimeout(engine.timer)
    accrueTime(engine)
    engine.runningSince = null
    void engine.wakeLock?.release().catch(() => undefined)
    engine.wakeLock = null
  }, [])

  const pause = useCallback((reason: PauseReason) => {
    const engine = engineRef.current
    if (!engine || engine.runningSince === null) return
    halt(engine)
    engine.session = { ...engine.session, status: 'paused' }
    setSession(engine.session)
    setPauseReason(reason)
    persist(engine)
  }, [halt, persist])

  const resume = useCallback(() => {
    const engine = engineRef.current
    if (!engine || engine.runningSince !== null) return
    engine.analyzer.resetReference()
    engine.runningSince = performance.now()
    engine.session = { ...engine.session, status: 'running' }
    setSession(engine.session)
    setPauseReason(null)
    // Without this a phone turns its screen off after a minute and the browser suspends the camera.
    navigator.wakeLock?.request('screen').then((lock) => {
      if (engine.runningSince === null) void lock.release()
      else engine.wakeLock = lock
    }).catch(() => undefined)
    tickRef.current()
  }, [])

  const finish = useCallback((status: 'completed' | 'interrupted') => {
    const engine = engineRef.current
    if (!engine) return
    halt(engine)
    engine.session = { ...engine.session, status, endedAt: new Date().toISOString() }
    engineRef.current = null
    setSession(engine.session)
    setPauseReason(null)
    persist(engine)
  }, [halt, persist])

  /** A later flash at the same place weakens every earlier candidate there, reviewed or not. */
  const markRecurrence = useCallback((sessionId: string, at: { x: number; y: number }) => {
    const { candidates, crystals, saveCandidate, addRevision } = storeRef.current
    for (const candidate of candidates) {
      const place = placeOf(candidate.input)
      if (candidate.sessionId !== sessionId || !candidate.input.temporal || !place || !isSamePlace(place, at)) continue
      const input: ObservationInput = {
        ...candidate.input,
        temporal: { ...candidate.input.temporal, recurrenceCount: candidate.input.temporal.recurrenceCount + 1 },
      }
      void saveCandidate({ ...candidate, input: { ...input, qualityAssessment: assessDataQuality(input) } }).catch(() => undefined)
    }
    for (const crystal of crystals) {
      const place = placeOf(crystal.pipelineResult.input)
      if (crystal.observationSessionId !== sessionId || !place || !isSamePlace(place, at)) continue
      if (crystal.revisionHistory.some((entry) => entry.trigger === 'recheck_flag')) continue
      void addRevision(createRecurrenceEntry(crystal.id)).catch(() => undefined)
    }
  }, [])

  const { grabFrame, info } = camera
  const tick = useCallback(() => {
    const engine = engineRef.current
    if (!engine || engine.runningSince === null) return
    const startedAt = performance.now()
    const interval = 1000 / engine.session.targetFps
    let pending = storeRef.current.candidates.length
    try {
      const frame = grabFrame()
      // The sensor may deliver fewer frames than we ask for; never analyse the same one twice.
      if (frame.mediaTime !== engine.lastMediaTime) {
        engine.lastMediaTime = frame.mediaTime
        if (frame.width !== engine.session.frameWidth || frame.height !== engine.session.frameHeight) {
          throw new Error('The camera resolution changed, so frames are no longer comparable. Start a new session.')
        }
        const verdict = engine.analyzer.process(frame.luminance, frame.width, frame.height, startedAt)
        const next = { ...engine.session, analyzedFrameCount: engine.session.analyzedFrameCount + 1 }
        if (verdict.kind === 'rejected') {
          next.rejectedCounts = { ...next.rejectedCounts, [verdict.reason]: next.rejectedCounts[verdict.reason] + 1 }
          if (verdict.recurredAt) markRecurrence(next.id, verdict.recurredAt)
        }
        if (verdict.kind === 'candidate') {
          next.candidateFrameCount += 1
          pending += 1 // not in React state yet
          const input = buildInputFromSessionCandidate(
            { rawImageUri: frame.toDataUrl(), cameraLabel: info?.cameraLabel || 'Unnamed camera', exposureMs: frame.exposureMs },
            verdict.analysis, verdict.temporal, engine.calibration.use, next.id,
          )
          const candidate: PendingCandidate = {
            id: input.eventId, sessionId: next.id, capturedAt: input.context.timestamp, input,
          }
          storeRef.current.saveCandidate(candidate).catch((e: unknown) => {
            setError(`A candidate frame could not be stored: ${e instanceof Error ? e.message : String(e)}`)
            pause('user')
          })
        }
        engine.session = next
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      finish('interrupted')
      return
    }

    accrueTime(engine)
    setSession(engine.session)
    if (pending >= MAX_PENDING_CANDIDATES) {
      pause('queue-full')
      return
    }
    if (performance.now() - engine.lastPersist > PERSIST_INTERVAL_MS) persist(engine)
    engine.timer = window.setTimeout(() => tickRef.current(), Math.max(0, interval - (performance.now() - startedAt)))
  }, [finish, grabFrame, info, markRecurrence, pause, persist])
  useEffect(() => { tickRef.current = tick }, [tick])

  const start = useCallback(async (targetFps: number, calibration: ResolvedCalibration) => {
    if (!info || engineRef.current) return
    setError(null)
    const created: ObservationSession = {
      id: `session_${crypto.randomUUID?.() ?? Date.now()}`,
      deviceId: calibration.use.deviceProfileId ?? (info.cameraLabel || 'Unnamed camera'),
      baselineId: calibration.model?.id,
      startedAt: new Date().toISOString(),
      activeMs: 0,
      frameWidth: info.width,
      frameHeight: info.height,
      targetFps,
      analyzedFrameCount: 0,
      candidateFrameCount: 0,
      rejectedCounts: { static: 0, hotPixel: 0, globalChange: 0, recurring: 0, notDark: 0 },
      savedCrystalIds: [],
      detectionVersion: SESSION_DETECTION_VERSION,
      status: 'paused',
    }
    try {
      await storeRef.current.createSession(created)
    } catch (e) {
      setError(`The session could not be created: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    engineRef.current = {
      session: created,
      analyzer: new SessionAnalyzer(calibration.model ? buildHotPixelLookup(calibration.model) : undefined),
      calibration,
      timer: undefined,
      runningSince: null,
      lastMediaTime: -1,
      lastPersist: performance.now(),
      wakeLock: null,
    }
    resume()
  }, [info, resume])

  // Browsers suspend hidden tabs: pause honestly instead of counting time in which nothing was seen.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) pause('hidden')
      else if (pauseReason === 'hidden') resume()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [pause, pauseReason, resume])

  // The camera went away (unplugged, stopped, permission revoked).
  const cameraLost = camera.status !== 'ready'
  useEffect(() => {
    if (cameraLost) finish('interrupted')
  }, [cameraLost, finish])

  useEffect(() => () => finish('interrupted'), [finish])

  const active = session !== null && (session.status === 'running' || session.status === 'paused')
  return { session, active, pauseReason, error, start, pause, resume, finish }
}
