import { useState } from 'react'
import { Maximize2, ZoomIn } from 'lucide-react'
import { measuredTrackPoints } from '../../core/simulation/buildOverlayHypothesis'
import { HOT_OVERLAP_HIGH } from '../../core/measurement/hotPixels'
import type { ForegroundPixel, OverlayHypothesis, ThresholdSignal } from '../../types/observation'

type OverlayCanvasProps = {
  rawImageUri?: string
  hypotheses: OverlayHypothesis[]
  thresholdSignal?: ThresholdSignal
  showOverlay: boolean
  width?: number
  height?: number
}

type OverlayLayerKey =
  | 'bright-pixels'
  | 'components'
  | 'measured-track'
  | 'predicted-track'
  | 'simulated-track'
  | 'rejected-pixels'
  | 'hot-pixels'

type OverlayLayerMeta = {
  label: string
  origin: 'Measured' | 'Inferred' | 'Simulated' | 'Rejected'
  color: string
  dashArray?: string
}

const DEFAULT_LAYER_VISIBILITY: Record<OverlayLayerKey, boolean> = {
  'bright-pixels': true,
  components: true,
  'measured-track': true,
  'predicted-track': true,
  'simulated-track': true,
  'rejected-pixels': true,
  'hot-pixels': true,
}

const LAYER_META: Record<OverlayLayerKey, OverlayLayerMeta> = {
  'bright-pixels': { label: 'Bright pixels', origin: 'Measured', color: '#f8fafc' },
  components: { label: 'Components', origin: 'Measured', color: '#22c55e' },
  'measured-track': { label: 'Measured track', origin: 'Measured', color: '#4ade80' },
  'predicted-track': { label: 'Predicted track', origin: 'Inferred', color: '#60a5fa', dashArray: '5 2' },
  'simulated-track': { label: 'Simulated track', origin: 'Simulated', color: '#f59e0b', dashArray: '2 2' },
  'rejected-pixels': { label: 'Rejected pixels', origin: 'Rejected', color: '#f87171' },
  'hot-pixels': { label: 'Known hot pixels', origin: 'Rejected', color: '#e879f9' },
}

/** Smallest region shown when zoomed in, so a 3 px dot is not blown up beyond recognition */
const MIN_ZOOM_SPAN_PX = 24

/**
 * Raw image and overlays share one SVG coordinate system whose unit is one image pixel.
 * They therefore cannot drift apart, whatever the aspect ratio or zoom.
 */
