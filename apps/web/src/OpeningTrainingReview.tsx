import {
  PRESETS,
  checkStatus,
  loadBook,
  settingsFor,
  winPercent,
  type Label,
  type PresetName,
} from '@chessreview/core'
import { useEffect, useMemo, useState } from 'react'
import { EvalBar } from './EvalBar'
import {
  explore,
  fenOf,
  lineMoves,
  liveEngineArrows,
  play,
  sortEngineLines,
  stepTo,
  targets,
  type Exploration,
} from './explore'
import { ExplorePanel } from './ExplorePanel'
import { useAsync, useLiveEval } from './hooks'
import { IconButton } from './icons'
import { evalText, META } from './labels'
import { LegalMoveMarker, SQUARE_MARK_COLOR } from './LegalMoveMarker'
import { type openingGame } from './opening-lines'
import { openingAttemptLabel } from './opening-training'
import { BOARDS, usePrefs } from './prefs'
import { isLight, NAMED_PIECES, reducedMotion, VisibleChessboard } from './pieces'
import { getLiveAnalysis } from './services'
import { ENGINE_ID } from './services/engine'

export interface OpeningAttemptError {
  ply: number
  uci: string
  san: string
  fenBefore: string
  fenAfter: string
  kind: 'Incorrect move' | Label
}

type TrainingMove = ReturnType<typeof openingGame>['moves'][number] & { engine?: boolean }
type ReviewStep = {
  fen: string
  label: string
  uci?: string
  error?: OpeningAttemptError
  quality?: Label
  ply?: number
  number?: number
  color?: 'w' | 'b'
  san?: string
  engine?: boolean
}

export function MoveLabelBadge({ label }: { label: Label }) {
  return (
    <span
      className="move-badge learn-move-quality"
      role="img"
      aria-label={label}
      title={META[label].help}
      style={{ background: META[label].color, color: META[label].fg }}
    >
      {META[label].glyph}
    </span>
  )
}

export function PieceMoveBadge({ label }: { label: Label }) {
  return (
    <span
      className="badge"
      role="img"
      aria-label={label}
      title={label}
      style={{ background: META[label].color, color: META[label].fg }}
    >
      {META[label].glyph}
    </span>
  )
}

export function StockfishMoveBadge() {
  return (
    <span
      className="badge"
      role="img"
      aria-label="Stockfish played the best move"
      title="Stockfish played the best move"
      style={{ background: '#fff' }}
    >
      🖥️
    </span>
  )
}

export async function evaluateOpeningMoveLabels(
  moves: TrainingMove[],
  moveLabels: Array<{ ply: number; label: Label }>,
  preset: PresetName,
  signal: AbortSignal,
) {
  const labels = new Map(moveLabels.map(({ ply, label }) => [ply, label]))
  const engine = getLiveAnalysis()
  const book = await loadBook()
  const limits = PRESETS[preset]
  for (const [index, move] of moves.entries()) {
    if (labels.has(move.ply)) continue
    const before = await engine.analyse(move.fenBefore, limits, signal)
    const after = await engine.analyse(move.fenAfter, limits, signal)
    const previousMove = moves[index - 1]
    const previous = previousMove
      ? { move: previousMove, evaluation: await engine.analyse(previousMove.fenBefore, limits, signal) }
      : undefined
    labels.set(
      move.ply,
      openingAttemptLabel(move, before, after, book, settingsFor(preset, ENGINE_ID), previous),
    )
  }
  return labels
}

export interface OpeningTrainingMoveEntry {
  id: string
  ply: number
  number: number
  color: 'w' | 'b'
  san: string
  label?: Label
  mistake?: boolean
  stepIndex?: number
  engine?: boolean
}

