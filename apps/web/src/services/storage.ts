import { openDB, type DBSchema } from 'idb'
import {
  ANALYSIS_VERSION,
  exportJson,
  importJson,
  isHighlight,
  isKeyMoment,
  winPercent,
  type PresetName,
  type PuzzleRecord,
  type Review,
  type ReviewFile,
  type Sides,
} from '@chessreview/core'

export interface Summary {
  accuracy: Sides<number>
  /** White's win chance, downsampled to about 40 points, for the little trace in the game list. */
  spark: number[]
}

export interface StoredReview {
  id: string
  pgn: string
  review: Review
  summary: Summary
  createdAt: number
}

export interface StoredReviewMetadata {
  id: string
  pgn: string
  review: Pick<Review, 'schemaVersion' | 'settings'>
  summary: Summary
  createdAt: number
}

/** A review the user asked for. Kept until it finishes, so a reload mid-analysis can resume. */
export interface StoredRequest {
  id: string
  pgn: string
  preset: PresetName
  /** Engine build the review was asked for; absent on requests from before it was selectable. */
  engine?: string
  createdAt: number
}

export interface ReviewStore {
  getReview(id: string): Promise<StoredReview | undefined>
  putReview(r: StoredReview): Promise<void>
  putReviewIfMissing(r: StoredReview): Promise<boolean>
  summaries(ids: readonly string[]): Promise<Map<string, Summary>>
  /** Every stored review, for statistics across games. */
  allReviews(): Promise<StoredReview[]>
  /** Lightweight review fields for selecting the best review without hydrating every game. */
  reviewMetadata(): Promise<StoredReviewMetadata[]>
  getRequest(id: string): Promise<StoredRequest | undefined>
  /** Requests still waiting to finish, e.g. a batch interrupted by closing the tab. */
  allRequests(): Promise<StoredRequest[]>
  putRequest(r: StoredRequest): Promise<void>
  deleteRequest(id: string): Promise<void>
  /** Removes reviews written by an older version of the analysis rules. */
  pruneStale(): Promise<void>
  /** Puzzles made from the player's mistakes. Each holds its own copy of the position, so it outlives its review. */
  allPuzzles(): Promise<PuzzleRecord[]>
  putPuzzles(records: readonly PuzzleRecord[]): Promise<void>
  mergePuzzles(records: readonly PuzzleRecord[]): Promise<boolean>
}

export function newerPuzzle(incoming: PuzzleRecord, current: PuzzleRecord | undefined): boolean {
  if (!current) return true
  const incomingTime = incoming.progress.lastAt ?? 0
  const currentTime = current.progress.lastAt ?? 0
  return (
    incomingTime > currentTime ||
    (incomingTime === currentTime && current.puzzle === null && incoming.puzzle !== null)
  )
}

export function summarize(review: Review): Summary {
  return summarizeSeries(review.accuracy, review.winSeries)
}

function summarizeSeries(accuracy: Sides<number>, ws: readonly number[]): Summary {
  const step = Math.max(1, Math.ceil(ws.length / 40))
  const spark = ws.filter((_, i) => i % step === 0)
  if ((ws.length - 1) % step !== 0) spark.push(ws[ws.length - 1]!)
  return { accuracy, spark }
}

export function memoryStore(): ReviewStore {
  const reviews = new Map<string, StoredReview>()
  const requests = new Map<string, StoredRequest>()
  const puzzles = new Map<string, PuzzleRecord>()
  return {
    getReview: async (id) => reviews.get(id),
    putReview: async (r) => void reviews.set(r.id, r),
    putReviewIfMissing: async (r) => {
      if (reviews.has(r.id)) return false
      reviews.set(r.id, r)
      return true
    },
    summaries: async (ids) =>
      new Map(ids.flatMap((id) => (reviews.has(id) ? [[id, reviews.get(id)!.summary] as const] : []))),
    allReviews: async () => [...reviews.values()],
    reviewMetadata: async () => [...reviews.values()].map(metadataOf),
    getRequest: async (id) => requests.get(id),
    allRequests: async () => [...requests.values()],
    putRequest: async (r) => void requests.set(r.id, r),
    deleteRequest: async (id) => void requests.delete(id),
    pruneStale: async () => {
      for (const [id, r] of reviews) if (r.review.schemaVersion !== ANALYSIS_VERSION) reviews.delete(id)
    },
    allPuzzles: async () => [...puzzles.values()],
    putPuzzles: async (rs) => void rs.forEach((r) => puzzles.set(r.id, r)),
    mergePuzzles: async (rs) => {
      let changed = false
      for (const r of rs) {
        if (newerPuzzle(r, puzzles.get(r.id))) {
          puzzles.set(r.id, r)
          changed = true
        }
      }
      return changed
    },
  }
}

