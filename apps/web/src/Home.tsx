import { InvalidPgnError, ReviewFileError, importJson, parseGame, type PresetName } from '@chessreview/core'
import { useState } from 'react'
import { openReview, type ReviewShare } from './App'
import { useAsync, useQueue } from './hooks'
import { usePrefs } from './prefs'
import { AppHeader } from './AppHeader'
import { routeLocation } from './routing'
import { SampleTrace } from './SampleTrace'
import { Segmented } from './Segmented'
import { HistoryChevron, HistoryList } from './HistoryList'
import {
  rememberSearch,
  rememberedPlayer,
  rememberedSource,
  SITE,
  useSearchHistory,
  type Source,
} from './search-history'
import { requestSync, useSyncState } from './services/sync'
import { bestReviews, presetFor } from './services/review-depth'
import {
  ChessComError,
  LichessError,
  engineIdFor,
  fetchLichessGames,
  fetchMonth,
  gameIdFromUrl,
  getReviewService,
  listMonths,
  type RemoteGame,
  type Summary,
} from './services'

const PAGE = 25

type Filter = 'all' | 'reviewed' | 'new' | 'won' | 'lost'

function timeControlLabel(timeControl: string): string {
  const words = timeControl.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

interface Row {
  game: RemoteGame
  id: string
  summary: Summary | null
  corrupt: string | null
}

function formatTimeControl(tc: string): string {
  if (tc.includes('/')) return 'Daily'
  const [base = 0, inc] = tc.split('+').map(Number)
  const mins = base / 60
  return `${Number.isInteger(mins) ? mins : mins.toFixed(1)}${inc ? `+${inc}` : ''} min`
}

function outcome(g: RemoteGame, user: string) {
  const u = user.toLowerCase()
  const side: 'white' | 'black' | null =
    g.white.toLowerCase() === u ? 'white' : g.black.toLowerCase() === u ? 'black' : null
  if (!side) return { side, word: g.result, tone: '' }
  if (g.result === '1/2-1/2') return { side, word: 'Drew', tone: 'draw' }
  const won = (g.result === '1-0') === (side === 'white')
  return { side, word: won ? 'Won' : 'Lost', tone: won ? 'won' : 'lost' }
}

// Win chance over the game from the player's point of view, drawn small.
function Spark({ data }: { data: number[] }) {
  const w = 120
  const h = 36
  const pts = data.map(
    (v, i) => `${((i / (data.length - 1)) * w).toFixed(1)},${(h - (v / 100) * h).toFixed(1)}`,
  )
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`M${pts.join('L')}L${w},${h}L0,${h}Z`} className="spark-area" />
      <line x1="0" x2={w} y1={h / 2} y2={h / 2} className="spark-mid" />
      <polyline points={pts.join(' ')} className="spark-line" />
    </svg>
  )
}

const messageOf = (e: unknown) =>
  e instanceof ChessComError || e instanceof LichessError || e instanceof ReviewFileError
    ? e.message
    : e instanceof InvalidPgnError
      ? `That PGN couldn’t be read: ${e.message}`
      : e instanceof Error
        ? e.message
        : 'Something went wrong.'

interface Query {
  source: Source
  user: string
  /** chess.com: the month shown. */
  month?: string
  /** Lichess: how many of the most recent games to list. */
  count?: number
  /** Changes on every explicit search, so pressing Load again refetches even for the same user and month. */
  refresh?: number
}

interface GamesData {
  user: string
  months: string[]
  month: string | null
  rows: Row[]
}

async function loadGames(q: Query, preset: PresetName, engineId: string): Promise<GamesData> {
  let months: string[] = []
  let month: string | null = null
  let games: RemoteGame[]
  if (q.source === 'lichess') {
    games = await fetchLichessGames(q.user, q.count ?? 30)
  } else {
    months = await listMonths(q.user)
    month = q.month ?? months[0] ?? null
    games = month ? await fetchMonth(q.user, month) : []
  }
  const service = await getReviewService()
  const ids = await Promise.all(games.map((g) => service.idFor(g.pgn, preset, engineId)))
  const best = bestReviews(await service.reviewMetadata())
  const rows = games.map((game, i) => {
    const stored = best.get(game.pgn.trim())
    let corrupt: string | null = null
    try {
      parseGame(game.pgn)
    } catch (error) {
      if (!(error instanceof InvalidPgnError)) throw error
      corrupt = error.message
    }
    return { game, id: stored?.id ?? ids[i]!, summary: stored?.summary ?? null, corrupt }
  })
  return { user: q.user, months, month, rows }
}