export function OpeningTrainingMoveTable({
  entries,
  showMoveBadges,
  currentEntryId,
  onSelect,
}: {
  entries: OpeningTrainingMoveEntry[]
  showMoveBadges: boolean
  currentEntryId?: string
  onSelect?: (stepIndex: number) => void
}) {
  const rows = useMemo(() => {
    const byNumber = new Map<
      number,
      { number: number; white: OpeningTrainingMoveEntry[]; black: OpeningTrainingMoveEntry[] }
    >()
    for (const entry of entries) {
      let row = byNumber.get(entry.number)
      if (!row) {
        row = { number: entry.number, white: [], black: [] }
        byNumber.set(entry.number, row)
      }
      row[entry.color === 'w' ? 'white' : 'black'].push(entry)
    }
    return Array.from(byNumber.values()).sort((a, b) => a.number - b.number)
  }, [entries])

  return (
    <div className="moves learn-training-moves" role="list" aria-label="Moves">
      {rows.map((row) => (
        <div className="mrow" role="listitem" key={row.number}>
          <span className="mnum">{row.number}</span>
          {[row.white, row.black].map((cell, index) => (
            <div className="learn-move-cell" key={index === 0 ? 'white' : 'black'}>
              {cell
                .reduce<Array<{ entry: OpeningTrainingMoveEntry; ids: string[] }>>((groups, entry) => {
                  const last = groups.at(-1)
                  if (
                    entry.mistake &&
                    last?.entry.mistake &&
                    last.entry.ply === entry.ply &&
                    last.entry.san === entry.san
                  ) {
                    last.entry = entry
                    last.ids.push(entry.id)
                  } else {
                    groups.push({ entry, ids: [entry.id] })
                  }
                  return groups
                }, [])
                .map(({ entry, ids }) => {
                  const current = ids.includes(currentEntryId ?? '')
                  const stepIndex = entry.stepIndex
                  const select = onSelect
                  const moveName = `${entry.san}${ids.length > 1 ? ` x${ids.length}` : ''}`
                  const label = entry.label
                    ? `${moveName}, ${entry.label}`
                    : entry.mistake
                      ? `${moveName}, Incorrect move`
                      : moveName
                  const accessibleLabel = entry.engine ? `${label}, Played by Stockfish` : label
                  const content = (
                    <>
                      {moveName}
                      {entry.engine && (
                        <span role="img" aria-label="Played by Stockfish" title="Played by Stockfish">
                          {' '}
                          🖥️
                        </span>
                      )}
                      {showMoveBadges && entry.label ? (
                        <MoveLabelBadge label={entry.label} />
                      ) : (
                        entry.mistake && (
                          <span
                            className="move-badge learn-move-error-badge"
                            title="Incorrect move"
                            aria-hidden="true"
                          >
                            ×
                          </span>
                        )
                      )}
                    </>
                  )
                  return select && stepIndex !== undefined ? (
                    <button
                      key={entry.id}
                      type="button"
                      className={`mcell${entry.mistake ? ' learn-move-mistake' : ''}`}
                      aria-current={current}
                      aria-label={accessibleLabel}
                      onClick={() => select(stepIndex)}
                    >
                      {content}
                    </button>
                  ) : (
                    <span
                      key={entry.id}
                      className={`mcell${entry.mistake ? ' learn-move-mistake' : ''}`}
                      aria-current={current}
                    >
                      {content}
                    </span>
                  )
                })}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export function CopyOpeningPgn({ pgn }: { pgn: string }) {
  const [message, setMessage] = useState('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pgn)
      setMessage('PGN copied.')
    } catch {
      setMessage('Could not copy the PGN.')
    }
  }
  return (
    <p className="move-list-actions">
      <button className="link" onClick={() => void copy()}>
        Copy PGN to clipboard
      </button>
      {message && (
        <span className="muted" role="status">
          {' '}
          {message}
        </span>
      )}
    </p>
  )
}

export function OpeningTrainingReview({
  initialFen,
  moves,
  pgn,
  errors,
  moveLabels,
  side,
  variation,
  result,
  nextLevel,
  startDisabled,
  needsLichess,
  onStart,
  onStartFromVariation,
}: {
  initialFen: string
  moves: TrainingMove[]
  pgn: string
  errors: OpeningAttemptError[]
  moveLabels: Array<{ ply: number; label: Label }>
  side: 'w' | 'b'
  variation: string
  result: string
  nextLevel: string
  startDisabled: boolean
  needsLichess: boolean
  onStart: () => void
  onStartFromVariation?: () => void
}) {
  const { preset, board } = usePrefs()
  const analysis = useAsync(`${preset}`, (signal) =>
    evaluateOpeningMoveLabels(moves, moveLabels, preset, signal),
  )
  const steps = useMemo(() => {
    const labelsByPly = new Map(moveLabels.map(({ ply, label }) => [ply, label]))
    if (!analysis.loading && !analysis.error && analysis.value) {
      for (const [ply, label] of analysis.value) labelsByPly.set(ply, label)
    }
    const result: ReviewStep[] = [{ fen: initialFen, label: 'Start' }]
    moves.forEach((move, index) => {
      for (const error of errors.filter((item) => item.ply === index)) {
        result.push({
          fen: error.fenAfter,
          label: `${move.number}${move.color === 'w' ? '.' : '…'} ${error.san}`,
          uci: error.uci,
          error,
          quality: error.kind === 'Incorrect move' ? undefined : error.kind,
          ply: error.ply + 1,
          number: move.number,
          color: move.color,
          san: error.san,
        })
      }
      result.push({
        fen: move.fenAfter,
        label: `${move.number}${move.color === 'w' ? '.' : '…'} ${move.san}`,
        uci: move.uci,
        quality: labelsByPly.get(move.ply),
        ply: move.ply,
        number: move.number,
        color: move.color,
        san: move.san,
        engine: move.engine,
      })
    })
    for (const error of errors.filter((item) => item.ply === moves.length)) {
      const position = error.fenBefore.split(' ')
      result.push({
        fen: error.fenAfter,
        label: `${position[5]}${position[1] === 'w' ? '.' : '…'} ${error.san}`,
        uci: error.uci,
        error,
        quality: error.kind === 'Incorrect move' ? undefined : error.kind,
        ply: error.ply + 1,
        number: Number(position[5] ?? 1),
        color: position[1] === 'b' ? 'b' : 'w',
        san: error.san,
      })
    }
    return result
  }, [analysis.error, analysis.loading, analysis.value, errors, initialFen, moveLabels, moves])
  const moveEntries = useMemo(
    () =>
      steps.slice(1).flatMap((step, index) =>
        step.ply === undefined || step.number === undefined || !step.color || !step.san
          ? []
          : [
              {
                id: `review-${index}`,
                ply: step.ply,
                number: step.number,
                color: step.color,
                san: step.san,
                label: step.quality,
                mistake: !!step.error,
                stepIndex: index + 1,
                engine: step.engine,
              },
            ],
      ),
    [steps],
  )
  const [index, setIndex] = useState(steps.length - 1)
  const [showBest, setShowBest] = useState(true)
  const [flipped, setFlipped] = useState(side === 'b')
  const [exploring, setExploring] = useState<Exploration | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [marked, setMarked] = useState<{ fen: string; squares: string[] } | null>(null)
  const step = steps[index]!
  const fen = exploring ? fenOf(exploring) : step.fen
  const positionCheck = checkStatus(fen)
  const turn = fen.split(' ')[1]
  const { live, last: previousEval, thinking, error } = useLiveEval(fen)
  const liveEval = live ?? previousEval
  const squares = BOARDS[board]
  const engineLines = sortEngineLines(
    liveEval?.lines ?? (liveEval ? [{ eval: liveEval.eval, pv: liveEval.line }] : []),
    turn === 'b' ? 'b' : 'w',
  )
  const arrows = showBest && !error ? liveEngineArrows(live, turn === 'b' ? 'b' : 'w', '#2E8B62', side) : []
  const last = exploring ? exploring.moves[exploring.at - 1] : step.uci
  const dots = picked ? targets(fen, picked) : []
  const at = exploring ? exploring.at : index
  const end = exploring ? exploring.moves.length : steps.length - 1
  const currentEntryId = moveEntries.find((entry) => entry.stepIndex === index)?.id
  const walk = (next: number) => {
    if (exploring) setExploring(stepTo(exploring, next))
    else setIndex(Math.max(0, Math.min(steps.length - 1, next)))
    setPicked(null)
  }
  const tryMove = (from: string, to: string) => {
    const next = play(exploring ?? explore(fen), from, to)
    if (!next) return false
    setExploring(next)
    setPicked(null)
    return true
  }
  const backToOpening = () => {
    setExploring(null)
    setPicked(null)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return
      const target = event.target as HTMLElement
      if (
        (target instanceof HTMLInputElement && target.type !== 'checkbox') ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      )
        return
      if (event.key === 'ArrowLeft') walk(at - 1)
      else if (event.key === 'ArrowRight') walk(at + 1)
      else if (event.key === 'Home') walk(0)
      else if (event.key === 'End') walk(end)
      else if (event.key === 'Escape' && exploring) backToOpening()
      else if (event.key.toLowerCase() === 'f') setFlipped((current) => !current)
      else if (event.key.toLowerCase() === 'b') setShowBest((current) => !current)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="stage train-stage">
      <section className="boardcol" aria-label="Opening board">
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
        <div className="board-row">
          <EvalBar
            win={liveEval && !error ? winPercent(liveEval.eval.cp) : 50}
            evalLabel={
              error ? 'unavailable' : thinking && !liveEval ? '…' : liveEval ? evalText(liveEval.eval) : '…'
            }
            orientation={flipped ? 'black' : 'white'}
          />
          <div
            className="board"
            role="group"
            aria-label={`Board, ${turn === 'w' ? 'White' : 'Black'} to move`}
          >
            <div>
              <VisibleChessboard
                active
                options={{
                  position: fen,
                  boardOrientation: flipped ? 'black' : 'white',
                  pieces: NAMED_PIECES,
                  allowDragging: true,
                  dropSquareStyle: { boxShadow: 'none' },
                  onPieceDrag: ({ piece, square }) => setPicked(piece.pieceType[0] === turn ? square : null),
                  onPieceDragCancel: () => setPicked(null),
                  onPieceDrop: ({ sourceSquare, targetSquare }) =>
                    targetSquare !== null && tryMove(sourceSquare, targetSquare),
                  onSquareClick: ({ piece, square }) => {
                    if (picked && dots.includes(square) && tryMove(picked, square)) return
                    setPicked(piece?.pieceType[0] === turn && square !== picked ? square : null)
                  },
                  onSquareRightClick: ({ square }) => {
                    setMarked((current) => {
                      const markedSquares = current?.fen === fen ? current.squares : []
                      return {
                        fen,
                        squares: markedSquares.includes(square)
                          ? markedSquares.filter((s) => s !== square)
                          : [...markedSquares, square],
                      }
                    })
                  },
                  allowDrawingArrows: true,
                  clearArrowsOnClick: true,
                  clearArrowsOnPositionChange: true,
                  animationDurationInMs: reducedMotion() ? 0 : 160,
                  lightSquareStyle: { backgroundColor: squares.light },
                  darkSquareStyle: { backgroundColor: squares.dark },
                  arrows,
                  squareRenderer: ({ piece, square, children }) => {
                    const mark = marked?.fen === fen && marked.squares.includes(square)
                    const kingCheck =
                      piece?.pieceType[1] === 'K' && piece.pieceType[0] === turn ? positionCheck : null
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
                            : last?.slice(0, 2) === square ||
                                last?.slice(2, 4) === square ||
                                picked === square
                              ? isLight(square)
                                ? squares.hlLight
                                : squares.hlDark
                              : undefined,
                        }}
                      >
                        {children}
                        {kingCheck === 'mate' && (
                          <span className="checkmate-marker" role="img" aria-label="Checkmate">
                            #
                          </span>
                        )}
                        {dots.includes(square) && (
                          <LegalMoveMarker capture={!!piece && piece.pieceType[0] !== turn} hovered={false} />
                        )}
                        {!exploring && step.engine && step.uci?.slice(2, 4) === square && (
                          <StockfishMoveBadge />
                        )}
                        {!exploring && !step.engine && step.quality && step.uci?.slice(2, 4) === square && (
                          <PieceMoveBadge label={step.quality} />
                        )}
                        {!exploring &&
                          step.error?.kind === 'Incorrect move' &&
                          step.uci?.slice(2, 4) === square && (
                            <span className="wrong-move-marker" role="img" aria-label="Incorrect move">
                              ×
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
        <div className="controls">
          <div className="navgroup" role="group" aria-label="Move through the opening">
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
              onClick={() => setFlipped((current) => !current)}
              disabled={false}
              outline
              d="M8 20V5M8 5L4.5 8.5M8 5l3.5 3.5M16 4v15M16 19l-3.5-3.5M16 19l3.5-3.5"
            />
            {exploring && (
              <button type="button" className="secondary sm mobile-explore-back" onClick={backToOpening}>
                Back to opening
              </button>
            )}
          </div>
        </div>
      </section>
      <div className="stage-side train-panel">
        <div className="learn-result">
          <p role="status">{result}</p>
          <button type="button" className="cta" disabled={startDisabled} onClick={onStart}>
            {needsLichess ? 'Connect Lichess to continue' : `Start ${nextLevel}`}
          </button>
          {onStartFromVariation && (
            <button
              type="button"
              className="secondary"
              disabled={startDisabled}
              onClick={onStartFromVariation}
            >
              Start from variation
            </button>
          )}
        </div>
        <div>
          <h3>Review · {variation}</h3>
          {!exploring && (
            <p className="muted">
              {step.error ? `${step.error.kind}: ${step.label}.` : step.label}
              {step.quality && <MoveLabelBadge label={step.quality} />}
            </p>
          )}
        </div>
        <label className="best-toggle">
          <input
            type="checkbox"
            checked={showBest}
            onChange={(event) => setShowBest(event.currentTarget.checked)}
          />
          <span>Show best move</span>
          <kbd aria-hidden="true">B</kbd>
        </label>
        {thinking && <p role="status">Stockfish is evaluating this position…</p>}
        {analysis.loading && <p role="status">Stockfish is evaluating move badges…</p>}
        {!!analysis.error && (
          <p className="error" role="alert">
            Stockfish could not evaluate move badges:{' '}
            {analysis.error instanceof Error ? analysis.error.message : 'Unknown engine error.'}
          </p>
        )}
        {!!error && (
          <p className="error" role="alert">
            Stockfish could not evaluate this position:{' '}
            {error instanceof Error ? error.message : 'Unknown engine error.'}
          </p>
        )}
        {exploring && (
          <ExplorePanel
            x={exploring}
            live={error ? undefined : live}
            thinking={thinking}
            onChange={setExploring}
            onExit={backToOpening}
            backLabel="Back to opening"
            movesLabel="Exploration moves"
          />
        )}
        <OpeningTrainingMoveTable
          entries={moveEntries}
          showMoveBadges
          currentEntryId={currentEntryId}
          onSelect={(stepIndex) => {
            setIndex(stepIndex)
            backToOpening()
          }}
        />
        <CopyOpeningPgn pgn={pgn} />
        <p className="muted">
          Use the arrow keys to step through moves, B to toggle the best move, and Esc to return to the
          opening.
        </p>
      </div>
    </div>
  )
}