export function OverlayCanvas({
  rawImageUri,
  hypotheses,
  thresholdSignal,
  showOverlay,
  width = 300,
  height = 200,
}: OverlayCanvasProps) {
  const [layerVisibility, setLayerVisibility] = useState<Record<OverlayLayerKey, boolean>>(DEFAULT_LAYER_VISIBILITY)
  const [zoomed, setZoomed] = useState(false)
  const hasMeasuredFrame = (thresholdSignal?.foreground.width ?? 1) > 1
  // Without pixel analysis (samples) the overlay hypotheses live on a 100 × 100 canvas.
  const frameWidth = hasMeasuredFrame ? thresholdSignal!.foreground.width : 100
  const frameHeight = hasMeasuredFrame ? thresholdSignal!.foreground.height : 100

  const components = thresholdSignal?.components?.acceptedComponents ?? []
  const rejectedComponents = thresholdSignal?.components?.rejectedComponents ?? []
  const isHot = (overlap?: number) => (overlap ?? 0) >= HOT_OVERLAP_HIGH
  const hotPixels = [...components, ...rejectedComponents].filter((c) => isHot(c.hotPixelOverlap)).flatMap((c) => c.pixels)
  const rejectedPixels = rejectedComponents.filter((c) => !isHot(c.hotPixelOverlap)).flatMap((c) => c.pixels)
  const cleanComponents = components.filter((c) => !isHot(c.hotPixelOverlap))
  const brightPixels = cleanComponents.flatMap((c) => c.pixels)
  const measuredTracks = (thresholdSignal?.detectedTracks ?? []).filter((t) => !isHot(t.hotPixelOverlap))
  // Extending the line through a known bad pixel would suggest a track that nobody claims.
  const shownHypotheses = hasMeasuredFrame && measuredTracks.length === 0 ? [] : hypotheses
  const predictedTrackHypotheses = shownHypotheses.filter((h) => h.kind === 'predicted')
  const simulatedTrackHypotheses = shownHypotheses.filter((h) => h.kind === 'simulated')
  const availableLayers = (Object.keys(LAYER_META) as OverlayLayerKey[]).filter((key) => {
    switch (key) {
      case 'bright-pixels': return brightPixels.length > 0
      case 'components': return cleanComponents.length > 0
      case 'measured-track': return measuredTracks.length > 0
      case 'predicted-track': return predictedTrackHypotheses.length > 0
      case 'simulated-track': return simulatedTrackHypotheses.length > 0
      case 'rejected-pixels': return rejectedPixels.length > 0
      case 'hot-pixels': return hotPixels.length > 0
    }
  })

  const target = components[0] ?? rejectedComponents[0]
  const view = zoomed && target
    ? zoomBox(target.boundingBox, width / height)
    : { x: 0, y: 0, width: frameWidth, height: frameHeight }
  // Screen size of one viewBox unit, used to keep lines and markers visible at any scale
  const scale = Math.min(width / view.width, height / view.height)
  const minMarker = 1.5 / scale

  const toPolyline = (pts: Array<{ x: number; y: number }>) => pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')
  const fromPercent = (p: { x: number; y: number }) => ({ x: (p.x / 100) * frameWidth, y: (p.y / 100) * frameHeight })
  const pixelCentre = (p: { x: number; y: number }) => ({ x: p.x + 0.5, y: p.y + 0.5 })

  const renderPixels = (prefix: string, pixels: ForegroundPixel[], fill: string, opacity: number) => {
    const size = Math.max(1, minMarker)
    return pixels.map((pixel) => (
      <rect
        key={`${prefix}-${pixel.x}-${pixel.y}`}
        x={pixel.x + 0.5 - size / 2}
        y={pixel.y + 0.5 - size / 2}
        width={size}
        height={size}
        fill={fill}
        fillOpacity={opacity}
      />
    ))
  }

  const renderHypothesis = (hypothesis: OverlayHypothesis, layer: 'predicted-track' | 'simulated-track') => (
    <polyline
      key={hypothesis.id}
      points={toPolyline(hypothesis.points.map(fromPercent))}
      fill="none"
      stroke={LAYER_META[layer].color}
      strokeWidth="1.5"
      vectorEffect="non-scaling-stroke"
      strokeOpacity={Math.max(0.35, hypothesis.confidence)}
      strokeDasharray={LAYER_META[layer].dashArray}
      strokeLinecap="round"
    />
  )

  const toggleLayer = (layer: OverlayLayerKey) => {
    setLayerVisibility((current) => ({ ...current, [layer]: !current[layer] }))
  }

  return (
    <div className="space-y-2 max-w-full" style={{ width }}>
      <div
        className="relative w-full rounded-lg overflow-hidden border border-slate-600 bg-black"
        style={{ aspectRatio: `${width} / ${height}` }}
      >
        {rawImageUri ? (
          <svg
            className="absolute inset-0 h-full w-full"
            viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Raw event image"
          >
            <image
              href={rawImageUri}
              x={0}
              y={0}
              width={frameWidth}
              height={frameHeight}
              preserveAspectRatio={hasMeasuredFrame ? 'none' : 'xMidYMid meet'}
              style={{ imageRendering: 'pixelated' }}
            />
            {showOverlay && (
              <g>
                {layerVisibility['bright-pixels'] && renderPixels('bright', brightPixels, LAYER_META['bright-pixels'].color, 0.35)}
                {layerVisibility['rejected-pixels'] && renderPixels('rejected', rejectedPixels, LAYER_META['rejected-pixels'].color, 0.8)}
                {layerVisibility['hot-pixels'] && renderPixels('hot', hotPixels, LAYER_META['hot-pixels'].color, 0.8)}
                {layerVisibility.components && cleanComponents.map((component) => {
                  const pad = 2 / scale
                  const { x, y, width: w, height: h } = component.boundingBox
                  return (
                    <rect
                      key={component.id}
                      x={x - pad}
                      y={y - pad}
                      width={w + 2 * pad}
                      height={h + 2 * pad}
                      fill="none"
                      stroke={LAYER_META.components.color}
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                  )
                })}
                {layerVisibility['measured-track'] && measuredTracks.map((track) => (
                  <polyline
                    key={track.id}
                    points={toPolyline(measuredTrackPoints(track).map(pixelCentre))}
                    fill="none"
                    stroke={LAYER_META['measured-track'].color}
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                    strokeOpacity={Math.max(0.45, track.confidence)}
                    strokeLinecap="round"
                  />
                ))}
                {layerVisibility['predicted-track'] && predictedTrackHypotheses.map((h) => renderHypothesis(h, 'predicted-track'))}
                {layerVisibility['simulated-track'] && simulatedTrackHypotheses.map((h) => renderHypothesis(h, 'simulated-track'))}
              </g>
            )}
          </svg>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-slate-400 text-xs">No image</span>
          </div>
        )}

        {rawImageUri && target && (
          <button
            type="button"
            onClick={() => setZoomed((v) => !v)}
            className="absolute bottom-1 right-1 flex items-center gap-1 rounded bg-slate-900/85 border border-slate-600 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
          >
            {zoomed ? <Maximize2 size={11} /> : <ZoomIn size={11} />}
            {zoomed ? 'Whole frame' : 'Zoom to candidate'}
          </button>
        )}
      </div>

      {showOverlay && availableLayers.length > 0 && (
        <div className="grid grid-cols-1 gap-1.5">
          {availableLayers.map((layer) => {
            const meta = LAYER_META[layer]
            const isVisible = layerVisibility[layer]
            return (
              <button
                key={layer}
                type="button"
                onClick={() => toggleLayer(layer)}
                aria-label={`${meta.origin} ${meta.label} ${isVisible ? 'On' : 'Off'}`}
                className={`flex items-center justify-between gap-2 rounded border px-2 py-1 text-left text-[11px] transition-colors ${
                  isVisible
                    ? 'border-slate-600 bg-slate-800 text-slate-100'
                    : 'border-slate-800 bg-slate-900 text-slate-400'
                }`}
              >
                <span className="min-w-0">
                  <span className="mr-1 font-semibold uppercase tracking-wide text-[11px] text-slate-400">{meta.origin}</span>
                  <span>{meta.label}</span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <span
                    className="inline-block h-0.5 w-4 rounded-full"
                    style={{
                      backgroundColor: meta.color,
                      opacity: isVisible ? 1 : 0.4,
                      borderTop: meta.dashArray ? `1px dashed ${meta.color}` : undefined,
                    }}
                  />
                  <span>{isVisible ? 'On' : 'Off'}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Padded view around a box, widened to the panel's aspect ratio */
function zoomBox(box: { x: number; y: number; width: number; height: number }, aspect: number) {
  const span = Math.max(MIN_ZOOM_SPAN_PX, box.width * 1.8, box.height * 1.8 * aspect)
  const height = span / aspect
  return { x: box.x + box.width / 2 - span / 2, y: box.y + box.height / 2 - height / 2, width: span, height }
}
