import { useRef, useState } from 'react'
import type { Route } from '../../App'
import type { ObservationStore } from '../../app/useObservationStore'
import { needsRecheck } from '../../core/revision/review'
import { downloadText, parseArchive, serializeArchive, toCsv } from '../../storage/archiveFile'
import { SessionStats } from '../components/SessionStats'
import { NavBar } from '../components/NavBar'
import { EventCard } from '../components/EventCard'
import { Archive, SortAsc, SortDesc, AlertTriangle } from 'lucide-react'

type ArchivePageProps = {
  store: ObservationStore
  navigate: (to: Route) => void
  navigateToEvent: (id: string) => void
}

const fileButton = 'rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 text-xs px-3 py-1.5'

type SortKey = 'date' | 'confidence' | 'recheck'

export function ArchivePage({ store, navigate, navigateToEvent }: ArchivePageProps) {
  const { crystals, sessions, profiles, baselines, importArchive } = store
  const fileRef = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [sortKey, setSortKey] = useState<SortKey>('date')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [filterRecheck, setFilterRecheck] = useState(false)

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('desc')
    }
  }

  // A session without candidates is a result too, so it can be exported.
  const nothingToBackUp = crystals.length + sessions.length + baselines.length === 0
  const stamp = () => new Date().toISOString().slice(0, 10)
  const exportJson = () => downloadText(
    `cheese-machine-75-${stamp()}.json`, serializeArchive({ crystals, sessions, profiles, baselines }), 'application/json',
  )
  const exportCsv = () => downloadText(`cheese-machine-75-${stamp()}.csv`, toCsv(crystals), 'text/csv')
  const importFile = async (file: File) => {
    try {
      const contents = parseArchive(await file.text())
      const added = await importArchive(contents)
      const kept = contents.crystals.length - added
      setMessage([
        `Imported ${added} crystal${added === 1 ? '' : 's'}.`,
        kept > 0 ? `${kept} already here, left unchanged.` : '',
        contents.skipped > 0 ? `${contents.skipped} skipped because the record was damaged or incomplete.` : '',
      ].filter(Boolean).join(' '))
    } catch (error) {
      setMessage(`Nothing was imported. ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const sorted = [...crystals]
    .filter((c) => !filterRecheck || needsRecheck(c))
    .sort((a, b) => {
      let diff = 0
      if (sortKey === 'date') diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      if (sortKey === 'confidence') diff = a.pipelineResult.stateVector.confidence - b.pipelineResult.stateVector.confidence
      if (sortKey === 'recheck') diff = Number(needsRecheck(a)) - Number(needsRecheck(b))
      return sortDir === 'asc' ? diff : -diff
    })

  const SortIcon = sortDir === 'asc' ? SortAsc : SortDesc

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <NavBar navigate={navigate} current="/archive" />

      <div className="max-w-2xl mx-auto px-4 py-6">
        <div className="flex items-center gap-2 mb-6">
          <Archive size={18} className="text-slate-400" />
          <h1 className="text-lg font-bold text-white">Archive</h1>
          <span className="text-slate-400 text-sm ml-auto">{crystals.length} crystals</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-2">
          <button onClick={exportJson} disabled={nothingToBackUp} className={fileButton}>Export backup</button>
          <button onClick={exportCsv} disabled={crystals.length === 0} className={fileButton}>Export CSV</button>
          <button onClick={() => fileRef.current?.click()} className={fileButton}>Import backup</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label="Backup file"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void importFile(file)
            }}
          />
        </div>
        <p className="text-slate-400 text-xs mb-4">The archive exists only in this browser. Export a backup to keep it safe.</p>
        {message && <p role="status" className="text-slate-200 text-sm mb-4">{message}</p>}

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <span className="text-slate-400 text-xs">Sort:</span>
          {(['date', 'confidence', 'recheck'] as SortKey[]).map((key) => (
            <button
              key={key}
              onClick={() => toggleSort(key)}
              className={`flex items-center gap-1 text-xs px-2.5 py-1 rounded transition-colors ${
                sortKey === key
                  ? 'bg-slate-600 text-white'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {key}
              {sortKey === key && <SortIcon size={11} />}
            </button>
          ))}
          <button
            onClick={() => setFilterRecheck((v) => !v)}
            className={`flex items-center gap-1 text-xs px-2.5 py-1 rounded transition-colors ml-2 ${
              filterRecheck
                ? 'bg-amber-800 text-amber-200'
                : 'bg-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <AlertTriangle size={11} />
            Recheck only
          </button>
        </div>

        {/* List */}
        {sorted.length === 0 ? (
          <div className="text-center py-10 border border-dashed border-slate-700 rounded-lg">
            <p className="text-slate-400 text-sm">
              {filterRecheck ? 'No events flagged for recheck.' : 'No crystals saved yet.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {sorted.map((c) => (
              <EventCard key={c.id} crystal={c} onClick={() => navigateToEvent(c.id)} />
            ))}
          </div>
        )}

        {sessions.length > 0 && (
          <section className="mt-8">
            <h2 className="text-white font-semibold mb-1">Observation sessions</h2>
            <p className="text-slate-400 text-xs mb-3">Time without candidates is part of the record: it puts the candidates in proportion.</p>
            <div className="space-y-2">
              {sessions.map((session) => (
                <div key={session.id} className="bg-slate-800 border border-slate-700 rounded-lg p-3">
                  <p className="text-slate-300 text-xs mb-2">
                    {new Date(session.startedAt).toLocaleString()} · {session.targetFps} per second · {session.baselineId ? 'dark baseline used' : 'no dark baseline'} · {session.status}
                  </p>
                  <SessionStats session={session} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
