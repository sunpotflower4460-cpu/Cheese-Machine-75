import { formatDuration } from '../formatDuration'
import type { ObservationSession } from '../../types/observation'

export function SessionStats({ session }: { session: ObservationSession }) {
  const { rejectedCounts: r } = session
  const main: Array<[string, string]> = [
    ['Observing time', formatDuration(session.activeMs)],
    ['Frames analysed', session.analyzedFrameCount.toLocaleString()],
    ['Candidate frames', String(session.candidateFrameCount)],
    ['Saved crystals', String(session.savedCrystalIds.length)],
  ]
  const rejected: Array<[string, number]> = [
    ['static light', r.static], ['known hot pixel', r.hotPixel], ['same place again', r.recurring],
    ['whole frame changed', r.globalChange], ['not dark', r.notDark],
  ]
  const shown = rejected.filter(([, count]) => count > 0)
  return (
    <div>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {main.map(([label, value]) => (
          <div key={label} className="bg-slate-900/60 border border-slate-700 rounded-md p-2">
            <dt className="text-slate-400 text-[11px]">{label}</dt>
            <dd className="text-slate-100 font-mono text-sm">{value}</dd>
          </div>
        ))}
      </dl>
      {shown.length > 0 && (
        <p className="text-slate-400 text-xs mt-2">
          Bright frames set aside: {shown.map(([label, count]) => `${count} ${label}`).join(', ')}
        </p>
      )}
    </div>
  )
}
