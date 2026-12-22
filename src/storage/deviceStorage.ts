// Device profiles: which physical camera a baseline belongs to.

import type { BackgroundModel, DeviceProfile } from '../types/observation'
import { putRecords } from './db'

export type CameraIdentity = { cameraLabel: string; cameraDeviceId?: string }

/**
 * Browser device ids are stable per site until the user clears site data; the label survives that.
 * The user agent is recorded but not matched on: it changes with every browser update.
 */
export function findProfile(profiles: DeviceProfile[], camera: CameraIdentity): DeviceProfile | undefined {
  return (camera.cameraDeviceId ? profiles.find((p) => p.cameraDeviceId === camera.cameraDeviceId) : undefined)
    ?? profiles.find((p) => p.cameraLabel !== '' && p.cameraLabel === camera.cameraLabel)
}

export function createProfile(camera: CameraIdentity, now = new Date().toISOString()): DeviceProfile {
  return {
    id: `device_${crypto.randomUUID?.() ?? `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`}`,
    deviceLabel: camera.cameraLabel || 'Unnamed camera',
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    cameraLabel: camera.cameraLabel,
    cameraDeviceId: camera.cameraDeviceId,
    sourceType: 'camera',
    firstSeenAt: now,
    baselineIds: [],
  }
}

/** Save a baseline and link it to its profile in one transaction. */
export async function saveBaseline(profile: DeviceProfile, model: BackgroundModel): Promise<DeviceProfile> {
  const updated: DeviceProfile = {
    ...profile,
    lastCalibratedAt: model.createdAt,
    baselineIds: [...profile.baselineIds.filter((id) => id !== model.id), model.id],
  }
  await putRecords({ profiles: [updated], baselines: [model] })
  return updated
}
