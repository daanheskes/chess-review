import { ANALYSIS_VERSION, PRESETS, type PresetName, type ReviewSettings } from '@chessreview/core'
import type { StoredReviewMetadata } from './storage'

export function compareDepth(
  a: Pick<ReviewSettings, 'depth' | 'nodes'>,
  b: Pick<ReviewSettings, 'depth' | 'nodes'>,
): number {
  return a.depth - b.depth || a.nodes - b.nodes
}

export function presetFor(settings: Pick<ReviewSettings, 'depth' | 'nodes'>): PresetName | null {
  return (
    (Object.keys(PRESETS) as PresetName[]).find((name) => compareDepth(settings, PRESETS[name]) === 0) ?? null
  )
}

export function shouldRefreshBestLine(
  active: boolean,
  exploring: boolean,
  showBestAlternative: boolean,
  moveHasAlternative: boolean,
  savedLineLength: number,
): boolean {
  return active && showBestAlternative && !exploring && moveHasAlternative && savedLineLength < 2
}

type ReviewDepthCandidate = Pick<StoredReviewMetadata, 'id' | 'pgn' | 'review' | 'summary'>

export function bestReviews<T extends ReviewDepthCandidate>(reviews: readonly T[]): Map<string, T> {
  const best = new Map<string, T>()
  for (const review of reviews) {
    if (review.review.schemaVersion !== ANALYSIS_VERSION) continue
    const game = review.pgn.trim()
    const current = best.get(game)
    if (!current || compareDepth(review.review.settings, current.review.settings) > 0) best.set(game, review)
  }
  return best
}
