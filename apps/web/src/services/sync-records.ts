import {
  LABELS,
  PHASES,
  ANALYSIS_VERSION,
  exportJson,
  importJson,
  legalUci,
  parseGame,
  positionKey,
  type PuzzleRecord,
  type Review,
} from '@chessreview/core'
import { z } from 'zod'
import { newerPuzzle, summarize, type ReviewStore, type StoredReview } from './storage'
import { bestReviews, compareDepth } from './review-depth'

export type SyncSource = 'lichess' | 'chesscom'

const counts = z.partialRecord(z.enum(LABELS), z.number().finite())
const phases = z.record(z.enum(PHASES), z.number().finite().nullable())
const sides = <T extends z.ZodType>(value: T) => z.object({ white: value, black: value })
const reviewSchema: z.ZodType<Review> = z
  .object({
    schemaVersion: z.number().int(),
    settings: z.object({
      depth: z.number().finite(),
      nodes: z.number().finite(),
      hashMb: z.number().finite(),
      engine: z.string(),
    }),
    white: z.string(),
    black: z.string(),
    result: z.string(),
    headers: z.record(z.string(), z.string()),
    opening: z.string(),
    eco: z.string(),
    fens: z.array(z.string()),
    evals: z.array(z.object({ cp: z.number().finite(), mate: z.number().finite().nullable() })),
    lines: z.array(z.array(z.string())),
    winSeries: z.array(z.number().finite()),
    moves: z.array(
      z.object({
        ply: z.number().int(),
        color: z.enum(['w', 'b']),
        number: z.number().int(),
        san: z.string(),
        uci: z.string(),
        bestSan: z.string(),
        bestUci: z.string(),
        winBefore: z.number().finite(),
        winAfter: z.number().finite(),
        loss: z.number().finite(),
        cpLoss: z.number().finite(),
        accuracy: z.number().finite(),
        label: z.enum(LABELS),
        phase: z.enum(PHASES),
        gap: z.number().finite().nullable(),
        clockMs: z.number().finite().nullable(),
      }),
    ),
    accuracy: sides(z.number().finite()),
    counts: sides(counts),
    phases: sides(phases),
    acpl: sides(z.number().finite()),
    ratingEstimate: sides(z.number().finite()),
  })
  .refine((review) => review.lines.length === review.fens.length, 'Review lines do not match its positions')

const puzzleSchema: z.ZodType<PuzzleRecord> = z.object({
  id: z.string().min(1).max(500),
  player: z.string(),
  gameId: z.string(),
  opponent: z.string(),
  date: z.string().nullable(),
  tactic: z.string().nullable(),
  perspective: z.enum(['allowed', 'missed']).nullable().optional(),
  kind: z.enum(['miss', 'hit']).optional(),
  checkedWith: z.object({ depth: z.number().finite(), nodes: z.number().finite() }),
  puzzle: z
    .object({
      kind: z.literal('miss'),
      moveIndex: z.number().int().nonnegative(),
      fen: z.string(),
      context: z.object({ fen: z.string(), uci: z.string(), san: z.string() }).nullable().optional(),
      color: z.enum(['w', 'b']),
      solution: z.string(),
      solutionSan: z.string(),
      line: z.array(z.string()),
      playedUci: z.string(),
      playedSan: z.string(),
      label: z.enum(LABELS),
      loss: z.number().finite(),
      cpLoss: z.number().finite(),
      winBefore: z.number().finite(),
      phase: z.enum(PHASES),
      gambit: z.boolean(),
      bestWin: z.number().finite(),
      gap: z.number().finite(),
    })
    .nullable(),
  progress: z.object({
    box: z.number().int().min(0).max(5),
    due: z.number().finite().nonnegative(),
    attempts: z.number().int().nonnegative(),
    solved: z.number().int().nonnegative(),
    lastAt: z.number().int().nonnegative().nullable(),
  }),
})

const pageSchema = z.object({
  items: z.array(z.object({ kind: z.enum(['review', 'puzzle']), key: z.string(), value: z.unknown() })),
  next: z.string().nullable(),
})
const reviewVersionSchema = z.object({ review: z.object({ schemaVersion: z.number().int() }) })
const indexSchema = z.object({
  items: z.array(z.object({ pgn: z.string(), schemaVersion: z.number().int() })),
})

function belongsToPlayer(pgn: string, source: SyncSource, player: string): boolean {
  const headers = parseGame(pgn).headers
  const site = (headers.Site ?? '').toLowerCase()
  const matchesSite = source === 'lichess' ? site.includes('lichess.org') : site.includes('chess.com')
  return matchesSite && [headers.White, headers.Black].some((name) => name?.toLowerCase() === player)
}

async function responseJson(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(`Sync server returned HTTP ${response.status}.`)
  return response.json()
}

