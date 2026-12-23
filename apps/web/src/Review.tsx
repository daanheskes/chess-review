import {
  coachLine,
  checkStatus,
  explainReviewMove,
  formatClock,
  formatSpent,
  headerElo,
  timeReport,
  moveName,
  playedLikeRating,
  PRESETS,
  winPercent,
  type Counts,
  type Explanation,
  type Label,
  type MoveReview as Move,
  type Phase,
  type PresetName,
  type Review,
  type Side,
} from '@chessreview/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { openReview, reviewHash, type ReviewShare } from './App'
import { EvalGraph } from './EvalGraph'
import { EvalBar } from './EvalBar'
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
import { ExplorePanel, MoveChips } from './ExplorePanel'
import { cancelReview, downloadReview, useAsync, useLiveEval, useReviewState } from './hooks'
import { LEGAL_MOVE_HOVER_COLOR, LegalMoveMarker, SQUARE_MARK_COLOR } from './LegalMoveMarker'
import { TimeChart } from './TimeChart'
import { ERRORS, META, ORDER, evalText, isKeyMoment } from './labels'
import { BOARDS, usePrefs } from './prefs'
import { NAMED_PIECES, isLight, reducedMotion, VisibleChessboard } from './pieces'
import { AppHeader } from './AppHeader'
import { IconButton } from './icons'
import { overlayFor } from './tactics'
import { describePosition } from './describe'
import { formatRemaining } from './services/eta'
import { engineIdFor, fetchSharedGame, getReviewService } from './services'
import { compareDepth, presetFor, shouldRefreshBestLine } from './services/review-depth'

const MOVE_LIST_BADGES: ReadonlySet<Label> = new Set([
  'Brilliant',
  'Great',
  'Inaccuracy',
  'Mistake',
  'Miss',
  'Blunder',
])

export function ReviewPage({
  id,
  me,
  share,
  initialPly = 0,
}: {
  id: string
  me: string | null
  share: ReviewShare | null
  initialPly?: number
}) {
  const state = useReviewState(id)
  const { engine } = usePrefs()
  const recoveryKey =
    state?.status === 'missing' && share
      ? `${id}|${share.platform}|${share.game}|${share.month ?? ''}|${share.depth}|${engine}`
      : null
  const recovery = useAsync(recoveryKey, async () => {
    if (!share) throw new Error('This shared game link is incomplete.')
    const pgn = await fetchSharedGame(share.platform, share.game, me ?? '', share.month ?? null)
    return (await getReviewService()).start(pgn, share.depth, engineIdFor(engine))
  })
  useEffect(() => {
    if (recoveryKey && !recovery.loading && recovery.value && recovery.value !== id)
      history.replaceState(null, '', reviewHash(recovery.value, me, share, initialPly))
  }, [recoveryKey, recovery.loading, recovery.value, id, me, share, initialPly])

  if (state?.status === 'done')
    return (
      <ReviewView
        key={`${id}:${initialPly}`}
        id={id}
        review={state.review}
        me={me}
        share={share}
        initialPly={initialPly}
      />
    )

  return (
    <>
      <AppHeader active="games" />
      <main className="page narrow">
        {state?.status === 'error' || (state?.status === 'missing' && !recoveryKey) || recovery.error ? (
          <>
            <p className="error" role="alert">
              {recovery.error instanceof Error
                ? recovery.error.message
                : state?.status === 'error'
                  ? state.message
                  : 'This review isn’t on this device. Reviews are stored in your browser, so open the game from your list again.'}
            </p>
            <a href="/">Back to your games</a>
          </>
        ) : (
          <div className="progress" role="status">
            <h1>{state?.status === 'missing' && recoveryKey ? 'Finding game' : 'Analysing'}</h1>
            <p className="muted">
              {state?.status === 'missing' && recoveryKey
                ? 'Loading the game from its public source and starting the review.'
                : state?.status !== 'running' || state.total === 0
                  ? 'Starting the engine.'
                  : `${state.etaMs === null ? 'Estimating the time left' : formatRemaining(state.etaMs)}. Step ${state.done} of ${state.total}; the engine runs on your device, so speed depends on it.`}
            </p>
            <div className="bar">
              <div
                style={{
                  width: `${state?.status === 'running' && state.total ? (state.done / state.total) * 100 : 3}%`,
                }}
              />
            </div>
            <p>
              <button
                className="ghost"
                onClick={() => {
                  void cancelReview(id)
                  history.pushState(null, '', '/')
                  dispatchEvent(new PopStateEvent('popstate'))
                }}
              >
                Cancel
              </button>
            </p>
          </div>
        )}
      </main>
    </>
  )
}

