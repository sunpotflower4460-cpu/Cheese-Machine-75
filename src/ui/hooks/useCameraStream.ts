// Camera stream lifecycle, shared by single capture, dark calibration and observation sessions.

import { useCallback, useEffect, useRef, useState } from 'react'
import { rgbaToLuminance } from '../../core/measurement/luminance'

export type StreamStatus =
  | 'idle'
  | 'requesting'
  | 'stream-attached'
  | 'waiting-metadata'
  | 'ready'
  | 'denied'
  | 'unsupported'
  | 'busy'
  | 'error'

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

/** The camera was granted, but the browser refused to play its preview — a different problem from a denied camera. */
class PlaybackBlockedError extends Error {}

function formatCameraError(err: unknown): { status: StreamStatus; message: string } {
  if (err instanceof PlaybackBlockedError) {
    return { status: 'error', message: `The browser blocked the camera preview. Press Start camera again. (${err.message})` }
  }
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : ''
  const message = err instanceof Error ? err.message : String(err)
  const text = `${name} ${message}`.toLowerCase()

  if (text.includes('notallowed') || text.includes('permission') || text.includes('security')) {
    return {
      status: 'denied',
      message: 'Camera permission denied. Check browser settings and allow camera access.',
    }
  }

  if (text.includes('notreadable') || text.includes('trackstarterror') || text.includes('device in use')) {
    return {
      status: 'busy',
      message: 'Camera is busy or already in use by another app. Close other camera apps and retry.',
    }
  }

  if (text.includes('notfound') || text.includes('devicesnotfound')) {
    return {
      status: 'error',
      message: 'No camera was found for this browser session. Try another browser or device.',
    }
  }

  if (text.includes('overconstrained') || text.includes('constraint')) {
    return {
      status: 'error',
      message: 'The requested camera mode was not available. Retry with the fallback camera mode.',
    }
  }

  return {
    status: 'error',
    message: `Failed to start camera. ${message}`,
  }
}

/** Not in the DOM typings yet; reported by some browsers. exposureTime is in units of 100 µs. */
type CameraTrackSettings = MediaTrackSettings & { exposureTime?: number }

export type CameraInfo = {
  cameraLabel: string
  cameraDeviceId?: string
  frameRate?: number
  width: number
  height: number
}

export type GrabbedFrame = {
  luminance: Float32Array
  width: number
  height: number
  /** Position in the stream; two grabs with the same value saw the same frame */
  mediaTime: number
  /** 0 when the browser does not report it */
  exposureMs: number
  /** Encode the very pixels that were analysed. Only call it for frames worth keeping. */
  toDataUrl: () => string
}

export type CameraStream = Omit<ReturnType<typeof useCameraStream>, 'videoRef'>

