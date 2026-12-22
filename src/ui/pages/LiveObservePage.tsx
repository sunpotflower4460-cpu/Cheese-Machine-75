import { useCallback, useState } from 'react'
import { Camera, Eye, Upload } from 'lucide-react'
import type { Route } from '../../App'
import type { ObservationStore } from '../../app/useObservationStore'
import { buildInputFromUploadedImage, detectNextEvent } from '../../core/observation/detectObservationEvent'
import type { PendingCandidate } from '../../storage/db'
import type { ObservationCrystal, ObservationInput } from '../../types/observation'
import { CameraPanel } from '../components/CameraPanel'
import { CandidateReview } from '../components/CandidateReview'
import { ImageUploadInput } from '../components/ImageUploadInput'
import { NavBar } from '../components/NavBar'
import { SetupGuide } from '../components/SetupGuide'

type LiveObservePageProps = {
  store: ObservationStore
  /** True while a session or calibration runs; leaving the page would end it. */
  cameraBusy: boolean
  onCameraBusyChange: (busy: boolean) => void
  navigate: (to: Route) => void
}

type InputMode = 'camera' | 'upload' | 'sample'

const MODES = [
  { id: 'camera', label: 'Camera', Icon: Camera },
  { id: 'upload', label: 'Upload', Icon: Upload },
  { id: 'sample', label: 'Sample', Icon: Eye },
] as const

export function LiveObservePage({ store, cameraBusy, onCameraBusyChange, navigate }: LiveObservePageProps) {
  const [mode, setMode] = useState<InputMode>('camera')
  const [sampleIndex, setSampleIndex] = useState(0)
  const [uploaded, setUploaded] = useState<ObservationInput | null>(null)
  const [uploadKey, setUploadKey] = useState(0)
  const [singleFrame, setSingleFrame] = useState<ObservationInput | null>(null)
  const [opened, setOpened] = useState<PendingCandidate | null>(null)

  const { crystals, candidates, saveCrystal, removeCandidate } = store
  const open = useCallback((id: string) => navigate(`/event/${id}`), [navigate])
  // Prefer the stored version: a running session may have marked it as recurring meanwhile.
  // Once saved it leaves the queue, but stays on screen until the user moves on.
  const candidate = candidates.find((c) => c.id === opened?.id) ?? opened

  const handleImage = useCallback(async (uri: string, width: number, height: number, fileName: string) => {
    setUploaded(await buildInputFromUploadedImage(uri, width, height, `Uploaded: ${fileName}`))
  }, [])

  const saveCandidateCrystal = async (crystal: ObservationCrystal) => {
    await saveCrystal(crystal)
    if (candidate) await removeCandidate(candidate.id)
  }

  const nextCandidate = async () => {
    const next = candidates.find((c) => c.id !== candidate?.id) ?? null
    if (candidate && candidates.some((c) => c.id === candidate.id)) await removeCandidate(candidate.id)
    setOpened(next)
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <NavBar navigate={navigate} current="/observe" />
      <main className="max-w-2xl mx-auto px-4 py-4 sm:py-6">
        <h1 className="text-xl font-bold mb-3">Observe</h1>

        <div className="mb-4 grid grid-cols-3 gap-2" role="tablist" aria-label="Input source">
          {MODES.map(({ id, label, Icon }) => (
            <button
              key={id}
              role="tab"
              aria-selected={mode === id}
              disabled={cameraBusy && mode !== id}
              onClick={() => setMode(id)}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors disabled:opacity-40 ${
                mode === id ? 'bg-slate-700 border-slate-500 text-white' : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              <Icon size={16} />{label}
            </button>
          ))}
        </div>

        {mode === 'camera' && (
          <>
            <SetupGuide />
            <CameraPanel store={store} onFrame={setSingleFrame} onBusyChange={onCameraBusyChange} />

            {singleFrame && (
              <CandidateReview
                key={singleFrame.eventId}
                input={singleFrame}
                crystals={crystals}
                onSave={saveCrystal}
                onOpen={open}
                onDone={() => setSingleFrame(null)}
                doneLabel="Close"
                discardLabel="Discard"
              />
            )}

            {!singleFrame && candidates.length > 0 && (
              <section aria-label="Frames waiting for review" className="mb-4">
                <h2 className="text-sm font-semibold text-white mb-1">
                  {candidates.length} candidate frame{candidates.length === 1 ? '' : 's'} waiting for review
                </h2>
                <p className="text-xs text-slate-400 mb-2">Kept on this device until you save or discard them. Being captured does not make them more likely to be real.</p>
                <div className="flex gap-2 overflow-x-auto pb-2">
                  {candidates.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => setOpened(c)}
                      aria-pressed={c.id === candidate?.id}
                      className={`shrink-0 rounded-lg border px-3 py-2 text-left text-xs ${
                        c.id === candidate?.id ? 'border-blue-400 bg-blue-900/30' : 'border-slate-700 bg-slate-900 hover:border-slate-500'
                      }`}
                    >
                      <span className="block text-slate-200">{new Date(c.capturedAt).toLocaleTimeString()}</span>
                      <span className="block text-slate-400">
                        {(c.input.temporal?.recurrenceCount ?? 0) > 0
                          ? 'flashed again'
                          : `${c.input.thresholdSignal?.components?.acceptedComponents[0]?.pixelCount ?? '?'} px`}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            {!singleFrame && candidate && (
              <CandidateReview
                key={candidate.id}
                input={candidate.input}
                crystals={crystals}
                onSave={saveCandidateCrystal}
                onOpen={open}
                onDone={nextCandidate}
                doneLabel="Continue"
                discardLabel="Discard"
              />
            )}
          </>
        )}

        {mode === 'upload' && (
          <>
            <div className="mb-4">
              <ImageUploadInput key={uploadKey} onImageReady={handleImage} onClear={() => setUploaded(null)} />
              <p className="mt-2 text-xs text-slate-400">The image stays on this device. Dark-frame images (lens covered) work best.</p>
            </div>
            {uploaded && (
              <CandidateReview
                key={uploaded.eventId}
                input={uploaded}
                crystals={crystals}
                onSave={saveCrystal}
                onOpen={open}
                onDone={() => { setUploaded(null); setUploadKey((k) => k + 1) }}
                doneLabel="Another image"
                discardLabel="Discard"
              />
            )}
          </>
        )}

        {mode === 'sample' && (
          <>
            <p className="mb-3 text-sm text-slate-400">
              Built-in example {(sampleIndex % 5) + 1} of 5. The drawing and its values were written by hand to show how the app works.
            </p>
            <CandidateReview
              key={sampleIndex}
              input={detectNextEvent(sampleIndex).event}
              crystals={crystals}
              onSave={saveCrystal}
              onOpen={open}
              onDone={() => setSampleIndex((i) => i + 1)}
              doneLabel="Next example"
            />
          </>
        )}
      </main>
    </div>
  )
}
