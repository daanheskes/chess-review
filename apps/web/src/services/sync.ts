import { useSyncExternalStore } from 'react'
import { getStore } from './index'
import type { SyncSource } from './sync-records'

const ORIGIN =
  window.location.hostname === 'chess-review.xyz' ? 'https://sync.chess-review.xyz' : 'http://127.0.0.1:8765'
const INTERVAL_MS = 30_000

interface SyncState {
  revision: number
}

let state: SyncState = {
  revision: 0,
}
const listeners = new Set<() => void>()
let active: AbortController | null = null
let started = false

function update(patch: Partial<SyncState>) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )
}

async function run(): Promise<void> {
  if (active) return
  let user: string
  let source: SyncSource
  try {
    user = localStorage.getItem('chessreview.user')?.trim() ?? ''
    source = localStorage.getItem('chessreview.source') === 'lichess' ? 'lichess' : 'chesscom'
  } catch (error) {
    console.warn('Browser storage is unavailable for sync.', error)
    return
  }
  if (!user) return
  const controller = new AbortController()
  active = controller
  try {
    const { syncPlayer } = await import('./sync-records')
    const { incompatible } = await syncPlayer(
      await getStore(),
      ORIGIN,
      source,
      user,
      controller.signal,
      () => {
        if (!controller.signal.aborted) update({ revision: state.revision + 1 })
      },
    )
    if (incompatible) console.warn(`Sync skipped ${incompatible} review(s) with incompatible analysis rules.`)
  } catch (error) {
    if (!controller.signal.aborted) {
      console.warn('Sync unavailable. Your data remains local.', error)
    }
  } finally {
    if (active === controller) active = null
  }
}

export function requestSync(): void {
  if (active) {
    active.abort()
    active = null
  }
  void run()
}

export function startSync(): void {
  if (started) return
  started = true
  void run()
  window.setInterval(() => void run(), INTERVAL_MS)
  window.addEventListener('online', requestSync)
}