const dayKey = (sec: number) => {
  const d = new Date(sec * 1000)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function dayLabel(sec: number, now = new Date()): string {
  const d = new Date(sec * 1000)
  const days = Math.round(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
      new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) /
      86_400_000,
  )
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
}

/** What a game's row says while it waits in, or goes through, the review queue. */
function actionFor(job: { done: number; total: number; place: number } | undefined): string {
  if (!job) return 'Review'
  return job.total ? `${Math.round((job.done / job.total) * 100)}%` : 'Queued'
}

/** The batch in progress: how far it is, and a way to stop it. */
function QueueBar({
  active,
  onCancel,
}: {
  active: Array<{ id: string; state: { done: number; total: number } }>
  onCancel: () => void
}) {
  if (active.length === 0) return null
  const current = active.find((a) => a.state.total > 0) ?? active[0]!
  const pct = current.state.total ? (current.state.done / current.state.total) * 100 : 0
  return (
    <div className="queuebar" role="status">
      <p>
        Reviewing {active.length === 1 ? '1 game' : `${active.length} games`}, one at a time
        {current.state.total ? `: ${Math.round(pct)}% through the current one` : ''}. You can leave this page;
        they carry on, and pick up again after a reload.
      </p>
      <div className="bar">
        <div style={{ width: `${Math.max(3, pct)}%` }} />
      </div>
      <button className="ghost" onClick={onCancel}>
        Cancel all
      </button>
    </div>
  )
}

