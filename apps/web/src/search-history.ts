import { useState, useSyncExternalStore } from 'react'

export type Source = 'chesscom' | 'lichess'
export interface SearchedPlayer {
  name: string
  source: Source
}

export const SITE: Record<Source, string> = { chesscom: 'chess.com', lichess: 'Lichess' }
const KEY = 'chessreview.search-history'
const USER = 'chessreview.user'
const SOURCE = 'chessreview.source'

function readHistory(): SearchedPlayer[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw === null) {
      const name = localStorage.getItem(USER)?.trim()
      return name ? [{ name, source: rememberedSource() }] : []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('Search history is not a list')
    return parsed.filter(
      (item: unknown): item is SearchedPlayer =>
        typeof item === 'object' &&
        item !== null &&
        'name' in item &&
        typeof item.name === 'string' &&
        item.name.trim().length > 0 &&
        'source' in item &&
        (item.source === 'chesscom' || item.source === 'lichess'),
    )
  } catch (error) {
    console.warn('Could not read search history.', error)
    return []
  }
}

export function rememberedSource(): Source {
  try {
    return localStorage.getItem(SOURCE) === 'lichess' ? 'lichess' : 'chesscom'
  } catch (error) {
    console.warn('Could not read the last search platform.', error)
    return 'chesscom'
  }
}

export function rememberedPlayer(): string {
  try {
    return localStorage.getItem(USER) ?? ''
  } catch (error) {
    console.warn('Could not read the last searched player.', error)
    return ''
  }
}

let history = readHistory()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())

function saveHistory(next: SearchedPlayer[]) {
  history = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch (error) {
    console.warn('Could not save search history; it will only last for this tab.', error)
  }
  notify()
}

const samePlayer = (a: SearchedPlayer, b: SearchedPlayer) =>
  a.source === b.source && a.name.toLowerCase() === b.name.toLowerCase()

export function rememberSearch(player: SearchedPlayer) {
  saveHistory([player, ...history.filter((entry) => !samePlayer(entry, player))])
  selectSearch(player)
}

export function selectSearch(player: SearchedPlayer) {
  try {
    localStorage.setItem(USER, player.name)
    localStorage.setItem(SOURCE, player.source)
  } catch (error) {
    console.warn('Could not save the last search.', error)
  }
}

export function forgetSearch(player: SearchedPlayer) {
  const remaining = history.filter((entry) => !samePlayer(entry, player))
  try {
    if (samePlayer(player, { name: rememberedPlayer(), source: rememberedSource() })) {
      if (remaining[0]) selectSearch(remaining[0])
      else {
        localStorage.removeItem(USER)
        localStorage.removeItem(SOURCE)
      }
    }
  } catch (error) {
    console.warn('Could not forget the last search.', error)
  }
  saveHistory(remaining)
}

window.addEventListener('storage', (event) => {
  if (event.key === KEY || event.key === null) {
    history = readHistory()
    notify()
  }
})

export function useSearchHistory(): readonly SearchedPlayer[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => history,
  )
}

export function useSelectedSearch(asked?: string | null) {
  const entries = useSearchHistory()
  const [chosen, setChosen] = useState<SearchedPlayer | null>(null)
  const remembered = { name: rememberedPlayer(), source: rememberedSource() }
  const selected =
    entries.find((entry) => chosen && samePlayer(entry, chosen)) ??
    entries.find((entry) => asked && entry.name.toLowerCase() === asked.toLowerCase()) ??
    entries.find((entry) => samePlayer(entry, remembered)) ??
    entries[0] ??
    null
  return {
    entries,
    selected,
    select: (entry: SearchedPlayer) => {
      selectSearch(entry)
      setChosen(entry)
    },
  }
}
