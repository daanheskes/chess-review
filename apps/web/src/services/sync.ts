import { useSyncExternalStore } from 'react'
import { getStore } from './index'
import type { SyncSource } from './sync-records'

const ORIGIN =
  window.location.hostname === 'chess-review.xyz' ? 'https://sync.chess-review.xyz' : 'http://127.0.0.1:8765'
const INTERVAL_MS = 30_000

interface SyncState {
  message: string
  revision: number
  player: string
  source: SyncSource | null
  checking: boolean
  downloading: boolean
  remoteGames: ReadonlySet<string>
}

let state: SyncState = {
  message: '',
  revision: 0,
  player: '',
  source: null,
  checking: false,
  downloading: false,
  remoteGames: new Set(),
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
    update({ message: 'Browser storage is unavailable.' })
    return
  }
  if (!user) {
    update({ message: 'Load a username on the Games page to start syncing.' })
    return
  }
  const controller = new AbortController()
  active = controller
  const samePlayer = state.player === user.toLowerCase() && state.source === source
  update({
    message: 'Checking server reviews…',
    player: user.toLowerCase(),
    source,
    checking: !samePlayer || state.remoteGames.size === 0,
    downloading: true,
    remoteGames: samePlayer ? state.remoteGames : new Set(),
  })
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
      fetch,
      (remoteGames) => {
        if (!controller.signal.aborted)
          update({ remoteGames, checking: false, message: 'Fetching reviews from server…' })
      },
      (count) => {
        if (!controller.signal.aborted)
          update({ message: `Fetching reviews from server… ${count} received.` })
      },
    )
    if (incompatible) console.warn(`Sync skipped ${incompatible} review(s) with incompatible analysis rules.`)
    if (!controller.signal.aborted)
      update({
        message: `Synced ${user}.${incompatible ? ` ${incompatible} review(s) use incompatible analysis rules.` : ''}`,
        checking: false,
        downloading: false,
      })
  } catch (error) {
    if (!controller.signal.aborted) {
      console.warn('Sync unavailable. Your data remains local.', error)
      update({
        message: '',
        checking: false,
        downloading: false,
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
