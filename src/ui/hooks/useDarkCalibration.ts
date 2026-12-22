import { useCallback, useEffect, useRef, useState } from 'react'
import { DarkCalibration } from '../../core/calibration/darkCalibration'
import type { BackgroundModel, DeviceProfile } from '../../types/observation'
import { createProfile } from '../../storage/deviceStorage'
import type { CameraStream } from './useCameraStream'

const FRAME_INTERVAL_MS = 120
const MAX_CONSECUTIVE_REJECTIONS = 20

export type CalibrationState =
  | { phase: 'idle' }
  | { phase: 'running'; done: number; target: number; hint?: string }
  | { phase: 'finished'; model: BackgroundModel }
  | { phase: 'failed'; reason: string }

type Options = {
  camera: CameraStream
  profile: DeviceProfile | undefined
  saveBaseline: (profile: DeviceProfile, model: BackgroundModel) => Promise<void>
}

export function useDarkCalibration({ camera, profile, saveBaseline }: Options) {
  const [state, setState] = useState<CalibrationState>({ phase: 'idle' })
  const timerRef = useRef<number | undefined>(undefined)

  const cancel = useCallback(() => {
    window.clearInterval(timerRef.current)
    setState({ phase: 'idle' })
  }, [])

  useEffect(() => () => window.clearInterval(timerRef.current), [])

  const run = useCallback((target: number) => {
    const { info, grabFrame } = camera
    if (!info) return
    window.clearInterval(timerRef.current)
    let calibration: DarkCalibration | null = null
    let lastMediaTime = -1
    let rejections = 0
    setState({ phase: 'running', done: 0, target })

    const fail = (reason: string) => {
      window.clearInterval(timerRef.current)
      setState({ phase: 'failed', reason })
    }

    timerRef.current = window.setInterval(() => {
      try {
        const frame = grabFrame()
        if (frame.mediaTime === lastMediaTime) return // same frame as before: not a new sample
        lastMediaTime = frame.mediaTime
        calibration ??= new DarkCalibration(frame.width, frame.height)

        const added = calibration.addFrame(frame.luminance)
        if (!added.ok) {
          rejections += 1
          if (rejections >= MAX_CONSECUTIVE_REJECTIONS) fail(added.reason)
          else setState({ phase: 'running', done: calibration.frameCount, target, hint: added.reason })
          return
        }
        rejections = 0
        if (calibration.frameCount < target) {
          setState({ phase: 'running', done: calibration.frameCount, target })
          return
        }

        window.clearInterval(timerRef.current)
        const owner = profile ?? createProfile(info)
        const id = `baseline_${crypto.randomUUID?.() ?? Date.now()}`
        const built = calibration.build(owner.id, id, new Date().toISOString())
        if (!built.ok) {
          fail(built.reason)
          return
        }
        saveBaseline(owner, built.model).then(
          () => setState({ phase: 'finished', model: built.model }),
          (error: unknown) => fail(`The calibration could not be saved: ${error instanceof Error ? error.message : String(error)}`),
        )
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error))
      }
    }, FRAME_INTERVAL_MS)
  }, [camera, profile, saveBaseline])

  return { state, run, cancel }
}
