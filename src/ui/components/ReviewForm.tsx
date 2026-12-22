import { useState } from 'react'
import { REVIEW_LABELS } from '../../core/revision/review'
import type { ReviewLabel, UserReview } from '../../types/observation'

type Props = { onSubmit: (review: UserReview) => Promise<void> }

export function ReviewForm({ onSubmit }: Props) {
  const [label, setLabel] = useState<ReviewLabel | null>(null)
  const [note, setNote] = useState('')
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false })

  const submit = async () => {
    if (!label) return
    setState({ busy: true })
    try {
      await onSubmit({ label, note })
      setLabel(null)
      setNote('')
      setState({ busy: false })
    } catch (error) {
      setState({ busy: false, error: `The review was not saved: ${error instanceof Error ? error.message : String(error)}` })
    }
  }

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-lg p-3">
      <p className="text-slate-400 text-xs uppercase tracking-wide mb-1">Add a review</p>
      <p className="text-slate-400 text-xs mb-3">
        A review is added to the history. The original image, measurements and inference stay as they were.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3" role="radiogroup" aria-label="Review label">
        {(Object.keys(REVIEW_LABELS) as ReviewLabel[]).map((key) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={label === key}
            onClick={() => setLabel(key)}
            className={`text-left rounded-md border px-3 py-2 transition-colors ${
              label === key ? 'border-blue-400 bg-blue-900/40' : 'border-slate-700 bg-slate-900/60 hover:border-slate-500'
            }`}
          >
            <span className="block text-slate-100 text-sm">{REVIEW_LABELS[key].label}</span>
            <span className="block text-slate-400 text-xs">{REVIEW_LABELS[key].description}</span>
          </button>
        ))}
      </div>
      <label className="block text-slate-400 text-xs mb-1" htmlFor="review-note">Note (optional)</label>
      <textarea
        id="review-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        className="w-full bg-slate-900 border border-slate-700 text-slate-200 text-sm px-3 py-2 rounded resize-none focus:outline-none focus:border-slate-400"
      />
      <button
        onClick={submit}
        disabled={!label || state.busy}
        className="mt-2 rounded-lg bg-blue-700 hover:bg-blue-600 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm font-medium px-4 py-2"
      >
        {state.busy ? 'Saving…' : 'Add review'}
      </button>
      {state.error && <p role="alert" className="mt-2 text-red-300 text-xs">{state.error}</p>}
    </div>
  )
}
