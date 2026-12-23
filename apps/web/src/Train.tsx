import {
  pickNext,
  playersIn,
  summarize,
  today,
  withTactic,
  replay,
  checkStatus,
  winPercent,
  type Phase,
  type PuzzlePerspective,
  type PuzzleRecord,
  withPool,
} from '@chessreview/core'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppHeader } from './AppHeader'
import {
  engineArrows,
  explore,
  fenOf,
  lineMoves,
  play,
  sortEngineLines,
  stepTo,
  targets,
  type Exploration,
} from './explore'
import { useAsync, useLiveEval } from './hooks'
import { IconButton } from './icons'
import { evalText } from './labels'
import { mistakePositionsFor, tacticName, tacticTopic } from './insight-facts'
import { LEGAL_MOVE_HOVER_COLOR, LegalMoveMarker, SQUARE_MARK_COLOR } from './LegalMoveMarker'
import { NAMED_PIECES, isLight, reducedMotion, VisibleChessboard } from './pieces'
import { BOARDS, usePrefs } from './prefs'
import { PlayerPicker } from './PlayerPicker'
import { useSelectedSearch } from './search-history'
import { moveFromText } from './puzzle-input'
import { ReviewView } from './Review'
import { getPuzzleService, getReviewService, type StoredReview, type SyncProgress } from './services'
import { useSyncState } from './services/sync'
import { bestReviews } from './services/review-depth'
import { routeLocation } from './routing'

const PHASE_NAMES: Record<Phase, string> = {
  opening: 'Opening',
  middlegame: 'Middlegame',
  endgame: 'Endgame',
}
const COLOR_NAMES = { w: 'White', b: 'Black' }
const ARROW = 'rgba(76,127,214,0.85)'
const BEST_ARROW = '#2E8B62'
/** How many puzzles make up a day's set. Soft: the player can carry on past it. */
const DAILY_GOAL = 10

const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0)

function navigateTrainView(view: 'puzzles' | 'mistakes') {
  const params = new URLSearchParams(routeLocation().search)
  if (view === 'mistakes') params.set('tab', 'mistakes')
  else {
    params.delete('tab')
    params.delete('tactic')
    params.delete('p')
  }
  const query = params.toString()
  history.pushState(null, '', `/train${query ? `?${query}` : ''}`)
  dispatchEvent(new PopStateEvent('popstate'))
}

/** Puzzles from the player's own games; answered puzzles are kept in Completed. */
export function TrainPage({
  tab,
  tactic,
  perspective,
  player: asked,
}: {
  tab: 'puzzles' | 'mistakes'
  tactic: string | null
  perspective: PuzzlePerspective | null
  player: string | null
}) {
  const { revision } = useSyncState()
  const stored = useAsync(`all|${revision}`, async () => [
    ...bestReviews(await (await getReviewService()).allReviews()).values(),
  ])
  const { entries, selected, select } = useSelectedSearch(asked)
  const reviewedPlayers = useMemo(() => playersIn((stored.value ?? []).map((s) => s.review)), [stored.value])
  const player =
    reviewedPlayers.find((p) => p.name.toLowerCase() === selected?.name.toLowerCase())?.name ??
    selected?.name ??
    null

  useEffect(() => {
    document.title = 'Train · chessreview'
  }, [])

  return (
    <>
      <AppHeader active="train" />
      <main className="page train">
        <div className="insights-head">
          <h1>Train</h1>
          {selected && (
            <PlayerPicker
              entries={entries}
              selected={selected}
              onSelect={select}
              reviewedPlayers={reviewedPlayers}
            />
          )}
        </div>
        <div className="tabs train-tabs train-view-tabs" role="tablist" aria-label="Training type">
          {(['puzzles', 'mistakes'] as const).map((view) => (
            <button
              key={view}
              id={`train-view-tab-${view}`}
              type="button"
              role="tab"
              aria-selected={tab === view}
              aria-controls={`train-view-panel-${view}`}
              tabIndex={tab === view ? 0 : -1}
              className="tab"
              onClick={() => navigateTrainView(view)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                e.stopPropagation()
                const next = view === 'puzzles' ? 'mistakes' : 'puzzles'
                document.getElementById(`train-view-tab-${next}`)?.focus()
                if (next !== tab) navigateTrainView(next)
              }}
            >
              {view === 'puzzles' ? 'Puzzles' : 'Mistakes'}
            </button>
          ))}
        </div>
        <div
          id="train-view-panel-puzzles"
          role="tabpanel"
          aria-labelledby="train-view-tab-puzzles"
          tabIndex={0}
          hidden={tab !== 'puzzles'}
        >
          {stored.loading ? (
            <p className="muted">Reading your reviews…</p>
          ) : player === null ? (
            <div className="empty">
              <p>Puzzles come from your own games, so there is nothing to practice yet.</p>
              <p>
                <a href="/">Review some of your games</a> first.
              </p>
            </div>
          ) : (
            <Session
              key={`${player}|${tactic ?? ''}|${perspective ?? ''}`}
              active={tab === 'puzzles'}
              player={player}
              tactic={tactic}
              perspective={perspective}
            />
          )}
        </div>
        <div
          id="train-view-panel-mistakes"
          role="tabpanel"
          aria-labelledby="train-view-tab-mistakes"
          tabIndex={0}
          hidden={tab !== 'mistakes'}
        >
          <MistakesPanel
            key={`${player ?? ''}|${tactic ?? ''}|${perspective ?? ''}`}
            active={tab === 'mistakes'}
            loading={stored.loading}
            reviews={stored.value ?? []}
            player={player}
            tactic={tactic}
            perspective={perspective}
          />
        </div>
      </main>
    </>
  )
}

