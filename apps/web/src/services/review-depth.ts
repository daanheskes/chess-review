import { ANALYSIS_VERSION, PRESETS, type PresetName, type ReviewSettings } from '@chessreview/core'
import type { StoredReview } from './storage'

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

export function bestReviews(reviews: readonly StoredReview[]): Map<string, StoredReview> {
  const best = new Map<string, StoredReview>()
  for (const review of reviews) {
    if (review.review.schemaVersion !== ANALYSIS_VERSION) continue
    const game = review.pgn.trim()
    const current = best.get(game)
    if (!current || compareDepth(review.review.settings, current.review.settings) > 0) best.set(game, review)
  }
  return best
}
