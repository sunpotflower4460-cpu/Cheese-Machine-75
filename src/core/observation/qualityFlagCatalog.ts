import type { DataQualityFlag } from '../../types/observation'

export const QUALITY_FLAG_LABELS: Record<DataQualityFlag, string> = {
  'placeholder-measurement': 'Placeholder measurement',
  'baseline-missing': 'Not calibrated',
  'calibration-stale': 'Calibration stale',
  'light-leak-suspected': 'Light leak suspected',
  'frame-too-bright': 'Frame too bright',
  'low-signal': 'Low signal',
  'hot-pixel-overlap-high': 'Hot-pixel overlap high',
  'thermal-noise-high': 'Background noise high',
  'device-moving': 'Device moving',
  'compression-risk': 'Compression risk',
  'good-dark-frame': 'Good dark frame',
  'stable-device': 'Stable between frames',
  'calibrated-session': 'Dark calibration applied',
  'no-candidate': 'No candidate found',
  'many-isolated-pixels': 'Many isolated spots',
  'recurring-location': 'Recurring location',
}

/** Flags that support trust in the measurement. They never support a claim about origin. */
export const POSITIVE_QUALITY_FLAGS: ReadonlySet<DataQualityFlag> = new Set<DataQualityFlag>([
  'good-dark-frame', 'stable-device', 'calibrated-session',
])
