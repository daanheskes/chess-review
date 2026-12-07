import { CP_CLAMP } from './rules'

/** Win chance (%) for a centipawn score, using the published Lichess logistic fit. */
export function winPercent(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
}

/** Accuracy (0-100) of a single move from the win chance it gave up. Lichess formula. */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  const loss = Math.max(0, winBefore - winAfter)
  const acc = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669
  return Math.max(0, Math.min(100, acc))
}

export function clampCp(cp: number): number {
  return Math.max(-CP_CLAMP, Math.min(CP_CLAMP, cp))
}

// Calibrated on 240 Lichess games (480 player-games rated 1506-3101, standard preset):
// ln(ACPL + 5) = 5.569 - 0.00074 * Elo, with a residual sd of 0.468 (about 630 Elo for one game of
// 41 moves). Inverting that gives the Elo whose typical ACPL this game matches.
const RATING_INTERCEPT = 5.569
const RATING_SLOPE = 0.00074
const RATING_MIN = 400
const RATING_MAX = 3000
const GAME_NOISE_SD = 630 // Elo sd of one game's performance, for a game of REFERENCE_MOVES moves
const REFERENCE_MOVES = 41
const PRIOR_SD = 250 // how far a player's single-game level plausibly strays from their rating

/**
 * Estimated playing level in this game, to the nearest 10.
 *
 * The performance is the Elo whose typical ACPL equals this game's. One game is noisy, so when the
 * player's own rating is known the estimate moves from it toward the performance by a weight that
 * grows with the number of moves (a precision-weighted average of a normal prior and measurement).
 */
export function estimateRating(
  acpl: number,
  moves: number = REFERENCE_MOVES,
  elo: number | null = null,
): number {
  const perf = Math.max(
    RATING_MIN,
    Math.min(RATING_MAX, (RATING_INTERCEPT - Math.log(acpl + 5)) / RATING_SLOPE),
  )
  let est = perf
  if (elo !== null && moves > 0) {
    const noise = (GAME_NOISE_SD ** 2 * REFERENCE_MOVES) / moves
    est = elo + (PRIOR_SD ** 2 / (PRIOR_SD ** 2 + noise)) * (perf - elo)
  }
  return Math.floor(est / 10 + 0.5) * 10
}

/** The playing level shown on the review's game summary. */
export function playedLikeRating(ratingEstimate: number): number {
  return Math.round(ratingEstimate / 50) * 50
}

/** A player's rating from a PGN header, or null when it is missing or implausible. */
export function headerElo(value: string | undefined): number | null {
  const elo = Number(value)
  return Number.isInteger(elo) && elo >= 400 && elo <= 3500 ? elo : null
}

export const mean = (xs: readonly number[]): number =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0

/** Population standard deviation. */
export function pstdev(xs: readonly number[]): number {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))
}

/**
 * Game accuracy for one side: the average of a volatility-weighted mean and a harmonic mean of
 * per-move accuracies (the Lichess method). `wins` is White's win chance per position and
 * `plies` the 1-based ply of each of this side's moves, with `totalMoves` the length of the game.
 */
export function gameAccuracy(
  wins: readonly number[],
  mine: ReadonlyArray<{ ply: number; accuracy: number }>,
  totalMoves: number,
): number {
  if (mine.length === 0) return 0
  const size = Math.max(2, Math.min(8, Math.floor(totalMoves / 10)))
  const weights = mine.map((m) => {
    const window = wins.slice(Math.max(0, m.ply - 1), m.ply - 1 + size)
    const sd = window.length > 1 ? pstdev(window) : 0.5
    return Math.max(0.5, Math.min(12, sd))
  })
  const weightSum = weights.reduce((a, b) => a + b, 0)
  const weighted = mine.reduce((acc, m, i) => acc + (weights[i] ?? 0) * m.accuracy, 0) / weightSum
  const harmonic = mine.length / mine.reduce((acc, m) => acc + 1 / Math.max(m.accuracy, 0.01), 0)
  return (weighted + harmonic) / 2
}
