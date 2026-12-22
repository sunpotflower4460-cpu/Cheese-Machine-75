import { useCallback, useEffect, useRef, useState } from 'react'
import { useObservationStore } from './app/useObservationStore'
import { ArchivePage } from './ui/pages/ArchivePage'
import { EventDetailPage } from './ui/pages/EventDetailPage'
import { HomePage } from './ui/pages/HomePage'
import { LabPage } from './ui/pages/LabPage'
import { LiveObservePage } from './ui/pages/LiveObservePage'
import { StudioPage } from './ui/pages/StudioPage'

export type Route = '/' | '/observe' | '/archive' | '/studio' | '/lab' | `/event/${string}`

const PAGES = ['/', '/observe', '/archive', '/studio', '/lab']

/** The route lives in the URL hash, so reload and the browser's back button work on any static host. */
function readRoute(): Route {
  const path = window.location.hash.slice(1)
  return PAGES.includes(path) || path.startsWith('/event/') ? (path as Route) : '/'
}

export default function App() {
  const store = useObservationStore()
  const [route, setRoute] = useState<Route>(readRoute)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [cameraBusy, setCameraBusy] = useState(false)
  const busyRef = useRef(false)
  useEffect(() => { busyRef.current = cameraBusy }, [cameraBusy])

  useEffect(() => {
    let current = readRoute()
    const onHashChange = () => {
      const next = readRoute()
      if (next === current) return
      if (busyRef.current && !window.confirm('The camera is still working on a session or calibration. Leave this page and end it?')) {
        window.location.hash = current
        return
      }
      current = next
      if (next.startsWith('/event/')) setSelectedId(next.slice('/event/'.length))
      setRoute(next)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const navigate = useCallback((to: Route) => { window.location.hash = to }, [])
  const navigateToEvent = useCallback((id: string) => navigate(`/event/${id}`), [navigate])

  const { crystals, sessions, status, notice, dismissNotice } = store

  if (status !== 'ready') {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-200 grid place-items-center px-6 text-center">
        {status === 'loading'
          ? <p>Opening the archive…</p>
          : (
            <div role="alert" className="max-w-md">
              <h1 className="text-lg font-semibold mb-2">The archive could not be opened</h1>
              <p className="text-slate-400 text-sm mb-4">{notice} Private browsing or blocked site data can cause this. Nothing was deleted.</p>
              <button onClick={() => window.location.reload()} className="rounded-lg bg-slate-700 hover:bg-slate-600 px-4 py-2 text-sm">Try again</button>
            </div>
          )}
      </main>
    )
  }

  const page = () => {
    if (route === '/observe') {
      return <LiveObservePage store={store} cameraBusy={cameraBusy} onCameraBusyChange={setCameraBusy} navigate={navigate} />
    }
    if (route === '/archive') return <ArchivePage store={store} navigate={navigate} navigateToEvent={navigateToEvent} />
    if (route === '/studio') {
      return <StudioPage crystals={crystals} selectedId={selectedId} onSelect={setSelectedId} navigate={navigate} />
    }
    if (route === '/lab') return <LabPage crystals={crystals} navigate={navigate} />
    if (route.startsWith('/event/')) {
      const id = route.slice('/event/'.length)
      return (
        <EventDetailPage
          key={id}
          crystal={crystals.find((c) => c.id === id) ?? null}
          crystals={crystals}
          sessions={sessions}
          onReview={store.addReview}
          onDelete={store.removeCrystal}
          navigate={navigate}
          navigateToEvent={navigateToEvent}
          onOpenStudio={(crystalId) => { setSelectedId(crystalId); navigate('/studio') }}
        />
      )
    }
    return <HomePage crystals={crystals} sessions={sessions} candidateCount={store.candidates.length} navigate={navigate} navigateToEvent={navigateToEvent} />
  }

  return (
    <>
      {notice && (
        <div role="alert" className="flex items-center justify-between gap-3 bg-amber-900 px-4 py-2 text-sm text-amber-50">
          <span>{notice}</span>
          <button onClick={dismissNotice} className="underline shrink-0">Dismiss</button>
        </div>
      )}
      {page()}
    </>
  )
}
