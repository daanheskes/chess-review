import {
  chronological,
  insights,
  playedLikeRating,
  playersIn,
  type GameFacts,
  type Insights as Stats,
  type Phase,
  type Tally,
} from '@chessreview/core'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { reviewHash } from './App'
import { AppHeader } from './AppHeader'
import { useAsync } from './hooks'
import { factsFor, tacticName } from './insight-facts'
import { inPeriod, periodBounds, type InsightPeriod } from './insight-period'
import { INSIGHT_ROW_LIMIT, visibleInsightRows } from './insight-rows'
import { ERRORS, META } from './labels'
import { openingGroups, openingSlug } from './opening-lines'
import { PlayerPicker } from './PlayerPicker'
import { useSelectedSearch } from './search-history'
import { getReviewService, type StoredReview } from './services'
import { shareForReview } from './services/shared-game'
import { bestReviews } from './services/review-depth'

const PHASE_NAMES: Record<Phase, string> = {
  opening: 'Opening',
  middlegame: 'Middlegame',
  endgame: 'Endgame',
}
const TIME_NAMES: Record<string, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  daily: 'Daily',
  unknown: 'Unknown',
}
const openingUrls = new Map(openingGroups.map(({ name }) => [name, `/openings/${openingSlug(name)}`]))
const pct = (v: number | null) => (v === null ? '–' : `${v.toFixed(0)}%`)

