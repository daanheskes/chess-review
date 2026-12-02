import { useSyncExternalStore } from 'react'
import { getStore } from './index'
import type { SyncSource } from './sync-records'

const ORIGIN = ['chess-review.xyz', 'chess-review-cjo.pages.dev'].includes(window.location.hostname)
  ? 'https://sync.chess-review.xyz'
  : 'http://127.0.0.1:8765'
const INTERVAL_MS = 30_000

interface SyncState {
  message: string
  revision: number
}

let state: SyncState = { message: '', revision: 0 }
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
    update({ message: 'Browser storage is unavailable.' })
    return
  }
  if (!user) {
    update({ message: 'Load a username on the Games page to start syncing.' })
    return
  }
  const controller = new AbortController()
  active = controller
  update({ message: 'Syncing public reviews and puzzles…' })
  try {
    const { syncPlayer } = await import('./sync-records')
    const { incompatible } = await syncPlayer(
      await getStore(),
      ORIGIN,
      source,
      user,
      controller.signal,
      () => {
        update({ revision: state.revision + 1 })
      },
    )
    if (incompatible) console.warn(`Sync skipped ${incompatible} review(s) with incompatible analysis rules.`)
    if (!controller.signal.aborted)
      update({
        message: `Synced ${user}.${incompatible ? ` ${incompatible} review(s) use incompatible analysis rules.` : ''}`,
      })
  } catch (error) {
    if (!controller.signal.aborted) {
      console.warn('Sync unavailable. Your data remains local.', error)
      update({
        message: `Sync unavailable: ${error instanceof Error ? error.message : 'unknown error'}. Your data remains local.`,
      })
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