function MistakesPanel({
  active,
  loading,
  reviews,
  player,
  tactic,
  perspective,
}: {
  active: boolean
  loading: boolean
  reviews: readonly StoredReview[]
  player: string | null
  tactic: string | null
  perspective: PuzzlePerspective | null
}) {
  const [index, setIndex] = useState(0)
  const key =
    active && !loading && player
      ? `mistakes|${player}|${tactic ?? ''}|${perspective ?? ''}|${reviews.map((r) => `${r.id}:${r.review.schemaVersion}`).join(',')}`
      : null
  const result = useAsync(key, (signal) =>
    mistakePositionsFor(reviews, player!, tactic, perspective, undefined, signal),
  )
  const positions = result.value ?? []
  const current = positions[index]
  const move = current?.stored.review.moves[current.moveIndex]

  return (
    <section className="mistakes-panel" aria-label="Mistake positions">
      {loading || result.loading ? (
        <p className="muted" role="status">
          Finding your recent mistakes…
        </p>
      ) : result.error ? (
        <p className="error" role="alert">
          Could not load your mistakes. Try reloading the page.
        </p>
      ) : player === null ? (
        <div className="empty">
          <p>Mistakes come from your own games, so there is nothing to review yet.</p>
          <p>
            <a href="/">Review some of your games</a> first.
          </p>
        </div>
      ) : positions.length === 0 ? (
        <div className="empty">
          <p>{tactic ? 'No matching mistakes found.' : 'No mistakes found in your reviewed games yet.'}</p>
          <p className="muted">Review more games to find recent positions to study.</p>
        </div>
      ) : current && move ? (
        <>
          <div className="mistake-queue">
            <div>
              <h2>Review a mistake</h2>
              <p className="muted">
                {current.stored.review.white === player
                  ? current.stored.review.black
                  : current.stored.review.white}
                {current.date ? ` · ${current.date}` : ''}
                {' · '}
                Move {move.number}
                {move.color === 'b' ? '…' : '.'} {move.san} ({move.label})
                {current.tactic ? ` · ${tacticName(current.tactic.kind, current.tactic.perspective)}` : ''}
              </p>
            </div>
            <nav className="mistake-navigation" aria-label="Mistake position navigation">
              <button
                className="secondary"
                type="button"
                disabled={index === 0}
                onClick={() => setIndex(index - 1)}
              >
                Previous position
              </button>
              <span className="muted" role="status">
                {index + 1} of {positions.length}
              </span>
              <button
                className="secondary"
                type="button"
                disabled={index === positions.length - 1}
                onClick={() => setIndex(index + 1)}
              >
                Next position
              </button>
            </nav>
          </div>
          <ReviewView
            key={`${current.stored.id}|${current.stored.review.schemaVersion}|${current.ply}`}
            id={current.stored.id}
            review={current.stored.review}
            me={player}
            initialPly={current.ply}
            embedded
            active={active}
          />
        </>
      ) : null}
    </section>
  )
}

