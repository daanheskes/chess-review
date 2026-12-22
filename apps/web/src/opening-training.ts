import {
  buildReview,
  classifyByLoss,
  winPercent,
  type EngineRecord,
  type Label,
  type OpeningBook,
  type ParsedMove,
  type ReviewSettings,
} from '@chessreview/core'
import type { LiveEval } from './services'

export type OpeningTrainingLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12

export function openingTrainingPgn(
  moves: readonly { number: number; color: 'w' | 'b'; san: string }[],
  side: 'w' | 'b',
): string {
  const tokens: string[] = []
  moves.forEach((move, index) => {
    if (move.color === 'w') tokens.push(`${move.number}.`)
    else if (index === 0) tokens.push(`${move.number}...`)
    tokens.push(move.san)
  })
  tokens.push('*')
  const white = side === 'w' ? 'Me' : 'Opponent'
  const black = side === 'b' ? 'Me' : 'Opponent'
  return [
    '[Event "Opening training"]',
    '[Site "?"]',
    '[Date "????.??.??"]',
    '[Round "-"]',
    `[White "${white}"]`,
    `[Black "${black}"]`,
    '[Result "*"]',
    '',
    tokens.join(' '),
    '',
  ].join('\n')
}

export type OpeningMoveDecision = 'accept' | 'inaccuracy' | 'reject'

export function openingMoveDecision(loss: number, best: boolean): OpeningMoveDecision {
  const label = classifyByLoss(loss, best)
  if (label === 'Mistake' || label === 'Blunder') return 'reject'
  return label === 'Inaccuracy' ? 'inaccuracy' : 'accept'
}

export function openingMoveLoss(beforeCp: number, afterCp: number, side: 'w' | 'b'): number {
  const sign = side === 'w' ? 1 : -1
  return Math.max(0, winPercent(sign * beforeCp) - winPercent(sign * afterCp))
}

export function shouldEvaluateOpeningPosition(showEvaluationBar: boolean, showBestMove: boolean) {
  return showEvaluationBar || showBestMove
}

export function shouldShowOpeningEngineLines(showBoardEvaluation: boolean) {
  return showBoardEvaluation
}

export function openingAttemptLabel(
  move: ParsedMove,
  before: LiveEval,
  after: LiveEval,
  book: OpeningBook,
  settings: ReviewSettings,
  previous?: { move: ParsedMove; evaluation: LiveEval },
): Label {
  const moves = [...(previous ? [previous.move] : []), move].map((item, index) => ({
    ...item,
    ply: index + 1,
  }))
  const evaluations = [...(previous ? [previous.evaluation] : []), before, after]
  const records: EngineRecord[] = evaluations.map((item) => ({
    ...item.eval,
    best: item.line[0] ?? null,
    pv: item.line,
    secondCp: null,
  }))
  const startFen = moves[0]!.fenBefore
  const game = { headers: {}, startFen, moves, fens: [startFen, ...moves.map((item) => item.fenAfter)] }
  return buildReview(game, records, book, settings).moves.at(-1)!.label
}

export function requiredOpeningMoves(level: 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12): number {
  return level - 2
}

export function advanceOpeningLevel(
  level: OpeningTrainingLevel,
  hadError: boolean,
): { level: OpeningTrainingLevel; mastered: boolean } {
  if (hadError) return { level: Math.max(0, level - 1) as OpeningTrainingLevel, mastered: false }
  if (level === 12) return { level, mastered: true }
  return { level: (level + 1) as OpeningTrainingLevel, mastered: false }
}
