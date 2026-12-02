import { forgetSearch, SITE, type SearchedPlayer } from './search-history'

export function gameCount(games: number): string {
  return `${games} game${games === 1 ? '' : 's'}`
}

export function HistoryList({
  entries,
  onSelect,
  gamesFor,
}: {
  entries: readonly SearchedPlayer[]
  onSelect: (entry: SearchedPlayer) => void
  gamesFor?: (name: string) => number
}) {
  return (
    <ul className="search-history" aria-label="Search history">
      {entries.map((entry) => (
        <li key={`${entry.source}|${entry.name.toLowerCase()}`}>
          <button
            type="button"
            className="history-choice"
            aria-label={
              gamesFor
                ? `${entry.name} (${gameCount(gamesFor(entry.name))}) ${SITE[entry.source]}`
                : undefined
            }
            title={gamesFor ? entry.name : undefined}
            onClick={() => onSelect(entry)}
          >
            <span>
              {entry.name}
              {gamesFor && ` (${gameCount(gamesFor(entry.name))})`}
            </span>
            <span className="history-site" aria-label={SITE[entry.source]}>
              {entry.source === 'chesscom' ? 'C' : 'L'}
            </span>
          </button>
          <button
            type="button"
            className="history-forget"
            aria-label={`Forget ${entry.name} on ${SITE[entry.source]}`}
            onClick={() => forgetSearch(entry)}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}

export function HistoryChevron() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