/** One player's puzzles: new verified positions appear while the rest are checked. */
function Session({
  active,
  player,
  tactic,
  perspective,
}: {
  active: boolean
  player: string
  tactic: string | null
  perspective: PuzzlePerspective | null
}) {
  const { revision } = useSyncState()
  const [records, setRecords] = useState<PuzzleRecord[] | null>(null)
  const [progress, setProgress] = useState<SyncProgress | null>(null)
  const [failed, setFailed] = useState(false)
  const [puzzleTab, setPuzzleTab] = useState<'new' | 'completed'>('new')
  const [replayId, setReplayId] = useState<string | null>(null)
  // Undefined until selection starts; null once this tab has no new puzzle to ask.
  const [chosen, setChosen] = useState<{ id: string | null } | undefined>(undefined)
  // Moved on with each answer, so the day's count and what is due follow the clock.
  const [now, setNow] = useState(() => Date.now())
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set())
  const puzzleContainer = useRef<HTMLDivElement>(null)
  const showNextBoard = useRef(false)

  useEffect(() => {
    let stale = false
    const controller = new AbortController()
    void (async () => {
      try {
        const service = await getPuzzleService()
        if (!stale) setRecords(await service.list(player))
        await service.sync(
          player,
          (p) => {
            if (stale) return
            setProgress({ done: p.done, total: p.total })
            const found = p.record
            if (found)
              setRecords((rs) => {
                if (rs === null) return [found]
                return rs.some((r) => r.id === found.id)
                  ? rs.map((r) => (r.id === found.id ? found : r))
                  : [...rs, found]
              })
          },
          controller.signal,
        )
        if (!stale) setRecords(await service.list(player))
      } catch (e) {
        console.warn('Could not prepare the puzzles', e)
        if (!stale) setFailed(true)
      } finally {
        if (!stale) setProgress(null)
      }
    })()
    return () => {
      stale = true
      controller.abort()
    }
  }, [player, revision])

  const focusName = tactic === null ? '' : perspective ? tacticName(tactic, perspective) : tacticTopic(tactic)
  const newPoolRecords = records ? withPool(records, 'miss') : null
  const completedRecords = records ? withPool(records, 'completed') : null
  const poolRecords = puzzleTab === 'completed' ? completedRecords : newPoolRecords
  const focused = poolRecords ? withTactic(poolRecords, tactic, perspective) : null
  const newFocused = newPoolRecords ? withTactic(newPoolRecords, tactic, perspective) : null
  // Puzzles of this tactic that a focus on one side leaves out only because their side is not known.
  const unsided =
    perspective && records
      ? withTactic(records, tactic).filter((r) => r.puzzle !== null && !r.perspective).length
      : 0
  const startId = newFocused ? (pickNext(newFocused, now, asked)?.id ?? null) : null
  // Lock the first puzzle as soon as there is one, so puzzles found later do not replace it mid-answer.
  if (chosen === undefined) setChosen({ id: startId })
  else if (chosen.id === null && startId !== null) setChosen({ id: startId })
  const currentId = chosen?.id ?? startId
  const current = records?.find((r) => r.id === currentId) ?? null
  const replayRecord = records?.find((r) => r.id === replayId && r.puzzle !== null) ?? null

  useLayoutEffect(() => {
    if (!showNextBoard.current) return
    showNextBoard.current = false
    const board = puzzleContainer.current?.querySelector<HTMLElement>('.boardcol')
    const stage = puzzleContainer.current?.querySelector<HTMLElement>('.train-stage')
    if (!board || !stage) return
    const bounds = board.getBoundingClientRect()
    if (bounds.top < 0 || bounds.bottom > window.innerHeight)
      (stage.getBoundingClientRect().height <= window.innerHeight ? stage : board).scrollIntoView({
        block: 'start',
        behavior: 'instant',
      })
  }, [currentId])

  const answered = async (record: PuzzleRecord, correct: boolean) => {
    const next = await (await getPuzzleService()).answer(record, correct)
    setNow(Date.now())
    setRecords((rs) => rs?.map((r) => (r.id === next.id ? next : r)) ?? rs)
  }
  const next = () => {
    if (!records || !current) return
    const skip = new Set(asked).add(current.id)
    const nextId = pickNext(withTactic(withPool(records, 'miss'), tactic, perspective), Date.now(), skip)?.id
    showNextBoard.current = nextId !== undefined && window.matchMedia('(max-width: 920px)').matches
    setAsked(skip)
    setChosen({ id: nextId ?? null })
  }

  const stats = poolRecords ? summarize(poolRecords, now) : null
  const count = newFocused?.filter((r) => r.puzzle !== null).length ?? 0
  const day =
    newPoolRecords && puzzleTab === 'new' ? today(newPoolRecords, now, startOfDay(now), DAILY_GOAL) : null
  const searching = progress !== null && progress.done < progress.total

  return (
    <>
      {searching && (
        <p className="muted" role="status">
          Looking for puzzles in your games… {progress.done} of {progress.total} positions checked.
        </p>
      )}
      {failed && (
        <p className="muted">Something went wrong while preparing the puzzles. Try reloading the page.</p>
      )}
      <div className="tabs train-tabs" role="tablist" aria-label="Puzzle status">
        {(['new', 'completed'] as const).map((view) => (
          <button
            key={view}
            id={`train-puzzle-tab-${view}`}
            type="button"
            role="tab"
            aria-selected={puzzleTab === view}
            aria-controls={`train-puzzle-panel-${view}`}
            tabIndex={puzzleTab === view ? 0 : -1}
            className="tab"
            onClick={() => setPuzzleTab(view)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
              e.preventDefault()
              e.stopPropagation()
              const next = view === 'new' ? 'completed' : 'new'
              setPuzzleTab(next)
              document.getElementById(`train-puzzle-tab-${next}`)?.focus()
            }}
          >
            {view === 'new' ? 'New puzzles' : 'Completed puzzles'}
          </button>
        ))}
      </div>
      <div
        id="train-puzzle-panel-new"
        role="tabpanel"
        aria-labelledby="train-puzzle-tab-new"
        tabIndex={0}
        hidden={puzzleTab !== 'new'}
      >
        {tactic !== null && (
          <p className="train-focus">
            <span>
              Focus: <strong>{focusName}</strong>
              {newFocused && ` · ${count} puzzle${count === 1 ? '' : 's'}`}
            </span>
            <a href="/train">Show all puzzles</a>
          </p>
        )}
        {day && day.target > 0 && <DayStrip done={day.done} target={day.target} />}
        <div ref={puzzleContainer}>
          {records === null ? (
            <p className="muted">Reading your puzzles…</p>
          ) : current ? (
            <PuzzleCard
              key={current.id}
              active={active && puzzleTab === 'new'}
              record={current}
              onAnswered={answered}
              onNext={next}
            />
          ) : tactic !== null && newFocused && newFocused.every((r) => r.puzzle === null) ? (
            searching ? null : (
              <div className="empty">
                <p>No puzzles for “{focusName}” yet.</p>
                <p className="muted">
                  Not every mistake becomes a puzzle. <a href="/train">Show all puzzles</a>.
                </p>
                {unsided > 0 && (
                  <p className="muted">
                    {unsided} puzzle{unsided === 1 ? '' : 's'} of {tacticTopic(tactic ?? '').toLowerCase()}{' '}
                    could not be sorted into allowed or missed.{' '}
                    <a
                      href={`/train?tactic=${encodeURIComponent(tactic ?? '')}&u=${encodeURIComponent(player)}`}
                    >
                      Practice them all
                    </a>
                    .
                  </p>
                )}
              </div>
            )
          ) : stats && stats.total === 0 ? (
            searching ? null : (
              <div className="empty">
                <p>No clear puzzles in your games yet.</p>
                <p className="muted">
                  A position becomes a puzzle when one move is clearly best. Review more of your games and
                  check again.
                </p>
              </div>
            )
          ) : (
            <div className="empty">
              <p>No more new puzzles to practice right now.</p>
              <p className="muted">
                Your previous attempts are in Completed puzzles. Review more games to find new puzzles.
              </p>
            </div>
          )}
        </div>
      </div>
      <div
        id="train-puzzle-panel-completed"
        role="tabpanel"
        aria-labelledby="train-puzzle-tab-completed"
        tabIndex={0}
        hidden={puzzleTab !== 'completed'}
      >
        {records === null ? (
          <p className="muted">Reading your puzzles…</p>
        ) : replayRecord ? (
          <>
            <button className="ghost" type="button" onClick={() => setReplayId(null)}>
              Back to completed list
            </button>
            <PuzzleCard
              key={`replay|${replayRecord.id}`}
              active={active && puzzleTab === 'completed'}
              record={replayRecord}
              onAnswered={answered}
              onNext={() => setReplayId(null)}
              nextLabel="Back to completed puzzles"
            />
          </>
        ) : focused && focused.length > 0 ? (
          <CompletedPuzzles records={focused} onSelect={(record) => setReplayId(record.id)} />
        ) : (
          <div className="empty">
            <p>No completed puzzles yet.</p>
            <p className="muted">Puzzles appear here after you try them in New puzzles.</p>
          </div>
        )}
      </div>
      {stats && stats.total > 0 && <Progress stats={stats} />}
    </>
  )
}

