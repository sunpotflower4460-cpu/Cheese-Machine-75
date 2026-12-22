// One live camera, three uses: capture a single frame, observe over time, calibrate in the dark.

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Camera, CameraOff, Image as ImageIcon, Pause, Play, Square } from 'lucide-react'
import type { ObservationStore } from '../../app/useObservationStore'
import { MIN_CALIBRATION_FRAMES } from '../../core/calibration/darkCalibration'
import { resolveCalibration, type ResolvedCalibration } from '../../core/calibration/resolveCalibration'
import { buildHotPixelLookup } from '../../core/measurement/hotPixels'
import { buildInputFromCameraFrame } from '../../core/observation/detectObservationEvent'
import { findProfile } from '../../storage/deviceStorage'
import type { ObservationInput } from '../../types/observation'
import { useCameraStream, type StreamStatus } from '../hooks/useCameraStream'
import { useDarkCalibration } from '../hooks/useDarkCalibration'
import { MAX_PENDING_CANDIDATES, useObservationSession } from '../hooks/useObservationSession'
import { SessionStats } from './SessionStats'

type Props = {
  store: ObservationStore
  onFrame: (input: ObservationInput) => void
  onBusyChange: (busy: boolean) => void
}

type Task = 'session' | 'single' | 'calibrate'

const TASKS: Array<{ id: Task; label: string }> = [
  { id: 'session', label: 'Observe' },
  { id: 'single', label: 'Single frame' },
  { id: 'calibrate', label: 'Calibrate' },
]

const STATUS_TEXT: Record<StreamStatus, string> = {
  idle: 'Start the camera to begin.',
  requesting: 'Requesting camera access…',
  'stream-attached': 'Camera connected. Preparing preview…',
  'waiting-metadata': 'Waiting for the first frame…',
  ready: 'Live',
  denied: 'Camera unavailable',
  unsupported: 'Camera unavailable',
  busy: 'Camera unavailable',
  error: 'Camera unavailable',
}

const CALIBRATION_STYLE: Record<ResolvedCalibration['use']['status'], { label: string; color: string }> = {
  none: { label: 'Not calibrated', color: 'text-amber-300' },
  available: { label: 'Calibration does not match', color: 'text-amber-300' },
  stale: { label: 'Calibration out of date', color: 'text-amber-300' },
  applied: { label: 'Calibration applied', color: 'text-green-300' },
}

const primaryButton = 'flex items-center justify-center gap-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-slate-700 disabled:text-slate-500 text-slate-950 text-sm font-semibold px-4 py-2.5'
const secondaryButton = 'flex items-center justify-center gap-2 rounded-lg border border-slate-600 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-sm px-4 py-2.5'
const selectClass = 'rounded border border-slate-600 bg-slate-900 text-slate-100 text-sm px-2 py-1.5'

