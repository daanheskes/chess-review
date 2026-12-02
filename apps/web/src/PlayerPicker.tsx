import { useState } from 'react'
import { gameCount, HistoryChevron, HistoryList } from './HistoryList'
import { SITE, type SearchedPlayer } from './search-history'

export function PlayerPicker({
  entries,
  selected,
  onSelect,
  reviewedPlayers,
}: {
  entries: readonly SearchedPlayer[]
  selected: SearchedPlayer
  onSelect: (entry: SearchedPlayer) => void
  reviewedPlayers: readonly { name: string; games: number }[]
}) {
  const [open, setOpen] = useState(false)
  const gamesFor = (name: string) =>
    reviewedPlayers.find((player) => player.name.toLowerCase() === name.toLowerCase())?.games ?? 0
  return (
    <div className="player">
      <span>Player</span>
      <div
        className="search-row player-picker"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false)
        }}
      >
        <div className="search-field">
          <button
            type="button"
            className="player-picker-toggle"
            aria-label={`Player: ${selected.name} on ${SITE[selected.source]}, ${gameCount(gamesFor(selected.name))}`}
            title={selected.name}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span>
              {selected.name} ({gameCount(gamesFor(selected.name))})
            </span>
            <span className="history-site" aria-label={SITE[selected.source]}>
              {selected.source === 'chesscom' ? 'C' : 'L'}
            </span>
            <HistoryChevron />
          </button>
          {open && (
            <HistoryList
              entries={entries}
              gamesFor={gamesFor}
              onSelect={(entry) => {
                onSelect(entry)
                setOpen(false)
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
