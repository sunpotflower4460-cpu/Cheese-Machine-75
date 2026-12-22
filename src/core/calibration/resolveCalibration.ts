// Decide whether a stored dark baseline may be applied to frames from the current camera.

import type { BackgroundModel, CalibrationUse, DeviceProfile } from '../../types/observation'

/** Hot pixels drift with temperature and age, so an old baseline no longer counts as calibration. */
export const CALIBRATION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export type ResolvedCalibration = {
  use: CalibrationUse
  /** Present when the mask should be used. A stale mask still flags artifacts but earns no trust. */
  model?: BackgroundModel
}

export function resolveCalibration(
  profile: DeviceProfile | undefined,
  models: BackgroundModel[],
  frame: { width: number; height: number },
  now = Date.now(),
): ResolvedCalibration {
  const own = profile
    ? models.filter((m) => m.deviceId === profile.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : []
  if (!profile || own.length === 0) {
    return { use: { status: 'none', deviceProfileId: profile?.id, reason: 'No dark calibration exists for this camera.' } }
  }

  const model = own.find((m) => m.frameWidth === frame.width && m.frameHeight === frame.height)
  if (!model) {
    return {
      use: {
        status: 'available',
        deviceProfileId: profile.id,
        baselineId: own[0].id,
        reason: `Calibration exists for ${own[0].frameWidth}×${own[0].frameHeight}, but this frame is ${frame.width}×${frame.height}, so it was not applied.`,
      },
    }
  }

  const stale = now - new Date(model.createdAt).getTime() > CALIBRATION_MAX_AGE_MS
  return {
    model,
    use: {
      status: stale ? 'stale' : 'applied',
      deviceProfileId: profile.id,
      baselineId: model.id,
      frameCount: model.frameCount,
      hotPixelCount: model.hotPixelMask.length,
      unstablePixelCount: model.unstablePixelMask.length,
      reason: stale
        ? 'The dark baseline is more than 7 days old. Its mask still marks known artifacts, but recalibration is needed.'
        : `Dark baseline from ${model.frameCount} frames applied. This reduces known artifacts; it does not prove particle origin.`,
    },
  }
}