/** Statistics across every game reviewed on this device, for one player. Nothing leaves the device. */
export function InsightsPage() {
  const stored = useAsync('all', async () => (await getReviewService()).allReviews())
  const reviews = useMemo(() => [...bestReviews(stored.value ?? []).values()], [stored.value])
  const { entries, selected, select } = useSelectedSearch()
  const reviewedPlayers = useMemo(() => playersIn(reviews.map((s) => s.review)), [reviews])
  const reviewed = reviewedPlayers.find((p) => p.name.toLowerCase() === selected?.name.toLowerCase())
  const player = reviewed?.name ?? selected?.name ?? null
  const [period, setPeriod] = useState<InsightPeriod>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const { from: periodFrom, to: periodTo } = periodBounds(period, from, to)
  const invalidPeriod = !!periodFrom && !!periodTo && periodFrom > periodTo

  const [progress, setProgress] = useState<{ key: string; done: number; total: number } | null>(null)
  const key = player && reviewed?.games ? `${player}|${reviews.length}` : null
  const facts = useAsync(key, (signal) =>
    factsFor(reviews, player!, (done, total) => setProgress({ key: key!, done, total }), signal),
  )
  const games = useMemo(
    () =>
      facts.value && !facts.loading
        ? facts.value.filter((game) => inPeriod(game.date, { from: periodFrom, to: periodTo }))
        : null,
    [facts.value, facts.loading, periodFrom, periodTo],
  )
  const stats = useMemo(() => (games?.length ? insights(games) : null), [games])

  useEffect(() => {
    document.title = 'Insights · chessreview'
  }, [])

  return (
    <>
      <AppHeader active="insights" />
      <main className="page insights">
        <div className="insights-head">
          <h1>Insights</h1>
          {selected && (
            <PlayerPicker
              entries={entries}
              selected={selected}
              onSelect={select}
              reviewedPlayers={reviewedPlayers}
            />
          )}
        </div>
        {!!reviewed?.games && (
          <div className="insights-period" role="group" aria-label="Filter games by date">
            <label>
              Period
              <select
                value={period}
                onChange={(event) => setPeriod(event.currentTarget.value as InsightPeriod)}
              >
                <option value="all">All time</option>
                <option value="7">Last 7 days</option>
                <option value="14">Last 14 days</option>
                <option value="30">Last 30 days</option>
                <option value="60">Last 60 days</option>
                <option value="90">Last 90 days</option>
                <option value="custom">Custom date…</option>
              </select>
            </label>
            {period === 'custom' && (
              <>
                <label>
                  From
                  <input type="date" value={from} onChange={(event) => setFrom(event.currentTarget.value)} />
                </label>
                <label>
                  To
                  <input type="date" value={to} onChange={(event) => setTo(event.currentTarget.value)} />
                </label>
              </>
            )}
          </div>
        )}
        {stored.loading ? (
          <p className="muted">Reading your reviews…</p>
        ) : !reviewed?.games ? (
          <div className="empty">
            <p>
              {player ? `No reviewed games for ${player} on this device yet.` : 'No searched players yet.'}
            </p>
            <p className="muted">
              Review a few games and this page shows how your accuracy moves over time, where in the game your
              mistakes happen, which tactics catch you out, and how your openings and time controls go. It is
              worked out in your browser from your reviews; nothing is sent anywhere.
            </p>
            <a className="primary" href="/">
              Review a game
            </a>
          </div>
        ) : invalidPeriod ? (
          <p role="alert">The start date must be on or before the end date.</p>
        ) : !games ? (
          <p className="muted" role="status">
            Working through your games
            {progress?.key === key ? ` (${progress.done} of ${progress.total})` : ''}…
          </p>
        ) : !stats ? (
          <p className="muted">No reviewed games in this period.</p>
        ) : (
          <Report stats={stats} player={player} games={games} reviews={reviews} />
        )}
      </main>
    </>
  )
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

function Report({
  stats,
  player,
  games,
  reviews,
}: {
  stats: Stats
  player: string | null
  games: GameFacts[]
  reviews: StoredReview[]
}) {
  const best = stats.openings.filter((o) => o.games >= 2)
  const [showAllOpenings, setShowAllOpenings] = useState(false)
  const [showAllTactics, setShowAllTactics] = useState(false)
  const [expandedOpenings, setExpandedOpenings] = useState<Set<string>>(() => new Set())
  const [showAllBrilliantGames, setShowAllBrilliantGames] = useState(false)
  const [expandedBrilliantGames, setExpandedBrilliantGames] = useState<Set<string>>(() => new Set())
  const defaultOpenings = best.length ? best : stats.openings
  const openingRows = showAllOpenings ? stats.openings : visibleInsightRows(defaultOpenings, false)
  const canToggleOpenings = Math.min(defaultOpenings.length, INSIGHT_ROW_LIMIT) < stats.openings.length
  const tacticRows = visibleInsightRows(stats.tactics, showAllTactics)
  const reviewsById = useMemo(() => new Map(reviews.map((stored) => [stored.id, stored] as const)), [reviews])
  const ratings = games.map((game) => {
    const stored = reviewsById.get(game.id)
    if (!stored) throw new Error(`Missing review for game ${game.id}`)
    return playedLikeRating(stored.review.ratingEstimate[game.side])
  })
  const rating = Math.round(sum(ratings) / ratings.length)
  const brilliantGames = useMemo(() => {
    return chronological(games)
      .flatMap((game) => {
        const stored = reviewsById.get(game.id)
        if (!stored) return []
        const color = game.side === 'white' ? 'w' : 'b'
        const moves = stored.review.moves
          .filter((move) => move.color === color && move.label === 'Brilliant')
          .map(({ ply, number, san }) => ({ ply, number, san }))
        return moves.length ? [{ game, moves }] : []
      })
      .reverse()
  }, [games, reviewsById])
  const brilliantMoveCount = sum(brilliantGames.map(({ moves }) => moves.length))
  const visibleBrilliantGames = visibleInsightRows(brilliantGames, showAllBrilliantGames)
  const phases = Object.keys(PHASE_NAMES) as Phase[]
  const record = {
    won: sum(stats.timeClasses.map((t) => t.wins)),
    drawn: sum(stats.timeClasses.map((t) => t.draws)),
    lost: sum(stats.timeClasses.map((t) => t.losses)),
  }
  const moves = sum(phases.map((p) => stats.phases[p].moves))
  const errors = sum(
    phases.map((p) => (stats.phases[p].moves * sum(ERRORS.map((l) => stats.phases[p].per100[l] ?? 0))) / 100),
  )
  const per100 = moves ? (errors / moves) * 100 : 0
  const worst = Math.max(1, ...phases.map((p) => sum(ERRORS.map((l) => stats.phases[p].per100[l] ?? 0))))

  return (
    <>
      <p className="lead">
        {stats.games} game{stats.games === 1 ? '' : 's'} reviewed. Average accuracy{' '}
        {stats.accuracy.toFixed(1)}%
        {stats.games > 10 ? `, ${stats.recentAccuracy.toFixed(1)}% over the last ten` : ''}.
      </p>

      <div className="tiles">
        <div className="tile">
          <span className="tile-label">Accuracy</span>
          <b className="tile-num">
            {stats.accuracy.toFixed(1)}
            <small>%</small>
          </b>
          <span className="tile-sub">
            {stats.games > 10
              ? `${stats.recentAccuracy.toFixed(1)}% over the last ten`
              : `across ${stats.games} game${stats.games === 1 ? '' : 's'}`}
          </span>
        </div>
        <div className="tile">
          <span className="tile-label">Record</span>
          <b className="tile-num">
            <span className="won">{record.won}</span>
            <i>–</i>
            {record.drawn}
            <i>–</i>
            <span className="lost">{record.lost}</span>
          </b>
          <span className="tile-sub">wins, draws and losses</span>
        </div>
        <div className="tile">
          <span className="tile-label">Mistakes</span>
          <b className="tile-num">{per100.toFixed(1)}</b>
          <span className="tile-sub">per 100 of your moves, inaccuracies included</span>
        </div>
      </div>

      <section className="card" aria-labelledby="estimated-elo">
        <h2 id="estimated-elo">Estimated Elo</h2>
        <p className="insight-elo nums">{rating}</p>
        <p className="muted">
          Average of the “Played like” estimates shown in your selected reviews. These estimates use your
          recorded rating when available and are not a new rating.
        </p>
      </section>

      <section className="card" aria-labelledby="trend">
        <h2 id="trend">Accuracy over time</h2>
        <AccuracyChart trend={stats.trend} />
        <details>
          <summary>As a table</summary>
          <table className="rtable">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Opponent</th>
                <th scope="col">Accuracy</th>
              </tr>
            </thead>
            <tbody>
              {stats.trend.map((t) => (
                <tr key={t.id}>
                  <td>{t.date ?? '–'}</td>
                  <td>
                    <a href={`/review/${t.id}`}>{t.opponent}</a>
                  </td>
                  <td>{t.accuracy.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>

      <div className="pair">
        <section className="card" aria-labelledby="phases">
          <h2 id="phases">Mistakes by phase</h2>
          <p className="muted">Per 100 of your moves in each phase of the game.</p>
          <div className="phasebars">
            {phases.map((p) => {
              const per = stats.phases[p].per100
              const total = sum(ERRORS.map((l) => per[l] ?? 0))
              const has = stats.phases[p].moves > 0
              return (
                <div key={p} className="phasebar">
                  <div className="phasebar-head">
                    <span>{PHASE_NAMES[p]}</span>
                    <b>{has ? total.toFixed(1) : '–'}</b>
                  </div>
                  <div
                    className="stack"
                    role="img"
                    aria-label={ERRORS.map((l) => `${(per[l] ?? 0).toFixed(1)} ${l}`).join(', ')}
                    style={{ width: `${has ? Math.max(4, (total / worst) * 100) : 0}%` }}
                  >
                    {ERRORS.filter((l) => per[l]).map((l) => (
                      <i key={l} style={{ flexGrow: per[l], background: META[l].color }} />
                    ))}
                  </div>
                  <small className="muted">{stats.phases[p].moves} moves</small>
                </div>
              )
            })}
          </div>
          <details>
            <summary>As a table</summary>
            <table className="rtable">
              <thead>
                <tr>
                  <td />
                  {ERRORS.map((l) => (
                    <th key={l} scope="col" title={META[l].help}>
                      <i className="sw" style={{ background: META[l].color }} />
                      <span className="long">{l}</span>
                      <span className="short" aria-hidden="true">
                        {META[l].glyph}
                      </span>
                    </th>
                  ))}
                  <th scope="col">Moves</th>
                </tr>
              </thead>
              <tbody>
                {phases.map((p) => (
                  <tr key={p}>
                    <th scope="row">{PHASE_NAMES[p]}</th>
                    {ERRORS.map((l) => (
                      <td key={l}>
                        {stats.phases[p].moves ? (stats.phases[p].per100[l] ?? 0).toFixed(1) : '–'}
                      </td>
                    ))}
                    <td>{stats.phases[p].moves}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <ul className="legend">
            {ERRORS.map((l) => (
              <li key={l}>
                <i className="sw" style={{ background: META[l].color }} />
                {l}
              </li>
            ))}
          </ul>
        </section>

        <section className="card" aria-labelledby="tactics">
          <h2 id="tactics">What your mistakes had in common</h2>
          {stats.tactics.length === 0 ? (
            <p className="muted">No tactic stood out in your mistakes and blunders yet.</p>
          ) : (
            <>
              <p className="muted">
                {stats.tagged.withTactic} of your {stats.tagged.errors} mistakes, misses and blunders had a
                tactic the engine’s lines confirm.
              </p>
              <table className="rtable tally">
                <tbody>
                  {tacticRows.map((t) => (
                    <tr key={`${t.kind}/${t.perspective}`}>
                      <th scope="row">{tacticName(t.kind, t.perspective)}</th>
                      <td>{t.count}</td>
                      <td className="practise">
                        {t.perspective !== 'played' && (
                          <a
                            href={`/train?tab=mistakes&tactic=${encodeURIComponent(t.kind)}&p=${t.perspective}${player ? `&u=${encodeURIComponent(player)}` : ''}`}
                          >
                            Practice<span className="sr-only"> {tacticName(t.kind, t.perspective)}</span>
                          </a>
                        )}
                      </td>
                      <td className="barcell" aria-hidden="true">
                        <span style={{ width: `${(t.count / stats.tactics[0]!.count) * 100}%` }} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {stats.tactics.length > INSIGHT_ROW_LIMIT && (
                <button
                  className="ghost more"
                  type="button"
                  onClick={() => setShowAllTactics((show) => !show)}
                >
                  {showAllTactics ? 'Show less' : `Show all ${stats.tactics.length} tactics`}
                </button>
              )}
            </>
          )}
        </section>
      </div>

      <div className="pair">
        <section className="card" aria-labelledby="openings">
          <h2 id="openings">Openings</h2>
          <OpeningList
            rows={openingRows}
            games={games}
            player={player}
            reviewsById={reviewsById}
            expanded={expandedOpenings}
            onToggle={(opening) =>
              setExpandedOpenings((current) => {
                const next = new Set(current)
                if (next.has(opening)) next.delete(opening)
                else next.add(opening)
                return next
              })
            }
          />
          {canToggleOpenings && (
            <button className="ghost more" type="button" onClick={() => setShowAllOpenings((show) => !show)}>
              {showAllOpenings ? 'Show less' : `Show all ${stats.openings.length} openings`}
            </button>
          )}
          {!showAllOpenings && best.length > 0 && best.length < stats.openings.length && (
            <p className="note muted">Openings you have most commonly played.</p>
          )}
        </section>

        <section className="card" aria-labelledby="time">
          <h2 id="time">Time controls</h2>
          <TallyTable
            rows={stats.timeClasses.map((t) => ({ name: TIME_NAMES[t.timeClass]!, ...t }))}
            label="Time control"
          />
        </section>

        <section className="card brilliant-card" aria-labelledby="brilliant-moves">
          <h2 id="brilliant-moves">Brilliant moves</h2>
          <div className="brilliant-summary">
            <p className="brilliant-detail muted">
              {brilliantGames.length} game{brilliantGames.length === 1 ? '' : 's'} with a Brilliant ·{' '}
              {(brilliantMoveCount / stats.games).toFixed(2)} per reviewed game
            </p>
          </div>
          {brilliantGames.length === 0 ? (
            <p className="muted">No Brilliant moves found in your reviewed games yet.</p>
          ) : (
            <>
              <div
                className="brilliant-table-scroll"
                role="region"
                aria-label="Scrollable Brilliant moves table"
                tabIndex={0}
              >
                <table className="rtable brilliant-table">
                  <thead>
                    <tr>
                      <th scope="col">Game</th>
                      <th scope="col">Result</th>
                      <th scope="col">Amount</th>
                      <th scope="col">
                        <span className="sr-only">Open game or expand moves</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleBrilliantGames.map(({ game, moves }) => {
                      const isExpandable = moves.length > 1
                      const isExpanded = isExpandable && expandedBrilliantGames.has(game.id)
                      const moveListId = `brilliant-moves-${encodeURIComponent(game.id)}`
                      const gameLabel = `${game.date ?? 'Date unknown'} · vs ${game.opponent}`

                      return (
                        <Fragment key={game.id}>
                          <tr className={`brilliant-game-row${isExpanded ? ' expanded' : ''}`}>
                            <th scope="row">
                              <span className="opening-game-description">
                                {game.date ? (
                                  <time dateTime={game.date}>{game.date}</time>
                                ) : (
                                  <span>Date unknown</span>
                                )}
                                <span>vs {game.opponent}</span>
                              </span>
                              {isExpandable ? (
                                <button
                                  className="brilliant-row-action"
                                  type="button"
                                  aria-label={`${isExpanded ? 'Hide' : 'Show'} Brilliant moves for ${gameLabel}`}
                                  aria-expanded={isExpanded}
                                  aria-controls={moveListId}
                                  onClick={() =>
                                    setExpandedBrilliantGames((current) => {
                                      const next = new Set(current)
                                      if (next.has(game.id)) next.delete(game.id)
                                      else next.add(game.id)
                                      return next
                                    })
                                  }
                                />
                              ) : (
                                <a
                                  className="brilliant-row-action"
                                  aria-label={`Open review at Brilliant move for ${gameLabel}`}
                                  href={reviewHref(game.id, player, reviewsById.get(game.id), moves[0]?.ply)}
                                />
                              )}
                            </th>
                            <td>
                              <span
                                className={`pill ${game.result === 'win' ? 'won' : game.result === 'loss' ? 'lost' : ''}`}
                              >
                                {resultName(game.result)}
                              </span>
                            </td>
                            <td>
                              <span className="brilliant-count">
                                <span className="brilliant-glyph" aria-hidden="true">
                                  {META.Brilliant.glyph}
                                </span>
                                {moves.length}
                              </span>
                            </td>
                            <td className="opening-disclosure-cell">
                              {isExpandable && (
                                <span className="opening-disclosure" aria-hidden="true">
                                  <svg
                                    className="opening-chevron"
                                    viewBox="0 0 24 24"
                                    width="18"
                                    height="18"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <path d="m6 9 6 6 6-6" />
                                  </svg>
                                </span>
                              )}
                            </td>
                          </tr>
                          {isExpandable && (
                            <tr className="brilliant-moves-row" hidden={!isExpanded}>
                              <td colSpan={4}>
                                <ul
                                  className="brilliant-move-list"
                                  id={moveListId}
                                  aria-label={`Brilliant moves for ${gameLabel}`}
                                >
                                  {moves.map((move) => (
                                    <li key={move.ply}>
                                      <a
                                        className="brilliant-move-link"
                                        href={reviewHref(game.id, player, reviewsById.get(game.id), move.ply)}
                                      >
                                        <span className="brilliant-glyph" aria-hidden="true">
                                          {META.Brilliant.glyph}
                                        </span>
                                        <span>
                                          {game.side === 'white' ? `${move.number}.` : `${move.number}...`}{' '}
                                          {move.san}
                                        </span>
                                      </a>
                                    </li>
                                  ))}
                                </ul>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {brilliantGames.length > INSIGHT_ROW_LIMIT && (
                <button
                  className="ghost more"
                  type="button"
                  onClick={() => setShowAllBrilliantGames((show) => !show)}
                >
                  {showAllBrilliantGames ? 'Show less' : `Show all ${brilliantGames.length} brilliants`}
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </>
  )
}

function OpeningList({
  rows,
  games,
  player,
  reviewsById,
  expanded,
  onToggle,
}: {
  rows: readonly Stats['openings'][number][]
  games: GameFacts[]
  player: string | null
  reviewsById: ReadonlyMap<string, StoredReview>
  expanded: ReadonlySet<string>
  onToggle: (opening: string) => void
}) {
  const gamesByOpening = useMemo(() => {
    const groups = new Map<string, GameFacts[]>()
    for (const game of chronological(games)) {
      const group = groups.get(game.opening) ?? []
      group.push(game)
      groups.set(game.opening, group)
    }
    return groups
  }, [games])

  return (
    <div className="opening-table-scroll" role="region" aria-label="Scrollable openings table" tabIndex={0}>
      <table className="rtable opening-table">
        <thead>
          <tr>
            <th scope="col">Opening</th>
            <th scope="col">Games</th>
            <th scope="col" title="Wins, draws and losses">
              W / D / L
            </th>
            <th scope="col" title="Points per game: a win is 1, a draw a half">
              Score
            </th>
            <th scope="col">Accuracy</th>
            <th scope="col">
              <span className="sr-only">Expand games</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isExpanded = expanded.has(row.opening)
            const listId = `opening-games-${encodeURIComponent(row.opening)}`
            const openingGames = [...(gamesByOpening.get(row.opening) ?? [])].reverse()
            const trainerUrl = openingUrls.get(row.opening)
            return (
              <Fragment key={row.opening}>
                <tr className="opening-row">
                  <th scope="row">
                    {trainerUrl ? (
                      <a
                        className="opening-trainer"
                        href={trainerUrl}
                        aria-label={`Study ${row.opening} in the opening trainer`}
                      >
                        {row.opening}
                      </a>
                    ) : (
                      row.opening
                    )}
                  </th>
                  <td>{row.games}</td>
                  <td>
                    {row.wins} / {row.draws} / {row.losses}
                  </td>
                  <td>{pct(row.score)}</td>
                  <td>{row.accuracy.toFixed(1)}%</td>
                  <td className="opening-disclosure-cell">
                    <button
                      className="opening-disclosure"
                      type="button"
                      aria-label={`${isExpanded ? 'Hide' : 'Show'} games for ${row.opening}`}
                      aria-expanded={isExpanded}
                      aria-controls={listId}
                      onClick={() => onToggle(row.opening)}
                    >
                      <svg
                        className="opening-chevron"
                        viewBox="0 0 24 24"
                        width="18"
                        height="18"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                  </td>
                </tr>
                <tr className="opening-games-row" hidden={!isExpanded}>
                  <td colSpan={6}>
                    <ul className="opening-games" id={listId} aria-label={`${row.opening} games`}>
                      {openingGames.map((game) => (
                        <li key={game.id}>
                          <a
                            className="opening-game"
                            href={reviewHref(game.id, player, reviewsById.get(game.id))}
                          >
                            <span className="opening-game-description">
                              {game.date ? (
                                <time dateTime={game.date}>{game.date}</time>
                              ) : (
                                <span>Date unknown</span>
                              )}
                              <span>vs {game.opponent}</span>
                            </span>
                            <span className="opening-game-data">
                              <span
                                className={`pill ${game.result === 'win' ? 'won' : game.result === 'loss' ? 'lost' : ''}`}
                              >
                                {resultName(game.result)}
                              </span>
                              <span className="opening-game-accuracy">
                                {game.accuracy.toFixed(1)}% accuracy
                              </span>
                            </span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function reviewHref(
  id: string,
  player: string | null,
  stored: StoredReview | undefined,
  initialPly?: number,
) {
  return reviewHash(id, player, stored ? shareForReview(stored.review, player) : null, initialPly)
}

function resultName(result: GameFacts['result']) {
  if (result === 'win') return 'Win'
  if (result === 'loss') return 'Loss'
  if (result === 'draw') return 'Draw'
  return 'Result unknown'
}

function TallyTable({ rows, label }: { rows: Array<Tally & { name: string }>; label: string }) {
  return (
    <table className="rtable">
      <thead>
        <tr>
          <th scope="col">{label}</th>
          <th scope="col">Games</th>
          <th scope="col" title="Wins, draws and losses">
            W / D / L
          </th>
          <th scope="col" title="Points per game: a win is 1, a draw a half">
            Score
          </th>
          <th scope="col">Accuracy</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <th scope="row">{r.name}</th>
            <td>{r.games}</td>
            <td>
              {r.wins} / {r.draws} / {r.losses}
            </td>
            <td>{pct(r.score)}</td>
            <td>{r.accuracy.toFixed(1)}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const H = 170
const PAD = { top: 10, right: 8, bottom: 18, left: 30 }

/** One series, accuracy per game, oldest first, with a crosshair and a tooltip; click a game to open it. */
function AccuracyChart({ trend }: { trend: Stats['trend'] }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(640)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => e && setW(e.contentRect.width))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])

  const n = trend.length
  const iw = Math.max(1, w - PAD.left - PAD.right)
  const x = (i: number) => PAD.left + (n === 1 ? iw / 2 : (i / (n - 1)) * iw)
  const y = (v: number) => PAD.top + (1 - v / 100) * (H - PAD.top - PAD.bottom)
  const line = trend.map((t, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(t.accuracy).toFixed(1)}`).join('')
  const nearest = (clientX: number) => {
    const r = box.current!.getBoundingClientRect()
    const i = n === 1 ? 0 : Math.round(((clientX - r.left - PAD.left) / iw) * (n - 1))
    return Math.max(0, Math.min(n - 1, i))
  }
  const h = hover === null ? null : trend[hover]

  return (
    <div
      className="achart"
      ref={box}
      onMouseMove={(e) => setHover(nearest(e.clientX))}
      onMouseLeave={() => setHover(null)}
      onClick={(e) => {
        const t = trend[nearest(e.clientX)]
        if (t) {
          history.pushState(null, '', `/review/${t.id}`)
          dispatchEvent(new PopStateEvent('popstate'))
        }
      }}
    >
      <svg
        width={w}
        height={H}
        role="img"
        aria-label={`Accuracy in ${n} games, oldest first: ${trend.map((t) => t.accuracy.toFixed(0)).join(', ')}.`}
      >
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={w - PAD.right} y1={y(v)} y2={y(v)} className="achart-grid" />
            {v % 50 === 0 && (
              <text x={PAD.left - 6} y={y(v) + 4} className="achart-axis" textAnchor="end">
                {v}
              </text>
            )}
          </g>
        ))}
        <path
          d={`${line}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`}
          className="achart-area"
        />
        <path d={line} className="achart-line" />
        {trend.map((t, i) => (
          <circle key={t.id} cx={x(i)} cy={y(t.accuracy)} r={n > 60 ? 2.5 : 4} className="achart-dot" />
        ))}
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} className="achart-cursor" />
        )}
        <text x={PAD.left} y={H - 4} className="achart-axis">
          {trend[0]?.date ?? 'oldest'}
        </text>
        <text x={w - PAD.right} y={H - 4} className="achart-axis" textAnchor="end">
          {trend[n - 1]?.date ?? 'newest'}
        </text>
      </svg>
      {h && hover !== null && (
        <div className="trace-tip" style={{ left: Math.max(70, Math.min(w - 70, x(hover))) }}>
          <strong>{h.accuracy.toFixed(1)}%</strong> vs {h.opponent}
          {h.date ? `, ${h.date}` : ''}
        </div>
      )}
    </div>
  )
}
