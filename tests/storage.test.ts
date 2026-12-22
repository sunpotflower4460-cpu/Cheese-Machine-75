import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { buildObservationCrystal } from '../src/core/buildObservationCrystal'
import { interpretObservation } from '../src/core/interpretObservation'
import { detectNextEvent } from '../src/core/observation/detectObservationEvent'
import { createReviewEntry } from '../src/core/revision/review'
import { parseArchive, serializeArchive, toCsv } from '../src/storage/archiveFile'
import type { ObservationCrystal } from '../src/types/observation'

const LEGACY_KEY = 'cheese_machine_crystals'

function crystal(id: string, createdAt = '2026-01-01T00:00:00.000Z'): ObservationCrystal {
  const { result, guide, homeCheck, similarContext } = interpretObservation(detectNextEvent(0).event, [])
  return { ...buildObservationCrystal(result, guide, homeCheck, similarContext), id, createdAt }
}

let local: Map<string, string>
let storage: typeof import('../src/storage/crystalStorage')
let db: typeof import('../src/storage/db')

beforeEach(async () => {
  local = new Map()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => { local.set(key, value) },
  })
  vi.resetModules() // the database connection is cached per module instance
  storage = await import('../src/storage/crystalStorage')
  db = await import('../src/storage/db')
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('crystal storage', () => {
  it('round-trips, newest first', async () => {
    const a = crystal('a', '2026-01-01T00:00:00.000Z'), b = crystal('b', '2026-02-01T00:00:00.000Z')
    await db.putRecords({ crystals: [a, b] })
    const { crystals, warning } = await storage.loadCrystals()
    expect(crystals.map((c) => c.id)).toEqual(['b', 'a'])
    expect(crystals[1]).toEqual(JSON.parse(JSON.stringify(a)))
    expect(warning).toBeUndefined()
  })

  it('reviews only append to the Revised layer, also when added at the same time', async () => {
    const original = crystal('a')
    await db.putRecords({ crystals: [original] })
    await Promise.all([
      storage.appendRevision('a', createReviewEntry('a', { label: 'likely-artifact' })),
      storage.appendRevision('a', createReviewEntry('a', { label: 'interesting-unknown', note: 'second look' })),
    ])
    const [stored] = (await storage.loadCrystals()).crystals
    expect(stored.revisionHistory).toHaveLength(original.revisionHistory.length + 2)
    expect({ ...stored, revisionHistory: [] }).toEqual({ ...JSON.parse(JSON.stringify(original)), revisionHistory: [] })
  })

  it('rejects when the browser is out of space, and stores nothing', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    await expect(db.putRecords({ crystals: [crystal('a')] })).rejects.toThrow()
    vi.restoreAllMocks()
    expect((await storage.loadCrystals()).crystals).toEqual([])
  })
})

describe('migration from the localStorage version', () => {
  it('copies old crystals once, fills missing fields and keeps the original', async () => {
    const old = JSON.parse(JSON.stringify(crystal('old'))) as Partial<ObservationCrystal>
    delete old.analysisProvenance
    delete old.morphologyCandidate
    delete old.measuredSource
    old.sourceType = 'camera'
    const raw = JSON.stringify([old])
    local.set(LEGACY_KEY, raw)

    const first = (await storage.loadCrystals()).crystals
    expect(first).toHaveLength(1)
    expect(first[0].measuredSource).toBe('placeholder-dimension') // old camera values were not real measurements
    expect(first[0].analysisProvenance.algorithmId).toBe('placeholder-v1')
    expect(local.get(LEGACY_KEY)).toBe(raw)

    await db.deleteRecord('crystals', 'old')
    expect((await storage.loadCrystals()).crystals).toEqual([]) // a deleted crystal does not come back
  })

  it('reports unreadable old data instead of hiding or deleting it', async () => {
    local.set(LEGACY_KEY, '{broken')
    const { crystals, warning } = await storage.loadCrystals()
    expect(crystals).toEqual([])
    expect(warning).toMatch(/could not be read/)
    expect(local.get(LEGACY_KEY)).toBe('{broken')
  })
})

describe('archive files', () => {
  const contents = (crystals: ObservationCrystal[]) => ({ crystals, sessions: [], profiles: [], baselines: [] })

  it('restores what was exported and skips damaged records', () => {
    const good = crystal('a')
    const bad = { ...crystal('b'), features: { brightness: 'x' } } as unknown as ObservationCrystal
    const remote = { ...crystal('c'), rawImageUri: 'https://example.com/tracker.png' }
    const parsed = parseArchive(serializeArchive(contents([good, bad, remote])))
    expect(parsed.crystals).toEqual([JSON.parse(JSON.stringify(good))])
    expect(parsed.skipped).toBe(2)
  })

  it('refuses foreign files', () => {
    expect(() => parseArchive('nope')).toThrow(/JSON/)
    expect(() => parseArchive('{"crystals":[]}')).toThrow(/not a Cheese Machine/)
    expect(() => parseArchive('{"format":"cheese-machine-75/archive","version":99,"crystals":[]}')).toThrow(/newer/)
  })

  it('writes CSV with one row per crystal, blank unmeasured values and no live formulas', () => {
    const c = crystal('a')
    c.pipelineResult.input = { ...c.pipelineResult.input, unmeasuredFeatures: ['rarityScore'] }
    c.revisionHistory = [createReviewEntry('a', { label: 'bad-data', note: '=HYPERLINK("x"), "quoted"' })]
    const [header, row, ...rest] = toCsv([c]).split('\r\n')
    expect(rest).toEqual([])
    const column = header.split(',').indexOf('measured_rarityScore')
    expect(row.split(',')[column]).toBe('')
    expect(row).toContain(`"'=HYPERLINK(""x""), ""quoted"""`)
  })
})