export function useCameraStream() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const probeCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const startTokenRef = useRef(0)
  const [status, setStatus] = useState<StreamStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<CameraInfo | null>(null)

  const stopCurrentStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null

    const video = videoRef.current
    if (video) {
      video.pause()
      video.srcObject = null
      video.removeAttribute('src')
      video.load()
    }
  }, [])

  const stop = useCallback(() => {
    startTokenRef.current += 1
    stopCurrentStream()
    setStatus('idle')
    setError(null)
  }, [stopCurrentStream])

  useEffect(() => {
    return () => {
      startTokenRef.current += 1
      stopCurrentStream()
    }
  }, [stopCurrentStream])

  const waitForMetadata = useCallback(async (video: HTMLVideoElement, token: number) => {
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA && video.videoWidth > 0 && video.videoHeight > 0) {
      return
    }

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        window.clearTimeout(timeoutId)
        video.removeEventListener('loadedmetadata', onReady)
        video.removeEventListener('canplay', onReady)
        video.removeEventListener('error', onError)
      }

      const onReady = () => {
        if (startTokenRef.current !== token) return
        cleanup()
        resolve()
      }

      const onError = () => {
        cleanup()
        reject(new Error('Failed to load video metadata.'))
      }

      const timeoutId = window.setTimeout(() => {
        cleanup()
        reject(new Error('Timed out while waiting for camera metadata.'))
      }, 6000)

      video.addEventListener('loadedmetadata', onReady, { once: true })
      video.addEventListener('canplay', onReady, { once: true })
      video.addEventListener('error', onError, { once: true })
    })
  }, [])

  const canDrawVideoFrame = useCallback((video: HTMLVideoElement) => {
    try {
      const probe = probeCanvasRef.current ?? document.createElement('canvas')
      probeCanvasRef.current = probe
      probe.width = 2
      probe.height = 2
      const ctx = probe.getContext('2d', { willReadFrequently: true })
      if (!ctx) return false
      ctx.drawImage(video, 0, 0, 2, 2)
      ctx.getImageData(0, 0, 1, 1)
      return true
    } catch {
      return false
    }
  }, [])

  const waitForDrawableFrame = useCallback(
    async (video: HTMLVideoElement, token: number) => {
      const deadline = Date.now() + 7000

      while (Date.now() < deadline) {
        if (startTokenRef.current !== token) {
          throw new Error('Camera start was cancelled.')
        }

        const activeTrack = streamRef.current?.getVideoTracks()[0]
        if (!activeTrack || activeTrack.readyState === 'ended') {
          throw new Error('Camera stream ended before a frame was available.')
        }

        if (
          video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          video.videoWidth > 0 &&
          video.videoHeight > 0 &&
          canDrawVideoFrame(video)
        ) {
          return
        }

        await sleep(120)
      }

      throw new Error('Timed out while waiting for a drawable camera frame.')
    },
    [canDrawVideoFrame],
  )

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera not supported in this browser. Try Safari or Chrome directly.')
      setStatus('unsupported')
      return
    }

    const token = startTokenRef.current + 1
    startTokenRef.current = token

    stopCurrentStream()
    setError(null)
    setInfo(null)
    setStatus('requesting')

    // Safari only lets a video play that was started by a tap, and by the time the camera is granted
    // the tap has expired. Playing the still empty element now keeps the permission for later.
    const element = videoRef.current
    if (element) {
      element.muted = true
      element.play().catch(() => undefined)
    }

    const constraintsList: MediaStreamConstraints[] = [
      { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: { facingMode: 'environment' }, audio: false },
      { video: true, audio: false },
    ]

    let lastError: unknown

    for (const constraints of constraintsList) {
      let media: MediaStream | null = null

      try {
        if (startTokenRef.current !== token) return
        setStatus('requesting')

        media = await navigator.mediaDevices.getUserMedia(constraints)

        if (startTokenRef.current !== token) {
          media.getTracks().forEach((track) => track.stop())
          return
        }

        const video = videoRef.current
        if (!video) {
          media.getTracks().forEach((track) => track.stop())
          return
        }

        video.muted = true
        video.autoplay = true
        video.playsInline = true
        video.setAttribute('playsinline', 'true')
        video.setAttribute('webkit-playsinline', 'true')

        streamRef.current = media
        setStatus('stream-attached')
        video.srcObject = media

        setStatus('waiting-metadata')
        await waitForMetadata(video, token)
        await video.play().catch((cause: unknown) => {
          throw new PlaybackBlockedError(cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause))
        })
        await waitForDrawableFrame(video, token)

        if (startTokenRef.current !== token) {
          media.getTracks().forEach((track) => track.stop())
          return
        }

        const track = media.getVideoTracks()[0]
        const settings = track.getSettings() as CameraTrackSettings
        // The stream can end on its own: unplugged, permission revoked, or taken by another app.
        track.addEventListener('ended', () => {
          if (startTokenRef.current !== token) return
          setStatus('error')
          setError('The camera stream ended. Restart the camera to continue.')
        })
        setInfo({
          cameraLabel: track.label,
          cameraDeviceId: settings.deviceId,
          frameRate: settings.frameRate,
          width: video.videoWidth,
          height: video.videoHeight,
        })
        setError(null)
        setStatus('ready')
        return
      } catch (err) {
        lastError = err
        media?.getTracks().forEach((track) => track.stop())
        if (streamRef.current === media) streamRef.current = null
        if (videoRef.current) {
          videoRef.current.pause()
          videoRef.current.srcObject = null
        }
      }
    }

    const formatted = formatCameraError(lastError)
    setError(formatted.message)
    setStatus(formatted.status)
  }, [stopCurrentStream, waitForDrawableFrame, waitForMetadata])

  /** Copy the current video frame. Throws with a readable message when there is none. */
  const grabFrame = useCallback((): GrabbedFrame => {
    const video = videoRef.current
    const track = streamRef.current?.getVideoTracks()[0]
    if (!video || !track || track.readyState === 'ended') throw new Error('The camera stream ended. Please restart the camera.')
    if (track.muted) throw new Error('The camera is paused by the system. Check permissions and restart it.')
    const width = video.videoWidth
    const height = video.videoHeight
    if (width === 0 || height === 0) throw new Error('The camera has not delivered a frame yet.')

    const canvas = canvasRef.current ?? document.createElement('canvas')
    canvasRef.current = canvas
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('This browser cannot read camera pixels (no 2D canvas).')
    context.drawImage(video, 0, 0, width, height)
    const pixels = context.getImageData(0, 0, width, height)
    const { exposureTime } = track.getSettings() as CameraTrackSettings

    return {
      luminance: rgbaToLuminance(pixels.data),
      width,
      height,
      mediaTime: video.currentTime,
      exposureMs: exposureTime ? exposureTime / 10 : 0,
      toDataUrl: () => {
        context.putImageData(pixels, 0, 0)
        return canvas.toDataURL('image/png')
      },
    }
  }, [])

  return { videoRef, status, error, info, start, stop, grabFrame }
}