interface Schema extends DBSchema {
  reviews: { key: string; value: PersistedReview }
  requests: { key: string; value: StoredRequest }
  puzzles: { key: string; value: PuzzleRecord }
}

interface CompactStoredReview extends Omit<StoredReview, 'review'> {
  storageVersion: 2
  review: ReviewFile['review']
}

type CompactMove = ReviewFile['review']['moves'][number]
type MoveTuple = [
  string,
  number,
  number,
  number,
  number,
  number,
  CompactMove['label'],
  CompactMove['phase'],
  number | null,
]

interface PackedReview extends Omit<ReviewFile['review'], 'moves' | 'lines'> {
  moves: MoveTuple[]
  lines: string[]
}

interface PackedStoredReview {
  id: string
  pgn: string
  review: PackedReview
  createdAt: number
  storageVersion: 3
}

type PersistedReview =
  | PackedStoredReview
  | CompactStoredReview
  | (Omit<StoredReview, 'review'> & { storageVersion?: never; review: Review })

const round = (n: number) => Number(n.toFixed(2))
const roundSides = (s: { white: number; black: number }) => ({
  white: round(s.white),
  black: round(s.black),
})

/** Packs reviews independently of the public, backwards-compatible review file format. */
export function packReview(r: StoredReview | CompactStoredReview): PackedStoredReview {
  const review =
    'winSeries' in r.review ? (JSON.parse(exportJson(r.id, r.pgn, r.review)) as ReviewFile).review : r.review
  const needsLine = (i: number) =>
    [review.moves[i - 1], review.moves[i]].some((m) => m && (isKeyMoment(m.label) || isHighlight(m.label)))
  const phases = (side: typeof review.phases.white) => ({
    opening: side.opening === null ? null : round(side.opening),
    middlegame: side.middlegame === null ? null : round(side.middlegame),
    endgame: side.endgame === null ? null : round(side.endgame),
  })
  return {
    id: r.id,
    pgn: r.pgn,
    review: {
      ...review,
      evals: review.evals.map((e) => ({ cp: round(e.cp), mate: e.mate === null ? null : round(e.mate) })),
      lines: review.lines.map((line, i) => (needsLine(i) ? line : line.slice(0, 1)).join(' ')),
      moves: review.moves.map((m) => [
        m.bestUci,
        round(m.winBefore),
        round(m.winAfter),
        round(m.loss),
        round(m.cpLoss),
        round(m.accuracy),
        m.label,
        m.phase,
        m.gap === null ? null : round(m.gap),
      ]),
      accuracy: roundSides(review.accuracy),
      acpl: roundSides(review.acpl),
      ratingEstimate: roundSides(review.ratingEstimate),
      phases: { white: phases(review.phases.white), black: phases(review.phases.black) },
    },
    createdAt: r.createdAt,
    storageVersion: 3,
  }
}

function unpackReview(r: PackedStoredReview): CompactStoredReview {
  return {
    ...r,
    storageVersion: 2,
    summary: packedSummary(r),
    review: {
      ...r.review,
      lines: r.review.lines.map((line) => (line ? line.split(' ') : [])),
      moves: r.review.moves.map(
        ([bestUci, winBefore, winAfter, loss, cpLoss, accuracy, label, phase, gap]) => ({
          bestUci,
          winBefore,
          winAfter,
          loss,
          cpLoss,
          accuracy,
          label,
          phase,
          gap,
        }),
      ),
    },
  }
}