/** Reconciles public records without blocking local reads or overwriting newer local puzzle progress. */
export async function syncPlayer(
  store: ReviewStore,
  origin: string,
  source: SyncSource,
  player: string,
  signal: AbortSignal,
  changed: () => void,
  fetchImpl: typeof fetch = fetch,
  indexed: (games: Set<string>) => void = () => {},
  progress: (count: number) => void = () => {},
): Promise<{ incompatible: number }> {
  const user = player.trim().toLowerCase()
  if (!/^[a-z0-9_-]{1,30}$/.test(user)) throw new Error('Enter a valid chess.com or Lichess username.')
  const remoteReviews = new Map<string, StoredReview>()
  const remotePuzzles = new Map<string, PuzzleRecord>()
  let incompatible = 0
  const request = (url: URL, init: RequestInit = {}) =>
    fetchImpl(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) })
  const indexUrl = new URL('/v1/review-index', origin)
  indexUrl.search = new URLSearchParams({ source, user }).toString()
  const index = indexSchema.parse(await responseJson(await request(indexUrl, { cache: 'no-store' })))
  indexed(
    new Set(
      index.items.filter((item) => item.schemaVersion === ANALYSIS_VERSION).map((item) => item.pgn.trim()),
    ),
  )
  let after: string | null = ''
  let downloaded = 0
  while (after !== null) {
    const url = new URL('/v1/records', origin)
    url.search = new URLSearchParams({ source, user, after, format: '2' }).toString()
    const page = pageSchema.parse(await responseJson(await request(url, { cache: 'no-store' })))
    const records = await Promise.all(
      page.items.map(async (item) => {
        if (item.kind === 'review') {
          if (reviewVersionSchema.parse(item.value).review.schemaVersion !== ANALYSIS_VERSION) {
            return { kind: 'incompatible' as const }
          }
          const imported = await importJson(JSON.stringify(item.value))
          const { id, pgn } = imported
          const review = reviewSchema.parse(imported.review)
          const headers = parseGame(pgn).headers
          if (
            id !== item.key ||
            !belongsToPlayer(pgn, source, user) ||
            review.white !== (headers.White ?? '?') ||
            review.black !== (headers.Black ?? '?')
          )
            throw new Error('The server returned a review for a different game or player.')
          const stored: StoredReview = { id, pgn, review, summary: summarize(review), createdAt: Date.now() }
          return { kind: 'review' as const, value: stored }
        } else {
          const puzzle = puzzleSchema.parse(item.value)
          if (puzzle.id !== item.key || puzzle.player !== user || !puzzle.id.startsWith(`${user}|`))
            throw new Error('The server returned a puzzle for a different player.')
          return { kind: 'puzzle' as const, value: puzzle }
        }
      }),
    )
    const pageReviews: StoredReview[] = []
    for (const record of records) {
      if (record.kind === 'incompatible') {
        incompatible++
      } else if (record.kind === 'review') {
        remoteReviews.set(record.value.id, record.value)
        pageReviews.push(record.value)
      } else {
        remotePuzzles.set(record.value.id, record.value)
      }
    }
    const inserted = await Promise.all(pageReviews.map((review) => store.putReviewIfMissing(review)))
    if (inserted.some(Boolean)) changed()
    downloaded += pageReviews.length
    progress(downloaded)
    if (page.next !== null && page.next <= after) throw new Error('The server returned an invalid cursor.')
    after = page.next
  }
  const reviews = (await store.reviewMetadata()).filter((r) => belongsToPlayer(r.pgn, source, user))
  const reviewsById = new Map(reviews.map((r) => [r.id, r]))
  const loadedReviews = new Map<string, Promise<StoredReview | undefined>>()
  const getLocalReview = (id: string) => {
    let review = loadedReviews.get(id)
    if (!review) {
      review = store.getReview(id)
      loadedReviews.set(id, review)
    }
    return review
  }
  const eligibleRemotePuzzles = [...remotePuzzles.values()].filter((p) => reviewsById.has(p.gameId))
  for (const record of eligibleRemotePuzzles) {
    if (!record.puzzle) continue
    const stored = await getLocalReview(record.gameId)
    if (!stored) throw new Error('A local review disappeared during sync.')
    const puzzle = record.puzzle
    if (
      stored.review.fens[puzzle.moveIndex] !== puzzle.fen ||
      stored.review.moves[puzzle.moveIndex]?.color !== puzzle.color ||
      record.id !== `${user}|${positionKey(puzzle.fen)}` ||
      !legalUci(puzzle.fen).includes(puzzle.solution)
    )
      throw new Error('The server returned a puzzle that does not match its game.')
  }
  if (await store.mergePuzzles(eligibleRemotePuzzles)) changed()

  const put = async (kind: 'review' | 'puzzle', key: string, value: unknown) => {
    return z.object({ ok: z.literal(true), stored: z.boolean().optional() }).parse(
      await responseJson(
        await request(new URL('/v1/records', origin), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source, user, kind, key, value }),
        }),
      ),
    )
  }
  const remoteBest = bestReviews([...remoteReviews.values()])
  for (const [game, review] of bestReviews(reviews)) {
    const remote = remoteBest.get(game)
    if (!remote || compareDepth(review.review.settings, remote.review.settings) > 0) {
      const stored = await getLocalReview(review.id)
      if (!stored) throw new Error('A local review disappeared during sync.')
      const result = await put(
        'review',
        stored.id,
        JSON.parse(exportJson(stored.id, stored.pgn, stored.review)),
      )
      if (result.stored !== false) {
        remoteReviews.set(stored.id, stored)
        remoteBest.set(game, stored)
      }
    }
  }
  for (const raw of await store.allPuzzles()) {
    if (raw.player !== user || !reviewsById.has(raw.gameId)) continue
    const sourceReview = reviewsById.get(raw.gameId)!
    const matchingRemote = remoteReviews.get(raw.gameId) ?? remoteBest.get(sourceReview.pgn.trim())
    if (!matchingRemote) continue
    const puzzle = puzzleSchema.parse({ ...raw, gameId: matchingRemote.id })
    const remote = remotePuzzles.get(puzzle.id)
    if (newerPuzzle(puzzle, remote)) await put('puzzle', puzzle.id, puzzle)
  }
  return { incompatible }
}
