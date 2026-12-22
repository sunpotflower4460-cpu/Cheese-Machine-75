import type { EventFeatures, ObservationInput } from '../../types/observation'

const FEATURES: Array<{ key: keyof EventFeatures; label: string; description: string }> = [
  { key: 'brightness', label: 'Brightness', description: 'Contrast of the candidate against the background' },
  { key: 'length', label: 'Length', description: 'Extent along the main axis (24 px → 0.5)' },
  { key: 'width', label: 'Width', description: 'Extent across the main axis (24 px → 0.5)' },
  { key: 'linearity', label: 'Linearity', description: '1 − width / length' },
  { key: 'curvature', label: 'Curvature', description: 'Bend of the centreline (semicircle → 1)' },
  { key: 'scatterScore', label: 'Scatter', description: 'Share of the signal outside the main candidate' },
  { key: 'clusterScore', label: 'Cluster', description: 'How filled, round and large the shape is' },
  { key: 'rarityScore', label: 'Rarity', description: 'Rank against the observations saved here' },
  { key: 'noiseScore', label: 'Noise', description: 'Spread of the background brightness' },
]

/** Measured features. A value that was not measured is shown as such, never as a number. */
export function FeatureGrid({ features, input }: { features: EventFeatures; input: ObservationInput }) {
  const track = input.thresholdSignal?.detectedTracks?.[0]
  const pixels: Partial<Record<keyof EventFeatures, string>> = track
    ? { length: `${track.lengthPx.toFixed(1)} px`, width: `${track.widthPx.toFixed(1)} px` }
    : {}
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {FEATURES.map(({ key, label, description }) => {
        const measured = !input.unmeasuredFeatures?.includes(key)
        return (
          <div key={key} className="bg-slate-900/60 border border-slate-700 rounded-md p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-slate-300 text-xs font-semibold">{label}</p>
                <p className="text-slate-400 text-[11px] mt-0.5">{description}</p>
              </div>
              {measured ? (
                <div className="text-right shrink-0">
                  <p className="text-slate-200 font-mono text-sm">{features[key].toFixed(3)}</p>
                  {pixels[key] && <p className="text-slate-400 font-mono text-[11px]">{pixels[key]}</p>}
                </div>
              ) : (
                <span className="text-slate-400 text-xs shrink-0">not measured</span>
              )}
            </div>
            {measured && (
              <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden mt-2">
                <div className="h-full bg-sky-500 rounded-full" style={{ width: `${Math.round(features[key] * 100)}%` }} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