function packedSummary(r: PackedStoredReview): Summary {
  return summarizeSeries(
    r.review.accuracy,
    r.review.evals.map((e) => winPercent(e.cp)),
  )
}

async function hydrateReview(r: PersistedReview): Promise<StoredReview> {
  if (r.storageVersion === 3) return hydrateReview(unpackReview(r))
  if (r.storageVersion !== 2) return r
  const file: ReviewFile = {
    format: 'chessreview-review',
    version: 2,
    id: r.id,
    pgn: r.pgn,
    review: r.review,
  }
  const hydrated = await importJson(JSON.stringify(file))
  return { id: r.id, pgn: r.pgn, review: hydrated.review, summary: r.summary, createdAt: r.createdAt }
}

function metadataOf(r: PersistedReview | StoredReview): StoredReviewMetadata {
  return {
    id: r.id,
    pgn: r.pgn,
    review: { schemaVersion: r.review.schemaVersion, settings: r.review.settings },
    summary: 'storageVersion' in r && r.storageVersion === 3 ? packedSummary(r) : r.summary,
    createdAt: r.createdAt,
  }
}

/** IndexedDB-backed store. */
export async function indexedDbStore(name = 'chessreview'): Promise<ReviewStore> {
  const db = await openDB<Schema>(name, 2, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('reviews', { keyPath: 'id' })
        d.createObjectStore('requests', { keyPath: 'id' })
      }
      if (oldVersion < 2) d.createObjectStore('puzzles', { keyPath: 'id' })
    },
  })
  return {
    getReview: async (id) => {
      const r = await db.get('reviews', id)
      return r ? hydrateReview(r) : undefined
    },
    putReview: async (r) => void (await db.put('reviews', packReview(r))),
    putReviewIfMissing: async (r) => {
      const tx = db.transaction('reviews', 'readwrite')
      const exists = (await tx.store.getKey(r.id)) !== undefined
      if (!exists) await tx.store.put(packReview(r))
      await tx.done
      return !exists
    },
    summaries: async (ids) => {
      const out = new Map<string, Summary>()
      const tx = db.transaction('reviews')
      for (const id of ids) {
        const r = await tx.store.get(id)
        if (r) out.set(id, r.storageVersion === 3 ? packedSummary(r) : r.summary)
      }
      return out
    },
    allReviews: async () => Promise.all((await db.getAll('reviews')).map(hydrateReview)),
    reviewMetadata: async () => (await db.getAll('reviews')).map(metadataOf),
    getRequest: (id) => db.get('requests', id),
    allRequests: () => db.getAll('requests'),
    putRequest: async (r) => void (await db.put('requests', r)),
    deleteRequest: (id) => db.delete('requests', id),
    pruneStale: async () => {
      const tx = db.transaction('reviews', 'readwrite')
      for (let c = await tx.store.openCursor(); c; c = await c.continue()) {
        if (c.value.review.schemaVersion !== ANALYSIS_VERSION) {
          await c.delete()
        } else if (c.value.storageVersion !== 3) {
          await c.update(packReview(c.value))
        }
      }
      await tx.done
    },
    allPuzzles: () => db.getAll('puzzles'),
    putPuzzles: async (rs) => {
      const tx = db.transaction('puzzles', 'readwrite')
      for (const r of rs) void tx.store.put(r)
      await tx.done
    },
    mergePuzzles: async (rs) => {
      const tx = db.transaction('puzzles', 'readwrite')
      let changed = false
      for (const r of rs) {
        if (newerPuzzle(r, await tx.store.get(r.id))) {
          await tx.store.put(r)
          changed = true
        }
      }
      await tx.done
      return changed
    },
  }
}

/** IndexedDB where available (it is not in some private windows); otherwise memory, so the app still works. */
export async function openStore(): Promise<ReviewStore> {
  try {
    const store = await indexedDbStore()
    await store.pruneStale()
    return store
  } catch (e) {
    console.warn('IndexedDB unavailable, reviews will not persist after this tab closes.', e)
    return memoryStore()
  }
}
