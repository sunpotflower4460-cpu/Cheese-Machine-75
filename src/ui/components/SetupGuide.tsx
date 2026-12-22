import { useState } from 'react'

const HIDDEN_KEY = 'live-observe-setup-guide-hidden'
const STEPS = [
  'Cover the lens completely (black tape, or lens-down on a dark surface).',
  'Block light leaks around the camera and enclosure.',
  'Keep the device still and let it cool down; heat adds sensor noise.',
  'Run a dark calibration so known hot pixels can be recognized.',
  'Treat every result as a candidate that needs recheck, not as a detection.',
]

const readHidden = (): boolean => {
  try { return localStorage.getItem(HIDDEN_KEY) === '1' } catch { return false }
}

export function SetupGuide() {
  const [hidden, setHidden] = useState(readHidden)
  const [checked, setChecked] = useState<boolean[]>(() => STEPS.map(() => false))

  const toggleHidden = (next: boolean) => {
    setHidden(next)
    try {
      if (next) localStorage.setItem(HIDDEN_KEY, '1')
      else localStorage.removeItem(HIDDEN_KEY)
    } catch { /* preference only */ }
  }

  if (hidden) {
    return (
      <button onClick={() => toggleHidden(false)} className="mb-4 text-xs text-slate-400 hover:text-white underline">
        Show setup guide
      </button>
    )
  }
  return (
    <section className="mb-4 bg-slate-900/80 border border-slate-700 rounded-lg p-3">
      <div className="flex items-center justify-between gap-3 mb-2">
        <h2 className="text-sm text-slate-200 font-semibold">Setup guide</h2>
        <button onClick={() => toggleHidden(true)} className="text-xs text-slate-400 hover:text-white">Hide</button>
      </div>
      <p className="text-sm text-slate-300 leading-relaxed mb-3">
        With the lens covered, the sensor should stay dark. Brief bright spots are then easier to notice — but heat,
        hot pixels and light leaks make them too, so a single frame can never confirm a particle.
      </p>
      <div className="space-y-2">
        {STEPS.map((step, i) => (
          <label key={step} className="flex items-start gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={checked[i]}
              onChange={() => setChecked((prev) => prev.map((v, j) => (j === i ? !v : v)))}
              className="mt-0.5"
            />
            <span>{step}</span>
          </label>
        ))}
      </div>
    </section>
  )
}