function CompletedPuzzles({
  records,
  onSelect,
}: {
  records: readonly PuzzleRecord[]
  onSelect: (record: PuzzleRecord) => void
}) {
  const completed = [...records].sort((a, b) => (b.progress.lastAt ?? 0) - (a.progress.lastAt ?? 0))
  return (
    <section className="train-completed" aria-label="Completed puzzles">
      <ul>
        {completed.map((record) => {
          const puzzle = record.puzzle!
          // A correct answer moves out of box zero; a wrong answer sends it back.
          const lastWasCorrect = record.progress.box > 0
          return (
            <li key={record.id}>
              <button
                type="button"
                className="completed-puzzle"
                aria-label={`Redo puzzle: ${puzzle.solutionSan} against ${record.opponent}`}
                onClick={() => onSelect(record)}
              >
                <span className="completed-puzzle-game">
                  <span>
                    <strong>{puzzle.solutionSan}</strong> · {PHASE_NAMES[puzzle.phase]}
                  </span>
                  <span className="muted">
                    Against {record.opponent}
                    {record.date ? ` · ${record.date}` : ''}
                  </span>
                </span>
                <span className="completed-puzzle-progress">
                  <strong>Last answer: {lastWasCorrect ? 'correct' : 'not correct'}</strong>
                  <span className="muted">
                    {' '}
                    · {record.progress.solved} correct of {record.progress.attempts} attempts
                  </span>
                </span>
                <span className="completed-puzzle-action">Redo</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Today's set: how many of its puzzles have been answered. */
function DayStrip({ done, target }: { done: number; target: number }) {
  return (
    <div className="train-day">
      <p>
        <strong>{done}</strong> of {target} today
        {done >= target && done > 0 ? ' · done for today' : ''}
      </p>
      <span className="train-day-bar" aria-hidden="true">
        <span style={{ width: `${(done / target) * 100}%` }} />
      </span>
    </div>
  )
}

function Progress({ stats }: { stats: ReturnType<typeof summarize> }) {
  return (
    <section className="train-progress" aria-label="Your progress">
      <div className="tiles train-tiles">
        <div className="tile">
          <span className="tile-label">Puzzles</span>
          <span className="tile-num">{stats.total}</span>
        </div>
        <div className="tile">
          <span className="tile-label">New</span>
          <span className="tile-num">{stats.fresh}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Completed</span>
          <span className="tile-num">{stats.total - stats.fresh}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Solved first try</span>
          <span className="tile-num">
            {stats.attempts > 0 ? `${Math.round((stats.solved / stats.attempts) * 100)}%` : '–'}
          </span>
        </div>
      </div>
      <table className="train-phases">
        <caption>By phase of the game</caption>
        <thead>
          <tr>
            <th scope="col">Phase</th>
            <th scope="col">Puzzles</th>
            <th scope="col">Solved</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(PHASE_NAMES) as Phase[]).map((p) => {
            const s = stats.byPhase[p]
            return (
              <tr key={p}>
                <th scope="row">{PHASE_NAMES[p]}</th>
                <td>{s.total}</td>
                <td>{s.attempts > 0 ? `${Math.round((s.solved / s.attempts) * 100)}%` : '–'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

type Status = 'asking' | 'wrong' | 'solved' | 'shown'

const TW = 700
const TH = 220

/** Where in the player's game the puzzle sits: the game's win chance, with the moment of the mistake marked. */
function PuzzleTrace({ gameId, moveIndex, held }: { gameId: string; moveIndex: number; held: number }) {
  const stored = useAsync(`puzzle-trace|${gameId}`, async () => (await getReviewService()).stored(gameId))
  const series = stored.value?.review.winSeries
  if (!series || series.length < 2) return null
  const last = series.length - 1
  const x = (i: number) => (i / last) * TW
  const y = (v: number) => TH - (v / 100) * TH
  const line = series.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const at = Math.min(moveIndex, last)
  const move = Math.floor(moveIndex / 2) + 1
  return (
    <div className="puzzle-trace">
      <div
        className="puzzle-trace-plot"
        role="img"
        aria-label={`Win chance across your game. The puzzle is at move ${move}, where you held ${Math.round(held)}%.`}
      >
        <svg viewBox={`0 0 ${TW} ${TH}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={`${line}L${TW},${TH}L0,${TH}Z`} className="trace-white" />
          <line
            x1="0"
            x2={TW}
            y1={TH / 2}
            y2={TH / 2}
            className="trace-mid"
            vectorEffect="non-scaling-stroke"
          />
          <path d={line} className="trace-line" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="puzzle-trace-cursor" style={{ left: `${(x(at) / TW) * 100}%` }} />
        <span className="puzzle-trace-tag" style={{ left: `${(x(at) / TW) * 100}%` }}>
          Move {move} · you held {Math.round(held)}%
        </span>
      </div>
    </div>
  )
}

function PuzzleEvalBar({
  win,
  evalLabel,
  orientation,
}: {
  win: number
  evalLabel: string
  orientation: 'white' | 'black'
}) {
  const score = Math.max(0, Math.min(100, win))
  const whiteOnBottom = orientation === 'white'
  const leadWhite = score >= 50
  const labelAtBottom = leadWhite === whiteOnBottom
  return (
    <div className="evalbar" role="img" aria-label={`Evaluation ${evalLabel}`}>
      <div className="evalbar-white" style={{ height: `${score}%`, [whiteOnBottom ? 'bottom' : 'top']: 0 }} />
      <span
        className={`evalbar-label ${leadWhite ? 'on-white' : 'on-black'}`}
        style={{ [labelAtBottom ? 'bottom' : 'top']: 4 }}
      >
        {evalLabel}
      </span>
    </div>
  )
}

/** One puzzle. Keyed by its id, so everything here starts over for the next one. */
function PuzzleCard({
  active,
  record,
  onAnswered,
  onNext,
  nextLabel = 'Next puzzle',
}: {
  active: boolean
  record: PuzzleRecord
  onAnswered: (record: PuzzleRecord, correct: boolean) => Promise<void>
  onNext: () => void
  nextLabel?: string
}) {
  const puzzle = record.puzzle!
  const contextSteps = useMemo(
    () => (puzzle.context ? replay(puzzle.context.fen, [puzzle.context.uci]) : []),
    [puzzle.context],
  )
  const contextMove = contextSteps[0] ?? null
  const sq = BOARDS[usePrefs().board]
  const [status, setStatus] = useState<Status>('asking')
  const [contextMovePlayed, setContextMovePlayed] = useState(!contextMove)
  const [contextReady, setContextReady] = useState(!contextMove)
  const [wrongMove, setWrongMove] = useState<string | null>(null)
  const [wrongPreview, setWrongPreview] = useState<{ uci: string; fen: string } | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [hoveredSquare, setHoveredSquare] = useState<string | null>(null)
  const [linePly, setLinePly] = useState(0)
  const [linePreview, setLinePreview] = useState(false)
  const [continuation, setContinuation] = useState<Exploration | null>(null)
  const [showBest, setShowBest] = useState(true)
  const [marked, setMarked] = useState<{ fen: string; squares: string[] } | null>(null)
  const [text, setText] = useState('')
  const [unclear, setUnclear] = useState(false)
  const [showHint, setShowHint] = useState(false)
  // Only the first answer counts towards progress; retries are practice.
  const recorded = useRef(false)
  const autoplayTimers = useRef<number[]>([])
  const wrongPreviewTimer = useRef<number | null>(null)

  const done = status === 'solved' || status === 'shown'
  const lineSteps = useMemo(() => replay(puzzle.fen, puzzle.line), [puzzle])
  useEffect(() => {
    if (!contextMove || contextMovePlayed) return
    const timer = window.setTimeout(() => setContextMovePlayed(true), 650)
    return () => window.clearTimeout(timer)
  }, [contextMove, contextMovePlayed])
  useEffect(() => {
    if (!contextMove || !contextMovePlayed || contextReady) return
    const timer = window.setTimeout(() => setContextReady(true), 200)
    return () => window.clearTimeout(timer)
  }, [contextMove, contextMovePlayed, contextReady])
  const lineFinished = status === 'solved' && linePly >= lineSteps.length
  const after = lineSteps[0]?.after ?? puzzle.fen
  const lineFen = lineSteps[Math.max(0, linePly - 1)]?.after ?? after
  const askingFen = contextMove && !contextMovePlayed ? contextMove.before : puzzle.fen
  const fen = continuation ? fenOf(continuation) : (wrongPreview?.fen ?? (done ? lineFen : askingFen))
  const positionCheck = checkStatus(fen)
  const color = COLOR_NAMES[puzzle.color]
  const sideToMove = fen.split(' ')[1] === 'w' ? 'w' : 'b'
  const turn = sideToMove === 'w' ? 'White' : 'Black'
  const awaitingUserLineMove =
    status === 'solved' && !continuation && !lineFinished && sideToMove === puzzle.color
  const canInteract =
    contextReady &&
    wrongPreview === null &&
    (!done || continuation !== null || lineFinished || awaitingUserLineMove)
  const dots = canInteract && picked ? targets(fen, picked) : []
  const line = useMemo(() => lineMoves(puzzle.fen, puzzle.line), [puzzle])

  useEffect(
    () => () => {
      autoplayTimers.current.forEach((timer) => window.clearTimeout(timer))
      if (wrongPreviewTimer.current !== null) window.clearTimeout(wrongPreviewTimer.current)
    },
    [],
  )

  const clearAutoplay = () => {
    autoplayTimers.current.forEach((timer) => window.clearTimeout(timer))
    autoplayTimers.current = []
  }

  const clearWrongPreview = () => {
    if (wrongPreviewTimer.current !== null) window.clearTimeout(wrongPreviewTimer.current)
    wrongPreviewTimer.current = null
    setWrongPreview(null)
  }

  const scheduleOpponentMove = (nextPly: number) => {
    const timer = window.setTimeout(() => {
      autoplayTimers.current = autoplayTimers.current.filter((pending) => pending !== timer)
      setLinePly(nextPly)
    }, 900)
    autoplayTimers.current.push(timer)
  }

  const submit = (uci: string) => {
    if (done || !contextReady) return
    clearWrongPreview()
    clearAutoplay()
    setPicked(null)
    setHoveredSquare(null)
    setUnclear(false)
    const correct = uci === puzzle.solution
    if (!recorded.current) {
      recorded.current = true
      void onAnswered(record, correct)
    }
    if (correct) {
      setStatus('solved')
      setWrongMove(null)
      setContinuation(null)
      setLinePly(1)
      setLinePreview(false)
      if (lineSteps.length > 1) scheduleOpponentMove(2)
    } else {
      setStatus('wrong')
      setWrongMove(uci)
      const preview = play(explore(puzzle.fen), uci.slice(0, 2), uci.slice(2, 4), uci[4])
      if (!preview) throw new Error(`Cannot show invalid puzzle move ${uci}.`)
      setWrongPreview({ uci, fen: fenOf(preview) })
      wrongPreviewTimer.current = window.setTimeout(() => {
        wrongPreviewTimer.current = null
        setWrongPreview(null)
      }, 700)
    }
  }
  const tryMove = (from: string, to: string): boolean => {
    if (continuation) {
      const next = play(continuation, from, to)
      if (!next) return false
      setContinuation(next)
      setPicked(null)
      setHoveredSquare(null)
      return true
    }
    if (status === 'solved') {
      if (!lineFinished) {
        if (!awaitingUserLineMove) return false
        const next = play(explore(fen), from, to)
        if (!next) return false
        const move = next.moves[next.at - 1]
        if (move !== puzzle.line[linePly]) return false
        clearAutoplay()
        setPicked(null)
        setHoveredSquare(null)
        setLinePly(linePly + 1)
        setLinePreview(false)
        if (linePly + 1 < lineSteps.length) scheduleOpponentMove(linePly + 2)
        return true
      }
      const next = play(explore(fen), from, to)
      if (!next) return false
      setContinuation(next)
      setPicked(null)
      setHoveredSquare(null)
      return true
    }
    if (done) return false
    const uci = [from + to, from + to + 'q'].find((m) => moveFromText(puzzle.fen, m) === m)
    if (!uci) return false
    submit(uci)
    return true
  }
  const reveal = () => {
    if (!contextReady) return
    clearWrongPreview()
    if (!recorded.current) {
      recorded.current = true
      void onAnswered(record, false)
    }
    setLinePly(1)
    setLinePreview(false)
    setStatus('shown')
  }
  const retry = () => {
    clearWrongPreview()
    clearAutoplay()
    setStatus('asking')
    setContextMovePlayed(!contextMove)
    setContextReady(!contextMove)
    setWrongMove(null)
    setPicked(null)
    setHoveredSquare(null)
    setLinePly(0)
    setLinePreview(false)
    setContinuation(null)
    setMarked(null)
    setText('')
    setUnclear(false)
    setShowHint(false)
  }
  const gotoLineMove = (index: number) => {
    clearAutoplay()
    setContinuation(null)
    setPicked(null)
    setHoveredSquare(null)
    setLinePly(index + 1)
    setLinePreview(true)
  }

  const nextLineMove = done && !continuation ? puzzle.line[linePly] : undefined
  const nextExplorationMove =
    continuation && continuation.at > 0 ? continuation.moves[continuation.at] : undefined
  const currentLineIndex = continuation ? -1 : done ? linePly - 1 : -1
  const lastMove = continuation
    ? continuation.moves[continuation.at - 1]
    : wrongPreview
      ? wrongPreview.uci
      : done
        ? puzzle.line[linePly - 1]
        : contextMovePlayed
          ? contextMove?.uci
          : undefined
  const lastSquares = lastMove ? [lastMove.slice(0, 2), lastMove.slice(2, 4)] : []
  const when = record.date ? ` on ${record.date}` : ''
  const whiteWin = puzzle.color === 'w' ? puzzle.bestWin : 100 - puzzle.bestWin
  const { live, last, thinking, error } = useLiveEval(status === 'solved' || continuation ? fen : null)
  const liveEval = live ?? last
  const evalWin = liveEval ? winPercent(liveEval.eval.cp) : whiteWin
  const evalLabel = thinking && !liveEval ? '…' : liveEval ? evalText(liveEval.eval) : '…'
  const evalError =
    error == null
      ? null
      : error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : 'Unknown engine error'
  const bestMove = continuation && showBest ? live?.line[0] : undefined
  const nextMove = nextExplorationMove ?? nextLineMove
  const engineLines = sortEngineLines(
    liveEval?.lines ?? (liveEval ? [{ eval: liveEval.eval, pv: liveEval.line }] : []),
    fen.split(' ')[1] === 'b' ? 'b' : 'w',
  )
  const arrows = [
    ...(nextMove
      ? [{ startSquare: nextMove.slice(0, 2), endSquare: nextMove.slice(2, 4), color: ARROW }]
      : []),
    ...(continuation && showBest && bestMove !== nextExplorationMove
      ? engineArrows(engineLines, fen.split(' ')[1] === 'b' ? 'b' : 'w', BEST_ARROW)
      : []),
  ]
  const engineLine = useMemo(() => (live ? lineMoves(fen, live.line.slice(0, 8)) : []), [fen, live])
  const explorationLine = useMemo(
    () => (continuation ? lineMoves(continuation.root, continuation.moves) : []),
    [continuation],
  )

  const backToPuzzle = () => {
    setContinuation(null)
    setPicked(null)
    setHoveredSquare(null)
    setLinePreview(false)
  }
  const analyzePuzzle = () => {
    clearAutoplay()
    setContinuation(explore(puzzle.fen, puzzle.line))
    setPicked(null)
    setHoveredSquare(null)
    setLinePreview(false)
  }
  const chooseEngineMove = (index: number) => {
    if (!continuation || !live) return
    const prefix = continuation.moves.slice(0, continuation.at)
    const engineMoves = live.line.slice(0, index + 1)
    setContinuation(
      explore(continuation.root, [...prefix, ...engineMoves], prefix.length + engineMoves.length),
    )
  }
  const chooseExplorationMove = (index: number) => {
    if (continuation) setContinuation(stepTo(continuation, index + 1))
  }
  const stepExploration = (at: number) => {
    setContinuation((current) => (current ? stepTo(current, at) : current))
  }
  useEffect(() => {
    if (!continuation) return
    const step = (move: (current: Exploration) => Exploration) =>
      setContinuation((current) => (current ? move(current) : current))
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement
      if (
        (target instanceof HTMLInputElement && target.type !== 'checkbox') ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      )
        return
      const actions: Record<string, () => void> = {
        ArrowLeft: () => step((current) => stepTo(current, current.at - 1)),
        ArrowRight: () => step((current) => stepTo(current, current.at + 1)),
        Home: () => step((current) => stepTo(current, 0)),
        End: () => step((current) => stepTo(current, current.moves.length)),
        Escape: () => {
          setContinuation(null)
          setPicked(null)
          setHoveredSquare(null)
          setLinePreview(false)
        },
        b: () => setShowBest((visible) => !visible),
      }
      const run = actions[event.key]
      if (run) {
        event.preventDefault()
        run()
      }
    }
    addEventListener('keydown', onKeyDown)
    return () => removeEventListener('keydown', onKeyDown)
  }, [continuation])

  return (
    <div className="stage train-stage">
      <section className="boardcol" aria-label="Puzzle board">
        {(status === 'solved' || continuation) && (
          <div className="engine-lines" aria-label="Engine lines">
            {engineLines.slice(0, 2).map((line) => (
              <div className="engine-line" key={line.pv.join(' ')}>
                <span className={`engine-line-score ${line.eval.cp >= 0 ? 'white' : 'black'}`}>
                  {evalText(line.eval)}
                </span>
                <span className="engine-line-pv">
                  {lineMoves(fen, line.pv.slice(0, 8))
                    .map((move) => move.text)
                    .join(' ')}
                </span>
              </div>
            ))}
          </div>
        )}
        <div
          className={`board-row train-board-row${status === 'solved' || continuation ? ' has-evaluation' : ''}`}
        >
          {(status === 'solved' || continuation) && (
            <PuzzleEvalBar
              win={evalWin}
              evalLabel={evalLabel}
              orientation={puzzle.color === 'w' ? 'white' : 'black'}
            />
          )}
          <div className="board" role="group" aria-label={`Board, ${turn} to move`}>
            <div>
              <VisibleChessboard
                active={active}
                options={{
                  position: fen,
                  boardOrientation: puzzle.color === 'w' ? 'white' : 'black',
                  pieces: NAMED_PIECES,
                  allowDragging: canInteract,
                  dropSquareStyle: { boxShadow: 'none' },
                  onPieceDrag: ({ piece, square }) => {
                    const mine = square !== null && piece.pieceType[0] === fen.split(' ')[1]
                    setPicked(mine ? square : null)
                  },
                  onPieceDragCancel: () => {
                    setPicked(null)
                    setHoveredSquare(null)
                  },
                  onPieceDrop: ({ sourceSquare, targetSquare }) => {
                    const valid = targetSquare !== null && tryMove(sourceSquare, targetSquare)
                    setPicked(targetSquare === sourceSquare ? sourceSquare : null)
                    setHoveredSquare(null)
                    return valid
                  },
                  onMouseOverSquare: ({ square }) => setHoveredSquare(square),
                  onMouseOutSquare: ({ square }) => {
                    setHoveredSquare((current) => (current === square ? null : current))
                  },
                  onSquareMouseDown: ({ piece, square }, event) => {
                    if (!canInteract || event.button !== 0) return
                    const mine = piece && piece.pieceType[0] === fen.split(' ')[1]
                    if (mine) setPicked(square)
                  },
                  onSquareClick: ({ piece, square }) => {
                    if (!canInteract) return
                    if (picked && dots.includes(square) && tryMove(picked, square)) return
                    const mine = piece && piece.pieceType[0] === fen.split(' ')[1]
                    if (mine && square !== picked) setPicked(square)
                    else if (!mine) setPicked(null)
                  },
                  onSquareRightClick: ({ square }) => {
                    if (!canInteract) return
                    setMarked((current) => {
                      const squares = current?.fen === fen ? current.squares : []
                      return {
                        fen,
                        squares: squares.includes(square)
                          ? squares.filter((s) => s !== square)
                          : [...squares, square],
                      }
                    })
                  },
                  allowDrawingArrows: canInteract,
                  clearArrowsOnClick: true,
                  clearArrowsOnPositionChange: true,
                  animationDurationInMs: reducedMotion() ? 0 : 160,
                  lightSquareStyle: { backgroundColor: sq.light },
                  darkSquareStyle: { backgroundColor: sq.dark },
                  arrows,
                  squareRenderer: ({ piece, square, children }) => {
                    const hl = lastSquares.includes(square) || square === picked
                    const hint = showHint && !done && !wrongPreview && square === puzzle.solution.slice(0, 2)
                    const mark = marked?.fen === fen && marked.squares.includes(square)
                    const target = dots.includes(square)
                    const capture = target && piece !== null && piece.pieceType[0] !== sideToMove
                    const targetHovered = target && hoveredSquare === square
                    const wrongDestination = wrongPreview?.uci.slice(2, 4) === square
                    const kingCheck =
                      piece?.pieceType[1] === 'K' && piece.pieceType[0] === sideToMove ? positionCheck : null
                    return (
                      <div
                        data-mark={mark || undefined}
                        data-king-check={kingCheck ?? undefined}
                        style={{
                          width: '100%',
                          height: '100%',
                          position: 'relative',
                          backgroundColor: mark
                            ? SQUARE_MARK_COLOR
                            : targetHovered
                              ? LEGAL_MOVE_HOVER_COLOR
                              : hl
                                ? isLight(square)
                                  ? sq.hlLight
                                  : sq.hlDark
                                : undefined,
                          boxShadow: hint ? `inset 0 0 0 4px ${BEST_ARROW}` : undefined,
                        }}
                        onMouseEnter={() => setHoveredSquare(square)}
                        onMouseLeave={() =>
                          setHoveredSquare((current) => (current === square ? null : current))
                        }
                      >
                        {children}
                        {target && <LegalMoveMarker capture={capture} hovered={targetHovered} />}
                        {wrongDestination && (
                          <span className="wrong-move-marker" role="img" aria-label="Incorrect move">
                            ×
                          </span>
                        )}
                        {kingCheck === 'mate' && (
                          <span className="checkmate-marker" role="img" aria-label="Checkmate">
                            #
                          </span>
                        )}
                      </div>
                    )
                  },
                }}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="train-panel" aria-label="Puzzle">
        <p className="train-kicker">
          {PHASE_NAMES[puzzle.phase]} · from your game against {record.opponent}
          {when}
        </p>
        <h2>
          {done
            ? status === 'solved'
              ? 'Correct'
              : 'The best move'
            : !contextReady && contextMove
              ? `Opponent's last move: ${contextMove.san}`
              : `${color} to move. Find the best move.`}
        </h2>

        <PuzzleTrace gameId={record.gameId} moveIndex={puzzle.moveIndex} held={puzzle.winBefore} />
        {status === 'solved' && evalError && (
          <p role="status" className="train-error">
            Stockfish evaluation failed: {evalError}
          </p>
        )}

        <div role="status" className="train-feedback">
          {status === 'asking' && !contextReady && contextMove ? (
            <p className="muted">Watch the opponent play {contextMove.san}.</p>
          ) : status === 'asking' ? (
            <p className="muted">Drag a piece, or type your move below.</p>
          ) : null}
          {status === 'wrong' && (
            <p>
              {wrongMove === puzzle.playedUci
                ? 'That is the move you played in the game, and it was the mistake.'
                : 'That is not the best move.'}{' '}
              Try again, or show the answer.
            </p>
          )}
          {done && (
            <p>
              <strong>{puzzle.solutionSan}</strong> was the move. In the game you played{' '}
              <strong>{puzzle.playedSan}</strong> and gave up {puzzle.loss.toFixed(0)} points of win chance.
            </p>
          )}
          {unclear && (
            <p className="train-error">That is not a legal move here. Write it like Nxd5 or e2e4.</p>
          )}
          {showHint && !done && <p>Hint: move the piece on {puzzle.solution.slice(0, 2)}.</p>}
        </div>

        {!done && (
          <form
            className="train-input"
            onSubmit={(e) => {
              e.preventDefault()
              const uci = moveFromText(puzzle.fen, text)
              if (!uci) return setUnclear(true)
              setText('')
              submit(uci)
            }}
          >
            <label>
              Your move
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={!contextReady}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="Nxd5"
              />
            </label>
            <button type="submit" className="secondary" disabled={!contextReady}>
              Check
            </button>
          </form>
        )}

        {done && (
          <>
            <p className="train-line">
              <span className="muted">Best line: </span>
              <span className="chips" role="list" aria-label="Best line moves">
                {line.map((m) => (
                  <span role="listitem" key={m.index}>
                    <button
                      type="button"
                      className="chip"
                      aria-current={m.index === currentLineIndex}
                      onClick={() => gotoLineMove(m.index)}
                    >
                      {m.text}
                    </button>
                  </span>
                ))}
              </span>
            </p>
            {awaitingUserLineMove && (
              <p className="muted">
                Your turn: play the next move in the best line; the opponent will reply.
              </p>
            )}
            {linePreview && !lineFinished && !awaitingUserLineMove && (
              <p className="muted">Select the next move in the best line to continue.</p>
            )}
            {lineFinished && status === 'solved' && !continuation && (
              <p className="muted">Best line played. You can keep playing from here.</p>
            )}
            {!continuation && (
              <div className="train-actions">
                <button className="secondary" onClick={analyzePuzzle}>
                  Analyze puzzle
                </button>
              </div>
            )}
            {continuation && (
              <div className="comment train-live" aria-live="polite">
                <h2>Exploring</h2>
                <p className="muted">
                  Try moves on the board. They are not part of the puzzle and are not saved. Use the arrow
                  keys to step through moves, Home/End to jump, B to toggle the best move, or Esc to return.
                </p>
                <label className="best-toggle">
                  <input
                    type="checkbox"
                    aria-label="Show best move"
                    checked={showBest}
                    onChange={(event) => setShowBest(event.currentTarget.checked)}
                  />
                  <span>Show best move</span>
                  <kbd aria-hidden="true">B</kbd>
                </label>
                <div className="navgroup" role="group" aria-label="Move through analysis">
                  <IconButton
                    label="Start"
                    onClick={() => stepExploration(0)}
                    disabled={continuation.at === 0}
                    d="M6 5v14M18 5l-8 7 8 7z"
                  />
                  <IconButton
                    label="Previous move"
                    onClick={() => stepExploration(continuation.at - 1)}
                    disabled={continuation.at === 0}
                    repeat
                    d="M15 5l-8 7 8 7z"
                  />
                  <IconButton
                    label="Next move"
                    onClick={() => stepExploration(continuation.at + 1)}
                    disabled={continuation.at === continuation.moves.length}
                    repeat
                    d="M9 5l8 7-8 7z"
                  />
                  <IconButton
                    label="End"
                    onClick={() => stepExploration(continuation.moves.length)}
                    disabled={continuation.at === continuation.moves.length}
                    d="M18 5v14M6 5l8 7-8 7z"
                  />
                </div>
                <p className="nums explore-eval">
                  <b>{thinking || !live ? 'Thinking…' : evalText(live.eval)}</b>
                  {live && !thinking && live.depth > 0 && <span className="muted"> depth {live.depth}</span>}
                </p>
                {live && !thinking && engineLine.length > 0 && (
                  <div className="bestline">
                    <span className="muted">Engine</span>
                    <span className="chips" role="list" aria-label="Engine line">
                      {engineLine.map((m) => (
                        <span role="listitem" key={m.index}>
                          <button type="button" className="chip" onClick={() => chooseEngineMove(m.index)}>
                            {m.text}
                          </button>
                        </span>
                      ))}
                    </span>
                  </div>
                )}
                <div className="bestline">
                  <span className="muted">Moves</span>
                  {explorationLine.length > 0 ? (
                    <span className="chips" role="list" aria-label="Analysis moves">
                      {explorationLine.map((m) => (
                        <span role="listitem" key={m.index}>
                          <button
                            type="button"
                            className="chip"
                            aria-current={m.index === continuation.at - 1}
                            onClick={() => chooseExplorationMove(m.index)}
                          >
                            {m.text}
                          </button>
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="muted">none yet</span>
                  )}
                </div>
                <button className="secondary" onClick={backToPuzzle}>
                  Back to puzzle
                </button>
              </div>
            )}
            <div className="train-actions">
              <button className="primary" onClick={onNext}>
                {nextLabel}
              </button>
              <a
                className="secondary"
                href={`/review/${record.gameId}?u=${encodeURIComponent(record.player)}`}
              >
                Open the game
              </a>
            </div>
            <div className="train-actions">
              <button className="ghost" onClick={retry}>
                Retry puzzle
              </button>
            </div>
          </>
        )}
        {!done && (
          <div className="train-actions">
            <button
              className="ghost"
              onClick={() => setShowHint((visible) => !visible)}
              disabled={!contextReady || wrongPreview !== null}
              aria-pressed={showHint}
            >
              {showHint ? 'Hide hint' : 'Show hint'}
            </button>
            <button
              className={status === 'wrong' ? 'secondary' : 'ghost'}
              onClick={reveal}
              disabled={!contextReady}
            >
              Show the answer
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