function SearchForm({
  source,
  setSource,
  name,
  setName,
  busy,
  onSearch,
  compact,
}: {
  source: Source
  setSource: (s: Source) => void
  name: string
  setName: (n: string) => void
  busy: boolean
  onSearch: (user: string, wanted?: string, platform?: Source) => void
  compact: boolean
}) {
  const history = useSearchHistory()
  const [historyView, setHistoryView] = useState<'closed' | 'filtered' | 'all'>('closed')
  const matches =
    historyView === 'all'
      ? history
      : history.filter((entry) => entry.name.toLowerCase().includes(name.trim().toLowerCase()))
  return (
    <form
      className={`search${compact ? ' compact' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) onSearch(name.trim())
      }}
    >
      <Segmented<Source>
        label="Games from"
        value={source}
        onChange={setSource}
        options={[
          { value: 'chesscom', label: SITE.chesscom },
          { value: 'lichess', label: SITE.lichess },
        ]}
      />
      <div className="search-row">
        <label className="sr-only" htmlFor="user">
          {SITE[source]} username
        </label>
        <div
          className="search-field"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setHistoryView('closed')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setHistoryView('closed')
          }}
        >
          <input
            id="user"
            value={name}
            onFocus={() => setHistoryView('filtered')}
            onChange={(e) => {
              setName(e.target.value)
              setHistoryView('filtered')
            }}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={
              source === 'lichess'
                ? 'Your Lichess username, e.g. DrNykterstein'
                : 'Your chess.com username, e.g. hikaru'
            }
          />
          {history.length > 1 && (
            <button
              type="button"
              className="history-toggle"
              aria-label="Show all searched names"
              aria-expanded={historyView !== 'closed' && matches.length > 0}
              onClick={() => setHistoryView(historyView === 'all' ? 'closed' : 'all')}
            >
              <HistoryChevron />
            </button>
          )}
          {historyView !== 'closed' && matches.length > 0 && (
            <HistoryList
              entries={matches}
              onSelect={(entry) => {
                setSource(entry.source)
                setName(entry.name)
                setHistoryView('closed')
                onSearch(entry.name, undefined, entry.source)
              }}
            />
          )}
        </div>
        <button className="cta" disabled={busy || !name.trim()}>
          {busy ? 'Loading…' : 'Load games'}
        </button>
      </div>
    </form>
  )
}

function Hero(props: Parameters<typeof SearchForm>[0]) {
  return (
    <section className="hero">
      <p className="kicker">Game review · runs on your device</p>
      <h1>See where your games turned.</h1>
      <div className="hero-row">
        <p className="lede">
          Chessreview finds the moments that decided your games, names the tactic behind each mistake, and
          shows what you should have played. The engine runs on your device; uploading is optional.
        </p>
        <SearchForm {...props} />
      </div>
      <SampleTrace />
    </section>
  )
}

function playerFromUrl(): { name: string; source: Source } | null {
  const route = routeLocation()
  const platform = new URLSearchParams(route.search).get('platform')
  const match = route.pathname.match(/^\/([^/]+)$/)
  if (!match || (platform !== 'c' && platform !== 'l')) return null
  try {
    const name = decodeURIComponent(match[1]!).trim()
    return name && !name.includes('/') ? { name, source: platform === 'c' ? 'chesscom' : 'lichess' } : null
  } catch (error) {
    if (!(error instanceof URIError)) throw error
    return null
  }
}

export function Home() {
  const { preset, engine } = usePrefs()
  const engineId = engineIdFor(engine)
  const [initialPlayer] = useState(() => playerFromUrl())
  const [name, setName] = useState(() => initialPlayer?.name ?? rememberedPlayer())
  const [source, setSource] = useState<Source>(() => initialPlayer?.source ?? rememberedSource())
  const [query, setQuery] = useState<Query | null>(() => {
    const user = initialPlayer?.name ?? rememberedPlayer()
    return user
      ? {
          source: initialPlayer?.source ?? rememberedSource(),
          user,
          ...(initialPlayer ? { refresh: 0 } : {}),
        }
      : null
  })
  const queue = useQueue()
  const sync = useSyncState()
  const queued = new Map(queue.active.map((a, i) => [a.id, { ...a.state, place: i }]))
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState('')
  const [pgn, setPgn] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [timeControl, setTimeControl] = useState('all')

  // Remote games are fetched only when the search inputs change. Review completion updates summaries
  // separately from IndexedDB below, so it never reloads the remote game list.
  const gamesKey = query
    ? `${query.source}|${query.user}|${query.month ?? ''}|${query.count ?? ''}|${query.refresh ?? ''}|${preset}|${engineId}`
    : null
  const games = useAsync(gamesKey, async (signal) => {
    const result = await loadGames(query!, preset, engineId)
    if (!signal.aborted) {
      if (query!.refresh !== undefined && result.rows.length > 0) {
        rememberSearch({ name: query!.user, source: query!.source })
        requestSync()
      }
      const route = routeLocation()
      const url = `/${encodeURIComponent(query!.user)}?platform=${query!.source === 'chesscom' ? 'c' : 'l'}`
      if (`${route.pathname}${route.search}` !== url) {
        if (query!.refresh === undefined) history.replaceState(null, '', url)
        else history.pushState(null, '', url)
      }
    }
    return result
  })
  const data = games.value
  const ids = data?.rows.map((r) => r.id) ?? []
  const summaryKey =
    gamesKey === null || data === undefined || (queue.completed === 0 && sync.revision === 0)
      ? null
      : `${gamesKey}|summaries|${queue.completed}|${sync.revision}|${JSON.stringify(ids)}`
  const summaries = useAsync(summaryKey, async () =>
    bestReviews(await (await getReviewService()).reviewMetadata()),
  )
  const rows =
    data?.rows.map((r) => {
      const stored = summaries.value?.get(r.game.pgn.trim())
      return stored ? { ...r, id: stored.id, summary: stored.summary } : r
    }) ?? null
  const busy = games.loading || opening
  const error = games.error ? messageOf(games.error) : openError
  const loaded = data?.user ?? ''
  const months = data?.months ?? []
  const month = data?.month ?? null

  function search(user: string, wanted?: string, platform: Source = source) {
    setOpenError('')
    setShowAll(false)
    setTimeControl('all')
    setQuery((previous) => ({ source: platform, user, month: wanted, refresh: (previous?.refresh ?? 0) + 1 }))
  }

  async function reviewAll(pgns: string[]) {
    setOpenError('')
    try {
      const started = await (await getReviewService()).startMany(pgns, preset, engineId)
      const skipped = pgns.length - started.length
      if (skipped > 0) {
        setOpenError(`Skipped ${skipped} game${skipped === 1 ? '' : 's'} that couldn’t be read.`)
        setTimeout(() => setOpenError(''), 3000)
      }
    } catch (e) {
      setOpenError(messageOf(e))
    }
  }

  async function importFile(file: File) {
    setOpenError('')
    try {
      const { id, pgn, review } = await importJson(await file.text())
      const service = await getReviewService()
      await service.importReview(id, pgn, review)
      openReview(id, null)
    } catch (e) {
      setOpenError(messageOf(e))
    }
  }

  async function open(pgnText: string, me: string | null, share: ReviewShare | null = null) {
    setOpening(true)
    setOpenError('')
    try {
      const service = await getReviewService()
      const stored = bestReviews(await service.reviewMetadata()).get(pgnText.trim())
      const id = stored?.id ?? (await service.start(pgnText, preset, engineId))
      openReview(
        id,
        me,
        share && stored ? { ...share, depth: presetFor(stored.review.settings) ?? share.depth } : share,
      )
    } catch (e) {
      setOpenError(messageOf(e))
      setOpening(false)
    }
  }

  const everything = (rows ?? []).map((r) => ({
    ...r,
    o: outcome(r.game, loaded),
  }))
  const timeControls = [...new Set(everything.map((r) => r.game.timeClass))].sort((a, b) =>
    a.localeCompare(b),
  )
  const fresh = everything.filter((r) => !r.summary && !r.corrupt && !queued.has(r.id)).map((r) => r.game.pgn)
  const tally = (tone: string) => everything.filter((r) => r.o.tone === tone).length
  const hasSide = everything.some((r) => r.o.side)
  const reviewed = everything.filter((r) => r.summary).length
  const counts: Record<Filter, number> = {
    all: everything.length,
    reviewed,
    new: everything.filter((r) => !r.summary && !r.corrupt).length,
    won: tally('won'),
    lost: tally('lost'),
  }
  const view = everything.filter(
    (r) =>
      filter === 'all' ||
      (filter === 'reviewed' && r.summary) ||
      (filter === 'new' && !r.summary && !r.corrupt) ||
      (filter === 'won' && r.o.tone === 'won') ||
      (filter === 'lost' && r.o.tone === 'lost'),
  )
  const filtered = view.filter((r) => timeControl === 'all' || r.game.timeClass === timeControl)
  const shown = filtered.slice(0, showAll ? undefined : PAGE)
  const days: Array<{ key: string; label: string; rows: typeof shown }> = []
  for (const r of shown) {
    const key = dayKey(r.game.endTime)
    const last = days[days.length - 1]
    if (last?.key === key) last.rows.push(r)
    else days.push({ key, label: dayLabel(r.game.endTime), rows: [r] })
  }

  const form = { source, setSource, name, setName, busy, onSearch: search }

  return (
    <>
      <AppHeader active="games" />
      <main className="page home">
        {query ? (
          <div className="games-top">
            <div>
              <h1>Games</h1>
              {rows && (
                <p className="games-meta">
                  {loaded} on {SITE[query.source]} · {everything.length} game
                  {everything.length === 1 ? '' : 's'} · {reviewed} reviewed
                </p>
              )}
            </div>
            <SearchForm {...form} compact />
          </div>
        ) : (
          <Hero {...form} compact={false} />
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <QueueBar active={queue.active} onCancel={() => void getReviewService().then((s) => s.cancelAll())} />

        {query && !rows && !error && (
          <div className="skeleton" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        )}

        {rows && (
          <section className="games" aria-label="Games">
            <div className="games-bar">
              <div role="group" aria-label="Filter games" className="filters">
                {(
                  [
                    ['all', 'All'],
                    ['reviewed', 'Reviewed'],
                    ['new', 'Not reviewed'],
                    ...(hasSide
                      ? ([
                          ['won', 'Wins'],
                          ['lost', 'Losses'],
                        ] as const)
                      : []),
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    className="fchip"
                    aria-pressed={filter === value}
                    onClick={() => {
                      setFilter(value)
                      setShowAll(false)
                    }}
                  >
                    {label} <span className="fchip-n">{counts[value]}</span>
                  </button>
                ))}
              </div>
              <div className="games-tools">
                {query?.source !== 'lichess' && (
                  <select
                    aria-label="Month"
                    value={month ?? ''}
                    onChange={(e) => search(loaded, e.target.value)}
                    disabled={busy}
                  >
                    {months.map((m) => (
                      <option key={m} value={m}>
                        {m.replace('/', '-')}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Time control"
                  value={timeControl}
                  onChange={(e) => {
                    setTimeControl(e.target.value)
                    setShowAll(false)
                  }}
                >
                  <option value="all">All</option>
                  {timeControls.map((timeControlOption) => (
                    <option key={timeControlOption} value={timeControlOption}>
                      {timeControlLabel(timeControlOption)}
                    </option>
                  ))}
                </select>
                {fresh.length > 0 && (
                  <button className="cta reviewall" disabled={busy} onClick={() => void reviewAll(fresh)}>
                    Review all {fresh.length} new game{fresh.length === 1 ? '' : 's'}
                  </button>
                )}
              </div>
            </div>

            {filtered.length === 0 && (
              <p className="muted empty-note">
                {everything.length === 0
                  ? 'No games this month. Try an earlier one.'
                  : 'No games match this filter.'}
              </p>
            )}

            {days.map((day) => (
              <div key={day.key} className="day">
                <h3 className="day-label">{day.label}</h3>
                <ul>
                  {day.rows.map(({ game: g, id, summary, corrupt, o }) => {
                    const opp = o.side === 'black' ? g.white : g.black
                    const oppRating = o.side === 'black' ? g.whiteRating : g.blackRating
                    const acc = summary && o.side ? summary.accuracy[o.side] : null
                    const spark =
                      summary && summary.spark.length > 1
                        ? o.side === 'black'
                          ? summary.spark.map((v) => 100 - v)
                          : summary.spark
                        : null
                    return (
                      <li key={id}>
                        <button
                          className={`gamerow${summary ? ' reviewed' : ''}${!summary && corrupt ? ' unavailable' : ''}`}
                          disabled={busy || (!summary && !!corrupt)}
                          title={!summary && corrupt ? `Corrupt game: ${corrupt}` : undefined}
                          onClick={() => {
                            const platform = query!.source
                            const game = gameIdFromUrl(platform, g.url)
                            const share: ReviewShare | null = game
                              ? {
                                  platform,
                                  depth: preset,
                                  game,
                                  ...(platform === 'chesscom' && data?.month ? { month: data.month } : {}),
                                }
                              : null
                            void open(g.pgn, loaded, share)
                          }}
                        >
                          <span className="g-result">
                            <span className={`pill ${o.tone}`}>{o.word}</span>
                          </span>
                          <span className="g-players">
                            <i
                              className={`dot ${o.side ?? 'none'}`}
                              role="img"
                              aria-label={o.side ? `You played ${o.side}` : 'Neither player is you'}
                            />
                            <span className="g-who">
                              <span className="g-opp">
                                {o.side ? opp : `${g.white} vs ${g.black}`}
                                {o.side && oppRating ? <em>{oppRating}</em> : null}
                              </span>
                              <span className="g-meta">{formatTimeControl(g.timeControl)}</span>
                            </span>
                          </span>
                          <span className="g-acc" title="Your accuracy">
                            {acc !== null && (
                              <>
                                {acc.toFixed(0)}%
                                <i className="accbar" style={{ '--acc': `${acc}%` } as React.CSSProperties} />
                              </>
                            )}
                          </span>
                          <span className="g-spark">{spark && <Spark data={spark} />}</span>
                          <span className={`g-action${summary ? ' done' : ''}`}>
                            {summary ? 'Open' : corrupt ? 'Corrupt' : actionFor(queued.get(id))}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}

            {!showAll && filtered.length > PAGE && (
              <button className="ghost more" onClick={() => setShowAll(true)}>
                Show all {filtered.length} games
              </button>
            )}
            {query?.source === 'lichess' && view.length >= (query.count ?? 30) && (
              <button
                className="ghost more"
                disabled={busy}
                onClick={() => setQuery({ ...query, count: (query.count ?? 30) + 30 })}
              >
                Load older games
              </button>
            )}
          </section>
        )}

        <div className="extras">
          <details className="paste">
            <summary>
              <span>Paste a PGN instead</span>
              <small>Any game, from any site.</small>
            </summary>
            <textarea
              value={pgn}
              onChange={(e) => setPgn(e.target.value)}
              rows={8}
              spellCheck={false}
              placeholder="1. e4 e5 2. Nf3 Nc6 …"
              aria-label="PGN"
            />
            <button className="primary" disabled={busy || !pgn.trim()} onClick={() => void open(pgn, null)}>
              Review PGN
            </button>
          </details>

          <details className="paste">
            <summary>
              <span>Open a review file</span>
              <small>Continue a review you exported.</small>
            </summary>
            <p className="muted">
              A review downloaded from chessreview (the .json file from a review’s Report tab).
            </p>
            <input
              type="file"
              accept=".json,application/json"
              aria-label="Review file"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void importFile(file)
                e.target.value = ''
              }}
            />
          </details>
        </div>
      </main>
    </>
  )
}