export function ReviewView({
  id,
  review,
  me,
  share = null,
  initialPly = 0,
  embedded = false,
  active = true,
}: {
  id: string
  review: Review
  me: string | null
  share?: ReviewShare | null
  initialPly?: number
  embedded?: boolean
  active?: boolean
}) {
  const mySide: Side | null = !me
    ? null
    : review.white.toLowerCase() === me.toLowerCase()
      ? 'white'
      : review.black.toLowerCase() === me.toLowerCase()
        ? 'black'
        : null

  const [ply, setPly] = useState(() => Math.min(Math.max(initialPly, 0), Math.max(0, review.fens.length - 1)))
  const [flipped, setFlipped] = useState(mySide === 'black')
  const [showBest, setShowBest] = useState(true)
  const [showBestAlternative, setShowBestAlternative] = useState(false)
  const [tab, setTab] = useState<'moves' | 'report'>('moves')
  const [shareMessage, setShareMessage] = useState('')
  const [pgnMessage, setPgnMessage] = useState('')
  const [upgradeError, setUpgradeError] = useState('')
  const [upgrading, setUpgrading] = useState(false)
  // Moves the user is trying out on the board: never stored, never part of the review.
  const [exploring, setExploring] = useState<Exploration | null>(null)
  // A piece picked up by clicking, waiting for a click on where it goes.
  const [picked, setPicked] = useState<string | null>(null)
  const [hoveredSquare, setHoveredSquare] = useState<string | null>(null)
  const [marked, setMarked] = useState<{ fen: string; squares: string[] } | null>(null)
  const [intro, setIntro] = useState(!embedded && initialPly === 0)
  const prefs = usePrefs()
  const sq = BOARDS[prefs.board]
  const orientation = flipped ? 'black' : 'white'
  const n = review.fens.length - 1

  const goto = (p: number) => {
    setIntro(false)
    setPly(Math.max(0, Math.min(n, p)))
    setShowBestAlternative(false)
    setExploring(null)
    setPicked(null)
    setHoveredSquare(null)
    setTab('moves')
  }
  const startExploring = (x: Exploration) => {
    setIntro(false)
    setExploring(x)
    setShowBestAlternative(false)
    setPicked(null)
    setHoveredSquare(null)
    setTab('moves')
  }

  const move: Move | null = ply > 0 ? (review.moves[ply - 1] ?? null) : null
  const currentBest = review.lines[ply]?.[0]
  const canShowBestAlternative = !!move?.bestUci && move.bestUci !== move.uci
  const canShowBest = !!exploring || !!currentBest || canShowBestAlternative
  const bestShown = !exploring && showBest && showBestAlternative && canShowBestAlternative
  const setBestVisible = (visible: boolean) => {
    setShowBest(visible)
    setShowBestAlternative(visible && !exploring && !currentBest && canShowBestAlternative)
  }
  const toggleBest = () => {
    if (canShowBest) setBestVisible(!showBest)
  }
  const toggleBestAlternative = () => {
    if (!canShowBestAlternative) return
    const visible = !bestShown
    setShowBest(visible)
    setShowBestAlternative(visible)
  }
  const exploreFen = exploring ? fenOf(exploring) : null
  const fen = exploreFen ?? (bestShown ? review.fens[ply - 1]! : review.fens[ply]!)
  const reviewPosition = (at: number) => ({
    fen: review.fens[0]!,
    moves: review.moves.slice(0, at).map((m) => m.uci),
  })
  const exploringPosition = exploring
    ? { fen: exploring.root, moves: exploring.moves.slice(0, exploring.at) }
    : null
  const positionLines = useLiveEval(
    fen,
    exploringPosition ?? (bestShown ? reviewPosition(ply - 1) : reviewPosition(ply)),
    200,
  )
  const positionCheck = checkStatus(fen)
  const { live, last, thinking } = useLiveEval(exploreFen, exploringPosition ?? undefined, 200)
  const savedLine = ply > 0 ? (review.lines[ply - 1] ?? []) : []
  const needsLine = shouldRefreshBestLine(
    active,
    !!exploring,
    showBestAlternative,
    !!move && !!move.bestUci && move.bestUci !== move.uci,
    savedLine.length,
  )
  const refreshedLine = useLiveEval(
    needsLine ? review.fens[ply - 1]! : null,
    needsLine ? reviewPosition(ply - 1) : undefined,
    200,
  )
  const liveLine = !refreshedLine.error && refreshedLine.live?.line.length ? refreshedLine.live.line : null
  const bestLine =
    needsLine && liveLine ? liveLine : savedLine.length ? savedLine : move?.bestUci ? [move.bestUci] : []

  const tactic = useMemo(() => (ply > 0 ? explainReviewMove(review, ply - 1) : null), [review, ply])
  const overlay = overlayFor(tactic, fen)

  // The step buttons walk the exploration while there is one, the game otherwise.
  const at = exploring ? exploring.at : ply
  const end = exploring ? exploring.moves.length : n
  const walk = (p: number) => (exploring ? setExploring(stepTo(exploring, p)) : goto(p))

  /** Plays a move on the board, starting an exploration from the shown position if none is running. */
  const tryMove = (from: string, to: string): boolean => {
    const next = play(exploring ?? explore(fen), from, to)
    if (next) startExploring(next)
    return next !== null
  }

  const keyPlies = useMemo(() => review.moves.filter((m) => isKeyMoment(m.label)).map((m) => m.ply), [review])
  const prevKey = [...keyPlies].reverse().find((p) => p < ply)
  const nextKey = keyPlies.find((p) => p > ply)

  useEffect(() => {
    if (!embedded) document.title = `${review.white} vs ${review.black} · chessreview`
  }, [embedded, review])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement
      if (
        (t instanceof HTMLInputElement && t.type !== 'checkbox') ||
        t.tagName === 'TEXTAREA' ||
        t.tagName === 'SELECT'
      )
        return
      const keys: Record<string, () => void> = exploring
        ? {
            ArrowLeft: () => setExploring(stepTo(exploring, exploring.at - 1)),
            ArrowRight: () => setExploring(stepTo(exploring, exploring.at + 1)),
            Home: () => setExploring(stepTo(exploring, 0)),
            End: () => setExploring(stepTo(exploring, exploring.moves.length)),
            Escape: () => setExploring(null),
            f: () => setFlipped((v) => !v),
            b: toggleBest,
          }
        : {
            ArrowLeft: () => goto(ply - 1),
            ArrowRight: () => goto(ply + 1),
            Home: () => goto(0),
            End: () => goto(n),
            f: () => setFlipped((v) => !v),
            b: toggleBest,
          }
      const run = keys[e.key]
      if (run) {
        e.preventDefault()
        run()
      }
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  })

  const moveArrows =
    bestShown && move
      ? [
          {
            startSquare: move.uci.slice(0, 2),
            endSquare: move.uci.slice(2, 4),
            color: 'rgba(200,64,60,0.75)',
          },
          ...(refreshedLine.live
            ? engineArrows(
                sortEngineLines(
                  refreshedLine.live.lines ?? [
                    { eval: refreshedLine.live.eval, pv: refreshedLine.live.line },
                  ],
                  fen.split(' ')[1] === 'b' ? 'b' : 'w',
                ),
                fen.split(' ')[1] === 'b' ? 'b' : 'w',
              )
            : [
                {
                  startSquare: move.bestUci.slice(0, 2),
                  endSquare: move.bestUci.slice(2, 4),
                  color: '#2E8B62',
                },
              ]),
        ]
      : showBest && !exploring && currentBest
        ? refreshedLine.live
          ? engineArrows(
              sortEngineLines(
                refreshedLine.live.lines ?? [{ eval: refreshedLine.live.eval, pv: refreshedLine.live.line }],
                fen.split(' ')[1] === 'b' ? 'b' : 'w',
              ),
              fen.split(' ')[1] === 'b' ? 'b' : 'w',
            )
          : [
              {
                startSquare: currentBest.slice(0, 2),
                endSquare: currentBest.slice(2, 4),
                color: '#2E8B62',
              },
            ]
        : []
  // While exploring, show the engine's choice.
  const exploreArrows: typeof moveArrows = []
  if (exploring) {
    if (showBest && live) {
      const lines = live.lines ?? [{ eval: live.eval, pv: live.line }]
      const turn = exploreFen?.split(' ')[1] === 'b' ? 'b' : 'w'
      exploreArrows.push(...engineArrows(sortEngineLines(lines, turn), turn))
    }
  }
  // The tactic's own arrow, unless it repeats one already drawn.
  const drawn = [...moveArrows, ...exploreArrows]
  const arrows = [
    ...drawn,
    ...overlay.arrows.filter(
      (a) => !drawn.some((m) => m.startSquare === a.startSquare && m.endSquare === a.endSquare),
    ),
  ]
  const ringColor = move ? META[move.label].color : 'transparent'

  const lastUci = exploring ? exploring.moves[exploring.at - 1] : bestShown ? undefined : move?.uci
  const lastSquares = lastUci ? [lastUci.slice(0, 2), lastUci.slice(2, 4)] : []
  const badge = move && !bestShown && !exploring ? move : null
  const dots = picked ? targets(fen, picked) : []

  const top: Side = orientation === 'white' ? 'black' : 'white'
  const bottom: Side = orientation === 'white' ? 'white' : 'black'
  const h = review.headers
  const rating = (s: Side) => (s === 'white' ? h.WhiteElo : h.BlackElo)
  const evalPly = bestShown ? ply - 1 : ply // the eval of whichever position is on the board
  // While exploring, the live eval; until it arrives, the bar holds the last one it had.
  const shownEval = exploring ? (live ?? last)?.eval : review.evals[evalPly]
  const win = shownEval ? winPercent(shownEval.cp) : (review.winSeries[evalPly] ?? 50)
  const evalLabel = exploring && thinking && !shownEval ? '…' : shownEval ? evalText(shownEval) : '…'
  const opening = [review.eco, review.opening].filter(Boolean).join(' ')
  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      setShareMessage('Link copied.')
    } catch {
      setShareMessage('Could not copy the link. Copy it from the address bar instead.')
    }
  }
  const copyPgn = async () => {
    try {
      const stored = await (await getReviewService()).stored(id)
      if (!stored) throw new Error('Review PGN is not available on this device.')
      await navigator.clipboard.writeText(stored.pgn)
      setPgnMessage('PGN copied.')
    } catch {
      setPgnMessage('Could not copy the PGN.')
    }
  }

  const turn = fen.split(' ')[1]
  // The clock after each player's latest move up to the position shown, when the PGN has clocks.
  const clockOf = (side: Side): number | null => {
    for (let i = Math.min(ply, review.moves.length) - 1; i >= 0; i--) {
      const m = review.moves[i]!
      if (m.color === (side === 'white' ? 'w' : 'b') && m.clockMs !== null) return m.clockMs
    }
    return null
  }
  const when = h.Date && !h.Date.includes('?') ? h.Date.replaceAll('.', '-') : ''
  const depthName = presetFor(review.settings)
  const upgradeOptions = (Object.keys(PRESETS) as PresetName[]).filter(
    (name) => compareDepth(PRESETS[name], review.settings) > 0,
  )
  const upgrade = async (preset: PresetName) => {
    setUpgradeError('')
    setUpgrading(true)
    try {
      const service = await getReviewService()
      const stored = await service.stored(id)
      if (!stored) throw new Error('Review PGN is not available on this device.')
      const next = await service.start(stored.pgn, preset, engineIdFor(prefs.engine))
      openReview(next, me, share ? { ...share, depth: preset } : null, ply)
    } catch (error) {
      setUpgradeError(error instanceof Error ? error.message : 'Could not upgrade this review.')
      setUpgrading(false)
    }
  }

  const ReviewContainer = embedded ? 'div' : 'main'

  return (
    <>
      {!embedded && <AppHeader active="games" />}
      <ReviewContainer className={embedded ? 'review embedded-review' : 'review page'}>
        <div className="title">
          <h1>
            {review.white} vs {review.black}
          </h1>
          <p className="muted">
            <span className="pill">{review.result.replace('-', '–')}</span>
            {[h.Termination, opening, when].filter(Boolean).join(', ')}
          </p>
          {!embedded && compareDepth(review.settings, PRESETS[prefs.preset]) < 0 && (
            <div>
              <p className="muted">
                Review done on{' '}
                {depthName
                  ? `${depthName[0]!.toUpperCase()}${depthName.slice(1)}`
                  : `depth ${review.settings.depth}`}{' '}
                depth. Upgrade to:
              </p>
              {upgradeOptions.map((option) => (
                <button
                  key={option}
                  className="ghost"
                  disabled={upgrading}
                  onClick={() => void upgrade(option)}
                >
                  {option[0]!.toUpperCase() + option.slice(1)}
                </button>
              ))}
              {upgradeError && (
                <p className="error" role="alert">
                  {upgradeError}
                </p>
              )}
            </div>
          )}
          {share && (
            <p>
              <button className="link" onClick={() => void copyShareLink()}>
                Copy share link
              </button>
              {shareMessage && (
                <span className="muted" role="status">
                  {' '}
                  {shareMessage}
                </span>
              )}
            </p>
          )}
        </div>

        <div className="stage">
          <section className="boardcol" aria-label="Board">
            <div className="boardwrap">
              <PlayerTag
                name={review[top]}
                rating={rating(top)}
                side={top}
                clock={clockOf(top)}
                active={turn === top[0]}
              />
              {(() => {
                const positionLive = exploring ? (live ?? last) : (positionLines.live ?? positionLines.last)
                const shownPly = bestShown ? ply - 1 : ply
                const savedEval = review.evals[shownPly]
                const savedPv = review.lines[shownPly]
                const lines = positionLive
                  ? sortEngineLines(
                      positionLive.lines ?? [{ eval: positionLive.eval, pv: positionLive.line }],
                      turn === 'b' ? 'b' : 'w',
                    ).slice(0, 2)
                  : savedEval && savedPv?.length
                    ? [{ eval: savedEval, pv: savedPv }]
                    : []
                return (
                  <div className="engine-lines" aria-label="Engine lines">
                    {lines.slice(0, 2).map((line) => (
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
                )
              })()}
              <div className="board-row">
                <EvalBar win={win} evalLabel={evalLabel} orientation={orientation} />
                {/* Screen readers get the position in words; the drawn board (which can be dragged on to
                explore) is hidden from them. Keyboard users step through the game with the move list. */}
                <div className="board" role="group" aria-label={`Board. ${describePosition(fen)}`}>
                  <div>
                    <VisibleChessboard
                      active={active}
                      options={{
                        position: fen,
                        boardOrientation: orientation,
                        pieces: NAMED_PIECES,
                        allowDragging: true,
                        dropSquareStyle: { boxShadow: 'none' },
                        onPieceDrag: ({ piece, square }) => {
                          const mine = square !== null && piece.pieceType[0] === turn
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
                          if (event.button !== 0) return
                          const mine = piece && piece.pieceType[0] === turn
                          if (mine) setPicked(square)
                        },
                        onSquareClick: ({ piece, square }) => {
                          if (picked && dots.includes(square) && tryMove(picked, square)) return
                          const mine = piece && piece.pieceType[0] === turn
                          if (mine && square !== picked) setPicked(square)
                          else if (!mine) setPicked(null)
                        },
                        onSquareRightClick: ({ square }) => {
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
                        allowDrawingArrows: true,
                        clearArrowsOnClick: true,
                        clearArrowsOnPositionChange: true,
                        animationDurationInMs: reducedMotion() ? 0 : 160,
                        lightSquareStyle: { backgroundColor: sq.light },
                        darkSquareStyle: { backgroundColor: sq.dark },
                        arrows,
                        squareRenderer: ({ piece, square, children }) => {
                          const hl = lastSquares.includes(square)
                          const showBadge = badge && square === badge.uci.slice(2, 4)
                          const ring = overlay.rings.includes(square)
                          const dot = dots.includes(square)
                          const capture = dot && piece !== null && piece.pieceType[0] !== turn
                          const targetHovered = dot && hoveredSquare === square
                          const mark = marked?.fen === fen && marked.squares.includes(square)
                          const kingCheck =
                            piece?.pieceType[1] === 'K' && piece.pieceType[0] === turn ? positionCheck : null
                          return (
                            <div
                              data-ring={ring || undefined}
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
                                    : hl || square === picked
                                      ? isLight(square)
                                        ? sq.hlLight
                                        : sq.hlDark
                                      : undefined,
                                boxShadow: ring ? `inset 0 0 0 3px ${ringColor}` : undefined,
                              }}
                              onMouseEnter={() => setHoveredSquare(square)}
                              onMouseLeave={() =>
                                setHoveredSquare((current) => (current === square ? null : current))
                              }
                            >
                              {children}
                              {dot && <LegalMoveMarker capture={capture} hovered={targetHovered} />}
                              {kingCheck === 'mate' && (
                                <span className="checkmate-marker" role="img" aria-label="Checkmate">
                                  #
                                </span>
                              )}
                              {showBadge && (
                                <span
                                  className="badge"
                                  title={badge.label}
                                  style={{ background: META[badge.label].color, color: META[badge.label].fg }}
                                >
                                  {META[badge.label].glyph}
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
              <PlayerTag
                name={review[bottom]}
                rating={rating(bottom)}
                side={bottom}
                clock={clockOf(bottom)}
                active={turn === bottom[0]}
              />
              {intro && <ReviewIntro review={review} mySide={mySide} onStart={() => setIntro(false)} />}
            </div>
            <div className="controls">
              <div className="navgroup" role="group" aria-label="Move through the game">
                <IconButton
                  label="Start"
                  onClick={() => walk(0)}
                  disabled={at === 0}
                  d="M6 5v14M18 5l-8 7 8 7z"
                />
                <IconButton
                  label="Previous move"
                  onClick={() => walk(at - 1)}
                  disabled={at === 0}
                  repeat
                  d="M15 5l-8 7 8 7z"
                />
                <IconButton
                  label="Next move"
                  onClick={() => walk(at + 1)}
                  disabled={at === end}
                  repeat
                  d="M9 5l8 7-8 7z"
                />
                <IconButton
                  label="End"
                  onClick={() => walk(end)}
                  disabled={at === end}
                  d="M18 5v14M6 5l8 7-8 7z"
                />
              </div>
              <div className="controls-end">
                <IconButton
                  label="Flip board"
                  onClick={() => setFlipped((v) => !v)}
                  disabled={false}
                  outline
                  d="M8 20V5M8 5L4.5 8.5M8 5l3.5 3.5M16 4v15M16 19l-3.5-3.5M16 19l3.5-3.5"
                />
                {exploring && (
                  <button className="secondary sm mobile-explore-back" onClick={() => setExploring(null)}>
                    Back to the game
                  </button>
                )}
              </div>
            </div>
            <p className="hint">
              <span className="hint-desktop">
                Right-click a square to highlight it; right-drag to draw an arrow.
                {exploring &&
                  ' Arrow keys step through your moves; B toggles the best move; Esc returns to the game.'}
              </span>
              <span className="hint-mobile">Long-tap a square to highlight it</span>
            </p>
            {!exploring && (
              <details className="shortcuts">
                <summary>Keyboard shortcuts</summary>
                <dl>
                  <dt>
                    <kbd>←</kbd> <kbd>→</kbd>
                  </dt>
                  <dd>Step through the game</dd>
                  <dt>
                    <kbd>Home</kbd> <kbd>End</kbd>
                  </dt>
                  <dd>Jump to the start or the end</dd>
                  <dt>
                    <kbd>F</kbd>
                  </dt>
                  <dd>Flip the board</dd>
                  <dt>
                    <kbd>B</kbd>
                  </dt>
                  <dd>Show the best move</dd>
                  <dt>Drag a piece</dt>
                  <dd>Try your own moves</dd>
                </dl>
              </details>
            )}
          </section>

          <div className="stage-side">
            <div className="summary">
              <label className="best-toggle">
                <input
                  type="checkbox"
                  aria-label="Show best move"
                  checked={showBest}
                  disabled={!canShowBest}
                  onChange={(e) => setBestVisible(e.currentTarget.checked)}
                />
                <span>Show best move</span>
                <kbd aria-hidden="true">B</kbd>
              </label>
              {(['white', 'black'] as const).map((s) => (
                <PlayerSummary
                  key={s}
                  name={review[s]}
                  acc={review.accuracy[s]}
                  counts={review.counts[s]}
                  isMe={mySide === s}
                />
              ))}
            </div>
            <aside className={`panel${tab === 'report' ? ' compact' : ''}`}>
              <div className="tabs" role="tablist" aria-label="Review">
                {(['moves', 'report'] as const).map((t) => (
                  <button
                    key={t}
                    id={`tab-${t}`}
                    role="tab"
                    aria-selected={tab === t}
                    aria-controls="tabpanel"
                    tabIndex={tab === t ? 0 : -1}
                    className="tab"
                    onClick={() => setTab(t)}
                    onKeyDown={(e) => {
                      // The tab pattern: arrows move between tabs (and don't step through the game).
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                      e.stopPropagation()
                      const next = t === 'moves' ? 'report' : 'moves'
                      setTab(next)
                      document.getElementById(`tab-${next}`)?.focus()
                    }}
                  >
                    {t === 'moves' ? 'Moves' : 'Report'}
                  </button>
                ))}
              </div>
              <div id="tabpanel" className="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
                {tab === 'moves' ? (
                  <>
                    {exploring ? (
                      <ExplorePanel
                        x={exploring}
                        live={live}
                        thinking={thinking}
                        onChange={setExploring}
                        onExit={() => setExploring(null)}
                      />
                    ) : (
                      <Commentary
                        move={move}
                        tactic={tactic}
                        review={review}
                        mySide={mySide}
                        ply={ply}
                        bestLine={bestLine}
                        lineThinking={!!needsLine && refreshedLine.thinking}
                        lineError={needsLine ? refreshedLine.error : null}
                        liveLine={!!needsLine && !!liveLine}
                        bestShown={bestShown}
                        onToggleBest={toggleBestAlternative}
                        onExplore={startExploring}
                        prevKey={prevKey}
                        nextKey={nextKey}
                        goto={goto}
                      />
                    )}
                    <MoveList review={review} ply={ply} onSelect={goto} />
                    <p className="move-list-actions">
                      <button className="link" onClick={() => void copyPgn()}>
                        Copy PGN to clipboard
                      </button>
                      {pgnMessage && (
                        <span className="muted" role="status">
                          {' '}
                          {pgnMessage}
                        </span>
                      )}
                    </p>
                  </>
                ) : (
                  <Report review={review} mySide={mySide} goto={goto} id={id} />
                )}
              </div>
            </aside>
          </div>
        </div>

        <section className="tracecard" aria-label="Win chance over the game">
          <header>
            <h2>Win chance</h2>
            <span className="muted">Click the graph to jump to a move.</span>
          </header>
          <EvalGraph review={review} ply={ply} onSelect={goto} />
        </section>
      </ReviewContainer>
    </>
  )
}

const INTRO_ORDER: readonly Label[] = ['Book', ...ORDER.filter((l) => l !== 'Book')]

function ReviewIntro({
  review,
  mySide,
  onStart,
}: {
  review: Review
  mySide: Side | null
  onStart: () => void
}) {
  const sides = ['white', 'black'] as const
  const unused = (l: Label) => !review.counts.white[l] && !review.counts.black[l]
  const who = (s: Side) => {
    const name = review[s]
    const elo = headerElo(review.headers[s === 'white' ? 'WhiteElo' : 'BlackElo'])
    return (
      <section key={s} className={`intro-who ${s}${mySide === s ? ' me' : ''}`} aria-label={`${name}, ${s}`}>
        <span className={`avatar ${s}`} aria-hidden="true">
          {name.trim().slice(0, 1).toUpperCase() || '?'}
        </span>
        <div className="intro-name">
          <strong>{name}</strong>
          <span className="muted nums">{elo !== null && elo}</span>
          <span className="muted nums">
            {review.accuracy[s].toFixed(1)}%{' '}
            <small>
              <span className="full">accuracy</span>
              <span className="short">acc</span>
            </small>
          </span>
        </div>
      </section>
    )
  }
  const side = (s: Side) => {
    const name = review[s]
    const est = playedLikeRating(review.ratingEstimate[s])
    const counts = review.counts[s]
    return (
      <section key={s} className={`intro-side ${s}`} aria-label={`${name} moves`}>
        <ul className="intro-counts">
          {INTRO_ORDER.map((l) => (
            <li key={l} className={`nums${counts[l] ? '' : ' zero'}${unused(l) ? ' unused' : ''}`}>
              {counts[l] ?? 0}
            </li>
          ))}
        </ul>
        <div className="intro-rating">
          <span className="intro-est nums">{est}</span>
        </div>
      </section>
    )
  }
  return (
    <div className="intro" role="dialog" aria-label="Game summary">
      <div className="intro-players">
        {who(sides[0])}
        {who(sides[1])}
      </div>
      <div className="intro-sides">
        {side(sides[0])}
        <div className="intro-mid" aria-hidden="true">
          <ul className="intro-counts">
            {INTRO_ORDER.map((l) => (
              <li key={l} className={unused(l) ? 'zero unused' : ''}>
                <b style={{ color: META[l].text }}>{META[l].glyph}</b> {l}
              </li>
            ))}
          </ul>
          <div className="intro-rating">
            <span className="muted">Played like</span>
          </div>
        </div>
        {side(sides[1])}
      </div>
      <button className="primary" onClick={onStart}>
        Start review
      </button>
    </div>
  )
}

function PlayerTag({
  name,
  rating,
  side,
  clock,
  active,
}: {
  name: string
  rating?: string
  side: Side
  clock: number | null
  active: boolean
}) {
  return (
    <div className={`ptag${active ? ' on-move' : ''}`}>
      <i className={`dot ${side}`} role="img" aria-label={side} />
      <strong>{name}</strong>
      {rating && <span className="muted">{rating}</span>}
      {clock !== null && (
        <span className="clock" title="Time left on the clock">
          {formatClock(clock)}
        </span>
      )}
    </div>
  )
}

function PlayerSummary({
  name,
  acc,
  counts,
  isMe,
}: {
  name: string
  acc: number
  counts: Counts
  isMe: boolean
}) {
  const total = ORDER.reduce((t, l) => t + (counts[l] ?? 0), 0) || 1
  return (
    <div className="psum">
      <div className="psum-name">
        {name}
        {isMe && <span className="you">you</span>}
      </div>
      <div className="acc">
        <span className="acc-num">{acc.toFixed(1)}</span>
        <span className="acc-unit">% accuracy</span>
      </div>
      <div className="mix" role="img" aria-label={ORDER.map((l) => `${counts[l] ?? 0} ${l}`).join(', ')}>
        {ORDER.filter((l) => counts[l]).map((l) => (
          <span key={l} style={{ flexGrow: counts[l]! / total, background: META[l].color }} />
        ))}
      </div>
      <div className="errs">
        {(counts.Brilliant ?? 0) > 0 && (
          <span title="Brilliant">
            <b style={{ color: META.Brilliant.text }}>{META.Brilliant.glyph}</b> {counts.Brilliant}
          </span>
        )}
        {ERRORS.map((l) => (
          <span key={l} title={l}>
            <b style={{ color: META[l].text }}>{META[l].glyph}</b> {counts[l] ?? 0}
          </span>
        ))}
      </div>
    </div>
  )
}

function Coach({ review, mySide, goto }: { review: Review; mySide: Side | null; goto: (p: number) => void }) {
  const { text, move } = coachLine(review, mySide)
  return (
    <div className="coach">
      <p>
        {text}
        {move && (
          <>
            {' '}
            <button className="link" onClick={() => goto(move.ply)}>
              Go to {moveName(move)}
            </button>
          </>
        )}
      </p>
    </div>
  )
}

/** Commentary for a move: the tactic behind it when one was found, then what it cost or saved. */
function explain(m: Move, side: string, opening: string, tactic: Explanation | null): string {
  const cost = m.loss < 1 ? 'less than 1%' : `${Math.round(m.loss)}%`
  const best = m.bestSan && m.bestUci !== m.uci ? ` The best move was ${m.bestSan}.` : ''
  const why = tactic ? `${tactic.text} ` : ''
  switch (m.label) {
    case 'Brilliant':
      return tactic
        ? tactic.text
        : 'A sacrifice that works out. The engine rates it among the best moves in the position.'
    case 'Great': {
      const gap = m.gap ? ` The next best would have cost ${side} ${Math.round(m.gap)}% of win chance.` : ''
      return tactic ? `${tactic.text}${gap}` : `The only move that held the position.${gap}`
    }
    case 'Book':
      return `A known opening move${opening ? `: ${opening}` : ''}.`
    case 'Best':
      return 'The engine’s top choice.'
    case 'Miss':
      return tactic
        ? `${why}It cost ${side} ${cost} of win chance.`
        : `The last move gave ${side} a chance and this one let it go, costing ${cost} of win chance.${best}`
    default:
      return `${why}It cost ${side} ${cost} of win chance.${tactic ? '' : best}`
  }
}

function Commentary({
  move,
  tactic,
  review,
  mySide,
  ply,
  bestLine,
  lineThinking,
  lineError,
  liveLine,
  bestShown,
  onToggleBest,
  onExplore,
  prevKey,
  nextKey,
  goto,
}: {
  move: Move | null
  tactic: Explanation | null
  review: Review
  mySide: Side | null
  ply: number
  bestLine: string[]
  lineThinking: boolean
  lineError: unknown
  liveLine: boolean
  bestShown: boolean
  onToggleBest: () => void
  onExplore: (x: Exploration) => void
  prevKey?: number
  nextKey?: number
  goto: (p: number) => void
}) {
  const side = move?.color === 'w' ? 'White' : 'Black'
  const nav = (
    <span className="keynav" role="group" aria-label="Mistakes">
      <span className="keynav-label" aria-hidden="true">
        Mistakes
      </span>
      <IconButton
        label="Previous mistake"
        onClick={() => goto(prevKey!)}
        disabled={prevKey === undefined}
        d="M15 5l-8 7 8 7z"
        small
      />
      <IconButton
        label="Next mistake"
        onClick={() => goto(nextKey!)}
        disabled={nextKey === undefined}
        d="M9 5l8 7-8 7z"
        small
      />
    </span>
  )
  return (
    <div className="comment" aria-live="polite">
      {move ? (
        <>
          <div className="comment-head">
            <h2>{moveName(move)}</h2>
            {META[move.label].glyph && (
              <span
                className="glyph"
                style={{ background: META[move.label].color, color: META[move.label].fg }}
                aria-hidden="true"
              >
                {META[move.label].glyph}
              </span>
            )}
            {nav}
          </div>
          <p className="why">
            <b style={{ color: META[move.label].text }}>{move.label}.</b>{' '}
            {explain(move, side, review.opening, tactic)}
          </p>
          <div className="winrow nums">
            <span>
              {side} win chance{' '}
              <b>
                {Math.round(move.winBefore)}% → {Math.round(move.winAfter)}%
              </b>
            </span>
            <span>
              Eval{' '}
              <b>
                {evalText(review.evals[ply - 1]!)} → {evalText(review.evals[ply]!)}
              </b>
            </span>
          </div>
          {move.loss > 0.5 && <Swing move={move} />}
          {move.bestUci && move.bestUci !== move.uci && bestLine.length > 0 && (
            <div className="bestline">
              <span className="muted">{liveLine ? 'Live engine line' : 'Best line'}</span>
              <MoveChips
                fen={review.fens[ply - 1]!}
                line={bestLine.slice(0, 8)}
                label="Best line"
                onPick={(i) => onExplore(explore(review.fens[ply - 1]!, bestLine, i + 1))}
              />
              {lineThinking && <span className="muted">Calculating line…</span>}
              {!!lineError && <span className="error">Could not calculate the live line.</span>}
            </div>
          )}
          {tactic && tactic.line.length > 0 && (
            <button
              className="link"
              onClick={() => onExplore(explore(tactic.fen, tactic.line, Math.max(0, tactic.at) + 1))}
            >
              Step through it
            </button>
          )}

          <ThinkTime review={review} ply={ply} />
          {move.bestUci && move.bestUci !== move.uci && (
            <button className="secondary" onClick={onToggleBest}>
              {bestShown ? 'Back to the game' : `Show ${move.bestSan} instead`}
            </button>
          )}
        </>
      ) : (
        <>
          <div className="comment-head">
            <h2>Start of the game</h2>
            {nav}
          </div>
          <Coach review={review} mySide={mySide} goto={goto} />
          <p className="muted">Step with the arrow keys, click a move, or click the graph below.</p>
        </>
      )}
    </div>
  )
}

const ENGINE_NAMES: Record<string, string> = {
  'stockfish-19-lite-single': 'Stockfish 19 (standard engine)',
  'stockfish-19-single': 'Stockfish 19 (accurate engine, full network)',
}
const engineName = (id: string) => ENGINE_NAMES[id] ?? id

/** How long the move took and what was left, when the PGN has clocks. */
function ThinkTime({ review, ply }: { review: Review; ply: number }) {
  const report = useMemo(() => timeReport(review), [review])
  const t = report?.times.find((m) => m.ply === ply)
  if (!t) return null
  return (
    <p className="muted nums">
      {t.spentMs !== null ? `Took ${formatSpent(t.spentMs)}, ` : ''}
      {formatClock(t.clockMs)} left{t.inTrouble ? ', in time trouble' : ''}.
    </p>
  )
}

/** Clock use for both players: a graph, then the numbers, including errors made in time trouble. */
function TimeSection({ review, goto }: { review: Review; goto: (p: number) => void }) {
  const report = useMemo(() => timeReport(review), [review])
  if (!report) {
    return (
      <>
        <h3>Time</h3>
        <p className="note muted">This game’s PGN has no clock times, so there is no time analysis.</p>
      </>
    )
  }
  const rate = (errors: number, moves: number) => (moves ? `${errors} of ${moves}` : '–')
  const sides = ['white', 'black'] as const
  return (
    <>
      <h3>Time</h3>
      <TimeChart review={review} report={report} onSelect={goto} />
      <table className="rtable">
        <thead>
          <tr>
            <td />
            {sides.map((s) => (
              <th key={s} scope="col" className="who">
                {review[s]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Average per move</th>
            {sides.map((s) => (
              <td key={s}>{formatSpent(report.sides[s].averageMs)}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">Longest think</th>
            {sides.map((s) => {
              const l = report.sides[s].longest
              return (
                <td key={s}>
                  {l ? (
                    <button className="link" onClick={() => goto(l.ply)}>
                      {formatSpent(l.ms)}, {moveName(review.moves[l.ply - 1]!)}
                    </button>
                  ) : (
                    '–'
                  )}
                </td>
              )
            })}
          </tr>
          {report.thresholdMs !== null && (
            <>
              <tr>
                <th scope="row">Moves in time trouble</th>
                {sides.map((s) => (
                  <td key={s}>{report.sides[s].troubleMoves}</td>
                ))}
              </tr>
              <tr>
                <th scope="row" title="Mistakes, misses and blunders">
                  Errors in time trouble
                </th>
                {sides.map((s) => (
                  <td key={s}>{rate(report.sides[s].troubleErrors, report.sides[s].troubleMoves)}</td>
                ))}
              </tr>
              <tr>
                <th scope="row" title="Mistakes, misses and blunders">
                  Errors otherwise
                </th>
                {sides.map((s) => (
                  <td key={s}>{rate(report.sides[s].calmErrors, report.sides[s].calmMoves)}</td>
                ))}
              </tr>
            </>
          )}
        </tbody>
      </table>
      {report.thresholdMs !== null && (
        <p className="note muted">
          Time trouble means under {formatClock(report.thresholdMs)} on the clock: a tenth of the starting
          time, at most two minutes. The shaded band on the graph.
        </p>
      )}
    </>
  )
}

const PHASE_NAMES: Record<Phase, string> = {
  opening: 'Opening',
  middlegame: 'Middlegame',
  endgame: 'Endgame',
}

function Report({
  review,
  mySide,
  goto,
  id,
}: {
  review: Review
  mySide: Side | null
  goto: (p: number) => void
  id: string
}) {
  const heads = (
    <tr>
      <td />
      {(['white', 'black'] as const).map((s) => (
        <th key={s} scope="col" className="who">
          {review[s]}
        </th>
      ))}
    </tr>
  )
  const num = (v: number | null, suffix = '') => (v === null ? '–' : `${v.toFixed(1)}${suffix}`)
  return (
    <div className="report">
      <Coach review={review} mySide={mySide} goto={goto} />

      <h3>Move quality</h3>
      <table className="rtable">
        <thead>{heads}</thead>
        <tbody>
          {ORDER.map((l) => (
            <tr key={l}>
              <th scope="row" title={META[l].help}>
                <i className="sw" style={{ background: META[l].color }} />
                {l}
              </th>
              {(['white', 'black'] as const).map((s) => {
                const c = review.counts[s][l] ?? 0
                return (
                  <td key={s} className={c ? '' : 'zero'}>
                    {c}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Accuracy by phase</h3>
      <table className="rtable">
        <thead>{heads}</thead>
        <tbody>
          {(Object.keys(PHASE_NAMES) as Phase[]).map((p) => (
            <tr key={p}>
              <th scope="row">{PHASE_NAMES[p]}</th>
              <td>{num(review.phases.white[p], '%')}</td>
              <td>{num(review.phases.black[p], '%')}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <TimeSection review={review} goto={goto} />

      <h3>Performance estimate</h3>
      <table className="rtable">
        <thead>{heads}</thead>
        <tbody>
          <tr>
            <th scope="row">Rating</th>
            <td>{review.ratingEstimate.white}</td>
            <td>{review.ratingEstimate.black}</td>
          </tr>
          <tr>
            <th scope="row">Average centipawn loss</th>
            <td>{Math.round(review.acpl.white)}</td>
            <td>{Math.round(review.acpl.black)}</td>
          </tr>
        </tbody>
      </table>
      <p className="note muted">
        The rating is the level at which a typical player loses as many centipawns per move as this one did
        (fitted on 240 Lichess games). One game is noisy, so when a player’s rating is known the estimate
        moves from it only part of the way toward that level. Move labels come from the engine’s win-chance
        model.
      </p>
      <p className="note muted">
        Analysed by {engineName(review.settings.engine)} at {review.settings.nodes.toLocaleString('en')} nodes
        per position.
      </p>

      <h3>Download</h3>
      <p className="downloads">
        <button className="link" onClick={() => void downloadReview(id, 'pgn')}>
          Annotated PGN
        </button>{' '}
        <span className="muted">labels, evaluations and clocks, for any chess program</span>
        <br />
        <button className="link" onClick={() => void downloadReview(id, 'json')}>
          Review file
        </button>{' '}
        <span className="muted">to open this review in chessreview on another device</span>
      </p>
    </div>
  )
}

function MoveList({ review, ply, onSelect }: { review: Review; ply: number; onSelect: (p: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Scroll the list itself, never the page: scrollIntoView would also move the whole page when the list
    // sits partly below the fold, jumping the user away from the board.
    const list = box.current
    const current = list?.querySelector('[aria-current="true"]')
    if (!list || !current) return
    const l = list.getBoundingClientRect()
    const c = current.getBoundingClientRect()
    if (c.top < l.top) list.scrollTop -= l.top - c.top
    else if (c.bottom > l.bottom) list.scrollTop += c.bottom - l.bottom
  }, [ply])

  const rows: Move[][] = []
  for (let i = 0; i < review.moves.length; i += 2) rows.push(review.moves.slice(i, i + 2))

  return (
    <div className="moves" ref={box} role="list" aria-label="Moves">
      {rows.map((row) => (
        <div className="mrow" role="listitem" key={row[0]!.ply}>
          <span className="mnum">{row[0]!.number}</span>
          {row.map((m) => (
            <button
              key={m.ply}
              className="mcell"
              aria-current={m.ply === ply}
              aria-label={`${m.san}, ${m.label}`}
              onClick={() => onSelect(m.ply)}
            >
              {m.san}
              {MOVE_LIST_BADGES.has(m.label) && (
                <span
                  className="move-badge"
                  title={m.label}
                  aria-hidden="true"
                  style={{ background: META[m.label].color, color: META[m.label].fg }}
                >
                  {META[m.label].glyph}
                </span>
              )}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

// How much of the mover's win chance survived the move; the lost part is drawn in the label's color.
function Swing({ move }: { move: Move }) {
  const kept = Math.min(move.winBefore, move.winAfter)
  return (
    <div
      className="swing"
      role="img"
      aria-label={`Win chance ${Math.round(move.winBefore)}% to ${Math.round(move.winAfter)}%`}
    >
      <span className="swing-kept" style={{ width: `${kept}%` }} />
      <span
        className="swing-lost"
        style={{ left: `${kept}%`, width: `${move.loss}%`, background: META[move.label].color }}
      />
    </div>
  )
}
