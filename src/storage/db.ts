// IndexedDB access. One database, one object store per record type.
//
// localStorage holds ~5 MB; a single camera PNG can be 1–2 MB. Every write here either succeeds
// or rejects — a lost observation must never look like a saved one.

import type {
  BackgroundModel, DeviceProfile, ObservationCrystal, ObservationInput, ObservationSession,
} from '../types/observation'

const DB_NAME = 'cheese-machine-75'
const DB_VERSION = 1

/** A frozen session frame waiting for review. Persisted so a closed tab does not lose a night's candidates. */
export type PendingCandidate = {
  id: string
  sessionId: string
  capturedAt: string
  input: ObservationInput
}

export type StoreRecords = {
  crystals: ObservationCrystal
  profiles: DeviceProfile
  baselines: BackgroundModel
  sessions: ObservationSession
  candidates: PendingCandidate
}
export type StoreName = keyof StoreRecords

const STORE_NAMES: StoreName[] = ['crystals', 'profiles', 'baselines', 'sessions', 'candidates']

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser does not provide IndexedDB, so observations cannot be stored.'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      for (const name of STORE_NAMES) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => {
      const db = request.result
      // Let another tab upgrade the schema instead of blocking it.
      db.onversionchange = () => { db.close(); dbPromise = null }
      resolve(db)
    }
    request.onerror = () => reject(request.error ?? new Error('The local database could not be opened.'))
    request.onblocked = () => reject(new Error('The local database is locked by another tab of this app.'))
  }).catch((error) => {
    dbPromise = null
    throw error
  })
  return dbPromise
}

function describe(error: DOMException | null): Error {
  if (error?.name === 'QuotaExceededError') {
    return new Error('Browser storage is full. Export the archive and delete old crystals, then try again.')
  }
  return error ?? new Error('The local database operation failed.')
}

export async function getAll<S extends StoreName>(store: S): Promise<Array<StoreRecords[S]>> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).getAll()
    request.onsuccess = () => resolve(request.result as Array<StoreRecords[S]>)
    request.onerror = () => reject(describe(request.error))
  })
}

/** Read–modify–write inside one transaction, so concurrent tabs cannot overwrite each other. */
export async function updateRecord<S extends StoreName>(
  store: S, id: string, change: (current: StoreRecords[S]) => StoreRecords[S],
): Promise<StoreRecords[S]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    const objectStore = tx.objectStore(store)
    let updated: StoreRecords[S] | undefined
    const request = objectStore.get(id)
    request.onsuccess = () => {
      if (request.result === undefined) return
      updated = change(request.result as StoreRecords[S])
      objectStore.put(updated)
    }
    tx.oncomplete = () => (updated ? resolve(updated) : reject(new Error('The record no longer exists.')))
    tx.onerror = () => reject(describe(tx.error))
    tx.onabort = () => reject(describe(tx.error))
  })
}

/** Resolves only after the transaction has committed. All records are written, or none. */
export async function putRecords(records: Partial<{ [S in StoreName]: Array<StoreRecords[S]> }>): Promise<void> {
  const names = (Object.keys(records) as StoreName[]).filter((name) => (records[name]?.length ?? 0) > 0)
  if (names.length === 0) return
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(describe(tx.error))
    tx.onabort = () => reject(describe(tx.error))
    try {
      for (const name of names) for (const record of records[name]!) tx.objectStore(name).put(record)
    } catch (error) {
      tx.abort() // otherwise the records before the failing one would still be committed
      reject(error)
    }
  })
}

export async function deleteRecord(store: StoreName, id: string): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(describe(tx.error))
    tx.onabort = () => reject(describe(tx.error))
  })
}