export function CameraPanel({ store, onFrame, onBusyChange }: Props) {
  const { videoRef, ...camera } = useCameraStream()
  const [task, setTask] = useState<Task>('session')
  const [fps, setFps] = useState(2)
  const [frameTarget, setFrameTarget] = useState(60)
  const [captureError, setCaptureError] = useState<string | null>(null)

  const { info, status } = camera
  const ready = status === 'ready'
  const profile = info ? findProfile(store.profiles, info) : undefined
  const calibration = useMemo(
    () => (info ? resolveCalibration(profile, store.baselines, info) : null),
    [info, profile, store.baselines],
  )

  const session = useObservationSession(camera, store)
  const dark = useDarkCalibration({ camera, profile, saveBaseline: store.saveBaseline })
  const savedIds = store.sessions.find((s) => s.id === session.session?.id)?.savedCrystalIds ?? []
  const calibrating = dark.state.phase === 'running'
  const busy = session.active || calibrating
  useEffect(() => { onBusyChange(busy) }, [busy, onBusyChange])
  useEffect(() => () => onBusyChange(false), [onBusyChange])

  const startSession = () => {
    if (!calibration) return
    void session.start(fps, calibration)
  }
  const endSession = () => session.finish('completed')

  const captureSingle = () => {
    if (!calibration) return
    try {
      const frame = camera.grabFrame()
      setCaptureError(null)
      onFrame(buildInputFromCameraFrame(
        {
          luminance: frame.luminance, width: frame.width, height: frame.height,
          rawImageUri: frame.toDataUrl(), cameraLabel: info?.cameraLabel || 'Unnamed camera', exposureMs: frame.exposureMs,
        },
        calibration.use,
        calibration.model ? buildHotPixelLookup(calibration.model) : undefined,
      ))
    } catch (error) {
      setCaptureError(error instanceof Error ? error.message : String(error))
    }
  }

  const stopCamera = () => {
    if (session.active) endSession()
    dark.cancel()
    camera.stop()
  }

  const isLoading = status === 'requesting' || status === 'stream-attached' || status === 'waiting-metadata'
  const errorText = camera.error ?? session.error ?? captureError

  return (
    <section className="mb-4 rounded-xl border border-slate-700 bg-slate-900 p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-white">{info?.cameraLabel || 'Camera'}</h2>
          <p className="text-xs text-slate-400">
            {info ? `${info.width}×${info.height}${info.frameRate ? ` at up to ${Math.round(info.frameRate)} fps` : ''}` : STATUS_TEXT[status]}
          </p>
        </div>
        {ready
          ? <button onClick={stopCamera} className={secondaryButton}><CameraOff size={14} />Stop camera</button>
          : <button onClick={camera.start} disabled={isLoading} className={primaryButton}><Camera size={14} />{isLoading ? 'Starting…' : 'Start camera'}</button>}
      </div>

      <div className="relative overflow-hidden rounded-lg border border-slate-700 bg-black aspect-video max-h-[45vh] w-full">
        <video ref={videoRef} className="h-full w-full object-contain" autoPlay playsInline muted />
        {!ready && (
          <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-slate-300">{STATUS_TEXT[status]}</p>
        )}
        {ready && session.session?.status === 'running' && (
          <span className="absolute left-2 top-2 rounded bg-slate-950/80 px-2 py-1 text-xs text-green-300">Observing</span>
        )}
      </div>

      {errorText && (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-amber-700/50 bg-amber-950/30 p-3 text-sm text-amber-100">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-300" />
          <p>{errorText}</p>
        </div>
      )}

      {calibration && (
        <p className="mt-3 text-xs text-slate-400">
          <span className={`font-semibold ${CALIBRATION_STYLE[calibration.use.status].color}`}>
            {CALIBRATION_STYLE[calibration.use.status].label}
          </span>
          {' — '}{calibration.use.reason}
          {calibration.model && ` Known pixels: ${calibration.model.hotPixelMask.length} hot, ${calibration.model.unstablePixelMask.length} unstable.`}
        </p>
      )}

      {ready && (
        <>
          <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-slate-950 p-1" role="tablist" aria-label="Camera task">
            {TASKS.map(({ id, label }) => (
              <button
                key={id}
                role="tab"
                aria-selected={task === id}
                disabled={busy && task !== id}
                onClick={() => setTask(id)}
                className={`rounded-md px-2 py-2 text-sm disabled:opacity-40 ${task === id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {task === 'session' && (
            <div className="mt-3 space-y-3">
              {!session.active && (
                <p className="text-sm text-slate-300">
                  Samples frames while the lens stays covered. A frame is kept for review when something bright appears that
                  was absent a moment before and is not a known bad pixel.
                </p>
              )}
              {session.session && (
                // Saves happen in the review below, so their count comes from the store, not from the loop.
                <SessionStats session={{ ...session.session, savedCrystalIds: savedIds }} />
              )}
              {session.pauseReason === 'queue-full' && (
                <p className="text-sm text-amber-200">
                  Paused: {MAX_PENDING_CANDIDATES} candidates are waiting. Review some below, then resume. This many usually means light leaks or an uncalibrated sensor.
                </p>
              )}
              {session.pauseReason === 'hidden' && <p className="text-sm text-amber-200">Paused while this tab was in the background.</p>}
              {session.active ? (
                <div className="flex gap-2">
                  {session.pauseReason
                    ? (
                      <button onClick={session.resume} disabled={store.candidates.length >= MAX_PENDING_CANDIDATES} className={primaryButton}>
                        <Play size={14} />Resume
                      </button>
                    )
                    : <button onClick={() => session.pause('user')} className={secondaryButton}><Pause size={14} />Pause</button>}
                  <button onClick={endSession} className={secondaryButton}><Square size={14} />End session</button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    onClick={startSession}
                    disabled={store.candidates.length >= MAX_PENDING_CANDIDATES}
                    className={primaryButton}
                  >
                    <Play size={14} />Start observation
                  </button>
                  <label className="flex items-center gap-2 text-sm text-slate-300">
                    Sample
                    <select value={fps} onChange={(e) => setFps(Number(e.target.value))} className={selectClass}>
                      {[1, 2, 5, 10].map((n) => <option key={n} value={n}>{n} per second</option>)}
                    </select>
                  </label>
                  <p className="w-full text-xs text-slate-400">
                    Whatever happens between two samples is not seen. A higher rate misses less but uses more battery and heats the sensor.
                  </p>
                </div>
              )}
            </div>
          )}

          {task === 'single' && (
            <div className="mt-3 space-y-2">
              <p className="text-sm text-slate-300">One frame cannot tell a static bright pixel from a brief event. Use it to check your setup.</p>
              <button onClick={captureSingle} className={primaryButton}><ImageIcon size={14} />Capture frame</button>
            </div>
          )}

          {task === 'calibrate' && (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-slate-300">
                Cover the lens. The app records dark frames and marks pixels that light up repeatedly. This reduces known
                artifacts; it does not certify the sensor or prove what a candidate is.
              </p>
              {dark.state.phase === 'running' && (
                <div>
                  <div className="h-2 rounded-full bg-slate-700 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={dark.state.target} aria-valuenow={dark.state.done}>
                    <div className="h-full bg-amber-400" style={{ width: `${(dark.state.done / dark.state.target) * 100}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-slate-300">{dark.state.done} of {dark.state.target} dark frames</p>
                  {dark.state.hint && <p className="mt-1 text-xs text-amber-200">{dark.state.hint}</p>}
                </div>
              )}
              {dark.state.phase === 'failed' && <p role="alert" className="text-sm text-amber-200">Calibration stopped: {dark.state.reason}</p>}
              {dark.state.phase === 'finished' && (
                <p className="text-sm text-green-200">
                  Calibration saved: {dark.state.model.hotPixelMask.length} hot and {dark.state.model.unstablePixelMask.length} unstable pixels in {dark.state.model.frameCount} frames.
                </p>
              )}
              {calibrating
                ? <button onClick={dark.cancel} className={secondaryButton}>Cancel</button>
                : (
                  <div className="flex flex-wrap items-center gap-3">
                    <button onClick={() => dark.run(frameTarget)} className={primaryButton}>
                      {calibration?.model ? 'Recalibrate' : 'Start calibration'}
                    </button>
                    <label className="flex items-center gap-2 text-sm text-slate-300">
                      Frames
                      <select value={frameTarget} onChange={(e) => setFrameTarget(Number(e.target.value))} className={selectClass}>
                        {[MIN_CALIBRATION_FRAMES, 60, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>
                  </div>
                )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
